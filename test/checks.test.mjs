import test from "node:test";
import assert from "node:assert/strict";
import { analyze, run } from "../check.mjs";
import {
  area,
  areas,
  checkSections,
  confidential,
  inventory,
  readable,
  testFile,
} from "../catalog.mjs";
import { snapshot } from "../agent-tools.mjs";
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
test("a project can define its own sections", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = {
    id: "shop",
    name: "Shop",
    root,
    sections: [
      { id: "api", name: "API", icon: "server", paths: ["services/api"] },
      { id: "app", paths: ["apps/*/lib", "**/*.swift"] },
      { id: "rest" },
    ],
  };
  checkSections(project);
  assert.deepEqual(areas(project), [
    { id: "api", name: "API", icon: "server" },
    { id: "app", name: "app", icon: "folder" },
    { id: "rest", name: "rest", icon: "folder" },
  ]);
  assert.equal(area(project, "services/api/main.go"), "api");
  assert.equal(area(project, "services/apiary/main.go"), "rest");
  assert.equal(area(project, "apps/mobile/lib/cart.dart"), "app");
  assert.equal(area(project, "ios/Sources/Cart.swift"), "app");
  assert.equal(area(project, "services/api/tests/test_orders.py"), "api");
  for (const [f, text] of Object.entries({
    "services/api/main.go": "package main",
    "services/api/tests/test_orders.py": "def test_orders(): pass",
    "apps/mobile/lib/cart.dart": "void main() {}",
    "tools/deploy.sh": "echo deploy",
    "tools/notes.txt": "not source",
    "venv/lib/site.py": "third party",
  })) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
  assert.deepEqual(
    inventory(project)
      .files.map((x) => x.section + " " + x.f)
      .sort(),
    [
      "api services/api/main.go",
      "api services/api/tests/test_orders.py",
      "app apps/mobile/lib/cart.dart",
      "rest tools/deploy.sh",
    ],
  );
  assert.deepEqual(
    [
      ...snapshot({ project, scope: "api", id: "bugs" }).available.keys(),
    ].sort(),
    ["services/api/main.go", "services/api/tests/test_orders.py"],
  );
  // Without a catch-all, unmatched files stay out of the review.
  const strict = { ...project, sections: [project.sections[0]] };
  assert.equal(inventory(strict).files.length, 2);
  for (const sections of [
    [],
    [{ id: "all" }],
    [{ id: "a" }, { id: "a" }],
    [{ id: "Bad Id" }],
    [{ id: "a", name: "<b>" }],
    [{ id: "a", paths: ["../outside"] }],
    [{ id: "a", paths: ["C:\\src"] }],
  ])
    assert.throws(
      () => checkSections({ id: "x", sections }),
      /Invalid sections/,
    );
});
test("other languages are readable and their tests are recognized", () => {
  for (const f of [
    "app/models.py",
    "cmd/server/main.go",
    "src/lib.rs",
    "app/Main.kt",
    "Sources/App.swift",
    "lib/cart.dart",
    "Dockerfile",
    "requirements-dev.txt",
    "go.mod",
  ])
    assert.ok(readable(f), f);
  assert.ok(!readable("notes.txt"));
  assert.ok(!readable("archive.zip"));
  for (const f of [
    "pkg/test_cart.py",
    "pkg/cart_test.go",
    "spec/cart_spec.rb",
    "src/CartTests.swift",
    "src/CartTest.java",
  ])
    assert.ok(testFile(f), f);
  assert.ok(!testFile("src/Contest.java"));
  assert.ok(!testFile("src/latest.py"));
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
