import { z } from "zod";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./database.js";
import { run, results, equivalent } from "./run.js";
import { scenarioSchema, variants, evaluate, verdict } from "./model.js";
import { applicationResults } from "./record.js";
import { publishBundle } from "./regression.js";
import { parse } from "yaml";

const id = z.string().regex(/^[a-z][a-z0-9-]{0,79}$/);
export const benchSchema = z
  .strictObject({
    version: z.literal(1),
    name: z.string().min(1).max(100),
    cases: z
      .array(
        z.discriminatedUnion("source", [
          z.strictObject({
            id,
            source: z.literal("inventory-live"),
            expectation: z.enum(["valid", "invalid"]),
            expected: z.enum(["PASS", "FAIL"]),
            scenario: z.enum(["inventory", "recovery"]),
            variant: z.enum(variants),
            replay: z.boolean(),
            receipt: z.enum(["rolled-back", "ack-lost"]).optional(),
          }),
          z.strictObject({
            id,
            source: z.literal("content-live"),
            expectation: z.enum(["valid", "invalid"]),
            expected: z.enum(["PASS", "FAIL"]),
            variant: z.enum(["incorrect", "corrected"]),
          }),
          z.strictObject({
            id,
            source: z.literal("offline-assertion"),
            expectation: z.literal("inconclusive"),
            expected: z.literal("INCONCLUSIVE"),
          }),
        ]),
      )
      .min(1)
      .max(24),
  })
  .refine(
    (s) => new Set(s.cases.map((c) => c.id)).size === s.cases.length,
    "Duplicate benchmark case ID",
  )
  .refine(
    (s) => s.cases.every((c) => c.expected === (c.expectation === "valid" ? "PASS" : c.expectation === "invalid" ? "FAIL" : "INCONCLUSIVE")),
    "Expected target must match case classification",
  );
type Manifest = z.infer<typeof benchSchema>;
const example = (name: string) =>
  fileURLToPath(new URL("../examples/" + name, import.meta.url));
