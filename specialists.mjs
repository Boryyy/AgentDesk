import { createHash } from "node:crypto";
import semver from "semver";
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
// null represents a dynamic JSX value. Missing attributes are undefined.
function jsxValue(initializer) {
  if (!initializer) return "true";
  const value = ts.isJsxExpression(initializer)
    ? initializer.expression
    : initializer;
  if (!value) return null;
  if (ts.isStringLiteralLike(value) || ts.isNumericLiteral(value))
    return value.text;
  if (value.kind === ts.SyntaxKind.TrueKeyword) return "true";
  if (value.kind === ts.SyntaxKind.FalseKeyword) return "false";
  if (value.kind === ts.SyntaxKind.NullKeyword) return "";
  if (ts.isPrefixUnaryExpression(value) && ts.isNumericLiteral(value.operand))
    return value.getText();
  return null;
}
function missingDimension(value) {
  return value !== null && (!/^[0-9]+$/.test(value) || Number(value) <= 0);
}

function checkPackages(text, issue) {
  try {
    JSON.parse(text);
  } catch {
    issue(1, "Invalid package manifest", "Check the JSON syntax.", "error");
    return;
  }
  // Preserve duplicate keys and declaration locations after strict syntax validation.
  const tree = ts.parseJsonText("package.json", text);
  const root = tree.statements[0]?.expression;
  if (!root || !ts.isObjectLiteralExpression(root)) return;
  const line = (node) =>
    tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
  const sections = new Map();
  for (const group of root.properties) {
    const field = group.name.text;
    if (
      ![
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "peerDependencies",
      ].includes(field)
    )
      continue;
    if (sections.has(field))
      issue(
        line(group),
        "Repeated dependency section",
        field + " is declared more than once.",
      );
    else sections.set(field, new Set());
    if (!ts.isObjectLiteralExpression(group.initializer)) continue;
    const seen = sections.get(field);
    for (const entry of group.initializer.properties) {
      const name = entry.name.text;
      if (seen.has(name))
        issue(
          line(entry),
          "Repeated dependency",
          name + " is repeated in " + field + ".",
        );
      else if (
        (field === "dependencies" &&
          sections.get("devDependencies")?.has(name)) ||
        (field === "devDependencies" && sections.get("dependencies")?.has(name))
      )
        issue(
          line(entry),
          "Repeated dependency",
          name + " is in both dependencies and devDependencies.",
        );
      seen.add(name);
      if (!ts.isStringLiteral(entry.initializer)) continue;
      const value = entry.initializer.text.trim();
      if (value === "latest" || semver.validRange(value) === "*")
        issue(
          line(entry),
          "Unbounded dependency",
          name +
            " in " +
            field +
            " has no version range. Confirm the lockfile pins the intended version.",
        );
    }
  }
}

function moduleSpecifier(node) {
  let literal;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
    literal = node.moduleSpecifier;
  else if (ts.isCallExpression(node)) {
    if (node.expression.kind !== ts.SyntaxKind.ImportKeyword) {
      if (
        !ts.isIdentifier(node.expression) ||
        node.expression.text !== "require" ||
        node.arguments.length !== 1
      )
        return;
      for (let scope = node; scope; scope = scope.parent)
        if (scope.locals?.has("require")) return;
    }
    literal = node.arguments[0];
  }
  if (literal && ts.isStringLiteralLike(literal)) return literal.text;
}
const substitutes = new Map([
  [".js", [".ts", ".tsx"]],
  [".jsx", [".tsx", ".ts"]],
  [".mjs", [".mts"]],
  [".cjs", [".cts"]],
]);
function targetExists(target, files) {
  if (files.has(target)) return true;
  const ext = path.posix.extname(target);
  return substitutes
    .get(ext)
    ?.some((suffix) => files.has(target.slice(0, -ext.length) + suffix));
}

function conflicts(text, issue) {
  const openings = [];
  for (const [i, line] of text.split("\n").entries()) {
    if (/^<<<<<<< .+/.test(line)) openings.push(i + 1);
    else if (/^>>>>>>> /.test(line) && openings.length)
      issue(
        openings.pop(),
        "Conflict markers",
        "Resolve merge markers before shipping.",
        "error",
      );
  }
}

