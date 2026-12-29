// UX-42 (T137): the keyboard focus in the shared window. While a press runs, its buttons and some
// boxes are off: the focus goes to the window itself, and Tab stays inside.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Dialog } from "./ui";

type Kind = "buttons" | "box" | "actions" | "find";

const WINDOWS: Record<Kind, { name: string; main: string; first: string }> = {
  buttons: { name: "Only buttons", main: "Delete Draft", first: '"Cancel"' },
  box: { name: "With a box", main: "Save", first: "the Reason box" },
  actions: { name: "A red button", main: "Reverse", first: '"Cancel"' },
  // As the Start window of a Joint Inspection: the box stays on while a press runs, and the focus
  // waits on the row of the pressed button.
  find: { name: "A box that stays on", main: "Move-in", first: "the Find box" },
};
const WINDOW = "the window";
const NOTHING = "nothing";
const OPENER = '"Open" outside the window';

interface State {
  open: boolean;
  busy: boolean;
  /** The main button is off, also when no press runs. */
  mainOff: boolean;
  boxOff: boolean;
  message: boolean;
  /** A second window is open in front of the first. */
  second: boolean;
  /** Another page is shown; this one stays mounted but hidden, and its window with it. */
  hidden: boolean;
}

const CLOSED: State = {
  open: false,
  busy: false,
  mainOff: false,
  boxOff: false,
  message: false,
  second: false,
  hidden: false,
};

const nothing = () => undefined;

function SampleWindow({
  kind,
  state: { busy, mainOff, boxOff, message },
  onSend,
}: {
  kind: Kind;
  state: State;
  onSend: () => void;
}) {
  const { main } = WINDOWS[kind];
  const isForm = kind === "buttons" || kind === "box";
  const mainButton = (
    <button disabled={busy || mainOff} onClick={onSend} type="button">
      {main}
    </button>
  );
  return (
    <Dialog
      actions={kind === "actions" ? mainButton : undefined}
      busy={busy}
      closeLabel="Cancel"
      onClose={nothing}
      onSubmit={
        isForm
          ? (event) => {
              event.preventDefault();
              onSend();
            }
          : undefined
      }
      submitLabel={main}
      submitOff={mainOff}
      title="First"
    >
      <p>Made-up words.</p>
      {kind === "box" && (
        <label>
          Reason
          <input disabled={boxOff} />
        </label>
      )}
      {kind === "find" && (
        <>
          <label>
            Find
            <input />
          </label>
          <div data-testid="row" tabIndex={-1}>
            {mainButton}
          </div>
        </>
      )}
      {message && (
        <p role="alert" tabIndex={-1}>
          Not saved.
        </p>
      )}
    </Dialog>
  );
}

function Page({
  kind,
  state,
  onSend,
}: {
  kind: Kind;
  state: State;
  onSend: () => void;
}) {
  return (
    <>
      <div hidden={state.hidden}>
        <button type="button">Before</button>
        <button type="button">Open</button>
        {state.open && (
          <SampleWindow kind={kind} onSend={onSend} state={state} />
        )}
        {state.second && (
          <Dialog closeLabel="Close" onClose={nothing} title="Second">
            <label>
              Second name
              <input />
            </label>
          </Dialog>
        )}
        <button type="button">After</button>
      </div>
      {state.hidden && (
        <div>
          <button type="button">Other page one</button>
          <button type="button">Other page two</button>
        </div>
      )}
    </>
  );
}

const button = (name: string) => screen.getByRole("button", { name });

function focusOn(element: HTMLElement): void {
  act(() => {
    element.focus();
  });
}

/** Where the focus was when it was dropped: a browser goes on from there at the next Tab. */
let droppedFrom: Element | null = null;

/** A browser takes the focus from a control that goes off; this test page does not. */
function dropFocus(): void {
  droppedFrom = document.activeElement;
  // `blur` may do nothing on a control that is off, so the focus goes over a button that goes.
  const helper = document.createElement("button");
  document.body.append(helper);
  focusOn(helper);
  helper.remove();
}

