// Stands in for the Anthropic client by asking Claude Code (`claude -p`) on this computer, on its own login,
// so ReviewLens can be tried without an API key. It covers only what askClaude calls: beta.messages.stream().finalMessage().
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

export function claudeCodeClient({ bin = "claude", run = spawn } = {}) {
  return { beta: { messages: { stream: (params) => ({ finalMessage: () => ask(params, bin, run) }) } } };
}

function ask({ model, system, messages, output_config }, bin, run) {
  // No tools, settings, plugins or MCP servers: the reviewer reads only what ReviewLens sends, like the API.
  const args = ["-p", "--output-format", "json", "--model", model, "--system-prompt", system,
    "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence"];
  if (output_config?.effort) args.push("--effort", output_config.effort);
  if (output_config?.format?.schema) args.push("--json-schema", JSON.stringify(output_config.format.schema));
  return new Promise((resolve, reject) => {
    // a scratch folder, so no project's CLAUDE.md joins the review
    const child = run(bin, args, { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => reject(e.code === "ENOENT" ? new Error(`Claude Code isn't installed: \`claude\` isn't on your PATH.${process.platform === "win32" ? " On Windows, install it with the native installer: ReviewLens can't start the claude.cmd an npm install makes." : ""}`) : e));
    // EPIPE when claude exits before reading the whole prompt. Kept for "close": a review of part of the prompt
    // isn't the review asked for, even when claude exits 0.
    let unread;
    child.stdin.on("error", (e) => (unread = e));
    child.on("close", (code) => {
      if (unread) return reject(new Error(`Claude Code stopped (exit ${code}) before reading the whole prompt: ${(err || unread.message).trim().slice(0, 300)}`));
      let r;
      try { r = JSON.parse(out); } catch { return reject(new Error(`Claude Code stopped (exit ${code}): ${(err || out).trim().slice(0, 300)}`)); }
      if (r.is_error) return reject(new Error(`Claude Code: ${r.result || r.subtype}`));
      if (r.stop_reason !== "refusal" && output_config?.format?.schema && !r.structured_output) {
        return reject(new Error(`Claude Code finished without a structured review: ${String(r.result).trim().slice(0, 300)}`));
      }
      const text = r.structured_output ? JSON.stringify(r.structured_output) : r.result;
      resolve({ stop_reason: r.stop_reason === "refusal" ? "refusal" : "end_turn", content: [{ type: "text", text }] });
    });
    child.stdin.end(messages.map((m) => m.content).join("\n\n"));
  });
}
