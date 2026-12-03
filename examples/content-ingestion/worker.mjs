/** Tiny executed worker. Inputs are synthetic; measurements come from this state. */
export class ContentWorker {
  imports = new Map();
  transcripts = new Map();
  completionAttempts = [];

  accept(job) {
    if (!this.imports.has(job.id))
      this.imports.set(job.id, { ...job, completed: false });
  }

  async process(id) {
    const job = this.imports.get(id);
    if (!job) throw new Error("Unknown logical import");
    // Retry the real processing path, keeping one transcript per logical import.
    const words = job.transcript.trim().split(/\s+/).length;
    await Promise.resolve();
    this.transcripts.set(id, { platform: job.platform, words });
    job.completed = true;
    this.completionAttempts.push(id);
  }

  summary(variant) {
    if (!["incorrect", "corrected"].includes(variant))
      throw new Error("Unknown summary");
    return {
      jobsAccepted: this.imports.size,
      // Deliberate reporting defect: attempts are counted as completed jobs.
      jobsCompleted:
        variant === "incorrect"
          ? this.completionAttempts.length
          : [...this.imports.values()].filter((job) => job.completed).length,
      uniqueTranscripts: this.transcripts.size,
      uniqueLogicalImports: this.imports.size,
    };
  }
}
