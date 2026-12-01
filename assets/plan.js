// Balerion plan page: turns issues, pull requests and "blocked by" links into a stage map.
// The logic at the top is plain functions (no DOM) so it can be tested with node.

const shortRepoName = r => String(r || '').replace('inverted-pendulum-', '').replace('pendulum-', '');
// repo part is lowercase, like collect.py's dedupe, so 'Foo#3' and 'foo#3' are the same issue
const keyOf = (repo, number) => String(repo || '').toLowerCase() + '#' + number;

function moduleOf(issue) {
  if (issue.milestone) return String(issue.milestone).trim();
  for (const l of issue.labels) {
    const m = /^module:\s*(.+)$/i.exec(l);
    if (m && m[1].trim()) return m[1].trim();
  }
  return shortRepoName(issue.repo);
}

// Only tasks go on the map: a `task` or `test` label, or GitHub's "Task" issue type.
// Bug reports and questions stay off it. (__allTasks skips the filter, for tests.)
function isTaskIssue(i) {
  const labels = (i.labels || []).map(l => String(typeof l === 'string' ? l : (l && l.name) || '').toLowerCase());
  return labels.includes('task') || labels.includes('test') || String(i.type || '').toLowerCase() === 'task';
}
function taskIssues(data) {
  const all = (data && data.issues) || [];
  return data && data.__allTasks ? all : all.filter(isTaskIssue);
}

// Builds the whole model from stats-shaped data. Every optional field may be missing.
function derive(data) {
  const rawIssues = taskIssues(data);
  const rawPulls = (data && data.pulls) || [];
  const items = rawIssues.map(i => {
    const labels = (i.labels || []).map(l => (typeof l === 'string' ? l : (l && l.name) || '')).filter(Boolean);
    const it = {
      key: keyOf(i.repo, i.number), repo: i.repo, number: i.number, title: i.title || '', url: i.url || '',
      open: String(i.state || 'open').toLowerCase() !== 'closed',
      labels, assignees: i.assignees || [], milestone: i.milestone || null,
      blockedRaw: i.blocked_by || [], blockers: [], dependents: [], ignored: 0,
      isTest: labels.some(l => l.toLowerCase() === 'test'),
      stage: 0, status: 'ready', openPR: null, mergedPR: null, openBlockers: [], cyclic: false,
    };
    it.module = moduleOf(it);
    return it;
  });
  const byKey = new Map(items.map(i => [i.key, i]));

  // pull requests -> issues they close
  const pulls = rawPulls.map(p => {
    const merged = !!p.merged_at || String(p.state).toLowerCase() === 'merged';
    return {
      repo: p.repo, number: p.number, title: p.title || '', url: p.url || '',
      merged, open: !merged && String(p.state).toLowerCase() === 'open',
      closes: (p.closes || []).map(c => keyOf(c.repo || p.repo, c.number)).filter(k => byKey.has(k)),
    };
  });
  for (const p of pulls) for (const k of p.closes) {
    const it = byKey.get(k);
    if (p.open) (it.openPR = it.openPR || p);
    if (p.merged) it.mergedPR = p;
  }

  // blockers: keep only those in the data; ignore self references and duplicates
  for (const it of items) {
    const seen = new Set();
    for (const b of it.blockedRaw) {
      const k = keyOf(b.repo || it.repo, b.number);
      if (k === it.key || seen.has(k)) continue;
      seen.add(k);
      if (byKey.has(k)) it.blockers.push(k); else it.ignored++;
    }
    for (const k of it.blockers) byKey.get(k).dependents.push(it.key);
  }

  // stage = longest path from issues without blockers; a back edge (cycle) is skipped
  // every task on the cycle (from the revisited one to the current one) is flagged
  const memo = new Map(), visiting = new Set(), path = [];
  const stageOf = k => {
    if (memo.has(k)) return memo.get(k);
    const it = byKey.get(k);
    visiting.add(k); path.push(k);
    let s = 0;
    for (const b of it.blockers) {
      if (visiting.has(b)) { for (const c of path.slice(path.indexOf(b))) byKey.get(c).cyclic = true; continue; }
      s = Math.max(s, stageOf(b) + 1);
    }
    visiting.delete(k); path.pop();
    memo.set(k, s);
    return s;
  };
  for (const it of items) it.stage = stageOf(it.key);

  for (const it of items) {
    it.openBlockers = it.blockers.filter(k => byKey.get(k).open);
    // a blocker missing from the data may still be open, so the task is not known to be ready
    it.status = !it.open ? 'done' : it.openPR ? 'pr' : it.openBlockers.length ? 'waiting' : it.ignored > 0 ? 'unknown' : 'ready';
  }

  const modules = [];
  for (const it of items) {
    let m = modules.find(x => x.name === it.module);
    if (!m) modules.push(m = { name: it.module, total: 0, done: 0 });
    m.total++; if (!it.open) m.done++;
  }
  const counts = { done: 0, pr: 0, ready: 0, waiting: 0, unknown: 0 };
  items.forEach(i => counts[i.status]++);
  const stages = items.length ? Math.max(...items.map(i => i.stage)) + 1 : 0;
  return { items, byKey, pulls, modules, counts, stages, ignored: items.reduce((s, i) => s + i.ignored, 0),
    unknownTasks: counts.unknown, cyclicTasks: items.filter(i => i.cyclic).length };
}

