import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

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
];
for (const a of agents) a.group ??= "Core";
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
const platformLayout = (p) => p.layout === "platform";
export const areas = (p) =>
  (platformLayout(p) ? sections : generic).map(([id, name, icon]) => ({
    id,
    name,
    icon,
  }));
const skip =
  /^(?:\.|node_modules$|vendor$|dist(?:-ssr)?$|build$|coverage$|storage$|cache$|logs?$|backups?$|secrets?$|tmp$|temp$|data$|uploads?$|reports?$|private$|target$|wp-(?:includes|admin)$)/i;
export const js = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
export const testFile = (f) =>
  /(^|\/)(__tests__|specs?|tests?|e2e)\/|[.-](test|spec)\./i.test(f);
const sensitive =
  /(?:^|\/)(?:\.env(?:\..*)?|[^/]*\.(?:key|pem|p12|pfx|p8)|id_rsa|credentials\.json)$/i;
export const confidential = (f) =>
  sensitive.test(f) && !/\.(?:example|template|sample|dist)$/i.test(f);
export function testArea(p, f) {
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
  if (
    platformLayout(p) &&
    f.startsWith("status/") &&
    !f.startsWith("status/web/")
  )
    return;
  if (platformLayout(p) && f.startsWith("docs/") && !f.endsWith(".md")) return;
  if (testFile(f)) return "tests";
  if (!platformLayout(p))
    return /^(?:public|web|client|frontend|assets|resources)\/|\.(?:css|html|jsx|tsx|vue|svelte)$/i.test(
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
  const dir = fs.realpathSync(p.root);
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
      !js.test(name) &&
      !/\.(?:css|svg|webp|png|jpg|jpeg|gif|avif|mp4|webm|php|html|sql|md|vue|svelte|woff2?)$/i.test(
        name,
      ) &&
      !/^package(-lock)?\.json$/.test(name)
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
      files.push({ f, section, size: stat.size });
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
