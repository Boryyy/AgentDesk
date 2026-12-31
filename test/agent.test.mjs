import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { reader, snapshot, serveReader } from "../agent-tools.mjs";
import { runAgent, checkedReport } from "../agent-run.mjs";
import { verify } from "../evidence.mjs";
import { validateReport } from "../team.mjs";

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-ai-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "public"));
  for (const [f, txt] of Object.entries({
    "a.js": "export function lookup() {\n return 2;\n}",
    "b.js": "export const v = 1;",
    "secret.js": 'const password="DEMO-ONLY";',
    "fake.js": 'const apiKey = "THIS_IS_FAKE";',
    "public/out.js": "export const out=1;",
    ".env": "dummy=true",
    "demo.sql": "INSERT INTO stats VALUES (1);",
  }))
    fs.writeFileSync(path.join(root, f), txt);
  return {
    id: "bugs",
    scope: "code",
    mode: "agent",
    brief: "",
    project: { name: "demo", root },
  };
}
const finding = {
  file: "a.js",
  line: 2,
  title: "Review the default",
  detail: "Returns a fixed value",
  next: "Test the default",
  level: "medium",
};
const report = {
  summary: "One file inspected.",
  limitations: "Partial sample.",
  findings: [finding],
  tests: [],
  sources: [],
};
test("agent snapshots enforce section boundaries, filter sensitive inputs and reject outside paths", (t) => {
  const task = setup(t);
  const { available } = snapshot(task);
  assert.deepEqual([...available.keys()].sort(), ["a.js", "b.js"]);
  const log = reader(available);
  for (const file of [
    "public/out.js",
    "../a.js",
    "./a.js",
    ".env",
    "fake.js",
    "demo.sql",
  ])
    assert.throws(() => log.call("read_lines", { file }));
  assert.throws(() => log.call("execute", {}));
  const results = JSON.parse(log.call("search_source", { text: "Lookup" }));
  assert.equal(results.hits[0][0], "a.js");
  assert.equal(log.ranges.size, 0);
  assert.throws(
    () => checkedReport(report, available, log.ranges, false),
    /without reading/,
  );
  log.call("read_lines", { file: "a.js", start: 1, end: 1 });
  assert.throws(
    () => checkedReport(report, available, log.ranges, false),
    /citation/,
  );
});
test("completed agent logs validate recorded reads and keep source text out of exported evidence", async (t) => {
  const task = setup(t);
  const result = await runAgent(
    task,
    new AbortController().signal,
    () => {},
    async (task, srv, log) => {
      log.call("read_lines", { file: "a.js", start: 2, end: 2 });
      return {
        response: report,
        usage: { input_tokens: 30, output_tokens: 10 },
        searches: 0,
      };
    },
  );
  assert.equal(result.checked, 1);
  assert.deepEqual(result.manifest.unread, ["b.js"]);
  validateReport(result);
  verify(result);
  assert.doesNotMatch(JSON.stringify(result.manifest), /return 2/);
  result.manifest.activity[0].start = 3;
  assert.throws(() => verify(result), /recorded line/);
});
test("no eligible source skips Codex completely", async (t) => {
  const result = await runAgent(
    { ...setup(t), scope: "tests" },
    new AbortController().signal,
    () => {},
    async () => assert.fail("unexpected usage"),
  );
  verify(result);
  validateReport(result);
  assert.equal(result.checked, 0);
});
test("per-job read gateway rejects browser origins and unknown routes", async (t) => {
  const api = await serveReader(reader(snapshot(setup(t)).available));
  t.after(() => api.close());
  assert.equal(
    (
      await fetch(api.url, {
        method: "POST",
        headers: { origin: "http://example.test" },
      })
    ).status,
    404,
  );
  assert.equal((await fetch(api.url + "bad", { method: "POST" })).status, 404);
  const response = await fetch(api.url, {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.deepEqual(
    (await response.json()).result.tools.map((x) => x.name),
    ["list_files", "search_source", "read_lines"],
  );
});
test("cancellation before a session starts uses no Codex quota", async (t) => {
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    runAgent(
      setup(t),
      abort.signal,
      () => {},
      async () => assert.fail(),
    ),
    /abort/i,
  );
});
