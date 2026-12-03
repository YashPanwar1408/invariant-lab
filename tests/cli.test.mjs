import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const cli = (...args) =>
  spawnSync(process.execPath, ["dist/cli.js", ...args], {
    encoding: "utf8",
    // initdb (45s), server startup (25s) and cleanup (20s) have separate
    // bounds. Windows antivirus/startup can exceed a single 45s CLI budget.
    timeout: 120000,
  });
test("CLI runs, persists, replays, inspects and diagnoses divergence", async () => {
  const root = await mkdtemp(join(tmpdir(), "il-cli-"));
  try {
    assert.equal(cli("init", join(root, "test.yaml")).status, 0);
    assert.notEqual(cli("init", join(root, "test.yaml")).status, 0);
    assert.equal(cli("validate", join(root, "test.yaml")).status, 0);
    assert.equal(cli("quality").status, 0);
    assert.equal(
      cli("assess", "examples/observations.json", "--format", "junit").status,
      0,
    );
    const dir = join(root, "runs");
    const test = cli(
      "test",
      join(root, "test.yaml"),
      "--out",
      dir,
      "--variant",
      "all-receipts",
    );
    assert.equal(test.status, 1, test.stderr);
    const runDir = join(dir, (await readdir(dir))[0]);
    const file = join(runDir, "run.json");
    assert.ok(
      (await readFile(join(runDir, "report.html"), "utf8")).includes(
        "inventory.capacity",
      ),
    );
    assert.equal(
      JSON.parse(cli("report", file, "--format", "json").stdout).status,
      "FAIL",
    );
    assert.equal(cli("assess", join(runDir, "observations.json")).status, 1);
    const replay = cli("replay", file, "--out", dir);
    assert.equal(replay.status, 1, replay.stderr);
    assert.match(replay.stdout, /REPRODUCED FAIL/);
    const original = JSON.parse(await readFile(file, "utf8"));
    assert.equal(original.execution, "original");
    const replayDirectory = (await readdir(dir)).find(name => name !== original.id);
    const recordedReplay = JSON.parse(await readFile(join(dir, replayDirectory, "run.json"), "utf8"));
    assert.equal(recordedReplay.execution, "replay");
    assert.equal(recordedReplay.replayOf, original.id);
    const edited = JSON.parse(await readFile(file, "utf8"));
    edited.observations.at(-1).metrics.confirmedUnits = 9;
    const altered = join(root, "altered.json");
    await writeFile(altered, JSON.stringify(edited));
    const divergence = cli("replay", altered, "--out", dir);
    assert.equal(divergence.status, 4);
    assert.match(divergence.stdout, /DIVERGED/);
    const evidence = JSON.parse(
      await readFile(join(runDir, "observations.json"), "utf8"),
    );
    evidence.observations = [];
    await writeFile(altered, JSON.stringify(evidence));
    assert.equal(cli("assess", altered).status, 4);
    assert.equal(cli("test", altered).status, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
