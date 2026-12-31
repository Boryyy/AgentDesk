import { parse } from "parse5";
import postcss from "postcss";
import ts from "typescript";
import path from "node:path";
import { js, testFile } from "./catalog.mjs";

const markup = /\.(?:[jt]sx|html)$/i;
const source = /\.(?:[cm]?[jt]sx?|css|php|sql|vue|html|svelte|md)$/i;
const rules = {
  access: [
    markup,
    "HTML and JSX files checked for missing image alternatives and document language.",
  ],
  seo: [
    /\.html$/i,
    "HTML files checked for missing titles and descriptions before runtime changes.",
  ],
  mobile: [
    /\.html$/i,
    "HTML files checked for viewport configuration and zoom restrictions.",
  ],
  styles: [
    /\.css$/i,
    "stylesheets parsed for syntax issues and identical declarations.",
  ],
  reliability: [
    js,
    "JS/TS files checked for empty catch blocks without comments.",
  ],
  complexity: [
    js,
    "JS/TS files checked for function bodies spanning more than 160 lines.",
  ],
  imports: [
    js,
    "JS/TS files checked for missing relative JS/TS import targets in the source inventory.",
  ],
  api: [
    js,
    "JS/TS files checked for repeated literal Express routes on the same router in one block.",
  ],
  language: [
    /(?:i18n|locale|localiz|translation|lang\b|admin-nb).*?\.[cm]?[jt]sx?$/i,
    "language files checked for empty translations and mismatched named placeholders.",
  ],
  schema: [
    /\.sql$/i,
    "SQL files checked for simple CREATE TABLE statements without inline primary keys and repeated index definitions. No database accessed.",
  ],
  packages: [
    /(^|\/)package\.json$/,
    "package manifests checked for invalid JSON, overlapping dependencies and unbounded versions.",
  ],
  release: [
    source,
    "source files checked for unresolved merge markers and debugger statements.",
  ],
  docs: [
    /\.md$/i,
    "Markdown files checked for missing relative document and image targets in the source inventory.",
  ],
  media: [
    markup,
    "HTML and JSX files checked for images missing intrinsic dimensions. CSS may already reserve space.",
  ],
  forms: [
    markup,
    "HTML and JSX files checked for buttons with implicit submit behavior inside forms.",
  ],
  types: [
    /\.[cm]?tsx?$/i,
    "TypeScript files checked for @ts-ignore and @ts-nocheck directives.",
  ],
};
export const special = (id) => Object.hasOwn(rules, id);
export function matchesRole(id, f) {
  const pattern = rules[id]?.[0];
  return !!pattern && pattern.test(f) && (id === "release" || !testFile(f));
}
export function specialist({
  id,
  selected,
  files,
  read,
  report,
  progress,
  completed = () => {},
}) {
  const [, label] = rules[id];
  const fileSet = new Set(files.map((x) => x.f));
  const targets = selected.filter(({ f }) => matchesRole(id, f));
  let checked = 0,
    skipped = 0;
  for (const { f, size } of targets) {
    if (size > 2e6) {
      skipped++;
      continue;
    }
    const text = read(f);
    const issue = (line, title, detail, level = "info", column = 0) =>
      report(f, line, level, title, detail, column);
    const lineAt = (i) => text.slice(0, i).split("\n").length;
    const markupCheck = (tag, attrs, line, inForm, spread) => {
      if (spread) return;
      if (
        id === "access" &&
        tag === "img" &&
        !attrs.has("alt") &&
        !attrs.has("aria-hidden") &&
        attrs.get("role") !== "presentation"
      )
        issue(
          line,
          "Image without alt text",
          "Add a useful description or an empty alt attribute for a decorative image.",
          "warning",
        );
      if (id === "access" && tag === "html" && !attrs.get("lang"))
        issue(
          line,
          "Document language missing",
          "Set the language on the root html element.",
        );
      if (
        id === "media" &&
        tag === "img" &&
        (!attrs.has("width") || !attrs.has("height"))
      )
        issue(
          line,
          "Check reserved image space",
          "Provide width and height, or verify that CSS reserves the correct aspect ratio.",
        );
      if (id === "forms" && tag === "button" && inForm && !attrs.has("type"))
        issue(
          line,
          "Implicit submit button",
          "Specify submit or button explicitly to document the intended form action.",
        );
    };
    if (/\.html$/i.test(f) && id !== "release") {
      const root = parse(text, { sourceCodeLocationInfo: true });
      let title = false,
        description = false,
        viewport,
        document = false;
      function visit(n, inForm = false) {
        const tag = n.tagName,
          attrs = new Map((n.attrs || []).map((a) => [a.name, a.value]));
        if (n.sourceCodeLocation && tag) {
          const line = n.sourceCodeLocation.startLine;
          if (tag === "html" || tag === "head") document = true;
          if (tag === "title" && n.childNodes?.some((x) => x.value?.trim()))
            title = true;
          if (
            tag === "meta" &&
            attrs.get("name")?.toLowerCase() === "description" &&
            attrs.get("content")?.trim()
          )
            description = true;
          if (tag === "meta" && attrs.get("name")?.toLowerCase() === "viewport")
            viewport = attrs.get("content");
          markupCheck(tag, attrs, line, inForm, false);
        }
        for (const c of n.childNodes || []) visit(c, inForm || tag === "form");
      }
      visit(root);
      if (document && id === "seo") {
        if (!title)
          issue(
            1,
            "Missing page title",
            "Confirm the rendered page supplies a descriptive title.",
          );
        if (!description)
          issue(
            1,
            "Missing description",
            "If this page is public, verify the rendered meta description.",
          );
      }
      if (document && id === "mobile") {
        if (!/width\s*=\s*device-width/i.test(viewport || ""))
          issue(
            1,
            "Check viewport width",
            "Review mobile scaling and width=device-width.",
          );
        if (
          /user-scalable\s*=\s*(no|0)\b|maximum-scale\s*=\s*1(?:\.0*)?(?=\s*(?:,|$))/i.test(
            viewport || "",
          )
        )
          issue(
            1,
            "Zoom restriction",
            "Allow users to zoom on small screens.",
            "warning",
          );
      }
    } else if (id === "styles") {
      try {
        const sheet = postcss.parse(text, { from: undefined });
        sheet.walkRules((rule) => {
          const declarations = new Set();
          for (const node of rule.nodes) {
            if (node.type !== "decl") continue;
            const key = JSON.stringify([
              node.prop,
              node.value,
              !!node.important,
            ]);
            if (declarations.has(key))
              issue(
                node.source.start.line,
                "Repeated declaration",
                "The same CSS property and value appear twice in this rule. Confirm cascade order.",
              );
            declarations.add(key);
          }
        });
      } catch (e) {
        if (e.name !== "CssSyntaxError") throw e;
        issue(e.line, "Stylesheet syntax", e.reason, "error");
      }
    } else if (id === "packages") {
      let pkg;
      try {
        pkg = JSON.parse(text);
      } catch {
        issue(1, "Invalid package manifest", "Check the JSON syntax.", "error");
      }
      if (pkg && typeof pkg === "object") {
        for (const name of Object.keys(pkg.dependencies || {})) {
          if (Object.hasOwn(pkg.devDependencies || {}, name))
            issue(
              1,
              "Repeated dependency",
              name + " is in both dependencies and devDependencies.",
            );
        }
        for (const [name, v] of Object.entries({
          ...pkg.devDependencies,
          ...pkg.dependencies,
        })) {
          if (["*", "latest", ""].includes(v))
            issue(
              1,
              "Unbounded dependency",
              name +
                " has no version range. Confirm the lockfile pins the intended version.",
            );
        }
      }
    } else if (id === "schema") {
      const sql = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, (s) =>
        s.replace(/[^\n]/g, " "),
      );
      for (const m of sql.matchAll(
        /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)\s*\(([^;]*?)\)\s*;/gi,
      )) {
        if (!/\bprimary\s+key\b/i.test(m[2]))
          issue(
            lineAt(m.index),
            "Check row identity",
            m[1] +
              " has no inline primary key. Check subsequent migrations or intentional keyless tables.",
          );
      }
      const indexes = new Set();
      for (const m of sql.matchAll(
        /create\s+(unique\s+)?index\s+(?:if\s+not\s+exists\s+)?[\w."]+\s+on\s+([^;]+);/gi,
      )) {
        const signature = Boolean(m[1]) + m[2].trim().replace(/\s+/g, " ");
        if (indexes.has(signature))
          issue(
            lineAt(m.index),
            "Repeated index shape",
            "Compare the table, indexed expressions and predicates before consolidating.",
          );
        indexes.add(signature);
      }
    } else if (id === "release" || id === "types") {
      const lines = text.split("\n");
      for (const [i, str] of lines.entries()) {
        if (
          id === "types" &&
          /^\s*(?:\/\/|\/\*)\s*@ts-(?:ignore|nocheck)\b/.test(str)
        )
          issue(
            i + 1,
            "Type checking suppressed",
            "Check whether a narrower type or an explained @ts-expect-error can replace this directive.",
          );
        if (id === "release") {
          if (
            /^<<<<<<< .+/.test(str) &&
            lines.slice(i + 1, i + 500).some((x) => /^>>>>>>> /.test(x))
          )
            issue(
              i + 1,
              "Conflict markers",
              "Resolve merge markers before shipping.",
              "error",
            );
          if (js.test(f) && /^\s*debugger\s*;?\s*(?:\/\/.*)?$/.test(str))
            issue(
              i + 1,
              "Debugger left in source",
              "Confirm this debugging statement should ship.",
              "warning",
            );
        }
      }
    } else if (id === "docs") {
      let code = false;
      for (const [i, line] of text.split("\n").entries()) {
        if (/^\s*(?:\x60{3}|~~~)/.test(line)) code = !code;
        if (code) continue;
        for (const m of line.matchAll(
          /\]\(([^()\s?#]+?\.(?:md|png|jpg|webp|svg))(?:[?#][^)]*)?\)/gi,
        )) {
          if (/^(?:\/|[a-z]+:)/i.test(m[1])) continue;
          let target;
          try {
            target = path.posix.join(
              path.posix.dirname(f),
              decodeURIComponent(m[1]),
            );
          } catch {
            continue;
          }
          if (!target.startsWith("../") && !fileSet.has(target))
            issue(
              i + 1,
              "Check relative link",
              "Target absent from the indexed files. Check the spelling or whether the target is generated or excluded.",
            );
        }
      }
    } else {
      const tree = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
      const routes = new Map();
      const loc = (node) =>
        tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      function visit(node, inForm = false) {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const tag = node.tagName.getText(tree);
          const attrs = new Map(
            node.attributes.properties
              .filter(ts.isJsxAttribute)
              .map((a) => [a.name.getText(tree), a.initializer?.text ?? true]),
          );
          markupCheck(
            tag,
            attrs,
            loc(node),
            inForm,
            node.attributes.properties.some(ts.isJsxSpreadAttribute),
          );
        }
        if (
          id === "reliability" &&
          ts.isCatchClause(node) &&
          !node.block.statements.length &&
          /^\{\s*\}$/.test(node.block.getText(tree))
        )
          issue(
            loc(node),
            "Silent catch block",
            "Document intentional recovery or surface a useful error without logging sensitive data.",
          );
        if (
          id === "complexity" &&
          ts.isFunctionLike(node) &&
          node.body &&
          ts.isBlock(node.body)
        ) {
          const len =
            tree.getLineAndCharacterOfPosition(node.body.end).line +
            2 -
            loc(node.body);
          if (len > 160)
            issue(
              loc(node),
              "Long function",
              len +
                " lines. Check whether independent responsibilities can be extracted.",
            );
        }
        if (
          id === "imports" &&
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier)
        ) {
          const name = node.moduleSpecifier.text;
          if (name.startsWith(".") && js.test(name)) {
            const target = path.posix.join(path.posix.dirname(f), name);
            const options = [
              target,
              target.replace(/\.js$/, ".ts"),
              target.replace(/\.js$/, ".tsx"),
              target.replace(/\.mjs$/, ".mts"),
              target.replace(/\.cjs$/, ".cts"),
            ];
            if (
              !target.startsWith("../") &&
              !options.some((o) => fileSet.has(o))
            )
              issue(
                loc(node),
                "Check module target",
                "Relative target missing from the inventory. Verify generated paths, casing and build aliases.",
              );
          }
        }
        if (
          id === "api" &&
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.arguments.length >= 2 &&
          ts.isStringLiteral(node.arguments[0])
        ) {
          const fn = node.expression.getText(tree);
          if (
            /^(?:app|router|api|server)\.(?:get|post|patch|put|delete|options|head)$/.test(
              fn,
            ) &&
            ts.isExpressionStatement(node.parent)
          ) {
            const key = JSON.stringify([
              node.parent.parent.pos,
              fn,
              node.arguments[0].text,
            ]);
            if (routes.has(key))
              issue(
                loc(node),
                "Repeated route registration",
                "Same router, method and literal path as line " +
                  routes.get(key) +
                  ". Verify intentional middleware chaining.",
              );
            routes.set(key, loc(node));
          }
        }
        if (
          id === "language" &&
          ts.isPropertyAssignment(node) &&
          ts.isStringLiteral(node.name) &&
          ts.isStringLiteral(node.initializer)
        ) {
          const before = node.name.text,
            after = node.initializer.text;
          const slots = (s) =>
            [...s.matchAll(/\{[a-z][\w.]*\}/gi)]
              .map((m) => m[0])
              .sort()
              .join(",");
          if (before.trim() && !after.trim())
            issue(
              loc(node),
              "Empty translation",
              "Confirm this language entry should be blank.",
            );
          else if (slots(before) !== slots(after))
            issue(
              loc(node),
              "Check translation variables",
              "Named placeholders differ between source and translation.",
              "warning",
            );
        }
        const form =
          inForm ||
          (ts.isJsxElement(node) &&
            node.openingElement.tagName.getText(tree) === "form");
        ts.forEachChild(node, (c) => visit(c, form));
      }
      visit(tree);
    }
    completed({ f, size });
    checked++;
    progress(checked, targets.length);
  }
  return {
    checked,
    summary:
      checked +
      " " +
      label +
      (skipped ? " Skipped " + skipped + " files above 2 MB." : "") +
      (!checked ? " No matching files in this section." : ""),
    targets,
  };
}
