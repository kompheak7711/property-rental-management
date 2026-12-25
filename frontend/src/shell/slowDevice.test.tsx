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

import {
  type JointApi,
  type JointChanges,
  JointError,
  type JointInspection,
  type JointLine,
} from "../joint/jointClient";
import { JointInspectionForm } from "../joint/JointInspectionForm";
import type { BudgetApi, BudgetSheet } from "../ledger/budgetClient";
import { BudgetPage } from "../ledger/BudgetPage";
import { confirmNotSent } from "./leaveGuard";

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
  vi.restoreAllMocks();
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

/** What the server has after it saved `changes`. A change clears both signatures. */
function savedWith(
  now: JointInspection,
  changes: JointChanges,
): JointInspection {
  return {
    ...now,
    version: now.version + 1,
    lines: now.lines.map((entry) => ({
      ...entry,
      ...changes.lines?.find(({ line_id }) => line_id === entry.line_id),
    })),
    keys: { ...now.keys, ...changes.keys },
    signatures: { tenant: null, staff: null },
  };
}

/** Opens the form on `start`. A save or a photo waits until `answer` or `refuse`. */
function openForm(start: JointInspection) {
  let now = start;
  const saves: JointChanges[] = [];
  /** The version each save was sent at. */
  const versions: number[] = [];
  let photos = 0;
  interface Waiting<T> {
    resolve: (value: T) => void;
    reject: (error: Error) => void;
  }
  const steps: (Waiting<JointInspection> & { changes: JointChanges })[] = [];
  const step = (changes: JointChanges) =>
    new Promise<JointInspection>((resolve, reject) => {
      steps.push({ changes, resolve, reject });
    });
  let reads: Waiting<JointInspection>[] | null = null;
  const notUsed = () => Promise.reject(new Error("not used in this test"));
  const api: JointApi = {
    list: notUsed,
    get: () => {
      const held = reads;
      return held === null
        ? Promise.resolve(now)
        : new Promise((resolve, reject) => {
            held.push({ resolve, reject });
          });
    },
    start: notUsed,
    save: (_property, seen, changes) => {
      saves.push(changes);
      versions.push(seen.version);
      return step(changes);
    },
    addFile: () => {
      photos += 1;
      return step({});
    },
    removeFile: notUsed,
    fileUrl: (_property, fileId) => `/files/${fileId}`,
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
    /** The oldest step that waits is saved. The server then has `saved`. */
    answer: (saved?: JointInspection) => {
      const oldest = steps.shift();
      if (oldest === undefined) return;
      now = saved ?? savedWith(now, oldest.changes);
      oldest.resolve(now);
    },
    /** The oldest step that waits is not saved, or gets no clear answer. */
    refuse: (error: JointError) => {
      steps.shift()?.reject(error);
    },
    /** Someone else changes the inspection on another device. */
    changeElsewhere: (change: Partial<JointInspection>) => {
      now = { ...now, ...change, version: now.version + 1 };
    },
    /** From now on a read waits, until `endReads`. */
    holdReads: () => {
      reads = [];
    },
    endReads: (how: "work" | "fail") => {
      const held = reads ?? [];
      reads = null;
      for (const { resolve, reject } of held)
        if (how === "work") resolve(now);
        else reject(new JointError());
    },
    photosSent: () => photos,
    /** Every save of lines that was sent, in order, each with the version it was sent at. */
    sent: () =>
      saves
        .map((changes, index) => {
          const lines = (changes.lines ?? []).map(({ line_id, ...change }) =>
            [line_id, ...Object.entries(change).flat().map(String)].join(" "),
          );
          return `version ${String(versions[index])}: ${lines.join(", ")}`;
        })
        .join("; "),
  };
}

/** Types in the box and leaves it, which saves. */
function typeAndLeave(box: HTMLElement, value: string) {
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
}

