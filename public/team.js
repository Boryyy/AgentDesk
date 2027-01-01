const tiers = ["critical", "high", "medium", "low", "info"];
let severity = "all",
  originFilter = "all",
  showAll = false;
const activeRun = (r) =>
  r.jobs.some(busy) || (r.verification && busy(r.verification));
function verification(r) {
  if (r.mode !== "agent" || r.jobs.some(busy)) return "";
  const v = r.verification,
    again = (label) =>
      button("verifyRun", label, "check-check", "btn", attr(r.id));
  const head = (text, action = "") =>
    `<div class="sectiontitle"><h2>Verification</h2><small>${text}</small></div>${action}`;
  if (!v)
    return r.jobs.some((j) => j.findings?.length)
      ? head("Not run") +
          `<div class="panel summary"><p>These findings have not had a second pass. The verifier checks citations and groups duplicates within each batch.</p>${again("Verify findings")}</div>`
      : "";
  if (v.status === "queued")
    return (
      head("Queued") +
      `<div class="panel summary"><p>${data.paused ? "Verification will wait until the queue resumes." : "Waiting for a verifier."}</p></div>`
    );
  if (v.status === "running")
    return (
      head("Running") +
      `<div class="panel summary"><p>${icon("loader-circle", 14)} The verifier is re-reading the code behind ${v.total} findings${v.progress ? " · session " + Math.min(v.progress.done + 1, v.progress.total) + " of " + v.progress.total : ""}.</p></div>`
    );
  if (v.status !== "completed")
    return (
      head(v.status) +
      `<div class="panel summary"><p class="notice">${esc(v.error || "Verification stopped.")}${v.items ? " Earlier verdicts are still shown." : ""}</p>${again("Verify again")}</div>`
    );
  const c = v.counts;
  return (
    head(
      v.total +
        " reports → " +
        c.groups +
        " groups · " +
        duration(Date.parse(v.ended) - Date.parse(v.started)),
    ) +
    summaryTiles([
      ["Confirmed", c.confirmed],
      ["Refuted", c.refuted],
      ["Uncertain", c.uncertain],
      ["Duplicates merged", c.duplicates],
    ]) +
    `<div class="panel summary">${
      v.commit && r.commit !== v.commit
        ? `<p class="notice">${r.commit ? "The code moved from " + esc(r.commit) + " to " + esc(v.commit) + " after this audit" : "This audit predates commit tracking and was verified against " + esc(v.commit)}. Refuted can mean the defect has since been fixed.</p>`
        : ""
    }<p>${v.sessions} verifier session${v.sessions === 1 ? "" : "s"} made ${v.calls} tool calls and read ${v.lines.toLocaleString("en")} lines. ${c.unverified ? c.unverified + " could not be checked. " : ""}${v.failed ? v.failed + " session" + (v.failed === 1 ? "" : "s") + " failed. " : ""}Refuted and duplicate reports are hidden from the counts below. Open an assignment to see every report with its verdict. Confirmation is a reviewer judgment. Reproduce important findings with a test. Duplicate reports can remain across batches.</p>${c.unverified ? again("Verify again") : ""}</div>`
  );
}
const tier = (f) => ({ error: "high", warning: "medium" })[f.level] || f.level;
const sortSeverity = (a, b) => tiers.indexOf(tier(a)) - tiers.indexOf(tier(b));
const scanLabel = (mode) =>
  ({
    agent: "AI audit",
    deep: "Deep scan",
    local: "Quick checks",
    codex: "Quick checks + AI",
  })[mode];
const runLabel = (r) =>
  scanLabel(r.mode) +
  (["agent", "codex"].includes(r.mode)
    ? " · " + esc(r.providerName || "Codex")
    : "");
const badge = (f) => `<span class="severity ${tier(f)}">${tier(f)}</span>`;
const doneWork = (j) =>
  j.status === "completed" && (j.checked > 0 || !!j.review);
const skipped = (j) =>
  j.status === "skipped" || (j.status === "completed" && !doneWork(j));
const deepTeam = () =>
  enabled()
    .filter((a) => ["bugs", "types"].includes(a.id))
    .map((a) => a.id);
