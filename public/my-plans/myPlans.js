(() => {
  const $ = (id) => document.getElementById(id);
  const SEPARATOR = ' - '; // plans saved from /plan/ name each day "<plan> - <day>"
  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // ISO 1-7
  // Spread training days out by default, e.g. 3 plan days -> Mon, Wed, Fri
  const DEFAULT_WEEKDAYS = { 1: [1], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [1, 2, 3, 4, 5, 6, 7] };
  const REPEATS = [[1, '1 week'], [2, '2 weeks'], [4, '4 weeks'], [8, '8 weeks'], [12, '12 weeks'], ['', 'Every week until I stop it']];
  let schedules = [];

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

  const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const parseDate = (text) => new Date(`${text}T12:00:00`);
  const isoWeekday = (d) => (d.getDay() + 6) % 7 + 1;
  const shortDate = (text) => parseDate(text).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  function describe(s) {
    const days = s.weekdays.map((d) => WEEKDAYS[d - 1]).join(', ');
    const end = s.endDate ? `until ${shortDate(s.endDate)}` : 'repeats every week';
    return `${days} · from ${shortDate(s.startDate)} · ${end}`;
  }

  // The first two weeks of a schedule, e.g. "Mon Dec 7: Push · Wed Dec 9: Pull", to check before saving
  function preview(days, weekdays, startDate) {
    if (!days.length || !weekdays.length || !startDate) return 'Choose at least one weekday.';
    const out = [];
    const date = parseDate(startDate);
    for (let i = 0; i < 14; i++, date.setDate(date.getDate() + 1)) {
      if (weekdays.includes(isoWeekday(date))) out.push(`${shortDate(localDate(date))}: ${days[out.length % days.length].day}`);
    }
    return `First two weeks: ${out.join(' · ')}`;
  }

  function renderSchedules(plan, days) {
    const ids = new Set(days.map((d) => d.id));
    const today = localDate(new Date());
    const mine = schedules.filter((s) => s.templateIds.some((id) => ids.has(id)));
    const items = mine.map((s) => {
      const actions = [];
      if (s.startDate < today && (!s.endDate || s.endDate > today)) {
        const stop = el('button', { type: 'button', textContent: 'Stop after today' });
        stop.addEventListener('click', () => change(stop, 'PATCH', s, { endDate: today }));
        actions.push(stop);
      }
      const edit = el('button', { type: 'button', textContent: 'Edit', ariaExpanded: 'false' });
      actions.push(edit);
      const del = el('button', { type: 'button', textContent: 'Remove from calendar' });
      del.addEventListener('click', () => {
        if (!del.classList.contains('danger')) { del.classList.add('danger'); del.textContent = 'Confirm remove'; return; }
        change(del, 'DELETE', s, {});
      });
      actions.push(del);
      const li = el('li', {}, el('span', { textContent: describe(s) }), ...actions);
      edit.addEventListener('click', () => {
        const open = li.querySelector('.schedule-form');
        if (open) open.remove(); else li.append(scheduleForm(plan, days, s));
        edit.setAttribute('aria-expanded', String(!open));
      });
      return li;
    });
    return el('div', { className: 'schedule' },
      items.length ? el('ul', { className: 'schedule-list' }, ...items) : null,
      renderScheduleForm(plan, days, !items.length));
  }

  async function change(button, method, s, body) {
    button.disabled = true;
    try {
      await api(method, `/api/schedules/${encodeURIComponent(s.id)}`, body);
      await load();
    } catch (ex) {
      button.disabled = false;
      button.textContent = ex.message;
    }
  }

  // How long an existing schedule runs, as a REPEATS value: weeks, '' for ongoing, or 'keep' for an
  // end date that isn't a whole number of weeks (e.g. after "Stop after today")
  function repeatOf(s) {
    if (!s.endDate) return '';
    const days = Math.round((parseDate(s.endDate) - parseDate(s.startDate)) / 86400000) + 1;
    return days % 7 === 0 && days / 7 <= 52 ? days / 7 : 'keep';
  }

  // Form for a new schedule, or for editing `existing`
  function scheduleForm(plan, days, existing = null) {
    const start = el('input', { type: 'date', required: true, value: existing ? existing.startDate : localDate(new Date()) });
    const defaults = existing ? existing.weekdays : DEFAULT_WEEKDAYS[days.length] || DEFAULT_WEEKDAYS[3];
    const boxes = WEEKDAYS.map((label, i) => el('input', { type: 'checkbox', value: i + 1, checked: defaults.includes(i + 1) }));
    const current = existing ? repeatOf(existing) : 4;
    const options = [...REPEATS];
    if (typeof current === 'number' && !options.some(([v]) => v === current)) options.unshift([current, `${current} weeks`]);
    if (current === 'keep') options.unshift(['keep', `Until ${shortDate(existing.endDate)}`]);
    const repeat = el('select', {}, ...options.map(([value, text]) => el('option', { value, textContent: text, selected: value === current })));
    const hint = el('p', { className: 'muted' });
    const msg = el('p', { className: 'msg', role: 'status' });
    const submit = el('button', { type: 'submit', className: 'button primary', textContent: existing ? 'Save changes' : 'Put on calendar' });
    const weekdays = () => boxes.filter((b) => b.checked).map((b) => Number(b.value));
    const update = () => { hint.textContent = preview(days, weekdays(), start.value); };

    const form = el('form', { className: 'schedule-form' },
      el('label', {}, 'Starting ', start),
      el('fieldset', {}, el('legend', { textContent: 'Train on' }),
        ...boxes.map((box, i) => el('label', { className: 'weekday' }, box, WEEKDAYS[i]))),
      el('label', {}, 'Repeat for ', repeat),
      hint, submit, msg);
    form.addEventListener('input', update);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      msg.textContent = '';
      msg.className = 'msg';
      if (!weekdays().length) { msg.textContent = 'Choose at least one weekday.'; msg.className = 'msg error'; return; }
      submit.disabled = true;
      const body = { name: existing ? existing.name : plan, templateIds: days.map((d) => d.id), weekdays: weekdays(), startDate: start.value };
      if (repeat.value === 'keep') body.endDate = existing.endDate;
      else body.weeks = repeat.value ? Number(repeat.value) : null;
      try {
        if (existing) await api('PUT', `/api/schedules/${encodeURIComponent(existing.id)}`, body);
        else await api('POST', '/api/schedules', body);
        await load(plan);
      } catch (ex) {
        msg.textContent = ex.message;
        msg.className = 'msg error';
        submit.disabled = false;
      }
    });
    update();
    return form;
  }

  function renderScheduleForm(plan, days, first) {
    const wanted = new URLSearchParams(location.search).get('schedule');
    return el('details', { className: 'schedule-details', open: first && wanted === plan },
      el('summary', { textContent: first ? 'Put on calendar' : 'Add another schedule' }), scheduleForm(plan, days));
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

  // justScheduled names a plan that was just put on the calendar, to confirm it with a Planner link
  async function load(justScheduled) {
    $('status').textContent = 'Loading your plans…';
    $('status').className = 'muted';
    $('status').hidden = false;
    $('retry-plans').hidden = true;
    $('retry-plans').disabled = true;
    $('plans-empty').hidden = true;
    $('plans-guide').hidden = true;
    $('plan-summary').hidden = true;
    try {
      const [{ templates }, saved] = await Promise.all([api('GET', '/api/templates'), api('GET', '/api/schedules')]);
      schedules = saved.schedules;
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
        renderSchedules(name, days),
        name === justScheduled ? el('p', { className: 'msg ok', role: 'status' },
          'On your calendar. ', el('a', { href: '/#planner', textContent: 'See it on the Planner' })) : null,
        ...days.map(renderDay))));
      const wanted = new URLSearchParams(location.search).get('schedule');
      if (wanted && !justScheduled) document.querySelector('.schedule-details[open]')?.scrollIntoView({ block: 'center' });
    } catch (ex) {
      $('status').textContent = `Could not load your plans: ${ex.message}`;
      $('status').className = 'msg error';
      $('status').hidden = false;
      $('retry-plans').hidden = false;
    } finally {
      $('retry-plans').disabled = false;
    }
  }

  $('retry-plans').addEventListener('click', () => load());
  load();
})();
