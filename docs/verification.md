# Workspace verification — 2026-12-02

Environment: Windows / PowerShell, Node v24.21.0, npm, existing `D:\InvariantLab-Studio` workspace. The folder contains no `.git` directory; `git status --short` reported that it is not a Git repository. No Git reset, push, publish or deployment was performed. Existing sample files and the four saved inventory runs were preserved. Their run files retained their original 16:26 modification times; the content example added two new UUID directories.

## Commands actually executed

| Command | Observed outcome |
| --- | --- |
| `npm test` before implementation, inside sandbox | Build passed; 11 tests passed and 2 failed at PostgreSQL startup. `initdb` could not create a restricted Windows token. |
| `npm test` baseline outside sandbox | **20/20 passed**, including PostgreSQL/HTTP, replay, rollback and lost acknowledgment. |
| `npm run build` during implementation | Passed TypeScript compilation. |
| `node --check studio/studio.js` | Passed JavaScript syntax check. |
| `node --test tests/record.test.mjs` | Initial eight recording tests passed. |
| `npm run demo:content` | Exited 0 after verifying the expected failing/corrected outcomes and saving both runs. |
| `npm test` after implementation, outside sandbox | First run: 28/29 passed; an existing replay CLI child exceeded its 45-second timeout. Increased only that test's process budget to 120 seconds, covering existing initdb/start/stop limits. Rerun: **29/29 passed**, zero skipped, about 198 seconds. |
| `node --test tests/record.test.mjs tests/studio.test.mjs` after the final UI regression test and point-aware CLI output | **15/15 passed**, including the additional rendering test for added/removed/empty/inconclusive observations. Together with the full run, all 30 current tests have been executed successfully. |
| `npm run test:package` | Initially blocked by sandbox access to `D:\npm-cache`. The outside-sandbox offline attempt then found missing `pg` registry cache metadata. After allowing downloads for the temporary installation, **passed**: packed the package, installed 81 packages in a separate temporary consumer, compiled its TypeScript import, recorded a real FAIL through the installed API, and exported Studio through the installed CLI. Temporary consumer and tarball were cleaned up. |
| `npm run studio -- --port 4173` | Started the local server and opened the live browser at `http://127.0.0.1:4173/`. |
| `npm run quality` | Exited 0: **3/3 invalid cases detected; 3/3 rules pass every valid case**. These quality-suite invalid states are explicitly synthetic. |

The package verification script now prefers cached packages but can download missing dependencies. `npm run test:package -- --offline` is available for fully populated caches. No network is needed for recording, evaluating or viewing runs after installation.

## Evidence and browser verification

The executed content worker saved:

- Incorrect summary: `6632d0c6-48dc-4b6c-b8e9-da43bd8850ab`, FAIL.
- Corrected summary: `aa2a32cb-5a5d-4456-a523-9b4e611218e7`, PASS.

The exact failed finding is `content.completed-once`, point `after-retry`, occurrence 1, phase `after-batch`: actual operand `jobsCompleted=3`; expected operand `uniqueLogicalImports=2`. The weak nonnegative rule passed in both runs. The corrected run passed all six rule observations. Inputs are synthetic transcripts; measurements were read from executed application code.

Live browser actions confirmed:

1. History lists six runs: the two application runs and four existing inventory runs.
2. Inspector displays the failed rule, named point, condition and actual/expected values.
3. Observation inspection displays measured accepted/completed/transcript/import counts and source timestamps.
4. The trace tab states that no execution trace was supplied, without creating events or receipts.
5. Comparing incorrect against corrected shows **1 resolved failure**, **0 new failures**, and `jobsCompleted` changing from 3 to 2 at `after-retry`.
6. Selecting an inventory run as the other side displays: “Cannot compare: Application evidence and inventory fixture runs have different sources.”

The live PostgreSQL recording test creates a temporary role with schema USAGE and SELECT only, verifies that table creation is denied, captures named views through both API and CLI, checks null metrics remain inconclusive, verifies legacy standalone snapshot output, and checks connection failures do not echo credentials. It removes only its own generated schemas, role and temporary output.

Concurrency tests cover twenty parallel API writes and four separate concurrent CLI processes. An interrupted write is simulated with a truncated hidden staging directory; Studio ignores it while reading all complete runs. Persistence is designed for process interruption, not guaranteed recovery from filesystem/device failure. Comparison tests cover changed projects/scenarios/rules, reordered points, repeated occurrences, additions, removals, missing metrics, missing phases and empty runs. No hosted GitHub Actions run, public release, remote deployment or real third-party content API was exercised.

## Quality, reduction, regression, benchmark and MCP milestone — 2026-12-02

