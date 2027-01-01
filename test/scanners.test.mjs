import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";
import { once } from "node:events";
import ts from "typescript";
import { specialist } from "../specialists.mjs";
import { comparison, verify } from "../evidence.mjs";
import { plan, run, analyze, rankCandidates } from "../check.mjs";
import { inventory } from "../catalog.mjs";
import { analyzeJS } from "../deep-js.mjs";
import { phpReport } from "../deep-php.mjs";

function inspect(id, sources) {
  const files = Object.keys(sources).map((f) => ({
    f,
    size: Buffer.byteLength(sources[f]),
  }));
  const findings = [];
  specialist({
    id,
    files,
    selected: files,
    read: (f) => sources[f],
    progress: () => {},
    report: (file, line, level, title, detail) =>
      findings.push({ file, line, level, title, detail }),
  });
  return findings;
}
const lines = (findings) => findings.map((x) => x.line);
function changes(id, file, before, after) {
  const make = (text) => ({
    agent: id,
    checked: 1,
    status: "completed",
    started: 2,
    ended: 1,
    findings: inspect(id, { [file]: text }),
  });
  const prior = { jobs: [make(before)] },
    current = { jobs: [make(after)] };
  return comparison(current, current.jobs[0], [current, prior]);
}
function fixture(t, contents) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "AgentDesk-scanners-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(contents)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return { root, name: "Example", layout: "platform" };
}

test("one inventory drives planning and multiple specialists, and stale paths fail", async (t) => {
  const project = fixture(t, { "web/src/app.js": "const a = {tag:1,tag:1};" });
  const worker = new Worker(new URL("../check.mjs", import.meta.url), {
    workerData: { inventoryOnly: true, project },
  });
  const [snapshot] = await once(worker, "message");
  const opts = {
    project: { ...project, root: "missing-directory" },
    scope: "site",
    snapshot,
  };
  const team = plan(opts);
  for (const id of ["bugs", "release"]) {
    assert.ok(team.includes(id));
    const result = run({ ...opts, id });
    verify(result);
    assert.equal(result.checked, 1);
    assert.equal(result.evidence.inventorySize, 1);
  }
  const file = path.join(snapshot.dir, snapshot.files[0].f);
  fs.writeFileSync(file, "const updated = 2;");
  assert.throws(() => run({ ...opts, id: "bugs" }), /Source changed/);
  fs.unlinkSync(file);
  assert.throws(() => run({ ...opts, id: "release" }), /Source changed/);
});

test("an unchanged file size and mtime cannot mix revisions in an AI prompt", (t) => {
  const project = fixture(t, { "web/src/app.js": "const a={tag:1,tag:2};" });
  const snapshot = inventory(project);
  const original = fs.readFileSync;
  let reads = 0;
  t.mock.method(fs, "readFileSync", function (file, ...args) {
    if (path.basename(file) === "app.js" && ++reads === 2)
      return Buffer.from("const a={tag:1,tag:3};");
    return original(file, ...args);
  });
  assert.throws(
    () => run({ project, scope: "all", id: "bugs", mode: "codex", snapshot }),
    /Source changed/,
  );
  assert.equal(reads, 2);
});

test("excluded literals stay out of reports and repository-wide filenames stay out of scoped prompts", (t) => {
  const privateKey = "example-user@example.test";
  const project = fixture(t, {
    "web/src/config.js":
      'const a={"' + privateKey + '":1,"' + privateKey + '":2};',
    "web/src/visible.js": "const ok=1;",
    "other/customer-42/.env": "example",
  });
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: project.root,
      windowsHide: true,
      stdio: "ignore",
    });
  git("init", "-q");
  git("add", "-f", "other/customer-42/.env");
  const opts = { project, scope: "site", mode: "codex" };
  const bugs = run({ ...opts, id: "bugs" });
  assert.equal(bugs.findings[0].title, "Duplicate property");
  assert.ok(!JSON.stringify(bugs).includes(privateKey));
  assert.ok(!bugs.prompt.includes("config.js"));
  const result = run({ ...opts, id: "security" });
  assert.ok(result.findings.some((x) => x.file.includes("customer-42")));
  assert.ok(!result.prompt.includes("customer-42"));
});

