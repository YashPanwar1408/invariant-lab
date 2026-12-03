/** Public API for evidence captured by application-owned integration tests. */
import { evidenceSchema, evaluate, verdict } from "./model.js";
export { checkpoint, withCheckpoints } from "./checkpoints.js";
export {
  rulesSchema,
  observationSchema,
  evidenceSchema,
  scenarioSchema,
} from "./model.js";
export type { Observation, Rule, Finding, Scenario } from "./model.js";
export {
  recordEvidence,
  applicationEvidenceSchema,
  applicationRunSchema,
} from "./record.js";
export type {
  ApplicationEvidence,
  ApplicationRun,
  RecordingOptions,
} from "./record.js";
export { recordView, viewSchema } from "./postgres-view.js";
export { verifyFailureEvidence, evaluateRegression } from "./regression.js";
export { assessQualitySuite, projectQualitySchema } from "./project-quality.js";
export { reduceFailure } from "./reducer.js";
export { exportRegression } from "./regression.js";
export { projectRun } from "./evidence-store.js";

export function assessEvidence(input: unknown) {
  const { rules, observations } = evidenceSchema.parse(input);
  const findings = evaluate(rules, observations);
  return { status: verdict(findings), findings };
}
