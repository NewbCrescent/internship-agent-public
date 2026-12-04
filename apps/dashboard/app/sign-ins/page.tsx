import { currentSignInSession, listSignInHolds, readPipelineLock } from "@internship-agent/agent";
import { SignInWorkspace } from "@/components/sign-ins/SignInWorkspace";
import type { SignInHoldItem } from "@/components/sign-ins/SignInHoldList";
import { getActiveDataDirectory, getActiveDatabase } from "@/lib/active-profile";

export const dynamic = "force-dynamic";

export default async function SignInsPage() {
  const [database, dataDir] = await Promise.all([getActiveDatabase(), getActiveDataDirectory()]);
  const holds: SignInHoldItem[] = listSignInHolds(database).map((hold) => ({
    host: hold.host,
    url: hold.url,
    jobs: hold.jobs.map((job) => ({ jobId: job.jobId, company: job.company, title: job.title, stoppedAt: job.stoppedAt })),
    session: hold.session ? { status: hold.session.status, detail: hold.session.detail, checkedAt: hold.session.checkedAt } : null
  }));
  const session = currentSignInSession();
  const passRunning = readPipelineLock(dataDir) !== null;
  const held = holds.reduce((total, hold) => total + hold.jobs.length, 0);

  return (
    <div className="captcha-page">
      <header className="page-header compact-header">
        <div>
          <h1>Sign-ins</h1>
          <p>Sites whose apply page shows only sign-in choices. Press Sign in: the agent opens the site in its own browser on the PC and shows it here; you sign in yourself. Only your clicks and keys reach the page, and the agent never sees or stores your password. Once the page shows the application form, the held applications start again on the next pass.</p>
        </div>
      </header>

      <section className="metric-grid" aria-label="Sign-in totals">
        <article className="metric-card"><span>Sites</span><strong>{holds.length}</strong></article>
        <article className="metric-card"><span>Held applications</span><strong>{held}</strong></article>
      </section>

      {holds.length === 0 && !session ? (
        <section className="panel empty-state">
          <h3>No application is held by a sign-in.</h3>
          <p>Sites whose apply page shows only sign-in choices appear here.</p>
        </section>
      ) : (
        <SignInWorkspace holds={holds} session={session} passRunning={passRunning} />
      )}
    </div>
  );
}
