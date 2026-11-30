"use client";

import { useActionState } from "react";

import { initialApplicationActionState } from "@/app/applications/action-state";
import { refreshAllResumesAction } from "@/app/applications/actions";

/** Refresh all (Track 112, moved from the removed Review Queue): every prepared application whose resume changed. */
export function ResumeRefreshAll() {
  const [state, action, pending] = useActionState(refreshAllResumesAction, initialApplicationActionState);
  return (
    <section className="panel" aria-label="Resume changes">
      <div className="section-heading">
        <div>
          <h2>Resume changes</h2>
          <p>Refresh all rebuilds and re-verifies every prepared application whose resume changed since it was prepared. Unsubmitted filled forms are refilled.</p>
        </div>
        <form action={action}>
          <button className="secondary-button" type="submit" disabled={pending}>{pending ? "Refreshing…" : "Refresh all"}</button>
        </form>
      </div>
      <p className={`form-message ${state.status}`} aria-live="polite">{state.message}</p>
    </section>
  );
}
