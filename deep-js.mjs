import ts from "typescript";
import { Linter } from "eslint";
const extraRules = [
  "no-async-promise-executor",
  "no-unsafe-finally",
  "no-dupe-else-if",
  "no-unreachable-loop",
  "no-loss-of-precision",
  "no-unsafe-optional-chaining",
  "no-constant-binary-expression",
  "no-func-assign",
  "no-class-assign",
  "no-self-assign",
  "no-setter-return",
  "no-obj-calls",
  "getter-return",
  "valid-typeof",
  "use-isnan",
  "no-unsafe-negation",
];
const rules = Object.fromEntries(extraRules.map((r) => [r, "error"]));
import path from "node:path";
import { js } from "./catalog.mjs";

const actionable = new Map([
  [2448, ["high", "Variable read before declaration"]],

  [2588, ["high", "Assignment to a constant"]],
  [2632, ["high", "Assignment to an import"]],
  [2872, ["medium", "Condition always true"]],
  [2873, ["medium", "Condition always false"]],
  [2869, ["medium", "Fallback cannot run"]],
  [2367, ["medium", "Comparison cannot match"]],
  [2839, ["medium", "Object identity comparison"]],
  [2349, ["medium", "Value may not be callable"]],
  [2554, ["medium", "Incorrect argument count"]],

  [1308, ["high", "Invalid use of await"]],
  [1117, ["low", "Duplicate object property"]],
]);
export function analyzeJS({ dir, files }, scope, notify) {
  const candidates = files.filter(
    (x) => js.test(x.f) && !/\.d\.[cm]?ts$/i.test(x.f),
  );
  const selected = candidates.filter(
    (x) => scope === "all" || x.section === scope,
  );
  if (!selected.length)
    return {
      checked: 0,
      linted: [],
      unparsed: [],
      disabled: {},
      extraRules,
      findings: [],
      summary: "No JS/TS sources in this section.",
    };
  const opts = {
    noEmit: true,
    allowJs: true,
    checkJs: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
    strictNullChecks: true,
    moduleDetection: ts.ModuleDetectionKind.Force,
  };
  const host = ts.createCompilerHost(opts);
  const key = (f) => host.getCanonicalFileName(path.resolve(f));
  const indexed = new Map(
    files
      .filter((x) => js.test(x.f))
      .map((x) => [key(path.resolve(dir, x.f)), x]),
  );
  const lib = key(path.dirname(ts.getDefaultLibFilePath(opts)));
  const allowed = (f) =>
    indexed.has(key(f)) ||
    (key(path.dirname(f)) === lib && /^lib[.].*[.]ts$/i.test(path.basename(f)));
  for (const k of ["fileExists", "readFile"]) {
    const original = host[k];
    host[k] = (f) =>
      allowed(f) ? original(f) : k === "fileExists" ? false : undefined;
  }
  const program = ts.createProgram(
    [...indexed.values()].map((x) => path.resolve(dir, x.f)),
    opts,
    host,
  );
  const linter = new Linter(),
    linted = [],
    unparsed = [],
    disabled = {};
  const findings = [],
    groups = new Map();
  let checked = 0,
    other = 0;
  for (const item of selected) {
    const src = program.getSourceFile(path.join(dir, item.f));
    if (!src) throw Error("Could not parse indexed source " + item.f);
    const syntax = program.getSyntacticDiagnostics(src);
    if (!syntax.length && /\.[cm]?jsx?$/i.test(item.f)) {
      const config = {
        languageOptions: {
          ecmaVersion: "latest",
          sourceType: item.f.endsWith(".cjs") ? "commonjs" : "module",
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules,
      };
      const messages = linter.verify(src.text, config, {
        filename: "source.js",
        allowInlineConfig: false,
      });
      if (messages.some((m) => m.fatal || !m.ruleId)) unparsed.push(item.f);
      else {
        linted.push(item.f);
        for (const msg of messages)
          findings.push({
            file: item.f,
            section: item.section,
            line: msg.line,
            column: msg.column,
            level: "medium",
            title: "JavaScript · " + msg.ruleId,
            detail: msg.message,
            rule: "ESLint · " + msg.ruleId,
            confidence: "Static analysis",
            next: "Review this expression and cover the branch with a focused test before changing behavior.",
          });
      }
    }
    for (const d of syntax.length
      ? syntax
      : program.getSemanticDiagnostics(src)) {
      const rule = syntax.length
        ? ["high", "JavaScript / TypeScript syntax error"]
        : actionable.get(d.code);
      if (!rule) {
        other++;
        disabled["TS" + d.code] = (disabled["TS" + d.code] || 0) + 1;
        continue;
      }
      const [level, title] = rule;
      const message = ts
        .flattenDiagnosticMessageText(d.messageText, " ")
        .slice(0, 320);
      const pos = src.getLineAndCharacterOfPosition(d.start || 0);
      if (d.code === 2448) {
        const key = [
          item.f,
          message,
          d.relatedInformation?.[0]?.start ?? pos.line,
        ].join("|");
        const prior = groups.get(key);
        if (prior) {
          prior.detail += " Also referenced at line " + (pos.line + 1) + ".";
          continue;
        }
        groups.set(key, {});
        const issue = {
          file: item.f,
          section: item.section,
          line: pos.line + 1,
          column: pos.character + 1,
          level,
          title,
          detail: message,
          rule: "TS2448",
          confidence: "Static analysis",
          next: "A read during initialization throws ReferenceError. Defer the read until initialization finishes and test the caller.",
        };
        groups.set(key, issue);
        findings.push(issue);
        continue;
      }
      findings.push({
        file: item.f,
        section: item.section,
        line: pos.line + 1,
        column: pos.character + 1,
        level,
        title,
        detail: message,
        rule: "TS" + d.code,
        confidence: syntax.length ? "Parser" : "Static analysis",
        next: "Check this path with its actual runtime inputs. Confirm framework globals and type declarations before changing it.",
      });
    }
    checked++;
    notify(checked, selected.length, "TypeScript");
  }
  return {
    checked,
    linted,
    unparsed,
    disabled,
    extraRules,
    findings,
    summary:
      checked +
      " JS/TS sources analyzed with the TypeScript compiler. " +
      other +
      " other diagnostics outside the selected correctness rules. Project plugins and runtime globals are not loaded. ESLint ran " +
      extraRules.length +
      " additional rules on " +
      linted.length +
      " JS files." +
      (unparsed.length
        ? " ESLint skipped " +
          unparsed.length +
          " files that could not be parsed."
        : ""),
  };
}
