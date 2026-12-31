# AgentDesk

AgentDesk is a local review panel for software projects. Choose a checkout, a section and one or more of 32 specialists. Twenty have local checks. Twelve cover business logic, data and product behavior and run in AI audit mode only. The manager tracks work, priorities and evidence. The HR panel tracks feedback, disables assignments and lets you rehire specialists. Use the dashboard or run commands from a terminal such as T3.

## Get started

Install Node.js 24 or newer and Git. The optional PHP analyzer and the complete test suite also need PHP 8.3 or newer and Composer.

```sh
npm ci
composer install --no-plugins --no-scripts
npm start
```

Open [AgentDesk](http://127.0.0.1:4747/). On Windows, double-click **AgentDesk.cmd** after installing dependencies. The optional Laragon launcher is described below.

The first launch uses [projects.example.json](projects.example.json) to make AgentDesk itself available as a demo project. Copy it to `projects.json`, add your own folders and restart. Each project needs a unique ID made of letters, digits, underscores or hyphens. Relative paths resolve from the AgentDesk directory. Use forward slashes or escaped backslashes on Windows.

```json
[
  { "id": "demo", "name": "Demo", "root": "../demo" },
  { "id": "shop", "name": "Shop", "root": "C:/work/shop" }
]
```

The default sections are frontend, application and tests. To match your own repository, give a project a `sections` list:

```json
{
  "id": "shop",
  "name": "Shop",
  "root": "../shop",
  "sections": [
    { "id": "api", "name": "API", "icon": "server", "paths": ["services/api"] },
    { "id": "mobile", "name": "Mobile app", "icon": "smartphone", "paths": ["apps/*/lib", "**/*.swift"] },
    { "id": "rest", "name": "Everything else" }
  ]
}
```

Each file goes to the first section with a matching path. A path covers the file or folder it names and everything inside it. `*` matches within one folder name and `**` crosses folders. A section without `paths` takes all remaining files. Without such a section, unmatched files stay out of reviews. Use up to 20 sections with lowercase IDs. `icon` is optional and takes an icon name from `public/icons.svg`. The older `"layout": "platform"` preset, with site, portal, billing, admin, core and status areas, still works.

**Languages.** AI audits read JavaScript, TypeScript, PHP, Python, Ruby, Go, Rust, Java, Kotlin, Swift, C#, C, C++, Objective-C, Scala, Dart, Elixir, Lua, shell and PowerShell scripts, HTML, CSS, Sass, Less, Vue, Svelte, Astro, Twig, ERB, SQL, Markdown, YAML, TOML, GraphQL and Protobuf files, plus common manifests such as `package.json`, `composer.json`, `requirements.txt`, `go.mod`, `Gemfile`, `pom.xml`, `build.gradle` and `Dockerfile`. Quick checks and the deep scan cover JavaScript, TypeScript, PHP, CSS, HTML, SQL and Markdown only.

Projects are configured locally. No T3 installation or AI account is needed for local checks.

## Choose a review

| Mode | How it works |
| --- | --- |
| Quick checks | Local rules for syntax, forms, repository hygiene, tests, documentation and other quality indicators. These can finish within a single refresh. |
| Deep scan | Local PHPStan, TypeScript and ESLint analysis across files. Set `AGENTDESK_PHP` to an absolute PHP executable if it is outside PATH. |
| Local checks + AI | Runs local checks and asks the selected CLI to discuss the results. Up to 12 excerpts totaling about 36,000 source characters per specialist. Security, Database, Dependencies and Documentation receive metadata only. |
| AI audit | Each specialist independently requests files, searches for text and reads line ranges. The server rejects reports without a recorded read or with citations outside recorded ranges. |

Reviews use the working tree, including eligible uncommitted files. The panel does not run the reviewed application's tests or change its code. Local rules and AI findings can be wrong. Reproduce important findings before making changes.

## AI providers

Install and sign in to the CLIs you want to use. Restart AgentDesk after changing installations. Open **New run**, select an AI mode and choose **AI CLI**. Detection checks for executables on PATH and in common installation directories, including supported T3-managed tools. It does not verify login, remaining quota or model availability.

| CLI | Provider ID | Audit method |
| --- | --- | --- |
| Codex | `codex` | Native read tools and optional public web research |
| Claude Code | `claude` | Native read tools via a per-job MCP configuration |
| OpenCode | `opencode` | Native read tools via a per-job MCP configuration |
| Cursor Agent | `cursor` | Ask mode with JSON requests for reads |
| Kimi Code | `kimi` | Temporary profile with an empty tool list and JSON requests |
| Hermes Agent | `hermes` | Quiet chat with the todo toolset and JSON requests |

Native sessions have up to 120 local calls. The JSON method allows up to five batches of eight requests, followed by a final report, with a transcript cutoff around 60,000 characters. It can start up to six CLI processes per specialist. All audits have a 15-minute limit per specialist. The gateway limits source tools to listing, literal search and reading numbered lines. AgentDesk runs each CLI in a temporary directory. A CLI is still a local program with its own permissions, configuration, plugins, provider and retention policy. Use trusted installations and inspect those settings before sharing private work.

Codex uses its local login and prefers an existing `~/.codex-chatgpt` profile. Set `AGENTDESK_CODEX_MODEL` to choose an available model. Other CLIs use their own configured model. To pick a model for one run, fill in **Model** and **Effort** under the AI CLI in the run form. From the terminal, add `--model` and `--effort`, for example `node control.mjs audit agentdesk all bugs --provider claude --model fable --effort max`. They apply to Codex and Claude Code, and the verification pass uses the same settings. Runs at `max` or `xhigh` effort get 30 minutes per specialist instead of 15. AgentDesk never silently retries a job through another provider. Public web research is opt-in for Codex audits only.

**Privacy and cost.** AI modes can send paths, instructions, findings and source text to the selected service. File exclusions and private-value filters are best effort. Web queries can reach other services. Each assignment can consume paid usage. Start with one specialist on code you may share. Use local modes to avoid AI usage.

### Add another CLI

Create a private `providers.json` under `%LOCALAPPDATA%/AgentDesk` on Windows or `~/.agentdesk` elsewhere. Register a trusted executable with a unique lowercase ID, label, absolute executable path and fixed arguments. For example, a locally installed Ollama model could be configured as follows.

```json
[
  {
    "id": "local-model",
    "name": "Local model",
    "bin": "/usr/local/bin/ollama",
    "args": ["run", "your-installed-model"]
  }
]
```

Use an actual executable, such as an `.exe` on Windows. For a Node wrapper, use the absolute path to Node and pass the absolute script path as the first argument. The command must read UTF-8 stdin, print the answer alone on stdout and exit. For AI audits it must follow the JSON instructions in the prompt. Disable the CLI's own tools, external integrations and command execution. Keep credentials in its normal login mechanism. Executables and arguments are never accepted from the browser.

## Terminal control

Start the panel first, then use the following examples from its folder. Replace `agentdesk` with a project ID from your configuration. The terminal defaults to Codex for AI requests. Use `--provider` to choose another CLI.

```sh
node control.mjs list
node control.mjs providers
node control.mjs run agentdesk all bugs,tests
node control.mjs deep agentdesk
node control.mjs review agentdesk all forms --provider cursor
node control.mjs audit agentdesk all bugs,reliability "Trace cancellation" --provider claude
node control.mjs research agentdesk all docs --provider codex
node control.mjs status
node control.mjs evidence
node control.mjs report
node control.mjs team
node control.mjs hr
```

The audit command defaults to Bug Hunter if you omit the agent list. Specify `all` to request every enabled specialist. Use `pause` and `resume` for the queue, `stop RUN_ID` to cancel, and `evidence RUN_ID AGENT_ID` for an assignment log. Use `policy off` for manual staffing decisions, `rate JOB_ID useful` for feedback, and `fire AGENT_ID "reason"` or `rehire AGENT_ID "reason"` to change assignments.

## Verify the work

Manager shows elapsed time, checked files, skipped work and findings for each run. Open a job and choose **View file log**. For AI audits, only files opened with numbered reads count toward coverage. A valid citation establishes that the reported lines were supplied to the CLI. It cannot prove understanding or real-world impact. The log shows unread files separately. Source file sizes are inventory sizes.

### Verification pass

When an AI audit finishes, a verifier re-checks its findings in fresh sessions. For each report it reads the cited code again, looks for a guard, constraint or retry that would prevent the failure, and returns one verdict: confirmed, refuted or uncertain. It also links reports that share a root cause, so several specialists describing one defect count once. A verdict that cites a line the verifier never opened is lowered to uncertain. Refuted and duplicate reports are hidden from the totals and stay visible in each assignment.

Confirmed means a second reader followed the code path. It is not a reproduction, so write a test before treating a finding as proven. Turn the pass off with the **Verify findings afterwards** box, or run it on an earlier audit with `node control.mjs verify RUN_ID`. `node control.mjs verdicts RUN_ID confirmed` prints the result. Verification uses extra AI allowance, roughly one session per twelve findings.

Two assignments can run at once. One AI audit and one deep scan may be active or queued at a time. Empty scopes are skipped. HR counts a completed report with checked work as a pass unless marked **Needs rework**. Three consecutive strikes can trigger automatic dismissal. Review the scoring rules in HR and disable this policy if preferred. Manager and HR use local rules.

## Local operation and development

- The server listens on loopback only. Keep it off public networks and tunnels. Recent runs, briefs, reports and evidence are stored in plain text in the same local data folder as the optional provider list. Restarting interrupts active jobs.
- Local project lists, dependencies, reports, personal launchers and test scratch data are ignored by Git. Exported logs can contain project names, paths and findings. Review files before sharing them.
- For Laragon on Windows, keep the checkout outside the web root. Copy only `laragon.php` to the localhost site's `agentdesk/index.php`. The launcher expects the checkout under `%USERPROFILE%/AgentDesk` or an absolute `AGENTDESK_HOME` in the PHP environment. Ensure Node is on PATH.
- Run `npm test` after installing both sets of dependencies. Provider tests use local stand-ins and make no paid model requests. Run `node art.mjs` to regenerate illustrations and icons.
- Geist and Lucide are bundled with their [font license](public/LICENSE-Geist.txt) and [icon license](LICENSE-Lucide.txt).

## License

MIT. See [LICENSE](LICENSE). Lucide icons and Geist fonts keep their own licenses, included alongside them.
