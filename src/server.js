import http from "node:http";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { App } from "octokit";
import { reviewPullRequest } from "./review.js";
import { buildReview, MERMAID, renderCommit, renderOverview } from "./render.js";

for (const key of ["APP_ID", "PRIVATE_KEY_PATH", "WEBHOOK_SECRET", "ANTHROPIC_API_KEY"]) {
  if (!process.env[key]) throw new Error(`Missing ${key}. Copy .env.example to .env and fill it in.`);
}
const { APP_ID, PRIVATE_KEY_PATH, WEBHOOK_SECRET, PORT = 3000, DATA_DIR = "data" } = process.env;
const PUBLIC_URL = (process.env.PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/$/, "");
const MAX_WEBHOOK_BYTES = 25 * 1024 * 1024; // GitHub's own cap on webhook payloads
const MAX_COMMENT = 65_000; // GitHub rejects review bodies over 65,536 characters

await mkdir(DATA_DIR, { recursive: true });
const app = new App({
  appId: APP_ID,
  privateKey: await readFile(PRIVATE_KEY_PATH, "utf8"),
  webhooks: { secret: WEBHOOK_SECRET },
});

app.webhooks.on("issue_comment.created", ({ octokit, payload }) => {
  if (!payload.issue.pull_request || !/^\/review\b/i.test(payload.comment.body.trim())) return;
  // Don't await: GitHub gives up on webhooks that take longer than 10 seconds to answer.
  handleReview(octokit, payload).catch((err) => console.error("review failed", err));
});

async function handleReview(octokit, payload) {
  const owner = payload.repository.owner.login;
  const repo = payload.repository.name;
  const pull_number = payload.issue.number;
  const { data: access } = await octokit.rest.repos.getCollaboratorPermissionLevel({
    owner,
    repo,
    username: payload.comment.user.login,
  });
  // Every review costs API credits, so only people who can push to the repo may ask for one.
  if (!["admin", "write"].includes(access.permission)) return;

  await octokit.rest.reactions.createForIssueComment({ owner, repo, comment_id: payload.comment.id, content: "eyes" });
  try {
    const review = await reviewPullRequest(octokit, { owner, repo, pull_number });
    // The random ID is what keeps a private repo's dashboard private; only people who can see the PR get the link.
    const id = randomUUID();
    await writeFile(`${DATA_DIR}/${id}.json`, JSON.stringify(review));
    const url = `${PUBLIC_URL}/r/${id}`;
    const post = (inline) => {
      let { body, comments } = buildReview(review, url, { inline });
      if (body.length > MAX_COMMENT) body = `${body.slice(0, MAX_COMMENT - 200)}\n\n…cut short. See the full review: ${url}`;
      return octokit.rest.pulls.createReview({ owner, repo, pull_number, commit_id: review.headSha, event: "COMMENT", body, comments });
    };
    await post(true).catch((err) => {
      // GitHub rejects the whole review if any line comment doesn't map onto the diff; retry with everything in one comment.
      if (err.status !== 422) throw err;
      console.warn("line comments rejected, posting a single comment instead", err.message);
      return post(false);
    });
  } catch (err) {
    console.error("review failed", err);
    await octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: pull_number,
      body: `⚠️ ReviewLens couldn't finish this review: ${err.message}\n\nComment \`/review\` to try again.`,
    });
  }
}

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "content-type": type,
    // No scripts except the hash-pinned diagram renderer, and don't leak the secret dashboard URL to sites we link to.
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src ${new URL(MERMAID).origin}`,
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex",
  });
  res.end(body);
}

async function receiveWebhook(req, res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_WEBHOOK_BYTES) return send(res, 413, "Payload too large");
    chunks.push(chunk);
  }
  try {
    await app.webhooks.verifyAndReceive({
      id: req.headers["x-github-delivery"],
      name: req.headers["x-github-event"],
      signature: req.headers["x-hub-signature-256"],
      payload: Buffer.concat(chunks).toString("utf8"),
    });
  } catch {
    return send(res, 401, "Invalid signature");
  }
  send(res, 202, "Accepted");
}

const ROUTE = /^\/r\/([0-9a-f-]{36})(?:\/c\/([0-9a-f]{40}|all))?\/?$/;

http
  .createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    try {
      if (req.method === "POST" && pathname === "/api/github/webhooks") return await receiveWebhook(req, res);
      const match = req.method === "GET" && pathname.match(ROUTE);
      if (!match) return send(res, 404, "Not found");
      const review = JSON.parse(await readFile(`${DATA_DIR}/${match[1]}.json`, "utf8"));
      const base = `/r/${match[1]}`;
      const html = match[2] ? renderCommit(review, base, match[2]) : renderOverview(review, base);
      return html ? send(res, 200, html, "text/html; charset=utf-8") : send(res, 404, "Not found");
    } catch (err) {
      if (err.code === "ENOENT") return send(res, 404, "Not found");
      console.error(err);
      send(res, 500, "Something went wrong");
    }
  })
  .listen(PORT, () => console.log(`ReviewLens listening on ${PUBLIC_URL}`));
