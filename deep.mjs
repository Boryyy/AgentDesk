import { inventory, js } from "./catalog.mjs";
import { audit } from "./evidence.mjs";
import { workerData, parentPort } from "node:worker_threads";
import { analyzePHP } from "./deep-php.mjs";
import { analyzeJS } from "./deep-js.mjs";
const { project, scope, id } = workerData;
const ctrl = new AbortController();
parentPort.on("message", () => ctrl.abort());
let last = 0;
function notify(done, total, phase) {
  if (done === total || Date.now() - last >= 500) {
    parentPort.postMessage({ progress: { done, total, phase } });
    last = Date.now();
  }
}
try {
  const inv = inventory(project, true);
  const start = performance.now();
  const result =
    id === "bugs"
      ? await analyzePHP(inv, scope, notify, ctrl.signal)
      : analyzeJS(inv, scope, notify);
  const levels = ["critical", "high", "medium", "low", "info"];
  result.findings.sort(
    (a, b) => levels.indexOf(a.level) - levels.indexOf(b.level),
  );
  if (result.findings.length > 500) {
    result.summary +=
      " Showing the 500 highest priorities of " +
      result.findings.length +
      " findings.";
    result.findings.length = 500;
  }
  const { linted, unparsed, disabled, extraRules, wordpress, ...output } =
    result;
  const items = inv.files.filter(
    (x) =>
      (scope === "all" || x.section === scope) &&
      (id === "bugs"
        ? /\.php$/i.test(x.f)
        : js.test(x.f) && !/\.d\.[cm]?ts$/i.test(x.f)),
  );
  const evidence = audit({
    engine:
      id === "bugs"
        ? "PHPStan · level 6" + (wordpress ? " + WordPress" : "")
        : "TypeScript + ESLint",
    kind: "compiler",
    items,
    inventorySize: inv.files.length,
    scanMs: performance.now() - start,
    extras: { linted: linted?.length, extraRules, disabled },
  });
  if (linted) {
    evidence.manifest.linted = linted;
    evidence.manifest.unparsed = unparsed;
  }
  parentPort.postMessage({ ...output, ...evidence });
} finally {
  parentPort.close();
}
