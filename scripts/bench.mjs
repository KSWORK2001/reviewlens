// Scores a saved review against a list of known findings, to measure a prompt change on a real pull request.
//   node scripts/bench.mjs <review.json> <labels.json>
// Each label is { id, title, file, any: [words] }. It counts as caught when an issue's file ends with `file` and
// its title, problem or fix contains one of `any` (case-insensitive). The issues that match no label are listed
// too, since a review can rightly find more than the labels do.
// shortcut: matching by file and words can miss a finding worded differently or credit a near miss; read the list.
import { readFileSync } from "node:fs";

const [reviewPath, labelsPath] = process.argv.slice(2);
if (!labelsPath) {
  console.error("Usage: node scripts/bench.mjs <review.json> <labels.json>");
  process.exit(1);
}
const r = JSON.parse(readFileSync(reviewPath, "utf8"));
const labels = JSON.parse(readFileSync(labelsPath, "utf8"));
const words = (f) => `${f.title} ${f.problem} ${f.fix}`.toLowerCase();
const hits = (label) => r.issues.filter((f) => f.file.endsWith(label.file) && label.any.some((w) => words(f).includes(w.toLowerCase())));

const used = new Set();
let caught = 0;
for (const label of labels) {
  const found = hits(label);
  found.forEach((f) => used.add(f));
  if (found.length) caught++;
  console.log(`${found.length ? "✓" : "✗"} ${label.id}. ${label.title}${found.length ? `  ← ${found.map((f) => f.title).join(" | ")}` : ""}`);
}
const extra = r.issues.filter((f) => !used.has(f));
console.log(`\nCaught ${caught} of ${labels.length}. ${r.issues.length} issues in all, ${extra.length} matching no label:`);
for (const f of extra) console.log(`  - [${f.severity}${f.scope === "left_behind" ? ", left behind" : ""}] ${f.title} · ${f.file}:${f.line ?? ""}`);
