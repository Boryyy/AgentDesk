import http from "node:http";
import fs from "node:fs";
import path from "node:path";

import { verify, comparison } from "./evidence.mjs";
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { dataDir, discover, choose, publicProviders } from "./providers.mjs";
import { areas, agents, git, checkSections } from "./catalog.mjs";
// Lets a later verification say whether the code moved on after the audit.
function commitOf(root) {
  try {
    return git(root, "rev-parse", "--short", "HEAD").trim();
  } catch {}
}
import { review, slow } from "./review.mjs";

import {
  active,
  now,
  threshold,
  stats,
  staffing,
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
}
const test = process.argv.includes("--test-panel");
const port = test ? 4748 : 4747;
const host = "127.0.0.1:" + port,
  origin = "http://" + host,
  token = randomUUID();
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
const live = new Map();
let revision = 0;
const abort = (id) => live.get(id)?.abort();
function save() {
  revision++;
  fs.writeFileSync(database + ".tmp", JSON.stringify(state));
  fs.renameSync(database + ".tmp", database);
}
function queue() {
  if (state.paused) return;
  for (const run of [...state.runs].reverse()) {
    for (const job of run.jobs) {
      if (live.size >= 2) return;
      if (job.status !== "queued" || live.has(job.id)) continue;
      const ctrl = new AbortController();
      live.set(job.id, ctrl);
      execute(run, job, ctrl.signal).finally(() => {
        live.delete(job.id);
        if (run.verify && !run.verification && !run.jobs.some(active))
          startVerify(run);
        save();
        queue();
      });
    }
  }
}
// Second pass over an AI audit: a fresh session re-reads each finding's code,
// tries to refute it and merges reports that share a root cause.
const verifying = new Map();
function startVerify(run) {
  const findings = run.jobs.flatMap((j) =>
    j.status === "completed"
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
  if (!findings.length) return false;
  const ctrl = new AbortController();
  verifying.set(run.id, ctrl);
  const v = (run.verification = {
    status: "running",
    started: now(),
    total: findings.length,
    commit: commitOf(run.root),
  });
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./verify.mjs", import.meta.url), {
      workerData: {
        mode: "verify",
        project: projects.find((p) => p.id === run.project),
        scope: run.scope,
        provider: {
          ...choose(providers, run.provider, false),
          model: run.model,
          effort: run.effort,
        },
        findings,
      },
    });
    const stop = () => worker.postMessage("cancel");
    ctrl.signal.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, 3600000);
    worker.once("error", reject);
    worker.on("message", (msg) => {
      if (msg.progress) {
        v.progress = msg.progress;
        revision++;
      } else resolve(msg.result);
    });
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Verification interrupted or timed out."));
    });
  })
    .then((result) => Object.assign(v, result, { status: "completed" }))
    .catch((e) => {
      v.status = ctrl.signal.aborted ? "cancelled" : "failed";
      v.error = String(e.message).slice(0, 400);
    })
    .finally(() => {
      v.ended = now();
      delete v.progress;
      verifying.delete(run.id);
      save();
    });
  return true;
}
async function execute(run, job, signal) {
  job.started = now();
  job.status = run.mode === "agent" ? "reviewing" : "running";
  try {
    save();
    const workerData = {
      project: projects.find((p) => p.id === run.project),
      scope: run.scope,
      mode: run.mode,
      research: run.research,
      provider: run.provider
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
    const result = await new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL(
          run.mode === "agent"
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
        ["agent", "deep"].includes(run.mode)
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
          revision++;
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
    if (prompt) {
      job.status = "reviewing";
      job.reviewStarted = now();
      save();
      job.review = await review(prompt, signal, workerData.provider);
    }
    if (!signal.aborted) job.status = job.checked ? "completed" : "skipped";
  } catch (e) {
    if (!signal.aborted) {
      job.status = "failed";
      job.error = e.message.slice(0, 400);
    }
  } finally {
    job.ended = now();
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
    const p = projects.find((p) => p.id === b.project);
    requireInput(p && fs.existsSync(p.root), "Project folder unavailable.");
    requireInput(b.scope === "all" || areas(p).some((s) => s.id === b.scope));
    requireInput(
      ["local", "codex", "deep", "agent"].includes(b.mode) &&
        (b.research === undefined || typeof b.research === "boolean") &&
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
    const model = provider ? b.model : undefined,
      effort = provider ? b.effort : undefined;
    const run = {
      id: randomUUID(),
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
      mode: b.mode,
      verify: b.mode === "agent" && b.verify !== false,
      commit: commitOf(p.root),
      jobs: ids.map((agent) => ({ agent, id: randomUUID(), status: "queued" })),
    };
    state.runs.unshift(run);
    const past = state.runs.filter((r) => !r.jobs.some(active));
    for (const old of past.slice(99)) {
      state.runs.splice(state.runs.indexOf(old), 1);
      for (const j of old.jobs) {
        delete state.resolved[j.id];
        if (j.evidence) fs.rmSync(evidencePath(j.id), { force: true });
      }
    }
    save();
    queue();
    return { id: run.id };
  }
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
    if (!b.job) {
      run.verify = false;
      verifying.get(run.id)?.abort();
    }
    for (const j of run.jobs)
      if (active(j) && (!b.job || j.id === b.job)) {
        j.status = "cancelled";
        j.ended = now();
        live.get(j.id)?.abort();
      }
  } else if (url === "/api/verify") {
    const run = state.runs.find((r) => r.id === b.run);
    requireInput(
      run?.mode === "agent" && fs.existsSync(run.root),
      "Choose an AI audit.",
    );
    requireInput(
      !run.jobs.some(active) && !verifying.has(run.id),
      "This run is still working.",
    );
    requireInput(verifying.size < 1, "Another verification is running.");
    delete run.verification;
    requireInput(startVerify(run), "This run has no findings to verify.");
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
        return send(200, {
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
  fs.mkdirSync(auditDir, { recursive: true });
  if (fs.existsSync(database))
    Object.assign(state, JSON.parse(fs.readFileSync(database, "utf8")));
  for (const r of state.runs) {
    if (r.verification?.status === "running") {
      r.verification.status = "failed";
      r.verification.error = "Service restarted. Verify the run again.";
    }
    for (const j of r.jobs)
      if (active(j)) {
        j.status = "failed";
        j.ended = now();
        j.error = "Service restarted. Start a new run to retry.";
      }
  }
  save();
  console.log(origin);
});
