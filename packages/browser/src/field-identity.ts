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

/**
 * (Track 186) A file picker's button words change once a file is attached (Workable restores an earlier upload from its saved
 * draft and its "Choose file" becomes "Replace file"), so they are not part of a file field's identity.
 */
const FILE_PICKER_WORDS = /\b(?:(?:choose|replace|select|upload|browse(?:\s+for)?)\s+(?:a\s+)?files?|(?:or\s+)?drag\s+(?:and|&)\s+drop(?:\s+(?:it\s+)?here)?)\b/g;

/** The label an identity is compared by: a file field's label without its picker words (the whole label if nothing else is left). */
function keyLabel(label: string, kind: BrowserField["kind"]): string {
  if (kind !== "file") return label;
  const stripped = label.replace(FILE_PICKER_WORDS, " ").replace(/\s+/g, " ").trim();
  return stripped || label;
}

function groupKey(identity: Omit<FieldIdentity, "occurrence">): string {
  return JSON.stringify([keyLabel(identity.label, identity.kind), identity.kind, identity.options ?? null, identity.multiple === true]);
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

/**
 * Decisions with their field's identity on this form; a decision that already carries one keeps it, and one whose field
 * is not on the form is unchanged. (Track 171) A decision whose field id is in `skip` is also unchanged: a load that
 * could not re-key the run must not stamp a carried decision whose old id may name another question here. Pure.
 */
export function withFieldIdentities(form: RecognizedForm, decisions: readonly FillDecision[], skip: ReadonlySet<string> = new Set()): FillDecision[] {
  const identities = fieldIdentities(form);
  return decisions.map((decision) => {
    if (decision.field || skip.has(decision.fieldId)) return decision;
    const identity = identities.get(decision.fieldId);
    return identity ? { ...decision, field: identity } : decision;
  });
}

/**
 * (Track 146) Old field id → this load's field id, when the identities the decisions carry match this form's fields
 * one to one; null otherwise (a question added, removed, reworded, or re-optioned; no identities; or an ambiguity),
 * so nothing is re-keyed and the submit-time read-back hold decides. (Track 171) formRemap and rekeyToForm fall back to
 * oracleNameRemap on an Oracle Candidate Experience form when this returns null. (Track 197) A skipped field this load
 * no longer shows is left out of the matching; a filled or chosen field that is gone still returns null. Pure.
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
    // (Track 197) A skipped field this load no longer shows (an Oracle conditional follow-up removed once its list was not answered
    // Other) entered nothing: it is left out of the matching, so it neither blocks the re-key nor counts against the one-to-one check.
    if (decision.action === "skip" && !byKey.has(key)) continue;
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

/**
 * Whether a url is an Oracle Candidate Experience page. A private copy of `isOracleCandidateExperienceUrl` in
 * ./ats/oracle-apply.ts: importing that module here would create an import cycle (oracle-apply → handshake-executor →
 * field-identity).
 */
function onOracleCandidateExperience(url: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  return parsed.protocol === "https:" && parsed.hostname.toLowerCase().endsWith(".oraclecloud.com") && parsed.pathname.includes("/hcmUI/CandidateExperience/");
}

/** An Oracle control id split into its control name and trailing render counter (`lastName-24` → lastName, 24); null when it has no counter. */
function counterParts(id: string): { name: string; counter: number } | null {
  const match = /^(.+)-(\d{1,6})$/.exec(id);
  if (!match?.[1] || match[2] === undefined) return null;
  return { name: match[1], counter: Number(match[2]) };
}

/** Ids with a render counter grouped by control name, each group in render order (counter ascending, ties by id). */
function idsByName(ids: Iterable<string>): Map<string, string[]> {
  const groups = new Map<string, Array<{ id: string; counter: number }>>();
  for (const id of ids) {
    const parts = counterParts(id);
    if (!parts) continue;
    const group = groups.get(parts.name) ?? [];
    group.push({ id, counter: parts.counter });
    groups.set(parts.name, group);
  }
  const sorted = new Map<string, string[]>();
  for (const [name, group] of groups) {
    group.sort((a, b) => a.counter - b.counter || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    sorted.set(name, group.map((entry) => entry.id));
  }
  return sorted;
}

/**
 * (Track 171) Old field id → this load's field id on an Oracle Candidate Experience form, by Oracle's own control name
 * (the id without its trailing render counter, which shifts when Oracle redraws a block), in render order within a
 * name. Only when the run's records and the form show exactly the same names with the same number of controls each;
 * identities stamped when the run was planned must match their new field, while a run saved before Track 146 (some
 * counted decision without an identity, so any identity was stamped later by id on another load) is matched by name
 * alone; every question a pause recorded must read the same on its new field. Null otherwise, so nothing is re-keyed
 * and the submit-time read-back hold decides. Pure.
 */
export function oracleNameRemap(form: RecognizedForm, decisions: readonly FillDecision[], pauses: readonly PauseRecord[] = []): Map<string, string> | null {
  if (!onOracleCandidateExperience(form.url)) return null;
  const formIds = new Set<string>();
  for (const field of form.fields) {
    if (formIds.has(field.id)) return null;
    formIds.add(field.id);
  }
  const oldIds = new Set<string>();
  for (const record of [...decisions, ...pauses]) if (counterParts(record.fieldId)) oldIds.add(record.fieldId);
  if (oldIds.size === 0) return null;
  const oldGroups = idsByName(oldIds);
  const newGroups = idsByName(formIds);
  if (oldGroups.size !== newGroups.size) return null;
  const remap = new Map<string, string>();
  for (const [name, oldGroup] of oldGroups) {
    const newGroup = newGroups.get(name);
    if (!newGroup || newGroup.length !== oldGroup.length) return null;
    oldGroup.forEach((oldId, index) => {
      const newId = newGroup[index];
      if (newId !== undefined) remap.set(oldId, newId);
    });
  }
  const identities = fieldIdentities(form);
  const counted = decisions.filter((decision) => counterParts(decision.fieldId) !== null);
  if (counted.every((decision) => decision.field !== undefined)) {
    for (const decision of counted) {
      const target = identities.get(remap.get(decision.fieldId) ?? "");
      if (!target || !decision.field || !sameFieldIdentity(decision.field, target)) return null;
    }
  }
  for (const pause of pauses) {
    const newId = remap.get(pause.fieldId);
    if (newId === undefined) continue;
    const target = identities.get(newId);
    if (!target || identityText(pause.label).slice(0, 300) !== target.label) return null;
  }
  return remap;
}

/** (Track 171) fieldIdRemap, or on an Oracle Candidate Experience form oracleNameRemap when the identities cannot decide. Pure. */
export function formRemap(form: RecognizedForm, decisions: readonly FillDecision[], pauses: readonly PauseRecord[] = []): Map<string, string> | null {
  return fieldIdRemap(form, decisions, pauses) ?? oracleNameRemap(form, decisions, pauses);
}

/**
 * The run's decisions and pauses moved to this load's field ids by fieldIdRemap, or (Track 171) by oracleNameRemap when
 * that is null, in which case every moved decision takes its new field's identity; unchanged when both are null.
 * `renamed` counts the ids that changed. Pure.
 */
export function rekeyToForm(
  form: RecognizedForm,
  decisions: readonly FillDecision[],
  pauses: readonly PauseRecord[]
): { decisions: FillDecision[]; pauses: PauseRecord[]; renamed: number } {
  const byIdentity = fieldIdRemap(form, decisions, pauses);
  const remap = byIdentity ?? oracleNameRemap(form, decisions, pauses);
  if (!remap) return { decisions: [...decisions], pauses: [...pauses], renamed: 0 };
  const moved = <T extends { fieldId: string }>(record: T): T => {
    const fieldId = remap.get(record.fieldId);
    return fieldId === undefined ? record : { ...record, fieldId };
  };
  // (Track 171) Moved by Oracle's control names: each moved decision is re-stamped from the field it now names.
  const identities = byIdentity ? null : fieldIdentities(form);
  const movedDecision = (decision: FillDecision): FillDecision => {
    if (!identities) return moved(decision);
    const fieldId = remap.get(decision.fieldId);
    if (fieldId === undefined) return decision;
    // Every target id is one of this form's fields (oracleNameRemap maps only onto them), so it has an identity.
    const field = identities.get(fieldId);
    return field ? { ...decision, fieldId, field } : { ...decision, fieldId };
  };
  let renamed = 0;
  for (const [oldId, newId] of remap) if (oldId !== newId) renamed += 1;
  return { decisions: decisions.map(movedDecision), pauses: pauses.map(moved), renamed };
}
