const assert = require("node:assert/strict");
const { chatJson, extractJson, parseIntakeText, isLlmConfigured, LlmError } = require("../server/services/llmService");

const okResponse = (content) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) });
const errResponse = (status) => ({ ok: false, status, json: async () => ({}) });

(async () => {
  // 1. 키가 없으면 NOT_CONFIGURED (외부 호출 없음)
  delete process.env.LLM_API_KEY;
  assert.equal(isLlmConfigured(), false);
  await assert.rejects(chatJson({ system: "s", user: "u", fetchImpl: () => assert.fail("호출되면 안 됨") }), (e) => e.code === "NOT_CONFIGURED");

  process.env.LLM_API_KEY = "test-key";
  process.env.LLM_MODEL = "test-model";
  process.env.LLM_BASE_URL = "https://llm.example.com/v1/";

  // 2. 요청 형식: 주소, 인증 헤더, 모델, 메시지
  let captured;
  const fetchOk = async (url, options) => {
    captured = { url, options, body: JSON.parse(options.body) };
    return okResponse('```json\n{"items":[{"drinkId":"hot6-250","time":"16:00"}]}\n```');
  };
  const drinks = [{ id: "hot6-250", name: "핫식스", size: "250ml", caffeineMg: 62 }];
  const raw = await parseIntakeText("4시에 핫식스", drinks, { now: new Date("2026-12-08T12:00:00Z"), fetchImpl: fetchOk });
  assert.deepEqual(raw, { items: [{ drinkId: "hot6-250", time: "16:00" }] });
  assert.equal(captured.url, "https://llm.example.com/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, "Bearer test-key");
  assert.equal(captured.body.model, "test-model");
  assert.equal(captured.body.messages[0].role, "system");
  assert.ok(captured.body.messages[1].content.includes("2026-12-08 21:00"));
  assert.ok(captured.body.messages[1].content.includes("hot6-250"));
  assert.ok(captured.body.messages[1].content.includes("4시에 핫식스"));

  // 3. 상태 코드 → 에러 코드
  for (const [status, code] of [[429, "RATE_LIMITED"], [401, "AUTH"], [404, "CONFIG"], [500, "UPSTREAM"]]) {
    await assert.rejects(chatJson({ system: "s", user: "u", fetchImpl: async () => errResponse(status) }), (e) => e instanceof LlmError && e.code === code);
  }

  // 4. 네트워크 실패, 타임아웃
  await assert.rejects(chatJson({ system: "s", user: "u", fetchImpl: async () => { throw new Error("ECONNRESET"); } }), (e) => e.code === "UPSTREAM");
  process.env.LLM_TIMEOUT_MS = "50";
  const hang = (url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  });
  await assert.rejects(chatJson({ system: "s", user: "u", fetchImpl: hang }), (e) => e.code === "TIMEOUT");

  // 5. JSON 추출
  assert.deepEqual(extractJson('설명입니다 {"items":[]} 끝'), { items: [] });
  assert.throws(() => extractJson("JSON 없음"), (e) => e.code === "BAD_OUTPUT");
  assert.throws(() => extractJson("{깨진 json}"), (e) => e.code === "BAD_OUTPUT");
  await assert.rejects(chatJson({ system: "s", user: "u", fetchImpl: async () => okResponse(null) }), (e) => e.code === "BAD_OUTPUT");

  for (const k of ["LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL", "LLM_TIMEOUT_MS"]) delete process.env[k];
  console.log("llmService tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
