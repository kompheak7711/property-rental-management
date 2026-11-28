// Accountant AI step 5 (DL-283): the Month note under a month's Profit and loss.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LedgerError } from "./ledgerClient";
import { MonthNoteCard } from "./MonthNoteCard";
import type { MonthNote, MonthNoteApi, MonthNoteTry } from "./monthNoteClient";

afterEach(() => {
  cleanup();
});

const WORDS = [
  "October 2026 profit was $6,420, up $510 (9%) from September 2026.",
  "Biggest cost changes from September:\n- Electricity up $310.\n- Cleaning supplies down $90.",
  "At month end, cash and bank were $19,880.",
  "To watch:\n- The 3 old Invoices.",
].join("\n\n");

function tried(partial: Partial<MonthNoteTry>): MonthNoteTry {
  return {
    id: "n1",
    try_no: 1,
    status: "SHOWN",
    why: null,
    words: null,
    numbers_checked: null,
    wrong_number: null,
    asked_at: "2026-11-03T09:10:00Z",
    finished_at: "2026-11-03T09:12:00Z",
    asked_by_name: null,
    cost_micro_usd: 0,
    ...partial,
  };
}

function noted(
  note: MonthNoteTry | null,
  extra: Partial<MonthNote> = {},
): MonthNote {
  return {
    month: "2026-10-01",
    closed: true,
    closed_at: "2026-11-03T09:00:00Z",
    enabled: true,
    limit_used: false,
    note,
    ...extra,
  };
}

function fakeApi(...answers: MonthNote[]): MonthNoteApi & {
  read: ReturnType<typeof vi.fn>;
  again: ReturnType<typeof vi.fn>;
} {
  const read = vi.fn();
  for (const answer of answers) read.mockResolvedValueOnce(answer);
  read.mockResolvedValue(answers[answers.length - 1]);
  return { read, again: vi.fn().mockResolvedValue(undefined) };
}

function show(
  api: MonthNoteApi,
  canWriteAgain = true,
  language: "en" | "km" = "en",
) {
  return render(
    <MonthNoteCard
      api={api}
      canWriteAgain={canWriteAgain}
      language={language}
      month="2026-10-01"
      propertyId="prop-1"
    />,
  );
}

describe("Month note", () => {
  it("TEST-FE-2472 (DL-283, mock-up phase 4) a shown note lists its paragraphs and lists, marked AI with every number matched; a stopped note says which number did not match and the Owner may write it again once per tap", async () => {
    const shown = fakeApi(
      noted(
        tried({ words: WORDS, numbers_checked: 14, cost_micro_usd: 45_000 }),
      ),
    );
    show(shown);
    expect(
      await screen.findByText(/October 2026 profit was \$6,420/),
    ).toBeInTheDocument();
    expect(shown.read).toHaveBeenCalledWith("prop-1", "2026-10-01");
    expect(
      screen.getByText("Biggest cost changes from September:"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "Electricity up $310.",
      "Cleaning supplies down $90.",
      "The 3 old Invoices.",
    ]);
    expect(screen.getByText("AI")).toBeInTheDocument();
    expect(
      screen.getByText("All 14 numbers match the reports"),
    ).toBeInTheDocument();
    expect(screen.getByText("Cost $0.05")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
    cleanup();

    // A reader without the Owner's right sees no cost.
    show(
      fakeApi(noted(tried({ words: "No numbers.", numbers_checked: 1 }))),
      false,
    );
    expect(
      await screen.findByText("The 1 number matches the reports"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Cost/)).toBeNull();
    cleanup();

    const writing = noted(
      tried({ id: "n2", try_no: 2, status: "WAITING", finished_at: null }),
    );
    const api = fakeApi(
      noted(
        tried({
          status: "STOPPED",
          why: "NUMBER",
          wrong_number: "$1,510",
          numbers_checked: 6,
        }),
      ),
      writing,
    );
    api.again
      .mockRejectedValueOnce(new LedgerError(null))
      .mockResolvedValueOnce(undefined);
    show(api);
    expect(
      await screen.findByText(
        "No note for October 2026. One number in the AI's note did not match the reports (it wrote $1,510), so the note is not shown.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Write again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This was not saved. Try again.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Write again" }));
    expect(
      await screen.findByText(
        "The AI is writing the note for October 2026. It shows here when every number matches.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Writing again. The note shows here when every number matches.",
      ),
    ).toBeInTheDocument();
    // The retry after a failure is the same request, so the server makes one new try.
    const [first, second] = api.again.mock.calls as [string, string, string][];
    expect(first?.slice(0, 2)).toEqual(["prop-1", "2026-10-01"]);
    expect(second?.[2]).toBe(first?.[2]);
    expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read again" }));
    await waitFor(() => {
      expect(api.read).toHaveBeenCalledTimes(3);
    });
  });

  it("TEST-FE-2473 (DL-283) an open month waits for its close; a closed month says why no note shows (off, the limit, too long, failed, not written); a refused Write again shows why; it reads again after a failure and shows Khmer text", async () => {
    show(fakeApi(noted(null, { closed: false, closed_at: null })));
    expect(
      await screen.findByText("The note comes after October 2026 is closed."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
    cleanup();

    for (const [note, words] of [
      [
        tried({ status: "NO_AI", why: "OFF" }),
        "No note for October 2026: the Accountant AI was off.",
      ],
      [
        tried({ status: "NO_AI", why: "LIMIT" }),
        "No note for October 2026: the month's AI limit was reached.",
      ],
      [
        tried({ status: "STOPPED", why: "TOO_LONG" }),
        "No note for October 2026. The AI's note was longer than 200 words, so it is not shown.",
      ],
      [
        tried({ status: "FAILED", why: "API_ERROR" }),
        "The AI could not write the note for October 2026 this time.",
      ],
      [null, "No note for October 2026 yet."],
    ] as const) {
      show(fakeApi(noted(note)), false);
      expect(await screen.findByText(words)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Write again" })).toBeNull();
      cleanup();
    }

    const off = fakeApi(noted(tried({ status: "NO_AI", why: "OFF" })));
    off.again.mockRejectedValue(
      new LedgerError(
        422,
        "The Accountant AI is off. Turn it on in Settings first",
        "MONTH_NOTE_AI_OFF",
      ),
    );
    show(off);
    fireEvent.click(await screen.findByRole("button", { name: "Write again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The Accountant AI is off. Turn it on in Settings first.",
    );
    cleanup();

    const broken: MonthNoteApi & { read: ReturnType<typeof vi.fn> } = {
      read: vi
        .fn()
        .mockRejectedValueOnce(new LedgerError(503))
        .mockResolvedValue(
          noted(tried({ words: "Profit was $6,420.", numbers_checked: 1 })),
        ),
      again: vi.fn(),
    };
    show(broken, true, "km");
    expect(
      await screen.findByText("មិនអាចអានកំណត់ចំណាំប្រចាំខែបានទេ។"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "កំណត់ចំណាំប្រចាំខែ" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ព្យាយាមម្ដងទៀត" }));
    expect(await screen.findByText("Profit was $6,420.")).toBeInTheDocument();
    expect(screen.getByText("លេខ ១ ត្រូវនឹងរបាយការណ៍")).toBeInTheDocument();
  });
});
