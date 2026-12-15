// Stands in for Octokit by calling the GitHub CLI (`gh api`) on its own login, so the plugin needs no npm install.
// It covers only the calls ReviewLens makes. The writes (a review, a merge, a status change, an issue) run only when the user asks.
import { execFile } from "node:child_process";

export function ghOctokit({ run = execFile } = {}) {
  const api = (args, input) =>
    new Promise((resolve, reject) => {
      let unread; // EPIPE when gh exits before reading the whole request body
      const child = run("gh", ["api", ...args], { maxBuffer: 1 << 30 }, (err, stdout, stderr) => {
        if (!err && unread) return reject(new Error(`gh api stopped before reading the whole request: ${unread.message}`));
        if (!err) return resolve(stdout);
        const e = new Error(err.code === "ENOENT" ? "The GitHub CLI isn't installed: `gh` isn't on your PATH." : `gh api: ${String(stderr || err.message).trim().slice(0, 300)}`);
        // postReview looks at the HTTP status to tell a rejected line comment from other failures.
        e.status = Number(/HTTP (\d{3})/.exec(stderr)?.[1]) || undefined;
        reject(e);
      });
      child.stdin?.on("error", (e) => (unread = e));
      child.stdin?.end(input === undefined ? "" : JSON.stringify(input));
    });
  const json = async (args, input) => ({ data: JSON.parse(await api(args, input)) });
  const send = (method, path, body) => json(["-X", method, path, "--input", "-"], body);
  const post = (path, body) => send("POST", path, body);
  const pull = ({ owner, repo, pull_number }) => `repos/${owner}/${repo}/pulls/${pull_number}`;
  const path = (p) => p.split("/").map(encodeURIComponent).join("/");
  return {
    graphql: async (query, variables) => (await json(["graphql", "--input", "-"], { query, variables })).data.data,
    // --slurp gathers every page into one array of pages.
    paginate: async (endpoint, params) => JSON.parse(await api(["--paginate", "--slurp", `${endpoint(params)}?per_page=100`])).flat(),
    rest: {
      pulls: {
        get: (p) => json([pull(p)]),
        listFiles: (p) => `${pull(p)}/files`,
        listCommits: (p) => `${pull(p)}/commits`,
        listReviewComments: (p) => `${pull(p)}/comments`,
        listReviews: (p) => `${pull(p)}/reviews`,
        createReview: ({ owner, repo, pull_number, ...body }) => post(`${pull({ owner, repo, pull_number })}/reviews`, body),
        update: ({ owner, repo, pull_number, ...body }) => send("PATCH", pull({ owner, repo, pull_number }), body),
        merge: ({ owner, repo, pull_number, ...body }) => send("PUT", `${pull({ owner, repo, pull_number })}/merge`, body),
      },
      git: {
        getRef: ({ owner, repo, ref }) => json([`repos/${owner}/${repo}/git/ref/${path(ref)}`]),
        // GitHub answers 204 with no body.
        deleteRef: ({ owner, repo, ref }) => api(["-X", "DELETE", `repos/${owner}/${repo}/git/refs/${path(ref)}`]),
      },
      issues: {
        get: ({ owner, repo, issue_number }) => json([`repos/${owner}/${repo}/issues/${issue_number}`]),
        listComments: ({ owner, repo, issue_number }) => `repos/${owner}/${repo}/issues/${issue_number}/comments`,
        create: ({ owner, repo, ...body }) => post(`repos/${owner}/${repo}/issues`, body),
      },
      repos: {
        getCommit: ({ owner, repo, ref }) => json([`repos/${owner}/${repo}/commits/${ref}`]),
        compareCommits: ({ owner, repo, basehead }) => json([`repos/${owner}/${repo}/compare/${basehead}?per_page=1`]),
        getContent: async ({ owner, repo, path: p, ref }) => ({
          data: await api(["-H", "Accept: application/vnd.github.raw+json", `repos/${owner}/${repo}/contents/${path(p)}?ref=${ref}`]),
        }),
      },
    },
  };
}
