const express = require('express');
const path = require('path');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// 미들웨어 설정
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// public 폴더 내의 정적 파일(index.html, style.css, JS 파일) 서빙
app.use(express.static(path.join(__dirname, '../public')));

// 배포 데모: SEED_DEMO_DATA=true이고 기록이 비어 있으면 data/seed.json을 오늘 기준으로 채움
if (process.env.SEED_DEMO_DATA === 'true') {
  const { seedDemoData } = require('./services/demoSeed');
  try {
    const result = seedDemoData({ dataDir: path.join(__dirname, '../data') });
    console.log(result.seeded
      ? `데모 데이터를 채웠습니다: 섭취 ${result.records}건, 수면 ${result.sleepLogs}건`
      : `데모 데이터 건너뜀: ${result.reason}`);
  } catch (err) {
    console.error('데모 데이터 채우기 실패:', err.message);
  }
}

// 헬스체크 API
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Caffeine Diary Server is running' });
});

// API 라우터 연결
const recordsRouter = require('./routes/records');
app.use('/api', recordsRouter);

// 메인 페이지 전달
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../public', 'index.html'));
});

// 서버 실행
app.listen(PORT, () => {
  console.log(`========================================`);
  console.log(`서버가 실행되었습니다!`);
  console.log(`접속 주소: http://localhost:${PORT}`);
  console.log(`========================================`);
});

// 라우터 연결
const caffeineRouter = require('./routes/caffeine');
app.use('/api/caffeine', caffeineRouter);
const statisticsRouter = require('./routes/statistics');
app.use('/api/statistics', statisticsRouter);
