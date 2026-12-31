import test from "node:test";
import assert from "node:assert/strict";
import { analyze, run } from "../check.mjs";
import { area, confidential, inventory } from "../catalog.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const demo = { name: "Example", layout: "platform" };
function inspect(source, id = "bugs") {
  const results = [];
  analyze("demo.ts", source, id, (file, line, level, title, detail, column) =>
    results.push({ file, line, level, title, detail, column }),
  );
  return results;
}
test("distinguishes conflicting and repeated object keys, with columns", () => {
  const result = inspect("const a={x:1,x:1,x:2};");
  assert.deepEqual(
    result.map((x) => x.level),
    ["info", "warning"],
  );
  assert.ok(result[1].column > result[0].column);
});
test("recognizes syntax errors and unreachable code without running it", () => {
  assert.ok(inspect("const a = ;").some((x) => x.level === "error"));
  assert.equal(
    inspect('function f(){return;throw Error("do not execute")}')[0].title,
    "Unreachable statement",
  );
  assert.equal(inspect("const obj={a:1,b:2}").length, 0);
});
test("test markers are parsed, excluding comments", () => {
  assert.equal(
    inspect(
      '// test.only()\ntest.skip("example",()=>{}); test("skip",{skip:true},()=>{})',
      "tests",
    ).length,
    2,
  );
});
test("Platform areas exclude bundled third-party code", () => {
  assert.equal(area(demo, "src/routes/admin-money.mjs"), "billing");
  assert.equal(area(demo, "src/routes/admin.mjs"), "admin");
  assert.equal(area(demo, "src/routes/portal.mjs"), "portal");
  assert.equal(area(demo, "status/uptime-kuma/test/unit.js"), undefined);
  assert.equal(area(demo, "web/src/App.tsx"), "site");
  assert.equal(area(demo, "status/web/src/main.ts"), "status");
  assert.equal(area(demo, "test/admin.test.mjs"), "tests");
  assert.ok(confidential("prod/.env.local"));
  assert.ok(!confidential(".env.example"));
});
test("scope, local-only output and optional AI context boundaries", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = { ...demo, root };
  for (const [f, code] of Object.entries({
    "src/admin.mjs": "export const ok=true;",
    "src/config.mjs": 'const danger="FAKE_PRIVATE";',
    "src/secrets/file.js": 'const x="FAKE_PRIVATE"',
    ".env": "FAKE_PRIVATE",
    "test/admin.test.mjs": 'test.only("admin",()=>{})',
    "test/billing.test.mjs": 'test.skip("money",()=>{})',
    "node_modules/pkg/index.js": "FAKE_PRIVATE",
    "web/src/main.js": "const site = true;",
  })) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), code);
  }
  assert.equal(inventory(project).files.length, 5);
  const check = (id, scope = "all", mode = "local") =>
    run({ project, id, scope, mode, brief: "check" });
  assert.equal(check("bugs", "admin").checked, 1);
  assert.equal(check("tests", "admin").findings.length, 1);
  assert.equal(check("tests").findings.length, 2);
  assert.equal(check("bugs").prompt, undefined);
  assert.ok(!check("bugs", "all", "codex").prompt.includes("FAKE_PRIVATE"));
  assert.deepEqual(check("security", "all", "codex").context, []);
  assert.deepEqual(check("bugs", "site", "codex").context, ["web/src/main.js"]);
});
