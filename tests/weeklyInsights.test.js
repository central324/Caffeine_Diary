const test = require('node:test');
const assert = require('node:assert/strict');
const { generateWeeklyInsight } = require('../server/services/weeklyInsights');

const days = [
  { date: '2026-12-01', drinks: ['18:00'], caffeineMg: 150, refreshScore: 2, sleepDifficulty: true },
  { date: '2026-12-02', drinks: ['14:00'], caffeineMg: 100, refreshScore: 4, sleepDifficulty: false },
  { date: '2026-12-03', drinks: [], caffeineMg: 0, refreshScore: 5, sleepDifficulty: false },
];

test('AI 리포트는 서버 통계를 전달하고 출처를 구분한다', async () => {
  let prompt;
  const result = await generateWeeklyInsight(days, { source: 'sample', chat: async (input) => {
    prompt = JSON.parse(input.user);
    return { observation: '비교 기록이 적어 추가 관찰이 필요합니다.', suggestion: '섭취 시각과 다음 날 개운함을 함께 기록해 보세요.' };
  } });
  assert.equal(prompt.source, 'sample');
  assert.equal(prompt.stats.averageCaffeineMg, 83);
  assert.equal(prompt.stats.averageCutoff, '14:00');
  assert.equal(prompt.stats.difficultyRates.after18.rate, 100);
  assert.equal(prompt.stats.difficultyRates.noAfter18.totalDays, 2);
  assert.equal(result.mode, 'ai');
  assert.match(result.summary, /3일/);
  assert.equal('drinks' in prompt, false);
});

test('키 없음·429·네트워크 오류 등은 수치 기반 요약으로 복구하고 오류 원문을 숨긴다', async () => {
  for (const code of ['NOT_CONFIGURED', 'RATE_LIMITED', 'UPSTREAM', 'AUTH']) {
    const result = await generateWeeklyInsight(days, { chat: async () => { throw Object.assign(new Error('secret-key'), { code }); } });
    assert.equal(result.mode, 'rules');
    assert.match(result.summary, /1일 중 1일/);
    assert.equal(JSON.stringify(result).includes('secret-key'), false);
  }
});

test('LLM 응답 지연·잘못된 응답도 기본 요약으로 복구한다', async () => {
  const delayed = await generateWeeklyInsight(days, { chat: () => new Promise(() => {}), timeoutMs: 10 });
  assert.equal(delayed.mode, 'rules');
  for (const output of [null, {}, { observation: '', suggestion: 'x' }, { observation: 'x'.repeat(401), suggestion: 'x' }]) {
    assert.equal((await generateWeeklyInsight(days, { chat: async () => output })).mode, 'rules');
  }
});

test('빈 기록은 외부 호출 없이 데이터 부족으로 안내한다', async () => {
  const result = await generateWeeklyInsight([], { chat: () => assert.fail('외부 호출 금지') });
  assert.equal(result.reason, 'NO_DATA');
  assert.equal(result.stats.averageRefreshScore, null);
  assert.match(result.summary, /쌓이면/);
});

test('한쪽 그룹이 없을 때 0%로 오해시키지 않는다', async () => {
  const result = await generateWeeklyInsight(days.slice(0, 1), { chat: async () => { throw new Error('offline'); } });
  assert.equal(result.stats.difficultyRates.noAfter18.rate, null);
  assert.match(result.summary, /비교 자료는 없습니다/);
  assert.equal(result.stats.averageCutoff, null);
});
