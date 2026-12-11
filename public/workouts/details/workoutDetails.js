(() => {
  const $ = (id) => document.getElementById(id);

  function showError(msg) {
    const el = $('error');
    el.textContent = msg;
    el.hidden = !msg;
  }

  function formatSet(trackingType, s, weightUnit) {
    switch (trackingType) {
      case 'weight_and_reps': return `${Units.formatWeight(s.weightKgs, weightUnit)} × ${s.reps}`;
      case 'reps_only':       return `${s.reps} reps`;
      case 'duration':        return `${s.durationSecs} s`;
      case 'distance':
        return s.durationSecs != null
          ? `${s.distanceMeters} m in ${s.durationSecs} s`
          : `${s.distanceMeters} m`;
      default: return '';
    }
  }

  const RECORD_LABELS = {
    max_weight: 'Heaviest', max_est_1rm: 'Best est. 1RM', max_set_volume: 'Best set volume', max_reps: 'Most reps',
  };

  // A badge for each personal record the set achieved
  function recordBadges(set) {
    return (set.records || []).map((type) => {
      const badge = document.createElement('span');
      badge.className = 'pr-badge';
      badge.textContent = `PR · ${RECORD_LABELS[type] ?? type}`;
      return badge;
    });
  }

  // Right after saving (or when reopening a recent unrated workout), ask how hard it was
  async function askForEffort(w) {
    try {
      const res = await fetch('/api/effort/pending', { credentials: 'same-origin' });
      if (!res.ok) return;
      const { workout } = await res.json();
      if (!workout || String(workout.id) !== String(w.id)) return;
      $('effort').replaceChildren(EffortPrompt.render(workout, { question: 'How hard was this workout?' }));
      $('effort').hidden = false;
    } catch {
      // The rating is optional; never block the page on it
    }
  }

  // End-of-workout summary: goals this workout completed and personal records it beat
  async function showCompletedGoals(workoutId) {
    const get = async (url) => {
      const res = await fetch(url, { credentials: 'same-origin' });
      return res.ok ? res.json() : {};
    };
    try {
      const [{ goals = [] }, { records = [] }] = await Promise.all([
        get(`/api/goals?workout=${encodeURIComponent(workoutId)}`),
        get(`/api/achievements?workout=${encodeURIComponent(workoutId)}`),
      ]);
      if (!goals.length && !records.length) return;
      const box = $('goals-complete');
      const parts = [];
      const section = (title, items) => {
        const heading = document.createElement(parts.length ? 'h3' : 'h2');
        if (!parts.length) heading.id = 'goals-complete-title';
        heading.textContent = title;
        const list = document.createElement('ul');
        for (const [strong, rest] of items) {
          const item = document.createElement('li');
          const name = document.createElement('strong');
          name.textContent = strong;
          item.append(name, ` · ${rest}`);
          list.appendChild(item);
        }
        parts.push(heading, list);
      };
      if (goals.length) {
        section(goals.length === 1 ? '🎉 Goal complete!' : `🎉 ${goals.length} goals complete!`, goals.map((g) => [g.title, g.detail]));
      }
      if (records.length) {
        section(records.length === 1 ? '🏆 New personal record' : `🏆 ${records.length} new personal records`, records.map((r) => [r.exercise, r.text]));
      }
      const link = document.createElement('a');
      link.href = '/#achievements';
      link.textContent = goals.length ? 'See all your goals' : 'See all your records';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'goals-complete-close';
      close.setAttribute('aria-label', 'Dismiss');
      close.textContent = '×';
      close.addEventListener('click', () => { box.hidden = true; });
      box.replaceChildren(close, ...parts, link);
      box.hidden = false;
    } catch {
      // The summary is extra; never block the workout page on it
    }
  }

  (async () => {
    const id = location.pathname.split('/').filter(Boolean).pop();
    if (!/^\d+$/.test(id)) return showError('No workout id given.');

    try {
      const [res, me] = await Promise.all([
        fetch(`/api/workouts/${encodeURIComponent(id)}`, { credentials: 'same-origin' }),
        fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({})),
      ]);
      if (res.status === 401) { window.location.href = '/'; return; }
      const weightUnit = Units.isWeightUnit(me.user?.weight_unit) ? me.user.weight_unit : 'lb';
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load workout');

      const w = data.workout ?? data;
      $('title').textContent = w.name;
      document.title = w.name;
      const when = w.completedAt ?? w.createdAt;
      if (when) {
        $('date').textContent = new Date(when).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' });
        $('date').hidden = false;
      }
      if (w.effort != null) {
        $('effort-summary').textContent = `Effort: ${w.effort}/10`;
        $('effort-summary').hidden = false;
      }
      $('edit').href = `/workouts/create/?edit=${encodeURIComponent(w.id)}`;
      $('edit').hidden = false;

      if (w.image_path) {
        const img = document.createElement('img');
        img.src = w.image_path;
        img.alt = `Photo for ${w.name}`;
        img.style.maxWidth = '100%';
        $('exercises').before(img);
      }

      for (const ex of w.exercises || []) {
        const card = document.createElement('div');
        card.className = 'card';

        const h = document.createElement('h2');
        h.textContent = ex.name;

        const ol = document.createElement('ol');
        for (const s of ex.sets) {
          const li = document.createElement('li');
          li.className = 'set-line';
          li.append(formatSet(ex.trackingType, s, weightUnit), ...recordBadges(s));
          ol.appendChild(li);
        }

        card.append(h, ol);
        $('exercises').appendChild(card);
      }
      await Promise.all([showCompletedGoals(id), askForEffort(w)]);
    } catch (e) {
      showError(e.message);
    }
  })();
})();