// A result is eligible for completion only if its units agree with the worker's log.
export function audit({
  engine,
  kind,
  items,
  skipped = [],
  inventorySize,
  scanMs,
  extras = {},
}) {
  const entries = items.map((x) =>
    typeof x === "string"
      ? { path: x, bytes: null }
      : { path: x.f, bytes: x.size },
  );
  return {
    evidence: {
      version: extras.extraRules ? 2 : 1,
      engine,
      kind,
      inventorySize,
      scanMs: Math.round(scanMs),
      units: entries.length,
      bytes: entries.reduce((n, x) => n + (x.bytes || 0), 0),
      omitted: skipped.length,
      ...extras,
    },
    manifest: { entries, skipped },
  };
}
export function verify(result) {
  const { evidence: e, manifest: m, checked } = result;
  if (
    !e ||
    !m ||
    !Array.isArray(m.entries) ||
    !Array.isArray(m.skipped) ||
    !e.engine ||
    !e.kind ||
    !Number.isSafeInteger(e.scanMs) ||
    e.scanMs < 0 ||
    checked !== e.units ||
    checked !== m.entries.length ||
    e.omitted !== m.skipped.length ||
    new Set(m.entries.map((x) => x.path)).size !== checked ||
    m.entries.some(
      (x) =>
        !x.path ||
        typeof x.path !== "string" ||
        (x.bytes !== null && (!Number.isSafeInteger(x.bytes) || x.bytes < 0)),
    ) ||
    m.entries.reduce((n, x) => n + (x.bytes || 0), 0) !== e.bytes
  )
    throw Error("File log does not match the reported work.");
  if (e.kind === "agent") {
    const paths = new Map(m.entries.map((x) => [x.path, x.ranges]));
    const inventory = new Set([...paths.keys(), ...m.unread]);
    if (
      inventory.size !== e.inventorySize ||
      m.unread.length + checked !== inventory.size ||
      e.calls !== m.activity.length ||
      m.entries.some(
        (x) =>
          !x.ranges?.length ||
          x.ranges.some(
            ([lo, hi]) =>
              !Number.isSafeInteger(lo) ||
              !Number.isSafeInteger(hi) ||
              hi < lo ||
              lo < 1 ||
              !m.activity.some(
                (a) =>
                  a.tool === "read_lines" &&
                  a.file === x.path &&
                  a.start === lo &&
                  a.end === hi,
              ),
          ),
      ) ||
      result.findings.some(
        (f) => !paths.get(f.file)?.some(([a, b]) => f.line >= a && f.line <= b),
      )
    )
      throw Error(
        "AI citations or coverage do not match the recorded line reads.",
      );
  }
}
export function comparison(run, job, runs) {
  const pos = runs.indexOf(run);
  if (pos < 0 || !job.checked || job.status !== "completed") return;
  for (const older of runs.slice(pos + 1)) {
    if (
      older.project !== run.project ||
      older.mode !== run.mode ||
      (older.provider ?? "codex") !== (run.provider ?? "codex") ||
      (run.mode === "agent" && older.brief !== run.brief) ||
      older.scope !== run.scope ||
      older.root !== run.root
    )
      continue;
    const prior = older.jobs.find(
      (j) =>
        j.agent === job.agent &&
        j.checked &&
        j.status === "completed" &&
        j.ended <= job.started &&
        j.evidence?.version === job.evidence?.version &&
        j.evidence?.engine === job.evidence?.engine,
    );
    if (!prior) continue;
    // Match by evidence and multiplicity, tolerating line movement.
    const key = (f) =>
      JSON.stringify([f.file, f.rule || f.title, f.level, f.detail]);
    const old = new Map();
    for (const f of prior.findings) old.set(key(f), (old.get(key(f)) || 0) + 1);
    const added = [];
    job.findings.forEach((f, i) => {
      if (old.get(key(f))) old.set(key(f), old.get(key(f)) - 1);
      else added.push(i);
    });
    return {
      run: older.id,
      time: prior.ended,
      added,
      removed: [...old.values()].reduce((a, b) => a + b, 0),
    };
  }
}
