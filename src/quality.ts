import { z } from "zod";
import { observationSchema, evaluate, verdict } from "./model.js";
import type { Rule } from "./model.js";

export const suiteSchema = z
  .strictObject({
    version: z.literal(1),
    cases: z
      .array(
        z.strictObject({
          name: z.string().min(1).max(100),
          kind: z.enum(["valid", "invalid"]),
          observations: z.array(observationSchema).max(100),
        }),
      )
      .min(2)
      .max(80),
  })
  .refine(
    (s) =>
      s.cases.some((c) => c.kind === "valid") &&
      s.cases.some((c) => c.kind === "invalid"),
    "Provide a valid reference and at least one invalid case",
  );
export function quality(rules: Rule[], suite: z.infer<typeof suiteSchema>) {
  const cases = suite.cases.map((c) => {
    const findings = evaluate(rules, c.observations);
    const checks = rules.map((r) => ({
      id: r.id,
      status: verdict(findings.filter((f) => f.id === r.id)),
      findings: findings
        .filter((f) => f.id === r.id)
        .map((f) => ({
          ...f,
          actualOperand: r.left,
          expectedOperand: r.right,
        })),
    }));
    return { name: c.name, kind: c.kind, checks };
  });
  const eligible = rules.filter((_, i) =>
    cases
      .filter((c) => c.kind === "valid")
      .every((c) => c.checks[i]?.status === "PASS"),
  );
  const invalid = cases.filter((c) => c.kind === "invalid");
  const detected = invalid.filter((c) =>
    c.checks.some(
      (f) => f.status === "FAIL" && eligible.some((r) => r.id === f.id),
    ),
  ).length;
  const complete = cases.every((c) =>
    c.checks.every((f) => f.status !== "INCONCLUSIVE"),
  );
  return {
    cases,
    detected,
    total: invalid.length,
    validRules: eligible.length,
    caught: invalid
      .filter((c) =>
        c.checks.some(
          (f) => f.status === "FAIL" && eligible.some((r) => r.id === f.id),
        ),
      )
      .map((c) => c.name),
    missed: invalid
      .filter(
        (c) =>
          !c.checks.some(
            (f) => f.status === "FAIL" && eligible.some((r) => r.id === f.id),
          ),
      )
      .map((c) => c.name),
    falseAlarms: cases
      .filter((c) => c.kind === "valid")
      .flatMap((c) =>
        c.checks
          .filter((f) => f.status === "FAIL")
          .map((f) => ({ case: c.name, rule: f.id })),
      ),
    neverDetects: rules
      .filter(
        (r) =>
          !invalid.some((c) =>
            c.checks.some((f) => f.id === r.id && f.status === "FAIL"),
          ),
      )
      .map((r) => r.id),
    inconclusiveCases: cases
      .filter((c) => c.checks.some((f) => f.status === "INCONCLUSIVE"))
      .map((c) => c.name),
    eligibleRules: eligible.map((r) => r.id),
    success:
      complete &&
      eligible.length === rules.length &&
      detected === invalid.length,
  };
}
