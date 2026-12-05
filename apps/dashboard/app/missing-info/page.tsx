import { listMissingInfo, readPipelineLock, spanAnswersEnabled } from "@internship-agent/agent";
import { manualOnly } from "@internship-agent/domain";
import { MissingInfoList } from "@/components/missing-info/MissingInfoList";
import { getActiveDataDirectory, getActiveDatabase } from "@/lib/active-profile";

export const dynamic = "force-dynamic";

/**
 * (Track 161) The Missing info tab: the pieces of information held applications still wait on, ranked by how many
 * applications each would fully unblock, then by how many questions it would answer. Read-only here; saving goes
 * through the answer inbox's own action. Nothing on this page calls an AI model.
 */
export default async function MissingInfoPage() {
  const [database, dataDir] = await Promise.all([getActiveDatabase(), getActiveDataDirectory()]);
  const page = await listMissingInfo(database);
  const passRunning = readPipelineLock(dataDir) !== null;
  const manual = manualOnly();
  const spanOn = process.env.INTERNSHIP_AGENT_PAUSE_REVIEW?.trim() !== "0" && spanAnswersEnabled();
  const questions = page.rows.reduce((total, row) => total + row.questions, 0);
  const fully = page.rows.reduce((total, row) => total + row.fullyUnblocked, 0);

  return (
    <div className="captcha-page">
      <header className="page-header compact-header">
        <div>
          <h1>Missing info</h1>
          <p>Your saved answers are the basis: every question that follows from them is answered without asking. These are the pieces of information held applications still wait on, ranked by how many applications each would fully unblock, then by how many questions it would answer. Add one once and it is reused wherever it fits.</p>
        </div>
      </header>

      <section className="metric-grid" aria-label="Missing info totals">
        <article className="metric-card"><span>Missing items</span><strong>{page.rows.length}</strong></article>
        <article className="metric-card"><span>Held questions</span><strong>{questions}</strong></article>
        <article className="metric-card"><span>Fully unblockable</span><strong>{fully}</strong><small>applications one item would finish</small></article>
        <article className="metric-card"><span>Not yet checked</span><strong>{page.unmeasuredQuestions}</strong></article>
      </section>

      {page.unmeasuredQuestions > 0 ? (
        <p className="missing-info-note">{page.unmeasuredQuestions} held questions not yet checked by span answering. They are ranked here once span answering looks at their application.</p>
      ) : null}
      {page.unattributedQuestions > 0 ? (
        <p className="missing-info-note">{page.unattributedQuestions} held question(s) span answering left to you without naming the information they need; they are in the Answer inbox.</p>
      ) : null}
      {spanOn && page.staleRuns > 0 ? (
        <p className="missing-info-note">{page.staleRuns} held application(s) will be looked at again by span answering on the next pipeline pass, because your saved information changed since they were checked.</p>
      ) : null}
      <p className="missing-info-note">
        {spanOn
          ? "Saving an answer here saves it exactly as the Answer inbox does and re-checks every held application against your saved answers right away; span answering looks again at questions whose saved information changed on the next pipeline pass. Nothing here calls an AI model."
          : "Saving an answer here saves it exactly as the Answer inbox does and re-checks every held application against your saved answers right away. Span answering is turned off, so only saved-answer matches are re-checked."}
      </p>
      {page.selfIdentification ? (
        <p className="missing-info-note">Self-identification (handled locally): {page.selfIdentification.questions} question(s) on {page.selfIdentification.applications} application(s). They are answered per application in the Answer inbox and are never ranked or saved here.</p>
      ) : null}
      {passRunning ? <p className="form-message">A pipeline pass is running now; saving waits for it, up to a minute.</p> : null}
      {manual ? <p className="form-message error">Manual checklist mode is on; answers cannot be saved.</p> : null}

      {page.rows.length === 0 ? (
        <section className="panel empty-state">
          <h3>No missing information</h3>
          <p>When span answering leaves a held question to you, the information it needs appears here.</p>
        </section>
      ) : (
        <MissingInfoList rows={page.rows} manualOnly={manual} />
      )}
    </div>
  );
}
