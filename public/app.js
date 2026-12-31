const $ = (sel) => document.querySelector(sel);
const modal = $("dialog");
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icon = (id, n = 17) =>
  `<svg width="${n}" height="${n}" aria-hidden="true"><use href="/icons.svg#${id}"/></svg>`;
const button = (act, text, ico = "", cls = "btn", attrs = "") =>
  `<button type="button" class="${cls}" data-act="${act}" ${attrs}>${ico ? icon(ico) : ""}${text}</button>`;
const date = (t) =>
  new Date(t).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: false,
  });
const busy = (j) => ["running", "queued", "reviewing"].includes(j.status);
const status = (j) =>
  skipped(j)
    ? '<span class="badge">Skipped</span>'
    : `<span class="badge ${j.status}">${icon({ completed: "circle-check", failed: "circle-alert", cancelled: "octagon-x", queued: "clock-3", running: "loader-circle", reviewing: "loader-circle" }[j.status], 14)}${j.status}</span>`;
const nav = [
  ["overview", "Overview", "layout-dashboard"],
  ["manager", "Manager", "briefcase-business"],
  ["hr", "Human resources", "users-round"],
  ["agents", "Agents", "bot"],
  ["runs", "Run history", "history"],
  ["findings", "Findings", "scan-search"],
];
let data,
  project,
  page = nav.some((n) => n[0] === location.hash.slice(1))
    ? location.hash.slice(1)
    : "overview",
  scope = "all",
  filter = "open",
  detailId,
  agentFilter,
  connected = true,
  last = "",
  serial = 0;
const getAgent = (id) => data.agents.find((a) => a.id === id);
const area = (id) =>
  project.areas.find((a) => a.id === id)?.name || "All sections";
const runs = () => data.runs.filter((r) => r.project === project.id);
const jobs = () => runs().flatMap((r) => r.jobs.map((j) => ({ ...j, run: r })));
const enabled = () =>
  data.agents.filter((a) => !data.disabled.includes(a.id) && !fired(a.id));
