import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// IDs take precedence even if an earlier project has the same display name.
export function projectByName(projects, name) {
  const exact = projects.find((p) => p.id === name);
  if (exact) return exact;
  const matches = projects.filter((p) => p.name === name);
  if (matches.length === 1) return matches[0];
}

export const agents = [
  {
    id: "bugs",
    name: "Bug Hunter",
    icon: "bug",
    color: "purple",
    desc: "Syntax and logic errors",
    brief:
      "Review correctness, exceptional states, control flow and error handling. Suggest a regression test.",
  },
  {
    id: "security",
    name: "Security",
    icon: "shield-check",
    color: "teal",
    desc: "Repository hygiene",
    brief:
      "Review defensive repository hygiene, dependency metadata and safe configuration practices only. Give preventive recommendations. No exploit development or vulnerability hunting.",
  },
  {
    id: "performance",
    name: "Performance",
    icon: "zap",
    color: "orange",
    desc: "Asset and code weight",
    brief:
      "Review unnecessary work, data access, and frontend loading cost. Suggest measurable improvements.",
  },
  {
    id: "tests",
    name: "Test Scout",
    icon: "flask-conical",
    color: "blue",
    desc: "Test suite quality",
    brief:
      "Review test quality and suggest missing regression cases or boundary conditions for the supplied code.",
  },
  ...[
    {
      id: "access",
      name: "Accessibility",
      icon: "accessibility",
      color: "purple",
      desc: "Image labels and language",
      brief:
        "Review alternative text, accessible names, landmarks and keyboard support.",
      group: "Web",
    },
    {
      id: "seo",
      name: "SEO",
      icon: "search",
      color: "teal",
      desc: "Search metadata",
      brief:
        "Review page titles, descriptions and canonical signals. Distinguish source HTML from runtime metadata.",
      group: "Web",
    },
    {
      id: "mobile",
      name: "Mobile UX",
      icon: "smartphone",
      color: "orange",
      desc: "Viewport and zoom",
      brief: "Check responsive layout, zoom and small-screen interactions.",
      group: "Web",
    },
    {
      id: "styles",
      name: "CSS Reviewer",
      icon: "palette",
      color: "blue",
      desc: "Stylesheet consistency",
      brief: "Review CSS syntax, repeated declarations and maintainability.",
      group: "Web",
    },
    {
      id: "reliability",
      name: "Reliability",
      icon: "activity",
      color: "teal",
      desc: "Silent error handling",
      brief: "Inspect empty catch handlers, error recovery and observability.",
      group: "Engineering",
    },
    {
      id: "complexity",
      name: "Code Quality",
      icon: "code-xml",
      color: "blue",
      desc: "Long functions",
      brief:
        "Look for long functions, excessive responsibilities and testable ways to simplify them.",
      group: "Engineering",
    },
    {
      id: "imports",
      name: "Module Inspector",
      icon: "boxes",
      color: "purple",
      desc: "Local import resolution",
      brief:
        "Check explicit local imports and suggest clearer module boundaries.",
      group: "Engineering",
    },
    {
      id: "api",
      name: "API Reviewer",
      icon: "network",
      color: "orange",
      desc: "Duplicate route definitions",
      brief:
        "Check Express route registration for duplicate routes and inconsistent response handling.",
      group: "Engineering",
    },
    {
      id: "language",
      name: "Localization",
      icon: "languages",
      color: "orange",
      desc: "Translation placeholders",
      brief:
        "Review language dictionaries for missing placeholders and empty translations.",
      group: "Delivery",
    },
    {
      id: "schema",
      name: "Database",
      icon: "database",
      color: "purple",
      desc: "Table and index definitions",
      brief:
        "Review the supplied schema check summary for data modeling and maintainability. No queries or connection attempts.",
      group: "Delivery",
    },
    {
      id: "packages",
      name: "Dependencies",
      icon: "package",
      color: "blue",
      desc: "Package manifest consistency",
      brief:
        "Review declared package versions, duplicated declarations and maintenance concerns.",
      group: "Delivery",
    },
    {
      id: "release",
      name: "Release QA",
      icon: "rocket",
      color: "teal",
      desc: "Merge markers and debuggers",
      brief:
        "Look for merge leftovers or debugging artifacts and propose release verification steps.",
      group: "Delivery",
    },
    {
      id: "docs",
      name: "Documentation",
      icon: "book-open",
      color: "blue",
      desc: "Local Markdown links",
      brief:
        "Assess documentation coverage and broken relative links from the supplied metadata.",
      group: "Content & QA",
    },
    {
      id: "media",
      name: "Image Optimizer",
      icon: "image",
      color: "orange",
      desc: "Image layout stability",
      brief:
        "Look for image layout shifts, missing dimensions and suitable loading strategies.",
      group: "Content & QA",
    },
    {
      id: "forms",
      name: "Forms QA",
      icon: "list-checks",
      color: "teal",
      desc: "Form button behavior",
      brief:
        "Check submit and button behavior inside forms, plus validation feedback.",
      group: "Content & QA",
    },
    {
      id: "types",
      name: "Type Safety",
      icon: "braces",
      color: "purple",
      desc: "Type-check suppressions",
      brief:
        "Review TypeScript suppressions and unsafe type shortcuts. Suggest concrete narrower types.",
      group: "Content & QA",
    },
  ],
  // AI-only specialists. They have no local rule set and run in AI audit mode.
  ...[
    [
      "money",
      "Money Math",
      "banknote",
      "Amounts, balances and rounding",
      "Trace every amount from input to storage to display: partial payments, refunds, discounts, tax, rounding, currency units and totals. Find places where two code paths compute the same balance differently, or where an amount can go negative, be counted twice or drift.",
      "Business logic",
    ],
    [
      "races",
      "Concurrency",
      "shuffle",
      "Double submits and lost updates",
      "Look for two requests, browser tabs, workers or retries touching the same record: check-then-write gaps, missing transactions or locks, double submits, handlers that are unsafe to repeat and lost updates. Describe the exact interleaving that breaks.",
      "Business logic",
    ],
    [
      "workflow",
      "Workflow State",
      "workflow",
      "Status transitions and stale forms",
      "Map status fields and lifecycle transitions. Find transitions that skip a guard, states that can never be left, stale forms that overwrite newer state, and records that inherit data from a previous owner or step.",
      "Business logic",
    ],
    [
      "dates",
      "Dates & Time",
      "calendar-days",
      "Time zones, deadlines and schedules",
      "Check time zones, daylight saving shifts, month ends, date-only versus timestamp comparisons, trial and due-date arithmetic, quiet hours and scheduling windows. Give the exact date and clock time that fails.",
      "Business logic",
    ],
    [
      "integrity",
      "Data Integrity",
      "link",
      "Validation and stored data",
      "Compare what the code assumes about stored data with what the schema, validation and migrations guarantee: nullable fields, missing uniqueness, orphaned rows after deletes, partial writes and input that passes validation but breaks a later step. No queries or connection attempts.",
      "Data & integrations",
    ],
    [
      "jobs",
      "Background Jobs",
      "timer",
      "Queues, schedules and retries",
      "Review scheduled tasks, queues and workers: what happens after a crash in the middle of a batch, a retry, two overlapping runs or a long outage. Find work that is marked done before it finishes, retried forever or never retried.",
      "Data & integrations",
    ],
    [
      "notify",
      "Notifications",
      "bell",
      "Email, SMS and push delivery",
      "Follow each email, SMS and push message from trigger to send: wrong recipient, duplicate or missing sends, opt-out and quiet-hour handling, stale template data and failures that vanish without a retry.",
      "Data & integrations",
    ],
    [
      "integrations",
      "Integrations",
      "plug",
      "Outside services and webhooks",
      "Review calls to outside services and incoming webhooks: missing timeouts, unhandled error responses, duplicate or out-of-order deliveries, and local state that diverges when the remote call only half succeeds.",
      "Data & integrations",
    ],
    [
      "roles",
      "Roles & Ownership",
      "user-check",
      "Consistent role and owner rules",
      "Check that each role, ownership and tenant rule the product intends is applied the same way in every route, job and screen that touches the same data. Report a rule that the interface applies but the handler omits as a correctness defect, with the preventive fix.",
      "Product",
    ],
    [
      "privacy",
      "Privacy & Consent",
      "eye",
      "Personal data handling",
      "Review how personal data is collected, logged, exported and deleted: consent and opt-out flags honored on every path, personal details written to logs, and deletion or anonymisation that leaves copies behind.",
      "Product",
    ],
    [
      "journeys",
      "User Journeys",
      "mouse-pointer-click",
      "Loading, empty and error states",
      "Walk the main user journeys through the interface code: loading, empty and error states, actions with no feedback, buttons that stay active during a request and messages that tell the user the wrong thing.",
      "Product",
    ],
    [
      "config",
      "Configuration",
      "sliders-horizontal",
      "Settings, flags and defaults",
      "Review environment variables, feature flags and defaults: settings read without a fallback, values that differ between code and documentation, flags that leave half a feature on and behavior that only works in development. Never quote secret values.",
      "Product",
    ],
    [
      "critical",
      "Critical Paths",
      "lock-keyhole",
      "Full-depth review of sign-in, permissions, money and data loss",
      "Review the code where a mistake costs the most: sign-in and sessions, permission and ownership checks, payments and balances, deletion, exports, uploads and migrations.",
      "Critical",
    ],
    [
      "cve",
      "Known Vulnerabilities",
      "radar",
      "Published advisories for the exact versions you lock",
      "Look up the locked dependency versions in the public OSV advisory database, then check in the code whether each affected package and feature is really used.",
      "Critical",
    ],
    [
      "flutterstate",
      "Flutter State & Lifecycle",
      "refresh-cw",
      "State, async gaps and disposal in Dart code",
      "Review Flutter state and lifecycle: setState or context used after an await or after dispose, controllers, streams, timers and listeners that are never disposed or cancelled, futures created inside build, state that is lost on rebuild or navigation, and providers, blocs or notifiers that rebuild too much or leak.",
      "Flutter",
    ],
    [
      "flutterui",
      "Flutter UI & Performance",
      "gauge",
      "Rebuilds, lists, overflow and heavy work on the UI thread",
      "Review Flutter interface code: whole trees rebuilt for a small change, long lists built without a lazy builder, heavy parsing or image work on the UI thread, layouts that overflow on small screens, large text or the other reading direction, tap targets that are too small and widgets with no semantic label.",
      "Flutter",
    ],
    [
      "flutterrelease",
      "Flutter Platform & Release",
      "smartphone",
      "Permissions, deep links, storage and release settings",
      "Review the platform and release side of a Flutter app: Android and iOS permissions that the code does not use or uses without a declared reason, deep links and intents that open screens without a check, tokens kept in plain preferences, debug flags, test endpoints and logging left on in release builds, and dependency constraints in pubspec that are open or conflict. Never quote secret values.",
      "Flutter",
    ],
  ].map(([id, name, icon, desc, brief, group], i) => ({
    id,
    name,
    icon,
    color: ["purple", "teal", "orange", "blue"][i % 4],
    desc,
    brief,
    group,
    ai: true,
  })),
];
for (const a of agents) {
  a.group ??= "Core";
  // Shown only for projects that contain a Flutter app.
  if (a.group === "Flutter") a.needs = "flutter";
}
// A pubspec.yaml at the root or up to two folders down marks a Flutter or
// Dart project.
export function hasFlutter(root, depth = 2) {
  try {
    if (fs.existsSync(path.join(root, "pubspec.yaml"))) return true;
    if (!depth) return false;
    return fs
      .readdirSync(root, { withFileTypes: true })
      .some(
        (e) =>
          e.isDirectory() &&
          !skip.test(e.name) &&
          hasFlutter(path.join(root, e.name), depth - 1),
      );
  } catch {
    return false;
  }
}
// Critical Paths ignores the run's model and effort. It always uses this
// setting, written as provider:model:effort.
export function criticalPin() {
  const [provider = "codex", model = "gpt-6.3-astra", effort = "xhigh"] = (
    process.env.AGENTDESK_CRITICAL || ""
  )
    .split(":")
    .map((x) => x.trim() || undefined);
  return { provider, model, effort };
}
const sections = [
  ["site", "Website", "globe"],
  ["portal", "Client portal", "smartphone"],
  ["admin", "Admin panel", "panels-top-left"],
  ["billing", "Billing", "credit-card"],
  ["core", "Backend & API", "server"],
  ["status", "Status page", "activity"],
  ["tests", "Test suite", "flask-conical"],
];
const generic = [
  ["ui", "Frontend", "panels-top-left"],
  ["code", "Application", "code-xml"],
  ["tests", "Test suite", "flask-conical"],
];
// A project may list its own sections in projects.json. They replace the
// built-in layouts for that project.
const custom = (p) => Array.isArray(p.sections) && p.sections.length > 0;
const platformLayout = (p) => !custom(p) && p.layout === "platform";
export const areas = (p) =>
  custom(p)
    ? p.sections.map(({ id, name, icon }) => ({
        id,
        name: name || id,
        icon: icon || "folder",
      }))
    : (platformLayout(p) ? sections : generic).map(([id, name, icon]) => ({
        id,
        name,
        icon,
      }));
