// The packages a change adds or upgrades, checked against their registries before anyone installs them: a package
// that doesn't exist (AI tools invent names, and anyone can publish one later), a name a letter off a popular one, a
// brand-new or deprecated package, known vulnerabilities in the version asked for, and a license that may not fit.
// shortcut: npm (package.json) and PyPI (requirements*.txt) only; pyproject.toml and other ecosystems go unchecked.
import { parsePatch } from "./render.js";

const NPM_KEYS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const DAY = 86_400_000;
const NEW_DAYS = 30;
// shortcut: at most this many packages a review are checked, so a big dependency bump stays quick; raise it if needed.
const MAX = 20;
const COPYLEFT = /\b(A?GPL|SSPL|EUPL)\b/i;
const NOT_REGISTRY = /^(file:|link:|workspace:|portal:|git(\+|:|hub:)|https?:|[./~])/;
const npmUrl = (name) => `https://registry.npmjs.org/${name.replace("/", "%2F")}`;
const norm = (name) => name.toLowerCase().replace(/[-_.]+/g, "");

// Every package line a change adds to a package.json or requirements*.txt, as
// { ecosystem, name, spec, change: "added" | "upgraded", from, file, line }.
export function dependencyChanges(files, contents) {
  const out = [];
  for (const f of files) {
    if (!f.patch) continue;
    const base = f.filename.split("/").pop();
    const rows = parsePatch(f.patch);
    if (base === "package.json") out.push(...npmChanges(f, rows, contents[f.filename]));
    else if (/^requirements.*\.txt$/.test(base)) out.push(...pipChanges(f, rows));
  }
  return out;
}

function npmChanges(f, rows, text) {
  let head;
  try {
    head = JSON.parse(text);
  } catch {
    return []; // no readable new version, so nothing to tell dependencies from scripts by
  }
  const declared = new Map(NPM_KEYS.flatMap((k) => Object.entries(head?.[k] ?? {})));
  const entry = (line) => /^\s*"((?:@[^"/]+\/)?[^"]+)"\s*:\s*"([^"]*)"/.exec(line);
  const removed = new Map(rows.filter((r) => r.type === "del").map((r) => entry(r.text)).filter(Boolean).map((m) => [m[1], m[2]]));
  const out = [];
  for (const r of rows) {
    const m = r.type === "add" && entry(r.text);
    // A dependency is a name with this very spec in one of the dependency lists; anything else ("build": "vite") isn't.
    if (!m || declared.get(m[1]) !== m[2] || NOT_REGISTRY.test(m[2])) continue;
    if (removed.get(m[1]) === m[2]) continue; // only moved
    const alias = /^npm:((?:@[^/@]+\/)?[^@]+)@?(.*)$/.exec(m[2]);
    out.push({ ecosystem: "npm", name: alias ? alias[1] : m[1], spec: alias ? alias[2] : m[2], change: removed.has(m[1]) ? "upgraded" : "added", from: removed.get(m[1]) ?? null, file: f.filename, line: r.new });
  }
  return out;
}

