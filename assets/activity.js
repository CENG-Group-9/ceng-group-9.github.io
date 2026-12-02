// Balerion /activity/: the full team activity dashboard. Needs core.js and Chart.js.
(() => {
  const { $, esc, fmt, ago, DAY, dayKey, mondayOf, addDays, weeksBetween, inRange, modLabel, signed, counted } = B9;
  const state = { repo: 'all', range: 'all', sort: { key: 'commits', dir: -1 } };
  let DATA = null, PEOPLE = null, REPO_COLOR = null;
  // people get their own neon palette so a person never shares a colour with a repository
  const PEOPLE_COLORS = ['#c45bff', '#6aa8ff', '#ff5c8a', '#8f7bff', '#38c6ff', '#ff7ad9', '#5d6bff', '#e04dff', '#7fd0ff', '#b38bff'];
  // hide a zero side; both zero shows a muted dash
  const delta = (a, d) => !a && !d ? '<span class="muted">—</span>'
    : [a ? `<span style="color:var(--good)">${signed(a, '+')}</span>` : '', d ? `<span style="color:var(--bad)">${signed(d, '−')}</span>` : ''].filter(Boolean).join(' ');

  B9.load().then(d => {
    if (!d) { $('#updated').textContent = 'No data yet. Statistics appear after the first workflow run.'; return; }
    DATA = d; PEOPLE = B9.PEOPLE; REPO_COLOR = B9.REPO_COLOR;
    // ?repo=name&range=30 deep-links into a filtered view
    const q = new URLSearchParams(location.search);
    if (q.get('repo') && d.repos.some(r => r.name === q.get('repo'))) state.repo = q.get('repo');
    if (['all', '90', '30', '7'].includes(q.get('range'))) state.range = q.get('range');
    buildControls();
    render();
  });
  B9.onTheme(() => render());

  function buildControls() {
    const seg = $('#repo-seg');
    const opts = [['all', 'All repos'], ...DATA.repos.map(r => [r.name, r.name])];
    seg.innerHTML = opts.map(([v, l]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${v === state.repo}">${v === 'all' ? '' : B9.repoDot(v)}${esc(l)}</button>`).join('');
    seg.onclick = e => { const b = e.target.closest('button'); if (!b) return; state.repo = b.dataset.v; syncSeg(seg, state.repo); render(); };
    const rs = $('#range-seg');
    syncSeg(rs, state.range);
    rs.onclick = e => { const b = e.target.closest('button'); if (!b) return; state.range = b.dataset.v; syncSeg(rs, state.range); render(); };
    $('#updated').textContent = B9.updatedText(DATA);
  }
  const syncSeg = (el, v) => el.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v));

  function since() { return state.range === 'all' ? 0 : Date.now() - (+state.range) * DAY; }
  function view() {
    const t0 = since(), inRepo = x => state.repo === 'all' || x.repo === state.repo;
    const commits = DATA.commits.filter(c => counted(c) && inRepo(c) && c.t >= t0);
    // each pull/issue is kept when anything about it happened in range; counters check their own date
    const pulls = DATA.pulls.filter(p => inRepo(p) && [p.created_at, p.merged_at, p.closed_at, ...p.reviews.map(r => r.at)].some(x => inRange(x, t0)));
    const issues = DATA.issues.filter(i => inRepo(i) && (inRange(i.created_at, t0) || inRange(i.closed_at, t0)));
    return { commits, pulls, issues, t0 };
  }

  let charts = [];
  function render() {
    if (!DATA) return;
    charts.forEach(c => c.destroy()); charts = [];
    const hasChart = B9.chartDefaults();
    const v = view();
    for (const [fn, chart, box] of [[kpis], [weekly, 1, '#c-weekly'], [calendar], [punch], [whenNote], [peopleTable], [moduleHeat], [modules, 1, '#c-modules'], [pullList], [feed]]) {
      if (chart && !hasChart) { $(box).innerHTML = '<p class="empty">Charts could not load.</p>'; continue; }
      B9.safe(fn, v);
    }
  }

  function kpis({ commits, pulls, issues, t0 }) {
    const merged = pulls.filter(p => inRange(p.merged_at, t0)).length;
    const reviews = pulls.reduce((s, p) => s + p.reviews.filter(r => inRange(r.at, t0)).length, 0);
    const active = new Set(commits.map(c => c.author)).size;
    const added = commits.reduce((s, c) => s + c.add, 0), deleted = commits.reduce((s, c) => s + c.del, 0);
    const items = [
      [esc(fmt(commits.length)), 'commits'],
      [esc(active + ' of ' + DATA.people.length), 'people active'],
      [delta(added, deleted), 'lines changed'],
      [esc(ago(commits[0]?.date)), 'last commit'],
    ];
    // pull request, review and issue tiles only appear once there is something to show
    [[merged, 'PR merged', 'PRs merged'], [reviews, 'review', 'reviews'], [issues.filter(i => inRange(i.closed_at, t0)).length, 'issue closed', 'issues closed']]
      .forEach(([n, one, many]) => { if (n > 0) items.push([esc(fmt(n)), n === 1 ? one : many]); });
    $('#kpis').innerHTML = items.map(([b, s]) => `<div class="card kpi"><b>${b}</b><span>${s}</span></div>`).join('');
  }

  function canvasIn(sel) { const box = $(sel); box.innerHTML = '<canvas></canvas>'; return box.firstChild; }
  function chartEmpty(sel) { $(sel).innerHTML = '<p class="empty">Nothing in this range.</p>'; }

  function weekly({ commits, t0 }) {
    if (!commits.length) { chartEmpty('#c-weekly'); return; }
    const start = mondayOf(t0 || Math.min(...commits.map(c => c.t))), n = weeksBetween(start, Date.now()) + 1;
    const labels = Array.from({ length: n }, (_, i) => addDays(start, 7 * i).getTime());
    const count = id => commits.filter(c => c.author === id).length;
    const ids = [...new Set(commits.map(c => c.author))].sort((a, b) => count(b) - count(a));
    const datasets = ids.map((id, k) => {
      const data = labels.map(() => 0);
      commits.filter(c => c.author === id).forEach(c => { const i = weeksBetween(start, c.t); if (i >= 0 && i < data.length) data[i]++; });
      return { label: B9.person(id).name, data, backgroundColor: PEOPLE_COLORS[k % PEOPLE_COLORS.length], borderRadius: 4, borderSkipped: false, maxBarThickness: 46 };
    });
    charts.push(new Chart(canvasIn('#c-weekly'), {
      type: 'bar',
      data: { labels: labels.map(t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })), datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } },
        plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, pointStyle: 'rectRounded', boxWidth: 8 } }, tooltip: { mode: 'index', filter: i => i.raw > 0 } },
      },
    }));
  }

  function calendar({ commits }) {
    const weeks = 26, end = new Date();
    const start = addDays(mondayOf(end), -7 * (weeks - 1));
    const per = {}; commits.forEach(c => { const k = dayKey(c.t); per[k] = (per[k] || 0) + 1; });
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
    $('#calendar').innerHTML = `<div class="cal-months">${months}</div><div class="cal-grid">${cells}</div>
      <div class="legend">Less ${[0, 0.25, 0.5, 0.75, 1].map(f => `<i style="background:${B9.heatColor(f)}"></i>`).join('')} More</div>`;
    $('#calendar').scrollLeft = $('#calendar').scrollWidth;
  }

  // hour of the commit in the author's own clock, as written in the commit date
  const hourOf = c => { const m = /T(\d{2})/.exec(c.date); return m ? +m[1] : new Date(c.t).getHours(); };
  const PUNCH_MIN = 100;
  function punch({ commits }) {
    const show = commits.length >= PUNCH_MIN;
    $('#punch-card').hidden = !show;
    $('#when-grid').classList.toggle('one', !show);
    if (!show) return;
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
    commits.forEach(c => {
      const h = hourOf(c);
      const local = new Date(c.date.slice(0, 10) + 'T12:00:00');
      grid[(local.getDay() + 6) % 7][h]++;
    });
    const max = Math.max(1, ...grid.flat());
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    let html = '<span></span>' + Array.from({ length: 24 }, (_, h) => `<span style="text-align:center">${h % 3 === 0 ? h : ''}</span>`).join('');
    grid.forEach((row, d) => {
      html += `<span>${days[d]}</span>` + row.map((n, h) => { const s = n ? 4 + (n / max) * 14 : 2; return `<span class="dot" title="${days[d]} ${h}:00 · ${n}"><i style="width:${s}px;height:${s}px;opacity:${n ? 0.35 + 0.65 * n / max : 0.15}"></i></span>`; }).join('');
    });
    $('#punch').innerHTML = html;
  }

  // one generated sentence stands in for the punch card while there are too few commits
  function whenNote({ commits }) {
    const note = $('#when-note');
    if (commits.length >= PUNCH_MIN || !commits.length) { note.hidden = true; return; }
    const parts = [['at night', '00:00–06:00'], ['in the morning', '06:00–12:00'], ['in the afternoon', '12:00–18:00'], ['in the evening', '18:00–24:00']];
    const n = [0, 0, 0, 0];
    commits.forEach(c => { n[Math.floor(hourOf(c) / 6)]++; });
    const [label, hours] = parts[n.indexOf(Math.max(...n))];
    note.textContent = `Most commits land ${label} (${hours}).`;
    note.hidden = false;
  }

  const COLS = [['name', 'Person'], ['commits', 'Commits'], ['add', 'Added'], ['del', 'Deleted'], ['prs', 'PRs merged'], ['reviews', 'Reviews'], ['days', 'Active days'], ['last', 'Last commit']];
  function peopleTable({ commits, pulls, t0 }) {
    const st = B9.personStats(commits, pulls, t0);
    // every team member gets a row, also the ones with nothing in this range
    const rows = DATA.people.map(p => ({ ...st[p.id], name: PEOPLE[p.id].name, days: st[p.id].days.size, p: PEOPLE[p.id] }));
    const { key, dir } = state.sort;
    rows.sort((a, b) => (typeof a[key] === 'string' ? a[key].localeCompare(b[key]) : (a[key] || 0) - (b[key] || 0)) * dir);
    const maxC = Math.max(1, ...rows.map(r => r.commits));
    $('#people').innerHTML = `<thead><tr>${COLS.map(([k, l]) => `<th data-k="${k}" ${k === key ? `aria-sort="${dir < 0 ? 'descending' : 'ascending'}"` : ''}>${l}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr${r.commits || r.prs || r.reviews ? '' : ' class="idle"'}>
      <td><a class="who" href="${esc(B9.personUrl(r.id))}">${B9.avatar(r.p, true)}${esc(r.name)}</a></td>
      <td>${fmt(r.commits)}<span class="bar-cell" style="width:${Math.round(40 * r.commits / maxC)}px;background:${r.p.color}"></span></td>
      ${r.add ? `<td class="plus">${signed(r.add, '+')}</td>` : '<td class="muted">—</td>'}${r.del ? `<td class="minus">${signed(r.del, '−')}</td>` : '<td class="muted">—</td>'}
      <td>${fmt(r.prs)}</td><td>${fmt(r.reviews)}</td><td>${r.days}</td><td class="muted">${r.last ? ago(r.last) : '—'}</td>
    </tr>`).join('') || `<tr><td colspan="${COLS.length}" class="empty">No team members yet.</td></tr>`}</tbody>`;
    $('#people thead').onclick = e => {
      const th = e.target.closest('th'); if (!th) return;
      const k = th.dataset.k;
      state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : (k === 'name' ? 1 : -1) };
      peopleTable(view());
    };
  }

  function moduleTotals(commits) {
    const m = {};
    commits.forEach(c => c.files.forEach(([mod, a, d]) => { const k = c.repo + ':' + mod; (m[k] ||= { k, add: 0, del: 0, by: {} }); m[k].add += a; m[k].del += d; m[k].by[c.author] = (m[k].by[c.author] || 0) + a + d; }));
    return Object.values(m).filter(x => x.add + x.del > 0).sort((a, b) => (b.add + b.del) - (a.add + a.del));
  }
  function moduleHeat({ commits }) {
    const mods = moduleTotals(commits).slice(0, 12);
    const ids = [...new Set(commits.map(c => c.author))].sort((a, b) => commits.filter(c => c.author === b).length - commits.filter(c => c.author === a).length);
    if (!mods.length) { $('#heat').innerHTML = '<tbody><tr><td class="empty">Nothing in this range.</td></tr></tbody>'; return; }
    const max = Math.max(1, ...mods.flatMap(m => Object.values(m.by)));
    $('#heat').innerHTML = `<thead><tr><th></th>${mods.map(m => { const { repo, mod } = modLabel(m.k); return `<th title="${esc(repo)}">${B9.repoDot(repo)}${esc(mod)}</th>`; }).join('')}</tr></thead>
    <tbody>${ids.map(id => `<tr><td><a class="who" href="${esc(B9.personUrl(id))}">${B9.avatar(B9.person(id), true)}${esc(B9.person(id).name)}</a></td>${mods.map(m => {
      const n = m.by[id] || 0, f = Math.sqrt(n / max);
      return `<td class="c" style="background:${B9.heatColor(n ? f : 0)};color:${f > 0.55 ? '#fff' : 'var(--muted)'}" title="${esc(B9.person(id).name)} · ${esc(modLabel(m.k).mod)}: ${fmt(n)} lines">${n ? fmt(n) : ''}</td>`;
    }).join('')}</tr>`).join('')}</tbody>`;
  }

  // neutral grey when the repo has no assigned color (avoids 'undefined55')
  const repoColor = k => REPO_COLOR[modLabel(k).repo] || '#888888';
  function modules({ commits }) {
    const mods = moduleTotals(commits).slice(0, 14);
    if (!mods.length) { chartEmpty('#c-modules'); return; }
    $('#c-modules').style.height = Math.max(220, mods.length * 30 + 60) + 'px';
    charts.push(new Chart(canvasIn('#c-modules'), {
      type: 'bar',
      data: {
        labels: mods.map(m => modLabel(m.k).mod),
        datasets: [
          { label: 'Added', data: mods.map(m => m.add), backgroundColor: mods.map(m => repoColor(m.k)), borderRadius: 4, stack: 's' },
          { label: 'Deleted', data: mods.map(m => m.del), backgroundColor: mods.map(m => repoColor(m.k) + '55'), borderRadius: 4, stack: 's' },
        ],
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        scales: { x: { stacked: true, grid: { color: B9.css('--line') } }, y: { stacked: true, grid: { display: false } } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => { const m = mods[i[0].dataIndex]; return modLabel(m.k).repo + ' / ' + modLabel(m.k).mod; } } } },
      },
    }));
  }

  function pullList({ pulls }) {
    const box = $('#pulls');
    $('#pulls-card').hidden = !pulls.length;
    $('#mod-grid').classList.toggle('one', !pulls.length);
    if (!pulls.length) { box.innerHTML = ''; return; }
    const list = [...pulls].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 10);
    box.innerHTML = `<div class="pr-list">${list.map(p => {
      const st = p.merged_at ? 'merged' : p.state === 'open' ? 'open' : 'closed';
      return `<div class="pr"><span class="st ${st}">${st}</span><a href="${esc(B9.safeUrl(p.url))}" target="_blank" rel="noopener">#${p.number} ${esc(p.title)}</a><span class="muted" style="font-size:12px">${esc(B9.person(p.author).name)} · ${p.reviews.length} review${p.reviews.length === 1 ? '' : 's'}</span></div>`;
    }).join('')}</div>`;
  }

  function feed({ commits }) {
    $('#feed').innerHTML = commits.slice(0, 20).map(c => {
      const p = B9.person(c.author);
      const url = `https://github.com/${DATA.org}/${c.repo}/commit/${c.sha}`;
      return `<li>${B9.avatar(p, true)}<div style="min-width:0"><div class="msg"><a href="${esc(B9.safeUrl(url))}" target="_blank" rel="noopener">${esc(c.msg)}</a></div>
        <div class="meta"><a href="${esc(B9.personUrl(p.id))}">${esc(p.name)}</a><span>${B9.repoDot(c.repo)}${esc(c.repo)}</span><span class="mono">${c.sha.slice(0, 7)}</span>${c.branches_only ? '<span class="badge branch">branch</span>' : ''}<span>${ago(c.t)}</span></div></div>
        <div class="delta">${delta(c.add, c.del)}</div></li>`;
    }).join('') || '<li class="empty">Nothing in this range.</li>';
  }
})();