test("candidate scoring visits each name once and preserves the original ranking", () => {
  const names = Array.from(
    { length: 3000 },
    (_, i) => (i % 13 === 0 ? "app" : "utils") + "/file" + i + ".js",
  );
  const findings = names.slice(0, 500).map((file) => ({ file }));
  let count = 0;
  const pool = names.map((name) => ({
    get f() {
      count++;
      return name;
    },
    size: 55,
  }));
  const ranked = rankCandidates(pool, findings, "app", "bugs");
  assert.equal(count, names.length);
  const score = (f) =>
    (f.includes("app") ? 5 : 0) + (findings.some((x) => x.file === f) ? 3 : 0);
  const expected = names.sort(
    (a, b) => score(b) - score(a) || a.localeCompare(b),
  );
  assert.deepEqual(
    ranked.map((x) => x.f),
    expected,
  );
});

test("unnamed and named Node test options ignore disabled settings and comments", () => {
  const found = [];
  analyze(
    "demo.test.js",
    [
      "test({skip:true},f)",
      "test({only:true},f)",
      'test({todo:"later"},f)',
      'test("named",{skip:true},f)',
      "test({only:false,skip:false,todo:false},f)",
      "// test({skip:true})",
    ].join("\n"),
    "tests",
    (_, line) => found.push(line),
  );
  assert.deepEqual(found, [1, 2, 3, 4]);
});

test("empty JS scope never consults compiler inputs", () => {
  const files = Array.from({ length: 2500 }, (_, n) => ({
    f: n + ".js",
    section: "other",
  }));
  const out = analyzeJS({ dir: undefined, files }, "app", assert.fail);
  assert.equal(out.checked, 0);
  assert.deepEqual(
    [out.linted, out.unparsed, out.disabled, out.findings],
    [[], [], {}, []],
  );
});

test("case-sensitive compiler hosts keep both input paths", (t) => {
  const project = fixture(t, { "App.ts": "const x=1;x=3;" });
  const dir = project.root;
  const src = new Map([
    ["App.ts", "const x=1;x=3;"],
    ["app.ts", "const y=2;y=4;"],
  ]);
  const files = [...src.keys()].map((f) => ({ f, section: f }));
  const original = ts.sys.readFile;
  const old = ts.sys.useCaseSensitiveFileNames;
  ts.sys.useCaseSensitiveFileNames = true;
  t.after(() => {
    ts.sys.useCaseSensitiveFileNames = old;
  });
  t.mock.method(
    ts.sys,
    "readFile",
    (file, ...args) => src.get(path.basename(file)) ?? original(file, ...args),
  );
  const output = analyzeJS({ dir, files }, "all", () => {});
  assert.deepEqual(
    output.findings.map((x) => x.file),
    ["App.ts", "app.ts"],
  );
});

test("PHP reports reject malformed and inconsistent records before scope filtering", (t) => {
  const project = fixture(t, { "One.php": "<?php " });
  const files = [{ f: "One.php", section: "other" }];
  const file = path.join(project.root, files[0].f);
  const clean = {
    totals: { errors: 0, file_errors: 0 },
    errors: [],
    files: [],
  };
  const check = (data) =>
    phpReport(JSON.stringify(data), project.root, files, "all");
  assert.equal(check(clean).checked, 1);
  for (const bad of [
    { errors: null },
    { files: null },
    { totals: { errors: 0 } },
    { files: {}, totals: { errors: 0, file_errors: 1 } },
  ])
    assert.throws(() => check({ ...clean, ...bad }), /inconsistent/);
  for (const data of [
    null,
    { errors: 1, messages: [] },
    { errors: 1, messages: [null] },
    { errors: 1, messages: [{ message: 42, line: 2 }] },
    { errors: 1, messages: [{ message: "Bad", line: "3" }] },
  ]) {
    const record = {
      ...clean,
      totals: { errors: 0, file_errors: 1 },
      files: { [file]: data },
    };
    assert.throws(
      () => phpReport(JSON.stringify(record), project.root, files, "requested"),
      /inconsistent/,
    );
  }
});

