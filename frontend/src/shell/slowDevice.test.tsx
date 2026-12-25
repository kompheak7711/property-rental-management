// T104: what a page does on a slow device, at the moment a change shows on the screen.
//
// React draws the page first and runs its `useEffect` work a little later. On a slow tablet a
// person, and on a busy machine a test, can act between the two. Here that happens every time:
// each `setTimeout(..., 0)` is followed by 5 ms of busy work, so the wait of a test (`findBy...`,
// `waitFor`) ends before the late work of React starts. The probe checks that this is so.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  JointApi,
  JointChanges,
  JointInspection,
  JointLine,
} from "../joint/jointClient";
import { JointInspectionForm } from "../joint/JointInspectionForm";
import type { BudgetApi, BudgetSheet } from "../ledger/budgetClient";
import { BudgetPage } from "../ledger/BudgetPage";

const BUSY_MS = 5;

beforeEach(() => {
  const realSetTimeout = globalThis.setTimeout;
  vi.stubGlobal(
    "setTimeout",
    (...args: Parameters<typeof globalThis.setTimeout>) => {
      const timer = realSetTimeout(...args);
      if (args[1] === 0) {
        const end = performance.now() + BUSY_MS;
        while (performance.now() < end);
      }
      return timer;
    },
  );
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

function Probe({
  answer,
  onEffect,
}: {
  answer: Promise<void>;
  onEffect: () => void;
}) {
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    void answer.then(() => {
      setAnswered(true);
    });
  }, [answer]);
  useEffect(() => {
    if (answered) onEffect();
  }, [answered, onEffect]);
  return <p>{answered ? "The probe is answered" : "The probe waits"}</p>;
}

/** Fails when the slow mode does not make effects late: then no test of this file measures. */
async function effectsAreLate() {
  let give: () => void = () => undefined;
  const answer = new Promise<void>((resolve) => {
    give = resolve;
  });
  const effect = vi.fn();
  render(<Probe answer={answer} onEffect={effect} />);
  give();
  await screen.findByText("The probe is answered");
  expect(
    effect.mock.calls.length,
    "The slow mode measures nothing: the effect of the probe had already run when its change showed on the screen",
  ).toBe(0);
  cleanup();
}

/** Lets everything that is still on its way arrive. */
async function settle() {
  for (let turn = 0; turn < 3; turn += 1)
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
}

const SHEET: BudgetSheet = {
  today: "2026-11-04",
  years: [{ fiscal_year: 2027, status: "OPEN" }],
  year: 2027,
  accounts: [
    {
      code: "6050",
      name_en: "Repairs",
      name_km: null,
      account_type: "EXPENSE",
    },
  ],
  budgets: [],
  earlier_lines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((month) => ({
    account_code: "6050",
    month_no: month,
    amount_cents: 20_000,
  })),
};

