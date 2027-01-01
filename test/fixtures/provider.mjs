// Offline CLI stand-in. No network access except the worker's loopback reader.
import assert from "node:assert/strict";
import fs from "node:fs";
const [id, ...args] = process.argv.slice(2);
const opt = (key) => args[args.indexOf(key) + 1];
let prompt = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) prompt += chunk;
if (id === "kimi") {
  prompt = fs.readFileSync(opt("--agent-file"), "utf8");
  assert.match(prompt, /tools: \[\]/);
}
if (id === "cursor") assert.equal(opt("--mode"), "ask");
if (id === "hermes") assert.equal(opt("--toolsets"), "todo");
const audit = prompt.includes("read_lines");
let url;
if (id === "codex") {
  assert.equal(opt("--sandbox"), "read-only");
  const expected = args[0] === "expect";
  assert.equal(
    opt("-m"),
    expected ? args[1] : process.env.AGENTDESK_CODEX_MODEL || "gpt-6.3-astra",
  );
  assert.equal(opt("--effort"), expected ? args[2] : "high");
  if (audit)
    url = JSON.parse(
      args
        .find((v) => v.startsWith("mcp_servers.agentdesk.url="))
        .split("=")[1],
    );
}
if (id === "opencode") {
  const cfg = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
  assert.equal(cfg.permission["*"], "deny");
  url = cfg.mcp.agentdesk?.url;
}
if (id === "claude") {
  assert.equal(opt("--tools"), "");
  if (audit) url = JSON.parse(opt("--mcp-config")).mcpServers.agentdesk.url;
}
const params = {
  name: "read_lines",
  arguments: { file: "demo.js", start: 1, end: 1 },
};
if (url) {
  assert.equal(new URL(url).hostname, "127.0.0.1");
  const result = await fetch(url, {
    method: "POST",
    body: JSON.stringify({ id: 1, method: "tools/call", params }),
  }).then((r) => r.json());
  assert.match(result.result.content[0].text, /exampleValue/);
}
const report = {
  summary: "Read sample",
  limitations: "One line",
  tests: [],
  sources: [],
  findings: [
    {
      file: "demo.js",
      line: 1,
      title: "Example",
      level: "low",
      detail: "Observed",
      next: "Confirm",
    },
  ],
};
const answer = !audit
  ? "Review complete"
  : JSON.stringify(
      url || prompt.includes("exampleValue") ? report : { calls: [params] },
    );
const out = (e) => console.log(JSON.stringify(e));
if (id === "codex" && audit) {
  out({
    type: "item.completed",
    item: { type: "agent_message", text: answer },
  });
  out({
    type: "turn.completed",
    usage:
      args[0] === "usage"
        ? JSON.parse(args[1])
        : { input_tokens: 15, output_tokens: 5 },
  });
} else if (id === "claude" || id === "cursor")
  out({ type: "result", result: answer });
else if (id === "opencode") out({ type: "text", part: { text: answer } });
else console.log(answer);
