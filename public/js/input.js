/* [담당 B] 카페인 섭취 기록 폼 & 아침 수면 기록 모달
 *
 * 사용하는 API (server/routes/records.js)
 *   GET  /api/drinks, GET/POST/DELETE /api/records, GET/POST /api/sleep
 *
 * 기록이 바뀌면
 *   - window.updateCaffeineStatus() 호출 → 담당 A 메인 잔여량 카드 즉시 갱신
 *   - document에 'caffeine:records-changed' 이벤트 발생 → 다른 화면이 필요하면 구독
 */

document.addEventListener('DOMContentLoaded', () => {
  const CUSTOM_VALUE = '__custom';
  const DAILY_LIMIT_MG = 400; // 성인 1일 최대 섭취 권고량 (식약처)
  const ONSET_LABELS = { easy: '쉽게 잠들었음', normal: '보통', hard: '잠들기 어려웠음' };

  const $ = (id) => document.getElementById(id);
  const els = {
    form: $('intake-form'),
    drinkSelect: $('drink-select'),
    customFields: $('custom-drink-fields'),
    customName: $('custom-drink-name'),
    customMg: $('custom-caffeine-mg'),
    intakeTime: $('intake-time'),
    drinkInfo: $('drink-info'),
    submitBtn: $('intake-submit'),
    nowBtn: $('intake-now-btn'),
    status: $('intake-status'),
    todayList: $('today-records'),
    todayEmpty: $('today-empty'),
    todayTotal: $('today-total'),
    sleepSummary: $('sleep-summary'),
    openSleepBtn: $('open-sleep-modal'),
    sleepModal: $('sleep-modal'),
    sleepForm: $('sleep-form'),
    sleepDate: $('sleep-date'),
    sleepStatus: $('sleep-status'),
    sleepSubmit: $('sleep-submit'),
    closeSleepBtn: $('close-sleep-modal'),
  };

  if (!els.form) return; // B 구역이 없는 페이지에서는 동작하지 않음

  let drinks = [];

  // ------------------------------------------------------------
  // 날짜·시각 유틸 (브라우저 현지 시간 기준)
  // ------------------------------------------------------------
  const pad = (n) => String(n).padStart(2, '0');

  function localDateString(date = new Date()) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function localDateTimeInputValue(date = new Date()) {
    return `${localDateString(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  // "2026-12-03T14:30" → "2026-12-03T14:30:00+09:00"
  // 서버는 오프셋 없는 시각을 거부하고, 받은 문자열 그대로 저장한다 (UTC 변환 없음).
  function toIsoWithOffset(localValue) {
    const offsetMinutes = -new Date(localValue).getTimezoneOffset();
    const sign = offsetMinutes >= 0 ? '+' : '-';
    const abs = Math.abs(offsetMinutes);
    return `${localValue}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  }

  function formatMg(mg) {
    return `${Number.isInteger(mg) ? mg : mg.toFixed(1).replace(/\.0$/, '')}mg`;
  }

  // ------------------------------------------------------------
  // 공통
  // ------------------------------------------------------------
  function setStatus(target, message, type) {
    target.textContent = message;
    target.classList.toggle('is-success', type === 'success');
    target.classList.toggle('is-error', type === 'error');
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const details = data && Array.isArray(data.details) ? ` (${data.details.join(' / ')})` : '';
      throw new Error(`${(data && (data.error || data.message)) || '요청에 실패했습니다.'}${details}`);
    }
    return data;
  }

  function notifyRecordsChanged() {
    if (typeof window.updateCaffeineStatus === 'function') {
      window.updateCaffeineStatus();
    }
    document.dispatchEvent(new CustomEvent('caffeine:records-changed'));
  }

  // ------------------------------------------------------------
  // 음료 목록
  // ------------------------------------------------------------
  function renderDrinkOptions() {
    els.drinkSelect.replaceChildren();

    const placeholder = new Option('음료를 선택하세요', '');
    els.drinkSelect.append(placeholder);

    // 브랜드별 optgroup
    const groups = new Map();
    drinks.forEach((drink) => {
      if (!groups.has(drink.brand)) groups.set(drink.brand, []);
      groups.get(drink.brand).push(drink);
    });
    groups.forEach((items, brand) => {
      const group = document.createElement('optgroup');
      group.label = brand || '기타';
      items.forEach((drink) => {
        const label = `${drink.name}${drink.size ? ` (${drink.size})` : ''} · ${formatMg(drink.caffeineMg)}`;
        group.append(new Option(label, drink.id));
      });
      els.drinkSelect.append(group);
    });

    els.drinkSelect.append(new Option('목록에 없음 — 직접 입력', CUSTOM_VALUE));
  }

  async function loadDrinks() {
    try {
      drinks = await requestJson('/api/drinks');
    } catch (error) {
      drinks = [];
      setStatus(els.status, '음료 목록을 불러오지 못했습니다. 직접 입력으로 기록할 수 있습니다.', 'error');
    }
    renderDrinkOptions();
    if (drinks.length === 0) {
      els.drinkSelect.value = CUSTOM_VALUE;
      handleDrinkChange();
    }
  }

  function handleDrinkChange() {
    const value = els.drinkSelect.value;
    const isCustom = value === CUSTOM_VALUE;
    els.customFields.hidden = !isCustom;

    if (isCustom) {
      els.drinkInfo.textContent = '함량을 모르면 에스프레소 1샷 ≈ 75mg을 기준으로 입력해 보세요.';
      els.customName.focus();
      return;
    }
    const drink = drinks.find((d) => d.id === value);
    els.drinkInfo.textContent = drink
      ? `카페인 ${formatMg(drink.caffeineMg)}${drink.source ? ` · 출처: ${drink.source}` : ''}`
      : '';
  }

  // ------------------------------------------------------------
  // 섭취 기록 저장
  // ------------------------------------------------------------
  function buildIntakePayload() {
    const errors = [];
    const value = els.drinkSelect.value;
    const payload = {};

    if (!value) {
      errors.push('음료를 선택해 주세요.');
    } else if (value === CUSTOM_VALUE) {
      const name = els.customName.value.trim();
      const mg = Number(els.customMg.value);
      if (!name) errors.push('음료 이름을 입력해 주세요.');
      if (!els.customMg.value || !Number.isFinite(mg) || mg <= 0 || mg > 1000) {
        errors.push('카페인 함량은 1~1000mg 사이로 입력해 주세요.');
      }
      payload.drinkName = name;
      payload.caffeineMg = mg;
    } else {
      payload.drinkId = value;
    }

    if (!els.intakeTime.value) {
      errors.push('섭취 시각을 입력해 주세요.');
    } else {
      payload.intakeTime = toIsoWithOffset(els.intakeTime.value);
    }

    return { errors, payload };
  }

  async function handleIntakeSubmit(event) {
    event.preventDefault();
    const { errors, payload } = buildIntakePayload();
    if (errors.length > 0) {
      setStatus(els.status, errors.join(' '), 'error');
      return;
    }

    els.submitBtn.disabled = true;
    setStatus(els.status, '저장 중...', null);
    try {
      const saved = await requestJson('/api/records', { method: 'POST', body: JSON.stringify(payload) });
      setStatus(els.status, `저장했습니다: ${saved.drinkName} ${formatMg(saved.caffeineMg)}`, 'success');
      els.customName.value = '';
      els.customMg.value = '';
      els.intakeTime.value = localDateTimeInputValue();
      await loadTodayRecords();
      notifyRecordsChanged();
    } catch (error) {
      setStatus(els.status, `저장하지 못했습니다. ${error.message}`, 'error');
    } finally {
      els.submitBtn.disabled = false;
    }
  }

  // ------------------------------------------------------------
  // 오늘 기록 목록
  // ------------------------------------------------------------
  function renderTodayRecords(records) {
    els.todayList.replaceChildren();
    els.todayEmpty.hidden = records.length > 0;

    records.forEach((record) => {
      const item = document.createElement('li');

      const time = document.createElement('time');
      time.dateTime = record.intakeTime;
      time.textContent = record.intakeTime.slice(11, 16); // 기록된 현지 시각 HH:MM

      const name = document.createElement('span');
      name.className = 'intake-name';
      name.textContent = record.drinkName;

      const mg = document.createElement('span');
      mg.className = 'intake-mg';
      mg.textContent = formatMg(record.caffeineMg);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-outline';
      del.textContent = '삭제';
      del.setAttribute('aria-label', `${time.textContent} ${record.drinkName} 기록 삭제`);
      del.addEventListener('click', () => deleteRecord(record.id, del));

      item.append(time, name, mg, del);
      els.todayList.append(item);
    });

    const total = records.reduce((sum, r) => sum + r.caffeineMg, 0);
    const isOver = total > DAILY_LIMIT_MG;
    els.todayTotal.textContent = `총 ${formatMg(Math.round(total * 10) / 10)} / 권고 ${DAILY_LIMIT_MG}mg${isOver ? ' 초과' : ''}`;
    els.todayTotal.classList.toggle('is-over', isOver);
  }

  async function loadTodayRecords() {
    try {
      const records = await requestJson(`/api/records?date=${localDateString()}`);
      renderTodayRecords(records);
    } catch (error) {
      els.todayEmpty.hidden = false;
      els.todayEmpty.textContent = '오늘 기록을 불러오지 못했습니다.';
    }
  }

  async function deleteRecord(id, button) {
    button.disabled = true;
    try {
      await requestJson(`/api/records/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setStatus(els.status, '기록을 삭제했습니다.', 'success');
      await loadTodayRecords();
      notifyRecordsChanged();
    } catch (error) {
      button.disabled = false;
      setStatus(els.status, `삭제하지 못했습니다. ${error.message}`, 'error');
    }
  }

  // ------------------------------------------------------------
  // 아침 수면 기록 모달
  // ------------------------------------------------------------
  function setRadio(name, value) {
    els.sleepForm.querySelectorAll(`input[name="${name}"]`).forEach((input) => {
      input.checked = value != null && input.value === String(value);
    });
  }

  function getRadio(name) {
    const checked = els.sleepForm.querySelector(`input[name="${name}"]:checked`);
    return checked ? checked.value : null;
  }

  async function fetchSleepLog(date) {
    const logs = await requestJson(`/api/sleep?date=${date}`);
    return logs[0] || null;
  }

  function renderSleepSummary(log) {
    if (log) {
      els.sleepSummary.textContent = `어젯밤: ${ONSET_LABELS[log.sleepOnsetDifficulty]} · 개운함 ${log.refreshScore}점`;
      els.openSleepBtn.textContent = '수면 기록 수정';
    } else {
      els.sleepSummary.textContent = '오늘 아침 기록이 아직 없습니다.';
      els.openSleepBtn.textContent = '수면 기록하기';
    }
  }

  async function loadSleepSummary() {
    try {
      renderSleepSummary(await fetchSleepLog(localDateString()));
    } catch (error) {
      els.sleepSummary.textContent = '수면 기록을 불러오지 못했습니다.';
    }
  }

  async function fillSleepForm(date) {
    setRadio('sleepOnsetDifficulty', null);
    setRadio('refreshScore', null);
    try {
      const log = await fetchSleepLog(date);
      if (log) {
        setRadio('sleepOnsetDifficulty', log.sleepOnsetDifficulty);
        setRadio('refreshScore', log.refreshScore);
        setStatus(els.sleepStatus, '이미 저장된 기록이 있습니다. 저장하면 덮어씁니다.', null);
      }
    } catch (error) {
      setStatus(els.sleepStatus, '기존 기록을 불러오지 못했습니다.', 'error');
    }
  }

  async function openSleepModal() {
    const today = localDateString();
    els.sleepDate.value = today;
    els.sleepDate.max = today;
    setStatus(els.sleepStatus, '', null);
    els.sleepModal.showModal();
    await fillSleepForm(today);
  }

  function closeSleepModal() {
    els.sleepModal.close();
  }

  async function handleSleepSubmit(event) {
    event.preventDefault();
    const date = els.sleepDate.value;
    const sleepOnsetDifficulty = getRadio('sleepOnsetDifficulty');
    const refreshScore = getRadio('refreshScore');

    const errors = [];
    if (!date) errors.push('기상한 날짜를 입력해 주세요.');
    if (!sleepOnsetDifficulty) errors.push('잠드는 정도를 선택해 주세요.');
    if (!refreshScore) errors.push('개운함 점수를 선택해 주세요.');
    if (errors.length > 0) {
      setStatus(els.sleepStatus, errors.join(' '), 'error');
      return;
    }

    els.sleepSubmit.disabled = true;
    setStatus(els.sleepStatus, '저장 중...', null);
    try {
      await requestJson('/api/sleep', {
        method: 'POST',
        body: JSON.stringify({ date, sleepOnsetDifficulty, refreshScore: Number(refreshScore) }),
      });
      setStatus(els.sleepStatus, '저장했습니다.', 'success');
      await loadSleepSummary();
      document.dispatchEvent(new CustomEvent('caffeine:records-changed'));
      setTimeout(closeSleepModal, 500);
    } catch (error) {
      setStatus(els.sleepStatus, `저장하지 못했습니다. ${error.message}`, 'error');
    } finally {
      els.sleepSubmit.disabled = false;
    }
  }

  // ------------------------------------------------------------
  // 이벤트 연결 & 초기화
  // ------------------------------------------------------------
  els.drinkSelect.addEventListener('change', handleDrinkChange);
  els.form.addEventListener('submit', handleIntakeSubmit);
  els.nowBtn.addEventListener('click', () => {
    els.intakeTime.value = localDateTimeInputValue();
  });

  els.openSleepBtn.addEventListener('click', openSleepModal);
  els.closeSleepBtn.addEventListener('click', closeSleepModal);
  els.sleepForm.addEventListener('submit', handleSleepSubmit);
  // 항목을 고르면 이전 오류 문구 지우기
  els.sleepForm.addEventListener('change', (event) => {
    if (event.target.type === 'radio' && els.sleepStatus.classList.contains('is-error')) {
      setStatus(els.sleepStatus, '', null);
    }
  });
  els.form.addEventListener('input', () => {
    if (els.status.classList.contains('is-error')) setStatus(els.status, '', null);
  });
  els.sleepDate.addEventListener('change', () => {
    setStatus(els.sleepStatus, '', null);
    if (els.sleepDate.value) fillSleepForm(els.sleepDate.value);
  });
  // 모달 바깥(배경) 클릭 시 닫기
  // (dialog 자신의 여백 클릭과 구분하기 위해 좌표로 판단)
  els.sleepModal.addEventListener('click', (event) => {
    if (event.target !== els.sleepModal) return;
    const rect = els.sleepModal.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (!inside) closeSleepModal();
  });

  // 자연어 입력(nl-input.js)에서 저장 후 목록 갱신에 사용
  window.CaffeineIntake = {
    refreshToday: loadTodayRecords,
    notifyRecordsChanged,
    formatMg,
    focusManualForm: () => els.drinkSelect.focus(),
  };

  els.intakeTime.value = localDateTimeInputValue();
  loadDrinks();
  loadTodayRecords();
  loadSleepSummary();
});
