import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

// Use the same order as the deferred scripts in index.html. Keep initialization
// offline and drive synchronization explicitly with synthetic server responses.
function dashboard() {
  const element = { dataset: {}, addEventListener() {}, setAttribute() {} };
  const app = vm.createContext({
    URLSearchParams,
    location: { hash: "", search: "" },
    localStorage: {},
    window: element,
    document: {
      ...element,
      body: { classList: { toggle() {} } },
      querySelector: () => element,
      querySelectorAll: () => [],
    },
    matchMedia: () => element,
    setInterval() {},
    fetch: () => new Promise(() => {}),
  });
  const run = (source) => vm.runInContext(source, app);
  for (const file of ["team.js", "evidence.js", "app.js"])
    run(readFileSync(new URL("../public/" + file, import.meta.url), "utf8"));
  run("render=()=>{}");
  return { app, run };
}
function response(tag, body) {
  return {
    status: 200,
    ok: true,
    headers: { get: () => tag },
    json: async () => body,
  };
}
const state = {
  projects: [{ id: "demo", root: "/work", areas: [] }],
  runs: [],
};
test("a superseded response cannot replace the accepted ETag or dashboard", async () => {
  const { app, run } = dashboard();
  const delayed = Promise.withResolvers();
  const started = Promise.withResolvers();
  app.fetch = async () => response("baseline", state);
  await run("sync(true)");
  app.fetch = async () => ({
    ...response("old"),
    json() {
      started.resolve();
      return delayed.promise;
    },
  });
  const old = run("sync(true)");
  await started.promise;
  assert.equal(run("etag"), "baseline");
  app.fetch = async () => response("fresh", { ...state, workers: 7 });
  assert.ok(await run("sync(true)"));
  delayed.resolve({ ...state, workers: 1 });
  assert.equal(await old, false);
  assert.equal(run("etag"), "fresh");
  assert.equal(run("data.workers"), 7);
  app.fetch = async () => ({ status: 304 });
  assert.ok(await run("sync()"));
  assert.equal(run("etag"), "fresh");
  app.fetch = async () =>
    response("bad", Promise.reject(Error("malformed body")));
  assert.equal(await run("sync()"), false);
  assert.equal(run("etag"), "fresh");
});
test("custom tests sections, retained audits and checkout history keep separate coverage", async () => {
  const { app, run } = dashboard();
  const scan = (id, scope, mode, findings, root = "/work") => ({
    id,
    root,
    project: "demo",
    scope,
    mode,
    jobs: [
      {
        id: "j" + id,
        agent: "tests",
        checked: 1,
        status: "completed",
        findings,
      },
    ],
  });
  const finding = {
    section: "api",
    level: "high",
    title: "older unreviewed issue",
  };
  const runs = [
    scan(1, "tests", "local", []),
    scan(2, "all", "local", [finding]),
    scan(3, "api", "agent", []),
    scan(4, "api", "agent", [finding, finding, finding, finding]),
    scan(5, "all", "agent", [finding], "/archive"),
  ];
  runs[3].verification = {
    items: {
      "j4:0": { lead: true, verdict: "confirmed" },
      "j4:1": { lead: false },
      "j4:2": { lead: true, verdict: "refuted" },
    },
  };
  const snapshot = {
    projects: [
      { ...state.projects[0], sections: [{ id: "api" }, { id: "tests" }] },
    ],
    runs,
    resolved: { j4: [3] },
  };
  app.fetch = async () => response("custom", structuredClone(snapshot));
  await run("sync(true)");
  assert.equal(
    run("current().filter(visibleOpen).map(f=>f.j.id).join()"),
    "j2,j4",
  );
  assert.equal(run("jobs(true).length"), 5);
  assert.equal(run("jobs().length"), 4);
  delete snapshot.projects[0].sections;
  app.fetch = async () => response("standard", snapshot);
  await run("sync(true)");
  assert.equal(
    run("current().filter(visibleOpen).map(f=>f.j.id).join()"),
    "j4",
  );
});
test("worker deltas update progress without invalidating current reports", async () => {
  const { app, run } = dashboard();
  const snapshot = {
    ...state,
    runs: [
      {
        id: "r",
        project: "demo",
        root: "/work",
        jobs: [{ id: "j", status: "running" }],
        verification: { status: "running" },
      },
    ],
  };
  app.fetch = async () => response("full", snapshot);
  await run("sync(true)");
  run("const before=current();render=()=>{throw Error('Unrelated render')}");
  app.fetch = async (_, options) => {
    assert.equal(options.headers["If-None-Match"], "full");
    assert.equal(options.headers["X-AgentDesk-Delta"], "1");
    return response("patch", {
      progressOnly: true,
      patches: [
        { run: "r", job: "j", progress: { done: 3 } },
        { run: "r", progress: { done: 2 } },
      ],
    });
  };
  assert.ok(await run("sync()"));
  assert.ok(run("before===current()"));
  assert.equal(run("jobs()[0].progress.done"), 3);
  assert.equal(run("runs()[0].verification.progress.done"), 2);
  assert.equal(run("etag"), "patch");
});

test("employment boundaries and interrupted durations use recorded state", () => {
  const { run } = dashboard();
  assert.ok(
    run(
      'currentEmployment({sinceSequence:4, since:"later"}, {sequence:5, started:"earlier"})',
    ),
  );
  assert.ok(!run("currentEmployment({sinceSequence:4}, {sequence:4})"));
  assert.equal(run("elapsed({interrupted:true})"), "Unknown after restart");
});