test("PHP report mapping preserves case-only differences across sections", (t) => {
  const project = fixture(t, { "One.php": "<?php " });
  fs.writeFileSync(path.join(project.root, "one.php"), "<?php ");
  const files = ["One.php", "one.php"].map((f) => ({ f, section: f }));
  const data = {
    totals: { errors: 0, file_errors: 2 },
    errors: [],
    files: Object.fromEntries(
      files.map(({ f }) => [
        path.join(project.root, f),
        {
          errors: 1,
          messages: [
            {
              line: 1,
              message: "Syntax error in " + f,
              identifier: "phpstan.parse",
            },
          ],
        },
      ]),
    ),
  };
  for (const { f } of files) {
    const output = phpReport(JSON.stringify(data), project.root, files, f);
    assert.equal(output.checked, 1);
    assert.deepEqual(
      output.findings.map((x) => x.file),
      [f],
    );
  }
});

test("large migrations retain exact line numbers for both SQL passes", () => {
  const tables = Array.from(
    { length: 4000 },
    (_, i) => "/* comment */\nCREATE TABLE t" + i + "(a INT);",
  ).join("\n");
  const result = inspect("schema", {
    "file.sql": tables + "\nCREATE INDEX x ON t(a);\nCREATE INDEX y ON t(a);",
  });
  assert.deepEqual(lines(result), [
    ...Array.from({ length: 4000 }, (_, i) => 2 * i + 2),
    8002,
  ]);
});

test("metadata belongs to the first HTML title and the parsed head", () => {
  const seo = (text) =>
    inspect("seo", { "index.html": text }).map((x) => x.title);
  const neither = ["Missing page title", "Missing description"];
  assert.deepEqual(seo("<!doctype html><p>intro"), neither);
  assert.deepEqual(seo("<p>fragment"), []);
  assert.deepEqual(
    seo(
      "<html><body><svg><title>icon</title></svg><meta name=description content=body>",
    ),
    neither,
  );
  assert.deepEqual(
    seo(
      "<!doctype html><title></title><title>valid</title><meta name=description content=head>",
    ),
    [neither[0]],
  );
  assert.deepEqual(
    seo(
      "<!doctype html><title>valid</title><meta name=description content=head>",
    ),
    [],
  );
});

test("image alternatives, dimensions and button types recognize static HTML and JSX values", () => {
  const html = [
    '<img aria-hidden="false">',
    '<img aria-hidden="TRUE">',
    "<img>",
    '<img alt="">',
    "<template>",
    '<img width="" height=1>',
    "</template>",
    "<img width=1 height=2>",
    "<img width=4 height=bad>",
  ].join("\n");
  const jsx = [
    "const page=<>",
    "<img aria-hidden={false}/>",
    "<img aria-hidden={true}/>",
    '<img alt=""/>',
    "<img width={22} height={32}/>",
    "<img width={size} height={size}/>",
    '<img width={""} height={2}/>',
    "<img width={-1} height={0}/>",
    "</>",
  ].join("\n");
  assert.deepEqual(
    lines(inspect("access", { "a.html": html })),
    [1, 3, 6, 8, 9],
  );
  assert.deepEqual(lines(inspect("access", { "a.tsx": jsx })), [2, 5, 6, 7, 8]);
  assert.deepEqual(
    lines(inspect("media", { "a.html": html })),
    [1, 2, 3, 4, 6, 9],
  );
  assert.deepEqual(lines(inspect("media", { "a.tsx": jsx })), [2, 3, 4, 7, 8]);
  for (const file of ["a.tsx", "a.html"]) {
    const isJSX = file.endsWith("tsx");
    const content = [
      isJSX ? "const page=<form>" : "<form>",
      "<button></button>",
      '<button type=""></button>',
      '<button type="other"></button>',
      '<button type="RESET"></button>',
      '<button type="submit"></button>',
      isJSX
        ? '<button type={v}/><button type={"button"}/>'
        : "<button type=button></button>",
      "</form>",
    ];
    assert.deepEqual(
      lines(inspect("forms", { [file]: content.join("\n") })),
      [2, 3, 4],
    );
  }
});

test("CSS declarations compare within each immediate rule and track identity across scans", () => {
  const before = "a{color:red;color:red}";
  const out = inspect("styles", {
    "a.css":
      "@font-face{src:url(a);src:url(a)}\n@page{size:A4;size:A4}\na{color:red}a{color:red}",
  });
  assert.deepEqual(lines(out), [1, 2]);
  assert.deepEqual(changes("styles", "a.css", before, "\n" + before).added, []);
  for (const after of [
    "b{color:red;color:red}",
    "a{color:blue;color:blue}",
    "a{color:red!important;color:red!important}",
  ]) {
    const delta = changes("styles", "a.css", before, after);
    assert.deepEqual(delta.added, [0]);
    assert.equal(delta.removed, 1);
  }
});

