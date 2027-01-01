import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { osv, parseLock, runCve } from "../cve.mjs";
import { agents, hasFlutter } from "../catalog.mjs";
import { snapshot } from "../agent-tools.mjs";
import { verify } from "../evidence.mjs";
import { validateReport } from "../team.mjs";

const npmLock = JSON.stringify(
  {
    lockfileVersion: 3,
    packages: {
      "": { name: "demo" },
      "node_modules/left-pad": {
        version: "1.0.0",
        resolved: "https://registry.npmjs.org/left-pad/-/left-pad-1.0.0.tgz",
      },
      "node_modules/a/node_modules/@scope/tool": {
        version: "2.1.0",
        dev: true,
        resolved: "https://registry.npmjs.org/@scope/tool/-/tool-2.1.0.tgz",
      },
      "node_modules/private-thing": {
        version: "3.0.0",
        resolved: "https://npm.internal.example/private-thing-3.0.0.tgz",
      },
      "node_modules/linked": { link: true, resolved: "packages/linked" },
    },
  },
  null,
  2,
);
function setup(t, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-cve-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [f, text] of Object.entries({
    "package.json": '{\n  "dependencies": {\n    "left-pad": "1.0.0"\n  }\n}\n',
    "package-lock.json": npmLock,
    "src/pad.js":
      'import pad from "left-pad";\nexport const p = pad("a", 3);\n',
    ...extra,
  })) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
  return {
    id: "cve",
    scope: "all",
    mode: "agent",
    brief: "",
    provider: { id: "codex", name: "Codex" },
    project: { id: "demo", name: "demo", root },
  };
}

test("lockfile parsers keep public registry packages only", () => {
  assert.deepEqual(
    parseLock("package-lock.json", npmLock).map((p) => [
      p.name,
      p.version,
      p.dev,
    ]),
    [
      ["left-pad", "1.0.0", false],
      ["@scope/tool", "2.1.0", true],
    ],
  );
  assert.ok(parseLock("package-lock.json", npmLock)[0].line > 1);
  assert.deepEqual(
    parseLock(
      "composer.lock",
      JSON.stringify({
        packages: [
          {
            name: "vendor/lib",
            version: "v1.2.3",
            "notification-url": "https://packagist.org/downloads/",
          },
          { name: "corp/private", version: "1.0.0" },
        ],
        "packages-dev": [
          {
            name: "vendor/tool",
            version: "dev-main",
            "notification-url": "https://packagist.org/downloads/",
          },
        ],
      }),
    ).map((p) => p.ecosystem + " " + p.name + " " + p.version),
    ["Packagist vendor/lib 1.2.3"],
  );
  assert.deepEqual(
    parseLock(
      "app/pubspec.lock",
      'packages:\n  http:\n    dependency: "direct main"\n    description:\n      name: http\n      url: "https://pub.dev"\n    source: hosted\n    version: "0.13.0"\n  mine:\n    dependency: "direct main"\n    description:\n      path: "../mine"\n    source: path\n    version: "1.0.0"\n',
    ).map((p) => p.ecosystem + " " + p.name + " " + p.version),
    ["Pub http 0.13.0"],
  );
  assert.deepEqual(
    parseLock(
      "Cargo.lock",
      '[[package]]\nname = "serde"\nversion = "1.0.1"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n\n[[package]]\nname = "mine"\nversion = "0.1.0"\n',
    ).map((p) => p.name),
    ["serde"],
  );
  assert.deepEqual(
    parseLock(
      "Gemfile.lock",
      "GIT\n  remote: https://git.example/x.git\n  specs:\n    secretgem (1.0.0)\n\nGEM\n  remote: https://rubygems.org/\n  specs:\n    rack (2.0.1)\n      dep (>= 1)\n\nPLATFORMS\n  ruby\n",
    ).map((p) => p.name + " " + p.version),
    ["rack 2.0.1"],
  );
  assert.deepEqual(
    parseLock(
      "requirements.txt",
      "flask==1.0\nrequests>=2\nuvicorn[standard]==0.2 ; python_version > '3'\n",
    ).map((p) => p.name + " " + p.version),
    ["flask 1.0", "uvicorn 0.2"],
  );
  assert.deepEqual(
    parseLock(
      "requirements.txt",
      "--extra-index-url https://pypi.corp.example\ncorp-lib==1.0\n",
    ),
    [],
  );
  assert.deepEqual(parseLock("package-lock.json", "not json"), []);
});