function item(name: string, extra: Partial<JointLine> = {}): JointLine {
  return line({
    line_id: name,
    line_kind: "ITEM",
    item_name: name,
    ...extra,
  });
}

/** Two rooms. The room itself and the Bed are Broken and have no Note yet. */
const ROOMS: JointInspection = {
  ...DRAFT,
  lines: [
    line({ line_id: "Room", result: "BROKEN" }),
    item("Lamp", { ordinal: 2 }),
    item("Bed", { ordinal: 3, result: "BROKEN" }),
    item("Chair", { ordinal: 4 }),
    item("Sink", { ordinal: 5, group_en: "Kitchen" }),
  ],
};

type Control = HTMLElement | null | undefined;

/** The line with this name on the page, with its buttons and boxes. */
function rowOf(name: string) {
  const row = screen.queryByRole("group", { name })?.closest("li");
  return row ? within(row) : null;
}
const markOf = (name: string, result: string): Control =>
  rowOf(name)?.queryByRole("button", { name: result });
const noteOf = (name: string): Control => rowOf(name)?.queryByLabelText("Note");
const pageButton = (name: string): Control =>
  screen.queryByRole("button", { name });
/** A button of the row of steps or of rooms. */
function buttonIn(row: "Steps" | "Rooms", name: RegExp): Control {
  const nav = screen.queryByRole("navigation", { name: row });
  return nav && within(nav).queryByRole("button", { name });
}

const plain = (element: Element) =>
  element.textContent.replace(/\s+/g, " ").trim();
const pageSays = (words: string) => plain(document.body).includes(words);
/** The lines of the list of changes that wait on the form. */
const listed = () =>
  screen
    .queryAllByRole("listitem")
    .map(plain)
    .filter((words) => words.includes("(saved now:"));

const SIGN_OUT_QUESTION =
  "Sign out now? Changes on this Joint Inspection are not saved yet and will be lost.";

/** The questions Sign out asks now, word for word. */
function signOutAsks(): string[] {
  const ask = vi.fn<(question?: string) => boolean>(() => true);
  vi.stubGlobal("confirm", ask);
  confirmNotSent();
  return ask.mock.calls.map(([question]) => String(question));
}

/** Collects what is wrong, so that one wrong part does not hide the next one. A control that is off
 * or not there is a lost press or lost text, as in a real browser: it is reported, not used. */
