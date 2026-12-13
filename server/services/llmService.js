/* LLM 호출 서비스
 *
 * OpenAI 호환 Chat Completions API를 사용한다. 기본값은 Gemini API의 OpenAI 호환 주소.
 *   LLM_API_KEY   (필수) 없으면 LLM 기능만 꺼짐
 *   LLM_BASE_URL  (선택) 기본: https://generativelanguage.googleapis.com/v1beta/openai
 *   LLM_MODEL     (선택) 기본: gemini-2.5-flash  — 사용 가능한 모델명은 AI Studio에서 확인
 *   LLM_TIMEOUT_MS(선택) 기본: 15000
 *
 * 에러는 LlmError(code)로 통일해서, 라우터가 사용자 안내 문구와 HTTP 상태를 고른다.
 *   NOT_CONFIGURED | RATE_LIMITED | TIMEOUT | AUTH | CONFIG | UPSTREAM | BAD_OUTPUT
 */

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const DEFAULT_MODEL = 'gemini-2.5-flash';
const DEFAULT_TIMEOUT_MS = 15000;

class LlmError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function getConfig() {
  return {
    apiKey: process.env.LLM_API_KEY || '',
    baseUrl: (process.env.LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    model: process.env.LLM_MODEL || DEFAULT_MODEL,
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  };
}

function isLlmConfigured() {
  return Boolean(getConfig().apiKey);
}

// 모델 응답 문자열에서 JSON 객체만 꺼냄 (```json 코드블록, 앞뒤 설명문 허용)
function extractJson(text) {
  if (typeof text !== 'string') throw new LlmError('BAD_OUTPUT', '응답이 비어 있습니다.');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new LlmError('BAD_OUTPUT', 'JSON을 찾지 못했습니다.');
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (err) {
    throw new LlmError('BAD_OUTPUT', 'JSON 형식이 올바르지 않습니다.');
  }
}

/**
 * system/user 메시지를 보내고 JSON 객체를 돌려받는다.
 * @param {{ system: string, user: string, fetchImpl?: typeof fetch }} params
 */
async function chatJson({ system, user, fetchImpl = fetch }) {
  const config = getConfig();
  if (!config.apiKey) throw new LlmError('NOT_CONFIGURED', 'LLM_API_KEY가 설정되지 않았습니다.');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  let response;
  try {
    response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw new LlmError('TIMEOUT', 'LLM 응답 시간이 초과되었습니다.');
    throw new LlmError('UPSTREAM', `LLM 서버에 연결하지 못했습니다: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    if (response.status === 429) throw new LlmError('RATE_LIMITED', 'LLM 사용량 한도를 초과했습니다.');
    if (response.status === 401 || response.status === 403) throw new LlmError('AUTH', 'LLM API 키가 올바르지 않습니다.');
    if (response.status === 404) throw new LlmError('CONFIG', `모델(${config.model}) 또는 주소를 찾을 수 없습니다.`);
    throw new LlmError('UPSTREAM', `LLM 서버 오류 (${response.status})`);
  }

  const data = await response.json().catch(() => null);
  const content = data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : null;
  return extractJson(content);
}

// ------------------------------------------------------------
// 자연어 섭취 기록 파싱
// ------------------------------------------------------------

const PARSE_SYSTEM_PROMPT = [
  '너는 카페인 섭취 기록을 추출하는 파서다. 반드시 JSON 객체 하나만 출력하고 다른 말은 하지 않는다.',
  '출력 형식: {"items":[{"drinkId":string|null,"drinkName":string,"caffeineMg":number|null,"time":"HH:MM","dayOffset":0|-1,"quantity":number}]}',
  '규칙:',
  '- 사용자가 마셨다고 한 카페인 음료만 추출한다. 카페인 음료가 없으면 {"items":[]}.',
  '- 주어진 음료 DB에서 가장 알맞은 id를 drinkId로 고른다. DB에 없으면 drinkId는 null, drinkName은 사용자 표현, caffeineMg는 일반적인 추정치(모르면 null).',
  '- 줄임말: 스벅=스타벅스, 아아=아이스 아메리카노, 뜨아=따뜻한 아메리카노. 아이스/핫은 카페인이 같으므로 같은 사이즈 아메리카노로 본다.',
  '- 스타벅스 사이즈 언급이 없으면 Tall로 본다. 브랜드 언급 없는 아메리카노는 일반 기준 항목을 고른다.',
  '- time은 24시간 HH:MM. "4시"처럼 오전/오후가 없으면 문맥상 자연스러운 쪽(낮 1~7시는 오후)으로. 아침 08:00, 점심 12:30, 저녁 18:30, 밤 21:00, "방금/지금"은 현재 시각.',
  '- "어제"는 dayOffset -1, 그 외 0.',
  '- quantity는 잔 수(기본 1).',
].join('\n');

function buildParseUserPrompt(text, drinks, nowKst) {
  const drinkLines = drinks
    .map((d) => `- ${d.id} | ${d.name} | ${d.size || ''} | ${d.caffeineMg}mg`)
    .join('\n');
  return `현재 시각(한국): ${nowKst}\n음료 DB (id | 이름 | 용량 | 카페인):\n${drinkLines}\n\n사용자 문장: """${text}"""`;
}

/**
 * 자연어 문장 → LLM 원본 JSON (검증 전). 검증은 shared/parseIntake.js의 normalizeParsedIntake.
 */
async function parseIntakeText(text, drinks, { now = new Date(), fetchImpl } = {}) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString();
  const nowKst = `${kst.slice(0, 10)} ${kst.slice(11, 16)}`;
  return chatJson({
    system: PARSE_SYSTEM_PROMPT,
    user: buildParseUserPrompt(text, drinks, nowKst),
    fetchImpl,
  });
}

module.exports = {
  LlmError,
  isLlmConfigured,
  chatJson,
  extractJson,
  parseIntakeText,
};
