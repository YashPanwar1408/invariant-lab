# 0.3.0-alpha.2 release qualification

Previous alpha figures are historical. [Fresh InvariantBench measurements](bench-rc.json) were generated on Windows x64, Node 24.21.0, npm 11.4.2 and PostgreSQL 18.4 in one actual repetition: 8/8 targets, 3/3 invalid cases caught, 0/4 false alarms, 1/8 inconclusive and 5/5 eligible inventory replay matches. These are evaluated fixture outcomes, not general race-detection coverage or performance estimates.

## Verification commands

- `npm test`: original and new regression tests.
- `npm run test:package -- PATH_TO_TARBALL`: independent installed CLI/SDK, strict TypeScript, all report formats, exit codes and MCP.
- `npm run demo:content`: executed content evidence and fresh regression.
- `npm run demo`: local inventory fixture and controlled replay.
- `npm run benchmark`: fresh benchmark.
- `npm run demo:static -- public-demo.html`: isolated public examples only.
- `node scripts/review-snapshot.mjs public-demo.html`: offline interactions in installed Chrome.
- `npm run demo:content` then `npm run test:browser`: local Studio keyboard and 390px layout.

The package test installs in a clean consumer directory with spaces, compiles declarations with skipLibCheck disabled using local TypeScript, checks no-history Studio, legacy reports, recording, every application report format, missing-history recovery, business exit 1, inconclusive exit 4, invalid input exit 2, filesystem exit 3 and all five MCP tools. The source ZIP is extracted into a clean directory and installed from its lockfile. The release directory's verification record reports observed pass/fail counts for delivered artifacts.

The static page contains only two freshly executed content example runs, their quality suite and embedded assets. Its data-source label explicitly describes synthetic transcript inputs. Offline browser checks cover all quality cells, filters, missing trace, inspection, provenance, minimal evidence and comparison in both directions. No PostgreSQL service is started for inspection. No deployment was performed; see [static hosting instructions](static-demo.md).

## Hosted CI evidence

The public GitHub API was inspected for the configured remote. The [previous workflow run](https://github.com/YashPanwar1408/invariant-lab/actions/runs/47124954248) at commit f1a01c5578b0e6f70639d4c004a7469e94c15848 succeeded: Windows/Linux on Node 22/24 plus three rule jobs. This verifies the previous commit, not the unpushed alpha.2 changes. New candidate hosted execution remains unverified. Current YAML parses locally and retains read-only permissions, bounded jobs, uniquely named matrix artifacts, failure evidence and Linux-only shell expansion in the per-rule job.

## Remaining limits

Node 22.13+ and npm are required. Installation may download dependencies. Live inventory tests and the full benchmark need a supported embedded PostgreSQL binary, permitted setup scripts, writable temporary storage and a regular user, or the documented dedicated external database. Run `doctor` to check the selected mode. Reports, Studio, application recording and the content example need no PostgreSQL. Deleted history must be restored from backup; examples do not reconstruct it.

The live faulty examples are reporting defects. Controlled replay is confined to the inventory fixture. Reduction simplifies saved evidence; fresh regression tests execute a supplied observation provider. Independent applications supply their own integration tests and observations. Independent-process race testing, generalized checkpoint transport, distributed runners and live schedule minimization remain future work. No IDE-agent compatibility beyond the exercised official MCP SDK client is claimed. No publishing, push or deployment occurred.
