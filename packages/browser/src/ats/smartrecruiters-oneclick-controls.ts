import type { RawControl } from "../form-recognition";

/**
 * Track 210: SmartRecruiters' one-click application
 * (`https://jobs.smartrecruiters.com/oneclick-ui/company/<co>/publication/<id>`)
 * is an Angular app whose light-DOM `oc-*` components wrap SmartRecruiters'
 * `spl-*` web components; every native input and text area sits in an open
 * shadow root of an `spl-*` host, which collectControlsIn (light DOM only)
 * never enters. These functions read those fields and the page's own footer
 * Next and Submit controls. Sources: LLNL's stop capture (2026-11-27, the
 * light DOM), LinkedIn's and AbbVie's run traces (2026-12-09 and 2026-12-08,
 * 14 shadow inputs at the stop), and SmartRecruiters' public one-click bundles
 * (read 2026-12-10, the shadow templates). fixture: modelled. Nothing here
 * clicks anything, and the Easy Apply resume-parse box and the external
 * providers ("Apply With Indeed") are never read. Every in-page function is
 * self-contained (it runs in the page through `evaluate`).
 */

/** The field-id prefix of a SmartRecruiters one-click control (its `data-ia-control` tag, which Playwright's CSS finds through shadow roots). */
export const SMARTRECRUITERS_CONTROL_PREFIX = "sr-";

/** Whether `url` is SmartRecruiters' one-click application (https, jobs.smartrecruiters.com, `/oneclick-ui/`). Pure. */
export function isSmartRecruitersOneClickUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" && parsed.hostname.toLowerCase() === "jobs.smartrecruiters.com" && parsed.pathname.startsWith("/oneclick-ui/");
}

/**
 * Runs in the page: the one-click application's fields under `root`, read inside the `spl-*` hosts' open shadow roots.
 * Each read control is tagged `data-ia-control="sr-<key>"` (earlier tags are cleared) and gets that tag as its ref, never
 * an id or name (the inner input shares its host's id). A required component the agent does not read (radios, lists,
 * dates) and a required Experience or Education section with no entry become `unread-question` controls; optional ones
 * are left out. Every helper is declared here.
 */
