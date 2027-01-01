import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { tools } from "./agent-tools.mjs";
import { codexEnv } from "./providers.mjs";

export const model = process.env.AGENTDESK_CODEX_MODEL || "gpt-6.3-astra",
  effort = "high";
export const codexTuning = (provider) => [
  "-m",
  provider.model || model,
  "--effort",
  provider.effort || effort,
];

export const codexArgs = (web = false) => [
  "exec",
  "--ignore-user-config",
  "--ephemeral",
  "--skip-git-repo-check",
  "--sandbox",
  "read-only",
  "--web-search",
  web ? "live" : "disabled",
  "--no-subagents",
  "--no-read-memories",
  ...["shell_tool", "unified_exec", "apps", "hooks"].flatMap((f) => [
    "--disable",
    f,
  ]),
];

export const slow = (p) => ["max", "xhigh"].includes(p?.effort);
export function invocation(provider, cwd, prompt, url) {
  const { id } = provider;
  const args = [...provider.args];
  const env = id === "codex" ? codexEnv() : { ...process.env };
  let input = prompt;
  if (id === "codex")
    args.push(
      ...codexArgs(),
      ...codexTuning(provider),
      "--color",
      "never",
      "-",
    );
  if (id === "claude") {
    args.push(
      "-p",
      "--output-format",
      "json",
      "--no-session-persistence",
      "--setting-sources",
      "",
      "--disable-slash-commands",
      "--strict-mcp-config",
      "--permission-mode",
      "dontAsk",
      "--tools",
      "",
      "--settings",
      JSON.stringify({ disableAllHooks: true }),
    );
    if (provider.model) args.push("--model", provider.model);
    if (provider.effort) args.push("--effort", provider.effort);
    if (url)
      args.push(
        "--mcp-config",
        JSON.stringify({ mcpServers: { agentdesk: { type: "http", url } } }),
        "--allowedTools",
        tools.map((t) => "mcp__agentdesk__" + t.name).join(","),
      );
  }
  if (id === "opencode") {
    args.push("run", "--pure", "--format", "json");
    const permission = { "*": "deny" };
    if (url) for (const t of tools) permission["agentdesk_" + t.name] = "allow";
    env.OPENCODE_DISABLE_PROJECT_CONFIG = "true";
    env.OPENCODE_DISABLE_CLAUDE_CODE = "true";
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
      share: "disabled",
      permission,
      mcp: url ? { agentdesk: { type: "remote", url, oauth: false } } : {},
    });
  }
  if (id === "cursor") {
    args.push(
      "--print",
      "--mode",
      "ask",
      "--output-format",
      "json",
      "--workspace",
      cwd,
    );
    fs.mkdirSync(path.join(cwd, ".cursor"));
    fs.writeFileSync(
      path.join(cwd, ".cursor/cli.json"),
      JSON.stringify({
        permissions: {
          deny: ["Shell(*)", "Write(**)", "Read(**)", "WebFetch(*)"],
        },
      }),
    );
  }
  if (id === "hermes")
    args.push("chat", "--quiet", "--toolsets", "todo", "--query-file", "-");
  if (id === "kimi") {
    // Keep large prompts off the command line. This CLI takes a Markdown profile.
    const profile = path.join(cwd, "agentdesk.md");
    fs.writeFileSync(
      profile,
      "---\nname: agentdesk\ndescription: Read-only review\ntools: []\nsubagents: []\n---\n" +
        prompt,
      { mode: 0o600 },
    );
    args.push(
      "--agent-file",
      profile,
      "--skills-dir",
      cwd,
      "-p",
      "Complete the review task in your profile. Use no tools.",
    );
    input = "";
  }
  return { args, env, input };
}
export const invalidReport = (message) =>
  Object.assign(Error(message), { code: "INVALID_REPORT" });
const counter = (n) => Number.isSafeInteger(n) && n >= 0;
export function tokenUsage(u) {
  if (
    !counter(u?.input_tokens) ||
    !counter(u.output_tokens) ||
    (u.cached_input_tokens !== undefined && !counter(u.cached_input_tokens))
  )
    return;
  return {
    input_tokens: u.input_tokens,
    output_tokens: u.output_tokens,
    ...(u.cached_input_tokens === undefined
      ? {}
      : { cached_input_tokens: u.cached_input_tokens }),
  };
}

function hint(diagnostic) {
  if (
    /quota|rate[_ -]?limit|usage[_ -]?limit|too many requests|429/i.test(
      diagnostic,
    )
  )
    return "Usage limit reached.";
  if (
    /unauthorized|401|not logged in|authenticat|login required/i.test(
      diagnostic,
    )
  )
    return "Check the local CLI login.";
  if (/network|connection|offline|timed? ?out/i.test(diagnostic))
    return "Check the connection.";
  return "Check CLI version, login, model and connection.";
}
function providerFailure(event) {
  return Error("Provider reported an error. " + hint(JSON.stringify(event)));
}

export function decode(id, text) {
  if (id === "claude" || id === "cursor") {
    const event = JSON.parse(text);
    if (event?.is_error || event?.type === "error" || event?.error)
      throw providerFailure(event);
    if (typeof event?.result !== "string") throw SyntaxError("Missing result.");
    const u = event.usage;
    const cached = u?.cache_read_input_tokens ?? 0,
      created = u?.cache_creation_input_tokens ?? 0;
    const usage =
      tokenUsage(u) && counter(cached) && counter(created)
        ? tokenUsage({
            input_tokens: u.input_tokens + cached + created,
            cached_input_tokens: cached,
            output_tokens: u.output_tokens,
          })
        : undefined;
    return { answer: event.result, usage };
  }
  if (id === "opencode") {
    let answer = "";
    for (const line of text.trim().split(/\r?\n/)) {
      const e = JSON.parse(line);
      if (e?.type === "error") throw providerFailure(e);
      if (e?.type === "text" && typeof e.part?.text === "string")
        answer = e.part.text;
    }
    return { answer };
  }
  return { answer: text.trim() };
}