const openDependents = (m, it) => it.dependents.filter(k => m.byKey.get(k).open);

// The "How to proceed" list: PRs first, then ready work, then bottlenecks, then tests.
function proceed(m) {
  const steps = [];
  const prs = m.pulls.filter(p => p.open).map(p => {
    const closing = new Set(p.closes);
    const unblocks = new Set();
    for (const k of p.closes) for (const d of openDependents(m, m.byKey.get(k))) if (!closing.has(d)) unblocks.add(d);
    return { ref: '#' + p.number, url: p.url, text: p.title, unblocks: unblocks.size, repo: p.repo };
  }).sort((a, b) => b.unblocks - a.unblocks || a.ref.localeCompare(b.ref, 'en', { numeric: true }));
  if (prs.length) steps.push({ id: 'review', title: `Review the ${prs.length} open pull request${prs.length > 1 ? 's' : ''}`, hint: 'Merging closes their tasks and frees what waits on them, most first.', items: prs });

  const ready = m.items.filter(i => i.status === 'ready' && !i.isTest)
    .map(i => ({ it: i, unblocks: openDependents(m, i).length }))
    .sort((a, b) => b.unblocks - a.unblocks || a.it.number - b.it.number);
  if (ready.length) steps.push({ id: 'start', title: `Start the ${ready.length} task${ready.length > 1 ? 's' : ''} that can begin now`, hint: 'Nothing blocks them and no pull request is open for them.', items: ready.map(r => ({ ref: '#' + r.it.number, url: r.it.url, text: r.it.title, unblocks: r.unblocks, repo: r.it.repo })) });

  const neck = m.items.filter(i => i.open).map(i => ({ it: i, n: openDependents(m, i).length })).filter(x => x.n > 0)
    .sort((a, b) => b.n - a.n || a.it.number - b.it.number).slice(0, 4);
  if (neck.length) steps.push({ id: 'neck', title: 'Watch the bottlenecks', hint: 'Open tasks that hold back the most open tasks. Delays here delay everything after them.', items: neck.map(x => ({ ref: '#' + x.it.number, url: x.it.url, text: x.it.title, blocks: x.n, repo: x.it.repo })) });

  const tests = m.items.filter(i => i.open && i.isTest).sort((a, b) => a.stage - b.stage || a.number - b.number);
  if (tests.length) steps.push({ id: 'tests', title: `Run the ${tests.length} test task${tests.length > 1 ? 's' : ''} last`, hint: 'Tests need the work they check, so they come after it.', items: tests.map(i => ({ ref: '#' + i.number, url: i.url, text: i.title, status: i.status, repo: i.repo })) });
  return steps;
}

if (typeof module !== 'undefined') module.exports = { derive, proceed, moduleOf, keyOf, isTaskIssue, taskIssues };

