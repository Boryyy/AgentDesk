import { test } from "node:test";
import assert from "node:assert/strict";

const projects = [
  { id: "one", name: "two" },
  { id: "two", name: "Demo" },
];
const state = {
  projects,
  disabled: [],
  employment: {},
  team: [{ agent: "bugs", revision: 4 }],
  runs: ["latest", "older"].map((id) => ({
    id,
    jobs: [{ id: "job", agent: "bugs" }],
    verification: { status: id },
  })),
};
let invocation = 0;
async function command(t, ...args) {
  const previous = process.argv;
  const requests = [],
    output = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/state")) return Response.json(state);
    requests.push({ url, body: JSON.parse(options.body) });
    return Response.json({});
  });
  t.mock.method(console, "log", (...args) => output.push(args));
  t.mock.method(console, "table", (...args) => output.push(args));
  process.argv = ["node", "control.mjs", ...args];
  try {
    await import("../control.mjs?call=" + ++invocation);
    return { requests, output };
  } catch (error) {
    assert.deepEqual(requests, []);
    assert.deepEqual(output, []);
    throw error;
  } finally {
    process.argv = previous;
    t.mock.restoreAll();
  }
}
test("commands default only missing run IDs and never redirect invalid IDs", async (t) => {
  for (const cmd of ["verify", "evidence", "report", "verdicts"]) {
    for (const id of ["typo", "", "expired"])
      await assert.rejects(command(t, cmd, id), /Run not found/);
  }
  assert.equal((await command(t, "verify")).requests[0].body.run, "latest");
  assert.equal(
    (await command(t, "verify", "older")).requests[0].body.run,
    "older",
  );
  assert.equal(
    JSON.parse((await command(t, "report", "older")).output[0][0]).id,
    "older",
  );
  assert.equal((await command(t, "verdicts")).output[0][0], "latest");
});
test("project IDs win, review tuning reaches the server and incompatible commands reject flags", async (t) => {
  for (const order of [projects, [...projects].reverse()]) {
    state.projects = order;
    for (const cmd of ["audit", "deep", "review", "run"]) {
      assert.equal(
        (await command(t, cmd, "two", "all", "bugs")).requests[0].body.project,
        "two",
      );
    }
  }
  const { requests } = await command(
    t,
    "review",
    "Demo",
    "all",
    "bugs",
    "--provider",
    "claude",
    "--model",
    "test-model",
    "--effort",
    "max",
  );
  assert.deepEqual(requests[0].body, {
    project: "two",
    agents: ["bugs"],
    scope: "all",
    provider: "claude",
    mode: "codex",
    model: "test-model",
    effort: "max",
    brief: "",
  });
  await assert.rejects(
    command(t, "run", "two", "--model", "test"),
    /Use --model/,
  );
  await assert.rejects(command(t, "review", "two", "--effort"), /Specify/);
  state.projects = [...projects, { id: "three", name: "Demo" }];
  await assert.rejects(command(t, "review", "Demo"), /Unknown project/);
  assert.equal(
    (await command(t, "fire", "bugs", "reason")).requests[0].body.revision,
    4,
  );
});
