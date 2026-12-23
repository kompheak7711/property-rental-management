// T65 (Look 8): the four dialogs that keep a bill call its number "Bill number" and show it in one
// same place, directly under the Bill photo box. It stays in view with "No bill", because it is
// sent then too.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { billFile, fakeBillApi, READ, reading } from "../test/billFixtures";
import { ActionDialog } from "./ActionDialog";
import type { ReadingForm } from "./billClient";
import { ExpenseDialog } from "./ExpenseDialog";
import { RequestDialog } from "./RequestDialog";
import type {
  ExpenseRequest,
  SpendingApi,
  SpendingForm,
} from "./spendingClient";

afterEach(() => {
  cleanup();
});

const FORM: SpendingForm = {
  today: "2027-02-20",
  expense_limit_cents: 10_000,
  asset_limit_cents: 50_000,
  report_days: 3,
  bill_days: 30,
  rate: { id: "rate-1", khr_per_usd: 4_100 },
  accounts: [
    {
      code: "6050",
      name_en: "Repairs and maintenance",
      name_km: null,
      account_type: "EXPENSE",
    },
  ],
  money_accounts: [
    {
      code: "1030",
      name_en: "Petty cash",
      name_km: null,
      account_type: "ASSET",
    },
  ],
  suppliers: [{ id: "sup-1", name: "Shop A" }],
  units: [],
};

/** A request with its advance given, so its bill can be recorded. */
const REQUEST: ExpenseRequest = {
  id: "r-1",
  request_number: "ER270001",
  kind: "REQUEST",
  status: "PAID_OUT",
  requested_by: "actor-staff",
  requested_by_name: "Staff A",
  account_code: "6050",
  account_name: "Repairs and maintenance",
  account_name_km: null,
  description: "Tap leaking",
  reason: "Tap leaking",
  amount_cents: 6_000,
  original_currency: "USD",
  original_amount_minor: null,
  paid_how: "ADVANCE",
  paid_from_code: null,
  paid_from_name: null,
  paid_from_name_km: null,
  supplier_id: "sup-1",
  supplier_name: "Shop A",
  unit_number: null,
  spent_on: null,
  decided_at: null,
  decision_note: null,
  own_spending_note: null,
  void_reason: null,
  created_at: "2027-02-19T08:30:00+07:00",
  is_late: false,
  advance_late: false,
  owed_to_staff_cents: 0,
};

const READ_NUMBER = "A-1182";
const TYPED_NUMBER = "B-20";
const NAME = "Bill number";
const AI = "AI read";

const FIELDS = "input:not([hidden]), select, textarea";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** The label of a box, without the AI read mark and the word Required. */
function nameOf(field: Field | undefined): string {
  const label = field?.labels?.[0]?.textContent ?? "";
  return label.replace(AI, "").replace("Required", "").trim();
}

interface Case {
  title: string;
  form: ReadingForm;
  /** What this dialog needs before it can be sent, beside what the AI reads. */
  fill?: (dialog: HTMLElement) => void;
  show: (api: SpendingApi, saved: () => void) => ReactElement;
}

const COMMON = {
  form: FORM,
  language: "en",
  onClose: () => undefined,
  propertyId: "prop-1",
} as const;

const CASES: Case[] = [
  {
    title: "Record a bill",
    form: "RECORD_EXPENSE",
    show: (api, saved) => (
      <ExpenseDialog
        {...COMMON}
        api={api}
        onSaved={saved}
        overLimit={false}
        pay="now"
      />
    ),
  },
  {
    title: "Add supplier bill",
    form: "SUPPLIER_BILL",
    fill: (dialog) => {
      fireEvent.change(
        within(dialog).getByLabelText(/^Due date/, { selector: "input" }),
        { target: { value: "20/03/2027" } },
      );
    },
    show: (api, saved) => (
      <ExpenseDialog
        {...COMMON}
        api={api}
        onSaved={saved}
        overLimit={false}
        pay="later"
      />
    ),
  },
  {
    title: "New Expense report",
    form: "URGENT_REPORT",
    fill: (dialog) => {
      fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
        target: { value: "Tap washers" },
      });
    },
    show: (api, saved) => (
      <RequestDialog {...COMMON} api={api} onSent={saved} urgent />
    ),
  },
  {
    title: "Record the bill for ER270001",
    form: "BRING_BILL",
    show: (api, saved) => (
      <ActionDialog
        {...COMMON}
        action="bill"
        api={api}
        onDone={saved}
        request={REQUEST}
      />
    ),
  },
];

