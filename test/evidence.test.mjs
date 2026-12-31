import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { audit, verify, comparison } from "../evidence.mjs";
import { run } from "../check.mjs";
import { analyzeJS } from "../deep-js.mjs";

test("a result requires distinct files, accurate counts and byte totals", () => {
  const record = {
    checked: 2,
    ...audit({
      engine: "fixture",
      kind: "source",
      items: [
        { f: "a.js", size: 10 },
        { f: "b.js", size: 8 },
      ],
      inventorySize: 3,
      scanMs: 0.2,
    }),
  };
  verify(record);
  assert.throws(() => verify({ ...record, checked: 12 }), /log/);
  assert.throws(
    () => verify({ ...record, evidence: { ...record.evidence, bytes: 123 } }),
    /log/,
  );
  record.manifest.entries[1].path = "a.js";
  assert.throws(() => verify(record), /log/);
});

test("compare the same checkout, scope and rules, respecting repeated findings and line shifts", () => {
  const f = {
    file: "a.js",
    level: "high",
    rule: "TS2448",
    detail: "a",
    line: 3,
  };
  const base = { project: "a", mode: "deep", scope: "all", root: "dir" };
  const prior = {
    agent: "types",
    started: "1",
    ended: "2",
    checked: 1,
    status: "completed",
    findings: [f, { ...f, detail: "b" }],
    evidence: { engine: "ts", version: 1 },
  };
  const j = {
    ...prior,
    started: "3",
    ended: "4",
    findings: [{ ...f, line: 7 }, f],
  };
  const previous = { ...base, id: "prior", jobs: [prior] },
    current = { ...base, id: "current", jobs: [j] };
  assert.deepEqual(comparison(current, j, [current, previous]), {
    run: "prior",
    time: "2",
    added: [1],
    removed: 1,
  });
  for (const change of [
    { root: "dir2" },
    { scope: "ui" },
    { mode: "local" },
    { project: "b" },
    { jobs: [{ ...prior, status: "failed" }] },
    { jobs: [{ ...prior, evidence: { engine: "ts", version: 2 } }] },
  ]) {
    assert.equal(
      comparison(current, j, [current, { ...previous, ...change }]),
      undefined,
    );
  }
});

function repo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-log-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(
    path.join(root, "src/script.js"),
    "function test(a,b){if(a) return 1; else if(a && b) return 2;}",
  );
  return { root, name: "Example", layout: "platform" };
}
test("quick scans distinguish weighing files, reading files, size exclusions and no inputs", (t) => {
  const project = repo(t);
  fs.writeFileSync(path.join(project.root, "src/big.js"), " ".repeat(2000001));
  const scan = (id, mode = "local") =>
    run({ id, mode, scope: "all", project, brief: "" });
  const noMatches = scan("mobile", "codex");
  verify(noMatches);
  assert.equal(noMatches.checked, 0);
  assert.ok(!noMatches.prompt);
  const sizes = scan("performance"),
    source = scan("bugs");
  verify(sizes);
  verify(source);
  assert.equal(sizes.evidence.kind, "sizes");
  assert.equal(sizes.checked, 2);
  assert.equal(source.evidence.kind, "source");
  assert.deepEqual(
    source.manifest.entries.map((x) => x.path),
    ["src/script.js"],
  );
  assert.equal(source.manifest.skipped[0].path, "src/big.js");
  assert.doesNotMatch(JSON.stringify(source.manifest), /function test/);
});
test("JS lint catches a shadowed branch and lists only files that were linted", (t) => {
  const { root } = repo(t);
  fs.writeFileSync(
    path.join(root, "src/script.ts"),
    "export const x:number=1;",
  );
  const result = analyzeJS(
    {
      dir: root,
      files: ["src/script.js", "src/script.ts"].map((f) => ({
        f,
        section: "core",
      })),
    },
    "all",
    () => {},
  );
  assert.deepEqual(result.linted, ["src/script.js"]);
  assert.equal(result.checked, 2);
  assert.ok(result.findings.some((x) => x.rule === "ESLint · no-dupe-else-if"));
});