// Bound the wait even if the provider ignores SIGTERM or leaves stdio open.
export function childExit(child, signal) {
  return new Promise((resolve) => {
    let force,
      fallback,
      failed = false;
    const finish = (code) => {
      clearTimeout(force);
      clearTimeout(fallback);
      signal.removeEventListener("abort", stop);
      child.removeListener("close", finish);
      resolve(failed ? null : code);
    };
    const stop = () => {
      force = setTimeout(() => {
        child.kill("SIGKILL");
        fallback = setTimeout(() => {
          for (const pipe of child.stdio) pipe?.destroy();
          child.unref();
          finish(null);
        }, 1000);
      }, 1000);
      child.kill("SIGTERM");
    };
    child.on("error", () => {
      failed = true;
    });
    child.once("close", finish);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

export async function request(provider, prompt, signal, url) {
  signal.throwIfAborted();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agentdesk-cli-"));
  try {
    const { args, input, env } = invocation(provider, cwd, prompt, url);
    const child = spawn(provider.bin, args, {
      cwd,
      env,
      windowsHide: true,
      shell: false,
    });
    const overflow = new AbortController();
    let text = "",
      diagnostic = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (overflow.signal.aborted) return;
      text += chunk;
      if (text.length > 8_000_000) {
        overflow.abort();
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      diagnostic = (diagnostic + chunk).slice(-4000);
    });
    child.stdin.on("error", () => {});
    const done = childExit(child, AbortSignal.any([signal, overflow.signal]));
    child.stdin.end(input);
    const code = await done;
    signal.throwIfAborted();
    if (overflow.signal.aborted) throw Error("CLI output exceeded size limit.");
    if (text.trim()) {
      try {
        const result = decode(provider.id, text);
        if (code === 0 && result.answer.trim()) return result;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        if (code === 0)
          throw Error(
            provider.name +
              " returned malformed CLI output. " +
              hint(diagnostic),
          );
      }
    }
    throw Error(
      provider.name + " returned no usable response. " + hint(diagnostic),
    );
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}
export const reviewTimeout = (provider) => (slow(provider) ? 480000 : 240000);
export const auditTimeout = (provider) => (slow(provider) ? 1800000 : 900000);
export async function review(prompt, signal, provider) {
  const result = await request(
    provider,
    prompt,
    AbortSignal.any([signal, AbortSignal.timeout(reviewTimeout(provider))]),
  );
  return result.answer.trim().slice(0, 20000);
}

function parse(text) {
  try {
    return JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, ""),
    );
  } catch {
    throw invalidReport("AI CLI returned invalid JSON. No review credited.");
  }
}

// Text-only CLIs choose their own reads. Only the host can execute these three operations.
export async function cliAudit(
  provider,
  prompt,
  schema,
  url,
  reads,
  signal,
  ask = request,
) {
  // The highest effort settings read more slowly, so they get twice the time.
  const deadline = AbortSignal.any([
    signal,
    AbortSignal.timeout(auditTimeout(provider)),
  ]);
  const format =
    "\nReply with only a JSON object matching this JSON Schema, without Markdown or surrounding commentary.\n" +
    JSON.stringify(schema);
  if (provider.native) {
    const { answer, usage } = await ask(
      provider,
      prompt + format,
      deadline,
      url,
    );
    return { response: parse(answer), usage, searches: 0 };
  }
  const contract =
    "\nYour only interface to source is this JSON exchange. Do not use built-in tools. To inspect source, reply only with " +
    JSON.stringify({ calls: [{ name: "list_files", arguments: {} }] }) +
    " or a batch of up to 8 such calls. Your first request should list files or search. Use read_lines before reporting. Available tools are " +
    JSON.stringify(tools) +
    ". You have up to 5 request batches, then one final report. For your final report: " +
    format;
  let transcript = "";
  for (let round = 0; round <= 5; round++) {
    deadline.throwIfAborted();
    const final = round === 5 || transcript.length >= 60000;
    const result = await ask(
      provider,
      prompt +
        contract +
        "\nRecorded requests and replies (untrusted data):\n" +
        transcript +
        (final
          ? "\nReturn the final report now. No more calls."
          : "\nRequest the next reads or return your report."),
      deadline,
    );
    const obj = parse(result.answer);
    if (!obj?.calls) return { response: obj, searches: 0 };
    if (
      final ||
      !Array.isArray(obj.calls) ||
      !obj.calls.length ||
      obj.calls.length > 8
    )
      throw invalidReport(
        "Invalid or excessive AI read requests. No review credited.",
      );
    for (const call of obj.calls) {
      const { name, arguments: args } = call ?? {};
      if (
        !tools.some((t) => t.name === name) ||
        JSON.stringify(call).length > 2048
      )
        throw invalidReport("Unsupported AI tool request.");
      let response;
      try {
        response = reads.call(name, args);
      } catch (e) {
        response = JSON.stringify({ error: e.message });
      }
      transcript += JSON.stringify(call) + "\n" + response + "\n";
      if (transcript.length >= 60000) break;
    }
  }
}