function collect() {
  const problems: string[] = [];
  const say = (moment: string, words: string) => {
    problems.push(`Joint Inspection, ${moment}: ${words}`);
  };
  const isOn = (
    moment: string,
    what: string,
    control: Control,
  ): control is HTMLElement => {
    if (!control) say(moment, `${what} is not on the page`);
    else if (control.matches(':disabled, [aria-disabled="true"], [readonly]'))
      say(moment, `${what} is off, want on`);
    else return true;
    return false;
  };
  const equal = (moment: string, what: string, found: string, want: string) => {
    if (found !== want) say(moment, `${what} "${found}", want "${want}"`);
  };
  return {
    problems,
    say,
    isOn,
    equal,
    isOff: (moment: string, what: string, control: Control) => {
      if (!control) say(moment, `${what} is not on the page`);
      else if (!control.matches(":disabled"))
        say(moment, `${what} is on, want off`);
    },
    press: (moment: string, what: string, control: Control): boolean => {
      if (!isOn(moment, `the button ${what}`, control)) return false;
      fireEvent.click(control);
      return true;
    },
    /** Types and, unless `stay`, leaves the box. */
    type: (
      moment: string,
      what: string,
      box: Control,
      value: string,
      stay?: "stay",
    ) => {
      if (!isOn(moment, `the box ${what}`, box)) return;
      if (stay === undefined) typeAndLeave(box, value);
      else fireEvent.change(box, { target: { value } });
    },
    holds: (moment: string, box: Control, want: string) => {
      if (box instanceof HTMLInputElement)
        equal(moment, "the box holds", box.value, want);
      else say(moment, `the box is not on the page, want "${want}" in it`);
    },
    says: (moment: string, words: string) => {
      if (!pageSays(words)) say(moment, `the page does not say "${words}"`);
    },
    saysNot: (moment: string, words: string) => {
      if (pageSays(words)) say(moment, `the page says "${words}"`);
    },
    /** Reload and Sign out ask while a change is not saved, and only then. */
    asks: (moment: string, want: boolean) => {
      equal(moment, "reload asks =", String(reloadAsks()), String(want));
      equal(
        moment,
        "Sign out asks",
        signOutAsks().join(" + "),
        want ? SIGN_OUT_QUESTION : "",
      );
    },
    /** Goes on at the moment "Saving…" is gone. */
    savingEnds: async (moment: string) => {
      try {
        await waitFor(() => {
          expect(screen.queryByText("Saving…")).toBeNull();
        });
      } catch {
        say(moment, 'the page still says "Saving…"');
      }
    },
  };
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

  it("TEST-FE-2964 (DL-243, DL-340, T104, T123) Joint Inspection: what a person types or presses at once, when a box or a room shows or a save has ended, stays and is saved, and a box stays on while its value is saved", async () => {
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

    // A box stays on while its first value is saved (T123). The second value is typed as soon as
    // "Saving…" is gone.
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
      await screen.findByText("Saving…");
      if (box.matches(":disabled"))
        problems.push(
          `Joint Inspection, while the first value of ${name} is saved: the box is off, want on`,
        );
      check(`${name}, first value`, of(saves[0]), first);
      answer({ ...DRAFT, ...saved, version: 2 });
      await waitFor(() => {
        expect(screen.queryByText("Saving…")).toBeNull();
      });
      typeAndLeave(box, second);
      await settle();
      check(`${name}, second value typed at once`, of(saves[1]), second);
      cleanup();
    }

    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("TEST-FE-2966 (UX-45, DL-243, T123) Joint Inspection: while a change is being saved, what a person presses, types or opens next is kept, shows at once and is sent in its turn", async () => {
    await effectsAreLate();
    const report = collect();

    // One note is being saved, and the person goes on.
    let moment = "while a note is saved";
    let form = openForm(ROOMS);
    await screen.findByRole("group", { name: "Lamp" });
    report.asks("before any change", false);
    report.type(moment, "Note", noteOf("The room itself"), "Window latch");
    await settle();
    if (report.press(moment, "Good of Lamp", markOf("Lamp", "Good")))
      report.equal(
        moment,
        "the button Good of Lamp, pressed, shows as pressed =",
        String(markOf("Lamp", "Good")?.getAttribute("aria-pressed")),
        "true",
      );
    report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
    report.type(
      moment,
      "Note, used again,",
      noteOf("The room itself"),
      "Window latch broken",
    );
    report.press(moment, "Broken of Chair", markOf("Chair", "Broken"));
    report.press(
      moment,
      "Good of Chair, after Broken,",
      markOf("Chair", "Good"),
    );
    report.press(moment, "Kitchen", buttonIn("Rooms", /^Kitchen/));
    report.press(
      moment,
      "Good of Sink in the next room",
      markOf("Sink", "Good"),
    );
    await settle();
    report.equal(
      moment,
      "sent before the first answer:",
      form.sent(),
      "version 1: Room note Window latch",
    );
    report.says(moment, "Saving…");
    report.asks(moment, true);
    for (let saved = 0; saved < 6; saved += 1) {
      form.answer();
      await settle();
    }
    form.answer();
    moment = "at the moment all is saved";
    await report.savingEnds(moment);
    report.asks(moment, false);
    report.equal(
      moment,
      "sent",
      form.sent(),
      [
        "version 1: Room note Window latch",
        "version 2: Lamp result GOOD",
        "version 3: Bed note Leg loose",
        "version 4: Room note Window latch broken",
        "version 5: Chair result BROKEN",
        "version 6: Chair result GOOD",
        "version 7: Sink result GOOD",
      ].join("; "),
    );
    cleanup();

    // Text that is still being typed when the answer comes.
    moment = "text typed before the answer came";
    form = openForm(ROOMS);
    await screen.findByRole("group", { name: "Lamp" });
    report.type(moment, "Note", noteOf("The room itself"), "Window latch");
    await settle();
    report.type(
      moment,
      "Note, used again,",
      noteOf("The room itself"),
      "Window latch broken",
      "stay",
    );
    report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose", "stay");
    form.answer();
    await settle();
    report.holds(moment, noteOf("The room itself"), "Window latch broken");
    report.holds(moment, noteOf("Bed"), "Leg loose");
    for (const box of [noteOf("The room itself"), noteOf("Bed")])
      if (box) fireEvent.blur(box);
    await settle();
    form.answer();
    await settle();
    report.equal(
      moment,
      "sent",
      form.sent(),
      "version 1: Room note Window latch; version 2: Room note Window latch broken; version 3: Bed note Leg loose",
    );
    cleanup();

    // The next room is opened while the note is being saved, and the save does not go through.
    for (const [how, error] of [
      ["refused", new JointError(412)],
      ["with no clear answer", new JointError(503)],
    ] as const) {
      moment = `note ${how} after the next room was opened`;
      form = openForm(ROOMS);
      await screen.findByRole("group", { name: "Lamp" });
      report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
      report.press(moment, "Kitchen", buttonIn("Rooms", /^Kitchen/));
      await settle();
      form.refuse(error);
      await settle();
      report.press(moment, "Bedroom", buttonIn("Rooms", /^Bedroom/));
      report.holds(moment, noteOf("Bed"), "Leg loose");
      cleanup();
    }

    expect(report.problems.join("\n")).toBe("");
  });

  it("TEST-FE-2968 (UX-45, DL-243, T123) Joint Inspection: after a save that does not go through, nothing more is sent by itself, the changes stay and are listed, the page says what is known, and signing waits for them", async () => {
    await effectsAreLate();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const report = collect();
    const SAVE = "Save these changes";
    const LEAVE_OUT = "Do not save these changes";
    const LIST = "These changes wait on this form:";
    const CHANGED = "Someone changed this inspection meanwhile.";
    const READING = "It is being read again.";
    const READ = "It was read again.";
    const NOT_READ = "It could not be read again.";
    const NOT_KNOWN =
      "The app did not get a clear answer, so it is not known if this was saved in the inspection.";
    const NOT_SAVED = "This was not saved";
    const BED = "Bedroom · Bed, Note: Leg loose (saved now: —)";
    const lampListed = () =>
      listed().some((words) =>
        /^Bedroom · Lamp\b.*Good.*\(saved now: .*\)$/.test(words),
      );
    const open = async (start: JointInspection) => {
      const form = openForm(start);
      await screen.findByRole("group", { name: "Lamp" });
      return form;
    };
    /** Good of Lamp, and with no wait a Note of Bed: two changes, one after the other. */
    const twoChanges = async (moment: string) => {
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
      await settle();
    };

    // The read after the refusal still runs, and brings another text for a box that is typed in.
    let moment = "changed by someone else";
    let form = await open(ROOMS);
    report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
    await settle();
    form.changeElsewhere({
      lines: ROOMS.lines.map((entry) =>
        entry.line_id === "Room" ? { ...entry, note: "their text" } : entry,
      ),
    });
    form.holdReads();
    form.refuse(new JointError(412));
    await settle();
    report.says(moment, CHANGED);
    report.says(moment, READING);
    if (pageSays("It was read again"))
      report.say(
        moment,
        'the page says "It was read again" while the read still runs',
      );
    moment = "text typed during the read";
    report.type(moment, "Note", noteOf("The room itself"), "my text", "stay");
    form.endReads("work");
    await settle();
    report.holds(moment, noteOf("The room itself"), "my text");
    report.says(moment, READ);
    report.saysNot(moment, READING);
    const typed = noteOf("The room itself");
    if (typed) fireEvent.blur(typed);
    await settle();
    report.equal(
      moment,
      "the list of changes that wait has my text =",
      String(
        listed().includes(
          "Bedroom · The room itself, Note: my text (saved now: their text)",
        ),
      ),
      "true",
    );
    report.equal(moment, "sent", form.sent(), "version 1: Lamp result GOOD");
    cleanup();

    // The read after the refusal fails, and "Try again" works.
    moment = "changed by someone else, and the read fails";
    form = await open(ROOMS);
    report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
    await settle();
    form.changeElsewhere({});
    form.holdReads();
    form.refuse(new JointError(412));
    await settle();
    form.endReads("fail");
    await settle();
    report.says(moment, NOT_READ);
    report.saysNot(moment, READ);
    report.saysNot(moment, READING);
    report.equal(
      moment,
      "Good of Lamp shows as pressed =",
      String(markOf("Lamp", "Good")?.getAttribute("aria-pressed")),
      "true",
    );
    if (report.press(moment, "Try again", pageButton("Try again"))) {
      await settle();
      report.says(`${moment}, after Try again`, READ);
      report.saysNot(`${moment}, after Try again`, NOT_READ);
    }
    cleanup();

    // Two changes wait. Both ways out of the list. The list itself is measured the first time.
    for (const way of [SAVE, LEAVE_OUT]) {
      moment = `two changes, the first refused (before "${way}")`;
      form = await open(ROOMS);
      await twoChanges(moment);
      form.changeElsewhere({});
      form.refuse(new JointError(412));
      await settle();
      if (way === SAVE) {
        report.equal(
          moment,
          "sent",
          form.sent(),
          "version 1: Lamp result GOOD",
        );
        report.says(moment, LIST);
        report.equal(
          moment,
          "the list has Good of Lamp, then the Note of Bed =",
          String(lampListed() && listed().length === 2 && listed()[1] === BED),
          "true",
        );
        report.isOn(moment, `the button ${SAVE}`, pageButton(SAVE));
        report.isOn(moment, `the button ${LEAVE_OUT}`, pageButton(LEAVE_OUT));
        report.holds(moment, noteOf("Bed"), "Leg loose");
        report.asks(moment, true);
      }
      // A press while the list shows joins it, and is not sent by itself.
      report.press(moment, "Good of Chair", markOf("Chair", "Good"));
      await settle();
      report.equal(
        moment,
        "lines in the list after one more press =",
        String(listed().length),
        "3",
      );
      const sentBefore = form.saves.length;
      moment = `after "${way}"`;
      if (!report.press(moment, way, pageButton(way))) {
        cleanup();
        continue;
      }
      await settle();
      if (way === SAVE) {
        for (let saved = 0; saved < 3; saved += 1) {
          form.answer();
          await settle();
        }
        report.equal(
          moment,
          "sent",
          form.sent(),
          "version 1: Lamp result GOOD; version 2: Lamp result GOOD; version 3: Bed note Leg loose; version 4: Chair result GOOD",
        );
      } else
        report.equal(
          moment,
          "saves sent =",
          String(form.saves.length - sentBefore),
          "0",
        );
      const kept = way === SAVE;
      report.saysNot(moment, LIST);
      report.equal(
        moment,
        "Good of Lamp shows as pressed =",
        String(markOf("Lamp", "Good")?.getAttribute("aria-pressed")),
        String(kept),
      );
      report.holds(moment, noteOf("Bed"), kept ? "Leg loose" : "");
      report.asks(moment, false);
      cleanup();
    }

    // No answer at all, and an answer that does not say if it was saved.
    for (const status of [null, 503]) {
      moment = `a mark with ${status === null ? "no answer" : "a 503"}`;
      form = await open(ROOMS);
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      form.refuse(new JointError(status));
      await settle();
      report.says(moment, NOT_KNOWN);
      report.saysNot(moment, NOT_SAVED);
      report.says(moment, READ);
      report.equal(
        moment,
        "the list has Good of Lamp =",
        String(lampListed()),
        "true",
      );
      cleanup();
    }

    // A photo that may be saved is not sent a second time. The note after it waits for a press.
    moment = "a photo with no clear answer";
    form = await open(ROOMS);
    const photo = rowOf("The room itself")?.queryByLabelText("Add photo");
    if (report.isOn(moment, "the button Add photo", photo))
      fireEvent.change(photo, {
        target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
      });
    report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
    await settle();
    form.refuse(new JointError(503));
    await settle();
    report.says(moment, NOT_KNOWN);
    report.saysNot(moment, NOT_SAVED);
    report.equal(moment, "sent by itself after it", form.sent(), "");
    if (report.press(moment, SAVE, pageButton(SAVE))) {
      await settle();
      report.equal(
        moment,
        `sent after "${SAVE}"`,
        form.sent(),
        "version 1: Bed note Leg loose",
      );
    }
    report.equal(
      moment,
      "times the photo was sent =",
      String(form.photosSent()),
      "1",
    );
    cleanup();

    // The server refuses the second of three changes because its value does not fit.
    moment = "the second of three changes does not fit";
    form = await open(ROOMS);
    report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
    report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
    report.press(moment, "Good of Chair", markOf("Chair", "Good"));
    await settle();
    form.answer();
    await settle();
    form.refuse(new JointError(422, "The reason of the server."));
    await settle();
    form.answer();
    await settle();
    report.says(moment, "Not saved: Bedroom · Bed, Note: Leg loose.");
    report.says(moment, "The reason of the server.");
    report.saysNot(moment, LIST);
    report.equal(
      moment,
      "sent",
      form.sent(),
      "version 1: Lamp result GOOD; version 2: Bed note Leg loose; version 2: Chair result GOOD",
    );
    cleanup();

    // Save signature and Finish are off while any change waits, not only while a save runs.
    const signed = { file_id: "f-1", signed_at: "2026-11-16T03:10:00Z" };
    for (const [button, signatures] of [
      ["Save signature", { tenant: null, staff: null }],
      ["Finish", { tenant: signed, staff: { ...signed, name: "Staff One" } }],
    ] as const) {
      const what = `the button ${button}`;
      form = await open({
        ...DRAFT,
        lines: [item("Lamp", { result: "GOOD" })],
        meters: [],
        keys: {
          door_keys: 1,
          key_cards: 1,
          mailbox_keys: 1,
          other_keys: 0,
          other_keys_note: null,
        },
        signatures,
      });
      moment = "ready to sign, nothing waits";
      report.press(moment, "Sign", buttonIn("Steps", /Sign$/));
      report.isOn(moment, what, pageButton(button));
      report.press(moment, "Rooms and items", buttonIn("Steps", /Rooms/));
      moment = "ready to sign, a mark is being saved";
      report.press(moment, "Broken of Lamp", markOf("Lamp", "Broken"));
      report.press(moment, "Sign", buttonIn("Steps", /Sign$/));
      await settle();
      report.isOff(moment, what, pageButton(button));
      form.refuse(new JointError(503));
      await settle();
      moment = "ready to sign, a mark still waits after its save stopped";
      report.isOff(moment, what, pageButton(button));
      moment = "ready to sign, the mark is left out";
      if (report.press(moment, LEAVE_OUT, pageButton(LEAVE_OUT))) {
        await settle();
        report.isOn(moment, what, pageButton(button));
      }
      cleanup();
    }

    expect(report.problems.join("\n")).toBe("");
  });
});
