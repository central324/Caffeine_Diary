const express = require('express');
const fs = require('node:fs/promises');
const path = require('node:path');
const { calculateAverageCutoff, calculateSleepDifficultyRates } = require('../../shared/stats');
const { buildDailyRecords } = require('../../shared/dailyRecords');
const { generateWeeklyInsight } = require('../services/weeklyInsights');
const { createHash } = require('node:crypto');

const router = express.Router();
const dataDirectory = path.join(__dirname, '../../data');

async function loadStatistics(source) {
  let records;
  let message = '아직 실제 기록이 없습니다. 샘플 데이터로 대시보드를 확인해 보세요.';
  if (source === 'sample') {
    records = JSON.parse(await fs.readFile(path.join(dataDirectory, 'sample-data.json'), 'utf8')).dailyRecords;
    message = '발표용 가상 데이터입니다. 실제 사용자 기록이 아닙니다.';
  } else {
    const contents = await Promise.all(['records.json', 'sleep.json'].map(async (name) => {
      const text = await fs.readFile(path.join(dataDirectory, name), 'utf8');
      return text.trim() ? JSON.parse(text) : [];
    }));
    records = buildDailyRecords(...contents);
    if (records.length) message = '실제 기록 기준 통계입니다. 수면 기록이 있는 날만 집계합니다.';
    else if (contents[0].length) message = '섭취 기록은 있지만 아침 수면 기록이 아직 없습니다. 다음 날 아침 수면을 기록하면 통계가 표시됩니다.';
  }
  const ordered = [...records].sort((a, b) => a.date.localeCompare(b.date));
  const weeks = [];
  for (let index = 0; index < ordered.length; index += 7) {
    const days = ordered.slice(index, index + 7);
    weeks.push({ startDate: days[0].date, endDate: days[days.length - 1].date, days,
      averageCutoff: calculateAverageCutoff(days), difficultyRates: calculateSleepDifficultyRates(days) });
  }
  return { source, message, totalDays: ordered.length, weeks };
}

// 같은 기록에 대한 중복 호출은 공유하고, 기록 변경 시 새 리포트를 만듭니다.
const insightCache = new Map();
let activeInsights = 0;
router.post('/insights', async (req, res) => {
  const { source = 'actual', startDate } = req.body || {};
  if (!['actual', 'sample'].includes(source) || typeof startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    return res.status(400).json({ message: '데이터 출처와 조회 주간을 확인해 주세요.' });
  }
  try {
    const data = await loadStatistics(source);
    const week = data.weeks.find((value) => value.startDate === startDate);
    if (!week) return res.status(404).json({ message: '조회할 주간 기록이 없습니다. 통계를 새로 불러와 주세요.' });
    const key = createHash('sha256').update(JSON.stringify({ source, week })).digest('hex');
    const now = Date.now();
    for (const [id, entry] of insightCache) if (entry.expires <= now) insightCache.delete(id);
    let entry = insightCache.get(key);
    if (!entry) {
      if (activeInsights >= 2) {
        const fallback = await generateWeeklyInsight(week.days, { chat: async () => { throw new Error('busy'); } });
        return res.json({ ...fallback, source, startDate: week.startDate, endDate: week.endDate });
      }
      activeInsights++;
      const promise = generateWeeklyInsight(week.days, { source }).finally(() => { activeInsights--; });
      entry = { promise, expires: now + 60000 };
      if (insightCache.size >= 64) insightCache.delete(insightCache.keys().next().value);
      insightCache.set(key, entry);
    }
    const result = await entry.promise;
    res.json({ ...result, source, startDate: week.startDate, endDate: week.endDate });
  } catch {
    res.status(500).json({ message: '리포트용 기록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
  }
});

router.get('/', async (req, res) => {
  const source = req.query.source || 'actual';
  if (!['actual', 'sample'].includes(source)) {
    return res.status(400).json({ message: '올바른 데이터 종류를 선택해 주세요.' });
  }

  try {
    res.json(await loadStatistics(source));
  } catch (error) {
    console.error('주간 통계 조회 실패:', error.message);
    res.status(500).json({ message: '통계를 불러오지 못했습니다. 데이터 파일을 확인한 뒤 다시 시도해 주세요.' });
  }
});

module.exports = router;