// A pattern covers the file or folder it names and everything inside it.
// "*" stays inside one folder name and "**" crosses folders.
const globs = new Map();
function glob(pattern) {
  let re = globs.get(pattern);
  if (!re) {
    const clean = pattern.replace(/^\.?\/+|\/+$/g, "");
    const body = clean
      .split(/(\*\*\/|\*\*|\*)/)
      .map((part) =>
        part === "**/"
          ? "(?:.*/)?"
          : part === "**"
            ? ".*"
            : part === "*"
              ? "[^/]*"
              : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
      )
      .join("");
    re = new RegExp("^" + body + "(?:/|$)");
    globs.set(pattern, re);
  }
  return re;
}
// The first section whose paths match wins. A section without paths takes
// every file the earlier ones left.
const customArea = (p, f) =>
  p.sections.find(
    (s) => !s.paths?.length || s.paths.some((pattern) => glob(pattern).test(f)),
  )?.id;
const pathList = (list) =>
  Array.isArray(list) &&
  list.length <= 50 &&
  list.every(
    (x) =>
      typeof x === "string" &&
      x.trim() &&
      x.length <= 200 &&
      !x.includes("\\") &&
      !x.split("/").includes(".."),
  );
export const matches = (patterns, f) =>
  patterns.some((pattern) => glob(pattern).test(f));
