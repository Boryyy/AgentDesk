import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { inventory, readable } from "./catalog.mjs";

function tool(name, description, properties, required = []) {
  return {
    name,
    description,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}
const str = { type: "string" },
  num = { type: "integer", minimum: 1 };
export const tools = [
  tool(
    "list_files",
    "List eligible relative paths, sizes and sections. Optional path substring and 1-based page.",
    { filter: str, page: num },
  ),
  tool(
    "search_source",
    "Find literal text (case insensitive) in eligible files. Optional path substring. Search results are leads. Use read_lines before citing.",
    { text: str, filter: str, page: num },
    ["text"],
  ),
  tool(
    "read_lines",
    "Read a numbered range from an exact listed path. Up to 180 lines per call. Only lines read here can support a finding.",
    { file: str, start: num, end: num },
    ["file"],
  ),
];
const secret =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:password|passwd|api[_-]?key|secret|access[_-]?token|auth[_-]?token|authorization)["']?\s*[:=]\s*["'\x60]?[^\s"'\x60]{6,}|(?:sk-[a-zA-Z0-9_-]{20,}|gh[pousr]_[a-zA-Z0-9]{20,}|AKIA[A-Z0-9]{16})|:\/\/[^\s/:]+:[^\s/]+@/i;
export function snapshot({ project, scope, id }) {
  const { dir, files } = inventory(project);
  const available = new Map(),
    skipped = [];
  let total = 0;
  for (const item of files) {
    const { f, size, section } = item;
    if (scope !== "all" && scope !== section) continue;
    if (!readable(f)) continue;
    if (
      /(?:^|\/)(?:[^/]*(?:credentials?|secrets?|\.env|\.dump|backup|customers?|payments?[-_.]export)[^/]*|[^/]*\.sql\.gz)$/i.test(
        f,
      )
    )
      continue;
    if (
      id === "security" &&
      !/(^|\/)(package\.json|README\.md|CONTRIBUTING\.md)$/i.test(f)
    )
      continue;
    if (id === "schema" && !/\.sql$/i.test(f)) continue;
    if (
      id?.startsWith("flutter") &&
      !/\.dart$|(?:^|\/)(?:pubspec\.yaml|analysis_options\.yaml|AndroidManifest\.xml|Info\.plist|build\.gradle(?:\.kts)?|Podfile)$/i.test(
        f,
      )
    )
      continue;
    const omit = (reason) => skipped.push({ path: f, reason });
    if (size > 2000000) {
      omit("Over 2 MB");
      continue;
    }
    if (total + size > 100000000) {
      omit("Snapshot limit");
      continue;
    }
    const file = path.join(dir, f);
    if (fs.realpathSync.native(file) !== file || !fs.lstatSync(file).isFile()) {
      omit("Path changed");
      continue;
    }
    const data = fs.readFileSync(file);
    if (data.length !== size || data.includes(0)) {
      omit("Changed or binary");
      continue;
    }
    const content = data.toString("utf8");
    if (secret.test(content)) {
      omit("Possible private value");
      continue;
    }
    if (
      /\.sql$/i.test(f) &&
      /\b(?:insert|replace|copy|values)\b/i.test(content)
    ) {
      omit("Possible data rows");
      continue;
    }
    if (!content.trim()) {
      omit("Empty file");
      continue;
    }
    available.set(f, { ...item, content });
    total += size;
  }
  return { available, skipped };
}
export function reader(
  available,
  notify = () => {},
  budget = { calls: 120, chars: 300000 },
) {
  const ranges = new Map(),
    activity = [];
  let chars = 0,
    calls = 0;
  function call(name, args = {}) {
    if (++calls > budget.calls || chars >= budget.chars)
      throw Error("Tool budget reached. Finish with documented limits.");
    const page =
      Number.isSafeInteger(args.page) && args.page > 0 ? args.page : 1;
    const match = String(args.filter || "").toLowerCase();
    let output, action;
    if (name === "read_lines") {
      const file = available.get(args.file);
      if (!file) throw Error("Path unavailable. Use list_files.");
      const lines = file.content.split(/\r?\n/);
      const start = args.start ?? 1,
        end = args.end ?? start + 119;
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 1 ||
        start > lines.length ||
        start > end
      )
        throw Error("Invalid line range.");
      let count = 0,
        source = "";
      for (let n = start; n <= Math.min(end, start + 179, lines.length); n++) {
        const line = lines[n - 1];
        if (source.length + line.length > 18000) break;
        source += n + " | " + line + "\n";
        count++;
      }
      if (!count || !source.replace(/^\d+ \| /gm, "").trim())
        throw Error("No usable text in range.");
      const last = start + count - 1;
      output = { file: file.f, start, end: last, total: lines.length, source };
      if (!ranges.has(file.f)) ranges.set(file.f, []);
      ranges.get(file.f).push([start, last]);
      action = { tool: name, file: file.f, start, end: last };
    } else if (name === "list_files") {
      const list = [...available.values()].filter((x) =>
        x.f.toLowerCase().includes(match),
      );
      output = {
        total: list.length,
        page,
        files: list
          .slice((page - 1) * 120, page * 120)
          .map(({ f, size, section }) => [f, size, section]),
      };
      action = { tool: name, hits: output.files.length };
    } else if (name === "search_source") {
      if (
        typeof args.text !== "string" ||
        !args.text.trim() ||
        args.text.length > 180
      )
        throw Error("Supply a short literal search.");
      const query = args.text.toLowerCase(),
        hits = [];
      let found = 0;
      scan: for (const { f, content } of available.values()) {
        if (
          !f.toLowerCase().includes(match) ||
          !content.toLowerCase().includes(query)
        )
          continue;
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const at = lines[i].toLowerCase().indexOf(query);
          if (at === -1 || ++found <= (page - 1) * 40) continue;
          hits.push([f, i + 1, lines[i].slice(Math.max(0, at - 80), at + 180)]);
          if (hits.length === 40) break scan;
        }
      }
      output = { hits, page };
      action = { tool: name, hits: hits.length };
    } else throw Error("Unknown tool.");
    const text = JSON.stringify(output);
    chars += text.length;
    activity.push({ ...action, time: new Date().toISOString() });
    notify({
      done: ranges.size,
      total: available.size,
      phase: name,
      calls: activity.length,
      last: action,
    });
    return text;
  }
  return { call, ranges, activity };
}

// Private to one AI assignment. No shared T3 or user configuration.
export async function serveReader(reader) {
  const route = "/" + randomUUID();
  const server = http.createServer(async (req, res) => {
    const send = (status, value) =>
      res
        .writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        })
        .end(JSON.stringify(value));
    if (req.url !== route || req.headers.origin || req.headers.host !== host)
      return send(404, {});
    if (req.method !== "POST") return send(405, {});
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 32000) return send(413, {});
      }
      const { id, method, params } = JSON.parse(raw);
      if (id === undefined) return send(202);
      let result;
      if (method === "initialize")
        result = {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "agentdesk", version: "1" },
        };
      else if (method === "tools/list") result = { tools };
      else if (method === "ping") result = {};
      else if (method === "tools/call") {
        try {
          result = {
            content: [
              {
                type: "text",
                text: reader.call(params.name, params.arguments),
              },
            ],
          };
        } catch (e) {
          result = {
            isError: true,
            content: [{ type: "text", text: e.message }],
          };
        }
      } else
        return send(200, {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: "Unsupported method" },
        });
      send(200, { jsonrpc: "2.0", id, result });
    } catch {
      send(400, {});
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const host = "127.0.0.1:" + server.address().port;
  return {
    url: "http://" + host + route,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
