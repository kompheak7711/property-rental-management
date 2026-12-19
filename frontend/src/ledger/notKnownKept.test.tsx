// UX-45 (DL-395): the Ledger saves that send no key. After a press with no clear answer the record
// may be saved, so no later answer takes "it is not known if this was saved" away. The pages run
// here with their real clients and a made-up server.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Language } from "../signInText";
import {
  type Answer,
  answers,
  faultList,
  keptSaves,
  lost,
  NOT_KNOWN,
  NOT_SAVED,
  refuses,
  signIn,
  UNREAD,
} from "../test/ledgerSaves";
import type { AssetRegister, FixedAsset } from "./assetsClient";
import { BankCashPage } from "./BankCashPage";
import type { BooksCheck } from "./booksCheckClient";
import { BooksCheckPage } from "./BooksCheckPage";
import type { BudgetSheet } from "./budgetClient";
import { BudgetPage } from "./BudgetPage";
import type { BankCash, CountHold } from "./cashClient";
import { FixedAssetsPage } from "./FixedAssetsPage";
import {
  type Chart,
  ledgerApi,
  type MethodAccount,
  type PostingProblem,
} from "./ledgerClient";
import { LedgerPage } from "./LedgerPage";
import type { MonthEnd } from "./monthEndClient";
import { MonthEndPage } from "./MonthEndPage";
import { OpeningBalances } from "./OpeningPage";
import type { SpendingForm } from "./spendingClient";
import { type LedgerTextKey, lt, monthLabel } from "./text";

/* ---------- What the made-up server has ---------- */

const SOFA: FixedAsset = {
  id: "fa-1",
  asset_number: "FA260001",
  item: "Sofa, Unit 205",
  account_code: "1520",
  account_name: "Furniture and appliances in Units",
  account_name_km: null,
  unit_number: "U205",
  cost_cents: 60_000,
  bought_on: "2026-01-15",
  useful_life_years: 5,
  status: "IN_USE",
  monthly_cents: 1_000,
  depreciation_cents: 9_000,
  value_cents: 51_000,
  expense_number: "EX260004",
  request_number: null,
  expense_id: "x-1",
  from_opening: false,
  disposal: null,
};

const REGISTER: AssetRegister = {
  today: "2026-11-04",
  assets: [SOFA],
  accumulated_cents: 9_000,
  asset_limit_cents: 50_000,
  years: { "1510": 20, "1520": 5, "1530": 3 },
  last_depreciation: null,
};

const SOFA_THROWN_AWAY: AssetRegister = {
  ...REGISTER,
  assets: [
    {
      ...SOFA,
      status: "DISPOSED",
      depreciation_cents: 0,
      value_cents: 0,
      disposal: {
        disposed_on: "2026-11-04",
        received_cents: 0,
        gain_cents: -51_000,
        reason: "Broken",
      },
    },
  ],
};

const FORM: SpendingForm = {
  today: "2026-11-04",
  expense_limit_cents: 10_000,
  asset_limit_cents: 50_000,
  report_days: 3,
  bill_days: 30,
  rate: null,
  accounts: [],
  money_accounts: [
    {
      code: "1010",
      name_en: "Cash on hand (USD)",
      name_km: null,
      account_type: "ASSET",
    },
  ],
  suppliers: [],
  units: [],
};

const CASH_MONTH = {
  id: "p-10",
  starts_on: "2026-10-01",
  ends_on: "2026-10-31",
  status: "OPEN",
  matched: false,
  counted: false,
};

const BANK_CASH: BankCash = {
  today: "2026-11-03",
  cash_count_limit_cents: 500,
  months: [CASH_MONTH],
  month: CASH_MONTH,
  rate: null,
  petty: {
    code: "1030",
    float_cents: 20_000,
    balance_cents: 15_550,
    waiting: [],
  },
  riel: null,
  riel_bank: null,
  money_accounts: [],
  banks: [
    {
      code: "1020",
      name_en: "Bank · USD account",
      name_km: null,
      cash_kind: "BANK",
      book_cents: 1_610_357,
      riel_held: null,
      lines: [],
      match: null,
    },
  ],
  cash: [
    {
      code: "1010",
      name_en: "Cash on hand (USD)",
      name_km: null,
      cash_kind: "CASH_USD",
      book_cents: 50_000,
      count: null,
    },
  ],
};

const WAITING_COUNT: CountHold = {
  id: "ch-1",
  counted_on: "2026-10-31",
  account_code: "1010",
  account_name: "Cash on hand (USD)",
  account_name_km: null,
  counted_cents: 48_600,
  book_cents: 50_000,
  difference_cents: -1_400,
  counted_riel: null,
  reason: "A receipt was lost",
  limit_cents: 500,
  created_at: "2026-11-01T09:00:00+07:00",
  created_by_name: "The Manager",
  status: "WAITING",
  decision_note: null,
  decided_at: null,
  decided_by_name: null,
};

