import createClient from "openapi-fetch";
import type { components, paths } from "./schema";

export const api = createClient<paths>({ baseUrl: "/api" });

// 모든 요청(인증이 필요 없는 경로 포함)에 ?user= 값을 X-User-Id로 붙인다. 속도 제한이 사용자별이기 때문.
api.use({
  onRequest({ request }) {
    const user = (new URLSearchParams(window.location.search).get("user") ?? "").trim();
    if (user) request.headers.set("X-User-Id", user);
    return request;
  },
});

export type Concert = components["schemas"]["Concert"];
export type Seat = components["schemas"]["Seat"];
export type SeatStatus = components["schemas"]["SeatStatus"];
export type Hold = components["schemas"]["Hold"];
export type Booking = components["schemas"]["Booking"];
export type QueueStatus = components["schemas"]["QueueStatus"];
export type ApiError = components["schemas"]["Error"];

/** 응답 본문이 계약의 Error 모양이면 code를 돌려준다. */
export function errorCode(error: unknown): ApiError["code"] | undefined {
  if (error && typeof error === "object" && "code" in error) return (error as ApiError).code;
  return undefined;
}
