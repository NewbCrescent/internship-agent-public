# Contact words inside company names, roles, and channels were read as contact questions

fixture: captured 2026-11-28 (stored labels of held runs; the tests use fictional names)

Found 2026-11-28 in the read-only survey of held questions (Track 88).
The never-save contact rule in `packages/domain/src/question-answer-memory.ts` matched any of "email", "phone", "mobile", "telephone", or "cell" anywhere in a label.
So T-Mobile's previous-employment question ("… employed with T-Mobile USA, … Mint Mobile …"), Veeva's "rank the following roles" text area (naming an "Associate Mobile Engineer" role), HireVue's camera-and-microphone question ("… a recorded video via email"), and Veeva's "I understand that next steps will be sent via email …" checkbox were all told that contact details come from the profile.
Fix (Track 88): `asksContact` skips a "Mobile" after a hyphen ("T-Mobile"), after a capitalized name word that is not a contact adjective ("Mint Mobile", while "Primary Mobile" stays contact), or before a role or product word ("Mobile Engineer", "mobile apps"), and any contact word after "via", "by", "through", "over", or "per".
"Mobile", "Mobile number", "Mobile Phone", "Cell Phone", "Email", "Confirm Email", "Please provide your university email address.", "Primary Mobile", and "Home-Phone" stay contact questions, and email and phone fields stay contact by their kind.
Regression: `pnpm test:domain` (`testing-harness/domain/question-answer-memory.test.ts`, the Track 88 contact-word test).