// ---------------------------------------------------------------------------
// Page (browser only)
// ---------------------------------------------------------------------------
if (typeof window !== 'undefined' && window.B9) (() => {
  const B9 = window.B9, esc = B9.esc, safeUrl = B9.safeUrl, $ = s => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const STATUS = [['all', 'All'], ['ready', 'Ready'], ['pr', 'PR open'], ['waiting', 'Waiting'], ['done', 'Done']];
  const state = { status: 'all', people: new Set(), module: '' };
  let M = null, sel = null, drawn = [];

  const ref = (k, from) => { const it = M.byKey.get(k); return it.repo === from ? '#' + it.number : B9.shortRepo(it.repo) + '#' + it.number; };
  const link = (k, from) => { const it = M.byKey.get(k); return `<a class="pl-ref" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener">${esc(ref(k, from))}</a>`; };

  // ---------- URL state ----------
  function readState() {
    const s = params.get('status'); if (STATUS.some(x => x[0] === s)) state.status = s;
    // ids that are not assigned to anything in the data are dropped, so the filter can't silently empty the map
    const known = new Set(M.items.flatMap(i => i.assignees));
    (params.get('people') || '').split(',').filter(p => known.has(p)).forEach(p => state.people.add(p));
    state.module = params.get('module') || '';
  }
  function writeState() {
    const q = new URLSearchParams();
    if (state.status !== 'all') q.set('status', state.status);
    if (state.people.size) q.set('people', [...state.people].join(','));
    if (state.module) q.set('module', state.module);
    const s = q.toString();
    try { history.replaceState(null, '', location.pathname + (s ? '?' + s : '')); } catch (e) {}
  }
  // "Waiting" also lists tasks whose blocker isn't in the data
  const matches = it => (state.status === 'all' || it.status === state.status || (state.status === 'waiting' && it.status === 'unknown'))
    && (!state.module || it.module === state.module)
    && (!state.people.size || it.assignees.some(a => state.people.has(a)));

  // ---------- sections ----------
  function renderHead() {
    const c = M.counts, total = M.items.length, done = c.done;
    $('#plan-sub').innerHTML = `${done} of ${total} tasks done, ${c.ready} can start now. ` + 'Every card is a GitHub issue. <b class="pl-c done">Done</b> is closed, <b class="pl-c inpr">PR open</b> has a pull request in review, <b class="pl-c ready">Ready</b> has all its blockers closed, and <b class="pl-c waiting">Waiting</b> is held back by an open blocker. Dashed cards are tests. <b class="pl-c unknown">Blocker not in data</b> means the task references a blocker the page cannot see, so it is listed under Waiting.';
  }

  function renderKpis() {
    const c = M.counts, total = M.items.length, openPulls = M.pulls.filter(p => p.open).length;
    const tile = (n, label, cls) => `<div class="card kpi"><b class="${cls || ''}">${n}</b><span>${label}</span></div>`;
    $('#kpis').innerHTML = tile(`${c.done}/${total} <small>${total ? Math.round(c.done / total * 100) : 0}%</small>`, 'tasks done')
      + tile(openPulls, 'open pull requests', 'k-pr') + tile(c.ready, 'ready, no PR yet', 'k-ready') + tile(c.waiting + c.unknown, 'waiting on a blocker', 'k-wait');
  }

  function renderModules() {
    $('#modules').innerHTML = M.modules.map(m => {
      const pct = m.total ? Math.round(m.done / m.total * 100) : 0;
      return `<button type="button" class="pl-mod" data-m="${esc(m.name)}"><span class="pl-mod-name">${esc(m.name)}</span>
        <span class="pl-bar" role="img" aria-label="${m.done} of ${m.total} done"><i style="width:${pct}%"></i></span><span class="pl-mod-n">${m.done}/${m.total}</span></button>`;
    }).join('');
    $('#modules').onclick = e => { const b = e.target.closest('.pl-mod'); if (!b) return; state.module = state.module === b.dataset.m ? '' : b.dataset.m; applyFilters(); document.getElementById('filters').scrollIntoView({ block: 'center' }); };
  }

  function renderProceed() {
    const steps = proceed(M);
    $('#proceed').innerHTML = steps.length ? steps.map(s => `<li><b>${esc(s.title)}</b> <span class="pl-hint">${esc(s.hint)}</span><ul>${s.items.map(i => {
      const it = `<a class="pl-ref" href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener">${esc(i.ref)}</a>`;
      let note = '';
      if (i.unblocks) note = ` <span class="pl-note-s">unblocks ${i.unblocks}</span>`;
      if (i.blocks) note = ` <span class="pl-note-s">holds back ${i.blocks}</span>`;
      if (i.status) note = ` <span class="pl-note-s">${i.status === 'ready' ? 'ready' : i.status === 'pr' ? 'PR open' : i.status === 'unknown' ? 'blocker not in data' : 'waiting'}</span>`;
      return `<li>${B9.repoDot(i.repo)}${it} ${esc(i.text)}${note}</li>`;
    }).join('')}</ul></li>`).join('') : (M.items.some(i => i.open) ? '' : '<li>Nothing is left to do. Every task is closed.</li>');
    const warn = [];
    if (M.unknownTasks) warn.push(`${M.unknownTasks} task${M.unknownTasks > 1 ? 's' : ''} reference${M.unknownTasks > 1 ? '' : 's'} a blocker that isn't in the data, so ${M.unknownTasks > 1 ? 'they are' : 'it is'} not counted as ready.`);
    if (M.cyclicTasks) warn.push(`${M.cyclicTasks} task${M.cyclicTasks > 1 ? 's are' : ' is'} in a dependency cycle, so ${M.cyclicTasks > 1 ? 'their' : 'its'} stage may be wrong.`);
    $('#proceed').insertAdjacentHTML('beforeend', warn.map(w => `<li class="pl-warn">${esc(w)}</li>`).join(''));
  }

  function renderFilters() {
    $('#f-status').innerHTML = STATUS.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${state.status === v}">${l}</button>`).join('');
    $('#f-module').innerHTML = '<option value="">All modules</option>' + M.modules.map(m => `<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('');
    const ids = [...new Set(M.items.flatMap(i => i.assignees))];
    $('#f-people').innerHTML = ids.map(id => { const p = B9.person(id); return `<button type="button" class="pl-chip" data-p="${esc(id)}" aria-pressed="false">${B9.avatar(p, true)}<span>${esc(p.name || id)}</span></button>`; }).join('');
    $('#f-status').onclick = e => { const b = e.target.closest('button'); if (b) { state.status = b.dataset.v; applyFilters(); } };
    $('#f-module').onchange = e => { state.module = e.target.value; applyFilters(); };
    $('#f-people').onclick = e => { const b = e.target.closest('button'); if (!b) return; const id = b.dataset.p; state.people.has(id) ? state.people.delete(id) : state.people.add(id); applyFilters(); };
  }
  function syncFilters() {
    $('#f-status').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === state.status)));
    $('#f-module').value = state.module;
    $('#f-people').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(state.people.has(b.dataset.p))));
    $('#modules').querySelectorAll('.pl-mod').forEach(b => b.classList.toggle('on', b.dataset.m === state.module));
  }
  function applyFilters() { syncFilters(); writeState(); renderMap(); }

  // ---------- map ----------
  const people = it => it.assignees.length ? it.assignees.map(a => esc(B9.person(a).name || a)).join(', ') : 'unassigned';
  function statusLine(it) {
    if (it.status === 'done') {
      return it.mergedPR ? `<span class="pl-st done">✓ Merged <a class="pl-ref" href="${esc(safeUrl(it.mergedPR.url))}" target="_blank" rel="noopener">#${it.mergedPR.number}</a></span>` : '<span class="pl-st done">✓ Closed</span>';
    }
    if (it.status === 'pr') return `<span class="pl-st inpr">PR <a class="pl-ref" href="${esc(safeUrl(it.openPR.url))}" target="_blank" rel="noopener">#${it.openPR.number}</a> open</span>`;
    if (it.status === 'ready') return '<span class="pl-st ready">Ready to start</span>';
    if (it.status === 'unknown') return '<span class="pl-st unknown">Blocker not in data</span>';
    return `<span class="pl-st waiting">Waiting on ${it.openBlockers.map(k => esc(ref(k, it.repo))).join(', ')}</span>`;
  }
  function card(it) {
    return `<div class="pc s-${it.status}${it.isTest ? ' test' : ''}" role="button" tabindex="0" aria-pressed="false" data-k="${esc(it.key)}">
      <div class="pc-top">${B9.repoDot(it.repo)}<a class="pl-ref pc-num" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener">#${it.number}</a>${it.isTest ? '<span class="badge">test</span>' : ''}${it.cyclic ? '<span class="badge pc-cycle" title="Part of a dependency cycle">cycle</span>' : ''}<span class="pc-who">${people(it)}</span></div>
      <div class="pc-title">${esc(it.title)}</div>${statusLine(it)}</div>`;
  }

  function renderMap() {
    const vis = M.items.filter(matches);
    const pm = $('#pm');
    if (sel && !vis.some(i => i.key === sel)) sel = null;
    if (!vis.length) { pm.innerHTML = '<div class="empty">No tasks match these filters.</div>'; pm.style.removeProperty('--cols'); updateSel(); return; }
    const stages = [...new Set(vis.map(i => i.stage))].sort((a, b) => a - b);
    const lanes = M.modules.map(m => m.name).filter(n => vis.some(i => i.module === n));
    let h = '<svg class="pm-arrows" id="arrows" aria-hidden="true"></svg><div class="pm-corner"></div>';
    h += stages.map(s => `<div class="pm-head">Stage ${s}</div>`).join('');
    for (const lane of lanes) {
      h += `<div class="pm-lane"><span>${esc(lane)}</span></div>`;
      for (const s of stages) h += `<div class="pm-cell">${vis.filter(i => i.module === lane && i.stage === s).sort((a, b) => a.number - b.number).map(card).join('')}</div>`;
    }
    pm.style.setProperty('--cols', stages.length);
    pm.innerHTML = h;
    updateSel();
  }

  function updateSel() {
    const pm = $('#pm'), cards = [...pm.querySelectorAll('.pc')];
    const it = sel && M.byKey.get(sel);
    const blockers = new Set(it ? it.blockers : []), deps = new Set(it ? it.dependents : []);
    cards.forEach(c => {
      const k = c.dataset.k;
      c.classList.toggle('is-sel', k === sel);
      c.classList.toggle('is-blocker', blockers.has(k));
      c.classList.toggle('is-dep', deps.has(k));
      c.classList.toggle('dim', !!it && k !== sel && !blockers.has(k) && !deps.has(k));
      c.setAttribute('aria-pressed', String(k === sel));
    });
    pm.classList.toggle('has-sel', !!it);
    const info = $('#selinfo');
    if (it) {
      const list = ks => ks.length ? ks.map(k => link(k, it.repo)).join(', ') : 'nothing';
      info.innerHTML = `<span><b>${link(it.key, it.repo)}</b> is blocked by ${list(it.blockers)} and blocks ${list(it.dependents)}.</span><button type="button" class="pl-clear" id="sel-clear">Clear</button>`;
      info.classList.add('on');
      $('#sel-clear').onclick = () => { sel = null; updateSel(); };
    } else { info.innerHTML = ''; info.classList.remove('on'); }
    drawArrows();
  }

  function drawArrows() {
    const svg = $('#arrows'), pm = $('#pm');
    if (!svg) return;
    const it = sel && M.byKey.get(sel);
    const w = pm.scrollWidth, h = pm.scrollHeight;
    svg.setAttribute('width', w); svg.setAttribute('height', h); svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    let out = '<defs><marker id="ah-b" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z" class="ah ah-b"/></marker><marker id="ah-d" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z" class="ah ah-d"/></marker></defs>';
    if (it) {
      const base = pm.getBoundingClientRect();
      const box = k => { const el = pm.querySelector(`.pc[data-k="${CSS.escape(k)}"]`); if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left - base.left, r: r.right - base.left, t: r.top - base.top, b: r.bottom - base.top }; };
      const edge = (a, b, cls) => {
        const A = box(a), B = box(b); if (!A || !B) return '';
        let d;
        if (A.r + 6 < B.l) { const x1 = A.r, y1 = (A.t + A.b) / 2, x2 = B.l - 2, y2 = (B.t + B.b) / 2, dx = Math.max(28, (x2 - x1) / 2); d = `M${x1} ${y1}C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`; }
        else { const down = A.t < B.t, x1 = (A.l + A.r) / 2, y1 = down ? A.b : A.t, x2 = (B.l + B.r) / 2, y2 = down ? B.t - 2 : B.b + 2, dy = Math.max(28, Math.abs(y2 - y1) / 2) * (down ? 1 : -1); d = `M${x1} ${y1}C${x1} ${y1 + dy} ${x2} ${y2 - dy} ${x2} ${y2}`; }
        return `<path class="ar ${cls}" d="${d}" marker-end="url(#ah-${cls === 'ar-b' ? 'b' : 'd'})"/>`;
      };
      it.blockers.forEach(k => { out += edge(k, it.key, 'ar-b'); });
      it.dependents.forEach(k => { out += edge(it.key, k, 'ar-d'); });
    }
    svg.innerHTML = out;
  }

  function bindMap() {
    const pm = $('#pm');
    const toggle = k => { sel = sel === k ? null : k; updateSel(); };
    pm.addEventListener('click', e => {
      if (e.target.closest('a')) return;
      const c = e.target.closest('.pc');
      if (c) toggle(c.dataset.k); else if (sel) { sel = null; updateSel(); }
    });
    pm.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('pc')) { e.preventDefault(); toggle(e.target.dataset.k); }
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && sel) { sel = null; updateSel(); } });
    if (window.ResizeObserver) new ResizeObserver(() => drawArrows()).observe(pm);
    addEventListener('resize', drawArrows);
    $('#pm-scroll').addEventListener('scroll', drawArrows, { passive: true });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawArrows);
  }

  // ---------- empty state ----------
  function renderEmpty(noData) {
    $('#plan-sub').textContent = noData ? 'The data could not be loaded.' : 'No tasks have been opened yet.';
    const box = $('#plan-empty');
    box.hidden = false;
    box.innerHTML = noData ? '<div class="card"><p>The plan data could not be loaded. Try again later.</p></div>' : `<details class="pl-empty">
      <summary>How the plan gets built</summary>
      <p>Open one issue per task in the repositories and this page builds the map by itself. Bug reports and questions stay off the map:</p>
      <ul>
        <li>Give every task a <code>task</code> label (or GitHub's <b>Task</b> issue type).</li>
        <li>Put the issue's module in its <b>milestone</b>, or add a <code>module:&lt;name&gt;</code> label.</li>
        <li>Assign the people who work on it.</li>
        <li>Mark test tasks with a <code>test</code> label.</li>
        <li>Link dependencies with GitHub's <b>blocked by</b>, or add a <code>Blocked by #12</code> line to the issue body.</li>
        <li>Open a pull request that says <code>Closes #n</code> so the card turns to "PR open".</li>
      </ul></details>`;
  }

  // ---------- start ----------
  async function init() {
    let d = null;
    try { d = await B9.load(); } catch (e) { console.error(e); }
    if (d && d.generated_at) $('#updated').textContent = ' · ' + B9.updatedText(d);
    if (!d || !taskIssues(d).length) { renderEmpty(!d); return; }
    M = derive(d);
    readState();
    if (state.module && !M.modules.some(m => m.name === state.module)) state.module = '';
    $('#plan-body').hidden = false;
    B9.safe(renderHead); B9.safe(renderKpis); B9.safe(renderModules); B9.safe(renderProceed);
    B9.safe(renderFilters); B9.safe(syncFilters); bindMap(); B9.safe(renderMap);
  }
  init();
})();
