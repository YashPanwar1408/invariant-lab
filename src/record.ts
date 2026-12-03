import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { evaluate, observationSchema, rulesSchema, verdict } from "./model.js";

const identifier = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/);
export const provenanceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.enum(["integration-test", "static-example"]),
    source: z.string().min(1).max(300),
    capturedAt: z.iso.datetime(),
  }),
  z.strictObject({
    kind: z.literal("postgres-view"),
    schema: identifier,
    view: identifier,
    columns: z.array(identifier).min(1).max(60),
    capturedAt: z.iso.datetime(),
  }),
]);
export const applicationObservationSchema = z.strictObject({
  point: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,159}$/),
  // Explicit identity within a repeated point; never inferred from array position.
  occurrence: z.number().int().min(1).max(1000000),
  phase: observationSchema.shape.phase,
  metrics: z.record(identifier, z.number().finite().safe().nullable()),
  provenance: provenanceSchema,
});
export const applicationEvidenceSchema = z.strictObject({
  version: z.literal(1),
  rules: rulesSchema,
  observations: z
    .array(applicationObservationSchema)
    .max(1000)
    .refine(
      (rows) =>
        new Set(rows.map((o) => JSON.stringify([o.point, o.occurrence])))
          .size === rows.length,
      "Observation point and occurrence must be unique",
    ),
});
export const recordingMetadataSchema = z.strictObject({
  project: identifier,
  scenario: identifier,
  build: z.string().min(1).max(200).optional(),
});
export const applicationRunSchema = applicationEvidenceSchema.extend({
  kind: z.literal("application-evidence"),
  capture: z.enum(["sdk", "file", "postgres-view"]).optional(),
  id: z.uuid(),
  created: z.iso.datetime(),
  ...recordingMetadataSchema.shape,
});
export type ApplicationEvidence = z.infer<typeof applicationEvidenceSchema>;
export type ApplicationRun = z.infer<typeof applicationRunSchema>;
export type RecordingOptions = z.infer<typeof recordingMetadataSchema> & {
  out?: string;
};

export function applicationResults(a: ApplicationEvidence) {
  const observations = a.observations.map((o) => ({
    phase: o.phase,
    metrics: Object.fromEntries(
      Object.entries(o.metrics).filter(
        (entry): entry is [string, number] => entry[1] !== null,
      ),
    ),
  }));
  const findings = evaluate(a.rules, observations).map((f) => {
    const observation =
      f.observation === null ? undefined : a.observations[f.observation];
    const rule = a.rules.find((r) => r.id === f.id)!;
    return {
      ...f,
      point: observation?.point ?? null,
      occurrence: observation?.occurrence ?? null,
      actualOperand: rule.left,
      expectedOperand: rule.right,
    };
  });
  return { status: verdict(findings), findings };
}

/** Save executed measurements without throwing on a failed or inconclusive rule.
 * Returns the immutable run, evaluated findings, and absolute artifact directory.
 * Input/IO errors throw. Caller-owned provenance must not contain secrets.
 */
export async function recordEvidence(
  input: ApplicationEvidence,
  options: RecordingOptions,
) {
  return persistEvidence(input, options, "sdk");
}

export async function persistEvidence(input: ApplicationEvidence, options: RecordingOptions, capture: NonNullable<ApplicationRun["capture"]>) {
  const { out = ".invariantlab/runs", ...metadata } = options;
  const evidence = applicationEvidenceSchema.parse(input);
  const run = applicationRunSchema.parse({
    ...evidence,
    ...recordingMetadataSchema.parse(metadata),
    kind: "application-evidence",
    capture,
    id: randomUUID(),
    created: new Date().toISOString(),
  });
  const result = applicationResults(run);
  const runJson = JSON.stringify(run, null, 2) + "\n";
  if (Buffer.byteLength(runJson) > 3_000_000)
    throw new Error("Application run exceeds the 3 MB Studio artifact limit");
  const root = resolve(out);
  await mkdir(root, { recursive: true });
  const staging = join(root, ".pending-" + run.id);
  const directory = join(root, run.id);
  await mkdir(staging);
  try {
    for (const [name, content] of [
      ["run.json", runJson],
      ["results.json", JSON.stringify(result, null, 2) + "\n"],
    ] as const) {
      const handle = await open(join(staging, name), "wx", 0o600);
      try {
        await handle.writeFile(content);
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    // Same-filesystem rename publishes the complete directory in one operation.
    // Abrupt termination leaves only a hidden staging directory, ignored by Studio.
    await rename(staging, directory);
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return { run, directory, ...result };
}
