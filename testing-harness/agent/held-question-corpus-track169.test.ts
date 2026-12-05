import { describe, expect, it } from "vitest";

import type { BrowserField, QuestionContext } from "@internship-agent/domain";
import { DeterministicQuestionMapper, judgeSpanDerivation } from "@internship-agent/agent";

import { EVAL_AVAILABILITY, EVAL_BASIS, EVAL_TODAY } from "./span-eval-cases";

/**
 * (Track 169) Held-question wordings for the candidate's 2026-12-05 decisions: summer class standing (deterministic,
 * only with the posting's stated term), relationships with the company, outside activities while employed, and
 * relatives in government. Fictional companies only. The relative-in-government wordings are fixture: modelled from
 * captured 2026-12-05 text (the held runs keep only decisions, not their labels): Coinbase's option text and its
 * own-official definition, and Tallgrass's "non-US government official" question.
 */

const mapper = new DeterministicQuestionMapper();
const SUMMER_2027 = { postingTerm: { season: "summer" as const, year: 2027 } };
const FALL_2027 = { postingTerm: { season: "fall" as const, year: 2027 } };

const STANDING_YES_NO = [
  "Will you have completed your junior year by the start of the internship?",
  "Have you completed your junior year?",
  "Are you a rising senior?",
  "Will you be entering your senior year in Fall 2027?"
];

// Track 166's time-relative labels (span-eval-cases.ts).
const TRACK_166_LABELS = [
  ["Have you completed your junior year of study (i.e., are you entering your senior year) or are you a graduate student?", "yesno"],
  ["What will your class standing be at the start of the internship?", "standing"],
  ["Are you a rising senior?", "yesno"]
] as const;

function field(id: string, label: string, kind: "yesno" | "standing" | "textarea" = "yesno"): BrowserField {
  if (kind === "textarea") return { id, label, kind: "textarea", required: true };
  return { id, label, kind: "select", required: true, options: kind === "standing" ? ["Freshman", "Sophomore", "Junior", "Senior"] : ["Yes", "No"] };
}

async function span(entry: BrowserField, context: QuestionContext) {
  return judgeSpanDerivation({
    field: entry, review: { answer: "No", option: entry.options?.includes("No") ? "No" : null, citations: ["b1"] }, sent: EVAL_BASIS,
    context: { companyName: "Fixture Capital", postingCountryCode: "US", ...context },
    availability: EVAL_AVAILABILITY, today: EVAL_TODAY, mapper, revoked: false, spanEnabled: true
  });
}

describe("summer class standing (Track 169)", () => {
  it("maps Yes/No standing wordings to term_class_standing_matches with a stated summer term", async () => {
    for (const question of STANDING_YES_NO) {
      expect(await mapper.map(question, SUMMER_2027), question).toMatchObject({ status: "MAPPED", key: "term_class_standing_matches", scope: { kind: "global" }, method: "deterministic" });
    }
    expect(await mapper.map("What will your class standing be at the start of the internship?", SUMMER_2027))
      .toMatchObject({ status: "MAPPED", key: "term_class_standing" });
    expect(await mapper.map("Are you a rising senior?", { ...SUMMER_2027, applicationChannel: "handshake_internal" }))
      .toMatchObject({ status: "MAPPED", key: "term_class_standing_matches", scope: { kind: "application_channel", channel: "handshake_internal" } });
  });

  it("never maps them without a stated summer term", async () => {
    for (const question of [...STANDING_YES_NO, "What will your class standing be at the start of the internship?"]) {
      for (const context of [{}, FALL_2027]) {
        const result = await mapper.map(question, context);
        expect(result.status === "MAPPED" && result.key.startsWith("term_class_standing"), question).toBe(false);
      }
    }
  });

  it("keeps Track 166's span refusal without a term, and refuses as a mapped question with one", async () => {
    for (const [label, kind] of TRACK_166_LABELS) {
      const without = await span(field("standing", label, kind), {});
      expect(without, label).toMatchObject({ ok: false, check: "time-relative standing" });
    }
    // The two-year wording stays with the candidate even with a term (the rule refuses it), so span keeps refusing it as time-relative.
    expect(await span(field("juniordone", TRACK_166_LABELS[0][0]), SUMMER_2027)).toMatchObject({ ok: false, check: "time-relative standing" });
    for (const [label, kind] of TRACK_166_LABELS.slice(1)) {
      expect(await span(field("standing", label, kind), SUMMER_2027), label).toMatchObject({ ok: false, check: "mapped question" });
    }
  });
});

