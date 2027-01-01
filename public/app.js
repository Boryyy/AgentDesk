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
    year: "numeric",
    timeZoneName: "longOffset",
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
  refreshing = false,
  serial = 0;
const getAgent = (id) => data.agents.find((a) => a.id === id);
const area = (id) =>
  id === "all"
    ? "All sections"
    : project.areas.find((a) => a.id === id)?.name || id + " (removed)";
const sameCheckout = (r) => r.project === project.id && r.root === project.root;
const runs = (history = false) =>
  data.runs.filter((r) =>
    history ? r.project === project.id : sameCheckout(r),
  );
const jobs = (history = false) =>
  runs(history).flatMap((r) => r.jobs.map((j) => ({ ...j, run: r })));
const runScope = (r) =>
  sameCheckout(r)
    ? area(r.scope)
    : r.scope + " · Archived checkout " + (r.root || "(unknown)");
const jobTime = (j) =>
  j.started
    ? "Started " + date(j.started)
    : "Started — · Queued " + date(j.run.time);
const visibleOpen = (f) => !f.done && !f.hidden;
const enabled = () =>
  data.agents.filter(
    (a) =>
      !data.disabled.includes(a.id) &&
      !fired(a.id) &&
      // Specialists for one stack show only where the project has it.
      (!a.needs || project?.[a.needs]),
  );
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
let currentCache;
function current() {
  if (currentCache?.project === project) return currentCache.open;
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
      key +
        (j.agent === "tests" && scope === "tests" && !project.sections?.length
          ? "all"
          : scope),
    );
  }
  currentCache = { project, open };
  return open;
}
function bot(a, small = false) {
  return `<span class="bot ${a.color} ${small ? "mini" : ""}"><img src="/bot${data.agents.indexOf(a) + (a.ai ? 2 : 0)}.svg" alt=""></span>`;
}
function toast(msg, control) {
  if (modal.open) {
    const banner = $("#feedback");
    banner.textContent = msg;
    control?.setAttribute("aria-describedby", "feedback");
    banner.scrollIntoView({ block: "nearest" });
    return;
  }
  $("#toast").textContent = msg;
  $("#toast").classList.add("visible");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("#toast").classList.remove("visible"), 3500);
}

// Keep unrelated reports and controls mounted during worker progress updates.
function applyProgress(patches) {
  for (const { run, job, progress, pulse } of patches) {
    const r = data.runs.find((r) => r.id === run);
    if (!job) {
      r.verification.progress = progress;
      const target = document.querySelector("[data-verification]");
      if (target?.dataset.verification === run)
        target.innerHTML = verification(r);
      continue;
    }
    const j = r.jobs.find((j) => j.id === job);
    Object.assign(j, { progress, pulse });
    for (const el of document.querySelectorAll("[data-progress]")) {
      if (el.dataset.progress !== job) continue;
      if (el.classList.contains("activity")) el.innerHTML = agentActivity(j);
      else if (el.classList.contains("deepMetric"))
        el.textContent = progress
          ? progress.done + " / " + progress.total + " files"
          : j.status;
      else if (el.classList.contains("railMetric"))
        el.title =
          getAgent(j.agent).name + " · " + checkLabel(j) + " · " + elapsed(j);
      else el.textContent = checkLabel(j);
    }
  }
}
async function sync(force = false) {
  if (refreshing && !force) return false;
  const n = ++serial;
  refreshing = true;
  try {
    const response = await fetch("/api/state", {
      headers:
        etag && !force && connected
          ? { "If-None-Match": etag, "X-AgentDesk-Delta": "1" }
          : {},
    });
    if (response.status === 304) return n === serial && connected;
    if (!response.ok) throw Error();
    const next = await response.json();
    if (n !== serial) return false;
    if (next.progressOnly) applyProgress(next.patches);
    else {
      data = next;
      connected = true;
      project =
        data.projects.find(
          (p) =>
            p.id ===
            (project?.id ||
              new URLSearchParams(location.search).get("project") ||
              localStorage.project),
        ) || data.projects[0];
      if (scope !== "all" && !project.areas.some((a) => a.id === scope)) {
        scope = "all";
        if (page === "section") page = "overview";
      }
      const form = modal.open && $("#runForm");
      if (form && !matchesForm(form)) invalidateForm(form);
      render();
      if (modal.open && detailId) details(detailId, true);
    }
    etag = response.headers.get("etag");
    return true;
  } catch (e) {
    if (n !== serial) return false;
    connected = false;
    if (data) render();
    else
      $("main").innerHTML =
        '<h1>AgentDesk is offline</h1><a href="http://localhost/agentdesk/">Restart with Laragon</a>';
    return false;
  } finally {
    if (n === serial) refreshing = false;
  }
}
async function post(action, body) {
  const res = await fetch("/api/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AgentDesk": data.token },
    body: JSON.stringify(body),
  });
  const reply = await res.json();
  if (!res.ok)
    throw Object.assign(Error(reply.error), {
      rejected: res.status >= 400 && res.status < 500,
    });
  if (action !== "plan" && !(await sync(true)))
    throw Object.assign(
      Error(
        "Request accepted. Could not refresh the dashboard. Refresh before trying again.",
      ),
      { accepted: true },
    );
  return reply;
}
const narrow = matchMedia("(max-width: 1000px)");
function menu(open, moveFocus = true) {
  open = narrow.matches && open;
  const sidebar = $("#sidebar"),
    trigger = $("header [data-act=menu]");
  document.body.classList.toggle("expanded", open);
  sidebar.inert = narrow.matches && !open;
  $("#shell").inert = open;
  trigger?.setAttribute("aria-expanded", String(open));
  if (moveFocus) (open ? sidebar.querySelector("button") : trigger)?.focus();
}
narrow.addEventListener("change", () =>
  menu(false, $("#sidebar").contains(document.activeElement)),
);
menu(false, false);

