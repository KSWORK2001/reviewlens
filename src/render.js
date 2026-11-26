import { CATEGORIES } from "./review.js";

const RECOMMENDATION = { approve: "✅ Approve", comment: "💬 Comment", request_changes: "🛑 Request changes" };
const SEVERITY = { high: "🔴 High", medium: "🟠 Medium", low: "🟡 Low" };
const dot = (score) => (score >= 8 ? "🟢" : score >= 5 ? "🟡" : "🔴");
const short = (sha) => sha.slice(0, 7);
const firstLine = (s) => s.split("\n")[0];
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const fmt = (n) => (n == null ? "–" : n.toFixed(1));
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fileUrl = (r, f) =>
  `https://github.com/${r.owner}/${r.repo}/blob/${r.headSha}/${f.file.split("/").map(encodeURIComponent).join("/")}${f.line ? `#L${f.line}` : ""}`;
const where = (f) => (f.line ? `${f.file}:${f.line}` : f.file);

// Markdown posted as the PR review body.
export function buildComment(r, dashboardUrl) {
  const out = [
    `## 🔍 ReviewLens · ${fmt(r.overall)}/10 · Recommendation: ${RECOMMENDATION[r.recommendation] ?? r.recommendation}`,
    "",
    r.summary,
    "",
    "| Area | Score | Why |",
    "| :-- | :-: | :-- |",
    ...r.scores.map((s) => `| ${CATEGORIES[s.category] ?? s.category} | ${dot(s.score)}\u00a0${s.score}/10 | ${cell(s.reason)} |`),
    "",
    `### ⚠️ Things to look at (${r.findings.length})`,
    "",
  ];
  if (!r.findings.length) out.push("Nothing worth flagging. 🎉", "");
  r.findings.forEach((f, i) => {
    out.push(
      `**${i + 1}. ${SEVERITY[f.severity] ?? f.severity} · ${CATEGORIES[f.category] ?? f.category}: ${f.title}**  `,
      `📄 [\`${where(f)}\`](${fileUrl(r, f)})`,
      "",
      f.explanation,
      "",
      `> 💡 **Suggested fix:** ${f.suggestion.replace(/\n/g, "\n> ")}`,
      ""
    );
  });
  if (r.strengths.length) out.push("### ✅ What's good", "", ...r.strengths.map((s) => `- ${s}`), "");
  out.push(
    `### 🧾 Commits (${r.commits.length})`,
    "",
    "| Commit | What changed | Size |",
    "| :-- | :-- | --: |",
    ...r.commits.map(
      (c) => `| [\`${short(c.sha)}\`](${dashboardUrl}/c/${c.sha}) | ${cell(c.summary || firstLine(c.message))} | +${c.additions} −${c.deletions} |`
    ),
    ""
  );
  if (r.omitted.length) out.push(`> ⚠️ Too large to send for review, so not checked: ${r.omitted.map((f) => `\`${f}\``).join(", ")}`, "");
  out.push(`**[📊 Open the interactive dashboard](${dashboardUrl})** to browse every commit and changed line.`);
  return out.join("\n");
}

// Turns a GitHub unified-diff patch into rows with old/new line numbers.
export function parsePatch(patch) {
  const rows = [];
  let oldNo = 0;
  let newNo = 0;
  for (const line of patch.split("\n")) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      rows.push({ type: "hunk", text: line });
    } else if (line.startsWith("+")) rows.push({ type: "add", old: null, new: newNo++, text: line.slice(1) });
    else if (line.startsWith("-")) rows.push({ type: "del", old: oldNo++, new: null, text: line.slice(1) });
    else if (line.startsWith(" ")) rows.push({ type: "ctx", old: oldNo++, new: newNo++, text: line.slice(1) });
    else if (line.startsWith("\\")) rows.push({ type: "hunk", text: line }); // "\ No newline at end of file"
  }
  return rows;
}

const CSS = `
:root{--bg:#fff;--fg:#1f2328;--muted:#656d76;--line:#d0d7de;--card:#f6f8fa;--add:#e6ffec;--del:#ffebe9;--hunk:#ddf4ff;--accent:#0969da;--note:#fff8c5}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#8d96a0;--line:#30363d;--card:#161b22;--add:#12261e;--del:#25171c;--hunk:#121d2f;--accent:#4493f8;--note:#2e2a1a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:32px 20px 64px}a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
h1{font-size:24px;margin:4px 0}h2{font-size:18px;margin:32px 0 12px}.muted{color:var(--muted)}.crumb{font-size:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:12px 0}
.hero{display:grid;grid-template-columns:180px 1fr;gap:24px;align-items:center}.big{font-size:56px;font-weight:700;line-height:1}
.pill{display:inline-block;padding:2px 10px;border-radius:99px;border:1px solid var(--line);font-size:13px;margin-top:8px}
.bar{display:grid;grid-template-columns:150px 1fr 48px;gap:10px;align-items:center;margin:6px 0;font-size:14px}
.track{height:8px;border-radius:4px;background:var(--line);overflow:hidden}.fill{height:100%}.reason{grid-column:2/4;margin:-4px 0 6px;font-size:13px}
.g{background:#1a7f37}.y{background:#bf8700}.r{background:#cf222e}
table{border-collapse:collapse;width:100%}.list td{padding:10px 8px;border-top:1px solid var(--line);vertical-align:top;white-space:nowrap}.list td.grow{white-space:normal;width:100%}.list tr:hover{background:var(--card)}
.add-n{color:#1a7f37}.del-n{color:#cf222e}code,.diff{font:12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
details.file{border:1px solid var(--line);border-radius:8px;margin:12px 0;overflow:hidden}details.file>summary{padding:8px 12px;background:var(--card);cursor:pointer;font-weight:600}
.diff td{padding:0 8px;white-space:pre-wrap;word-break:break-all}.diff .ln{width:1%;min-width:44px;text-align:right;color:var(--muted);user-select:none}
.diff tr.add{background:var(--add)}.diff tr.del{background:var(--del)}.diff tr.hunk{background:var(--hunk);color:var(--muted)}
.diff tr.note td{background:var(--note);font:14px/1.5 -apple-system,sans-serif;white-space:normal;padding:10px 14px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.finding h3{font-size:15px;margin:0 0 4px}.finding p{margin:6px 0}
@media (max-width:700px){.hero{grid-template-columns:1fr}.bar{grid-template-columns:110px 1fr 40px}}`;

const page = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
const color = (score) => (score >= 8 ? "g" : score >= 5 ? "y" : "r");
const stats = (a, d) => `<span class="add-n">+${a}</span> <span class="del-n">−${d}</span>`;
const header = (r) =>
  `<div class="crumb muted"><a href="${esc(r.url)}">${esc(r.owner)}/${esc(r.repo)} #${r.number}</a> · ${esc(r.author)} wants to merge <code>${esc(r.head)}</code> into <code>${esc(r.base)}</code></div>`;

const findingHtml = (r, f) => `<div class="finding"><h3>${SEVERITY[f.severity] ?? esc(f.severity)} · ${esc(CATEGORIES[f.category] ?? f.category)}: ${esc(f.title)}</h3>
<a href="${esc(fileUrl(r, f))}"><code>${esc(where(f))}</code></a><p>${esc(f.explanation)}</p><p>💡 <b>Suggested fix:</b> ${esc(f.suggestion)}</p></div>`;

export function renderOverview(r, base) {
  const bars = r.scores
    .map(
      (s) => `<div class="bar"><b>${esc(CATEGORIES[s.category] ?? s.category)}</b><div class="track"><div class="fill ${color(s.score)}" style="width:${s.score * 10}%"></div></div><span>${s.score}/10</span>
<div class="reason muted">${esc(s.reason)}</div></div>`
    )
    .join("");
  const commits = r.commits
    .map(
      (c) => `<tr><td><a href="${base}/c/${c.sha}"><code>${short(c.sha)}</code></a></td>
<td class="grow"><a href="${base}/c/${c.sha}"><b>${esc(firstLine(c.message))}</b></a><div class="muted">${esc(c.summary)}</div></td>
<td class="muted">${esc(c.author)}</td><td>${plural(c.files.length, "file")}</td><td>${stats(c.additions, c.deletions)}</td></tr>`
    )
    .join("");
  return page(
    `Review: ${r.title}`,
    `${header(r)}<h1>${esc(r.title)}</h1>
<div class="card hero"><div><div class="big">${fmt(r.overall)}</div><div class="muted">overall / 10</div><div class="pill">${esc(RECOMMENDATION[r.recommendation] ?? r.recommendation)}</div></div><div>${bars}</div></div>
<div class="card">${esc(r.summary)}</div>
<h2>Commits (${r.commits.length}) · ${plural(r.files.length, "file")} · ${stats(r.additions, r.deletions)}</h2>
<table class="list"><tr><td>🗂️</td><td class="grow" colspan="4"><a href="${base}/c/all"><b>All changes combined</b></a><div class="muted">Every file in the PR, with review notes shown on the lines they refer to.</div></td></tr>${commits}</table>
<h2>Things to look at (${r.findings.length})</h2>
${r.findings.map((f) => `<div class="card">${findingHtml(r, f)}</div>`).join("") || `<p class="muted">Nothing worth flagging.</p>`}
${r.strengths.length ? `<h2>What's good</h2><ul>${r.strengths.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
${r.omitted.length ? `<p class="muted">⚠️ Too large to send for review, so not checked: ${r.omitted.map(esc).join(", ")}</p>` : ""}
<p class="muted">Reviewed ${esc(new Date(r.createdAt).toUTCString())}</p>`
  );
}

function renderFile(r, f, i, findings) {
  const placed = new Set();
  let rows = "";
  for (const row of f.patch ? parsePatch(f.patch) : []) {
    const sign = { add: "+", del: "-", ctx: " " }[row.type] ?? "";
    rows +=
      row.type === "hunk"
        ? `<tr class="hunk"><td class="ln"></td><td class="ln"></td><td>${esc(row.text)}</td></tr>`
        : `<tr class="${row.type}"><td class="ln">${row.old ?? ""}</td><td class="ln">${row.new ?? ""}</td><td>${sign}${esc(row.text)}</td></tr>`;
    for (const x of findings) {
      if (row.new != null && x.line === row.new && !placed.has(x)) {
        placed.add(x);
        rows += `<tr class="note"><td colspan="3">${findingHtml(r, x)}</td></tr>`;
      }
    }
  }
  const loose = findings.filter((x) => !placed.has(x)).map((x) => `<tr class="note"><td colspan="3">${findingHtml(r, x)}</td></tr>`);
  const empty = f.patch ? "" : `<tr class="hunk"><td colspan="3">No text diff (binary file, rename, or too large for GitHub to show).</td></tr>`;
  return `<details class="file" id="file-${i}" open><summary>${esc(f.filename)} <span class="muted">(${esc(f.status)})</span> ${stats(f.additions, f.deletions)}</summary>
<table class="diff">${loose.join("")}${empty}${rows}</table></details>`;
}

// One commit's changes, or every change in the PR when sha is "all".
export function renderCommit(r, base, sha) {
  const all = sha === "all";
  const c = all ? null : r.commits.find((x) => x.sha === sha);
  if (!all && !c) return null;
  const files = all ? r.files : c.files;
  // Finding line numbers refer to the PR's final version, so they only line up in the combined view.
  const notesFor = (f) => (all ? r.findings.filter((x) => x.file === f.filename) : []);
  const [subject, ...rest] = all ? ["All changes combined"] : c.message.split("\n");
  const intro = all
    ? `<div class="card">${esc(r.summary)}</div>`
    : `<div class="muted">${esc(c.author)} · <code>${short(c.sha)}</code>${c.date ? ` · ${esc(new Date(c.date).toUTCString())}` : ""} · ${stats(c.additions, c.deletions)}</div>
${rest.join("\n").trim() ? `<pre class="card">${esc(rest.join("\n").trim())}</pre>` : ""}${c.summary ? `<div class="card">🤖 ${esc(c.summary)}</div>` : ""}`;
  return page(
    `${subject} · ${r.title}`,
    `${header(r)}<p class="crumb"><a href="${base}">← Back to review</a></p><h1>${esc(subject)}</h1>${intro}
<h2>${plural(files.length, "file")} changed</h2>
<table class="list">${files.map((f, i) => `<tr><td class="grow"><a href="#file-${i}">${esc(f.filename)}</a></td><td style="text-align:right">${stats(f.additions, f.deletions)}</td></tr>`).join("")}</table>
${files.map((f, i) => renderFile(r, f, i, notesFor(f))).join("")}`
  );
}
