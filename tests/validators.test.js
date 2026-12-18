const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidIsoDateTime, validateIntake } = require('../shared/validators');

test('존재하지 않는 섭취 날짜를 거부한다', () => {
  for (const value of [
    '2026-02-30T14:30:00+09:00',
    '2026-04-31T14:30:00+09:00',
    '2025-02-29T14:30:00Z',
    '1900-02-29T23:30:00-05:00',
  ]) {
    assert.equal(isValidIsoDateTime(value), false, value);
  }
});

test('윤년과 정상 날짜, 기존 ISO 형식을 허용한다', () => {
  for (const value of [
    '2024-02-29T00:30:00+09:00',
    '2000-02-29T23:30:00-05:00',
    '2026-04-30T14:30Z',
    '2026-12-31T23:59:59.123+09:00',
  ]) {
    assert.equal(isValidIsoDateTime(value), true, value);
  }
});

test('잘못된 시각과 오프셋 없는 입력은 계속 거부한다', () => {
  for (const value of [
    '2026-04-30T14:60:00+09:00',
    '2026-04-30T14:30:00',
    '2026-04-30T14:30:00+25:00',
    null,
  ]) {
    assert.equal(isValidIsoDateTime(value), false, String(value));
  }
});

test('섭취 기록 검증은 잘못된 날짜를 거부하고 정상 시각을 보존한다', () => {
  const drinks = [{ id: 'coffee', name: '커피', caffeineMg: 100 }];

  for (const input of [
    { drinkId: 'coffee' },
    { drinkName: '커피', caffeineMg: 100 },
  ]) {
    const invalid = validateIntake({
      ...input,
      intakeTime: '2026-04-31T14:30:00+09:00',
    }, drinks);

    assert.equal(invalid.ok, false);
    assert.ok(invalid.errors.some((error) => error.includes('intakeTime')));

    const intakeTime = '2024-02-29T00:30:00+09:00';
    const valid = validateIntake({ ...input, intakeTime }, drinks);

    assert.equal(valid.ok, true);
    assert.equal(valid.value.intakeTime, intakeTime);
  }
});