// What a reviewer does on GitHub, run only when the user asks: post a review (approve, request changes or comment),
// with line comments for the issues they pick, merge, close or reopen, mark ready or draft, and open an issue for loose ends.
import { followUpIssue, githubReview } from "./render.js";

export const EVENTS = { approve: "APPROVE", "request-changes": "REQUEST_CHANGES", comment: "COMMENT" };
export const METHODS = ["merge", "squash", "rebase"];
export const STATUSES = ["close", "reopen", "ready", "draft"];
const MAX_BODY = 65_000; // GitHub rejects bodies over 65,536 characters

const target = (r) => ({ owner: r.owner, repo: r.repo, pull_number: r.number });
// The pull request as it is now, and how it moved since the review, if it did.
async function now(octokit, r) {
  const { data: pr } = await octokit.rest.pulls.get(target(r));
  return { pr, moved: pr.head.sha === r.headSha ? null : `the pull request has new commits since this review (${r.headSha.slice(0, 7)} → ${pr.head.sha.slice(0, 7)})` };
}

// GitHub rejects the whole review if any line comment doesn't map onto the diff, so on that error it posts again
// with every picked issue and question (asks) in the body.
export async function postReview(octokit, r, { action, picks, asks = [], body }) {
  const event = EVENTS[action];
  if (!event) throw new Error(`The action must be approve, request-changes or comment, not "${action}".`);
  checkReview({ action, body, asks });
  const { moved } = await now(octokit, r);
  if (moved) {
    // Approving would sign off on commits nobody reviewed; comments and change requests still stand.
    if (event === "APPROVE") throw new Error(`Not approved: ${moved}. Review it again first.`);
    console.error(`Note: ${moved}.`);
  }
  const post = (inline) => {
    let { body: text, comments } = githubReview(r, { picks, asks, body, inline });
    if (text.length > MAX_BODY) text = `${text.slice(0, MAX_BODY - 20)}\n\n…cut short.`;
    return octokit.rest.pulls.createReview({ owner: r.owner, repo: r.repo, pull_number: r.number, commit_id: r.headSha, event, body: text, comments });
  };
  const { data } = await post(true).catch((err) => {
    if (err.status !== 422 || !(picks.length || asks.length)) throw err;
    console.error("GitHub rejected a line comment, so every issue and question goes in the review's text instead.");
    return post(false);
  });
  return data.html_url;
}

// GitHub needs text to comment or request changes; only an approval, or questions to ask, can go without.
export function checkReview({ action, body, asks = [] }) {
  if (action !== "approve" && !body.trim() && !asks.length) throw new Error("Write your review first: GitHub needs text to comment or request changes.");
}

// Merges only the commits that were reviewed: GitHub refuses if the head moves, even between the check and the merge.
export async function mergePullRequest(octokit, r, { method, deleteBranch }) {
  if (!METHODS.includes(method)) throw new Error(`The merge method must be merge, squash or rebase, not "${method}".`);
  const { pr, moved } = await now(octokit, r);
  if (moved) throw new Error(`Not merged: ${moved}. Review it again first.`);
  await octokit.rest.pulls.merge({ ...target(r), merge_method: method, sha: r.headSha });
  // A branch in someone's fork isn't this repository's to delete. Once merged, a failed delete is a note, not a failure.
  const ours = pr.head.repo?.full_name === pr.base.repo.full_name;
  const result = { url: pr.html_url, branchDeleted: false, branchError: null };
  if (deleteBranch && ours) {
    const ref = { owner: r.owner, repo: r.repo, ref: `heads/${pr.head.ref}` };
    // Only the merged branch: commits pushed to it since the merge would be lost.
    // shortcut: a push between this check and the delete still is; GitHub's REST API has no compare-and-delete.
    const { data } = await octokit.rest.git.getRef(ref).catch((err) => ({ data: { error: err.message } }));
    if (data.object?.sha !== r.headSha) result.branchError = data.error ?? "it has commits pushed since the merge";
    else await octokit.rest.git.deleteRef(ref).then(() => (result.branchDeleted = true), (err) => (result.branchError = err.message));
  }
  return result;
}

// close, reopen, ready (for review) or draft.
export async function setStatus(octokit, r, status) {
  if (!STATUSES.includes(status)) throw new Error(`The status must be close, reopen, ready or draft, not "${status}".`);
  if (status === "close" || status === "reopen") {
    await octokit.rest.pulls.update({ ...target(r), state: status === "close" ? "closed" : "open" });
  } else {
    // GitHub's REST API can't change draft status; GraphQL can.
    const { pr } = await now(octokit, r);
    const mutation = status === "ready" ? "markPullRequestReadyForReview" : "convertPullRequestToDraft";
    await octokit.graphql(`mutation($id: ID!) { ${mutation}(input: { pullRequestId: $id }) { clientMutationId } }`, { id: pr.node_id });
  }
  return r.url;
}

export async function openFollowUpIssue(octokit, r, { picks, note }) {
  if (!picks.length) throw new Error("Pick at least one issue for the follow-up, like --issues 2,3.");
  const { data } = await octokit.rest.issues.create({ owner: r.owner, repo: r.repo, ...followUpIssue(r, { picks, note }) });
  return data.html_url;
}