The existing 30-test suite passed before edits. Source inspection found legacy v0.1/v0.2 inventory artifacts, version-1 application runs, a CLI-only quality evaluator, and no MCP or benchmark implementation. The folder still has no Git metadata, so `git status` could not provide a diff. Saved inventory and application run files were left in place. All new runs, quality suites, reductions, regressions and benchmark results use fresh paths.

The user-facing end-to-end command `npm run demo:content` executed and saved a faulty application run and a corrected one, then generated a project quality suite from those run IDs. The resulting quality matrix caught the retry double count while showing that the nonnegative rule detected none of the supplied invalid cases. The synthetic missing-measurement case stayed inconclusive. The failed assertion was reduced from **1,192 to 514 JSON bytes** in four evaluator invocations, retaining the rule, `after-retry / 1`, its provenance, and `jobsCompleted=3` versus `uniqueLogicalImports=2`. The exported historical fixture test passed. The exported fresh-state `node:test` failed against the faulty worker and passed against the corrected worker.

`node dist/cli.js benchmark --repetitions 1` executed [InvariantBench v1](../examples/invariantbench.v1.json) and saved [machine-readable results](../.invariantlab/benchmarks/2832b389-698f-4d43-ae79-bfce7e24c791/result.json) and [human summary](../.invariantlab/benchmarks/2832b389-698f-4d43-ae79-bfce7e24c791/summary.txt). Achieved: **8/8 expected targets matched; 3/3 invalid cases caught; 0/4 false alarms on valid references; 1/8 inconclusive; 5/5 eligible controlled fixture replays matched.** Rollback and lost acknowledgment receipts were observed in live recovery runs. The missing metric was an offline assertion test. The content retry was executed application code but had no generalized replay claim. These are one-repetition observations, not reliability probabilities.

The pinned official `@modelcontextprotocol/server` and `@modelcontextprotocol/client` packages are version 2.4.0. A real SDK client launched `node dist/cli.js mcp --root ABSOLUTE_RUN_DIRECTORY`, negotiated the stdio protocol, listed all five tools, retrieved a failed rule and its operands, explained an observation, compared runs and independently verified the minimal failure. Invalid input was rejected as an MCP tool error. Protocol output stayed on stdout and diagnostics on stderr.

The shared browser page stopped responding to browser tools during this milestone, so the local `playwright-core` browser smoke test launched installed Chrome directly. It used keyboard Enter to navigate to Rule quality and select the retry-failure cell, checked its expression and operands, opened Minimal failure, switched to a **390px viewport**, confirmed no page-width overflow, and observed no page errors. Chrome initially could not create a disposable profile on the full C: temporary drive; the script now places and cleans its profile under `.invariantlab/` on D:. The full C: drive also required `TEMP` and `TMP` to point to `.invariantlab/tmp` while running local tests. No existing user files were deleted to free space.

The milestone adds targeted tests in [milestone.test.mjs](../tests/milestone.test.mjs) for recorded/synthetic quality, false alarms, never-detecting rules, malformed and duplicate artifacts, incompatible comparisons, missing observations, reducer tampering, fresh regression behavior, offline benchmark counts and the MCP handshake. Hosted CI, a public npm release, arbitrary-application live replay and third-party content APIs remain unverified or outside the supported scope.

Verification commands completed in this milestone: `npm test` passed **34/34** original and new tests; `npm run test:package` passed in an external temporary consumer on D: with 83 installed packages; `npm run demo:content` passed its faulty/corrected fresh regression checks; `node dist/cli.js benchmark --repetitions 1` completed with the measured totals above; `node scripts/verify-studio-browser.mjs` passed keyboard, quality-detail, minimal-evidence and 390px checks. The packaged consumer imported the public TypeScript declarations, reduced and re-evaluated evidence, executed the installed content provider, and exported Studio from its installed CLI. A final focused junction test found that linked directories were safely skipped but not explained; the catalog now reports that links are not followed. The focused test was rerun after that notice was added.

Final checks after the interrupted turn: `npm run build` passed; `node --test tests/milestone.test.mjs` passed **4/4**, including backward reading of minimal fixtures without the newly explicit `originalVerdict`; `node examples/content-ingestion/run.mjs` completed the quality/reduction/fresh-regression flow again. The latest failing/corrected run IDs are `838ca1b5-c43d-4498-9fd3-78d88216d51c` and `f023ec2a-7152-480a-9752-de285c9bdf65`. Their regression bundle is `.invariantlab/regressions/da8d6c23-17f1-4b20-a3ad-f03c3de0ae1c`. The final focused tests cover the small follow-up changes after the 34-test full-suite run. Studio was restarted on port 4174 after the interruption stopped the earlier process.
