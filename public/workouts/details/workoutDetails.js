(() => {
  const $ = (id) => document.getElementById(id);

  function showError(msg) {
    const el = $('error');
    el.textContent = msg;
    el.hidden = !msg;
  }

  function formatSet(trackingType, s) {
    switch (trackingType) {
      case 'weight_and_reps': return `${s.weightKgs} kg × ${s.reps}`;
      case 'reps_only':       return `${s.reps} reps`;
      case 'duration':        return `${s.durationSecs} s`;
      case 'distance':
        return s.durationSecs != null
          ? `${s.distanceMeters} m in ${s.durationSecs} s`
          : `${s.distanceMeters} m`;
      default: return '';
    }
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

  // End-of-workout summary: goals this workout completed (the server marks them when the workout is saved)
  async function showCompletedGoals(workoutId) {
    try {
      const res = await fetch(`/api/goals?workout=${encodeURIComponent(workoutId)}`, { credentials: 'same-origin' });
      if (!res.ok) return;
      const { goals = [] } = await res.json();
      if (!goals.length) return;
      const box = $('goals-complete');
      const heading = document.createElement('h2');
      heading.id = 'goals-complete-title';
      heading.textContent = goals.length === 1 ? '🎉 Goal complete!' : `🎉 ${goals.length} goals complete!`;
      const list = document.createElement('ul');
      for (const goal of goals) {
        const item = document.createElement('li');
        const title = document.createElement('strong');
        title.textContent = goal.title;
        item.append(title, ` · ${goal.detail}`);
        list.appendChild(item);
      }
      const link = document.createElement('a');
      link.href = '/#achievements';
      link.textContent = 'See all your goals';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'goals-complete-close';
      close.setAttribute('aria-label', 'Dismiss');
      close.textContent = '×';
      close.addEventListener('click', () => { box.hidden = true; });
      box.replaceChildren(close, heading, list, link);
      box.hidden = false;
    } catch {
      // The summary is extra; never block the workout page on it
    }
  }

  (async () => {
    const id = location.pathname.split('/').filter(Boolean).pop();
    if (!/^\d+$/.test(id)) return showError('No workout id given.');

    try {
      const res = await fetch(`/api/workouts/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
      if (res.status === 401) { window.location.href = '/'; return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load workout');

      const w = data.workout ?? data;
      $('title').textContent = w.name;
      document.title = w.name;
      if (w.createdAt) {
        $('date').textContent = new Date(w.createdAt).toLocaleString();
        $('date').hidden = false;
      }

      for (const ex of w.exercises || []) {
        const card = document.createElement('div');
        card.className = 'card';

        const h = document.createElement('h2');
        h.textContent = ex.name;

        const ol = document.createElement('ol');
        for (const s of ex.sets) {
          const li = document.createElement('li');
          li.textContent = formatSet(ex.trackingType, s);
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