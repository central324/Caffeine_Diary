const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildSeedData, seedDemoData } = require("../server/services/demoSeed");

// 2026-12-08 21:00 KST = 12:00 UTC
const now = new Date("2026-12-08T12:00:00Z");

const seed = {
  records: [
    { daysAgo: 2, time: "09:00", drinkId: "a", drinkName: "아메리카노", caffeineMg: 150 },
    { daysAgo: 0, time: "23:30", drinkId: "b", drinkName: "미래 음료", caffeineMg: 50 }, // 아직 안 온 시각 → 제외
    { minutesAgo: 90, drinkId: null, drinkName: "라떼", caffeineMg: 75 },
  ],
  sleep: [
    { daysAgo: 1, sleepOnsetDifficulty: "easy", refreshScore: 4 },
    { daysAgo: 0, sleepOnsetDifficulty: "hard", refreshScore: 2 },
  ],
};

// 1. 상대 날짜 → KST 실제 날짜, 오프셋 포함, 미래 시각 제외
const built = buildSeedData(seed, now);
assert.deepEqual(built.records.map((r) => r.intakeTime), [
  "2026-12-06T09:00:00+09:00",
  "2026-12-08T19:30:00+09:00",
]);
assert.equal(built.records[0].drinkId, "a");
assert.equal(built.records[1].drinkId, null);
assert.deepEqual(built.sleepLogs.map((s) => s.date), ["2026-12-07", "2026-12-08"]);
assert.ok(built.records.every((r) => typeof r.id === "string" && r.createdAt));

// 2. KST 자정 직후 (UTC로는 전날) 경계
const afterMidnight = new Date("2026-12-08T15:30:00Z"); // 12-09 00:30 KST
assert.equal(buildSeedData({ records: [], sleep: [{ daysAgo: 0, sleepOnsetDifficulty: "easy", refreshScore: 3 }] }, afterMidnight).sleepLogs[0].date, "2026-12-09");

// 3. 잘못된 seed는 바로 에러
assert.throws(() => buildSeedData({ records: [{ daysAgo: 1, time: "9시", drinkName: "x", caffeineMg: 10 }] }, now));
assert.throws(() => buildSeedData({ sleep: [{ daysAgo: 1, sleepOnsetDifficulty: "easy", refreshScore: 6 }] }, now));

// 4. 비어 있을 때만 채우고, 기록이 있으면 건너뜀
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seed-"));
fs.writeFileSync(path.join(dir, "seed.json"), JSON.stringify(seed));
fs.writeFileSync(path.join(dir, "records.json"), "");
fs.writeFileSync(path.join(dir, "sleep.json"), "");
assert.deepEqual(seedDemoData({ dataDir: dir, now }), { seeded: true, records: 2, sleepLogs: 2 });
assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "records.json"), "utf8")).length, 2);
assert.equal(seedDemoData({ dataDir: dir, now }).seeded, false);
fs.rmSync(dir, { recursive: true, force: true });

// 5. 저장소의 실제 data/seed.json도 검증을 통과해야 함
const realSeed = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/seed.json"), "utf8"));
const real = buildSeedData(realSeed, now);
assert.ok(real.records.length >= 20 && real.sleepLogs.length >= 14);

console.log("demoSeed tests passed");
