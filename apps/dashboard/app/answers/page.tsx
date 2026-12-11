import { listAnswerInbox, readPipelineLock } from "@internship-agent/agent";
import { manualOnly } from "@internship-agent/domain";
import { AnswerInbox } from "@/components/answers/AnswerInbox";
import { getActiveDataDirectory, getActiveDatabase } from "@/lib/active-profile";

export const dynamic = "force-dynamic";

export default async function AnswersPage() {
  const [database, dataDir] = await Promise.all([getActiveDatabase(), getActiveDataDirectory()]);
  const inbox = await listAnswerInbox(database);
  const passRunning = readPipelineLock(dataDir) !== null;
  const manual = manualOnly();
  const questionCount = inbox.applications.reduce((total, application) => total + application.questions.length, 0);
  const oneLeft = inbox.applications.filter((application) => application.questions.length === 1 && application.browserOnly.length === 0).length;

  return (
    <div className="answer-page">
      <header className="page-header compact-header">
        <div>
          <h1>Answer inbox</h1>
          <p>Every held application with questions only you can answer, fewest questions left first. An identical question asked on several applications is typed once; the saved answer is reused wherever it fits. Type answers in any order, then submit them all at once.</p>
        </div>
      </header>

      <section className="metric-grid" aria-label="Answer inbox totals">
        <article className="metric-card"><span>Applications</span><strong>{inbox.applications.length}</strong></article>
        <article className="metric-card"><span>Questions</span><strong>{questionCount}</strong></article>
        <article className="metric-card"><span>One question left</span><strong>{oneLeft}</strong><small>applications one answer releases</small></article>
        <article className="metric-card"><span>Browser only</span><strong>{inbox.browserOnlyRuns}</strong><small>held runs that need a browser step</small></article>
      </section>

      {passRunning ? <p className="form-message">A pipeline pass is running now; submitting waits for it, up to a minute.</p> : null}
      {manual ? <p className="form-message error">Manual checklist mode is on; answers cannot be submitted.</p> : null}
      {inbox.unreadableRuns > 0 ? (
        <p className="form-message error">{inbox.unreadableRuns} held run(s) could not be read and are not listed.</p>
      ) : null}

      {inbox.applications.length === 0 ? (
        <section className="panel empty-state">
          <h3>No questions waiting</h3>
          <p>Held applications with questions for you appear here.</p>
        </section>
      ) : (
        <AnswerInbox applications={inbox.applications} order={inbox.order} groups={inbox.groups} manualOnly={manual} />
      )}
    </div>
  );
}
