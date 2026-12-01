// Balerion: code shared by every page (theme, data loading, helpers). Exposes window.B9.
// Pages set <html data-root=".."> when they live one folder down, so paths resolve from the site root.
(() => {
  const ROOT = (document.documentElement.dataset.root || '.').replace(/\/$/, '');
  const url = p => ROOT + '/' + p.replace(/^\//, '');

  // neon series colors: red, purple, blue first
  const PALETTE = ['#ff2d3d', '#b026ff', '#4f8cff', '#ffb347', '#3ecf8e', '#f472b6', '#facc15', '#22d3ee', '#fb7185', '#34d399'];
  const REPO_COLORS = ['#ff2d3d', '#4f8cff', '#b026ff', '#ffb347', '#3ecf8e'];
  const $ = s => document.querySelector(s);
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fmt = n => Math.round(n).toLocaleString('en-US');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAY = 864e5;
  const ago = iso => {
    if (!iso) return '—';
    const d = (Date.now() - new Date(iso)) / DAY;
    if (d < 1 / 24) return 'just now';
    if (d < 1) return Math.floor(d * 24) + ' h ago';
    if (d < 2) return 'yesterday';
    return Math.floor(d) + ' days ago';
  };
  const dayKey = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const mondayOf = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  // calendar arithmetic (safe across daylight-saving changes)
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const weeksBetween = (a, b) => Math.round((mondayOf(b) - mondayOf(a)) / (7 * DAY));
  const inRange = (iso, t0) => !!iso && new Date(iso).getTime() >= t0;
  const shortRepo = r => r.replace('inverted-pendulum-', '').replace('pendulum-', '');
  const modLabel = k => { const i = k.indexOf(':'), repo = k.slice(0, i), raw = k.slice(i + 1); return { repo, mod: raw === '(root)' ? shortRepo(repo) + ' · root' : raw }; };
  // only http(s) links are ever put into an href; anything else (javascript:, data:, empty) becomes '#'
  const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '#');
  const signed = (n, s) => n ? s + fmt(n) : '0';
  // merge commits and branch commits already squashed into main are not counted twice
  const counted = c => !c.merge && !c.superseded;
  // module membership as written in the project's module document (GitHub logins, lowercase)
  const MODULES = {
    M1: ['burakdrkn', 'emircankarakus-code', 'k256067-alt', 'kenanemirkilic', 'yavuzavcii', 'ahmetyusufmermi'],
    M2: ['rizaeyt', 'nicolakesla', 'seniih', 'yitbicak', 'yavuzavcii'],
    M3: ['burakdrkn', 'rizaeyt', 'emircankarakus-code', 'k256067-alt', 'kenanemirkilic', 'yavuzavcii', 'ahmetyusufmermi'],
    M4: ['seniih', 'rizaeyt', 'nicolakesla', 'yitbicak', 'ahmetyusufmermi'],
  };
  const MODULE_NAMES = { M1: 'Control algorithms', M2: 'Embedded system', M3: 'PC application', M4: 'Mobile application' };
  const modulesOf = id => Object.keys(MODULES).filter(m => MODULES[m].includes(String(id).toLowerCase()));

  const B9 = { ROOT, url, PALETTE, REPO_COLORS, $, css, fmt, esc, DAY, ago, dayKey, mondayOf, addDays, weeksBetween, inRange, shortRepo, modLabel, signed, counted, MODULES, MODULE_NAMES, modulesOf, safeUrl,
    DATA: null, PEOPLE: {}, REPO_COLOR: {} };
  window.B9 = B9;

  // ---------- theme ----------
  const themeCbs = [];
  B9.onTheme = cb => themeCbs.push(cb);
  const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
  const ICON_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const ICON_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  const themeBtn = $('#theme');
  const themeLabel = () => { if (!themeBtn) return; themeBtn.innerHTML = isDark() ? ICON_SUN : ICON_MOON; themeBtn.title = isDark() ? 'Light theme' : 'Dark theme'; };
  if (themeBtn) themeBtn.onclick = () => {
    const t = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('theme', t); } catch (e) {}
    themeLabel(); themeCbs.forEach(cb => cb());
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { themeLabel(); themeCbs.forEach(cb => cb()); });
  themeLabel();

  // ---------- reveal on scroll ----------
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.08 });
  B9.reveal = root => (root || document).querySelectorAll('.reveal:not(.in)').forEach(el => io.observe(el));
  B9.reveal();

  // ---------- data ----------
  // The intro (home page only) holds rendering back so the dragon never stutters.
  // never waits more than 8 s, even if the intro fails to signal
  const introDone = new Promise(r => {
    if (window.__introDone || !document.getElementById('intro')) { r(); return; }
    addEventListener('intro:done', r, { once: true });
    setTimeout(r, 8000);
  });
  async function fetchStats() {
    for (const [p, sample] of [['data/stats.json', false], ['data/stats.sample.json', true]]) {
      try {
        const r = await fetch(url(p), { cache: 'no-store' });
        if (!r.ok) continue;
        const d = await r.json();
        d.__sample = sample;
        return d;
      } catch (e) {}
    }
    return null;
  }
  B9.load = () => Promise.all([fetchStats(), introDone]).then(([d]) => {
    if (!d) return null;
    B9.DATA = d;
    // no member list could be read (no token, no roster): treat every contributor as a member
    if (!d.people.some(p => p.member)) d.people.forEach(p => { p.member = true; });
    d.people.forEach((p, i) => { B9.PEOPLE[p.id] = { ...p, color: PALETTE[i % PALETTE.length] }; });
    d.repos.forEach((r, i) => { B9.REPO_COLOR[r.name] = REPO_COLORS[i % REPO_COLORS.length]; });
    d.commits.forEach(c => { c.t = new Date(c.date).getTime(); c.add = c.files.reduce((s, f) => s + f[1], 0); c.del = c.files.reduce((s, f) => s + f[2], 0); });
    const banner = $('#banner');
    if (banner) {
      const notes = [];
      if (d.__sample) notes.push('Showing sample data from a local run. The live site rebuilds this every 6 hours.');
      if (d.api_ok === false) notes.push('GitHub API data is incomplete in this build, so pull requests, reviews, issues or names may be missing.' + (d.api_notes?.length ? ' (' + d.api_notes.join('; ') + ')' : ''));
      if (notes.length) { banner.textContent = notes.join(' '); banner.hidden = false; }
    }
    return d;
  });
  B9.updatedText = d => 'Updated ' + new Date(d.generated_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  // ---------- shared pieces ----------
  B9.person = id => B9.PEOPLE[id] || { id, name: id, color: '#888' };
  B9.personUrl = id => url('team/') + '?p=' + encodeURIComponent(id);
  B9.avatar = (p, sm) => {
    const init = esc((p.name || p.id).split(/\s+/).filter(Boolean).map(w => Array.from(w)[0]).slice(0, 2).join('').toUpperCase());
    const img = p.avatar ? `<img src="${esc(p.avatar + (p.avatar.includes('?') ? '&' : '?') + 's=' + (sm ? 48 : 96))}" alt="" loading="lazy" onerror="this.remove()">` : '';
    return `<span class="avatar${sm ? ' sm' : ''}" style="--pc:${p.color};background:${p.color}">${init}${img}</span>`;
  };
  B9.sparkline = (vals, color, label = 'commits per week, last 12 weeks') => {
    const w = 200, h = 28, max = Math.max(1, ...vals), bw = w / vals.length;
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-label="${esc(label)}">${vals.map((v, i) => `<rect x="${i * bw + 1}" y="${h - Math.max(2, (v / max) * h)}" width="${bw - 2}" height="${Math.max(2, (v / max) * h)}" rx="1.5" fill="${color}" opacity="${v ? 0.9 : 0.18}"/>`).join('')}</svg>`;
  };
  B9.weekSeries = (commits, id, weeks = 12) => {
    const s = Array(weeks).fill(0), now = Date.now();
    commits.forEach(c => { if (id && c.author !== id) return; const i = weeks - 1 - weeksBetween(c.t, now); if (i >= 0 && i < weeks) s[i]++; });
    return s;
  };
  // heat scale walks the site gradient: a little = blue, more = purple, most = red
  B9.heatColor = f => {
    if (f <= 0) return css('--heat-0');
    const hue = f < 0.5 ? `color-mix(in srgb, ${css('--accent-3')} ${Math.round(f / 0.5 * 100)}%, ${css('--accent-2')})`
                        : `color-mix(in srgb, ${css('--accent')} ${Math.round((f - 0.5) / 0.5 * 100)}%, ${css('--accent-3')})`;
    return `color-mix(in srgb, ${hue} ${Math.round(35 + f * 65)}%, ${css('--heat-0')})`;
  };
  B9.personStats = (commits, pulls, t0 = 0) => {
    const m = {};
    B9.DATA.people.forEach(p => { m[p.id] = { id: p.id, commits: 0, add: 0, del: 0, prs: 0, reviews: 0, days: new Set(), last: null, mods: {} }; });
    commits.forEach(c => {
      const r = m[c.author]; if (!r) return;
      r.commits++; r.add += c.add; r.del += c.del; r.days.add(dayKey(c.t));
      if (!r.last || c.t > r.last) r.last = c.t;
      c.files.forEach(([mod, a, d]) => { const k = c.repo + ':' + mod; r.mods[k] = (r.mods[k] || 0) + a + d; });
    });
    pulls.forEach(p => {
      if (inRange(p.merged_at, t0) && m[p.author]) m[p.author].prs++;
      p.reviews.forEach(rv => { if (m[rv.by] && inRange(rv.at, t0)) m[rv.by].reviews++; });
    });
    return m;
  };
  B9.repoDot = r => `<span class="repo-dot" style="background:${B9.REPO_COLOR[r] || '#888'}"></span>`;
  B9.chartDefaults = () => {
    if (typeof Chart === 'undefined') return false;
    Chart.defaults.color = css('--muted');
    Chart.defaults.borderColor = css('--line');
    Chart.defaults.font.family = 'Barlow, system-ui, sans-serif';
    return true;
  };
  // run each section on its own so one broken part never blanks the page
  B9.safe = (fn, ...a) => { try { fn(...a); } catch (e) { console.error(fn.name || 'section', e); } };
})();