export function checkSections(p) {
  if (p.critical !== undefined && !(pathList(p.critical) && p.critical.length))
    throw Error(
      `Invalid critical paths for project ${p.id}: give 1 to 50 relative paths with forward slashes.`,
    );
  if (p.sections === undefined) return;
  const fail = (why) => {
    throw Error(`Invalid sections for project ${p.id}: ${why}`);
  };
  if (
    !Array.isArray(p.sections) ||
    !p.sections.length ||
    p.sections.length > 20
  )
    fail("give 1 to 20 sections.");
  const ids = new Set();
  for (const s of p.sections) {
    if (!s || typeof s.id !== "string" || !/^[a-z0-9_-]{1,32}$/.test(s.id))
      fail("each id uses lowercase letters, digits, - or _.");
    if (s.id === "all" || ids.has(s.id)) fail("ids are unique and not 'all'.");
    ids.add(s.id);
    if (s.name !== undefined && !/^[^<>&"']{1,40}$/.test(s.name))
      fail(`the name of ${s.id} is 1 to 40 plain characters.`);
    if (s.icon !== undefined && !/^[a-z0-9-]{1,40}$/.test(s.icon))
      fail(`the icon of ${s.id} is an icon name.`);
    if (
      s.paths !== undefined &&
      (!Array.isArray(s.paths) ||
        s.paths.length > 50 ||
        s.paths.some(
          (x) =>
            typeof x !== "string" ||
            !x.trim() ||
            x.length > 200 ||
            x.includes("\\") ||
            x.split("/").includes(".."),
        ))
    )
      fail(`the paths of ${s.id} are relative, with forward slashes.`);
  }
}
const skip =
  /^(?:\.|node_modules$|vendor$|dist(?:-ssr)?$|build$|coverage$|storage$|cache$|logs?$|backups?$|secrets?$|tmp$|temp$|data$|uploads?$|reports?$|private$|target$|wp-(?:includes|admin)$|__pycache__$|venv$|site-packages$|obj$|Pods$|DerivedData$)/i;
export const js = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
// Other languages the AI audit can read. Local checks cover JS, TS and PHP.
export const code =
  /\.(?:py|rb|go|rs|java|kts?|swift|cs|c|h|cc|cpp|hpp|mm?|scala|dart|exs?|lua|sh|ps1|pl|astro|twig|erb|scss|sass|less|ya?ml|toml|graphql|proto)$/i;
const manifest =
  /(?:^|\/)(?:package\.json|composer\.json|requirements[\w.-]*\.txt|go\.mod|Gemfile|pom\.xml|build\.gradle(?:\.kts)?|Dockerfile|AndroidManifest\.xml|Info\.plist|Podfile)$/;
// Locked dependency versions. Listed in the inventory, never sent to an AI.
export const lockfile =
  /(?:^|\/)(?:package-lock\.json|composer\.lock|pubspec\.lock|Cargo\.lock|Gemfile\.lock)$/;
// Files whose text an AI agent may request.
export const readable = (f) =>
  js.test(f) ||
  code.test(f) ||
  /\.(?:php|css|html|md|vue|svelte|sql)$/i.test(f) ||
  manifest.test(f);
export const testFile = (f) =>
  /(^|\/)(__tests__|specs?|tests?|e2e)\/|[.-](test|spec)\.|(^|\/)test_[^/]*\.py$|_(test|spec)\.(?:go|py|rb|exs?|rs|dart)$/i.test(
    f,
  ) || /[a-z0-9]Tests?\.(?:java|kt|cs|swift)$/.test(f);
const sensitive =
  /(?:^|\/)(?:\.env(?:\..*)?|[^/]*\.(?:key|pem|p12|pfx|p8)|id_rsa|credentials\.json)$/i;
export const confidential = (f) =>
  sensitive.test(f) && !/\.(?:example|template|sample|dist)$/i.test(f);
export function testArea(p, f) {
  if (custom(p)) return customArea(p, f);
  if (!platformLayout(p))
    return /(?:web|client|frontend|ui)[\/.-]/i.test(f) ? "ui" : "code";
  if (/invoice|billing|payment|stripe|abonnement/i.test(f)) return "billing";
  if (/admin/i.test(f)) return "admin";
  if (/status|kuma/i.test(f)) return "status";
  if (/design|website|site-|seo|blog|pricing|landing/i.test(f)) return "site";
  if (/app[.-]|portal|client|pwa|mobile|card|public-|^test\/sw[.]/i.test(f))
    return "portal";
  return "core";
}
export function area(p, f) {
  if (custom(p)) return customArea(p, f);
  if (
    platformLayout(p) &&
    f.startsWith("status/") &&
    !f.startsWith("status/web/")
  )
    return;
  if (platformLayout(p) && f.startsWith("docs/") && !f.endsWith(".md")) return;
  if (testFile(f)) return "tests";
  if (!platformLayout(p))
    return /^(?:public|web|client|frontend|assets|resources)\/|\.(?:css|scss|sass|less|html|jsx|tsx|vue|svelte|astro|twig|erb)$/i.test(
      f,
    )
      ? "ui"
      : "code";
  if (f.startsWith("status/web/")) return "status";
  if (/^web\/|^src\/routes\/(?:site|guides)\./.test(f)) return "site";
  if (/^src\/(?:routes\/)?(?:billing|invoice|pay|stripe|admin-money)/.test(f))
    return "billing";
  if (/^(?:public|src|src\/routes)\/admin/.test(f)) return "admin";
  if (/^public\/|^src\/routes\/(?:portal|app-|today-|reply-)/.test(f))
    return "portal";
  if (/^(src|db|docs|wordpress-plugin|tools)\//.test(f) || !f.includes("/"))
    return "core";
}
export function git(root, ...args) {
  return execFileSync(
    "git",
    ["-c", "core.fsmonitor=false", "-C", root, ...args],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 12e6,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}
export function inventory(p, deep = false) {
  // The native form expands Windows short names such as RUNNER~1, so the
  // per-file path check in the AI snapshot compares like with like.
  const dir = fs.realpathSync.native(p.root);
  const files = [],
    trackedSecrets = [],
    dirs = new Set(),
    seen = new Set();
  const repo = fs.existsSync(path.join(dir, ".git"));
  function add(f, tracked = false) {
    if (
      !f ||
      seen.has(f) ||
      f.includes("\\") ||
      f.includes(":") ||
      f.startsWith("/") ||
      f.split("/").includes("..")
    )
      return;
    seen.add(f);
    if (tracked && confidential(f)) trackedSecrets.push(f);
    const parts = f.split("/"),
      name = parts.pop();
    // Some projects store executable PHP in website/data and several view folders.
    const localPhp =
      deep &&
      tracked &&
      /\.php$/i.test(f) &&
      /^(website\/data\/|views\/(backup|logs|reports)\/|public\/api\/ably-token\.php$)/.test(
        f,
      );
    if (
      !name ||
      skip.test(name) ||
      parts.some(
        (d) =>
          skip.test(d) && !(localPhp && /^(data|backup|logs|reports)$/.test(d)),
      ) ||
      confidential(f) ||
      (!localPhp && /credential|token[s]?\.\w+$|\.min\.|bundle\.js$/.test(name))
    )
      return;
    if (
      !readable(name) &&
      !/\.(?:svg|webp|png|jpg|jpeg|gif|avif|mp4|webm|woff2?)$/i.test(name) &&
      !lockfile.test(name)
    )
      return;
    const section = area(p, f);
    if (!section) return;
    let base = dir;
    try {
      for (const part of parts) {
        base = path.join(base, part);
        if (!dirs.has(base)) {
          if (!fs.lstatSync(base).isDirectory()) return;
          dirs.add(base);
        }
      }
      const stat = fs.lstatSync(path.join(dir, f));
      if (!stat.isFile()) return;
      files.push({ f, section, size: stat.size, mtimeMs: stat.mtimeMs });
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    if (files.length > 30000)
      throw Error("Project exceeds 30,000 source files.");
  }
  if (repo) {
    for (const f of git(dir, "ls-files", "-z", "--cached").split("\0"))
      add(f, true);
    for (const f of git(
      dir,
      "ls-files",
      "-z",
      "--others",
      "--exclude-standard",
    ).split("\0"))
      add(f);
  } else {
    function walk(base = "", depth = 0) {
      if (depth > 12) return;
      for (const e of fs.readdirSync(path.join(dir, base), {
        withFileTypes: true,
      })) {
        if (skip.test(e.name) || e.isSymbolicLink()) continue;
        const f = base + e.name;
        if (e.isDirectory()) walk(f + "/", depth + 1);
        else if (e.isFile()) add(f);
      }
    }
    walk();
  }
  return { dir, files, trackedSecrets, repo };
}
