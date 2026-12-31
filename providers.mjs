import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const win = process.platform === "win32";
export const dataDir = win
  ? path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData/Local"),
      "AgentDesk",
    )
  : path.join(os.homedir(), ".agentdesk");
const known = {
  codex: "Codex",
  claude: "Claude Code",
  opencode: "OpenCode",
  cursor: "Cursor Agent",
  kimi: "Kimi Code",
  hermes: "Hermes Agent",
};
function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile() && (!win || /\.exe$/i.test(file));
  } catch {
    return false;
  }
}
function versions(dir) {
  try {
    return fs
      .readdirSync(dir)
      .filter((v) => /^\d[\w.-]*$/.test(v) && !v.endsWith(".previous"))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
      .map((v) => path.join(dir, v));
  } catch {
    return [];
  }
}
export function discover({
  home = os.homedir(),
  env = process.env,
  config = path.join(dataDir, "providers.json"),
} = {}) {
  const local = env.LOCALAPPDATA || path.join(home, "AppData/Local");
  const t3 = path.join(home, ".t3/tools");
  const dirs = [
    ...new Set([
      ...(env.PATH || "")
        .split(path.delimiter)
        .map((p) => p.replace(/^"|"$/g, ""))
        .filter((p) => path.isAbsolute(p)),
      path.join(home, ".local/bin"),
      path.join(home, ".bun/bin"),
      path.join(home, ".opencode/bin"),
      path.join(home, ".cursor/bin"),
      path.join(home, ".npm-global/bin"),
      ...(win
        ? [
            path.join(local, "Programs/OpenAI/Codex/bin"),
            path.join(local, "cursor-agent"),
            path.join(local, "hermes/hermes-agent/venv/Scripts"),
            env.APPDATA && path.join(env.APPDATA, "npm"),
          ].filter(Boolean)
        : ["/usr/local/bin", "/opt/homebrew/bin"]),
      ...versions(path.join(t3, "codex")).map((d) => path.join(d, "bin")),
      ...versions(path.join(t3, "kimi-code")).map((d) => path.join(d, "npm")),
    ]),
  ];
  const result = [];
  for (const [id, name] of Object.entries(known)) {
    const candidates = [];
    for (const dir of dirs) {
      const base = path.join(dir, id === "cursor" ? "cursor-agent" : id);
      candidates.push([base + (win ? ".exe" : "")]);
      if (!win) continue;
      const npm = path.join(dir, "node_modules");
      if (id === "opencode")
        candidates.push([path.join(npm, "opencode-ai/bin/opencode.exe")]);
      if (id === "cursor" && fs.existsSync(base + ".cmd")) {
        for (const v of versions(path.join(dir, "versions")))
          candidates.push([path.join(v, "node.exe"), path.join(v, "index.js")]);
      }
      const script = {
        kimi: "@moonshot-ai/kimi-code/dist/main.mjs",
        codex: "@openai/codex/bin/codex.js",
        claude: "@anthropic-ai/claude-code/cli.js",
      }[id];
      if (script && fs.existsSync(base + ".cmd"))
        candidates.push([process.execPath, path.join(npm, script)]);
    }
    if (id === "opencode" && win)
      candidates.push([
        path.join(local, "Programs/@opencode-aidesktop/opencode-cli.exe"),
      ]);
    const hit = candidates.find(
      ([file, script]) =>
        executable(file) && (!script || fs.existsSync(script)),
    );
    if (hit)
      result.push({
        id,
        name,
        bin: hit[0],
        args: hit.slice(1),
        research: id === "codex",
        native: ["codex", "claude", "opencode"].includes(id),
      });
  }
  // Only the operator's private configuration can register an executable.
  if (fs.existsSync(config)) {
    const entries = JSON.parse(
      fs.readFileSync(config, "utf8").replace(/^\uFEFF/, ""),
    );
    if (!Array.isArray(entries))
      throw Error("Expected an array in providers.json.");
    for (const { id, name, bin, args = [] } of entries) {
      if (
        typeof id !== "string" ||
        !/^[a-z][a-z0-9-]{0,39}$/.test(id) ||
        Object.hasOwn(known, id) ||
        result.some((p) => p.id === id) ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 64 ||
        typeof bin !== "string" ||
        !path.isAbsolute(bin) ||
        !Array.isArray(args) ||
        args.some((a) => typeof a !== "string")
      )
        throw Error("Invalid custom CLI in providers.json.");
      if (executable(bin))
        result.push({ id, name, bin, args, research: false, native: false });
    }
  }
  return result;
}
export const publicProviders = (list) =>
  list.map(({ id, name, native, research }) => ({
    id,
    name,
    native,
    research,
    // These CLIs accept a model and an effort level per run.
    tunable: id === "codex" || id === "claude",
  }));
export function choose(list, id = "codex", research = false) {
  const p = list.find((p) => p.id === id);
  if (!p) throw Error("AI CLI unavailable. Select an installed provider.");
  if (research && !p.research)
    throw Error("Web research is unavailable for this provider.");
  return p;
}
export function codexEnv() {
  const env = { ...process.env };
  const profile = path.join(os.homedir(), ".codex-chatgpt");
  if (fs.existsSync(profile)) env.CODEX_HOME = profile;
  for (const k of Object.keys(env))
    if (/^(OPENAI_|AZURE_OPENAI_|CODEX_(?!HOME))/.test(k)) delete env[k];
  return env;
}
