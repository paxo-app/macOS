import assert from "node:assert/strict";
import test from "node:test";

import { createGenerateHandler } from "../api/generate.js";
import { claimAICall } from "../lib/ai-call-cap.js";
import { appAccountToken } from "../lib/security.js";
import { MemoryStore, appRequest, baseConfig, createResponse, generateBody } from "./helpers.js";

const NOW = new Date("2026-09-22T03:00:00.000Z");
const DAY = "2026-09-22";
const SUBJECT = "subject-1";
const OTHER_SUBJECT = "subject-2";
const SESSION_TOKEN = "s".repeat(43);
const OTHER_SESSION_TOKEN = "t".repeat(43);
const COMPLETE = "STOP";
const TRUNCATED = "MAX_TOKENS";

function setup({ perAccount = 100, total = 100, finishReasons = [COMPLETE], clock = () => NOW, onFetch } = {}) {
  const store = new MemoryStore();
  store.installSession(SESSION_TOKEN, { subject: SUBJECT, tier: "pro" });
  store.installSession(OTHER_SESSION_TOKEN, { subject: OTHER_SUBJECT, tier: "pro" });
  const limits = { perAccount, total };
  const counter = { calls: 0 };
  const handler = createGenerateHandler({
    clock,
    configLoader: () => baseConfig({ dailyAICallLimits: limits }),
    fetcher: async () => {
      const finishReason = finishReasons[Math.min(counter.calls, finishReasons.length - 1)];
      counter.calls += 1;
      if (onFetch) onFetch();
      return {
        status: 200,
        text: async () => JSON.stringify({ candidates: [{ finishReason, content: { parts: [{ text: "③" }] } }] }),
      };
    },
    storeFactory: () => store,
  });
  return { counter, handler, limits, store };
}

function solveId(index) {
  return `11111111-2222-4333-8444-${String(index).padStart(12, "0")}`;
}

async function send(handler, { kind = "answer", id = solveId(1), token = SESSION_TOKEN } = {}) {
  const res = createResponse();
  await handler(appRequest(generateBody(kind, id), {
    headers: { authorization: `Bearer ${token}`, "content-length": "100", "x-paxo-token": "app-token" },
  }), res);
  return res;
}

function assertCapped(res) {
  assert.equal(res.statusCode, 429);
  assert.equal(JSON.parse(res.body).error.code, "daily_ai_call_cap");
}

function accountCalls(store, day = DAY, subject = SUBJECT) {
  return store.aiCalls.get(`account:${subject}:${day}`) || 0;
}

function totalCalls(store, day = DAY) {
  return store.aiCalls.get(`total:${day}`) || 0;
}

test("계정 상한을 넘은 요청은 Gemini를 부르지 않고 다른 계정은 계속 쓸 수 있다", async () => {
  const { counter, handler, store } = setup({ perAccount: 2 });
  assert.equal((await send(handler, { id: solveId(1) })).statusCode, 200);
  assert.equal((await send(handler, { id: solveId(2) })).statusCode, 200);
  assertCapped(await send(handler, { id: solveId(3) }));
  assert.equal(counter.calls, 2);
  assert.equal(totalCalls(store), 2);
  assert.equal((await send(handler, { id: solveId(4), token: OTHER_SESSION_TOKEN })).statusCode, 200);
});

test("전체 상한을 넘으면 처음 요청한 계정도 Gemini를 부르지 않는다", async () => {
  const { counter, handler, store } = setup({ total: 1 });
  assert.equal((await send(handler)).statusCode, 200);
  assertCapped(await send(handler, { id: solveId(2), token: OTHER_SESSION_TOKEN }));
  assert.equal(counter.calls, 1);
  assert.equal(accountCalls(store, DAY, OTHER_SUBJECT), 0);
});

test("정답·해설과 재시도를 모두 실제 호출 횟수로 센다", async () => {
  const { counter, handler, store } = setup({ finishReasons: [TRUNCATED, COMPLETE, TRUNCATED, COMPLETE] });
  assert.equal((await send(handler)).statusCode, 200);
  assert.equal(accountCalls(store), 2);
  assert.equal((await send(handler, { kind: "explanation" })).statusCode, 200);
  assert.equal(counter.calls, 4);
  assert.equal(accountCalls(store), 4);
  assert.equal(totalCalls(store), 4);
  assert.equal(await store.getUsage(SUBJECT, DAY), 1);
});

test("재시도 직전에 상한에 걸리면 다시 부르지 않고 차감 없이 예약을 해제한다", async () => {
  for (const cap of [{ perAccount: 1 }, { total: 1 }]) {
    const { counter, handler, store } = setup({ ...cap, finishReasons: [TRUNCATED, COMPLETE] });
    assertCapped(await send(handler));
    assert.equal(counter.calls, 1);
    assert.equal(accountCalls(store), 1);
    assert.equal(await store.getUsage(SUBJECT, DAY), 0);
    assert.equal(store.answerReservations.size, 0);
    assert.equal(store.answers.size, 0);
  }
});

