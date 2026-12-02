// Balerion home page: hero facts, module members, the team roster and a one-line weekly summary. Needs core.js.
(() => {
  const { $, esc, fmt, ago, DAY, counted } = B9;

  const { MODULES, modulesOf } = B9;

  let data = null, commits = [];
  B9.load().then(d => {
    if (!d) { $('#week-line').textContent = 'The activity data could not be loaded right now.'; return; }
    data = d; commits = d.commits.filter(counted);
    B9.safe(hero); B9.safe(moduleMembers); B9.safe(roster); B9.safe(week); B9.safe(spark);
    $('#foot-updated').textContent = 'Last build: ' + new Date(d.generated_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) + '.';
    B9.reveal();
  });
  B9.onTheme(() => data && B9.safe(spark));

  function hero() {
    const first = Math.min(...commits.map(c => c.t));
    $('#hs-commits').textContent = fmt(commits.length);
    $('#hs-people').textContent = `${new Set(commits.map(c => c.author)).size} of ${data.people.length}`;
    $('#hs-days').textContent = isFinite(first) ? Math.max(1, Math.ceil((Date.now() - first) / DAY)) : '—';
  }

  function moduleMembers() {
    document.querySelectorAll('.m-people').forEach(box => {
      const ids = MODULES[box.dataset.module] || [];
      box.innerHTML = ids.map(id => {
        const p = B9.person(id);
        return `<a href="${esc(B9.personUrl(id))}" title="${esc(p.name)}">${B9.avatar(p, true)}</a>`;
      }).join('') + `<span class="m-count">${ids.length} people</span>`;
    });
  }

  // a calm roster: name, modules, and a quiet note on recent work (no wall of zeros)
  function roster() {
    const st = B9.personStats(commits, data.pulls);
    const list = data.people.map(p => ({ p: B9.PEOPLE[p.id], s: st[p.id] }))
      .sort((a, b) => a.p.name.localeCompare(b.p.name, 'tr'));
    $('#team').innerHTML = list.map(({ p, s }) => {
      const mods = modulesOf(p.id);
      const note = s.commits ? `${fmt(s.commits)} commit${s.commits === 1 ? '' : 's'} · last commit ${ago(s.last)}` : '';
      return `<li><a class="who-row" href="${esc(B9.personUrl(p.id))}">
        ${B9.avatar(p)}
        <span class="who-text"><b>${esc(p.name)}</b>${note ? `<span>${note}</span>` : ''}</span>
        <span class="who-mods">${mods.map(m => `<i>${m}</i>`).join('')}</span>
      </a></li>`;
    }).join('');
  }

  function week() {
    const wk = commits.filter(c => c.t >= Date.now() - 7 * DAY);
    const people = new Set(wk.map(c => c.author)).size;
    const openPRs = data.pulls.filter(p => p.state === 'open').length;
    const parts = [
      wk.length ? `${fmt(wk.length)} commit${wk.length === 1 ? '' : 's'} from ${people} of ${data.people.length} people in the last seven days` : 'No commits in the last seven days',
      openPRs ? `${openPRs} pull request${openPRs === 1 ? '' : 's'} waiting for review` : null,
      commits[0] ? `the latest one ${ago(commits[0].date)}` : null,
    ].filter(Boolean);
    $('#week-line').textContent = parts.join(', ') + '.';
  }

  function spark() {
    const series = B9.weekSeries(commits, null, 26), max = Math.max(0, ...series);
    $('#teaser-spark').innerHTML = B9.sparkline(series, B9.css('--accent-3'), 'team commits per week, last 26 weeks');
    $('#spark-max').textContent = max ? `busiest week: ${fmt(max)} commit${max === 1 ? '' : 's'}` : '';
  }
})();
