import type { Rule, Observation, Finding, Outcome } from "./model.js";

export function evaluate(
  rules: Rule[],
  observations: Observation[],
): Finding[] {
  return rules.flatMap((r) => {
    const expression =
      r.left + " " + { eq: "=", lte: "≤", gte: "≥" }[r.op] + " " + r.right;
    const base = {
      id: r.id,
      description: r.description,
      phase: r.phase,
      expression,
    };
    const rows: Finding[] = [];
    observations.forEach((sample, index) => {
      if (sample.phase !== r.phase) return;
      const read = (name: string) =>
        Object.hasOwn(sample.metrics, name) ? sample.metrics[name] : undefined;
      const actual = read(r.left);
      const expected = typeof r.right === "number" ? r.right : read(r.right);
      const missing = actual === undefined || expected === undefined;
      const ok =
        !missing &&
        (r.op === "eq"
          ? actual === expected
          : r.op === "lte"
            ? actual <= expected
            : actual >= expected);
      rows.push({
        ...base,
        observation: index,
        actual: actual ?? null,
        expected: expected ?? null,
        status: missing ? "INCONCLUSIVE" : ok ? "PASS" : "FAIL",
        detail: missing
          ? "A required metric is missing"
          : "Evaluated at this observation",
      });
    });
    if (!rows.length)
      rows.push({
        ...base,
        observation: null,
        actual: null,
        expected: null,
        status: "INCONCLUSIVE",
        detail: "No observation for this phase",
      });
    return rows;
  });
}

export function verdict(findings: Finding[]): Outcome {
  if (findings.some((f) => f.status === "FAIL")) return "FAIL";
  if (!findings.length || findings.some((f) => f.status === "INCONCLUSIVE"))
    return "INCONCLUSIVE";
  return "PASS";
}
