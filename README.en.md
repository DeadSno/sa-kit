# SA-Kit

**System Analysis as Code** — a Markdown requirements linter: it deterministically checks
requirement structure (IDs, the user-story triad, acceptance criteria, vague words in RU+EN+DE+FR),
and delegates semantics to your host LLM (Cursor / OpenCode / any MCP client) or an external
provider (OpenAI-compatible APIs, Anthropic, local Ollama, CLI agents). It builds
requirement → test traceability by ID.

Prototype version: **0.0.5**. Node ≥ 22.12.

![SA-Kit demo](assets/demo.svg)

## Quick start

```bash
npx sa-kit lint spec/**/*.md        # structural check, no network or keys
npx sa-kit init --type user-story   # template into spec/user-story.md
npx sa-kit trace .                  # requirement → tests by ID
```

Exit codes: `0` — clean, `1` — errors or score below threshold, `2` — config/IO/internal error.

## MCP: semantics via the host model

SA-Kit needs no API keys: the `sa_semantic_start` / `sa_semantic_submit` MCP tools give
your Cursor/OpenCode model a prompt and a JSON schema, and the result is validated against
the document text (anti-hallucination via `evidenceQuote`). There are 17 MCP tools in total:
structural linting and batch semantics, drafts (`sa_draft_start`/`sa_draft_submit`),
traceability (`sa_trace_requirements`/`sa_trace_impact`/`sa_trace_gaps`/`sa_trace_matrix`),
fix plans and baselines, tracker sync (`sa_sync_jira`) and templates (`sa_init_template`);
prompts `review-requirement` and `analyst-interview`. Ready-made config snippets are in
[`docs/INTEGRATION.md`](docs/INTEGRATION.md).

Structural checks (`sa_lint_structural`) run fully locally and offline; the default
`privacy: "local-only"` forbids network calls from sa-kit itself.

## What is checked

Rules `SA-STR-001…056`: ID presence and format (`US-042`), duplicate IDs in the workspace,
required frontmatter fields, the "role → goal → benefit" triad (RU, EN, DE, FR), vague words
from RU/EN/DE/FR dictionaries, acceptance criteria (including measurability), negative scenarios,
broken references to other requirements (including relation-type checks), TODO/TBD,
compound requirements with multiple imperatives in one sentence (028),
project glossary terms (029, when `glossary` is configured),
values with units but no tolerance or bound (030),
superfluous infinitives ("be able to / try to") instead of a direct action verb (031),
negative requirement statements instead of a positive measurable bound (032),
indefinite temporal expressions without a numeric bound (033),
unmeasurable NFRs without a threshold/metric (034, `nfr` documents only),
registry entries without an owner, overdue, or ADRs without requirement links (035, `registry` documents only),
acceptance-criteria items without test coverage (036, only with `--with-trace` tracing),
Mermaid diagrams with dangling IDs or unbalanced brackets (037),
glossary terms without a definition or with conflicting definitions (038),
cross-document contradictions "must" vs "must not" on the same predicate (039),
PlantUML/Graphviz diagrams with unclosed blocks or unbalanced brackets (040),
incomplete Gherkin scenarios without When/Then (041),
use cases without alternative flows or exceptions (042),
cross-document numeric contradictions for the same parameter (043, units normalized),
incomplete structured NFR schema metric/measurement/conditions/window (044, when fields are declared),
Mermaid state diagrams with unreachable or dead-end states (045),
BPMN blocks without process/startEvent/endEvent, with duplicate IDs or dangling sequenceFlow (046),
business goal or requirement source (047, only with `requirements.requireBusinessGoal`),
data model/ER with invariants (048), DFD diagrams (049), truth/decision tables (050),
scenario aspects — boundaries/authorization/concurrency/pre- and postconditions (051, opt-in
`requirements.requireScenarioAspects`), UML sequence diagrams (052), UML class diagrams (053),
explicit positive and negative scenario branches (054, opt-in `requirements.requireScenarioBranches`).
Semantic rules `SA-SEM-*`: ambiguity, contradictions, unmeasurability, incompleteness —
never `error` by default.

Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Config: `sa-kit.config.json`
(example — `sa-kit.config.example.json`), secrets only via the `SA_KIT_LLM_API_KEY` env var.
Report language: set `locale: "en"` in the config (default `ru`) — built-in
rule messages are translated in all formats (text/csv/html/json/sarif).

