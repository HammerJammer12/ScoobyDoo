(() => {
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'insights-weeks';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let request = 0;

  async function api(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { window.location.href = '/'; throw new Error('Not logged in'); }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
  }

  const parse = (s) => new Date(`${s}T00:00:00`);
  const shortDate = (s) => parse(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const longDate = (s) => parse(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // One shared tooltip, shown on hover or keyboard focus
  function tip(target, text) {
    const show = () => {
      const box = $('tip');
      box.textContent = text;
      box.hidden = false;
      const r = target.getBoundingClientRect();
      const left = Math.min(r.left, window.innerWidth - box.offsetWidth - 8);
      box.style.left = `${Math.max(8, left)}px`;
      box.style.top = `${Math.max(8, r.top - box.offsetHeight - 6)}px`;
    };
    const hide = () => { $('tip').hidden = true; };
    target.addEventListener('mouseenter', show);
    target.addEventListener('focus', show);
    target.addEventListener('mouseleave', hide);
    target.addEventListener('blur', hide);
  }

  function renderTiles({ totals, effort }) {
    const tiles = [
      [totals.workouts, 'Workouts'],
      [totals.sets, 'Sets'],
      [totals.activeDays, 'Active days'],
      [effort.average == null ? '—' : `${effort.average}/10`, 'Avg effort'],
    ];
    $('tiles').replaceChildren(...tiles.map(([value, label]) =>
      el('div', { className: 'tile' }, el('div', { className: 'value', textContent: value }), el('div', { className: 'label', textContent: label }))));
  }

  function renderNotes({ notes, neglected }) {
    const flagged = new Set(neglected.map((g) => g.label));
    $('notes').replaceChildren(...notes.map((n) => {
      const isFlag = [...flagged].some((label) => n.startsWith(label)) || /lighter day/.test(n);
      return el('li', {}, isFlag ? el('span', { className: 'flag', textContent: 'Heads up: ' }) : null, n);
    }));
  }

  // Calendar heat map: one column per week, Monday at the top; shade = sets that day
  function renderHeat({ days, range }) {
    const max = Math.max(0, ...days.map((d) => d.sets));
    const level = (sets) => (sets === 0 || max === 0 ? 0 : Math.min(4, Math.ceil((4 * sets) / max)));
    const cells = days.map((d) => {
      const cell = el('div', { className: `cell${level(d.sets) ? ` lv${level(d.sets)}` : ''}` });
      tip(cell, d.workouts
        ? `${longDate(d.date)}: ${plural(d.workouts, 'workout')}, ${plural(d.sets, 'set')}`
        : `${longDate(d.date)}: rest`);
      return cell;
    });
    // Pad the current week so the grid stays aligned
    while (cells.length % 7) cells.push(el('div', { className: 'cell future' }));
    $('heat').replaceChildren(...cells);
    const active = days.filter((d) => d.workouts).length;
    $('heat').setAttribute('aria-label',
      `${plural(active, 'active day')} out of ${days.length} since ${shortDate(range.from)}. Busiest day: ${max} sets.`);
  }

  function renderGroups({ groups, range }) {
    const max = Math.max(1, ...groups.map((g) => g.sets));
    $('groups').replaceChildren(...groups.flatMap((g) => {
      const when = g.daysSince == null ? `not trained in ${range.weeks} weeks`
        : g.daysSince === 0 ? 'last trained today'
          : g.daysSince === 1 ? 'last trained yesterday' : `last trained ${g.daysSince} days ago`;
      const bar = el('div', { className: `bar${g.sets ? '' : ' none'}` });
      bar.style.width = g.sets ? `${(100 * g.sets) / max}%` : '0';
      return [
        el('div', { className: 'bar-label', textContent: g.label }),
        el('span', { className: 'bar-value', textContent: g.sets ? `${plural(g.sets, 'set')} · ${when}` : when }),
        el('div', { className: 'bar-track' }, bar),
      ];
    }));
  }

  function renderEffort({ effort }) {
    const s = effort.sessions;
    const summary = !s.length
      ? 'No rated workouts yet. Rate one after you save it to see your effort here.'
      : `Average ${effort.average}/10 over ${plural(s.length, 'rated workout')}.` +
        (effort.recentAvg != null && s.length > 3 ? ` Last 3: ${effort.recentAvg}/10` : '') +
        (effort.trend === 'up' ? ', trending up.' : effort.trend === 'down' ? ', trending down.' : effort.trend === 'steady' ? ', holding steady.' : (s.length > 3 ? '.' : ''));
    $('effort-summary').textContent = summary;
    $('effort-chart-wrap').hidden = !s.length;
    if (!s.length) return;
    const shown = s.slice(-24); // keeps bars readable on a phone
    $('effort-chart-wrap').style.maxWidth = `${shown.length * 32}px`; // so the date labels sit under the bars
    $('effort-chart').replaceChildren(...shown.map((w) => {
      const bar = el('span');
      bar.style.height = `${w.effort * 10}%`;
      const col = el('div', { className: 'col', tabIndex: 0 }, bar);
      col.setAttribute('aria-label', `${w.name}, ${longDate(w.date)}: ${w.effort} out of 10`);
      tip(col, `${w.name} · ${longDate(w.date)} · ${w.effort}/10`);
      return col;
    }));
    $('effort-chart').setAttribute('aria-label', `Effort for the last ${plural(shown.length, 'rated workout')}, out of 10.`);
    $('effort-first').textContent = shortDate(shown[0].date);
    $('effort-last').textContent = shown.length > 1 ? shortDate(shown.at(-1).date) : '';
  }

  function renderWeeks({ weeks }) {
    $('weeks').replaceChildren(...[...weeks].reverse().map((w) => el('tr', {},
      el('td', { textContent: shortDate(w.start) }),
      el('td', { textContent: w.workouts }),
      el('td', { textContent: w.legDays }),
      el('td', { textContent: w.sets }),
      el('td', { textContent: w.avgEffort == null ? '—' : w.avgEffort }))));
  }

  async function load(weeks) {
    const mine = ++request;
    for (const b of document.querySelectorAll('.range button')) b.setAttribute('aria-pressed', String(Number(b.dataset.weeks) === weeks));
    try { localStorage.setItem(STORE_KEY, String(weeks)); } catch { /* storage is optional */ }
    $('status').textContent = 'Loading…';
    $('status').hidden = false;
    try {
      const { insights } = await api(`/api/insights?weeks=${weeks}&tz=${encodeURIComponent(tz)}`);
      if (mine !== request) return;
      renderTiles(insights);
      renderNotes(insights);
      renderHeat(insights);
      renderGroups(insights);
      renderEffort(insights);
      renderWeeks(insights);
      $('status').hidden = true;
      $('content').hidden = false;
    } catch (ex) {
      if (mine !== request) return;
      $('status').textContent = `Could not load insights: ${ex.message}`;
    }
  }

  for (const b of document.querySelectorAll('.range button')) {
    b.addEventListener('click', () => load(Number(b.dataset.weeks)));
  }
  let saved = 4;
  try { saved = Number(localStorage.getItem(STORE_KEY)) || 4; } catch { /* storage is optional */ }
  load([4, 8, 12].includes(saved) ? saved : 4);
})();