function findings(items) {
  return items.flatMap((j) => {
    const run =
      j.run || data.runs.find((r) => r.jobs.some((x) => x.id === j.id));
    const checks = run?.verification?.items;
    return (j.findings || []).map((f, i) => {
      const v = checks?.[j.id + ":" + i];
      return {
        ...f,
        i,
        j,
        v,
        // The verifier refuted it, or another report already covers it.
        hidden: !!v && (!v.lead || v.verdict === "refuted"),
        isNew: j.comparison?.added.includes(i),
        done: data.resolved[j.id]?.includes(i) || false,
      };
    });
  });
}
function verdict(f) {
  const v = f.v;
  if (!v) return "";
  return `<div class="verdictNote ${v.lead ? v.verdict : "duplicate"}"><b>${
    v.lead
      ? "Verifier: " +
        v.verdict +
        (v.copies
          ? " · " + v.copies + " duplicate report" + (v.copies > 1 ? "s" : "")
          : "")
      : "Duplicate of “" + esc(v.ofTitle) + "” (" + v.verdict + ")"
  }</b>${v.level && v.lead && v.level !== tier(f) ? " · rated " + v.level : ""} ${esc(v.reason)}${v.file ? ` <code>${esc(v.file)}:${v.line}</code>` : ""}</div>`;
}
function current() {
  const covered = new Set(),
    open = [];
  for (const j of jobs()) {
    if (!j.findings || j.status === "cancelled" || skipped(j)) continue;
    // Each AI review covers its own set of line ranges, even for the same scope.
    if (j.run.mode === "agent") {
      open.push(...findings([j]));
      continue;
    }
    const key = (j.run.mode === "deep" ? "deep:" : "") + j.agent + ":",
      scope = j.run.scope;
    if (covered.has(key + "all") || covered.has(key + scope)) continue;
    for (const f of findings([j])) {
      if (!covered.has(key + f.section)) open.push(f);
    }
    if (j.agent === "security") covered.add(key + "root");
    covered.add(
      key + (j.agent === "tests" && scope === "tests" ? "all" : scope),
    );
  }
  return open;
}
function bot(a, small = false) {
  return `<span class="bot ${a.color} ${small ? "mini" : ""}"><img src="/bot${data.agents.indexOf(a) + (a.ai ? 2 : 0)}.svg" alt=""></span>`;
}
function toast(msg) {
  if (modal.open) {
    let banner = modal.querySelector(".feedback");
    if (!banner) {
      banner = document.createElement("p");
      banner.className = "notice feedback";
      modal.querySelector(".body").append(banner);
    }
    banner.textContent = msg;
    banner.scrollIntoView();
    return;
  }
  $("#toast").textContent = msg;
  $("#toast").classList.add("visible");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("#toast").classList.remove("visible"), 3500);
}
async function sync(force = false) {
  const n = ++serial;
  try {
    const response = await fetch("/api/state", {
      headers: etag && !force && connected ? { "If-None-Match": etag } : {},
    });
    if (response.status === 304) return;
    etag = response.headers.get("etag");
    if (!response.ok) throw Error();
    const json = await response.text();
    if (n !== serial) return;
    if (last === json && !force && connected) return;
    connected = true;
    last = json;
    data = JSON.parse(json);
    project =
      data.projects.find(
        (p) =>
          p.id ===
          (project?.id ||
            new URLSearchParams(location.search).get("project") ||
            localStorage.project),
      ) || data.projects[0];
    render();
    if (modal.open && detailId) details(detailId, true);
  } catch (e) {
    if (n !== serial) return;
    connected = false;
    if (data) render();
    else
      $("main").innerHTML =
        '<h1>AgentDesk is offline</h1><a href="http://localhost/agentdesk/">Restart with Laragon</a>';
  }
}
async function post(action, body) {
  const res = await fetch("/api/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AgentDesk": data.token },
    body: JSON.stringify(body),
  });
  const reply = await res.json();
  if (!res.ok) throw Error(reply.error);
  await sync(true);
  return reply;
}
function render() {
  const count = current().filter((f) => !f.done).length;
  const title =
    page === "section" ? area(scope) : nav.find((a) => a[0] === page)?.[1];
  const other = data.runs.filter(
    (r) => r.project !== project.id && r.jobs.some(busy),
  );
  document.title = title + " · " + project.name + " · AgentDesk";
  $("#sidebar").innerHTML =
    `<div class="brand"><img src="logo.svg" width="32" alt="">AgentDesk</div>
    <button type="button" class="project" data-act="project"><span class="mark">${icon("sunrise", 21)}</span><span><small>Project</small><b>${esc(project.name)}</b></span>${icon("chevrons-up-down", 16)}</button>
    <nav>${nav.map(([id, label, ico]) => button("nav", label + (id === "findings" && count ? `<span class="count">${count}</span>` : ""), ico, "link " + (page === id ? "selected" : ""), `data-page="${id}"`)).join("")}
    <h4>Project sections</h4>
    ${project.areas.map((s) => button("section", s.name, s.icon, "link " + (page === "section" && s.id === scope ? "selected" : ""), `data-id="${s.id}"`)).join("")}</nav>
    <footer>${button("help", "Help & shortcuts", "circle-help", "link")}<div class="local"><i class="light ${connected ? "" : "off"}"></i>${connected ? "Local server online" : "Disconnected"}</div></footer>`;
  $("header").innerHTML =
    `${button("menu", "", "menu", "iconBtn mobile", 'aria-label="Open navigation"')}<div class="crumb">${icon("folder", 16)}<button data-act="project">${esc(project.name)}</button>${icon("chevron-right", 14)}<strong>${title}</strong></div><div class="tools"><span>${icon("shield-check", 16)} Read-only</span>${button("refresh", "", "refresh-cw", "iconBtn", 'aria-label="Refresh" title="Refresh"')}${button("help", "", "circle-help", "iconBtn", 'aria-label="Help" title="Help"')}</div>`;
  const subtitle = {
    manager:
      "Monitor assignments and review prioritized findings for this project.",
    hr: "Review specialist performance and staffing decisions across all projects.",
    overview: "Manage agents and review their work across your project.",
    agents:
      "Enable specialists for new runs across all projects. Running jobs will finish.",
    runs: "Review individual agent reports and stop active jobs.",
    findings: "Latest reports by scope. Mark items reviewed as you go.",
    section: "Run checks and review reports for this section.",
  }[page];
  let html = `<div class="heading"><div><h1>${title}</h1><p>${subtitle}</p></div>${button("new", "New run", "plus", "btn primary")}</div>`;
  if (!connected)
    html +=
      '<p class="notice">Service disconnected. <a href="http://localhost/agentdesk/">Restart with Laragon</a></p>';
  if (other.length)
    html += `<button class="notice" data-act="project">Other projects with active work · ${esc([...new Set(other.map((r) => data.projects.find((p) => p.id === r.project)?.name))].join(", "))}</button>`;
  if (page === "overview" || page === "section") {
    const total = data.runs.flatMap((r) => r.jobs).filter(busy).length;
    html += `<section class="hero"><div class="heroText"><div class="eyebrow"><i class="light ${data.paused || !connected ? "off" : ""}"></i>${!connected ? "Offline" : data.paused ? "Queue paused" : total ? total + " active or queued" : "System online"}</div>
    <h2>Team coordinator</h2><p>${enabled().length} agents enabled <span>·</span> ${scope === "all" ? project.areas.length + " project sections" : area(scope)}</p>
    <div class="row">${button("audit", "AI audit", "cpu", "btn dark", enabled().length ? "" : "disabled")}${button("deep", "Deep scan", "scan-search", "btn soft", deepTeam().length ? "" : "disabled")}${button("quick", "Quick checks", "play", "btn soft", enabled().length ? "" : "disabled")}${button("pause", data.paused ? "Resume queue" : "Pause queue", data.paused ? "play" : "pause", "btn soft", 'title="Affects pending work in every project"')}</div></div><img alt="" src="network.svg"></section>`;
    html +=
      deepOverview() +
      leads() +
      `<div class="sectiontitle"><h2>Specialists <span class="total">${data.agents.length}</span></h2>${button("nav", "Manage agents " + icon("arrow-right", 15), "", "more", 'data-page="agents"')}</div>` +
      tabs(false) +
      cards();
    html +=
      `<div class="sectiontitle"><h2>${page === "section" ? "Section runs" : "Recent runs"}</h2>${button("nav", "View all " + icon("arrow-right", 15), "", "more", 'data-page="runs"')}</div>` +
      table(
        jobs()
          .filter((j) => scope === "all" || j.run.scope === scope)
          .slice(0, 5),
      );
  } else if (page === "manager") html += manager();
  else if (page === "hr") html += humanResources();
  else if (page === "agents") html += tabs(true) + cards(true);
  else if (page === "runs")
    html +=
      `<div class="filters"><select id="agentSelect" aria-label="Filter by agent"><option value="">All agents</option>${data.agents.map((a) => `<option value="${a.id}" ${agentFilter === a.id ? "selected" : ""}>${a.name}</option>`).join("")}</select></div>` +
      table(jobs().filter((j) => !agentFilter || j.agent === agentFilter));
  else {
    html += filtersFor(current());
  }
  $("main").innerHTML = html;
}
function cards(manage = false) {
  return `<div class="cards ${manage ? "manage" : ""}">${data.agents
    .filter((a) => group === "All" || a.group === group)
    .map((a) => {
      const on = enabled().includes(a),
        job = jobs().find((j) => j.agent === a.id && busy(j));
      const state = job
        ? job.status
        : fired(a.id)
          ? "Fired"
          : on
            ? "Idle"
            : "Disabled";
      return `<article class="card">
      <div class="row spread">${bot(a)}${fired(a.id) ? button("employee", "HR", "", "miniBtn", attr(a.id)) : manage ? button("toggle", "<i></i>", "", "switch " + (on ? "on" : ""), `role="switch" aria-checked="${on}" aria-label="Enable ${a.name}" data-id="${a.id}"`) : button("agent", "", "ellipsis", "iconBtn", `title="${a.name} options" aria-label="${a.name} options" data-id="${a.id}"`)}</div>
      <h3>${a.name}</h3><p>${a.desc}</p>
      ${manage ? `<p class="description">${a.brief}</p>` : ""}
      <div class="row spread cardFoot"><span class="idle ${job ? "live" : ""}"><i></i>${state}</span>
      ${job ? button("details", "View", "", "miniBtn", `data-id="${job.id}"`) : button("new", "Run", "play", "miniBtn", `data-id="${a.id}" ${on ? "" : "disabled"}`)}</div>
    </article>`;
    })
    .join("")}</div>`;
}
function empty(text) {
  return `<div class="empty">${icon("inbox", 28)}${text}</div>`;
}
function table(items) {
  if (!items.length)
    return empty("No runs here yet. Start a new run to see reports.");
  return `<div class="table"><div class="tr th"><span>Agent</span><span>Section</span><span>Status</span><span>Findings</span><span>Started</span><span></span></div>${items
    .map((j) => {
      const a = getAgent(j.agent);
      return `<button class="tr" data-act="details" data-id="${j.id}"><strong>${bot(a, true)}<span>${a.name}<small class="runTime">${esc(checkLabel(j))} · ${esc(elapsed(j))}</small></span>${j.run.mode === "deep" ? icon("scan-search", 15) : ["codex", "agent"].includes(j.run.mode) ? icon("cpu", 14) : ""}</strong><span>${area(j.run.scope)}</span><span>${status(j)}</span><span>${j.findings?.length ?? "—"}</span><span>${date(j.started || j.run.time)}</span>${icon("chevron-right", 15)}</button>`;
    })
    .join("")}</div>`;
}
function findingList(items, full = false) {
  if (!items.length) return empty("No findings in this view.");
  return `<div class="issues">${items
    .sort(sortSeverity)
    .map(
      (
        f,
      ) => `<div class="issue ${f.level}">${icon(f.level === "info" ? "info" : "triangle-alert", 17)}<div>${badge(f)}${f.isNew ? '<span class="badge completed">New</span>' : ""}<b>${esc(f.title)}</b>
  <code>${esc(f.file)}${f.line ? ":" + f.line + (f.column ? ":" + f.column : "") : ""}</code><p>${esc(f.detail)}</p>${verdict(f)}${f.rule ? `<small>${esc(f.rule)} · ${esc(f.confidence)}</small><p><b>Next step</b> ${esc(f.next)}</p>` : ""}
  ${f.j.run.mode !== "agent" && f.line && enabled().some((a) => a.id === f.j.agent) ? button("auditFinding", "Verify with AI", "cpu", "more verifyFinding", `data-id="${f.j.id}" data-index="${f.i}"`) : ""}
  ${full ? button("details", scanLabel(f.j.run.mode) + " · " + getAgent(f.j.agent).name + " · " + area(f.j.run.scope) + " " + icon("arrow-up-right", 14), "", "more", `data-id="${f.j.id}"`) : ""}</div>
  ${button("resolve", f.done ? "Reopen" : "Reviewed", f.done ? "rotate-ccw" : "check", "miniBtn", `data-id="${f.j.id}" data-index="${f.i}" data-done="${!!f.done}"`)}</div>`,
    )
    .join("")}</div>`;
}
function show(title, body, wide = false, keep = false) {
  if (!keep) detailId = null;
  const scroll = keep ? modal.scrollTop : 0;
  modal.className = wide ? "wide" : "";
  modal.innerHTML = `<div class="dialogTitle"><h2>${title}</h2>${button("close", "", "x", "iconBtn", 'aria-label="Close"')}</div><div class="body">${body}</div>`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = scroll;
}
function details(id, keep = false) {
  const j = jobs().find((j) => j.id === id);
  if (!j) {
    modal.close();
    return;
  }
  const a = getAgent(j.agent),
    r = j.run;
  show(
    bot(a, true) + a.name,
    `<div class="row spread">${status(j)}<small>${date(j.started || r.time)}</small></div>
    <p class="metadata">${esc(project.name)} / ${area(r.scope)} · ${runLabel(r)}${r.mode === "deep" ? " · " + engineName(j) : ""}</p>
    ${proofPanel(j)}
    ${r.brief ? `<div class="note">${esc(r.brief)}</div>` : ""}
    ${r.mode === "deep" && j.status === "running" && j.progress ? `<p>${j.progress.done} / ${j.progress.total} files · ${engineName(j)}</p>` : ""}
    ${j.error ? `<p class="notice">${esc(j.error)}</p>` : ""}
    <p>${esc(j.summary || { queued: "Waiting for a worker.", running: "Running local checks…", cancelled: "Stopped by the coordinator." }[j.status] || "")}</p>
    ${j.status === "reviewing" ? (r.mode === "agent" ? agentActivity(j) : "<p>Waiting for AI review…</p>") : ""}
    ${j.review ? `<h3>${esc(r.providerName || "Codex")} review</h3><div class="note">${esc(j.review)}</div>` : ""}
    ${j.context?.length ? `<details><summary>Source excerpts (${j.context.length})</summary><pre>${esc(j.context.join("\n"))}</pre></details>` : ""}
    <div class="actions">${busy(j) ? button("stop", "Stop agent", "square", "btn danger", `data-id="${j.id}"`) + (r.jobs.filter(busy).length > 1 ? button("stopAll", "Stop this run", "", "btn", `data-id="${j.id}"`) : "") : button("retry", "Run again", "rotate-ccw", "btn", `data-id="${j.id}"`)}
    ${button("copy", "Copy for T3", "copy", "btn", `data-id="${j.id}"`)}</div>
    ${rating(j)}
    ${j.findings ? `<h3>Findings · ${j.findings.length}</h3>` + findingList(findings([j])) : ""}`,
    true,
    keep,
  );
  detailId = id;
}
function countChosen() {
  const n = document.querySelectorAll(".choices input:checked").length;
  $("#chosenCount").textContent =
    n +
    " selected" +
    ($("#mode").value === "agent"
      ? " · up to " + n + (n === 1 ? " AI audit" : " AI audits")
      : $("#mode").value === "codex"
        ? " · up to " + n + " AI requests"
        : "");
}
function startForm(id, prior) {
  if (!enabled().length)
    return show(
      "No agents enabled",
      `<p>Enable at least one specialist to start a run.</p>${button("nav", "Manage agents", "bot", "btn primary", 'data-page="agents"')}`,
    );
  const startScope = prior?.scope || scope;
  show(
    prior?.mode === "agent" ? "AI audit" : "New run",
    `<form id="runForm">
    <label>Project</label><div class="fixed">${icon("folder")}${esc(project.name)}${button("project", "Change", "", "more")}</div>
    <label for="section">Section</label><select name="scope" id="section">${[{ id: "all", name: "All sections" }, ...project.areas].map((s) => `<option value="${s.id}" ${s.id === startScope ? "selected" : ""}>${s.name}</option>`).join("")}</select>
    <label for="mode">Review mode</label><select id="mode" name="mode"><option value="local">Quick checks</option><option value="deep">Deep scan · PHP + JS/TS</option><option value="codex">Local checks + AI</option><option value="agent">AI audit · independent agents</option></select>
    <div id="providerBox" hidden>
      <label for="provider">AI CLI</label>
      <select name="provider" id="provider">${data.providers.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select>
      <div id="tuneBox" class="tune">
        <div><label for="model">Model</label><input id="model" name="model" list="models" maxlength="64" autocomplete="off" spellcheck="false" placeholder="CLI default" value="${esc(prior?.model)}"><datalist id="models"></datalist></div>
        <div><label for="effort">Effort</label><select id="effort" name="effort">${["", "low", "medium", "high", "xhigh", "max"].map((v) => `<option value="${v}" ${(prior?.effort || "") === v ? "selected" : ""}>${v || "Default"}</option>`).join("")}</select></div>
        <small>Passed to the CLI as typed. Leave both on default if unsure. The xhigh and max levels double each specialist's time limit and use more allowance.</small>
      </div>
      <p id="providerInfo" class="hint"></p>
      <div id="auditHint" class="proofMeta">
        <b id="providerMethod"></b>
        <p>Each specialist gets up to <span id="timeLimit">15</span> minutes to request files and inspect numbered lines. Each citation must match a logged read. No project tests run.</p>
        <label class="researchOpt"><input type="checkbox" name="verify" ${prior?.verify === false ? "" : "checked"}>Verify findings afterwards</label>
        <small>A second pass re-reads each finding, tries to refute it and merges duplicates. Uses extra AI allowance.</small>
        <label class="researchOpt" id="researchBox"><input type="checkbox" id="webOpt" name="web" ${prior?.research ? "checked" : ""}>Allow public web research</label>
        <small id="webInfo">Search queries may leave the provider. Leave this off for private work.</small>
      </div>
    </div>
    <div id="agentChoices"><label>Agents <small id="chosenCount"></small></label><div class="picker">${button("suggest", "Let manager select by file type", "briefcase-business", "more")}<small id="suggested"></small></div><div class="presets">${["All", ...groups(), "None"].map((g) => button("pickGroup", g, "", "miniBtn", attr(g))).join("")}</div><div class="choices">${data.agents
      .map((a) => {
        const on = enabled().includes(a);
        return `<label ${a.ai ? 'title="AI audit only"' : ""}>${bot(a, true)}${a.name}${a.ai ? " · AI" : ""}<input type="checkbox" name="agent" value="${a.id}" ${a.ai ? "data-ai" + (on ? "" : ' data-off="1"') : ""} ${on ? (!id || id === a.id ? "checked" : "") : "disabled"}></label>`;
      })
      .join("")}</div>
    </div>
    <p id="deepHint" class="hint">Local cross-file analysis runs the enabled engines (${
      deepTeam()
        .map((id) => engineName({ agent: id }))
        .join(", ") || "none"
    }). It can take several minutes. Results are scoped to this section. No application code or tests are run.</p><p id="localHint" class="hint">Read-only checks on this PC. No AI usage or code uploads.</p>
    <div id="ai"><label for="brief">Review instructions</label><textarea id="brief" name="brief" maxlength="1500" rows="3" placeholder="Which files, flows or edge cases should the agents focus on?">${esc(prior?.brief)}</textarea>
    <p id="excerptHint" class="hint">Each specialist submits check results and up to 12 excerpts. Security, Database, Dependencies and Documentation use metadata only.</p></div>
    ${data.paused ? '<p class="notice">Queue paused. This run will wait until you resume.</p>' : ""}
    <div class="actions end">${button("close", "Cancel")}<button type="submit" class="btn primary">${icon("play", 15)}${data.paused ? "Queue run" : "Start run"}</button></div></form>`,
    true,
  );
  $("#mode").value = prior?.mode || "local";
  const picker = $("#provider");
  if (prior?.provider || prior?.mode === "codex")
    picker.value = prior.provider || "codex";
  picker.onchange = mode;
  $(".choices").onchange = () => {
    $("#suggested").textContent = "";
    countChosen();
  };
  $("#section").onchange = () => {
    $("#suggested").textContent = "";
  };
  function mode() {
    const audit = $("#mode").value === "agent";
    for (const box of document.querySelectorAll(".choices input[data-ai]")) {
      box.disabled = !audit || box.dataset.off === "1";
      if (!audit) box.checked = false;
    }
    countChosen();
    const ai = $("#mode").value === "codex" || audit;
    const provider = data.providers.find((p) => p.id === picker.value);
    $("#providerBox").hidden = !ai;
    const tune = ai && !!provider?.tunable;
    $("#tuneBox").hidden = $("#model").disabled = $("#effort").disabled = !tune;
    $("#models").innerHTML = (
      provider?.id === "claude" ? ["fable", "opus", "sonnet", "haiku"] : []
    )
      .map((m) => `<option value="${m}">`)
      .join("");
    const slowRun = tune && ["xhigh", "max"].includes($("#effort").value);
    $("#timeLimit").textContent = slowRun ? "30" : "15";
    picker.disabled = !ai || !data.providers.length;
    $("#runForm button[type=submit]").disabled = ai && !provider;
    $("#providerInfo").textContent = provider
      ? provider.name +
        " receives your brief, file paths and selected content. Its configured service may store data and charge for usage. Share only permitted projects. Detection does not check login."
      : data.providers.length
        ? "Previous CLI unavailable. Choose a provider to continue."
        : "No supported CLI detected. Install a CLI or configure providers.json and restart AgentDesk. Local scans remain available.";
    $("#providerMethod").textContent = provider?.native
      ? (provider.id === "codex"
          ? "Codex · " + ($("#effort").value || "high") + " reasoning"
          : "CLI default model") + " · up to 120 tool calls"
      : "CLI default model · up to 5 batches of reads and 6 requests per agent";
    const web = audit && !!provider?.research;
    $("#researchBox").hidden =
      $("#webInfo").hidden =
      $("#webOpt").disabled =
        !web;
    if (!web) $("#webOpt").checked = false;
    $("#auditHint").hidden = !audit || !provider;
    $("#excerptHint").hidden = audit;
    $(".picker").hidden = audit;
    $("#runForm button[type=submit]").textContent = audit
      ? data.paused
        ? "Queue AI audit"
        : "Start AI audit"
      : data.paused
        ? "Queue run"
        : "Start run";
    $("#ai").hidden = !ai;
    const deep = $("#mode").value === "deep";
    $("#deepHint").hidden = !deep;
    $("#agentChoices").hidden = deep;
    $("#localHint").hidden = ai || deep;
  }
  mode();
  $("#effort").onchange = mode;
  $("#mode").onchange = () => {
    if ($("#mode").value === "agent" && !id) {
      const boxes = [
        ...document.querySelectorAll(".choices input:not(:disabled)"),
      ];
      if (boxes.every((b) => b.checked))
        boxes.forEach((b, i) => (b.checked = i === 0));
    }
    mode();
  };
  $("#runForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    let ids = f.getAll("agent");
    if (f.get("mode") === "deep") ids = deepTeam();
    if (!ids.length) return toast("Choose at least one enabled agent.");
    const submit = e.target.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await launch(
        ids,
        f.get("scope"),
        f.get("mode"),
        f.get("brief"),
        f.get("mode") === "agent" && f.has("web"),
        f.get("provider") || undefined,
        f.has("verify"),
        {
          model: (f.get("model") || "").trim() || undefined,
          effort: f.get("effort") || undefined,
        },
      );
    } catch (err) {
      toast(err.message);
      submit.disabled = false;
    }
  };
}
async function launch(
  agents,
  areaId = scope,
  mode = "local",
  brief = "",
  research = false,
  provider,
  verify = agents.length > 1,
  tune = {},
) {
  const { id } = await post("start", {
    ...tune,
    agents,
    verify,
    provider,
    research,
    project: project.id,
    scope: areaId,
    mode,
    brief,
  });
  modal.close();
  selectedRun = id;
  go("manager");
  toast(data.paused ? "Run queued" : "Run started");
  if (agents.length === 1 && mode !== "deep") {
    const j = runs().find((r) => r.id === id)?.jobs[0];
    if (j) details(j.id);
  }
}
function go(next, id = "all") {
  page = next;
  group = next === "agents" ? "All" : "Core";
  history.replaceState(
    null,
    "",
    "?project=" +
      encodeURIComponent(project.id) +
      (next === "section" ? "#overview" : "#" + next),
  );
  scope = id;
  agentFilter = null;
  modal.close();
  document.body.classList.remove("expanded");
  render();
  window.scrollTo(0, 0);
}
function pickProject() {
  show(
    "Local projects",
    `<p class="hint">Choose a local checkout. Only projects you run are inspected.</p><div class="projectList">${data.projects
      .filter((p) => p.available !== false)
      .map(
        (p) =>
          `<button data-act="choose" data-id="${p.id}">${icon("folder", 18)}<span><b>${esc(p.name)}</b><small>${esc(p.root)}</small></span>${p.id === project.id ? icon("check") : ""}</button>`,
      )
      .join("")}</div>`,
  );
}
function help() {
  show(
    "Using AgentDesk",
    `<h3>Coordinate a review</h3><p>Pick a project and section. Deep scan checks PHP and JS/TS across files. Quick checks runs every enabled specialist that has a local check. Specialists marked AI work in AI audit only. Use New run to select agents, choose an AI CLI or change scope. Ctrl + Enter opens New run.</p>
  <h3>Manager and HR</h3><p>The manager summarizes each run and highlights warnings. HR tracks eligible reports across projects. You can rate an individual report or review HR decisions and rehire specialists. Disable automatic dismissal to make all staffing decisions yourself.</p>
  <h3>Control the queue</h3><p>Two agents can work at once. Pause queue holds pending work across projects. Open a row in Run history to stop work in progress. Disabling agents affects future runs.</p>
  <h3>Verify a scan</h3><p>Open Manager and select an assignment to see queue time, duration and method. View file log lists checked paths and size exclusions for new runs. Export log saves the run locally. Quick checks use focused rules. Deep scan uses PHPStan, TypeScript and ESLint. AI audit allows each selected specialist to inspect files independently. Local checks + AI sends fixed excerpts. Both use your signed-in account.</p>
  <h3>Read results</h3><p>Checks use your local files, including uncommitted work. Security checks Git hygiene at the repository root and lockfiles in scope. Test Scout checks test definitions without executing tests. Local scans have limited language coverage. A clear report is not a guarantee.</p><p>Findings combine the latest section reports with the last full scan. Reviewing a finding records your decision for that run. Copy for T3 gives you a report to paste into a coding thread.</p>
  <h3>Local installation</h3><p>Edit projects.json and restart to change the project list. The last 100 runs stay on this computer. AI modes send selected content to your chosen CLI.</p>`,
  );
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const { act, id, index, done } = b.dataset;
  const j = jobs().find((x) => x.id === id);
  try {
    switch (act) {
      case "files":
        await filesView(j);
        break;
      case "downloadRun":
        b.disabled = true;
        try {
          await downloadRun(runs().find((r) => r.id === id));
        } finally {
          b.disabled = false;
        }
        break;
      case "changes":
        showChanges(runs().find((r) => r.id === id));
        break;
      case "staffTab":
        staffTab = id;
        render();
        break;
      case "policy":
        await post("policy", { enabled: !data.autoFire });
        toast(
          "Automatic dismissal " + (data.autoFire ? "enabled" : "disabled"),
        );
        break;
      case "rules":
        rules();
        break;
      case "employee":
        employee(id);
        break;
      case "employment":
        decision(id);
        break;
      case "evidence": {
        const run = data.runs.find((r) => r.jobs.some((x) => x.id === id));
        const p = data.projects.find((v) => v.id === run?.project);
        if (!p) throw Error("Project unavailable.");
        if (p.id !== project.id) {
          project = p;
          scope = "all";
          render();
        }
        details(id);
        break;
      }
      case "brief":
        await navigator.clipboard.writeText(
          reportText(runs().find((r) => r.id === id)),
        );
        toast("Manager report copied");
        break;
      case "priorities": {
        const entries = priority(runs().find((r) => r.id === id).jobs);
        show(
          "Findings by priority",
          entries
            .map(
              (f) =>
                `<button class="priority ${f.level}" data-act="details" data-id="${f.j.id}">${badge(f)}<b>${esc(f.title)}</b><small>${getAgent(f.j.agent).name}</small><span>× ${f.total}</span>${icon("chevron-right", 14)}</button>`,
            )
            .join(""),
          true,
        );
        break;
      }
      case "rate": {
        const rating =
          b.dataset.rating === j.feedback ? "clear" : b.dataset.rating;
        await post("feedback", { job: id, rating });
        if (fired(j.agent)) employee(j.agent);
        break;
      }
      case "group":
        group = id;
        render();
        break;
      case "suggest": {
        const selected = $("#section"),
          section = selected.value;
        b.disabled = true;
        $("#suggested").textContent = "Checking files…";
        try {
          const result = await post("plan", {
            project: project.id,
            scope: section,
          });
          if (!b.isConnected || selected.value !== section) return;
          for (const box of document.querySelectorAll(
            ".choices input:not(:disabled)",
          ))
            box.checked = result.agents.includes(box.value);
          $("#suggested").textContent = result.agents.length + " matched";
          countChosen();
        } finally {
          b.disabled = false;
        }
        break;
      }
      case "pickGroup": {
        $("#suggested").textContent = "";
        const boxes = [
          ...document.querySelectorAll(".choices input:not(:disabled)"),
        ];
        for (const box of boxes)
          box.checked = id === "All" || getAgent(box.value).group === id;
        countChosen();
        break;
      }

      case "menu":
        document.body.classList.toggle("expanded");
        break;
      case "refresh":
        await sync(true);
        toast(connected ? "Updated" : "Disconnected");
        break;
      case "help":
        help();
        break;
      case "close":
        modal.close();
        break;
      case "nav":
        if (b.dataset.page === "manager") selectedRun = null;
        if (b.dataset.page === "findings") {
          filter = "open";
          severity = "all";
          originFilter = "all";
        }
        if (b.dataset.page === "hr") staffTab = "Team";
        go(b.dataset.page);
        break;
      case "section":
        go("section", id);
        break;
      case "project":
        pickProject();
        break;
      case "choose":
        project = data.projects.find((p) => p.id === id);
        localStorage.project = id;
        go("overview");
        break;
      case "filter":
        filter = id;
        render();
        break;
      case "filterAgent":
        agentFilter = id === "all" ? null : id;
        render();
        break;
      case "verifyRun":
        b.disabled = true;
        await post("verify", { run: id });
        break;
      case "showAll":
        showAll = !showAll;
        render();
        break;
      case "origin":
        originFilter = id;
        severity = "all";
        render();
        break;
      case "severity":
        severity = severity === id ? "all" : id;
        render();
        break;
      case "showRun":
        selectedRun = id;
        go("manager");
        break;
      case "runLevel": {
        const run = runs().find((x) => x.id === b.dataset.run);
        show(
          id[0].toUpperCase() + id.slice(1) + " priority",
          findingList(
            findings(run.jobs.map((j) => ({ ...j, run }))).filter(
              (f) => tier(f) === id && !f.done,
            ),
            true,
          ),
          true,
        );
        break;
      }
      case "deep":
        b.disabled = true;
        await deepLaunch();
        break;
      case "auditFinding": {
        const f = j.findings[Number(index)];
        startForm(j.agent, {
          mode: "agent",
          scope: j.run.scope,
          provider: j.run.provider,
          model: j.run.model,
          effort: j.run.effort,
          brief: (
            "Investigate " +
            f.file +
            " at line " +
            f.line +
            ". Check this report independently: " +
            f.title +
            ". Trace relevant callers, look for counterexamples and recommend a regression test. Explain if the evidence does not support it."
          ).slice(0, 1500),
        });
        break;
      }
      case "audit":
        startForm(enabled()[0]?.id, { mode: "agent", scope });
        break;
      case "quick":
        b.disabled = true;
        await launch(
          enabled()
            .filter((a) => !a.ai)
            .map((a) => a.id),
        );
        break;
      case "new":
        startForm(id);
        break;
      case "retry":
        if (fired(j.agent)) employee(j.agent);
        else if (data.disabled.includes(j.agent))
          toast("Enable this specialist before running again.");
        else if (j.run.mode === "deep")
          await launch([j.agent], j.run.scope, "deep");
        else startForm(j.agent, j.run);
        break;
      case "pause":
        await post("pause", { paused: !data.paused });
        toast(
          data.paused
            ? "Queue paused. Active jobs will finish."
            : "Queue resumed",
        );
        break;
      case "stop":
      case "stopAll":
        await post("stop", {
          run: j.run.id,
          job: act === "stop" ? id : undefined,
        });
        break;
      case "toggle":
        await post("agent", { agent: id, enabled: data.disabled.includes(id) });
        if (modal.open) modal.close();
        break;
      case "agent": {
        const a = getAgent(id),
          on = enabled().includes(a);
        show(
          bot(a, true) + a.name,
          `<p>${a.desc}</p><h3>AI role</h3><p>${a.brief}</p><div class="actions">${button("history", "Run history", "history", "btn", `data-id="${id}"`)}${button("employee", "HR review", "users-round", "btn", attr(id))}${button("toggle", on ? "Disable agent" : "Enable agent", "power", "btn", `data-id="${id}"`)}</div>`,
        );
        break;
      }
      case "history":
        go("runs");
        agentFilter = id;
        render();
        break;
      case "resolve":
        if (modal.open && !detailId) modal.close();
        await post("resolve", {
          job: id,
          index: Number(index),
          resolved: done !== "true",
        });
        break;
      case "details":
        details(id);
        break;
      case "copy": {
        const text = [
          project.name +
            " (" +
            project.root +
            ") / " +
            area(j.run.scope) +
            " / " +
            getAgent(j.agent).name,
          date(j.started || j.run.time),
          workSummary(j),
          j.summary,
          j.review,
          j.error,
          ...(j.findings || []).map(
            (f) =>
              "[" +
              tier(f) +
              "] " +
              f.file +
              (f.line ? ":" + f.line + (f.column ? ":" + f.column : "") : "") +
              " — " +
              f.title +
              ". " +
              f.detail,
          ),
        ]
          .filter(Boolean)
          .join("\n");
        await navigator.clipboard.writeText(text);
        b.textContent = "Copied";
        break;
      }
    }
  } catch (err) {
    b.disabled = false;
    toast(err.message);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === "Enter" && !modal.open && data) startForm();
  if (e.key === "Escape") document.body.classList.remove("expanded");
});
modal.addEventListener("close", () => {
  if (!modal.open) detailId = null;
});
window.addEventListener("hashchange", () => {
  const key = location.hash.slice(1);
  if (data && nav.some((n) => n[0] === key)) go(key);
});
sync();
setInterval(() => {
  if (!document.hidden) sync();
}, 1300);
