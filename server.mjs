import http from "node:http";
import fs from "node:fs";
import path from "node:path";

import { verify, comparison } from "./evidence.mjs";
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { dataDir, discover, choose, publicProviders } from "./providers.mjs";
import {
  areas,
  agents,
  git,
  checkSections,
  criticalPin,
  hasFlutter,
} from "./catalog.mjs";
// Lets a later verification say whether the code moved on after the audit.
function commitOf(root) {
  try {
    return git(root, "rev-parse", "--short", "HEAD").trim();
  } catch {}
}
import { model as codexModel, effort as codexEffort } from "./agent-run.mjs";
import { review, slow } from "./review.mjs";

import {
  active,
  now,
  threshold,
  stats,
  staffing,
  finish,
  validateReport,
  employment,
  isFired,
  feedback,
  record,
  evaluate,
} from "./team.mjs";
const providers = discover();
const projectFile = path.join(import.meta.dirname, "projects.json");
const projects = JSON.parse(
  fs
    .readFileSync(
      fs.existsSync(projectFile)
        ? projectFile
        : path.join(import.meta.dirname, "projects.example.json"),
      "utf8",
    )
    .replace(/^\uFEFF/, ""),
);
if (
  !Array.isArray(projects) ||
  !projects.length ||
  new Set(projects.map((p) => p.id)).size !== projects.length
)
  throw Error("Provide a nonempty project list with unique IDs.");
for (const p of projects) {
  if (
    !/^[a-zA-Z0-9_-]+$/.test(p.id) ||
    typeof p.id !== "string" ||
    !p.name ||
    !p.root
  )
    throw Error("Invalid project entry.");
  checkSections(p);
  p.root = path.resolve(import.meta.dirname, p.root);
  // Decides whether the Flutter specialists are offered for this project.
  p.flutter = hasFlutter(p.root);
}
const test = process.argv.includes("--test-panel");
const port = test ? (process.env.AGENTDESK_TEST_PORT === "0" ? 0 : 4748) : 4747;
let host, origin;
const token = randomUUID();
const dir = test ? path.join(import.meta.dirname, ".test/instance") : dataDir;
const database = path.join(dir, "history.json");
const root = import.meta.dirname;
const auditDir = path.join(dir, "evidence");
const evidencePath = (id) => {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw Error("Invalid job ID");
  return path.join(auditDir, id + ".json");
};
for (const p of projects) p.available = fs.existsSync(p.root);
const state = {
  ...staffing(),
  runs: [],
  paused: false,
  disabled: [],
  resolved: {},
};
// How many specialists may work at once. More finish sooner and use the
// provider allowance faster.
const workers = Math.min(
  16,
  Math.max(1, Math.floor(Number(process.env.AGENTDESK_WORKERS)) || 2),
);
const live = new Map();
let revision = 0,
  baseRevision = 0;
const patches = new Map();
const verifying = new Map();
const inventories = new Map();
const abort = (id) => live.get(id)?.abort();
const checking = (r) => ["queued", "running"].includes(r.verification?.status);
function changed() {
  baseRevision = ++revision;
  patches.clear();
}
function progress(patch) {
  patches.set(patch.job || patch.run, patch);
  revision++;
}