function directives(tree) {
  const entries = (tree.commentDirectives || [])
    .filter((x) => x.type === ts.CommentDirectiveType.Ignore)
    .map((x) => ({ kind: "ignore", pos: x.range.pos }));
  for (const pragma of [tree.pragmas.get("ts-nocheck")].flat())
    if (pragma) entries.push({ kind: "nocheck", pos: pragma.range.pos });
  return entries.sort((a, b) => a.pos - b.pos);
}

function slots(s) {
  return (s.match(/\{\{[a-z][\w.]*\}\}|\$?\{[a-z][\w.]*\}/gi) || [])
    .sort()
    .join(",");
}

function recordTranslation(node, file, groups, issue, loc) {
  if (
    !(ts.isStringLiteral(node.name) || ts.isIdentifier(node.name)) ||
    !ts.isStringLiteralLike(node.initializer)
  )
    return;
  const key = node.name.text;
  const text = node.initializer.text;
  const line = loc(node);
  if (!text.trim()) {
    if (key.trim())
      issue(
        line,
        "Empty translation",
        "Confirm this language entry should be blank.",
      );
    return;
  }
  const mismatch = () =>
    issue(
      line,
      "Check translation variables",
      "Named placeholders differ between source and translation.",
      "warning",
    );
  const value = slots(text);
  // Source phrases are their own reference. A message ID carries no such information.
  if (/\s/.test(key) || slots(key)) {
    if (slots(key) !== value) mismatch();
    return;
  }
  const parts = [key];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent))
      parts.unshift(parent.name.text || "");
  }
  const locale = /^[a-z]{2}(?:[-_][a-z]{2})?$/i;
  let language;
  const index = parts.findIndex(
    (part, i) => i < parts.length - 1 && locale.test(part),
  );
  if (index >= 0) language = parts.splice(index, 1)[0];
  else {
    file = file.replace(
      /(^|[\/._-])([a-z]{2}(?:[-_][a-z]{2})?)(?=\/|\.[cm]?[jt]sx?$)/i,
      (_, sep, id) => {
        language = id;
        return sep + "<locale>";
      },
    );
  }
  if (!language) return;
  const identity = JSON.stringify([file, ...parts]);
  if (!groups.has(identity)) groups.set(identity, new Map());
  groups.get(identity).set(language.toLowerCase(), { value, mismatch });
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
  const translations = new Map();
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
    const markupCheck = (tag, attrs, line, inForm, spread) => {
      if (spread) return;
      if (
        id === "access" &&
        tag === "img" &&
        !attrs.has("alt") &&
        attrs.get("aria-hidden")?.toLowerCase() !== "true" &&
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
        (missingDimension(attrs.get("width")) ||
          missingDimension(attrs.get("height")))
      )
        issue(
          line,
          "Check reserved image space",
          "Provide width and height, or verify that CSS reserves the correct aspect ratio.",
        );
      if (
        id === "forms" &&
        tag === "button" &&
        inForm &&
        attrs.get("type") !== null &&
        !/^(?:submit|reset|button)$/i.test(attrs.get("type"))
      )
        issue(
          line,
          "Implicit submit button",
          "Specify submit or button explicitly to document the intended form action.",
        );
    };
    if (/\.html$/i.test(f) && id !== "release") {
      const root = parse(text, { sourceCodeLocationInfo: true });
      const head = root.childNodes
        .find((n) => n.tagName === "html")
        ?.childNodes.find((n) => n.tagName === "head");
      let title,
        description = false,
        viewport,
        document = root.childNodes.some((n) => n.nodeName === "#documentType");
      function visit(n, inForm = false) {
        const tag = n.tagName,
          attrs = new Map((n.attrs || []).map((a) => [a.name, a.value]));
        if (n.sourceCodeLocation && tag) {
          const line = n.sourceCodeLocation.startLine;
          if (tag === "html" || tag === "head" || tag === "body")
            document = true;
          const inHead =
            n.parentNode === head &&
            n.namespaceURI === "http://www.w3.org/1999/xhtml";
          if (inHead && tag === "title" && title === undefined)
            title = n.childNodes.some((x) => x.value?.trim());
          if (
            inHead &&
            tag === "meta" &&
            attrs.get("name")?.toLowerCase() === "description" &&
            attrs.get("content")?.trim()
          )
            description = true;
          if (
            inHead &&
            tag === "meta" &&
            attrs.get("name")?.toLowerCase() === "viewport"
          )
            viewport = attrs.get("content");
          markupCheck(tag, attrs, line, inForm, false);
        }
        if (n.content) visit(n.content, inForm);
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
        const containers = new Map();
        sheet.walkDecls((node) => {
          const parent = node.parent;
          if (!containers.has(parent)) containers.set(parent, new Set());
          const declarations = containers.get(parent);
          const key = JSON.stringify([node.prop, node.value, !!node.important]);
          if (declarations.has(key)) {
            const context = [key];
            for (let n = parent; n; n = n.parent)
              context.push([n.selector, n.name, n.params]);
            // Preserve identity across line movement without copying CSS values into reports.
            const identity = createHash("sha256")
              .update(JSON.stringify(context))
              .digest("hex")
              .slice(0, 16);
            issue(
              node.source.start.line,
              "Repeated declaration",
              "The same " +
                node.prop +
                " declaration appears twice. Confirm cascade order. Reference " +
                identity +
                ".",
            );
          }
          declarations.add(key);
        });
      } catch (e) {
        if (e.name !== "CssSyntaxError") throw e;
        issue(e.line, "Stylesheet syntax", e.reason, "error");
      }
    } else if (id === "packages") {
      checkPackages(text, issue);
    } else if (id === "schema") {
      const starts = ts.computeLineStarts(text);
      const lineAt = (i) => ts.computeLineOfPosition(starts, i) + 1;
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
    } else if (id === "release" && !js.test(f)) {
      conflicts(text, issue);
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
      if (id === "release") conflicts(text, issue);
      if (id === "imports") ts.bindSourceFile(tree, {});
      if (id === "types")
        for (const directive of directives(tree))
          issue(
            tree.getLineAndCharacterOfPosition(directive.pos).line + 1,
            "Type checking suppressed",
            "Check whether a narrower type or an explained @ts-expect-error can replace @ts-" +
              directive.kind +
              ".",
          );
      const routes = new Map();
      const loc = (node) =>
        tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      function visit(node, inForm = false) {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const tag = node.tagName.getText(tree);
          const attrs = new Map(
            node.attributes.properties
              .filter(ts.isJsxAttribute)
              .map((a) => [a.name.getText(tree), jsxValue(a.initializer)]),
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
        if (id === "release" && ts.isDebuggerStatement(node))
          issue(
            loc(node),
            "Debugger left in source",
            "Confirm this debugging statement should ship.",
            "warning",
          );
        if (id === "imports") {
          const name = moduleSpecifier(node);
          if (name?.startsWith(".") && js.test(name)) {
            const target = path.posix.join(path.posix.dirname(f), name);
            if (!target.startsWith("../") && !targetExists(target, fileSet))
              issue(
                loc(node),
                "Check module target",
                "Relative target " +
                  target +
                  " missing from the inventory. Verify generated paths, casing and build aliases.",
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
        if (id === "language" && ts.isPropertyAssignment(node))
          recordTranslation(node, f, translations, issue, loc);
        const form =
          inForm ||
          (ts.isJsxElement(node) &&
            node.openingElement.tagName.getText(tree) === "form");
        ts.forEachChild(node, (c) => visit(c, form));
      }
      if (id !== "types") visit(tree);
    }
    completed({ f, size });
    checked++;
    progress(checked, targets.length);
  }
  for (const group of translations.values()) {
    const reference =
      group.get("en") ||
      [...group].find(([locale]) => /^en[-_]/.test(locale))?.[1];
    if (reference)
      for (const entry of group.values())
        if (entry.value !== reference.value) entry.mismatch();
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
