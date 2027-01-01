import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { analyzeJS } from "../deep-js.mjs";
import { analyzePHP, phpReport } from "../deep-php.mjs";
import { shadowed } from "../branches.mjs";
import { validateReport } from "../team.mjs";

function fixture(t, contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-fixture-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = Object.keys(contents).map((f) => {
    fs.writeFileSync(path.join(dir, f), contents[f]);
    return { f, section: f.includes("view") ? "ui" : "code" };
  });
  return { dir, files };
}
test("a guard catches only later subsets, unrelated checks do not conflict", () => {
  const groups = shadowed(
    "<?php if(is_numeric($parts[0])) {} elseif($parts[0] === 'abc'){} elseif(is_numeric($parts[0]) && $parts[1] === 'detail'){}",
  );
  assert.equal(groups.length, 1);
  assert.equal(
    shadowed("<?php if(is_numeric($id) && $ok){} elseif(is_numeric($id)){}")
      .length,
    0,
  );
  assert.equal(
    shadowed(
      "<?php if(is_numeric($id)){} elseif(change($id)){} elseif(is_numeric($id)){}",
    ).length,
    0,
  );
});
test("missing or incomplete results cannot pass as clean scans", () => {
  assert.throws(() => phpReport("failed", "", [], "all"));
  assert.throws(() =>
    phpReport(
      '{"totals":{"errors":1},"errors":["crash"],"files":{}}',
      "",
      [],
      "all",
    ),
  );
});
test("full compiler analysis catches use before initialization once per binding", (t) => {
  const inv = fixture(t, {
    "view.js": "function open(){const id=show([id,id]);}",
    "other.js": "const a = 2;",
  });
  const r = analyzeJS(inv, "ui", () => {});
  validateReport(r);
  assert.equal(r.checked, 1);
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].level, "high");
  assert.equal(r.findings[0].rule, "TS2448");
});
test("PHP engine reads across files, groups duplicate calls and detects a broken root entry", async (t) => {
  const inv = fixture(t, {
    "index.php": "<?php function ( {",
    "One.php": "<?php class One {}",
    "view.php": "<?php (new One())->absent();",
    "other.php": "<?php (new One())->absent();",
  });
  const parse = JSON.parse;
  let reports = 0;
  t.mock.method(JSON, "parse", (text, ...args) => {
    if (typeof text === "string" && text.startsWith('{"totals":')) reports++;
    return parse(text, ...args);
  });
  const r = await analyzePHP(
    inv,
    "all",
    () => {},
    new AbortController().signal,
  );
  validateReport(r);
  assert.equal(
    reports,
    2,
    "one JSON parse for the initial pass and one for syntax recovery",
  );
  assert.equal(r.checked, 4);
  assert.deepEqual(r.findings.map((x) => x.level).sort(), ["critical", "high"]);
  assert.match(
    r.findings.find((x) => x.level === "high").detail,
    /Also called/,
  );
});
