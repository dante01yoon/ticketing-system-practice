const KST = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
});
const WEEKDAY: Record<string, string> = { Sun: "일", Mon: "월", Tue: "화", Wed: "수", Thu: "목", Fri: "금", Sat: "토" };

/** 한국 시간(Asia/Seoul)으로 「6월 2일(일) 오전 3:00」 꼴. 브라우저 시간대·로캘과 무관. */
export function formatKst(iso: string): string {
  const p: Record<string, string> = {};
  for (const part of KST.formatToParts(new Date(iso))) p[part.type] = part.value;
  const h = Number(p.hour) % 24;
  return `${p.month}월 ${p.day}일(${WEEKDAY[p.weekday] ?? p.weekday}) ${h < 12 ? "오전" : "오후"} ${h % 12 || 12}:${p.minute}`;
}
