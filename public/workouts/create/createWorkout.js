(() => {
  const $ = (id) => document.getElementById(id);
  const FIELDS = {
    weight_and_reps: [
      { key: 'weightKgs', label: 'weight', step: 'any' },
      { key: 'reps', label: 'reps', step: '1' },
    ],
    reps_only: [{ key: 'reps', label: 'reps', step: '1' }],
    duration: [{ key: 'durationSecs', label: 'seconds', step: '1' }],
    distance: [
      { key: 'distanceMeters', label: 'meters', step: '1' },
      { key: 'durationSecs', label: 'seconds (optional)', step: '1', optional: true },
    ],
  };

  let exercises = [];
  // The user's display unit from Settings. The form shows weights in it; the API and drafts keep kg.
  let weightUnit = 'lb';
  // Set when the form was filled from a plan day: which one, and (from the planner) the day it was planned for
  let templateId = null;
  let plannedFor = null;
  // Set when editing a saved workout (/workouts/create/?edit=ID)
  let editId = null;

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
      const shownLabel = f.key === 'weightKgs' ? weightUnit : f.label;
      input.placeholder = shownLabel;
      input.setAttribute('aria-label', shownLabel);
      input.dataset.key = f.key;
      if (!f.optional) input.required = true;
      const label = document.createElement('label');
      label.textContent = ({weightKgs: `Weight (${weightUnit})`, reps: 'Reps', durationSecs: 'Duration (seconds)', distanceMeters: 'Distance (meters)'})[f.key] || f.label;
      label.appendChild(input);
      row.appendChild(label);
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

  function addExercise() {
    const exEl = document.createElement('div');
    exEl.className = 'card exercise';

    const head = document.createElement('div');
    head.className = 'ex-head';

    const pick = document.createElement('div');
    const lbl = document.createElement('label');
    lbl.textContent = 'Exercise';
    const select = document.createElement('select');
    for (const e of exercises) {
      const opt = document.createElement('option');
      opt.value = e.id;
      opt.textContent = e.name;
      opt.dataset.type = e.tracking_type;
      select.appendChild(opt);
    }
    lbl.appendChild(select);
    pick.appendChild(lbl);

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

  // Adds an exercise with one row per set, each filled from { weightKgs, reps, durationSecs, distanceMeters }
  function fillExercise(exerciseId, sets) {
    const exEl = addExercise();
    exEl.querySelector('select').value = String(exerciseId);
    const setsEl = exEl.querySelector('.sets');
    setsEl.innerHTML = '';
    for (const values of sets.length ? sets : [{}]) {
      addSetRow(exEl);
      for (const input of setsEl.lastElementChild.querySelectorAll('input')) {
        const value = values[input.dataset.key];
        if (value == null) continue;
        input.value = input.dataset.key === 'weightKgs' ? Units.fromKg(value, weightUnit) : Number(value);
      }
    }
  }

  // Fills the form from a saved template (/workouts/create/?template=ID): the name, each exercise,
  // one row per target set, with target reps or seconds filled in. Weights are left for the user.
  async function loadTemplate(id) {
    const { template } = await api('GET', `/api/templates/${encodeURIComponent(id)}`);
    templateId = template.id;
    $('w-name').value = template.name;
    for (const t of template.exercises) {
      const target = { reps: t.target_reps, durationSecs: t.target_duration };
      fillExercise(t.exercise_id, Array.from({ length: t.target_sets || 1 }, () => target));
    }
  }

  // Fills the form from a saved workout to edit it (/workouts/create/?edit=ID)
  async function loadWorkout(id) {
    const { workout } = await api('GET', `/api/workouts/${encodeURIComponent(id)}`);
    editId = workout.id;
    document.title = `Edit ${workout.name}`;
    $('heading').textContent = 'Edit workout';
    $('back').textContent = '← Back to workout';
    $('back').href = `/workouts/${workout.id}`;
    $('save').textContent = 'Save changes';
    $('w-name').value = workout.name;
    $('w-effort').value = workout.effort ?? '';
    $('effort-field').hidden = false;
    for (const ex of workout.exercises) fillExercise(ex.exerciseId, ex.sets);
  }

  function collect() {
    const out = [];
    for (const exEl of $('exercises').querySelectorAll('.exercise')) {
      const sets = [];
      for (const row of exEl.querySelectorAll('.set-row')) {
        const set = {};
        for (const input of row.querySelectorAll('input')) {
          if (input.value === '') continue;
          set[input.dataset.key] = input.dataset.key === 'weightKgs' ? Units.toKg(input.value, weightUnit) : Number(input.value);
        }
        sets.push(set);
      }
      out.push({ exerciseId: Number(exEl.querySelector('select').value), sets });
    }
    return out;
  }

  // Unsaved work is kept in localStorage per user and per page (new, a plan day on a date, or an edit),
  // so a refresh or a closed tab doesn't lose it
  const DRAFT_DAYS = 7;
  let draftKey = null;
  let draftTimer = null;

  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (!draftKey) return;
    const draft = { savedAt: Date.now(), name: $('w-name').value, effort: $('w-effort').value, exercises: collect() };
    try { localStorage.setItem(draftKey, JSON.stringify(draft)); } catch { /* storage full or blocked */ }
  }

  function queueDraft() {
    if (!draftKey) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 400);
  }

  function readDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey));
      if (d && Array.isArray(d.exercises) && Date.now() - d.savedAt < DRAFT_DAYS * 864e5) return d;
      localStorage.removeItem(draftKey);
    } catch { /* bad JSON or storage blocked */ }
    return null;
  }

  function clearDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    try { localStorage.removeItem(draftKey); } catch { /* storage blocked */ }
  }

  // Puts a saved draft back in the form, skipping exercises that no longer exist
  function restoreDraft() {
    const d = readDraft();
    const known = new Set(exercises.map((e) => e.id));
    const kept = (d?.exercises ?? []).filter((ex) => known.has(ex.exerciseId) && Array.isArray(ex.sets));
    if (!kept.length) return;
    $('w-name').value = d.name ?? '';
    if (editId) $('w-effort').value = d.effort ?? '';
    $('exercises').replaceChildren();
    for (const ex of kept) fillExercise(ex.exerciseId, ex.sets);

    const discard = document.createElement('button');
    discard.type = 'button';
    discard.textContent = editId ? 'Discard changes' : 'Start over';
    discard.addEventListener('click', () => {
      clearDraft();
      draftKey = null; // keep the click from saving it again before the reload
      window.location.reload();
    });
    const when = new Date(d.savedAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    $('status').replaceChildren(`Restored your unsaved ${editId ? 'changes' : 'workout'} from ${when}. `, discard);
    $('status').hidden = false;
  }

  $('add-exercise').addEventListener('click', addExercise);
  $('workout-form').addEventListener('input', queueDraft);
  $('workout-form').addEventListener('change', queueDraft);
  // Adding or removing exercises and sets; runs after the button's own handler
  $('workout-form').addEventListener('click', (e) => { if (e.target.closest('button[type="button"]')) queueDraft(); });
  window.addEventListener('pagehide', () => { if (draftTimer) saveDraft(); });

  $('workout-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const form = $('workout-form');
    if (!form.reportValidity()) return;
    if (!$('exercises').children.length) return showError('Add at least one exercise.');

    const btn = $('save');
    btn.disabled = true;
    try {
      const workout = { name: $('w-name').value.trim(), exercises: collect() };
      const { id } = editId
        ? await api('PUT', `/api/workouts/${editId}`, { ...workout, effort: $('w-effort').value ? Number($('w-effort').value) : null })
        : await api('POST', '/api/workouts', { ...workout, ...(templateId && { templateId, plannedFor }) });

      const file = $('w-image').files[0];
      if (file) {
        const fd = new FormData();
        fd.append('image', file);
        const up = await fetch(`/api/workouts/${id}/image`, { method: 'POST', body: fd, credentials: 'same-origin' });
        if (!up.ok) console.warn('Workout saved, but the image upload failed');
      }
      clearDraft();
      draftKey = null;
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
      const [{ user }, list] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/exercises')]);
      ({ exercises } = list);
      if (Units.isWeightUnit(user.weight_unit)) weightUnit = user.weight_unit;
      if (!exercises.length) return showError('No exercises in database');
      const params = new URLSearchParams(window.location.search);
      const draftFor = (page) => `liftlog-draft:${user.username.toLowerCase()}:${page}`;
      if (/^\d+$/.test(params.get('edit') || '')) {
        try {
          await loadWorkout(params.get('edit'));
          draftKey = draftFor(`edit:${editId}`);
          return restoreDraft();
        } catch (ex) {
          if (ex.status === 401) throw ex;
          $('save').disabled = true; // never fall back to saving it as a new workout
          return showError(`Could not load that workout: ${ex.message}`);
        }
      }
      const fromTemplate = params.get('template');
      if (/^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '')) plannedFor = params.get('date');
      draftKey = draftFor(fromTemplate ? `template:${fromTemplate}:${plannedFor ?? ''}` : 'new');
      if (!fromTemplate) {
        addExercise();
        return restoreDraft();
      }
      try {
        await loadTemplate(fromTemplate);
      } catch (ex) {
        if (ex.status === 401) throw ex;
        showError(`Could not load that plan day: ${ex.message}`);
        if (!$('exercises').children.length) addExercise();
      }
      restoreDraft();
    } catch (ex) {
      if (ex.status === 401) window.location.href = '/';
      else showError(ex.message);
    }
  })();
})();