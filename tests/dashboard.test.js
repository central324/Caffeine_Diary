const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// 브라우저 이벤트를 통해 실제 대시보드 스크립트를 실행합니다.
async function dashboard(postResponse) {
  function element() {
    return { hidden: false, value: '0', textContent: '', events: {},
      classList: { toggle() {} }, append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {},
      addEventListener(name, handler) { this.events[name] = handler; } };
  }
  const nodes = new Map();
  const document = { events: {}, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }, createElement: element, createElementNS: element,
  addEventListener(name, handler) { this.events[name] = handler; } };
  const week = { startDate: '2026-12-01', endDate: '2026-12-07', averageCutoff: '14:00',
    difficultyRates: { after18: { totalDays: 0, difficultDays: 0, rate: null }, noAfter18: { totalDays: 1, difficultDays: 0, rate: 0 } },
    days: [{ date: '2026-12-01', sleepDate: '2026-12-02', caffeineMg: 100, refreshScore: 4, sleepDifficulty: false }] };
  let loads = 0;
  const fetch = async (url, options) => {
    if (options?.method === 'POST') return postResponse();
    loads++;
    return { ok: true, json: async () => ({ source: 'actual', message: '실제 기록', weeks: [week] }) };
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/dashboard.js'), 'utf8'), {
    document, fetch, AbortController, setTimeout, clearTimeout,
  });
  document.events.DOMContentLoaded();
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  await flush();
  return { node: (id) => nodes.get(id), document, flush, loads: () => loads };
}

test('리포트 서버 네트워크 오류에도 표시된 통계로 기본 요약을 제공한다', async () => {
  const d = await dashboard(() => { throw new Error('network'); });
  await d.node('generate-insight-btn').events.click();
  assert.equal(d.node('insight-result').hidden, false);
  assert.match(d.node('insight-mode').textContent, /기본 통계 요약/);
  assert.match(d.node('insight-summary').textContent, /14:00/);
  assert.match(d.node('insight-summary').textContent, /비교 자료는 없습니다/);
  assert.equal(d.node('generate-insight-btn').disabled, false);
});

test('주간 변경 후 늦게 도착한 이전 AI 응답은 표시하지 않는다', async () => {
  let finish;
  const d = await dashboard(() => new Promise((resolve) => { finish = resolve; }));
  const pending = d.node('generate-insight-btn').events.click();
  await d.flush();
  d.node('dashboard-week-select').events.change();
  finish({ ok: true, json: async () => ({ mode: 'ai', summary: '오래된 응답', note: '' }) });
  await pending;
  assert.equal(d.node('insight-result').hidden, true);
  assert.notEqual(d.node('insight-summary')?.textContent, '오래된 응답');
});

test('document에서 발생한 기록 변경 이벤트를 구독해 통계를 갱신한다', async () => {
  const d = await dashboard(() => { throw new Error('unused'); });
  assert.equal(d.loads(), 1);
  await d.document.events['caffeine:records-changed']();
  await d.flush();
  assert.equal(d.loads(), 2);
});
