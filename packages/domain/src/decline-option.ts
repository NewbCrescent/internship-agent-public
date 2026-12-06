// What a decline option declines: an answer, a statement, a disclosure, a self-identification.
const DECLINE_ACT = "(?:answer|say|state|disclose|respond|reply|share|specify|provide|self[- ]?identify|identify)";
// "Prefer not to say", "I prefer not to answer", "Choose not to disclose", "I'd rather not say", "I do not wish to answer",
// "Decline to answer", "Decline", "No answer", "No response", "Undisclosed". A refusal of something else ("No, I do not
// want to relocate", "No, I prefer not to relocate") is not a decline.
const DECLINE_OPTION = new RegExp(
  [
    `\\b(?:prefer|choose|chose|wish|want|rather) not(?: to)? ${DECLINE_ACT}\\b`,
    "\\b(?:prefer|rather) not$",
    `\\b(?:do not|don't|does not|doesn't|did not|didn't) (?:wish|want|care|choose) to ${DECLINE_ACT}\\b`,
    "^(?:i )?decline[sd]?\\b",
    `\\bdecline[sd]? to ${DECLINE_ACT}\\b`,
    "\\bno (?:answer|response)\\b",
    "\\bundisclosed\\b"
  ].join("|")
);
const INVISIBLE = /[­​-‏⁠﻿]/g;

/**
 * An option that declines to answer ("Prefer not to say", "I prefer not to answer", "Decline to answer",
 * "Choose not to disclose"). A decline is never a saved Yes or No: savedYesNoOption and standardAnswerOption skip it.
 */
export function isDeclineOption(option: string): boolean {
  const text = option
    .toLocaleLowerCase("en-US")
    .replace(INVISIBLE, "")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!]+$/, "")
    .trim();
  return DECLINE_OPTION.test(text);
}
