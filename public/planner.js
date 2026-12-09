window.createPlannerView = (api) => {
  const $ = id => document.getElementById(id);
  const dateString = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const parseDate = text => new Date(`${text}T12:00:00`);
  let plan, workouts = [], dirty = false, version = 0, loaded = false, saving = false;
  // Plan days saved from /plan/ (workout templates), stored on the calendar as "t<id>",
  // and the workouts saved from them in the visible range, which mark those days done.
  let templates = [], completions = [], completionsKey = '';
  // Plan days placed by repeating schedules (set up on My plans) in the visible range
  let scheduled = [];
  function entryInfo(id) {
    if (String(id).startsWith('t')) {
      const t = templates.find(x => `t${x.id}` === String(id));
      return t && { kind: 'template', id: t.id, name: t.name, primary_muscle: t.exercises[0]?.primary_muscle };
    }
    return workouts.find(w => String(w.id) === String(id));
  }
  // A plan day is done on a date when a workout was saved from it for that date (or, if it was
  // started from My plans rather than the calendar, completed that local day).
  function completionFor(templateId, day) {
    return completions.find(c => c.template_id === templateId &&
      (c.planned_for ? c.planned_for === day : dateString(new Date(c.completed_at)) === day));
  }
  async function refreshCompletions() {
    const key = `${plan.startDate}:${plan.days.length}`;
    if (key === completionsKey) return;
    completionsKey = key;
    const active = version;
    try {
      const range = `from=${plan.startDate}&to=${dateString(dayDate(plan.days.length - 1))}`;
      const [result, repeating] = await Promise.all([
        api('GET', `/api/templates/completions?${range}`), api('GET', `/api/schedules/occurrences?${range}`)]);
      if (active !== version || completionsKey !== key) return;
      completions = result.completions;
      scheduled = repeating.occurrences;
      render();
    } catch { if (completionsKey === key) completionsKey = ''; } // done marks are optional; retry on next render
  }
  const colors = workout => {
    const muscle = `${workout?.primary_muscle || ''} ${workout?.name || ''}`.toLowerCase();
    if (/bicep|tricep|curl|arm/.test(muscle)) return 'arms';
    if (/quad|glute|hamstring|calf|leg|squat/.test(muscle) && !/deadlift/.test(muscle)) return 'legs';
    if (/back|lat|deadlift|row/.test(muscle)) return 'back';
    return /chest|pectoral|bench/.test(muscle) ? 'chest' : 'other';
  };
  function changed() { dirty = true; $('planner-dirty').textContent = 'Unsaved changes'; }
  function dayDate(index) { const date = parseDate(plan.startDate); date.setDate(date.getDate() + index); return date; }
  function reset(type = 'weekly', date = new Date()) {
    if (type === 'monthly') date.setDate(1);
    else date.setDate(date.getDate() - (date.getDay() + 6) % 7);
    const length = type === 'weekly' ? 7 : new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    plan = { name: '', type, startDate: dateString(date), days: Array.from({ length }, () => []) };
    dirty = false;
    render();
  }
  function render() {
    if (!plan) return;
    $('planner-name').value = plan.name;
    $('planner-type').value = plan.type;
    $('planner-date').value = plan.startDate;
    $('planner-dirty').textContent = dirty ? 'Unsaved changes' : plan.id ? 'Saved plan' : 'New plan';
    const monthly = plan.type === 'monthly';
    $('planner-prev').setAttribute('aria-label', monthly ? 'Previous month' : 'Previous week');
    $('planner-next').setAttribute('aria-label', monthly ? 'Next month' : 'Next week');
    $('planner-period').textContent = monthly ? dayDate(0).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : `${dayDate(0).toLocaleDateString(undefined, {month:'short', day:'numeric'})} – ${dayDate(6).toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'})}`;
    const calendar = $('planner-calendar');
    calendar.className = monthly ? 'planner-calendar monthly' : 'planner-calendar weekly';
    calendar.replaceChildren();
    $('planner-day').replaceChildren();
    if (monthly) {
      for (const text of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
        const label = document.createElement('div'); label.className = 'calendar-weekday'; label.textContent = text; calendar.append(label);
      }
      for (let i = 0; i < (dayDate(0).getDay() + 6) % 7; i++) {
        const blank = document.createElement('div'); blank.className = 'calendar-blank'; blank.setAttribute('aria-hidden', 'true'); calendar.append(blank);
      }
    }
    plan.days.forEach((ids, index) => {
      const date = dayDate(index);
      const label = date.toLocaleDateString(undefined, { weekday:'long', month:'short', day:'numeric' });
      const option = document.createElement('option'); option.value = index; option.textContent = label; $('planner-day').append(option);
      const cell = document.createElement('section'); cell.className = 'planner-day'; cell.setAttribute('aria-label', label);
      if (dateString(date) === dateString(new Date())) cell.classList.add('is-today');
      const heading = document.createElement('h3'); heading.textContent = monthly ? date.getDate() : date.toLocaleDateString(undefined, {weekday:'short', day:'numeric'});
      const list = document.createElement('ul');
      ids.forEach((id, position) => {
        const workout = entryInfo(id);
        const item = document.createElement('li'); item.className = `plan-${colors(workout)}`;
        const dot = document.createElement('span'); dot.textContent = '●'; dot.setAttribute('aria-hidden','true');
        const name = document.createElement('span'); name.textContent = workout?.name || (String(id).startsWith('t') ? 'Deleted plan day' : 'Workout unavailable');
        const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `Remove ${name.textContent} from ${label}`);
        remove.addEventListener('click', () => { if (saving) return; plan.days[index].splice(position,1); changed(); render(); });
        item.append(dot, name);
        if (workout?.kind === 'template') item.append(startOrDone(item, dot, workout.id, name.textContent, date, label));
        item.append(remove); list.append(item);
      });
      // Repeating schedules are changed on My plans, so their days have no remove button here
      for (const o of scheduled.filter(o => o.date === dateString(date) && !ids.includes(`t${o.templateId}`))) {
        const item = document.createElement('li'); item.className = `plan-${colors(entryInfo(`t${o.templateId}`) || o)} is-scheduled`;
        const dot = document.createElement('span'); dot.textContent = '●'; dot.setAttribute('aria-hidden','true');
        const name = document.createElement('span'); name.textContent = o.name;
        const repeat = document.createElement('a'); repeat.className = 'planner-repeat'; repeat.href = `/my-plans/?schedule=${encodeURIComponent(o.scheduleName)}`;
        repeat.textContent = '↻'; repeat.title = `Repeats from ${o.scheduleName}. Change it on My plans.`;
        repeat.setAttribute('aria-label', `${o.name} repeats from ${o.scheduleName}; change it on My plans`);
        const done = completionFor(o.templateId, o.date);
        if (o.skipped && !done) {
          item.classList.add('is-skipped'); dot.textContent = '–';
          item.append(dot, name, skipButton(o, false, label), repeat);
        } else {
          item.append(dot, name, startOrDone(item, dot, o.templateId, o.name, date, label));
          if (!done) item.append(skipButton(o, true, label));
          item.append(repeat);
        }
        list.append(item);
      }
      const add = document.createElement('button'); add.type = 'button'; add.className = 'planner-day-add'; add.textContent = '+'; add.setAttribute('aria-label', `Add workout to ${label}`); add.addEventListener('click', () => openAdd(index));
      cell.append(heading, list, add); calendar.append(cell);
    });
    if (monthly) {
      const occupied = (dayDate(0).getDay() + 6) % 7 + plan.days.length;
      for (let i = occupied; i % 7; i++) {
        const blank = document.createElement('div'); blank.className = 'calendar-blank'; blank.setAttribute('aria-hidden', 'true'); calendar.append(blank);
      }
    }
    if (loaded) refreshCompletions();
  }
  // Skip one day of a repeating schedule (or undo it); the rest of the schedule is unchanged
  function skipButton(o, skip, label) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'planner-skip';
    button.textContent = skip ? 'Skip' : 'Undo skip';
    button.setAttribute('aria-label', `${skip ? 'Skip' : 'Undo skipping'} ${o.name} on ${label}`);
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api(skip ? 'PUT' : 'DELETE', `/api/schedules/${encodeURIComponent(o.scheduleId)}/skips/${o.date}`, {});
        o.skipped = skip;
        render();
        $('planner-status').textContent = skip ? `Skipped ${o.name} on ${label}.` : `${o.name} is back on ${label}.`;
      } catch (err) {
        button.disabled = false;
        $('planner-status').textContent = `Could not update ${o.name}: ${err.message}`;
      }
    });
    return button;
  }
  // Plan days start a workout pre-filled for this date; once saved, the day shows as done
  function startOrDone(item, dot, templateId, name, date, label) {
    const done = completionFor(templateId, dateString(date));
    const link = document.createElement('a'); link.className = 'planner-entry-link';
    if (done) {
      item.classList.add('is-done'); dot.textContent = '✓';
      link.href = `/workouts/${done.workout_id}`; link.textContent = 'Done';
      link.setAttribute('aria-label', `${name} on ${label}: done, view workout`);
    } else {
      link.href = `/workouts/create/?template=${templateId}&date=${dateString(date)}`; link.textContent = 'Start';
      link.setAttribute('aria-label', `Start ${name} for ${label}`);
    }
    return link;
  }
  function openAdd(index = 0) {
    $('planner-day').value = index;
    const any = workouts.length || templates.length;
    $('planner-add-error').textContent = any ? '' : 'Nothing to add yet. Build a plan or save a workout first.';
    $('planner-add-submit').disabled = !any || saving;
    $('planner-add-dialog').showModal();
  }
  // Open the most recently saved plan that includes today, so Start and Done are one click away
  async function openCurrentPlan(active) {
    try {
      const today = dateString(new Date());
      const { plans } = await api('GET', '/api/plans');
      const current = plans.find(p => {
        const start = parseDate(p.startDate);
        const length = p.type === 'weekly' ? 7 : new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
        const end = new Date(start); end.setDate(end.getDate() + length - 1);
        return p.startDate <= today && today <= dateString(end);
      });
      if (!current || active !== version || dirty) return;
      const result = await api('GET', `/api/plans/${current.id}`);
      if (active !== version || dirty) return;
      plan = result.plan; render();
      $('planner-status').textContent = `Showing your current plan, ${plan.name}.`;
    } catch { /* stay on the new empty plan */ }
  }
  function clear() {
    version++; loaded = false; workouts = []; templates = []; completions = []; scheduled = []; completionsKey = ''; plan = null; dirty = false;
    $('planner-calendar').replaceChildren(); $('planner-saved-list').replaceChildren();
    $('planner-add-dialog').close(); $('planner-load-dialog').close(); $('planner-discard-dialog').close();
  }
  async function load() {
    if (loaded) return;
    reset();
    const active = ++version;
    $('planner-status').textContent = 'Loading your saved workouts…';
    try {
      const [result, saved] = await Promise.all([api('GET','/api/workouts'), api('GET','/api/templates')]);
      if (active !== version) return;
      workouts = result.workouts; templates = saved.templates; loaded = true;
      const group = (label, items) => {
        const optgroup = document.createElement('optgroup'); optgroup.label = label;
        optgroup.append(...items.map(([value, text]) => { const option = document.createElement('option'); option.value = value; option.textContent = text; return option; }));
        return optgroup;
      };
      $('planner-workout').replaceChildren(
        ...(templates.length ? [group('Plan days', templates.map(t => [`t${t.id}`, t.name]))] : []),
        ...(workouts.length ? [group('Saved workouts', workouts.map(w => [w.id, w.name]))] : []));
      $('planner-status').textContent = workouts.length || templates.length
        ? 'Add plan days or saved workouts to any day. Empty days are rest days.'
        : 'Nothing to add yet. Build a plan or save a workout first. You can still save an empty plan.';
      render();
      await openCurrentPlan(active);
    } catch (error) { if (active === version) $('planner-status').textContent = `Could not load workouts: ${error.message}. Reopen Planner to retry.`; }
  }
  async function canReplace() {
    if (saving) return false;
    if (!dirty) return true;
    const active = version;
    return new Promise(resolve => {
      const dialog = $('planner-discard-dialog');
      dialog.returnValue = '';
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'discard' && active === version), { once:true });
      dialog.showModal();
    });
  }
  $('planner-keep').addEventListener('click', () => $('planner-discard-dialog').close('keep'));
  $('planner-discard').addEventListener('click', () => $('planner-discard-dialog').close('discard'));
  $('planner-add').addEventListener('click', () => openAdd());
  $('planner-add-close').addEventListener('click', () => $('planner-add-dialog').close());
  $('planner-add-form').addEventListener('submit', event => {
    event.preventDefault(); if (saving) return;
    const day = plan.days[Number($('planner-day').value)];
    if (day.length >= 10) { $('planner-add-error').textContent = 'You can add up to 10 workouts per day.'; return; }
    if (!entryInfo($('planner-workout').value)) return;
    day.push($('planner-workout').value); changed(); render(); $('planner-add-dialog').close();
  });
  $('planner-name').addEventListener('input', () => { plan.name = $('planner-name').value; changed(); });
  $('planner-new').addEventListener('click', async () => { if (await canReplace()) { reset(plan.type); $('planner-status').textContent = 'New empty plan.'; } });
  for (const id of ['planner-type', 'planner-date']) $(id).addEventListener('change', async () => {
    const type = $('planner-type').value, date = parseDate($('planner-date').value);
    if (!Number.isFinite(date.getTime()) || !(await canReplace())) { render(); return; }
    reset(type, date); changed(); $('planner-status').textContent = 'New plan. Weekly plans start Monday; monthly plans start on day 1.';
  });
  $('planner-save').addEventListener('click', async () => {
    if (saving) return;
    if (!plan.name.trim()) { $('planner-status').textContent = 'Enter a plan name before saving.'; $('planner-name').focus(); return; }
    // Plan days can be deleted from My plans; drop those entries so the save isn't rejected
    let dropped = 0;
    if (loaded) {
      plan.days = plan.days.map(day => day.filter(id => {
        const deleted = String(id).startsWith('t') && !entryInfo(id);
        if (deleted) dropped++;
        return !deleted;
      }));
    }
    if (dropped) render();
    const active = version, payload = JSON.parse(JSON.stringify(plan)); saving = true;
    $('planner-save').disabled = true;
    try {
      const { id } = await api(payload.id ? 'PUT' : 'POST', `/api/plans${payload.id ? `/${payload.id}` : ''}`, payload);
      if (active !== version) return;
      plan.id = id;
      // An edit made while the request was in flight still needs saving.
      dirty = JSON.stringify({...plan, id: undefined}) !== JSON.stringify({...payload, id: undefined});
      render(); $('planner-status').textContent = (dirty ? 'Previous version saved. Save again to keep your latest edits.' : 'Plan saved.') +
        (dropped ? ` Removed ${dropped} deleted plan day${dropped === 1 ? '' : 's'}.` : '');
    } catch (error) { if (active === version) $('planner-status').textContent = `Could not save plan: ${error.message}`; }
    finally { saving = false; $('planner-save').disabled = false; }
  });
  // Step to the previous or next week (or month), reopening a saved plan for it if there is one
  async function step(direction) {
    if (!plan || !(await canReplace())) return;
    const active = version, type = plan.type, date = parseDate(plan.startDate);
    if (type === 'monthly') date.setMonth(date.getMonth() + direction); else date.setDate(date.getDate() + 7 * direction);
    reset(type, date);
    try {
      const { plans } = await api('GET', '/api/plans');
      const saved = plans.find(p => p.type === type && p.startDate === plan.startDate);
      if (!saved || active !== version || dirty) return;
      const result = await api('GET', `/api/plans/${saved.id}`);
      if (active !== version || dirty) return;
      plan = result.plan; render();
      $('planner-status').textContent = `Showing your saved plan, ${plan.name}.`;
    } catch { /* stay on the empty period */ }
  }
  $('planner-prev').addEventListener('click', () => step(-1));
  $('planner-next').addEventListener('click', () => step(1));
  $('planner-load-close').addEventListener('click', () => $('planner-load-dialog').close());
  $('planner-load').addEventListener('click', async () => {
    const active = version;
    $('planner-load-dialog').showModal(); $('planner-load-status').textContent = 'Loading saved plans…'; $('planner-saved-list').replaceChildren();
    try {
      const { plans } = await api('GET','/api/plans'); if (active !== version) return;
      $('planner-load-status').textContent = plans.length ? 'Choose a plan to reopen.' : 'No saved plans yet.';
      for (const saved of plans) {
        const item = document.createElement('li'); const button = document.createElement('button'); button.type = 'button'; button.textContent = `${saved.name} · ${saved.type} · ${saved.startDate}`;
        button.addEventListener('click', async () => {
          if (!(await canReplace())) return;
          button.disabled = true;
          try {
            const result = await api('GET', `/api/plans/${saved.id}`); if (active !== version) return;
            plan = result.plan; dirty = false; render(); $('planner-load-dialog').close(); $('planner-status').textContent = 'Saved plan loaded.';
          } catch (error) { if (active === version) $('planner-load-status').textContent = error.message; }
          finally { button.disabled = false; }
        }); item.append(button);
        if (saved.type === 'weekly' && plan.type === 'monthly') {
          const repeat = document.createElement('button'); repeat.type = 'button'; repeat.textContent = 'Repeat week in this month';
          repeat.addEventListener('click', async () => {
            if (!(await canReplace())) return;
            repeat.disabled = true;
            try {
              const { plan: weekly } = await api('GET', `/api/plans/${saved.id}`); if (active !== version) return;
              plan = { name: `${weekly.name} · month`.slice(0,80), type:'monthly', startDate:plan.startDate,
                days:plan.days.map((_, index) => [...weekly.days[(dayDate(index).getDay() + 6) % 7]]) };
              changed(); render(); $('planner-load-dialog').close(); $('planner-status').textContent = 'Weekly pattern repeated across this month. Save to keep the new monthly plan.';
            } catch (error) { if (active === version) $('planner-load-status').textContent = error.message; }
            finally { repeat.disabled = false; }
          });
          item.append(repeat);
        }
        $('planner-saved-list').append(item);
      }
    } catch (error) { if (active === version) $('planner-load-status').textContent = error.message; }
  });
  return { load, clear };
};
