// The page server behind the buttons on review pages. It serves the pages, and on a click shows exactly what will
// happen; only when the user confirms does it act on GitHub. It listens on 127.0.0.1 only and answers only to that
// name (so a site can't reach it by pointing its own domain there), and every URL starts with a secret key kept in
// ~/.reviewlens, so other sites and other users on this computer can't use it.
import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { text as readBody } from "node:stream/consumers";
import { checkReview, mergePullRequest, openFollowUpIssue, postReview, setStatus } from "./actions.js";
import { dismissIssue, forgetDismissed, REASONS } from "./dismissed.js";
import { addNote } from "./notes.js";
import { actionPage, esc, EVENT_LABEL, followUpIssue, githubReview, METHOD_LABEL, STATUS_LABEL } from "./render.js";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
// The index, or a page of one review: /<review id>/<page>.html.
const PAGE = /^(?:\/(?:index\.html)?)?$|^\/([0-9a-f-]{36})\/([\w-]+\.html)$/;
const same = (a, b) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

const pre = (s) => `<pre class="preview">${esc(s)}</pre>`;
const hint = (s) => `<p>${s}</p>`;
const MOVED = hint("GitHub refuses this if the pull request has new commits since this review.");
const DONE = { close: "Closed", reopen: "Reopened", ready: "Marked ready for review:", draft: "Converted to a draft:" };
const picksOf = (form) => form.getAll("issues").map(Number);
const asksOf = (form) => form.getAll("asks").map(Number);
const looseEnd = (r, url, picks) => `Follow-ups from #${r.number} (${r.title}) are in ${url}: issues ${picks.join(", ")} of its ReviewLens review`;

// Where the answers to a review's questions wait for `answers <review ID>`, which hands them to Claude.
export const answersFile = (dir, id) => join(dir, `${id}.answers.json`);

// The answers typed on the page, one textarea per question in order; each send replaces the last.
async function saveAnswers(dir, id, r, typed) {
  const answers = r.questions.flatMap((q, i) => (typed[i]?.trim() ? [{ n: i + 1, question: q.question, file: q.file, line: q.line, answer: typed[i].trim() }] : []));
  if (!answers.length) throw new Error("Write an answer first.");
  const file = answersFile(dir, id);
  const tmp = `${file}.${randomUUID()}`;
  await writeFile(tmp, JSON.stringify(answers), { mode: 0o600 });
  await rename(tmp, file); // whole, so a waiting `answers --wait` never reads half of it
}

