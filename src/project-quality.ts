import { z } from "zod";
import { rulesSchema } from "./model.js";
import { applicationObservationSchema } from "./record.js";
import { quality } from "./quality.js";
import { requireRun } from "./evidence-store.js";
import type { EvidenceRun } from "./evidence-store.js";
import { load, InputError } from "./io.js";

const named = applicationObservationSchema.omit({ provenance: true });
const source = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("synthetic"),
    description: z.string().min(1).max(300),
    observations: z
      .array(named)
      .max(100)
      .refine(
        (rows) =>
          new Set(rows.map((o) => JSON.stringify([o.point, o.occurrence])))
            .size === rows.length,
        "Duplicate observation identity",
      ),
  }),
  z.strictObject({ kind: z.literal("recorded-run"), runId: z.uuid() }),
]);
export const projectQualitySchema = z
  .strictObject({
    version: z.literal(1),
    kind: z.literal("quality-suite"),
    name: z.string().min(1).max(100),
    project: z.string().min(1).max(80),
    scenario: z.string().min(1).max(120),
    rules: rulesSchema,
    cases: z
      .array(
        z.strictObject({
          name: z.string().min(1).max(100),
          kind: z.enum(["valid", "invalid"]),
          source,
        }),
      )
      .min(2)
      .max(80),
  })
  .refine(
    (s) => new Set(s.cases.map((c) => c.name)).size === s.cases.length,
    "Duplicate case names",
  )
  .refine(
    (s) =>
      s.cases.some((c) => c.kind === "valid") &&
      s.cases.some((c) => c.kind === "invalid"),
    "Provide valid and invalid cases",
  );
export type ProjectQualitySuite = z.infer<typeof projectQualitySchema>;
export function assessQualitySuite(input: unknown, runs: EvidenceRun[] = []) {
  const suite = projectQualitySchema.parse(input);
  const cases = suite.cases.map((c) => {
    if (c.source.kind === "synthetic")
      return {
        ...c,
        observations: c.source.observations,
        origin: "Synthetic example",
      };
    const run = requireRun(runs, c.source.runId);
    if (run.project !== suite.project || run.scenarioId !== suite.scenario)
      throw new InputError(
        "Quality case belongs to a different project or scenario: " + c.name,
      );
    // Suites deliberately may test new rule definitions on saved measurements.
    const live =
      run.kind === "inventory-fixture" ||
      run.observations.every((o) => o.provenance.kind !== "static-example");
    return {
      ...c,
      observations: run.observations,
      origin: live
        ? "Recorded application measurements"
        : "Recorded static example",
    };
  });
  const report = quality(suite.rules, {
    version: 1,
    cases: cases.map((c) => ({
      ...c,
      observations: c.observations.map((o) => ({
        phase: o.phase,
        metrics: Object.fromEntries(
          Object.entries(o.metrics).filter(
            (e): e is [string, number] => e[1] !== null,
          ),
        ),
      })),
    })),
  });
  return {
    ...report,
    name: suite.name,
    project: suite.project,
    scenario: suite.scenario,
    rules: suite.rules,
    cases: report.cases.map((c, index) => ({
      ...c,
      source:
        cases[index]!.source.kind === "recorded-run"
          ? cases[index]!.source
          : {
              kind: "synthetic",
              description: (cases[index]!.source as { description: string })
                .description,
            },
      origin: cases[index]!.origin,
      observations: cases[index]!.observations,
      checks: c.checks.map((check) => ({
        ...check,
        findings: check.findings.map((f) => ({
          ...f,
          point:
            f.observation === null
              ? null
              : cases[index]!.observations[f.observation]!.point,
          occurrence:
            f.observation === null
              ? null
              : cases[index]!.observations[f.observation]!.occurrence,
        })),
      })),
    })),
  };
}
export async function loadQualitySuites(paths: string[], runs: EvidenceRun[]) {
  if (paths.length > 8)
    throw new InputError("At most eight quality suites can be loaded");
  return Promise.all(
    paths.map(async (path) =>
      assessQualitySuite(await load(path, projectQualitySchema), runs),
    ),
  );
}
