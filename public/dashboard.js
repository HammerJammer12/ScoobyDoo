window.createDashboardView = (api) => {
  const $ = (id) => document.getElementById(id);
  const status = $('dashboard-status');
  const recent = $('dashboard-recent');
  const empty = $('dashboard-recent-empty');
  const retry = $('dashboard-retry');
  const suggestion = window.createWorkoutView(api, { daily: true, prefix: 'dashboard' });
  let version = 0;

  function clear() {
    version += 1;
    suggestion.clear();
    recent.replaceChildren();
    empty.hidden = true;
    retry.hidden = true;
    status.textContent = '';
    $('dashboard-achievements').replaceChildren();
    $('dashboard-achievements-empty').hidden = false;
    $('dashboard-notifications').textContent = 'No notifications to show.';
    $('dashboard-effort').hidden = true;
    $('dashboard-effort').replaceChildren();
    $('progress-dialog').close();
    $('workout-history-dialog').close();
    for (const key of ['workout', 'set', 'pr']) $(`dashboard-${key}-count`).textContent = '—';
    const rings = document.querySelector('.goal-rings');
    rings.setAttribute('aria-label', 'No goals have been set');
    rings.replaceChildren(...Array.from({ length: 3 }, () => {
      const ring = document.createElement('div');
      ring.className = 'goal-ring';
      ring.innerHTML = '<span>—</span><small>No goal yet</small>';
      return ring;
    }));
  }

  function renderRecent(workout, activeVersion) {
    const item = document.createElement('li');
    const heading = document.createElement('h3');
    heading.textContent = workout.name;
    const summary = document.createElement('p');
    summary.className = 'muted';
    summary.textContent = `${workout.exercise_count} exercise${workout.exercise_count === 1 ? '' : 's'} · ${workout.set_count} sets recorded`;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'View details';
    button.setAttribute('aria-expanded', 'false');
    const details = document.createElement('p');
    details.id = `recent-workout-${workout.id}`;
    details.className = 'muted';
    details.hidden = true;
    details.setAttribute('aria-live', 'polite');
    button.setAttribute('aria-controls', details.id);
    let request = 0;
    button.addEventListener('click', async () => {
      const currentRequest = ++request;
      details.hidden = !details.hidden;
      button.setAttribute('aria-expanded', String(!details.hidden));
      button.textContent = details.hidden ? 'View details' : 'Hide details';
      if (details.hidden) return;
      details.textContent = 'Loading workout…';
      try {
        const { workout: selected } = await api('GET', `/api/workouts/${encodeURIComponent(workout.id)}`);
        if (activeVersion !== version || request !== currentRequest) return;

        const names = (selected.exercises || []).map((e) => e.name).join(', ');
        const muscles = new Set((selected.exercises || []).map((e) => e.primaryMuscle).filter(Boolean));
        const primary = selected.primary_muscle ?? [...muscles].join(', ') ?? 'Not specified';
        const secondary = (selected.secondary_muscles || []).join(', ') || 'Not specified';
        
        details.textContent = `Exercises: ${names || 'None'}. Primary muscle: ${primary || 'Not specified'}. Also active: ${secondary}.`;
      } catch (error) {
        if (activeVersion === version && request === currentRequest) details.textContent = `Could not load details: ${error.message}`;
      }
    });
    item.append(heading, summary, button, details);
    return item;
  }

  // Backup for the prompt on the workout page: a recent workout that was never rated or skipped
  async function loadEffortPrompt(activeVersion) {
    try {
      const { workout } = await api('GET', '/api/effort/pending');
      if (!workout || activeVersion !== version) return;
      const done = new Date(workout.completed_at);
      const today = new Date().toDateString() === done.toDateString();
      const when = today ? 'today' : done.toLocaleDateString(undefined, { weekday: 'long' });
      $('dashboard-effort').replaceChildren(EffortPrompt.render(workout, {
        question: `How hard was ${workout.name} (${when})?`,
      }));
      $('dashboard-effort').hidden = false;
    } catch {
      // Optional; the rest of the dashboard does not depend on it
    }
  }

  const shortDate = (when) => new Date(when).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const openAchievements = () => $('view-achievements').click();

  // The three active goals closest to done, as rings that fill with progress. Empty slots invite a new goal.
  function renderGoalRings(goals) {
    const rings = goals.filter((g) => !g.completedAt).sort((a, b) => b.progress - a.progress).slice(0, 3);
    const box = document.querySelector('.goal-rings');
    box.setAttribute('aria-label', rings.length ? 'Your goals closest to done' : 'No goals have been set');
    const items = rings.map((goal) => {
      const pct = Math.round(goal.progress * 100);
      const ring = document.createElement('button');
      ring.type = 'button';
      ring.className = 'goal-ring has-goal';
      ring.style.setProperty('--pct', pct);
      ring.setAttribute('aria-label', `${goal.title}: ${goal.detail}, ${pct}% done. Open goals`);
      ring.title = `${goal.title}: ${goal.detail}`;
      const inner = document.createElement('span');
      inner.className = 'goal-ring-inner';
      const value = document.createElement('span');
      value.textContent = `${pct}%`;
      const label = document.createElement('small');
      label.textContent = goal.title;
      inner.append(value, label);
      ring.append(inner);
      ring.addEventListener('click', openAchievements);
      return ring;
    });
    while (items.length < 3) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'goal-ring add-goal';
      const plus = document.createElement('span');
      plus.textContent = '+';
      plus.setAttribute('aria-hidden', 'true');
      const label = document.createElement('small');
      label.textContent = 'Set a goal';
      add.append(plus, label);
      add.addEventListener('click', openAchievements);
      items.push(add);
    }
    box.replaceChildren(...items);
  }

  // Recent achievements: beaten personal records and completed goals, newest first.
  function renderAchievements(records, goals, weightUnit) {
    const distUnit = weightUnit === 'lb' ? 'mi' : 'km';
    const beaten = records.filter((r) => r.previous != null);
    const prs = (beaten.length ? beaten : records).slice(0, 3).map((r, i) => ({
      when: r.achievedAt ? new Date(r.achievedAt).getTime() : -i,
      badge: 'PR',
      text: `${r.exercise}: ${r.label.toLowerCase()} ${GoalMath.formatKind(r.kind, r.value, {
        distUnit, weightUnit, formatWeight: (kg) => Units.formatWeight(kg, weightUnit),
      })}`,
      href: `/workouts/${r.workoutId}`,
    }));
    const done = goals.filter((g) => g.completedAt).slice(0, 3).map((g) => ({
      when: new Date(g.completedAt).getTime(),
      badge: 'Goal',
      text: `${g.title}: ${g.detail}`,
    }));
    const items = [...done, ...prs].sort((a, b) => b.when - a.when).slice(0, 3);
    $('dashboard-achievements-empty').hidden = items.length > 0;
    $('dashboard-achievements').replaceChildren(...items.map((entry) => {
      const item = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = entry.badge === 'Goal' ? 'pr-badge goal-badge' : 'pr-badge';
      badge.textContent = entry.badge;
      const text = document.createElement(entry.href ? 'a' : 'span');
      if (entry.href) text.href = entry.href;
      text.textContent = entry.text;
      item.append(badge, text);
      return item;
    }));

    const recentGoal = goals.find((g) => g.completedAt && Date.now() - new Date(g.completedAt).getTime() < 3 * 24 * 3600 * 1000);
    if (recentGoal) $('dashboard-notifications').textContent = `🎉 Goal complete: ${recentGoal.title} (${shortDate(recentGoal.completedAt)})`;
    else if (prs.length) $('dashboard-notifications').textContent = `Latest personal record: ${prs[0].text}`;
  }

  async function loadGoalsAndRecords(activeVersion, weightUnit) {
    const [achievements, goalResult] = await Promise.all([
      api('GET', '/api/achievements').catch(() => null),
      api('GET', '/api/goals').catch(() => null),
    ]);
    if (activeVersion !== version) return;
    const goals = goalResult?.goals || [];
    if (goalResult) renderGoalRings(goals);
    if (achievements) {
      $('dashboard-pr-count').textContent = achievements.totals.records;
      renderAchievements(achievements.records || [], goals, weightUnit);
    }
  }

  async function load() {
    clear();
    const activeVersion = version;
    const today = new Date();
    $('dashboard-date').textContent = today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    $('dashboard-date').dateTime = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    suggestion.load([$('dashboard-suggestion')]);
    status.textContent = 'Loading your dashboard…';
    try {
      const { summary, recentWorkouts, weightUnit } = await api('GET', '/api/dashboard');
      if (activeVersion !== version) return;
      $('dashboard-workout-count').textContent = summary.saved_workouts;
      $('dashboard-set-count').textContent = summary.logged_sets;
      $('dashboard-pr-count').textContent = summary.personal_records;
      recent.replaceChildren(...recentWorkouts.map(workout => renderRecent(workout, activeVersion)));
      empty.hidden = recentWorkouts.length > 0;
      loadGoalsAndRecords(activeVersion, weightUnit);
      loadEffortPrompt(activeVersion);
      status.textContent = '';
    } catch (error) {
      if (activeVersion !== version) return;
      status.textContent = `Could not load your dashboard: ${error.message}`;
      retry.hidden = false;
    }
  }
  function showProgress() {
    $('progress-dialog').showModal();
  }
  $('dashboard-check-progress').addEventListener('click', showProgress);
  $('close-progress').addEventListener('click', () => $('progress-dialog').close());
  $('close-workout-history').addEventListener('click', () => $('workout-history-dialog').close());
  $('dashboard-view-all').addEventListener('click', async () => {
    const activeVersion = version;
    const history = $('workout-history-list');
    const historyStatus = $('workout-history-status');
    history.replaceChildren();
    historyStatus.textContent = 'Loading saved workouts…';
    $('workout-history-dialog').showModal();
    try {
      const { workouts } = await api('GET', '/api/workouts');
      if (activeVersion !== version) return;
      for (const workout of workouts) {
        const item = document.createElement('li');
        const exercises = `${workout.exerciseCount} exercise${workout.exerciseCount === 1 ? '' : 's'}`;
        const sets = `${workout.setCount} set${workout.setCount === 1 ? '' : 's'}`;
        item.textContent = `${workout.name} · ${exercises} · ${sets}`;
        history.appendChild(item);
      }
      historyStatus.textContent = workouts.length ? 'Shown in save order.' : 'No saved workouts yet.';
    } catch (error) {
      if (activeVersion === version) historyStatus.textContent = `Could not load workouts: ${error.message}`;
    }
  });
  retry.addEventListener('click', load);
  return { load, clear, showProgress };
};
