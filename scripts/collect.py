#!/usr/bin/env python3
"""Collect git + GitHub activity for several repos into one JSON file.

Standard library only (Python 3.11+).

Usage:
    python scripts/collect.py --config site.config.json --out data/stats.json [--workdir _work]
"""
import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

API = "https://api.github.com"
API_CALL_CAP = 600        # with a token
API_CALL_CAP_ANON = 55    # unauthenticated: 60 requests/hour limit
PAGE_LIMIT = 10
MIN_DATE = datetime(2000, 1, 1, tzinfo=timezone.utc)
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
SEP_COMMIT = "\x1e"
SEP_FIELD = "\x1f"
NOREPLY_RE = re.compile(r"^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$", re.I)

# issue / PR references inside bodies: URL, org/repo#n, repo#n, #n
TARGET = (r"(?:https?://github\.com/(?P<uo>[\w.-]+)/(?P<ur>[\w.-]+)/(?:issues|pull)/(?P<un>\d+)"
          r"|(?P<so>[\w.-]+)/(?P<sr>[\w.-]+)#(?P<sn>\d+)"
          r"|(?P<rr>[\w.-]+)#(?P<rn>\d+)"
          r"|#(?P<n>\d+))")
TARGET_RE = re.compile(TARGET, re.I)
CLOSES_RE = re.compile(r"\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+" + TARGET, re.I)
BLOCKED_RE = re.compile(
    r"\b(?:blocked\s+by|depends\s+on)\b:?\s+(?P<list>" + TARGET.replace("?P<", "?P<b") +
    r"(?:\s*(?:,|and|&)\s*" + TARGET.replace("?P<", "?P<c") + r")*)", re.I)


# ---------------------------------------------------------------- git side

def run_git(args, cwd=None, check=True):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0")
    p = subprocess.run(
        ["git", "-c", "core.quotepath=false"] + args,
        cwd=cwd, env=env, capture_output=True, check=False,
    )
    out = p.stdout.decode("utf-8", errors="replace")
    if check and p.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {p.stderr.decode('utf-8', errors='replace').strip()}")
    return out


