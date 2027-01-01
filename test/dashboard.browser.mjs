// Run locally with PLAYWRIGHT_CORE pointing to an installed playwright-core package.
// All dashboard traffic, including state and mutations, is served from fixtures.
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { agents } from "../catalog.mjs";
const stamp = "2026-10-25T00:30:00Z";
const row = {
  file: "src/api.test.js",
  section: "api",
  title: "Check API",
  line: 3,
  level: "high",
  detail: "Report text",
};
const project = {
  id: "sandbox",
  name: "Sandbox",
  root: "/demo",
  sections: [{ id: "api" }, { id: "tests" }],
  areas: [
    { id: "api", name: "Z".repeat(79), icon: "cpu" },
    { id: "tests", name: "Tests", icon: "cpu" },
  ],
};
function run(id, scope, issues, agent = "tests") {
  return {
    id,
    project: project.id,
    root: project.root,
    time: stamp,
    scope,
    mode: "local",
    jobs: [
      {
        id: "j" + id,
        agent,
        status: "completed",
        checked: 1,
        started: stamp,
        ended: "2026-10-25T01:30:00Z",
        findings: issues,
        context: ["one line"],
        evidence: { kind: "source", omitted: 0, bytes: 20 },
      },
    ],
  };
}
function fixture() {
  const audit = run("audit", "api", [row, row, row, row], "bugs");
  audit.mode = "agent";
  audit.verification = {
    status: "running",
    total: 4,
    items: {
      "jaudit:0": { lead: true, verdict: "confirmed" },
      "jaudit:1": { lead: true, verdict: "refuted" },
      "jaudit:2": { lead: false, verdict: "confirmed" },
    },
  };
  const archived = run("old", "gone", [row]);
  archived.root = "/old";
  const state = {
    agents,
    token: "fixture",
    projects: [structuredClone(project)],
    workers: 7,
    providers: [{ id: "codex", name: "Codex", tunable: true, native: true }],
    disabled: [],
    employment: {},
    team: agents.map((a) => ({ agent: a.id, status: "Healthy", revision: 0 })),
    resolved: { jaudit: [3] },
    decisions: [],
    runs: [
      audit,
      run("tests", "tests", []),
      run("api", "all", [row]),
      archived,
    ],
  };
  return state;
}
test(
  "dashboard with intercepted state and mutations",
  {
    skip:
      !process.env.PLAYWRIGHT_CORE &&
      "Set PLAYWRIGHT_CORE to run this local Chrome fixture.",
  },
  async (t) => {
    const { chromium } = createRequire(import.meta.url)(
      process.env.PLAYWRIGHT_CORE,
    );
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
    });
    t.after(() => browser.close());
    const p = await browser.newPage({
      viewport: { width: 375, height: 667 },
      timezoneId: "Europe/Oslo",
    });
    p.setDefaultTimeout(3500);
    const errors = [],
      posts = [];
    let state = fixture(),
      delta,
      holdStart,
      holdPlan,
      failState = false,
      rejectStart = false;
    p.on("pageerror", (err) => errors.push(err.message));
    p.on("console", (msg) => {
      if (
        msg.type() === "error" &&
        !msg.text().includes("Failed to load resource")
      )
        errors.push(msg.text());
    });
    await p.addInitScript(() => {
      const schedule = window.setInterval;
      window.setInterval = (fn, ms) => (ms === 1300 ? 0 : schedule(fn, ms));
    });
    await p.route("**/*", async (route) => {
      const url = new URL(route.request().url()),
        path = url.pathname;
      if (path === "/api/state") {
        if (failState) return route.fulfill({ status: 503, json: {} });
        if (delta) {
          assert.equal(route.request().headers()["x-agentdesk-delta"], "1");
          return route.fulfill({ json: delta, headers: { etag: '"2"' } });
        }
        return route.fulfill({ json: state, headers: { etag: '"1"' } });
      }
      if (path.startsWith("/api/evidence/"))
        return route.fulfill({
          json: {
            checked: 30000,
            entries: Array.from({ length: 30000 }, (_, i) => ({
              path: "src/test" + i + ".js",
            })),
            skipped: [],
            evidence: { inventorySize: 30000, kind: "source" },
          },
        });
      if (path.startsWith("/api/")) {
        const body = route.request().postDataJSON();
        posts.push([path, body]);
        if (path === "/api/start" && holdStart) await holdStart.promise;
        if (path === "/api/start" && rejectStart) return route.abort();
        if (path === "/api/plan" && holdPlan) await holdPlan.promise;
        return route.fulfill({ json: { id: "new", agents: ["bugs"] } });
      }
      if (path.endsWith(".svg"))
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" />',
        });
      const file = path === "/" ? "/index.html" : path;
      return route.fulfill({
        contentType: file.endsWith(".js")
          ? "text/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : "text/html",
        body: await readFile(new URL("../public" + file, import.meta.url)),
      });
    });
    const click = (s) => p.locator(s).first().click();
    const ev = (fn) => p.evaluate(fn);
    await p.goto("http://localhost/#manager");
    await p.waitForSelector(".railMetric");
    assert.equal(await p.locator(".count").textContent(), "2");
    assert.match(await p.locator(".leadbar").textContent(), /7/);
    assert.equal(await p.locator("[data-act=stopRun]").count(), 1);
    assert.equal(
      await ev(() => document.querySelector("#sidebar").inert),
      true,
    );
    await click("header [data-act=menu]");
    assert.equal(await ev(() => document.activeElement.dataset.act), "project");
    await p.keyboard.press("Escape");
    assert.equal(await ev(() => document.activeElement.dataset.act), "menu");
    await click("[data-act=runLevel][data-id=high]");
    assert.equal(await p.locator("dialog .issue").count(), 1);
    await p.keyboard.press("Escape");
    await ev(() => go("runs"));
    assert.match(
      await p.locator(".tr[data-id=jold]").textContent(),
      /Archived checkout \/old/,
    );
    await click(".tr[data-id=jaudit]");
    assert.equal(
      await p.locator("#dialogTitle").textContent(),
      agents.find((a) => a.id === "bugs").name,
    );
    await ev(() => {
      document.querySelector("details").open = true;
      document.querySelector("dialog [data-act=copy]").focus();
      window.before = document.querySelector(".tr");
      window.report = document.querySelector("dialog .issue");
    });
    delta = {
      progressOnly: true,
      patches: [{ run: "audit", progress: { done: 1, total: 3 } }],
    };
    await ev(() => sync());
    assert.ok(
      await ev(
        () =>
          window.before === document.querySelector(".tr") &&
          window.report === document.querySelector("dialog .issue") &&
          document.querySelector("details").open &&
          document.activeElement.dataset.act === "copy",
      ),
    );
    delta = null;
    state.runs[0].jobs[0].feedback = "useful";
    await ev(() => sync(true));
    assert.ok(
      await ev(
        () =>
          document.querySelector("details").open &&
          document.activeElement.dataset.act === "copy",
      ),
    );
    assert.equal(
      await p.locator("[data-rating=useful]").getAttribute("aria-pressed"),
      "true",
    );
    await click("dialog [data-act=files]");
    await p.waitForSelector("#fileQuery");
    assert.equal(await p.locator(".fileRow").count(), 50);
    await p.fill("#fileQuery", "TEST29999");
    assert.equal(await p.locator(".fileRow").count(), 1);
    await p.keyboard.press("Escape");
    await ev(() => go("section", "api"));
    for (const width of [320, 375, 616, 775, 1024, 1280]) {
      await p.setViewportSize({ width, height: 660 });
      const layout = await ev(() => [
        document.documentElement.scrollWidth,
        document.querySelector(".heading button").getBoundingClientRect().right,
        document.querySelector(".tr .badge").getBoundingClientRect().right,
      ]);
      assert.ok(
        layout.every((v) => v <= width),
        JSON.stringify({ width, layout }),
      );
    }
    await p.setViewportSize({ width: 320, height: 120 });
    const ai = agents.find((a) => a.ai);
    await p.evaluate((id) => startForm(id), ai.id);
    assert.equal(await p.inputValue("#mode"), "agent");
    assert.deepEqual(
      await ev(() =>
        new FormData(document.querySelector("form")).getAll("agent"),
      ),
      [ai.id],
    );
    assert.equal(await p.locator(".choices img").count(), 0);
    assert.equal(
      await ev(
        () => getComputedStyle(document.querySelector(".actions.end")).position,
      ),
      "static",
    );
    assert.equal(
      await ev(
        () => getComputedStyle(document.querySelector(".dialogTitle")).position,
      ),
      "static",
    );
    await p.setViewportSize({ width: 375, height: 400 });
    await p.fill("#brief", "Please keep this");
    await click("#runForm [data-act=project]");
    await p.keyboard.press("Escape");
    assert.equal(await p.inputValue("#brief"), "Please keep this");
    await click("#runForm [data-act=project]");
    await click("[data-act=choose]");
    assert.equal(await p.inputValue("#brief"), "Please keep this");
    assert.equal(await p.inputValue("#mode"), "agent");
    state.projects[0].root = "/other";
    await ev(() => sync(true));
    assert.ok(await p.locator("button[type=submit]").isDisabled());
    assert.match(await p.locator("#feedback").textContent(), /project changed/);
    state = fixture();
    state.disabled = ["bugs", "types"];
    await ev(async () => {
      await sync(true);
      startForm("tests", { scope: "gone", mode: "deep" });
    });
    assert.equal(await p.inputValue("#section"), "");
    assert.ok(await p.locator("button[type=submit]").isDisabled());
    assert.equal(await p.locator("#deepHint [data-act=nav]").count(), 1);
    state.disabled = [];
    await ev(async () => {
      await sync(true);
      startForm("tests");
    });
    holdPlan = Promise.withResolvers();
    await click("[data-act=suggest]");
    await p.selectOption("#mode", "agent");
    await click("[data-act=pickGroup][data-id=None]");
    await p.check("input[name=agent][value=tests]");
    holdPlan.resolve();
    await p.waitForSelector("[data-act=suggest]:enabled", {
      state: "attached",
    });
    assert.deepEqual(
      await ev(() =>
        new FormData(document.querySelector("form")).getAll("agent"),
      ),
      ["tests"],
    );
    holdStart = Promise.withResolvers();
    rejectStart = true;
    await click("button[type=submit]");
    await ev(() => {
      document.querySelector("#effort").dispatchEvent(new Event("change"));
      document.querySelector("form").requestSubmit();
    });
    assert.ok(await p.locator("button[type=submit]").isDisabled());
    holdStart.resolve();
    await p.waitForSelector("button[type=submit]:enabled");
    rejectStart = false;
    await click("button[type=submit]");
    await p.waitForSelector("dialog", { state: "hidden" });
    const starts = posts.filter((x) => x[0] === "/api/start").map((x) => x[1]);
    assert.equal(starts.length, 2);
    assert.ok(starts[0].requestId);
    assert.equal(starts[0].requestId, starts[1].requestId);
    await ev(() => go("overview"));
    await click("[data-act=agent][data-id=bugs]");
    state.disabled = ["bugs"];
    state.team.find((t) => t.agent === "bugs").revision = 1;
    await ev(() => sync(true));
    await click("dialog [data-act=toggle]");
    assert.match(
      await p.locator("#feedback").textContent(),
      /Staffing changed/,
    );
    assert.equal(posts.filter((x) => x[0] === "/api/agent").length, 0);
    await p.keyboard.press("Escape");
    failState = true;
    await click("[data-act=pause]");
    await p.waitForFunction(() =>
      document
        .querySelector("#toast")
        .textContent.includes("Could not refresh"),
    );
    assert.equal(
      await ev(
        () => date("2026-10-25T00:30:00Z") !== date("2026-10-25T01:30:00Z"),
      ),
      true,
    );
    failState = false;
    state.storageError = "Saving history failed";
    await ev(async () => {
      await sync(true);
      go("agents");
    });
    assert.match(
      await p.locator("main .notice").textContent(),
      /Saving history failed/,
    );
    assert.ok(await p.locator(".globalNotice").isVisible());
    assert.ok(
      await ev(() =>
        proofPanel({
          run: { time: "2026-10-24T00:00:00Z" },
          started: "2026-10-24T00:00:01Z",
          status: "running",
        }).includes("data-clock"),
      ),
    );
    assert.match(
      await ev(() =>
        jobTime({ status: "cancelled", run: { time: "2026-10-24T00:00:00Z" } }),
      ),
      /Started — · Queued/,
    );
    assert.deepEqual(errors, []);
  },
);
