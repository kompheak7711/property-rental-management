// U8 (DL-317; the owner's answer Q7 in DL-304, UI-094): after a refused Save, a long form also
// shows an error summary at its top. A short form only puts the cursor on its first wrong box
// (focusRefused.ts), as before.
//
// One rule for every form, like the cursor rule: forms already mark a wrong box with
// aria-invalid="true" and point it at its red message (aria-describedby, class "ui-error"), so
// the summary is read from the form itself and no form needs its own code.
//
// - A form is long when it has more than 8 fields, or 2 or more section headings (h2 to h4).
//   A group of option buttons or check boxes in one fieldset counts as one field, and so do
//   option buttons with one name. Buttons are not fields.
// - The summary says how many boxes to check, then one line per wrong box in the form's order:
//   the box's label (without "Required") and its red message (the one the box points at, else
//   the one in its own field). A line moves the cursor to its box.
//   The lines are buttons, not links: the app's addresses are #/ pages, and a dialog keeps Tab
//   among its buttons and boxes.
// - A form that shows its own summary (a red notice with a list, as Receive payment and Create
//   Invoice do) keeps it and gets no second one.
// - It comes only at a Save. From then on it follows the marks (DL-416): a line comes, changes and
//   goes with the mark and the message of its box, without a new Save, and with no box marked
//   wrong the summary goes away. The cursor still goes to the first wrong box, so the summary is
//   not read aloud as well; it is the first thing in the form. Only a cursor on a line that goes
//   is moved: to the summary, or with the last line to its box.
// - While a mouse button or a finger is down it waits, and changes after the click: a line that
//   comes or goes moves the form, and the click would miss its button.

import { useEffect, useId, useState } from "react";
import { createPortal, flushSync } from "react-dom";

import type { Language } from "../signInText";

const TEXT = {
  one: ["Check this box", "ពិនិត្យប្រអប់នេះ"],
  many: ["Check these {0} boxes", "ពិនិត្យប្រអប់ {0} នេះ"],
  box: ["Box", "ប្រអប់"],
} as const;

/** A form with more fields than this is long. */
export const LONG_FORM_FIELDS = 8;

/** How long after a release its click may still come (ms). For a finger it is not at once. */
const CLICK_WITHIN = 150;

const FIELDS =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea';
const WRONG = '[aria-invalid="true"]';

function shown(element: Element, form: HTMLFormElement): boolean {
  for (
    let node: Element | null = element;
    node !== null && node !== form;
    node = node.parentElement
  )
    if (node instanceof HTMLElement && node.hidden) return false;
  return true;
}

/** The fieldset that holds a group of option buttons or check boxes, if it has a legend. */
function groupOf(box: HTMLInputElement, form: HTMLFormElement): Element | null {
  const group = box.closest("fieldset");
  if (group === null || !form.contains(group)) return null;
  return Array.from(group.children).some((child) => child.tagName === "LEGEND")
    ? group
    : null;
}

/** How many fields the form has, as the owner counts them (U8). */
export function fieldCount(form: HTMLFormElement): number {
  const fields = new Set<Element | string>();
  for (const box of form.querySelectorAll(FIELDS)) {
    if (!shown(box, form)) continue;
    if (
      box instanceof HTMLInputElement &&
      (box.type === "radio" || box.type === "checkbox")
    ) {
      const group = groupOf(box, form);
      if (group !== null) {
        fields.add(group);
        continue;
      }
      if (box.type === "radio" && box.name !== "") {
        fields.add(`radio:${box.name}`);
        continue;
      }
    }
    fields.add(box);
  }
  return fields.size;
}

/** The form shows its own error summary: a red notice with a list (Receive payment). */
function hasOwnSummary(form: HTMLFormElement): boolean {
  return Array.from(form.querySelectorAll(".ui-notice.err")).some(
    (notice) =>
      !notice.classList.contains("ui-errsum") &&
      notice.querySelector("ul, ol") !== null,
  );
}

/** More than 8 fields, or sections with their own headings. */
export function isLongForm(form: HTMLFormElement): boolean {
  return (
    fieldCount(form) > LONG_FORM_FIELDS ||
    form.querySelectorAll("h2, h3, h4").length >= 2
  );
}

function words(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const extra of copy.querySelectorAll(
    ".req, input, select, textarea, button",
  ))
    extra.remove();
  return copy.textContent.replace(/\s+/g, " ").trim();
}

function byIds(ids: string | null): Element[] {
  return (ids ?? "")
    .split(/\s+/)
    .filter((id) => id !== "")
    .map((id) => document.getElementById(id))
    .filter((element) => element !== null);
}

/**
 * The words that name a box: the legend of its group of option buttons or check boxes, else its
 * label, else what it is labelled by, else its own name, else the legend around it.
 */
