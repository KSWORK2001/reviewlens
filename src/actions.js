// What a reviewer does on GitHub, run only when the user asks: post a review (approve, request changes or comment),
// with line comments for the issues they pick, and open an issue for loose ends.
import { followUpIssue, githubReview } from "./render.js";

const EVENTS = { approve: "APPROVE", "request-changes": "REQUEST_CHANGES", comment: "COMMENT" };
const MAX_BODY = 65_000; // GitHub rejects bodies over 65,536 characters

// GitHub rejects the whole review if any line comment doesn't map onto the diff, so on that error it posts again
// with every picked issue in the body.
export async function postReview(octokit, r, { action, picks, body }) {
  const event = EVENTS[action];
  if (!event) throw new Error(`The action must be approve, request-changes or comment, not "${action}".`);
  const { data: pr } = await octokit.rest.pulls.get({ owner: r.owner, repo: r.repo, pull_number: r.number });
  if (pr.head.sha !== r.headSha) {
    const moved = `the pull request has new commits since this review (${r.headSha.slice(0, 7)} → ${pr.head.sha.slice(0, 7)})`;
    // Approving would sign off on commits nobody reviewed; comments and change requests still stand.
    if (event === "APPROVE") throw new Error(`Not approved: ${moved}. Review it again first.`);
    console.error(`Note: ${moved}.`);
  }
  const post = (inline) => {
    let { body: text, comments } = githubReview(r, { picks, body, inline });
    if (text.length > MAX_BODY) text = `${text.slice(0, MAX_BODY - 20)}\n\n…cut short.`;
    return octokit.rest.pulls.createReview({ owner: r.owner, repo: r.repo, pull_number: r.number, commit_id: r.headSha, event, body: text, comments });
  };
  const { data } = await post(true).catch((err) => {
    if (err.status !== 422 || !picks.length) throw err;
    console.error("GitHub rejected a line comment, so every issue goes in the review's text instead.");
    return post(false);
  });
  return data.html_url;
}

export async function openFollowUpIssue(octokit, r, { picks, note }) {
  if (!picks.length) throw new Error("Pick at least one issue for the follow-up, like --issues 2,3.");
  const { data } = await octokit.rest.issues.create({ owner: r.owner, repo: r.repo, ...followUpIssue(r, { picks, note }) });
  return data.html_url;
}
