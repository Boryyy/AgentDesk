function elapsed(j) {
  if (j.interrupted) return "Unknown after restart";
  if (!j.started) return "—";
  return duration(
    (j.ended ? Date.parse(j.ended) : Date.now()) - Date.parse(j.started),
  );
}
function clock(j) {
  return j.started && !j.ended && busy(j)
    ? `<time data-clock="${esc(j.started)}">${esc(elapsed(j))}</time>`
    : esc(elapsed(j));
}
const bytes = (n) =>
  n < 1024
    ? n + " B"
    : n < 1048576
      ? (n / 1024).toFixed(1) + " KiB"
      : (n / 1048576).toFixed(1) + " MiB";
const kindName = {
  agent: "AI line reads",
  metadata: "Repository metadata",
  sizes: "File sizes only",
  source: "Source checks",
  compiler: "Compiler analysis",
};
function checkLabel(j) {
  if (j.evidence?.kind === "agent" && skipped(j)) return "No eligible source";
  if (skipped(j))
    return j.evidence?.omitted ? "Over size limit" : "No matching files";
  if (j.status === "cancelled") return "Stopped";
  if (j.status === "failed")
    return j.fault === "timeout" ? "Timed out" : "Check report";
  if (j.status === "queued") return "Waiting";
  if (j.status === "reviewing")
    return j.progress?.phase
      ? j.progress.done + " files · " + j.progress.calls + " calls"
      : "AI review";
  if (j.evidence?.kind === "agent")
    return j.checked + " / " + j.evidence.inventorySize + " files read";
  if (j.status === "running")
    return j.progress
      ? j.progress.done + " / " + j.progress.total
      : "Starting…";
  if (j.agent === "security") return j.checked + " metadata checks";
  if (j.agent === "performance") return j.checked + " file sizes";
  return j.checked + " files";
}
function workSummary(j) {
  return [
    skipped(j) ? "skipped" : j.status,
    j.evidence?.engine,
    checkLabel(j),
    elapsed(j),
    j.evidence?.omitted ? j.evidence.omitted + " excluded inputs" : "",
    j.error,
  ]
    .filter(Boolean)
    .join(" · ");
}
function runLogSummary(r) {
  const finished = r.jobs.filter((j) => !busy(j)),
    logs = r.jobs.filter((j) => j.evidence);
  const first = r.jobs
    .filter((j) => j.started)
    .map((j) => Date.parse(j.started));
  const end =
    finished.length === r.jobs.length
      ? Math.max(...finished.map((j) => Date.parse(j.ended)))
      : Date.now();
  const timed = finished.some((j) => j.interrupted)
    ? "Interrupted"
    : first.length
      ? duration(end - Math.min(...first))
      : "Waiting";
  const shown = r.jobs.filter((j) => j.comparison);
  const added = shown.reduce((n, j) => n + j.comparison.added.length, 0);
  const removed = shown.reduce((n, j) => n + j.comparison.removed, 0);
  const qty = r.jobs.filter(skipped).length;
  const hidden = logs.reduce((n, j) => n + j.evidence.omitted, 0);
  const title =
    r.mode === "agent"
      ? esc(r.providerName || "Codex") +
        " agents · " +
        (r.research ? "Web enabled" : "Project only")
      : r.mode === "codex"
        ? "Local + " + esc(r.providerName || "Codex")
        : r.mode === "deep"
          ? "Local static analysis"
          : "Local rule checks";
  return `<section class="runEvidence"><div class="proofTop"><div><b>${icon("clock-3", 16)} <time ${finished.length !== r.jobs.length && first.length ? 'data-clock="' + new Date(Math.min(...first)).toISOString() + '"' : ""}>${esc(timed)}</time></b><span>${title}</span></div>
 ${logs.length ? button("downloadRun", "Export log", "download", "miniBtn", attr(r.id)) : "<small>" + (first.length === finished.length && finished.length === r.jobs.length ? "Historical counts only" : "Awaiting results") + "</small>"}</div>
 <div class="rail" aria-label="Assignment status">${r.jobs.map((j) => `<button title="${getAgent(j.agent).name} · ${esc(checkLabel(j))} · ${esc(elapsed(j))}" aria-label="${getAgent(j.agent).name} details" data-act="details" data-id="${j.id}" data-progress="${j.id}" class="railMetric ${skipped(j) ? "skip" : j.status}"></button>`).join("")}</div>
 <div class="proofFoot"><span>${logs.length ? logs.length + " file logs" : "No file logs"} · ${qty} skipped · ${r.jobs.filter((j) => j.status === "cancelled").length} cancelled${hidden ? " · " + hidden + " excluded inputs" : ""}</span>
 ${shown.length ? button("changes", added + " new · " + removed + " no longer reported · " + shown.length + "/" + r.jobs.length + " compared", "git-branch", "more", attr(r.id)) : ""}</div></section>`;
}
function proofPanel(j) {
  if (!j.started) return "";
  const e = j.evidence;
  const queue = Date.parse(j.started) - Date.parse(j.run.time);
  const timing = `<small>Queue ${esc(duration(queue))} · ${j.ended ? "Duration" : "Elapsed"} ${clock(j)}</small>`;
  if (!e)
    return `<div class="proofMeta">${timing}${!busy(j) ? "<p>Only the original status and totals were saved. No file log is available.</p>" : ""}</div>`;
  const suppressed = Object.entries(e.disabled || {}).sort(
    (a, b) => b[1] - a[1],
  );
  return `<div class="proofMeta">
 <div class="proofTop"><b>${esc(e.engine)}</b>${button("files", "View file log", "files", "miniBtn", attr(j.id))}</div>
 <div class="proofStats"><span>${esc(checkLabel(j))}</span><span>${kindName[e.kind]}</span>${e.kind !== "metadata" ? `<span>${bytes(e.bytes)} on disk</span>` : ""}</div>
 ${timing}<small> · Analysis ${esc(duration(e.scanMs))}</small>
 ${e.kind === "agent" ? agentUsage(e) : ""}
 ${e.omitted ? `<p>${e.omitted} files excluded. Open the file log for reasons.</p>` : ""}
 ${j.comparison ? `<div class="delta">Since ${date(j.comparison.time)} · ${j.comparison.added.length} new · ${j.comparison.removed} no longer reported</div>` : ""}
 ${suppressed.length ? `<details><summary>Diagnostics outside the selected rules (${suppressed.reduce((n, [, v]) => n + v, 0)})</summary><div class="codes">${suppressed.map(([k, v]) => `<span>${esc(k)} × ${v}</span>`).join("")}</div></details>` : ""}
 ${e.extraRules ? `<details><summary>${e.extraRules.length} ESLint rules · ${e.linted} JS files</summary><div class="codes">${e.extraRules.map((x) => `<span>${esc(x)}</span>`).join("")}</div></details>` : ""}
 </div>`;
}
async function loadEvidence(id) {
  const response = await fetch("/api/evidence/" + id);
  const log = await response.json();
  if (!response.ok) throw Error(log.error);
  return log;
}
function download(name, object) {
  const href = URL.createObjectURL(
    new Blob([JSON.stringify(object, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}
async function downloadRun(r) {
  const files = [];
  for (const j of r.jobs) {
    files.push(
      j.evidence
        ? await loadEvidence(j.id)
        : { agent: j.agent, status: j.status, checked: j.checked, job: j.id },
    );
  }
  download("AgentDesk-" + r.id + ".json", {
    project: data.projects.find((p) => p.id === r.project)?.name,
    root: r.root,
    run: r.id,
    scope: r.scope,
    mode: r.mode,
    provider: r.provider,
    providerName: r.providerName,
    exported: new Date().toISOString(),
    files,
  });
}
async function filesView(j) {
  const log = await loadEvidence(j.id);
  if (detailId !== j.id || !modal.open) return;
  const linted = new Set(log.linted),
    unparsed = new Set(log.unparsed);
  const counts = new Map();
  for (const f of j.findings || [])
    counts.set(f.file, (counts.get(f.file) || 0) + 1);
  const rows = [
    ...log.entries.map((x) => ({
      ...x,
      action: x.ranges
        ? "Lines " + x.ranges.map((r) => r.join("–")).join(", ")
        : linted.has(x.path)
          ? "TS + ESLint"
          : unparsed.has(x.path)
            ? "TS only · ESLint skipped"
            : kindName[log.evidence.kind],
    })),
    ...(log.unread || []).map((path) => ({ path, action: "No line reads" })),
    ...log.skipped.map((x) => ({ ...x, action: x.reason, omitted: true })),
  ];
  show(
    "File log",
    `<div class="row spread">${button("details", getAgent(j.agent).name, "arrow-left", "more", attr(j.id))}<small>${esc(elapsed(j))} · ${esc(log.evidence.engine)}</small></div>
 <p>${log.checked} checked · ${log.skipped.length} skipped · ${log.unread ? log.unread.length + " without line reads · " : ""} ${log.evidence.inventorySize} ${log.evidence.kind === "agent" ? "eligible files · line ranges show partial reads" : "files in the project inventory"}</p>
 <code>${esc(log.root)}</code>
 ${log.activity?.length ? activityList(log.activity) : ""}
 ${log.unread?.length ? '<label class="researchOpt"><input id="unreadOnly" type="checkbox"> Only files without line reads</label>' : ""}
 <input id="fileQuery" type="search" placeholder="Search file paths" aria-label="Search file paths">
 <div class="proofFoot"><span id="matchCount"></span>${button("downloadRun", "Export run log", "download", "miniBtn", attr(j.run.id))}</div><div id="fileRows"></div>`,
    true,
  );
  const search = $("#fileQuery"),
    unread = $("#unreadOnly");
  for (const row of rows) row.searchPath = row.path.toLowerCase();
  function display() {
    const query = search.value.trim().toLowerCase(),
      unreadOnly = unread?.checked;
    const matches = rows.filter(
      (x) =>
        (!unreadOnly || x.action === "No line reads") &&
        x.searchPath.includes(query),
    );
    $("#matchCount").textContent =
      matches.length + " of " + rows.length + " entries";
    $("#fileRows").innerHTML = paged(
      "files",
      matches,
      (slice) =>
        slice
          .map(
            (x) =>
              `<div class="fileRow"><code>${esc(x.path)}</code><small>${esc(x.action)}${x.bytes != null ? " · " + bytes(x.bytes) : ""}${counts.has(x.path) ? " · " + counts.get(x.path) + (counts.get(x.path) === 1 ? " finding" : " findings") : ""}</small></div>`,
          )
          .join("") ||
        empty(
          rows.length
            ? "No matching paths."
            : "No eligible inputs for this assignment.",
        ),
      [j.id, query, unreadOnly].join(":"),
    );
  }
  display();
  search.oninput = display;
  if (unread) unread.onchange = display;
  search.focus();
}
function showChanges(r) {
  const measured = r.jobs.filter((j) => j.comparison);
  const added = findings(measured.map((j) => ({ ...j, run: r }))).filter((f) =>
    f.j.comparison.added.includes(f.i),
  );
  show(
    "Changes in findings",
    `<p>${measured.length} of ${r.jobs.length} assignments have a previous comparable report for this checkout, mode and scope. Line movement alone is ignored. Missing findings can also reflect changed inputs or rules.</p>
 <div class="panel">${measured.map((j) => `<button class="recent" data-act="details" data-id="${j.id}"><span>${getAgent(j.agent).name} · ${date(j.comparison.time)}</span><b>+${j.comparison.added.length} / −${j.comparison.removed}</b>${icon("chevron-right", 14)}</button>`).join("")}</div>
 <h3>New findings</h3>${findingList(added, true)}`,
    true,
  );
}
function agentUsage(e) {
  const u = e.usage;
  if (!u)
    return `<small>${e.calls} local tool calls · token usage unavailable</small>`;
  return (
    '<div class="delta">' +
    e.calls +
    " local tool calls · " +
    e.searches +
    " web search events</div><small>" +
    u.input_tokens.toLocaleString() +
    " input tokens (" +
    (u.cached_input_tokens || 0).toLocaleString() +
    " cached) · " +
    u.output_tokens.toLocaleString() +
    " output tokens</small><p>Only files opened with line reads count toward coverage. Reading part of a file does not establish full coverage. A verified citation confirms the location was read.</p>"
  );
}
function agentAction(last) {
  if (!last) return "Preparing a private workspace…";
  if (last.tool === "read_lines")
    return "Read " + esc(last.file) + " · lines " + last.start + "–" + last.end;
  return (
    (last.tool === "list_files" ? "Listed files" : "Searched source") +
    " · " +
    last.hits +
    " results"
  );
}
function agentActivity(j) {
  const p = j.progress;
  return (
    '<div class="aiProgress"><b>' +
    esc(checkLabel(j)) +
    "</b><p>" +
    (p?.phase === "research"
      ? "Researching public documentation"
      : agentAction(p?.last)) +
    "</p><small>Read-only session · " +
    (p?.total ?? "…") +
    " eligible files</small></div>"
  );
}
function activityList(items) {
  return (
    '<details class="auditHistory"><summary>Tool activity · ' +
    items.length +
    "</summary>" +
    items
      .map(
        (a) =>
          "<p><small>" +
          esc(new Date(a.time).toLocaleTimeString()) +
          "</small> " +
          agentAction(a) +
          "</p>",
      )
      .join("") +
    "</details>"
  );
}
function auditSummary(r) {
  const jobs = r.jobs.filter((j) => j.status === "reviewing");
  return (
    '<section class="aiSummary">' +
    (r.brief ? "<p><b>Focus</b> " + esc(r.brief) + "</p>" : "") +
    jobs
      .map(
        (j) =>
          '<button class="liveAgent" data-act="details" data-id="' +
          j.id +
          '"><b>' +
          getAgent(j.agent).name +
          "</b>" +
          `<div class="activity" data-progress="${j.id}">${agentActivity(j)}</div>` +
          "</button>",
      )
      .join("") +
    "<small>Independent AI reviews. Coverage is limited to the ranges in each file log. Review findings before applying changes.</small></section>"
  );
}
