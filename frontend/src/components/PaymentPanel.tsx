import { useRef, useState, type MutableRefObject } from "react";
import { api, type Booking, type Concert } from "../api/client";
import type { MyHold } from "./SeatMapView";

type Props = {
  user: string;
  concert: Concert;
  hold: MyHold | null;
  alertMsg: string | null;
  booking: Booking | null;
  keyRef: MutableRefObject<string | null>;
  seatNumberOf: (seatId: string) => string;
  onBooking: (b: Booking | null) => void;
  onAlert: (m: string | null) => void;
  onHoldLost: (message: string) => void;
  onSettled: (b: Booking) => void;
};

const FINAL_TEXT: Record<Booking["status"], string> = {
  PENDING: "결제 대기 중이에요",
  CONFIRMED: "예매가 확정되었습니다",
  FAILED: "결제에 실패했어요",
  REFUND_REQUIRED: "홀드 시간이 지나 좌석을 확보하지 못했어요. 환불 예정입니다",
};

export function PaymentPanel(p: Props) {
  const { user, concert, hold, booking, keyRef } = p;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function guarded(fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const pay = () =>
    guarded(async () => {
      if (!hold) return;
      p.onAlert(null);
      // 같은 시도를 다시 보내면 같은 키. FAILED 뒤 새 결제는 아래에서 키를 비워 새로 만든다.
      const key = (keyRef.current ??= crypto.randomUUID());
      try {
        const { data, error, response } = await api.POST("/bookings", {
          params: { header: { "X-User-Id": user, "Idempotency-Key": key } },
          body: { seat_id: hold.seatId },
        });
        if (data) {
          p.onBooking(data);
          if (data.status !== "PENDING") p.onSettled(data);
          return;
        }
        const code = error?.code;
        if (response.status === 409 && (code === "HOLD_EXPIRED" || code === "HOLD_REQUIRED")) {
          p.onHoldLost("홀드 시간이 끝났어요. 좌석을 다시 골라 주세요");
        } else if (response.status === 403 && code === "HOLD_NOT_OWNED") {
          p.onHoldLost("내가 잡은 좌석이 아니에요. 좌석을 다시 골라 주세요");
        } else if (response.status === 409 && code === "SEAT_ALREADY_SOLD") {
          p.onHoldLost("방금 다른 분이 선택했어요");
        } else if (response.status === 429) {
          p.onAlert(`요청이 많아요. ${Number(response.headers.get("Retry-After")) || 1}초 뒤에 다시 눌러 주세요`);
        } else {
          p.onAlert("결제 요청이 실패했어요. 결제하기를 다시 눌러 주세요");
        }
      } catch {
        p.onAlert("네트워크 오류로 결제 요청이 실패했어요. 결제하기를 다시 눌러 주세요");
      }
    });

  const callback = (result: "SUCCEEDED" | "FAILED") =>
    guarded(async () => {
      if (!booking) return;
      p.onAlert(null);
      try {
        const cb = await api.POST("/payments/callback", { body: { booking_id: booking.id, result } });
        if (!cb.data) {
          p.onAlert("결제 결과를 전달하지 못했어요. 다시 눌러 주세요");
          return;
        }
        let latest: Booking = cb.data;
        const got = await api.GET("/bookings/{bookingId}", {
          params: { path: { bookingId: booking.id }, header: { "X-User-Id": user } },
        });
        if (got.data) latest = got.data;
        if (latest.status === "FAILED") keyRef.current = null; // 다음 결제는 새 시도 → 새 키
        p.onSettled(latest);
      } catch {
        p.onAlert("네트워크 오류로 결제 결과를 전달하지 못했어요. 다시 눌러 주세요");
      }
    });

  const showPay = hold && (!booking || booking.status === "FAILED");
  const showMock = hold && booking?.status === "PENDING";

  return (
    <div className="payment">
      {p.alertMsg && <p role="alert">{p.alertMsg}</p>}
      {booking && (
        <div className="booking">
          <p data-testid="booking-status">{FINAL_TEXT[booking.status]}</p>
          {booking.status === "CONFIRMED" && (
            <dl>
              <dt>공연</dt>
              <dd>{concert.title}</dd>
              <dt>좌석</dt>
              <dd>{p.seatNumberOf(booking.seat_id)}</dd>
              <dt>예매 번호</dt>
              <dd data-testid="booking-id">{booking.id}</dd>
            </dl>
          )}
        </div>
      )}
      {showPay && (
        <button type="button" className="primary" disabled={busy} onClick={pay}>
          결제하기
        </button>
      )}
      {showMock && (
        <div className="mock">
          <p className="muted">모의 결제사 — 결과를 골라 주세요</p>
          <button type="button" disabled={busy} onClick={() => callback("SUCCEEDED")}>
            결제 성공
          </button>{" "}
          <button type="button" disabled={busy} onClick={() => callback("FAILED")}>
            결제 실패
          </button>
        </div>
      )}
    </div>
  );
}
