// The repository beyond the change. ReviewLens finds the names a change removes and the functions it edits, and
// searches the rest of the repository at the head commit for them, so the reviewer, which has no tools, still sees
// the docs, copy and callers the change left behind.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { basename, extname, join } from "node:path";

const IDENT = /[A-Za-z_][A-Za-z0-9_]{3,}/g;
// Too common to mean anything alone: keywords, and everyday words in code and comments.
const COMMON = new Set(
  `this that with from have will would should could there their they them then than when what where which while
  return const function async await class import export default static public private protected void null none true
  false self super string number boolean object array value values index items item list data type types interface
  struct enum impl trait match case else elif break continue throw throws catch finally yield extends implements
  module require package using namespace println print printf console error errors result results option some
  input output options config props state event events handler callback params param args arg name names text
  title label path file files line lines count size length first last next prev before after only also into
  each every other more most less just like make made used uses using user users test tests todo note about`
    .split(/\s+/)
    .filter(Boolean)
);
// camelCase, PascalCase with a second capital, snake_case or a digit: a name, not a word.
const distinctive = (w) => /[a-z][A-Z]|[A-Z][a-z]+[A-Z]|_|\d/.test(w);
// shortcut: a name mentioned more than 25 times outside the change is treated as a word, not a leftover; raise it if real leftovers get dropped.
const LIMIT = { removed: 30, edited: 10, hits: 6, common: 25 };

