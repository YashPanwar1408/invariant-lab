# Rule quality, minimal failures, benchmarks and MCP

Run commands from the project root after `npm ci`. The core evaluator, reduction and benchmark logic are local and do not require an AI service. The content example needs no database or external API; inventory live cases start a local PostgreSQL fixture.

## Quick path through a real application example

```powershell
npm run workflow:content
```

This executes synthetic-input content ingestion, records faulty and corrected runs, generates a project quality suite, reduces the known failure, exports a usable regression bundle and runs its fresh-state test against both summaries. The deliberately faulty analytics summary counts a retry twice. The worker still stores one transcript per logical import. The example verifies that the fresh test fails against the faulty summary and passes against the corrected one. Studio then opens on a loopback URL. Its **Rule quality** page shows the generated suite, and the failed run's **Minimal failure** tab shows the retained rule, point and operands.

The generated regression bundle is printed by the demo. To run its tests yourself, substitute that path:

```powershell
node --test PATH_TO_BUNDLE/historical.test.mjs
$env:INVARIANTLAB_CONTENT_VARIANT = 'incorrect'
node --test PATH_TO_BUNDLE/regression.test.mjs  # expected exit 1
$env:INVARIANTLAB_CONTENT_VARIANT = 'corrected'
node --test PATH_TO_BUNDLE/regression.test.mjs  # expected exit 0
Remove-Item Env:INVARIANTLAB_CONTENT_VARIANT
```

The historical test self-checks the saved failing fixture. The regression test executes the content worker anew through the installed package's observation provider. A passing historical test alone says nothing about current application code.

## Project-owned quality suites

Use the generated content suite path printed by the demo as an example or [the inventory suite](../examples/quality.inventory.json) as a static template. A version-1 suite declares `kind: "quality-suite"`, a project and scenario, unique rule definitions and named valid/invalid cases. Each case source is either:

- `recorded-run` with `runId` in the selected history. The project and scenario must match the suite. The source run may contain live measurements or a labelled static example.
- `synthetic` with a description and named observations (`point`, positive `occurrence`, `phase`, `metrics`). Synthetic values must be labelled; no transaction execution is implied.

All cells use the normal evaluator. A FAIL in an invalid case is detection only if that rule passes every valid reference. A FAIL in a valid case is a false alarm. An inconclusive cell is not counted as a catch. The report lists caught/missed invalid cases, false alarms, rules that never detect any supplied invalid example, inconclusive cases, and the expression/operands and observation behind each cell. Its conclusions apply only to the provided cases.

```powershell
node dist/cli.js quality-suite PATH_TO_SUITE.json .invariantlab/runs
node dist/cli.js quality-suite PATH_TO_SUITE.json .invariantlab/runs --format json
node dist/cli.js studio --quality PATH_TO_SUITE.json
```

`quality-suite` returns 0 if all valid and invalid cases are decisively covered, 1 for missed cases or false alarms, and 4 if any case is inconclusive. The original `quality` command and YAML suite remain compatible. Without `--quality`, Studio shows the bundled synthetic inventory suite and the latest generated content suite. A stale automatically discovered suite is reported as a catalog notice; an explicitly supplied invalid suite is an input error. Users can supply their own suite file without editing Studio code.

## Reduce and export a failure

Choose a saved failed rule's point and occurrence from Studio or `results.json`:

```powershell
node dist/cli.js reduce RUN_ID --rule content.completed-once --point after-retry --occurrence 1
node dist/cli.js regression RUN_ID --rule content.completed-once --point after-retry --occurrence 1 --provider content
```

Both commands accept a run ID in the default `.invariantlab/runs` catalog or an explicit `run.json` path. `--root` selects another history; `--out` selects a fresh output parent. `reduce` writes `minimal.json` to a new UUID directory under `.invariantlab/reductions`. `regression` writes `evidence.json`, a self-checking `historical.test.mjs`, a fresh-state `regression.test.mjs`, an `observation-provider.mjs` and instructions to a new UUID directory under `.invariantlab/regressions`. `--provider content` fully wires the shipped content example. The default `starter` provider deliberately throws until you replace it with a real integration read, so it cannot silently pass by loading old JSON. The bundle directory is never reused and the original run is never modified.

Reduction is deterministic and bounded to four evaluations. It retains one rule, one identified observation, its provenance, and only the metric operands needed for that comparison. It records the original and reduced sizes and an explicit old-index to new-index mapping. Each accepted reduction is re-evaluated against the same failure status, expression, actual and expected operands. This is **structural reduction of saved observations**, not a reproduction or minimization of live application execution. The regression test is the separate live check after a fix.

## InvariantBench v1

```powershell
npm run benchmark
node dist/cli.js benchmark examples/invariantbench.v1.json --repetitions 2
```

The [versioned target manifest](../examples/invariantbench.v1.json) separates expected outcomes from observed results. By default the command runs one repetition, with a bounded maximum of five. It writes `result.json` and `summary.txt` to a new UUID directory under `.invariantlab/benchmarks` and prints the summary. The result records suite version, tool version, Node/PostgreSQL versions, actual repetitions, source type, every observed status, target match, receipt check and replay result. Denominators are execution counts after repetition. Replay is attempted only for inventory runs with controlled fixture replay; content retry is an executed worker case without generalized replay. The missing metric is an offline assertion case. The suite reports known invalid cases caught/missed, false alarms on valid references and inconclusive outcomes separately.

The [RC benchmark](bench-rc.json) ran once on Windows x64 with Node 24.21.0 and PostgreSQL 18.4: 8/8 targets matched, 3/3 invalid cases caught, 0/4 false alarms, 1/8 inconclusive, 5/5 eligible replay matches. These are measurements from that execution, not future targets or statistical guarantees. Rollback and lost acknowledgment are verified as receipts in separate live recovery runs. The stale and miscounted inventory variants remain **reporting defects**; synthetic quality examples with negative stock or overselling are not claims about the live checkout transaction.

## Read-only local MCP server

The stdio server uses the official [TypeScript MCP SDK v2](https://github.com/modelcontextprotocol/typescript-sdk) packages pinned at 2.4.0. The [SDK's server example](https://github.com/modelcontextprotocol/typescript-sdk#L303-L327) uses `McpServer`, registered tools and `StdioServerTransport`; the server follows that API. Configure your MCP client to launch:

```powershell
node D:/InvariantLab-Studio/dist/cli.js mcp --root D:/InvariantLab-Studio/.invariantlab/runs
```

Use absolute paths appropriate to your checkout. The root must exist. Available read-only tools are `list_runs`, `failed_rules`, `explain_observation`, `compare_runs` and `minimal_failure`. Arguments are validated; only cataloged run IDs are accepted; responses are capped at 24 KiB; history is bounded by Studio's 100-run/16 MiB catalog; symlinks/junctions escaping the root are rejected. The server never accepts arbitrary file paths, SQL or shell commands from an MCP call. Protocol messages use stdout and diagnostics use stderr. A real SDK client/server handshake and tool calls are covered by the test suite. The MCP interface exposes local evidence to a developer or coding assistant; verdicts still come from the executable evaluator.

MCP can reveal measurements from the explicitly selected root to the connected local client. Choose a root containing only runs you intend that client to inspect. The adapter does not provide authentication or a network listener.
