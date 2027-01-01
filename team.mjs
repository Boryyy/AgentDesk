import { agents } from "./catalog.mjs";
export const active = (j) =>
  ["queued", "running", "reviewing"].includes(j.status);
export const now = () => new Date().toISOString();
export const threshold = 3;
export function validateReport(result) {
  if (
    !result ||
    !Number.isSafeInteger(result.checked) ||
    result.checked < 0 ||
    !result.summary?.trim?.() ||
    !Array.isArray(result.findings) ||
    !result.findings.every(
      (f) =>
        f.file &&
        f.title &&
        f.detail &&
        [
          "critical",
          "high",
          "medium",
          "low",
          "error",
          "warning",
          "info",
        ].includes(f.level),
    )
  )
    throw Error("The specialist returned an incomplete report.");
}
export function staffing() {
  return { employment: {}, autoFire: true, decisions: [] };
}
export function isFired(state, id) {
  return Boolean(state.employment[id]?.firedAt);
}
export function assessment(j) {
  if (j.status === "failed")
    return j.fault === "timeout" || j.fault === "report" ? "strike" : "blocked";
  if (j.status !== "completed" || !j.checked) return "neutral";
  if (j.feedback === "rework") return "strike";
  return "passed";
}
// Never infer completion order or a new employment boundary from the wall clock.
export function finish(state, job, at = now()) {
  if (job.sequence == null) {
    state.sequence = (state.sequence || 0) + 1;
    job.sequence = state.sequence;
  }
  job.ended = at;
}
function belongs(contract, job) {
  if (contract?.sinceSequence != null)
    return job.sequence != null && job.sequence > contract.sinceSequence;
  return !contract?.since || job.started >= contract.since;
}
export function stats(state, id) {
  const contract = state.employment[id] || {};
  const history = state.runs
    .flatMap((r) => r.jobs)
    .filter((j) => j.agent === id && j.ended && belongs(contract, j))
    .sort(
      (a, b) =>
        (b.sequence || 0) - (a.sequence || 0) || b.ended.localeCompare(a.ended),
    );
  const scores = history
    .filter((j) => ["passed", "strike"].includes(assessment(j)))
    .slice(0, 10);
  const strikes = scores.findIndex((j) => assessment(j) === "passed");
  const streak = strikes === -1 ? scores.length : strikes;
  const latest = scores[0];
  const blocked = history.filter((j) => assessment(j) === "blocked").length;
  const good = scores.filter((j) => assessment(j) === "passed").length;
  const latestWork = history.find((j) => assessment(j) !== "neutral");
  return {
    agent: id,
    revision: 0,
    ...contract,
    streak,
    blocked,
    completed: history.filter((j) => j.status === "completed" && j.checked > 0)
      .length,
    good,
    sample: scores.length,
    status: contract.firedAt
      ? "Fired"
      : state.disabled.includes(id)
        ? "Disabled"
        : streak >= threshold
          ? "Review due"
          : streak
            ? "Watch"
            : latestWork && assessment(latestWork) === "blocked"
              ? "Blocked"
              : scores.length
                ? "Healthy"
                : "Unrated",
    evidence: scores.slice(0, threshold).map((j) => j.id),
    latest: latest?.ended,
    files: latest?.checked || 0,
    lastJob: latestWork?.id,
  };
}
export function record(state, agent, action, reason) {
  state.decisions.unshift({ agent, action, reason, time: now() });
  state.decisions = state.decisions.slice(0, 250);
}
export function employment(state, id, action, reason, abort = () => {}) {
  if (!agents.some((a) => a.id === id) || !["fire", "rehire"].includes(action))
    throw Error("Unknown HR action.");
  if (typeof reason !== "string" || !reason.trim() || reason.length > 300)
    throw Error("Give a reason of up to 300 characters.");
  const revision = (state.employment[id]?.revision || 0) + 1;
  if (action === "fire") {
    if (isFired(state, id)) throw Error("Already fired.");
    state.employment[id] = {
      ...state.employment[id],
      revision,
      firedAt: now(),
      reason: reason.trim(),
    };
    for (const run of state.runs)
      for (const job of run.jobs)
        if (job.agent === id && active(job)) {
          job.status = "cancelled";
          finish(state, job);
          job.error = "Stopped by HR. " + reason.trim();
          abort(job.id);
        }
  } else {
    if (!isFired(state, id)) throw Error("Already on staff.");
    state.employment[id] = {
      revision,
      since: now(),
      sinceSequence: state.sequence || 0,
    };
  }
  state.disabled = state.disabled.filter((x) => x !== id);
  record(state, id, action === "fire" ? "Fired" : "Rehired", reason.trim());
}
export function evaluate(state, job, abort) {
  const id = job.agent;
  if (!state.autoFire || isFired(state, id) || assessment(job) !== "strike")
    return;
  const { streak, evidence } = stats(state, id);
  if (streak >= threshold && evidence.includes(job.id))
    employment(
      state,
      id,
      "fire",
      "Automatic dismissal after " +
        threshold +
        " consecutive strikes. See the last three scored reports.",
      abort,
    );
}
export function feedback(state, id, rating, abort) {
  const j = state.runs.flatMap((r) => r.jobs).find((x) => x.id === id);
  if (
    !j ||
    j.status !== "completed" ||
    !j.checked ||
    !["useful", "rework", "clear"].includes(rating)
  )
    throw Error("Only completed reports with checked files can be rated.");
  const contract = state.employment[j.agent];
  if (contract?.firedAt || !belongs(contract, j))
    throw Error("Report from a closed employment period.");
  if ((j.feedback || "clear") === rating) return;
  j.feedback = rating === "clear" ? null : rating;
  record(
    state,
    j.agent,
    { useful: "Useful", rework: "Needs rework", clear: "Rating cleared" }[
      rating
    ],
    "Report from " + j.ended,
  );
  evaluate(state, j, abort);
}