function pipChanges(f, rows) {
  // name[extras] spec; options (-r, -e), URLs and direct references (name @ url) aren't registry packages.
  const entry = (line) => {
    const t = line.replace(/\s+#.*$/, "").trim();
    if (!t || t.startsWith("-") || t.startsWith("#") || t.includes("://") || / @ /.test(t)) return null;
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*([^;]*)/.exec(t);
    return m && { name: m[1].toLowerCase().replace(/[-_.]+/g, "-"), spec: m[2].trim() };
  };
  const removed = new Map(rows.filter((r) => r.type === "del").map((r) => entry(r.text)).filter(Boolean).map((e) => [e.name, e.spec]));
  return rows
    .filter((r) => r.type === "add")
    .map((r) => ({ r, e: entry(r.text) }))
    .filter(({ e }) => e && removed.get(e.name) !== e.spec)
    .map(({ r, e }) => ({ ecosystem: "PyPI", name: e.name, spec: e.spec, change: removed.has(e.name) ? "upgraded" : "added", from: removed.get(e.name) ?? null, file: f.filename, line: r.new }));
}

// The lowest version a spec allows ("^1.2.3", ">=2.1,<3", "==4.0"), for asking about vulnerabilities; null for "*" or a tag.
export const lowestVersion = (spec) => /\d+(?:\.\d+)*(?:[-+.][0-9A-Za-z.-]+)?/.exec(spec)?.[0] ?? null;

function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

// get: fetch, or a stand-in. Answers parsed JSON, null for a 404, and throws on anything else.
const getter = (get) => async (url, init) => {
  const res = await get(url, { ...init, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
};

const weekly = async (json, name) => (await json(`https://api.npmjs.org/downloads/point/last-week/${name}`).catch(() => null))?.downloads ?? null;

// The names a slip of the keyboard turns a real name into, undone: two letters swapped, one dropped or doubled, a
// separator added or left out.
function typos(name) {
  const out = new Set();
  for (let i = 0; i < name.length; i++) {
    out.add(name.slice(0, i) + name.slice(i + 1));
    if (i < name.length - 1) out.add(name.slice(0, i) + name[i + 1] + name[i] + name.slice(i + 2));
    if (/[a-z0-9]/.test(name[i])) for (const sep of ["-", "."]) out.add(name.slice(0, i + 1) + sep + name.slice(i + 1));
  }
  out.delete(name);
  return [...out].filter((v) => /^[a-z0-9][a-z0-9._-]*$/.test(v) && !/[-.]{2}|[-.]$/.test(v));
}

// A popular npm package whose name this one is a typo of, and much more used: what a typo-squat imitates.
// shortcut: unscoped names only, since npm's bulk downloads count takes no scoped ones.
async function lookalike(json, name, mine) {
  if (name.startsWith("@")) return null;
  const candidates = typos(name).slice(0, 128);
  const counts = candidates.length ? await json(`https://api.npmjs.org/downloads/point/last-week/${candidates.join(",")}`).catch(() => null) : null;
  const best = Object.entries(counts ?? {}).map(([n, c]) => [n, c?.downloads ?? 0]).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 10_000 && best[1] >= 100 * (mine ?? 0) ? { name: best[0], weekly: best[1] } : null;
}

// The version a spec installs today: the newest stable one it allows, for the simple specs (exact, ^, ~, >=, ==, ~=);
// otherwise the lowest it names.
const parts = (v) => v.split(/[.+-]/).slice(0, 3).map(Number);
const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
export function installedVersion(spec, versions) {
  const low = lowestVersion(spec);
  if (!low) return null;
  const stable = versions.filter((v) => /^\d+(\.\d+)*$/.test(v));
  const [M, m] = parts(low);
  const allows = /^\^/.test(spec) ? (v) => parts(v)[0] === M && (M > 0 || parts(v)[1] === m)
    : /^(~(?!=)|~=)/.test(spec) ? (v) => parts(v)[0] === M && (/^~=/.test(spec) && low.split(".").length === 2 ? true : parts(v)[1] === m)
    : /^>=\s*[\d.]+$/.test(spec.trim()) ? () => true
    : null;
  if (!allows) return low;
  return stable.filter((v) => allows(v) && !newer(low, v)).reduce((a, v) => (newer(v, a) ? v : a), low);
}

const SEVERITY_OF = { CRITICAL: "critical", HIGH: "critical", MODERATE: "important", MEDIUM: "important", LOW: "minor" };
const RANK = { critical: 0, important: 1, minor: 2 };

// What one package's registry and OSV say about it.
async function lookUp(dep, json, now) {
  const facts = { exists: true, ageDays: null, weekly: null, license: null, deprecated: null, similar: null, version: null, vulns: [] };
  if (dep.ecosystem === "npm") {
    const doc = await json(npmUrl(dep.name));
    if (!doc) {
      facts.exists = false;
      facts.similar = (await lookalike(json, dep.name, 0))?.name ?? null;
      return facts;
    }
    const latest = doc["dist-tags"]?.latest;
    const created = Date.parse(doc.time?.created ?? "");
    facts.ageDays = Number.isNaN(created) ? null : Math.floor((now - created) / DAY);
    facts.license = typeof doc.license === "string" ? doc.license : (doc.versions?.[latest]?.license ?? doc.license?.type ?? null);
    facts.deprecated = doc.versions?.[latest]?.deprecated ?? null;
    facts.weekly = await weekly(json, dep.name);
    if (dep.change === "added") facts.similar = (await lookalike(json, dep.name, facts.weekly))?.name ?? null;
    facts.version = installedVersion(dep.spec, Object.keys(doc.versions ?? {}));
  } else {
    const doc = await json(`https://pypi.org/pypi/${dep.name}/json`);
    if (!doc) return { ...facts, exists: false };
    const first = Math.min(...Object.values(doc.releases ?? {}).flat().map((u) => Date.parse(u.upload_time_iso_8601 ?? "")).filter((t) => !Number.isNaN(t)));
    facts.ageDays = Number.isFinite(first) ? Math.floor((now - first) / DAY) : null;
    facts.version = installedVersion(dep.spec, Object.keys(doc.releases ?? {}));
    facts.license = doc.info?.license_expression || (doc.info?.license && doc.info.license.length < 60 ? doc.info.license : null) || (doc.info?.classifiers ?? []).find((c) => c.startsWith("License ::"))?.split(" :: ").pop() || null;
  }
  if (facts.version) {
    const osv = await json("https://api.osv.dev/v1/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ package: { name: dep.name, ecosystem: dep.ecosystem }, version: facts.version }) });
    facts.vulns = (osv?.vulns ?? []).filter((v) => !v.withdrawn).map((v) => ({
      id: v.id,
      summary: v.summary ?? "",
      severity: SEVERITY_OF[String(v.database_specific?.severity ?? "").toUpperCase()] ?? "important",
      // OSV's malicious-packages feed (MAL-…) and GitHub's malware advisories (CWE-506, embedded malicious code).
      isMalware: v.id.startsWith("MAL-") || (v.database_specific?.cwe_ids ?? []).includes("CWE-506"),
    }));
  }
  return facts;
}

const n = (x) => x.toLocaleString("en-US");
const plural = (k, word) => `${k} ${word}${k === 1 ? "" : "s"}`;

// What a package's facts mean for the review: issues shaped like the reviewer's, each with the check that found it.
function issuesFor(dep, f, { projectLicense }) {
  const reg = dep.ecosystem === "npm" ? "npm" : "PyPI";
  const at = { scope: "in_diff", category: "security", effort: "quick_win", kind: "risk", lines_saved: null, file: dep.file, start_line: null, line: dep.line, replacement: "" };
  const out = [];
  if (!f.exists) {
    out.push({ ...at, severity: "critical", title: `\`${dep.name}\` isn't a package on ${reg}`, problem: `${dep.file} adds \`${dep.name}\`, but ${reg} has no package by that name, so installing it fails${f.similar ? `; it may mean \`${f.similar}\`` : ""}.`, impact: "AI tools invent package names, and anyone can publish one later with code of their choosing.", fix: f.similar ? `Use \`${f.similar}\` if that's what was meant, or remove it.` : "Remove it, or name the package that was meant.", evidence: `${reg} has no \`${dep.name}\`.` });
    return out;
  }
  const malware = f.vulns.filter((v) => v.isMalware);
  if (malware.length) {
    out.push({ ...at, severity: "critical", title: `\`${dep.name}\` is known malware`, problem: `OSV lists \`${dep.name}\` as malicious (${malware.map((v) => v.id).slice(0, 2).join(", ")})${f.similar ? `; it imitates \`${f.similar}\`` : ""}.`, impact: "Installing it can run an attacker's code on every machine that installs it.", fix: f.similar ? `Remove it; use \`${f.similar}\` if that's what was meant.` : "Remove it, and check machines that already installed it.", evidence: `OSV's advisories for ${dep.name}.` });
    return out;
  }
  if (f.similar) out.push({ ...at, severity: "important", title: `\`${dep.name}\` is a letter off popular \`${f.similar}\``, problem: `\`${dep.name}\` has ${f.weekly == null ? "few" : n(f.weekly)} downloads a week, while \`${f.similar}\` is far more used. A near-identical name is how typo-squatted packages get installed.`, impact: "A typo-squatted package can run any code when it's installed.", fix: `Make sure \`${dep.name}\` is the one meant, not \`${f.similar}\`.`, evidence: "Weekly downloads of both, from npm." });
  if (f.ageDays != null && f.ageDays < NEW_DAYS) out.push({ ...at, severity: "important", title: `\`${dep.name}\` was first published ${plural(f.ageDays, "day")} ago`, problem: `\`${dep.name}\` first appeared on ${reg} ${plural(f.ageDays, "day")} ago${f.weekly != null ? ` and has ${n(f.weekly)} downloads a week` : ""}, too new to have a track record.`, impact: "Brand-new packages are how malicious code and abandoned experiments get in.", fix: "Check who publishes it and what it runs before depending on it, or use an established package.", evidence: `First publish date on ${reg}.` });
  if (f.deprecated) out.push({ ...at, severity: "important", title: `\`${dep.name}\` is deprecated`, problem: `npm marks \`${dep.name}\` deprecated: "${String(f.deprecated).slice(0, 140)}".`, impact: "It won't get fixes, security fixes included.", fix: "Use what the deprecation message suggests, or another maintained package.", evidence: "The latest version's deprecation notice on npm." });
  if (f.vulns.length) {
    const worst = f.vulns.map((v) => v.severity).sort((a, b) => RANK[a] - RANK[b])[0];
    const version = f.version;
    out.push({ ...at, severity: worst, title: `\`${dep.name}\` ${version} has ${f.vulns.length === 1 ? "a known vulnerability" : `${f.vulns.length} known vulnerabilities`}`, problem: `OSV lists ${f.vulns.slice(0, 3).map((v) => v.id).join(", ")}${f.vulns.length > 3 ? ` and ${f.vulns.length - 3} more` : ""} for \`${dep.name}\` ${version}${f.vulns[0].summary ? `: ${f.vulns[0].summary.slice(0, 120)}` : ""}.`, impact: "Known holes are the first ones attackers try.", fix: "Require a version that fixes them (each advisory lists one), or use another package.", evidence: `OSV's advisories for ${dep.name} ${version}, the version \`${dep.spec}\` installs today.` });
  }
  const copyleft = f.license && COPYLEFT.test(f.license) && !COPYLEFT.test(projectLicense ?? "");
  if (dep.change === "added" && (copyleft || !f.license)) out.push({ ...at, severity: "minor", category: "maintainability", title: f.license ? `\`${dep.name}\` is ${f.license}-licensed` : `\`${dep.name}\` has no license`, problem: f.license ? `${f.license} can require you to share your own code under the same license, depending on how this project ships.` : `\`${dep.name}\` names no license on ${reg}, so you may have no right to use it.`, impact: "A license problem is expensive to undo after release.", fix: "Check the license fits how this project is shipped.", evidence: `The license ${reg} lists for it.` });
  return out;
}

// The packages a change adds or upgrades, looked up and judged: { packages, issues }. get: fetch, or a stand-in.
export async function checkDependencies(change, { get = fetch, now = Date.now() } = {}) {
  const deps = dependencyChanges(change.files, change.contents ?? {}).slice(0, MAX);
  const json = getter(get);
  const projectLicense = (() => {
    try {
      return JSON.parse(change.contents?.["package.json"] ?? "{}").license ?? null;
    } catch {
      return null;
    }
  })();
  const packages = [];
  const issues = [];
  for (const dep of deps) {
    try {
      const facts = await lookUp(dep, json, now);
      const found = issuesFor(dep, facts, { projectLicense });
      packages.push({ ...dep, ...facts, checked: true, flagged: found.length > 0 });
      issues.push(...found);
    } catch (err) {
      // Offline, or the registry is down: say it wasn't checked rather than guess.
      packages.push({ ...dep, checked: false, error: String(err.message).slice(0, 120) });
    }
  }
  return { packages, issues };
}
