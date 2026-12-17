import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChartPage, OpeningTab } from "./ChartPage";
import { type Chart, type LedgerApi, LedgerError } from "./ledgerClient";
import type {
  OpeningApi,
  OpeningAsset,
  OpeningLine,
  OpeningSheet,
} from "./openingClient";
import { OpeningBalances } from "./OpeningPage";

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`missing item ${String(index)}`);
  return item;
}

beforeEach(() => {
  window.location.hash = "";
});

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

const ACCOUNTS = [
  {
    code: "1010",
    name_en: "Cash on hand (USD)",
    name_km: "សាច់ប្រាក់ក្នុងដៃ (USD)",
    account_type: "ASSET",
    normal_side: "DEBIT",
  },
  {
    code: "1020",
    name_en: "ABA Bank · USD account",
    name_km: null,
    account_type: "ASSET",
    normal_side: "DEBIT",
  },
  {
    code: "3000",
    name_en: "Owner's capital",
    name_km: null,
    account_type: "EQUITY",
    normal_side: "CREDIT",
  },
];

function line(
  code: string,
  name: string,
  debit: number,
  credit: number,
  memo: string | null = null,
): OpeningLine {
  return {
    account_code: code,
    name_en: name,
    name_km: null,
    debit_cents: debit,
    credit_cents: credit,
    memo,
  };
}

const NONE: OpeningSheet = {
  today: "2026-11-04",
  first_year: 2027,
  opening: null,
  accounts: ACCOUNTS,
  typed: [],
  assets: [],
  worked_out: [],
  posted: [],
  needs_check: 0,
};

const DRAFT: OpeningSheet = {
  ...NONE,
  opening: {
    id: "ob-1",
    start_date: "2027-01-01",
    status: "DRAFT",
    entry_number: null,
    posted_by_name: null,
    posted_at: null,
  },
  typed: [line("1010", "Cash on hand (USD)", 50_000, 0, "Office cash")],
  worked_out: [
    line("1100", "Customer debt · Invoices", 120_000, 0),
    line("2100", "Security Deposits held", 0, 90_000),
  ],
};

const BALANCED: OpeningSheet = {
  ...DRAFT,
  typed: [
    ...DRAFT.typed,
    line("3000", "Owner's capital", 0, 80_000, "Start of the books"),
  ],
};

const POSTED: OpeningSheet = {
  ...BALANCED,
  opening: {
    id: "ob-1",
    start_date: "2027-01-01",
    status: "POSTED",
    entry_number: "JE270001",
    posted_by_name: "Kompheak",
    posted_at: "2027-01-02T03:00:00+00:00",
  },
  typed: [],
  worked_out: [],
  posted: [
    line("1010", "Cash on hand (USD)", 50_000, 0, "Opening balance"),
    line(
      "1100",
      "Customer debt · Invoices",
      120_000,
      0,
      "From the app's lists",
    ),
    line("2100", "Security Deposits held", 0, 90_000, "From the app's lists"),
    line("3000", "Owner's capital", 0, 80_000, "Opening balance"),
  ],
};

function fakeApi(
  sheet: OpeningSheet,
  extra: Partial<OpeningApi> = {},
): OpeningApi {
  return {
    read: vi.fn(() => Promise.resolve(sheet)),
    begin: vi.fn(() => Promise.resolve()),
    setLines: vi.fn(() => Promise.resolve()),
    setAssets: vi.fn(() => Promise.resolve()),
    post: vi.fn(() => Promise.resolve()),
    ...extra,
  };
}

function show(api: OpeningApi, canEdit = true, language: "en" | "km" = "en") {
  render(
    <OpeningBalances
      active
      api={api}
      canEdit={canEdit}
      language={language}
      propertyId="prop-1"
    />,
  );
}

