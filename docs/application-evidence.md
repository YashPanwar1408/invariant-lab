# Recording application evidence

InvariantLab evaluates supplied integer measurements with the existing rule evaluator. It does not infer measurements, application correctness, execution schedules or causal explanations. A run is an immutable record of the rules and evidence supplied by an application test or the PostgreSQL adapter. Core execution and Studio work offline after installation.

## TypeScript integration

Install the local tarball in your application with `npm install D:\InvariantLab-Studio\invariantlab-local-0.3.0-alpha.1.tgz` after running `npm pack` in this repository. In an existing integration test, call the recorder after your application operations complete:

```ts
import { recordEvidence } from "invariantlab-local";

// Your test executes the imports/retry and reads the application's summary.
const summary = await application.readImportSummary();
const recorded = await recordEvidence({
  version: 1,
  rules: [{
    id: "content.completed-once", description: "Every drained import completes once",
    phase: "after-run", left: "jobsCompleted", op: "eq", right: "uniqueLogicalImports"
  }],
  observations: [{
    point: "after-retry", occurrence: 1, phase: "after-run",
    metrics: {
      jobsCompleted: summary.completed,
      uniqueLogicalImports: summary.logicalImports
    },
    provenance: {
      kind: "integration-test", source: "transcript-import integration test",
      capturedAt: new Date().toISOString()
    }
  }]
}, {
  project: "content-api", scenario: "transcript-import", build: "local-before",
  out: ".invariantlab/runs"
});
// Persist first, then fail the test if required. Inconclusive is not success.
if (recorded.status !== "PASS") throw new Error(`${recorded.status}: ${recorded.directory}`);
```

`application` above represents your application API, not an InvariantLab API. See [the executed worker example](../examples/content-ingestion/run.mjs) for a fully runnable integration.

The recording function validates before writing and returns `{ run, directory, status, findings }`. Failed or inconclusive assertions are results, not exceptions. Invalid input and filesystem failures throw. Numeric values must be finite safe integers; `null` and absent metrics are retained as missing evidence and evaluate to `INCONCLUSIVE`. Missing rule phases are also inconclusive. Any failure takes precedence over inconclusive findings in the overall verdict. Rules apply to every observation in their phase.

## Versioned format

Application input has `version: 1`, `rules`, and ordered `observations`. Every observation carries:

| Field | Meaning |
| --- | --- |
| `point` | Stable semantic point, such as `after-retry`; do not use a fresh UUID |
| `occurrence` | Positive integer identifying a repeat of that point; supplied explicitly by the test |
| `phase` | `before-run`, `after-batch` or `after-run`, selecting applicable rules |
| `metrics` | Named safe integers, nulls or omitted measurements |
| `provenance` | Source kind, source identity and capture timestamp |

Point/occurrence pairs must be unique in a run, even across phases. The ordered array records capture order but does not imply a transaction schedule. When repetitions may be skipped, preserve their semantic occurrence numbers across runs; do not renumber based on the observations that happened to arrive. Prefer distinct point names when repetitions have different meanings.

Provenance is either `integration-test` or `static-example` with `source` and `capturedAt`, or `postgres-view` with `schema`, `view`, `columns` and `capturedAt`. Never put passwords, connection strings, API keys or transcript contents in provenance/build labels. Source labels are caller-supplied claims, not cryptographic attestations. The PostgreSQL adapter generates its own provenance and never serializes connection details.

Saved `run.json` adds `kind: "application-evidence"`, a fresh UUID `id`, UTC `created`, `project`, `scenario`, and optional `build`. This is a separate discriminated contract from legacy `builder: "inventory-fixture/1"` version-1 files. Existing inventory files require no migration. Application runs intentionally have no fixture variant, trace, HTTP receipts, schedule, Node version or PostgreSQL version. Studio recomputes results from supplied rules and observations when opening a run.

`results.json` includes the verdict and every finding, with rule ID, phase, zero-based source observation index, named point/occurrence, actual and expected numeric values, and `actualOperand`/`expectedOperand` (metric names or a constant). Missing values are `null`. The run includes all source rules and observations needed to recompute the verdict.

## CLI and read-only PostgreSQL

```powershell
node dist/cli.js record examples/content-evidence.json --project content-api --scenario transcript-import --build local-before
node dist/cli.js snapshot examples/ledger-view.yaml --project ledger-api --scenario posting --build local-before
```

`record` accepts JSON or YAML in the application input contract. The sample JSON is deliberately static and failing. `snapshot` obtains its connection only from `INVARIANTLAB_OBSERVE_DB`. Use your own view config with a role having schema USAGE and SELECT access to the view. The adapter starts a repeatable-read, read-only transaction, sets a statement timeout and requires exactly one row of safe integer columns. Null columns stay inconclusive. It requires no table creation or writes. Connection credentials are excluded from artifacts and CLI diagnostics. `recordView(pool, config, options)` exposes the same path to tests that already own a pool.

Both named recording commands print the artifact directory and exit 0 for PASS, 1 for FAIL, 4 for INCONCLUSIVE, 2 for invalid input, and 3 for execution/write errors. The legacy `snapshot <view.yaml> <file.json>` workflow still saves assess-compatible observations. Legacy `report` and `replay` remain inventory-only; inspect application evidence in Studio or read its results JSON. Portable Studio export supports both artifact kinds.

## Persistence and comparison

Each invocation gets a fresh UUID, writes private JSON files with exclusive creation in a `.pending-<UUID>` directory, flushes/closes both files and publishes by a same-filesystem directory rename. Simultaneous tests never share a destination. An exception cleans only that invocation's staging folder. Abrupt process termination can leave staging folders; Studio ignores them. Existing runs and sample artifacts are never overwritten. This protects against interrupted processes; it is not a guarantee against storage-device failure or power loss on every filesystem.

Studio shows old and new runs together. Pairing requires the same artifact kind, project, scenario and complete rule definitions. Rule ordering does not matter; changed expressions, descriptions, added or removed rules make a pair incompatible. Legacy fixture pairs additionally require the same full scenario configuration. Application build labels may differ.

Observations are matched by phase, point and explicit occurrence, never array position. Each rule's findings use that same key plus rule ID. Reordered points still match. Added/removed points appear on only their own side; missing metrics remain inconclusive; a missing row is not counted as a resolved failure. With no observations on one side, the UI shows absent evidence. Nonempty runs with no shared points are incompatible. Studio displays the reason when an incompatible pair is selected. Metric differences are shown per matching point. Imported observations never become invented trace events.

History currently loads at most 100 runs / 16 MiB, with a 3 MB per-file limit. These are display limits, not archival deletion. Preserve your full run directory for long-term history.

The RC records the optional capture method (SDK, imported file or PostgreSQL view). Inventory runs record optional execution mode and the source UUID for explicit replay. A corrected report variant and its execution mode are separate: a reference can run under a controlled order. Older files do not establish the missing method or execution mode.
