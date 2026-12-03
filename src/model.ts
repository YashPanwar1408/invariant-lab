import { z } from "zod";

const identifier = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/);
const finite = z.number().finite().safe();
const rule = z.strictObject({
  id: identifier,
  description: z.string().min(1).max(300),
  phase: z.enum(["before-run", "after-batch", "after-run"]),
  left: identifier,
  op: z.enum(["eq", "lte", "gte"]),
  right: z.union([finite, identifier]),
});
export const rulesSchema = z
  .array(rule)
  .min(1)
  .max(80)
  .refine(
    (rules) => new Set(rules.map((r) => r.id)).size === rules.length,
    "Rule IDs must be unique",
  );
const delivery = z.strictObject({
  key: identifier,
  units: z.number().int().min(1).max(1000),
  fault: z.enum(["before-commit", "lost-ack"]).optional(),
  delayMs: z.number().int().min(0).max(500).optional(),
});
export const scenarioSchema = z
  .strictObject({
    version: z.literal(1),
    name: z.string().min(1).max(120),
    initialStock: z.number().int().min(0).max(10000),
    batches: z.array(z.array(delivery).min(1).max(12)).min(1).max(30),
    rules: rulesSchema,
  })
  .superRefine((s, ctx) => {
    const seen = new Map<string, number>();
    for (const request of s.batches.flat()) {
      if (seen.has(request.key) && seen.get(request.key) !== request.units) {
        ctx.addIssue({
          code: "custom",
          message: "Deliveries sharing a key must agree on units",
        });
      }
      seen.set(request.key, request.units);
    }
  });
export type Scenario = z.infer<typeof scenarioSchema>;
export type Delivery = z.infer<typeof delivery>;
export type Rule = z.infer<typeof rule>;
export const observationSchema = z.strictObject({
  phase: rule.shape.phase,
  metrics: z.record(identifier, finite),
});
export type Observation = z.infer<typeof observationSchema>;
export const variants = ["reference", "stale-report", "all-receipts"] as const;
export type Variant = (typeof variants)[number];
export type Outcome = "PASS" | "FAIL" | "INCONCLUSIVE";
export interface Finding {
  id: string;
  description: string;
  phase: Rule["phase"];
  observation: number | null;
  status: Outcome;
  actual: number | null;
  expected: number | null;
  expression: string;
  detail: string;
}

export { evaluate, verdict } from "./evaluator.js";
export const evidenceSchema = z.strictObject({
  version: z.literal(1),
  rules: rulesSchema,
  observations: z.array(observationSchema).max(1000),
});