/** The first count is refused, and another one waits. */
const CHANGED_COUNTS: CountHold[] = [
  {
    ...WAITING_COUNT,
    status: "REFUSED",
    decision_note: "Count again with me",
    decided_at: "2026-11-01T10:00:00+07:00",
    decided_by_name: "The Owner",
  },
  { ...WAITING_COUNT, id: "ch-2", reason: "A bank note was torn" },
];

const BOOKS_CHECK: BooksCheck = {
  today: "2026-11-25",
  last_run: null,
  lines: [
    {
      key: "BILL_DUE:b-1",
      group: "CHECK",
      kind: "BILL_DUE",
      ref: "SB000011",
      amount_cents: 8_600,
      since: "2026-11-28",
      details: { supplier: "Water supply", reference: "W-2211", days: 3 },
      ai_reason: null,
    },
  ],
  checked: [],
};

const BUDGET: BudgetSheet = {
  today: "2026-11-04",
  years: [{ fiscal_year: 2027, status: "OPEN" }],
  year: 2027,
  accounts: [
    {
      code: "4010",
      name_en: "Rent income",
      name_km: null,
      account_type: "INCOME",
    },
  ],
  budgets: [
    {
      id: "b-1",
      version: 1,
      status: "DRAFT",
      created_by: "actor-accountant",
      created_by_name: "The Accountant",
      created_at: "2026-11-02T08:40:00+00:00",
      approved_by_name: null,
      approved_at: null,
      decision_note: null,
      own_note: null,
      lines: [{ account_code: "4010", month_no: 1, amount_cents: 300_000 }],
    },
  ],
  earlier_lines: [],
};

const LEDGER_MONTH = {
  id: "p-10",
  starts_on: "2026-10-01",
  ends_on: "2026-10-31",
  status: "OPEN",
  fiscal_year: 2026,
  closed_by_name: null,
  closed_at: null,
};

const MONTH_END: MonthEnd = {
  today: "2026-11-03",
  months: [LEDGER_MONTH],
  years: [
    {
      id: "y-2025",
      fiscal_year: 2025,
      status: "OPEN",
      entry_number: null,
      profit_cents: null,
      december_closed: true,
    },
  ],
  month: LEDGER_MONTH,
  checks: [{ code: "BOOKS_CHECK", ok: true, open_items: 0 }],
  depreciation_entry: null,
  riel: null,
  riel_accounts: [],
};

/** Month end after both closes: October and 2025 are closed, and the year-end entry is made. */
const ALL_CLOSED: MonthEnd = {
  ...MONTH_END,
  months: [
    {
      ...LEDGER_MONTH,
      status: "CLOSED",
      closed_by_name: "The Owner",
      closed_at: "2026-11-03T09:00:00+07:00",
    },
  ],
  years: [
    {
      id: "y-2025",
      fiscal_year: 2025,
      status: "CLOSED",
      entry_number: "JE251299",
      profit_cents: 120_000,
      december_closed: true,
    },
  ],
  month: null,
  checks: [],
};

/** The opening sheet as the server sends it. */
const NOT_STARTED = {
  today: "2026-11-04",
  first_year: 2027,
  opening: null,
  accounts: [
    ["1010", "Cash on hand (USD)", "ASSET", "DEBIT"],
    ["1520", "Furniture and appliances in Units", "ASSET", "DEBIT"],
    ["3000", "Owner's capital", "EQUITY", "CREDIT"],
  ].map(([code, name, type, side]) => ({
    code,
    name_en: name,
    name_km: null,
    account_type: type,
    normal_side: side,
  })),
  typed: [],
  assets: [],
  worked_out: [],
  posted: [],
  needs_check: 0,
};

/** Started and balanced, so each of its three dialogs opens with everything typed in. */
const READY_TO_POST = {
  ...NOT_STARTED,
  opening: {
    id: "ob-1",
    start_date: "2027-01-01",
    status: "DRAFT",
    entry_number: null,
    posted_by_name: null,
    posted_at: null,
  },
  typed: [
    {
      account_code: "1010",
      account_name: "Cash on hand (USD)",
      account_name_km: null,
      debit_cents: 50_000,
      credit_cents: 0,
      memo: null,
    },
    {
      account_code: "3000",
      account_name: "Owner's capital",
      account_name_km: null,
      debit_cents: 0,
      credit_cents: 50_000,
      memo: null,
    },
  ],
  assets: [
    {
      item: "Old desk",
      account_code: "1520",
      account_name: "Furniture and appliances in Units",
      account_name_km: null,
      cost_cents: 10_000,
      bought_on: "2025-01-10",
      useful_life_years: 5,
      depreciation_before_cents: 2_000,
      asset_number: null,
    },
  ],
};

/* ---------- The places ---------- */

