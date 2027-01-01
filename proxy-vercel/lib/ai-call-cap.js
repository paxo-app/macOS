import { HttpError } from "./errors.js";
import { seoulUsageWindow } from "./security.js";

// 모든 생성 기능이 같은 기준으로 비용을 세도록 Gemini를 부르기 직전마다, 재시도에도 다시 호출한다.
// 풀이 횟수 차감과는 별개이며, 호출이 실패해도 비용이 생겼을 수 있어 되돌리지 않는다.
async function claimAICall(store, subject, limits, now) {
  const { day } = seoulUsageWindow(now);
  const claim = await store.claimAICall(subject, day, limits);
  if (claim.allowed) return;
  if (claim.reason === "account_cap" || claim.reason === "total_cap") {
    throw new HttpError(429, "daily_ai_call_cap", "daily AI call cap reached");
  }
  throw new HttpError(503, "service_unavailable", "service unavailable");
}

export { claimAICall };