export function collectSmartRecruitersControlsIn(root: Element): RawControl[] {
  const MODELLED = ["spl-input", "spl-textarea", "spl-phone-field", "spl-autocomplete", "spl-dropzone", "spl-checkbox"];
  const UNMODELLED = [
    "spl-radio-group", "spl-radio", "spl-select", "spl-multiselect", "spl-multiselect-autocomplete", "spl-date-picker", "spl-datepicker",
    "spl-date-field", "spl-number-field", "spl-currency-field", "spl-checkbox-group", "spl-toggle", "spl-switch"
  ];
  const FIELD = [...MODELLED, ...UNMODELLED];
  const FIELD_SELECTOR = FIELD.join(", ");
  const SKIP_INNER = ["spl-select", "spl-dropdown-search", "spl-dropdown", "spl-tooltip"];
  const SKIPPED_AREAS = "oc-apply-with-resume, oc-external-providers, oc-experience-edit-form, oc-education-edit-form";
  const PREFIX = "sr-";
  const UNREAD = "unread-question-sr-";
  const MARKER = /\s*(?:[*✱＊]|\(required\))\s*$/i;
  const LABEL_MAX = 300;
  const DROPPED_TYPES = ["hidden", "submit", "button", "reset", "image"];
  const TEXT_TYPES = ["text", "email", "tel", "url", "search", "number"];

  const isField = (element: Element): boolean => FIELD.includes(element.tagName.toLowerCase());

  // Old tags, in the light DOM and every open shadow root.
  const clearTags = (node: Element | ShadowRoot): void => {
    for (const element of Array.from(node.querySelectorAll("*"))) {
      const tag = element.getAttribute("data-ia-control");
      if (tag !== null && tag.startsWith(PREFIX)) element.removeAttribute("data-ia-control");
      if (element.shadowRoot) clearTags(element.shadowRoot);
    }
  };
  clearTags(root);

  const hiddenElement = (element: Element): boolean => {
    try {
      return getComputedStyle(element).display === "none";
    } catch {
      return false;
    }
  };
  const rawText = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node as Text).data;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "template") return "";
    if (hiddenElement(element)) return "";
    let children: Node[];
    if (element instanceof HTMLSlotElement) {
      const assigned = element.assignedNodes({ flatten: true });
      children = assigned.length > 0 ? assigned : Array.from(element.childNodes);
    } else if (element.shadowRoot) {
      children = Array.from(element.shadowRoot.childNodes);
    } else {
      children = Array.from(element.childNodes);
    }
    return children.map(rawText).join(" ");
  };
  /** The shown text with its trailing required marker stripped, and whether one was. */
  const textOf = (node: Node | null): { text: string; marked: boolean } => {
    if (!node) return { text: "", marked: false };
    const collapsed = rawText(node).replace(/\s+/g, " ").trim();
    const marked = MARKER.test(collapsed);
    return { text: (marked ? collapsed.replace(MARKER, "") : collapsed).trim().slice(0, LABEL_MAX), marked };
  };
  const closestField = (element: Element): Element | null => {
    let current = element.parentElement;
    while (current && current !== root) {
      if (isField(current)) return current;
      current = current.parentElement;
    }
    return null;
  };

  const hosts = Array.from(root.querySelectorAll(FIELD_SELECTOR)).filter((host) =>
    host.shadowRoot
    && !host.closest(SKIPPED_AREAS)
    && closestField(host) === null
    && !host.closest('[hidden], [aria-hidden="true"]')
    && !hiddenElement(host));

  /** Inputs and text areas in a shadow tree, nested open shadow roots included, except those of SKIP_INNER hosts. */
  const innerControls = (node: ShadowRoot): Array<HTMLInputElement | HTMLTextAreaElement> => {
    const found: Array<HTMLInputElement | HTMLTextAreaElement> = [];
    for (const element of Array.from(node.querySelectorAll("*"))) {
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        let skipped = false;
        let parent = element.parentElement;
        while (parent) {
          if (SKIP_INNER.includes(parent.tagName.toLowerCase())) skipped = true;
          parent = parent.parentElement;
        }
        if (!skipped) found.push(element);
      }
      if (element.shadowRoot && !SKIP_INNER.includes(element.tagName.toLowerCase())) found.push(...innerControls(element.shadowRoot));
    }
    return found;
  };
  const inputType = (control: HTMLInputElement | HTMLTextAreaElement): string =>
    control instanceof HTMLInputElement ? (control.getAttribute("type") ?? "text").toLowerCase() || "text" : "textarea";

  const lookupIn = (control: Element, id: string): Element | null => {
    const owner = control.getRootNode() as Document | ShadowRoot;
    try {
      return owner.querySelector(`[id="${CSS.escape(id)}"]`);
    } catch {
      return null;
    }
  };
  const sectionTitleOf = (host: Element): { text: string; marked: boolean } | null => {
    let ancestor = host.parentElement;
    for (let level = 0; level < 4 && ancestor && ancestor !== root.parentElement; level += 1) {
      const fieldsHere = Array.from(ancestor.querySelectorAll(FIELD_SELECTOR));
      if (fieldsHere.length === 1 && fieldsHere[0] === host) {
        const title = Array.from(ancestor.querySelectorAll('[data-test="section-title"], spl-typography-title, h1, h2, h3, h4'))
          .find((element) => !host.contains(element));
        if (title) {
          const read = textOf(title);
          if (read.text) {
            return { text: read.text, marked: read.marked || ancestor.querySelector('[data-test="section-required-mark"]') !== null };
          }
        }
      } else if (fieldsHere.length > 1) {
        return null;
      }
      ancestor = ancestor.parentElement;
    }
    return null;
  };
  const labelOf = (host: Element, control: HTMLInputElement | HTMLTextAreaElement): { text: string; marked: boolean } => {
    const hostTag = host.tagName.toLowerCase();
    // A drop box's own label is its "Choose a file" prompt: the section title above it names it, else the label is read as for any control.
    if (hostTag === "spl-dropzone") {
      const title = sectionTitleOf(host);
      if (title) return title;
    }
    const attempts: Array<() => { text: string; marked: boolean }> = [
      () => {
        if (!control.id) return { text: "", marked: false };
        const owner = control.getRootNode() as Document | ShadowRoot;
        let label: Element | null = null;
        try {
          label = owner.querySelector(`label[for="${CSS.escape(control.id)}"]`);
        } catch {
          label = null;
        }
        return textOf(label);
      },
      () => textOf(document.createTextNode(control.getAttribute("aria-label") ?? "")),
      () => {
        const ids = (control.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
        const parts = ids.map((id) => textOf(lookupIn(control, id)));
        return { text: parts.map((part) => part.text).filter(Boolean).join(" ").slice(0, LABEL_MAX), marked: parts.some((part) => part.marked) };
      },
      () => textOf(host.shadowRoot?.querySelector("label") ?? null),
      () => textOf(document.createTextNode(host.getAttribute("label") ?? host.getAttribute("aria-label") ?? ""))
    ];
    for (const attempt of attempts) {
      const read = attempt();
      if (read.text) return read;
    }
    return { text: "", marked: false };
  };

  const used = new Set<string>();
  const keyOf = (host: Element, index: number): string => {
    let key = host.getAttribute("data-test")?.trim() ?? "";
    if (!key && host.id && !/^spl-form-element_\d+$/.test(host.id)) key = host.id;
    if (!key) {
      let ancestor = host.parentElement;
      for (let level = 0; level < 3 && ancestor && ancestor !== root.parentElement; level += 1) {
        const test = ancestor.getAttribute("data-test")?.trim();
        if (test) {
          key = test;
          break;
        }
        ancestor = ancestor.parentElement;
      }
    }
    if (!key && host.id) key = host.id;
    if (!key) key = `field-${index}`;
    return key.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  };
  const unique = (key: string): string => {
    let candidate = key;
    for (let suffix = 2; used.has(candidate); suffix += 1) candidate = `${key}-${suffix}`;
    used.add(candidate);
    return candidate;
  };
  const hostRequired = (host: Element): boolean => host.hasAttribute("required") || host.getAttribute("aria-required") === "true";
  const unreadLabel = (host: Element): string => {
    const shadow = host.shadowRoot;
    const inShadow = shadow?.querySelector("label, legend") ?? null;
    const own = textOf(inShadow).text;
    if (own) return own;
    const group = shadow?.querySelector("[role=group][aria-label]")?.getAttribute("aria-label") ?? "";
    if (group.trim()) return textOf(document.createTextNode(group)).text;
    const attribute = textOf(document.createTextNode(host.getAttribute("label") ?? host.getAttribute("aria-label") ?? "")).text;
    if (attribute) return attribute;
    let ancestor = host.parentElement;
    for (let level = 0; level < 3 && ancestor && ancestor !== root.parentElement; level += 1) {
      const read = textOf(ancestor).text;
      if (read) return read;
      ancestor = ancestor.parentElement;
    }
    return "";
  };
  const shadowRequired = (node: ShadowRoot): boolean => {
    for (const element of Array.from(node.querySelectorAll("*"))) {
      if (element.hasAttribute("required") || element.getAttribute("aria-required") === "true") return true;
      if (element.shadowRoot && shadowRequired(element.shadowRoot)) return true;
    }
    return false;
  };
  const markerIn = (host: Element): boolean => {
    const shadow = host.shadowRoot;
    const label = shadow?.querySelector("label, legend") ?? null;
    return textOf(label).marked || MARKER.test((host.getAttribute("label") ?? "").trim());
  };

  const controls: RawControl[] = [];
  hosts.forEach((host, index) => {
    const tag = host.tagName.toLowerCase();
    const key = keyOf(host, index);
    let read: Array<HTMLInputElement | HTMLTextAreaElement> = [];
    if (MODELLED.includes(tag) && host.shadowRoot) {
      read = innerControls(host.shadowRoot).filter((control) => !DROPPED_TYPES.includes(inputType(control)));
      if (tag === "spl-phone-field") {
        const tel = read.filter((control) => inputType(control) === "tel");
        const firstText = read.find((control) => inputType(control) === "text");
        read = tel.length > 0 ? tel : firstText ? [firstText] : [];
      }
    }
    if (read.length === 0) {
      // An unmodelled component, or a modelled one showing no control: only a required one is a question.
      const required = hostRequired(host) || (host.shadowRoot ? shadowRequired(host.shadowRoot) : false) || markerIn(host);
      if (!required) return;
      const label = unreadLabel(host);
      controls.push({ tag: "input", type: "unread-question", id: `${UNREAD}${unique(key)}`, label: label || undefined, required: true });
      return;
    }
    let ordinal = 0;
    for (const control of read) {
      const label = labelOf(host, control);
      if (!label.text) continue;
      ordinal += 1;
      const ref = `${PREFIX}${unique(ordinal === 1 ? key : `${key}-${ordinal}`)}`;
      const type = inputType(control);
      const required = control.required || control.getAttribute("aria-required") === "true" || hostRequired(host) || label.marked;
      const textLike = control instanceof HTMLTextAreaElement || TEXT_TYPES.includes(type);
      const autocomplete = control instanceof HTMLInputElement
        && (control.getAttribute("role") === "combobox" || ["list", "both"].includes((control.getAttribute("aria-autocomplete") ?? "").toLowerCase()));
      const placeholder = (control.getAttribute("placeholder") ?? "").replace(/\s+/g, " ").trim();
      const value = textLike ? control.value.replace(/\s+/g, " ").trim() : "";
      control.setAttribute("data-ia-control", ref);
      controls.push({
        tag: control instanceof HTMLTextAreaElement ? "textarea" : "input",
        type: control instanceof HTMLTextAreaElement ? undefined : type,
        ref,
        label: label.text,
        required,
        ...(placeholder ? { placeholder } : {}),
        // As collectControlsIn: a lone check box reports no value, and a file box none either.
        ...(value ? { value } : {}),
        ...(autocomplete ? { widget: "autocomplete" as const } : {})
      });
    }
  });

  // A required Experience or Education section with no entry (or with its add form open): adding entries is not read yet.
  for (const section of Array.from(root.querySelectorAll("oc-experience, oc-education"))) {
    if (section.closest('[hidden], [aria-hidden="true"]') || hiddenElement(section)) continue;
    const experience = section.tagName.toLowerCase() === "oc-experience";
    const title = textOf(section.querySelector('[data-test="section-title"]'));
    const required = section.querySelector('[data-test="section-required-mark"]') !== null || title.marked;
    const hasEntry = section.querySelector('oc-experience-entry, oc-education-entry, [data-test="experience-entry"], [data-test="education-entry"]') !== null;
    const editOpen = section.querySelector("oc-experience-edit-form, oc-education-edit-form") !== null;
    if (!required || (hasEntry && !editOpen)) continue;
    const name = experience ? "experience" : "education";
    if (used.has(`section-${name}`)) continue;
    used.add(`section-${name}`);
    controls.push({ tag: "input", type: "unread-question", id: `${UNREAD}${name}`, label: title.text || (experience ? "Experience" : "Education"), required: true });
  }
  return controls;
}