// A stable action key survives list reordering and status changes.
function controlKey(el) {
  if (el.id) return el.id;
  const { act, id, page, index, rating, run } = el.dataset;
  return JSON.stringify([
    act,
    id,
    page,
    index,
    rating,
    run,
    el.closest(".rail,.worklist,.aiSummary,.issues")?.className,
    el.tagName === "SUMMARY" ? el.textContent : "",
  ]);
}
const rendered = new WeakMap();
function update(root, html, keep = true) {
  if (keep && rendered.get(root) === html) return;
  const focus =
    keep && root.contains(document.activeElement) && document.activeElement;
  const open = keep
    ? [...root.querySelectorAll("details[open]")].map(
        (d) => d.querySelector("summary").textContent,
      )
    : [];
  const message = keep && root.querySelector("#feedback")?.textContent;
  root.innerHTML = html;
  rendered.set(root, html);
  if (message) root.querySelector("#feedback").textContent = message;
  for (const d of root.querySelectorAll("details"))
    d.open = open.includes(d.querySelector("summary").textContent);
  if (focus)
    [...root.querySelectorAll("button,select,summary,input")]
      .find((el) => controlKey(el) === controlKey(focus))
      ?.focus({ preventScroll: true });
}
function render() {
  const count = current().filter(visibleOpen).length;
  const title =
    page === "section" ? area(scope) : nav.find((a) => a[0] === page)?.[1];
  const other = data.runs.filter(
    (r) => r.project !== project.id && activeRun(r),
  );
  document.title = title + " · " + project.name + " · AgentDesk";
  update(
    $("#sidebar"),
    `<div class="brand"><img src="logo.svg" width="32" alt="">AgentDesk</div>
    <button type="button" class="project" data-act="project"><span class="mark">${icon("sunrise", 21)}</span><span><small>Project</small><b>${esc(project.name)}</b></span>${icon("chevrons-up-down", 16)}</button>
    <nav>${nav.map(([id, label, ico]) => button("nav", label + (id === "findings" && count ? `<span class="count">${count}</span>` : ""), ico, "link " + (page === id ? "selected" : ""), `data-page="${id}"`)).join("")}
    <h4>Project sections</h4>
    ${project.areas.map((s) => button("section", esc(s.name), s.icon, "link " + (page === "section" && s.id === scope ? "selected" : ""), `data-id="${s.id}"`)).join("")}</nav>
    <footer>${button("help", "Help & shortcuts", "circle-help", "link")}<div class="local"><i class="light ${connected ? "" : "off"}"></i>${connected ? "Local server online" : "Disconnected"}</div></footer>`,
  );
  update(
    $("header"),
    `${button("menu", "", "menu", "iconBtn mobile", 'aria-label="Open navigation" aria-controls="sidebar" aria-expanded="false"')}<div class="crumb">${icon("folder", 16)}<button data-act="project">${esc(project.name)}</button>${icon("chevron-right", 14)}<strong>${esc(title)}</strong></div><div class="tools"><span>${icon("shield-check", 16)} Read-only</span>${button("refresh", "", "refresh-cw", "iconBtn", 'aria-label="Refresh" title="Refresh"')}${button("help", "", "circle-help", "iconBtn", 'aria-label="Help" title="Help"')}</div>`,
  );
  menu(document.body.classList.contains("expanded"), false);
  const subtitle = {
    manager:
      "Monitor assignments and review prioritized findings for this project.",
    hr: "Review specialist performance and staffing decisions across all projects.",
    overview: "Manage agents and review their work across your project.",
    agents:
      "Enable specialists for new runs across all projects. Running jobs will finish.",
    runs: "Review individual agent reports and stop active jobs.",
    findings:
      "Latest local reports by scope and all retained AI audits. Mark items reviewed as you go.",
    section: "Run checks and review reports for this section.",
  }[page];
  let html = `<div class="heading"><div><h1>${esc(title)}</h1><p class="${page === "agents" ? "globalNotice" : ""}">${subtitle}</p></div>${button("new", "New run", "plus", "btn primary")}</div>`;
  if (data.storageError)
    html += `<p class="notice" role="alert">${esc(data.storageError)}</p>`;
  if (!connected)
    html +=
      '<p class="notice">Service disconnected. <a href="http://localhost/agentdesk/">Restart with Laragon</a></p>';
  if (other.length)
    html += `<button class="notice" data-act="project">Other projects with active work · ${esc([...new Set(other.map((r) => data.projects.find((p) => p.id === r.project)?.name))].join(", "))}</button>`;
  if (page === "overview" || page === "section") {
    const total = data.runs.flatMap((r) => r.jobs).filter(busy).length;
    html += `<section class="hero"><div class="heroText"><div class="eyebrow"><i class="light ${data.paused || !connected ? "off" : ""}"></i>${!connected ? "Offline" : data.paused ? "Queue paused" : total ? total + " active or queued" : "System online"}</div>
    <h2>Team coordinator</h2><p>${enabled().length} agents enabled <span>·</span> ${scope === "all" ? project.areas.length + " project sections" : esc(area(scope))}</p>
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
  else if (page === "runs") {
    const rows = jobs(true).filter(
      (j) => !agentFilter || j.agent === agentFilter,
    );
    const archived = rows.filter((j) => !sameCheckout(j.run));
    html +=
      `<div class="filters"><select id="agentSelect" aria-label="Filter by agent"><option value="">All agents</option>${data.agents.map((a) => `<option value="${a.id}" ${agentFilter === a.id ? "selected" : ""}>${a.name}</option>`).join("")}</select></div>` +
      paged(
        "history",
        rows.filter((j) => sameCheckout(j.run)),
        table,
        agentFilter,
      );
    if (archived.length)
      html += `<details><summary>Archived checkouts (${archived.length} assignments)</summary>${paged("archive", archived, table, agentFilter)}</details>`;
  } else {
    html += filtersFor(current());
  }
  update($("main"), html);
}
const toggleAttrs = (id, on) =>
  `data-id="${id}" data-enable="${!on}" data-revision="${score(id).revision}"`;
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
      <div class="row spread">${bot(a)}${fired(a.id) ? button("employee", "HR", "", "miniBtn", attr(a.id)) : manage ? button("toggle", "<i></i>", "", "switch " + (on ? "on" : ""), `role="switch" aria-checked="${on}" aria-label="Enable ${a.name} across all projects" ${toggleAttrs(a.id, on)}`) : button("agent", "", "ellipsis", "iconBtn", `title="${a.name} options" aria-label="${a.name} options" data-id="${a.id}"`)}</div>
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
  return `<div class="table"><div class="tr th"><span>Agent</span><span>Section</span><span>Status</span><span>Findings</span><span>Timing</span><span></span></div>${items
    .map((j) => {
      const a = getAgent(j.agent);
      return `<button class="tr" data-act="details" data-id="${j.id}"><strong>${bot(a, true)}<span>${a.name}<small class="runTime"><span data-progress="${j.id}">${esc(checkLabel(j))}</span> · ${clock(j)}</small><small class="mobileSection">${esc(runScope(j.run))}</small><small class="mobileTime">${jobTime(j)}</small></span>${j.run.mode === "deep" ? icon("scan-search", 15) : ["codex", "agent"].includes(j.run.mode) ? icon("cpu", 14) : ""}</strong><span>${esc(runScope(j.run))}</span><span>${status(j)}</span><span>${j.findings?.length ?? "—"}</span><span>${jobTime(j)}</span>${icon("chevron-right", 15)}</button>`;
    })
    .join("")}</div>`;
}
const pages = new Map();
function paged(name, items, draw, key = "") {
  const previous = pages.get(name);
  const size = 50;
  const page = {
    key,
    offset:
      previous?.key === key
        ? Math.min(
            previous.offset,
            Math.max(0, Math.floor((items.length - 1) / size) * size),
          )
        : 0,
  };
  page.draw = () => {
    const start = page.offset,
      end = Math.min(start + size, items.length);
    const controls =
      items.length <= size
        ? ""
        : `<div class="row spread">${button("turn", "Previous", "", "miniBtn", `data-id="${name}" data-step="-1" ${!start ? "disabled" : ""}`)}<span role="status">${start + 1}–${end} of ${items.length}</span>${button("turn", "Next", "", "miniBtn", `data-id="${name}" data-step="1" ${end === items.length ? "disabled" : ""}`)}</div>`;
    return controls + draw(items.slice(start, end));
  };
  page.turn = (step) => {
    page.offset += step * size;
  };
  pages.set(name, page);
  return `<div class="paged">${page.draw()}</div>`;
}
function findingList(items, full = false, name = "reports") {
  return paged(
    name,
    items.sort(sortSeverity),
    (slice) => findingRows(slice, full),
    name === "findings"
      ? [filter, severity, originFilter, showAll].join(":")
      : items[0]?.j.id,
  );
}
function findingRows(items, full) {
  if (!items.length) return empty("No findings in this view.");
  return `<div class="issues">${items
    .map(
      (
        f,
      ) => `<div class="issue ${f.level}">${icon(f.level === "info" ? "info" : "triangle-alert", 17)}<div>${badge(f)}${f.isNew ? '<span class="badge completed">New</span>' : ""}<b>${esc(f.title)}</b>
  <code>${esc(f.file)}${f.line ? ":" + f.line + (f.column ? ":" + f.column : "") : ""}</code><p>${esc(f.detail)}</p>${verdict(f)}${f.rule ? `<small>${esc(f.rule)} · ${esc(f.confidence)}</small><p><b>Next step</b> ${esc(f.next)}</p>` : ""}
  ${sameCheckout(f.j.run) && f.j.run.mode !== "agent" && f.line && enabled().some((a) => a.id === f.j.agent) ? button("auditFinding", "Verify with AI", "cpu", "more verifyFinding", `data-id="${f.j.id}" data-index="${f.i}" aria-label="Verify with AI · ${esc(f.title)} · ${esc(f.file)}${f.line ? ":" + f.line : ""}"`) : ""}
  ${full ? button("details", scanLabel(f.j.run.mode) + " · " + getAgent(f.j.agent).name + " · " + esc(runScope(f.j.run)) + " " + icon("arrow-up-right", 14), "", "more", `data-id="${f.j.id}" aria-label="Open ${getAgent(f.j.agent).name} report · ${esc(f.title)} · ${esc(f.file)}${f.line ? ":" + f.line : ""}"`) : ""}</div>
  ${button("resolve", f.done ? "Reopen" : "Reviewed", f.done ? "rotate-ccw" : "check", "miniBtn", `data-id="${f.j.id}" data-index="${f.i}" data-done="${!!f.done}" aria-label="${f.done ? "Reopen" : "Reviewed"} · ${esc(f.title)} · ${esc(f.file)}${f.line ? ":" + f.line : ""}"`)}</div>`,
    )
    .join("")}</div>`;
}
function show(title, body, wide = false, keep = false) {
  if (!keep) {
    detailId = null;
    pages.delete("files");
  }
  const scroll = keep ? modal.scrollTop : 0;
  modal.className = wide ? "wide" : "";
  update(
    modal,
    `<div class="dialogTitle"><h2 id="dialogTitle">${title}</h2>${button("close", "", "x", "iconBtn", 'aria-label="Close"')}</div><div class="body">${body}<p id="feedback" class="notice feedback" role="alert" aria-atomic="true"></p></div>`,
    keep,
  );
  if (!modal.open) modal.showModal();
  else if (!keep) modal.querySelector("button").focus({ preventScroll: true });
  modal.scrollTop = scroll;
}
function details(id, keep = false) {
  const j = jobs(true).find((j) => j.id === id);
  if (!j) {
    modal.close();
    return;
  }
  const a = getAgent(j.agent),
    r = j.run;
  show(
    bot(a, true) + a.name,
    `<div class="row spread">${status(j)}<small>${jobTime(j)}</small></div>
    <p class="metadata">${esc(sameCheckout(r) ? project.name : r.project)} / ${esc(runScope(r))} · ${runLabel(r)}${r.mode === "deep" ? " · " + engineName(j) : ""}</p>
    ${proofPanel(j)}
    ${r.brief ? `<div class="note">${esc(r.brief)}</div>` : ""}
    ${r.mode === "deep" && j.status === "running" ? `<p><span class="deepMetric" data-progress="${j.id}">${j.progress ? j.progress.done + " / " + j.progress.total + " files" : j.status}</span> · ${engineName(j)}</p>` : ""}
    ${j.error ? `<p class="notice">${esc(j.error)}</p>` : ""}
    <p>${esc(j.summary || { queued: "Waiting for a worker.", running: "Running local checks…", cancelled: "Stopped by the coordinator." }[j.status] || "")}</p>
    ${j.status === "reviewing" ? (r.mode === "agent" ? `<div class="activity" data-progress="${j.id}">${agentActivity(j)}</div>` : "<p>Waiting for AI review…</p>") : ""}
    ${j.review ? `<h3>${esc(r.providerName || "Codex")} review</h3><div class="note">${esc(j.review)}</div>` : ""}
    ${j.context?.length ? `<details><summary>Source excerpts (${j.context.length})</summary><pre>${esc(j.context.join("\n"))}</pre></details>` : ""}
    <div class="actions">${busy(j) ? button("stop", "Stop agent", "square", "btn danger", `data-id="${j.id}"`) + (r.jobs.filter(busy).length > 1 ? button("stopAll", "Stop this run", "", "btn", `data-id="${j.id}"`) : "") : !sameCheckout(r) ? "" : button("retry", "Run again", "rotate-ccw", "btn", `data-id="${j.id}"`)}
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
let pickerDraft;
const matchesForm = (form) =>
  !form.dataset.invalid &&
  form.dataset.project === project.id &&
  form.dataset.root === project.root &&
  project.available !== false;
function invalidateForm(form) {
  form.dataset.invalid = "true";
  form.querySelector('button[type="submit"]').disabled = true;
  toast(
    "The project changed or is unavailable. Choose Change and confirm the checkout before starting.",
    form.querySelector('[data-act="project"]'),
  );
}
function rememberDraft(form) {
  const fields = new FormData(form);
  return {
    project: form.dataset.project,
    root: form.dataset.root,
    invalid: form.dataset.invalid,
    scope: fields.get("scope"),
    mode: fields.get("mode"),
    provider: $("#provider").value,
    brief: $("#brief").value,
    effort: $("#effort").value,
    model: $("#model").value,
    verify: fields.has("verify"),
    research: fields.has("web"),
    advisories: fields.has("advisories"),
    selected: fields.getAll("agent"),
  };
}
function resumeDraft(chosen = false) {
  const draft = pickerDraft;
  pickerDraft = null;
  if (!draft) return;
  startForm(undefined, draft);
  const form = $("#runForm");
  if (
    form &&
    !chosen &&
    (draft.invalid ||
      draft.project !== project.id ||
      draft.root !== project.root)
  )
    invalidateForm(form);
}
function startForm(id, prior) {
  if (!enabled().length)
    return show(
      "No agents enabled",
      `<p>Enable at least one specialist to start a run.</p>${button("nav", "Manage agents", "bot", "btn primary", 'data-page="agents"')}`,
    );
  const startScope = prior?.scope ?? scope;
  const missing =
    startScope !== "all" && !project.areas.some((a) => a.id === startScope);
  const startMode = prior?.mode || (getAgent(id)?.ai ? "agent" : "local");
  show(
    startMode === "agent" ? "AI audit" : "New run",
    `<form id="runForm" data-project="${esc(project.id)}" data-root="${esc(project.root)}">
    <label>Project</label><div class="fixed">${icon("folder")}${esc(project.name)} · ${esc(project.root)}${button("project", "Change", "", "more")}</div>
    <label for="section">Section</label><select name="scope" id="section" required>${missing ? '<option value="" selected disabled>Previous section unavailable. Choose a section</option>' : ""}${[{ id: "all", name: "All sections" }, ...project.areas].map((s) => `<option value="${s.id}" ${s.id === startScope ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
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
        <small>A second pass checks citations and groups duplicates within each batch. Uses extra AI allowance.</small>
        <label class="researchOpt" id="researchBox"><input type="checkbox" id="webOpt" name="web" ${prior?.research ? "checked" : ""}>Allow public web research</label>
        <small id="webInfo">Search queries may leave the provider. Leave this off for private work.</small>
        <label class="researchOpt"><input type="checkbox" name="advisories" ${prior?.advisories ? "checked" : ""}>Look up known vulnerabilities</label>
        <small>Lets the Known Vulnerabilities specialist send the names and versions of public dependencies to osv.dev. No code is sent.</small>
      </div>
    </div>
    <div id="agentChoices"><label>Agents <small id="chosenCount"></small></label><div class="picker">${button("suggest", "Let manager select by file type", "briefcase-business", "more")}<small id="suggested"></small></div><div class="presets">${["All", ...groups(), "None"].map((g) => button("pickGroup", g, "", "miniBtn", attr(g))).join("")}</div><div class="choices">${data.agents
      .map((a) => {
        const on = enabled().includes(a);
        return `<label ${a.ai ? 'title="AI audit only"' : ""}>${matchMedia("(max-width: 615px)").matches ? "" : bot(a, true)}${a.name}${a.ai ? " · AI" : ""}<input type="checkbox" name="agent" value="${a.id}" ${a.ai ? "data-ai" + (on ? "" : ' data-off="1"') : ""} ${on ? ((prior?.selected ? prior.selected.includes(a.id) : !id || id === a.id) ? "checked" : "") : "disabled"}></label>`;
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
  const form = $("#runForm");
  $("#mode").value = startMode;
  form.selectionRevision = 0;
  form.addEventListener("change", () => {
    form.selectionRevision++;
    $("#suggested").textContent = "";
  });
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
    if (form.dataset.submitting) return;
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
    const noEngine = $("#mode").value === "deep" && !deepTeam().length;
    $("#runForm button[type=submit]").disabled =
      !matchesForm(form) || (ai && !provider) || noEngine;
    if (noEngine)
      $("#deepHint").innerHTML =
        `Enable Bug Hunter or Type Safety for deep scans. ${button("nav", "Manage agents", "bot", "more", 'data-page="agents"')}`;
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
    if (form.dataset.submitting) return;
    if (!matchesForm(form)) return invalidateForm(form);
    const f = new FormData(form);
    let ids = f.getAll("agent");
    if (f.get("mode") === "deep") ids = deepTeam();
    if (!ids.length) {
      if (f.get("mode") === "deep") return mode();
      return toast(
        "Choose at least one enabled agent.",
        form.querySelector(".choices input:not(:disabled)") || $("#mode"),
      );
    }
    const submit = e.target.querySelector('button[type="submit"]');
    form.dataset.submitting = "1";
    form.selectionRevision++;
    form.inert = true;
    modal.querySelector('[data-act="close"]').disabled = true;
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
          advisories:
            (f.get("mode") === "agent" && f.has("advisories")) || undefined,
        },
      );
    } catch (err) {
      toast(err.message, submit);
      if (err.accepted) form.dataset.invalid = "true";
    } finally {
      if (form.isConnected) {
        delete form.dataset.submitting;
        form.inert = false;
        modal.querySelector('[data-act="close"]').disabled = false;
        mode();
      }
    }
  };
}
// Retain only submissions whose outcome could not be confirmed by the server.
const pendingStarts = new Map();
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
  const payload = {
    ...tune,
    agents,
    verify,
    provider,
    research,
    project: project.id,
    root: project.root,
    scope: areaId,
    mode,
    brief,
  };
  const key = JSON.stringify(payload);
  const requestId = pendingStarts.get(key) || crypto.randomUUID();
  pendingStarts.set(key, requestId);
  let id;
  try {
    ({ id } = await post("start", { ...payload, requestId }));
    pendingStarts.delete(key);
  } catch (err) {
    if (err.rejected || err.accepted) pendingStarts.delete(key);
    throw err;
  }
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
  pages.clear();
  modal.close();
  menu(false, document.body.classList.contains("expanded"));
  render();
  window.scrollTo(0, 0);
}
function pickProject() {
  pickerDraft =
    modal.open && $("#runForm") ? rememberDraft($("#runForm")) : null;
  show(
    "Local projects",
    `<p class="hint">Choose a local checkout. Only projects you run are inspected.</p><div class="projectList">${data.projects
      .filter((p) => p.available !== false)
      .map(
        (p) =>
          `<button data-act="choose" data-id="${p.id}" data-root="${esc(p.root)}">${icon("folder", 18)}<span><b>${esc(p.name)}</b><small>${esc(p.root)}</small></span>${p.id === project.id ? icon("check") : ""}</button>`,
      )
      .join("")}</div>`,
  );
}
function help() {
  show(
    "Using AgentDesk",
    `<h3>Coordinate a review</h3><p>Pick a project and section. Deep scan checks PHP and JS/TS across files. Quick checks runs every enabled specialist that has a local check. Specialists marked AI work in AI audit only. Use New run to select agents, choose an AI CLI or change scope. Ctrl + Enter opens New run.</p>
  <h3>Manager and HR</h3><p>The manager summarizes each run and highlights warnings. HR tracks eligible reports across projects. You can rate an individual report or review HR decisions and rehire specialists. Disable automatic dismissal to make all staffing decisions yourself.</p>
  <h3>Control the queue</h3><p>Worker limit: ${data.workers}. Set AGENTDESK_WORKERS from 1 to 16 before startup. The default is 2. Pause queue holds pending work across projects. Open a row in Run history to stop work in progress. Disabling agents affects future runs.</p>
  <h3>Verify a scan</h3><p>Open Manager and select an assignment to see queue time, duration and method. View file log lists checked paths and size exclusions for new runs. Export log saves the run locally. Quick checks use focused rules. Deep scan uses PHPStan, TypeScript and ESLint. AI audit allows each selected specialist to inspect files independently. Local checks + AI sends fixed excerpts. Both use your signed-in account.</p>
  <h3>Read results</h3><p>Checks use your local files, including uncommitted work. Security checks Git hygiene at the repository root and lockfiles in scope. Test Scout checks test definitions without executing tests. Local scans have limited language coverage. A clear report is not a guarantee.</p><p>Findings combine the latest local reports by specialist and section with the last full scan. AI audits accumulate across retained runs because each reads different lines. A clean audit does not clear earlier reports. Select Reviewed on an older finding to remove it from Open. You can reopen it under Reviewed. Copy for T3 gives you a report to paste into a coding thread.</p>
  <h3>Local installation</h3><p>Edit projects.json and restart to change the project list. The last 100 runs stay on this computer. AI modes send selected content to your chosen CLI.</p>`,
  );
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const { act, id, index, done } = b.dataset;
  const j = jobs(true).find((x) => x.id === id);
  try {
    switch (act) {
      case "turn": {
        const region = b.closest(".paged"),
          list = pages.get(id);
        list.turn(Number(b.dataset.step));
        update(region, list.draw());
        region.querySelector("button:not(:disabled)")?.focus();
        region.scrollIntoView({ block: "start" });
        break;
      }
      case "files":
        await filesView(j);
        break;
      case "downloadRun":
        b.disabled = true;
        try {
          await downloadRun(runs(true).find((r) => r.id === id));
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
      case "policy": {
        const enabled = !data.autoFire;
        await post("policy", { enabled });
        toast("Automatic dismissal " + (enabled ? "enabled" : "disabled"));
        break;
      }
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
          form = $("#runForm"),
          revision = form.selectionRevision,
          mode = $("#mode").value,
          section = selected.value;
        if (!matchesForm(form)) return invalidateForm(form);
        if (!section) return selected.reportValidity();
        b.disabled = true;
        $("#suggested").textContent = "Checking files…";
        try {
          const result = await post("plan", {
            project: project.id,
            scope: section,
          });
          if (
            !b.isConnected ||
            !matchesForm(form) ||
            form.selectionRevision !== revision ||
            $("#mode").value !== mode ||
            selected.value !== section
          )
            return;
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
        $("#runForm").selectionRevision++;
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
        menu(!document.body.classList.contains("expanded"));
        break;
      case "refresh":
        await sync(true);
        toast(connected ? "Updated" : "Disconnected");
        break;
      case "help":
        help();
        break;
      case "close":
        if (pickerDraft) resumeDraft();
        else modal.close();
        break;
      case "nav":
        if (b.dataset.page === "manager") selectedRun = null;
        if (b.dataset.page === "findings") {
          filter = "open";
          showAll = false;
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
      case "choose": {
        const next = data.projects.find(
          (p) =>
            p.id === id && p.root === b.dataset.root && p.available !== false,
        );
        if (!next)
          return toast(
            "This checkout changed. Close the picker and choose again.",
          );
        project = next;
        localStorage.project = id;
        go("overview");
        resumeDraft(true);
        break;
      }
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
              (f) => tier(f) === id && visibleOpen(f),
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
        if (!sameCheckout(j.run))
          return toast("Choose the original checkout before retrying.");
        if (fired(j.agent)) employee(j.agent);
        else if (data.disabled.includes(j.agent))
          toast("Enable this specialist before running again.");
        else if (
          j.run.mode === "deep" &&
          (j.run.scope === "all" ||
            project.areas.some((a) => a.id === j.run.scope))
        )
          await launch([j.agent], j.run.scope, "deep");
        else startForm(j.agent, j.run);
        break;
      case "pause": {
        const paused = !data.paused;
        await post("pause", { paused });
        toast(
          paused ? "Queue paused. Active jobs will finish." : "Queue resumed",
        );
        break;
      }
      case "stopRun":
        await post("stop", { run: id });
        break;
      case "stop":
      case "stopAll":
        await post("stop", {
          run: j.run.id,
          job: act === "stop" ? id : undefined,
        });
        break;
      case "toggle":
        if (Number(b.dataset.revision) !== score(id).revision)
          throw Error(
            "Staffing changed. Reopen the agent to review the current state.",
          );
        await post("agent", {
          agent: id,
          enabled: b.dataset.enable === "true",
          revision: Number(b.dataset.revision),
        });
        if (modal.open) modal.close();
        break;
      case "agent": {
        const a = getAgent(id),
          on = enabled().includes(a);
        show(
          bot(a, true) + a.name,
          `<p>${a.desc}</p><h3>AI role</h3><p>${a.brief}</p><div class="actions">${button("history", "Run history", "history", "btn", `data-id="${id}"`)}${button("employee", "HR review", "users-round", "btn", attr(id))}${button("toggle", on ? "Disable agent" : "Enable agent", "power", "btn", toggleAttrs(id, on))}</div>`,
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
          (sameCheckout(j.run) ? project.name : j.run.project) +
            " (" +
            (j.run.root || "unknown checkout") +
            ") / " +
            runScope(j.run) +
            " / " +
            getAgent(j.agent).name,
          jobTime(j),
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
    toast(err.message, b);
  } finally {
    if (["quick", "deep", "verifyRun"].includes(act) && b.isConnected)
      b.disabled = false;
  }
});
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === "Enter" && !modal.open && data) startForm();
  if (
    e.key === "Escape" &&
    !modal.open &&
    document.body.classList.contains("expanded")
  )
    menu(false);
});
modal.addEventListener("cancel", (e) => {
  if ($("#runForm")?.dataset.submitting) e.preventDefault();
  if (pickerDraft) {
    e.preventDefault();
    resumeDraft();
  }
});
modal.addEventListener("close", () => {
  if (!modal.open) {
    pickerDraft = null;
    pages.delete("files");
    pages.delete("reports");
  }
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
