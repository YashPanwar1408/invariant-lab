import { z } from "zod";
import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { rulesSchema, verdict } from "./model.js";
import { applicationObservationSchema } from "./record.js";
import { evaluateNamed } from "./reducer.js";
import type { MinimalFailure } from "./reducer.js";

const namedSchema = applicationObservationSchema.extend({
  provenance: z.union([
    applicationObservationSchema.shape.provenance,
    z.strictObject({
      kind: z.literal("inventory-fixture"),
      runId: z.uuid(),
      originalObservation: z.number().int().nonnegative(),
    }),
  ]),
});
const sizeSchema = z.strictObject({
  rules: z.number().int().nonnegative(),
  observations: z.number().int().nonnegative(),
  metrics: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
export const minimalFailureSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal("minimal-failure"),
  scope: z.string(),
  originalVerdict: z.literal("FAIL").default("FAIL"),
  source: z.strictObject({
    runId: z.uuid(),
    kind: z.enum(["application-evidence", "inventory-fixture"]),
    project: z.string(),
    scenario: z.string(),
  }),
  selector: z.strictObject({
    rule: z.string(),
    point: z.string(),
    occurrence: z.number().int().positive(),
  }),
  evidence: z.strictObject({
    version: z.literal(1),
    rules: rulesSchema.refine((r) => r.length === 1),
    observations: z.array(namedSchema).length(1),
  }),
  mapping: z
    .array(
      z.strictObject({
        originalIndex: z.number().int().nonnegative(),
        reducedIndex: z.literal(0),
        point: z.string(),
        occurrence: z.number().int().positive(),
        phase: applicationObservationSchema.shape.phase,
      }),
    )
    .length(1),
  finding: z.strictObject({
    id: z.string(),
    description: z.string(),
    phase: applicationObservationSchema.shape.phase,
    observation: z.literal(0),
    status: z.literal("FAIL"),
    actual: z.number().safe(),
    expected: z.number().safe(),
    expression: z.string(),
    detail: z.string(),
    point: z.string(),
    occurrence: z.number().int().positive(),
    actualOperand: z.string(),
    expectedOperand: z.union([z.string(), z.number().safe()]),
  }),
  originalSize: sizeSchema,
  reducedSize: sizeSchema,
  evaluations: z.number().int().min(1).max(4),
  accepted: z.array(z.string()).max(3),
  explanation: z.string(),
});
export function verifyFailureEvidence(input: unknown) {
  const fixture = minimalFailureSchema.parse(input);
  const finding = evaluateNamed(
    fixture.evidence.rules,
    fixture.evidence.observations,
  )[0]!;
  for (const key of [
    "id",
    "phase",
    "status",
    "actual",
    "expected",
    "expression",
    "point",
    "occurrence",
    "actualOperand",
    "expectedOperand",
  ] as const)
    if (finding[key] !== fixture.finding[key])
      throw new Error("Recorded failure self-check mismatch: " + key);
  const mapping = fixture.mapping[0]!,
    o = fixture.evidence.observations[0]!;
  if (
    mapping.point !== o.point ||
    mapping.occurrence !== o.occurrence ||
    mapping.phase !== o.phase ||
    fixture.selector.rule !== finding.id ||
    fixture.selector.point !== o.point ||
    fixture.selector.occurrence !== o.occurrence
  )
    throw new Error("Recorded failure identity mismatch");
  const status = verdict([finding]);
  if (status !== fixture.originalVerdict)
    throw new Error("Original recorded verdict mismatch");
  return { fixture, finding, status };
}
export function evaluateRegression(input: unknown, freshObservations: unknown) {
  const { fixture } = verifyFailureEvidence(input);
  const observations = z
    .array(namedSchema)
    .max(1000)
    .refine(
      (rows) =>
        new Set(rows.map((o) => JSON.stringify([o.point, o.occurrence])))
          .size === rows.length,
      "Duplicate fresh observation identity",
    )
    .parse(freshObservations);
  const selected = observations.filter(
    (o) =>
      o.point === fixture.selector.point &&
      o.occurrence === fixture.selector.occurrence,
  );
  const findings = evaluateNamed(fixture.evidence.rules, selected);
  return { status: verdict(findings), findings };
}

