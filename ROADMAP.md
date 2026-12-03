# InvariantLab capability map

Status describes this workspace, not the full product vision. Commands run from the repository root after `npm ci`. PostgreSQL checks require the embedded binary to run under a regular Windows account, or the documented dedicated demo database. Tests create isolated temporary schemas and directories.

| Capability | Status | Executable verification / boundary |
| --- | --- | --- |
| TypeScript CLI, numeric rule evaluator, missing evidence and exit codes | Implemented | `npm test` |
| Named version-1 application runs with observation provenance and atomic publication | Implemented | `node --test tests/record.test.mjs` |
| Public recorder installed from a local npm tarball, including TypeScript declarations | Implemented | `npm run test:package` (installation may download uncached dependencies; `-- --offline` requires a populated cache) |
| Read-only PostgreSQL summary-view capture directly into named Studio runs | Implemented | `node --test tests/snapshot-record.test.mjs` |
| Local content ingestion with retry, weak/strong rules, faulty/corrected analytics | Implemented | `npm run demo:content` |
| Inventory HTTP/PostgreSQL fixture, rollback, lost acknowledgment, controlled transaction-order replay | Implemented | `npm run demo` and `node dist/cli.js test examples/recovery.yaml` |
| Inventory reporting defects and invariant quality cases | Implemented | `npm run quality` (negative stock/overselling cases are synthetic; the live defects are reporting errors) |
| Old v0.1/v0.2 artifact reading, mixed Studio history, inspection and compatible comparison | Implemented | `node --test tests/studio.test.mjs tests/record.test.mjs` |
| Offline portable Studio snapshot for both run types | Implemented | `node dist/cli.js studio --export studio-snapshot.html` (choose a fresh filename) |
| Inventory JSON/HTML/JUnit reporting and rule-specific CI example | Implemented | `node dist/cli.js report sample-run/reference/run.json --format junit` and `node dist/cli.js assess sample-run/reference/observations.json --rule inventory.capacity` |
| Project-owned quality suites with recorded/synthetic case provenance and Studio matrix | Implemented | `node dist/cli.js quality-suite examples/quality.inventory.json` and `npm run test:browser` |
| Bounded deterministic reduction of saved failures with explicit observation mapping | Implemented | `node --test tests/milestone.test.mjs` |
| Self-checking historical fixture and fresh-state regression export | Implemented | `npm run demo:content` (faulty fresh test fails; corrected fresh test passes) |
| InvariantBench v1 executed outcomes, denominators and eligible controlled replay | Implemented | `npm run benchmark` |
| Read-only local stdio MCP evidence tools | Implemented | `node --test tests/milestone.test.mjs` |
| Arbitrary application integration | Partial | Application tests supply measurements and provenance; no automatic arbitrary-state capture or cross-process scheduling |
| Saved reporting for both artifact kinds | Implemented | `node --test tests/report.test.mjs` and `npm run test:package` |
| Retry/concurrency correctness beyond fixture | Partial | Executed content retry example; no claim that its in-memory worker is a production queue or fully verified under arbitrary concurrency |
| CI portability | Partial | Previous commit passed all Windows/Linux Node 22/24 hosted jobs; current unpushed candidate requires its own GitHub run |
| Generalized deterministic replay, cross-process checkpoint transport, live execution failure minimization | Future | Saved-evidence reduction does not minimize live schedules or execution |
| Public npm release, distributed runners | Future | Local tarball and stdio MCP are available; no publishing or paid/cloud dependency is required |

See [verification notes](docs/release-qualification.md) for the commands and observed results from this implementation.

Independent-process live race testing, generalized checkpoint transport and live schedule minimization remain future milestones. Independent applications supply their own integration tests and observations.
