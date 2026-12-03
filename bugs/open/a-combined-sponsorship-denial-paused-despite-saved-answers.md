# A combined sponsorship denial paused despite a saved no-sponsorship answer and saved citizenship

Held runs on postings shaped like Podium and Aquatic asked whether sponsorship is required and offered a combined denial (an option affirming U.S. citizenship or work authorization while denying sponsorship, shaped like "I am authorized to work in the United States and do not require sponsorship").
The saved `requires_sponsorship=false` fact never settled those questions: the sponsorship key had no option rule, and the sentence fallback vetoed any option mentioning citizenship or authorization, so the run paused with the saved fact unused.
Track 140 adds the denial rule (`sponsorshipDenialOption`), the citizenship corroboration (`sponsorshipCitizenSettles` carried on the `usCitizen` resolution flag), and the all-require hold ("None of the offered options denies sponsorship.").

Pending live verification: a held run on such a posting must move forward (a combined denial chosen, or a held-by-rule pause) on a later pass.

fixture: modelled (fictional Podium/Aquatic-shaped denial sentences and synthetic pauses; no live capture, no real values)

## Refuted causes

- The saved sponsorship answer was missing. Evidence: read-only fact metadata for the shaped runs shows a current user-saved `requires_sponsorship=false` answer.
- The question asked about work authorization first. Evidence: the shaped labels ask about sponsorship first, so the deterministic mapper ties them to `requires_sponsorship`; an authorization-first label would map to `authorized_to_work` instead and needs a new round rather than a wider rule.
