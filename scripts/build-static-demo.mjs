import { mkdir, mkdtemp, readdir, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { studioPage } from "../dist/studio.js";

const output = resolve(process.argv[2] ?? "InvariantLab-demo.html");
// Keep the generated regression inside the source package so its ESM imports
// resolve to this installed package. The directory is new and never reads history.
const scratch = fileURLToPath(new URL("../.invariantlab/", import.meta.url));
await mkdir(scratch, { recursive: true });
const temporary = await mkdtemp(join(scratch, "public-examples-"));
try {
  const child = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL("../examples/content-ingestion/run.mjs", import.meta.url),
      ),
      "--out",
      join(temporary, "runs"),
    ],
    { encoding: "utf8", timeout: 60000 },
  );
  if (child.status !== 0)
    throw new Error(child.stderr + child.stdout + String(child.error ?? ""));
  const suite = (await readdir(join(temporary, "quality-suites")))[0];
  const html = await studioPage({
    root: join(temporary, "runs"),
    quality: join(temporary, "quality-suites", suite),
    label:
      "Public examples: executed content worker with synthetic transcript inputs",
    output,
  });
  const catalog = JSON.parse(
    /id="catalog"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1],
  );
  assert.equal(catalog.live, false);
  assert.equal(catalog.runs.length, 2);
  assert.deepEqual(catalog.runs.map((r) => r.status).sort(), ["FAIL", "PASS"]);
  assert.ok(
    catalog.runs.every(
      (r) =>
        r.project === "content-api" && r.scenarioId === "transcript-import",
    ),
  );
  assert.equal(catalog.issues.length, 0);
  assert.equal(catalog.suites.length, 1);
  await writeFile(output, html, { flag: "wx" });
  console.log(
    "Static demo saved:",
    output,
    "(only the two executed public example runs)",
  );
} finally {
  await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
}
