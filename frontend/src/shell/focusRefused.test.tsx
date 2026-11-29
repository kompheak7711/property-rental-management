import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type FormEvent } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useFocusAfterRefusedForm } from "./focusRefused";

afterEach(() => {
  cleanup();
});

function Form({ focusOwn = false }: { focusOwn?: boolean }) {
  useFocusAfterRefusedForm();
  const [wrong, setWrong] = useState(false);
  return (
    <form
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setWrong(true);
        if (focusOwn) document.getElementById("note")?.focus();
      }}
    >
      <label htmlFor="name">Name</label>
      <input id="name" />
      <label htmlFor="amount">Amount</label>
      <input aria-invalid={wrong} id="amount" />
      <label htmlFor="note">Note</label>
      <input aria-invalid={wrong} id="note" />
      <button type="submit">Save</button>
    </form>
  );
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 5));
}

describe("focus after a refused form", () => {
  it("TEST-FE-2500 moves the cursor to the first wrong box after a refused Save", async () => {
    render(<Form />);
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.click(save);
    await settle();
    expect(screen.getByLabelText("Amount")).toHaveFocus();
  });

  it("TEST-FE-2500 keeps the place a form chose itself", async () => {
    render(<Form focusOwn />);
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.click(save);
    await settle();
    expect(screen.getByLabelText("Note")).toHaveFocus();
  });
});