describe("Opening balances", () => {
  it("TEST-FE-1213 lets the Owner start the books on 1 January of the first year", async () => {
    const read = vi
      .fn<OpeningApi["read"]>()
      .mockResolvedValueOnce(NONE)
      .mockResolvedValue(DRAFT);
    const api = fakeApi(NONE, { read });
    show(api);
    expect(
      await screen.findByRole("heading", { name: "Start the books" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/^First year/)).toHaveValue("2027");
    expect(
      screen.getByText(
        "The books start on 1 January 2027. Opening balances are as at 31 December 2026.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^First year/), {
      target: { value: "20x7" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start the books" }));
    expect(
      await screen.findByText("Type a year such as 2027."),
    ).toBeInTheDocument();
    expect(api.begin).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^First year/), {
      target: { value: "2027" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start the books" }));
    expect(
      await screen.findByText(
        "The books start on 01/01/2027. Type the opening balances next.",
      ),
    ).toBeInTheDocument();
    expect(api.begin).toHaveBeenCalledWith("prop-1", 2027);
    expect(
      await screen.findByRole("heading", {
        name: /Books start on 01\/01\/2027/,
      }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1214 shows typed and worked-out lines, says how far off they are and keeps Post closed", async () => {
    show(fakeApi(DRAFT));
    expect(await screen.findByText("Not posted yet")).toBeInTheDocument();
    expect(screen.getByText("Office cash")).toBeInTheDocument();
    expect(screen.getByText("Customer debt · Invoices")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Debits and credits differ by $800.00. Put the difference on an equity account such as 3000 Owner's capital.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Post opening balances" }),
    ).toBeDisabled();
  });

  it("TEST-FE-1215 types the lines once each, one side each, and saves them whole", async () => {
    const api = fakeApi(DRAFT);
    show(api);
    fireEvent.click(
      await screen.findByRole("button", { name: "Type the opening balances" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Debit")).toHaveValue("500.00");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add account" }),
    );
    const accounts = within(dialog).getAllByLabelText("Account");
    const debits = within(dialog).getAllByLabelText("Debit");
    const credits = within(dialog).getAllByLabelText("Credit");
    // The same account twice, and a line with both sides, are refused.
    fireEvent.change(at(accounts, 1), { target: { value: "1010" } });
    fireEvent.change(at(debits, 1), { target: { value: "5" } });
    fireEvent.change(at(credits, 1), { target: { value: "5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Each account goes in once."),
    ).toBeInTheDocument();
    fireEvent.change(at(accounts, 1), { target: { value: "3000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(
        "Type a debit or a credit, more than zero, not both.",
      ),
    ).toBeInTheDocument();
    fireEvent.change(at(debits, 1), { target: { value: "" } });
    fireEvent.change(at(credits, 1), { target: { value: "800" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Opening balances saved."),
    ).toBeInTheDocument();
    expect(api.setLines).toHaveBeenCalledWith("prop-1", [
      {
        account_code: "1010",
        debit_cents: 50_000,
        credit_cents: 0,
        memo: "Office cash",
      },
      {
        account_code: "3000",
        debit_cents: 0,
        credit_cents: 80_000,
        memo: null,
      },
    ]);
  });

  it("TEST-FE-1216 posts balanced opening balances after the Owner confirms", async () => {
    const read = vi
      .fn<OpeningApi["read"]>()
      .mockResolvedValueOnce(BALANCED)
      .mockResolvedValue(POSTED);
    const api = fakeApi(BALANCED, { read });
    show(api);
    expect(await screen.findByText("Balanced")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Post opening balances" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "This posts one entry dated 01/01/2027. After that the opening balances are locked",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Post opening balances" }),
    );
    expect(
      await screen.findByText("Opening balances posted."),
    ).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith("prop-1");
    expect(await screen.findByText("Locked")).toBeInTheDocument();
  });

  it("TEST-FE-1217 shows posted opening balances locked with their entry and who posted them", async () => {
    show(fakeApi(POSTED));
    expect(await screen.findByText("Locked")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Entry JE270001" }),
    ).toHaveAttribute("href", "#/journal/JE270001");
    expect(screen.getByText(/^Posted by Kompheak/)).toBeInTheDocument();
    expect(screen.getAllByText("$1,700.00")).toHaveLength(2);
    expect(
      screen.getByText(
        "Opening balances are locked once posted. A later fix goes in as an adjusting entry.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Type the opening balances" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-1290 says why Post is closed before anything is typed", async () => {
    show(fakeApi({ ...DRAFT, typed: [], worked_out: [] }));
    expect(
      await screen.findByText(
        "Enter the opening balances first. You can post when total debits equal total credits.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Post opening balances" }),
    ).toBeDisabled();
  });

  it("TEST-FE-1218 holds posting while records wait in Needs check and shows the Owner-only note to others", async () => {
    show(fakeApi({ ...BALANCED, needs_check: 3 }));
    expect(
      await screen.findByText(
        /3 records are in Unposted records\. Clear that list before you post\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Post opening balances" }),
    ).toBeDisabled();
    cleanup();
    show(fakeApi(NONE), false);
    expect(
      await screen.findByText(
        "Only the Owner starts the books and types the opening balances.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Start the books" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-1219 opens on its own tab, and the Chart's old address goes there (DL-346)", async () => {
    const chart: Chart = { as_of: "2027-01-31", accounts: [] };
    const ledger = {
      accounts: vi.fn(() => Promise.resolve(chart)),
    } as unknown as LedgerApi;
    // Ledger design 6 (DL-346): the Chart has no Opening balances button any more.
    render(
      <ChartPage
        active
        api={ledger}
        capabilities={new Set(["ledger.read"])}
        language="en"
        propertyId="prop-1"
      />,
    );
    expect(
      await screen.findByRole("region", { name: "All accounts" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Opening balances" }),
    ).not.toBeInTheDocument();
    cleanup();
    // The old address "#/chart/opening" is sent on to the Opening balances tab.
    window.location.hash = "#/chart/opening";
    render(
      <ChartPage
        active
        api={ledger}
        capabilities={new Set(["ledger.read"])}
        language="en"
        propertyId="prop-1"
      />,
    );
    await waitFor(() => {
      expect(window.location.hash).toBe("#/lopening");
    });
    cleanup();
    const opening = fakeApi(DRAFT);
    render(
      <OpeningTab
        active
        api={opening}
        capabilities={new Set(["ledger.read"])}
        language="en"
        propertyId="prop-1"
      />,
    );
    await waitFor(() => {
      expect(opening.read).toHaveBeenCalledWith("prop-1");
    });
    expect(
      await screen.findByText(
        "What the business had and owed on the day the books start.",
      ),
    ).toBeInTheDocument();
    // Without ledger.opening_balances the lines are shown but cannot be typed.
    expect(
      screen.queryByRole("button", { name: "Type the opening balances" }),
    ).not.toBeInTheDocument();
  });
});

describe("Opening balances: things owned before the start (DL-375)", () => {
  const ASSET_ACCOUNTS = [
    ...ACCOUNTS,
    {
      code: "1500",
      name_en: "Land",
      name_km: null,
      account_type: "ASSET",
      normal_side: "DEBIT",
    },
    {
      code: "1510",
      name_en: "Building",
      name_km: null,
      account_type: "ASSET",
      normal_side: "DEBIT",
    },
    {
      code: "1520",
      name_en: "Furniture and appliances in Units",
      name_km: null,
      account_type: "ASSET",
      normal_side: "DEBIT",
    },
    {
      code: "1590",
      name_en: "Accumulated depreciation",
      name_km: null,
      account_type: "ASSET",
      normal_side: "CREDIT",
    },
  ];
  const BUILDING: OpeningAsset = {
    item: "Main building",
    account_code: "1510",
    name_en: "Building",
    name_km: null,
    cost_cents: 12_000_000,
    bought_on: "2015-06-10",
    useful_life_years: 20,
    depreciation_before_cents: 6_900_000,
    asset_number: null,
  };

  it("TEST-FE-2703 the Owner types items: land has no years, and the list is sent whole", async () => {
    const api = fakeApi({ ...DRAFT, accounts: ASSET_ACCOUNTS });
    show(api);
    expect(
      await screen.findByRole("heading", {
        name: /Things you owned before the start/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("No items yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Type items" }));
    const dialog = await screen.findByRole("dialog");
    // 1590 is worked out from the items, never chosen.
    const account = within(dialog).getByLabelText("Account");
    expect(within(account).queryByRole("option", { name: /^1590/ })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Item"), {
      target: { value: "Main building" },
    });
    fireEvent.change(account, { target: { value: "1510" } });
    fireEvent.change(
      within(dialog).getByLabelText("Bought", { selector: "input" }),
      {
        target: { value: "10/06/2015" },
      },
    );
    fireEvent.change(within(dialog).getByLabelText("Cost"), {
      target: { value: "120000" },
    });
    fireEvent.change(within(dialog).getByLabelText("Useful life (years)"), {
      target: { value: "20" },
    });
    fireEvent.change(
      within(dialog).getByLabelText("Depreciation before the start"),
      { target: { value: "69000" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add item" }));
    const names = within(dialog).getAllByLabelText("Item");
    const accounts = within(dialog).getAllByLabelText("Account");
    fireEvent.change(at(names, 1), { target: { value: "Land" } });
    fireEvent.change(at(accounts, 1), { target: { value: "1500" } });
    expect(
      within(dialog).getAllByLabelText("Useful life (years)"),
    ).toHaveLength(1);
    fireEvent.change(
      at(within(dialog).getAllByLabelText("Bought", { selector: "input" }), 1),
      {
        target: { value: "01/01/2010" },
      },
    );
    fireEvent.change(at(within(dialog).getAllByLabelText("Cost"), 1), {
      target: { value: "300000" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Items saved.")).toBeInTheDocument();
    expect(api.setAssets).toHaveBeenCalledWith("prop-1", [
      {
        item: "Main building",
        account_code: "1510",
        cost_cents: 12_000_000,
        bought_on: "2015-06-10",
        useful_life_years: 20,
        depreciation_before_cents: 6_900_000,
      },
      {
        item: "Land",
        account_code: "1500",
        cost_cents: 30_000_000,
        bought_on: "2010-01-01",
        useful_life_years: null,
        depreciation_before_cents: 0,
      },
    ]);
  });

  it("TEST-FE-2704 refuses an item bought on the start day or without years", async () => {
    const api = fakeApi({
      ...DRAFT,
      accounts: ASSET_ACCOUNTS,
      assets: [BUILDING],
    });
    show(api);
    fireEvent.click(await screen.findByRole("button", { name: "Type items" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Cost")).toHaveValue("120000.00");
    fireEvent.change(
      within(dialog).getByLabelText("Bought", { selector: "input" }),
      {
        target: { value: "01/01/2027" },
      },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Type a day before 01/01/2027."),
    ).toBeInTheDocument();
    fireEvent.change(
      within(dialog).getByLabelText("Bought", { selector: "input" }),
      {
        target: { value: "10/06/2015" },
      },
    );
    fireEvent.change(within(dialog).getByLabelText("Useful life (years)"), {
      target: { value: "" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Years are 1 to 100."),
    ).toBeInTheDocument();
    expect(api.setAssets).not.toHaveBeenCalled();
  });

  it("TEST-FE-2705 with items, 1500 to 1590 are not typed; once posted each item links to its Fixed asset", async () => {
    const api = fakeApi({
      ...DRAFT,
      accounts: ASSET_ACCOUNTS,
      assets: [BUILDING],
    });
    show(api);
    expect(await screen.findByText("Main building")).toBeInTheDocument();
    expect(screen.getByText("$69,000.00")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Type the opening balances" }),
    );
    const dialog = await screen.findByRole("dialog");
    const account = at(within(dialog).getAllByLabelText("Account"), 0);
    expect(within(account).queryByRole("option", { name: /^1510/ })).toBeNull();
    expect(
      within(account).getByRole("option", { name: /^3000/ }),
    ).toBeInTheDocument();
    cleanup();
    show(
      fakeApi({
        ...POSTED,
        assets: [{ ...BUILDING, asset_number: "FA270001" }],
      }),
    );
    expect(
      await screen.findByRole("link", { name: "FA270001" }),
    ).toHaveAttribute("href", "#/fassets/FA270001");
  });

  it("TEST-FE-2869 keeps the saved message when the read after it fails, only for its own Property and until the next save", async () => {
    const READ_FAILED = "This list could not be loaded. Try again.";
    const LOADING = "Loading…";
    const problems: string[] = [];

    /** The green message (null: none), and under it the notice of the read (null: none). */
    const look = (
      moment: string,
      saved: string | null,
      notice: string | null,
    ) => {
      const messages = [...document.querySelectorAll(".ui-notice.ok p")];
      const waiting = [READ_FAILED, LOADING].flatMap((text) =>
        screen.queryAllByText(text),
      );
      const compare = (
        name: string,
        elements: readonly Element[],
        want: string,
      ) => {
        const found =
          elements.map((element) => element.textContent).join(" and ") ||
          "none";
        if (found !== want)
          problems.push(`${moment}: the ${name} is "${found}", want "${want}"`);
      };
      compare("saved message", messages, saved ?? "none");
      compare("notice of the read", waiting, notice ?? "none");
      for (const message of messages)
        for (const under of waiting)
          if (
            (message.compareDocumentPosition(under) &
              Node.DOCUMENT_POSITION_FOLLOWING) ===
            0
          )
            problems.push(
              `${moment}: the saved message is under "${under.textContent}", want it above`,
            );
    };

    /** Does `work` and waits until the answers it asked for are on the page. */
    const settle = async (work: () => void) => {
      work();
      await act(async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      });
    };
    const click = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name }));
    };
    /** Opens a dialog and presses its last button, with what is in it already. */
    const through = (name: string, last: string) => () => {
      click(name);
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: last }));
    };

    const saves: readonly {
      name: string;
      before: OpeningSheet;
      press: () => void;
      after: OpeningSheet;
      saved: string;
    }[] = [
      {
        name: "Start the books",
        before: NONE,
        press: () => {
          click("Start the books");
        },
        after: DRAFT,
        saved: "The books start on 01/01/2027. Type the opening balances next.",
      },
      {
        name: "Type the opening balances",
        before: DRAFT,
        press: through("Type the opening balances", "Save"),
        after: DRAFT,
        saved: "Opening balances saved.",
      },
      {
        name: "Type items",
        before: { ...DRAFT, accounts: ASSET_ACCOUNTS, assets: [BUILDING] },
        press: through("Type items", "Save"),
        after: { ...DRAFT, accounts: ASSET_ACCOUNTS, assets: [BUILDING] },
        saved: "Items saved.",
      },
      {
        name: "Post",
        before: BALANCED,
        press: through("Post opening balances", "Post opening balances"),
        after: POSTED,
        saved: "Opening balances posted.",
      },
    ];
    for (const { name, before, press, after, saved } of saves) {
      let sheet = before;
      let readFails = false;
      const api = fakeApi(before, {
        read: vi.fn(() =>
          readFails
            ? Promise.reject(new Error("no read"))
            : Promise.resolve(sheet),
        ),
      });
      const page = (propertyId: string) => (
        <OpeningBalances
          active
          api={api}
          canEdit
          language="en"
          propertyId={propertyId}
        />
      );
      cleanup();
      const { rerender } = render(page("prop-1"));
      await settle(() => undefined);
      readFails = true;
      await settle(press);
      look(`${name}, the read after it failed`, saved, READ_FAILED);

      click("Try again");
      look(`${name}, while Try again runs`, saved, LOADING);
      await settle(() => undefined);
      look(`${name}, after Try again failed too`, saved, READ_FAILED);

      readFails = false;
      sheet = after;
      await settle(() => {
        click("Try again");
      });
      look(`${name}, after Try again worked`, saved, null);

      // Another Property never shows the message of this one.
      readFails = true;
      await settle(() => {
        rerender(page("prop-2"));
      });
      look(
        `${name}, then a failed read of another Property`,
        null,
        READ_FAILED,
      );
      readFails = false;
      await settle(() => {
        click("Try again");
      });
      look(`${name}, then a read of another Property`, null, null);
    }

    // A second save that is not known, or refused, never stands under the message of the first one.
    const ready: OpeningSheet = {
      ...BALANCED,
      accounts: ASSET_ACCOUNTS,
      assets: [BUILDING],
    };
    const balances = {
      press: through("Type the opening balances", "Save"),
      saved: "Opening balances saved.",
    };
    const items = {
      press: through("Type items", "Save"),
      saved: "Items saved.",
    };
    const seconds = [
      { button: "Type the opening balances", last: "Save", first: balances },
      { button: "Type items", last: "Save", first: items },
      {
        button: "Post opening balances",
        last: "Post opening balances",
        first: balances,
      },
    ];
    const answers = [
      {
        how: "with no clear answer",
        answer: new LedgerError(),
        said: "it is not known if this was saved",
      },
      {
        how: "that is refused",
        answer: new LedgerError(422, "Made-up reason."),
        said: "This could not be completed: Made-up reason.",
      },
    ];
    for (const { button, last, first } of seconds)
      for (const { how, answer, said } of answers) {
        const name = `"${first.saved}", then "${button}" ${how}`;
        let saveFails = false;
        let readFails = false;
        const save = vi.fn(() =>
          saveFails ? Promise.reject(answer) : Promise.resolve(),
        );
        const api = fakeApi(ready, {
          read: vi.fn(() =>
            readFails
              ? Promise.reject(new Error("no read"))
              : Promise.resolve(ready),
          ),
          setLines: save,
          setAssets: save,
          post: save,
        });
        const page = (active: boolean) => (
          <OpeningBalances
            active={active}
            api={api}
            canEdit
            language="en"
            propertyId="prop-1"
          />
        );
        cleanup();
        const { rerender } = render(page(true));
        await settle(() => undefined);
        await settle(first.press);
        look(`${name}, after the first save`, first.saved, null);

        saveFails = true;
        click(button);
        const dialog = screen.getByRole("dialog");
        look(`${name}, the dialog is open`, null, null);
        await settle(() => {
          fireEvent.click(within(dialog).getByRole("button", { name: last }));
        });
        expect(save).toHaveBeenCalledTimes(2);
        expect(within(dialog).getByRole("alert")).toHaveTextContent(said);
        await settle(() => {
          fireEvent.click(
            within(dialog).getByRole("button", { name: "Cancel" }),
          );
        });
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        look(`${name}, after Cancel`, null, null);

        // The person leaves the page and comes back, and the read fails.
        readFails = true;
        rerender(page(false));
        await settle(() => {
          rerender(page(true));
        });
        look(`${name}, after the next read failed`, null, READ_FAILED);
        readFails = false;
        await settle(() => {
          click("Try again");
        });
        look(`${name}, after Try again worked`, null, null);
      }

    expect(problems, problems.join("\n")).toEqual([]);
  });
});
