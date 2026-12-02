/** Periodic background jobs. In production these run every hour. */
export interface ScheduledJob {
  name: string;
  /** Returns the number of records the run affected. */
  run(): number;
}

export class Scheduler {
  private readonly jobs: ScheduledJob[] = [];

  register(job: ScheduledJob): void {
    this.jobs.push(job);
  }

  runAll(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const job of this.jobs) result[job.name] = job.run();
    return result;
  }
}
