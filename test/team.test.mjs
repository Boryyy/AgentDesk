import test from "node:test";
import assert from "node:assert/strict";
import {
  assessment,
  employment,
  evaluate,
  feedback,
  staffing,
  stats,
  validateReport,
} from "../team.mjs";
import { specialist } from "../specialists.mjs";
import { agents } from "../catalog.mjs";
const job = (i, overrides = {}) => ({
  id: String(i),
  agent: "bugs",
  started: new Date(1000 * i).toISOString(),
  ended: new Date(1000 * i + 1).toISOString(),
  status: "completed",
  checked: 2,
  findings: [],
  ...overrides,
});
const roster = (jobs) => ({ ...staffing(), runs: [{ jobs }], disabled: [] });
test("three strikes stop assignments. Clean reports, cancellations, empty scopes and outages have distinct outcomes", () => {
  const jobs = [
    job(1),
    job(2, { status: "cancelled" }),
    job(3, { checked: 0 }),
    job(4),
    job(5, { status: "failed" }),
    job(6),
    job(7, { status: "queued", ended: null }),
    job(8, { agent: "tests", status: "running", ended: null }),
  ];
  const state = roster(jobs);
  assert.deepEqual(jobs.slice(0, 5).map(assessment), [
    "passed",
    "neutral",
    "neutral",
    "passed",
    "blocked",
  ]);
  const stopped = [];
  for (const id of ["6", "1", "4"])
    feedback(state, id, "rework", (x) => stopped.push(x));
  assert.equal(stats(state, "bugs").status, "Fired");
  assert.deepEqual(stopped, ["7"]);
  assert.equal(jobs[7].status, "running");
  employment(state, "bugs", "rehire", "New review cycle");
  assert.equal(stats(state, "bugs").sample, 0);
  assert.throws(() => feedback(state, "6", "useful"));
  assert.equal(state.decisions[0].action, "Rehired");
});
test("a pass breaks the streak and manual-only mode preserves the roster", () => {
  const jobs = [1, 2, 3, 4].map((i) =>
    job(i, { status: "failed", fault: "timeout" }),
  );
  jobs[1] = job(2);
  const state = roster(jobs);
  evaluate(state, jobs[3]);
  assert.equal(stats(state, "bugs").streak, 2);
  state.autoFire = false;
  feedback(state, "2", "rework");
  assert.equal(stats(state, "bugs").status, "Review due");
  feedback(state, "2", "useful");
  assert.equal(stats(state, "bugs").streak, 2);
});
test("report quality requires structured evidence and allows zero findings", () => {
  assert.throws(() => validateReport({ checked: 0, findings: [] }));
  assert.throws(() =>
    validateReport({ checked: 1, summary: "check", findings: [{}] }),
  );
  validateReport({ checked: 3, summary: "Three files parsed.", findings: [] });
});
const cases = {
  access: ["app.tsx", 'const page=<img src="logo.png"/>;'],
  seo: ["index.html", "<html><head></head></html>"],
  mobile: ["index.html", "<html><head></head></html>"],
  styles: ["x.css", "p{color:red;color:red}"],
  reliability: ["api.js", "try { test() } catch {}"],
  complexity: ["main.ts", "function foo(){" + "\n".repeat(170) + "}"],
  imports: ["main.mjs", 'import "./absent.mjs";'],
  api: ["app.js", 'app.get("/x",a);app.get("/x",b);'],
  language: ["lang.ts", 'const dict={"Hello {name}":"Hello"};'],
  schema: ["db.sql", "create table items (id integer);"],
  packages: ["package.json", '{"dependencies":{"foo":"*"}}'],
  release: ["app.js", "debugger;"],
  docs: ["guide.md", "[Read me](missing.md)"],
  media: ["view.tsx", 'const img=<img src="logo.png" alt="logo"/>;'],
  forms: ["app.tsx", "const page=<form><button>Send</button></form>;"],
  types: ["main.ts", "// @ts-ignore\nfoo()"],
};
test("AI-only specialists stay out of local checks", () => {
  const ai = agents.filter((a) => a.ai);
  assert.equal(ai.length, 12);
  assert.equal(new Set(agents.map((a) => a.id)).size, agents.length);
  for (const a of ai) {
    assert.ok(!cases[a.id]);
    assert.ok(a.brief.length > 80);
    assert.ok(a.group !== "Core");
  }
});
for (const a of agents.slice(4).filter((a) => !a.ai))
  test(a.name + " runs a focused local check", () => {
    const [f, src] = cases[a.id],
      files = [{ f, size: src.length }];
    const issues = [];
    const out = specialist({
      id: a.id,
      files,
      selected: files,
      read: () => src,
      report: (...args) => issues.push(args),
      progress: () => {},
    });
    assert.equal(out.checked, 1);
    assert.ok(issues.length > 0);
    assert.equal(issues[0][0], f);
  });
