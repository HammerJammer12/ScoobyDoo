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
          li.append(formatSet(ex.trackingType, s), ...recordBadges(s));
          ol.appendChild(li);
        }

        card.append(h, ol);
        $('exercises').appendChild(card);
      }
      await askForEffort(w);
    } catch (e) {
      showError(e.message);
    }
  })();
})();