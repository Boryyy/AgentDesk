# AgentDesk

AgentDesk is a local review panel for software projects. Choose a checkout, a section and one or more of 37 specialists. Twenty have local checks. Seventeen run in AI audit mode only: twelve cover business logic, data and product behavior, three review Flutter apps, Critical Paths reviews the riskiest code at full depth, and Known Vulnerabilities checks locked dependencies against published advisories. The manager tracks work, priorities and evidence. The HR panel tracks feedback, disables assignments and lets you rehire specialists. Use the dashboard or run commands from a terminal such as T3.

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

**Languages.** AI audits read JavaScript, TypeScript, PHP, Python, Ruby, Go, Rust, Java, Kotlin, Swift, C#, C, C++, Objective-C, Scala, Dart, Elixir, Lua, Perl, shell and PowerShell scripts, HTML, CSS, Sass, Less, Vue, Svelte, Astro, Twig, ERB, SQL, Markdown, YAML, TOML, GraphQL and Protobuf files, plus common manifests such as `package.json`, `composer.json`, `requirements.txt`, `go.mod`, `Gemfile`, `pom.xml`, `build.gradle` and `Dockerfile`. Quick checks are specialist-specific. They cover JavaScript, TypeScript, PHP, CSS, HTML, SQL and Markdown, with limited rules for Vue, Svelte and package manifests, plus file-size and repository metadata checks. Deep scan uses PHPStan for PHP and TypeScript and ESLint for JavaScript and TypeScript.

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

Codex uses its local login and prefers an existing `~/.codex-chatgpt` profile. Set `AGENTDESK_CODEX_MODEL` to choose its default model. For Codex and Claude Code, **Model** and **Effort** apply to both AI modes and to verification. The CLI accepts the same options, for example `node control.mjs audit agentdesk all bugs --provider claude --model fable --effort max`. Other providers use their own configuration and reject overrides. AgentDesk never retries through a different provider. Public web research is opt-in for Codex audits only.

| AI work | Default timeout | With `max` or `xhigh` effort |
| --- | --- | --- |
| Local checks + AI, per discussion | 4 minutes | 8 minutes |
| AI audit, per specialist | 15 minutes | 30 minutes |
| Verification, per batch | 15 minutes | 30 minutes |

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
node control.mjs audit agentdesk all cve --provider codex --advisories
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

After an AI audit, the verifier reviews up to twelve reports per batch. It looks for guards, constraints and retries. Confirmed and refuted judgments require recorded reads covering both the original citation and the supporting citation. Missing reads lower the judgment to uncertain. Unanswered reports remain unverified. A recorded read cannot prove the reviewer followed the entire code path. Reproduce important findings with a test.

Duplicate links are evaluated within each batch. The same issue can still appear in separate batches. Refuted and duplicate reports stay available in each assignment.

Verification uses extra AI allowance. Uncheck **Verify findings afterwards** to skip it. Use `node control.mjs verify RUN_ID` to retry and `node control.mjs verdicts RUN_ID confirmed` to inspect the result. One verification runs at a time. Pause blocks new starts. The overall limit is one hour. Completed batches can be reused on retry when the source snapshot, findings, scope and provider settings still match. A failed retry preserves previous verdicts.

AgentDesk runs two assignments concurrently by default. Set `AGENTDESK_WORKERS` to a value from 1 to 16 before starting the server. One AI audit and one deep scan may be active or queued at a time. Empty sections are skipped. Security checks can examine repository-wide Git metadata for nonempty sections and whole-project runs, even without package manifests. In **Local checks + AI**, this can trigger a paid metadata review.

The history keeps up to 100 finished runs plus active assignments and pending or running verifications. If a save fails, new dispatch pauses while the server retries. Restarting interrupts active work.

HR counts a completed report with checked work as a pass unless marked **Needs rework**. Three consecutive strikes can trigger automatic dismissal. Review the scoring rules in HR and disable this policy if preferred. Manager and HR use local rules.

### Critical Paths

One specialist always works at full depth, whatever model and effort the run uses. Critical Paths reviews the code where a mistake costs the most: sign-in and sessions, permission and ownership checks, payments, deletion, exports, uploads and migrations.

- It divides the chosen files into units of up to 8 files, at most 12 units a run.
- Two independent reviewers read each unit completely. One follows each input to the operation it reaches. The other asks for each check that must exist.
- It then searches the rest of the code for the root cause of up to 6 of the gravest findings.
- Reports of the same place are merged, and a place that two reviewers found on their own is marked.

By default it picks files by what their paths name. To choose them yourself, add a `critical` list to the project in `projects.json`, with the same path patterns as sections:

```json
{ "id": "shop", "name": "Shop", "root": "../shop", "critical": ["src/auth", "src/billing", "**/*.sql"] }
```

It runs on Codex with `gpt-6.3-astra` at `xhigh` effort. Set `AGENTDESK_CRITICAL` to `provider:model:effort`, for example `claude:fable:max`, to change that. A run can take up to 30 sessions and several hours of allowance, so select it on purpose. The report names the files that did not fit. Findings are claims from reading the code, and no code runs: confirm them before you act.

### Known Vulnerabilities

This specialist looks up facts. It does not ask a model to remember them.

1. It reads the locked versions in `package-lock.json`, `composer.lock`, `pubspec.lock`, `Cargo.lock`, `Gemfile.lock` and pinned `requirements.txt` files.
2. It asks the public [OSV](https://osv.dev) database which of those exact versions have advisories.
3. AI sessions check in your code whether each affected package and feature is used, for up to 40 advisories a run.

The report lists every advisory with its CVE, level, fixed version and lockfile line. Findings are the ones that matter for this code, each citing the line that uses the package or declares it.

The lookup is off unless you allow it. Tick **Look up known vulnerabilities** in the run form, or add `--advisories` in the terminal. It sends the ecosystem, name and version of each dependency to osv.dev, and no code. Packages that do not come from the public registry of their ecosystem are left out, as is a requirements file that names another index. Go modules and yarn and pnpm lockfiles are not read. Advisory findings are not put to the verification pass, because the verifier cannot read the advisory database.

### Flutter specialists

Projects with a `pubspec.yaml` at the root or up to two folders down get three more AI specialists: State & Lifecycle, UI & Performance, and Platform & Release. They read Dart files, `pubspec.yaml`, `analysis_options.yaml`, `AndroidManifest.xml`, `Info.plist`, Gradle files and the `Podfile`. Other projects do not show them.

## Local operation and development

- The server listens on loopback only. Keep it off public networks and tunnels. Recent runs, briefs, reports and evidence are stored in plain text in the same local data folder as the optional provider list. Restarting interrupts active jobs.
- Local project lists, dependencies, reports, personal launchers and test scratch data are ignored by Git. Exported logs can contain project names, paths and findings. Review files before sharing them.
- For Laragon on Windows, keep the checkout outside the web root. Copy only `laragon.php` to the localhost site's `agentdesk/index.php`. The launcher expects the checkout under `%USERPROFILE%/AgentDesk` or an absolute `AGENTDESK_HOME` in the PHP environment. Ensure Node is on PATH.
- Run `npm test` after installing both sets of dependencies. Provider tests use local stand-ins and make no paid model requests. Run `node art.mjs` to regenerate illustrations and icons.
- Geist and Lucide are bundled with their [font license](public/LICENSE-Geist.txt) and [icon license](LICENSE-Lucide.txt).

## License

MIT. See [LICENSE](LICENSE). Lucide icons and Geist fonts keep their own licenses, included alongside them.
