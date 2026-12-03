import { z } from "zod";
import type pg from "pg";
import { rulesSchema } from "./model.js";
import { persistEvidence } from "./record.js";
import type { RecordingOptions } from "./record.js";

const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);
export const viewSchema = z.strictObject({
  version: z.literal(1),
  schema: identifier,
  view: identifier,
  columns: z
    .array(identifier)
    .min(1)
    .max(60)
    .refine((xs) => new Set(xs).size === xs.length, "Duplicate column"),
  rules: rulesSchema,
});
export async function captureView(
  pool: pg.Pool,
  input: z.infer<typeof viewSchema>,
) {
  const cfg = viewSchema.parse(input);
  const quote = (id: string) => '"' + id + '"';
  const db = await pool.connect();
  try {
    await db.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    await db.query("SET LOCAL statement_timeout = '4s'");
    const selected = await db.query(
      `SELECT ${cfg.columns.map(quote).join(", ")} FROM ${quote(cfg.schema)}.${quote(cfg.view)} LIMIT 2`,
    );
    if (selected.rowCount !== 1)
      throw new Error("The metric view must return exactly one summary row");
    const metrics: Record<string, number> = {};
    for (const col of cfg.columns) {
      const value = selected.rows[0][col];
      if (value === null) continue;
      const n =
        typeof value === "string" && /^-?\d+$/.test(value)
          ? Number(value)
          : value;
      if (!Number.isSafeInteger(n))
        throw new Error("Expected a safe integer for " + col);
      metrics[col] = n;
    }
    await db.query("COMMIT");
    return {
      version: 1 as const,
      rules: cfg.rules,
      observations: [{ phase: "after-run" as const, metrics }],
    };
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    db.release();
  }
}

/** Capture and record using a caller-owned pool; connection details are never serialized. */
export async function recordView(
  pool: pg.Pool,
  input: z.infer<typeof viewSchema>,
  options: RecordingOptions,
) {
  const cfg = viewSchema.parse(input);
  const evidence = await captureView(pool, cfg);
  return persistEvidence(
    {
      ...evidence,
      observations: evidence.observations.map((o) => ({
        ...o,
        point: cfg.schema + "." + cfg.view,
        occurrence: 1,
        provenance: {
          kind: "postgres-view",
          schema: cfg.schema,
          view: cfg.view,
          columns: cfg.columns,
          capturedAt: new Date().toISOString(),
        },
      })),
    },
    options,
    "postgres-view",
  );
}