describe("relationships and outside activities (Track 169)", () => {
  const context = { companyName: "Fixture Capital" };
  const RELATIONSHIP = "Are you involved in any active or potential relationships with Fixture Capital?";
  const OUTSIDE = "Are you currently or do you expect to be engaged in any other outside business activities or employment once employed by Fixture Capital?";

  it("maps the GCM-style wordings to their saved facts", async () => {
    expect(await mapper.map(RELATIONSHIP, context)).toMatchObject({ status: "MAPPED", key: "relationships_with_employer", scope: { kind: "company", name: "fixture capital" } });
    expect(await mapper.map(OUTSIDE, context)).toMatchObject({ status: "MAPPED", key: "outside_activities_during_employment", scope: { kind: "global" } });
    expect(await mapper.map("Do you have any relationships with Fixture Capital, or will you continue any outside business activities while working there?", context)).toMatchObject({ status: "AMBIGUOUS" });
  });

  it("never lets span answering derive them", async () => {
    for (const label of [RELATIONSHIP, OUTSIDE]) {
      const judgement = await span(field("rel", label), context);
      expect(judgement.ok, label).toBe(false);
      if (!judgement.ok) expect(["mapped question", "statement of fact"], label).toContain(judgement.check);
    }
  });

  it("leaves current employment on its own rules", async () => {
    expect(await mapper.map("Are you currently employed?", context)).toMatchObject({ status: "MAPPED", key: "currently_employed" });
    expect(await mapper.map("Current company", context)).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("Are you currently engaged in any outside business activities?", context)).not.toMatchObject({ key: "outside_activities_during_employment" });
  });
});

describe("relatives in government (Track 169)", () => {
  // Tallgrass-style (fixture: modelled from captured 2026-12-05 text).
  const TALLGRASS = "8. Are you a relative of a \"non-US government official\"? See Disclosure of Non-U.S. Government Official Status and Relationships for definitions.";
  // Coinbase-style (fixture: modelled from captured 2026-12-05 text).
  const COINBASE = "Are you a relative of a current government official or of someone who was a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?";

  it("maps each reading to its fact", async () => {
    expect(await mapper.map(TALLGRASS, { fieldKind: "select" })).toMatchObject({ status: "MAPPED", key: "relative_government_official", narrower: true });
    const coinbase = await mapper.map(COINBASE, { fieldKind: "radio" });
    expect(coinbase).toMatchObject({ status: "MAPPED", key: "relative_government_employee" });
    expect(coinbase.status === "MAPPED" && coinbase.narrower === true).toBe(false);
    expect(await mapper.map("Does any immediate family member work for a public school?")).toMatchObject({ status: "MAPPED", key: "relative_government_employee" });
    expect(await mapper.map("Is your spouse a government employee?")).toMatchObject({ status: "MAPPED", key: "relative_government_employee", narrower: true });
    expect(await mapper.map("Are any of your relatives politically exposed persons?")).toMatchObject({ status: "MAPPED", key: "relative_government_official", narrower: true });
    expect(await mapper.map("Are you or a relative a senior foreign official?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Is any member of your immediate family a government official?")).toMatchObject({ status: "UNMAPPED" });
  });

  it("keeps the existing guards", async () => {
    expect(await mapper.map("Are any of your relatives, friends, or business associates government officials?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Do any of your relatives work for a government agency that does business with Fixture Capital?", { companyName: "Fixture Capital" })).toMatchObject({ status: "AMBIGUOUS" });
    const school = await mapper.map("Does a relative work at a public school?");
    expect(school.status === "MAPPED" && school.key === "relatives_at_company").toBe(false);
  });

  it("never lets span answering derive an undefined relative-in-government question", async () => {
    const judgement = await span(field("relgov", "Is any member of your immediate family a government official?"), {});
    expect(judgement.ok).toBe(false);
  });
});
