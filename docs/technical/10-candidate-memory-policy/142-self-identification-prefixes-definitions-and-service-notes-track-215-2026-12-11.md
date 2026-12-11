**Self-identification prefixes, definitions, and service notes (Track 215, 2026-12-11).**
A "Voluntary Self-Identification:" or "Self-Identification:" section prefix before the question (iCapital's Greenhouse) is not part of the question.
A trailing "(select one)" hint (United Educators) and "(A definition of each ethnic group is provided above.)" (Lockheed Martin) are list hints like "(select all that apply)".
The federal OMB definition after "Are you Hispanic or Latino" (KLA's Workday), word for word, is not part of the question and does not count toward the 100-character limit for a list without a decline option.
Spaced slashes are read as "/", and "race/ethnic group" names the race or ethnicity category (Waymo).
Workday's "Please select your <category> which most accurately describes how you identify yourself." (Johnson Controls), Lockheed's "Please indicate the ethnic group with which you identify.", and Waymo's "Please indicate if you are a veteran or active member of the United States Armed Forces." are identity shapes.
OFCCP's classification list after NVIDIA's "Do you identify as one of the following protected veterans" is removed before the category and the service wording are read, so its "Disabled" and "Active Duty" make it neither a disability nor a service question.
The matcher reads the whole question text (fullLabel) when the label was clipped at 300 characters, and Workable's equal-opportunity preamble before a bare category heading such as "Race / Ethnicity" (Geoprobe) is not part of the question.
Workable's "SVGs not supported by this browser." option prefix is dropped when options are compared, and the option is chosen by its original text.
Workable's "Individual with a Disability:" definition over Yes and No disability statements and a decline option is the disability question, as CC-305 is.
Boston Scientific's veteran options are read without their military service note only when the saved military service or veteran answer makes the note true; contradicting saved answers keep the question held.
Any other wording, a second matching option, or no saved answer still pauses, and no saved value reaches a model, log, notice, or report.
Regressions: "held self-identification wordings (Track 215, fictional answers)" in `testing-harness/browser-worker/self-identification.test.ts` and the Track 215 stop re-check test in `testing-harness/agent/question-aliases.integration.test.ts`; the bug is `bugs/open/self-identification-prefixes-definitions-and-service-notes-still-held-applications-after-track-188.md`.
