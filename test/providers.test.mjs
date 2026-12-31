import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { choose, discover, publicProviders } from "../providers.mjs";
import { runAgent, checkedReport } from "../agent-run.mjs";
import { verify } from "../evidence.mjs";
import { cliAudit, review } from "../review.mjs";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-provider-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "demo.js"), "const exampleValue=1;\n");
  return root;
}
test("discovery deduplicates binaries, keeps arguments private and rejects unknown providers", (t) => {
  const home = fixture(t);
  const file = path.join(
    home,
    process.platform === "win32" ? "codex.exe" : "codex",
  );
  fs.writeFileSync(file, "", { mode: 0o755 });
  const config = path.join(home, "providers.json");
  fs.writeFileSync(
    config,
    JSON.stringify([
      {
        id: "sample",
        bin: process.execPath,
        name: "Sample",
        args: ["private"],
      },
    ]),
  );
  const env = { PATH: [home, home].join(path.delimiter) };
  const list = discover({ home, config, env });
  assert.equal(list.filter((p) => p.id === "codex").length, 1);
  assert.equal(choose(list).bin, file);
  assert.equal(choose(list, "sample").bin, process.execPath);
  assert.doesNotMatch(
    JSON.stringify(publicProviders(list)),
    /private|args|bin"/,
  );
  assert.throws(() => choose(list, "sample", true), /research/);
  assert.throws(() => choose(list, "../../node"), /unavailable/);
  fs.writeFileSync(
    config,
    JSON.stringify([{ name: "Other", id: "codex", bin: process.execPath }]),
  );
  assert.throws(() => discover({ home, config, env }), /Invalid/);
});
for (const id of [
  "codex",
  "claude",
  "opencode",
  "cursor",
  "kimi",
  "hermes",
  "custom",
]) {
  test(
    id +
      " adapter runs a quick review and credits only logged reads in an audit",
    async (t) => {
      const root = fixture(t);
      const provider = {
        id,
        name: id,
        bin: process.execPath,
        args: [path.join(import.meta.dirname, "fixtures/provider.mjs"), id],
        native: ["codex", "claude", "opencode"].includes(id),
      };
      const signal = AbortSignal.timeout(20000);
      assert.equal(
        await review("Summarize these excerpts", signal, provider),
        "Review complete",
      );
      const result = await runAgent(
        {
          provider,
          id: "bugs",
          project: { root, name: "Demo" },
          scope: "all",
          brief: "Inspect sample",
        },
        signal,
      );
      verify(result);
      assert.equal(result.evidence.provider, id);
      assert.equal(result.checked, 1);
      assert.deepEqual(result.manifest.entries[0].ranges, [[1, 1]]);
      assert.equal(result.findings[0].rule, id + " · Example");
      assert.doesNotMatch(JSON.stringify(result.manifest), /exampleValue/);
    },
  );
}
test("text adapter rejects unsupported calls, invalid JSON, stale citations and cancellation", async () => {
  const run = (answer) =>
    cliAudit({}, "", {}, "", {}, new AbortController().signal, async () => ({
      answer,
    }));
  await assert.rejects(run('{"calls":[{"name":"other"}]}'), /Unsupported/);
  await assert.rejects(run("done"), /invalid JSON/);
  const report = {
    summary: "ok",
    limitations: "limited",
    tests: [],
    sources: [],
    findings: [
      {
        file: "demo.js",
        line: 2,
        title: "x",
        detail: "x",
        next: "x",
        level: "low",
      },
    ],
  };
  assert.throws(
    () =>
      checkedReport(
        report,
        new Map(),
        new Map([["demo.js", [[1, 1]]]]),
        false,
        "Other",
      ),
    /citation/,
  );
  await assert.rejects(review("prompt", AbortSignal.abort(), {}), /abort/i);
});