const engineName = (j) =>
  j.agent === "bugs"
    ? "PHPStan"
    : j.evidence?.extraRules
      ? "TypeScript + ESLint"
      : "TypeScript";
function scanStrip(items, runId = "") {
  const open = findings(items).filter(visibleOpen);
  return `<div class="severityStrip">${tiers
    .map((t) => {
      const n = open.filter((f) => tier(f) === t).length;
      return `<button class="${t} ${!runId && severity === t ? "selected" : ""}" data-act="${runId ? "runLevel" : "severity"}" data-id="${t}" data-run="${runId}" ${runId && !n ? "disabled" : ""}><small><i></i>${t}</small><b>${n}</b></button>`;
    })
    .join("")}</div>`;
}
function deepOverview() {
  const r = runs().find((x) => x.mode === "deep" && x.scope === scope);
  if (!r) return "";
  return `<section class="deepOverview"><div class="row spread"><h3>Deep scan</h3>${button("showRun", r.jobs.some(busy) ? "Track progress" : "Open report", "arrow-right", "more", attr(r.id))}</div>
 <p>${date(r.time)} · ${r.jobs.map((j) => engineName(j) + " " + (doneWork(j) ? j.checked + " files" : skipped(j) ? "no matches" : j.status)).join(" · ")}</p>
 ${scanStrip(r.jobs, r.id)}</section>`;
}
function filtersFor(all) {
  const origin = all.filter(
    (f) =>
      originFilter === "all" ||
      (originFilter === "quick"
        ? ["local", "codex"].includes(f.j.run.mode)
        : originFilter === f.j.run.mode),
  );
  const tucked = origin.filter((f) => f.hidden).length;
  const scoped = origin.filter((f) => showAll || !f.hidden);
  const selected = scoped.filter(
    (f) =>
      severity === "all" ||
      tier(f) === severity ||
      (severity === "priority" && ["critical", "high"].includes(tier(f))),
  );
  return `<div class="filters">${[
    ["all", "All modes"],
    ["agent", "AI audits"],
    ["deep", "Deep scans"],
    ["quick", "Quick checks"],
  ]
    .map(([id, label]) =>
      button(
        "origin",
        label,
        "",
        "chip " + (originFilter === id ? "chosen" : ""),
        pressed(id, originFilter === id),
      ),
    )
    .join("")}
 ${button("severity", "Critical + high", "", "chip " + (severity === "priority" ? "chosen" : ""), pressed("priority", severity === "priority"))}${tucked ? button("showAll", (showAll ? "Hide " : "Show ") + tucked + " refuted or duplicate", "", "chip " + (showAll ? "chosen" : ""), `aria-pressed="${showAll}"`) : ""}</div>
 <div class="severityStrip">${tiers.map((t) => `<button class="${t} ${severity === t ? "selected" : ""}" data-act="severity" aria-pressed="${severity === t}" data-id="${t}"><small><i></i>${t}</small><b>${scoped.filter((f) => tier(f) === t && (filter === "all" || (filter === "reviewed") === f.done)).length}</b></button>`).join("")}</div>
 <div class="filters">${["open", "reviewed", "all"].map((id) => button("filter", id + " " + selected.filter((f) => id === "all" || (id === "reviewed") === f.done).length, "", "chip " + (filter === id ? "chosen" : ""), pressed(id, filter === id))).join("")}${severity !== "all" ? button("severity", "Clear severity", "x", "more", attr("all")) : ""}</div>
 ${findingList(
   selected.filter(
     (f) => filter === "all" || (filter === "reviewed") === f.done,
   ),
   true,
   "findings",
 )}`;
}
function deepLaunch() {
  const agents = deepTeam();
  if (!agents.length) throw Error("Enable Bug Hunter or Type Safety first.");
  return launch(agents, scope, "deep");
}

let selectedRun = new URLSearchParams(location.search).get("run"),
  group = "Core",
  staffTab = "Team",
  etag;
const score = (id) => data.team.find((t) => t.agent === id);
const fired = (id) => !!data.employment[id]?.firedAt;
const attention = (t) => ["Review due", "Watch", "Blocked"].includes(t.status);
const groups = () => [...new Set(data.agents.map((a) => a.group))];
const lead = (n) =>
  `<span class="bot ${n === 20 ? "teal" : "purple"}"><img src="/bot${n}.svg" alt=""></span>`;