/** One save that sends no key. */
interface Place {
  name: string;
  page: (language: Language) => ReactElement;
  /** What the server has, by a part of the path of its read. */
  reads: Record<string, unknown>;
  /** Opens its dialog or its form, and types what the save needs. */
  open: (language: Language) => Promise<void>;
  send: LedgerTextKey;
  /** The answer to a save that goes through, where the same form stays on the page after it. */
  goesThrough?: Answer;
}

async function pressButton(name: string): Promise<void> {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => {
    expect(button).toBeEnabled();
  });
  fireEvent.click(button);
}

/** Types in the field whose label starts with this text. */
function typeIn(label: string, value: string): void {
  fireEvent.change(
    screen.getByLabelText((text) => text.startsWith(label)),
    { target: { value } },
  );
}

const onBankCash = {
  page: (language: Language) => (
    <BankCashPage
      active
      capabilities={null}
      language={language}
      propertyId="prop-1"
    />
  ),
  reads: {
    "/ledger/bank-cash": BANK_CASH,
    "/ledger/cash-count-holds": [WAITING_COUNT],
  },
};
const onBudget = {
  page: (language: Language) => (
    <BudgetPage
      active
      actorId="actor-owner"
      capabilities={null}
      language={language}
      propertyId="prop-1"
    />
  ),
  reads: { "/ledger/budget-sheet": BUDGET },
};
const onMonthEnd = {
  page: (language: Language) => (
    <MonthEndPage
      active
      capabilities={null}
      language={language}
      propertyId="prop-1"
    />
  ),
  reads: { "/ledger/month-end": MONTH_END },
};
const onOpening = {
  page: (language: Language) => (
    <OpeningBalances active canEdit language={language} propertyId="prop-1" />
  ),
  reads: { "/ledger/opening-sheet": READY_TO_POST },
};

const SOLD_OR_THROWN_AWAY: Place = {
  name: "Fixed assets, Sold or thrown away",
  page: (language) => (
    <FixedAssetsPage
      active
      capabilities={null}
      language={language}
      propertyId="prop-1"
    />
  ),
  reads: { "/asset-register": REGISTER, "/expense-requests/form": FORM },
  open: async (language) => {
    await pressButton(lt(language, "fd_t", SOFA.item));
    typeIn(lt(language, "reason"), "Broken");
  },
  send: "fd_thrown_b",
};

const REFUSE_COUNT: Place = {
  ...onBankCash,
  name: "Bank and cash, Refuse a waiting count",
  open: async (language) => {
    await pressButton(lt(language, "cx_refuse"));
    typeIn(lt(language, "reason"), "Count again with me");
  },
  send: "cx_refuse",
};

const CLOSE_MONTH: Place = {
  ...onMonthEnd,
  name: "Month end, Close month",
  open: (language) =>
    pressButton(
      lt(language, "cl_btn", monthLabel(language, LEDGER_MONTH.starts_on)),
    ),
  send: "gl_c_btn",
};

const CLOSE_YEAR: Place = {
  ...onMonthEnd,
  name: "Month end, Close year",
  open: (language) => pressButton(lt(language, "ye_btn")),
  send: "ye_btn",
};

/** The thirteen saves. Approve and Send back on Budget are one of them: they share one message. */
const PLACES: Place[] = [
  SOLD_OR_THROWN_AWAY,
  {
    ...onBankCash,
    name: "Bank and cash, Mark as reconciled",
    open: () => Promise.resolve(),
    send: "bk_mark",
  },
  {
    ...onBankCash,
    name: "Bank and cash, Save count",
    reads: { ...onBankCash.reads, "/ledger/cash-count-holds": [] },
    open: async (language) => {
      fireEvent.click(
        await screen.findByRole("tab", { name: lt(language, "bc_cash") }),
      );
      typeIn(lt(language, "cc_counted"), "500.00");
    },
    send: "cc_save",
    goesThrough: answers(201, { data: { id: "count-1", waiting: false } }),
  },
  {
    ...onBankCash,
    name: "Bank and cash, Approve a waiting count",
    open: () => Promise.resolve(),
    send: "cx_approve",
    goesThrough: answers(200, { data: { id: "count-1" } }),
  },
  REFUSE_COUNT,
  {
    name: "Books check, Checked, it is fine",
    page: (language) => (
      <BooksCheckPage active language={language} propertyId="prop-1" />
    ),
    reads: { "/ledger/books-check/lines": BOOKS_CHECK },
    open: async (language) => {
      await pressButton(lt(language, "bkc_ok_btn"));
      typeIn(lt(language, "bkc_note"), "We pay it on Monday");
    },
    send: "bkc_save",
  },
  {
    ...onBudget,
    name: "Budget, Approve",
    open: () => Promise.resolve(),
    send: "bu_ok",
    goesThrough: answers(200, { data: {} }),
  },
  {
    ...onBudget,
    name: "Budget, Send back",
    open: async (language) => {
      await pressButton(lt(language, "bu_back"));
      typeIn(lt(language, "reason"), "The rent looks low");
    },
    send: "bu_back",
  },
  CLOSE_MONTH,
  CLOSE_YEAR,
  {
    ...onOpening,
    name: "Opening, Start the books",
    reads: { "/ledger/opening-sheet": NOT_STARTED },
    open: () => Promise.resolve(),
    send: "ob_start",
  },
  {
    ...onOpening,
    name: "Opening, things owned before",
    open: (language) => pressButton(lt(language, "oa_type")),
    send: "save",
  },
  {
    ...onOpening,
    name: "Opening, type the balances",
    open: (language) => pressButton(lt(language, "ob_type")),
    send: "save",
  },
  {
    ...onOpening,
    name: "Opening, Post",
    open: (language) => pressButton(lt(language, "ob_post")),
    send: "ob_post",
  },
];