test("literal imports share extension substitution and stable target identity", () => {
  const src = [
    'import "./ok.jsx"',
    'import("./missing.jsx")',
    'require("./other.cjs")',
    'import("./ok.js")',
    'require("./ok.jsx")',
    "import(name)",
    "require(name)",
    'function local(require){require("./skip.js")}',
    'export * from "./also.js"',
  ].join("\n");
  const out = inspect("imports", { "app.ts": src, "ok.tsx": "" });
  assert.deepEqual(lines(out), [2, 3, 9]);
  const before = 'import "./bad.js"';
  const delta = changes("imports", "app.js", before, 'import "./another.js"');
  assert.deepEqual(delta.added, [0]);
  assert.equal(delta.removed, 1);
  assert.deepEqual(
    changes("imports", "app.js", before, '\nimport "./dir/../bad.js"').added,
    [],
  );
});

test("translation checks compare IDs across locales and preserve whole interpolation tokens", () => {
  const text = [
    "const data={",
    'en:{greeting:"Hello {name}"},',
    'fr:{greeting:"Bonjour"},',
    'nb:{greeting:"Hei {name}"},',
    'de:{greeting:"Hallo {person}"},',
    '"Hello {{name}}":"Bonjour {name}",',
    '"Hi {one} {{two}}":"Hei {{two}} {one}",',
    'save:"",',
    "link:`  `,",
    "other:`${dynamic}`,",
    'unpaired:"Welcome {user}"}',
  ].join("\n");
  assert.deepEqual(
    lines(inspect("language", { "lang.ts": text })).sort((a, b) => a - b),
    [3, 5, 6, 8, 9],
  );
  const result = inspect("language", {
    "locales/nb.ts": 'export default {greeting:"Hei"}',
    "locales/en.ts": 'export default {greeting:"Hello {name}"}',
  });
  assert.deepEqual(
    result.map((x) => x.file),
    ["locales/nb.ts"],
  );
});

test("package declarations retain duplicate keys, section ownership, ranges and locations", () => {
  const text = [
    "{",
    '"dependencies":{"foo":"^1.2.3",',
    '"foo":"x",',
    '"bar":"1.x","bar":"1.x"},',
    '"dependencies":{"b":"1","a":"X"},',
    '"devDependencies":{"foo":"3","b":"*","a":"4"},',
    '"optionalDependencies":{"c":">=0.0.0"},',
    '"peerDependencies":{"limited":"^1.2.3","git":"file:../pkg","d":"*"}}',
  ].join("\n");
  const result = inspect("packages", { "package.json": text });
  const unrestricted = result.filter((x) => x.title === "Unbounded dependency");
  assert.deepEqual(lines(unrestricted), [3, 5, 6, 7, 8]);
  assert.match(unrestricted[2].detail, /devDependencies/);
  assert.deepEqual(
    lines(result.filter((x) => x.title === "Repeated dependency")),
    [3, 4, 6, 6, 6],
  );
  assert.deepEqual(
    lines(result.filter((x) => x.title === "Repeated dependency section")),
    [5],
  );
});

test("release and type checks use executable statements and real directives only", () => {
  for (const distance of [499, 500, 1000])
    assert.deepEqual(
      lines(
        inspect("release", {
          "a.md": "<<<<<<< ours" + "\n".repeat(distance) + ">>>>>>> theirs",
        }),
      ),
      [1],
    );
  const js = [
    "if (x) debugger;",
    "debugger /* note */",
    "/*",
    "debugger;",
    "*/",
    "const x=`",
    "debugger;",
    "`;",
  ].join("\n");
  assert.deepEqual(lines(inspect("release", { "a.js": js })), [1, 2]);
  const ts = [
    "// @ts-nocheck",
    "/// @ts-ignore",
    "x()",
    "// @ts-ignore",
    "y()",
    "const x=`",
    "// @ts-ignore",
    "// @ts-nocheck",
    "`;",
    "// @ts-expect-error",
    "z()",
  ].join("\n");
  assert.deepEqual(lines(inspect("types", { "a.ts": ts })), [1, 2, 4]);
});