/** Opens the window from the button "Open", with the focus on that button. */
function openWindow(kind: Kind, at: Partial<State> = {}) {
  cleanup();
  droppedFrom = null;
  let state = CLOSED;
  let sent = 0;
  const page = () => (
    <Page
      kind={kind}
      onSend={() => {
        sent += 1;
      }}
      state={state}
    />
  );
  const { rerender } = render(page());
  const set = (next: Partial<State>) => {
    state = { ...state, ...next };
    rerender(page());
  };
  focusOn(button("Open"));
  set({ open: true, ...at });
  return {
    set,
    sent: () => sent,
    /** Presses the main button, which has the focus then. The page does not know it yet. */
    pressMain: () => {
      focusOn(button(WINDOWS[kind].main));
      fireEvent.click(button(WINDOWS[kind].main));
    },
  };
}

/** What has the focus, in words. */
function focusNow(): string {
  const place = document.activeElement;
  if (place === null || place === document.body) return NOTHING;
  const inside = place.closest('[role="dialog"]') !== null;
  let name = `"${place.textContent}"`;
  if (place.getAttribute("role") === "dialog")
    name = within(place as HTMLElement).queryByText("Second")
      ? "the second window"
      : WINDOW;
  else if (place instanceof HTMLInputElement)
    name = `the ${place.labels?.[0]?.textContent ?? "?"} box`;
  else if (place.getAttribute("role") === "alert") name = "the message";
  else if (place.getAttribute("data-testid") === "row") name = "the row";
  return `${name}${place.matches(":disabled") ? ", which is off" : ""}${inside ? "" : " outside the window"}`;
}

/** Soft, so one run names every wrong place. */
function check(where: string, expected: string): void {
  const found = focusNow();
  expect
    .soft(
      found,
      `${where}: the focus is on ${found}; expected it on ${expected}`,
    )
    .toBe(expected);
}

/** Tab or Shift+Tab. This test page does not move the focus itself, so when nothing held the key
 * it goes where a browser moves it: to the next control that is on, in the window or not. */
function pressTab(shiftKey: boolean): void {
  const goesOn = fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Tab",
    shiftKey,
  });
  if (!goesOn) return;
  const from =
    document.activeElement === document.body
      ? droppedFrom
      : document.activeElement;
  const controls = [
    ...document.querySelectorAll<HTMLElement>("button, input"),
  ].filter(
    (one) => !one.matches(":disabled") && one.closest("[hidden]") === null,
  );
  const side = shiftKey
    ? Node.DOCUMENT_POSITION_PRECEDING
    : Node.DOCUMENT_POSITION_FOLLOWING;
  const there = controls.filter(
    (one) =>
      from === null || (from.compareDocumentPosition(one) & side) === side,
  );
  const next = shiftKey ? there[there.length - 1] : there[0];
  if (next === undefined) dropFocus();
  else focusOn(next);
}

const KEYS = [
  ["Tab", false],
  ["Shift+Tab", true],
] as const;

