// T65 (Look 5): a person who may approve budgets saves and approves their own at once, so the button
// says so. Only a budget that waits for the Owner is sent to the Owner.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Language } from "../signInText";
import type { BudgetApi, BudgetSheet } from "./budgetClient";
import { BudgetPage } from "./BudgetPage";

afterEach(() => {
  cleanup();
});

/** A budget that can be sent: nothing is sent yet, and it starts with last year's amounts. */
const SHEET: BudgetSheet = {
  today: "2026-11-04",
  years: [{ fiscal_year: 2027, status: "OPEN" }],
  year: 2027,
  accounts: [
    {
      code: "6050",
      name_en: "Repairs and maintenance",
      name_km: null,
      account_type: "EXPENSE",
    },
  ],
  budgets: [],
  earlier_lines: [{ account_code: "6050", month_no: 1, amount_cents: 20_000 }],
};

const ACCOUNTANT = new Set(["ledger.read", "ledger.budgets.prepare"]);
const OWNER = new Set([...ACCOUNTANT, "ledger.budgets.approve"]);

const OWN_WORDS = "Save and approve";
const SEND_WORDS = "Send to the Owner";

describe("Budget: the words of the send button", () => {
  it("TEST-FE-2898 says Save and approve to a person who may approve, and Send to the Owner to everyone else", async () => {
    const problems: string[] = [];
    const says = (who: string, part: string, found: string, want: string) => {
      if (found !== want)
        problems.push(`${who}: the ${part} says "${found}", want "${want}"`);
    };
    const open = async (
      language: Language,
      capabilities: ReadonlySet<string> | null,
    ) => {
      const api: BudgetApi = {
        read: vi.fn(() => Promise.resolve(SHEET)),
        send: vi.fn(() => Promise.resolve()),
        decide: vi.fn(() => Promise.resolve()),
      };
      render(
        <BudgetPage
          active
          actorId="actor-1"
          api={api}
          capabilities={capabilities}
          language={language}
          propertyId="prop-1"
        />,
      );
      await screen.findByRole("heading", { level: 2, name: /2027/ });
      return api;
    };
    // The buttons are found by their place, not by their name.
    const pageButton = () => {
      const head = screen
        .getByRole("heading", { level: 2, name: /2027/ })
        .closest<HTMLElement>(".ui-head");
      if (head === null) throw new Error("the budget has no title row");
      return within(head).getByRole("button");
    };
    const dialogTitle = () =>
      within(screen.getByRole("dialog")).getByRole("heading").textContent;
    const dialogButton = () => {
      const button = within(screen.getByRole("dialog"))
        .getAllByRole("button")
        .at(-1);
      if (button === undefined) throw new Error("the dialog has no button");
      return button;
    };
    const savedMessage = () =>
      screen.findByRole("status").then(
        (message) => message.textContent,
        () => "nothing",
      );

    for (const [language, approved] of [
      ["en", "Budget 2027 approved."],
      ["km", "បានអនុម័តថវិកា 2027។"],
    ] as const) {
      const who = `Owner, ${language}`;
      const api = await open(language, OWNER);
      says(who, "page button", pageButton().textContent, OWN_WORDS);
      fireEvent.click(pageButton());
      says(who, "dialog title", dialogTitle(), OWN_WORDS);
      says(who, "dialog button", dialogButton().textContent, OWN_WORDS);
      fireEvent.change(
        within(screen.getByRole("dialog")).getByRole("textbox"),
        {
          target: { value: "My plan" },
        },
      );
      fireEvent.click(dialogButton());
      says(who, "saved message", await savedMessage(), approved);
      expect(api.send).toHaveBeenCalledWith(
        "prop-1",
        2027,
        expect.anything(),
        "My plan",
      );
      cleanup();
    }

    const api = await open("en", ACCOUNTANT);
    says("Accountant, en", "page button", pageButton().textContent, SEND_WORDS);
    fireEvent.click(pageButton());
    if (screen.queryByRole("dialog") !== null)
      problems.push(
        "Accountant, en: the page button opens a dialog, want none",
      );
    says(
      "Accountant, en",
      "saved message",
      await savedMessage(),
      "Budget 2027 sent to the Owner.",
    );
    expect(api.send).toHaveBeenCalledWith(
      "prop-1",
      2027,
      expect.anything(),
      null,
    );
    cleanup();

    // Rights that were not read never make the new words untrue: the old words stay.
    await open("en", null);
    const unread = "Rights not read, en";
    says(unread, "page button", pageButton().textContent, SEND_WORDS);
    fireEvent.click(pageButton());
    says(unread, "dialog title", dialogTitle(), SEND_WORDS);
    says(unread, "dialog button", dialogButton().textContent, SEND_WORDS);

    expect(problems, problems.join("\n")).toEqual([]);
  });
});
