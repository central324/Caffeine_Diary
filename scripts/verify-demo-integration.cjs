// PR #16, #17, #20을 함께 적용한 체크아웃에서 실행: node scripts/verify-demo-integration.cjs
// 임시 복사본에만 데이터를 저장하며 실제 LLM 키/서비스는 사용하지 않습니다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

async function verify() {
  const repo = path.resolve(__dirname, '..');
  assert.ok(fs.existsSync(path.join(repo, 'data/seed.json')), 'PR #16 적용 후 실행해 주세요.');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'caffeine-integration-'));
  for (const name of ['server', 'shared', 'public', 'data']) {
    fs.cpSync(path.join(repo, name), path.join(directory, name), { recursive: true });
  }
  const names = ['records.json', 'sleep.json'];
  const originals = names.map((name) => fs.readFileSync(path.join(repo, 'data', name), 'utf8'));
  names.forEach((name) => fs.writeFileSync(path.join(directory, 'data', name), '[]'));
  let mode = 'success', requests = 0;
  const mock = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests++;
    if (mode === 'timeout') { setTimeout(() => res.end('{}'), 250); return; }
    if (mode === '429') { res.writeHead(429); res.end('{}'); return; }
    if (mode === 'invalid') { res.end(JSON.stringify({ choices: [{ message: { content: 'not JSON' } }] })); return; }
    const output = body.messages[0].content.includes('items')
      ? { items: [{ drinkId: 'starbucks-americano-tall', drinkName: '아메리카노', time: '09:00', dayOffset: -1, quantity: 1 }] }
      : { observation: '모의 AI 응답: 기록이 적어 추가 관찰이 필요합니다.', suggestion: '섭취 시각과 다음 날 개운함을 함께 기록해 보세요.' };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  // OS가 지정한 빈 포트를 사용하므로 기존 개발 서버와 겹치지 않습니다.
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, [path.join(directory, 'server/server.js')], {
    cwd: directory,
    env: { ...process.env, NODE_PATH: path.join(repo, 'node_modules'), PORT: String(port),
      SEED_DEMO_DATA: 'true', LLM_API_KEY: 'mock-test-key',
      LLM_BASE_URL: `http://127.0.0.1:${mock.address().port}`, LLM_MODEL: 'mock', LLM_TIMEOUT_MS: '100' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (s) => { logs += s; });
  child.stderr.on('data', (s) => { logs += s; });
  const base = `http://127.0.0.1:${port}`;
  const get = async (url) => { const r = await fetch(base + url); assert.equal(r.status, 200); return r.json(); };
  const post = (url, body) => fetch(base + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try { await get('/api/health'); ready = true; break; } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, logs);
    const actual = await get('/api/statistics?source=actual');
    assert.equal(actual.totalDays, 14);
    assert.equal(actual.weeks.length, 2);
    const sample = await get('/api/statistics?source=sample');
    assert.equal(sample.totalDays, 21);
    const insight = async (source, week) => {
      const r = await post('/api/statistics/insights', { source, startDate: week.startDate });
      assert.equal(r.status, 200);
      return r.json();
    };
    assert.equal((await insight('actual', actual.weeks[0])).mode, 'ai');
    const before = requests;
    await insight('actual', actual.weeks[0]);
    assert.equal(requests, before);
    mode = '429'; assert.equal((await insight('actual', actual.weeks[1])).mode, 'rules');
    mode = 'invalid'; assert.equal((await insight('sample', sample.weeks[0])).mode, 'rules');
    mode = 'timeout'; assert.equal((await insight('sample', sample.weeks[1])).mode, 'rules');
    mode = 'success'; assert.equal((await insight('sample', sample.weeks[2])).mode, 'ai');
    const parsed = await post('/api/records/parse', { text: '어제 9시에 스타벅스 아메리카노 톨 한 잔' });
    assert.equal(parsed.status, 200);
    const result = await parsed.json();
    assert.equal(result.items.length, 1);
    const saved = await post('/api/records', result.items[0]);
    assert.equal(saved.status, 201);
    assert.equal((await saved.json()).caffeineMg, 150);
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    // 시드에 이미 오늘 아침 기록이 있으므로 덮어쓰기의 정상 응답은 200입니다.
    assert.equal((await post('/api/sleep', { date: today, sleepOnsetDifficulty: 'hard', refreshScore: 2 })).status, 200);
    const updated = await get('/api/statistics?source=actual');
    const yesterday = updated.weeks.flatMap((week) => week.days).find((day) => day.sleepDate === today);
    assert.equal(yesterday.sleepDifficulty, true);
    assert.equal(yesterday.refreshScore, 2);
    assert.equal((await post('/api/sleep', { date: today, sleepOnsetDifficulty: 'hard', refreshScore: 6 })).status, 400);
    originals.forEach((raw, index) => assert.equal(fs.readFileSync(path.join(repo, 'data', names[index]), 'utf8'), raw));
    console.log('PASS: 데모 14일 / 샘플 21일 / 모의 AI / 중복 호출 캐시 / 429·응답 오류·시간 초과 복구 / 자연어 분석→저장 / 수면→통계 / 잘못된 점수 400 / 원본 기록 보존');
  } finally {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    if (child.exitCode === null) { child.kill(); await exited; }
    mock.closeAllConnections();
    await new Promise((resolve) => mock.close(resolve));
  }
}

verify().catch((error) => { console.error(error); process.exitCode = 1; });
