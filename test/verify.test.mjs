import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { pack, settle, groups, verifyRun } from "../verify.mjs";

const f = (key, file, line, level = "medium") => ({
  key,
  agent: "bugs",
  file,
  line,
  level,
  title: "Finding " + key,
  detail: "Claim " + key,
});
const answer = (id, verdict, extra = {}) => ({
  id,
  verdict,
  level: "medium",
  reason: "Read the handler.",
  file: "a.js",
  line: 2,
  same_as: 0,
  ...extra,
});

test("batches keep one file's reports together and respect the size limit", () => {
  const list = [
    ...Array.from({ length: 5 }, (_, i) => f("a" + i, "a.js", i + 1)),
    ...Array.from({ length: 9 }, (_, i) => f("b" + i, "b.js", i + 1)),
    ...Array.from({ length: 14 }, (_, i) => f("c" + i, "c.js", i + 1)),
  ];
  const batches = pack(list);
  assert.equal(batches.flat().length, list.length);
  assert.ok(batches.every((b) => b.length <= 12));
  assert.deepEqual(
    batches[0].map((x) => x.file),
    Array(5).fill("a.js"),
  );
  assert.equal(batches[1].filter((x) => x.file === "b.js").length, 9);
});

test("a verdict citing an unread line is lowered and missing verdicts stay unverified", () => {
  const batch = [f("1", "a.js", 2), f("2", "a.js", 9), f("3", "b.js", 1)];
  const ranges = new Map([["a.js", [[1, 3]]]]);
  const out = settle(
    {
      verdicts: [
        answer(1, "confirmed"),
        answer(2, "refuted", { line: 40, same_as: 2 }),
      ],
    },
    batch,
    ranges,
  );
  assert.equal(out[0].verdict, "confirmed");
  assert.equal(out[0].line, 2);
  assert.equal(out[1].verdict, "uncertain");
  assert.match(out[1].reason, /did not open/);
  assert.equal(out[1].same, null);
  assert.equal(out[1].file, undefined);
  assert.equal(out[2].verdict, "unverified");
});

test("duplicate links form one group with a single lead", () => {
  const list = [f("1", "a.js", 2), f("2", "a.js", 2), f("3", "a.js", 2)];
  const ranges = new Map([["a.js", [[1, 3]]]]);
  const settled = settle(
    {
      verdicts: [
        answer(1, "confirmed"),
        answer(2, "confirmed", { same_as: 1 }),
        answer(3, "refuted"),
      ],
    },
    list,
    ranges,
  );
  const { items, counts } = groups(settled, list);
  assert.deepEqual(counts, {
    groups: 2,
    duplicates: 1,
    confirmed: 1,
    refuted: 1,
    uncertain: 0,
    unverified: 0,
  });
  assert.equal(items[1].lead, true);
  assert.equal(items[1].copies, 1);
  assert.equal(items[2].of, "1");
  assert.equal(items[2].ofTitle, "Finding 1");
  assert.equal(items[3].lead, true);
});

test("a run survives a failed session and never credits unread code", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-verify-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "a.js"), "export const a = 1;\nlet b;\n");
  const findings = [
    ...Array.from({ length: 12 }, (_, i) => f("a" + i, "a.js", 1)),
    f("gone", "missing.js", 3),
    f("b0", "a.js", 2),
  ];
  let session = 0;
  const result = await verifyRun(
    { project: { name: "demo", root }, scope: "all", findings },
    new AbortController().signal,
    () => {},
    async (task, prompt, format, server, reads) => {
      if (++session === 2) throw Error("offline");
      assert.match(prompt, /Candidates/);
      reads.call("read_lines", { file: "a.js", start: 1, end: 1 });
      return {
        response: {
          verdicts: Array.from({ length: 12 }, (_, i) =>
            answer(i + 1, "confirmed", { line: 1, same_as: i ? 1 : 0 }),
          ),
        },
        usage: { input_tokens: 5, output_tokens: 1 },
      };
    },
  );
  assert.equal(result.sessions, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.counts.confirmed, 1);
  assert.equal(result.counts.duplicates, 11);
  assert.equal(result.counts.unverified, 2);
  assert.match(result.items.gone.reason, /outside/);
  assert.match(result.items.b0.reason, /offline/);
  assert.equal(result.lines, 1);
});

