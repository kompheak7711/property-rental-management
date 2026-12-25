// U8 (DL-317; the owner's answer Q7 in DL-304, UI-094): after a refused Save a long form (more
// than 8 fields, or with sections) also shows an error summary at its top, with one line per
// wrong box that moves the cursor to it. A short form only puts the cursor on its first wrong
// box, as before.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { readFileSync } from "node:fs";
import { useState, type FormEvent } from "react";
import { afterEach, describe, expect, it } from "vitest";

import type { Language } from "../signInText";
import { ErrorSummaries, fieldCount } from "./errorSummary";
import { useFocusAfterRefusedForm } from "./focusRefused";

afterEach(() => {
  cleanup();
});

function Box({
  id,
  label,
  wrong = false,
  required = false,
  linked = true,
}: {
  id: string;
  label: string;
  wrong?: boolean;
  required?: boolean;
  /** The box points at its red message; else the message is only in its field. */
  linked?: boolean;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {label}
        {required && <span className="req">Required</span>}
      </label>
      <input
        aria-describedby={
          wrong && linked ? `${id}-hint ${id}-err` : `${id}-hint`
        }
        aria-invalid={wrong}
        id={id}
      />
      <p id={`${id}-hint`}>A hint, not an error.</p>
      {wrong && (
        <p className="ui-error" id={`${id}-err`}>
          Enter the {label.toLowerCase()}
        </p>
      )}
    </div>
  );
}

/** Rent and Start date must be filled; `extra` plain boxes and a group of option buttons. */
function Form({
  extra,
  sections = false,
  own = false,
  language = "en",
}: {
  extra: number;
  sections?: boolean;
  /** The form draws its own error summary, as Receive payment does. */
  own?: boolean;
  language?: Language;
}) {
  useFocusAfterRefusedForm();
  const [wrong, setWrong] = useState<string[]>([]);
  return (
    <>
      <ErrorSummaries language={language} />
      <form
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const value = (id: string) =>
            (document.getElementById(id) as HTMLInputElement).value;
          setWrong(["rent", "start"].filter((id) => value(id) === ""));
        }}
      >
        {own && wrong.length > 0 && (
          <div className="ui-notice err" role="alert">
            <ul>
              {wrong.map((id) => (
                <li key={id}>{id}</li>
              ))}
            </ul>
          </div>
        )}
        {sections && <h3>Money</h3>}
        <Box id="rent" label="Rent" required wrong={wrong.includes("rent")} />
        {sections && <h3>Dates</h3>}
        <Box
          id="start"
          label="Start date"
          linked={false}
          wrong={wrong.includes("start")}
        />
        {Array.from({ length: extra }, (_, index) => (
          <Box
            id={`x${String(index)}`}
            key={index}
            label={`Note ${String(index)}`}
          />
        ))}
        <fieldset>
          <legend>Pays by</legend>
          {["Cash", "Bank", "Card"].map((way) => (
            <label key={way}>
              <input name="way" type="radio" value={way} />
              {way}
            </label>
          ))}
        </fieldset>
        <input name="token" type="hidden" />
        <button
          onClick={() => {
            setWrong([]);
          }}
          type="button"
        >
          Clear
        </button>
        <button type="submit">Save</button>
      </form>
    </>
  );
}

const save = () => {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
};

const anAmount = (value: string) => (value === "" ? "Enter an amount" : null);

/** The boxes of LiveForm that have a check, in the form's order. */
const LIVE_BOXES: readonly {
  id: string;
  label: string;
  /** The red message for this value; null when the box is right. */
  check: (value: string) => string | null;
}[] = [
  {
    id: "rent",
    label: "Rent",
    check: (value) => (value === "" ? "Enter the rent" : null),
  },
  { id: "water", label: "Water", check: anAmount },
  {
    id: "start",
    label: "Start date",
    check: (value) =>
      value === ""
        ? "Enter the start date"
        : /^\d{2}\/\d{2}\/\d{4}$/.test(value)
          ? null
          : "Enter the start date as dd/mm/yyyy",
  },
  { id: "deposit", label: "Deposit", check: anAmount },
  {
    id: "guarantor",
    label: "Guarantor",
    check: (value) => (value === "" ? "Enter a name" : null),
  },
];

