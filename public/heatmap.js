// Activity heat map and hover tooltip, shared by the Insights page and profiles.
// heatMap(container, { days, range }) fills container with a calendar grid: one column per
// week, Monday at the top, shaded by sets that day. days come from lib/insights.js.
(() => {
  const parse = (s) => new Date(`${s}T00:00:00`);
  const shortDate = (s) => parse(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const longDate = (s) => parse(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // One tooltip for the page, shown on hover or keyboard focus
  function tip(target, text) {
    const box = () => {
      let b = document.querySelector('.chart-tip');
      if (!b) {
        b = el('div', 'chart-tip');
        b.hidden = true;
        document.body.append(b);
      }
      return b;
    };
    const show = () => {
      const b = box();
      b.textContent = text;
      b.hidden = false;
      const r = target.getBoundingClientRect();
      const left = Math.min(r.left, window.innerWidth - b.offsetWidth - 8);
      b.style.left = `${Math.max(8, left)}px`;
      b.style.top = `${Math.max(8, r.top - b.offsetHeight - 6)}px`;
    };
    const hide = () => { box().hidden = true; };
    target.addEventListener('mouseenter', show);
    target.addEventListener('focus', show);
    target.addEventListener('mouseleave', hide);
    target.addEventListener('blur', hide);
  }

  function heatMap(container, { days, range }) {
    const max = Math.max(0, ...days.map((d) => d.sets));
    const level = (sets) => (sets === 0 || max === 0 ? 0 : Math.min(4, Math.ceil((4 * sets) / max)));
    const cells = days.map((d) => {
      const cell = el('div', `heat-cell${level(d.sets) ? ` lv${level(d.sets)}` : ''}`);
      tip(cell, d.workouts
        ? `${longDate(d.date)}: ${plural(d.workouts, 'workout')}, ${plural(d.sets, 'set')}`
        : `${longDate(d.date)}: rest`);
      return cell;
    });
    // Pad the current week so the grid stays aligned
    while (cells.length % 7) cells.push(el('div', 'heat-cell future'));

    const grid = el('div', 'heat');
    grid.setAttribute('role', 'img');
    const active = days.filter((d) => d.workouts).length;
    grid.setAttribute('aria-label',
      `${plural(active, 'active day')} out of ${days.length} since ${shortDate(range.from)}. Busiest day: ${max} sets.`);
    grid.append(...cells);

    const labels = el('div', 'heat-days');
    labels.setAttribute('aria-hidden', 'true');
    labels.append(...['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].map((d) => el('span', null, d)));
    const wrap = el('div', 'heat-wrap');
    wrap.append(labels, grid);

    const legend = el('div', 'heat-legend', 'Fewer sets ');
    legend.setAttribute('aria-hidden', 'true');
    legend.append(...['', ' lv1', ' lv2', ' lv3', ' lv4'].map((lv) => el('span', `heat-cell${lv}`)), ' More');

    container.replaceChildren(wrap, legend);
  }

  window.activityCharts = { heatMap, tip };
})();
