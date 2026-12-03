# Three release routes

1. The **npm tarball** installs the local CLI and TypeScript SDK into a developer's application. Dependencies install once; evaluation, recording, inspection and report rendering work offline afterward. Live inventory experiments require the supported local test database.
2. The **source ZIP** includes the lockfile, tests, examples, Studio assets and source. Extract it into a new directory, run `npm ci`, then `npm test`. Node 22.13+ is required. Do not overlay an old installation or delete its saved history.
3. The **portable Studio HTML** is a static demonstration. It can be served by any ordinary static file host, or opened directly with file://. It contains only two selected content example runs and their quality suite. It does not execute a database, faults, MCP tools or local application code.

## Rebuild a public demo

```powershell
npm ci
npm run demo:static -- public-demo.html
node scripts/review-snapshot.mjs public-demo.html
```

The builder executes the synthetic-input content worker in a newly created temporary directory and verifies exactly two run IDs: one FAIL, one PASS. It never reads `.invariantlab/runs` in your working directory. It labels the data source as public executed examples with synthetic transcript inputs. No third-party transcript API is involved. It embeds CSS, JavaScript, evidence and quality results into one file. Existing output filenames are refused rather than overwritten.

## Host the exact delivered HTML

Create a new empty publishing directory. Copy the delivered `InvariantLab-demo.html` to `index.html` in that directory. Publish **only that file** using your chosen static host's upload or repository publishing workflow. Do not publish the source tree, a local `.invariantlab` folder, database configuration or a live Studio server. No server process, npm build step or framework migration is required on the host.

For example, prepare the directory locally in PowerShell:

```powershell
New-Item -ItemType Directory -Path public-demo
Copy-Item -LiteralPath 'release/0.3.0-alpha.2/InvariantLab-demo.html' -Destination public-demo/index.html
```

Serve it as `text/html; charset=utf-8`. Preserve the inline nonce-based CSP in the generated page. Do not inject scripts or add a host CSP that blocks the page's embedded scripts/styles. Hash routes such as `#history`, `#inspect/...`, `#quality` and `#compare/...` need no routing rules. An iframe embed may be restricted by the host; direct page hosting requires no embedding.

Before publication, open the exact `index.html`, disconnect networking and exercise history filters, run selection, business rules, provenance, absent-trace message, minimal failure and quality cell details, then compare the two builds. The supplied browser check verifies this local offline artifact; a future hosted URL must be checked separately after you publish it. No deployment was performed during release preparation.

The live faulty inventory and content variants demonstrate reporting defects. Controlled replay applies to the inventory fixture; reduction simplifies saved evidence. An independent application must supply its own integration tests and measurements. Independent-process race testing, generalized checkpoint transport and live schedule minimization remain future work.
