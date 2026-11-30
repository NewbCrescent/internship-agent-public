import { currentCaptchaSession, listCaptchaHolds, readPipelineLock } from "@internship-agent/agent";
import { manualOnly } from "@internship-agent/domain";
import { CaptchaWorkspace } from "@/components/captchas/CaptchaWorkspace";
import { getActiveDataDirectory, getActiveDatabase } from "@/lib/active-profile";

export const dynamic = "force-dynamic";

export default async function CaptchasPage() {
  const [database, dataDir] = await Promise.all([getActiveDatabase(), getActiveDataDirectory()]);
  const holds = listCaptchaHolds(database, dataDir);
  const session = currentCaptchaSession();
  const passRunning = readPipelineLock(dataDir) !== null;
  const manual = manualOnly();
  const solvable = holds.filter((hold) => hold.solvable).length;

  return (
    <div className="captcha-page">
      <header className="page-header compact-header">
        <div>
          <h1>CAPTCHAs</h1>
          <p>Applications a site stopped with a CAPTCHA. Press Solve: the agent opens the application in its own browser on the PC, fills it from your saved answers, and shows you the CAPTCHA here when the site asks. Only your clicks and keys reach the page; the agent never solves or touches a CAPTCHA.</p>
        </div>
      </header>

      <section className="metric-grid" aria-label="CAPTCHA totals">
        <article className="metric-card"><span>Held by a CAPTCHA</span><strong>{holds.length}</strong></article>
        <article className="metric-card"><span>Solvable here</span><strong>{solvable}</strong></article>
      </section>

      {manual ? <p className="form-message error">Manual checklist mode is on; nothing runs automatically.</p> : null}

      {holds.length === 0 && !session ? (
        <section className="panel empty-state">
          <h3>No application is held by a CAPTCHA.</h3>
          <p>Applications a site stops with a CAPTCHA appear here.</p>
        </section>
      ) : (
        <CaptchaWorkspace holds={holds} session={session} passRunning={passRunning} />
      )}
    </div>
  );
}