export type SmartRecruitersStepButtons = { next: string | null; submit: string | null };

/** The page's own footer Next, tagged for its click. */
export const SMARTRECRUITERS_NEXT_MARK = "data-ia-sr-next";
/** The page's own footer Submit, tagged only when the page shows no Next. */
export const SMARTRECRUITERS_SUBMIT_MARK = "data-ia-sr-submit";

/** How a footer control's text reads on SmartRecruiters' one-click application: its Next, its Submit, or a control the walk ignores. Pure. */
export function classifySmartRecruitersButtonText(text: string): "next" | "submit" | "ignored" {
  const shown = text.replace(/\s+/g, " ").trim();
  if (/^(?:next|continue)$/i.test(shown)) return "next";
  if (/^submit(?: (?:my |your )?application)?$/i.test(shown)) return "submit";
  return "ignored";
}

/**
 * Runs in the page: SmartRecruiters' own footer controls under `root` (`oc-button[data-test="footer-next"]` and
 * `oc-button[data-test="footer-submit"]`, never any other button), visible and enabled, read as
 * classifySmartRecruitersButtonText reads them. More than one Next (or Submit) reads as none. The Next host is tagged
 * `data-ia-sr-next="1"`, and the Submit host `data-ia-sr-submit="1"` only when the page shows no Next (earlier tags are
 * cleared). Every helper is declared here.
 */