export async function runBenchmark(manifest: Manifest, repetitions = 1) {
  const cfg = benchSchema.parse(manifest);
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 5)
    throw new Error("Repetitions must be 1 to 5");
  const scenarios = {
    inventory: scenarioSchema.parse(
      parse(await readFile(example("inventory.yaml"), "utf8")),
    ),
    recovery: scenarioSchema.parse(
      parse(await readFile(example("recovery.yaml"), "utf8")),
    ),
  };
  const needsDb = cfg.cases.some((c) => c.source === "inventory-live");
  const db = needsDb ? await openDatabase() : undefined;
  const rows: {
    id: string;
    repetition: number;
    source: string;
    expectation: string;
    target: string;
    status: string;
    matchedTarget: boolean;
    replayMatch: boolean | null;
    receiptVerified: boolean | null;
    failedRules: string[];
    observationCount: number;
  }[] = [];
  try {
    for (let repetition = 1; repetition <= repetitions; repetition++)
      for (const c of cfg.cases) {
        let status: "PASS" | "FAIL" | "INCONCLUSIVE",
          replayMatch: boolean | null = null,
          receiptVerified: boolean | null = null;
        let failedRules: string[], observationCount: number;
        if (c.source === "inventory-live") {
          const a = await run(
            db!.pool,
            db!.version,
            scenarios[c.scenario],
            c.variant,
          );
          const result = results(a);
          status = result.status;
          failedRules = [
            ...new Set(
              result.findings
                .filter((f) => f.status === "FAIL")
                .map((f) => f.id),
            ),
          ];
          observationCount = a.observations.length;
          if (c.receipt)
            receiptVerified = Object.values(a.receipts).includes(c.receipt);
          if (c.replay) {
            const b = await run(
              db!.pool,
              db!.version,
              scenarios[c.scenario],
              c.variant,
              a.schedule,
              a.id,
            );
            replayMatch = equivalent(a, b);
          }
        } else if (c.source === "content-live") {
          // This package entry runs the actual synthetic-input worker, not saved JSON.
          // @ts-expect-error Published example JavaScript has no generated declaration.
          const provider = await import("../examples/content-ingestion/provider.mjs");
          const evidence = await provider.collectContentEvidence(c.variant);
          const result = applicationResults(evidence);
          status = result.status;
          failedRules = [
            ...new Set(
              result.findings
                .filter((f) => f.status === "FAIL")
                .map((f) => f.id),
            ),
          ];
          observationCount = evidence.observations.length;
        } else {
          const rule = {
            id: "bench.missing",
            description: "Missing metric stays inconclusive",
            phase: "after-run" as const,
            left: "completed",
            op: "eq" as const,
            right: "imports",
          };
          const result = evaluate(
            [rule],
            [{ phase: "after-run", metrics: { imports: 2 } }],
          );
          status = verdict(result);
          failedRules = [];
          observationCount = 1;
        }
        rows.push({
          id: c.id,
          repetition,
          source: c.source,
          expectation: c.expectation,
          target: c.expected,
          status,
          matchedTarget: status === c.expected && receiptVerified !== false,
          replayMatch,
          receiptVerified,
          failedRules,
          observationCount,
        });
      }
  } finally {
    await db?.close();
  }
  const invalid = rows.filter((r) => r.expectation === "invalid");
  const valid = rows.filter((r) => r.expectation === "valid");
  const replay = rows.filter((r) => r.replayMatch !== null);
  const totals = {
    executions: rows.length,
    validReferences: valid.length,
    invalidCases: invalid.length,
    invalidCaught: invalid.filter((r) => r.status === "FAIL").length,
    missedInvalid: invalid.filter((r) => r.status !== "FAIL").length,
    falseAlarms: valid.filter((r) => r.status === "FAIL").length,
    inconclusive: rows.filter((r) => r.status === "INCONCLUSIVE").length,
    replayEligible: replay.length,
    replayMatches: replay.filter((r) => r.replayMatch).length,
    targetMatches: rows.filter((r) => r.matchedTarget).length,
  };
  return {
    version: 1 as const,
    suite: cfg.name,
    created: new Date().toISOString(),
    toolVersion: "0.3.0-alpha.1",
    node: process.version,
    postgres: db?.version ?? null,
    requestedRepetitions: repetitions,
    actualRepetitions: repetitions,
    targets: cfg.cases,
    totals,
    cases: rows,
  };
}
export function benchmarkSummary(
  result: Awaited<ReturnType<typeof runBenchmark>>,
) {
  const t = result.totals;
  return (
    `${result.suite} | ${result.actualRepetitions} repetition(s) | ${t.executions} executions\n` +
    `Invalid caught ${t.invalidCaught}/${t.invalidCases}; missed ${t.missedInvalid}/${t.invalidCases}\n` +
    `False alarms ${t.falseAlarms}/${t.validReferences} valid references; inconclusive ${t.inconclusive}/${t.executions}\n` +
    `Replay matches ${t.replayMatches}/${t.replayEligible} eligible controlled fixture runs\n` +
    `Expected targets matched ${t.targetMatches}/${t.executions}\n` +
    result.cases
      .map(
        (c) =>
          `${c.id} #${c.repetition}: ${c.status} (target ${c.target})${c.replayMatch === null ? "" : `, replay ${c.replayMatch ? "match" : "diverged"}`}${c.receiptVerified === null ? "" : `, receipt ${c.receiptVerified ? "observed" : "missing"}`}`,
      )
      .join("\n") +
    "\n"
  );
}
export async function saveBenchmark(
  result: Awaited<ReturnType<typeof runBenchmark>>,
  root: string,
) {
  return publishBundle(root, {
    "result.json": JSON.stringify(result, null, 2) + "\n",
    "summary.txt": benchmarkSummary(result),
  });
}