test("the OSV lookup sends only ecosystem, name and version", async () => {
  const sent = [];
  const request = async (url, body) => {
    sent.push([url, body]);
    if (body) return { results: [{ vulns: [{ id: "GHSA-aaaa" }] }, {}] };
    return {
      id: "GHSA-aaaa",
      aliases: ["CVE-2020-0001", "OTHER-1"],
      summary: "Padding can be abused",
      database_specific: { severity: "HIGH" },
      affected: [
        {
          package: { name: "left-pad" },
          ranges: [{ events: [{ introduced: "0" }, { fixed: "1.0.1" }] }],
        },
      ],
    };
  };
  const packages = parseLock("package-lock.json", npmLock);
  const { advisories } = await osv(
    packages,
    new AbortController().signal,
    request,
  );
  assert.deepEqual(sent[0][1], {
    queries: [
      { package: { name: "left-pad", ecosystem: "npm" }, version: "1.0.0" },
      { package: { name: "@scope/tool", ecosystem: "npm" }, version: "2.1.0" },
    ],
  });
  assert.equal(advisories.length, 1);
  assert.deepEqual(
    [advisories[0].level, advisories[0].aliases, advisories[0].fixed],
    ["high", ["CVE-2020-0001"], ["1.0.1"]],
  );
});

test("nothing is sent unless the run allows the lookup", async (t) => {
  const task = setup(t);
  let asked = 0;
  const result = await runCve(
    task,
    new AbortController().signal,
    () => {},
    async () => assert.fail("no AI session"),
    async () => (asked++, { advisories: [], unread: 0 }),
  );
  assert.equal(asked, 0);
  assert.match(result.summary, /lookup is off/);
  assert.equal(result.checked, 1);
  validateReport(result);
  verify(result);
  const clean = await runCve(
    { ...task, advisories: true },
    new AbortController().signal,
    () => {},
    async () => assert.fail("no AI session"),
    async () => (asked++, { advisories: [], unread: 0 }),
  );
  assert.equal(asked, 1);
  assert.match(clean.summary, /No known advisories/);
  verify(clean);
});

test("advisories are checked against the code and cite read lines", async (t) => {
  const task = { ...setup(t), advisories: true };
  const advisory = {
    id: "GHSA-aaaa",
    aliases: ["CVE-2020-0001"],
    level: "high",
    summary: "Padding can be abused",
    fixed: ["1.0.1"],
  };
  let prompt;
  const result = await runCve(
    task,
    new AbortController().signal,
    () => {},
    async (job, text, format, server, reads) => {
      prompt = text;
      reads.call("read_lines", { file: "src/pad.js", start: 1, end: 2 });
      return {
        usage: { input_tokens: 5 },
        response: {
          summary: "Checked.",
          limitations: "None.",
          tests: [],
          sources: [],
          findings: [
            {
              file: "src/pad.js",
              line: 2,
              level: "high",
              title: "left-pad 1.0.0: GHSA-aaaa",
              detail: "The affected call is used here.",
              next: "Upgrade to 1.0.1.",
            },
          ],
        },
      };
    },
    async (packages) => ({
      advisories: [{ ...advisory, pkg: packages[0] }],
      unread: 0,
    }),
  );
  assert.ok(prompt.includes('"locked_version":"1.0.0"'));
  assert.ok(prompt.includes("GHSA-aaaa"));
  assert.equal(result.findings.length, 1);
  assert.match(result.summary, /1 advisories in 1 packages/);
  assert.match(result.review, /fixed in 1\.0\.1/);
  assert.equal(result.evidence.advisories, 1);
  validateReport(result);
  verify(result);
});

test("Flutter specialists read Dart and platform files, and show for Flutter projects only", (t) => {
  const task = setup(t, {
    "app/pubspec.yaml": "name: app\n",
    "app/lib/main.dart": "void main() {}\n",
    "app/android/app/src/main/AndroidManifest.xml": "<manifest/>\n",
  });
  assert.deepEqual(
    [...snapshot({ ...task, id: "flutterstate" }).available.keys()].sort(),
    [
      "app/android/app/src/main/AndroidManifest.xml",
      "app/lib/main.dart",
      "app/pubspec.yaml",
    ],
  );
  assert.ok(hasFlutter(task.project.root));
  assert.ok(!hasFlutter(path.join(task.project.root, "src")));
  const flutter = agents.filter((a) => a.needs === "flutter");
  assert.equal(flutter.length, 3);
  assert.ok(flutter.every((a) => a.ai));
  assert.ok(!agents.find((a) => a.id === "cve").needs);
});
