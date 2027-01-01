import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { staffing, finish, stats, evaluate } from "../team.mjs";

const root = path.resolve(import.meta.dirname, "..");
const start = {
  project: "p",
  scope: "all",
  mode: "local",
  agents: ["bugs", "styles"],
  brief: "",
};
const ai = { ...start, mode: "agent", provider: "codex" };
function audit(dir, id, more = {}) {
  return {
    id,
    project: "p",
    root: dir,
    mode: "agent",
    provider: "codex",
    scope: "all",
    jobs: [
      {
        id: randomUUID(),
        agent: "bugs",
        status: "completed",
        findings: [{ file: "example.js", line: 1 }],
      },
    ],
    ...more,
  };
}

// Isolate both history and provider discovery. The simulated verifier deliberately
// returns success after cancellation to exercise the server's race handling.
async function panel(t, seed = () => ({})) {
  const scratch = path.join(root, ".test");
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, "panel-"));
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, "exit");
      child.kill();
      await stopped;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  for (const name of fs.readdirSync(root).filter((n) => n.endsWith(".mjs")))
    fs.copyFileSync(path.join(root, name), path.join(dir, name));
  const project = path.join(dir, "fixture"),
    data = path.join(dir, ".test", "instance"),
    db = path.join(data, "history.json");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "example.js"), "export const ok=true;");
  fs.writeFileSync(path.join(project, "example.css"), ".a { color:red; }");
  fs.writeFileSync(
    path.join(dir, "projects.json"),
    JSON.stringify([{ id: "p", name: "Project", root: project }]),
  );
  fs.mkdirSync(path.join(data, "evidence"), { recursive: true });
  fs.writeFileSync(db, JSON.stringify(seed(project, data)));
  fs.writeFileSync(
    path.join(dir, "providers.mjs"),
    `
    export const dataDir=null, discover=()=>[],choose=(_,id)=>({id,name:"Test",tunable:id==="codex"}),publicProviders=x=>x,codexEnv=()=>({});
  `,
  );
  fs.writeFileSync(
    path.join(dir, "verify.mjs"),
    `
    import {parentPort as port,workerData as task} from "node:worker_threads";
    import fs from "node:fs";
    if(fs.existsSync("fail")) throw Error("verification failed");
    const progress=setInterval(()=>port.postMessage({progress:{done:1,total:2}}),40);
    port.on("message",()=>{
      clearInterval(progress);
      port.postMessage({result:{items:[{key:"late"}]}});
      port.close();
    });
  `,
  );
  fs.writeFileSync(
    path.join(dir, "agent-run.mjs"),
    `
    export {model,effort} from "./review.mjs";
    import {parentPort as port, workerData as task} from "node:worker_threads";
    import {audit} from "./evidence.mjs";
    import fs from "node:fs";
    if(port && task.brief==="gated"){
      const gate=setInterval(()=>{
        if(!fs.existsSync("release"))return;
        clearInterval(gate);
        port.postMessage({checked:1,summary:"fixture", findings:[{file:"example.js",line:1,title:"Example",level:"low",detail:"Fixture"}],
          ...audit({engine:"fixture",kind:"fixture",items:["example.js"],scanMs:1,inventorySize:1})});
      },20);
    } else if(port)port.postMessage({fault:"report",error:"Incomplete report"});
  `,
  );
  child = spawn(process.execPath, ["server.mjs", "--test-panel"], {
    cwd: dir,
    windowsHide: true,
    env: {
      ...process.env,
      AGENTDESK_WORKERS: "3",
      AGENTDESK_TEST_PORT: "0",
      AGENTDESK_CODEX_MODEL: "local-fixture",
    },
  });
  let errors = "";
  child.stderr.on("data", (b) => (errors += b));
  const [out] = await once(child.stdout, "data", {
    signal: AbortSignal.timeout(15000),
  }).catch((e) => {
    throw Error(errors || e.message);
  });
  const url = out.toString().trim() + "/api/";
  const state = async () => (await fetch(url + "state")).json();
  const { token } = await state();
  async function post(action, body, status = 200) {
    const res = await fetch(url + action, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-AgentDesk": token },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    assert.equal(res.status, status, action + " " + JSON.stringify(json));
    return json;
  }
  async function until(check) {
    for (let i = 0; i < 300; i++) {
      const s = await state();
      if (check(s)) return s;
      await wait(40);
    }
    assert.fail("Timed out waiting for state. " + errors);
  }
  return { post, state, until, db, dir, url, data };
}