// What the action will do, shown before anything is sent. It checks what the action itself checks, so a mistake
// shows up here and not after confirming.
function preview(r, form) {
  const pr = `#${r.number}`;
  const picks = picksOf(form);
  switch (form.get("do")) {
    case "review": {
      const action = form.get("event") ?? "";
      if (!Object.hasOwn(EVENT_LABEL, action)) throw new Error("Pick comment, approve or request changes.");
      const asks = asksOf(form);
      // The questions' form has no review text, so the only thing it can be missing is a question.
      if (!form.has("body") && !asks.length) throw new Error("Tick at least one question to ask.");
      checkReview({ action, body: form.get("body") ?? "", asks });
      const { body, comments } = githubReview(r, { picks, asks, body: form.get("body") ?? "" });
      const where = (c) => `${c.path}:${c.start_line ? `${c.start_line}-` : ""}${c.line}`;
      return {
        title: `${EVENT_LABEL[action]}: ${pr}`,
        body: `<h2>Review text</h2>${body ? pre(body) : hint("None.")}${
          comments.length ? `<h2>Line comments</h2>${comments.map((c) => `<h3 class="mono">${esc(where(c))}</h3>${pre(c.body)}`).join("")}${hint("If GitHub won’t take a line comment, every issue and question goes in the review text instead.")}` : ""
        }${action === "approve" ? MOVED : ""}`,
        button: `${EVENT_LABEL[action]} on GitHub`,
      };
    }
    case "merge": {
      const method = form.get("method") ?? "";
      if (!Object.hasOwn(METHOD_LABEL, method)) throw new Error("Pick how to merge.");
      const remove = form.get("delete") === "yes" ? " Then delete the branch, unless it’s in someone’s fork." : "";
      return {
        title: `Merge ${pr}`,
        body: hint(`${METHOD_LABEL[method]}: <code>${esc(r.head)}</code> into <code>${esc(r.base)}</code>.${remove}`) + MOVED,
        button: "Merge on GitHub",
      };
    }
    case "status": {
      const status = form.get("status") ?? "";
      if (!Object.hasOwn(STATUS_LABEL, status)) throw new Error("Pick a status.");
      return { title: `${STATUS_LABEL[status]}: ${pr}`, body: "", button: `${STATUS_LABEL[status]} on GitHub` };
    }
    case "issue": {
      if (!picks.length) throw new Error("Pick at least one issue to follow up.");
      const { title, body } = followUpIssue(r, { picks, note: form.get("note") ?? "" });
      const note = form.get("loose") === "yes" ? hint(`Then note a loose end in ${esc(`${r.owner}/${r.repo}`)}: “${esc(looseEnd(r, "the new issue", picks))}”.`) : "";
      return { title: `Open a follow-up issue for ${pr}`, body: `<h2>Title</h2>${pre(title)}<h2>Text</h2>${pre(body)}${note}`, button: "Open the issue on GitHub" };
    }
    default:
      throw new Error("This page asked for an action ReviewLens doesn't know.");
  }
}

async function perform(r, form, { octokit, dir }) {
  const pr = `#${r.number}`;
  const picks = picksOf(form);
  switch (form.get("do")) {
    case "review":
      return { url: await postReview(octokit, r, { action: form.get("event"), picks, asks: asksOf(form), body: form.get("body") ?? "" }), message: `Posted your review on ${pr}.` };
    case "merge": {
      const wanted = form.get("delete") === "yes";
      const { url, branchDeleted, branchError } = await mergePullRequest(octokit, r, { method: form.get("method"), deleteBranch: wanted });
      const branch = !wanted || branchDeleted ? "" : branchError ? ` Its branch wasn't deleted: ${branchError}` : " Its branch is in a fork, so it stays.";
      return { url, message: `Merged ${pr}${branchDeleted ? " and deleted its branch" : ""}.${branch}` };
    }
    case "status": {
      const status = form.get("status");
      return { url: await setStatus(octokit, r, status), message: `${DONE[status]} ${pr}.` };
    }
    case "issue": {
      const url = await openFollowUpIssue(octokit, r, { picks, note: form.get("note") ?? "" });
      if (form.get("loose") !== "yes") return { url, message: "Opened the follow-up issue." };
      // The issue exists by now, so a note that can't be saved is reported, not a reason to say nothing happened.
      return addNote(dir, `${r.owner}/${r.repo}`, looseEnd(r, url, picks)).then(
        (n) => ({ url, message: `Opened the follow-up issue and noted it as loose end #${n.id}.` }),
        (err) => ({ url, message: `Opened the follow-up issue, but couldn’t note it as a loose end (${err.message}). To note it, ask Claude: “ReviewLens, note in ${r.owner}/${r.repo} that ${looseEnd(r, url, picks)}”.` })
      );
    }
    default:
      throw new Error("This page asked for an action ReviewLens doesn't know.");
  }
}

