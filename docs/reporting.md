# Reports and CI exit codes

`report` reads both inventory-fixture/1 and version-1 application-evidence artifacts. Rendering uses the same normalized rules, observations and numeric evaluator as inspection. It does not start PostgreSQL. The input is a saved `run.json`, not a bare `observations.json` (use `assess` for the latter).

```powershell
node dist/cli.js report PATH_TO_RUN/run.json
node dist/cli.js report PATH_TO_RUN/run.json --format json
node dist/cli.js report PATH_TO_RUN/run.json --format html > run-report.html
node dist/cli.js report PATH_TO_RUN/run.json --format junit > junit.xml
node dist/cli.js report PATH_TO_RUN/run.json --format junit --check
```

From an installed package replace `node dist/cli.js` with `npm exec -- invariantlab`. On Windows PowerShell 5, use `Out-File -Encoding utf8` instead of `>` for portable XML/HTML output; PowerShell 7 defaults to UTF-8.

| Outcome | record, snapshot, assess, test | report | report --check |
| --- | --- | --- | --- |
| PASS | 0 | 0 | 0 |
| FAIL | 1 | 0 | 1 |
| INCONCLUSIVE | 4 | 0 | 4 |
| Invalid configuration or malformed artifact | 2 | 2 | 2 |
| Execution/write failure | 3 | 3 | 3 |

Rendering exits 0 even for a failing saved assertion for backward compatibility. Use `--check` when CI should fail on the business verdict; the report is still emitted before exit 1 or 4. Replay may additionally exit 4 on divergence. Live interruption behavior is platform-dependent: graceful embedded-database shutdown is attempted; forcibly killing a process cannot guarantee cleanup. Recording publishes complete directories atomically and Studio ignores interrupted staging directories. Existing artifacts are not rewritten.

JSON retains top-level `status` and `findings` and adds run/project/scenario/build identities, rule definitions, observations and provenance. Finding indices still identify source array positions; point and occurrence identify observations across runs. A missing observation produces a null point/occurrence and an inconclusive finding. Inventory metadata, schedule, receipts and events are included only for inventory artifacts. Old files receive derived fixture observation names with original indices, without inventing an application trace or capture method.

JUnit keeps one testcase per stable rule ID, aggregating repeated observations. A rule with a FAIL has a failure element; an inconclusive rule is skipped. Case system-out carries every finding and the suite system-out includes the normalized evidence, so passing and missing operands and provenance remain inspectable. These outputs can contain application-supplied measurements; review them before sharing.

Standalone HTML contains escaped evidence, no external assets or scripts, and a full report evidence section. JUnit and HTML escape markup in rule descriptions and source labels. Database credentials are not collected by the snapshot adapter; callers should not place secrets in supplied source labels or metrics.
