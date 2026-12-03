import type { Finding, Rule } from "./model.js";

export interface ComparableRun {
  kind: string;
  project: string;
  scenarioId: string;
  signature: string;
  rules: Rule[];
  observations: {
    point: string;
    occurrence: number;
    phase: string;
    metrics: Record<string, number | null>;
  }[];
  findings: (Finding & { point: string | null; occurrence: number | null })[];
}
export function observationKey(o: {
  point: string | null;
  occurrence: number | null;
  phase: string;
}) {
  return JSON.stringify([o.phase, o.point, o.occurrence]);
}
export function compatibility(
  a: ComparableRun,
  b: ComparableRun,
): string | null {
  if (a.kind !== b.kind)
    return "Application evidence and inventory fixture runs have different sources.";
  if (a.project !== b.project) return "Projects differ.";
  if (a.scenarioId !== b.scenarioId) return "Scenarios differ.";
  const rules = (r: ComparableRun) =>
    JSON.stringify(
      [...r.rules]
        .sort((x, y) => x.id.localeCompare(y.id))
        .map((x) => [x.id, x.description, x.phase, x.left, x.op, x.right]),
    );
  if (rules(a) !== rules(b))
    return "Rule definitions differ (including added or removed rules).";
  if (a.signature !== b.signature)
    return "Inventory scenario configurations differ.";
  if (
    a.observations.length &&
    b.observations.length &&
    !a.observations.some((o) =>
      b.observations.some((p) => observationKey(o) === observationKey(p)),
    )
  )
    return "No shared observation points and occurrences.";
  return null;
}
export function compareEvidence(a: ComparableRun, b: ComparableRun) {
  const reason = compatibility(a, b);
  if (reason) return { reason, findings: [], observations: [] };
  const pair = <T>(left: T[], right: T[], key: (x: T) => string) => {
    const l = new Map(left.map((v) => [key(v), v]));
    const r = new Map(right.map((v) => [key(v), v]));
    return [...new Set([...l.keys(), ...r.keys()])].map((k) => ({
      before: l.get(k),
      after: r.get(k),
    }));
  };
  return {
    reason: null,
    findings: pair(a.findings, b.findings, (f) =>
      JSON.stringify([f.id, observationKey(f)]),
    ),
    observations: pair(a.observations, b.observations, observationKey),
  };
}
