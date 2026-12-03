<!-- The same steps open PUBLIC-README.md (the public GitHub front page); change both together. -->
# The easy way to use Internship Agent

These steps take you from nothing to applications going out on their own.
Run every command from the project folder.
Words in `<angle brackets>` are placeholders: put your own value there.

## 1. Install the tools

Install Node.js 24 and pnpm 10.
Then install the project's packages:

```bash
pnpm install
```

## 2. Make your settings file

Copy the example settings file.
Every setting is explained in it.

```bash
cp .env.example .env
```

## 3. Set the AI model (Muse Spark 1.3 contributor)

Muse Spark 1.3 contributor is the default model.
Open `.env` and make sure these three lines read like this:

```bash
MODEL_API_BASE_URL=https://api.meta.ai/v1
MODEL_API_KEY=
MODEL_API_MODEL=muse-spark-1.3-contributor
```

Get the key from your Meta AI API account and paste it after `MODEL_API_KEY=`.
Good to know: on the contributor tier, Meta may use your requests to improve its products, and the agent sends the model your profile, resume entries, and posting details.

## 4. Start the dashboard

```bash
pnpm dev
```

Open `http://localhost:3000`.
The dashboard uses your real profile unless you switch to the demo.

## 5. Fill in your profile and resume

On the Profile page, enter your details.
On the Resume page, enter your resume entries.
Then add your own resume PDF:

```bash
pnpm profile:resume --profile real --channel default --file <path/to/resume.pdf>
```

## 6. Save your answers to common questions

Write your answers in a JSON file (the format is described at the top of `packages/agent/scripts/profile-facts.ts`), then save them:

```bash
pnpm profile:facts --profile real --set-file <facts.json> --dry-run
pnpm profile:facts --profile real --set-file <facts.json>
```

The first command only checks the file; the second saves it.
Sensitive answers (citizenship, clearance, criminal history, and similar) and self-identification answers (gender, race or ethnicity, veteran status, disability, and similar) are used only if you save them yourself.
The agent never guesses them.
To list what you saved, run `pnpm profile:facts --profile real`.

## 7. Auto-submit, consent, and signing are already on for you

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

For Workday sites, also add your profile email so the agent can create and use Workday accounts:

```bash
INTERNSHIP_AGENT_WORKDAY_ACCOUNT_EMAIL=<your profile email>
```

## 8. Run the agent

Run one pass by hand to see it work:

```bash
pnpm pipeline:run
```

Then let it run on its own, on a timer, whenever new postings appear:

```bash
pnpm pipeline:schedule install
```

Check what the last pass did with `pnpm pipeline:status`.

## 9. Keep the dashboard running (optional)

This keeps a dashboard running in the background on Linux, at `http://127.0.0.1:3110`:

```bash
pnpm dashboard:schedule install
```

## Your daily routine

- **Solve CAPTCHAs** in the dashboard's CAPTCHAs tab (`/captchas`). The application then continues.
- **Answer questions** in the Answer inbox (`/answers`). One submit sends all your answers, and held applications continue.
- **Check progress** with `pnpm pipeline:scoreboard`. It shows where applications get stuck and the biggest blocker.

## What it will never do

- Make up facts about you.
- Solve or get around a CAPTCHA or a site's safeguards.
- Accept marketing, newsletter, or job-alert opt-ins.
- Answer statements of fact about you (citizenship, clearance, criminal history, and similar) or protected self-identification questions you did not save.
- Send more than 2 automatic applications per company per term.
- Submit on its own unless you turned on auto-submit, and never on SmartRecruiters.
- Send your passwords, API keys, or browser sessions to the model, or store them in the project.
- Share your data: your profile, resume, and history stay on your computer (only the model you set and the forms you apply to see your details).
