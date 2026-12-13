/* 자연어 카페인 입력 파싱 결과 검증·정규화 (담당 B)
 *
 * README 계산 규칙 "자연어 카페인 입력 파싱 지원 함수":
 * LLM이 돌려준 JSON을 그대로 믿지 않고, 음료 DB와 대조해 저장 가능한 형식으로 바꾼다.
 *
 * LLM 출력 규격 (llmService 프롬프트와 동일)
 *   { "items": [ { "drinkId": "starbucks-americano-tall" | null,
 *                  "drinkName": "스벅 아아 톨",
 *                  "caffeineMg": 150 | null,      // DB에 없을 때만 참고용 추정치
 *                  "time": "12:00",               // 24시간 HH:MM
 *                  "dayOffset": 0 | -1,           // 오늘 0, 어제 -1
 *                  "quantity": 1 } ] }
 *
 * 정규화 결과 (프론트 확인 화면용)
 *   { items: [ { drinkId, drinkName, caffeineMg, suggestedMg, intakeTime, needsCaffeineInput } ],
 *     warnings: [string] }
 *   - DB에 있는 음료: 이름·함량은 DB 값 사용 (LLM 추정치 무시)
 *   - DB에 없는 음료: caffeineMg = null, needsCaffeineInput = true → 사용자가 직접 입력
 */

const MAX_ITEMS = 10;
const MAX_QUANTITY = 5;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

class ParseFormatError extends Error {}

function kstNow(now) {
  const iso = new Date(now.getTime() + KST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

function kstDateWithOffset(now, dayOffset) {
  const d = new Date(now.getTime() + KST_OFFSET_MS + dayOffset * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

// "9:05" → "09:05", 범위 밖이면 null
function normalizeTime(value) {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

function isPlausibleMg(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1000;
}

/**
 * @param {unknown} raw     LLM이 돌려준 JSON 객체
 * @param {object[]} drinks 음료 DB (drinks.json)
 * @param {Date} now
 */
function normalizeParsedIntake(raw, drinks, now = new Date()) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) {
    throw new ParseFormatError('items 배열이 없는 응답입니다.');
  }

  const warnings = [];
  const items = [];
  const current = kstNow(now);
  let source = raw.items;

  if (source.length > MAX_ITEMS) {
    warnings.push(`항목이 너무 많아 앞의 ${MAX_ITEMS}개만 가져왔습니다.`);
    source = source.slice(0, MAX_ITEMS);
  }

  source.forEach((item) => {
    if (!item || typeof item !== 'object') return;

    const drink = typeof item.drinkId === 'string' ? drinks.find((d) => d.id === item.drinkId) : undefined;
    const rawName = typeof item.drinkName === 'string' ? item.drinkName.trim().slice(0, 40) : '';
    const label = drink ? drink.name : rawName;
    if (!label) {
      warnings.push('음료 이름을 알 수 없는 항목은 제외했습니다.');
      return;
    }

    let time = normalizeTime(item.time);
    if (!time) {
      time = current.time;
      warnings.push(`'${label}'의 시각을 알 수 없어 현재 시각(${time})으로 넣었습니다. 확인해 주세요.`);
    }

    const dayOffset = item.dayOffset === -1 ? -1 : 0;
    const intakeTime = `${kstDateWithOffset(now, dayOffset)}T${time}:00+09:00`;
    if (Date.parse(intakeTime) > now.getTime() + FUTURE_TOLERANCE_MS) {
      warnings.push(`'${label}' 시각(${time})이 아직 오지 않은 시각입니다. 확인해 주세요.`);
    }

    const quantity = Number.isInteger(item.quantity) && item.quantity >= 1
      ? Math.min(item.quantity, MAX_QUANTITY)
      : 1;

    const normalized = drink
      ? {
        drinkId: drink.id,
        drinkName: drink.name,
        caffeineMg: drink.caffeineMg,
        suggestedMg: null,
        intakeTime,
        needsCaffeineInput: false,
      }
      : {
        drinkId: null,
        drinkName: rawName,
        caffeineMg: null,
        suggestedMg: isPlausibleMg(item.caffeineMg) ? item.caffeineMg : null,
        intakeTime,
        needsCaffeineInput: true,
      };

    for (let i = 0; i < quantity; i += 1) items.push({ ...normalized });
  });

  if (items.some((i) => i.needsCaffeineInput)) {
    warnings.push('음료 DB에 없는 항목은 카페인 함량을 직접 확인해 입력해 주세요.');
  }

  return { items, warnings: [...new Set(warnings)] };
}

module.exports = {
  MAX_ITEMS,
  ParseFormatError,
  normalizeTime,
  normalizeParsedIntake,
};
