import type { Seat } from "./api/client";

export type SeatRow = { label: string; seats: Seat[]; aisleAfter: number };

const SEAT_RE = /^([A-Za-z]+)(\d+)$/;

export function parseSeat(number: string): { row: string; no: number } | null {
  const m = SEAT_RE.exec(number);
  return m ? { row: m[1], no: Number(m[2]) } : null;
}

/** 열(A가 무대에 가장 가깝다)별로 묶는다. 통로는 열 좌석 수 n의 앞쪽 ceil(n/2)석 뒤. */
export function buildRows(seats: Seat[]): SeatRow[] {
  const byRow = new Map<string, { no: number; seat: Seat }[]>();
  for (const seat of seats) {
    const p = parseSeat(seat.number);
    if (!p) continue;
    const list = byRow.get(p.row) ?? [];
    list.push({ no: p.no, seat });
    byRow.set(p.row, list);
  }
  const labels = [...byRow.keys()].sort((a, b) => a.length - b.length || a.localeCompare(b));
  return labels.map((label) => {
    const sorted = byRow.get(label)!.sort((a, b) => a.no - b.no).map((x) => x.seat);
    return { label, seats: sorted, aisleAfter: Math.ceil(sorted.length / 2) };
  });
}

export type ViewStatus = "AVAILABLE" | "HELD" | "SOLD" | "MINE";

export const STATUS_TEXT: Record<ViewStatus, string> = {
  AVAILABLE: "빈 좌석",
  HELD: "선택 중",
  SOLD: "판매됨",
  MINE: "내 좌석",
};
/** 좌석 칸 안의 짧은 글자(빈 좌석은 번호만). */
export const STATUS_SHORT: Record<ViewStatus, string> = {
  AVAILABLE: "",
  HELD: "선택중",
  SOLD: "판매",
  MINE: "내 좌석",
};
