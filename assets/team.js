// Balerion /team/: team overview and one page per person (?p=<id>). Needs core.js and Chart.js.

// ---------- pure data shaping (no DOM, runs in node too) ----------
const DAY_MS = 864e5;
const pad2 = n => String(n).padStart(2, '0');
const dayKeyOf = t => { const x = new Date(t); return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate()); };
const mondayOfT = t => { const x = new Date(t); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const weeksBetweenT = (a, b) => Math.round((mondayOfT(b) - mondayOfT(a)) / (7 * DAY_MS));
const isCounted = c => !c.merge && !c.superseded;
const isMember = p => p.member !== false;

// fills t / add / del when core.js has not done it yet (idempotent)
function prepCommit(c) {
  if (c.t == null) c.t = new Date(c.date).getTime();
  if (c.add == null) c.add = (c.files || []).reduce((s, f) => s + f[1], 0);
  if (c.del == null) c.del = (c.files || []).reduce((s, f) => s + f[2], 0);
  return c;
}

// longest run of consecutive calendar days, from 'YYYY-MM-DD' keys
function longestStreak(keys) {
  const days = [...new Set(keys)].sort().map(k => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); });
  let best = 0, run = 0;
  days.forEach((t, i) => { run = i && t - days[i - 1] === DAY_MS ? run + 1 : 1; if (run > best) best = run; });
  return best;
}

// lines changed per repo:module for one person's commits, biggest first
function moduleLines(commits) {
  const m = {};
  commits.forEach(c => (c.files || []).forEach(([mod, a, d]) => {
    const k = c.repo + ':' + mod;
    (m[k] ||= { k, repo: c.repo, mod, add: 0, del: 0, lines: 0 });
    m[k].add += a; m[k].del += d; m[k].lines += a + d;
  }));
  return Object.values(m).filter(x => x.lines > 0).sort((a, b) => b.lines - a.lines);
}

// commits per week for the last `weeks` weeks, oldest first
function weekly(commits, weeks, now = Date.now()) {
  const s = Array(weeks).fill(0);
  commits.forEach(c => { const i = weeks - 1 - weeksBetweenT(c.t, now); if (i >= 0 && i < weeks) s[i]++; });
  return s;
}

// everything the person page and the grid card need; safe for people with no activity
function personSummary(data, id, now = Date.now()) {
  const p = (data.people || []).find(x => x.id === id) || { id, login: id };
  const commits = (data.commits || []).map(prepCommit).filter(c => c.author === id && isCounted(c)).sort((a, b) => b.t - a.t);
  const pulls = (data.pulls || []).filter(x => x.author === id);
  const reviews = [];
  (data.pulls || []).forEach(pr => (pr.reviews || []).forEach(rv => { if (rv.by === id) reviews.push({ ...rv, pull: pr }); }));
  reviews.sort((a, b) => new Date(b.at) - new Date(a.at));
  const issues = (data.issues || []).filter(i => (i.assignees || []).some(a => a === id || a === p.login));
  const days = commits.map(c => dayKeyOf(c.t));
  const mods = moduleLines(commits);
  const week = weekly(commits, 26, now);
  return {
    id, commits,
    count: commits.length,
    add: commits.reduce((s, c) => s + c.add, 0),
    del: commits.reduce((s, c) => s + c.del, 0),
    activeDays: new Set(days).size,
    streak: longestStreak(days),
    first: commits.length ? commits[commits.length - 1].t : null,
    last: commits.length ? commits[0].t : null,
    repos: [...new Set(commits.map(c => c.repo))],
    mods,
    week,
    week12: week.slice(-12),
    activeThisWeek: commits.some(c => weeksBetweenT(c.t, now) === 0),
    pulls,
    prsOpened: pulls.length,
    prsMerged: pulls.filter(x => x.merged_at).length,
    reviews,
    issues,
    issuesOpen: issues.filter(i => i.state === 'open').length,
    issuesClosed: issues.filter(i => i.state !== 'open').length,
  };
}

if (typeof module !== 'undefined') module.exports = { dayKeyOf, longestStreak, moduleLines, weekly, personSummary, prepCommit, isCounted, isMember };

