// U8 (DL-317; the owner's answer Q7 in DL-304, UI-094): after a refused Save a long form (more
// than 8 fields, or with sections) also shows an error summary at its top, with one line per
// wrong box that moves the cursor to it. A short form only puts the cursor on its first wrong
// box, as before.

import {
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
});