function labelOf(box: HTMLElement, form: HTMLFormElement): string {
  if (
    box instanceof HTMLInputElement &&
    (box.type === "radio" || box.type === "checkbox")
  ) {
    const group = groupOf(box, form)?.querySelector(":scope > legend") ?? null;
    if (group !== null && words(group) !== "") return words(group);
  }
  const labels =
    box instanceof HTMLInputElement ||
    box instanceof HTMLSelectElement ||
    box instanceof HTMLTextAreaElement
      ? Array.from(box.labels ?? [])
      : [];
  const named = [...labels, ...byIds(box.getAttribute("aria-labelledby"))]
    .map(words)
    .find((text) => text !== "");
  if (named !== undefined) return named;
  const own = box.getAttribute("aria-label")?.trim();
  if (own !== undefined && own !== "") return own;
  const legend =
    box.closest("fieldset")?.querySelector(":scope > legend") ?? null;
  return legend === null ? "" : words(legend);
}

/** The box's red message: the one it points at, else the one in its own field. */
function messageOf(box: HTMLElement): string {
  const linked = [
    ...byIds(box.getAttribute("aria-errormessage")),
    ...byIds(box.getAttribute("aria-describedby")),
  ].filter((element) => element.classList.contains("ui-error"));
  const field = box.closest(".ui-field");
  const near =
    field === null
      ? []
      : Array.from(field.querySelectorAll(".ui-error")).filter(
          (element) => element.closest(".ui-field") === field,
        );
  return (linked.length > 0 ? linked : near)
    .map(words)
    .filter((text) => text !== "")
    .join(" ");
}

const keys = new WeakMap<HTMLElement, string>();
let keysMade = 0;

/** One key for a box as long as it is on the page, so its line stays the same button. */
function keyOf(box: HTMLElement): string {
  let key = keys.get(box);
  if (key === undefined) {
    keysMade += 1;
    key = String(keysMade);
    keys.set(box, key);
  }
  return key;
}

export interface SummaryLine {
  key: string;
  box: HTMLElement;
  label: string;
  message: string;
}

/** The form's wrong boxes, in its order, with their labels and messages. */
export function wrongBoxes(form: HTMLFormElement): SummaryLine[] {
  return Array.from(form.querySelectorAll<HTMLElement>(WRONG))
    .filter((box) => shown(box, form))
    .map((box) => ({
      key: keyOf(box),
      box,
      label: labelOf(box, form),
      message: messageOf(box),
    }));
}

function lineText(language: Language, line: SummaryLine): string {
  const at = language === "en" ? 0 : 1;
  const label = line.label === "" ? TEXT.box[at] : line.label;
  if (line.message === "") return label;
  return `${label}${language === "en" ? ": " : "៖ "}${line.message}`;
}

function goTo(box: HTMLElement) {
  const target = box.matches(FIELDS)
    ? box
    : (box.querySelector<HTMLElement>(FIELDS) ?? box);
  target.focus();
  // jsdom has no scrollIntoView.
  if (typeof target.scrollIntoView === "function")
    target.scrollIntoView({ block: "center" });
}

function sameLines(a: SummaryLine[], b: SummaryLine[]): boolean {
  return (
    a.length === b.length &&
    a.every((line, index) => {
      const other = b[index];
      return (
        line.key === other?.key &&
        line.label === other.label &&
        line.message === other.message
      );
    })
  );
}

/** Moves the cursor to this box, or to the form's first field if the box is gone. */
function goToBoxOrFirst(form: HTMLFormElement, box: HTMLElement | undefined) {
  const usable = (one: HTMLElement) =>
    form.contains(one) && shown(one, form) && !one.matches(":disabled");
  const next =
    box !== undefined && usable(box)
      ? box
      : Array.from(form.querySelectorAll<HTMLElement>(FIELDS)).find(usable);
  if (next !== undefined) goTo(next);
}