// ---------- page ----------
if (typeof window !== 'undefined' && window.B9) (() => {
  const { $, esc, fmt, ago, addDays, mondayOf, dayKey, modLabel, signed } = B9;
  const plural = (n, w) => fmt(n) + ' ' + w + (n === 1 ? '' : 's');
  // hide a zero side; both zero shows a muted dash
  const delta = (a, d) => !a && !d ? '<span class="muted">—</span>'
    : [a ? `<span style="color:var(--good)">${signed(a, '+')}</span>` : '', d ? `<span style="color:var(--bad)">${signed(d, '−')}</span>` : ''].filter(Boolean).join(' ');
  let DATA = null, charts = [];
  const query = () => new URLSearchParams(location.search).get('p');
  const when = t => t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

  B9.load().then(d => {
    if (!d) { $('#app').innerHTML = '<p class="empty">No data yet. Statistics appear after the first workflow run.</p>'; return; }
    DATA = d;
    render();
  });
  B9.onTheme(() => render());

  function render() {
    if (!DATA) return;
    charts.forEach(c => c.destroy()); charts = [];
    B9.safe(query() ? person : overview);
  }

  // ----- overview -----
  function overview() {
    document.title = 'Team · Balerion';
    const members = DATA.people.filter(isMember), others = DATA.people.filter(p => !isMember(p));
    const sums = {}; DATA.people.forEach(p => { sums[p.id] = personSummary(DATA, p.id); });
    const active = members.filter(p => sums[p.id].activeThisWeek).length;
    const total = DATA.people.reduce((s, p) => s + sums[p.id].count, 0);
    const tmods = id => B9.modulesOf(id).length ? `<div class="tmods">${B9.modulesOf(id).map(m => `<i title="${esc(B9.MODULE_NAMES[m])}">${m}</i>`).join('')}</div>` : '';
    const card = p => {
      const s = sums[p.id], pp = B9.person(p.id);
      return `<a class="card person tcard" href="${esc(B9.personUrl(p.id))}">
        <div class="top">${B9.avatar(pp)}<div style="min-width:0"><div class="name">${esc(pp.name)}</div><span class="login">@${esc(p.login || p.id)}</span></div></div>
        ${tmods(p.id)}
        <p class="tline">${plural(s.count, 'commit')} · last ${esc(ago(s.last))}</p>
      </a>`;
    };
    const idle = DATA.people.filter(p => !sums[p.id].count);
    const withCommits = list => list.filter(p => sums[p.id].count);
    const also = idle.length ? `<div class="also"><b>Also on the team:</b>${idle.map(p => `<span><a href="${esc(B9.personUrl(p.id))}">${esc(B9.person(p.id).name)}</a>${tmods(p.id)}</span>`).join('')}</div>` : '';
    const grid = withCommits(members), rest = withCommits(others);
    $('#app').innerHTML = `
      <div class="sec-head"><div><div class="eyebrow">Team</div><h1 class="page-title">The team</h1>
        <p>Who is on which module. Open a card for their commits and pull requests.</p></div></div>
      <div class="kpis totals">
        <div class="card kpi"><b>${members.length}</b><span>members</span></div>
        <div class="card kpi"><b>${active}</b><span>active this week</span></div>
        <div class="card kpi"><b>${fmt(total)}</b><span>commits all time</span></div>
      </div>
      <div class="team" id="members">${grid.map(card).join('') || '<p class="empty">No commits from members yet.</p>'}</div>
      ${rest.length ? `<h2 class="group-title">Also contributed</h2><div class="team others">${rest.map(card).join('')}</div>` : ''}
      ${also}`;
  }

  // ----- person page -----
  function person() {
    const q = query(), ql = String(q || '').toLowerCase();
    // ids are lowercase; the login is matched too, ignoring case
    const p0 = DATA.people.find(p => p.id.toLowerCase() === ql) || DATA.people.find(p => p.login && p.login.toLowerCase() === ql), id = p0 ? p0.id : q;
    if (!p0) {
      document.title = 'Not found · Team · Balerion';
      $('#app').innerHTML = `<a class="back" href="./">← The team</a><div class="card nobody"><h3>No one with that name</h3><p>There is nobody called “${esc(id)}” in this organization.</p><p><a href="./">See the whole team</a></p></div>`;
      return;
    }
    const p = B9.person(id), s = personSummary(DATA, id);
    document.title = `${p.name} · Team · Balerion`;
    const order = [...DATA.people.filter(isMember), ...DATA.people.filter(x => !isMember(x))];
    const idx = order.findIndex(x => x.id === id), prev = order[(idx - 1 + order.length) % order.length], next = order[(idx + 1) % order.length];
    const kpi = (b, l, cls) => `<div class="card kpi"><b class="${cls || ''}">${esc(b)}</b><span>${l}</span></div>`;
    const prState = x => x.merged_at ? 'merged' : x.state === 'open' ? 'open' : 'closed';
    const nav = (x, dir) => x && x.id !== id ? `<a class="card pn ${dir}" href="${esc(B9.personUrl(x.id))}">${dir === 'prev' ? '←' : ''}${B9.avatar(B9.person(x.id), true)}<span><small>${dir === 'prev' ? 'Previous' : 'Next'}</small>${esc(B9.person(x.id).name)}</span>${dir === 'next' ? '→' : ''}</a>` : '<span></span>';
    const mods = s.mods.slice(0, 10), maxL = Math.max(1, ...mods.map(m => m.lines));
    const quiet = !s.count && !s.pulls.length && !s.reviews.length && !s.issues.length;

    $('#app').innerHTML = `
      <a class="back" href="./">← The team</a>
      <div class="phead">
        ${B9.avatar(p)}
        <div style="min-width:0">
          <h1 class="page-title">${esc(p.name)}</h1>
          <div class="pmeta">
            ${p0.login ? `<a href="${esc(B9.safeUrl(p0.url || 'https://github.com/' + encodeURIComponent(p0.login)))}" target="_blank" rel="noopener" class="mono">@${esc(p0.login)} ↗</a>` : ''}
            ${isMember(p0) ? '<span class="badge member">member</span>' : '<span class="badge">contributor</span>'}
          </div>
          <div class="pmeta muted">${s.count ? `First commit ${when(s.first)} · last commit ${when(s.last)} (${esc(ago(s.last))})` : 'No commits yet'}</div>
          ${s.repos.length ? `<div class="pmeta">${s.repos.map(r => `<span>${B9.repoDot(r)}${esc(r)}</span>`).join('')}</div>` : ''}
          ${B9.modulesOf(id).length ? `<div class="pmeta tmods">${B9.modulesOf(id).map(m => `<i>${m} · ${esc(B9.MODULE_NAMES[m])}</i>`).join('')}</div>` : ''}
        </div>
      </div>
      ${quiet ? `<div class="card quiet"><p>Nothing on GitHub from ${esc(p.name.split(' ')[0])} yet. Commits, pull requests and reviews will show up here after the first push.</p></div>` : `<div class="kpis">
        ${kpi(fmt(s.count), s.count === 1 ? 'commit' : 'commits')}${kpi((s.add ? '+' : '') + fmt(s.add), 'lines added', s.add ? 'plus' : '')}${kpi((s.del ? '−' : '') + fmt(s.del), 'lines deleted', s.del ? 'minus' : '')}
        ${kpi(s.activeDays, s.activeDays === 1 ? 'active day' : 'active days')}${kpi(s.streak, 'longest streak, days')}
        ${kpi(s.prsOpened + ' / ' + s.prsMerged, 'PRs opened / merged')}${kpi(fmt(s.reviews.length), s.reviews.length === 1 ? 'review given' : 'reviews given')}
        ${kpi(fmt(s.issues.length), s.issues.length ? `issues assigned · ${s.issuesOpen} open` : 'issues assigned')}
      </div>
      <div class="stack">
        <div class="card"><h3>Commits per week</h3><p class="sub">Last 26 weeks.</p><div class="chart-box" id="c-week"></div></div>
        <div class="grid-2">
          <div class="card"><h3>Modules</h3><p class="sub">Lines changed per module, top 10.</p>
            ${mods.length ? `<div class="mbars">${mods.map(m => `<div class="mbar" title="${esc(m.repo)} / ${esc(modLabel(m.k).mod)}: ${fmt(m.add)} added, ${fmt(m.del)} deleted"><span class="ml">${esc(modLabel(m.k).mod)}</span><span class="mt"><i style="width:${Math.max(2, 100 * m.lines / maxL)}%;background:${B9.REPO_COLOR[m.repo] || '#888'}"></i></span><span class="mn">${fmt(m.lines)}</span></div>`).join('')}</div>` : '<p class="empty">No commits yet.</p>'}
          </div>
          <div class="card"><h3>Every day, last 6 months</h3><p class="sub">One square per day. Darker means more commits.</p><div class="calendar" id="calendar"></div></div>
        </div>
        <div class="card"><h3>Recent commits</h3><p class="sub">Last 15 across all branches.</p><ul class="feed" id="feed"></ul></div>
        <div class="grid-2">
          <div class="card"><h3>Pull requests</h3><p class="sub">Opened by ${esc(p.name)}.</p>
            ${s.pulls.length ? `<div class="pr-list">${[...s.pulls].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map(x => `<div class="pr"><span class="st ${prState(x)}">${prState(x)}</span><a href="${esc(B9.safeUrl(x.url))}" target="_blank" rel="noopener">#${x.number} ${esc(x.title)}</a><span class="muted" style="font-size:12px">${esc(x.repo)}</span></div>`).join('')}</div>` : '<p class="empty">No pull requests yet.</p>'}
          </div>
          <div class="card"><h3>Reviews given</h3><p class="sub">Reviews on other people's pull requests.</p>
            ${s.reviews.length ? `<div class="pr-list">${s.reviews.slice(0, 15).map(r => `<div class="pr"><span class="st ${r.state === 'APPROVED' ? 'open' : r.state === 'CHANGES_REQUESTED' ? 'closed' : 'merged'}">${esc(String(r.state || 'review').toLowerCase().replace('_', ' '))}</span><a href="${esc(B9.safeUrl(r.pull.url))}" target="_blank" rel="noopener">#${r.pull.number} ${esc(r.pull.title)}</a><span class="muted" style="font-size:12px">${esc(ago(r.at))}</span></div>`).join('')}</div>` : '<p class="empty">No reviews yet.</p>'}
          </div>
        </div>
        <div class="card"><h3>Issues</h3><p class="sub">Assigned to ${esc(p.name)}.</p>
          ${s.issues.length ? `<div class="pr-list">${s.issues.map(i => `<div class="pr"><span class="st ${i.state === 'open' ? 'open' : 'merged'}">${esc(i.state)}</span><a href="${esc(B9.safeUrl(i.url))}" target="_blank" rel="noopener">#${i.number} ${esc(i.title)}</a><span class="muted" style="font-size:12px">${esc(i.repo)}</span></div>`).join('')}</div>` : '<p class="empty">No issues assigned.</p>'}
        </div>
      </div>`}
      <div class="pnav">${nav(prev, 'prev')}${nav(next, 'next')}</div>`;

    if (quiet) return;
    B9.safe(feed, s, p);
    B9.safe(calendar, s);
    B9.safe(weekChart, s, p);
  }

  function weekChart(s, p) {
    if (!B9.chartDefaults()) { $('#c-week').innerHTML = '<p class="empty">Charts could not load.</p>'; return; }
    const start = addDays(mondayOf(Date.now()), -7 * 25);
    const labels = s.week.map((_, i) => addDays(start, 7 * i).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }));
    $('#c-week').innerHTML = '<canvas></canvas>';
    charts.push(new Chart($('#c-week').firstChild, {
      type: 'bar',
      data: { labels, datasets: [{ label: 'Commits', data: s.week, backgroundColor: p.color, borderRadius: 4, borderSkipped: false, maxBarThickness: 28 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 } } },
        plugins: { legend: { display: false } },
      },
    }));
  }

  function calendar(s) {
    const weeks = 26, end = new Date(), start = addDays(mondayOf(end), -7 * (weeks - 1));
    const per = {}; s.commits.forEach(c => { const k = dayKey(c.t); per[k] = (per[k] || 0) + 1; });
    const max = Math.max(1, ...Object.values(per));
    let cells = '', months = '', lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const wd = addDays(start, 7 * w);
      months += `<span>${wd.getMonth() !== lastMonth ? wd.toLocaleDateString('en-GB', { month: 'short' }) : ''}</span>`;
      lastMonth = wd.getMonth();
      for (let d = 0; d < 7; d++) {
        const day = addDays(start, w * 7 + d);
        if (day > end) { cells += '<i style="visibility:hidden"></i>'; continue; }
        const n = per[dayKey(day)] || 0;
        cells += `<i style="background:${B9.heatColor(n / max)}" title="${day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}: ${n} commit${n === 1 ? '' : 's'}"></i>`;
      }
    }
    const el = $('#calendar');
    el.innerHTML = `<div class="cal-months">${months}</div><div class="cal-grid">${cells}</div>
      <div class="legend">Less ${[0, 0.25, 0.5, 0.75, 1].map(f => `<i style="background:${B9.heatColor(f)}"></i>`).join('')} More</div>`;
    el.scrollLeft = el.scrollWidth;
  }

  function feed(s, p) {
    $('#feed').innerHTML = s.commits.slice(0, 15).map(c => {
      const url = `https://github.com/${DATA.org}/${c.repo}/commit/${c.sha}`;
      return `<li>${B9.avatar(p, true)}<div style="min-width:0"><div class="msg"><a href="${esc(B9.safeUrl(url))}" target="_blank" rel="noopener">${esc(c.msg)}</a></div>
        <div class="meta"><span>${B9.repoDot(c.repo)}${esc(c.repo)}</span><span class="mono">${esc(c.sha.slice(0, 7))}</span>${c.branches_only ? '<span class="badge branch">branch</span>' : ''}<span>${ago(c.t)}</span></div></div>
        <div class="delta">${delta(c.add, c.del)}</div></li>`;
    }).join('') || '<li class="empty">No commits yet.</li>';
  }

  function isMember(p) { return p.member !== false; }
})();