/**
 * A long form that marks its boxes from the first press on, and then after every change: a mark
 * goes as soon as its box is right and comes back when it is wrong again (as New purchase does).
 * The box Guarantor can be taken off the page.
 */
function LiveForm({
  start,
  whenLeft = false,
}: {
  start: Record<string, string>;
  /** The marks change only when a box is left, as the mark of a date box does. */
  whenLeft?: boolean;
}) {
  useFocusAfterRefusedForm();
  const [values, setValues] = useState(start);
  const [left, setLeft] = useState(start);
  const [pressed, setPressed] = useState(false);
  const [guarantor, setGuarantor] = useState(true);
  return (
    <>
      <ErrorSummaries language="en" />
      <form
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          setLeft(values);
          setPressed(true);
        }}
      >
        {LIVE_BOXES.filter(({ id }) => guarantor || id !== "guarantor").map(
          ({ id, label, check }) => {
            const value = values[id] ?? "";
            const checked = whenLeft ? (left[id] ?? "") : value;
            const message = pressed ? check(checked) : null;
            return (
              <div className="ui-field" key={id}>
                <label htmlFor={id}>{label}</label>
                <input
                  aria-describedby={message === null ? undefined : `${id}-err`}
                  aria-invalid={message !== null}
                  id={id}
                  onBlur={() => {
                    if (whenLeft) setLeft(values);
                  }}
                  onChange={(event) => {
                    const typed = event.target.value;
                    setValues((all) => ({ ...all, [id]: typed }));
                  }}
                  value={value}
                />
                {message !== null && (
                  <p className="ui-error" id={`${id}-err`}>
                    {message}
                  </p>
                )}
              </div>
            );
          },
        )}
        {Array.from({ length: 6 }, (_, index) => (
          <Box
            id={`x${String(index)}`}
            key={index}
            label={`Note ${String(index)}`}
          />
        ))}
        <button
          onClick={() => {
            setGuarantor(false);
          }}
          type="button"
        >
          Remove guarantor
        </button>
        <button type="submit">Save</button>
      </form>
    </>
  );
}