export function readSmartRecruitersStepButtonsIn(root: Element): SmartRecruitersStepButtons {
  // Same values as SMARTRECRUITERS_NEXT_MARK and SMARTRECRUITERS_SUBMIT_MARK; copied because this runs in the page.
  const NEXT_MARK = "data-ia-sr-next";
  const SUBMIT_MARK = "data-ia-sr-submit";
  // Same patterns as classifySmartRecruitersButtonText; copied because this runs in the page.
  const NEXT = /^(?:next|continue)$/i;
  const SUBMIT = /^submit(?: (?:my |your )?application)?$/i;
  for (const tagged of Array.from(root.querySelectorAll(`[${NEXT_MARK}]`))) tagged.removeAttribute(NEXT_MARK);
  for (const tagged of Array.from(root.querySelectorAll(`[${SUBMIT_MARK}]`))) tagged.removeAttribute(SUBMIT_MARK);
  const usable = (host: Element): boolean => {
    if (host.closest("[hidden]")) return false;
    const inner = host.querySelector("spl-button");
    try {
      if (getComputedStyle(host).display === "none") return false;
    } catch {
      return false;
    }
    if (host.getClientRects().length === 0 && (!inner || inner.getClientRects().length === 0)) return false;
    for (const element of [host, inner]) {
      if (!element) continue;
      if (element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true") return false;
    }
    const button = inner?.shadowRoot?.querySelector("button") ?? null;
    if (button && (button.disabled || button.getAttribute("aria-disabled") === "true")) return false;
    return true;
  };
  const pick = (selector: string, pattern: RegExp): { text: string; host: Element } | null => {
    const shown = Array.from(root.querySelectorAll(selector))
      .filter(usable)
      .map((host) => ({ host, text: (host.textContent ?? "").replace(/\s+/g, " ").trim() }))
      .filter((entry) => pattern.test(entry.text));
    return shown.length === 1 ? shown[0]! : null;
  };
  const next = pick('oc-button[data-test="footer-next"]', NEXT);
  const submit = pick('oc-button[data-test="footer-submit"]', SUBMIT);
  if (next) next.host.setAttribute(NEXT_MARK, "1");
  if (submit && !next) submit.host.setAttribute(SUBMIT_MARK, "1");
  return { next: next?.text ?? null, submit: submit?.text ?? null };
}
