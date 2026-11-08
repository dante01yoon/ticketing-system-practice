import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorCode, type Booking, type Concert, type Seat } from "../api/client";
import { buildRows, parseSeat, STATUS_SHORT, STATUS_TEXT, type ViewStatus } from "../seats";
import { PaymentPanel } from "./PaymentPanel";

type Props = {
  user: string;
  concert: Concert;
  entry: { token: string; number: number };
  notice: string | null;
  onNotice: (m: string | null) => void;
  onEntryLost: () => void;
};

/** 내 홀드. 남은 시간은 서버의 expires_at 기준이고 offset으로 브라우저 시계 오차를 보정한다. */
export type MyHold = { seatId: string; expiresAt: number; offset: number };

const POLL_MS = 3000;
const NOTICE_MS = 4000;
const CLASH_MESSAGE = "방금 다른 분이 선택했어요";

function isEntryTokenError(code: string | undefined) {
  return code === "ENTRY_TOKEN_REQUIRED" || code === "ENTRY_TOKEN_INVALID" || code === "ENTRY_TOKEN_EXPIRED";
}

export function SeatMapView({ user, concert, entry, notice, onNotice, onEntryLost }: Props) {
  const [seats, setSeats] = useState<Seat[] | null>(null);
  const [hold, setHold] = useState<MyHold | null>(null);
  const [holding, setHolding] = useState(false);
  const [panelAlert, setPanelAlert] = useState<string | null>(null); // 결제·홀드 만료 안내(패널 안)
  const [mapNotice, setMapNotice] = useState<string | null>(null); // 좌석 선택 안내(좌석맵 위, 잠시 뒤 사라짐)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showNotice = useCallback((message: string) => {
    clearTimeout(noticeTimer.current);
    setMapNotice(message);
    noticeTimer.current = setTimeout(() => setMapNotice(null), NOTICE_MS);
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [seatsFailed, setSeatsFailed] = useState(false);
  const holdingRef = useRef(false);
  const lostRef = useRef(false);

  // ---- 좌석맵 조회: 한 번에 하나만. 진행 중에 강제 요청이 오면 끝난 직후 한 번 더 받는다.
  const inFlight = useRef(false);
  const rerun = useRef(false);
  const alive = useRef(true);
  const loadSeats = useCallback(
    async (force = false) => {
      if (inFlight.current) {
        if (force) rerun.current = true;
        return;
      }
      inFlight.current = true;
      try {
        const { data, error } = await api.GET("/concerts/{concertId}/seats", {
          params: {
            path: { concertId: concert.id },
            header: { "X-User-Id": user, "X-Entry-Token": entry.token },
          },
        });
        if (!alive.current) return;
        if (data) {
          setSeats(data.seats);
          setSeatsFailed(false);
        } else if (isEntryTokenError(errorCode(error))) {
          if (!lostRef.current) {
            lostRef.current = true;
            onEntryLost();
          }
        } else {
          setSeatsFailed(true); // 다음 폴링에서 다시 받는다
        }
      } catch {
        if (alive.current) setSeatsFailed(true);
      } finally {
        inFlight.current = false;
        if (rerun.current && alive.current) {
          rerun.current = false;
          void loadSeats(true);
        }
      }
    },
    [concert.id, user, entry.token, onEntryLost],
  );

  useEffect(() => {
    alive.current = true;
    void loadSeats();
    const t = setInterval(() => void loadSeats(), POLL_MS);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [loadSeats]);

  // ---- 홀드 남은 시간 (1초마다)
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!hold) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [hold]);
  const remainingMs = hold ? hold.expiresAt - (Date.now() + hold.offset) : 0;

  const payKey = useRef<string | null>(null); // 결제 시도 하나당 멱등 키 하나
  const resetPayment = { current: () => { payKey.current = null; } };
  useEffect(() => {
    if (hold && remainingMs <= 0) {
      setHold(null);
      setBooking(null);
      resetPayment.current();
      setPanelAlert("홀드 시간이 끝났어요");
      void loadSeats(true);
    }
  });

  const dropHold = useCallback(
    (message: string) => {
      setHold(null);
      setBooking(null);
      resetPayment.current();
      setPanelAlert(message);
      void loadSeats(true);
    },
    [loadSeats],
  );

  // ---- 홀드
  async function holdSeat(seat: Seat) {
    if (holdingRef.current || hold) return;
    holdingRef.current = true;
    setHolding(true);
    setMapNotice(null);
    clearTimeout(noticeTimer.current);
    onNotice(null);
    try {
      const { data, error, response } = await api.POST("/seats/{seatId}/hold", {
        params: {
          path: { seatId: seat.id },
          header: { "X-User-Id": user, "X-Entry-Token": entry.token },
        },
      });
      if (data) {
        const receivedAt = Date.now();
        // 새 홀드 = 새 결제 흐름: 이전 예매와 멱등 키를 버린다(키는 좌석마다 새로 만든다)
        setBooking(null);
        payKey.current = null;
        setPanelAlert(null);
        setHold({
          seatId: data.seat_id,
          expiresAt: Date.parse(data.expires_at),
          offset: Date.parse(data.held_at) - receivedAt,
        });
        void loadSeats(true);
        return;
      }
      const code = errorCode(error);
      if (response.status === 409) {
        showNotice(CLASH_MESSAGE);
        void loadSeats(true);
      } else if (isEntryTokenError(code)) {
        if (!lostRef.current) {
          lostRef.current = true;
          onEntryLost();
        }
      } else if (response.status === 429) {
        const secs = Number(response.headers.get("Retry-After")) || 1;
        showNotice(`요청이 많아요. ${secs}초 뒤에 다시 눌러 주세요`);
      } else {
        showNotice("좌석을 잡지 못했어요. 잠시 뒤 다시 시도해 주세요");
      }
    } catch {
      showNotice("네트워크 오류로 좌석을 잡지 못했어요. 다시 시도해 주세요");
    } finally {
      holdingRef.current = false;
      setHolding(false);
    }
  }

  const shownNotice =
    mapNotice ??
    (seatsFailed
      ? "좌석 정보를 불러오지 못했어요. 잠시 뒤 다시 시도합니다"
      : seats && seats.length === 0
        ? "판매할 좌석이 없습니다"
        : null);

  const rows = useMemo(() => buildRows(seats ?? []), [seats]);
  const seatNumber = (id: string) => seats?.find((s) => s.id === id)?.number ?? "";

  function viewStatus(seat: Seat): ViewStatus {
    if (hold && hold.seatId === seat.id) return "MINE";
    return seat.status;
  }

  return (
    <section aria-label="좌석 선택">
      <div className="queue-head">
        내 대기 번호 <strong data-testid="queue-number">{entry.number}</strong>
      </div>
      {notice && <p className="muted">{notice}</p>}

      <div className="layout">
        <div className="seat-map" data-testid="seat-map">
          {shownNotice && (
            <p role="alert" className="notice" data-testid="map-notice">
              {shownNotice}
            </p>
          )}
          <div className="stage" data-testid="stage">
            무대
          </div>

          <ul className="legend" aria-label="범례" data-testid="legend">
            {(Object.keys(STATUS_TEXT) as ViewStatus[]).map((s) => (
              <li key={s}>
                <span className={`swatch seat-${s}`} aria-hidden="true" />
                {STATUS_TEXT[s]}
              </li>
            ))}
          </ul>

          {!seats ? (
            <p>좌석을 불러오는 중</p>
          ) : (
            <div className="grid">
              {rows.map((row) => (
                <div className="row" key={row.label} role="group" aria-label={`${row.label}열`}>
                  <span className="row-label">{row.label}</span>
                  <div className="row-seats">
                    {row.seats.map((seat, i) => {
                      const st = viewStatus(seat);
                      const p = parseSeat(seat.number);
                      const clickable = st === "AVAILABLE" && !holding && !hold;
                      return (
                        <button
                          key={seat.id}
                          type="button"
                          className={`seat seat-${st}${i === row.aisleAfter ? " after-aisle" : ""}`}
                          data-testid={`seat-${seat.number}`}
                          data-status={st}
                          aria-label={`${row.label}열 ${p?.no ?? seat.number}번 ${STATUS_TEXT[st]}`}
                          disabled={!clickable}
                          onClick={() => void holdSeat(seat)}
                        >
                          <span className="seat-no">{p?.no ?? seat.number}</span>
                          {st !== "AVAILABLE" && <span className="seat-st">{STATUS_SHORT[st]}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <aside className="panel" data-testid="selection-panel" aria-label="내 선택">
          <h2>내 선택</h2>
          {hold ? (
            <dl className="hold">
              <dt>좌석</dt>
              <dd>{seatNumber(hold.seatId)}</dd>
              <dt>남은 시간</dt>
              <dd>
                <strong data-testid="hold-remaining">{formatRemaining(remainingMs)}</strong>
              </dd>
            </dl>
          ) : (
            !booking && <p className="muted">좌석을 선택하세요</p>
          )}
          <PaymentPanel
            user={user}
            concert={concert}
            hold={hold}
            alertMsg={panelAlert}
            booking={booking}
            onBooking={setBooking}
            onAlert={setPanelAlert}
            onHoldLost={dropHold}
            onSettled={(b) => {
              setBooking(b);
              if (b.status !== "FAILED" && b.status !== "PENDING") setHold(null);
              void loadSeats(true);
            }}
            keyRef={payKey}
            seatNumberOf={seatNumber}
          />
        </aside>
      </div>
    </section>
  );
}

export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
