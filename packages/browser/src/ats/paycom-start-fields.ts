import type { BrowserField } from "@internship-agent/domain";

/**
 * Track 229: Paycom's "Getting You Started" step (paycomonline.net or
 * paycomonline.com), read from the recognized fields only. Pure: no page,
 * no model. The step asks for the legal first and last name and the email
 * twice (labels and field ids captured from Roto's run <run id> on
 * 2026-11-28) before Paycom's application; the agent takes it through
 * paycom-start.ts and packages/agent/src/paycom-start-step.ts.
 */
const PAYCOM_HOST = /(?:^|\.)paycomonline\.(?:net|com)$/;

const CONFIRM_EMAIL = /^confirm e-?mail(?: address)?$/;

function normalizedLabel(label: string): string {
  return label.replace(/\s+/g, " ").trim().toLowerCase();
}

/** The label without its required-field "*" (Paycom puts it in a span inside the label). */
function bareLabel(label: string): string {
  return normalizedLabel(label).replace(/\s*\*$/, "").trim();
}

export function isPaycomHost(url: string): boolean {
  try {
    return PAYCOM_HOST.test(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Paycom's Getting You Started step: a Paycom address, a Confirm Email box, and no file upload (the Track 77 condition of siteWallReason). */
export function isPaycomGettingStartedStep(url: string, fields: BrowserField[]): boolean {
  return isPaycomHost(url)
    && fields.some((field) => CONFIRM_EMAIL.test(normalizedLabel(field.label)))
    && !fields.some((field) => field.kind === "file");
}

export type PaycomStartFields = { firstName: BrowserField; lastName: BrowserField; email: BrowserField; confirmEmail: BrowserField };

const STEP_LABELS: ReadonlyArray<[keyof PaycomStartFields, RegExp]> = [
  ["firstName", /^legal first name$/],
  ["lastName", /^legal last name$/],
  ["email", /^email(?: address)?$/],
  ["confirmEmail", CONFIRM_EMAIL]
];

/** The step's four boxes, each exactly one fillable field with its label; null when any is missing or doubled. */
export function paycomStartFields(fields: BrowserField[]): PaycomStartFields | null {
  const found: Partial<PaycomStartFields> = {};
  for (const [key, pattern] of STEP_LABELS) {
    const matches = fields.filter((field) => field.kind !== "file" && field.kind !== "unknown" && pattern.test(bareLabel(field.label)));
    if (matches.length !== 1) return null;
    found[key] = matches[0];
  }
  return found as PaycomStartFields;
}
