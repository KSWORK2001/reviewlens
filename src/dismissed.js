// The issues you dismissed, per repository, with why, so later reviews of that repository leave out points like them.
// Kept like loose ends (notes.js), one file each in dismissed/. Dismissing also marks the issue on its review's page.
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { addRecord, loadRecords, removeRecords } from "./notes.js";
import { dashboardFiles, numbered } from "./render.js";

export const REASONS = { not_real: "Not a real problem", not_worth: "Not worth it here", not_here: "We don't do this in this repo" };
const KIND = "dismissed";

export const loadDismissed = async (dir, repo) => (await loadRecords(dir, KIND)).filter((d) => !repo || d.repo === repo);

// Writes the review back, and its pages with it, so the page shows what was dismissed. act: the page server's address.
async function save(dir, id, r, act) {
  const tmp = join(dir, `${id}.json.${process.pid}`);
  await writeFile(tmp, JSON.stringify(r));
  await rename(tmp, join(dir, `${id}.json`));
  for (const [name, html] of Object.entries(dashboardFiles(r, { act, id }))) await writeFile(join(dir, id, name), html);
}

// The issue numbered n on the review's page, as it's stored in the review.
function issueAt(r, n) {
  const f = numbered(r).find((x) => x.n === n);
  if (!f) throw new Error(`That review has no issue ${n}.`);
  return r.issues.find((x) => x.title === f.title && x.file === f.file && x.line === f.line && x.severity === f.severity);
}

// Dismisses issue n of review id (r, as saved) for this reason; returns the saved dismissal.
export async function dismissIssue(dir, { id, r, n, reason, act }) {
  if (!Object.hasOwn(REASONS, reason)) throw new Error(`Say why: ${Object.keys(REASONS).join(", ")}.`);
  const f = issueAt(r, n);
  if (f.dismissed) throw new Error(`Issue ${n} is already dismissed.`);
  const d = await addRecord(dir, KIND, {
    repo: `${r.owner}/${r.repo}`, review: id, n, reason, severity: f.severity, kind: f.kind, category: f.category, title: f.title, file: f.file, problem: f.problem, createdAt: new Date().toISOString(),
  });
  f.dismissed = { id: d.id, reason };
  await save(dir, id, r, act);
  return d;
}

// Forgets dismissals by ID, and unmarks their issues on review pages that still exist; returns what was forgotten.
// load(id): the saved review, or null.
export async function forgetDismissed(dir, ids, { load, act }) {
  const gone = await removeRecords(dir, KIND, ids, { usage: "Give the dismissals' IDs, like: dismissed forget 2", one: "dismissal" });
  for (const d of gone) {
    const r = await load(d.review);
    const f = r?.issues.find((x) => x.dismissed?.id === d.id);
    if (!f) continue; // the review was deleted, or reviewed again since
    delete f.dismissed;
    await save(dir, d.review, r, act);
  }
  return gone;
}
