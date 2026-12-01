// The repository beyond the change. ReviewLens finds the names a change removes and the functions it edits, and
// searches the rest of the repository at the head commit for them, so the reviewer, which has no tools, still sees
// the docs, copy and callers the change left behind.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { basename, extname, join, sep } from "node:path";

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
  const DEFINES = /\b(?:fn|function|def|func|class|struct|interface|impl)\s+([A-Za-z_]\w{3,})/;
  for (const f of files) {
    // Only code removes or adds back a name. A changelog line naming what was removed doesn't add it back, and a
    // reworded doc line doesn't remove the names in it.
    const prose = /\.(?:md|mdx|rst|txt)$/i.test(f.filename);
    let hunk = null;
    for (const line of prose ? [] : (f.patch ?? "").split("\n")) {
      if (line.startsWith("+")) for (const w of line.match(IDENT) ?? []) added.add(w);
      else if (line.startsWith("-")) {
        for (const w of line.match(IDENT) ?? []) note(removed, w, f.filename);
        // A definition whose line changed, like `function foo(a)` becoming `function foo(a, b)`: its callers matter.
        const defined = DEFINES.exec(line)?.[1];
        if (defined) note(edited, defined, f.filename, 3);
        // The function git names after the hunk header is only the one before the hunk; it counts as edited when the
        // hunk changes lines, not when it only adds code after it.
        if (hunk) {
          note(edited, hunk, f.filename);
          hunk = null;
        }
      } else if (line.startsWith("@@")) {
        const context = line.replace(/^@@[^@]*@@/, "");
        hunk = DEFINES.exec(context)?.[1] ?? /([A-Za-z_]\w{3,})\s*\(/.exec(context)?.[1] ?? null;
      }
    }
    // A deleted file's name counts when it reads as an identifier; `lib++.h` or `foo[1.md` would only add noise. So
    // does a renamed file's old name: imports, docs and links to it are left behind. A move that keeps the name isn't.
    const named = (path) => /^[A-Za-z_]\w{3,}$/.test(basename(path, extname(path)));
    const stem = basename(f.filename, extname(f.filename));
    if (f.status === "removed" && named(f.filename)) note(removed, stem, f.filename, 50);
    const old = f.previous_filename && basename(f.previous_filename, extname(f.previous_filename));
    if (f.status === "renamed" && old && old !== stem && named(f.previous_filename)) note(removed, old, f.filename, 50);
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
    .filter(([w, e]) => !removedNames.has(w) && keep(w, e))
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
// never reads outside the snapshot. shortcut: only three snapshots are kept, the newest and the two used most recently; raise it if reviews re-fetch.
export function fetchSnapshot(cacheDir, { owner, repo, headSha }) {
  const dir = join(cacheDir, `${owner}--${repo}--${headSha.slice(0, 12)}`);
  try {
    // Marked as just used, so another review's eviction keeps it while this one searches it.
    utimesSync(dir, new Date(), new Date());
    return dir;
  } catch (err) {
    if (err.code !== "ENOENT") throw err; // not cached, or another review just evicted it: fetch it
  }
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  // Each review unpacks into its own folder, so two reviews of one pull request at once can't touch each other's.
  const part = `${dir}.part-${process.pid}`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(part);
  try {
    const tarball = execFileSync("gh", ["api", `repos/${owner}/${repo}/tarball/${headSha}`], { maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
    execFileSync("tar", ["-xzf", "-", "-C", part, "--strip-components=1"], { input: tarball, stdio: ["pipe", "ignore", "pipe"] });
    execFileSync("find", [part, "-type", "l", "-delete"]);
    try {
      renameSync(part, dir);
    } catch (err) {
      // Another review finished the same snapshot first: use theirs.
      if (!existsSync(dir)) throw err;
      rmSync(part, { recursive: true, force: true });
    }
  } catch (err) {
    rmSync(part, { recursive: true, force: true });
    throw err;
  }
  evict(cacheDir, dir);
  return dir;
}

// Best effort: keeps the snapshot just made and the two others used most recently, three in all. It also removes
// unpacking folders an hour old, left by a review that was killed partway. A folder another review removes
// meanwhile is skipped, and a failure here never undoes a snapshot that's ready.
function evict(cacheDir, keep) {
  try {
    const entries = readdirSync(cacheDir).flatMap((n) => {
      try {
        return [[n, statSync(join(cacheDir, n)).mtimeMs]];
      } catch {
        return [];
      }
    });
    // Only folders named like a snapshot (`owner--repo--<12 hex>`) or its unpacking folder: anything else under
    // DATA_DIR is the user's, and is never touched.
    const ours = entries.filter(([n]) => /^.+--.+--[0-9a-f]{12}(?:\.part(?:-\d+)?)?$/.test(n));
    const unpacking = (n) => /\.part(?:-\d+)?$/.test(n);
    for (const [n, mtime] of ours) if (unpacking(n) && Date.now() - mtime > 3_600_000) rmSync(join(cacheDir, n), { recursive: true, force: true });
    const used = ours.filter(([n]) => !unpacking(n) && join(cacheDir, n) !== keep).sort((a, b) => b[1] - a[1]);
    for (const [n] of used.slice(2)) rmSync(join(cacheDir, n), { recursive: true, force: true });
  } catch (err) {
    console.error(`ReviewLens couldn't tidy its snapshot cache: ${err.message}`);
  }
}

// The repository's own documented rules: contributing guides, agent instructions, coding standards, a glossary and
// decision records. A file the change touches is left out, so a pull request can't rewrite the rules it's judged by;
// and anything whose real path leaves the repository (a symlinked file or folder) is skipped.
const STANDARDS = ["CONTRIBUTING.md", "CODING_STANDARDS.md", "STYLEGUIDE.md", "STYLE_GUIDE.md", "CLAUDE.md", "AGENTS.md", "GLOSSARY.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md", ".github/copilot-instructions.md"];
const DECISIONS = ["docs/adr", "docs/decisions", "adr", "doc/adr"];
// Decision records keep 6,000 of the 24,000 characters for themselves, so long standards can't push them all out.
const LIMITS = { standard: 8_000, decision: 800, decisions: 20, total: 24_000, reserved: 6_000 };
export function repoStandards(dir, { exclude = new Set() } = {}) {
  const root = realpathSync(dir);
  const inside = (path) => {
    try {
      const real = realpathSync(join(dir, path));
      return real === root || real.startsWith(root + sep);
    } catch {
      return false;
    }
  };
  const read = (path, max) => {
    if (exclude.has(path) || !inside(path)) return null;
    try {
      const file = join(dir, path);
      if (!lstatSync(file).isFile()) return null;
      const text = readFileSync(file, "utf8").trim();
      return text.length > max ? `${text.slice(0, max)}\n…(cut short)` : text;
    } catch {
      return null;
    }
  };
  const decisions = DECISIONS.flatMap((d) => {
    if (!inside(d)) return [];
    try {
      // Newest first, by number (adr-10 after adr-9): a later record may replace an older one, so it's the one to keep.
      return readdirSync(join(dir, d))
        .filter((n) => n.endsWith(".md") && !/^(?:readme|index)\.md$|template/i.test(n))
        .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
        .map((n) => `${d}/${n}`);
    } catch {
      return [];
    }
  }).slice(0, LIMITS.decisions);
  const skipped = [];
  let room = LIMITS.total - LIMITS.reserved;
  const take = (paths, max) =>
    paths.flatMap((file) => {
      const text = read(file, max);
      if (!text) return [];
      if (text.length > room) {
        skipped.push(file);
        return [];
      }
      room -= text.length;
      return [{ file, text }];
    });
  const standards = take(STANDARDS, LIMITS.standard);
  room += LIMITS.reserved;
  const found = [...standards, ...take(decisions, LIMITS.decision)];
  if (skipped.length) console.error(`ReviewLens left out ${skipped.join(", ")} from the repository's standards: they didn't fit.`);
  return found;
}

// What the review needs from beyond the change: where the rest of the repository still mentions what it removed or
// edited, and the repository's documented standards. From the working tree for local changes, from a snapshot of the
// head for a pull request. Best effort: a review that can't get these still reviews the change itself.
export function repoContext(changes, cacheDir) {
  const names = namesFromDiff(changes.files);
  const why = (err) => String(err.stderr || err.message).trim().slice(0, 200);
  let dir;
  try {
    dir = changes.root ?? fetchSnapshot(cacheDir, changes);
  } catch (err) {
    console.error(`ReviewLens couldn't read the rest of the repository, so this review sees only the change: ${why(err)}`);
    return { mentions: [], standards: [] };
  }
  const exclude = new Set(changes.files.map((f) => f.filename));
  // A failed search costs only the mentions: the standards are plain files, read either way.
  let mentions = [];
  try {
    mentions = searchRepo(dir, names, { exclude, index: Boolean(changes.root) });
  } catch (err) {
    console.error(`ReviewLens couldn't search the rest of the repository for leftovers: ${why(err)}`);
  }
  try {
    return { mentions, standards: repoStandards(dir, { exclude }) };
  } catch (err) {
    console.error(`ReviewLens couldn't read the repository's standards: ${why(err)}`);
    return { mentions, standards: [] };
  }
}
