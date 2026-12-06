(() => {
  const $ = (id) => document.getElementById(id);
  const FIELDS = {
    weight_and_reps: [
      { key: 'weightKgs', label: 'kg', step: '0.25' },
      { key: 'reps', label: 'reps', step: '1' },
    ],
    reps_only: [{ key: 'reps', label: 'reps', step: '1' }],
    duration: [{ key: 'durationSecs', label: 'seconds', step: '1' }],
    distance: [
      { key: 'distanceMeters', label: 'meters', step: '1' },
      { key: 'durationSecs', label: 'seconds (optional)', step: '1', optional: true },
    ],
  };

  const EQUIPMENT = ['barbell', 'dumbbell', 'cable', 'machine', 'kettlebells', 'bands', 'medicine ball', 'exercise ball', 'e-z curl bar', 'foam roll', 'other'];
  const LEVELS = ['beginner', 'intermediate', 'expert'];
  let exercises = [];
  // Set when the form was filled from a plan day: which one, and (from the planner) the day it was planned for
  let templateId = null;
  let plannedFor = null;

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
    return data;
  }

  function showError(msg) {
    const el = $('error');
    el.textContent = msg;
    el.hidden = !msg;
  }

  function renumberSets(sets) {
    [...sets.children].forEach((row, i) => { row.querySelector('.num').textContent = i + 1; });
  }

  function addSetRow(ex) {
    const type = ex.querySelector('select').selectedOptions[0]?.dataset.type;
    const fields = FIELDS[type] || [];
    const setsEl = ex.querySelector('.sets');
    const row = document.createElement('div');
    row.className = 'set-row';

    const num = document.createElement('span');
    num.className = 'num';
    row.appendChild(num);

    for (const f of fields) {
      const input = document.createElement('input');
      input.type = 'number';
      input.inputMode = 'decimal';
      input.min = '0';
      input.step = f.step;
      input.placeholder = f.label;
      input.setAttribute('aria-label', f.label);
      input.dataset.key = f.key;
      if (!f.optional) input.required = true;
      row.appendChild(input);
    }

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger';
    del.textContent = '×';
    del.setAttribute('aria-label', 'Remove set');
    del.addEventListener('click', () => {
      if (setsEl.children.length > 1) { row.remove(); renumberSets(setsEl); }
    });
    row.appendChild(del);

    setsEl.appendChild(row);
    renumberSets(setsEl);
  }

   const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

  function matchingExercises() {
    const words = $('f-search').value.toLowerCase().split(/\s+/).filter(Boolean);
    const muscle = $('f-muscle').value;
    const level = $('f-level').value;
    const equipment = $('f-full-gym').checked
      ? null
      : ['body only', ...[...$('f-equipment').querySelectorAll('input:checked')].map((c) => c.value)];
    return exercises.filter((e) => words.every((w) => e.name.toLowerCase().includes(w))
      && (!muscle || e.primary_muscle === muscle)
      // A level includes the easier ones, like the plan generator
      && (!level || (e.level && LEVELS.indexOf(e.level) <= LEVELS.indexOf(level)))
      && (!equipment || equipment.includes(e.equipment)));
  }

  function fillSelect(select, matches) {
    const current = select.value;
    const shown = matches.slice();
    if (current && !shown.some((e) => String(e.id) === current)) {
      const kept = exercises.find((e) => String(e.id) === current);
      if (kept) shown.unshift(kept);
    }
    select.replaceChildren(...shown.map((e) => {
      const opt = new Option(e.name, e.id);
      opt.dataset.type = e.tracking_type;
      return opt;
    }));
    if (current) select.value = current;
  }

  function applyFilters() {
    const matches = matchingExercises();
    for (const select of $('exercises').querySelectorAll('.exercise select')) {
      const wasEmpty = !select.value;
      fillSelect(select, matches);
      if (wasEmpty && select.value) select.dispatchEvent(new Event('change'));
    }
    $('f-count').textContent = matches.length
      ? `${matches.length} matching exercises`
      : 'No exercises match these filters.';
  }

  function setUpFilters() {
    const muscles = [...new Set(exercises.map((e) => e.primary_muscle))].sort();
    $('f-muscle').append(...muscles.map((m) => new Option(capitalize(m), m)));
    $('f-equipment').append(...EQUIPMENT.map((name) => {
      const label = document.createElement('label');
      label.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = name;
      box.checked = name === 'dumbbell';
      label.append(box, capitalize(name));
      return label;
    }));
    $('f-search').addEventListener('input', applyFilters);
    $('f-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    for (const id of ['f-muscle', 'f-level', 'f-equipment']) $(id).addEventListener('change', applyFilters);
    $('f-full-gym').addEventListener('change', () => {
      $('f-equipment').hidden = $('f-full-gym').checked;
      applyFilters();
    });
    applyFilters();
  }

  function addExercise() {
    const exEl = document.createElement('div');
    exEl.className = 'card exercise';

    const head = document.createElement('div');
    head.className = 'ex-head';

    const pick = document.createElement('div');
    const lbl = document.createElement('label');
    lbl.textContent = 'Exercise';
    const select = document.createElement('select');

    select.required = true; 
    fillSelect(select, matchingExercises());

    pick.append(lbl, select);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => exEl.remove());

    head.append(pick, remove);

    const setsEl = document.createElement('div');
    setsEl.className = 'sets';

    const addSet = document.createElement('button');
    addSet.type = 'button';
    addSet.textContent = '+ Add set';
    addSet.addEventListener('click', () => addSetRow(exEl));

    select.addEventListener('change', () => {
      setsEl.innerHTML = '';
      addSetRow(exEl);
    });

    exEl.append(head, setsEl, addSet);
    $('exercises').appendChild(exEl);
    addSetRow(exEl);
    return exEl;
  }

  // Fills the form from a saved template (/workouts/create/?template=ID): the name, each exercise,
  // one row per target set, with target reps or seconds filled in. Weights are left for the user.
  async function loadTemplate(id) {
    const { template } = await api('GET', `/api/templates/${encodeURIComponent(id)}`);
    templateId = template.id;
    $('w-name').value = template.name;
    for (const t of template.exercises) {
      const exEl = addExercise();
      const select = exEl.querySelector('select');

      fillSelect(select, exercises);
      select.value = String(t.exercise_id);
      fillSelect(select, matchingExercises());

      const setsEl = exEl.querySelector('.sets');
      setsEl.innerHTML = '';
      for (let i = 0; i < (t.target_sets || 1); i++) addSetRow(exEl);
      for (const input of setsEl.querySelectorAll('input')) {
        if (input.dataset.key === 'reps' && t.target_reps) input.value = t.target_reps;
        if (input.dataset.key === 'durationSecs' && t.target_duration) input.value = t.target_duration;
      }
    }
  }

  function collect() {
    const out = [];
    for (const exEl of $('exercises').querySelectorAll('.exercise')) {
      const sets = [];
      for (const row of exEl.querySelectorAll('.set-row')) {
        const set = {};
        for (const input of row.querySelectorAll('input')) {
          if (input.value !== '') set[input.dataset.key] = Number(input.value);
        }
        sets.push(set);
      }
      out.push({ exerciseId: Number(exEl.querySelector('select').value), sets });
    }
    return out;
  }

  $('add-exercise').addEventListener('click', addExercise);

  $('workout-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const form = $('workout-form');
    if (!form.reportValidity()) return;
    if (!$('exercises').children.length) return showError('Add at least one exercise.');

    const btn = $('save');
    btn.disabled = true;
    try {
      const { id}  = await api('POST', '/api/workouts', {
        name: $('w-name').value.trim(),
        exercises: collect(),
        ...(templateId && { templateId, plannedFor }),
      });
      window.location.href = `/workouts/${id}`;
    } catch (ex) {
      if (ex.status === 401) { window.location.href = '/'; return; }
      showError(ex.message);
    } finally {
      btn.disabled = false;
    }
  });

  (async () => {
    try {
      ({ exercises } = await api('GET', '/api/exercises'));
      if (!exercises.length) return showError('No exercises in database');
      setUpFilters();
      const params = new URLSearchParams(window.location.search);
      const fromTemplate = params.get('template');
      if (!fromTemplate) return addExercise();
      if (/^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '')) plannedFor = params.get('date');
      try {
        await loadTemplate(fromTemplate);
      } catch (ex) {
        if (ex.status === 401) throw ex;
        showError(`Could not load that plan day: ${ex.message}`);
        if (!$('exercises').children.length) addExercise();
      }
    } catch (ex) {
      if (ex.status === 401) window.location.href = '/';
      else showError(ex.message);
    }
  })();
})();