// Run acceptance is durable before work starts. Coalesce worker transitions;
// on I/O failure leave the last snapshot intact and suspend dispatch until retry.
let flushTimer, flushAt, storageError;
function scheduleFlush(ms = 1000) {
  if (flushTimer && flushAt <= Date.now() + ms) return;
  clearTimeout(flushTimer);
  flushAt = Date.now() + ms;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    try {
      save(state.runs, false);
      queue();
    } catch {
      /* save schedules recovery */
    }
  }, ms);
}
function save(runs = state.runs, invalidate = true) {
  const recovering = Boolean(storageError);
  clearTimeout(flushTimer);
  flushTimer = null;
  let completed = 0;
  const keep = runs.filter(
    (r) => r.jobs.some(active) || checking(r) || ++completed <= 100,
  );
  const resolved = { ...state.resolved };
  const obsolete = new Set(state.cleanup);
  if (keep.length !== runs.length) {
    const ids = new Set(keep.map((r) => r.id));
    for (const old of runs)
      if (!ids.has(old.id))
        for (const job of old.jobs) {
          delete resolved[job.id];
          if (job.evidence) obsolete.add(job.id);
        }
  }
  try {
    fs.writeFileSync(
      database + ".tmp",
      JSON.stringify({
        ...state,
        runs: keep,
        resolved,
        cleanup: [...obsolete],
      }),
    );
    fs.renameSync(database + ".tmp", database);
  } catch (err) {
    storageError =
      "History could not be saved. New work is suspended while AgentDesk retries.";
    console.error(storageError, err.code);
    changed();
    scheduleFlush(3000);
    throw Error(storageError);
  }
  storageError = null;
  state.runs = keep;
  state.resolved = resolved;
  state.cleanup = [];
  for (const id of obsolete) {
    try {
      fs.rmSync(evidencePath(id), { force: true });
    } catch {
      state.cleanup.push(id);
    }
  }
  if (state.cleanup.length) scheduleFlush(30000);
  if (invalidate || recovering || keep.length !== runs.length) changed();
}
function workerChange() {
  changed();
  if (
    live.size ||
    verifying.size ||
    storageError ||
    (!state.paused &&
      state.runs.some((r) => r.jobs.some(active) || checking(r)))
  )
    scheduleFlush();
  else {
    try {
      save();
    } catch {
      return;
    }
  }
  queue();
}

function quickSnapshot(run, project) {
  if (!inventories.has(run.id))
    inventories.set(
      run.id,
      new Promise((resolve, reject) => {
        const worker = new Worker(new URL("./check.mjs", import.meta.url), {
          workerData: { project, inventoryOnly: true },
        });
        const limit = setTimeout(() => worker.terminate(), 45000);
        worker.once("message", resolve);
        worker.once("error", reject);
        worker.once("exit", () => {
          clearTimeout(limit);
          reject(Error("Could not collect the project inventory."));
        });
      }),
    );
  return inventories.get(run.id);
}

