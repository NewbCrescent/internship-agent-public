import { restoreSkippedApplicationAction } from "@/app/applications/actions";

/** At most this many skips are listed (the newest first), so the panel stays bounded. */
const SHOWN = 50;

/** Skipped postings with Restore (Track 112, moved from the removed Review Queue). Empty: renders nothing. */
export function SkippedPostings({ skipped }: { skipped: Array<{ jobId: string; title: string; reason: string; preferenceNote: string | null }> }) {
  if (skipped.length === 0) return null;
  const shown = skipped.slice(0, SHOWN);
  return (
    <section className="panel" aria-label="Skipped postings">
      <h2>Skipped postings</h2>
      <p className="form-help">Skipped postings never start on their own. Restore one and the next pass may start it.</p>
      {skipped.length > SHOWN ? <p className="form-help">Showing the {SHOWN} newest of {skipped.length} skipped postings.</p> : null}
      <ul className="fact-list">
        {shown.map(({ jobId, title, reason, preferenceNote }) => (
          <li key={jobId}>
            <strong>{title}</strong> · {reason}
            {preferenceNote ? <p>Preference note: {preferenceNote}</p> : null}
            <form action={restoreSkippedApplicationAction}>
              <input type="hidden" name="jobId" value={jobId} />
              <button className="review-button" type="submit">Restore</button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
