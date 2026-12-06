// One navigation rail for the dashboard and every standalone feature page.
(() => {
  const header = document.getElementById('site-navigation');
  if (!header) return;
  const hub = document.body.dataset.page === 'home';
  const items = [
    ['Dashboard', 'dashboard', '/#dashboard', 'view-dashboard'],
    ['Planner', 'planner', '/#planner'],
    ['Track workout', 'create-workout', '/workouts/create/'],
    ['Workout history', 'workout-history', '/workouts/'],
    ['Build a plan', 'build-plan', '/plan/'],
    ['My plans', 'my-plans', '/my-plans/'],
    ['Community', 'community', '/#community', 'view-community'],
    ['Progress', 'progress', '/#progress', 'view-progress'],
    ['Insights', 'insights', '/insights/'],
    ['Achievements', 'achievements', '/#achievements', 'view-achievements'],
    ['Profile', 'profile', '/#profile', 'view-profile'],
    ['Settings', 'settings', '/settings/', 'view-settings'],
  ];
  const brand = document.createElement('a');
  brand.className = 'brand'; brand.href = '/'; brand.setAttribute('aria-label', 'Workout app home');
  const logo = document.createElement('span'); logo.className = 'logo-mark'; logo.textContent = 'Logo';
  const name = document.createElement('span'); name.className = 'brand-name'; name.textContent = 'Workout app';
  brand.append(logo, name);
  const menu = document.createElement('button');
  menu.id = 'nav-toggle'; menu.className = 'menu-toggle'; menu.type = 'button'; menu.textContent = '☰';
  menu.setAttribute('aria-label', 'Toggle navigation'); menu.setAttribute('aria-controls', 'nav-links'); menu.setAttribute('aria-expanded', 'false'); menu.hidden = true;
  const nav = document.createElement('nav'); nav.id = 'nav'; nav.hidden = true; nav.setAttribute('aria-label', 'Main navigation');
  const links = document.createElement('div'); links.id = 'nav-links';
  for (const [label, page, url, id] of items) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
    if (id) button.id = id;
    if (hub && ['dashboard', 'planner', 'community', 'profile'].includes(page)) button.dataset.view = page;
    else if (!(hub && ['progress', 'achievements'].includes(page))) button.addEventListener('click', () => location.assign(url));
    if (document.body.dataset.page === page || (document.body.dataset.page === 'workout-details' && page === 'workout-history')) button.setAttribute('aria-current', 'page');
    links.append(button);
  }
  const user = document.createElement('span'); user.id = 'nav-user';
  const logout = document.createElement('button'); logout.id = 'logout-btn'; logout.type = 'button'; logout.className = 'link-btn'; logout.textContent = 'Log out';
  nav.append(links, user, logout); header.append(brand, menu, nav);
  const skip = document.createElement('a'); skip.href = '#main-content'; skip.className = 'skip-link'; skip.textContent = 'Skip to content'; header.before(skip);
  if (hub) return; // app.js owns the dashboard's session and local view switching.

  document.body.classList.add('signed-in');
  const wide = matchMedia('(min-width: 513px)');
  function setOpen(open) {
    document.body.classList.toggle('nav-open', open);
    menu.setAttribute('aria-expanded', String(open));
  }
  setOpen(wide.matches);
  menu.addEventListener('click', () => setOpen(!document.body.classList.contains('nav-open')));
  wide.addEventListener('change', () => setOpen(wide.matches));
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      const response = await fetch('/api/logout', {method:'POST',headers:{'Content-Type':'application/json'},body:'{}',credentials:'same-origin'});
      if (!response.ok) throw new Error('Could not log out');
      window.appAppearance.reset(); location.assign('/');
    } catch {
      logout.textContent = 'Retry log out'; logout.disabled = false;
    }
  });
  fetch('/api/me', {credentials:'same-origin'}).then(async response => {
    if (response.status === 401) { location.replace('/'); return; }
    if (!response.ok) throw new Error('Could not load account');
    const {user: account} = await response.json();
    user.textContent = account.username; nav.hidden = false; menu.hidden = false;
    window.appAppearance.load();
    const current = links.querySelector('[aria-current="page"]');
    if (wide.matches) current?.scrollIntoView({block:'nearest'});
  }).catch(() => { user.textContent = 'Account unavailable'; nav.hidden = false; menu.hidden = false; });
})();
