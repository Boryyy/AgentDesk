import test from "node:test";
import { Worker } from "node:worker_threads";
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { choose, discover, publicProviders } from "../providers.mjs";
import { runAgent, checkedReport, codexExitError } from "../agent-run.mjs";
import { verify } from "../evidence.mjs";
import {
  cliAudit,
  childExit,
  review,
  reviewTimeout,
  tokenUsage,
  decode,
} from "../review.mjs";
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

const fixtureProvider = (...args) => ({
  id: "codex",
  name: "codex",
  bin: process.execPath,
  args: [
    path.join(import.meta.dirname, "fixtures/provider.mjs"),
    "codex",
    ...args,
  ],
});
const fakeTask = (root, provider) => ({
  id: "bugs",
  project: { name: "demo", root },
  scope: "all",
  provider,
});
test("Codex overrides reach both quick reviews and audits", async (t) => {
  const root = fixture(t);
  const provider = {
    ...fixtureProvider("expect", "fixture-model", "xhigh"),
    model: "fixture-model",
    effort: "xhigh",
  };
  const signal = AbortSignal.timeout(20000);
  assert.equal(await review("Summarize", signal, provider), "Review complete");
  const { evidence } = await runAgent(fakeTask(root, provider), signal);
  assert.equal(evidence.model, "fixture-model");
  assert.equal(evidence.effort, "xhigh");
});

test("incomplete or malformed usage never invalidates a completed report", async (t) => {
  const root = fixture(t);
  for (const usage of [{}, { input_tokens: 1 }]) {
    const result = await runAgent(
      fakeTask(root, fixtureProvider("usage", JSON.stringify(usage))),
      AbortSignal.timeout(20000),
    );
    verify(result);
    assert.equal(result.evidence.usage, undefined);
    assert.equal(result.checked, 1);
  }
  for (const cached_input_tokens of [
    "1",
    null,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.equal(
      tokenUsage({ input_tokens: 1, output_tokens: 0, cached_input_tokens }),
      undefined,
    );
  }
  assert.equal(tokenUsage({ input_tokens: -1, output_tokens: 1 }), undefined);
  assert.equal(tokenUsage({ input_tokens: 1, output_tokens: 1.5 }), undefined);
});

const stub = (script, id = "custom") => ({
  id,
  name: "Test CLI",
  bin: process.execPath,
  args: ["-e", script, "--"],
});
test("provider errors are sanitized and distinct from malformed envelopes and invalid AI reports", async () => {
  const quota = {
    type: "result",
    is_error: true,
    result: "usage limit exceeded: private text",
  };
  for (const code of [0, 1]) {
    const provider = stub(
      "console.log(" +
        JSON.stringify(JSON.stringify(quota)) +
        ");process.exitCode=" +
        code,
      "claude",
    );
    await assert.rejects(
      review("test", AbortSignal.timeout(5000), provider),
      (error) => {
        assert.match(error.message, /Usage limit reached/);
        assert.doesNotMatch(error.message, /private/);
        assert.notEqual(error.code, "INVALID_REPORT");
        return true;
      },
    );
  }
  assert.throws(
    () =>
      decode(
        "opencode",
        JSON.stringify({ type: "error", error: "rate_limit" }),
      ),
    /Usage limit/,
  );
  await assert.rejects(
    review(
      "test",
      AbortSignal.timeout(5000),
      stub("console.log('bad output')", "claude"),
    ),
    /malformed CLI/,
  );
  assert.throws(() => checkedReport({}, new Map(), new Map()), {
    code: "INVALID_REPORT",
  });
  await assert.rejects(
    cliAudit({}, "", {}, "", {}, new AbortController().signal, async () => ({
      answer: "not JSON",
    })),
    { code: "INVALID_REPORT" },
  );
});

test("maximum effort doubles deadlines and early terminations are not reported as timeouts", () => {
  assert.equal(reviewTimeout({ effort: "high" }), 240000);
  for (const effort of ["max", "xhigh"])
    assert.equal(reviewTimeout({ effort }), 480000);
  assert.match(
    codexExitError({ effort: "high" }, true, null, "").message,
    /15 minute/,
  );
  assert.match(
    codexExitError({ effort: "xhigh" }, true, null, "").message,
    /30 minute/,
  );
  assert.doesNotMatch(codexExitError({}, false, null, "").message, /minute/);
});

test(
  "cancellation of an unresponsive provider releases the caller for the next assignment",
  { timeout: 10000 },
  async () => {
    const start = performance.now();
    const provider = stub(
      "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)",
    );
    await assert.rejects(review("test", AbortSignal.timeout(500), provider), {
      name: "TimeoutError",
    });
    assert.equal(
      await review(
        "next",
        AbortSignal.timeout(5000),
        stub("console.log('ok')"),
      ),
      "ok",
    );
    assert.ok(performance.now() - start < 8000);
  },
);

test("only report-validation failures cross the worker boundary as report faults", async (t) => {
  const root = fixture(t);
  const run = (provider) =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL("../agent-run.mjs", import.meta.url), {
        workerData: { ...fakeTask(root, provider), mode: "agent" },
      });
      worker.on("message", (msg) => {
        if (!msg.progress) resolve(msg);
      });
      worker.once("error", reject);
      worker.once("exit", () => reject(Error("Missing worker result.")));
    });
  const bad = await run(stub("console.log('{}')"));
  assert.equal(bad.fault, "report");
  assert.match(bad.error, /without reading/);
  await assert.rejects(
    run(stub("process.exitCode=2")),
    /returned no usable response/,
  );
});

test("provider cancellation escalates and settles even with pipes held open", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const child = new EventEmitter();
  const events = [];
  child.stdio = [
    {
      destroy() {
        events.push("destroy");
      },
    },
  ];
  child.kill = (signal) => events.push(signal);
  child.unref = () => events.push("unref");
  const controller = new AbortController();
  const done = childExit(child, controller.signal);
  controller.abort();
  assert.deepEqual(events, ["SIGTERM"]);
  t.mock.timers.tick(1000);
  assert.deepEqual(events, ["SIGTERM", "SIGKILL"]);
  t.mock.timers.tick(1000);
  assert.equal(await done, null);
  assert.deepEqual(events, ["SIGTERM", "SIGKILL", "destroy", "unref"]);
});