function Summary({
  language,
  lines,
}: {
  language: Language;
  lines: SummaryLine[];
}) {
  const headingId = useId();
  const at = language === "en" ? 0 : 1;
  const heading =
    lines.length === 1
      ? TEXT.one[at]
      : TEXT.many[at].replace("{0}", String(lines.length));
  return (
    <div
      aria-labelledby={headingId}
      className="ui-notice err ui-errsum"
      role="group"
      tabIndex={-1}
    >
      <div>
        <p className="ui-errsum-head" id={headingId}>
          {heading}
        </p>
        <ul>
          {lines.map((line) => (
            <li key={line.key}>
              <button
                className="ui-errsum-line"
                data-box={line.key}
                onClick={() => {
                  goTo(line.box);
                }}
                type="button"
              >
                {lineText(language, line)}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

interface Shown {
  id: number;
  form: HTMLFormElement;
  place: HTMLElement;
  lines: SummaryLine[];
}

/** The summaries of every refused long form; App draws it once. */
export function ErrorSummaries({ language }: { language: Language }) {
  const [summaries, setSummaries] = useState<Shown[]>([]);

  useEffect(() => {
    const places = new WeakMap<HTMLFormElement, HTMLElement>();
    let made = 0;
    const watchers = new Map<HTMLFormElement, MutationObserver>();
    const entries = new Map<HTMLFormElement, Shown>();
    /** A mouse button or a finger is down, or its click may still come. */
    let waiting = false;
    let ending: ReturnType<typeof setTimeout> | undefined;
    function drop(form: HTMLFormElement) {
      watchers.get(form)?.disconnect();
      watchers.delete(form);
      entries.delete(form);
      places.get(form)?.remove();
      setSummaries((all) => all.filter((entry) => entry.form !== form));
    }
    /** After a change in the form: the summary shows the boxes that are marked now. */
    function follow(form: HTMLFormElement) {
      if (waiting) return;
      const entry = entries.get(form);
      if (entry === undefined) return;
      const lines = wrongBoxes(form);
      if (sameLines(entry.lines, lines)) return;
      // A cursor in the summary is not lost with its line (UX-42); any other cursor stays.
      const { place } = entry;
      const active = document.activeElement;
      const inside = place.contains(active);
      if (lines.length === 0) {
        const key = active?.getAttribute("data-box");
        const last =
          entry.lines.find((line) => line.key === key) ?? entry.lines[0];
        drop(form);
        if (inside) goToBoxOrFirst(form, last?.box);
        return;
      }
      // The same id: the summary on the page changes and is not built again. Drawn at once, so
      // that a cursor that moves to the summary finds its new number.
      const next = { ...entry, lines };
      entries.set(form, next);
      flushSync(() => {
        setSummaries((all) =>
          all.map((other) => (other.form === form ? next : other)),
        );
      });
      if (inside && !place.contains(document.activeElement))
        place.querySelector<HTMLElement>(".ui-errsum")?.focus();
    }
    function show(form: HTMLFormElement) {
      for (const other of Array.from(watchers.keys()))
        if (!other.isConnected) drop(other);
      const lines = form.isConnected ? wrongBoxes(form) : [];
      if (lines.length === 0 || !isLongForm(form) || hasOwnSummary(form)) {
        drop(form);
        return;
      }
      let place = places.get(form);
      if (place === undefined) {
        place = document.createElement("div");
        place.className = "ui-errsum-place";
        places.set(form, place);
      }
      // At the top of the form, before its first part (across all its columns: screens.css).
      if (form.firstChild !== place) form.insertBefore(place, form.firstChild);
      if (!watchers.has(form)) {
        // Marks, messages (a message can change while its mark stays) and boxes on the page.
        const watcher = new MutationObserver(() => {
          follow(form);
        });
        watcher.observe(form, {
          attributeFilter: ["aria-invalid", "aria-describedby", "hidden"],
          attributes: true,
          characterData: true,
          childList: true,
          subtree: true,
        });
        watchers.set(form, watcher);
      }
      made += 1;
      const entry = { id: made, form, place, lines };
      entries.set(form, entry);
      setSummaries((all) => [
        ...all.filter((other) => other.form !== form),
        entry,
      ]);
    }
    function followAll() {
      for (const form of Array.from(entries.keys())) follow(form);
    }
    function stopWaiting() {
      clearTimeout(ending);
      ending = undefined;
      waiting = false;
    }
    function endWait(after: number) {
      if (!waiting) return;
      clearTimeout(ending);
      ending = setTimeout(() => {
        stopWaiting();
        followAll();
      }, after);
    }
    // Also the next press when no release was seen: the wait then ends after that press.
    function onDown() {
      clearTimeout(ending);
      ending = undefined;
      waiting = true;
    }
    // The click follows the release; a release away from the place of the press has none.
    function onRelease() {
      endWait(CLICK_WITHIN);
    }
    // The click, a cancelled press (a scroll, a drag), or a key when no release was seen.
    function onEnd() {
      endWait(0);
    }
    // The pointer moves with no button down: its release was not seen (a menu can take it).
    function onMove(event: PointerEvent) {
      if (event.buttons === 0 && ending === undefined) endWait(0);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    function onSubmit(event: SubmitEvent) {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      stopWaiting();
      // After the form's own handler has run and its wrong boxes are drawn, as focusRefused.
      clearTimeout(timer);
      timer = setTimeout(() => {
        show(form);
        followAll();
      }, 0);
    }
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerup", onRelease, true);
    document.addEventListener("pointercancel", onEnd, true);
    document.addEventListener("click", onEnd, true);
    document.addEventListener("keydown", onEnd, true);
    return () => {
      clearTimeout(timer);
      clearTimeout(ending);
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerup", onRelease, true);
      document.removeEventListener("pointercancel", onEnd, true);
      document.removeEventListener("click", onEnd, true);
      document.removeEventListener("keydown", onEnd, true);
      for (const watcher of watchers.values()) watcher.disconnect();
    };
  }, []);

  return (
    <>
      {summaries.map((entry) =>
        createPortal(
          <Summary language={language} lines={entry.lines} />,
          entry.place,
          String(entry.id),
        ),
      )}
    </>
  );
}
