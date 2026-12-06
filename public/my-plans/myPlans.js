(() => {
  const $ = (id) => document.getElementById(id);
  const SEPARATOR = ' - '; // plans saved from /plan/ name each day "<plan> - <day>"

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) window.location.href = '/';
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
    return data;
  }

  // Small helper for building elements without innerHTML
  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
  }

  function prescription(e) {
    if (e.target_duration) return `${e.target_sets} × ${e.target_duration}s`;
    if (e.target_reps) return `${e.target_sets} × ${e.target_reps}`;
    return e.target_sets ? `${e.target_sets} sets` : '';
  }

  // "Winter Strength - Push" -> plan "Winter Strength", day "Push"; other templates stand alone
  function groupByPlan(templates) {
    const plans = new Map();
    for (const t of templates) {
      const cut = t.name.lastIndexOf(SEPARATOR);
      const plan = cut > 0 ? t.name.slice(0, cut) : t.name;
      const day = cut > 0 ? t.name.slice(cut + SEPARATOR.length) : t.name;
      if (!plans.has(plan)) plans.set(plan, []);
      plans.get(plan).push({ ...t, day });
    }
    return plans;
  }

  function renderDay(t) {
    const start = el('a', {
      className: 'button primary',
      href: `/workouts/create/?template=${encodeURIComponent(t.id)}`,
      textContent: 'Start workout',
    });

    // Two clicks to delete, so a stray tap doesn't remove a day
    const del = el('button', { type: 'button', textContent: 'Delete' });
    del.addEventListener('click', async () => {
      if (!del.classList.contains('danger')) {
        del.classList.add('danger');
        del.textContent = 'Confirm delete';
        return;
      }
      del.disabled = true;
      try {
        await api('DELETE', `/api/templates/${encodeURIComponent(t.id)}`, {});
        await load();
      } catch (ex) {
        del.disabled = false;
        del.textContent = ex.message;
      }
    });

    const count = t.exercises.length;
    return el('div', { className: 'day saved-plan-day' },
      el('div', { className: 'day-head' },
        el('div', {className:'plan-day-heading'}, el('h3', { textContent: t.day }),
          el('span', {className:'meta',textContent:`${count} exercise${count === 1 ? '' : 's'}`})),
        el('div', {className:'plan-day-actions'}, start, del)),
      el('ul', { className: 'exercises' }, ...t.exercises.map((e) => el('li', {},
        el('div', {}, el('span', {className:'name',textContent:e.name}),
          el('div', { className: 'meta', textContent: [e.primary_muscle, e.equipment].filter(Boolean).join(' · ') })),
        el('span', { className: 'rx', textContent: prescription(e) })))));
  }

  async function load() {
    $('status').textContent = 'Loading your plans…';
    $('status').className = 'muted';
    $('status').hidden = false;
    $('retry-plans').hidden = true;
    $('retry-plans').disabled = true;
    $('plans-empty').hidden = true;
    $('plans-guide').hidden = true;
    $('plan-summary').hidden = true;
    try {
      const { templates } = await api('GET', '/api/templates');
      const plans = groupByPlan(templates);
      $('status').hidden = true;
      $('plans-empty').hidden = templates.length > 0;
      $('plans-guide').hidden = templates.length > 0;
      $('plan-summary').hidden = templates.length === 0;
      $('plan-count').textContent = plans.size;
      $('plan-count-label').textContent = plans.size === 1 ? 'saved plan' : 'saved plans';
      $('day-count').textContent = templates.length;
      $('day-count-label').textContent = templates.length === 1 ? 'workout day' : 'workout days';
      $('plans').replaceChildren(...[...plans].map(([name, days]) => el('section', { className: 'card saved-plan-card' },
        el('div', {className:'saved-plan-heading'},
          el('h2', { textContent: name }),
          el('span', {className:'plan-day-count',textContent:`${days.length} day${days.length === 1 ? '' : 's'}`})),
        ...days.map(renderDay))));
    } catch (ex) {
      $('status').textContent = `Could not load your plans: ${ex.message}`;
      $('status').className = 'msg error';
      $('status').hidden = false;
      $('retry-plans').hidden = false;
    } finally {
      $('retry-plans').disabled = false;
    }
  }

  $('retry-plans').addEventListener('click', load);
  load();
})();
