# InvariantLab 0.3.0-alpha.2

[Five-minute quick start and 90-second walkthrough](docs/walkthrough.md) | [Architecture](docs/architecture.md) | [RC verification](docs/release-qualification.md) | [Changes](CHANGELOG.md) | [Contributing](CONTRIBUTING.md) | [Security](SECURITY.md) | [License](LICENSE)

Extract the source ZIP into a new folder and run `npm ci`. To install the tarball into an application use `npm install "D:/InvariantLab-Studio/release/0.3.0-alpha.2/invariantlab-local-0.3.0-alpha.2.tgz"` and `npm exec -- invariantlab --help`. Use `npm exec -- invariantlab doctor` to check Node and the selected demo database. Saved history and bundled samples need no database.

**Which business rules would catch a regression in your backend?** InvariantLab runs a local inventory scenario, records what PostgreSQL observed, and shows which assertions detected a defect. You can also bring numeric observations from your own integration tests or capture a one-row summary view from a test database.

## Quick start: record an application and compare its fix

Use Node.js 22.13+ and npm. In PowerShell, from this existing project folder:

```powershell
npm ci
npm run workflow:content
```

Open the loopback Studio URL printed in the terminal. This command builds the source, executes a content ingestion worker twice, saves `local-incorrect` and `local-corrected` runs, generates a recorded quality suite, minimizes the failed assertion, exports a regression bundle, verifies its fresh-state test against both faulty and corrected summaries, then starts Studio. Open **Rule quality** to see which assertions caught the bad retry, and inspect the failed run's **Minimal failure** tab. Search for `content-api` and select **Compare this run** to see the fix. Both application runs appear alongside your saved inventory history. Stop Studio with Ctrl+C. Subsequent executions add new runs without replacing earlier ones; no database, API keys, paid service or LLM is needed for this example.

To execute and save the example without starting Studio:

```powershell
npm run demo:content
```

The worker accepts two logical imports with synthetic Shorts/Reels transcripts, processes them, then processes a redelivery of the first import. The transcript store remains deduplicated. The deliberately **incorrect analytics summary** counts processing attempts as completed jobs: `content.completed-once` fails at `after-retry`, with actual `jobsCompleted=3` and expected `uniqueLogicalImports=2`. The weak `content.nonnegative` rule still passes. All rules pass with the corrected summary. Transcript inputs are static synthetic data; every recorded measurement is captured from executed worker code. Like both inventory variants, this demonstrates a **reporting defect**, not corrupted transactional storage. It does not prove arbitrary worker concurrency safety.

See [application recording](docs/application-evidence.md) for the TypeScript API, JSON contract, safe writes and comparison semantics. [Quality, reduction, benchmark and MCP](docs/quality-reduction-benchmark-mcp.md) covers this milestone's commands and limits. [ROADMAP](ROADMAP.md) maps implemented capabilities to verification commands.

## Open InvariantLab Studio

Studio reads v0.1 and v0.2 inventory artifacts and version-1 application runs. From the new project directory, install dependencies with `npm ci` and start Studio with `npm run studio`. Open the loopback URL printed in the terminal. Studio reads saved files and works without starting PostgreSQL.

If that directory no longer exists, restore the history from backup or run `npm run studio -- --samples` to view examples. Bundled samples do not reconstruct deleted runs.

If your previous installation is in `D:\InvariantLab`, extract this release into a separate folder, open PowerShell in the new folder containing `package.json`, and point Studio at the original history:

```powershell
npm ci
npm run studio -- "D:\InvariantLab\.invariantlab\runs"
```

- **Run history** shows the outcome distribution, frequent rule failures and a searchable history. Select a run by scenario name or by clicking a segment in the outcome chart.
- **Run inspector** shows rule verdicts, actual and expected values, database snapshots, transaction order and an execution trace filterable by operation.
- **Compare runs** compares compatible projects, scenarios and rules at named observation points and occurrences. Choose the faulty run under **Before** and the corrected run under **After** to see recovered rules and measurement changes. Added or removed observations stay visible; incompatible pairs explain why comparison is unavailable. Legacy inventory runs also require identical scenario configuration. The comparison describes observed differences. It does not establish what caused them.
- **Rule quality** evaluates named valid and invalid cases with the same assertion evaluator. It shows a case-by-rule matrix, what was caught or missed, false alarms, inconclusive evidence and each selected cell's expression and operands. The content demo creates a suite from executed runs; the bundled inventory suite is explicitly synthetic. Use `--quality PATH_TO_SUITE.json` to inspect your own suite.
- **Minimal failure** retains one failed rule, its identified observation, provenance and operand metrics, with original/reduced sizes and an explicit observation-index mapping. It reduces saved evidence; live application execution is checked separately by the exported regression test.

