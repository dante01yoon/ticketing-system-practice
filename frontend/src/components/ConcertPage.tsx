import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorCode, type Concert, type QueueStatus } from "../api/client";
import { formatKst } from "../format";
import { SeatMapView } from "./SeatMapView";

type Props = { user: string; concert: Concert; onBack: () => void };
type Entry = { token: string; number: number };

/** 대기열 → (입장) → 좌석맵. 입장권이 끝나면 다시 대기열로 돌아온다. */
export function ConcertPage({ user, concert, onBack }: Props) {
  const [entry, setEntry] = useState<Entry | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [round, setRound] = useState(0);

  const backToQueue = useCallback((message: string) => {
    setNotice(message);
    setEntry(null);
    setRound((r) => r + 1);
  }, []);

  return (
    <>
      <p>
        <button type="button" className="link" onClick={onBack}>
          공연 목록
        </button>
      </p>
      <h1>{concert.title}</h1>
      <p className="muted" data-testid="concert-datetime">
        {formatKst(concert.starts_at)}
      </p>
      {entry ? (
        <SeatMapView
          user={user}
          concert={concert}
          entry={entry}
          notice={notice}
          onNotice={setNotice}
          onEntryLost={() => backToQueue("입장 시간이 끝났어요. 다시 대기열에 들어갑니다")}
        />
      ) : (
        <QueueView
          key={round}
          user={user}
          concertId={concert.id}
          notice={notice}
          onAdmitted={(token, number) => {
            setNotice(null);
            setEntry({ token, number });
          }}
        />
      )}
    </>
  );
}

type QueueProps = {
  user: string;
  concertId: string;
  notice: string | null;
  onAdmitted: (token: string, number: number) => void;
};

function QueueView({ user, concertId, notice, onAdmitted }: QueueProps) {
  const [status, setStatus] = useState<QueueStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const admitted = useRef(onAdmitted);
  admitted.current = onAdmitted;

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const handle = (s: QueueStatus) => {
      setError(null);
      setStatus(s);
      if (s.status === "ADMITTED" && s.entry_token) {
        admitted.current(s.entry_token, s.number);
      } else if (s.status === "WAITING") {
        timer = setTimeout(poll, Math.max(1, s.retry_after ?? 1) * 1000);
      } else {
        // EXPIRED: 새 번호를 받는다
        timer = setTimeout(join, 500);
      }
    };
    const retryLater = (msg: string) => {
      setError(msg);
      timer = setTimeout(join, 3000);
    };

    async function join() {
      try {
        const { data, error: err } = await api.POST("/concerts/{concertId}/queue", {
          params: { path: { concertId }, header: { "X-User-Id": user } },
        });
        if (!alive) return;
        if (data) handle(data);
        else retryLater(errorCode(err) === "QUEUE_UNAVAILABLE" ? "지금은 대기열에 들어갈 수 없어요. 잠시 뒤 다시 시도합니다" : "대기열에 들어가지 못했어요. 다시 시도합니다");
      } catch {
        if (alive) retryLater("네트워크 오류예요. 다시 시도합니다");
      }
    }
    async function poll() {
      try {
        const { data, error: err } = await api.GET("/concerts/{concertId}/queue/me", {
          params: { path: { concertId }, header: { "X-User-Id": user } },
        });
        if (!alive) return;
        if (data) handle(data);
        else if (errorCode(err) === "QUEUE_TICKET_NOT_FOUND") join();
        else retryLater("대기 상태를 확인하지 못했어요. 다시 시도합니다");
      } catch {
        if (alive) retryLater("네트워크 오류예요. 다시 시도합니다");
      }
    }

    join();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [user, concertId]);

  return (
    <section aria-label="대기열">
      <h2>대기열</h2>
      {notice && <p className="muted">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {status ? (
        <dl className="queue">
          <dt>내 대기 번호</dt>
          <dd data-testid="queue-number">{status.number}</dd>
          <dt>현재 입장 번호(전광판)</dt>
          <dd data-testid="queue-serving">{status.serving}</dd>
          <dt>내 앞에 남은 사람</dt>
          <dd>{status.ahead}명</dd>
        </dl>
      ) : (
        <p>번호표를 받는 중</p>
      )}
    </section>
  );
}
