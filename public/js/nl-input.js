/* [담당 B] 자연어 섭취 입력 (LLM)
 *
 * 흐름: 문장 입력 → POST /api/records/parse (저장 안 함) → 확인 목록에서 시각·함량 수정
 *       → [모두 저장] → 항목마다 POST /api/records → 오늘 목록·메인 카드 갱신
 * LLM이 꺼져 있거나 실패하면 안내 후 아래 직접 선택 폼으로 유도한다.
 */

document.addEventListener('DOMContentLoaded', () => {
  const $ = (id) => document.getElementById(id);
  const els = {
    box: $('nl-box'),
    form: $('nl-form'),
    input: $('nl-input'),
    submit: $('nl-submit'),
    status: $('nl-status'),
    preview: $('nl-preview'),
    items: $('nl-items'),
    warnings: $('nl-warnings'),
    save: $('nl-save'),
    cancel: $('nl-cancel'),
  };
  if (!els.form) return;

  const intake = () => window.CaffeineIntake || {};
  const formatMg = (mg) => (intake().formatMg ? intake().formatMg(mg) : `${mg}mg`);
  let candidates = [];

  function setStatus(message, type) {
    els.status.textContent = message;
    els.status.classList.toggle('is-success', type === 'success');
    els.status.classList.toggle('is-error', type === 'error');
  }

  function setDisabled(disabled, message) {
    els.input.disabled = disabled;
    els.submit.disabled = disabled;
    els.box.classList.toggle('is-disabled', disabled);
    if (message) setStatus(message, null);
  }

  function hidePreview() {
    candidates = [];
    els.items.replaceChildren();
    els.warnings.replaceChildren();
    els.preview.hidden = true;
  }

  // ------------------------------------------------------------
  // 확인 목록
  // ------------------------------------------------------------
  function renderPreview(items, warnings) {
    candidates = items.map((item) => ({ ...item }));
    els.items.replaceChildren();

    candidates.forEach((item, index) => {
      const li = document.createElement('li');

      const time = document.createElement('input');
      time.type = 'datetime-local';
      time.value = item.intakeTime.slice(0, 16);
      time.setAttribute('aria-label', `${item.drinkName} 섭취 시각`);
      time.addEventListener('change', () => {
        // 서버가 준 시간대 오프셋(+09:00)은 그대로 유지
        item.intakeTime = `${time.value}:00${item.intakeTime.slice(19)}`;
      });

      const name = document.createElement('span');
      name.className = 'intake-name';
      name.textContent = item.drinkName;

      li.append(time, name);

      if (item.needsCaffeineInput) {
        const badge = document.createElement('span');
        badge.className = 'nl-badge';
        badge.textContent = 'DB에 없음';
        const mg = document.createElement('input');
        mg.type = 'number';
        mg.min = '1';
        mg.max = '1000';
        mg.step = '0.1';
        mg.inputMode = 'decimal';
        mg.placeholder = item.suggestedMg ? `추정 ${item.suggestedMg}` : 'mg';
        mg.setAttribute('aria-label', `${item.drinkName} 카페인 함량(mg)`);
        mg.addEventListener('input', () => {
          item.caffeineMg = mg.value === '' ? null : Number(mg.value);
          if (els.status.classList.contains('is-error')) setStatus('', null);
        });
        li.append(badge, mg);
      } else {
        const mg = document.createElement('span');
        mg.className = 'intake-mg';
        mg.textContent = formatMg(item.caffeineMg);
        li.append(mg);
      }

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-outline';
      remove.textContent = '빼기';
      remove.setAttribute('aria-label', `${item.drinkName} 항목 빼기`);
      remove.addEventListener('click', () => {
        candidates.splice(candidates.indexOf(item), 1);
        li.remove();
        if (candidates.length === 0) {
          hidePreview();
          setStatus('저장할 항목이 없습니다.', null);
        }
      });
      li.append(remove);
      li.dataset.index = String(index);
      els.items.append(li);
    });

    els.warnings.replaceChildren(...warnings.map((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    }));
    els.preview.hidden = false;
  }

  // ------------------------------------------------------------
  // 분석 요청
  // ------------------------------------------------------------
  async function handleParse(event) {
    event.preventDefault();
    const text = els.input.value.trim();
    if (!text) {
      setStatus('마신 음료와 시각을 한 문장으로 적어 주세요.', 'error');
      return;
    }

    hidePreview();
    els.submit.disabled = true;
    setStatus('분석 중입니다... (최대 15초)', null);
    try {
      const response = await fetch('/api/records/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const manual = data.fallback === 'manual' ? ' 아래에서 직접 선택해 기록할 수 있습니다.' : '';
        setStatus(`${data.error || '분석에 실패했습니다.'}${manual}`, 'error');
        if (data.code === 'NOT_CONFIGURED') setDisabled(true);
        return;
      }
      if (!data.items || data.items.length === 0) {
        setStatus('문장에서 카페인 음료를 찾지 못했습니다. 음료 이름과 시각을 함께 적어 보세요.', 'error');
        return;
      }
      setStatus(`${data.items.length}개 항목을 찾았습니다.`, 'success');
      renderPreview(data.items, data.warnings || []);
    } catch (error) {
      setStatus('서버에 연결하지 못했습니다. 아래에서 직접 선택해 기록할 수 있습니다.', 'error');
    } finally {
      if (!els.input.disabled) els.submit.disabled = false;
    }
  }

  // ------------------------------------------------------------
  // 모두 저장
  // ------------------------------------------------------------
  async function handleSaveAll() {
    const missing = candidates.filter((c) => c.needsCaffeineInput
      && !(Number.isFinite(c.caffeineMg) && c.caffeineMg > 0 && c.caffeineMg <= 1000));
    if (missing.length > 0) {
      setStatus(`'${missing[0].drinkName}'의 카페인 함량(1~1000mg)을 입력해 주세요.`, 'error');
      return;
    }

    els.save.disabled = true;
    els.cancel.disabled = true;
    setStatus('저장 중...', null);

    let saved = 0;
    const failed = [];
    for (const item of [...candidates]) {
      const body = item.drinkId
        ? { drinkId: item.drinkId, intakeTime: item.intakeTime }
        : { drinkName: item.drinkName, caffeineMg: item.caffeineMg, intakeTime: item.intakeTime };
      try {
        const response = await fetch('/api/records', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error();
        saved += 1;
        candidates.splice(candidates.indexOf(item), 1);
      } catch (error) {
        failed.push(item.drinkName);
      }
    }

    els.save.disabled = false;
    els.cancel.disabled = false;
    if (saved > 0) {
      if (intake().refreshToday) await intake().refreshToday();
      if (intake().notifyRecordsChanged) intake().notifyRecordsChanged();
    }

    if (failed.length === 0) {
      hidePreview();
      els.input.value = '';
      setStatus(`${saved}건을 저장했습니다.`, 'success');
    } else {
      renderPreview(candidates, []);
      setStatus(`${saved}건 저장, ${failed.length}건 실패: ${failed.join(', ')}. 시각과 함량을 확인해 다시 저장해 주세요.`, 'error');
    }
  }

  // ------------------------------------------------------------
  // 초기화: LLM 사용 가능 여부 확인
  // ------------------------------------------------------------
  async function checkStatus() {
    try {
      const response = await fetch('/api/records/parse/status');
      const data = await response.json();
      if (!data.enabled) {
        setDisabled(true, '자연어 입력은 현재 꺼져 있습니다. 아래에서 직접 선택해 기록해 주세요.');
      }
    } catch (error) {
      setDisabled(true, '자연어 입력을 사용할 수 없습니다. 아래에서 직접 선택해 기록해 주세요.');
    }
  }

  els.form.addEventListener('submit', handleParse);
  els.save.addEventListener('click', handleSaveAll);
  els.cancel.addEventListener('click', () => {
    hidePreview();
    setStatus('', null);
  });
  els.input.addEventListener('input', () => {
    if (els.status.classList.contains('is-error')) setStatus('', null);
  });

  checkStatus();
});