describe("Error summary on long forms", () => {
  it("TEST-FE-2569 a refused long form shows an error summary at its top whose lines move the cursor to each wrong box; a short form has none", async () => {
    // 2 boxes + 6 notes + 1 group of option buttons = 9 fields: long. The hidden box and the
    // buttons are not fields; the three option buttons are one.
    render(<Form extra={6} />);
    const form = document.querySelector("form");
    if (form === null) throw new Error("no form");
    expect(fieldCount(form)).toBe(9);

    save();
    const summary = await screen.findByRole("group", {
      name: "Check these 2 boxes",
    });
    // At the top of the form, one line per wrong box in the form's order, with its label
    // (without "Required") and its red message (not its hint): the one it points at, else the
    // one in its field (Start date).
    expect(form.firstElementChild?.contains(summary)).toBe(true);
    const lines = within(summary).getAllByRole("button");
    expect(lines.map((line) => line.textContent)).toEqual([
      "Rent: Enter the rent",
      "Start date: Enter the start date",
    ]);
    // The cursor still goes to the first wrong box (focusRefused, UI-094).
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/^Rent/));
    });
    // A line moves the cursor to its box.
    fireEvent.click(lines[1] ?? summary);
    expect(document.activeElement).toBe(screen.getByLabelText("Start date"));

    // Saved again with one box put right: the summary is made again.
    fireEvent.change(screen.getByLabelText(/^Rent/), {
      target: { value: "300" },
    });
    save();
    const again = await screen.findByRole("group", { name: "Check this box" });
    expect(within(again).getByRole("button").textContent).toBe(
      "Start date: Enter the start date",
    );

    // Saved with nothing wrong: no summary.
    fireEvent.change(screen.getByLabelText("Start date"), {
      target: { value: "01/12/2026" },
    });
    save();
    await waitFor(() => {
      expect(screen.queryByRole("group", { name: /^Check/ })).toBeNull();
    });
    expect(document.querySelector(".ui-errsum-place")).toBeNull();
    cleanup();

    // Gone, too, when the form clears its wrong boxes without a Save.
    render(<Form extra={6} />);
    save();
    await screen.findByRole("group", { name: "Check these 2 boxes" });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(screen.queryByRole("group", { name: /^Check/ })).toBeNull();
    });
    cleanup();

    // 8 fields: short. The cursor goes to the first wrong box, with no summary.
    render(<Form extra={5} />);
    save();
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/^Rent/));
    });
    expect(screen.queryByRole("group", { name: /^Check/ })).toBeNull();
    cleanup();

    // Few fields but sections with headings: long.
    render(<Form extra={0} sections />);
    save();
    await screen.findByRole("group", { name: "Check these 2 boxes" });
    cleanup();

    // A long form with its own summary keeps it and gets no second one.
    render(<Form extra={6} own />);
    save();
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/^Rent/));
    });
    expect(screen.queryByRole("group", { name: /^Check/ })).toBeNull();
    cleanup();

    // The summary sits above every column of a form laid out in columns.
    expect(readFileSync("src/shell/screens.css", "utf8")).toMatch(
      /\.ui-errsum-place \{\s*grid-column: 1 \/ -1;/,
    );

    // In Khmer.
    render(<Form extra={6} language="km" />);
    save();
    const khmer = await screen.findByRole("group", {
      name: "ពិនិត្យប្រអប់ 2 នេះ",
    });
    expect(within(khmer).getAllByRole("button")[0]?.textContent).toBe(
      "Rent៖ Enter the rent",
    );
  });

  it("TEST-FE-2934 (UX-42, UX-46) the error summary of a long form follows the marks: a line goes with its mark without a new press", async () => {
    const RENT = "Rent: Enter the rent";
    const WATER = "Water: Enter an amount";
    const START = "Start date: Enter the start date";
    const START_FORM = "Start date: Enter the start date as dd/mm/yyyy";
    const DEPOSIT = "Deposit: Enter an amount";
    const GUARANTOR = "Guarantor: Enter a name";
    const LIVE = '[aria-live], [role="alert"], [role="status"]';

    const tick = () =>
      act(async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      });
    const press = async () => {
      save();
      await tick();
    };
    /** Changes a box and leaves the cursor where it is. */
    const change = async (label: string, value: string) => {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      await tick();
    };
    /** Changes a box as a person does: the cursor is in it. */
    const type = async (label: string, value: string) => {
      screen.getByLabelText(label).focus();
      await change(label, value);
    };
    const removeGuarantor = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove guarantor" }));
      await tick();
    };

    const summary = () => screen.queryByRole("group", { name: /^Check/ });
    const lineButtons = () =>
      Array.from(summary()?.querySelectorAll("button") ?? []);

    /** The summary has just these lines, in this order, with their number in its heading. */
    const summaryHas = (moment: string, expected: readonly string[]) => {
      const lines = lineButtons().map((line) => line.textContent);
      const heading =
        summary()?.querySelector(".ui-errsum-head")?.textContent ?? "";
      const wrong = [
        ...lines
          .filter((line) => !expected.includes(line))
          .map((line) => `still has the line "${line}"`),
        ...expected
          .filter((line) => !lines.includes(line))
          .map((line) => `has no line "${line}"`),
      ];
      const found =
        wrong.length > 0
          ? wrong.join(" and ")
          : `has the lines "${lines.join('", "')}"`;
      expect
        .soft(
          { heading, lines },
          `the summary ${found} ${moment}: ${String(lines.length)} lines under "${heading}", ${String(expected.length)} expected`,
        )
        .toEqual({
          heading:
            expected.length === 0
              ? ""
              : expected.length === 1
                ? "Check this box"
                : `Check these ${String(expected.length)} boxes`,
          lines: expected,
        });
    };

    /** Where the cursor is, in words. */
    const cursor = () => {
      const at = document.activeElement;
      if (at === null || at === document.body) return "nothing";
      if (at === summary()) return "the summary";
      if (at instanceof HTMLButtonElement)
        return `the line "${at.textContent}"`;
      return at instanceof HTMLInputElement
        ? `the box ${at.labels?.[0]?.textContent ?? at.id}`
        : at.tagName;
    };
    const cursorOn = (moment: string, expected: string) => {
      const at = cursor();
      expect
        .soft(at, `the cursor is on ${at}, not on ${expected}, ${moment}`)
        .toBe(expected);
    };
    /** Puts the cursor on a line of the summary, or says that the line is not there. */
    const toLine = (moment: string, text: string) => {
      const line = lineButtons().find((one) => one.textContent === text);
      expect
        .soft(
          line !== undefined,
          `the summary has no line "${text}" to put the cursor on ${moment}`,
        )
        .toBe(true);
      line?.focus();
      return line;
    };
    /** A screen reader is told nothing by itself when a line comes or goes. */
    const quiet = (moment: string) => {
      const box = summary();
      expect
        .soft(
          box !== null &&
            (box.closest(LIVE) !== null || box.querySelector(LIVE) !== null),
          `the summary is read aloud by itself (aria-live, alert or status) ${moment}`,
        )
        .toBe(false);
    };

    render(<LiveForm start={{ water: "5", guarantor: "Made-up name" }} />);
    await press();
    summaryHas("after the first press", [RENT, START, DEPOSIT]);
    quiet("after the first press");

    // A line goes with its mark, and the number goes down.
    await type("Rent", "300");
    summaryHas("after Rent was put right", [START, DEPOSIT]);
    cursorOn("while Rent is typed", "the box Rent");
    quiet("after Rent was put right");

    // The box is still wrong for another reason: its line says the new message.
    await type("Start date", "1 December");
    summaryHas('after "1 December" was typed in Start date', [
      START_FORM,
      DEPOSIT,
    ]);
    cursorOn("while Start date is typed", "the box Start date");

    // A box that is marked after the press gets its line, at its place in the form's order.
    await type("Water", "");
    summaryHas("after Water was emptied", [WATER, START_FORM, DEPOSIT]);
    cursorOn("while Water is emptied", "the box Water");
    quiet("after Water was emptied");
    await type("Guarantor", "");
    summaryHas("after Guarantor was emptied", [
      WATER,
      START_FORM,
      DEPOSIT,
      GUARANTOR,
    ]);

    // A box that is taken off the page takes its line with it.
    await removeGuarantor();
    summaryHas("after the box Guarantor was taken off the page", [
      WATER,
      START_FORM,
      DEPOSIT,
    ]);

    // Water and Deposit have one message: only the line of Water goes, and the line that stays
    // leads to Deposit.
    await type("Water", "6");
    summaryHas("after Water was put right", [START_FORM, DEPOSIT]);
    const deposit = toLine("after Water was put right", DEPOSIT);
    if (deposit !== undefined) fireEvent.click(deposit);
    cursorOn(`after a press on the line "${DEPOSIT}"`, "the box Deposit");

    await type("Deposit", "100");
    summaryHas("after Deposit was put right", [START_FORM]);

    // The last line takes the summary away.
    await type("Start date", "01/12/2026");
    summaryHas("after every box was put right", []);
    cursorOn("after every box was put right", "the box Start date");
    expect(document.querySelector(".ui-errsum-place")).toBeNull();

    // A summary that is gone comes back only at a press.
    await type("Rent", "");
    summaryHas("after Rent was emptied, before a press", []);
    await press();
    summaryHas("after a press with Rent empty", [RENT]);
    cleanup();

    // The cursor is on a line, and a box changes without it. A line that stays keeps the cursor.
    render(<LiveForm start={{ water: "5", guarantor: "Made-up name" }} />);
    await press();
    toLine("after the first press", DEPOSIT);
    await change("Rent", "300");
    cursorOn("after the line of Rent went", `the line "${DEPOSIT}"`);
    // Its own line goes and another stays: the cursor goes to the summary.
    await change("Deposit", "100");
    cursorOn("after the line of Deposit went from under it", "the summary");
    // The last line goes: the cursor goes to the box of that line.
    toLine("after Deposit was put right", START);
    await change("Start date", "01/12/2026");
    cursorOn(
      "after the last line, of Start date, went from under it",
      "the box Start date",
    );
    cleanup();

    // The last line goes with its box: the cursor goes to the first field of the form.
    render(
      <LiveForm
        start={{ rent: "300", water: "5", start: "01/12/2026", deposit: "100" }}
      />,
    );
    await press();
    summaryHas("after a press with only Guarantor empty", [GUARANTOR]);
    toLine("after a press with only Guarantor empty", GUARANTOR);
    await removeGuarantor();
    summaryHas("after the only wrong box was taken off the page", []);
    cursorOn(
      "after the last line went from under it with its box Guarantor",
      "the box Rent",
    );

    // While a mouse button or a finger is down the summary waits: a line that comes or goes then
    // moves the form under the pointer, and the click misses its button. jsdom has no layout, so
    // this holds only when the summary changes, not that the click arrives.
    const POINTER = { button: 0, isPrimary: true, pointerId: 1 };
    type Way = "mouse" | "finger";
    const REFUSED = [RENT, START, DEPOSIT];
    const WITH_WATER = [RENT, WATER, START, DEPOSIT];

    const seen = () => ({
      heading: summary()?.querySelector(".ui-errsum-head")?.textContent ?? "",
      lines: lineButtons().map((line) => line.textContent),
    });
    /** The summary is still as it was before the press. */
    const unchanged = (moment: string, before: ReturnType<typeof seen>) => {
      const now = seen();
      const moved = [
        ...now.lines
          .filter((line) => !before.lines.includes(line))
          .map((line) => `the line "${line}" came`),
        ...before.lines
          .filter((line) => !now.lines.includes(line))
          .map((line) => `the line "${line}" went`),
      ];
      expect
        .soft(
          now,
          `the summary changed ${moment}: ${moved.join(" and ")}, ${String(now.lines.length)} lines now, ${String(before.lines.length)} before the press`,
        )
        .toEqual(before);
    };
    /** What is done at once after an event, before any timer: a click follows its release so. */
    const atOnce = async () => {
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    };
    /** Gives the summary a short time (about 200 ms) to come to these lines. */
    const until = async (expected: readonly string[]) => {
      for (
        let turn = 0;
        turn < 20 && seen().lines.join("\n") !== expected.join("\n");
        turn += 1
      )
        await act(async () => {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 10);
          });
        });
    };
    const cursorTo = (place: HTMLElement) => {
      act(() => {
        place.focus();
      });
    };
    /** Types in a box and stays in it: its mark does not change yet. */
    const typeAndStay = async (label: string, value: string) => {
      cursorTo(screen.getByLabelText(label));
      await change(label, value);
    };
    const mouseDown = (place: HTMLElement) => {
      fireEvent.mouseDown(place, { button: 0 });
      cursorTo(place);
    };
    /** Puts the button or the finger down on a place, and holds it. */
    const down = async (place: HTMLElement, way: Way = "mouse") => {
      fireEvent.pointerDown(place, {
        ...POINTER,
        pointerType: way === "mouse" ? "mouse" : "touch",
      });
      // The cursor moves with the mouse button, but for a finger only after its release.
      if (way === "mouse") mouseDown(place);
      await tick();
    };
    const release = (place: HTMLElement, way: Way = "mouse") => {
      fireEvent.pointerUp(place, {
        ...POINTER,
        pointerType: way === "mouse" ? "mouse" : "touch",
      });
      if (way === "finger") mouseDown(place);
      fireEvent.mouseUp(place, { button: 0 });
    };
    /** A whole press, during which the summary must not change. */
    const wholePress = async (
      place: HTMLElement,
      what: string,
      way: Way = "mouse",
    ) => {
      const before = seen();
      await down(place, way);
      unchanged(`between the press and the release (${way}, ${what})`, before);
      release(place, way);
      await atOnce();
      unchanged(
        `after the release and before its click (${way}, ${what})`,
        before,
      );
      fireEvent.click(place);
    };
    const saveButton = () => screen.getByRole("button", { name: "Save" });
    const note = () => screen.getByLabelText("Note 0");

    const refused = async (
      start: Record<string, string>,
      expected: readonly string[],
    ) => {
      cleanup();
      render(<LiveForm start={start} whenLeft />);
      await wholePress(saveButton(), "the first press on Save");
      await until(expected);
      summaryHas("after the first press on Save, by pointer", expected);
    };
    const usual = { water: "5", guarantor: "Made-up name" };

    for (const way of ["mouse", "finger"] as const) {
      // A line that comes.
      await refused(usual, REFUSED);
      await typeAndStay("Water", "");
      await wholePress(note(), "Water was left empty", way);
      await until(WITH_WATER);
      summaryHas(
        `after the release and its click (${way}, Water was left empty)`,
        WITH_WATER,
      );

      // A line that goes.
      await typeAndStay("Rent", "300");
      await wholePress(note(), "Rent was put right", way);
      await until([WATER, START, DEPOSIT]);
      summaryHas(
        `after the release and its click (${way}, Rent was put right)`,
        [WATER, START, DEPOSIT],
      );

      // The last line, and the summary with it.
      await refused({ ...usual, start: "01/12/2026", deposit: "100" }, [RENT]);
      await typeAndStay("Rent", "300");
      await wholePress(note(), "the last wrong box was put right", way);
      await until([]);
      summaryHas(
        `after the release and its click (${way}, the last wrong box was put right)`,
        [],
      );

      // The press sends the form: the new summary shows, as after any press on Save.
      await refused(usual, REFUSED);
      await typeAndStay("Water", "");
      await wholePress(saveButton(), "a press on Save, Water left empty", way);
      await until(WITH_WATER);
      summaryHas(`after a press on Save that waited (${way})`, WITH_WATER);
    }

    // The wait always ends. After it the summary follows the marks at once again.
    const ENDS: readonly { how: string; end: () => Promise<void> | void }[] = [
      {
        how: "a cancelled press (pointercancel)",
        end: () => {
          fireEvent.pointerCancel(note(), POINTER);
        },
      },
      {
        how: "a release away from the place of the press, with no click",
        end: () => {
          fireEvent.pointerUp(document.body, POINTER);
          fireEvent.mouseUp(document.body, { button: 0 });
        },
      },
      {
        how: "a key, when no release was seen",
        end: () => {
          fireEvent.keyDown(note(), { key: "Shift" });
        },
      },
      {
        how: "the next press, when no release was seen",
        end: async () => {
          const next = screen.getByLabelText("Note 1");
          await down(next);
          release(next);
          fireEvent.click(next);
        },
      },
      {
        how: "a send of the form, when no release was seen",
        end: () => {
          save();
        },
      },
    ];
    for (const { how, end } of ENDS) {
      await refused(usual, REFUSED);
      await typeAndStay("Water", "");
      const before = seen();
      await down(note());
      unchanged(`while the button was down, before ${how}`, before);
      await end();
      await until(WITH_WATER);
      summaryHas(`after ${how}`, WITH_WATER);
      if (how.startsWith("a send")) continue;
      await typeAndStay("Water", "5");
      cursorTo(note());
      await tick();
      summaryHas(`at once after a change with no button down, after ${how}`, [
        ...REFUSED,
      ]);
    }
  });
});