test("동시에 여러 계정이 요청해도 상한만큼만 Gemini를 부른다", async () => {
  const { counter, handler } = setup({ total: 3 });
  const responses = await Promise.all(Array.from({ length: 10 }, (_, index) =>
    send(handler, { id: solveId(index), token: index % 2 ? SESSION_TOKEN : OTHER_SESSION_TOKEN })));
  assert.equal(counter.calls, 3);
  assert.equal(responses.filter((res) => res.statusCode === 200).length, 3);
  responses.filter((res) => res.statusCode !== 200).forEach(assertCapped);
});

test("상한에 막힌 정답은 무료 횟수와 풀이권을 차감하지 않고 같은 풀이를 다시 요청할 수 있다", async () => {
  for (const used of [0, 2]) {
    const { counter, handler, limits, store } = setup({ perAccount: 0 });
    store.installSession(SESSION_TOKEN, { subject: SUBJECT, tier: "free" });
    store.wallets.set(`Production:${appAccountToken(SUBJECT)}`, 5);
    store.usage.set(`${SUBJECT}:${DAY}`, used);
    assertCapped(await send(handler));
    assert.equal(counter.calls, 0);
    assert.equal(await store.getUsage(SUBJECT, DAY), used);
    assert.equal(await store.getCreditBalance(SUBJECT), 5);
    assert.equal(store.answerReservations.size + store.creditReservations.size, 0);
    limits.perAccount = 1;
    assert.equal((await send(handler)).statusCode, 200);
    assert.equal(await store.getCreditBalance(SUBJECT), used === 0 ? 5 : 4);
  }
});

test("상한에 막힌 해설은 확정하지 않아 초기화 뒤 다시 요청할 수 있다", async () => {
  let now = NOW;
  const { counter, handler, store } = setup({ perAccount: 1, clock: () => now });
  assert.equal((await send(handler)).statusCode, 200);
  assertCapped(await send(handler, { kind: "explanation" }));
  assert.equal(store.explanationReservations.size, 0);
  assert.equal(store.explanations.size, 0);
  assert.equal(counter.calls, 1);
  now = new Date("2026-09-22T21:00:00.000Z");
  assert.equal((await send(handler, { kind: "explanation" })).statusCode, 200);
  assert.equal(await store.getUsage(SUBJECT, DAY), 1);
});

test("상한은 자정에 유지되고 오전 6시(한국 시간) 정각에 초기화된다", async () => {
  let now = new Date("2026-09-21T14:59:59.999Z");
  const { handler } = setup({ perAccount: 1, total: 1, clock: () => now });
  assert.equal((await send(handler, { id: solveId(1) })).statusCode, 200);
  for (const instant of ["2026-09-21T15:00:00.000Z", "2026-09-21T20:59:59.999Z"]) {
    now = new Date(instant);
    assertCapped(await send(handler, { id: solveId(2) }));
  }
  now = new Date("2026-09-21T21:00:00.000Z");
  assert.equal((await send(handler, { id: solveId(2) })).statusCode, 200);
});

test("오전 6시를 넘겨 재시도한 호출은 실제로 부른 날짜에 센다", async () => {
  let now = new Date("2026-09-21T20:59:59.999Z");
  const { handler, store } = setup({
    clock: () => now,
    finishReasons: [TRUNCATED, COMPLETE],
    onFetch: () => { now = new Date("2026-09-21T21:00:00.000Z"); },
  });
  assert.equal((await send(handler)).statusCode, 200);
  assert.equal(accountCalls(store, "2026-09-21"), 1);
  assert.equal(accountCalls(store, "2026-09-22"), 1);
  assert.equal(await store.getUsage(SUBJECT, "2026-09-21"), 1);
});

test("횟수를 확인할 수 없으면 첫 호출과 재시도 모두 Gemini를 부르지 않고 차감하지 않는다", async () => {
  for (const healthyClaims of [0, 1]) {
    const { counter, handler, store } = setup({ finishReasons: [TRUNCATED, COMPLETE] });
    const claim = store.claimAICall.bind(store);
    let claims = 0;
    store.claimAICall = async (...args) => {
      claims += 1;
      if (claims > healthyClaims) throw new Error("redis unavailable");
      return claim(...args);
    };
    const res = await send(handler);
    assert.equal(res.statusCode, 503);
    assert.equal(JSON.parse(res.body).error.code, "service_unavailable");
    assert.equal(counter.calls, healthyClaims);
    assert.equal(await store.getUsage(SUBJECT, DAY), 0);
    assert.equal(store.answerReservations.size, 0);
  }
});

test("알 수 없는 확인 결과는 허용으로 보지 않는다", async () => {
  const store = { claimAICall: async () => ({ allowed: false, reason: "undefined" }) };
  await assert.rejects(claimAICall(store, SUBJECT, { perAccount: 1, total: 1 }, NOW), { status: 503 });
});
