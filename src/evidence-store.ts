import { createHash } from "node:crypto";
import { readdir, lstat, readFile, realpath } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { artifactSchema, results } from "./run.js";
import { applicationRunSchema, applicationResults } from "./record.js";
import { z } from "zod";
import { load, InputError } from "./io.js";

export const savedRunSchema = z.union([applicationRunSchema, artifactSchema]);
export const readRun = async (file: string) =>
  projectRun(await load(file, savedRunSchema));
export type EvidenceRun = ReturnType<typeof projectRun>;
const maxRuns = 100;
const maxBytes = 16 * 1024 * 1024;
export function projectRun(raw: unknown) {
  if (
    typeof raw === "object" &&
    raw !== null &&
    "kind" in raw &&
    raw.kind === "application-evidence"
  ) {
    const a = applicationRunSchema.parse(raw);
    return {
      ...a,
      origin: a.capture ? {sdk: "SDK recording", file: "Imported evidence file", "postgres-view": "PostgreSQL view capture"}[a.capture] : "Application evidence: capture method unavailable",
      scenarioId: a.scenario,
      name: a.project + " / " + a.scenario,
      variant: a.build ?? "Application evidence",
      signature: "application-evidence/1",
      ...applicationResults(a),
    };
  }
  const a = artifactSchema.parse(raw);
  const observations = a.observations.map((o, i) => ({
    ...o,
    point: o.phase === "after-batch" ? "batch-" + i : o.phase,
    occurrence: 1,
    provenance: {
      kind: "inventory-fixture" as const,
      runId: a.id,
      originalObservation: i,
    },
  }));
  const result = results(a);
  return {
    kind: "inventory-fixture",
    origin: a.execution === "replay" ? "Recorded-order replay" : a.execution === "original" ? "Original execution" : a.execution === "controlled-order" ? "Controlled-order execution" : "Execution provenance unavailable",
    project: "inventory-fixture",
    scenarioId: a.scenario.name,
    rules: a.scenario.rules,
    id: a.id,
    created: a.created,
    name: a.scenario.name,
    variant: a.variant,
    signature: createHash("sha256")
      .update(JSON.stringify(a.scenario))
      .digest("hex"),
    postgres: a.postgres,
    node: a.node,
    receipts: a.receipts,
    events: a.events,
    observations,
    schedule: a.schedule,
    ...result,
    findings: result.findings.map((f) => ({
      ...f,
      point: f.observation === null ? null : observations[f.observation]!.point,
      occurrence: f.observation === null ? null : 1,
    })),
  };
}

export async function catalog(root: string, label: string, missingOK = false) {
  const runs: ReturnType<typeof projectRun>[] = [];
  const issues: string[] = [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (err) {
    if (missingOK && (err as NodeJS.ErrnoException).code === "ENOENT")
      return { label, runs, issues };
    throw err;
  }
  const candidates: {
    name: string;
    file: string;
    mtime: number;
    size: number;
  }[] = [];
  const canonicalRoot = await realpath(root);
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      issues.push(entry.name + ": linked run directories are not followed");
      continue;
    }
    if (!entry.isDirectory() || entry.name.startsWith(".pending-")) continue;
    const file = join(root, entry.name, "run.json");
    try {
      // Reject links/junctions escaping an explicitly selected evidence root.
      const canonical = await realpath(file);
      const rel = relative(canonicalRoot, canonical);
      if (rel.startsWith("..") || isAbsolute(rel)) {
        issues.push(entry.name + ": run is outside the evidence root");
        continue;
      }
      const stat = await lstat(file);
      if (stat.isFile())
        candidates.push({
          name: entry.name,
          file,
          mtime: stat.mtimeMs,
          size: stat.size,
        });
      else issues.push(entry.name + ": expected a regular run.json file");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT")
        issues.push(entry.name + ": could not read the run");
    }
  }
  candidates.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name));
  const seen = new Set<string>();
  let bytes = 0;
  for (const [index, item] of candidates.entries()) {
    if (runs.length >= maxRuns || bytes >= maxBytes) {
      issues.push(
        `${candidates.length - index} older files omitted by the Studio size limit`,
      );
      break;
    }
    if (item.size > 3_000_000) {
      issues.push(item.name + ": file exceeds 3 MB");
      continue;
    }
    try {
      const run = projectRun(JSON.parse(await readFile(item.file, "utf8")));
      if (seen.has(run.id)) {
        issues.push(item.name + ": duplicate run ID");
        continue;
      }
      const cost = Buffer.byteLength(JSON.stringify(run));
      if (bytes + cost > maxBytes) {
        issues.push(item.name + ": exceeds remaining display budget");
        continue;
      }
      runs.push(run);
      seen.add(run.id);
      bytes += cost;
    } catch {
      issues.push(item.name + ": incompatible or incomplete artifact");
    }
  }
  runs.sort(
    (a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id),
  );
  return { label, runs, issues };
}

export function requireRun(runs: EvidenceRun[], id: string) {
  const run = runs.find((r) => r.id === id);
  if (!run)
    throw new InputError("Run is unavailable in the bounded evidence catalog");
  return run;
}