/** Needs check on Ledger (T35): one Refund waits for its riel, and one Payment Method has no
 * account. All values are made up. */
const REFUND_WAITS: PostingProblem = {
  posting_key: "refund:rf-7",
  source_type: "REFUND",
  source_id: "rf-7",
  event_date: "2026-11-02",
  problem: "Type the riel paid for this Refund",
  first_seen_at: "2026-11-02T03:00:00Z",
  source_number: "RFD270007",
  source_link: null,
};

const METHODS: MethodAccount[] = [
  {
    kind: "PAYMENT",
    method_id: "pm-1",
    code: "KHQR",
    name: "KHQR",
    account_code: null,
    account_name: null,
    effective_from: null,
    riel_account_code: null,
    riel_account_name: null,
  },
  {
    kind: "REFUND",
    method_id: "rm-1",
    code: "CASH",
    name: "Cash",
    account_code: "1010",
    account_name: "Cash on hand (USD)",
    effective_from: "2026-01-01",
    riel_account_code: null,
    riel_account_name: null,
  },
];

const CHART: Chart = {
  as_of: "2026-11-04",
  accounts: [
    {
      code: "1010",
      name_en: "Cash on hand (USD)",
      name_km: null,
      account_type: "ASSET",
      control_source: null,
      cash_kind: "CASH_USD",
      tax_locked: false,
      active: true,
      used: true,
      balance_cents: 50_000,
    },
  ],
};

const onNeedsCheck = {
  // The real client; the status of the last posting pass is left out, because its read needs the
  // `meta` part of the answer, and the made-up server answers `data` only.
  page: (language: Language) => (
    <LedgerPage
      active
      api={{ ...ledgerApi, postingStatus: undefined }}
      capabilities={null}
      language={language}
      propertyId="prop-1"
      tab="needscheck"
    />
  ),
  reads: {
    "/ledger/needs-check": [REFUND_WAITS],
    "/ledger/method-accounts": METHODS,
    "/ledger/accounts": CHART,
  },
};

const SET_METHOD_ACCOUNT: Place = {
  ...onNeedsCheck,
  name: "Needs check, Set the account",
  open: (language) => pressButton(lt(language, "nc_set")),
  send: "save",
};

const ENTER_REFUND_RIEL: Place = {
  ...onNeedsCheck,
  name: "Needs check, Enter riel amount",
  open: async (language) => {
    await pressButton(lt(language, "nc_riel_type"));
    typeIn(lt(language, "nc_rr_amt"), "410000");
  },
  send: "save",
};

/** What Needs check says for "not found", character for character. */
const NEEDS_CHECK_NOT_THERE: Record<Language, string> = {
  en: "This entry could not be found. Go back to Journal entries and try again.",
  km: "ធាតុនេះមិនមាននៅក្នុងសៀវភៅបញ្ជីទេ។",
};

/* ---------- The answers, and what is true after each ---------- */

/** What one press gets. `null`: the app has no sign-in cookie, so the press is never sent. */
type Press = Answer | null;

const MONTH_CLOSED = "This month is closed";
const monthClosed = refuses(422, MONTH_CLOSED, "LEDGER_MONEY_INVALID");
const signedOut = refuses(401, "Sign in", "UNAUTHORIZED");
const notReady = refuses(503, "Not available", "SERVICE_UNAVAILABLE");

/** The sentences, character for character as the owner has them. */
interface Sentences {
  notKnown: string;
  refused: string;
  notSaved: string;
  noRight: string;
  notThere: string;
}
const SENTENCES: Record<Language, Sentences> = {
  en: {
    notKnown: NOT_KNOWN,
    refused: "This could not be completed: ",
    notSaved: NOT_SAVED,
    noRight: "You do not have permission to do this.",
    notThere: "This request is not there, or you cannot see it.",
  },
  km: {
    notKnown:
      "កម្មវិធីមិនបានទទួលចម្លើយច្បាស់លាស់ទេ ដូច្នេះមិនដឹងថាបានរក្សាទុកឬអត់។ សូមផ្ទុកទំព័រឡើងវិញ ហើយពិនិត្យមើលមុនពេលអ្នកព្យាយាមម្តងទៀត។",
    refused: "កម្មវិធីបានបដិសេធ៖ ",
    notSaved: "មិនបានរក្សាទុកទេ។ សាកម្តងទៀត។",
    noRight: "អ្នកមិនមានសិទ្ធិធ្វើការនេះទេ។",
    notThere: "សំណើនេះមិនមាន ឬអ្នកមិនអាចមើលវាបានទេ។",
  },
};