export function reviewServer({ dir, key, octokit }) {
  // Each preview's confirm button holds a token for what was previewed. The first click claims it, and a double click
  // or a resubmit gets that same outcome instead of doing it again. A restarted server has none, so it asks to preview again.
  // shortcut: tokens stay until the server stops (after a day without use); one person's clicks don't add up to much.
  const previews = new Map();
  const server = createServer(async (req, res) => {
    const send = (status, html) => {
      // Forms post to 127.0.0.1 even on a page opened as localhost.
      const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; form-action 'self' http://127.0.0.1:${server.address().port}`;
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp, "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.end(html);
    };
    const { port } = server.address();
    const act = `http://127.0.0.1:${port}/${key}/act`;
    let r, back;
    try {
      if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) return send(403, "");
      const { pathname } = new URL(req.url, `http://127.0.0.1:${port}`);
      if (pathname === "/ping") return send(200, "ReviewLens");
      const [, given = "", rest = ""] = /^\/([^/]*)(\/.*)?$/.exec(pathname) ?? [];
      if (!same(given, key)) return send(404, "");
      if (req.method === "GET") {
        const m = PAGE.exec(rest);
        const html = m && (await readFile(m[1] ? join(dir, m[1], m[2]) : join(dir, "index.html"), "utf8").catch(() => null));
        return html ? send(200, html) : send(404, "");
      }
      if (req.method !== "POST" || rest !== "/act") return send(404, "");
      const posted = new URLSearchParams(await readBody(req));
      const token = posted.get("confirm");
      const shown = token && previews.get(token);
      if (token && !shown) throw new Error("This confirmation has expired, since the page server restarted. Go back to the review and press its button again.");
      const form = shown ? shown.form : posted; // a confirm does what was previewed
      const id = form.get("id") ?? "";
      if (!UUID.test(id)) throw new Error("This page doesn't name a review.");
      r = JSON.parse(await readFile(join(dir, `${id}.json`), "utf8"));
      back = `/${key}/${id}/index.html`;
      if (!shown && form.get("do") === "answers") {
        await saveAnswers(dir, id, r, form.getAll("answer"));
        return send(200, actionPage(r, { title: "Sent to Claude", body: hint("If Claude is waiting for them in the chat, it has them now. If not, tell Claude you answered."), back }));
      }
      // Dismissing is yours alone and undoable, so it happens at once, with an Undo on the page that says so.
      if (!shown && form.get("do") === "dismiss") {
        const n = Number(form.get("n"));
        const d = await dismissIssue(dir, { id, r, n, reason: form.get("reason") ?? "", act });
        const undo = `<form method="post" action="${esc(act)}"><input type="hidden" name="id" value="${id}"><input type="hidden" name="do" value="undismiss"><input type="hidden" name="dismissal" value="${d.id}"><button class="btn" type="submit">Undo</button></form>`;
        return send(200, actionPage(r, { title: `Dismissed issue ${n}`, body: hint(`“${esc(d.title)}”, as ${esc(REASONS[d.reason].toLowerCase())}. Later reviews of ${esc(d.repo)} leave out points like it; bugs, security risks and data loss are still always reported.`) + undo, back }));
      }
      if (!shown && form.get("do") === "undismiss") {
        const load = (rid) => readFile(join(dir, `${rid}.json`), "utf8").then(JSON.parse, () => null);
        const [d] = await forgetDismissed(dir, [Number(form.get("dismissal"))], { load, act });
        return send(200, actionPage(r, { title: `Issue ${d.n} is back`, body: hint("Later reviews can raise points like it again."), back }));
      }
      if (!r.number) throw new Error("That review is of local changes, so there's no pull request to act on.");
      if (!shown) {
        const page = preview(r, form);
        const next = randomUUID();
        previews.set(next, { form });
        return send(200, actionPage(r, { act, fields: new URLSearchParams({ confirm: next }), back, ...page }));
      }
      shown.outcome ??= perform(r, form, { octokit, dir }); // claimed before anything is awaited
      const { url, message } = await shown.outcome;
      send(200, actionPage(r, { title: "Done", body: hint(`${esc(message)} <a href="${esc(url)}">See it on GitHub</a>.`), back }));
    } catch (err) {
      send(err.code === "ENOENT" ? 404 : 400, actionPage(r, { title: "Not done", body: hint(esc(err.stderr?.toString().trim() || err.message)), back }));
    }
  });
  return server;
}
