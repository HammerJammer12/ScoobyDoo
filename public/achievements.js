// Goals & achievements page.
//
// Data sources:
//  - Personal records and totals come from GET /api/dashboard (the same call dashboard.js makes).
//    If that endpoint caps `recentAchievements`, swap load()'s fetch for a dedicated "all records" call.
//  - Goals live on the server (routes/goals.js). The server works out each goal's current result and progress
//    from logged workouts, and marks goals complete when a saved workout reaches them.

// ---------------------------------------------------------------------------
// CONFIG
// ---------------------------------------------------------------------------
// Exercise library search: { exercises: [{ id, name, tracking_type }] }. Searched as the user types, since the
// library has hundreds of exercises.
const EXERCISE_SEARCH_API = (q) => `/api/exercises?limit=25&q=${encodeURIComponent(q)}`;
const GOALS_API = '/api/goals';

// Which goal metrics make sense for each tracking_type the workout logger uses.
const TRACKING_METRICS = {
  weight_and_reps: ['weight', 'reps', 'volume'],
  reps_only: ['reps'],
  duration: ['duration'],
  distance: ['distance', 'time', 'pace', 'speed'],
};

// ---------------------------------------------------------------------------
// Pure helpers (no DOM) for reading and showing goal values, kept on window.GoalMath.
// Base units: weight kg, distance metres, duration seconds, pace seconds per metre, speed metres per second.
// ---------------------------------------------------------------------------
window.GoalMath = (() => {
  const DIST = { m: 1, km: 1000, mi: 1609.344 };
  const KG_PER_LB = 0.45359237;

  // better: which direction is an improvement. qualifier: optional extra that makes a result comparable.
  const METRICS = {
    weight: { label: 'Weight', kind: 'weight', better: 'higher', qualifier: 'reps', qualifierLabel: 'For at least this many reps (optional)' },
    reps: { label: 'Reps', kind: 'count', better: 'higher', qualifier: 'weight', qualifierLabel: 'At this weight (optional)' },
    volume: { label: 'Set volume', kind: 'weight', better: 'higher' },
    distance: { label: 'Distance', kind: 'distance', better: 'higher' },
    duration: { label: 'Duration / hold', kind: 'duration', better: 'higher' },
    time: { label: 'Time', kind: 'duration', better: 'lower', qualifier: 'distance', qualifierRequired: true, qualifierLabel: 'Over this distance' },
    pace: { label: 'Pace', kind: 'pace', better: 'lower', qualifier: 'distance', qualifierLabel: 'Over this distance (optional)' },
    speed: { label: 'Speed', kind: 'speed', better: 'higher', qualifier: 'distance', qualifierLabel: 'Over this distance (optional)' },
  };

  function fmtNumber(n) {
    return String(Number(n.toFixed(2)));
  }

  // "1:05:00", "25:30" or a plain number of seconds. Returns NaN for anything else.
  function parseDuration(text) {
    const parts = String(text).trim().split(':');
    if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p.trim()))) return NaN;
    return parts.reduce((total, p) => total * 60 + Number(p), 0);
  }

  function formatDuration(total) {
    const s = Math.round(total);
    const pad = (n) => String(n).padStart(2, '0');
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
  }

  // opts: { distUnit: 'm'|'km'|'mi', weightUnit: 'kg'|'lb' }
  function parseKind(kind, raw, opts) {
    const text = String(raw).trim();
    const n = Number(text);
    const unit = opts.distUnit || 'km';
    const positive = text !== '' && Number.isFinite(n) && n > 0;
    switch (kind) {
      case 'weight': return positive ? (opts.weightUnit === 'lb' ? n * KG_PER_LB : n) : NaN;
      case 'count': return positive && Number.isInteger(n) ? n : NaN;
      case 'distance': return positive ? n * DIST[unit] : NaN;
      case 'duration': { const d = parseDuration(text); return d > 0 ? d : NaN; }
      case 'pace': { const d = parseDuration(text); return d > 0 ? d / DIST[unit] : NaN; }
      case 'speed': return positive ? (unit === 'm' ? n : (n * DIST[unit]) / 3600) : NaN;
      default: return NaN;
    }
  }

  // opts also takes formatWeight(kg) so the page can reuse Units.formatWeight.
  function formatKind(kind, value, opts) {
    const unit = opts.distUnit || 'km';
    switch (kind) {
      case 'weight': return opts.formatWeight ? opts.formatWeight(value) : `${fmtNumber(value)} kg`;
      case 'count': return `${value} reps`;
      case 'distance': return `${fmtNumber(value / DIST[unit])} ${unit}`;
      case 'duration': return formatDuration(value);
      case 'pace': return `${formatDuration(value * DIST[unit])} /${unit}`;
      case 'speed': return unit === 'm' ? `${fmtNumber(value)} m/s` : `${fmtNumber((value * 3600) / DIST[unit])} ${unit === 'mi' ? 'mph' : 'km/h'}`;
      default: return String(value);
    }
  }

  // Progress and best results are worked out on the server (lib/goals.js).
  return { DIST, METRICS, parseDuration, formatDuration, parseKind, formatKind, fmtNumber };
})();

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------
window.createAchievementsView = (api, getUser) => {
  const $ = (id) => document.getElementById(id);
  const { METRICS, parseKind, formatKind } = window.GoalMath;
  let version = 0;
  let data = { totals: null, records: [], unit: 'kg' };
  let catalog = new Map(); // lower-case exercise name -> { id, name, tracking_type }, filled by searches
  let searchTimer = null;
  let goals = [];
  let loggingId = null;

  const COUNT_GOALS = {
    workouts: { key: 'saved_workouts', noun: 'workouts', label: 'Save more workouts' },
    sets: { key: 'logged_sets', noun: 'sets', label: 'Log more sets' },
  };

  // ---------- formatting helpers ----------
  const weightOpts = () => ({ weightUnit: data.unit, formatWeight: (kg) => Units.formatWeight(kg, data.unit) });
  const fmt = (kind, value, distUnit) => formatKind(kind, value, { ...weightOpts(), distUnit });
  const parse = (kind, raw, distUnit) => parseKind(kind, raw, { ...weightOpts(), distUnit });

  const defaultDistUnit = () => (data.unit === 'lb' ? 'mi' : 'km');
  const formatRecord = (record) => fmt(record.kind, record.value, defaultDistUnit()) + (record.type === 'max_set_volume' ? ' total' : '');
  const shortDate = (when) => new Date(when).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  // How far is left, e.g. "11 lb to go" or "0:20 to go".
  function remainingText(goal) {
    if (goal.type !== 'exercise') {
      const left = goal.target - Number(goal.current || 0);
      return left > 0 ? ` · ${left} to go` : '';
    }
    if (goal.current == null) return '';
    const kind = METRICS[goal.metric].kind;
    const left = Math.abs(goal.target - goal.current);
    return left > 0 ? ` · ${kind === 'count' ? `${left} more reps` : `${fmt(kind, left, goal.unit)} to go`}` : '';
  }

  // ---------- goal maths ----------
  // The server sends each goal's best result so far (from logged sets and results logged by hand).
  const currentFor = (goal) => goal.current ?? null;

  function qualifierText(goal) {
    const q = goal.qualifier;
    if (!q) return '';
    if (q.distance) return ` over ${fmt('distance', q.distance, goal.unit)}`;
    if (q.reps) return ` for ${q.reps}+ reps`;
    if (q.weight) return ` at ${fmt('weight', q.weight)}`;
    return '';
  }

  function goalTexts(goal) {
    if (goal.type === 'exercise') {
      const m = METRICS[goal.metric];
      const verb = m.better === 'higher' ? 'at least' : 'under';
      return { title: goal.exercise, sub: `${m.label} ${verb} ${fmt(m.kind, goal.target, goal.unit)}${qualifierText(goal)}` };
    }
    const spec = COUNT_GOALS[goal.type];
    return { title: spec.label, sub: `${goal.target - goal.baseline} more` };
  }

  function evaluate(goal) {
    let pct;
    let label;
    if (goal.type === 'exercise') {
      const m = METRICS[goal.metric];
      const current = currentFor(goal);
      pct = goal.progress;
      label = current === null ? 'No result yet. Log one when you have it.' : `Best so far ${fmt(m.kind, current, goal.unit)}`;
    } else {
      const spec = COUNT_GOALS[goal.type];
      const now = Number(goal.current || 0);
      const needed = goal.target - goal.baseline;
      const done = Math.max(0, now - goal.baseline);
      pct = needed > 0 ? Math.min(1, done / needed) : 0;
      label = `${Math.min(done, needed)} of ${needed} ${spec.noun}`;
    }
    let status = 'active';
    let statusText = 'In progress';
    if (pct >= 1 || goal.completedAt) {
      status = 'done';
      statusText = 'Completed';
    } else if (goal.deadline) {
      const end = new Date(`${goal.deadline}T23:59:59`).getTime();
      const startTime = goal.createdAt ? new Date(goal.createdAt).getTime() : Date.now();
      const now = Date.now();
      if (now > end) {
        status = 'overdue';
        statusText = 'Past deadline';
      } else if (end > startTime) {
        const elapsed = (now - startTime) / (end - startTime);
        if (elapsed > pct + 0.15) {
          status = 'behind';
          statusText = 'Behind pace';
        } else {
          status = 'on-track';
          statusText = 'On track';
        }
      }
    }
    return { pct, label, status, statusText };
  }

  // ---------- rendering ----------
  function renderTotals() {
    const totals = data.totals || {};
    $('achievements-workouts').textContent = totals.workouts ?? '—';
    $('achievements-week').textContent = totals.workouts_this_week ?? '—';
    $('achievements-prs').textContent = totals.records ?? '—';
    $('achievements-goals-done').textContent = totals.goals_completed ?? '—';
  }

  function renderGoals() {
    const list = $('goals-list');
    list.replaceChildren();
    $('goals-empty').hidden = goals.length > 0;
    const rendered = goals.map((goal) => ({ goal, result: evaluate(goal) }));
    rendered.sort((a, b) => (a.result.status === 'done') - (b.result.status === 'done'));
    for (const { goal, result } of rendered) {
      const texts = goalTexts(goal);
      const item = document.createElement('li');
      item.className = `goal-item goal-${result.status}`;
      const heading = document.createElement('h3');
      heading.textContent = texts.title;
      const badge = document.createElement('span');
      badge.className = 'goal-status';
      badge.textContent = result.statusText;
      const top = document.createElement('div');
      top.className = 'goal-top';
      top.append(heading, badge);
      const sub = document.createElement('p');
      sub.className = 'goal-sub';
      sub.textContent = texts.sub;
      const bar = document.createElement('progress');
      bar.max = 100;
      bar.value = Math.round(result.pct * 100);
      bar.setAttribute('aria-label', `${texts.title}: ${texts.sub}, progress`);
      const detail = document.createElement('p');
      detail.className = 'muted';
      const due = goal.deadline ? ` · Due ${new Date(`${goal.deadline}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : '';
      detail.textContent = `${result.label} (${Math.round(result.pct * 100)}%)${remainingText(goal)}${due}`;
      const actions = document.createElement('div');
      actions.className = 'goal-actions';
      if (goal.completedAt) {
        const when = new Date(goal.completedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        detail.textContent = `Completed ${when}${goal.completedWorkoutId ? '' : ' (logged by hand)'}`;
        if (goal.completedWorkoutId) {
          const link = document.createElement('a');
          link.href = `/workouts/${goal.completedWorkoutId}`;
          link.textContent = 'See the workout';
          actions.appendChild(link);
        }
      } else if (goal.type === 'exercise') {
        const log = document.createElement('button');
        log.type = 'button';
        log.textContent = 'Log result';
        log.setAttribute('aria-label', `Log a result for ${texts.title}`);
        log.addEventListener('click', () => openLogDialog(goal));
        actions.appendChild(log);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link-btn';
      remove.textContent = 'Delete';
      remove.setAttribute('aria-label', `Delete goal: ${texts.title}, ${texts.sub}`);
      remove.addEventListener('click', async () => {
        remove.disabled = true;
        try {
          await api('DELETE', `${GOALS_API}/${goal.id}`, {});
          goals = goals.filter((g) => g.id !== goal.id);
          renderGoals();
          $('goals-page-status').textContent = 'Goal deleted.';
        } catch (error) {
          remove.disabled = false;
          $('goals-page-status').textContent = `Could not delete that goal: ${error.message}`;
        }
      });
      actions.appendChild(remove);
      item.append(top, sub, bar, detail, actions);
      list.appendChild(item);
    }
  }

  // One card per exercise, most recently improved first, with a "set a goal" shortcut on each record.
  function renderRecords() {
    const board = $('records-board');
    board.replaceChildren();
    const query = $('records-search').value.trim().toLowerCase();
    const byExercise = new Map();
    for (const record of data.records) {
      if (query && !String(record.exercise).toLowerCase().includes(query)) continue;
      if (!byExercise.has(record.exerciseId)) byExercise.set(record.exerciseId, []);
      byExercise.get(record.exerciseId).push(record);
    }
    $('records-empty').hidden = data.records.length > 0;
    $('records-none').hidden = !(data.records.length > 0 && byExercise.size === 0);
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    for (const list of byExercise.values()) {
      const card = document.createElement('li');
      card.className = 'record-card';
      const heading = document.createElement('h3');
      heading.textContent = list[0].exercise;
      const rows = document.createElement('ul');
      rows.className = 'record-rows';
      for (const record of list) {
        const row = document.createElement('li');
        const fresh = record.achievedAt && new Date(record.achievedAt).getTime() > weekAgo;
        const badge = document.createElement('span');
        badge.className = fresh ? 'pr-badge pr-new' : 'pr-badge';
        badge.textContent = fresh ? 'New' : 'PR';
        const text = document.createElement('span');
        text.textContent = `${record.label}: ${formatRecord(record)}`;
        row.append(badge, text);
        const meta = document.createElement('small');
        meta.className = 'muted record-meta';
        const link = document.createElement('a');
        link.href = `/workouts/${record.workoutId}`;
        link.textContent = record.achievedAt ? shortDate(record.achievedAt) : record.workoutName || 'See workout';
        meta.append(link);
        if (record.previous != null) meta.append(` · up from ${fmt(record.kind, record.previous, defaultDistUnit())}`);
        row.appendChild(meta);
        if (record.goalMetric) {
          const aim = document.createElement('button');
          aim.type = 'button';
          aim.className = 'link-btn record-goal';
          aim.textContent = 'Set a goal';
          aim.setAttribute('aria-label', `Set a goal to beat ${record.exercise} ${record.label.toLowerCase()}`);
          aim.addEventListener('click', () => openGoalDialog(record));
          row.appendChild(aim);
        }
        rows.appendChild(row);
      }
      card.append(heading, rows);
      board.appendChild(card);
    }
  }

  function renderAll() {
    renderTotals();
    renderGoals();
    renderRecords();
  }

  // ---------- data ----------
  async function load() {
    clear();
    const activeVersion = version;
    $('achievements-status').textContent = 'Loading your achievements…';
    try {
      const [achievements, goalResult] = await Promise.all([api('GET', '/api/achievements'), api('GET', GOALS_API)]);
      if (activeVersion !== version) return;
      data = { totals: achievements.totals, records: achievements.records || [], unit: achievements.weightUnit };
      goals = goalResult.goals || [];
      renderAll();
      $('achievements-status').textContent = '';
    } catch (error) {
      if (activeVersion !== version) return;
      $('achievements-status').textContent = `Could not load your achievements: ${error.message}`;
      $('achievements-retry').hidden = false;
    }
  }

  function clear() {
    version += 1;
    data = { totals: null, records: [], unit: 'kg' };
    catalog = new Map();
    clearTimeout(searchTimer);
    goals = [];
    loggingId = null;
    $('achievements-status').textContent = '';
    $('achievements-retry').hidden = true;
    $('goals-page-status').textContent = '';
    $('goals-list').replaceChildren();
    $('records-board').replaceChildren();
    $('records-search').value = '';
    $('goals-empty').hidden = true;
    $('records-empty').hidden = true;
    $('records-none').hidden = true;
    for (const id of ['achievements-workouts', 'achievements-week', 'achievements-prs', 'achievements-goals-done']) $(id).textContent = '—';
    $('goal-dialog').close();
    $('goal-log-dialog').close();
  }

  // ---------- goal dialog ----------
  function findExercise(name) {
    const wanted = name.trim().toLowerCase();
    return wanted ? catalog.get(wanted) || null : null;
  }

  // Looks exercises up as the user types and offers them in the datalist.
  function searchExercises() {
    clearTimeout(searchTimer);
    const query = $('goal-exercise').value.trim();
    if (query.length < 2) return;
    const activeVersion = version;
    searchTimer = setTimeout(async () => {
      try {
        const { exercises = [] } = await api('GET', EXERCISE_SEARCH_API(query));
        if (activeVersion !== version) return;
        for (const e of exercises) catalog.set(String(e.name).toLowerCase(), e);
        $('goal-exercise-list').replaceChildren(...exercises.map((e) => {
          const option = document.createElement('option');
          option.value = e.name;
          return option;
        }));
        syncGoalForm();
      } catch (error) {
        // Searching is a convenience; the server still checks the name on save.
      }
    }, 200);
  }

  function allowedMetrics(name) {
    const match = findExercise(name);
    const mapped = match && TRACKING_METRICS[match.tracking_type];
    return mapped || Object.keys(METRICS);
  }

  // A next step up from a record, as the user would type it: +5 lb / +2.5 kg, +1 rep, about 10% further or longer,
  // or about 5% faster pace.
  function suggestTarget(record) {
    const unit = defaultDistUnit();
    const per = window.GoalMath.DIST[unit];
    switch (record.goalMetric) {
      case 'weight': {
        const shown = Units.fromKg(record.value, data.unit);
        const step = data.unit === 'lb' ? 5 : 2.5;
        // Next round number, at least half a step above the record (159.8 lb -> 165, not 160)
        const next = Math.ceil(shown / step) * step;
        return String(next - shown < step / 2 ? next + step : next);
      }
      case 'volume': return String(Math.ceil(Units.fromKg(record.value, data.unit) * 1.05));
      case 'reps': return String(record.value + 1);
      case 'duration': return window.GoalMath.formatDuration(Math.ceil((record.value * 1.1) / 5) * 5);
      case 'distance': return window.GoalMath.fmtNumber((record.value * 1.1) / per);
      case 'pace': return window.GoalMath.formatDuration(record.value * 0.95 * per);
      default: return '';
    }
  }

  // from: optional record to aim past, which fills in the exercise, metric and a suggested target.
  function openGoalDialog(from = null) {
    $('goal-form').reset();
    $('goal-error').hidden = true;
    const known = new Map(data.records.map((r) => [r.exercise, r]));
    for (const r of known.values()) catalog.set(r.exercise.toLowerCase(), { id: r.exerciseId, name: r.exercise, tracking_type: r.trackingType });
    $('goal-exercise-list').replaceChildren(...[...known.keys()].sort().map((name) => {
      const option = document.createElement('option');
      option.value = name;
      return option;
    }));
    $('goal-unit').value = defaultDistUnit();
    $('goal-metric').dataset.allowed = '';
    if (from && from.goalMetric) {
      $('goal-kind').value = 'exercise';
      $('goal-exercise').value = from.exercise;
      syncGoalForm();
      $('goal-metric').value = from.goalMetric;
      syncGoalForm();
      $('goal-target').value = suggestTarget(from);
    }
    syncGoalForm();
    $('goal-dialog').showModal();
    (from ? $('goal-target') : $('goal-kind')).focus();
  }

  const TARGET_HINTS = {
    weight: () => `Target (${data.unit === 'lb' ? 'lb' : 'kg'})`,
    count: () => 'Target reps',
    distance: () => 'Target distance (unit below)',
    duration: () => 'Target (mm:ss, or h:mm:ss)',
    pace: () => 'Target pace per distance unit (mm:ss)',
    speed: () => 'Target speed (unit below)',
  };
  const TARGET_PLACEHOLDERS = { weight: 'e.g. 100', count: 'e.g. 12', distance: 'e.g. 10', duration: 'e.g. 1:30 or 25:00', pace: 'e.g. 5:00', speed: 'e.g. 18' };

  function syncGoalForm() {
    const kind = $('goal-kind').value;
    const isExercise = kind === 'exercise';
    $('goal-exercise-fields').hidden = !isExercise;
    $('goal-count-fields').hidden = isExercise;
    $('goal-exercise').required = isExercise;
    $('goal-target').required = isExercise;
    $('goal-count').required = !isExercise;
    if (!isExercise) {
      $('goal-count-label').textContent = `How many more ${COUNT_GOALS[kind].noun}?`;
      return;
    }

    const allowed = allowedMetrics($('goal-exercise').value);
    const select = $('goal-metric');
    if (select.dataset.allowed !== allowed.join()) {
      const previous = select.value;
      select.replaceChildren(...allowed.map((key) => {
        const option = document.createElement('option');
        option.value = key;
        option.textContent = METRICS[key].label;
        return option;
      }));
      select.value = allowed.includes(previous) ? previous : allowed[0];
      select.dataset.allowed = allowed.join();
    }
    const metricKey = select.value;
    const metric = METRICS[metricKey];

    $('goal-qual-wrap').hidden = !metric.qualifier;
    if (metric.qualifier) {
      $('goal-qual-label').textContent = metric.qualifierLabel;
      $('goal-qual').required = Boolean(metric.qualifierRequired);
      $('goal-qual').placeholder = metric.qualifier === 'distance' ? 'e.g. 5' : metric.qualifier === 'reps' ? 'e.g. 5' : 'e.g. 60';
    } else {
      $('goal-qual').required = false;
    }
    const usesDistUnit = ['distance', 'pace', 'speed'].includes(metric.kind) || metric.qualifier === 'distance';
    $('goal-unit-wrap').hidden = !usesDistUnit;
    // Pace and speed per metre make no sense, so those only offer km and mi.
    const metres = $('goal-unit').querySelector('option[value="m"]');
    const noMetres = metric.kind === 'pace' || metric.kind === 'speed';
    metres.disabled = noMetres;
    if (noMetres && $('goal-unit').value === 'm') $('goal-unit').value = defaultDistUnit();

    $('goal-target-label').textContent = TARGET_HINTS[metric.kind]();
    $('goal-target').placeholder = TARGET_PLACEHOLDERS[metric.kind];
    const typed = $('goal-exercise').value.trim();
    $('goal-exercise-hint').textContent = typed && !findExercise(typed)
      ? 'Pick an exercise from the suggestions so your logged workouts count toward it.'
      : '';
    syncPreview();
  }

  // Shows how the typed target will be read, so "25" vs "25:00" isn't a surprise.
  function syncPreview() {
    const metric = METRICS[$('goal-metric').value];
    const preview = $('goal-preview');
    const raw = $('goal-target').value.trim();
    if (!metric || !raw) {
      preview.textContent = '';
      return;
    }
    const value = parse(metric.kind, raw, $('goal-unit').value);
    preview.textContent = Number.isNaN(value) ? '' : `Target: ${fmt(metric.kind, value, $('goal-unit').value)}`;
  }

  function showGoalError(message) {
    $('goal-error').textContent = message;
    $('goal-error').hidden = false;
  }

  async function submitGoal(event) {
    event.preventDefault();
    $('goal-error').hidden = true;
    const kind = $('goal-kind').value;
    const deadline = $('goal-deadline').value || null;
    if (deadline && new Date(`${deadline}T23:59:59`).getTime() < Date.now()) {
      showGoalError('Pick a deadline that has not passed.');
      return;
    }
    const body = { type: kind, deadline };

    if (kind === 'exercise') {
      const exercise = $('goal-exercise').value.trim();
      const metricKey = $('goal-metric').value;
      const metric = METRICS[metricKey];
      const unit = $('goal-unit').value;
      if (!exercise) return showGoalError('Enter an exercise.');
      const target = parse(metric.kind, $('goal-target').value, unit);
      if (Number.isNaN(target)) return showGoalError(`Enter a valid target (${TARGET_PLACEHOLDERS[metric.kind].replace('e.g. ', 'for example ')}).`);

      let qualifier = null;
      const rawQual = $('goal-qual').value.trim();
      if (metric.qualifier && rawQual) {
        const qualKind = metric.qualifier === 'distance' ? 'distance' : metric.qualifier === 'reps' ? 'count' : 'weight';
        const value = parse(qualKind, rawQual, unit);
        if (Number.isNaN(value)) return showGoalError('Enter a valid number for the extra condition.');
        qualifier = { [metric.qualifier]: value };
      } else if (metric.qualifierRequired) {
        return showGoalError('Enter the distance for this goal.');
      }
      const match = findExercise(exercise);
      Object.assign(body, match ? { exerciseId: match.id } : { exercise }, { metric: metricKey, unit, target, qualifier });
    } else {
      const more = Number($('goal-count').value);
      if (!Number.isInteger(more) || more < 1) return showGoalError('Enter a whole number greater than zero.');
      body.more = more;
    }

    const save = $('goal-form').querySelector('button[type="submit"]');
    if (save) save.disabled = true;
    try {
      const { goal } = await api('POST', GOALS_API, body);
      goals.unshift(goal);
      $('goal-dialog').close();
      renderGoals();
      $('goals-page-status').textContent = 'Goal added. Workouts you log will count toward it automatically.';
    } catch (error) {
      showGoalError(error.message);
    } finally {
      if (save) save.disabled = false;
    }
  }

  // ---------- log-a-result dialog ----------
  function openLogDialog(goal) {
    loggingId = goal.id;
    const metric = METRICS[goal.metric];
    const texts = goalTexts(goal);
    $('goal-log-title').textContent = `Log a result: ${texts.title}`;
    $('goal-log-context').textContent = texts.sub;
    const speedUnit = goal.unit === 'mi' ? 'mph' : goal.unit === 'm' ? 'm/s' : 'km/h';
    const logLabels = {
      weight: `Weight (${data.unit === 'lb' ? 'lb' : 'kg'})`,
      count: 'Reps',
      distance: `Distance (${goal.unit})`,
      duration: 'Time (mm:ss or h:mm:ss)',
      pace: `Pace per ${goal.unit} (mm:ss)`,
      speed: `Speed (${speedUnit})`,
    };
    $('goal-log-label').textContent = logLabels[metric.kind];
    $('goal-log-value').placeholder = TARGET_PLACEHOLDERS[metric.kind];
    $('goal-log-error').hidden = true;
    $('goal-log-form').reset();
    $('goal-log-dialog').showModal();
    $('goal-log-value').focus();
  }

  async function submitLog(event) {
    event.preventDefault();
    const goal = goals.find((g) => g.id === loggingId);
    if (!goal) return;
    const metric = METRICS[goal.metric];
    const value = parse(metric.kind, $('goal-log-value').value, goal.unit);
    const showLogError = (message) => {
      $('goal-log-error').textContent = message;
      $('goal-log-error').hidden = false;
    };
    if (Number.isNaN(value)) return showLogError('Enter a valid result.');
    try {
      const result = await api('POST', `${GOALS_API}/${goal.id}/results`, { value });
      goals = goals.map((g) => (g.id === goal.id ? result.goal : g));
      $('goal-log-dialog').close();
      renderGoals();
      const best = fmt(metric.kind, result.goal.current, goal.unit);
      if (result.goal.completedAt) $('goals-page-status').textContent = `🎉 Goal complete: ${goalTexts(result.goal).title}!`;
      else $('goals-page-status').textContent = result.improved ? `New best logged: ${best}.` : `Logged. Your best is still ${best}.`;
    } catch (error) {
      showLogError(error.message);
    }
  }

  for (const id of ['goal-kind', 'goal-metric', 'goal-unit']) $(id).addEventListener('change', syncGoalForm);
  $('goal-exercise').addEventListener('input', () => {
    syncGoalForm();
    searchExercises();
  });
  $('goal-target').addEventListener('input', syncPreview);
  $('goal-form').addEventListener('submit', submitGoal);
  $('goal-cancel').addEventListener('click', () => $('goal-dialog').close());
  $('goal-log-form').addEventListener('submit', submitLog);
  $('goal-log-cancel').addEventListener('click', () => $('goal-log-dialog').close());
  $('goal-add').addEventListener('click', () => openGoalDialog());
  $('records-search').addEventListener('input', renderRecords);
  $('achievements-retry').addEventListener('click', load);

  return { load, clear };
};