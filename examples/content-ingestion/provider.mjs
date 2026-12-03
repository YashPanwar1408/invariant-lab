import { ContentWorker } from "./worker.mjs";
export const rules = [
  {
    id: "content.nonnegative",
    description: "Weak: completed count is nonnegative",
    phase: "after-batch",
    left: "jobsCompleted",
    op: "gte",
    right: 0,
  },
  {
    id: "content.completed-once",
    description:
      "Every logical import completes exactly once in the drained worker",
    phase: "after-batch",
    left: "jobsCompleted",
    op: "eq",
    right: "uniqueLogicalImports",
  },
  {
    id: "content.transcripts",
    description: "Every accepted logical import has one transcript",
    phase: "after-batch",
    left: "uniqueTranscripts",
    op: "eq",
    right: "jobsAccepted",
  },
];
// Static synthetic INPUTS, not canned observations or verdicts. No external APIs.
const jobs = [
  {
    id: "short-001",
    platform: "YouTube Shorts",
    transcript: "A synthetic tutorial about planting herbs.",
  },
  {
    id: "reel-001",
    platform: "Instagram Reels",
    transcript: "A synthetic clip about growing basil indoors.",
  },
];

export async function collectContentEvidence(variant = "corrected") {
  const worker = new ContentWorker();
  const observations = [];
  const observe = (point) =>
    observations.push({
      point,
      occurrence: 1,
      phase: "after-batch",
      metrics: worker.summary(variant),
      provenance: {
        kind: "integration-test",
        source:
          "content-ingestion/worker.mjs summary; synthetic transcript inputs",
        capturedAt: new Date().toISOString(),
      },
    });
  for (const job of jobs) worker.accept(job);
  await Promise.all(jobs.map((job) => worker.process(job.id)));
  observe("after-imports");
  worker.accept(jobs[0]); // Redelivery carries the same logical key.
  await worker.process(jobs[0].id);
  observe("after-retry");
  return { version: 1, rules, observations };
}
