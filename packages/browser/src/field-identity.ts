import { createHash } from "node:crypto";

import type { BrowserField, FieldIdentity, FillDecision, PauseRecord, RecognizedForm } from "@internship-agent/domain";

import { readableText } from "./form-recognition";

/** Kinds whose offered options are part of the question (a radio set, a check-box group). Lists are left out: some sites fill their options late. */
const OPTION_KINDS: ReadonlySet<BrowserField["kind"]> = new Set(["radio", "checkbox"]);

function identityText(value: string): string {
  return readableText(value).toLocaleLowerCase("en-US");
}

function optionsDigest(field: BrowserField): string | undefined {
  if (!OPTION_KINDS.has(field.kind) || !field.options?.length) return undefined;
  return createHash("sha256").update(JSON.stringify(field.options.map(identityText))).digest("hex").slice(0, 16);
}

function groupKey(identity: Omit<FieldIdentity, "occurrence">): string {
  return JSON.stringify([identity.label, identity.kind, identity.options ?? null, identity.multiple === true]);
}

function identityKey(identity: FieldIdentity): string {
  return `${groupKey(identity)}#${identity.occurrence}`;
}

/** Each field's identity on this form, by field id (the first field wins if a form repeats an id). Pure. */
export function fieldIdentities(form: RecognizedForm): Map<string, FieldIdentity> {
  const identities = new Map<string, FieldIdentity>();
  const seen = new Map<string, number>();
  for (const field of form.fields) {
    const options = optionsDigest(field);
    const base: Omit<FieldIdentity, "occurrence"> = {
      label: identityText(field.label).slice(0, 300),
      kind: field.kind,
      ...(options !== undefined ? { options } : {}),
      ...(field.multiple ? { multiple: true as const } : {})
    };
    const group = groupKey(base);
    const occurrence = seen.get(group) ?? 0;
    seen.set(group, occurrence + 1);
    if (!identities.has(field.id)) identities.set(field.id, { ...base, occurrence: Math.min(occurrence, 119) });
  }
  return identities;
}

/** Whether two identities name the same question. */
export function sameFieldIdentity(a: FieldIdentity, b: FieldIdentity): boolean {
  return identityKey(a) === identityKey(b);
}

/** Decisions with their field's identity on this form; a decision that already carries one keeps it, and one whose field is not on the form is unchanged. Pure. */
export function withFieldIdentities(form: RecognizedForm, decisions: readonly FillDecision[]): FillDecision[] {
  const identities = fieldIdentities(form);
  return decisions.map((decision) => {
    if (decision.field) return decision;
    const identity = identities.get(decision.fieldId);
    return identity ? { ...decision, field: identity } : decision;
  });
}

/**
 * (Track 146) Old field id → this load's field id, when the identities the decisions carry match this form's fields
 * one to one; null otherwise (a question added, removed, reworded, or re-optioned; no identities; or an ambiguity),
 * so nothing is re-keyed and the submit-time read-back hold decides. Pure.
 */
export function fieldIdRemap(form: RecognizedForm, decisions: readonly FillDecision[], pauses: readonly PauseRecord[] = []): Map<string, string> | null {
  const ids = new Set<string>();
  for (const field of form.fields) {
    if (ids.has(field.id)) return null;
    ids.add(field.id);
  }
  const byKey = new Map<string, string>();
  for (const [id, identity] of fieldIdentities(form)) byKey.set(identityKey(identity), id);
  const keyOfId = new Map<string, string>();
  const idOfKey = new Map<string, string>();
  for (const decision of decisions) {
    if (!decision.field) continue;
    const key = identityKey(decision.field);
    const knownKey = keyOfId.get(decision.fieldId);
    if (knownKey !== undefined && knownKey !== key) return null;
    const knownId = idOfKey.get(key);
    if (knownId !== undefined && knownId !== decision.fieldId) return null;
    keyOfId.set(decision.fieldId, key);
    idOfKey.set(key, decision.fieldId);
  }
  if (idOfKey.size === 0 || idOfKey.size !== byKey.size) return null;
  const remap = new Map<string, string>();
  for (const [key, oldId] of idOfKey) {
    const newId = byKey.get(key);
    if (newId === undefined) return null;
    remap.set(oldId, newId);
  }
  const targets = new Set(remap.values());
  for (const record of [...decisions, ...pauses]) {
    // A record without an identity that names one of this load's ids could be either field.
    if (!remap.has(record.fieldId) && targets.has(record.fieldId)) return null;
  }
  return remap;
}

/** The run's decisions and pauses moved to this load's field ids by fieldIdRemap; unchanged when it is null. `renamed` counts the ids that changed. Pure. */
export function rekeyToForm(
  form: RecognizedForm,
  decisions: readonly FillDecision[],
  pauses: readonly PauseRecord[]
): { decisions: FillDecision[]; pauses: PauseRecord[]; renamed: number } {
  const remap = fieldIdRemap(form, decisions, pauses);
  if (!remap) return { decisions: [...decisions], pauses: [...pauses], renamed: 0 };
  const moved = <T extends { fieldId: string }>(record: T): T => {
    const fieldId = remap.get(record.fieldId);
    return fieldId === undefined ? record : { ...record, fieldId };
  };
  let renamed = 0;
  for (const [oldId, newId] of remap) if (oldId !== newId) renamed += 1;
  return { decisions: decisions.map(moved), pauses: pauses.map(moved), renamed };
}