/** Budget 2027 with $300.00 typed for December. Every read after the first gets no answer. */
async function budgetTyped(send: BudgetApi["send"]) {
  const read = vi
    .fn<BudgetApi["read"]>()
    .mockResolvedValueOnce(SHEET)
    .mockReturnValue(new Promise(() => undefined));
  render(
    <BudgetPage
      active
      actorId="actor-1"
      api={{ read, send, decide: () => Promise.resolve() }}
      capabilities={new Set(["ledger.read", "ledger.budgets.prepare"])}
      language="en"
      propertyId="prop-1"
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: /^6050 ·/ }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("December"), {
    target: { value: "300" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Use these amounts" }));
  return { read, button: screen.getByRole("button", { name: /^Send to/ }) };
}

function reloadAsks(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function line(extra: Partial<JointLine>): JointLine {
  return {
    line_id: "l-1",
    ordinal: 1,
    line_kind: "PLACE",
    group_en: "Bedroom",
    group_km: null,
    item_name: null,
    item_name_km: null,
    item_type_name: null,
    item_type_name_km: null,
    quantity: null,
    result: null,
    note: null,
    tenant_caused: false,
    pet_caused: false,
    move_in_result: null,
    move_in_note: null,
    problem_report: null,
    finding_id: null,
    photos: [],
    move_in_photos: [],
    ...extra,
  };
}

const DRAFT: JointInspection = {
  inspection_id: "ji-1",
  inspection_number: "JI000001",
  kind: "MOVE_IN",
  status: "DRAFT",
  version: 1,
  inspection_date: "2026-11-16",
  lease_id: "lease-1",
  lease_number: "L000001",
  unit_id: "unit-1",
  unit_number: "U1",
  tenant_name: "Tenant One",
  move_in_id: null,
  move_in_number: null,
  replaces: null,
  replace_reason: null,
  replaced_by: null,
  keys: {
    door_keys: null,
    key_cards: null,
    mailbox_keys: null,
    other_keys: 1,
    other_keys_note: null,
  },
  move_in_keys: null,
  started_by: null,
  done_at: null,
  done_by: null,
  lines: [line({})],
  meters: [
    {
      utility_type: "ELECTRICITY",
      serial_number: "METER-1",
      measurement_unit_code: "KWH",
      reading: null,
      utilities_reading: null,
      move_in_reading: null,
      photo: null,
    },
  ],
  signatures: { tenant: null, staff: null },
  move_out_inspection_id: null,
};

/** Opens the form on `start`. A save waits until `answer` gives what the server then has. */
function openForm(start: JointInspection) {
  const saves: JointChanges[] = [];
  let answer: (saved: JointInspection) => void = () => undefined;
  const notUsed = () => Promise.reject(new Error("not used in this test"));
  const api: JointApi = {
    list: notUsed,
    get: () => Promise.resolve(start),
    start: notUsed,
    save: (_property, _seen, changes) => {
      saves.push(changes);
      return new Promise((resolve) => {
        answer = resolve;
      });
    },
    addFile: notUsed,
    removeFile: notUsed,
    fileUrl: () => "",
    pdfUrl: () => "",
    finish: notUsed,
  };
  render(
    <JointInspectionForm
      api={api}
      inspectionId={start.inspection_id}
      language="en"
      may={() => true}
      propertyId="prop-1"
    />,
  );
  return {
    saves,
    answer: (saved: JointInspection) => {
      answer(saved);
    },
  };
}

/** Types in the box and leaves it, which saves. */
function typeAndLeave(box: HTMLElement, value: string) {
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
}

describe("On a slow device (T104)", () => {
  it("TEST-FE-2960 (UX-45, T104) Budget: at the moment the page says that the budget is sent, a reload no longer asks", async () => {
    await effectsAreLate();
    const { button } = await budgetTyped(() => Promise.resolve());
    const before = reloadAsks();
    expect(
      before,
      `Budget, typed and not sent: reload asks = ${String(before)}, want true`,
    ).toBe(true);
    fireEvent.click(button);
    await screen.findByText("Budget 2027 sent to the Owner.");
    const asks = reloadAsks();
    expect(
      asks,
      `Budget, sent: reload asks = ${String(asks)}, want false`,
    ).toBe(false);
  });

  it("TEST-FE-2962 (T51, T104) Budget: at the moment the send button is on again after no clear answer, the page has asked the server what it has", async () => {
    await effectsAreLate();
    const { button, read } = await budgetTyped(() =>
      Promise.reject(new Error("no answer")),
    );
    const before = read.mock.calls.length;
    fireEvent.click(button);
    expect(button).toBeDisabled();
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    const reads = read.mock.calls.length - before;
    expect(
      reads,
      `Budget, no clear answer: reads after the send = ${String(reads)}, want 1`,
    ).toBe(1);
  });

  it("TEST-FE-2964 (DL-243, DL-340, T104) Joint Inspection: what a person types or presses at once, when a box or a room shows or is on again, stays and is saved", async () => {
    await effectsAreLate();
    const problems: string[] = [];
    type Found = string | number | null | undefined;
    const quoted = (value: Found) =>
      value === undefined ? "nothing" : `"${String(value)}"`;
    const check = (moment: string, found: Found, want: string) => {
      if (quoted(found) !== quoted(want))
        problems.push(
          `Joint Inspection, ${moment}: saved ${quoted(found)}, want "${want}"`,
        );
    };

    // The Note box shows for the first time with the page.
    const noteForm = openForm({
      ...DRAFT,
      lines: [line({ result: "BROKEN" })],
    });
    typeAndLeave(await screen.findByLabelText("Note"), "Window latch broken");
    await settle();
    check(
      "Note typed at once",
      noteForm.saves[0]?.lines?.[0]?.note,
      "Window latch broken",
    );
    cleanup();

    // The room buttons show for the first time with the page.
    openForm({
      ...DRAFT,
      lines: [
        line({}),
        line({ line_id: "l-2", ordinal: 2, group_en: "Kitchen" }),
      ],
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Kitchen 1 left" }),
    );
    await settle();
    const room = screen
      .getByRole("navigation", { name: "Rooms" })
      .querySelector('[aria-current="true"]')
      ?.getAttribute("aria-label");
    if (room !== "Kitchen 1 left")
      problems.push(
        `Joint Inspection, Room pressed at once: the room on the screen is ${quoted(room ?? undefined)}, want "Kitchen 1 left"`,
      );
    cleanup();

    // A box is off while its first value is saved. The second value is typed as soon as it is on.
    const boxes: readonly {
      name: string;
      label: string | RegExp;
      first: string;
      second: string;
      /** What the server has after the first save. */
      saved: Partial<JointInspection>;
      of: (changes: JointChanges | undefined) => Found;
    }[] = [
      {
        name: "Door keys",
        label: "Door keys",
        first: "1",
        second: "2",
        saved: { keys: { ...DRAFT.keys, door_keys: 1 } },
        of: (changes) => changes?.keys?.door_keys,
      },
      {
        name: "Meter reading",
        label: /^Meter reading/,
        first: "1200",
        second: "1250.5",
        saved: {
          meters: DRAFT.meters.map((meter) => ({ ...meter, reading: "1200" })),
        },
        of: (changes) => changes?.meters?.[0]?.reading,
      },
      {
        name: "What other keys",
        label: "What other keys",
        first: "Bicycle shed",
        second: "Bicycle shed and gate",
        saved: { keys: { ...DRAFT.keys, other_keys_note: "Bicycle shed" } },
        of: (changes) => changes?.keys?.other_keys_note,
      },
    ];
    for (const { name, label, first, second, saved, of } of boxes) {
      const { saves, answer } = openForm(DRAFT);
      fireEvent.click(
        await screen.findByRole("button", { name: "Next: Keys and meters" }),
      );
      const box = screen.getByLabelText(label);
      typeAndLeave(box, first);
      await waitFor(() => {
        expect(box).toBeDisabled();
      });
      check(`${name}, first value`, of(saves[0]), first);
      answer({ ...DRAFT, ...saved, version: 2 });
      await waitFor(() => {
        expect(box).toBeEnabled();
      });
      typeAndLeave(box, second);
      await settle();
      check(`${name}, second value typed at once`, of(saves[1]), second);
      cleanup();
    }

    expect(problems, problems.join("\n")).toEqual([]);
  });
});