test("rejected runs stay out of the queue, retries are idempotent, and local workers share an inventory", async (t) => {
  const { post, state, db, until } = await panel(t);
  assert.equal((await state()).workers, 3);
  await post("pause", { paused: true });
  await post("start", { ...ai, verify: "false" }, 400);
  await post("start", { ...ai, provider: "other", model: "tuned" }, 400);
  await post("start", { ...start, root: "old-root" }, 400);
  fs.mkdirSync(db + ".tmp");
  await post("start", start, 400);
  assert.equal((await state()).runs.length, 0);
  assert.ok((await state()).storageError);
  fs.rmdirSync(db + ".tmp");
  const request = { ...start, requestId: randomUUID() };
  const { id } = await post("start", request);
  assert.equal((await post("start", request)).id, id);
  assert.equal((await state()).runs.length, 1);
  for (const job of ["missing", null, "", false])
    await post("stop", { run: id, job }, 400);
  assert.ok((await state()).runs[0].jobs.every((j) => j.status === "queued"));
  await post("pause", { paused: false });
  const result = await until((s) => s.runs[0].jobs.every((j) => j.ended));
  assert.deepEqual(
    result.runs[0].jobs.map((j) => j.error || j.status),
    ["completed", "completed"],
  );
  await post("stop", { run: id }, 400);
  assert.equal(JSON.parse(fs.readFileSync(db)).runs.length, 1);
  await post("start", { ...ai, agents: ["bugs"] });
  const failed = await until((s) => s.runs[0].jobs[0].status === "failed");
  assert.equal(failed.runs[0].jobs[0].fault, "report");
  assert.equal(failed.runs[0].model, "local-fixture");
  assert.equal(failed.team.find((a) => a.agent === "bugs").streak, 1);
});

test("verification obeys pause and capacity, sends deltas and retains prior results across cancellation and failure", async (t) => {
  const old = {
    status: "completed",
    commit: "previous",
    items: [{ key: "original" }],
  };
  const { post, state, until, dir, url } = await panel(t, (p) => ({
    paused: true,
    runs: [
      audit(p, "new"),
      audit(p, "old", { verification: old }),
      audit(p, "moved", { realRoot: "changed" }),
    ],
  }));
  await post("verify", { run: "moved" }, 400);
  for (const run of ["old", "new"]) await post("verify", { run });
  assert.ok(
    (await state()).runs
      .slice(0, 2)
      .every((r) => r.verification.status === "queued"),
  );
  await post("pause", { paused: false });
  const first = await fetch(url + "state");
  const base = await first.json();
  assert.equal(base.runs[1].verification.status, "running");
  assert.equal(base.runs[0].verification.status, "queued");
  await until((s) => s.runs[1].verification.progress);
  await wait(80);
  const delta = await fetch(url + "state", {
    headers: {
      "If-None-Match": first.headers.get("etag"),
      "X-AgentDesk-Delta": "1",
    },
  });
  const body = await delta.json();
  assert.equal(body.progressOnly, true);
  assert.equal(body.patches[0].run, "old");
  await post("stop", { run: "old" });
  const cancelled = await until(
    (s) => s.runs[0].verification.status === "running",
  );
  assert.equal(cancelled.runs[1].verification.status, "cancelled");
  assert.deepEqual(cancelled.runs[1].verification.items, old.items);
  await post("stop", { run: "new" });
  assert.equal(
    (await until((s) => s.runs[0].verification.status === "cancelled")).runs[0]
      .verification.items,
    undefined,
  );
  fs.writeFileSync(path.join(dir, "fail"), "");
  await post("verify", { run: "old" });
  const failed = (
    await until((s) => s.runs[1].verification.status === "failed")
  ).runs[1].verification;
  assert.deepEqual(failed.items, old.items);
  assert.equal(failed.commit, old.commit);
});

test("staffing revisions protect rehires, restart recovery uses last recorded work", async (t) => {
  const pulse = "2026-01-01T12:00:00Z";
  const { post, state } = await panel(t, (p) => ({
    paused: true,
    runs: [
      audit(p, "interrupted", {
        jobs: [{ id: "j", status: "running", agent: "bugs", pulse }],
      }),
    ],
  }));
  assert.equal((await state()).runs[0].jobs[0].ended, pulse);
  const action = {
    agent: "bugs",
    action: "fire",
    reason: "Testing",
    revision: 0,
  };
  await post("employment", action);
  await post("employment", { ...action, action: "rehire", revision: 1 });
  await post("start", start);
  await post("employment", action, 400);
  await post("agent", { agent: "bugs", enabled: false, revision: 0 }, 400);
  assert.equal((await state()).runs[0].jobs[0].status, "queued");
});

