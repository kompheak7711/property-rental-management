// V1.3 bug fix 29/11/2026 (browser test report): "focus after a refused form differs between
// forms". Some forms moved the cursor to the first wrong box after a refused Save, others left
// it on the Save button, so a keyboard or screen-reader user did not know what to fix.
//
// One rule for every form now: when a submitted form is refused and shows a box marked wrong
// (aria-invalid="true"), the cursor goes to the first wrong box and it is scrolled into view.
// A form that already put the cursor somewhere inside itself (other than its Save button) keeps
// its own choice.

import { useEffect } from "react";

const WRONG = '[aria-invalid="true"]';

/** Moves the cursor to `place`, and the page to it. */
export function goToPlace(place: HTMLElement): void {
  place.focus();
  // jsdom has no scrollIntoView.
  if (typeof place.scrollIntoView === "function")
    place.scrollIntoView({ block: "center" });
}

/** Moves the cursor to the first wrong box of `form`, if the form shows one. */
export function focusFirstWrongBox(
  form: HTMLFormElement,
  submitter: Element | null,
): boolean {
  if (!form.isConnected) return false;
  const first = form.querySelector<HTMLElement>(WRONG);
  if (first === null) return false;
  const active = document.activeElement;
  const formChoseFocus =
    active instanceof HTMLElement &&
    active !== document.body &&
    active !== submitter &&
    form.contains(active) &&
    !(active instanceof HTMLButtonElement && active.type === "submit");
  if (formChoseFocus) return false;
  goToPlace(first);
  return true;
}

/** Applies the rule above to every form in the app, once. */
export function useFocusAfterRefusedForm(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function onSubmit(event: SubmitEvent) {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      const submitter = event.submitter ?? document.activeElement;
      // After the form's own handler has run and its wrong boxes are drawn.
      clearTimeout(timer);
      timer = setTimeout(() => {
        focusFirstWrongBox(form, submitter);
      }, 0);
    }
    document.addEventListener("submit", onSubmit, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);
}
