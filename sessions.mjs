// Several AI sessions for one assignment. Each session gets a fresh reader
// with its own tool budget, and the reads of all sessions form one file log.
import { askAI, checkedReport, schema } from "./agent-run.mjs";
import { reader, snapshot, serveReader } from "./agent-tools.mjs";
import { audit } from "./evidence.mjs";

export async function pool(jobs, size, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, jobs.length) }, async () => {
      while (next < jobs.length) await work(jobs[next++]);
    }),
  );
}

export function crew(task, signal, notify = () => {}, invoke = askAI, budget) {
  const provider = task.provider ?? { id: "codex", name: "Codex" };
  const start = performance.now();
  const { available, skipped } = snapshot(task);
  const total = available.size;
  const sessions = [],
    failures = [];
  let finished = 0,
    planned = 0;
  const progress = (phase) =>
    notify({
      phase,
      done: new Set(sessions.flatMap((s) => [...s.reads.ranges.keys()])).size,
      total,
      calls: sessions.reduce((n, s) => n + s.reads.activity.length, 0),
      sessions: finished + " of " + planned,
    });
  // A failed session is recorded and the others go on.
  async function session(label, prompt) {
    signal.throwIfAborted();
    const entry = { label };
    entry.reads = reader(available, () => progress(label), budget);
    sessions.push(entry);
    const server = await serveReader(entry.reads);
    try {
      const res = await invoke(
        { ...task, provider, total },
        prompt,
        schema,
        server,
        entry.reads,
        signal,
        () => progress(label),
      );
      signal.throwIfAborted();
      entry.report = checkedReport(
        res.response,
        available,
        entry.reads.ranges,
        false,
        provider.name,
      );
      entry.usage = res.usage;
    } catch (e) {
      if (signal.aborted) throw e;
      failures.push(label + ": " + e.message);
    } finally {
      server.close();
      finished++;
      progress(label);
    }
  }
  const done = () => sessions.filter((s) => s.report);
  // The file log and the usage of every session, joined to the report.
  function close(report, note, extras = {}) {
    const ranges = new Map(),
      activity = [];
    for (const s of sessions) {
      activity.push(...s.reads.activity);
      for (const [f, list] of s.reads.ranges)
        ranges.set(f, [...(ranges.get(f) || []), ...list]);
    }
    const usage = {};
    for (const s of done())
      for (const [k, v] of Object.entries(s.usage || {}))
        if (typeof v === "number") usage[k] = (usage[k] || 0) + v;
    const items = [...ranges.keys()].map((f) => available.get(f));
    const logs = audit({
      engine:
        provider.name +
        " · " +
        (provider.model || "CLI default") +
        (provider.effort ? " · " + provider.effort : "") +
        (note ? " · " + note : ""),
      kind: "agent",
      items,
      skipped,
      inventorySize: total,
      scanMs: performance.now() - start,
      extras: {
        provider: provider.id,
        model: provider.model,
        effort: provider.effort,
        usage,
        searches: 0,
        calls: activity.length,
        sessions: done().length,
        failed: failures.length,
        ...extras,
      },
    });
    for (const entry of logs.manifest.entries)
      entry.ranges = ranges.get(entry.path);
    logs.manifest.activity = activity;
    logs.manifest.unread = [...available.keys()].filter((f) => !ranges.has(f));
    return { ...report, checked: items.length, ...logs };
  }
  return {
    available,
    total,
    sessions,
    failures,
    done,
    session,
    close,
    progress,
    plan: (n) => (planned += n),
    // The first failure, when no session produced a report.
    fail: () =>
      Error(failures[0]?.replace(/^[^:]+: /, "") || "AI audit failed."),
  };
}
