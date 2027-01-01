import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { merge, pick, runCritical } from "../critical.mjs";
import { agents, checkSections, criticalPin } from "../catalog.mjs";
import { verify } from "../evidence.mjs";
import { validateReport } from "../team.mjs";

function setup(t, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-crit-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [f, text] of Object.entries({
    "src/auth/login.js": "export function login(u) {\n  return u;\n}\n",
    "src/billing/refund.js": "export function refund(a) {\n  return a;\n}\n",
    "src/util/strings.js": "export const trim = (s) => s.trim();\n",
    "src/auth/login.test.js": "test('x', () => {});\n",
    "README.md": "# Demo\n",
  })) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
  return {
    id: "critical",
    scope: "all",
    mode: "agent",
    brief: "",
    provider: { id: "codex", name: "Codex", model: "m", effort: "xhigh" },
    project: { id: "demo", name: "demo", root, ...extra },
  };
}
const file = (f, size = 100) => ({ f, size });

test("Critical Paths is an AI-only specialist with a pinned setting", () => {
  const a = agents.find((x) => x.id === "critical");
  assert.ok(a.ai);
  assert.deepEqual(criticalPin(), {
    provider: "codex",
    model: "gpt-6.3-astra",
    effort: "xhigh",
  });
  process.env.AGENTDESK_CRITICAL = "claude:fable:max";
  try {
    assert.deepEqual(criticalPin(), {
      provider: "claude",
      model: "fable",
      effort: "max",
    });
  } finally {
    delete process.env.AGENTDESK_CRITICAL;
  }
  assert.throws(
    () => checkSections({ id: "x", critical: ["../outside"] }),
    /critical paths/,
  );
  checkSections({ id: "x", critical: ["src/auth", "**/*.sql"] });
});

test("file choice ranks by path, honours the project's list and reports what did not fit", () => {
  const files = [
    file("src/auth/login.js"),
    file("src/billing/refund.js"),
    file("src/util/strings.js"),
    file("src/auth/login.test.js"),
    file("README.md"),
  ];
  const ranked = pick({}, files);
  assert.deepEqual(ranked.units, [
    ["src/auth/login.js", "src/billing/refund.js", "src/util/strings.js"],
  ]);
  assert.equal(ranked.listed, false);
  const listed = pick({ critical: ["src/util"] }, files);
  assert.deepEqual(listed.units, [["src/util/strings.js"]]);
  assert.ok(listed.listed);
  // Ranked files win when not everything fits.
  const tight = pick({}, [
    ...Array.from({ length: 96 }, (_, i) => file("lib/plain" + i + ".js")),
    file("zz/auth.js"),
  ]);
  assert.ok(tight.units.flat().includes("zz/auth.js"));
  assert.equal(tight.left.length, 1);
  // With no telling names, all source files are reviewed.
  assert.deepEqual(pick({}, [file("a.js"), file("b.py"), file("c.md")]).units, [
    ["a.js", "b.py"],
  ]);
  const many = pick(
    {},
    Array.from({ length: 150 }, (_, i) =>
      file("auth/f" + String(i).padStart(3, "0") + ".js"),
    ),
  );
  assert.equal(many.units.length, 12);
  assert.ok(many.units.every((u) => u.length <= 8));
  assert.equal(many.left.length, 150 - 96);
  const big = pick({}, [file("auth/a.js", 100000), file("auth/b.js", 90000)]);
  assert.equal(big.units.length, 2);
});

test("reports of one place merge, keep the graver level and name both reviewers", () => {
  const f = (line, level, title) => ({
    file: "a.js",
    line,
    level,
    title,
    detail: "d",
    next: "n",
  });
  const out = merge([
    {
      label: "unit 1 pass 1",
      findings: [f(10, "medium", "Missing owner check"), f(90, "low", "Other")],
    },
    { label: "unit 1 pass 2", findings: [f(12, "high", "No ownership check")] },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].level, "high");
  assert.deepEqual(out[0].by, ["unit 1 pass 1", "unit 1 pass 2"]);
});

test("a run reads each unit twice, searches for variants and survives a failed session", async (t) => {
  const task = setup(t);
  const prompts = [];
  let n = 0;
  const invoke = async (job, prompt, format, server, reads) => {
    prompts.push(prompt);
    const turn = ++n;
    assert.equal(job.provider.effort, "xhigh");
    if (turn === 2) throw Error("AI audit failed. Usage limit reached.");
    const variant = prompt.includes("same root cause");
    const target = variant ? "src/billing/refund.js" : "src/auth/login.js";
    reads.call("read_lines", { file: target, start: 1, end: 3 });
    return {
      usage: { input_tokens: 10, output_tokens: 2 },
      response: {
        summary: "Read.",
        limitations: "None.",
        tests: [],
        sources: [],
        findings: [
          {
            file: target,
            line: 2,
            level: "high",
            title: variant
              ? "Refund trusts the amount"
              : "Login trusts the user",
            detail: "No check.",
            next: "Add the check.",
          },
        ],
      },
    };
  };
  const result = await runCritical(
    task,
    new AbortController().signal,
    () => {},
    invoke,
  );
  // One unit, two passes, then one variant search for the high finding.
  assert.equal(prompts.length, 3);
  assert.ok(prompts[0].includes("follow the inputs"));
  assert.ok(prompts[1].includes("controls that must exist"));
  assert.ok(prompts[0].includes("- src/auth/login.js"));
  assert.ok(!prompts[0].includes("login.test.js"));
  assert.deepEqual(result.findings.map((f) => f.file).sort(), [
    "src/auth/login.js",
    "src/billing/refund.js",
  ]);
  assert.equal(result.evidence.sessions, 2);
  assert.equal(result.evidence.failed, 1);
  assert.deepEqual(result.evidence.usage, {
    input_tokens: 20,
    output_tokens: 4,
  });
  assert.match(result.review, /Usage limit reached/);
  assert.match(result.evidence.engine, /xhigh · full depth/);
  validateReport(result);
  verify(result);
});

test("a run fails when every session fails", async (t) => {
  const task = setup(t);
  await assert.rejects(
    runCritical(
      task,
      new AbortController().signal,
      () => {},
      async () => {
        throw Error("AI audit failed. Check the local Codex login.");
      },
    ),
    /Check the local Codex login/,
  );
});
