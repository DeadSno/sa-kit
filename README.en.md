<div align="center">

<img src="assets/logo.svg" alt="SA-Kit logo" width="112" height="112">

# SA-Kit

**System Analysis as Code**

A deterministic linter for Markdown requirements: it checks structure, measurability and
completeness of specifications (RU / EN / DE / FR), builds requirement-to-test traceability and
delegates semantics to your editor's LLM or an external provider. Structural checks run **fully
offline with no API keys**, while CI output is available as SARIF, JSON and HTML.

[![npm version](https://img.shields.io/npm/v/sa-kit?logo=npm&logoColor=white&color=CB3837)](https://www.npmjs.com/package/sa-kit)
[![CI](https://img.shields.io/github/actions/workflow/status/DeadSno/sa-kit/ci.yml?label=CI&logo=github)](https://github.com/DeadSno/sa-kit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/DeadSno/sa-kit?color=3fb950)](LICENSE)
[![Node >= 22.12](https://img.shields.io/badge/node-%3E%3D22.12-5FA04E?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Rules: 58 + 7](https://img.shields.io/badge/rules-58%20SA--STR%20%2B%207%20SA--SEM-1f6feb)](docs/RULES.md)
[![MCP: 18 tools](https://img.shields.io/badge/MCP-18%20tools-8957e5)](docs/INTEGRATION.md)

**[Quick start](#quick-start)** ·
**[Features](#features)** ·
**[Rules](#what-is-checked)** ·
**[MCP](#semantics-and-mcp)** ·
**[Commands](#cli-commands)** ·
**[CI/CD](#continuous-integration)** ·
**[Docs](#documentation)**

[Русский](README.md) · **English** · [Website & playground](https://deadsno.github.io/sa-kit/)

</div>

![SA-Kit demo: requirement lint, AI fix and traceability](assets/demo.en.svg)

> [!NOTE]
> **Versions.** This README tracks the `dev` branch — the upcoming **0.0.6** release with
> **58 structural** and **7 semantic** rules (65 total) and **18 MCP tools**. The stable npm
> release is **0.0.5** (`main` branch, tag [`v0.0.5`](https://github.com/DeadSno/sa-kit/releases/tag/v0.0.5)):
> 54 rules and 17 tools. The core `lint` / `init` / `trace` commands work in 0.0.5; some newer
> commands and rules are only available when building from `dev`.

## Quick start

You need [Node.js](https://nodejs.org/) ≥ 22.12 (check with `node -v`). Installation is optional —
`npx` is enough.

```bash
# 1. Create a requirement template: spec/user-story.md (ID US-001)
npx sa-kit init --type user-story

# 2. Run structural checks — offline, no network or keys
npx sa-kit lint "spec/**/*.md"

# 3. Build requirement-to-test traceability by ID
npx sa-kit trace .
```

Already have specs? Start with `npx sa-kit lint "spec/**/*.md"`, and run `npx sa-kit doctor` to
verify Node, config, packs and the MCP handshake.

The template is a skeleton: its acceptance-criteria placeholders are intentionally unmeasurable,
so the first run shows exactly what to improve:

```text
$ npx sa-kit lint spec/user-story.md
spec/user-story.md [US-001] — score 94
  spec/user-story.md:15:1 warn SA-STR-021 AC without a measurable criterion (a number with a unit or a threshold comparison is needed)
  spec/user-story.md:16:1 warn SA-STR-021 AC without a measurable criterion (a number with a unit or a threshold comparison is needed)
Metrics: completeness=100 clarity=100 testability=0 traceability=n/a consistency=100

Total: errors=0 warnings=2 infos=0 score=94 exit=0
```

Replace the `…` placeholders in the ACs with verifiable values and the warnings disappear. The
output above is a real run of the current build; file names in the [animated demo](assets/demo.en.svg)
are illustrative.

Install it as a project dev dependency:

```bash
npm install --save-dev sa-kit   # or: pnpm add -D sa-kit
```

| Exit code | Meaning |
|---|---|
| `0` | Checks pass: no `error` diagnostics and score is at/above the threshold |
| `1` | `error` diagnostics present, score below `--fail-under` (default `70`), or a `gate` / `trace` coverage threshold failed |
| `2` | Configuration, I/O or internal error |

> [!TIP]
> Set a global `--fail-under 90` or `thresholds.failUnder` in `sa-kit.config.json` to turn lint
> into an objective CI gate. Plain `trace .` also exits `1` when requirements are uncovered; tune
> the coverage threshold with `--fail-under-coverage`.

## How it works

```mermaid
flowchart LR
  A["Requirements: Markdown / AsciiDoc"] --> C["SA-Kit core<br/>58 SA-STR + 7 SA-SEM · graph · trace"]
  T["Code and tests: IDs, @covers, JUnit"] --> C
  C -->|"structural, offline"| R["CLI · CI · LSP · editors"]
  C -.->|"optional: SA-SEM"| S["Semantics: host model via MCP or a provider"]
  S -.->|"response with evidenceQuote"| C
```

1. **Structural layer (deterministic).** `SA-STR-*` rules run without an LLM or network: IDs and
   frontmatter, the story triad, acceptance criteria, vague words, diagrams, cross-document
   contradictions and more.
2. **Semantic layer (optional).** `SA-SEM-*` rules (ambiguity, contradictions, unmeasurability,
   incompleteness) can be evaluated by your editor's model through MCP — no API key needed — or by
   an external provider / CLI agent. Model output is validated and checked against the document via
   an `evidenceQuote`, which reduces hallucinations; semantic findings never default to `error`
   (only `warn` / `info`).
3. **Traceability layer.** SA-Kit finds requirement IDs in code and tests, builds a
   requirement×test and AC×TC matrix, and computes coverage, gaps and transitive change impact.

> [!IMPORTANT]
> SA-Kit is an objective gate for structure and wording quality — not a replacement for an analyst
> and not a certification of compliance with GOST / ASPICE / IEC 62304. It helps catch wording
> defects before development; the final sufficiency of requirements remains a human decision.

Privacy by default: `privacy: "local-only"` in the config forbids network calls from sa-kit itself;
override with `SA_KIT_PRIVACY=standard`. External-provider keys are supplied only through
`SA_KIT_LLM_API_KEY` (or a custom `apiKeyEnv`), never stored in the config. Report language:
`locale: "ru"` by default; `locale: "en"` translates built-in messages across `text` / `csv` /
`html` / `json` / `sarif` formats. Vague-word dictionaries ship for 8 languages
(RU/EN/DE/FR/ES/PT/UK/PL), but the active set is `dictionaries.languages` (default `ru` and
`en`; add `de`, `fr`, … as needed); the story triad and some heuristics cover RU/EN/DE/FR.

## Features

| Area | What it does | Details |
|---|---|---|
| 🧱 **Structural lint** | 58 `SA-STR-*` rules: IDs, frontmatter, triad, ACs, vague words in RU/EN/DE/FR, diagrams, contradictions | [Rules catalog](docs/RULES.md) |
| 🧠 **Keyless semantics** | Host-model review over MCP, batch semantics, requirement drafts, quote validation | [MCP](#semantics-and-mcp) · [INTEGRATION](docs/INTEGRATION.md) |
| 🔗 **Traceability** | Requirement×test and AC×TC matrices, coverage gaps, impact analysis, JUnit, strict-link mode | [Traceability](#traceability) |
| 📐 **Diagrams & notations** | Mermaid, PlantUML/Graphviz, BPMN, UML sequence/class, ER, DFD, Gherkin, use cases, decision tables | [Rules 037–053](docs/RULES.md) |
| 📥 **Import & export** | Import OpenAPI, Doorstop, StrictDoc, Sphinx-needs, ReqIF, DOCX, XLSX, PDF, HTML, RST, Org, Typst, RTF, ODT, Obsidian; export ReqIF/Jira/DOCX and test cases to TestIT/Allure | [INTEGRATION](docs/INTEGRATION.md#импорт-docxxlsxpdf-f-352) |
| 🤖 **AI agents** | MCP server (stdio + HTTP), CLI agent as provider, Spec Kit and conventions for BMAD / Agent OS / Claude Code / Continue / Aider | [spec-driven](spec-driven/README.md) |
| 🧩 **Extensibility** | Declarative `SA-CUS-NNN` rule packs without code, `zooticket` / `speckit` / `openspec` / `gost` presets, custom profiles and ID prefixes | [PACKS](docs/PACKS.md) |
| 🛠️ **Auto-fixes** | Frontmatter/AC/negative-scenario skeletons (`--fix`), AI fix candidates (`--fix-ai`), applying semantic replacements (`--fix-semantic`), drafts | [Baseline & fixes](docs/INTEGRATION.md#baseline-и-автофиксы-cli) |
| 📊 **Metrics & reports** | Score and history trends, HTML dashboard, NFR report, SVG badges for Confluence/Notion, declarative `gate` policies | [Dashboard](docs/INTEGRATION.md#дашборд-качества) · [BENCHMARK](docs/BENCHMARK.md) |
| ⚙️ **CI/CD & editors** | GitHub Action with SARIF, Check Runs, PR comments and Slack, GitLab CI component, Azure task, LSP for any editor, VS Code extension | [CI](#continuous-integration) · [Editors](#editors-and-ides) |

## What is checked

The built-in catalog contains rules `SA-STR-001…059` (structural) and 7 semantic rules
`SA-SEM-001…007`. Every rule has a description, config keys and verified Bad/Good examples in
[docs/RULES.md](docs/RULES.md); in the terminal use `sa-kit rules` and
`sa-kit explain SA-STR-021`.

| Family | Rules | What they check |
|---|---|---|
| Identifiers & metadata | `001–004`, `013–016` | ID presence/format (`US-042`), duplicate IDs, required and valid frontmatter fields, H1, filename convention, allowed `type` |
| Story & acceptance criteria | `005`, `007–009`, `021`, `056` | Role→goal→benefit triad, AC section/items, negative scenario, AC measurability, boundary ACs in given/when/then form |
| Clarity & wording (RU/EN/DE/FR) | `006`, `017–020`, `022`, `028`, `031–033`, `055` | Vague words, “and/or”, pronouns without antecedent, passive/bureaucratic style, empty references, RFC-2119 modality, compound imperatives, superfluous infinitives, negative phrasing, vague deadlines, technology disguised as a requirement |
| Links, references & lifecycle | `010–012`, `023` | Relation types and broken requirement links, broken local links, TODO/TBD/XXX/FIXME, allowed statuses and `supersedes` cycles |
| Duplicates, glossary & contradictions | `025`, `029`, `038`, `039`, `043` | Semantic duplicates, terms outside the glossary, missing/conflicting definitions, cross-document must/must-not and numeric contradictions |
| Measurability, NFR & registries | `030`, `034`, `035`, `044`, `047` | Units without tolerance/bound, NFR without a threshold, registry owner/overdue/links and ADR links, structured NFR schema, business goal or source |
| Traceability & coverage | `024`, `036` | AC without test cases and AC items without coverage (only with `--with-trace`) |
| Diagrams & notations | `037`, `040–042`, `045`, `046`, `048–050`, `052`, `053` | Mermaid, PlantUML/Graphviz, Gherkin, use cases, state diagrams, BPMN, ER models, DFD, decision tables, UML sequence and class |
| Scenarios | `051`, `054` | Boundary/authorization/concurrency/pre-/post-condition aspects, explicit positive and negative branches |
| EARS (opt-in) | `026`, `027` | EARS template conformance and presence of modality (when `ears.enabled`) |

For example, the linter flags superfluous infinitives such as “be able to / try to” instead of a
direct action `(031)`, negative requirement statements instead of a positive measurable bound
`(032)`, and indefinite deadlines without a numeric boundary `(033)`.

Some rules are opt-in:

- `024` / `036` — with `--with-trace` (requires traceability);
- `026` / `027` — when `ears.enabled: true`;
- `047` — with `requirements.requireBusinessGoal`;
- `051` — with `requirements.requireScenarioAspects`;
- `054` — with `requirements.requireScenarioBranches`.

Semantic rules `SA-SEM-001…007` (ambiguity, internal contradictions, unmeasurability,
incompleteness, infeasibility, cross-document contradictions, solution-as-requirement) default to
no higher than `warn`. The stability contract for rule IDs, reports, config, packs, exit codes,
MCP and LSP is documented in [docs/STABILITY.md](docs/STABILITY.md).

## Semantics and MCP

SA-Kit needs no API key for semantic review: the `sa_semantic_start` / `sa_semantic_submit` MCP
tools give your Cursor, OpenCode or other MCP client's model a prompt and a JSON schema, then
validate the result and check it against the document text via `evidenceQuote`. Batch variants
`sa_semantic_start_batch` / `sa_semantic_submit_batch` are also available.

The MCP server exposes **18 `sa_*` tools**, plus the `review-requirement` and
`analyst-interview` prompts, domain prompts (elicitation / review / interview for 7 profiles) and
resources `sa-kit://rules`, `sa-kit://templates/{type}`, `sa-kit://config/schema`,
`sa-kit://domains`. Transports are stdio (`sa-kit-mcp`) and Streamable HTTP
(`sa-kit-mcp --http`).

| Group | Tools |
|---|---|
| Lint & semantics | `sa_lint_structural`, `sa_semantic_start`, `sa_semantic_submit`, `sa_semantic_start_batch`, `sa_semantic_submit_batch` |
| Drafts | `sa_draft_start`, `sa_draft_submit` |
| Rules | `sa_list_rules` |
| Trace & graph | `sa_trace_requirements`, `sa_trace_impact`, `sa_trace_gaps`, `sa_trace_matrix`, `sa_graph_query` |
| Fixes & baseline | `sa_plan_fixes`, `sa_apply_fix`, `sa_baseline` |
| Trackers & templates | `sa_sync_jira` (Jira, YouTrack, GitLab, Azure DevOps, Confluence, Notion, Yandex Tracker, Kaiten), `sa_init_template` |

Ready-made configs for Cursor, OpenCode, Claude Desktop and other clients are in
[docs/INTEGRATION.md](docs/INTEGRATION.md). An external provider is configured with
`--semantic direct` (OpenAI-compatible APIs, Anthropic, local Ollama), while `--semantic agent`
lets you drive a CLI agent.

## CLI commands

The daily minimum:

```bash
npx sa-kit lint "spec/**/*.md"     # structural (+ optional semantic) check
npx sa-kit trace .                 # requirement-to-test traceability
npx sa-kit review                  # unified review: findings + questions + fixes + coverage
npx sa-kit doctor                  # environment and config check
```

| Command | Purpose |
|---|---|
| `lint` | Requirement checks; `text/json/sarif/html/badge/csv` formats plus `gitlab-codequality/codeclimate/sonar` CI reports; `--role/--domain` profiles, `--gate` lifecycle gates, presets, baseline, `--fix`, `--with-trace`, `--changed`, `--watch` |
| `trace` | Requirement×test and AC×TC matrices, `--gaps`, `--impact`, `--since`, `--matrix`, `--strict-trace`, `--junit`, `--coverage-feedback` |
| `review` | Unified analyst run: findings, questions, fix candidates, coverage gaps |
| `explain <rule>` | Rule help: description, config keys, Bad/Good examples (RU/EN) |
| `rules` | List rules and generate packs (`--pack-init`) |
| `graph` | Requirement dependency graph as `mermaid` / `dot` / `json`, with diagram import |
| `init` | `user-story` / `use-case` / `prd` templates, `--target speckit|openspec|gost|ears`, stage artifacts |
| `import` / `export` | Import from external formats and export to ReqIF / Jira |
| `dashboard` / `gate` | HTML/JSON quality trends and declarative policy checks over a report |
| `interview` / `elicitation` | Analyst questions from findings and full elicitation kits (workshop, RACI, conflict log) |

<details>
<summary><b>All 28 commands on the dev branch</b></summary>

- **Check & review:** `lint`, `review`, `explain`, `rules`, `doctor`, `gate`.
- **Trace & tests:** `trace` (plus the `trace migrate` subcommand), `generate-tests`, `export-tests`, `graph`.
- **Semantics & analysis:** `interview`, `elicitation`, `semantic-diff`, `kata`.
- **Documents & exchange:** `init`, `import`, `export`, `draft-apply`, `ears-compile`.
- **Metrics & reports:** `dashboard`, `nfr-report`, `volatility`, `showcase`, `openapi-drift`, `fp-fn-report`.
- **Review process & notifications:** `review-status`, `review-notify`.
- **Rule packs:** `packs`.

Help for any command: `npx sa-kit <command> --help`.

</details>

## Traceability

SA-Kit finds requirement IDs in code and tests and builds a coverage graph without a separate test
management system:

```bash
npx sa-kit trace . --matrix          # requirement × test matrix (and AC × TC)
npx sa-kit trace . --gaps            # untested requirements, AC without TC, orphan tests, link cycles
npx sa-kit trace . --impact US-042   # transitive impact of changing a requirement
npx sa-kit trace . --since main      # impact for requirements changed since a git ref
npx sa-kit trace . --strict-trace    # explicit links only: @covers, verifies:, frontmatter, JUnit
npx sa-kit trace . --junit report.xml  # ingest a real test run (repeatable --junit)
```

Unstructured ID mentions in comments count as weak links by default; `--strict-trace` (or
`trace.strict: true`) accepts only explicit annotations and JUnit as coverage. See
[docs/INTEGRATION.md](docs/INTEGRATION.md) for `csv/html/xlsx/reqif` formats and details.

## Presets, collections and rule packs

Repositories following the ZooTicket conventions (`FR-NN`, `US-NNN`, `UC-<domain>-NN`, multiple
requirements per file, metadata in a header table) work out of the box:

```bash
npx sa-kit lint zooticket/docs/01-requirements --preset zooticket
# or in sa-kit.config.json: { "presets": ["zooticket"] }
```

Presets are `zooticket`, `speckit`, `openspec`, `gost` (the `--preset` flag is repeatable).
Collection mode (`collections.enabled` / `--collections`) splits a file into requirements at
`### FR-01 …` headings; the header-table adapter synthesizes frontmatter from the Status/Priority
table and the H1 ID when YAML frontmatter is absent.

Baseline pins current violations so CI fails only on new ones:

```bash
npx sa-kit lint --baseline-update  # write .sa-kit-baseline.json
npx sa-kit lint --baseline         # suppress already-recorded violations
npx sa-kit lint --fix              # add frontmatter, AC and negative-scenario skeletons
```

Custom rules need no code: declarative `SA-CUS-NNN` packs in the `customRules` config section or
JSON files (`packs`, example — [`spec/packs/example.json`](spec/packs/example.json)): regex
patterns over text, required headings, `field-pattern`, `value-range`, `required-relation`,
severity and overrides through the normal `rules` block. The catalog of ready packs is in
[docs/PACKS.md](docs/PACKS.md).

## Continuous integration

### GitHub Action

```yaml
name: Requirements gate
on:
  pull_request:
  push:
    branches: [main]

jobs:
  sa-kit:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write   # for SARIF upload
      checks: write            # for checks: 'true' (annotated Check Run)
      pull-requests: write     # for comment-on-pr
    steps:
      - uses: actions/checkout@v4
      - uses: DeadSno/sa-kit/action@v0.0.5
        with:
          paths: 'spec/**/*.md'
          preset: zooticket     # optional
          fail-under: '80'
          # comment-on-pr: 'true'
```

The Action produces SARIF and uploads it to code scanning, creates an annotated GitHub Check Run
(input `checks: 'true'`, `checks: write` permission), can post a summary comment to the PR and send
Slack notifications. The `version` input sets the npm `sa-kit` package version (default `0.0.5`)
independently of the action ref. All inputs and examples are in
[action/README.md](action/README.md).

### GitLab CI and Azure Pipelines

- **GitLab CI/CD component** — [`ci/gitlab-component/`](ci/gitlab-component/README.md):
  `sa-kit.sarif` and `sa-kit-report.json` artifacts, `--fail-under` gate.
- **Azure DevOps task** — [`ci/azure-task/`](ci/azure-task/README.md): SARIF into
  `$(Build.ArtifactStagingDirectory)` and a quality gate.
- Ready-made jobs: [`ci/gitlab-ci.example.yml`](ci/gitlab-ci.example.yml) and
  [`ci/azure-pipelines.example.yml`](ci/azure-pipelines.example.yml); reviewdog and Danger
  examples are also included.

For CI policies outside GitHub Actions, use the `sa-kit gate` command over a JSON report.

Besides SARIF, `lint --format` emits native issue formats `gitlab-codequality`, `codeclimate` and
`sonar` for GitLab Code Quality, CodeClimate and SonarQube (see
[INTEGRATION](docs/INTEGRATION.md#форматы-issue-отчётов-для-ci-f-901)); the repository also ships
[MegaLinter](ci/megalinter-sa-kit.example.yml) and [trunk](ci/trunk-sa-kit.example.yaml) descriptors.

## Editors and IDEs

| Editor | Channel | Capabilities | Guide |
|---|---|---|---|
| **VS Code** | Bundled extension (in-process) or external `sa-kit-lsp` | Diagnostics, QuickFix, host-model semantic review, coverage CodeLens, Diagnostics Explorer, definition/hover/references/rename, requirement extraction | [vscode-extension/README.md](vscode-extension/README.md) |
| **Neovim** | `sa-kit-lsp` via `vim.lsp.start` | Diagnostics, code actions, hover, navigation, `:SAKitSemanticReview` | [editors/neovim/README.md](editors/neovim/README.md) |
| **Zed** | LSP + native extension (WASM) | Diagnostics, navigation, quick-fix | [editors/zed/README.md](editors/zed/README.md) |
| **JetBrains** | LSP4IJ (`plugin.xml`) | Diagnostics, hover, definition/references, quick-fix, semantic review | [editors/jetbrains-lsp4ij/README.md](editors/jetbrains-lsp4ij/README.md) |
| **Obsidian** | Vault plugin → CLI | Lint the current note or the whole vault, Notice status | [editors/obsidian/README.md](editors/obsidian/README.md) |
| **Helix & any LSP client** | `sa-kit-lsp` over stdio | Full LSP feature set | [INTEGRATION](docs/INTEGRATION.md#lsp-клиенты-neovim-helix-zed-) |

The LSP provides `SA-STR-*` diagnostics, QuickFixes, definition, hover cards, references and
workspace-wide ID rename (including mentions in code and tests), folding, document/workspace
symbols, completion and CodeLens. The VS Code extension exposes a subset (no `documentSymbol`,
`foldingRange`, `completion` or `workspaceSymbol` — those require the full `sa-kit-lsp`). Config
comes from `sa-kit.config.json`; preset and collections can be passed via `initializationOptions`
(`preset`, `collections`). `.md`/`.adoc` files larger than 512 KB are split into `#chunk-N` parts
across all channels; see [ARCHITECTURE](docs/ARCHITECTURE.md) and
[INTEGRATION](docs/INTEGRATION.md) for details.

## AI agents and spec-driven workflows

- MCP clients: Cursor, OpenCode, Claude Desktop, DeepSeek-harness and any other client — see
  [INTEGRATION](docs/INTEGRATION.md).
- [Spec Kit](https://github.com/github/spec-kit): the
  [`spec-kit-extension/`](spec-kit-extension/README.md) adds a `speckit.sa-kit.lint` gate to the
  `after_specify` hook.
- Conventions for **BMAD-METHOD, Agent OS, Claude Code skills, Continue and Aider** live in
  [spec-driven/](spec-driven/README.md): the same objective `sa-kit lint` gate with 0/1/2 exit-code
  interpretation.

## Documentation

| Document | Contents |
|---|---|
| [docs/README.md](docs/README.md) | **Documentation hub and map** (audiences, links, conventions) |
| [docs/RULES.md](docs/RULES.md) | Full catalog of 65 rules with Bad/Good examples and config keys |
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | MCP, LSP, editors, CI, import/export, trackers, configuration |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | core / CLI / MCP / LSP architecture and ADRs |
| [docs/PACKS.md](docs/PACKS.md) | Declarative rule packs and the ready-pack catalog |
| [docs/BENCHMARK.md](docs/BENCHMARK.md) | Live-corpus runs, precision/recall and performance |
| [docs/STABILITY.md](docs/STABILITY.md) | Stability contract: rule IDs, reports, config, exit codes, MCP/LSP |
| [docs/LISTINGS.md](docs/LISTINGS.md) | Publishing checklist for npm, marketplaces and catalogs |
| [CHANGELOG.md](CHANGELOG.md) | Release and development-pass history |
| [ROADMAP.md](ROADMAP.md) | Open tasks and known limitations |
| [CONTRIBUTING.md](CONTRIBUTING.md) · [MAINTAINERS.md](MAINTAINERS.md) | How to contribute and who maintains the project |

## Development

You need Node.js ≥ 22.12 and [pnpm](https://pnpm.io/) 10 (the version is pinned in
`packageManager`). The full contributor checklist and how to add a rule live in
[CONTRIBUTING.md](CONTRIBUTING.md).

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm test && pnpm build
node dist/cli/index.js lint spec/examples/good/auth-login.md
```

Before opening a PR, also run the physical tests (`node scripts/cli-physical-test.mjs` and the
other `scripts/*-physical-test.mjs`); they exercise the real CLI, MCP, LSP, Action and channel
parity on temporary fixtures.

The project needs maintainers and helpers in every area — core/rules, MCP/LSP, VS Code,
traceability, docs and demos: see [MAINTAINERS.md](MAINTAINERS.md).

## License

[MIT](LICENSE) © Vladislav “DeadSno” and contributors. If SA-Kit helps your team, please star the
project on [GitHub](https://github.com/DeadSno/sa-kit) and tell your colleagues about it.
