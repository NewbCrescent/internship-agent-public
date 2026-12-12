import { describe, expect, it } from "vitest";

import { BROWSER_FIELD_FULL_LABEL_MAX, singleOptionStatement } from "@internship-agent/domain";

/**
 * (Track 235) singleOptionStatement keeps its 300-character limit by default and takes a caller's larger limit for a
 * question read whole (fullLabel, up to BROWSER_FIELD_FULL_LABEL_MAX), so Pinpoint's 383-character accuracy
 * certification with its one option "I certify" makes one statement; a clipped question never does. The certification
 * text is Pinpoint's generic one (no employer named).
 */
const CERTIFICATION = "I certify that my answers on this application are true and complete to the best of my knowledge. I also certify that the information on the resume and other documents I have submitted is true and accurate. If the application process leads to employment, I understand that providing false or misleading information on application documents or in an interview may result in my release.";

describe("(Track 235) singleOptionStatement's length limit", () => {
  it("refuses a statement over 300 characters by default", () => {
    expect(singleOptionStatement(CERTIFICATION, ["I certify"])).toBeNull();
    expect(singleOptionStatement("x".repeat(290) + ".", ["I certify"])).toBeNull();
  });

  it("keeps a statement of at most 300 characters by default", () => {
    const short = "I certify that my answers on this application are true and complete to the best of my knowledge.";
    expect(singleOptionStatement(short, ["I certify"])).toEqual({ option: "I certify", statement: `${short} — I certify` });
  });

  it("takes the whole question text's limit when the caller passes it", () => {
    expect(singleOptionStatement(CERTIFICATION, ["I certify"], BROWSER_FIELD_FULL_LABEL_MAX)).toEqual({
      option: "I certify",
      statement: `${CERTIFICATION} — I certify`
    });
  });

  it("still refuses a clipped question under the larger limit", () => {
    expect(singleOptionStatement(`${CERTIFICATION.slice(0, 299)}…`, ["I certify"], BROWSER_FIELD_FULL_LABEL_MAX)).toBeNull();
  });

  it("refuses a statement over the caller's limit", () => {
    expect(singleOptionStatement(CERTIFICATION, ["I certify"], 350)).toBeNull();
  });
});
