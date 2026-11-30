/** How a job status reads on the dashboard (Track 112): READY_FOR_REVIEW is a prepared package the pipeline starts on its own. */
export function statusLabel(status: string): string {
  return status === "READY_FOR_REVIEW" ? "ready to apply" : status.toLocaleLowerCase("en-US");
}