Studio reads `.invariantlab/runs` in the working directory by default. A fresh project shows clearly labelled bundled samples until you record a run. Use **Refresh runs** to reread the folder after executing a scenario. An explicitly selected empty folder displays an empty history.

```sh
npm run studio -- --samples
npm run studio -- --port 4173
npm run studio -- --export studio-snapshot.html
```

The export creates a new standalone HTML file containing the displayed evidence. Open it offline or share it with a teammate who should see those metrics. Its data is fixed at export time. Stop the local server with Ctrl+C. Studio reads immediate run subdirectories, checks each artifact and reports incompatible or duplicate files. A catalog includes up to 100 runs within a 16 MiB data budget, with recent files prioritized by modification time. Incomplete runs can be reloaded after their writes finish.

## Run the demo

Use Node.js 22.13 or later and npm. From the extracted project directory, run the following in PowerShell, Terminal, or Bash.

```sh
npm ci
npm run demo
npm run quality
npm test
```

The first command installs dependencies and compiles the TypeScript source. The demo starts a private Express listener and a temporary PostgreSQL server under your user account. It prints four paths to standalone HTML reports and cleans up the database. Open any report in a browser. Once dependencies are installed, these commands run locally without API keys or cloud services.

| Run | What happens | Expected result |
| --- | --- | --- |
| Miscounted sales | Two customers request the last unit. One purchase succeeds and one is declined. The reporting query counts both receipts as sales. | The nonnegative-stock check passes. Capacity and accounting fail. |
| Replay | Both requests reach their checkpoint. The runner admits them to the transaction in the previously recorded lock order. | The same customers get the same outcomes and the same checks fail. |
| Stale report | The inventory report reads the original stock quantity after the sale. | The accounting rule catches the stale quantity. |
| Corrected report | The report counts confirmed sales and reads the current stock row. | All three rules pass. |

Both defects are in the application's SQL reporting layer. The checkout transaction protects stock in every variant. The negative-stock and oversold examples in the quality suite are explicitly labelled **synthetic observations**. The working alpha covers a smaller scope than the full InvariantLab design.

## Saved reports

Both inventory and application recordings support text, JSON, HTML and JUnit: `node dist/cli.js report PATH_TO_RUN/run.json --format html`. Rendering exits 0 for compatibility; add `--check` to return the recorded business verdict (1 FAIL, 4 INCONCLUSIVE). Invalid input exits 2 and execution errors exit 3. See [reporting](docs/reporting.md).

The release has three routes: install the local CLI/SDK tarball, build from source, or host the [selected static Studio demo](docs/static-demo.md). Only the local installation executes application code, faults or database operations.

## Use the CLI

```sh
node dist/cli.js init
node dist/cli.js validate invariantlab.yaml
node dist/cli.js test invariantlab.yaml
node dist/cli.js test examples/recovery.yaml
node dist/cli.js test examples/inventory.yaml --variant all-receipts
node dist/cli.js quality examples/inventory.yaml examples/quality.yaml
node dist/cli.js assess examples/observations.json
```

The deliberate failing run exits with code 1 and prints a new artifact directory. Substitute its actual path in the commands below.

```sh
node dist/cli.js replay PATH_TO_RUN/run.json
node dist/cli.js report PATH_TO_RUN/run.json --format html
node dist/cli.js assess PATH_TO_RUN/observations.json --rule inventory.capacity
```

Each run writes the validated scenario, ordered transactions, individual outcomes, runtime versions and trace to `run.json`. The same directory contains independently checkable `observations.json`, per-assertion `results.json`, `junit.xml` and a self-contained `report.html`. Report rendering works offline. Use `--out DIRECTORY` to change the destination for live runs.

| Exit | Meaning |
| --- | --- |
| 0 | Checks passed, demo met its expected outcomes, or requested report was rendered |
| 1 | Rule violation or failed quality suite |
| 2 | Invalid input or unknown command |
| 3 | Execution, service or filesystem error |
| 4 | Inconclusive checks, divergent replay, or interrupted live run |

A reproduced failing run still exits with 1. If any checked rule fails, the run fails even when other rules are inconclusive. Missing observations or null/missing metrics are visible in the finding for the affected rule.

## Use your own backend

**From an existing test suite.** Export the observed totals and rule definitions in the format shown in `examples/observations.json`. Run `assess` to check them in CI. Comparisons support integer constants and other named metrics. JUnit groups all observation points under each stable rule ID.

To save a named Studio run, supply explicit observation identities and provenance as shown in [the recording guide](docs/application-evidence.md):