// The names worth searching for: identifiers the diff removes and never adds back, the names of deleted files,
// and the functions its hunks edit (git names each hunk's function after its header).
export function namesFromDiff(files) {
  const added = new Set();
  const removed = new Map();
  const edited = new Map();
  const note = (map, word, file, weight = 1) => {
    const e = map.get(word) ?? { weight: 0, files: new Set() };
    e.weight += weight;
    e.files.add(file);
    map.set(word, e);
  };
  for (const f of files) {
    for (const line of (f.patch ?? "").split("\n")) {
      if (line.startsWith("+")) for (const w of line.match(IDENT) ?? []) added.add(w);
      else if (line.startsWith("-")) for (const w of line.match(IDENT) ?? []) note(removed, w, f.filename);
      else if (line.startsWith("@@")) {
        const context = line.replace(/^@@[^@]*@@/, "");
        const name = /\b(?:fn|function|def|func|class|struct|interface|impl)\s+([A-Za-z_]\w{3,})/.exec(context)?.[1] ?? /([A-Za-z_]\w{3,})\s*\(/.exec(context)?.[1];
        if (name) note(edited, name, f.filename);
      }
    }
    // A deleted file's name counts when it reads as an identifier; `lib++.h` or `foo[1.md` would only add noise.
    const stem = basename(f.filename, extname(f.filename));
    if (f.status === "removed" && /^[A-Za-z_]\w{3,}$/.test(stem)) note(removed, stem, f.filename, 50);
  }
  const word = (w) => COMMON.has(w.toLowerCase());
  const keep = (w, e) => !word(w) && (distinctive(w) || e.weight >= 3) && w.length >= 4;
  const gone = [...removed]
    .filter(([w, e]) => !added.has(w) && keep(w, e))
    .map(([w, e]) => ({ term: w, why: "removed", files: [...e.files], weight: e.weight + (distinctive(w) ? 100 : 0) }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, LIMIT.removed);
  // An edited function is searched for its callers unless it's already searched as removed. One whose call
  // changed in the diff (`-f(a)`, `+f(a, b)`) is still edited, and its unchanged callers matter most.
  const removedNames = new Set(gone.map((n) => n.term));
  const changed = [...edited]
    .filter(([w]) => !word(w) && !removedNames.has(w))
    .map(([w, e]) => ({ term: w, why: "edited", files: [...e.files], weight: e.weight }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, LIMIT.edited);
  return [...gone, ...changed].map(({ weight, ...n }) => n);
}

// Where each name still appears outside the excluded (changed) files, as whole words. index: false searches a plain
// folder (a snapshot) rather than a git working tree.
export function searchRepo(dir, names, { exclude = new Set(), index = true } = {}) {
  if (!names.length) return [];
  const args = ["-c", "core.quotePath=false", "grep", ...(index ? [] : ["--no-index"]), "-n", "-I", "-w", "-F", "--no-color", ...names.flatMap((n) => ["-e", n.term])];
  let out = "";
  try {
    out = execFileSync("git", args, { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    if (err.status !== 1) throw err; // 1: no matches
  }
  const found = new Map(names.map((n) => [n.term, []]));
  const words = names.map((n) => [n.term, new RegExp(`\\b${n.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`)]);
  for (const row of out.split("\n")) {
    // shortcut: a path containing ":" is misread here; git grep has no unambiguous separator with -n short of -z parsing.
    const m = /^(.+?):(\d+):(.*)$/.exec(row);
    if (!m || exclude.has(m[1])) continue;
    for (const [term, re] of words) if (re.test(m[3])) found.get(term).push({ file: m[1], line: Number(m[2]), text: m[3].trim().slice(0, 200) });
  }
  return names
    .map((n) => ({ ...n, total: found.get(n.term).length, hits: found.get(n.term).slice(0, LIMIT.hits) }))
    .filter((n) => n.total > 0 && n.total <= LIMIT.common);
}

// A pull request's head commit, unpacked once into the cache through `gh`. Its symlinks are deleted, so the search
// never reads outside the snapshot. shortcut: only the three most recently used snapshots are kept; raise it if reviews re-fetch.
export function fetchSnapshot(cacheDir, { owner, repo, headSha }) {
  const dir = join(cacheDir, `${owner}--${repo}--${headSha.slice(0, 12)}`);
  if (existsSync(dir)) {
    // Marked as just used, so another review's eviction keeps it while this one searches it.
    utimesSync(dir, new Date(), new Date());
    return dir;
  }
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  const part = `${dir}.part`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(part);
  try {
    const tarball = execFileSync("gh", ["api", `repos/${owner}/${repo}/tarball/${headSha}`], { maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
    execFileSync("tar", ["-xzf", "-", "-C", part, "--strip-components=1"], { input: tarball, stdio: ["pipe", "ignore", "pipe"] });
    execFileSync("find", [part, "-type", "l", "-delete"]);
    renameSync(part, dir);
  } catch (err) {
    rmSync(part, { recursive: true, force: true });
    throw err;
  }
  evict(cacheDir, dir);
  return dir;
}

// Best effort: keeps the three most recently used snapshots and the one just made. A folder another review removes
// meanwhile is skipped, and a failure here never undoes a snapshot that's ready.
function evict(cacheDir, keep) {
  try {
    const used = readdirSync(cacheDir)
      .filter((n) => !n.endsWith(".part") && join(cacheDir, n) !== keep)
      .flatMap((n) => {
        try {
          return [[n, statSync(join(cacheDir, n)).mtimeMs]];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b[1] - a[1]);
    for (const [n] of used.slice(2)) rmSync(join(cacheDir, n), { recursive: true, force: true });
  } catch (err) {
    console.error(`ReviewLens couldn't tidy its snapshot cache: ${err.message}`);
  }
}

// The mentions for one review: in the working tree for local changes, in a snapshot of the head for a pull request.
// Best effort: a review that can't search still reviews the change itself.
export function repoMentions(changes, cacheDir) {
  const names = namesFromDiff(changes.files);
  if (!names.length) return [];
  try {
    const exclude = new Set(changes.files.map((f) => f.filename));
    return changes.root ? searchRepo(changes.root, names, { exclude }) : searchRepo(fetchSnapshot(cacheDir, changes), names, { exclude, index: false });
  } catch (err) {
    console.error(`ReviewLens couldn't search the rest of the repository, so this review sees only the change: ${String(err.stderr || err.message).trim().slice(0, 200)}`);
    return [];
  }
}