describe("Bill number on the Expense forms", () => {
  it("TEST-FE-2900 is called Bill number and sits directly under the Bill photo box in all four dialogs, also with No bill", async () => {
    const problems: string[] = [];

    for (const { title, form, fill, show } of CASES) {
      const problem = (text: string) => problems.push(`${title}: ${text}`);
      /** The bill number of each save. */
      const sent: (string | null | undefined)[] = [];
      const saved = vi.fn();
      const notUsed = () => Promise.reject(new Error("not used in this test"));
      const api: SpendingApi = {
        form: notUsed,
        requests: () => Promise.resolve([]),
        request: notUsed,
        expenses: () => Promise.resolve([]),
        bills: notUsed,
        addSupplier: notUsed,
        submitRequest: (_property, body) => {
          sent.push(body.bill?.bill_number);
          return Promise.resolve("r-2");
        },
        decide: notUsed,
        giveAdvance: notUsed,
        recordBill: (_property, _request, body) => {
          sent.push(body.bill_number);
          return Promise.resolve("x-1");
        },
        payBack: notUsed,
        voidRequest: notUsed,
        recordExpense: (_property, body) => {
          sent.push(body.bill_number);
          return Promise.resolve({ id: "x-1", waiting: false });
        },
        expenseHolds: notUsed,
        decideExpenseHold: notUsed,
        voidExpense: notUsed,
        payBill: notUsed,
        reverseBillPayment: notUsed,
        bill: fakeBillApi({
          askReading: () =>
            Promise.resolve(
              reading("DONE", {
                ...READ,
                bill_number: READ_NUMBER,
                supplier_name: "Shop A",
                supplier_read: "SHOP A",
              }),
            ),
        }),
      };
      render(show(api, saved));
      const dialog = screen.getByRole("dialog", { name: title });
      fill?.(dialog);

      // Read the bill fills the number. The box is found by what it shows, not by its name or place.
      fireEvent.change(
        within(dialog).getByTestId(`bill-${form.toLowerCase()}-file`),
        { target: { files: [billFile()] } },
      );
      fireEvent.click(
        await within(dialog).findByRole("button", { name: "Read the bill" }),
      );
      const box =
        await within(dialog).findByDisplayValue<HTMLInputElement>(READ_NUMBER);

      const name = nameOf(box);
      if (name !== NAME)
        problem(`the number box is named "${name}", want "${NAME}"`);

      const photoBox = within(dialog).getByRole("group", {
        name: /^Bill photo/,
      });
      if (photoBox.contains(box)) {
        problem(
          "the number box is inside the Bill photo box, want directly under it",
        );
      } else if (photoBox.nextElementSibling !== box.closest(".ui-field")) {
        const fields = [...dialog.querySelectorAll<Field>(FIELDS)];
        const before = nameOf(fields[fields.indexOf(box) - 1]);
        problem(
          `the number box comes after "${before}", want directly under the Bill photo box`,
        );
      }

      const marked = () => box.labels?.[0]?.textContent.includes(AI) === true;
      if (!marked())
        problem(`the number that the AI read has no "${AI}" mark, want one`);
      fireEvent.change(box, { target: { value: TYPED_NUMBER } });
      if (marked())
        problem(`the number that was changed has the "${AI}" mark, want none`);

      // What is sent with No bill is what the person sees.
      fireEvent.click(within(dialog).getByRole("button", { name: "No bill" }));
      fireEvent.change(within(dialog).getByLabelText(/^Why is there no bill/), {
        target: { value: "The shop gave none" },
      });
      const shown = within(dialog).queryByDisplayValue(TYPED_NUMBER) !== null;
      const send = within(dialog).getAllByRole("button").at(-1);
      if (send === undefined) throw new Error("the dialog has no button");
      fireEvent.click(send);
      await waitFor(() => {
        expect(saved, `${title}: the form is not saved`).toHaveBeenCalled();
      });
      if (!shown)
        problem(
          `after No bill no box shows the number, but "${String(sent[0])}" is sent`,
        );
      if (sent[0] !== TYPED_NUMBER)
        problem(
          `after No bill the number sent is "${String(sent[0])}", want "${TYPED_NUMBER}"`,
        );
      cleanup();
    }

    expect(problems, problems.join("\n")).toEqual([]);
  });
});