```powershell
node dist/cli.js record examples/content-evidence.json --project content-api --scenario transcript-import --build local-before
```

That file is labelled static example evidence and deliberately fails with exit 1; the run is still saved. Your integration tests should use `recordEvidence` to capture real measurements.

```sh
node dist/cli.js assess examples/observations.json --format junit
```

**From PostgreSQL.** Point `INVARIANTLAB_OBSERVE_DB` at a test database using a role with SELECT access to your summary view. Edit `examples/ledger-view.yaml` to name the view and integer columns. The adapter reads one summary row inside a read-only transaction and saves just the selected metrics and rules. Pick a new output filename for every capture. A null metric becomes an inconclusive check.

```sh
node dist/cli.js snapshot examples/ledger-view.yaml observed-ledger.json
node dist/cli.js assess observed-ledger.json --rule ledger.balanced
```

Capture the same view directly into Studio history using a SELECT-only test role. Set `INVARIANTLAB_OBSERVE_DB` in your local environment (never in source control). Omit the standalone output filename when recording a named run:

```powershell
node dist/cli.js snapshot examples/ledger-view.yaml --project ledger-api --scenario posting --build local-before
```

The named snapshot includes view/column provenance and captured measurements. It never saves the connection URL, database credentials or invented database versions. Snapshot failures use a generic diagnostic to avoid echoing driver errors containing credentials. Existing two-filename snapshot and `assess` commands remain supported.

**From JavaScript or TypeScript.** The package exports `recordEvidence(input, options)`, `recordView(pool, config, options)`, `assessEvidence(input)`, `checkpoint(label)`, `withCheckpoints(listener, operation)` and versioned input schemas. Recording returns the status, findings, run and artifact directory; rule failure does not throw. The checkpoint SDK uses Node's asynchronous operation context. By default a checkpoint returns immediately. For a local install in another project, run `npm pack` here and install the resulting tarball there. `npm run test:package` packs and installs into a separate temporary consumer, compiles its TypeScript, records through the installed API and exports Studio through the installed CLI. Installation prefers the npm cache and downloads missing dependencies; use `npm run test:package -- --offline` when the dependency cache is fully populated. Recording and Studio need no network after installation.

```js
import { assessEvidence } from "invariantlab-local";

const result = assessEvidence({
  version: 1,
  rules: [{
    id: "ledger.balanced", description: "Debits equal credits",
    phase: "after-run", left: "debits", op: "eq", right: "credits"
  }],
  observations: [{phase: "after-run", metrics: {debits: 250, credits: 240}}]
});
console.log(result.status, result.findings[0].actual); // FAIL 250
```

## What the quality check measures

The suite feeds named valid and invalid observations into the same assertion evaluator used by live tests. A rule gets credit for detecting an invalid example only if it passes every valid reference. The CLI shows each rule against each case. It returns a failing exit code for a missed invalid case, a false alarm on a valid case or an inconclusive evaluation. Coverage applies to the cases in the supplied suite.

## Use Docker for the database

The default demo uses the architecture-specific PostgreSQL binary from npm. Install optional dependencies and allow the binary package's symlink setup script. Run under a regular user account. This candidate was exercised on Windows x64. Linux is configured in CI. If your machine lacks a compatible binary or blocks its execution, use Docker Compose and set the demo connection variable before running the same commands.

```sh
docker compose up -d --wait
```

PowerShell:

```powershell
$env:INVARIANTLAB_DEMO_DB = "postgresql://invariantlab:local-demo-only@127.0.0.1:55432/invariantlab_demo"
npm run demo
```

Bash:

```sh
export INVARIANTLAB_DEMO_DB=postgresql://invariantlab:local-demo-only@127.0.0.1:55432/invariantlab_demo
npm run demo
```

The Compose service uses a temporary filesystem. Stop it with `docker compose down`. Each live scenario creates and removes a fresh randomly named schema in the dedicated demo database. The separate `snapshot` command uses its own connection variable.

## Project guide

- `docs/design.md` explains the scheduler, transaction guarantees, replay boundary and demo walkthrough.
- `src/` contains the TypeScript source. `npm ci` builds `dist/` from source; the installable tarball already includes compiled output.
- `examples/` contains two runnable scenarios, quality fixtures and examples for external observations.
- `.github/workflows/reliability.yml` runs the suite and defines one pull request check per inventory rule.
- `sample-run/` in the source download contains captured evidence from an executed failing reference exercise and its corrected counterpart.

The alpha supports the included live HTTP fixture and application-owned observations. Saved-evidence reduction and read-only MCP are included. Cross-process checkpoint transport, live failure minimization and a public npm release are future work. Source code is licensed under Apache 2.0.