const attr = (id) => `data-id="${id}"`;
const pressed = (id, value) => attr(id) + ` aria-pressed="${value}"`;
const readable = (t) => t.status;
const color = (t) =>
  t.firedAt
    ? "fired"
    : attention(t)
      ? "watch"
      : t.status === "Healthy"
        ? "ok"
        : "muted";
function summaryTiles(entries) {
  return `<div class="tiles">${entries.map(([k, v]) => `<div><small>${k}</small><strong>${v}</strong></div>`).join("")}</div>`;
}
function leads() {
  const live = jobs().filter(busy).length,
    review = data.team.filter(attention).length;
  const lastRun = runs()[0];
  const activeCount = data.team.filter((t) => !t.firedAt).length;
  const info = live
    ? live + " assigned now"
    : lastRun
      ? lastRun.jobs.filter(doneWork).length +
        " of " +
        lastRun.jobs.length +
        " completed last run"
      : "Ready for assignments";
  return `<div class="leads">
 <button data-act="nav" data-page="manager">${lead(20)}<div><b>Manager</b><small>${info}</small></div>${icon("chevron-right")}</button>
 <button data-act="nav" data-page="hr">${lead(21)}<div><b>Human resources</b><small>${activeCount} on staff · ${review} need review</small></div>${icon("chevron-right")}</button></div>`;
}
function tabs(all) {
  return `<div class="filters groups">${[...(all ? ["All"] : []), ...groups()].map((g) => button("group", g, "", "chip " + (group === g ? "chosen" : ""), pressed(g, group === g))).join("")}</div>`;
}
function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return Math.round(ms) + " ms";
  if (ms < 60000) return (ms / 1000).toFixed(2) + " s";
  return Math.floor(ms / 60000) + "m " + Math.floor((ms % 60000) / 1000) + "s";
}
function priority(items) {
  const list = findings(items).filter(visibleOpen);
  const grouped = new Map();
  for (const f of list) {
    const key = [tier(f), f.j.agent, f.title].join("|");
    if (!grouped.has(key)) grouped.set(key, { ...f, total: 0 });
    grouped.get(key).total++;
  }
  return [...grouped.values()].sort(
    (a, b) => sortSeverity(a, b) || b.total - a.total,
  );
}
function reportText(r) {
  const entries = priority(r.jobs);
  return [
    project.name + " / " + area(r.scope) + " • " + date(r.time),
    r.providerName || scanLabel(r.mode),
    r.jobs.filter(doneWork).length +
      " of " +
      r.jobs.length +
      " assignments complete.",
    ...r.jobs.map((j) => getAgent(j.agent).name + " — " + workSummary(j)),
    ...entries.map(
      (f) =>
        tier(f) +
        " • " +
        getAgent(f.j.agent).name +
        " • " +
        f.title +
        " × " +
        f.total +
        " — " +
        f.file +
        (f.line ? ":" + f.line : "") +
        " — " +
        f.detail +
        (f.v ? " — Verifier: " + f.v.verdict + ". " + f.v.reason : ""),
    ),
    ...r.jobs
      .filter((j) => j.review)
      .map((j) => getAgent(j.agent).name + "\n" + j.review),
  ].join("\n");
}
function manager() {
  const list = runs(),
    r =
      list.find((v) => v.id === selectedRun) || list.find(activeRun) || list[0];
  const toolbar = `<div class="leadbar">${lead(20)}<div><h3>Team manager</h3><p>Worker limit: ${data.workers}. The queue is ${data.paused ? "paused" : "open"} across all projects.</p></div>${button("pause", data.paused ? "Resume queue" : "Pause queue", data.paused ? "play" : "pause")}</div>`;
  if (!r)
    return (
      toolbar +
      empty("No assignments yet. Choose New run to give the manager work.")
    );
  const work = r.jobs,
    remaining = work.filter(busy),
    failed = work.filter((j) => j.status === "failed"),
    done = work.filter(doneWork),
    noWork = work.filter(skipped);
  const issues = priority(work);
  const attention = issues
    .filter((f) => ["critical", "high"].includes(tier(f)))
    .reduce((n, f) => n + f.total, 0);
  const order = {
    running: 0,
    reviewing: 0,
    failed: 1,
    queued: 2,
    completed: 3,
    skipped: 4,
    cancelled: 4,
  };
  return (
    toolbar +
    `<div class="runpick"><select id="runpick" aria-label="Choose run">${list.map((v, i) => `<option value="${v.id}" ${r.id === v.id ? "selected" : ""}>${activeRun(v) ? "Active · " : ""}${runLabel(v)} · ${esc(area(v.scope))} · ${date(v.time)} · ${v.jobs.length} agent${v.jobs.length === 1 ? "" : "s"} · #${v.id.slice(0, 5)}</option>`).join("")}</select>
 ${activeRun(r) ? button("stopRun", "Stop run", "square", "btn danger", attr(r.id)) : button("brief", "Copy for T3", "copy", "btn", attr(r.id))}</div>
 ${summaryTiles([
   ["Completed", done.length + " / " + work.length],
   ["In progress", remaining.filter((j) => j.started).length],
   ["Queued", remaining.filter((j) => !j.started).length],
   ["Failed", failed.length],
 ])}
 ${runLogSummary(r)}
 ${r.mode === "agent" ? auditSummary(r) : ""}
 <div data-verification="${r.id}">${verification(r)}</div>
 <div class="sectiontitle"><h2>Manager’s report</h2><small>${runLabel(r)}</small></div>
 ${scanStrip(work, r.id)}
 <div class="panel summary">
 ${r.mode === "deep" ? `<p class="engineList">${work.map((j) => engineName(j) + " · " + (doneWork(j) ? j.checked + " files checked" : skipped(j) ? "no matches" : j.status === "running" ? `<span class="deepMetric" data-progress="${j.id}">${j.progress ? j.progress.done + " / " + j.progress.total + " files" : j.status}</span>` : j.status)).join("　·　")}</p>` : ""}
 <p>${remaining.length ? (data.paused ? "Pending assignments are paused." : "Tracking active assignments.") : activeRun(r) ? "Verification is " + r.verification.status + "." : "Run finished."} ${failed.length ? failed.length + " failed. Open the reports below for details. " : ""}${noWork.length ? noWork.length + " skipped. Open each assignment for details. " : ""}${attention ? attention + " critical or high priority findings to review." : done.length ? "No open critical or high findings in returned checks." : "No completed checks yet."} ${work.some((j) => j.status === "cancelled") ? "Some assignments were cancelled." : ""}</p>
 ${issues
   .slice(0, 4)
   .map(
     (f) =>
       `<button class="priority ${f.level}" data-act="details" data-id="${f.j.id}">${badge(f)}<b>${esc(f.title)}</b><small>${getAgent(f.j.agent).name}</small><span>× ${f.total}</span>${icon("chevron-right", 14)}</button>`,
   )
   .join("")}
 ${issues.length > 4 ? button("priorities", "See all " + issues.length + " groups " + icon("arrow-right", 14), "", "more", attr(r.id)) : ""}
 </div>
 <div class="sectiontitle"><h2>Assignments</h2><small>${esc(area(r.scope))}</small></div>
 <div class="panel worklist"><div class="workrow rowLabels"><span>Specialist</span><span>Status</span><span>Work checked</span><span>Time</span></div>${[
   ...work,
 ]
   .sort((a, b) => order[a.status] - order[b.status])
   .map((j) => {
     const a = getAgent(j.agent);
     const metric = checkLabel(j);
     return `<button class="workrow" data-act="details" data-id="${j.id}"><b>${bot(a, true)}${r.mode === "deep" ? engineName(j) : a.name}</b>${status(j)}<span data-progress="${j.id}">${esc(metric)}</span><small>${j.started ? `<time ${busy(j) ? 'data-clock="' + j.started + '"' : ""}>${esc(elapsed(j))}</time>` : "—"}</small>${icon("chevron-right", 15)}</button>`;
   })
   .join("")}</div>`
  );
}
function humanResources() {
  const all = data.team,
    review = all.filter(attention),
    removed = all.filter((t) => t.firedAt);
  const people =
    staffTab === "Team"
      ? all.filter((t) => !t.firedAt)
      : staffTab === "Fired"
        ? removed
        : review;
  return `<div class="leadbar policy">${lead(21)}<div><h3>Automatic dismissal</h3>
 <p>After ${data.threshold} consecutive strikes across projects. Rehire anytime.</p>${button("rules", "How decisions work " + icon("circle-help", 14), "", "more")}</div>${button("policy", "<i></i>", "", "switch " + (data.autoFire ? "on" : ""), `role="switch" aria-label="Automatic dismissal" aria-checked="${data.autoFire}"`)}</div>
 ${summaryTiles([
   ["On staff", all.length - removed.length],
   ["Healthy", all.filter((t) => t.status === "Healthy").length],
   ["Need review", review.length],
   ["Fired", removed.length],
 ])}
 <div class="filters">${["Team", "Need review", "Fired", "Activity"].map((tab) => button("staffTab", tab, "", "chip " + (staffTab === tab ? "chosen" : ""), pressed(tab, staffTab === tab))).join("")}</div>
 ${
   staffTab === "Activity"
     ? logList(data.decisions)
     : people.length
       ? `<div class="panel staff"><div class="person head"><span>Specialist</span><span>Standing</span><span>Passed</span><span>Strikes</span><span></span></div>
 ${people
   .map((t) => {
     const a = getAgent(t.agent);
     return `<div class="person"><button class="name" data-act="employee" data-id="${a.id}">${bot(a, true)}${a.name}</button><span class="standing ${color(t)}">${readable(t)}</span><span>${t.sample ? t.good + " / " + t.sample : "—"}</span><span>${t.streak} / ${data.threshold}</span>${button("employee", t.firedAt ? "Rehire" : "Review", "", "miniBtn", attr(a.id))}</div>`;
   })
   .join("")}</div>`
       : empty("No specialists in this group.")
 }`;
}
function logList(list) {
  if (!list.length) return empty("No HR activity yet.");
  return `<div class="panel">${list.map((d) => `<div class="log"><b>${getAgent(d.agent)?.name || "HR"} · ${esc(d.action)}</b><small>${date(d.time)}</small><p>${esc(d.reason)}</p></div>`).join("")}</div>`;
}

function currentEmployment(t, j) {
  return t.sinceSequence == null
    ? !t.since || j.started >= t.since
    : j.sequence > t.sinceSequence;
}
function employee(id) {
  const a = getAgent(id),
    t = score(id);
  const recent = data.runs
    .flatMap((r) =>
      r.jobs
        .filter((j) => j.agent === id && j.ended && currentEmployment(t, j))
        .map((j) => ({ ...j, run: r })),
    )
    .sort(
      (x, y) =>
        (y.sequence || 0) - (x.sequence || 0) || y.ended.localeCompare(x.ended),
    )
    .slice(0, 10);
  show(
    bot(a, true) + a.name,
    `<div class="row spread"><span class="standing ${color(t)}">${t.status}</span><small>All projects · current employment</small></div>
 <p>${a.desc}. ${t.completed} completed and ${t.blocked} blocked in retained history. ${t.streak} consecutive strikes.</p>
 ${t.firedAt ? `<div class="notice">Fired ${date(t.firedAt)} · ${esc(t.reason)}</div>` : ""}
 <div class="actions">${button("employment", t.firedAt ? "Rehire agent" : "Fire agent", t.firedAt ? "user-plus" : "user-minus", t.firedAt ? "btn primary" : "btn danger", attr(id))}${button("rules", "Scoring rules", "circle-help")}</div>
 <h3>Recent reports</h3>
 ${recent.length ? `<div class="panel">${recent.map((j) => `<button class="recent" data-act="evidence" data-id="${j.id}"><span>${esc(data.projects.find((p) => p.id === j.run.project)?.name || "Project")} · ${date(j.ended)}</span><b>${j.feedback === "rework" ? "Needs rework" : j.feedback === "useful" ? "Useful" : j.status === "completed" && !j.checked ? "No matches" : j.fault === "timeout" ? "Timeout" : j.fault === "report" ? "Invalid report" : j.status}</b>${icon("chevron-right", 14)}</button>`).join("")}</div>` : empty("No reports in this employment period.")}
 <h3>History</h3>${logList(data.decisions.filter((d) => d.agent === id).slice(0, 6))}`,
    true,
  );
}
function decision(id) {
  const a = getAgent(id),
    rehire = fired(id),
    revision = score(id).revision;
  show(
    (rehire ? "Rehire " : "Fire ") + a.name + "?",
    `<form id="decision">
 <p>${rehire ? "This starts a new scoring period and enables the agent for future assignments." : "This stops active and queued assignments for this agent across every project. Reports are kept. You can rehire later."}</p>
 <label for="reason">Reason for the HR log</label><textarea id="reason" required maxlength="300" rows="3" placeholder="Explain this decision"></textarea>
 <div class="actions end">${button("close", "Cancel")}<button class="btn ${rehire ? "primary" : "danger"}">${rehire ? "Rehire agent" : "Fire agent"}</button></div></form>`,
  );
  $("#decision").onsubmit = async (e) => {
    e.preventDefault();
    const submit = e.target.querySelector(
      "button[type=submit],button:not([type])",
    );
    submit.disabled = true;
    try {
      await post("employment", {
        agent: id,
        revision,
        action: rehire ? "rehire" : "fire",
        reason: $("#reason").value,
      });
      staffTab = rehire ? "Team" : "Fired";
      go("hr");
      toast(a.name + (rehire ? " rehired" : " fired"));
    } catch (err) {
      submit.disabled = false;
      toast(err.message, submit);
    }
  };
}
function rating(j) {
  if (j.status !== "completed" || !j.checked) return "";
  const t = score(j.agent);
  if (t.firedAt || !currentEmployment(t, j))
    return "<p>Archived employment period.</p>";
  return `<div class="rating"><b>Was this report useful?</b><div class="row">${button("rate", "Useful", "thumbs-up", "miniBtn " + (j.feedback === "useful" ? "chosen" : ""), pressed(j.id, j.feedback === "useful") + ' data-rating="useful"')}${button("rate", "Needs rework", "thumbs-down", "miniBtn " + (j.feedback === "rework" ? "chosen" : ""), pressed(j.id, j.feedback === "rework") + ' data-rating="rework"')}</div><small>Rework counts as one strike. ${data.autoFire ? "Three consecutive strikes trigger dismissal." : ""} Select again to clear.</small></div>`;
}
function rules() {
  show(
    "HR scoring rules",
    `<h3>What counts as work?</h3><p>Each completed report with at least one check passes unless you mark it Needs rework. A clean scan earns full credit. The manager checks the file log against the reported count and byte total. You judge usefulness.</p>
 <h3>What counts as a strike?</h3><p>A strike follows a Needs rework rating, a quick check timeout or a returned report that fails validation, including invalid JSON or unusable evidence. Provider timeouts and service failures do not count. A pass breaks the streak. Cancelled jobs, service restarts, infrastructure errors, AI provider outages and empty assignments are excluded.</p>
 <h3>Who can be fired?</h3><p>All specialists share the same policy. Scores use the last ten eligible reports per agent across all projects during the current employment period, in completion order. Rehiring resets the score. The manager and HR are built-in controls.</p>
 <p>Automatic dismissal is ${data.autoFire ? "on" : "off"}. When on, a new strike that brings the current streak to at least three stops that specialist’s work across all projects. Enabling the policy does not fire anyone retroactively. Reports and decisions remain in history.</p>`,
  );
}
document.addEventListener("change", (e) => {
  if (e.target.id === "runpick") {
    selectedRun = e.target.value;
    render();
  }
  if (e.target.id === "agentSelect") {
    agentFilter = e.target.value || null;
    render();
  }
});
setInterval(
  () =>
    document
      .querySelectorAll("[data-clock]")
      .forEach(
        (el) =>
          (el.textContent = duration(
            Date.now() - Date.parse(el.dataset.clock),
          )),
      ),
  1000,
);