function queue() {
  if (state.paused || storageError) return;
  const oldest = [...state.runs].reverse();
  const waiting = oldest.find((r) => r.verification?.status === "queued");
  if (!verifying.size && waiting) startVerify(waiting);
  for (const run of oldest) {
    for (const job of run.jobs) {
      if (live.size >= workers) return;
      if (job.status !== "queued" || live.has(job.id)) continue;
      const ctrl = new AbortController();
      live.set(job.id, ctrl);
      execute(run, job, ctrl.signal)
        .catch((e) => {
          job.status = "failed";
          job.error = String(e.message).slice(0, 400);
        })
        .finally(() => {
          live.delete(job.id);
          settleRuns();
          workerChange();
        });
    }
  }
}
function candidates(run) {
  return run.jobs.flatMap((j) =>
    // Advisory findings rest on the advisory database, which the verifier
    // cannot read, so they are not put to it.
    j.status === "completed" && j.agent !== "cve"
      ? (j.findings || []).map((f, i) => ({
          key: j.id + ":" + i,
          agent: j.agent,
          file: f.file,
          line: f.line,
          level: f.level,
          title: f.title,
          detail: f.detail,
        }))
      : [],
  );
}
function verifyProject(run) {
  const project = projects.find((p) => p.id === run.project);
  requireInput(
    project &&
      fs.existsSync(run.root) &&
      fs.existsSync(project.root) &&
      path.resolve(project.root) === path.resolve(run.root) &&
      (!run.realRoot || fs.realpathSync.native(project.root) === run.realRoot),
    "This project has moved. Verify it from the original checkout.",
  );
  return project;
}
function enqueueVerify(run) {
  const total = candidates(run).length;
  if (!total) return false;
  const v = (run.verification = {
    ...run.verification,
    status: "queued",
    total,
  });
  delete v.progress;
  delete v.error;
  delete v.ended;
  delete v.started;
  return true;
}
// This runs for both worker completion and cancellation of queued jobs.
function settleRuns() {
  for (const run of state.runs) {
    if (run.jobs.some(active)) continue;
    inventories.delete(run.id);
    if (run.verify && !run.verification && !run.autoChecked) {
      run.autoChecked = true;
      enqueueVerify(run);
    }
  }
}
function startVerify(run) {
  const ctrl = new AbortController(),
    v = run.verification;
  verifying.set(run.id, ctrl);
  v.status = "running";
  v.started = now();
  const previousCommit = v.commit;
  const retry = Boolean(v.items);
  let timedOut = false;
  new Promise((resolve, reject) => {
    const project = verifyProject(run);
    const old = run.jobs.find((j) => j.evidence?.model)?.evidence;
    const provider = {
      ...choose(providers, run.provider, false),
      model: run.model || old?.model,
      effort: run.effort || old?.effort,
    };
    const findings = candidates(run);
    v.attemptCommit = commitOf(run.root);
    const worker = new Worker(new URL("./verify.mjs", import.meta.url), {
      workerData: {
        mode: "verify",
        project,
        scope: run.scope,
        provider,
        findings,
        checkpoint: v.checkpoint,
      },
    });
    const stop = () => worker.postMessage("cancel");
    ctrl.signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, 3600000);
    worker.once("error", reject);
    worker.on("message", (msg) => {
      if (ctrl.signal.aborted && !timedOut) return;
      if (msg.checkpoint) {
        v.checkpoint = msg.checkpoint;
        scheduleFlush();
      }
      if (msg.progress) {
        v.progress = msg.progress;
        progress({ run: run.id, progress: msg.progress });
      } else if (msg.result) resolve(msg.result);
    });
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Verification interrupted or timed out."));
    });
  })
    .then((result) => {
      const interrupted = ctrl.signal.aborted;
      const incomplete = result.failed || result.counts?.unverified;
      if (interrupted && !timedOut) return;
      if (!retry || (!interrupted && !incomplete)) Object.assign(v, result);
      else if (!interrupted && incomplete)
        throw Error("Retry incomplete. The previous verdicts are retained.");
      if (!interrupted && !incomplete) delete v.checkpoint;
      v.status = interrupted ? "cancelled" : "completed";
    })
    .catch((e) => {
      v.status = ctrl.signal.aborted ? "cancelled" : "failed";
      v.error = String(e.message).slice(0, 400);
    })
    .finally(() => {
      if (ctrl.signal.aborted) v.status = timedOut ? "failed" : "cancelled";
      if (timedOut)
        v.error = "Verification timed out. Completed batches are retained.";
      v.commit =
        v.status !== "completed" && retry ? previousCommit : v.attemptCommit;
      delete v.attemptCommit;
      v.ended = now();
      delete v.progress;
      verifying.delete(run.id);
      workerChange();
    });
  changed();
  scheduleFlush();
}
async function execute(run, job, signal) {
  job.started = now();
  job.status = run.mode === "agent" ? "reviewing" : "running";
  try {
    changed();
    scheduleFlush();
    // Critical Paths always uses its own provider, model and effort.
    const pinned =
      run.mode === "agent" && job.agent === "critical" ? criticalPin() : null;
    const workerData = {
      project: projects.find((p) => p.id === run.project),
      scope: run.scope,
      mode: run.mode,
      research: run.research,
      advisories: run.advisories,
      provider: pinned
        ? {
            ...choose(providers, pinned.provider),
            model: pinned.model,
            effort: pinned.effort,
          }
        : run.provider
          ? {
              ...choose(providers, run.provider, run.research),
              model: run.model,
              effort: run.effort,
            }
          : undefined,
      brief: run.brief,
      id: job.agent,
      track: true,
    };
    if (["local", "codex"].includes(run.mode)) {
      workerData.snapshot = await quickSnapshot(run, workerData.project);
      if (signal.aborted) return;
    }
    const result = await new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL(
          pinned
            ? "./critical.mjs"
            : run.mode === "agent" && job.agent === "cve"
              ? "./cve.mjs"
              : run.mode === "agent"
                ? "./agent-run.mjs"
                : run.mode === "deep"
                  ? "./deep.mjs"
                  : "./check.mjs",
          import.meta.url,
        ),
        {
          workerData,
        },
      );
      const stop = () => {
        if (
          run.mode === "agent" ||
          (run.mode === "deep" && job.agent === "bugs")
        )
          worker.postMessage("cancel");
        else worker.terminate();
      };
      signal.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(
        () => {
          if (!["agent", "deep"].includes(run.mode)) job.fault = "timeout";
          stop();
        },
        pinned
          ? 14400000
          : run.mode === "agent" && job.agent === "cve"
            ? 3600000
            : ["agent", "deep"].includes(run.mode)
              ? slow(run)
                ? 1830000
                : 930000
              : 120000,
      );
      worker.once("error", reject);
      worker.on("message", (msg) => {
        if (signal.aborted) return;
        if (msg.progress) {
          job.progress = msg.progress;
          job.pulse = now();
          scheduleFlush(10000);
          progress({
            run: run.id,
            job: job.id,
            progress: job.progress,
            pulse: job.pulse,
          });
          return;
        }
        if (msg.fault === "report") {
          job.fault = "report";
          reject(Error(msg.error || "Invalid AI report."));
          return;
        }
        resolve(msg);
      });
      worker.once("exit", () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        reject(Error("Check interrupted or timed out."));
      });
    });
    if (signal.aborted) return;
    try {
      validateReport(result);
      verify(result);
    } catch (e) {
      job.fault = "report";
      throw e;
    }
    const { prompt, manifest, ...data } = result;
    fs.writeFileSync(evidencePath(job.id), JSON.stringify(manifest), {
      flag: "wx",
    });
    job.checkedAt = now();
    Object.assign(job, data);
    if (prompt && job.checked) {
      job.status = "reviewing";
      job.reviewStarted = now();
      changed();
      scheduleFlush();
      job.review = await review(prompt, signal, workerData.provider);
    }
    if (!signal.aborted) job.status = job.checked ? "completed" : "skipped";
  } catch (e) {
    if (!signal.aborted) {
      job.status = "failed";
      if (e.code === "INVALID_REPORT") job.fault = "report";
      job.error = String(e.message).slice(0, 400);
    }
  } finally {
    if (!job.ended) finish(state, job);
    job.comparison = comparison(run, job, state.runs);
    evaluate(state, job, abort);
  }
}
function requireInput(ok, msg = "Invalid request.") {
  if (!ok) throw Error(msg);
}
let planning = false;
async function action(url, b) {
  if (url === "/api/plan") {
    const project = projects.find((p) => p.id === b.project);
    requireInput(
      project &&
        (b.scope === "all" || areas(project).some((s) => s.id === b.scope)),
    );
    requireInput(
      !planning,
      "A section is already being checked. Try again in a moment.",
    );
    planning = true;
    try {
      const ids = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL("./check.mjs", import.meta.url), {
          workerData: { project, scope: b.scope, plan: true },
        });
        const timer = setTimeout(() => worker.terminate(), 45000);
        worker.once("error", reject);
        worker.once("message", resolve);
        worker.once("exit", () => {
          clearTimeout(timer);
          reject(Error("Unable to inspect the section."));
        });
      });
      return {
        agents: ids.filter(
          (id) => !state.disabled.includes(id) && !isFired(state, id),
        ),
      };
    } finally {
      planning = false;
    }
  }
  if (url === "/api/start") {
    if (b.requestId !== undefined) {
      requireInput(
        typeof b.requestId === "string" &&
          /^[a-zA-Z0-9_-]{8,100}$/.test(b.requestId),
        "Invalid submission ID.",
      );
      const prior = state.runs.find((r) => r.requestId === b.requestId);
      if (prior) {
        requireInput(
          prior.project === b.project,
          "Submission belongs to another project.",
        );
        return { id: prior.id };
      }
    }
    const p = projects.find((p) => p.id === b.project);
    requireInput(p && fs.existsSync(p.root), "Project folder unavailable.");
    requireInput(
      b.root === undefined || b.root === p.root,
      "The project folder changed. Reopen the run form.",
    );
    requireInput(b.scope === "all" || areas(p).some((s) => s.id === b.scope));
    requireInput(
      ["local", "codex", "deep", "agent"].includes(b.mode) &&
        (b.verify === undefined || typeof b.verify === "boolean") &&
        (b.research === undefined || typeof b.research === "boolean") &&
        (b.advisories === undefined || typeof b.advisories === "boolean") &&
        typeof b.brief === "string" &&
        b.brief.length <= 1500,
    );
    requireInput(
      Array.isArray(b.agents) &&
        b.agents.length &&
        b.agents.length <= agents.length,
    );
    let ids = [...new Set(b.agents)];
    if (b.mode !== "agent") {
      ids = ids.filter((id) => !agents.find((a) => a.id === id)?.ai);
      requireInput(
        ids.length,
        "Those specialists have no local check. Use AI audit.",
      );
    }
    if (b.mode === "agent")
      requireInput(
        !state.runs.some((r) => r.mode === "agent" && r.jobs.some(active)),
        "An AI audit is already active. Check Manager before starting another.",
      );
    if (b.mode === "deep") {
      requireInput(
        ids.every((id) => ["bugs", "types"].includes(id)),
        "Deep scan uses PHP and JavaScript/TypeScript analysis.",
      );
      requireInput(
        !state.runs.some((r) => r.mode === "deep" && r.jobs.some(active)),
        "Another deep scan is active. Check Manager.",
      );
    }
    requireInput(
      ids.every(
        (id) =>
          agents.some((a) => a.id === id) &&
          !state.disabled.includes(id) &&
          !isFired(state, id),
      ),
      "Select enabled agents.",
    );
    requireInput(
      state.runs.flatMap((r) => r.jobs).filter(active).length + ids.length <=
        60,
      "Queue limit reached.",
    );
    const provider = ["agent", "codex"].includes(b.mode)
      ? choose(providers, b.provider, b.research)
      : undefined;
    // An optional model and effort for this run, passed to the CLI as given.
    const option = (v) =>
      v === undefined ||
      (typeof v === "string" && /^[a-z0-9][a-z0-9.[\]-]{0,63}$/i.test(v));
    requireInput(
      option(b.model) && option(b.effort),
      "Invalid model or effort.",
    );
    if (b.model || b.effort)
      requireInput(
        provider && publicProviders([provider])[0].tunable,
        "This provider does not support model or effort overrides.",
      );
    const model =
        b.model ?? (provider?.id === "codex" ? codexModel : undefined),
      effort = b.effort ?? (provider?.id === "codex" ? codexEffort : undefined);
    const run = {
      id: randomUUID(),
      requestId: b.requestId,
      realRoot: fs.realpathSync.native(p.root),
      provider: provider?.id,
      providerName:
        provider &&
        provider.name +
          (model ? " · " + model : "") +
          (effort ? " " + effort : ""),
      model,
      effort,
      time: now(),
      project: p.id,
      root: p.root,
      scope: b.scope,
      brief: ["agent", "codex"].includes(b.mode) ? b.brief : "",
      research: b.mode === "agent" && b.research === true,
      // Allows Known Vulnerabilities to send public package names and
      // versions to the OSV advisory database.
      advisories: b.mode === "agent" && b.advisories === true,
      mode: b.mode,
      verify: b.mode === "agent" && b.verify !== false,
      commit: commitOf(p.root),
      jobs: ids.map((agent) => ({ agent, id: randomUUID(), status: "queued" })),
    };
    save([run, ...state.runs]);
    queue();
    return { id: run.id };
  }
  if (url === "/api/employment" || url === "/api/agent")
    requireInput(
      b.revision === (state.employment[b.agent]?.revision || 0),
      "Staffing has changed. Reload the agent and try again.",
    );
  if (url === "/api/employment") {
    employment(state, b.agent, b.action, b.reason, abort);
  } else if (url === "/api/policy") {
    requireInput(typeof b.enabled === "boolean");
    state.autoFire = b.enabled;
    record(
      state,
      null,
      "HR policy",
      b.enabled
        ? "Automatic dismissal enabled for future strikes."
        : "Manual dismissal only.",
    );
  } else if (url === "/api/feedback") {
    feedback(state, b.job, b.rating, abort);
  } else if (url === "/api/pause") {
    requireInput(typeof b.paused === "boolean");
    state.paused = b.paused;
  } else if (url === "/api/agent") {
    requireInput(
      agents.some((a) => a.id === b.agent) &&
        !isFired(state, b.agent) &&
        typeof b.enabled === "boolean",
    );
    state.employment[b.agent] = {
      ...state.employment[b.agent],
      revision: b.revision + 1,
    };
    state.disabled = state.disabled.filter((id) => id !== b.agent);
    if (!b.enabled) state.disabled.push(b.agent);
    record(
      state,
      b.agent,
      b.enabled ? "Enabled" : "Disabled",
      "For future assignments.",
    );
  } else if (url === "/api/stop") {
    const run = state.runs.find((r) => r.id === b.run);
    requireInput(run);
    const single = Object.hasOwn(b, "job");
    requireInput(
      single
        ? typeof b.job === "string" &&
            run.jobs.some((j) => j.id === b.job && active(j))
        : run.jobs.some(active) || checking(run),
      "Choose an active assignment or run.",
    );
    if (!single) {
      if (run.verification?.status === "queued") {
        run.verification.status = "cancelled";
        run.verification.ended = now();
      }
      run.verify = false;
      verifying.get(run.id)?.abort();
    }
    for (const j of run.jobs)
      if (active(j) && (!single || j.id === b.job)) {
        j.status = "cancelled";
        finish(state, j);
        live.get(j.id)?.abort();
      }
  } else if (url === "/api/verify") {
    const run = state.runs.find((r) => r.id === b.run);
    requireInput(
      run?.mode === "agent" && fs.existsSync(run.root),
      "Choose an AI audit.",
    );
    requireInput(
      !run.jobs.some(active) && !checking(run),
      "This run is still working.",
    );
    verifyProject(run);
    choose(providers, run.provider, false);
    requireInput(candidates(run).length, "This run has no findings to verify.");
    const previous = run.verification;
    enqueueVerify(run);
    try {
      save();
    } catch (error) {
      run.verification = previous;
      throw error;
    }
    queue();
    return { ok: true };
  } else if (url === "/api/resolve") {
    const j = state.runs.flatMap((r) => r.jobs).find((j) => j.id === b.job);
    requireInput(
      Number.isInteger(b.index) &&
        j?.findings?.[b.index] &&
        typeof b.resolved === "boolean",
    );
    const list = (state.resolved[j.id] || []).filter((i) => i !== b.index);
    if (b.resolved) list.push(b.index);
    state.resolved[j.id] = list;
  } else throw Error("Unknown action.");
  settleRuns();
  save();
  queue();
  return { ok: true };
}
const types = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
const server = http.createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  function send(status, data, type = "application/json") {
    res.writeHead(status, { "Content-Type": type });
    res.end(type === "application/json" ? JSON.stringify(data) : data);
  }
  const url = req.url.split("?")[0];
  if (
    req.headers.host !== host ||
    req.headers["x-forwarded-for"] ||
    (req.headers.origin && req.headers.origin !== origin)
  )
    return send(403, { error: "Local access only." });
  try {
    if (req.method === "GET" || req.method === "HEAD") {
      if (url === "/api/health") return send(200, { app: "AgentDesk" });
      if (url.startsWith("/api/evidence/")) {
        const id = url.slice("/api/evidence/".length);
        const run = state.runs.find((r) =>
          r.jobs.some((j) => j.id === id && j.evidence),
        );
        if (!run || !fs.existsSync(evidencePath(id)))
          return send(404, { error: "No file log for this assignment." });
        const job = run.jobs.find((j) => j.id === id);
        const manifest = JSON.parse(fs.readFileSync(evidencePath(id), "utf8"));
        verify({ ...job, manifest });
        return send(200, {
          run: run.id,
          mode: run.mode,
          provider: run.provider,
          providerName: run.providerName,
          scope: run.scope,
          root: run.root,
          job: id,
          agent: job.agent,
          started: job.started,
          ended: job.ended,
          status: job.status,
          checked: job.checked,
          evidence: job.evidence,
          summary: job.summary,
          ...manifest,
        });
      }
      if (url === "/api/state") {
        const etag = '"' + token + "-" + revision + '"';
        res.setHeader("ETag", etag);
        if (req.headers["if-none-match"] === etag) {
          res.writeHead(304);
          res.end();
          return;
        }
        const prior = req.headers["if-none-match"];
        if (
          req.headers["x-agentdesk-delta"] === "1" &&
          prior?.startsWith('"' + token + "-")
        ) {
          const n = Number(prior.slice(token.length + 2, -1));
          if (Number.isSafeInteger(n) && n >= baseRevision && n < revision)
            return send(200, {
              progressOnly: true,
              patches: [...patches.values()],
            });
        }
        return send(200, {
          workers,
          storageError,
          providers: publicProviders(providers),
          threshold,
          team: agents.map((a) => stats(state, a.id)),
          ...state,
          token,
          agents,
          projects: projects.map((p) => ({ ...p, areas: areas(p) })),
        });
      }
      const file = url === "/" ? "index.html" : url.slice(1);
      const ext = path.extname(file);
      if (!/^[a-z0-9.-]+$/i.test(file) || !types[ext]) return send(404, {});
      const asset = path.join(root, "public", file);
      if (!fs.existsSync(asset)) return send(404, {});
      if (ext === ".svg") {
        const stat = fs.statSync(asset);
        const tag = '"' + stat.size + "-" + stat.mtimeMs + '"';
        res.setHeader("Cache-Control", "private, max-age=3600");
        res.setHeader("ETag", tag);
        if (req.headers["if-none-match"] === tag) {
          res.writeHead(304);
          return res.end();
        }
      }
      return send(200, fs.readFileSync(asset), types[ext]);
    }
    if (
      req.method !== "POST" ||
      req.headers["x-agentdesk"] !== token ||
      req.headers["content-type"] !== "application/json"
    )
      return send(403, { error: "Reload the panel." });
    let body = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      body += part;
      requireInput(body.length < 12000);
    }
    send(200, await action(url, JSON.parse(body)));
  } catch (e) {
    send(400, { error: e.message });
  }
});
server.on("error", (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
  host = "127.0.0.1:" + server.address().port;
  origin = "http://" + host;
  fs.mkdirSync(auditDir, { recursive: true });
  if (fs.existsSync(database))
    Object.assign(state, JSON.parse(fs.readFileSync(database, "utf8")));
  for (const r of state.runs) {
    // Never start paid verification on a historical run after a restart.
    r.autoChecked = true;
    if (checking(r)) {
      r.verification.status = "failed";
      delete r.verification.attemptCommit;
      r.verification.error = "Service restarted. Verify the run again.";
    }
    for (const j of r.jobs)
      if (active(j)) {
        j.status = "failed";
        const last =
          j.pulse || j.reviewStarted || j.checkedAt || j.started || r.time;
        finish(state, j, last);
        j.interrupted = true;
        j.recoveredAt = now();
        j.error = "Service restarted. Start a new run to retry.";
      }
  }
  // A crash can strand a new file log before its job is saved. Only collect
  // unreferenced AgentDesk manifests, and never delete a referenced log.
  const referenced = new Set(
    state.runs.flatMap((r) => r.jobs.map((j) => j.id)),
  );
  const pending = new Set(
    (state.cleanup || []).filter((id) => !referenced.has(id)),
  );
  for (const name of fs.readdirSync(auditDir)) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.json$/.test(name))
      continue;
    const id = name.slice(0, -5);
    if (referenced.has(id) || pending.has(id)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(evidencePath(id), "utf8"));
      if (Array.isArray(manifest.entries) && Array.isArray(manifest.skipped))
        pending.add(id);
    } catch {
      /* Leave unknown files alone. */
    }
  }
  state.cleanup = [...pending];
  try {
    save();
  } catch {
    /* retry scheduled */
  }
  console.log(origin);
});