test("pruning waits for a durable snapshot, protects verification and retries removal", async (t) => {
  const job = randomUUID();
  let log;
  const { post, state, db } = await panel(t, (p, data) => {
    log = path.join(data, "evidence", job + ".json");
    fs.writeFileSync(log, "{}");
    const runs = Array.from({ length: 100 }, (_, i) => audit(p, String(i)));
    runs[98].jobs[0] = { id: job, status: "completed", evidence: {} };
    return { runs, paused: true, resolved: { [job]: [0] } };
  });
  await post("verify", { run: "99" });
  const a = await post("start", start),
    b = await post("start", start);
  await post("stop", { run: a.id });
  fs.mkdirSync(db + ".tmp");
  await post("stop", { run: b.id }, 400);
  assert.ok(fs.existsSync(log));
  assert.ok(JSON.parse(fs.readFileSync(db)).resolved[job]);
  fs.rmdirSync(db + ".tmp");
  fs.unlinkSync(log);
  fs.mkdirSync(log);
  await post("pause", { paused: true });
  const s = await state();
  assert.equal(s.runs.length, 101);
  assert.equal(s.runs.at(-1).verification.status, "queued");
  assert.equal(s.resolved[job], undefined);
  assert.ok(s.cleanup.includes(job));
  fs.rmdirSync(log);
  fs.writeFileSync(log, "{}");
  await post("stop", { run: "99" });
  assert.equal((await state()).runs.length, 100);
  assert.equal(fs.existsSync(log), false);
});

test("a backward clock change cannot turn two strikes and a pass into automatic dismissal", () => {
  const jobs = [],
    s = { ...staffing(), runs: [{ jobs }], disabled: [] };
  for (const [time, status] of [
    [5, "failed"],
    [6, "failed"],
    [1, "completed"],
    [2, "failed"],
  ]) {
    const j = {
      agent: "bugs",
      id: String(time),
      status,
      checked: 1,
      fault: "report",
    };
    jobs.push(j);
    finish(s, j, new Date(time * 1000).toISOString());
    evaluate(s, j);
  }
  assert.equal(stats(s, "bugs").streak, 1);
  assert.equal(stats(s, "bugs").status, "Watch");
});

test("empty sections skip repository metadata and generate no AI prompt", async () => {
  const { run, plan } = await import("../check.mjs");
  const task = {
    scope: "empty",
    project: { id: "demo", root },
    snapshot: {
      dir: root,
      repo: true,
      files: [{ section: "other", f: "example.js" }],
      trackedSecrets: [],
    },
  };
  assert.ok(!plan(task).includes("security"));
  for (const mode of ["local", "codex"]) {
    const result = run({ ...task, id: "security", mode });
    assert.equal(result.checked, 0);
    assert.equal(result.prompt, undefined);
  }
});

test("cancelling the last waiting job queues verification exactly once while paused", async (t) => {
  const { post, state, until, dir } = await panel(t);
  const { id } = await post("start", {
    ...ai,
    brief: "gated",
    agents: ["bugs", "styles", "performance", "tests"],
  });
  await post("pause", { paused: true });
  fs.writeFileSync(path.join(dir, "release"), "");
  const ready = await until((s) =>
    s.runs[0].jobs.slice(0, 3).every((j) => j.status === "completed"),
  );
  const job = ready.runs[0].jobs[3].id;
  await post("stop", { run: id, job });
  assert.equal((await state()).runs[0].verification.status, "queued");
  await post("pause", { paused: false });
  await until((s) => s.runs[0].verification.progress);
  const second = await post("start", {
    ...ai,
    brief: "gated",
    agents: ["bugs"],
  });
  await until((s) => s.runs[0].verification?.status === "queued");
  await post("stop", { run: id });
  const result = await until(
    (s) => s.runs[0].verification?.status === "running",
  );
  assert.equal(result.runs[1].verification.status, "cancelled");
  await post("stop", { run: second.id });
  await until((s) => s.runs[0].verification.status === "cancelled");
  await post("pause", { paused: true });
  const third = await post("start", ai);
  await post("stop", { run: third.id });
  assert.equal((await state()).runs[0].verification, undefined);
});

test("worker completion survives a failed save and retries without losing reports", async (t) => {
  const { post, state, until, dir, db } = await panel(t);
  await post("start", {
    ...ai,
    brief: "gated",
    agents: ["bugs"],
    verify: false,
  });
  fs.mkdirSync(db + ".tmp");
  fs.writeFileSync(path.join(dir, "release"), "");
  const result = await until((s) => s.storageError && s.runs[0].jobs[0].ended);
  assert.equal(result.runs[0].jobs[0].status, "completed");
  fs.rmdirSync(db + ".tmp");
  await until((s) => !s.storageError);
  assert.equal(
    JSON.parse(fs.readFileSync(db)).runs[0].jobs[0].status,
    "completed",
  );
  assert.equal((await state()).runs[0].verification, undefined);
});