/** Atomically publish a new UUID bundle; never replace an existing output. */
export async function publishBundle(
  root: string,
  files: Record<string, string>,
) {
  const parent = resolve(root),
    id = randomUUID();
  await mkdir(parent, { recursive: true });
  const pending = join(parent, ".pending-" + id),
    directory = join(parent, id);
  await mkdir(pending);
  try {
    for (const [name, content] of Object.entries(files)) {
      if (!/^[a-zA-Z0-9_.-]+$/.test(name))
        throw new Error("Invalid bundle filename");
      const f = await open(join(pending, name), "wx", 0o600);
      try {
        await f.writeFile(content);
        await f.sync();
      } finally {
        await f.close();
      }
    }
    await rename(pending, directory);
    return directory;
  } catch (error) {
    await rm(pending, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
export async function exportRegression(
  input: MinimalFailure,
  root: string,
  provider: "starter" | "content" = "starter",
) {
  const { fixture } = verifyFailureEvidence(input);
  if (
    provider === "content" &&
    (fixture.source.project !== "content-api" ||
      fixture.source.scenario !== "transcript-import")
  )
    throw new Error(
      "The content provider requires content-api / transcript-import evidence",
    );
  const common = `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { readFile } from "node:fs/promises";\nconst fixture = JSON.parse(await readFile(new URL("./evidence.json", import.meta.url), "utf8"));\n`;
  return publishBundle(root, {
    "evidence.json": JSON.stringify(input, null, 2) + "\n",
    "historical.test.mjs":
      common +
      `import { verifyFailureEvidence } from "invariantlab-local";\ntest("saved evidence still reproduces the original failure (not a current-code regression)", () => {\n  assert.equal(verifyFailureEvidence(fixture).status, fixture.originalVerdict);\n});\n`,
    "regression.test.mjs":
      common +
      `import { evaluateRegression } from "invariantlab-local";\nimport { observe } from "./observation-provider.mjs";\ntest("fresh application state satisfies the business rule", async () => {\n  const observations = await observe(fixture.selector);\n  const result = evaluateRegression(fixture, observations);\n  assert.equal(result.status, "PASS", JSON.stringify(result.findings, null, 2));\n});\n`,
    "observation-provider.mjs":
      provider === "content"
        ? `// Runs the shipped worker against synthetic inputs on every invocation.\nimport { collectContentEvidence } from "invariantlab-local/examples/content-ingestion/provider";\nexport async function observe() {\n  return (await collectContentEvidence(process.env.INVARIANTLAB_CONTENT_VARIANT ?? "corrected")).observations;\n}\n`
        : `// Replace this body with your integration setup, operations/retry and a fresh read.\n// Return named observations with point, occurrence, phase, metrics and provenance.\n// Do not load evidence.json here: that only describes the historical failure.\nexport async function observe(selector) {\n  throw new Error("Connect a real application observation provider for " + selector.point);\n}\n`,
    "README.md": `# Exported business-rule regression\n\nInstall the local invariantlab-local tarball in your test project. Keep these files together.\n\nRun \`node --test historical.test.mjs\` to self-check yesterday's saved failure.\nRun \`node --test regression.test.mjs\` to check freshly collected application state after a fix.\n\nProvider: ${provider}. ${provider === "starter" ? "The starter intentionally fails until you connect real application code; it is not a passing placeholder." : "The content provider executes the installed example worker each time. In PowerShell set $env:INVARIANTLAB_CONTENT_VARIANT = 'incorrect' to observe failure; use 'corrected' to verify the fix."}\n\nThe original artifact was preserved. Reduction concerns observations, not execution replay.\n`,
  });
}
