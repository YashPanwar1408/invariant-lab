import { evaluate } from "./evaluator.js";
import type { Rule } from "./model.js";
import type { EvidenceRun } from "./evidence-store.js";

export type FailureSelector = {
  rule: string;
  point: string;
  occurrence: number;
};
export type NamedObservation = {
  point: string;
  occurrence: number;
  phase: Rule["phase"];
  metrics: Record<string, number | null>;
  provenance: EvidenceRun["observations"][number]["provenance"];
};
export function evaluateNamed(rules: Rule[], observations: NamedObservation[]) {
  const plain = observations.map((o) => ({
    phase: o.phase,
    metrics: Object.fromEntries(
      Object.entries(o.metrics).filter(
        (p): p is [string, number] => p[1] !== null,
      ),
    ),
  }));
  return evaluate(rules, plain).map((f) => {
    const o = f.observation === null ? undefined : observations[f.observation];
    const r = rules.find((r) => r.id === f.id)!;
    return {
      ...f,
      point: o?.point ?? null,
      occurrence: o?.occurrence ?? null,
      actualOperand: r.left,
      expectedOperand: r.right,
    };
  });
}

/** Deterministic structural reduction for independent numeric comparisons.
 * At most four evaluator invocations; never executes application code.
 */
export function reduceFailure(run: EvidenceRun, selector: FailureSelector) {
  const rule = run.rules.find((r) => r.id === selector.rule);
  const originalIndex = run.observations.findIndex(
    (o) => o.point === selector.point && o.occurrence === selector.occurrence,
  );
  if (!rule || originalIndex < 0)
    throw new Error("Unknown rule or observation identity");
  const target = run.observations[originalIndex]!;
  const originalFinding = evaluateNamed([rule], [target])[0]!;
  if (originalFinding.status !== "FAIL")
    throw new Error("Select an observed failed assertion");
  let evaluations = 1;
  let evidence = {
    version: 1 as const,
    rules: run.rules,
    observations: run.observations as NamedObservation[],
  };
  const size = (e: typeof evidence) => ({
    rules: e.rules.length,
    observations: e.observations.length,
    metrics: e.observations.reduce(
      (n, o) => n + Object.keys(o.metrics).length,
      0,
    ),
    bytes: new TextEncoder().encode(JSON.stringify(e)).length,
  });
  const originalSize = size(evidence);
  const accepted: string[] = [];
  const accept = (candidate: typeof evidence, description: string) => {
    evaluations++;
    const f = evaluateNamed(candidate.rules, candidate.observations).find(
      (f) =>
        f.id === selector.rule &&
        f.point === selector.point &&
        f.occurrence === selector.occurrence,
    );
    if (
      f?.status !== "FAIL" ||
      f.actual !== originalFinding.actual ||
      f.expected !== originalFinding.expected ||
      f.expression !== originalFinding.expression
    )
      throw new Error("Reduction changed the verified failure");
    evidence = candidate;
    accepted.push(description);
  };
  accept({ ...evidence, rules: [rule] }, "Retained the named rule");
  accept(
    { ...evidence, observations: [target] },
    "Retained only the selected observation identity",
  );
  const operands = new Set([
    rule.left,
    ...(typeof rule.right === "string" ? [rule.right] : []),
  ]);
  const metrics = Object.fromEntries(
    Object.entries(target.metrics).filter(([key]) => operands.has(key)),
  );
  accept(
    { ...evidence, observations: [{ ...target, metrics }] },
    "Retained only required operand metrics",
  );
  return {
    version: 1 as const,
    kind: "minimal-failure" as const,
    scope: "Saved observations only; no live execution or replay",
    originalVerdict: "FAIL" as const,
    source: {
      runId: run.id,
      kind: run.kind,
      project: run.project,
      scenario: run.scenarioId,
    },
    selector,
    originalSize,
    reducedSize: size(evidence),
    evaluations,
    accepted,
    mapping: [
      {
        originalIndex,
        reducedIndex: 0,
        point: target.point,
        occurrence: target.occurrence,
        phase: target.phase,
      },
    ],
    evidence,
    finding: { ...originalFinding, observation: 0 },
    explanation: `${rule.id} fails at ${target.point} / ${target.occurrence}: ${rule.left}=${originalFinding.actual}; expected ${rule.right}=${originalFinding.expected}; ${originalFinding.expression} is false.`,
  };
}
export type MinimalFailure = ReturnType<typeof reduceFailure>;
