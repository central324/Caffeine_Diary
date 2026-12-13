/* 배포 데모용 시드 데이터 채우기 (담당 B / 배포)
 *
 * Render 무료 서비스는 재시작·재배포 때마다 새로 쓴 파일이 사라진다.
 * 그래서 서버가 시작할 때 records.json과 sleep.json이 둘 다 비어 있으면
 * data/seed.json을 "오늘 기준" 실제 날짜로 바꿔 채운다.
 *
 * - SEED_DEMO_DATA=true 일 때만 동작 (server.js에서 확인)
 *   → 로컬 개발 중에는 기본으로 꺼져 있어 테스트 데이터가 커밋될 일이 없다.
 * - seed.json 형식
 *   records: { daysAgo, time: "HH:MM", drinkId, drinkName, caffeineMg }
 *            또는 { minutesAgo, ... } (서버 시작 기준 N분 전, 메인 카드 데모용)
 *   sleep:   { daysAgo, sleepOnsetDifficulty, refreshScore }  (daysAgo = 기상한 날)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateIntake, validateSleep } = require('../../shared/validators');

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const KST_SUFFIX = '+09:00';
const DAY_MS = 24 * 60 * 60 * 1000;

// Date → KST 기준 { date: "YYYY-MM-DD", time: "HH:MM" }
function toKstParts(date) {
  const iso = new Date(date.getTime() + KST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

function kstDateDaysAgo(now, daysAgo) {
  return toKstParts(new Date(now.getTime() - daysAgo * DAY_MS)).date;
}

/**
 * seed.json 내용을 now 기준 실제 기록으로 변환
 * @returns {{ records: object[], sleepLogs: object[] }}
 */
function buildSeedData(seed, now = new Date()) {
  const createdAt = now.toISOString();
  const records = [];

  (seed.records || []).forEach((item, index) => {
    let intakeTime;
    if (typeof item.minutesAgo === 'number') {
      const parts = toKstParts(new Date(now.getTime() - item.minutesAgo * 60 * 1000));
      intakeTime = `${parts.date}T${parts.time}:00${KST_SUFFIX}`;
    } else {
      intakeTime = `${kstDateDaysAgo(now, item.daysAgo)}T${item.time}:00${KST_SUFFIX}`;
      if (Date.parse(intakeTime) > now.getTime()) return; // 아직 오지 않은 시각은 건너뜀
    }

    // 저장 API와 같은 규칙으로 검증 (직접 입력 경로: drinkName + caffeineMg)
    const result = validateIntake(
      { drinkName: item.drinkName, caffeineMg: item.caffeineMg, intakeTime },
      [],
    );
    if (!result.ok) {
      throw new Error(`seed.json records[${index}]가 올바르지 않습니다: ${result.errors.join(' / ')}`);
    }
    records.push({
      id: crypto.randomUUID(),
      ...result.value,
      drinkId: item.drinkId || null,
      createdAt,
    });
  });

  const sleepLogs = (seed.sleep || []).map((item, index) => {
    const result = validateSleep({
      date: kstDateDaysAgo(now, item.daysAgo),
      sleepOnsetDifficulty: item.sleepOnsetDifficulty,
      refreshScore: item.refreshScore,
    });
    if (!result.ok) {
      throw new Error(`seed.json sleep[${index}]가 올바르지 않습니다: ${result.errors.join(' / ')}`);
    }
    return { id: crypto.randomUUID(), ...result.value, createdAt };
  });

  records.sort((a, b) => Date.parse(a.intakeTime) - Date.parse(b.intakeTime));
  sleepLogs.sort((a, b) => a.date.localeCompare(b.date));
  return { records, sleepLogs };
}

function readJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf-8').trim();
  return raw === '' ? [] : JSON.parse(raw);
}

function writeJsonArray(filePath, data) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

/**
 * records.json과 sleep.json이 모두 비어 있을 때만 시드 데이터를 채운다.
 * @returns {{ seeded: boolean, records?: number, sleepLogs?: number, reason?: string }}
 */
function seedDemoData({ dataDir, now = new Date() }) {
  const recordsPath = path.join(dataDir, 'records.json');
  const sleepPath = path.join(dataDir, 'sleep.json');
  const seedPath = path.join(dataDir, 'seed.json');

  if (readJsonArray(recordsPath).length > 0 || readJsonArray(sleepPath).length > 0) {
    return { seeded: false, reason: '기존 기록이 있어 시드 데이터를 채우지 않았습니다.' };
  }
  if (!fs.existsSync(seedPath)) {
    return { seeded: false, reason: 'data/seed.json이 없습니다.' };
  }

  const seed = JSON.parse(fs.readFileSync(seedPath, 'utf-8'));
  const { records, sleepLogs } = buildSeedData(seed, now);
  writeJsonArray(recordsPath, records);
  writeJsonArray(sleepPath, sleepLogs);
  return { seeded: true, records: records.length, sleepLogs: sleepLogs.length };
}

module.exports = { buildSeedData, seedDemoData, toKstParts };