def ensure_clone(org, name, workdir):
    path = Path(workdir) / name
    url = f"https://github.com/{org}/{name}.git"
    if not (path / "HEAD").exists():
        path.mkdir(parents=True, exist_ok=True)
        run_git(["init", "--bare", "--quiet"], cwd=path)
        run_git(["remote", "add", "origin", url], cwd=path)
    # all branches land in refs/remotes/origin/*, so `origin/<branch>` resolves as in a normal clone
    run_git(["config", "remote.origin.url", url], cwd=path)
    run_git(["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], cwd=path)
    run_git(["fetch", "origin", "--prune", "--quiet"], cwd=path)
    return path


def glob_to_regex(glob):
    i, out = 0, ""
    while i < len(glob):
        c = glob[i]
        if glob.startswith("**/", i):
            out += "(?:.*/)?"
            i += 3
        elif glob.startswith("**", i):
            out += ".*"
            i += 2
        elif c == "*":
            out += "[^/]*"
            i += 1
        elif c == "?":
            out += "[^/]"
            i += 1
        else:
            out += re.escape(c)
            i += 1
    return re.compile("^" + out + "$")


def module_of(path, root, depth):
    prefix = root.rstrip("/") + "/"
    if not path.startswith(prefix):
        return "(root)"
    dirs = path[len(prefix):].split("/")[:-1]
    dirs = dirs[:depth]
    return "/".join(dirs) if dirs else "(root)"


def date_ok(date):
    try:
        d = datetime.fromisoformat(date)
    except ValueError:
        return False
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return MIN_DATE <= d <= datetime.now(timezone.utc) + timedelta(days=1)


def read_git_commits(path, repo_cfg, excludes):
    """Returns (commits, number of commits skipped for a bad date)."""
    root, depth = repo_cfg.get("module_root", ""), int(repo_cfg.get("module_depth", 1))
    fmt = SEP_COMMIT + SEP_FIELD.join(["%H", "%P", "%an", "%ae", "%aI", "%s"])
    out = run_git(["log", "--remotes", "--numstat", "--no-renames", f"--format={fmt}"], cwd=path)
    commits, bad_dates = {}, 0
    for chunk in out.split(SEP_COMMIT):
        if not chunk.strip():
            continue
        head, _, body = chunk.partition("\n")
        parts = head.split(SEP_FIELD)
        if len(parts) < 6:
            continue
        sha, parents, an, ae, date, subj = parts[:6]
        if sha in commits:
            continue
        if not date_ok(date):
            bad_dates += 1
            continue
        is_merge = len(parents.split()) > 1
        agg = defaultdict(lambda: [0, 0])
        if not is_merge:
            for line in body.splitlines():
                cols = line.split("\t")
                if len(cols) != 3:
                    continue
                a, d, fpath = cols
                if any(rx.match(fpath) for rx in excludes):
                    continue
                add = int(a) if a.isdigit() else 0
                dele = int(d) if d.isdigit() else 0
                m = module_of(fpath, root, depth)
                agg[m][0] += add
                agg[m][1] += dele
        commits[sha] = {
            "sha": sha, "name": an, "email": ae.lower(), "date": date,
            "msg": subj.strip()[:120], "merge": is_merge,
            "files": [[m, v[0], v[1]] for m, v in sorted(agg.items())],
        }
    return commits, bad_dates


def default_reachable(path, default_branch):
    for ref in (f"refs/remotes/origin/{default_branch}", "refs/remotes/origin/HEAD"):
        try:
            return set(run_git(["rev-list", ref], cwd=path).split())
        except RuntimeError:
            continue
    return set()


def pr_only_commits(path, head_sha, default_branch):
    """Commits reachable from a PR head but not from the default branch; None if unavailable."""
    try:
        run_git(["cat-file", "-e", f"{head_sha}^{{commit}}"], cwd=path)
        return set(run_git(["rev-list", head_sha, "--not", f"refs/remotes/origin/{default_branch}"],
                           cwd=path).split())
    except RuntimeError:
        return None


def git_default_branch(path):
    try:
        ref = run_git(["symbolic-ref", "refs/remotes/origin/HEAD"], cwd=path).strip()
        return ref.rsplit("/", 1)[-1]
    except RuntimeError:
        return "main"


# ---------------------------------------------------------------- API side

class Api:
    def __init__(self):
        self.token = os.environ.get("GITHUB_TOKEN") or None
        self.cap = API_CALL_CAP if self.token else API_CALL_CAP_ANON
        self.calls = 0
        self.ok = True
        self.dead = False  # rate limited or unreachable: stop calling
        self.notes = []
        if not self.token:
            self.note(f"no GITHUB_TOKEN: API call cap lowered to {self.cap}; some data may be missing")

    def note(self, text):
        self.ok = False
        if text not in self.notes:
            self.notes.append(text)

    def can_call(self):
        if self.dead:
            return False
        if self.calls >= self.cap:
            self.note("API call cap reached; some data is missing")
            return False
        return True

    def get(self, path, params=None, token=None, quiet_codes=()):
        """Return parsed JSON, or None on failure (sets ok False).

        token overrides the default token for this call only; HTTP codes in quiet_codes
        mean "feature not available" and add no note."""
        if not self.can_call():
            return None
        url = API + path
        if params:
            url += "?" + urllib.parse.urlencode(params)
        headers = {"Accept": "application/vnd.github+json", "User-Agent": "team-stats-collector",
                   "X-GitHub-Api-Version": "2022-11-28"}
        use_token = token or self.token
        if use_token:
            headers["Authorization"] = f"Bearer {use_token}"
        self.calls += 1
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 429 or (e.code == 403 and e.headers.get("X-RateLimit-Remaining") == "0"):
                self.dead = True
                self.note("GitHub API rate limited; some data is missing")
                print(f"  API rate limited at {path}", file=sys.stderr)
            elif e.code in quiet_codes:
                pass
            else:
                self.note(f"some API requests failed (HTTP {e.code})")
                print(f"  API error {e.code} at {path}", file=sys.stderr)
        except Exception as e:  # network, JSON, timeout
            self.dead = True
            self.note("GitHub API unreachable or returned invalid data; some data is missing")
            print(f"  API failure at {path}: {e}", file=sys.stderr)
        return None

    def paged(self, path, params=None, max_pages=PAGE_LIMIT, token=None):
        items = []
        for page in range(1, max_pages + 1):
            p = dict(params or {}, per_page=100, page=page)
            data = self.get(path, p, token=token)
            if not isinstance(data, list):
                break
            items.extend(data)
            if len(data) < 100:
                break
            if page == max_pages:
                self.note(f"results truncated at {max_pages} pages for {path.rsplit('/', 1)[-1]}")
        return items


# ---------------------------------------------------------------- identity

def is_bot(login):
    return bool(login) and login.lower().endswith("[bot]")


def noreply_login(email):
    m = NOREPLY_RE.match(email or "")
    return m.group(1).lower() if m else None


def clean_aliases(aliases):
    """Only login / lowercase author-name keys; entries holding '@' (emails) are ignored."""
    out = {}
    for k, v in aliases.items():
        if "@" in k or "@" in str(v):
            print("WARNING: alias entry containing '@' ignored; emails must not be put in the public config",
                  file=sys.stderr)
            continue
        out[k.lower()] = str(v).lower()
    return out


def resolve_identities(all_commits, sha_login, aliases, member_names=None):
    """all_commits: list of (repo, commit dict). Returns {(repo, sha): pid or None for bot}.
    member_names ({login: display name} from the config roster) lets a commit whose author
    name equals a member's display name join that member when the API could not map it."""
    aliases = clean_aliases(aliases)
    roster_by_name = {str(v).strip().lower(): str(k).lower() for k, v in (member_names or {}).items() if "@" not in str(k)}

    def alias_for(c, login):
        for key in (login, c["name"].lower()):
            if key and key in aliases:
                return aliases[key]
        return None

    resolved = {}  # (repo, sha) -> pid (logins / aliases)
    email_to_pid, name_to_pid = {}, {}
    pending = []
    for repo, c in all_commits:
        login = sha_login.get((repo, c["sha"]))
        nl = noreply_login(c["email"])
        base = (login or nl or "")
        base = base.lower() if base else None
        if is_bot(base) or is_bot(c["name"]):
            resolved[(repo, c["sha"])] = None
            continue
        pid = alias_for(c, base) or base
        if pid:
            resolved[(repo, c["sha"])] = pid
            email_to_pid.setdefault(c["email"], pid)
            name_to_pid.setdefault(c["name"].lower(), pid)
        else:
            pending.append((repo, c))
    # unresolved: share email with a resolved one, then same name, else an anonymous group per email
    first_seen = {}  # email -> earliest commit timestamp
    groups = []
    for repo, c in pending:
        nm = c["name"].strip().lower()
        pid = email_to_pid.get(c["email"]) or name_to_pid.get(nm) or roster_by_name.get(nm)
        if pid:
            resolved[(repo, c["sha"])] = pid
        else:
            groups.append((repo, c))
            ts = datetime.fromisoformat(c["date"]).timestamp()
            first_seen[c["email"]] = min(ts, first_seen.get(c["email"], ts))
    anon = {}
    for n, email in enumerate(sorted(first_seen, key=lambda e: (first_seen[e], e)), 1):
        anon[email] = f"anon-{n}"
    for repo, c in groups:
        resolved[(repo, c["sha"])] = anon[c["email"]]
    return resolved


# ---------------------------------------------------------------- references and members

def _target(m, cur_repo, org, prefix=""):
    """Resolve one TARGET match to {"repo", "number"}; None for another org."""
    d = m.groupdict()

    def g(k):
        return d.get(prefix + k)

    if g("un"):
        owner, repo, num = g("uo"), g("ur"), g("un")
    elif g("sn"):
        owner, repo, num = g("so"), g("sr"), g("sn")
    elif g("rn"):
        owner, repo, num = org, g("rr"), g("rn")
    elif g("n"):
        owner, repo, num = org, cur_repo, g("n")
    else:
        return None
    if owner.lower() != org.lower():
        return None
    return {"repo": repo, "number": int(num)}


def _dedupe(refs):
    seen, out = set(), []
    for r in refs:
        k = (r["repo"].lower(), r["number"])
        if k not in seen:
            seen.add(k)
            out.append(r)
    return out


def parse_closes(body, cur_repo, org):
    """Issues a PR body closes (closing keyword + #n / repo#n / org/repo#n / issue URL)."""
    refs = []
    for m in CLOSES_RE.finditer(body or ""):
        t = _target(m, cur_repo, org)
        if t:
            refs.append(t)
    return _dedupe(refs)


def parse_blocked_by(body, cur_repo, org):
    """Issues named after 'Blocked by' / 'Depends on' in an issue body."""
    refs = []
    for m in BLOCKED_RE.finditer(body or ""):
        for tm in TARGET_RE.finditer(m.group("list")):
            t = _target(tm, cur_repo, org)
            if t:
                refs.append(t)
    return _dedupe(refs)


def merge_roster(api_logins, cfg_members):
    """Union of member logins (lowercase, first-seen order)."""
    out = []
    for lg in list(api_logins) + list(cfg_members):
        lg = str(lg).strip().lower()
        if lg and "@" not in lg and not is_bot(lg) and lg not in out:
            out.append(lg)
    return out


def member_display(login, user, member_names):
    """Display name of a member: config override, then profile name, then login."""
    nm = (member_names.get(login) or (user or {}).get("name") or login).strip() or login
    return login if EMAIL_RE.search(nm) else nm


# ---------------------------------------------------------------- main

def scrub(o):
    """Remove email addresses from every string of the public file (@mentions survive)."""
    if isinstance(o, str):
        return EMAIL_RE.sub("[email]", o)
    if isinstance(o, list):
        return [scrub(x) for x in o]
    if isinstance(o, dict):
        return {k: scrub(v) for k, v in o.items()}
    return o


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--workdir", default="_work")
    args = ap.parse_args()

    cfg = json.loads(Path(args.config).read_text(encoding="utf-8"))
    org = cfg["org"]
    excludes = [glob_to_regex(g) for g in cfg.get("exclude_globs", [])]
    aliases = clean_aliases(cfg.get("aliases", {}))
    member_names = {str(k).lower(): str(v) for k, v in (cfg.get("member_names") or {}).items()}

    api = Api()
    repos_out, git_data, defaults = [], {}, {}
    avatars = {}       # login -> avatar url
    sha_login = {}     # (repo, sha) -> login
    api_pulls, api_issues = {}, {}
    paths, bad_dates_total = {}, 0

    # git + repo info
    for rc in cfg["repos"]:
        name = rc["name"]
        print(f"[{name}] git ...")
        path = ensure_clone(org, name, args.workdir)
        info = api.get(f"/repos/{org}/{name}") or {}
        default = info.get("default_branch") or git_default_branch(path)
        defaults[name] = default
        paths[name] = path
        commits, bad = read_git_commits(path, rc, excludes)
        bad_dates_total += bad
        reach = default_reachable(path, default)
        for c in commits.values():
            c["branches_only"] = c["sha"] not in reach
            c["superseded"] = False
        git_data[name] = commits
        repos_out.append({
            "name": name,
            "url": info.get("html_url") or f"https://github.com/{org}/{name}",
            "description": info.get("description") or "",
            "default_branch": default,
            "stars": info.get("stargazers_count", 0),
            "pushed_at": info.get("pushed_at") or "",
        })
        print(f"[{name}] {len(commits)} commits")

    # org members: /orgs/{org}/members (ORG_READ_TOKEN), else public_members, plus the config roster
    org_token = os.environ.get("ORG_READ_TOKEN") or None
    api_logins = []
    if org_token:
        data = api.paged(f"/orgs/{org}/members", token=org_token)
        api_logins = [m["login"] for m in data if isinstance(m, dict) and m.get("login")]
    if not api_logins:
        data = api.paged(f"/orgs/{org}/public_members")
        api_logins = [m["login"] for m in data if isinstance(m, dict) and m.get("login")]
    member_ids = merge_roster(api_logins, cfg.get("members") or [])
    if not member_ids:
        api.note("org members not readable: set ORG_READ_TOKEN or list members in site.config.json")
    member_info = {}
    for lg in member_ids:
        if not api.can_call():
            break
        u = api.get(f"/users/{lg}")
        if isinstance(u, dict):
            member_info[lg] = u
            if u.get("avatar_url"):
                avatars.setdefault(lg, u["avatar_url"])

    # API: branches, pulls, issues, sha->login mapping, reviews
    branches = {}
    for rc in cfg["repos"]:
        name = rc["name"]
        print(f"[{name}] api ...")
        br = api.paged(f"/repos/{org}/{name}/branches", max_pages=2)
        names = [b["name"] for b in br if isinstance(b, dict) and "name" in b]
        d = defaults[name]
        names.sort(key=lambda n: (n != d, n))
        branches[name] = names
        api_pulls[name] = api.paged(f"/repos/{org}/{name}/pulls", {"state": "all"}, max_pages=PAGE_LIMIT)
        issues = api.paged(f"/repos/{org}/{name}/issues", {"state": "all"}, max_pages=PAGE_LIMIT)
        api_issues[name] = [i for i in issues if isinstance(i, dict) and "pull_request" not in i]
    for rc in cfg["repos"]:
        name = rc["name"]
        for b in branches[name]:
            if not api.can_call():
                break
            data = api.get(f"/repos/{org}/{name}/commits", {"sha": b, "per_page": 100})
            for item in data or []:
                a = item.get("author") if isinstance(item, dict) else None
                if a and a.get("login"):
                    lg = a["login"].lower()
                    sha_login.setdefault((name, item["sha"]), lg)
                    if a.get("avatar_url"):
                        avatars.setdefault(lg, a["avatar_url"])
    reviews = {}
    for rc in cfg["repos"]:
        name = rc["name"]
        for pr in api_pulls[name]:
            if not api.can_call():
                break
            data = api.get(f"/repos/{org}/{name}/pulls/{pr['number']}/reviews", {"per_page": 100})
            reviews[(name, pr["number"])] = data or []

    aliases_lc = aliases

    # commits that only live on a merged PR's branch were squash/rebase-merged: mark them superseded
    for rc in cfg["repos"]:
        name = rc["name"]
        for p in api_pulls[name]:
            head_sha = (p.get("head") or {}).get("sha")
            if not p.get("merged_at") or not head_sha:
                continue
            only = pr_only_commits(paths[name], head_sha, defaults[name])
            for sha in only or ():
                c = git_data[name].get(sha)
                if c and c["branches_only"]:
                    c["superseded"] = True

    # identities
    flat = [(r, c) for r, cs in git_data.items() for c in cs.values()]
    resolved = resolve_identities(flat, sha_login, aliases, member_names)
    name_counts = defaultdict(Counter)
    for r, c in flat:
        pid = resolved[(r, c["sha"])]
        if pid:
            name_counts[pid][c["name"]] += 1
    known_logins = set(avatars) | {l for l in sha_login.values()}
    known_logins |= {noreply_login(c["email"]) for _, c in flat if noreply_login(c["email"])}
    known_logins |= set(member_ids)

    def user_pid(u):
        if not u or not u.get("login") or is_bot(u["login"]):
            return None
        lg = u["login"].lower()
        known_logins.add(lg)
        if u.get("avatar_url"):
            avatars.setdefault(lg, u["avatar_url"])
        return aliases_lc.get(lg, lg)

    pulls_out, issues_out = [], []
    for rc in cfg["repos"]:
        name = rc["name"]
        for p in api_pulls[name]:
            author = user_pid(p.get("user"))
            if not author:
                continue
            revs = []
            for rv in reviews.get((name, p["number"]), []):
                by = user_pid(rv.get("user"))
                st = rv.get("state")
                if not by or by == author or st not in ("APPROVED", "CHANGES_REQUESTED", "COMMENTED"):
                    continue
                revs.append({"by": by, "state": st, "at": rv.get("submitted_at")})
            pulls_out.append({
                "repo": name, "number": p["number"], "title": p.get("title", ""), "author": author,
                "state": p.get("state", "open"), "draft": bool(p.get("draft")),
                "created_at": p.get("created_at"), "merged_at": p.get("merged_at"),
                "closed_at": p.get("closed_at"), "url": p.get("html_url", ""), "reviews": revs,
                "head_ref": (p.get("head") or {}).get("ref", ""), "head_sha": (p.get("head") or {}).get("sha", ""),
                "closes": parse_closes(p.get("body"), name, org),
            })
        for i in api_issues[name]:
            author = user_pid(i.get("user"))
            if not author:
                continue
            blockers = parse_blocked_by(i.get("body"), name, org)
            # Dependencies endpoint: open issues only. Closed issues are done, so the plan never needs
            # their blockers, and skipping them saves one API call per closed issue. Body parsing above
            # still runs for every issue.
            if str(i.get("state", "")).lower() != "closed" and api.can_call():
                dep = api.get(f"/repos/{org}/{name}/issues/{i['number']}/dependencies/blocked_by",
                              {"per_page": 100}, quiet_codes=(404, 410))
                for b in dep if isinstance(dep, list) else []:
                    if not isinstance(b, dict) or not b.get("number"):
                        continue
                    ru = str(b.get("repository_url") or "").rstrip("/")
                    parts = ru.split("/")
                    if ru and len(parts) >= 2 and parts[-2].lower() != org.lower():
                        continue
                    blockers.append({"repo": parts[-1] if ru else name, "number": int(b["number"])})
            assignees = []
            for a in i.get("assignees") or []:
                aid = user_pid(a)
                if aid and aid not in assignees:
                    assignees.append(aid)
            issues_out.append({
                "repo": name, "number": i["number"], "title": i.get("title", ""), "author": author,
                "state": i.get("state", ""), "created_at": i.get("created_at"),
                "closed_at": i.get("closed_at"), "url": i.get("html_url", ""),
                "labels": [lb.get("name", "") for lb in i.get("labels") or [] if isinstance(lb, dict)],
                "assignees": assignees,
                "milestone": (i.get("milestone") or {}).get("title"),
                # GitHub issue type (org feature), e.g. "Task" / "Bug"; the plan page only maps tasks
                "type": ((i.get("type") or {}).get("name") if isinstance(i.get("type"), dict) else None),
                "blocked_by": _dedupe(blockers),
            })

    commits_out = []
    for r, c in flat:
        pid = resolved[(r, c["sha"])]
        if not pid:
            continue
        commits_out.append({
            "repo": r, "sha": c["sha"], "author": pid, "date": c["date"], "msg": c["msg"],
            "merge": c["merge"], "branches_only": c["branches_only"], "superseded": c["superseded"],
            "files": c["files"],
        })
    commits_out.sort(key=lambda c: datetime.fromisoformat(c["date"]).timestamp(), reverse=True)

    ids = {c["author"] for c in commits_out} | {p["author"] for p in pulls_out} | {i["author"] for i in issues_out}
    for p in pulls_out:
        ids |= {rv["by"] for rv in p["reviews"]}
    for i in issues_out:
        ids |= set(i["assignees"])
    ids |= set(member_ids)
    commit_counts = Counter(c["author"] for c in commits_out)
    people = []
    for pid in sorted(ids):
        if pid in member_ids:
            info = member_info.get(pid) or {}
            people.append({
                "id": pid, "name": member_display(pid, info, member_names), "login": pid,
                "avatar": info.get("avatar_url") or avatars.get(pid) or f"https://github.com/{pid}.png",
                "url": info.get("html_url") or f"https://github.com/{pid}", "member": True,
            })
            continue
        is_login = pid in known_logins
        nm = name_counts[pid].most_common(1)[0][0].strip() if name_counts.get(pid) else ""
        if not nm or "@" in nm or EMAIL_RE.search(nm):
            nm = pid if is_login else (f"Contributor {pid[5:]}" if pid.startswith("anon-") else pid)
        people.append({
            "id": pid, "name": nm,
            "login": pid if is_login else None,
            "avatar": (avatars.get(pid) or f"https://github.com/{pid}.png") if is_login else None,
            "url": f"https://github.com/{pid}" if is_login else None,
            "member": False,
        })
    people.sort(key=lambda x: (not x["member"], -commit_counts.get(x["id"], 0), x["name"].lower()))

    notes = list(api.notes)
    if bad_dates_total:
        notes.append(f"{bad_dates_total} commits with bad dates skipped")
    out = {
        "schema": 1,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "org": org,
        "api_ok": api.ok,
        "api_notes": notes,
        "repos": repos_out,
        "people": people,
        "commits": commits_out,
        "pulls": pulls_out,
        "issues": issues_out,
    }
    out = scrub(out)
    text = json.dumps(out, ensure_ascii=False, indent=1)
    if EMAIL_RE.search(text):
        print("ERROR: email pattern found in output; refusing to write", file=sys.stderr)
        sys.exit(1)
    outp = Path(args.out)
    outp.parent.mkdir(parents=True, exist_ok=True)
    outp.write_text(text, encoding="utf-8")
    print(f"repos={len(repos_out)} commits={len(commits_out)} people={len(people)} "
          f"pulls={len(pulls_out)} issues={len(issues_out)} api_ok={api.ok} api_calls={api.calls}")


if __name__ == "__main__":
    main()
