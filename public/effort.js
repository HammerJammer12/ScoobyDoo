// "How hard was that?" 1-10 rating for a logged workout, shared by the create page and the dashboard.
// EffortPrompt.render(workout, { question, onDone }) returns an element; onDone(effort|null) runs after
// the rating (or skip) is saved.
window.EffortPrompt = (() => {
  const LABELS = { 1: 'very easy', 3: 'easy', 5: 'moderate', 7: 'hard', 9: 'very hard', 10: 'all-out' };

  async function save(workoutId, body) {
    const res = await fetch(`/api/effort/${encodeURIComponent(workoutId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) window.location.href = '/';
    if (!res.ok) throw new Error(data.error || 'Could not save your rating');
    return data;
  }

  function render(workout, { question, onDone } = {}) {
    const box = document.createElement('div');
    box.className = 'effort-prompt';

    const ask = document.createElement('p');
    ask.className = 'effort-question';
    ask.textContent = question || `How hard was ${workout.name}?`;

    const scale = document.createElement('div');
    scale.className = 'effort-scale';
    scale.setAttribute('role', 'group');
    scale.setAttribute('aria-label', 'Effort from 1, very easy, to 10, all-out');

    const hint = document.createElement('p');
    hint.className = 'effort-hint muted';
    hint.textContent = '1 = very easy · 10 = all-out';

    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'effort-skip';
    skip.textContent = 'Skip';

    const msg = document.createElement('p');
    msg.className = 'effort-msg';
    msg.setAttribute('role', 'status');

    const buttons = [];
    async function submit(body) {
      for (const b of [...buttons, skip]) b.disabled = true;
      msg.textContent = '';
      try {
        await save(workout.id, body);
        box.replaceChildren(Object.assign(document.createElement('p'), {
          className: 'effort-msg',
          textContent: body.skip ? 'Okay, not rated.' : `Effort saved: ${body.effort}/10 (${labelFor(body.effort)}).`,
        }));
        if (onDone) onDone(body.skip ? null : body.effort);
      } catch (ex) {
        for (const b of [...buttons, skip]) b.disabled = false;
        msg.textContent = ex.message;
      }
    }

    for (let n = 1; n <= 10; n++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = n;
      b.setAttribute('aria-label', `${n} out of 10, ${labelFor(n)}`);
      b.addEventListener('click', () => submit({ effort: n }));
      buttons.push(b);
    }
    skip.addEventListener('click', () => submit({ skip: true }));
    scale.append(...buttons);

    box.append(ask, scale, hint, skip, msg);
    return box;
  }

  // Nearest label at or below n, so 8 reads "hard" and 2 reads "very easy"
  function labelFor(n) {
    for (let i = n; i >= 1; i--) if (LABELS[i]) return LABELS[i];
    return '';
  }

  return { render };
})();
