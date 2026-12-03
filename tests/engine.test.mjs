import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { assessEvidence, checkpoint, withCheckpoints } from "../dist/index.js";
import { scenarioSchema, evaluate, verdict } from "../dist/model.js";
import { quality, suiteSchema } from "../dist/quality.js";
import { captureView, viewSchema } from "../dist/postgres-view.js";
import { openDatabase } from "../dist/database.js";
import { run, results, equivalent, artifactSchema } from "../dist/run.js";
import { html, junit } from "../dist/reports.js";

const file = async (name) =>
  parse(
    await readFile(new URL("../examples/" + name, import.meta.url), "utf8"),
  );
const last = scenarioSchema.parse(await file("inventory.yaml"));
const recovery = scenarioSchema.parse(await file("recovery.yaml"));
const suite = suiteSchema.parse(await file("quality.yaml"));

test("configuration rejects duplicate rules, unknown fields, oversized groups and conflicting retries", () => {
  for (const x of [
    { ...last, sql: "bad" },
    { ...last, rules: [last.rules[0], last.rules[0]] },
    { ...last, batches: [Array(13).fill({ key: "a", units: 1 })] },
    {
      ...last,
      batches: [
        [
          { key: "a", units: 1 },
          { key: "a", units: 2 },
        ],
      ],
    },
  ]) {
    assert.equal(scenarioSchema.safeParse(x).success, false);
  }
});
test("missing metrics and missed phases stay inconclusive", () => {
  for (const observations of [
    [],
    [{ phase: "before-run", metrics: {} }],
    [{ phase: "after-run", metrics: {} }],
  ]) {
    const findings = evaluate(last.rules, observations);
    assert.equal(findings.length, 3);
    assert.ok(findings.every((f) => f.status === "INCONCLUSIVE"));
    assert.equal(verdict(findings), "INCONCLUSIVE");
  }
});
test("custom evidence can verify a ledger or identify imbalance", async () => {
  const input = await file("observations.json");
  assert.equal(assessEvidence(input).status, "PASS");
  input.observations[0].metrics.credits = 299;
  assert.equal(assessEvidence(input).status, "FAIL");
});
test("quality identifies weak assertions and discounts false alarms", () => {
  assert.equal(quality(last.rules, suite).success, true);
  assert.equal(quality([last.rules[0]], suite).detected, 1);
  assert.equal(
    quality([{ ...last.rules[0], op: "eq", right: 999 }], suite).detected,
    0,
  );
  assert.equal(
    quality([{ ...last.rules[0], left: "undefinedMetric" }], suite).success,
    false,
  );
});
test("concurrent operations have isolated checkpoint listeners and no-op outside tests", async () => {
  const seen = [];
  await checkpoint("outside");
  await Promise.all(
    ["a", "b"].map((id) =>
      withCheckpoints(
        async (label) => {
          seen.push(id + label);
        },
        async () => {
          await Promise.resolve();
          await checkpoint("-hit");
        },
      ),
    ),
  );
  assert.deepEqual(seen.sort(), ["a-hit", "b-hit"]);
});
test("PostgreSQL, HTTP and replay", async (t) => {
  const db = await openDatabase();
  try {
    await t.test(
      "read-only adapter captures aggregate values from an application-owned view",
      async () => {
        const cfg = viewSchema.parse(await file("ledger-view.yaml"));
        const schema = "v_" + crypto.randomUUID().replaceAll("-", "");
        await db.pool.query("CREATE SCHEMA " + schema);
        try {
          await db.pool.query(
            "CREATE VIEW " +
              schema +
              ".ledger_test_totals AS SELECT 15::bigint AS debits, 15::int AS credits",
          );
          const evidence = await captureView(db.pool, { ...cfg, schema });
          assert.equal(assessEvidence(evidence).status, "PASS");
          assert.equal(evidence.observations[0].metrics.debits, 15);
          assert.throws(() => viewSchema.parse({ ...cfg, view: "bad;query" }));
          await db.pool.query(
            "CREATE VIEW " +
              schema +
              ".two_rows AS SELECT generate_series(1,2) AS debits, 1 AS credits",
          );
          await assert.rejects(
            captureView(db.pool, { ...cfg, schema, view: "two_rows" }),
            /one summary row/,
          );
        } finally {
          await db.pool.query("DROP SCHEMA " + schema + " CASCADE");
        }
      },
    );
    await t.test(
      "concurrent requests reach barrier and exactly one wins",
      async () => {
        const a = await run(db.pool, db.version, last, "reference");
        assert.equal(results(a).status, "PASS");
        assert.deepEqual(Object.values(a.receipts).sort(), [
          "confirmed",
          "declined",
        ]);
        const arrivals = a.events.filter((e) => e.event.startsWith("arrive."));
        assert.equal(arrivals.length, 2);
        assert.ok(
          arrivals.at(-1).seq <
            a.events.find((e) => e.event.startsWith("released.")).seq,
        );
        assert.equal(a.observations.at(-1).metrics.remaining, 0);
      },
    );
    await t.test(
      "replay reproduces the same individual receipts and rule failures",
      async () => {
        const a = await run(db.pool, db.version, last, "all-receipts");
        assert.deepEqual(
          results(a).findings.map((f) => f.status),
          ["PASS", "FAIL", "FAIL"],
        );
        const b = await run(db.pool, db.version, last, a.variant, a.schedule);
        assert.ok(equivalent(a, b));
        assert.notEqual(a.id, b.id);
        assert.equal(
          equivalent(a, { ...b, observations: b.observations.slice(1) }),
          false,
        );
        assert.throws(() =>
          artifactSchema.parse({ ...a, schedule: [["b1.r1", "b1.r1"]] }),
        );
        assert.throws(() => artifactSchema.parse({ ...a, schedule: [] }));
        assert.throws(() => artifactSchema.parse({ ...a, receipts: {} }));
        assert.throws(() => artifactSchema.parse({ ...a, observations: [] }));
        const corrected = await run(
          db.pool,
          db.version,
          last,
          "reference",
          a.schedule,
        );
        assert.equal(results(corrected).status, "PASS");
      },
    );
    await t.test(
      "stale reporting detected, independent checks still pass",
      async () => {
        const a = await run(db.pool, db.version, last, "stale-report");
        assert.deepEqual(
          results(a).findings.map((f) => f.status),
          ["PASS", "PASS", "FAIL"],
        );
      },
    );
    await t.test(
      "rollback, disconnected client and redelivery preserve committed state",
      async () => {
        const a = await run(db.pool, db.version, recovery, "reference");
        assert.equal(results(a).status, "PASS");
        assert.equal(a.receipts["b1.r1"], "rolled-back");
        assert.equal(a.observations[1].metrics.confirmedOrders, 0);
        assert.equal(a.receipts["b2.r1"], "ack-lost");
        assert.equal(a.observations[2].metrics.confirmedUnits, 2);
        assert.equal(a.observations.at(-1).metrics.confirmedOrders, 2);
        assert.equal(
          results(a).findings.filter((f) => f.phase === "after-batch").length,
          3,
        );
        const replay = await run(
          db.pool,
          db.version,
          recovery,
          "reference",
          a.schedule,
        );
        assert.ok(equivalent(a, replay));
      },
    );
    await t.test(
      "separate simultaneous runs preserve fixture isolation",
      async () => {
        const [a, b] = await Promise.all([
          run(db.pool, db.version, last, "reference"),
          run(db.pool, db.version, { ...last, initialStock: 20 }, "reference"),
        ]);
        assert.equal(a.observations.at(-1).metrics.remaining, 0);
        assert.equal(b.observations.at(-1).metrics.remaining, 18);
      },
    );
    await t.test(
      "report escapes markup, JUnit aggregates across samples, fixture is cleaned",
      async () => {
        const a = await run(
          db.pool,
          db.version,
          { ...last, name: '<example & "demo">' },
          "all-receipts",
        );
        assert.ok(html(a).includes("&lt;example &amp; &quot;demo&quot;&gt;"));
        assert.match(junit(a), /tests="3" failures="2" skipped="0"/);
        assert.equal(
          (
            await db.pool.query(
              "SELECT count(*)::int AS n FROM pg_namespace WHERE nspname ~ '^il_[0-9a-f]{32}$'",
            )
          ).rows[0].n,
          0,
        );
      },
    );
  } finally {
    await db.close();
  }
});
