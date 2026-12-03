import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import pg from "pg";
import { openDatabase } from "../dist/database.js";
import { recordView } from "../dist/index.js";
import { catalog } from "../dist/studio.js";

test("read-only database role records named views through API and CLI without leaking credentials", async () => {
  const db = await openDatabase();
  const root = await mkdtemp(join(tmpdir(), "il-view-record-"));
  const suffix = randomUUID().replaceAll("-", "");
  const schema = "s_" + suffix,
    user = "reader_" + suffix,
    password = "secret_" + suffix;
  let reader;
  try {
    await db.pool.query(`CREATE SCHEMA ${schema}`);
    await db.pool.query(
      `CREATE VIEW ${schema}.totals AS SELECT 3::int AS completed, 2::bigint AS imports`,
    );
    await db.pool.query(
      `CREATE VIEW ${schema}.missing AS SELECT NULL::int AS completed, 2::int AS imports`,
    );
    await db.pool.query(`CREATE ROLE ${user} LOGIN PASSWORD '${password}'`);
    await db.pool.query(`GRANT USAGE ON SCHEMA ${schema} TO ${user}`);
    await db.pool.query(
      `GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${user}`,
    );
    reader = new pg.Pool({ ...db.pool.options, user, password, max: 1 });
    await assert.rejects(
      reader.query(`CREATE TABLE ${schema}.forbidden (id int)`),
      /permission denied/,
    );
    const cfg = {
      version: 1,
      schema,
      view: "totals",
      columns: ["completed", "imports"],
      rules: [
        {
          id: "jobs.once",
          description: "One completion per logical import",
          phase: "after-run",
          left: "completed",
          op: "eq",
          right: "imports",
        },
      ],
    };
    const metadata = {
      project: "test-db",
      scenario: "summary",
      out: join(root, "runs"),
    };
    const recorded = await recordView(reader, cfg, metadata);
    assert.equal(recorded.status, "FAIL");
    const saved = await readFile(join(recorded.directory, "run.json"), "utf8");
    assert.ok(!saved.includes(password));
    assert.ok(!saved.includes(user));
    assert.deepEqual(
      recorded.run.observations[0].provenance.columns,
      cfg.columns,
    );
    assert.equal(recorded.run.observations[0].provenance.kind, "postgres-view");
    const missing = await recordView(
      reader,
      { ...cfg, view: "missing" },
      metadata,
    );
    assert.equal(missing.status, "INCONCLUSIVE");
    const connection = new URL("postgresql://127.0.0.1");
    connection.port = String(reader.options.port);
    connection.pathname = "/" + reader.options.database;
    connection.username = user;
    connection.password = password;
    const file = join(root, "view.json");
    await writeFile(file, JSON.stringify(cfg));
    const runCli = (args, url = connection.href) =>
      new Promise((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["dist/cli.js", "snapshot", file, ...args],
          {
            env: { ...process.env, INVARIANTLAB_OBSERVE_DB: url },
          },
        );
        let output = "";
        child.stdout.on("data", (x) => {
          output += x;
        });
        child.stderr.on("data", (x) => {
          output += x;
        });
        child.on("error", reject);
        child.on("exit", (status) => resolve({ status, output }));
      });
    const args = [
      "--project",
      metadata.project,
      "--scenario",
      metadata.scenario,
      "--out",
      metadata.out,
    ];
    const result = await runCli(args);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Artifacts/);
    const oldFile = join(root, "legacy-observations.json");
    assert.equal((await runCli([oldFile])).status, 1);
    assert.equal(JSON.parse(await readFile(oldFile)).version, 1);
    const broken = await runCli(
      args,
      "postgresql://secret-user:secret-password@127.0.0.1:1/postgres",
    );
    assert.equal(broken.status, 3);
    assert.ok(!broken.output.includes("secret-user"));
    assert.ok(!broken.output.includes("secret-password"));
    assert.ok(!result.output.includes(password));
    const data = await catalog(metadata.out, "views");
    assert.equal(data.runs.length, 3);
    assert.deepEqual(data.issues, []);
  } finally {
    await reader?.end();
    await db.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.pool.query(`DROP ROLE IF EXISTS ${user}`);
    await db.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
