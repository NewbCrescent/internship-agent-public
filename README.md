# Internship Agent

A local-first agent that finds internship postings, decides which ones fit, and
fills their application forms in a real browser, with a human in the loop.

## The easy way to use Internship Agent

<!-- The same steps are in docs/GETTING_STARTED.md; change both together. -->

These steps take you from nothing to applications going out on their own.
Copy each command into a terminal and press Enter.
Words in `<angle brackets>` are placeholders: put your own value there.

### 1. Get the code

You need git (https://git-scm.com).

```bash
git clone https://github.com/NewbCrescent/internship-agent-public.git
cd internship-agent-public
```

Run every command after this one from this folder.

### 2. Install Node.js 24

On macOS or Linux, install nvm, load it, then install Node.js 24:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash
\. "$HOME/.nvm/nvm.sh"
nvm install 24
nvm use 24
```

On Windows, use the Node.js 24 installer from https://nodejs.org instead.

### 3. Turn on pnpm

Turn it on, then check both tools (Node should print `v24`, pnpm `10.33.0`):

```bash
corepack enable
corepack prepare pnpm@10.33.0 --activate
node --version
pnpm --version
```

### 4. Install the project and its browser

```bash
pnpm install
pnpm exec playwright install chromium
```

### 5. Make your settings file

Copy the example settings file.
Every setting is explained in it.

```bash
cp .env.example .env
```

### 6. Set the AI model (Muse Spark 1.3 contributor)

Muse Spark 1.3 contributor is the default model.
Open `.env` in a text editor:

```bash
nano .env
```

Make sure these three lines read like this:

```bash
MODEL_API_BASE_URL=https://api.meta.ai/v1
MODEL_API_KEY=
MODEL_API_MODEL=muse-spark-1.3-contributor
```

Get the key from your Meta AI API account and paste it after `MODEL_API_KEY=`.
Good to know: on the contributor tier, Meta may use your requests to improve its products, and the agent sends the model your profile, resume entries, and posting details.

### 7. Auto-submit, consent, and signing are already on for you

The `.env` you copied already turns these on, so you have nothing to set:

```bash
INTERNSHIP_AGENT_AUTO_APPLY=1
INTERNSHIP_AGENT_TARGET_TERM=summer-2027
INTERNSHIP_AGENT_AUTO_SUBMIT=1
INTERNSHIP_AGENT_AUTO_SUBMIT_MIN_FIT=40
INTERNSHIP_AGENT_AUTO_SUBMIT_DAILY_CAP=unlimited
INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT=1
INTERNSHIP_AGENT_SIGN_ATTESTATIONS=1
```

What this lets the agent do:

- **Fill forms on its own** (`AUTO_APPLY`).
- **Apply only for your term**: postings for summer 2027, software or nearby roles, in the US (`TARGET_TERM`).
- **Submit clean applications on its own** (`AUTO_SUBMIT`): only when nothing needs you (no open question, CAPTCHA, or safeguard) and the AI fit score is at least 40 (`AUTO_SUBMIT_MIN_FIT`). There is no daily limit (`AUTO_SUBMIT_DAILY_CAP`), but it still sends at most 2 per company per term.
- **Accept required consent** (`ACCEPT_DATA_CONSENT`): data-processing, data-retention, privacy-policy, and terms consent that is a condition of applying.
- **Sign for you** (`SIGN_ATTESTATIONS`): accuracy certifications, electronic signatures (your saved legal name and today's date), acknowledgments, and background-check, drug-test, reference-check, and arbitration authorizations.

Every consent and signature is logged on the application's timeline with its exact text.

To apply for a different term, change the term line, for example `INTERNSHIP_AGENT_TARGET_TERM=fall-2027` (season-year).
To turn any setting off, make it empty (for example `INTERNSHIP_AGENT_AUTO_SUBMIT=`) or set it to `0`.
Without a target term, auto-submit stays off.

For Workday sites, also add your profile email to `.env` so the agent can create and use Workday accounts:

```bash
INTERNSHIP_AGENT_WORKDAY_ACCOUNT_EMAIL=<your profile email>
```

Save the file and close the editor (in nano: Ctrl+O, Enter, Ctrl+X).

### 8. Start the dashboard

```bash
pnpm dev
```

Then open this address in your web browser:

```text
http://localhost:3000
```

The dashboard uses your real profile unless you switch to the demo.
Leave this terminal open; open a new terminal in the same folder for the next commands.
To stop the dashboard, press Ctrl+C in its terminal.

### 9. Fill in your profile and resume

On the Profile page, enter your details.
On the Resume page, enter your resume entries.
Then add your own resume PDF, and list it to check:

```bash
pnpm profile:resume --profile real --channel default --file <path/to/resume.pdf>
pnpm profile:resume --profile real
```

### 10. Save your answers to common questions

Write your answers in a JSON file (the format is described at the top of `packages/agent/scripts/profile-facts.ts`).
Check the file, save it, then list what you saved:

```bash
pnpm profile:facts --profile real --set-file <path/to/facts.json> --dry-run
pnpm profile:facts --profile real --set-file <path/to/facts.json>
pnpm profile:facts --profile real
```

Sensitive answers (citizenship, clearance, criminal history, and similar) and self-identification answers (gender, race or ethnicity, veteran status, disability, and similar) are used only if you save them yourself.
The agent never guesses them.

### 11. Run the agent

Run one pass by hand to see it work, then check what it did:

```bash
pnpm pipeline:run
pnpm pipeline:status
```

On Linux with no screen, put `xvfb-run -a` in front: `xvfb-run -a pnpm pipeline:run`.

Then let it run on its own, on a timer, whenever new postings appear, and check the timer:

```bash
pnpm pipeline:schedule install
pnpm pipeline:schedule status
```

Or, instead of the timer, keep it watching in this terminal (Ctrl+C stops it):

```bash
pnpm pipeline:watch
```

### 12. Keep the dashboard running (optional, Linux)

This keeps a dashboard running in the background at `http://127.0.0.1:3110`:

```bash
pnpm dashboard:schedule install
```

### Your daily routine

- **Solve CAPTCHAs** in the dashboard's CAPTCHAs tab (`http://localhost:3000/captchas`). The application then continues.
- **Answer questions** in the Answer inbox (`http://localhost:3000/answers`). One submit sends all your answers, and held applications continue.
- **Check progress** with the scoreboard: it shows where applications get stuck and the biggest blocker.
- **Recheck held questions** after you save new answers: the first recheck only counts matches; `--apply` marks them answered.

```bash
pnpm pipeline:scoreboard
pnpm questions:recheck
pnpm questions:recheck --apply
```

### How to stop everything

```bash
pnpm pipeline:schedule remove
pnpm dashboard:schedule remove
```

Press Ctrl+C in any terminal running `pnpm dev` or `pnpm pipeline:watch`.

### What it will never do

- Make up facts about you.
- Solve or get around a CAPTCHA or a site's safeguards.
- Accept marketing, newsletter, or job-alert opt-ins.
- Answer statements of fact about you (citizenship, clearance, criminal history, and similar) or protected self-identification questions you did not save.
- Send more than 2 automatic applications per company per term.
- Submit on its own unless you turned on auto-submit, and never on SmartRecruiters.
- Send your passwords, API keys, or browser sessions to the model, or store them in the project.
- Share your data: your profile, resume, and history stay on your computer (only the model you set and the forms you apply to see your details).

The same steps are also in [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md).

## How it works

1. **Discovery.** Reads public GitHub internship lists (such as
   `SimplifyJobs/Summer2027-Internships`) and resolves each row through the job
   board's own public API (Greenhouse, Lever, Ashby, and others) to get the real
   posting text. Nothing is scraped around a login or a bot check.
2. **Deterministic rules.** Each posting is normalized into requirements that
   quote the posting's own text, then checked against hard eligibility rules
   (graduation window, degree level, location, work authorization when stated)
   and the candidate's application target (term, role, location).
3. **AI fit.** A configured model compares the posting with the candidate's
   allowed evidence and explains its judgment. Model output never becomes
   candidate truth.
4. **Form filling.** The browser worker (Playwright, a visible Chromium window
   by default) recognizes the application form and fills it deterministically
   from facts the candidate entered, with provenance. Anything it cannot answer
   from a saved fact, any sensitive or protected question, and any CAPTCHA or
   site safeguard holds the run for the candidate. Statements of fact (such as
   citizenship, export-control eligibility, or criminal history) and protected
   self-identification answers come only from the candidate's saved answers.
   With the setup template's settings, the agent accepts data-processing and
   privacy consent that is a condition of applying and signs attestations
   (accuracy certifications, electronic signatures, acknowledgments, and
   background-check authorizations), logging each with its exact text on the
   timeline. Marketing, newsletter, and job-alert opt-ins are never accepted.
   CAPTCHAs and access controls are never bypassed.
5. **Submission.** The setup template (`.env.example`) ships auto-submit
   turned on (`INTERNSHIP_AGENT_AUTO_SUBMIT=1`, target term `summer-2027`, AI
   fit at least 40, no daily limit). It submits only runs with no hold of any
   kind, on postings the target accepts, at most 2 automatic applications per
   company per term, and never on SmartRecruiters. The policy records its own
   approval on the application timeline, never as the candidate's. To require
   your explicit approval for every submission, set
   `INTERNSHIP_AGENT_AUTO_SUBMIT` empty or to `0`.

A Next.js dashboard shows postings, match reports, application packages, runs
and their holds, and the candidate profile and memory.

## For developers

Requires a Node.js with the built-in `node:sqlite` module (developed on Node 24)
and pnpm 10.

```bash
pnpm install
cp .env.example .env    # auto-submit, consent and signing on; every setting documented there
pnpm seed:dev           # fictional demo data
pnpm dev                # dashboard on http://localhost:3000
```

Useful commands:

```bash
pnpm pipeline:run       # one unattended pass: discovery, matching, preparation, runs
pnpm pipeline:status    # what the last pass did
pnpm verify:fast        # deterministic suites, no network or persistent state
pnpm verify:feature -- browser
pnpm agent:finish browser   # lint, typecheck, scoped suites, production build
```

`AGENTS.md`, `ProjectStructure.md`, and the technical guide (`TECHNICAL.md`,
an index of `docs/technical/`) describe the architecture, the test harness,
and every command.

## Privacy model

- Candidate data stays on your machine: the profile, facts, resumes,
  application artifacts and history, and the authenticated browser profile
  live in the Git-ignored `data/` directory (SQLite) by default.
- Candidate details are sent to the model you configure (`MODEL_API_*`) for
  classification, fit, and drafting, and to the application forms you (or your
  opt-in auto-submit policy) approve. Secrets, tokens, passwords, and browser
  session state are never put in prompts, logs, or reports.
- Optional integrations you configure in `.env` (Discord notices, a Gmail
  inbox read for confirmation and security-code emails, a GitHub token for
  higher API limits) talk only to those services.
- Only fictional fixtures and seed records are checked into this repository.
