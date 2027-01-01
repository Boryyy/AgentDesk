import { shadowed } from "./branches.mjs";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";

const cli = process.env.AGENTDESK_PHP || "php";
const tool = path.join(
  import.meta.dirname,
  "vendor/phpstan/phpstan/phpstan.phar",
);
function syntaxError(id, message) {
  return (
    id === "phpstan.parse" ||
    id === "parse.syntax" ||
    id === "phpstan.syntax" ||
    /^(?:Syntax error|Parse error)/i.test(message)
  );
}
export function phpRule(id, file, message) {
  if (syntaxError(id, message))
    return [
      /^(?:index|autoload)\.php$/.test(file) ? "critical" : "high",
      "PHP cannot parse this file",
      "Fix the syntax error and lint the file before deployment.",
    ];
  if (
    [
      "arguments.count",
      "argument.missing",
      "argument.unknown",
      "argument.duplicate",
    ].includes(id)
  )
    return [
      /at least|requires|missing|expects? [1-9]/i.test(message)
        ? "high"
        : "medium",
      "Call signature mismatch",
      "Compare the call with the declaration and cover this branch with a test.",
    ];
  if (
    [
      "method.notFound",
      "staticMethod.notFound",
      "method.nonStatic",
      "method.private",
      "method.protected",
      "staticMethod.private",
      "staticMethod.protected",
      "method.staticCall",
      "method.nonObject",
      "method.nonStaticCall",
      "classConstant.notFound",
    ].includes(id)
  )
    return [
      "high",
      "Invalid method or constant access",
      "Check the declared receiver, visibility and available methods. Reproduce the call with a representative object.",
    ];
  if (
    ["variable.undefined", "variable.notFound"].includes(id) &&
    !message.startsWith("Variable $") &&
    !/might not be defined/i.test(message)
  )
    return [
      "medium",
      "Undefined variable",
      "Check initialization on every branch. For templates, confirm which variables the caller supplies.",
    ];
  if (id === "argument.type" && /array_filter|curl_setopt_array/.test(message))
    return null;
  if (id === "offsetAccess.notFound")
    return [
      "low",
      "Check array shape",
      "Verify the returned keys against the serializer or runtime filters. Optional and generated fields may be valid.",
    ];
  if (
    [
      "return.missing",
      "return.type",
      "argument.type",
      "property.type",
      "assign.propertyType",
      "function.resultUnused",
      "offsetAccess.notFound",
    ].includes(id)
  )
    return [
      "medium",
      "Incompatible value or missing result",
      "Verify the runtime value and declared contract on this path. Add a regression test.",
    ];
  if (
    [
      "function.notFound",
      "class.notFound",
      "classConstant.classNotFound",
      "staticMethod.classNotFound",
    ].includes(id) &&
    !/^(?:Function (?:curl_|mb_|image|openssl_|redis)|.*(?:Redis|ZipArchive|IntlDateFormatter))/.test(
      message,
    )
  )
    return [
      "low",
      "Unresolved dependency",
      "Confirm the symbol is available from the runtime, installed extensions or autoloader.",
    ];
  return null;
}
// Exact paths take precedence, including case-sensitive directories on Windows.
// Accept Windows casing differences only when the mapping is unambiguous.
function phpFileLookup(dir, files) {
  const exact = new Map(),
    folded = new Map();
  for (const item of files) {
    const file = path.resolve(dir, item.f);
    exact.set(file, item);
    if (process.platform === "win32") {
      const key = file.toLowerCase();
      folded.set(key, folded.has(key) ? undefined : item);
    }
  }
  return (file) => exact.get(file) ?? folded.get(file.toLowerCase());
}
function parsePHPReport(text) {
  const start = text.search(/^\{"totals":/m);
  if (start < 0)
    throw Error(
      "PHPStan did not return a complete JSON report. Check PHP and the analyzer installation.",
    );
  const result = JSON.parse(text.slice(start));
  const record = (x) =>
    x !== null && typeof x === "object" && !Array.isArray(x);
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  const invalid = () =>
    Error(
      "Incomplete or inconsistent PHPStan report. No clean result inferred.",
    );
  if (
    !record(result) ||
    !record(result.totals) ||
    !count(result.totals.file_errors) ||
    !count(result.totals.errors) ||
    !Array.isArray(result.errors) ||
    // PHP's empty associative array is encoded as [].
    !(
      record(result.files) ||
      (Array.isArray(result.files) && !result.files.length)
    )
  )
    throw invalid();
  if (result.errors.length || result.totals.errors)
    throw Error(
      "PHPStan reported an analysis failure. No clean result inferred.",
    );
  let messages = 0;
  for (const data of Object.values(result.files)) {
    if (
      !record(data) ||
      !Array.isArray(data.messages) ||
      data.errors !== data.messages.length
    )
      throw invalid();
    for (const m of data.messages) {
      if (
        !record(m) ||
        typeof m.message !== "string" ||
        !m.message.trim() ||
        !(m.line === null || count(m.line)) ||
        (m.identifier != null && typeof m.identifier !== "string")
      )
        throw invalid();
    }
    messages += data.messages.length;
  }
  if (messages !== result.totals.file_errors) throw invalid();
  return result;
}
export function phpReport(text, dir, files, scope) {
  return formatPHPReport(parsePHPReport(text), dir, files, scope);
}
function formatPHPReport(result, dir, files, scope, invalid) {
  const lookup = phpFileLookup(dir, files);
  const findings = [];
  let suppressed = 0;
  const disabled = {};
  for (const [file, data] of Object.entries(result.files)) {
    const item = lookup(path.resolve(file));
    if (!item)
      throw Error("PHPStan reported a file outside the selected inventory.");
    if (
      invalid &&
      data.messages.some((m) => syntaxError(m.identifier, m.message))
    )
      invalid.add(item.f);
    if (scope !== "all" && item.section !== scope) continue;
    for (const m of data.messages) {
      const id = m.identifier || "parse",
        rule = phpRule(id, item.f, m.message);
      if (!rule) {
        suppressed++;
        disabled[id] = (disabled[id] || 0) + 1;
        continue;
      }
      const [level, title, next] = rule;
      const detail = m.message
        .replace(/'[^'\r\n]{18,}'/g, "'[literal]'")
        .replace(/"[^"\r\n]{18,}"/g, '"[literal]"')
        .slice(0, 360);
      findings.push({
        file: item.f,
        section: item.section,
        line: m.line || 0,
        level,
        title,
        detail,
        rule: "PHPStan · " + id,
        next,
        confidence: /parse/i.test(title) ? "Parser" : "Static analysis",
      });
    }
  }
  const methods = new Map();
  let unsupported = 0;
  for (const item of files) {
    if (scope !== "all" && item.section !== scope) continue;
    const body = fs.readFileSync(path.join(dir, item.f), "utf8");
    if (!/is_(?:numeric|string|int|array|null)\s*\(/.test(body)) continue;
    let groups;
    try {
      groups = shadowed(body);
    } catch {
      unsupported++;
      continue;
    }
    for (const g of groups) {
      const blocked = findings.filter(
        (f) =>
          f.file === item.f &&
          g.ranges.some(([a, b]) => f.line >= a && f.line <= b),
      );
      for (const f of blocked)
        if (f.level !== "critical") findings.splice(findings.indexOf(f), 1);
      findings.push({
        file: item.f,
        line: g.line,
        section: item.section,
        level: "high",
        title: "Earlier branch captures later cases",
        confidence: "Control flow",
        rule: "PHP · branch order",
        detail:
          g.name +
          " already matched at line " +
          g.line +
          ". The same guard can never succeed in the later branches at lines " +
          g.ranges.map(([n]) => n).join(", ") +
          ".",
        next:
          "Handle specific cases before the general case and test each route." +
          (blocked.length
            ? " Also review the previously unreachable calls. " +
              blocked.map((x) => "Line " + x.line + " — " + x.detail).join(" ")
            : ""),
      });
    }
  }
  for (const f of [...findings]) {
    if (f.title !== "Invalid method or constant access") continue;
    const label = f.detail.match(/method ([\w\\]+::\w+)\(/)?.[1];
    if (!label) continue;
    f.title = "Missing method · " + label.split("\\").pop();
    if (methods.has(label)) {
      const prior = methods.get(label);
      prior.detail += " Also called at " + f.file + ":" + f.line + ".";
      findings.splice(findings.indexOf(f), 1);
    } else methods.set(label, f);
  }
  const checked = files.filter(
    (x) => scope === "all" || x.section === scope,
  ).length;
  return {
    checked,
    disabled,
    summary:
      "PHPStan level 6 analyzed " +
      files.length +
      " PHP files together. " +
      checked +
      " in scope. " +
      (unsupported
        ? unsupported + " files skipped by the extra branch-order check. "
        : "") +
      suppressed +
      " other diagnostics outside selected correctness rules. Includes and dynamic variables can affect results.",
    findings,
  };
}
export async function analyzePHP({ dir, files }, scope, notify, signal) {
  const targets = files.filter((x) => /\.php$/i.test(x.f));
  if (!targets.some((x) => scope === "all" || x.section === scope))
    return {
      checked: 0,
      summary: "No PHP files in this section.",
      findings: [],
    };
  if (!fs.existsSync(tool))
    throw Error(
      "PHP analysis requires composer install --no-plugins --no-scripts in AgentDesk.",
    );
  const wordpress = targets.some((x) =>
    /(?:^|\/)(?:wordpress-plugin|wp-content\/plugins)\//i.test(x.f),
  );
  const stubs = path.join(
    import.meta.dirname,
    "vendor/php-stubs/wordpress-stubs/wordpress-stubs.php",
  );
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "AgentDesk-"));
  const config = path.join(work, "review.neon");
  try {
    const quote = (f) =>
      JSON.stringify(f.split(path.sep).join("/").replaceAll("%", "%%"));
    fs.writeFileSync(
      config,
      [
        "parameters:",
        "    level: 6",
        ...(wordpress ? ["    scanFiles:", "        - " + quote(stubs)] : []),
        "    parallel:",
        "        maximumNumberOfProcesses: 3",
        "        jobSize: 12",
        "        processTimeout: 300.0",
        "    tmpDir: " + quote(path.join(work, "cache")),
        "    paths:",
        ...targets.map((x) => "        - " + quote(path.join(dir, x.f))),
      ].join("\n"),
    );
    const output = await new Promise((resolve, reject) => {
      const child = spawn(
        cli,
        [
          tool,
          "analyse",
          "-c",
          config,
          "--memory-limit=1536M",
          "--error-format=json",
          "--no-ansi",
        ],
        {
          cwd: import.meta.dirname,
          windowsHide: true,
          signal,
          timeout: 900000,
        },
      );
      let text = "";
      child.stdout.setEncoding("utf8");
      notify(0, targets.length, "PHPStan");
      child.stdout.on("data", (part) => {
        text += part;
        if (text.length > 50e6) child.kill();
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (part) => {
        for (const m of part.matchAll(/(\d+)\s*\/\s*(\d+)/g))
          if (+m[2] === targets.length) notify(+m[1], +m[2], "PHPStan");
      });
      child.once("error", reject);
      child.once("close", (code) =>
        [0, 1].includes(code)
          ? resolve(text)
          : reject(
              Error(
                "PHPStan stopped without a complete report. Check resource limits and PHP configuration.",
              ),
            ),
      );
    });
    const parsed = parsePHPReport(output);
    const invalid = new Set();
    const report = formatPHPReport(parsed, dir, targets, scope, invalid);
    if (wordpress) {
      report.wordpress = true;
      report.summary += " WordPress definitions loaded for plugin code.";
    }
    if (invalid.size) {
      const remaining = targets.filter((item) => !invalid.has(item.f));
      const rest = await analyzePHP(
        { dir, files: remaining },
        scope,
        notify,
        signal,
      );
      const syntax = report.findings.filter((f) => invalid.has(f.file));
      return {
        checked: report.checked,
        wordpress,
        disabled: rest.disabled,
        summary:
          invalid.size +
          " PHP files failed parsing. Rechecked remaining files separately. " +
          rest.summary,
        findings: [...syntax, ...rest.findings],
      };
    }
    return report;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
