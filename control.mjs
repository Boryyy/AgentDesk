import { projectByName } from "./catalog.mjs";
const base = "http://127.0.0.1:4747/api/";
const argv = process.argv.slice(2);
const extra = {};
for (const name of ["model", "effort"]) {
  const at = argv.indexOf("--" + name);
  if (at < 0) continue;
  const value = argv.splice(at, 2)[1];
  if (!value || value.startsWith("--"))
    throw Error("Specify a value for --" + name);
  extra[name] = value;
}
// Lets Known Vulnerabilities send public package names to osv.dev.
const lookup = argv.indexOf("--advisories");
if (lookup >= 0) argv.splice(lookup, 1);
const flag = argv.findIndex(
  (x) => x === "--provider" || x.startsWith("--provider="),
);
let provider;
if (flag >= 0) {
  const opt = argv.splice(flag, 1)[0];
  provider = opt === "--provider" ? argv.splice(flag, 1)[0] : opt.slice(11);
  if (!provider || !["audit", "research", "review"].includes(argv[0]))
    throw Error("Use --provider ID with audit, research or review.");
}
if (
  Object.keys(extra).length &&
  !["audit", "research", "review"].includes(argv[0])
)
  throw Error("Use --model and --effort with audit, research or review.");
const [cmd = "status", project, scope = "all", agent = "all", ...focus] = argv;
const state = await fetch(base + "state").then((r) => r.json());
function selectedRun() {
  const r =
    project === undefined
      ? state.runs[0]
      : state.runs.find((r) => r.id === project);
  if (!r) throw Error("Run not found.");
  return r;
}
function selectedProject() {
  const p = projectByName(state.projects, project);
  if (!p) throw Error("Unknown project.");
  return p;
}
async function send(action, body) {
  const res = await fetch(base + action, {
    method: "POST",
    headers: { "content-type": "application/json", "x-agentdesk": state.token },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  console.log(data);
}
if (cmd === "providers") console.table(state.providers);
else if (cmd === "team" || cmd === "hr") {
  console.table(
    state.team.map((t) => ({
      agent: t.agent,
      status: t.status,
      completed: t.completed,
      passed: t.good + "/" + t.sample,
      strikes: t.streak,
      blocked: t.blocked,
    })),
  );
  console.log(
    "Auto-dismissal",
    state.autoFire ? "on" : "off",
    "after",
    state.threshold,
    "consecutive strikes",
  );
  if (cmd === "hr") console.table(state.decisions.slice(0, 20));
} else if (["fire", "rehire"].includes(cmd)) {
  await send("employment", {
    agent: project,
    action: cmd,
    revision: state.team.find((t) => t.agent === project)?.revision,
    reason: process.argv.slice(4).join(" "),
  });
} else if (cmd === "policy") {
  if (!["on", "off"].includes(project))
    throw Error("Use policy on or policy off.");
  await send("policy", { enabled: project === "on" });
} else if (cmd === "rate") {
  await send("feedback", { job: project, rating: scope });
} else if (cmd === "evidence") {
  const r = selectedRun();
  const jobs =
    scope === "all" ? r.jobs : r.jobs.filter((j) => j.agent === scope);
  if (!jobs.length) throw Error("No such agent in this run.");
  if (scope === "all") {
    console.table(
      jobs.map((j) => ({
        agent: j.agent,
        status: j.status === "completed" && !j.checked ? "skipped" : j.status,
        checked: j.checked,
        method: j.evidence?.engine,
        omitted: j.evidence?.omitted,
        ms:
          !j.interrupted && j.ended && j.started
            ? Date.parse(j.ended) - Date.parse(j.started)
            : undefined,
        findings: j.findings?.length,
      })),
    );
  } else {
    const res = await fetch(base + "evidence/" + jobs[0].id);
    const body = await res.json();
    if (!res.ok) throw Error(body.error);
    console.log(JSON.stringify(body, null, 2));
  }
} else if (cmd === "status") {
  console.log(state.paused ? "Queue paused" : "Queue open", state.disabled);
  for (const r of state.runs.slice(0, 10))
    console.log(
      r.id,
      state.projects.find((p) => p.id === r.project)?.name,
      r.scope,
      r.providerName || r.mode,
      r.jobs
        .map(
          (j) =>
            j.agent +
            ": " +
            j.status +
            " (" +
            (j.findings?.length ?? "-") +
            ")",
        )
        .join(", "),
      r.verification
        ? "| verification " +
            r.verification.status +
            (r.verification.progress
              ? " " +
                r.verification.progress.done +
                "/" +
                r.verification.progress.total
              : "")
        : "",
    );
} else if (cmd === "list") {
  for (const p of state.projects)
    console.log(p.id, p.name, p.areas.map((a) => a.id).join(" "));
  console.log("Agents:", state.agents.map((a) => a.id).join(" "));
} else if (cmd === "deep") {
  await send("start", {
    project: selectedProject().id,
    scope,
    mode: "deep",
    brief: "",
    agents: ["bugs", "types"].filter(
      (id) => !state.disabled.includes(id) && !state.employment[id]?.firedAt,
    ),
  });
} else if (cmd === "audit" || cmd === "research") {
  const p = selectedProject();
  const ids =
    argv[3] === undefined
      ? ["bugs"]
      : agent === "all"
        ? state.agents
            .filter(
              (a) =>
                !state.disabled.includes(a.id) &&
                !state.employment[a.id]?.firedAt &&
                (!a.needs || p[a.needs]),
            )
            .map((a) => a.id)
        : agent.split(",");
  await send("start", {
    project: p.id,
    scope,
    agents: ids,
    mode: "agent",
    ...extra,
    provider,
    research: cmd === "research",
    advisories: lookup >= 0 || undefined,
    brief: focus.join(" "),
  });
} else if (cmd === "run" || cmd === "review") {
  await send("start", {
    project: selectedProject().id,
    scope,
    agents:
      agent === "all"
        ? state.agents
            .filter((a) => !a.ai)
            .map((a) => a.id)
            .filter(
              (id) =>
                !state.disabled.includes(id) && !state.employment[id]?.firedAt,
            )
        : agent.split(","),
    provider,
    ...extra,
    mode: cmd === "review" ? "codex" : "local",
    brief: focus.join(" "),
  });
} else if (cmd === "verify") {
  await send("verify", {
    run: selectedRun().id,
  });
} else if (cmd === "verdicts") {
  const r = selectedRun();
  const v = r?.verification;
  if (!v) throw Error("This run has not been verified.");
  console.log(v.status, v.progress ?? "", v.counts ?? "", v.error ?? "");
  for (const j of r.jobs)
    for (const [i, f] of (j.findings || []).entries()) {
      const x = v.items?.[j.id + ":" + i];
      if (x?.lead && (scope === "all" || scope === x.verdict))
        console.log(
          "[" + x.verdict + " · " + (x.level || f.level) + "]",
          f.file + ":" + f.line,
          "|",
          f.title,
          x.copies ? "(+" + x.copies + " duplicates)" : "",
          "\n    ",
          x.reason,
        );
    }
} else if (cmd === "stop") await send("stop", { run: project });
else if (cmd === "pause" || cmd === "resume")
  await send("pause", { paused: cmd === "pause" });
else if (cmd === "report") console.log(JSON.stringify(selectedRun(), null, 2));
else
  throw Error(
    "Use providers, team, hr, fire, rehire, rate, policy, status, evidence, list, run, deep, review, audit, research, verify, verdicts, stop, pause, resume or report.",
  );