test("both the original claim and the supporting citation must have been opened", () => {
  const ranges = new Map([
    ["a.js", [[1, 3]]],
    ["b.js", [[1, 2]]],
  ]);
  const check = (original, citation) =>
    settle(
      { verdicts: [answer(1, "confirmed", citation)] },
      [f("one", "a.js", original)],
      ranges,
    )[0];
  assert.equal(check(2, { file: "b.js" }).verdict, "confirmed");
  for (const item of [
    check(4, { file: "b.js" }),
    check(1, { file: null }),
    ...[1.5, "1", 0, 4, Number.MAX_SAFE_INTEGER + 1].map((line) =>
      check(2, { line }),
    ),
  ]) {
    assert.equal(item.verdict, "uncertain");
    assert.equal(item.line, undefined);
    assert.equal(item.file, undefined);
  }
});

test("ambiguous verdicts, contradictory claims and ungrounded links never hide other findings", () => {
  const ranges = new Map([["a.js", [[1, 3]]]]);
  const batch = [f("a", "a.js", 2), f("b", "a.js", 1)];
  const check = (...verdicts) => {
    const result = groups(settle({ verdicts }, batch, ranges), batch);
    assert.equal(result.counts.groups, 2);
    assert.ok(result.items.a.lead && result.items.b.lead);
    return result.items;
  };
  const yes = answer(1, "confirmed"),
    no = answer(1, "refuted"),
    copy = answer(2, "confirmed", { same_as: 1 });
  for (const link of [true, "1", [1], 2, 0, -1, 1.2, 3]) {
    check(yes, { ...copy, same_as: link });
  }
  const first = check(yes, no, copy);
  assert.deepEqual(first, check(no, yes, copy));
  assert.equal(first.a.verdict, "unverified");
  assert.equal(first.b.verdict, "confirmed");
  assert.equal(check(copy).b.verdict, "confirmed");
  assert.equal(check(no, copy).b.verdict, "confirmed");
  assert.equal(
    check(no, { ...copy, verdict: "refuted", line: 20 }).b.verdict,
    "uncertain",
  );
});

test("cancel after four batches, resume just the fifth, invalidate when source or settings change", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-resume-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "a.js");
  fs.writeFileSync(file, "const value = 1;\n");
  const task = {
    project: { root, name: "demo" },
    scope: "all",
    provider: { id: "fixture" },
    findings: Array.from({ length: 60 }, (_, i) => f("a" + i, "a.js", 1)),
  };
  const controller = new AbortController();
  let calls = 0,
    checkpoint;
  const invoke = async (task, prompt, schema, server, reads) => {
    calls++;
    reads.call("read_lines", { file: "a.js", start: 1, end: 1 });
    return {
      response: {
        verdicts: Array.from({ length: 12 }, (_, i) =>
          answer(i + 1, "confirmed", { line: 1 }),
        ),
      },
      usage: { input_tokens: 3, output_tokens: 1 },
    };
  };
  const partial = await verifyRun(
    task,
    controller.signal,
    (progress, current) => {
      checkpoint = current;
    },
    async (...args) => {
      if (calls === 4) {
        controller.abort();
        controller.signal.throwIfAborted();
      }
      return invoke(...args);
    },
  );
  assert.equal(checkpoint.batches.length, 4);
  assert.equal(partial.counts.confirmed, 48);
  assert.equal(partial.counts.unverified, 12);
  assert.doesNotMatch(JSON.stringify(checkpoint), /const value/);
  const retry = async (extra = {}) => {
    calls = 0;
    return verifyRun(
      { ...task, checkpoint, ...extra },
      new AbortController().signal,
      undefined,
      invoke,
    );
  };
  const complete = await retry();
  assert.equal(calls, 1);
  assert.equal(complete.counts.confirmed, 60);
  assert.equal(complete.lines, 5);
  assert.deepEqual(complete.usage, { input_tokens: 15, output_tokens: 5 });
  await retry({ provider: { id: "fixture", model: "another" } });
  assert.equal(calls, 5);
  fs.writeFileSync(file, "const value = 2;\n");
  await retry();
  assert.equal(calls, 5);
});