/** Each refusal, what it says when nothing before it is unknown, and the reason that also shows
 * after a press with no clear answer. */
function refusals(
  say: Sentences,
): [how: string, press: Press, plain: string, reason: string | null][] {
  const conflict = `${say.refused}Changed meanwhile`;
  const closed = `${say.refused}${MONTH_CLOSED}`;
  return [
    [
      "a 409 with a reason",
      refuses(409, "Changed meanwhile", "LEDGER_MONEY_CONFLICT"),
      conflict,
      conflict,
    ],
    ["a 422 with a reason", monthClosed, closed, closed],
    ["a 422 with no reason", answers(422, {}), say.notSaved, null],
    ["a 401", signedOut, say.notSaved, null],
    ["a 403", refuses(403, "Not permitted", "FORBIDDEN"), say.noRight, null],
    ["a 404", refuses(404, "Not found", "NOT_FOUND"), say.notThere, null],
    ["a press that was never sent", null, say.notSaved, null],
  ];
}

/* ---------- The page in the test ---------- */

/** Lets every promise that can settle now do so, and draws the page again. */
function settled(): Promise<void> {
  return act(async () => {
    for (let round = 0; round < 3; round += 1)
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
  });
}

/** The open dialog, or the whole page when no dialog is open. */
function frontPart(): HTMLElement {
  return (
    document.querySelector<HTMLElement>('[role="dialog"]') ?? document.body
  );
}

/** The red message of the open dialog, or of the page when no dialog is open. */
function redMessage(): string {
  const alerts = [...frontPart().querySelectorAll('[role="alert"]')];
  return alerts.map((alert) => alert.textContent).join(" | ") || "none";
}

/** Shows the page with the real client, and opens the dialog or the form of the save. */
async function openPlace(place: Place, language: Language = "en") {
  cleanup();
  window.history.replaceState(null, "", "/");
  signIn();
  const reads = new Map<string, Answer>(
    Object.entries(place.reads).map(([part, data]) => [
      part,
      answers(200, { data }),
    ]),
  );
  let answer: Answer = lost;
  const sent = keptSaves(
    () => answer,
    (path) => {
      for (const [part, read] of reads) if (path.includes(part)) return read;
      throw new Error(`${place.name}: no answer for the read of ${path}`);
    },
  );
  render(place.page(language));
  await settled();
  await place.open(language);
  const sendButton = () =>
    within(frontPart()).getByRole("button", {
      name: lt(language, place.send),
    });
  let button = sendButton();
  return {
    reads,
    /** Opens the dialog again after it was closed; the next press uses its new button. */
    reopen: async () => {
      await place.open(language);
      button = sendButton();
    },
    /** Presses the button of the save, waits for the end, and says how often it was sent. */
    press: async (press: Press): Promise<string> => {
      const before = sent.length;
      if (press === null)
        vi.spyOn(document, "cookie", "get").mockReturnValue("");
      else answer = press;
      fireEvent.click(button);
      await settled();
      await waitFor(() => {
        // A dialog that closes after a save that goes through takes its button away.
        if (button.isConnected)
          expect(button, `${place.name}: the save does not end`).toBeEnabled();
      });
      signIn();
      return String(sent.length - before);
    },
  };
}

/** Reads that stay open until `settle` gives them their answer. */
function heldReads() {
  let waiting: ((answer: Answer) => void)[] = [];
  let count = 0;
  return {
    answer: () => {
      count += 1;
      return new Promise<Response>((resolve, reject) => {
        waiting.push((answer) => {
          answer().then(resolve, reject);
        });
      });
    },
    count: () => String(count),
    settle: async (answer: Answer) => {
      for (const finish of waiting) finish(answer);
      waiting = [];
      await settled();
    },
  };
}

/** A browser moves the focus to the button that is pressed; `fireEvent.click` does not. */
function focusPressed(event: Event): void {
  if (event.target instanceof Element) event.target.closest("button")?.focus();
}

/** "kept", or "lost": nothing has the focus, or a button that is off, which a browser drops. */
function focusState(): string {
  const place = document.activeElement;
  if (place === null || place === document.body) return "lost";
  return place instanceof HTMLButtonElement && place.disabled ? "lost" : "kept";
}

/** One read of a page, and the texts that only its old and only its new answer put on the page. */
interface ReadAgain {
  name: string;
  part: string;
  changed: unknown;
  shows: { before: string; after: string } | null;
}

function dataShown({ before, after }: { before: string; after: string }) {
  const text = document.body.textContent;
  if (text.includes(after)) return "the new data";
  return text.includes(before) ? "the old data" : "none";
}

