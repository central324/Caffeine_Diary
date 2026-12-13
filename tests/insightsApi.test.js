const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const router = require('../server/routes/statistics');

test('통계 API: 선택 주간 기본 요약, 입력 오류, 없는 주간', async () => {
  delete process.env.LLM_API_KEY;
  const app = express();
  app.use(express.json());
  app.use('/api/statistics', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/statistics`;
  const post = (body) => fetch(`${base}/insights`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const sample = await (await fetch(`${base}?source=sample`)).json();
    const week = sample.weeks[0];
    const response = await post({ source: 'sample', startDate: week.startDate });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.mode, 'rules');
    assert.equal(data.source, 'sample');
    assert.equal(data.stats.days, 7);
    assert.equal(data.stats.averageCutoff, week.averageCutoff);
    assert.deepEqual(data.stats.difficultyRates, week.difficultyRates);
    assert.equal((await post({ source: 'sample', startDate: '1900-01-01' })).status, 404);
    assert.equal((await post({ source: 'invalid', startDate: week.startDate })).status, 400);
    assert.equal((await post({ source: 'sample', startDate: ['invalid'] })).status, 400);
    assert.equal((await fetch(`${base}?source=actual`)).status, 200);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