## Presets and collection documents

Repositories with ZooTicket conventions (`FR-NN`, `US-NNN`, `UC-<domain>-NN`, requirements
as collections in one file, metadata header tables) work out of the box:

```bash
npx sa-kit lint zooticket/docs/01-requirements --preset zooticket
# or in sa-kit.config.json: { "presets": ["zooticket"] }
```

Collection mode (`collections.enabled` / `--collections`) splits a file into requirements
by section headings `### FR-01 …`; the header-table adapter synthesizes frontmatter from
the "Status/Priority" table and the ID in H1 when YAML frontmatter is absent.

Baselines (`--baseline-update` / `--baseline`) pin current violations so only new ones fail;
`--fix` adds frontmatter/criteria/negative-scenario skeletons. The GitHub Action with SARIF
annotations is in [`action/`](action/README.md); the `speckit`/`openspec` presets and
`init --target` target spec-driven pipelines (see [`docs/INTEGRATION.md`](docs/INTEGRATION.md)).
Live-corpus run numbers are in [`docs/BENCHMARK.md`](docs/BENCHMARK.md).
Stability contract (rule IDs, reports, config, packs, exit codes, MCP/LSP) is in [`docs/STABILITY.md`](docs/STABILITY.md).

Custom rules without code: declarative rule packs (`SA-CUS-NNN`) in config
(`customRules`) or JSON files (`packs`, example — `spec/packs/example.json`):
regex patterns over text and required headings, severity, and overrides via normal
`rules` settings.

Besides `lint`/`trace`/`init`/`generate-tests`/`graph`/`doctor`/`rules`, the CLI includes
`dashboard` (trends from run history), `gate` (declarative CI policies), `draft-apply`
(apply confirmed drafts), `import` (openapi/doorstop/strictdoc/sphinx-needs/reqif/docx/
xlsx/pdf), `export` (reqif/jira), `nfr-report` (NFR gaps by quality attribute) and
`interview` (analyst questions from diagnostics). `lint` accepts role and domain
profiles and lifecycle gates (`--role`, `--domain`, `--gate`); `trace` offers a
requirement×test and AC×TC matrix (`--matrix`), coverage gaps (`--gaps`), transitive
impact (`--impact`, `--since`), a graph baseline and coverage feedback
(`--coverage-feedback`). Details and examples are in [`docs/INTEGRATION.md`](docs/INTEGRATION.md).

## LSP

`sa-kit-lsp` is a language server for any LSP client (Neovim, Helix, Zed, etc.):
SA-STR-* diagnostics, QuickFixes, definition, hover cards, folding by section,
references and ID rename across the corpus (including mentions in code and tests). Config
is the project's `sa-kit.config.json`; preset/collection mode can be passed via
`initializationOptions` (`preset`, `collections`; `failUnder` does not affect the LSP exit code).
For VS Code there are two independent modes: the bundled `vscode-extension/` extension
(runs in-process when `sa-kit.config.json` is present) and connecting `sa-kit-lsp` through
an LSP client. Both channels collect inputs via `config.include` through the shared
`WorkspaceContext` (.md/.adoc >512 KB are split into `#chunk-N` parts; other files >512 KB are skipped with a warning in Output/log); the extension
provides a subset of LSP features: diagnostics/quick-fix (including semantic `suggestion`),
definition, hover, references, rename, coverage CodeLens, the Diagnostics Explorer and
requirement extraction; `documentSymbol`/`foldingRange`/`completion`/`workspaceSymbol`
are available only via `sa-kit-lsp`.

## Development

Maintainers and helpers in all areas are welcome — see [`MAINTAINERS.md`](MAINTAINERS.md).

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm test && pnpm build
node dist/cli/index.js lint spec/examples/good/auth-login.md
```

Russian README: [`README.md`](README.md).