/** Cancel or Escape in each dialog after each ending, and the page after it: one failure for each
 * dialog (UX-42, UX-45). */
async function closeAfterEachEnding(
  dialogs: [place: Place, reads: ReadAgain[]][],
): Promise<void> {
  const { state, report } = faultList();
  const endings: [how: string, presses: Press[], known: boolean][] = [
    ["no clear answer", [lost], false],
    ["no clear answer and then a refusal", [lost, monthClosed], false],
    ["no clear answer and then a 401", [lost, signedOut], false],
    ["a refusal", [monthClosed], true],
    ["a press that was never sent", [null], true],
  ];
  for (const [place, parts] of dialogs) {
    for (const [how, presses, known] of endings)
      for (const key of ["Cancel", "Escape"] as const) {
        const measure = state(`${key} after ${how}`);
        const { press, reads } = await openPlace(place);
        for (const one of presses) await press(one);
        const held = parts.map((part) => {
          const read = heldReads();
          reads.set(part.part, read.answer);
          return { ...part, read };
        });
        if (key === "Cancel")
          fireEvent.click(
            within(frontPart()).getByRole("button", { name: "Cancel" }),
          );
        else fireEvent.keyDown(document, { key: "Escape" });
        await settled();
        const dialogState = () =>
          screen.queryByRole("dialog") === null ? "closed" : "open";
        measure("the dialog", dialogState(), "closed");
        for (const { name, read, shows } of held) {
          measure(
            `the reads of ${name} after the dialog closes`,
            read.count(),
            known ? "0" : "1",
          );
          if (shows !== null)
            measure(
              `${name} while the page is read`,
              dataShown(shows),
              known ? "the old data" : "none",
            );
        }
        measure("the focus while the page is read", focusState(), "kept");
        // With no read there is no new data to wait for; the counts above name that fault.
        if (known || held.some(({ read }) => read.count() === "0")) continue;
        for (const [at, { name, read, changed, shows }] of held.entries()) {
          await read.settle(answers(200, { data: changed }));
          if (shows !== null)
            measure(
              `${name} when it is read`,
              dataShown(shows),
              "the new data",
            );
          for (const later of held.slice(at + 1))
            if (later.shows !== null)
              measure(
                `${later.name} when only ${name} is read`,
                dataShown(later.shows),
                "none",
              );
        }
        measure("the focus when all is read", focusState(), "kept");
        measure("the dialog when all is read", dialogState(), "closed");
      }
    report(`${place.name}, the page after the dialog closes`);
  }
}

/** The saved message on the page, or "none". */
function savedMessage(): string {
  return document.querySelector(".ui-notice.ok p")?.textContent ?? "none";
}