describe("the focus in the shared window", () => {
  it("TEST-FE-3028 (UX-42) while a press runs, after a refusal and after no clear answer the focus is not lost: it goes to the window when its button or its box is off, a place that is still on keeps it, and it goes back to the opener at the close", () => {
    for (const kind of ["buttons", "box", "actions"] as const)
      for (const dropped of [false, true]) {
        const { name, first } = WINDOWS[kind];
        const where = `${name}${dropped ? " (the browser dropped the focus)" : ""}`;
        const { set, sent, pressMain } = openWindow(kind);
        check(`${where}, it opens`, first);
        pressMain();
        if (dropped) {
          set({ mainOff: true });
          dropFocus();
        }
        set({ busy: true, boxOff: true });
        check(`${where}, the press runs`, WINDOW);
        for (const key of ["Enter", " "]) {
          const place = document.activeElement ?? document.body;
          fireEvent.keyDown(place, { key });
          fireEvent.keyUp(place, { key });
        }
        expect
          .soft(sent(), `${where}, Enter and Space: how often it was sent`)
          .toBe(1);
        if (dropped) dropFocus();
        set({ busy: false, mainOff: false, boxOff: false, message: true });
        check(`${where}, after a refusal`, WINDOW);
        set({ open: false });
        check(`${where}, after the close`, OPENER);
      }

    // Sent from the box, which stays on while the press runs.
    for (const answer of ["refusal", "not clear", "not clear, dropped"]) {
      const where = "Sent from the Reason box";
      const { set } = openWindow("box");
      set({ busy: true });
      check(`${where}, the press runs`, "the Reason box");
      if (answer === "refusal") {
        set({ busy: false, message: true });
        check(`${where}, after a refusal`, "the Reason box");
        continue;
      }
      // Some windows show the answer one draw before the press ends.
      if (answer === "not clear, dropped") {
        set({ boxOff: true, mainOff: true, message: true });
        dropFocus();
      }
      set({ busy: false, boxOff: true, mainOff: true, message: true });
      check(
        `${where}, after an answer that is ${answer}: the box is off`,
        WINDOW,
      );
    }

    const allOff = openWindow("buttons", { busy: true });
    check("Only buttons, it opens with everything off", WINDOW);
    allOff.set({ open: false });
    check("Only buttons, opened with everything off, after the close", OPENER);

    const told = openWindow("buttons");
    told.pressMain();
    told.set({ busy: true, message: true });
    focusOn(screen.getByRole("alert"));
    told.set({ busy: false });
    check("A message that has the focus when the press ends", "the message");

    const under = openWindow("box");
    under.set({ second: true });
    under.set({ busy: true });
    check(
      "A second window in front, a press of the first runs",
      "the Second name box",
    );
    dropFocus();
    under.set({ busy: false });
    check(
      "A second window in front with the focus lost, the press of the first ends",
      NOTHING,
    );

    const left = openWindow("box");
    left.set({ hidden: true });
    dropFocus();
    left.set({ busy: true });
    check("The window of a hidden page, its press runs", NOTHING);
    focusOn(button("Other page one"));
    left.set({ busy: false });
    check(
      "The window of a hidden page, its press ends",
      '"Other page one" outside the window',
    );
  });

  it("TEST-FE-3030 (UX-42) Tab and Shift+Tab stay in the window: while all is off, while one box before the focus is on, after the answer and when the focus is lost; a window behind another one or on a hidden page does not take them", () => {
    for (const [key, shift] of KEYS) {
      for (const kind of ["buttons", "box", "actions"] as const) {
        const { name, main, first } = WINDOWS[kind];
        for (const lost of [false, true]) {
          const { set, pressMain } = openWindow(kind);
          pressMain();
          set({ busy: true, boxOff: true });
          if (lost) dropFocus();
          const where = `${name}, the press runs${lost ? " and the focus is lost" : ""}`;
          for (const time of ["", " again"]) {
            pressTab(shift);
            check(`${where}, ${key}${time}`, WINDOW);
          }
        }

        const answered = openWindow(kind);
        answered.pressMain();
        answered.set({ busy: true, boxOff: true });
        answered.set({ busy: false, boxOff: false, message: true });
        pressTab(shift);
        check(`${name}, after a refusal, ${key}`, shift ? `"${main}"` : first);

        // As today: the last and the first control lead to each other.
        openWindow(kind);
        if (!shift) focusOn(button(main));
        pressTab(shift);
        check(
          `${name}, ${key} on the ${shift ? "first" : "last"} control`,
          shift ? `"${main}"` : first,
        );
      }

      // The focus waits on the row of the pressed button, and only the box before it is on.
      const start = openWindow("find");
      start.pressMain();
      focusOn(screen.getByTestId("row"));
      start.set({ busy: true });
      check("A box that stays on, the press runs", "the row");
      for (const time of ["", " again"]) {
        pressTab(shift);
        check(
          `A box that stays on, the press runs, ${key}${time}`,
          "the Find box",
        );
      }

      openWindow("box");
      dropFocus();
      pressTab(shift);
      check(
        `With a box, the focus is lost and no press runs, ${key}`,
        shift ? '"Save"' : "the Reason box",
      );

      for (const lost of [false, true]) {
        const under = openWindow("box");
        under.set({ second: true });
        if (!shift) focusOn(button("Close"));
        if (lost) dropFocus();
        pressTab(shift);
        check(
          `A second window in front${lost ? " with the focus lost" : ""}, ${key}`,
          shift ? '"Close"' : "the Second name box",
        );
      }

      for (const lost of [false, true]) {
        const left = openWindow("box");
        left.set({ hidden: true, busy: true });
        focusOn(button(shift ? "Other page two" : "Other page one"));
        if (lost) dropFocus();
        pressTab(shift);
        check(
          `The window of a hidden page${lost ? ", the focus is lost" : ""}, ${key}`,
          `"Other page ${shift ? "one" : "two"}" outside the window`,
        );
      }
    }

    openWindow("box");
    pressTab(false);
    check("With a box, Tab on the Reason box", '"Cancel"');
  });
});
