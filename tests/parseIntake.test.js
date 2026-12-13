const assert = require("node:assert/strict");
const { normalizeParsedIntake, normalizeTime, ParseFormatError } = require("../shared/parseIntake");

const drinks = [
  { id: "starbucks-americano-tall", name: "스타벅스 아메리카노 Tall", caffeineMg: 150 },
  { id: "hot6-250", name: "핫식스", caffeineMg: 62 },
];
// 2026-12-08 21:00 KST
const now = new Date("2026-12-08T12:00:00Z");

// 1. DB 매칭: 이름·함량은 DB 값 (LLM 추정치 무시), KST 오프셋 시각
let r = normalizeParsedIntake({
  items: [
    { drinkId: "starbucks-americano-tall", drinkName: "스벅 아아", caffeineMg: 999, time: "12:00", dayOffset: 0, quantity: 1 },
    { drinkId: "hot6-250", drinkName: "핫식스", time: "16:00" },
  ],
}, drinks, now);
assert.deepEqual(r.items, [
  { drinkId: "starbucks-americano-tall", drinkName: "스타벅스 아메리카노 Tall", caffeineMg: 150, suggestedMg: null, intakeTime: "2026-12-08T12:00:00+09:00", needsCaffeineInput: false },
  { drinkId: "hot6-250", drinkName: "핫식스", caffeineMg: 62, suggestedMg: null, intakeTime: "2026-12-08T16:00:00+09:00", needsCaffeineInput: false },
]);
assert.deepEqual(r.warnings, []);

// 2. DB에 없는 음료: 함량 직접 입력 필요, 추정치는 참고용(suggestedMg)
r = normalizeParsedIntake({ items: [{ drinkId: "없는id", drinkName: "편의점 커피", caffeineMg: 120, time: "9:05" }] }, drinks, now);
assert.equal(r.items[0].drinkId, null);
assert.equal(r.items[0].caffeineMg, null);
assert.equal(r.items[0].suggestedMg, 120);
assert.equal(r.items[0].needsCaffeineInput, true);
assert.equal(r.items[0].intakeTime, "2026-12-08T09:05:00+09:00");
assert.ok(r.warnings.some((w) => w.includes("직접")));

// 3. 어제, 잔 수만큼 펼치기(최대 5), 미래 시각 경고, 시각 없으면 현재 시각
r = normalizeParsedIntake({
  items: [
    { drinkId: "hot6-250", time: "23:00", dayOffset: -1, quantity: 2 },
    { drinkId: "hot6-250", time: "23:30" },
    { drinkId: "starbucks-americano-tall", quantity: 99 },
  ],
}, drinks, now);
assert.equal(r.items[0].intakeTime, "2026-12-07T23:00:00+09:00");
assert.equal(r.items.filter((i) => i.drinkId === "hot6-250").length, 3);
assert.equal(r.items.filter((i) => i.drinkId === "starbucks-americano-tall").length, 5);
assert.equal(r.items.at(-1).intakeTime, "2026-12-08T21:00:00+09:00");
assert.ok(r.warnings.some((w) => w.includes("아직 오지 않은")));
assert.ok(r.warnings.some((w) => w.includes("현재 시각")));

// 4. 이름 없는 항목 제외, 빈 결과, 항목 수 제한
assert.equal(normalizeParsedIntake({ items: [{ drinkId: null, drinkName: "  " }] }, drinks, now).items.length, 0);
assert.deepEqual(normalizeParsedIntake({ items: [] }, drinks, now), { items: [], warnings: [] });
r = normalizeParsedIntake({ items: Array.from({ length: 15 }, () => ({ drinkId: "hot6-250", time: "10:00" })) }, drinks, now);
assert.equal(r.items.length, 10);

// 5. 형식이 틀리면 ParseFormatError
assert.throws(() => normalizeParsedIntake(null, drinks, now), ParseFormatError);
assert.throws(() => normalizeParsedIntake({ items: "x" }, drinks, now), ParseFormatError);

// 6. 시각 정규화
assert.equal(normalizeTime("7:30"), "07:30");
assert.equal(normalizeTime("24:00"), null);
assert.equal(normalizeTime("오후 3시"), null);

console.log("parseIntake tests passed");