describe("A Ledger save with no key, after no clear answer (UX-45)", () => {
  beforeEach(() => {
    document.addEventListener("click", focusPressed, true);
  });

  afterEach(() => {
    document.removeEventListener("click", focusPressed, true);
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("TEST-FE-2874 (UX-42, UX-45, DL-395) Sold or thrown away on Fixed assets and Refuse a waiting count on Bank and cash: Cancel or Escape after no clear answer, also when a later press was refused, takes the old data away, reads the page again and keeps the focus on the page; after a refusal, or a press that was never sent, with nothing unknown before it, they read nothing", async () => {
    await closeAfterEachEnding([
      [
        SOLD_OR_THROWN_AWAY,
        [
          {
            name: "the register",
            part: "/asset-register",
            changed: SOFA_THROWN_AWAY,
            shows: {
              before: "Sofa, Unit 205",
              after: "Thrown away on 04/11/2026",
            },
          },
          {
            name: "the form",
            part: "/expense-requests/form",
            changed: FORM,
            shows: null,
          },
        ],
      ],
      [
        REFUSE_COUNT,
        [
          {
            name: "the balances",
            part: "/ledger/bank-cash",
            changed: {
              ...BANK_CASH,
              petty: {
                code: "1030",
                float_cents: 20_000,
                balance_cents: 19_000,
                waiting: [],
              },
            },
            shows: { before: "$155.50", after: "$190.00" },
          },
          {
            name: "the waiting counts",
            part: "/ledger/cash-count-holds",
            changed: CHANGED_COUNTS,
            shows: {
              before: "A receipt was lost",
              after: "A bank note was torn",
            },
          },
        ],
      ],
    ]);
  });

  it("TEST-FE-2878 (UX-42, UX-45, DL-395) Close month and Close year on Month end: Cancel or Escape after no clear answer, also when a later press was refused, takes the old page away, reads it again and keeps the focus on the page; after a refusal, or a press that was never sent, with nothing unknown before it, they read nothing", async () => {
    // The old page has October to close now; the new one has the year-end entry.
    const monthEndPage: ReadAgain = {
      name: "the month end page",
      part: "/ledger/month-end",
      changed: ALL_CLOSED,
      shows: { before: lt("en", "cl_now"), after: "JE251299" },
    };
    await closeAfterEachEnding([
      [CLOSE_MONTH, [monthEndPage]],
      [CLOSE_YEAR, [monthEndPage]],
    ]);
  });

  it('TEST-FE-2876 (UX-45, DL-395) Close year on Month end: when the year is closed and the read after it fails, gets no clear answer or cannot be read, the dialog closes and the page says that the year is closed, with "—" for the entry and not to send it again, and nothing says that it was not saved; the close is sent once', async () => {
    const { state, report } = faultList();
    const unread = `Year 2025 closed. Entry —. ${UNREAD}`;
    const cases: [how: string, read: Answer, saved: string][] = [
      [
        "the read works",
        answers(200, { data: ALL_CLOSED }),
        "Year 2025 closed. Entry JE251299.",
      ],
      ["no clear answer", lost, unread],
      ["a 503", notReady, unread],
      ["a 401", signedOut, unread],
      ["a 403", refuses(403, "Not permitted", "FORBIDDEN"), unread],
      ["a 404", refuses(404, "Not found", "NOT_FOUND"), unread],
      ["a 200 that cannot be read", answers(200, "<html>"), unread],
    ];
    for (const [how, read, saved] of cases) {
      const measure = state(`the read after the close: ${how}`);
      const { press, reads } = await openPlace(CLOSE_YEAR);
      // Only the first read after the close gets this answer; the page reads the closed year later.
      let first = true;
      reads.set("/ledger/month-end", () => {
        const now = first ? read : answers(200, { data: ALL_CLOSED });
        first = false;
        return now();
      });
      const times = await press(
        answers(200, { data: { id: "y-2025", status: "CLOSED" } }),
      );
      await settled();
      measure(
        "the dialog",
        screen.queryByRole("dialog") === null ? "closed" : "open",
        "closed",
      );
      measure("the red message", redMessage(), "none");
      measure("the saved message", savedMessage(), saved);
      measure("the times the close was sent", times, "1");
    }
    report("Close year, when the read after the close fails");
  });

  it("TEST-FE-2872 (UX-45, DL-395) the thirteen Ledger saves with no key, through the real clients: after a press with no clear answer, a later refusal with a reason says that it is not known if this was saved and then the reason, and every other later answer, or a press that was never sent, says only that it is not known; a refusal with nothing unknown before it says what it said; after a save that goes through, a refusal says only the refusal again", async () => {
    const { state, report } = faultList();
    const runs: [place: Place, language: Language][] = [
      ...PLACES.map((place): [Place, Language] => [place, "en"]),
      [SOLD_OR_THROWN_AWAY, "km"],
    ];
    for (const [place, language] of runs) {
      const measure = state(
        language === "km" ? `${place.name} (Khmer)` : place.name,
      );
      const say = SENTENCES[language];
      const { press } = await openPlace(place, language);
      const check = async (how: string, one: Press, right: string) => {
        const times = await press(one);
        measure(`the message after ${how}`, redMessage(), right);
        measure(
          `the times it was sent at ${how}`,
          times,
          one === null ? "0" : "1",
        );
      };

      // 1. Nothing is unknown yet.
      for (const [how, one, plain] of refusals(say))
        await check(`${how} at first`, one, plain);

      // 2. One press gets no clear answer, and all the later ones are refused.
      await check("no clear answer", lost, say.notKnown);
      for (const [how, one, , reason] of refusals(say))
        await check(
          `no clear answer and then ${how}`,
          one,
          reason === null ? say.notKnown : `${say.notKnown} ${reason}`,
        );
      await check("no clear answer and then a 503", notReady, say.notKnown);

      // 3. The same form stays on the page after a save that goes through.
      if (place.goesThrough === undefined) continue;
      await check("a save that goes through", place.goesThrough, "none");
      for (const [how, one, plain] of refusals(say))
        await check(`a save that goes through and then ${how}`, one, plain);
    }
    report("What each place says after a press");
  });

  it("TEST-FE-2893 (UX-45, DL-395) Needs check on Ledger: Set the account of a Payment Method and Enter riel amount for a Refund, through the real client: a lost connection, a 503 or an answer that cannot be read say that it is not known if this was saved, and a later refusal keeps that, with its reason when there is one; a refusal or a press never sent with nothing unknown before it, also in a dialog opened again after Cancel, says what it said", async () => {
    const { state, report } = faultList();
    const runs: [place: Place, language: Language][] = [
      [SET_METHOD_ACCOUNT, "en"],
      [ENTER_REFUND_RIEL, "en"],
      [ENTER_REFUND_RIEL, "km"],
    ];
    for (const [place, language] of runs) {
      const measure = state(
        language === "km" ? `${place.name} (Khmer)` : place.name,
      );
      const say = SENTENCES[language];
      const closed = `${say.refused}${MONTH_CLOSED}`;
      const check = async (
        press: (one: Press) => Promise<string>,
        how: string,
        one: Press,
        right: string,
      ) => {
        const times = await press(one);
        measure(`the message after ${how}`, redMessage(), right);
        measure(
          `the times it was sent at ${how}`,
          times,
          one === null ? "0" : "1",
        );
      };

      // (a) Nothing is unknown yet: each refusal says what it says today.
      const first: [how: string, one: Press, right: string][] = [
        ["a 422 with a reason", monthClosed, closed],
        ["a 422 with no reason", answers(422, {}), say.notSaved],
        ["a 401", signedOut, say.notSaved],
        ["a 403", refuses(403, "Not permitted", "FORBIDDEN"), say.noRight],
        [
          "a 404",
          refuses(404, "Not found", "NOT_FOUND"),
          NEEDS_CHECK_NOT_THERE[language],
        ],
        ["a press that was never sent", null, say.notSaved],
      ];
      {
        const { press } = await openPlace(place, language);
        for (const [how, one, right] of first)
          await check(press, `${how} at first`, one, right);
      }

      // (b) No clear answer, each in a fresh dialog.
      const unclear: [how: string, one: Press][] = [
        ["no clear answer", lost],
        ["a 503", notReady],
        ["a 200 that cannot be read", answers(200, "<html>")],
      ];
      for (const [how, one] of unclear) {
        const { press } = await openPlace(place, language);
        await check(press, `${how} in a fresh dialog`, one, say.notKnown);
      }

      // (c) No clear answer, and then each later answer in the same dialog.
      {
        const { press } = await openPlace(place, language);
        await check(press, "no clear answer", lost, say.notKnown);
        for (const [how, one, , reason] of refusals(say))
          await check(
            press,
            `no clear answer and then ${how}`,
            one,
            reason === null ? say.notKnown : `${say.notKnown} ${reason}`,
          );
        await check(
          press,
          "no clear answer and then a 503",
          notReady,
          say.notKnown,
        );
      }

      // (d) Cancel after no clear answer, and a refusal in the dialog opened again.
      {
        const { press, reopen } = await openPlace(place, language);
        await press(lost);
        fireEvent.click(
          within(frontPart()).getByRole("button", {
            name: lt(language, "cancel"),
          }),
        );
        await settled();
        measure(
          "the dialog after Cancel",
          screen.queryByRole("dialog") === null ? "closed" : "open",
          "closed",
        );
        await reopen();
        await check(
          press,
          "Cancel, the dialog opened again and a 422 with a reason",
          monthClosed,
          closed,
        );
      }
    }
    report("What the Needs check saves say after a press");
  });
});

/** The buttons of the open dialog, in screen order, as "filled: <text>", "red: <text>" or "plain: <text>". */
function dialogRow(): string[] {
  const row = document.querySelector('[role="dialog"] .ui-dlg-buttons');
  if (row === null) return ["no dialog buttons"];
  return [...row.children].map((element) => {
    const kind = element.classList.contains("primary")
      ? "filled"
      : element.classList.contains("danger")
        ? "red"
        : "plain";
    return `${kind}: ${element.textContent.trim()}`;
  });
}

describe("UX-10, UX-11 A Ledger dialog that undoes a record has a red button", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("TEST-FE-2892 (UX-10, UX-11) Refuse a waiting count and Sold or thrown away have a red dialog button and Cancel, and the Register's Sold or thrown away is red; Close month, Close year and Post opening balances keep their filled button", async () => {
    const post = PLACES.find((place) => place.name === "Opening, Post");
    if (post === undefined) throw new Error("no place named Opening, Post");
    const places: [place: Place, kind: "red" | "filled"][] = [
      [REFUSE_COUNT, "red"],
      [SOLD_OR_THROWN_AWAY, "red"],
      [CLOSE_MONTH, "filled"],
      [CLOSE_YEAR, "filled"],
      [post, "filled"],
    ];
    const cancel = lt("en", "cancel");
    for (const [place, kind] of places) {
      await openPlace(place);
      const send = lt("en", place.send);
      const found = dialogRow();
      expect
        .soft(
          found,
          kind === "red"
            ? `${place.name}: the buttons must be Cancel, then a red ${send}, with no filled button; found ${found.join(" | ")}`
            : `${place.name}: the buttons must be Cancel, then the filled ${send} (E6); found ${found.join(" | ")}`,
        )
        .toEqual([`plain: ${cancel}`, `${kind}: ${send}`]);
      if (place === SOLD_OR_THROWN_AWAY) {
        const name = lt("en", "fd_t", SOFA.item);
        const register = [...document.querySelectorAll("button")].find(
          (button) => button.getAttribute("aria-label") === name,
        );
        expect
          .soft(
            register?.classList.contains("danger") ?? false,
            `the Register's Sold or thrown away button must be red; found class "${register?.className ?? "no button"}"`,
          )
          .toBe(true);
      }
    }
  });
});
