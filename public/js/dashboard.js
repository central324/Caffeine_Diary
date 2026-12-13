document.addEventListener('DOMContentLoaded', () => {
  const section = document.getElementById('section-dashboard');
  if (!section) return;
  const byId = (id) => document.getElementById(id);
  const select = byId('dashboard-week-select');
  const sampleButton = byId('apply-sample-btn');
  const actualButton = byId('show-actual-btn');
  let weeks = [];
  let requestId = 0;
  let currentSource = 'actual';
  let insightRequestId = 0;
  let insightController;
  const insightButton = byId('generate-insight-btn');

  function resetInsight() {
    ++insightRequestId;
    insightController?.abort();
    insightButton.disabled = false;
    byId('insight-result').hidden = true;
    byId('insight-result').removeAttribute('aria-busy');
    byId('insight-status').textContent = '선택한 주간의 통계를 바탕으로 리포트를 만듭니다.';
  }

  async function generateInsight() {
    const week = weeks[Number(select.value)];
    if (!week || insightButton.disabled) return;
    const id = ++insightRequestId;
    const controller = new AbortController();
    insightController = controller;
    const timer = setTimeout(() => controller.abort(), 30000); // 서버 리포트 제한(25초)보다 길게
    insightButton.disabled = true;
    byId('insight-result').hidden = true;
    byId('insight-result').setAttribute('aria-busy', 'true');
    byId('insight-status').textContent = 'AI가 분석 중입니다…';
    try {
      const response = await fetch('/api/statistics/insights', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: currentSource, startDate: week.startDate }), signal: controller.signal,
      });
      const data = await response.json();
      if (id !== insightRequestId) return;
      if (!response.ok) throw new Error(data.message || '리포트를 불러오지 못했습니다.');
      byId('insight-mode').textContent = `${currentSource === 'sample' ? '가상 샘플 · ' : ''}${data.mode === 'ai' ? 'AI 분석' : '기본 통계 요약'}`;
      byId('insight-summary').textContent = data.summary;
      byId('insight-observation').textContent = data.observation || '';
      byId('insight-suggestion').textContent = data.suggestion ? `다음 기록 제안: ${data.suggestion}` : '';
      byId('insight-note').textContent = data.note;
      byId('insight-result').hidden = false;
      byId('insight-status').textContent = data.mode === 'ai' ? `${week.startDate} ~ ${week.endDate} 분석 완료` : 'AI 분석을 사용할 수 없어 계산된 통계로 기본 요약을 표시합니다.';
    } catch (error) {
      if (id !== insightRequestId) return;
      // 서버 연결 자체가 끊겨도 이미 화면에 받은 통계로 요약을 제공합니다.
      const parts = [`${week.startDate} ~ ${week.endDate}의 표시된 기록 ${week.days.length}일 기준입니다.`];
      if (week.averageCutoff) parts.push(`개운함 4점 이상인 날의 평균 마지막 섭취 시각은 ${week.averageCutoff}입니다.`);
      for (const [key, label] of [['after18', '18시 이후 섭취한 날'], ['noAfter18', '18시 이후 섭취가 없는 날']]) {
        const group = week.difficultyRates[key];
        parts.push(group.totalDays ? `${label}은 ${group.totalDays}일 중 ${group.difficultDays}일 입면이 어려웠습니다(${group.rate}%).` : `${label}의 비교 자료는 없습니다.`);
      }
      byId('insight-mode').textContent = `${currentSource === 'sample' ? '가상 샘플 · ' : ''}기본 통계 요약`;
      byId('insight-summary').textContent = parts.join(' ');
      byId('insight-observation').textContent = '';
      byId('insight-suggestion').textContent = '';
      byId('insight-note').textContent = '마지막으로 화면에 불러온 통계 기준입니다. 기록의 연관성이 인과관계나 안전한 섭취 시각을 확정하지는 않습니다.';
      byId('insight-result').hidden = false;
      byId('insight-status').textContent = '리포트 서버에 연결하지 못해 화면에 표시된 통계로 기본 요약을 제공합니다. 최신 기록은 연결 복구 후 다시 조회해 주세요.';
    } finally {
      clearTimeout(timer);
      if (id === insightRequestId) {
        insightButton.disabled = false;
        byId('insight-result').removeAttribute('aria-busy');
      }
    }
  }

  function displayRate(group, rateId, countId) {
    byId(rateId).textContent = group.rate === null ? '데이터 부족' : `${group.rate}%`;
    byId(countId).textContent = `${group.totalDays}일 중 ${group.difficultDays}일 어려움`;
  }

  function renderWeek() {
    resetInsight();
    const week = weeks[Number(select.value)];
    if (!week) return;
    byId('average-cutoff').textContent = week.averageCutoff || '데이터 부족';
    displayRate(week.difficultyRates.after18, 'late-rate', 'late-count');
    displayRate(week.difficultyRates.noAfter18, 'early-rate', 'early-count');
    const body = byId('dashboard-table-body');
    body.replaceChildren();
    for (const day of week.days) {
      const row = document.createElement('tr');
      for (const value of [day.date, day.caffeineMg, `${day.refreshScore}점`, day.sleepDifficulty ? '있음' : '없음']) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      body.append(row);
    }
    drawChart(week.days);
  }

  // 외부 라이브러리 없이 SVG로 그려 네트워크 없이도 시연 가능합니다.
  function drawChart(days) {
    const ns = 'http://www.w3.org/2000/svg';
    function element(tag, attributes, text) {
      const node = document.createElementNS(ns, tag);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      if (text !== undefined) node.textContent = text;
      return node;
    }
    const svg = element('svg', { viewBox: '0 0 600 300', role: 'img', 'aria-labelledby': 'weekly-chart-title weekly-chart-desc' });
    svg.append(element('title', { id: 'weekly-chart-title' }, '주간 카페인 섭취량과 다음 날 개운함'));
    svg.append(element('desc', { id: 'weekly-chart-desc' }, '파란 막대는 일일 섭취량, 초록 점은 다음 날 개운함입니다. 정확한 수치는 아래 날짜별 수치 보기에서 확인하세요.'));
    const left = 48, top = 28, width = 500, height = 220;
    const maxMg = Math.max(400, Math.ceil(Math.max(...days.map((day) => day.caffeineMg)) / 100) * 100);
    for (let tick = 0; tick <= 5; tick++) {
      const y = top + height - height * tick / 5;
      svg.append(element('line', { x1: left, x2: left + width, y1: y, y2: y, stroke: '#e2e8f0' }));
      svg.append(element('text', { x: left - 8, y: y + 4, 'text-anchor': 'end' }, Math.round(maxMg * tick / 5)));
      if (tick > 0) svg.append(element('text', { x: left + width + 12, y: y + 4 }, tick));
    }
    svg.append(element('text', { x: left, y: 16 }, 'mg'));
    svg.append(element('text', { x: left + width + 12, y: 16 }, '점'));
    days.forEach((day, index) => {
      const x = left + (index + .5) * width / days.length;
      const barHeight = day.caffeineMg / maxMg * height;
      const bar = element('rect', { x: x - 17, y: top + height - barHeight, width: 34, height: barHeight, rx: 4, fill: '#3b82f6' });
      bar.append(element('title', {}, `${day.date}: ${day.caffeineMg}mg`));
      const dotY = top + height - day.refreshScore / 5 * height;
      const dot = element('circle', { cx: x, cy: dotY, r: 6, fill: '#0f766e', stroke: 'white', 'stroke-width': 2 });
      dot.append(element('title', {}, `${day.sleepDate} 개운함: ${day.refreshScore}점`));
      svg.append(bar, dot);
      svg.append(element('text', { x, y: Math.max(20, top + height - barHeight - 7), 'text-anchor': 'middle', class: 'chart-value' }, day.caffeineMg));
      svg.append(element('text', { x, y: 274, 'text-anchor': 'middle' }, day.date.slice(5).replace('-', '/')));
    });
    byId('weekly-chart').replaceChildren(svg);
  }

  async function loadStatistics(source) {
    resetInsight();
    const currentRequest = ++requestId;
    sampleButton.disabled = actualButton.disabled = true;
    byId('dashboard-status').textContent = '통계를 불러오는 중입니다.';
    // 데이터 출처가 바뀌면 이전 결과를 먼저 숨겨 혼동을 방지합니다.
    byId('dashboard-content').hidden = true;
    try {
      const response = await fetch(`/api/statistics?source=${source}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '통계 조회 실패');
      if (currentRequest !== requestId) return;
      weeks = data.weeks;
      currentSource = data.source;
      byId('dashboard-source').textContent = data.source === 'sample' ? '샘플 · 가상 데이터' : '실제 기록';
      byId('dashboard-source').classList.toggle('is-sample', data.source === 'sample');
      actualButton.hidden = data.source !== 'sample';
      byId('dashboard-status').textContent = data.message;
      select.replaceChildren();
      weeks.forEach((week, index) => {
        const option = document.createElement('option');
        option.value = index;
        option.textContent = `${week.startDate} ~ ${week.endDate}`;
        select.append(option);
      });
      if (weeks.length) {
        select.value = String(weeks.length - 1);
        renderWeek();
        byId('dashboard-content').hidden = false;
      }
    } catch (error) {
      if (currentRequest !== requestId) return;
      byId('dashboard-status').textContent = error.message;
    } finally {
      if (currentRequest === requestId) sampleButton.disabled = actualButton.disabled = false;
    }
  }

  sampleButton.addEventListener('click', () => loadStatistics('sample'));
  actualButton.addEventListener('click', () => loadStatistics('actual'));
  select.addEventListener('change', renderWeek);
  insightButton.addEventListener('click', generateInsight);
  document.addEventListener('caffeine:records-changed', () => loadStatistics(currentSource));
  loadStatistics('actual');
});
