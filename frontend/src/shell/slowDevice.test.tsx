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
import { type ReactNode, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InvoicesData } from "../invoices/invoicesData";
import {
  type JointApi,
  type JointChanges,
  JointError,
  type JointInspection,
  type JointLine,
} from "../joint/jointClient";
import { JointInspectionForm } from "../joint/JointInspectionForm";
import type { LeaseApi } from "../leaseClient";
import { useEnforcementDraft } from "../leases/leaseEnforcementUi";
import { LeaseForm, type LeaseFormMode } from "../leases/LeaseForm";
import type { BudgetApi, BudgetSheet } from "../ledger/budgetClient";
import { BudgetPage } from "../ledger/BudgetPage";
import type { PaymentsApi, ReceiveResult } from "../payments/paymentsClient";
import { ReceivePayment } from "../payments/ReceivePayment";
import type { UnitResource } from "../unitClient";
import { BackLink, goBack } from "./backNav";
import { DateInput, isDay } from "./DateInput";
import { confirmNotSent, useLeaveGuard } from "./leaveGuard";
import { namedRefusal } from "./namedRefusal";
import { hashForPage } from "./navigation";
import { PHONE } from "./screenWidths";
import { TopSearch } from "./TopSearch";
import { Dialog } from "./ui";
import { openPageInAddress, useHashDetail } from "./useHashPage";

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

const NOT_SIGNED: JointInspection["signatures"] = { tenant: null, staff: null };

/** What the server has after it saved `changes` (`app.joint_inspection_save`). A line that is Good
 * or not marked has no ticks, and a line without "Tenant caused" has no "Caused by a pet". When
 * something is different, or keys were sent, the version goes up by 1 and both signatures go. */
function savedWith(
  now: JointInspection,
  changes: JointChanges,
): JointInspection {
  const lines = now.lines.map((entry): JointLine => {
    const change = changes.lines?.find(
      ({ line_id }) => line_id === entry.line_id,
    );
    if (change === undefined) return entry;
    const next = { ...entry, ...change };
    const tenant =
      next.tenant_caused && next.result !== null && next.result !== "GOOD";
    return {
      ...next,
      note: next.note === "" ? null : next.note,
      tenant_caused: tenant,
      pet_caused: tenant && next.pet_caused,
    };
  });
  if (
    changes.keys === undefined &&
    changes.meters === undefined &&
    JSON.stringify(lines) === JSON.stringify(now.lines)
  )
    return now;
  return {
    ...now,
    version: now.version + 1,
    lines,
    keys: { ...now.keys, ...changes.keys },
    meters: now.meters.map((meter) => ({
      ...meter,
      ...changes.meters?.find(
        ({ utility_type }) => utility_type === meter.utility_type,
      ),
    })),
    signatures: NOT_SIGNED,
  };
}

/** What the server has after it took a photo of this line or took a photo off. Both clear the
 * signatures, and neither changes the version nor looks at it (`app.joint_inspection_add_file`,
 * `app.joint_inspection_remove_file`). */
function withPhotos(
  now: JointInspection,
  photosOf: (line: JointLine) => JointLine["photos"],
): JointInspection {
  return {
    ...now,
    lines: now.lines.map((entry) => ({ ...entry, photos: photosOf(entry) })),
    signatures: NOT_SIGNED,
  };
}

/** Opens the form on `start`. A save or any other step waits until `answer`, `refuse` or
 * `loseAnswer`. `around` draws the app around the form. */
function openForm(
  start: JointInspection,
  around: (form: ReactNode) => ReactNode = (form) => form,
) {
  let now = start;
  const saves: JointChanges[] = [];
  /** The version each save was sent at. */
  const versions: number[] = [];
  /** Every other step that was sent: the role of a file, "removal" or "Finish". */
  const others: string[] = [];
  interface Waiting<T> {
    resolve: (value: T) => void;
    reject: (error: Error) => void;
  }
  type Apply = (inspection: JointInspection) => JointInspection;
  const steps: (Waiting<JointInspection> & { apply: Apply })[] = [];
  /** `apply`: what the server has after this step. */
  const step = (apply: Apply) =>
    new Promise<JointInspection>((resolve, reject) => {
      steps.push({ apply, resolve, reject });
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
      return step((had) => savedWith(had, changes));
    },
    // A photo of a meter and a signature take the place of the one before. A photo clears both
    // signatures, and a new signature of the tenant clears the one of the staff member
    // (`app.joint_inspection_add_file`).
    addFile: (_property, _seen, role, _file, lineId) => {
      others.push(role);
      const file_id = `new-${String(others.length)}`;
      const added = { file_id, media_type: "image/jpeg" };
      const signed = { file_id, signed_at: "2026-11-16T03:20:00Z" };
      return step((had) => {
        if (role === "TENANT_SIGNATURE")
          return { ...had, signatures: { tenant: signed, staff: null } };
        if (role === "STAFF_SIGNATURE")
          return {
            ...had,
            signatures: {
              ...had.signatures,
              staff: { ...signed, name: "Staff One" },
            },
          };
        const taken = withPhotos(had, ({ line_id, photos }) =>
          line_id === lineId ? [...photos, added] : photos,
        );
        return {
          ...taken,
          meters: taken.meters.map((meter) =>
            meter.utility_type === role ? { ...meter, photo: added } : meter,
          ),
        };
      });
    },
    removeFile: async (_property, fileId) => {
      others.push("removal");
      await step((had) =>
        withPhotos(had, ({ photos }) =>
          photos.filter(({ file_id }) => file_id !== fileId),
        ),
      );
    },
    fileUrl: (_property, fileId) => `/files/${fileId}`,
    pdfUrl: () => "",
    finish: async () => {
      others.push("Finish");
      const inspection = await step((had) => ({
        ...had,
        status: "DONE",
        version: had.version + 1,
      }));
      const { inspection_number } = inspection;
      return {
        inspection,
        finished: { inspection_number, reports: [], damage_findings: 0 },
      };
    },
  };
  render(
    around(
      <JointInspectionForm
        api={api}
        inspectionId={start.inspection_id}
        language="en"
        may={() => true}
        propertyId="prop-1"
      />,
    ),
  );
  return {
    saves,
    /** The oldest step that waits is saved. The server then has `saved`. */
    answer: (saved?: JointInspection) => {
      const oldest = steps.shift();
      if (oldest === undefined) return;
      now = saved ?? oldest.apply(now);
      oldest.resolve(now);
    },
    /** The oldest step that waits is saved, but its answer does not come. */
    loseAnswer: () => {
      const oldest = steps.shift();
      if (oldest === undefined) return;
      now = oldest.apply(now);
      oldest.reject(new JointError());
    },
    /** The oldest step that waits gets a 503 now. The server does it only when the function that
     * this gives is called: a read before that does not have it. */
    loseUntilLater: () => {
      const oldest = steps.shift();
      oldest?.reject(new JointError(503));
      return () => {
        if (oldest !== undefined) now = oldest.apply(now);
      };
    },
    /** The oldest step that waits is not saved, or gets no clear answer. */
    refuse: (error: JointError) => {
      steps.shift()?.reject(error);
    },
    /** Someone else changes the inspection on another device. */
    changeElsewhere: (change: Partial<JointInspection>) => {
      now = { ...now, ...change, version: now.version + 1 };
    },
    /** Someone else adds a photo or takes one off: both signatures go, and the version stays. */
    changePhotosElsewhere: (
      photosOf: (line: JointLine) => JointLine["photos"],
    ) => {
      now = withPhotos(now, photosOf);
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
    photosSent: () => others.filter((what) => what === "PHOTO").length,
    /** Every step that is not a save, in the order it was sent. */
    othersSent: () => others.join(", "),
    /** Every save that was sent, in order, each with the version it was sent at. */
    sent: () =>
      saves
        .map(({ lines = [], keys, meters = [] }, index) => {
          const words = (name: string, change: object) =>
            [name, ...Object.entries(change).flat().map(String)].join(" ");
          const parts = [
            ...lines.map(({ line_id, ...change }) => words(line_id, change)),
            ...(keys === undefined ? [] : [words("keys", keys)]),
            ...meters.map(({ utility_type, ...change }) =>
              words(utility_type, change),
            ),
          ];
          return `version ${String(versions[index])}: ${parts.join(", ")}`;
        })
        .join("; "),
  };
}

/** Types in the box and leaves it, which saves. */
function typeAndLeave(box: HTMLElement, value: string) {
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
}

/** Chooses a picture in the box of "Add photo". */
function choosePhoto(box: HTMLElement) {
  fireEvent.change(box, {
    target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
  });
}

/** A press on `button` straight from `box`, in the order of a browser: the box is left after the
 * press starts and before the click. */
function pressFrom(box: HTMLElement, button: HTMLElement) {
  fireEvent.pointerDown(button);
  fireEvent.mouseDown(button);
  fireEvent.blur(box);
  fireEvent.pointerUp(button);
  fireEvent.mouseUp(button);
  fireEvent.click(button);
}

/** A click by a person. After each listener the browser lets waiting work run, so React draws what
 * its first listener changed before its next one runs. A click from a script does not do that, so it
 * is done here, on the control itself: between the two listeners of React. */
function clickByHand(control: HTMLElement) {
  const draw = () => {
    flushSync(() => undefined);
  };
  control.addEventListener("click", draw, { capture: true });
  fireEvent.click(control);
  control.removeEventListener("click", draw, { capture: true });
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

/** The same rooms at move-out. All was Good at move-in, and the Bed has both ticks. */
const MOVE_OUT: JointInspection = {
  ...ROOMS,
  kind: "MOVE_OUT",
  move_in_id: "ji-0",
  move_in_number: "JI000000",
  lines: ROOMS.lines.map((entry): JointLine => {
    const bed = entry.line_id === "Bed";
    return {
      ...entry,
      move_in_result: "GOOD",
      note: bed ? "Leg loose" : null,
      tenant_caused: bed,
      pet_caused: bed,
    };
  }),
};

const SIGNED: JointInspection["signatures"] = {
  tenant: { file_id: "f-1", signed_at: "2026-11-16T03:10:00Z" },
  staff: {
    file_id: "f-2",
    signed_at: "2026-11-16T03:12:00Z",
    name: "Staff One",
  },
};

/** Ready to sign. The Bed is Broken and has a Note and one photo. */
const READY: JointInspection = {
  ...DRAFT,
  lines: [
    item("Lamp", { result: "GOOD" }),
    item("Bed", {
      ordinal: 2,
      result: "BROKEN",
      note: "Leg loose",
      photos: [{ file_id: "f-9", media_type: "image/jpeg" }],
    }),
  ],
  meters: [],
  keys: {
    door_keys: 1,
    key_cards: 1,
    mailbox_keys: 1,
    other_keys: 0,
    other_keys_note: null,
  },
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
const photoBoxOf = (name: string): Control =>
  rowOf(name)?.queryByLabelText("Add photo");
const TICKS = ["Tenant caused", "Caused by a pet"] as const;
const tickOf = (name: string, tick: (typeof TICKS)[number]): Control =>
  rowOf(name)?.queryByLabelText(tick);
/** Both ticks of a line, as the form shows them. */
const ticksOf = (name: string): string =>
  TICKS.map((tick) => {
    const box = tickOf(name, tick);
    if (!(box instanceof HTMLInputElement)) return `${tick} not there`;
    return `${tick} ${box.checked ? "on" : "off"}`;
  }).join(", ");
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
  "Sign out now? Some changes on this Joint Inspection may not be saved. What is not saved will be lost.";
/** The question of Back, a link and "Back to ...". */
const LEAVE_QUESTION =
  "Leave this page? Some changes on this Joint Inspection may not be saved. What is not saved will be lost.";

/** What the form says when a step got no clear answer, also when it does not name the step. */
const NOT_KNOWN_START = "it is not known if this was saved in the inspection";
/** The whole sentence is this and one of two ends: a dot, or the name of the step. */
const NO_CLEAR_ANSWER = `The app did not get a clear answer, so ${NOT_KNOWN_START}`;
const TENANT_SIGNATURE_NAME = "The tenant's signature";
/** Above the list of changes, when the inspection is finished meanwhile. */
const NOT_IN_IT = "This inspection is finished. These changes are not in it:";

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
    /** One press by a person, while the cursor may be in a box.
     *
     * "tap": a finger on a tablet that leaves the cursor in the box. All events of a tap come, in
     * the order of a browser, and none of them takes the cursor out: when the box is left, the form
     * did it. "mouse" and "keyboard" (the Tab key, then Enter) move the cursor to the control before
     * the click, so the box is left first. */
    pressBy: (
      how: "tap" | "mouse" | "keyboard",
      moment: string,
      what: string,
      control: Control,
    ): boolean => {
      if (!isOn(moment, what, control)) return false;
      const box = document.activeElement;
      const moveCursor = () => {
        act(() => {
          control.focus();
        });
      };
      if (how === "tap") {
        fireEvent.pointerDown(control);
        fireEvent.touchStart(control);
        // The keyboard of the tablet closes when a box is left. The page can then move under the
        // finger, and the press is lost.
        if (document.activeElement !== box)
          say(moment, "the box is left when the finger lands, want later");
        fireEvent.pointerUp(control);
        fireEvent.touchEnd(control);
        fireEvent.mouseDown(control);
        fireEvent.mouseUp(control);
      } else if (how === "mouse") {
        fireEvent.pointerDown(control);
        fireEvent.mouseDown(control);
        moveCursor();
        fireEvent.pointerUp(control);
        fireEvent.mouseUp(control);
      } else moveCursor();
      clickByHand(control);
      if (
        how === "keyboard" &&
        control.isConnected &&
        document.activeElement !== control
      )
        say(moment, `the cursor is not on ${what} any more after the press`);
      return true;
    },
    /** Types and leaves the box. "stay": only the text changes. "cursor": the cursor is in the box,
     * and stays there. */
    type: (
      moment: string,
      what: string,
      box: Control,
      value: string,
      stay?: "stay" | "cursor",
    ) => {
      if (!isOn(moment, `the box ${what}`, box)) return;
      if (stay === undefined) {
        typeAndLeave(box, value);
        return;
      }
      if (stay === "cursor") {
        act(() => {
          box.focus();
        });
        if (document.activeElement !== box)
          say(moment, "the cursor is not in the box: this measures nothing");
      }
      fireEvent.change(box, { target: { value } });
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
    /** The sentence about a photo, a signature, a photo removal or Finish with no clear answer. */
    saysNotKnown: (moment: string, name: string) => {
      const end = `: ${name}. Check the inspection.`;
      if (!pageSays(`${NO_CLEAR_ANSWER}${end}`))
        say(
          moment,
          `the page does not say "…saved in the inspection${end}" as a whole sentence`,
        );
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

/** The same rooms, and the room itself has one photo. */
const WITH_PHOTO = withPhotos(ROOMS, ({ line_id }) =>
  line_id === "Room" ? [{ file_id: "f-9", media_type: "image/jpeg" }] : [],
);

/** The same rooms after somebody else changed the line of the Bed. */
const withBed = (
  { lines }: JointInspection,
  change: Partial<JointLine>,
): Partial<JointInspection> => ({
  lines: lines.map((entry) =>
    entry.line_id === "Bed" ? { ...entry, ...change } : entry,
  ),
});

/** Each kind of box of the form, with two texts of the person and one of somebody else. */
const BOXES: readonly {
  name: string;
  /** The box is in step 2. */
  inKeys: boolean;
  find: () => Control;
  first: string;
  mine: string;
  theirs: string;
  theirChange: (now: JointInspection) => Partial<JointInspection>;
  /** How the list on the form names the box. */
  listed: string;
  /** How `sent()` names it. */
  sent: string;
}[] = [
  {
    name: "note",
    inKeys: false,
    find: () => noteOf("Bed"),
    first: "my",
    mine: "my text",
    theirs: "their text",
    theirChange: (now) => withBed(now, { note: "their text" }),
    listed: "Bedroom · Bed, Note",
    sent: "Bed note",
  },
  {
    name: "count of door keys",
    inKeys: true,
    find: () => screen.queryByLabelText("Door keys"),
    first: "1",
    mine: "2",
    theirs: "3",
    theirChange: ({ keys }) => ({ keys: { ...keys, door_keys: 3 } }),
    listed: "Keys, Door keys",
    sent: "keys door_keys",
  },
  {
    name: "meter reading",
    inKeys: true,
    find: () => screen.queryByLabelText(/^Meter reading/),
    first: "1200",
    mine: "1250.5",
    theirs: "1300",
    theirChange: ({ meters }) => ({
      meters: meters.map((meter) => ({ ...meter, reading: "1300" })),
    }),
    listed: "Electricity meter, Meter reading",
    sent: "ELECTRICITY reading",
  },
  {
    name: "text of What other keys",
    inKeys: true,
    find: () => screen.queryByLabelText("What other keys"),
    first: "Bicycle",
    mine: "Bicycle shed",
    theirs: "Gate",
    theirChange: ({ keys }) => ({ keys: { ...keys, other_keys_note: "Gate" } }),
    listed: "Keys, What other keys",
    sent: "keys other_keys_note",
  },
];

/** The same rooms with two meters. */
const TWO_METERS: JointInspection = {
  ...WITH_PHOTO,
  meters: WITH_PHOTO.meters.flatMap((meter) => [
    meter,
    {
      ...meter,
      utility_type: "WATER" as const,
      serial_number: "METER-2",
      measurement_unit_code: "M3",
    },
  ]),
};

/** The box of the reading in the card of this meter. */
const readingOf = (meter: string): Control => {
  const card = screen.queryByRole("region", { name: new RegExp(`^${meter}`) });
  return card && within(card).queryByLabelText(/^Meter reading/);
};

/** A reading of the person in a wrong form, the same one corrected, and one of somebody else. */
const ELECTRICITY = {
  type: "ELECTRICITY",
  name: "Electricity meter",
  wrong: "12,5",
  right: "12.5",
  theirs: "1300",
} as const;
const WATER = {
  type: "WATER",
  name: "Water meter",
  wrong: "7,5",
  right: "7.5",
  theirs: "88",
} as const;
type WrongReading = typeof ELECTRICITY | typeof WATER;

/** The two meters after somebody else wrote the reading of these. */
const theirReadings = (
  changed: readonly WrongReading[],
): Partial<JointInspection> => ({
  meters: TWO_METERS.meters.map((meter) => ({
    ...meter,
    reading:
      changed.find(({ type }) => type === meter.utility_type)?.theirs ??
      meter.reading,
  })),
});

const LIST_ADDRESS = hashForPage("inspections");
const FORM_ADDRESS = hashForPage("inspections", "ji:ji-1");

/** The app around the form in small: a menu link, the top search and Sign out. The form shows only
 * at its own address, as on the Inspections page. */
function AppFrame({ children }: { children: ReactNode }) {
  const detail = useHashDetail("inspections");
  const [signedOut, setSignedOut] = useState(false);
  if (signedOut) return <p>You are signed out</p>;
  return (
    <>
      <a href={hashForPage("units")}>Units</a>
      <TopSearch
        language="en"
        propertyId="prop-1"
        sources={{
          units: () =>
            Promise.resolve([{ unit_id: "unit-1", unit_number: "U101" }]),
        }}
      />
      <button
        onClick={() => {
          if (confirmNotSent()) setSignedOut(true);
        }}
        type="button"
      >
        Sign out
      </button>
      <div id="shell-view">
        {detail === null ? <h1 id="page-title">Inspections</h1> : children}
      </div>
    </>
  );
}

/** Lets a change of the address arrive. The browser tells the page about it a little later. */
async function moved() {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
  });
  await settle();
}

const NOT_KNOWN_YET = "It is not known if this was saved.";

/** A form dialog in small. Its save gets no clear answer, and from then on closing it must read the
 * page again. With `check` the save shows as running only when that is done, not in the press. */
function SaveDialog({
  ownEscape,
  check,
  answer,
  onClosed,
}: {
  ownEscape: boolean;
  check: Promise<void> | null;
  answer: Promise<void>;
  onClosed: (rule: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notKnown, setNotKnown] = useState(false);
  const then = notKnown ? "read the page again" : "read nothing";
  const send = () => {
    setBusy(true);
    void answer.then(() => {
      setBusy(false);
      setNotKnown(true);
    });
  };
  return (
    <Dialog
      busy={busy}
      closeLabel="Cancel"
      onClose={() => {
        onClosed(`the rule of Cancel, ${then}`);
      }}
      onEscape={
        ownEscape
          ? () => {
              onClosed(`the rule of Escape, ${then}`);
            }
          : undefined
      }
      onSubmit={(event) => {
        event.preventDefault();
        if (check === null) send();
        else void check.then(send);
      }}
      submitLabel="Save"
      title="Edit name"
    >
      {busy && <p>Saving…</p>}
      {notKnown && <p role="alert">{NOT_KNOWN_YET}</p>}
      <label>
        Name
        <input />
      </label>
    </Dialog>
  );
}

/** The dialog's own step is the current one of the browser history. */
const onDialogStep = () =>
  JSON.stringify(window.history.state).includes("v81Drawer");

const CLOSE_KEYS = {
  Escape: () => {
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
  },
  // A real Back of the test browser comes later, when the late work of React is done. So the page
  // is told at once that the browser is on the step before.
  "the phone's Back": () => {
    window.history.replaceState({ step: "before the dialog" }, "");
    fireEvent.popState(window);
  },
};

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

    // A photo between two changes, and nobody else changes anything: the line does not stop.
    moment = "a photo between two changes, nobody else's change";
    form = openForm(ROOMS);
    await screen.findByRole("group", { name: "Lamp" });
    report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
    const photoBox = photoBoxOf("The room itself");
    if (report.isOn(moment, "the button Add photo", photoBox))
      choosePhoto(photoBox);
    report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
    await settle();
    for (let saved = 0; saved < 3; saved += 1) {
      form.answer();
      await settle();
    }
    report.equal(
      moment,
      "sent",
      form.sent(),
      "version 1: Bed note Leg loose; version 2: Lamp result GOOD",
    );
    report.equal(moment, "other steps sent", form.othersSent(), "PHOTO");
    report.saysNot(moment, "Someone changed this inspection meanwhile.");
    report.asks(moment, false);
    cleanup();

    // The server takes both ticks off at Good, and "Caused by a pet" with "Tenant caused". The
    // form shows the same while the changes wait.
    for (const way of ["Good and then Broken", "Tenant caused off"]) {
      moment = `a line with both ticks, ${way} while a note is saved`;
      form = openForm(MOVE_OUT);
      await screen.findByRole("group", { name: "Lamp" });
      report.type(moment, "Note", noteOf("The room itself"), "Window latch");
      await settle();
      if (way === "Tenant caused off")
        report.press(moment, "Tenant caused", tickOf("Bed", "Tenant caused"));
      else {
        report.press(moment, "Good of Bed", markOf("Bed", "Good"));
        report.press(moment, "Broken of Bed", markOf("Bed", "Broken"));
      }
      await settle();
      report.equal(
        moment,
        "the form shows",
        ticksOf("Bed"),
        "Tenant caused off, Caused by a pet not there",
      );
      moment = `${moment}, then Tenant caused pressed`;
      report.press(moment, "Tenant caused", tickOf("Bed", "Tenant caused"));
      await settle();
      const ticks = "Tenant caused on, Caused by a pet off";
      report.equal(moment, "the form shows", ticksOf("Bed"), ticks);
      for (let saved = 0; saved < 4; saved += 1) {
        form.answer();
        await settle();
      }
      moment = `${moment}, and all is saved`;
      report.equal(moment, "the form shows", ticksOf("Bed"), ticks);
      report.asks(moment, false);
      cleanup();
    }

    // One press straight from a box with new text: the text is kept, and the control does what it
    // says. On some tablets a tap leaves the cursor in the box, so the box is not left before.
    const isNow = (row: "Steps" | "Rooms", name: RegExp) => () =>
      buttonIn(row, name)?.hasAttribute("aria-current") === true;
    const isPressed = (name: string, result: string) => () =>
      markOf(name, result)?.getAttribute("aria-pressed") === "true";
    const noteOfBed = {
      start: ROOMS,
      box: "Note of Bed",
      find: () => noteOf("Bed"),
      value: "Leg loose",
      sent: "version 1: Bed note Leg loose",
      back: () => [
        buttonIn("Rooms", /^Kitchen/),
        buttonIn("Rooms", /^Bedroom/),
      ],
    };
    const noteOfRoom = {
      ...noteOfBed,
      start: MOVE_OUT,
      box: "Note of The room itself",
      find: () => noteOf("The room itself"),
      value: "Window latch",
    };
    const KEYS = /Keys and meters$/;
    const presses: readonly {
      start: JointInspection;
      /** The box is in step 2. */
      inKeys?: true;
      box: string;
      find: () => Control;
      value: string;
      to: string;
      control: () => Control;
      /** The control did what it says. */
      did: () => boolean;
      sent: string;
      /** The way back to the box: what is pressed, one after the other. The box is found anew. */
      back: () => Control[];
    }[] = [
      {
        ...noteOfBed,
        to: "the room Kitchen",
        control: () => buttonIn("Rooms", /^Kitchen/),
        did: isNow("Rooms", /^Kitchen/),
        back: () => [buttonIn("Rooms", /^Bedroom/)],
      },
      {
        ...noteOfBed,
        to: "the button of the next room at the bottom",
        control: () => pageButton("Kitchen"),
        did: isNow("Rooms", /^Kitchen/),
        back: () => [pageButton("Bedroom")],
      },
      {
        ...noteOfBed,
        to: "step 2",
        control: () => buttonIn("Steps", KEYS),
        did: isNow("Steps", KEYS),
        back: () => [buttonIn("Steps", /Rooms/)],
      },
      {
        ...noteOfBed,
        start: {
          ...ROOMS,
          lines: ROOMS.lines.filter(({ group_en }) => group_en === "Bedroom"),
        },
        to: "Next: Keys and meters",
        control: () => pageButton("Next: Keys and meters"),
        did: isNow("Steps", KEYS),
        back: () => [pageButton("Back")],
      },
      {
        ...noteOfBed,
        to: "Good of Lamp",
        control: () => markOf("Lamp", "Good"),
        did: isPressed("Lamp", "Good"),
        sent: `${noteOfBed.sent}; version 2: Lamp result GOOD`,
      },
      {
        ...noteOfBed,
        to: "Good of Bed",
        control: () => markOf("Bed", "Good"),
        did: isPressed("Bed", "Good"),
        sent: `${noteOfBed.sent}; version 2: Bed result GOOD`,
        back: () => [markOf("Bed", "Broken")],
      },
      {
        ...noteOfRoom,
        to: "Tenant caused of the same line, off before",
        control: () => tickOf("The room itself", "Tenant caused"),
        did: () =>
          ticksOf("The room itself") ===
          "Tenant caused on, Caused by a pet off",
        sent: "version 1: Room note Window latch; version 2: Room tenant_caused true",
      },
      {
        ...noteOfRoom,
        to: "Caused by a pet of Bed, on before",
        control: () => tickOf("Bed", "Caused by a pet"),
        did: () => ticksOf("Bed") === "Tenant caused on, Caused by a pet off",
        sent: "version 1: Room note Window latch; version 2: Bed pet_caused false",
      },
      {
        start: ROOMS,
        inKeys: true,
        box: "Door keys",
        find: () => screen.queryByLabelText("Door keys"),
        value: "2",
        to: "Next: Sign",
        control: () => pageButton("Next: Sign"),
        did: isNow("Steps", /Sign$/),
        sent: "version 1: keys door_keys 2",
        back: () => [pageButton("Back")],
      },
      {
        start: ROOMS,
        inKeys: true,
        box: "Meter reading",
        find: () => screen.queryByLabelText(/^Meter reading/),
        value: "1250.5",
        to: "step 1",
        control: () => buttonIn("Steps", /Rooms/),
        did: isNow("Steps", /Rooms/),
        sent: "version 1: ELECTRICITY reading 1250.5",
        back: () => [buttonIn("Steps", KEYS)],
      },
      {
        start: ROOMS,
        inKeys: true,
        box: "What other keys",
        find: () => screen.queryByLabelText("What other keys"),
        value: "Bicycle shed",
        to: "Back",
        control: () => pageButton("Back"),
        did: isNow("Steps", /Rooms/),
        sent: "version 1: keys other_keys_note Bicycle shed",
        back: () => [buttonIn("Steps", KEYS)],
      },
    ];
    for (const how of ["tap", "mouse", "keyboard"] as const)
      for (const one of presses) {
        moment = `${one.box} typed, then one ${how === "tap" ? "tap" : `press by ${how}`} on ${one.to}`;
        form = openForm(one.start);
        await screen.findByRole("group", { name: "Lamp" });
        if (one.inKeys) report.press(moment, "step 2", buttonIn("Steps", KEYS));
        report.type(moment, one.box, one.find(), one.value, "cursor");
        report.pressBy(how, moment, one.to, one.control());
        await settle();
        report.equal(
          moment,
          `${one.to} did what it says =`,
          String(one.did()),
          "true",
        );
        for (let saved = 0; saved < 2; saved += 1) {
          form.answer();
          await settle();
        }
        report.equal(moment, "sent", form.sent(), one.sent);
        moment = `${moment}, and back at the box`;
        // The next button is on the page only after the press before it.
        for (let turn = 0; turn < one.back().length; turn += 1)
          report.press(moment, `number ${String(turn + 1)}`, one.back()[turn]);
        await settle();
        report.holds(moment, one.find(), one.value);
        cleanup();
      }

    // A tap inside the box that has the cursor is part of the typing.
    moment = "a tap inside the box with the cursor";
    form = openForm(ROOMS);
    await screen.findByRole("group", { name: "Lamp" });
    report.type(moment, "Note of Bed", noteOf("Bed"), "Leg", "cursor");
    report.pressBy("tap", moment, "the box Note of Bed", noteOf("Bed"));
    await settle();
    report.equal(moment, "sent", form.sent(), "");
    report.equal(
      moment,
      "the cursor is still in the box =",
      String(document.activeElement === noteOf("Bed")),
      "true",
    );
    report.holds(moment, noteOf("Bed"), "Leg");
    moment = `${moment}, more typed, and the box is left`;
    report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose", "cursor");
    act(() => {
      noteOf("Bed")?.blur();
    });
    await settle();
    report.equal(moment, "sent", form.sent(), "version 1: Bed note Leg loose");
    cleanup();

    expect(report.problems.join("\n")).toBe("");
  });

  it("TEST-FE-2968 (UX-45, DL-243, T123) Joint Inspection: after a save that does not go through, or somebody else's change, nothing more is sent by itself, the changes stay and are listed, the page says what is known, and signing waits for them", async () => {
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
    /** About a mark: the list under it names the change. */
    const NOT_KNOWN = `${NO_CLEAR_ANSWER}.`;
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
    report.saysNotKnown(moment, "Bedroom · The room itself, A photo");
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

    // Somebody else changes a box while a step is on its way, and a change for the same box waits
    // behind it. The server takes a photo or a removal at any version, and reads the inspection
    // again after a save, so each of these answers can bring the other person's value.
    const theirNote = (lines: readonly JointLine[]) =>
      lines.map((entry) =>
        entry.line_id === "Bed" ? { ...entry, note: "their text" } : entry,
      );
    const withPhoto = withPhotos(ROOMS, ({ line_id }) =>
      line_id === "Room" ? [{ file_id: "f-9", media_type: "image/jpeg" }] : [],
    );
    for (const [onItsWay, other, way] of [
      ["a photo", "PHOTO", SAVE],
      ["a photo", "PHOTO", LEAVE_OUT],
      ["a photo removal", "removal", SAVE],
      ["another note", "", SAVE],
    ] as const) {
      const isNote = other === "";
      const during = `somebody else's change while ${onItsWay} is on its way`;
      moment = `${during} (before "${way}")`;
      form = await open(withPhoto);
      if (other === "PHOTO") {
        const box = photoBoxOf("The room itself");
        if (report.isOn(moment, "the button Add photo", box)) choosePhoto(box);
      } else if (isNote)
        report.type(
          moment,
          "Note",
          noteOf("The room itself"),
          "Window latch broken",
        );
      else {
        report.press(moment, "Remove photo 1", pageButton("Remove photo 1"));
        report.press(moment, "Remove", pageButton("Remove"));
      }
      await settle();
      report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
      await settle();
      const sentBefore = form.sent();
      const own = isNote ? savedWith(withPhoto, form.saves[0] ?? {}) : null;
      if (own === null) {
        form.changeElsewhere({ lines: theirNote(withPhoto.lines) });
        form.answer();
      } else
        form.answer({
          ...own,
          version: own.version + 1,
          lines: theirNote(own.lines),
        });
      await settle();
      report.equal(moment, "sent", form.sent(), sentBefore);
      report.says(moment, CHANGED);
      report.says(moment, LIST);
      report.equal(
        moment,
        "the list of changes that wait has",
        listed().join(" | "),
        "Bedroom · Bed, Note: Leg loose (saved now: their text)",
      );
      report.saysNot(moment, "The room itself, A photo");
      report.holds(moment, noteOf("Bed"), "Leg loose");
      report.asks(moment, true);
      const wasSent = form.sent();
      moment = `${during}, after "${way}"`;
      if (report.press(moment, way, pageButton(way))) {
        await settle();
        form.answer();
        await settle();
        const mine = `version ${isNote ? "3" : "2"}: Bed note Leg loose`;
        report.equal(
          moment,
          "sent",
          form.sent(),
          way === SAVE
            ? [wasSent, mine].filter((words) => words !== "").join("; ")
            : wasSent,
        );
        report.saysNot(moment, LIST);
        report.holds(
          moment,
          noteOf("Bed"),
          way === SAVE ? "Leg loose" : "their text",
        );
        report.asks(moment, false);
      }
      report.equal(moment, "other steps sent", form.othersSent(), other);
      cleanup();
    }

    // The mark was saved, only its answer was lost. Sent again it changes nothing, so the version
    // stays, and that is nobody else's change: the note after it is sent too.
    moment = `a mark that was saved without an answer, after "${SAVE}"`;
    form = await open(ROOMS);
    await twoChanges(moment);
    form.loseAnswer();
    await settle();
    report.says(moment, NOT_KNOWN);
    if (report.press(moment, SAVE, pageButton(SAVE))) {
      for (let saved = 0; saved < 2; saved += 1) {
        await settle();
        form.answer();
      }
      await settle();
      report.equal(
        moment,
        "sent",
        form.sent(),
        "version 1: Lamp result GOOD; version 2: Lamp result GOOD; version 2: Bed note Leg loose",
      );
      report.saysNot(moment, LIST);
      report.saysNot(moment, CHANGED);
      report.asks(moment, false);
    }
    cleanup();

    // A signature, a removal and Finish are sent once, whatever the person does with the list.
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (give) => {
        give(new Blob(["x"], { type: "image/png" }));
      },
    );
    for (const [step, name] of [
      ["TENANT_SIGNATURE", TENANT_SIGNATURE_NAME],
      ["removal", "Bedroom · Bed, Remove photo"],
      ["Finish", "Finish"],
    ] as const)
      for (const status of [null, 503]) {
        moment = `${step} with ${status === null ? "no answer" : "a 503"}`;
        form = await open(
          step === "Finish" ? { ...READY, signatures: SIGNED } : READY,
        );
        if (step === "removal") {
          report.press(moment, "Remove photo 1", pageButton("Remove photo 1"));
          report.press(moment, "Remove", pageButton("Remove"));
        } else {
          report.press(moment, "Sign", buttonIn("Steps", /Sign$/));
          if (step === "Finish")
            report.press(moment, "Finish", pageButton("Finish"));
          else {
            const pad = screen.getByRole("img", { name: "Tenant signs here" });
            fireEvent.pointerDown(pad);
            fireEvent.pointerUp(pad);
            report.press(
              moment,
              "Save signature",
              pageButton("Save signature"),
            );
          }
          report.press(moment, "Rooms and items", buttonIn("Steps", /Rooms/));
        }
        await settle();
        report.equal(moment, "other steps sent", form.othersSent(), step);
        report.press(moment, "Broken of Lamp", markOf("Lamp", "Broken"));
        await settle();
        form.refuse(new JointError(status));
        await settle();
        report.saysNotKnown(moment, name);
        report.saysNot(moment, NOT_SAVED);
        report.equal(
          moment,
          "other steps sent, with none by itself,",
          form.othersSent(),
          step,
        );
        report.equal(moment, "sent by itself after it", form.sent(), "");
        report.equal(
          moment,
          "the list of changes that wait has",
          listed().join(" | "),
          "Bedroom · Lamp: Broken (saved now: Good)",
        );
        moment = `${moment}, after "${SAVE}"`;
        if (report.press(moment, SAVE, pageButton(SAVE))) {
          await settle();
          form.answer();
          await settle();
          report.equal(
            moment,
            "sent",
            form.sent(),
            "version 1: Lamp result BROKEN",
          );
          report.equal(moment, "other steps sent", form.othersSent(), step);
          report.saysNot(moment, LIST);
        }
        cleanup();
      }

    // Somebody else finished the inspection while two changes wait: they cannot be saved any more.
    moment = "finished by somebody else while changes wait";
    form = await open(READY);
    report.press(moment, "Broken of Lamp", markOf("Lamp", "Broken"));
    report.type(moment, "Note of Bed", noteOf("Bed"), "Leg broken");
    await settle();
    form.changeElsewhere({
      status: "DONE",
      signatures: SIGNED,
      done_at: "2026-11-16T03:15:00Z",
      done_by: "Staff One",
    });
    form.refuse(
      new JointError(
        409,
        "This Joint Inspection is finished and cannot change",
      ),
    );
    await settle();
    report.says(moment, NOT_IN_IT);
    report.saysNot(moment, LIST);
    report.equal(
      moment,
      "the list of changes that are not in it has",
      listed().join(" | "),
      "Bedroom · Lamp: Broken (saved now: Good) | Bedroom · Bed, Note: Leg broken (saved now: Leg loose)",
    );
    if (pageButton(SAVE))
      report.say(moment, `the button ${SAVE} is on the page, want it gone`);
    if (report.press(moment, LEAVE_OUT, pageButton(LEAVE_OUT))) {
      await settle();
      moment = `${moment}, after "${LEAVE_OUT}"`;
      report.saysNot(moment, NOT_IN_IT);
      report.equal(moment, "the list has", listed().join(" | "), "");
      report.asks(moment, false);
    }
    report.equal(moment, "sent", form.sent(), "version 1: Lamp result BROKEN");
    cleanup();

    // The box is left by the press itself, so its text joins the list only then. The person has not
    // seen it there, and the same press does not throw it away.
    moment = `text just typed, "${LEAVE_OUT}" pressed from its box`;
    form = await open(ROOMS);
    report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
    await settle();
    form.changeElsewhere({});
    form.refuse(new JointError(412));
    await settle();
    report.type(moment, "Note of Bed", noteOf("Bed"), "my text", "stay");
    const typedIn = noteOf("Bed");
    const leaveOut = pageButton(LEAVE_OUT);
    if (typedIn && report.isOn(moment, `the button ${LEAVE_OUT}`, leaveOut)) {
      pressFrom(typedIn, leaveOut);
      await settle();
      report.equal(
        moment,
        "the list of changes that wait has my text =",
        String(
          listed().includes("Bedroom · Bed, Note: my text (saved now: —)"),
        ),
        "true",
      );
      report.holds(moment, noteOf("Bed"), "my text");
      report.asks(moment, true);
      // Now it is in the list. This press comes from the keyboard: a click and nothing before it.
      moment = `${moment}, then pressed again`;
      if (report.press(moment, LEAVE_OUT, pageButton(LEAVE_OUT))) {
        await settle();
        report.equal(moment, "the list has", listed().join(" | "), "");
        report.holds(moment, noteOf("Bed"), "");
        report.asks(moment, false);
      }
    }
    report.equal(moment, "sent", form.sent(), "version 1: Lamp result GOOD");
    cleanup();

    // The same with "Save these changes", and somebody else's text is in that box. The person has
    // not seen the two side by side yet, so the press from the box sends nothing. A press sends the
    // whole list when its text was already there, by mouse and by keyboard.
    const pressByMouse = (at: string, box: Control): boolean => {
      const button = pageButton(SAVE);
      if (!box) report.say(at, "the box to press from is not on the page");
      else if (report.isOn(at, `the button ${SAVE}`, button)) {
        pressFrom(box, button);
        return true;
      }
      return false;
    };
    const bothListed =
      "Bedroom · Lamp: Good (saved now: —) | Bedroom · Bed, Note: my text (saved now: their text)";
    for (const how of ["from its box", "by mouse later", "by keyboard later"]) {
      moment = `text typed over their text, "${SAVE}" pressed ${how}`;
      form = await open(ROOMS);
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      form.changeElsewhere({ lines: theirNote(ROOMS.lines) });
      form.refuse(new JointError(412));
      await settle();
      report.type(moment, "Note of Bed", noteOf("Bed"), "my text", "stay");
      if (how === "from its box") {
        pressByMouse(moment, noteOf("Bed"));
        await settle();
        // Nothing is on its way, so these answers do nothing. If the press did send, they let the
        // next change go too, and the message shows what was written over.
        for (let saved = 0; saved < 2; saved += 1) {
          form.answer();
          await settle();
        }
      } else {
        const left = noteOf("Bed");
        if (left) fireEvent.blur(left);
        await settle();
      }
      report.equal(moment, "sent", form.sent(), "version 1: Lamp result GOOD");
      report.says(moment, LIST);
      report.equal(
        moment,
        "the list of changes that wait has",
        listed().join(" | "),
        bothListed,
      );
      report.holds(moment, noteOf("Bed"), "my text");
      report.isOn(moment, `the button ${SAVE}`, pageButton(SAVE));
      report.isOn(moment, `the button ${LEAVE_OUT}`, pageButton(LEAVE_OUT));
      report.asks(moment, true);
      moment = `${moment}, all in the list and pressed`;
      // The mouse leaves a box with no new text. The keyboard gives a click and nothing before it.
      const pressed =
        how === "by keyboard later"
          ? report.press(moment, SAVE, pageButton(SAVE))
          : pressByMouse(moment, noteOf("The room itself"));
      if (pressed) {
        await settle();
        for (let saved = 0; saved < 2; saved += 1) {
          form.answer();
          await settle();
        }
        report.equal(
          moment,
          "sent",
          form.sent(),
          "version 1: Lamp result GOOD; version 2: Lamp result GOOD; version 3: Bed note my text",
        );
        report.saysNot(moment, LIST);
        report.holds(moment, noteOf("Bed"), "my text");
        report.asks(moment, false);
      }
      cleanup();
    }

    // The same with a tap that leaves the cursor in the box. The first tap brings the text into the
    // list and never sends or drops it: "Save these changes" then sends nothing, and "Do not save
    // these changes" leaves out only the others. The second tap does it for the whole list.
    for (const way of [SAVE, LEAVE_OUT]) {
      moment = `text typed over their text, one tap on "${way}" from its box`;
      form = await open(ROOMS);
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      form.changeElsewhere({ lines: theirNote(ROOMS.lines) });
      form.refuse(new JointError(412));
      await settle();
      report.type(moment, "Note of Bed", noteOf("Bed"), "my text", "cursor");
      report.pressBy("tap", moment, `the button ${way}`, pageButton(way));
      await settle();
      // Nothing is on its way, so these answers do nothing (as above).
      for (let saved = 0; saved < 2; saved += 1) {
        form.answer();
        await settle();
      }
      report.equal(moment, "sent", form.sent(), "version 1: Lamp result GOOD");
      report.equal(
        moment,
        "the list of changes that wait has",
        listed().join(" | "),
        way === SAVE
          ? bothListed
          : "Bedroom · Bed, Note: my text (saved now: their text)",
      );
      report.holds(moment, noteOf("Bed"), "my text");
      report.asks(moment, true);
      moment = `${moment}, then a second tap`;
      if (report.pressBy("tap", moment, `the button ${way}`, pageButton(way))) {
        await settle();
        for (let saved = 0; saved < 2; saved += 1) {
          form.answer();
          await settle();
        }
        report.equal(
          moment,
          "sent",
          form.sent(),
          way === SAVE
            ? "version 1: Lamp result GOOD; version 2: Lamp result GOOD; version 3: Bed note my text"
            : "version 1: Lamp result GOOD",
        );
        report.saysNot(moment, LIST);
        report.holds(
          moment,
          noteOf("Bed"),
          way === SAVE ? "my text" : "their text",
        );
        report.asks(moment, false);
      }
      cleanup();
    }

    expect(report.problems.join("\n")).toBe("");
  });

  it("TEST-FE-2976 (UX-45, DL-424, T123) Joint Inspection: each way out of the page asks one question, true in every state, while text is in a box, a save is on its way or changes wait in the list; to stay keeps the text and the address, and with nothing waiting nothing asks", async () => {
    await effectsAreLate();
    const report = collect();
    type How = "tap" | "mouse" | "keyboard";
    const HOW = {
      tap: "one tap on",
      mouse: "one press by mouse on",
      keyboard: "one press by keyboard on",
    };

    let stays = false;
    let asked: string[] = [];
    vi.stubGlobal("confirm", (question?: string) => {
      asked.push(String(question));
      return !stays;
    });

    /** The app with the form open, and a page before it in the browser history. */
    const start = async (opened: "from the list" | "directly") => {
      for (const address of [
        hashForPage("home"),
        opened === "directly" ? FORM_ADDRESS : LIST_ADDRESS,
      ]) {
        window.history.pushState(null, "", address);
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      }
      const form = openForm(ROOMS, (page) => <AppFrame>{page}</AppFrame>);
      if (opened === "from the list")
        act(() => {
          openPageInAddress("inspections", false, "ji:ji-1");
        });
      await screen.findByRole("group", { name: "Lamp" });
      return form;
    };

    const NOTHING = "nothing waits";
    const IN_BOX = "text in the box";
    const ON_ITS_WAY = "a save on its way";
    const IN_LIST = "a list after a stop";
    // A reading in a wrong form is not sent when its box is left, and it stays in the box.
    const WRONG_TYPED = "a wrong reading in the box with the cursor";
    const WRONG_LEFT = "a wrong reading in a box that was left";
    const isWrong = (state: string) =>
      state === WRONG_TYPED || state === WRONG_LEFT;
    const MINE = "my text";
    const LISTED = `Bedroom · Bed, Note: ${MINE} (saved now: —)`;
    const boxOf = (state: string) =>
      isWrong(state) ? readingOf(ELECTRICITY.name) : noteOf("Bed");
    const leaveBox = async (state: string) => {
      act(() => {
        boxOf(state)?.blur();
      });
      await settle();
    };
    const bringTo = async (
      state: string,
      moment: string,
      form: ReturnType<typeof openForm>,
    ) => {
      if (state === NOTHING) return;
      if (isWrong(state)) {
        report.press(moment, "step 2", buttonIn("Steps", /Keys and meters$/));
        report.type(
          moment,
          "Meter reading",
          boxOf(state),
          ELECTRICITY.wrong,
          "cursor",
        );
        if (state === WRONG_LEFT) await leaveBox(state);
        report.holds(moment, boxOf(state), ELECTRICITY.wrong);
        return;
      }
      if (state === IN_BOX) {
        report.type(moment, "Note of Bed", noteOf("Bed"), MINE, "cursor");
        return;
      }
      report.type(moment, "Note of Bed", noteOf("Bed"), MINE);
      await settle();
      if (state !== IN_LIST) return;
      form.changeElsewhere({});
      form.refuse(new JointError(412));
      await settle();
      report.equal(moment, "the list has", listed().join(" | "), LISTED);
    };

    const press = (control: () => Control) => (how: How, moment: string) => {
      report.pressBy(how, moment, "the control", control());
      return Promise.resolve();
    };
    const ways: readonly {
      name: string;
      opened: "from the list" | "directly";
      question: string;
      /** The address after the person leaves. */
      to: string;
      /** The browser's own button: no press on the page. */
      ofBrowser?: true;
      go: (how: How, moment: string) => Promise<void>;
    }[] = [
      {
        name: "Sign out",
        opened: "from the list",
        question: SIGN_OUT_QUESTION,
        to: FORM_ADDRESS,
        go: press(() => pageButton("Sign out")),
      },
      {
        name: "a search result",
        opened: "from the list",
        question: LEAVE_QUESTION,
        to: hashForPage("units", "unit-1"),
        go: async (how, moment) => {
          const search = screen.getByRole("combobox", { name: "Search" });
          if (how !== "keyboard")
            report.pressBy(how, moment, "the search box", search);
          // A person can write there only when the cursor is in it, also after a tap.
          act(() => {
            search.focus();
          });
          fireEvent.change(search, { target: { value: "u10" } });
          const result = await screen.findByRole("option");
          if (how === "keyboard") fireEvent.keyDown(search, { key: "Enter" });
          else report.pressBy(how, moment, "the search result", result);
        },
      },
      {
        name: "a menu link",
        opened: "from the list",
        question: LEAVE_QUESTION,
        to: hashForPage("units"),
        go: press(() => screen.queryByRole("link", { name: "Units" })),
      },
      {
        name: "the browser's Back",
        opened: "from the list",
        question: LEAVE_QUESTION,
        to: LIST_ADDRESS,
        ofBrowser: true,
        go: () => {
          window.history.back();
          return Promise.resolve();
        },
      },
      {
        name: '"Back to Inspections", opened directly',
        opened: "directly",
        question: LEAVE_QUESTION,
        to: LIST_ADDRESS,
        go: press(() => pageButton("Back to Inspections")),
      },
      {
        name: '"Back to Inspections", opened from the list',
        opened: "from the list",
        question: LEAVE_QUESTION,
        to: LIST_ADDRESS,
        go: press(() => pageButton("Back to Inspections")),
      },
    ];
    // How the press is made matters only while the cursor is in the box.
    const cases = ways.flatMap((way) => [
      { way, state: NOTHING, how: "mouse" as const, answer: "leave" },
      ...[IN_BOX, ON_ITS_WAY, IN_LIST, WRONG_TYPED, WRONG_LEFT].flatMap(
        (state) =>
          ((state === IN_BOX || state === WRONG_TYPED) && way.ofBrowser !== true
            ? (["tap", "mouse", "keyboard"] as const)
            : (["mouse"] as const)
          ).flatMap((how) =>
            ["stay", "leave"].map((answer) => ({ way, state, how, answer })),
          ),
      ),
    ]);
    for (const { way, state, how, answer } of cases) {
      const pressed =
        way.ofBrowser === true ? way.name : `${HOW[how]} ${way.name}`;
      let moment = `${state}, ${pressed}`;
      const form = await start(way.opened);
      await bringTo(state, moment, form);
      stays = answer === "stay";
      asked = [];
      await way.go(how, moment);
      await moved();
      const found = asked.join(" + ");
      const want = state === NOTHING ? "" : way.question;
      report.equal(moment, "asked", found, want);
      // It did not ask the question: what the answer does cannot be measured.
      if (found !== want) {
        cleanup();
        continue;
      }
      if (state !== NOTHING) moment = `${moment}, to ${answer}`;
      if (answer === "stay") {
        report.holds(
          moment,
          boxOf(state),
          isWrong(state) ? ELECTRICITY.wrong : MINE,
        );
        report.equal(moment, "the address", window.location.hash, FORM_ADDRESS);
        if (state === IN_LIST)
          report.equal(moment, "the list has", listed().join(" | "), LISTED);
        // Text that is still only in the box goes when the box is left.
        await leaveBox(state);
      } else {
        report.equal(moment, "the address", window.location.hash, way.to);
        if (boxOf(state)) report.say(moment, "the form is still on the page");
        if (way.name === "Sign out") report.says(moment, "You are signed out");
      }
      // After the browser's Back the text in the box was never sent, and the person was asked.
      if (
        state !== NOTHING &&
        !(state === IN_BOX && way.ofBrowser === true && answer === "leave")
      )
        report.equal(
          moment,
          "sent",
          form.sent(),
          isWrong(state) ? "" : `version 1: Bed note ${MINE}`,
        );
      cleanup();
    }

    // Reload, in each state, and with a text in each kind of box.
    for (const state of [
      NOTHING,
      IN_BOX,
      ON_ITS_WAY,
      IN_LIST,
      WRONG_TYPED,
      WRONG_LEFT,
    ]) {
      const form = await start("directly");
      await bringTo(state, `${state}, reload`, form);
      report.equal(
        `${state}, reload`,
        "asks =",
        String(reloadAsks()),
        String(state !== NOTHING),
      );
      cleanup();
    }
    for (const box of BOXES) {
      let moment = `${IN_BOX}, the ${box.name}, reload`;
      await start("directly");
      if (box.inKeys)
        report.press(moment, "step 2", buttonIn("Steps", /Keys and meters$/));
      report.type(moment, box.name, box.find(), box.mine, "cursor");
      report.equal(moment, "asks =", String(reloadAsks()), "true");
      moment = `the old text is back in the box, the ${box.name}, reload`;
      report.type(moment, box.name, box.find(), "", "cursor");
      report.equal(moment, "asks =", String(reloadAsks()), "false");
      cleanup();
    }
    // A wrong reading was left. Nothing asks any more when it is corrected and saved, or taken out.
    for (const [end, value] of [
      ["corrected and saved", ELECTRICITY.right],
      ["taken out", ""],
    ] as const) {
      const moment = `${WRONG_LEFT}, then ${end}, reload`;
      const form = await start("directly");
      await bringTo(WRONG_LEFT, moment, form);
      report.type(moment, "Meter reading", boxOf(WRONG_LEFT), value, "cursor");
      await leaveBox(WRONG_LEFT);
      form.answer();
      await settle();
      report.equal(moment, "asks =", String(reloadAsks()), "false");
      cleanup();
    }
    window.history.replaceState(null, "", hashForPage("home"));

    // A question that does not come is the same fault for "to stay" and "to leave".
    expect([...new Set(report.problems)].join("\n")).toBe("");
  });

  it("TEST-FE-2974 (UX-45, DL-424, T123) Joint Inspection: text in a box that somebody else changes or takes away while it is typed is not saved over theirs and is not lost: it is listed beside what is saved now, and the person decides", async () => {
    await effectsAreLate();
    const report = collect();
    const SAVE = "Save these changes";
    const LEAVE_OUT = "Do not save these changes";
    const LIST = "These changes wait on this form:";
    const CHANGED = "Someone changed this inspection meanwhile.";
    const open = async (start = WITH_PHOTO) => {
      const form = openForm(start);
      await screen.findByRole("group", { name: "Lamp" });
      return form;
    };
    const toKeys = (moment: string) =>
      report.press(moment, "step 2", buttonIn("Steps", /Keys and meters$/));
    const sendPhoto = (moment: string) => {
      const box = photoBoxOf("The room itself");
      if (report.isOn(moment, "the button Add photo", box)) choosePhoto(box);
    };
    const leave = async (box: Control) => {
      act(() => {
        box?.blur();
      });
      await settle();
    };
    /** Presses one of the two buttons of the list. A save that this sends is answered. */
    const decide = async (
      form: ReturnType<typeof openForm>,
      moment: string,
      way: string,
    ) => {
      const pressed = report.press(moment, way, pageButton(way));
      await settle();
      if (way === SAVE && pressed) form.answer();
      await settle();
      return pressed;
    };
    const joined = (...saves: string[]) =>
      saves.filter((words) => words !== "").join("; ");

    // Nothing else waits, and somebody else's change of the same box comes while the person types.
    const PHOTO = "the answer of a photo";
    const REMOVAL = "the answer of a photo removal";
    const OTHER_SAVE = "the answer of another save";
    const READ = "the read after a photo with no clear answer";
    for (const box of BOXES)
      for (const [carrier, way] of [
        [PHOTO, SAVE],
        [PHOTO, LEAVE_OUT],
        [REMOVAL, SAVE],
        [OTHER_SAVE, SAVE],
        [READ, SAVE],
      ] as const) {
        const came = `their ${box.name} came with ${carrier}`;
        let moment = `${came}, before the box is left (then "${way}")`;
        const form = await open();
        if (carrier === REMOVAL) {
          report.press(moment, "Remove photo 1", pageButton("Remove photo 1"));
          report.press(moment, "Remove", pageButton("Remove"));
        } else if (carrier === OTHER_SAVE)
          report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
        else sendPhoto(moment);
        await settle();
        const sentBefore = form.sent();
        if (box.inKeys) toKeys(moment);
        report.type(moment, box.name, box.find(), box.mine, "cursor");
        if (carrier === OTHER_SAVE) {
          const own = savedWith(WITH_PHOTO, form.saves[0] ?? {});
          form.answer({
            ...own,
            ...box.theirChange(own),
            version: own.version + 1,
          });
        } else {
          form.changeElsewhere(box.theirChange(WITH_PHOTO));
          if (carrier === READ) form.refuse(new JointError(503));
          else form.answer();
        }
        await settle();
        report.holds(moment, box.find(), box.mine);
        report.equal(moment, "sent", form.sent(), sentBefore);

        moment = `${came}, box left`;
        await leave(box.find());
        report.equal(moment, "sent", form.sent(), sentBefore);
        // Saved over their text: there is nothing left to decide.
        if (form.sent() !== sentBefore) {
          cleanup();
          continue;
        }
        report.says(moment, LIST);
        if (carrier !== READ) report.says(moment, CHANGED);
        report.equal(
          moment,
          "the list of changes has",
          listed().join(" | "),
          `${box.listed}: ${box.mine} (saved now: ${box.theirs})`,
        );
        report.isOn(moment, `the button ${SAVE}`, pageButton(SAVE));
        report.isOn(moment, `the button ${LEAVE_OUT}`, pageButton(LEAVE_OUT));
        report.holds(moment, box.find(), box.mine);
        report.asks(moment, true);

        moment = `${came}, after "${way}"`;
        if (await decide(form, moment, way)) {
          const version = carrier === OTHER_SAVE ? "3" : "2";
          report.equal(
            moment,
            "sent",
            form.sent(),
            way === SAVE
              ? joined(
                  sentBefore,
                  `version ${version}: ${box.sent} ${box.mine}`,
                )
              : sentBefore,
          );
          report.saysNot(moment, LIST);
          report.holds(
            moment,
            box.find(),
            way === SAVE ? box.mine : box.theirs,
          );
          report.asks(moment, false);
        }
        cleanup();
      }

    // Somebody else's change takes the box away, with the cursor and new text in it.
    const [note, , , otherKeys] = BOXES;
    if (note === undefined || otherKeys === undefined)
      throw new Error("the list of boxes is not complete");
    for (const { who, box, change, listed: want, says, ways } of [
      {
        who: "their Good",
        box: note,
        change: withBed(WITH_PHOTO, { result: "GOOD" }),
        listed:
          "Bedroom · Bed, Note: my text (saved now: —; this line is Good)",
        says: "The box you typed in is gone. Your text is in the list.",
        ways: [SAVE, LEAVE_OUT],
      },
      {
        // The server refuses a text of other keys when there are none, so it is only left out here.
        who: "their Other keys 0",
        box: otherKeys,
        change: { keys: { ...WITH_PHOTO.keys, other_keys: 0 } },
        listed: "Keys, What other keys: Bicycle shed (saved now: —)",
        says: "The box you typed in is gone. Your text is in the list.",
        ways: [LEAVE_OUT],
      },
      {
        who: "their Finish",
        box: note,
        change: {
          status: "DONE",
          signatures: SIGNED,
          done_at: "2026-11-16T03:15:00Z",
          done_by: "Staff One",
        },
        listed: "Bedroom · Bed, Note: my text (saved now: —)",
        says: NOT_IN_IT,
        ways: [LEAVE_OUT],
      },
    ] satisfies {
      who: string;
      box: (typeof BOXES)[number];
      change: Partial<JointInspection>;
      listed: string;
      says: string;
      ways: string[];
    }[])
      for (const way of ways) {
        let moment = `${who} while I type`;
        const form = await open();
        sendPhoto(moment);
        await settle();
        if (box.inKeys) toKeys(moment);
        report.type(moment, box.name, box.find(), box.mine, "cursor");
        form.changeElsewhere(change);
        // The server takes no photo of a finished inspection.
        if (who === "their Finish")
          form.refuse(
            new JointError(
              409,
              "This Joint Inspection is finished and cannot change",
            ),
          );
        else form.answer();
        await settle();
        if (box.find())
          report.say(moment, "the box is still there: this measures nothing");
        report.equal(moment, "sent", form.sent(), "");
        const found = listed().join(" | ");
        report.equal(moment, "the list of changes has", found, want);
        // The text is gone: there is nothing left to decide.
        if (found === "") {
          cleanup();
          continue;
        }
        report.says(moment, says);
        report.asks(moment, true);
        if (who === "their Finish" && pageButton(SAVE))
          report.say(moment, `the button ${SAVE} is on the page, want it gone`);

        moment = `${moment}, after "${way}"`;
        if (await decide(form, moment, way)) {
          report.equal(
            moment,
            "sent",
            form.sent(),
            way === SAVE ? `version 2: ${box.sent} ${box.mine}` : "",
          );
          report.equal(moment, "the list has", listed().join(" | "), "");
          report.asks(moment, false);
        }
        cleanup();
      }

    // The person's own earlier text of the same box is nobody else's change.
    for (const box of BOXES)
      for (const fate of ["saved", "refused"]) {
        const moment = `my own earlier ${box.name} was ${fate} while I typed on, box left`;
        const form = await open();
        if (box.inKeys) toKeys(moment);
        report.type(moment, box.name, box.find(), box.first);
        await settle();
        report.type(moment, box.name, box.find(), box.mine, "cursor");
        if (fate === "refused")
          form.refuse(new JointError(422, "The reason of the server."));
        else {
          const own = savedWith(WITH_PHOTO, form.saves[0] ?? {});
          form.answer({
            ...own,
            // The server writes 1200 as "1200.000000".
            meters: own.meters.map((meter) => ({
              ...meter,
              reading:
                meter.reading === null
                  ? null
                  : Number(meter.reading).toFixed(6),
            })),
          });
        }
        await settle();
        report.holds(moment, box.find(), box.mine);
        await leave(box.find());
        report.equal(
          moment,
          "sent",
          form.sent(),
          `version 1: ${box.sent} ${box.first}; version ${fate === "saved" ? "2" : "1"}: ${box.sent} ${box.mine}`,
        );
        report.saysNot(moment, CHANGED);
        report.saysNot(moment, LIST);
        cleanup();
      }

    // A reading in a wrong form is not sent when its box is left, and it stays in the box. The
    // corrected reading is not saved over one that somebody else wrote since the wrong one was
    // typed. Each meter counts by itself.
    const typeReading = async (
      moment: string,
      { name }: WrongReading,
      value: string,
      stay?: "stay",
    ) => {
      report.type(moment, name, readingOf(name), value, "cursor");
      if (stay === undefined) await leave(readingOf(name));
    };
    for (const { name, wrong, changed, came, corrected, ways } of [
      {
        name: "a wrong reading was left, then theirs came",
        wrong: [ELECTRICITY],
        changed: [ELECTRICITY],
        came: "after",
        corrected: [ELECTRICITY],
        ways: [SAVE, LEAVE_OUT],
      },
      {
        name: "theirs came while the wrong reading was typed",
        wrong: [ELECTRICITY],
        changed: [ELECTRICITY],
        came: "before the box is left",
        corrected: [ELECTRICITY],
        ways: [SAVE],
      },
      {
        name: "a wrong reading was left, theirs came, and a second wrong one was left",
        wrong: [ELECTRICITY],
        changed: [ELECTRICITY],
        came: "before a second wrong one",
        corrected: [ELECTRICITY],
        ways: [SAVE],
      },
      {
        name: "a wrong reading was left, theirs came while I typed the door keys",
        wrong: [ELECTRICITY],
        changed: [ELECTRICITY],
        came: "while the door keys are typed",
        corrected: [ELECTRICITY],
        ways: [SAVE],
      },
      {
        name: "both meters had a wrong reading, then theirs of both came, the first one corrected first",
        wrong: [ELECTRICITY, WATER],
        changed: [ELECTRICITY, WATER],
        came: "after",
        corrected: [ELECTRICITY, WATER],
        ways: [SAVE],
      },
      {
        name: "both meters had a wrong reading, then theirs of both came, the last one corrected first",
        wrong: [ELECTRICITY, WATER],
        changed: [ELECTRICITY, WATER],
        came: "after",
        corrected: [WATER, ELECTRICITY],
        ways: [SAVE],
      },
      {
        name: "both meters had a wrong reading, then theirs of the Electricity meter came",
        wrong: [ELECTRICITY, WATER],
        changed: [ELECTRICITY],
        came: "after",
        corrected: [WATER, ELECTRICITY],
        ways: [SAVE],
      },
      {
        name: "a wrong reading was left, and nobody else changed it",
        wrong: [ELECTRICITY],
        changed: [],
        came: "after",
        corrected: [ELECTRICITY],
        ways: [SAVE],
      },
    ] satisfies {
      name: string;
      wrong: WrongReading[];
      /** The meters whose reading somebody else writes. */
      changed: WrongReading[];
      came: string;
      corrected: WrongReading[];
      ways: string[];
    }[])
      for (const way of ways) {
        let moment = name;
        const form = await open(TWO_METERS);
        sendPhoto(moment);
        await settle();
        toKeys(moment);
        for (const meter of wrong)
          await typeReading(
            moment,
            meter,
            meter.wrong,
            came === "before the box is left" ? "stay" : undefined,
          );
        const doorKeys = () => screen.queryByLabelText("Door keys");
        const withDoorKeys = came === "while the door keys are typed";
        if (withDoorKeys)
          report.type(moment, "Door keys", doorKeys(), "2", "cursor");
        if (changed.length > 0) form.changeElsewhere(theirReadings(changed));
        form.answer();
        await settle();
        let version = changed.length > 0 ? 2 : 1;
        let want = "";
        if (came === "before the box is left")
          for (const meter of wrong) await leave(readingOf(meter.name));
        if (came === "before a second wrong one")
          for (const meter of wrong)
            await typeReading(moment, meter, `${meter.wrong},`);
        if (withDoorKeys) {
          await leave(doorKeys());
          want = `version ${String(version)}: keys door_keys 2`;
          report.equal(moment, "sent", form.sent(), want);
          form.answer();
          await settle();
          version += 1;
        }
        report.equal(moment, "sent before a correction", form.sent(), want);

        for (const meter of corrected) {
          const { theirs, right, type } = meter;
          const isTheirs = changed.some((one) => one === meter);
          moment = `${name}, the ${meter.name} corrected and its box left`;
          await typeReading(moment, meter, right);
          const mine = joined(
            want,
            `version ${String(version)}: ${type} reading ${right}`,
          );
          if (!isTheirs) {
            // Nobody else wrote this one: it is sent at once.
            want = mine;
            report.equal(moment, "sent", form.sent(), want);
            report.saysNot(moment, LIST);
            form.answer();
            await settle();
            version += 1;
            continue;
          }
          report.equal(moment, "sent", form.sent(), want);
          // Saved over their reading: there is nothing left to decide.
          if (form.sent() !== want) break;
          report.says(moment, CHANGED);
          report.equal(
            moment,
            "the list of changes has",
            listed().join(" | "),
            `${meter.name}, Meter reading: ${right} (saved now: ${theirs})`,
          );
          report.holds(moment, readingOf(meter.name), right);
          report.asks(moment, true);
          moment = `${moment}, after "${way}"`;
          if (!(await decide(form, moment, way))) break;
          if (way === SAVE) {
            want = mine;
            version += 1;
          }
          report.equal(moment, "sent", form.sent(), want);
          report.saysNot(moment, LIST);
          report.holds(
            moment,
            readingOf(meter.name),
            way === SAVE ? right : theirs,
          );
          if (meter === corrected.at(-1)) report.asks(moment, false);
        }
        cleanup();
      }

    // Another step of the form takes the box with a wrong reading away. The text is named on the
    // page as not saved, as for a value the server refuses, and nothing asks about it. The box then
    // shows what is saved now, and the words go when the reading of that meter is changed again.
    const notSaved = ({ name, wrong }: WrongReading) =>
      `Not saved: ${name}, Meter reading: ${wrong}. Write the number on the meter, for example 1250.5`;
    for (const { how, to, control, theirs } of [
      {
        how: "tap",
        to: "step 1",
        control: () => buttonIn("Steps", /Rooms/),
        theirs: false,
      },
      {
        how: "mouse",
        to: "Next: Sign",
        control: () => pageButton("Next: Sign"),
        theirs: false,
      },
      {
        how: "keyboard",
        to: "Back",
        control: () => pageButton("Back"),
        theirs: true,
      },
    ] as const) {
      let moment = `both meters have a wrong reading${theirs ? ", theirs of the Electricity meter came" : ""}, then ${to} by ${how}`;
      const form = await open(TWO_METERS);
      sendPhoto(moment);
      await settle();
      toKeys(moment);
      await typeReading(moment, ELECTRICITY, ELECTRICITY.wrong);
      // The press itself leaves this one.
      await typeReading(moment, WATER, WATER.wrong, "stay");
      if (theirs) form.changeElsewhere(theirReadings([ELECTRICITY]));
      form.answer();
      await settle();
      report.pressBy(how, moment, to, control());
      await settle();
      if (readingOf(WATER.name))
        report.say(moment, "the box is still there: this measures nothing");
      report.says(moment, notSaved(ELECTRICITY));
      report.says(moment, notSaved(WATER));
      report.asks(moment, false);
      report.equal(moment, "sent", form.sent(), "");

      moment = `${moment}, and back in step 2`;
      toKeys(moment);
      await settle();
      report.holds(
        moment,
        readingOf(ELECTRICITY.name),
        theirs ? ELECTRICITY.theirs : "",
      );
      report.holds(moment, readingOf(WATER.name), "");
      report.says(moment, notSaved(WATER));
      report.asks(moment, false);
      moment = `${moment}, the Electricity meter corrected`;
      await typeReading(moment, ELECTRICITY, ELECTRICITY.right);
      report.equal(
        moment,
        "sent",
        form.sent(),
        `version ${theirs ? "2" : "1"}: ELECTRICITY reading ${ELECTRICITY.right}`,
      );
      form.answer();
      await settle();
      report.saysNot(moment, notSaved(ELECTRICITY));
      report.says(moment, notSaved(WATER));
      report.asks(moment, false);
      cleanup();
    }

    // The same fault can show in two cases that differ only in the button pressed later.
    expect([...new Set(report.problems)].join("\n")).toBe("");
  });

  it("TEST-FE-2988 (UX-42, UX-45, DL-426, T123) Joint Inspection: what the page says is true after no clear answer, a refusal, a failed read or somebody else's Finish, and it names the photo, signature, removal or Finish it is about", async () => {
    await effectsAreLate();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (give) => {
        give(new Blob(["x"], { type: "image/png" }));
      },
    );
    const report = collect();
    const LEAVE_OUT = "Do not save these changes";
    const LIST = "These changes wait on this form:";
    const CHANGED = "Someone changed this inspection meanwhile.";
    const FINISHED = "This inspection is finished.";
    const SAVED_NOW = "(saved now:";
    const NOT_READ = "It could not be read again.";
    const BED_PHOTO = "Bedroom · Bed, A photo";
    const refusedNamed = (name: string) => `This did not go through: ${name}.`;
    const THEIR_FINISH: Partial<JointInspection> = {
      status: "DONE",
      signatures: SIGNED,
      done_at: "2026-11-16T03:15:00Z",
      done_by: "Staff One",
    };
    type Form = ReturnType<typeof openForm>;

    const open = async (start = ROOMS) => {
      const form = openForm(start);
      await screen.findByRole("group", { name: "Lamp" });
      return form;
    };
    const toKeys = (moment: string) =>
      report.press(moment, "step 2", buttonIn("Steps", /Keys and meters$/));
    const sendPhoto = (moment: string, box: Control) => {
      if (report.isOn(moment, "the button for a photo", box)) choosePhoto(box);
    };
    const leave = async (box: Control) => {
      act(() => {
        box?.blur();
      });
      await settle();
    };
    /** Types in the box of the Electricity meter and leaves it. */
    const typeReading = async (moment: string, value: string) => {
      const box = () => readingOf(ELECTRICITY.name);
      report.type(moment, "Meter reading", box(), value, "cursor");
      await leave(box());
    };
    /** After `holdReads`: each read fails, also a second one that follows by itself. */
    const failReads = async (form: Form) => {
      for (let turn = 0; turn < 2; turn += 1) {
        form.endReads("fail");
        form.holdReads();
        await settle();
      }
    };
    /** "Try again", and its read works. */
    const tryAgain = async (form: Form, moment: string) => {
      const pressed = report.press(
        moment,
        "Try again",
        pageButton("Try again"),
      );
      await settle();
      form.endReads("work");
      await settle();
      return pressed;
    };

    // My change was saved, only its answer was lost, and somebody else finished the inspection. It
    // is in the inspection, so the list does not have it, and the app knows that it was saved.
    for (const [what, behind] of [
      ["mark", true],
      ["mark", false],
      ["meter reading", false],
    ] as const) {
      const moment = `my ${what} saved without an answer, then their Finish, ${behind ? "a note behind it" : "nothing else waits"}`;
      const form = await open();
      if (what === "mark")
        report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      else {
        toKeys(moment);
        await typeReading(moment, "1200");
      }
      if (behind)
        report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
      await settle();
      form.loseAnswer();
      form.changeElsewhere({
        ...THEIR_FINISH,
        // The server writes 1200 as "1200.000000".
        ...(what === "mark"
          ? {}
          : {
              meters: ROOMS.meters.map((meter) => ({
                ...meter,
                reading: "1200.000000",
              })),
            }),
      });
      await settle();
      report.equal(
        moment,
        "the list of changes has",
        listed().join(" | "),
        behind ? "Bedroom · Bed, Note: Leg loose (saved now: —)" : "",
      );
      report.saysNot(moment, NOT_KNOWN_START);
      report.says(moment, behind ? NOT_IN_IT : FINISHED);
      if (!behind) report.saysNot(moment, NOT_IN_IT);
      report.asks(moment, behind);
      cleanup();
    }

    // The list says what is saved now only after a read that worked.
    {
      let moment = "a refused mark, while the read still runs";
      const form = await open();
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      form.changeElsewhere({
        lines: ROOMS.lines.map((entry) =>
          entry.line_id === "Lamp" ? { ...entry, result: "BROKEN" } : entry,
        ),
      });
      form.holdReads();
      form.refuse(new JointError(412));
      await settle();
      report.says(moment, "Bedroom · Lamp: Good");
      report.saysNot(moment, SAVED_NOW);
      moment = "a refused mark, after the read failed";
      await failReads(form);
      report.says(moment, NOT_READ);
      report.says(moment, "Bedroom · Lamp: Good");
      report.saysNot(moment, SAVED_NOW);
      moment = "a refused mark, after Try again";
      if (await tryAgain(form, moment))
        report.equal(
          moment,
          "the list of changes has",
          listed().join(" | "),
          "Bedroom · Lamp: Good (saved now: Broken)",
        );
      cleanup();
    }

    // Each step that is not in the list is named in the message.
    const toSign = (moment: string) =>
      report.press(moment, "Sign", buttonIn("Steps", /Sign$/));
    const sign = (moment: string, label: string) => {
      toSign(moment);
      const pad = screen.queryByRole("img", { name: label });
      if (!pad) {
        report.say(moment, `the box "${label}" is not on the page`);
        return;
      }
      fireEvent.pointerDown(pad);
      fireEvent.pointerUp(pad);
      report.press(moment, "Save signature", pageButton("Save signature"));
    };
    interface NamedStep {
      /** How `othersSent()` names it. */
      sent: string;
      /** How the page names it. */
      name: string;
      start: JointInspection;
      send: (moment: string) => void;
    }
    const linePhoto: NamedStep = {
      sent: "PHOTO",
      name: BED_PHOTO,
      start: ROOMS,
      send: (moment) => {
        sendPhoto(moment, photoBoxOf("Bed"));
      },
    };
    const meterPhoto: NamedStep = {
      sent: "ELECTRICITY",
      name: "Electricity meter, A photo",
      start: ROOMS,
      send: (moment) => {
        toKeys(moment);
        sendPhoto(moment, screen.queryByLabelText("Photo of the meter"));
      },
    };
    const tenantSignature: NamedStep = {
      sent: "TENANT_SIGNATURE",
      name: TENANT_SIGNATURE_NAME,
      start: READY,
      send: (moment) => {
        sign(moment, "Tenant signs here");
      },
    };
    const staffSignature: NamedStep = {
      sent: "STAFF_SIGNATURE",
      name: "The staff member's signature",
      start: { ...READY, signatures: { tenant: SIGNED.tenant, staff: null } },
      send: (moment) => {
        sign(moment, "Staff member signs here");
      },
    };
    const removal: NamedStep = {
      sent: "removal",
      name: "Bedroom · Bed, Remove photo",
      start: READY,
      send: (moment) => {
        report.press(moment, "Remove photo 1", pageButton("Remove photo 1"));
        report.press(moment, "Remove", pageButton("Remove"));
      },
    };
    const finish: NamedStep = {
      sent: "Finish",
      name: "Finish",
      start: { ...READY, signatures: SIGNED },
      send: (moment) => {
        toSign(moment);
        report.press(moment, "Finish", pageButton("Finish"));
      },
    };
    /** The photos folder is not set up: the server says why, and it kept nothing. The reason comes
     * in the envelope that `namedRefusal` reads. */
    const reason = namedRefusal({
      error: {
        code: "INSPECTION_FILES_NOT_SET_UP",
        message: "The inspection files folder is not set up",
      },
    });
    const noFolder = () =>
      new JointError(503, reason?.message ?? null, reason?.code ?? null);
    const FOLDER =
      "The app cannot keep photos yet. Ask the Owner to set up the photos folder.";
    const REASON = "The reason of the server.";
    const signatures = [tenantSignature, staffSignature];
    const all = [linePhoto, meterPhoto, ...signatures, removal, finish];
    for (const { steps, how, error, says } of [
      {
        steps: all,
        how: "with no answer",
        error: () => new JointError(),
        says: null,
      },
      {
        steps: all,
        how: "with a 503",
        error: () => new JointError(503),
        says: null,
      },
      {
        steps: [...signatures, removal, finish],
        how: "refused with a 412",
        error: () => new JointError(412),
        says: (name) => [refusedNamed(name), CHANGED],
      },
      {
        steps: signatures,
        how: "refused with a 422",
        error: () => new JointError(422, REASON),
        says: (name) => [`${refusedNamed(name)} ${REASON}`],
      },
      {
        steps: [linePhoto, tenantSignature],
        how: "refused with a 503 that names the photos folder",
        error: noFolder,
        says: (name) => [`${refusedNamed(name)} ${FOLDER}`],
      },
    ] satisfies {
      steps: NamedStep[];
      how: string;
      error: () => JointError;
      /** What the page says. Null: that it is not known. */
      says: ((name: string) => string[]) | null;
    }[])
      for (const { sent, name, start, send } of steps) {
        const moment = `${sent} ${how}`;
        const form = await open(start);
        send(moment);
        await settle();
        const refusal = error();
        if (refusal.status === 412) form.changeElsewhere({});
        form.refuse(refusal);
        await settle();
        if (says === null) report.saysNotKnown(moment, name);
        else {
          for (const words of says(name)) report.says(moment, words);
          report.saysNot(moment, NOT_KNOWN_START);
        }
        report.equal(moment, "other steps sent", form.othersSent(), sent);
        cleanup();
      }

    // The sentence about the photo stays when another message comes, and when another step works.
    // It goes when the same photo is sent again.
    {
      let moment =
        "a photo with no clear answer, their note came with the read";
      let form = await open();
      linePhoto.send(moment);
      await settle();
      const room = () => noteOf("The room itself");
      report.type(moment, "Note", room(), "my text", "cursor");
      form.changeElsewhere({
        lines: ROOMS.lines.map((entry) =>
          entry.line_id === "Room" ? { ...entry, note: "their text" } : entry,
        ),
      });
      form.refuse(new JointError(503));
      await settle();
      report.says(moment, NOT_KNOWN_START);
      moment = `${moment}, then the box is left`;
      await leave(room());
      report.says(moment, CHANGED);
      report.says(moment, NOT_KNOWN_START);
      report.saysNotKnown(moment, BED_PHOTO);
      cleanup();

      moment = "a photo with no clear answer, then a mark is saved";
      form = await open();
      linePhoto.send(moment);
      await settle();
      form.refuse(new JointError(503));
      await settle();
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      form.answer();
      await settle();
      report.equal(moment, "sent", form.sent(), "version 1: Lamp result GOOD");
      report.says(moment, NOT_KNOWN_START);
      moment = `${moment}, and the same photo is sent again`;
      linePhoto.send(moment);
      await settle();
      form.answer();
      await settle();
      report.equal(
        moment,
        "other steps sent",
        form.othersSent(),
        "PHOTO, PHOTO",
      );
      report.saysNot(moment, NOT_KNOWN_START);
      cleanup();
    }

    // The photo is removed, and only the read after it fails.
    {
      let moment = "a photo is removed and the read after it fails";
      const form = await open(removal.start);
      removal.send(moment);
      await settle();
      form.holdReads();
      form.answer();
      await settle();
      await failReads(form);
      report.says(moment, "The photo is removed: Bedroom · Bed.");
      report.says(moment, NOT_READ);
      report.saysNot(moment, NOT_KNOWN_START);
      moment = `${moment}, after Try again`;
      if (await tryAgain(form, moment)) {
        report.saysNot(moment, NOT_READ);
        report.saysNot(moment, NOT_KNOWN_START);
        if (pageButton("Remove photo 1"))
          report.say(moment, "the photo is still on the page");
      }
      report.equal(moment, "other steps sent", form.othersSent(), "removal");
      cleanup();
    }

    // Finish worked, only its answer was lost: the read shows the inspection as finished.
    for (const how of ["at once", "after Try again"]) {
      const moment = `Finish saved without an answer, read ${how}`;
      const form = await open(finish.start);
      finish.send(moment);
      await settle();
      if (how === "after Try again") form.holdReads();
      form.loseAnswer();
      await settle();
      if (how === "after Try again") {
        await failReads(form);
        report.saysNotKnown(`${moment}, before it`, "Finish");
        await tryAgain(form, moment);
      }
      report.says(moment, "JI000001 is done.");
      report.saysNot(moment, NOT_KNOWN_START);
      report.equal(moment, "other steps sent", form.othersSent(), "Finish");
      report.asks(moment, false);
      cleanup();
    }

    // My reading was saved, only its answer was lost, and I typed on in the same box. The new read
    // brings my own reading: the corrected one is sent, and nobody else is named. A reading of
    // somebody else, which is neither the old one nor mine, still asks.
    for (const how of ["at once", "after Try again", "theirs"]) {
      const theirs = how === "theirs";
      let moment = theirs
        ? "my reading got no answer and somebody else wrote another one"
        : `my reading saved without an answer, a wrong one typed, read ${how}`;
      const form = await open();
      toKeys(moment);
      await typeReading(moment, "12");
      const first = "version 1: ELECTRICITY reading 12";
      report.equal(moment, "sent", form.sent(), first);
      await typeReading(moment, ELECTRICITY.wrong);
      if (how === "after Try again") form.holdReads();
      form.loseAnswer();
      if (theirs)
        form.changeElsewhere({
          meters: ROOMS.meters.map((meter) => ({
            ...meter,
            reading: ELECTRICITY.theirs,
          })),
        });
      await settle();
      if (how === "after Try again") {
        await failReads(form);
        await tryAgain(form, moment);
      }
      report.press(moment, LEAVE_OUT, pageButton(LEAVE_OUT));
      await settle();
      report.holds(moment, readingOf(ELECTRICITY.name), ELECTRICITY.wrong);
      moment = `${moment}, then corrected`;
      await typeReading(moment, ELECTRICITY.right);
      report.equal(
        moment,
        "sent",
        form.sent(),
        theirs
          ? first
          : `${first}; version 2: ELECTRICITY reading ${ELECTRICITY.right}`,
      );
      report.equal(
        moment,
        "the list of changes has",
        listed().join(" | "),
        theirs
          ? `Electricity meter, Meter reading: ${ELECTRICITY.right} (saved now: ${ELECTRICITY.theirs})`
          : "",
      );
      if (theirs) report.says(moment, CHANGED);
      else report.saysNot(moment, CHANGED);
      cleanup();
    }

    // Somebody else finishes while a reading in a wrong form is in its box. The box is gone, so the
    // page moves to the message that names the reading, and does not ask for a number any more.
    const WRONG_NAMED = `Not saved: Electricity meter, Meter reading: ${ELECTRICITY.wrong}.`;
    for (const carrier of ["the answer of a save", "a refused save"]) {
      const moment = `a wrong reading in the box, their Finish came with ${carrier}`;
      const form = await open();
      toKeys(moment);
      report.type(
        moment,
        "Door keys",
        screen.queryByLabelText("Door keys"),
        "2",
      );
      await settle();
      report.type(
        moment,
        "Meter reading",
        readingOf(ELECTRICITY.name),
        ELECTRICITY.wrong,
        "cursor",
      );
      if (carrier === "a refused save") {
        form.changeElsewhere(THEIR_FINISH);
        form.refuse(
          new JointError(
            409,
            "This Joint Inspection is finished and cannot change",
          ),
        );
      } else {
        const own = savedWith(ROOMS, form.saves[0] ?? {});
        form.answer({ ...own, ...THEIR_FINISH, version: own.version + 1 });
      }
      await settle();
      if (readingOf(ELECTRICITY.name))
        report.say(moment, "the box is still there: this measures nothing");
      report.says(moment, `${WRONG_NAMED} ${FINISHED}`);
      report.saysNot(moment, "Write the number on the meter");
      const place = document.activeElement;
      if (
        place === null ||
        place === document.body ||
        !plain(place).includes(WRONG_NAMED)
      )
        report.say(
          moment,
          "the cursor is not on the message that names the reading",
        );
      cleanup();
    }

    // One button closes the whole message. "Do not save these changes" is only for the list.
    {
      let moment = "a wrong reading was named";
      const form = await open();
      toKeys(moment);
      await typeReading(moment, ELECTRICITY.wrong);
      report.press(moment, "step 1", buttonIn("Steps", /Rooms/));
      await settle();
      report.says(moment, WRONG_NAMED);
      report.isOn(moment, "the button Close", pageButton("Close"));
      moment = `${moment}, a photo got no clear answer, after "${LEAVE_OUT}"`;
      linePhoto.send(moment);
      report.type(moment, "Note of Bed", noteOf("Bed"), "Leg loose");
      await settle();
      form.refuse(new JointError(503));
      await settle();
      report.press(moment, LEAVE_OUT, pageButton(LEAVE_OUT));
      await settle();
      report.saysNot(moment, LIST);
      report.says(moment, WRONG_NAMED);
      report.saysNotKnown(moment, BED_PHOTO);
      const closes = screen.queryAllByRole("button", { name: "Close" });
      if (closes.length > 1)
        report.say(
          moment,
          `the page has ${String(closes.length)} buttons Close, want 1`,
        );
      if (report.press(moment, "Close", closes[0])) {
        await settle();
        moment = `${moment} and Close`;
        report.saysNot(moment, WRONG_NAMED);
        report.saysNot(moment, NOT_KNOWN_START);
        report.asks(moment, false);
      }
      report.equal(moment, "sent", form.sent(), "");
      cleanup();
    }

    expect([...new Set(report.problems)].join("\n")).toBe("");
  });

  it("TEST-FE-2990 (UX-45, DL-428, T123) Joint Inspection: a step that the server does only after its answer was lost is not called refused or somebody else's change, cleared signatures and a finished inspection are always said, and the list names each tick and meter photo that a change takes away", async () => {
    await effectsAreLate();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (give) => {
        give(new Blob(["x"], { type: "image/png" }));
      },
    );
    const report = collect();
    const SAVE = "Save these changes";
    const LEAVE_OUT = "Do not save these changes";
    const LIST = "These changes wait on this form:";
    /** Somebody else's change. */
    const CHANGED = "Someone changed this inspection meanwhile.";
    /** It can be my own change: nobody is named. */
    const CHANGED_SINCE =
      "This inspection has changed since the app last read it.";
    const FINISHED = "This inspection is finished.";
    const DONE = "JI000001 is done.";
    const FINISH_REFUSED = "This did not go through: Finish.";
    const SIGN_AGAIN =
      "A change after signing clears both signatures. Sign again.";
    const METER_PHOTO = "Electricity meter, A photo";
    const REPLACES = "(it replaces the photo that is saved now)";
    const BOTH_SIGNED: JointInspection = { ...READY, signatures: SIGNED };
    const THEIR_FINISH: Partial<JointInspection> = {
      status: "DONE",
      signatures: SIGNED,
      done_at: "2026-11-16T03:15:00Z",
      done_by: "Staff One",
    };
    const isFinished = () =>
      new JointError(
        409,
        "This Joint Inspection is finished and cannot change",
      );
    type Form = ReturnType<typeof openForm>;

    const open = async (start = ROOMS) => {
      const form = openForm(start);
      await screen.findByRole("group", { name: "Lamp" });
      return form;
    };
    const toRooms = (moment: string) =>
      report.press(moment, "step 1", buttonIn("Steps", /Rooms/));
    const toKeys = (moment: string) =>
      report.press(moment, "step 2", buttonIn("Steps", /Keys and meters$/));
    const toSign = (moment: string) =>
      report.press(moment, "step 3", buttonIn("Steps", /Sign$/));
    const sendPhoto = (moment: string, box: Control) => {
      if (report.isOn(moment, "the button for a photo", box)) choosePhoto(box);
    };
    const sendMeterPhoto = (moment: string) => {
      sendPhoto(moment, screen.queryByLabelText("Photo of the meter"));
    };
    const removePhoto = (moment: string) => {
      report.press(moment, "Remove photo 1", pageButton("Remove photo 1"));
      report.press(moment, "Remove", pageButton("Remove"));
    };
    const pressFinish = async (moment: string) => {
      report.press(moment, "Finish", pageButton("Finish"));
      await settle();
    };
    const sign = async (moment: string, label: string) => {
      const pad = screen.queryByRole("img", { name: label });
      if (!pad) {
        report.say(moment, `the box "${label}" is not on the page`);
        return;
      }
      fireEvent.pointerDown(pad);
      fireEvent.pointerUp(pad);
      report.press(moment, "Save signature", pageButton("Save signature"));
      await settle();
    };
    /** After `holdReads`: each read fails, also a second one that follows by itself. */
    const failReads = async (form: Form) => {
      for (let turn = 0; turn < 2; turn += 1) {
        form.endReads("fail");
        form.holdReads();
        await settle();
      }
    };
    /** "Try again", and its read works. */
    const tryAgain = async (form: Form, moment: string) => {
      report.press(moment, "Try again", pageButton("Try again"));
      await settle();
      form.endReads("work");
      await settle();
    };

    // Finish got no clear answer and the read still showed a Draft. Then the server did it.
    for (const news of [
      "a second Finish",
      "a second Finish, its read fails",
      "a mark",
    ]) {
      let moment = `Finish done late, the news comes with ${news}`;
      const form = await open(BOTH_SIGNED);
      toSign(moment);
      await pressFinish(moment);
      const finishNow = form.loseUntilLater();
      await settle();
      report.saysNotKnown(`${moment}, before it`, "Finish");
      finishNow();
      if (news === "a mark") {
        toRooms(moment);
        report.press(moment, "Broken of Lamp", markOf("Lamp", "Broken"));
        await settle();
      } else await pressFinish(moment);
      if (news === "a second Finish, its read fails") form.holdReads();
      form.refuse(isFinished());
      await settle();
      if (news === "a second Finish, its read fails") {
        await failReads(form);
        report.saysNot(moment, FINISH_REFUSED);
        report.saysNotKnown(moment, "Finish");
        moment = `${moment}, after Try again`;
        await tryAgain(form, moment);
      }
      report.says(moment, DONE);
      report.saysNot(moment, FINISH_REFUSED);
      report.saysNot(moment, NOT_KNOWN_START);
      report.equal(
        moment,
        "the list of changes has",
        listed().join(" | "),
        news === "a mark" ? "Bedroom · Lamp: Broken (saved now: Good)" : "",
      );
      cleanup();
    }

    // Passes on the old code too, and must stay so: no Finish of mine was lost, so this one is
    // refused.
    {
      const moment = "their Finish, then my first Finish";
      const form = await open(BOTH_SIGNED);
      toSign(moment);
      form.changeElsewhere(THEIR_FINISH);
      await pressFinish(moment);
      form.refuse(isFinished());
      await settle();
      report.says(moment, FINISH_REFUSED);
      report.saysNot(moment, DONE);
      cleanup();
    }

    // My change got no clear answer and the read still showed the old value. Then the server saved
    // it, so "Save these changes" is refused because of my own change.
    for (const [what, how] of [
      ["mark", "at once"],
      ["note", "at once"],
      ["mark with a note behind it", "after Try again"],
    ] as const) {
      const start = `my ${what} saved late, then "${SAVE}"`;
      const form = await open();
      if (what !== "note")
        report.press(start, "Good of Lamp", markOf("Lamp", "Good"));
      if (what !== "mark")
        report.type(start, "Note of Bed", noteOf("Bed"), "Leg loose");
      await settle();
      const saveNow = form.loseUntilLater();
      await settle();
      saveNow();
      report.press(start, SAVE, pageButton(SAVE));
      await settle();
      form.holdReads();
      form.refuse(new JointError(412));
      await settle();
      const nobodyNamed = (moment: string) => {
        report.says(moment, CHANGED_SINCE);
        report.saysNot(moment, CHANGED);
      };
      nobodyNamed(`${start}, while the read runs`);
      if (how === "after Try again") {
        await failReads(form);
        nobodyNamed(`${start}, after the read failed`);
        await tryAgain(form, start);
      } else {
        form.endReads("work");
        await settle();
      }
      nobodyNamed(`${start}, read ${how}`);
      const moment = `${start}, pressed once more`;
      report.press(moment, SAVE, pageButton(SAVE));
      for (let saved = 0; saved < 2; saved += 1) {
        await settle();
        form.answer();
      }
      await settle();
      for (const words of [LIST, CHANGED, CHANGED_SINCE])
        report.saysNot(moment, words);
      report.asks(moment, false);
      cleanup();
    }

    // Passes on the old code too, and must stay so: the read has more than my own change.
    {
      const moment = `my mark saved late and their note, then "${SAVE}"`;
      const form = await open();
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      const saveNow = form.loseUntilLater();
      await settle();
      saveNow();
      form.changeElsewhere(
        withBed(savedWith(ROOMS, form.saves[0] ?? {}), { note: "their text" }),
      );
      report.press(moment, SAVE, pageButton(SAVE));
      await settle();
      form.refuse(new JointError(412));
      await settle();
      report.says(moment, CHANGED);
      report.saysNot(moment, CHANGED_SINCE);
      cleanup();
    }

    // My own later save that worked settles what was lost before it: the version is higher now, so
    // the server can not do the lost step any more. What comes after that is somebody else's.
    /** The step on its way gets no clear answer and is not in the read. The next press saves it. */
    const saveAtNextPress = async (form: Form, moment: string) => {
      form.refuse(new JointError(503));
      await settle();
      report.press(moment, SAVE, pageButton(SAVE));
      await settle();
      form.answer();
      await settle();
      report.saysNot(`${moment}, right after that`, LIST);
    };

    // Good of Lamp was lost, then saved, and I corrected it to Broken. Their change comes with the
    // answer of a photo while Missing of Lamp waits. The second case passes without the rule too.
    for (const { theirs, savedNow, change } of [
      {
        theirs: "the same mark as my lost one",
        savedNow: "Good",
        change: (first: JointChanges) => ({
          lines: savedWith(ROOMS, first).lines,
        }),
      },
      {
        theirs: "a note",
        savedNow: "Broken",
        change: (first: JointChanges, second: JointChanges) =>
          withBed(savedWith(savedWith(ROOMS, first), second), {
            note: "their text",
          }),
      },
    ]) {
      const moment = `my lost mark saved at the next press and then corrected, their change is ${theirs}, a mark of mine waits`;
      const form = await open();
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      await saveAtNextPress(form, moment);
      report.press(moment, "Broken of Lamp", markOf("Lamp", "Broken"));
      await settle();
      form.answer();
      await settle();
      sendPhoto(moment, photoBoxOf("The room itself"));
      await settle();
      report.press(moment, "Missing of Lamp", markOf("Lamp", "Missing"));
      await settle();
      const [first = {}, , second = {}] = form.saves;
      form.changeElsewhere(change(first, second));
      const before = form.sent();
      form.answer();
      await settle();
      report.equal(moment, "sent", form.sent(), before);
      report.says(moment, CHANGED);
      report.equal(
        moment,
        "the list of changes has",
        listed().join(" | "),
        `Bedroom · Lamp: Missing (saved now: ${savedNow})`,
      );
      cleanup();
    }

    // The same for a text that I still type when their change comes.
    for (const box of BOXES) {
      const moment = `my lost ${box.name} saved at the next press and then corrected, theirs is the same as my lost one, it came while I typed on, box left`;
      // A third text of mine. It is not somebody else's here.
      const last = box.theirs;
      const form = await open();
      if (box.inKeys) toKeys(moment);
      report.type(moment, box.name, box.find(), box.first);
      await settle();
      await saveAtNextPress(form, moment);
      report.type(moment, box.name, box.find(), box.mine);
      await settle();
      form.answer();
      await settle();
      if (box.inKeys) sendMeterPhoto(moment);
      else sendPhoto(moment, photoBoxOf("The room itself"));
      await settle();
      report.type(moment, box.name, box.find(), last, "cursor");
      const { lines, keys, meters } = savedWith(ROOMS, form.saves[0] ?? {});
      form.changeElsewhere({ lines, keys, meters });
      const before = form.sent();
      form.answer();
      await settle();
      report.holds(moment, box.find(), last);
      act(() => {
        box.find()?.blur();
      });
      await settle();
      report.equal(moment, "sent", form.sent(), before);
      report.says(moment, CHANGED);
      report.equal(
        moment,
        "the list of changes has",
        listed().join(" | "),
        `${box.listed}: ${last} (saved now: ${box.first})`,
      );
      cleanup();
    }

    // My first Finish was lost, and then a mark of mine was saved. So the inspection was finished by
    // somebody else, and my second Finish is refused.
    {
      const moment =
        "my lost Finish, then my mark saved and both signed again, their Finish, then my second Finish";
      const form = await open(BOTH_SIGNED);
      toSign(moment);
      await pressFinish(moment);
      form.refuse(new JointError(503));
      await settle();
      report.saysNotKnown(`${moment}, after the first one`, "Finish");
      toRooms(moment);
      report.press(moment, "Missing of Bed", markOf("Bed", "Missing"));
      await settle();
      form.answer();
      await settle();
      toSign(moment);
      for (const label of ["Tenant signs here", "Staff member signs here"]) {
        await sign(moment, label);
        form.answer();
        await settle();
      }
      form.changeElsewhere(THEIR_FINISH);
      await pressFinish(moment);
      report.equal(
        moment,
        "other steps sent",
        form.othersSent(),
        "Finish, TENANT_SIGNATURE, STAFF_SIGNATURE, Finish",
      );
      form.refuse(isFinished());
      await settle();
      report.says(moment, FINISH_REFUSED);
      report.saysNot(moment, DONE);
      report.saysNot(moment, NOT_KNOWN_START);
      cleanup();
    }

    // Nothing of mine is unclear any more, so a refused save names somebody else at once.
    {
      const start =
        "my lost mark saved at the next press, their note, then my next mark is refused";
      const form = await open();
      report.press(start, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      await saveAtNextPress(form, start);
      form.changeElsewhere(
        withBed(savedWith(ROOMS, form.saves[0] ?? {}), { note: "their text" }),
      );
      report.press(start, "Good of Chair", markOf("Chair", "Good"));
      await settle();
      form.holdReads();
      form.refuse(new JointError(412));
      await settle();
      const theyAreNamed = (moment: string) => {
        report.says(moment, CHANGED);
        report.saysNot(moment, CHANGED_SINCE);
      };
      theyAreNamed(`${start}, while the read runs`);
      await failReads(form);
      theyAreNamed(`${start}, after the read failed`);
      const moment = `${start}, after Try again`;
      await tryAgain(form, moment);
      theyAreNamed(moment);
      cleanup();
    }

    // My own late text comes with the answer of a photo, while I type on in the same box.
    for (const box of BOXES) {
      const moment = `my own ${box.name} saved late came with the answer of a photo while I typed on, box left`;
      const form = await open();
      if (box.inKeys) toKeys(moment);
      report.type(moment, box.name, box.find(), box.first);
      await settle();
      const saveNow = form.loseUntilLater();
      await settle();
      report.press(moment, LEAVE_OUT, pageButton(LEAVE_OUT));
      await settle();
      saveNow();
      if (box.inKeys) sendMeterPhoto(moment);
      else sendPhoto(moment, photoBoxOf("The room itself"));
      await settle();
      report.type(moment, box.name, box.find(), box.mine, "cursor");
      form.answer();
      await settle();
      report.holds(moment, box.find(), box.mine);
      act(() => {
        box.find()?.blur();
      });
      await settle();
      report.equal(moment, "the list of changes has", listed().join(" | "), "");
      report.saysNot(moment, CHANGED);
      report.equal(
        moment,
        "sent",
        form.sent(),
        `version 1: ${box.sent} ${box.first}; version 2: ${box.sent} ${box.mine}`,
      );
      cleanup();
    }

    // Both had signed, and only a read shows that the signatures are gone.
    {
      const moment =
        "signed by both, a photo removed, its read failed, after Try again";
      const form = await open(BOTH_SIGNED);
      removePhoto(moment);
      await settle();
      form.holdReads();
      form.answer();
      await settle();
      await failReads(form);
      await tryAgain(form, moment);
      report.says(moment, SIGN_AGAIN);
      cleanup();
    }
    {
      const moment = "signed by both, a mark saved without an answer";
      const form = await open(BOTH_SIGNED);
      report.press(moment, "Broken of Lamp", markOf("Lamp", "Broken"));
      await settle();
      form.loseAnswer();
      await settle();
      report.says(moment, SIGN_AGAIN);
      cleanup();
    }

    // "Sign again" is said until both have signed again, and not longer.
    {
      let moment = "signed by both, then the door keys changed";
      const form = await open(BOTH_SIGNED);
      toKeys(moment);
      report.type(
        moment,
        "Door keys",
        screen.queryByLabelText("Door keys"),
        "2",
      );
      await settle();
      form.answer();
      await settle();
      report.says(moment, SIGN_AGAIN);
      toSign(moment);
      moment = `${moment}, the tenant signed again`;
      await sign(moment, "Tenant signs here");
      form.answer();
      await settle();
      report.says(moment, SIGN_AGAIN);
      moment = `${moment}, and the staff member too`;
      await sign(moment, "Staff member signs here");
      form.answer();
      await settle();
      report.isOn(moment, "the button Finish", pageButton("Finish"));
      report.saysNot(moment, SIGN_AGAIN);
      cleanup();
    }

    // The inspection is finished and nothing of mine is left in the list: the page says why, after
    // any step. What is not known of a photo, a removal or a signature stays above it.
    for (const { what, name, start, send } of [
      {
        what: "photo",
        name: "Bedroom · Bed, A photo",
        start: ROOMS,
        send: (moment) => {
          sendPhoto(moment, photoBoxOf("Bed"));
          return Promise.resolve();
        },
      },
      {
        what: "photo removal",
        name: "Bedroom · Bed, Remove photo",
        start: READY,
        send: (moment) => {
          removePhoto(moment);
          return Promise.resolve();
        },
      },
      {
        what: "signature",
        name: TENANT_SIGNATURE_NAME,
        start: READY,
        send: (moment) => {
          toSign(moment);
          return sign(moment, "Tenant signs here");
        },
      },
    ] satisfies {
      what: string;
      name: string;
      start: JointInspection;
      send: (moment: string) => Promise<void>;
    }[]) {
      const moment = `my ${what} with no clear answer, then their Finish`;
      const form = await open(start);
      await send(moment);
      await settle();
      form.changeElsewhere(THEIR_FINISH);
      form.refuse(new JointError(503));
      await settle();
      report.says(moment, FINISHED);
      report.saysNot(moment, NOT_IN_IT);
      report.saysNotKnown(moment, name);
      cleanup();
    }
    {
      const moment = "my mark refused, their Finish has the same mark";
      const form = await open();
      report.press(moment, "Good of Lamp", markOf("Lamp", "Good"));
      await settle();
      const { lines } = savedWith(ROOMS, form.saves[0] ?? {});
      form.changeElsewhere({ ...THEIR_FINISH, lines });
      form.refuse(isFinished());
      await settle();
      report.says(moment, FINISHED);
      report.saysNot(moment, NOT_IN_IT);
      report.asks(moment, false);
      cleanup();
    }

    // The server takes both ticks off at Good, and "Caused by a pet" with "Tenant caused". The list
    // names each tick that goes, also one that somebody else set meanwhile.
    const GOOD_OF_BED = "Bedroom · Bed: Good (saved now: Broken)";
    const TICKS_GO =
      "Bedroom · Bed, Tenant caused: No (saved now: Yes) | Bedroom · Bed, Caused by a pet: No (saved now: Yes)";
    const ticked = (on: boolean) =>
      withBed(MOVE_OUT, { tenant_caused: on, pet_caused: on });
    for (const { name, before, what, control, want } of [
      {
        name: "Good waits, the line has both ticks",
        before: true,
        what: "Good of Bed",
        control: () => markOf("Bed", "Good"),
        want: `${GOOD_OF_BED} | ${TICKS_GO}`,
      },
      {
        name: "Good waits, somebody else set both ticks",
        before: false,
        what: "Good of Bed",
        control: () => markOf("Bed", "Good"),
        want: `${GOOD_OF_BED} | ${TICKS_GO}`,
      },
      {
        name: "Tenant caused taken off waits, the line has both ticks",
        before: true,
        what: "Tenant caused",
        control: () => tickOf("Bed", "Tenant caused"),
        want: TICKS_GO,
      },
    ]) {
      const form = await open({ ...MOVE_OUT, ...ticked(before) });
      report.press(name, what, control());
      await settle();
      form.changeElsewhere(ticked(true));
      form.refuse(new JointError(412));
      await settle();
      report.equal(name, "the list of changes has", listed().join(" | "), want);
      cleanup();
    }

    // A photo of a meter waits behind a count of keys that is refused.
    const THEIR_PHOTO: Partial<JointInspection> = {
      meters: ROOMS.meters.map((meter) => ({
        ...meter,
        photo: { file_id: "f-8", media_type: "image/jpeg" },
      })),
    };
    const photoWaits = async (
      moment: string,
      change: Partial<JointInspection>,
      error = new JointError(412),
    ) => {
      const form = await open();
      toKeys(moment);
      report.type(
        moment,
        "Door keys",
        screen.queryByLabelText("Door keys"),
        "2",
      );
      sendMeterPhoto(moment);
      await settle();
      form.changeElsewhere(change);
      form.refuse(error);
      await settle();
      return form;
    };
    /** The whole line of the list about the photo of the meter. */
    const photoListed = (moment: string, want: string) => {
      report.equal(
        moment,
        "the list names the photo as",
        screen
          .queryAllByRole("listitem")
          .map(plain)
          .filter((words) => words.startsWith(METER_PHOTO))
          .join(" | "),
        want,
      );
    };
    // These two pass on the old code too, and must stay so: nothing is replaced.
    for (const [moment, change, error] of [
      ["a meter photo waits, the meter has none", {}, new JointError(412)],
      [
        "a meter photo waits, their photo and their Finish came",
        { ...THEIR_PHOTO, ...THEIR_FINISH },
        isFinished(),
      ],
    ] as const) {
      await photoWaits(moment, change, error);
      photoListed(moment, METER_PHOTO);
      cleanup();
    }
    {
      const start = "a meter photo waits, the meter has one now";
      const form = await photoWaits(start, THEIR_PHOTO);
      photoListed(start, `${METER_PHOTO} ${REPLACES}`);
      // The form knows of the saved photo now, and the next read does not work at once. What is
      // saved now is not known then (these two pass on the old code too).
      report.press(start, SAVE, pageButton(SAVE));
      await settle();
      form.changeElsewhere({});
      form.holdReads();
      form.refuse(new JointError(412));
      await settle();
      photoListed(`${start}, while the next read runs`, METER_PHOTO);
      await failReads(form);
      photoListed(`${start}, after the next read failed`, METER_PHOTO);
      const moment = `${start}, after Try again`;
      await tryAgain(form, moment);
      photoListed(moment, `${METER_PHOTO} ${REPLACES}`);
      cleanup();
    }

    // The line above the list about a meter photo goes when the same photo is done again. Both pass
    // on the old code too, and must stay so. The second one was sent while the meter had a photo,
    // and is done again when it has none: the line is found by the name of the step alone.
    for (const replaced of [false, true]) {
      let moment = `a meter photo with no clear answer, sent while the meter had ${replaced ? "one" : "none"}`;
      let form: Form;
      if (replaced) {
        form = await photoWaits(moment, THEIR_PHOTO);
        report.press(moment, SAVE, pageButton(SAVE));
        await settle();
        form.answer();
        await settle();
        form.changeElsewhere({ meters: ROOMS.meters });
      } else {
        form = await open();
        toKeys(moment);
        sendMeterPhoto(moment);
        await settle();
      }
      form.refuse(new JointError(503));
      await settle();
      report.saysNotKnown(moment, METER_PHOTO);
      moment = `${moment}, and done again`;
      sendMeterPhoto(moment);
      await settle();
      report.saysNot(moment, NOT_KNOWN_START);
      form.answer();
      await settle();
      report.saysNot(moment, NOT_KNOWN_START);
      report.equal(
        moment,
        "other steps sent",
        form.othersSent(),
        "ELECTRICITY, ELECTRICITY",
      );
      cleanup();
    }

    expect([...new Set(report.problems)].join("\n")).toBe("");
  });

  it("TEST-FE-2992 (UX-45, DL-430, T123) Joint Inspection: after a refused Finish or signature the cleared signatures show as gone, a photo that is gone is not called refused, and a later refusal does not hide that an earlier press is not known", async () => {
    await effectsAreLate();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (give) => {
        give(new Blob(["x"], { type: "image/png" }));
      },
    );
    const report = collect();
    const SAVE = "Save these changes";
    const LEAVE_OUT = "Do not save these changes";
    const CHANGED = "Someone changed this inspection meanwhile.";
    const READ_AGAIN = "It was read again.";
    const NOT_READ = "It could not be read again.";
    const NOT_SAVED = "This was not saved";
    const SIGN_AGAIN =
      "A change after signing clears both signatures. Sign again.";
    const REMOVAL = "Bedroom · Bed, Remove photo";
    const PHOTO_GONE =
      "The photo that you asked to remove is not in the inspection any more: Bedroom · Bed.";
    /** The words of the server. Only this 404 says that the photo is gone. */
    const NO_PHOTO = "the photo does not exist";
    const NO_INSPECTION = "the Joint Inspection does not exist";
    const BOTH_MUST_SIGN = "The tenant and the staff member must both sign";
    const TENANT_FIRST = "The tenant signs first";
    const refusedNamed = (name: string) => `This did not go through: ${name}.`;
    const BOTH_SIGNED: JointInspection = { ...READY, signatures: SIGNED };
    const photo = (file_id: string) => ({ file_id, media_type: "image/jpeg" });
    type Form = ReturnType<typeof openForm>;

    const open = async (start: JointInspection) => {
      const form = openForm(start);
      await screen.findByRole("group", { name: "Lamp" });
      return form;
    };
    const toRooms = (moment: string) =>
      report.press(moment, "step 1", buttonIn("Steps", /Rooms/));
    const toSign = (moment: string) =>
      report.press(moment, "step 3", buttonIn("Steps", /Sign$/));
    const mark = async (moment: string, name: string, result: string) => {
      report.press(moment, `${result} of ${name}`, markOf(name, result));
      await settle();
    };
    const pressSave = async (moment: string) => {
      report.press(moment, SAVE, pageButton(SAVE));
      await settle();
    };
    /** Always the first photo of the line. */
    const removePhoto = async (moment: string) => {
      report.press(moment, "Remove photo 1", pageButton("Remove photo 1"));
      report.press(moment, "Remove", pageButton("Remove"));
      await settle();
    };
    const pressFinish = async (moment: string) => {
      report.press(moment, "Finish", pageButton("Finish"));
      await settle();
    };
    const sign = async (moment: string, label: string) => {
      const pad = screen.queryByRole("img", { name: label });
      if (!pad) {
        report.say(moment, `the box "${label}" is not on the page`);
        return;
      }
      fireEvent.pointerDown(pad);
      fireEvent.pointerUp(pad);
      report.press(moment, "Save signature", pageButton("Save signature"));
      await settle();
    };
    const refuse = async (form: Form, status: number, words?: string) => {
      form.refuse(new JointError(status, words));
      await settle();
    };
    const answer = async (form: Form) => {
      form.answer();
      await settle();
    };
    /** After `holdReads`: each read fails, also a second one that follows by itself. */
    const failReads = async (form: Form) => {
      for (let turn = 0; turn < 2; turn += 1) {
        form.endReads("fail");
        form.holdReads();
        await settle();
      }
    };
    /** "Try again", and its read works. */
    const tryAgain = async (form: Form, moment: string) => {
      report.press(moment, "Try again", pageButton("Try again"));
      await settle();
      form.endReads("work");
      await settle();
    };
    /** The step on its way is refused and the read after it fails. `check` runs then, and once more
     * after "Try again". */
    const refuseAndNotRead = async (
      form: Form,
      moment: string,
      error: JointError,
      check: (moment: string) => void,
    ) => {
      form.holdReads();
      form.refuse(error);
      await settle();
      await failReads(form);
      report.says(`${moment}, its read failed`, NOT_READ);
      check(`${moment}, its read failed`);
      await tryAgain(form, moment);
      check(`${moment}, after Try again`);
    };

    // JIW-02. Both have signed, then somebody else changes the photos. The server clears both
    // signatures and the version stays, so Finish is refused with a 422.
    for (const { their, readFails } of [
      { their: "their new photo", readFails: false },
      { their: "their new photo", readFails: true },
      { their: "their removal of a photo", readFails: false },
    ]) {
      const start = `both signed, ${their}, Finish gets the 422`;
      const form = await open(BOTH_SIGNED);
      toSign(start);
      form.changePhotosElsewhere(({ line_id, photos }) =>
        their === "their new photo" && line_id === "Bed"
          ? [...photos, photo("f-8")]
          : [],
      );
      await pressFinish(start);
      form.holdReads();
      await refuse(form, 422, BOTH_MUST_SIGN);
      const finishIsOff = (moment: string) => {
        report.says(moment, `${refusedNamed("Finish")} ${BOTH_MUST_SIGN}`);
        report.isOff(moment, "the button Finish", pageButton("Finish"));
      };
      finishIsOff(`${start}, while the read runs`);
      let moment = `${start}, after the read`;
      if (readFails) {
        await failReads(form);
        report.says(`${start}, its read failed`, NOT_READ);
        finishIsOff(`${start}, its read failed`);
        moment = `${start}, after Try again`;
        await tryAgain(form, moment);
      } else {
        form.endReads("work");
        await settle();
      }
      finishIsOff(moment);
      report.says(moment, SIGN_AGAIN);
      // The version stayed, so the form cannot tell whose change it was.
      report.saysNot(moment, CHANGED);
      report.saysNot(moment, NOT_KNOWN_START);
      cleanup();
    }
    {
      const moment =
        "the tenant signed, their new photo, the staff signature gets the 422";
      const form = await open({
        ...READY,
        signatures: { tenant: SIGNED.tenant, staff: null },
      });
      toSign(moment);
      form.changePhotosElsewhere(({ photos }) => [...photos, photo("f-8")]);
      await sign(moment, "Staff member signs here");
      await refuse(form, 422, TENANT_FIRST);
      report.says(
        moment,
        `${refusedNamed("The staff member's signature")} ${TENANT_FIRST}`,
      );
      report.says(moment, SIGN_AGAIN);
      cleanup();
    }

    // JIW-01. The photo is gone: a 404 with the words of the server, or a read, says so.
    const photoIsGone = (moment: string) => {
      report.says(moment, PHOTO_GONE);
      report.saysNot(moment, refusedNamed(REMOVAL));
      report.saysNot(moment, NOT_KNOWN_START);
    };
    for (const { first, readFails } of [
      { first: "my lost removal done late", readFails: false },
      { first: "my lost removal done late", readFails: true },
      { first: "their removal", readFails: false },
    ]) {
      const moment = `${first}, then my Remove gets the 404`;
      const form = await open(READY);
      if (first === "their removal") form.changePhotosElsewhere(() => []);
      else {
        await removePhoto(moment);
        const removeNow = form.loseUntilLater();
        await settle();
        // Passes on the old code too, and must stay so: the photo is still there.
        report.saysNotKnown(`${moment}, before it`, REMOVAL);
        report.saysNot(`${moment}, before it`, PHOTO_GONE);
        removeNow();
      }
      await removePhoto(moment);
      if (readFails)
        await refuseAndNotRead(
          form,
          moment,
          new JointError(404, NO_PHOTO),
          photoIsGone,
        );
      else {
        await refuse(form, 404, NO_PHOTO);
        photoIsGone(moment);
      }
      if (pageButton("Remove photo 1"))
        report.say(moment, "the photo is still on the page");
      cleanup();
    }
    for (const how of ["at once", "after Try again"]) {
      const moment = `my removal done, only its answer lost, read ${how}`;
      const form = await open(READY);
      await removePhoto(moment);
      if (how === "after Try again") form.holdReads();
      form.loseAnswer();
      await settle();
      if (how === "after Try again") {
        await failReads(form);
        // Passes on the old code too, and must stay so: no read says yet that the photo is gone.
        report.saysNotKnown(`${moment}, before it`, REMOVAL);
        report.saysNot(`${moment}, before it`, PHOTO_GONE);
        await tryAgain(form, moment);
      }
      photoIsGone(moment);
      cleanup();
    }

    // A 404 with other words, or with none, does not say that the photo is gone. Both pass on the
    // old code too, and must stay so: nothing was lost before, so the removal is refused.
    for (const words of [NO_INSPECTION, null]) {
      const moment = `my first Remove gets a 404 ${words === null ? "without words" : `"${words}"`}`;
      const form = await open(READY);
      await removePhoto(moment);
      await refuseAndNotRead(
        form,
        moment,
        new JointError(404, words),
        (now) => {
          report.says(now, refusedNamed(REMOVAL));
          report.saysNot(now, PHOTO_GONE);
          report.saysNot(now, NOT_KNOWN_START);
        },
      );
      cleanup();
    }
    // After a lost removal such a 404 settles nothing.
    {
      const moment = `my lost removal, then my Remove gets a 404 "${NO_INSPECTION}"`;
      const form = await open(READY);
      await removePhoto(moment);
      await refuse(form, 503);
      await removePhoto(moment);
      await refuseAndNotRead(
        form,
        moment,
        new JointError(404, NO_INSPECTION),
        (now) => {
          report.saysNotKnown(now, REMOVAL);
          report.saysNot(now, refusedNamed(REMOVAL));
          report.saysNot(now, PHOTO_GONE);
        },
      );
      cleanup();
    }

    // JIW-03. A 401 (the sign-in ended, so the read fails too) or a 403 says nothing about an
    // earlier press that got no clear answer.
    for (const { status, why, joined } of [
      {
        status: 401,
        why: `${NOT_SAVED}. Check the connection and try again.`,
        joined: "",
      },
      {
        status: 403,
        why: "Your role cannot do this.",
        joined: " Your role cannot do this.",
      },
    ]) {
      const refuseLater = async (
        form: Form,
        moment: string,
        check: (moment: string) => void,
      ) => {
        if (status === 401) {
          await refuseAndNotRead(form, moment, new JointError(status), check);
          return;
        }
        await refuse(form, status);
        check(moment);
      };
      /** What the page says of a change (`name` null) or of a named step whose result is not known. */
      const staysNotKnown = (name: string | null) => (moment: string) => {
        const end = name === null ? "." : `: ${name}. Check the inspection.`;
        if (!pageSays(`${NO_CLEAR_ANSWER}${end}${joined}`))
          report.say(
            moment,
            `the page does not say "…saved in the inspection${end}${joined}" as a whole sentence`,
          );
        // One line is enough: the sentence of a refused step can end with the other one.
        if (name !== null && pageSays(refusedNamed(name)))
          report.saysNot(moment, refusedNamed(name));
        else report.saysNot(moment, NOT_SAVED);
      };
      /** What it says when the refused press is the only one that is not settled. */
      const isRefused = (name: string | null) => (moment: string) => {
        report.says(
          moment,
          name === null ? why : `${refusedNamed(name)} ${why}`,
        );
        report.saysNot(moment, NOT_KNOWN_START);
      };

      {
        const moment = `my lost mark, then "${SAVE}" gets a ${String(status)}`;
        const form = await open(ROOMS);
        await mark(moment, "Lamp", "Good");
        await refuse(form, 503);
        await pressSave(moment);
        await refuseLater(form, moment, staysNotKnown(null));
        cleanup();
      }
      {
        const moment = `my lost Finish, then my second Finish gets a ${String(status)}`;
        const form = await open(BOTH_SIGNED);
        toSign(moment);
        await pressFinish(moment);
        await refuse(form, 503);
        await pressFinish(moment);
        await refuseLater(form, moment, staysNotKnown("Finish"));
        cleanup();
      }
      // The server looks at no version when it takes a photo off. So a higher version does not
      // settle a lost removal: only the photo being gone does.
      for (const markBetween of status === 403 ? [false, true] : [false]) {
        const moment = `my lost removal, ${markBetween ? "then my mark saved, " : ""}then my second Remove gets a ${String(status)}`;
        const form = await open(READY);
        await removePhoto(moment);
        await refuse(form, 503);
        if (markBetween) {
          await mark(moment, "Lamp", "Broken");
          await answer(form);
        }
        await removePhoto(moment);
        await refuseLater(form, moment, staysNotKnown(REMOVAL));
        cleanup();
      }

      // All cases from here to the end of this loop pass on the old code too, and must stay so: no
      // earlier press is unclear, or what was lost is settled. The result of the refused press is
      // known then.
      {
        const moment = `my first mark gets a ${String(status)}`;
        const form = await open(ROOMS);
        await mark(moment, "Lamp", "Good");
        await refuseLater(form, moment, isRefused(null));
        cleanup();
      }
      {
        const moment = `my first Finish gets a ${String(status)}`;
        const form = await open(BOTH_SIGNED);
        toSign(moment);
        await pressFinish(moment);
        await refuseLater(form, moment, isRefused("Finish"));
        cleanup();
      }
      // A change is settled by a higher version.
      for (const settledBy of ["the next press", "its own read"]) {
        const moment = `my lost mark settled by ${settledBy}, then a new change of the same mark gets a ${String(status)}`;
        const form = await open(ROOMS);
        await mark(moment, "Lamp", "Good");
        if (settledBy === "the next press") {
          await refuse(form, 503);
          await pressSave(moment);
          await answer(form);
        } else {
          form.loseAnswer();
          await settle();
          report.press(moment, LEAVE_OUT, pageButton(LEAVE_OUT));
          await settle();
        }
        await mark(moment, "Lamp", "Broken");
        report.equal(
          moment,
          "sent",
          form.sent(),
          settledBy === "the next press"
            ? "version 1: Lamp result GOOD; version 1: Lamp result GOOD; version 2: Lamp result BROKEN"
            : "version 1: Lamp result GOOD; version 2: Lamp result BROKEN",
        );
        await refuseLater(form, moment, isRefused(null));
        cleanup();
      }
      // A removal is settled when its photo is gone. The other photo of the line has the same name
      // on the page.
      for (const settledBy of ["its own read", "the next press", "the 404"]) {
        const moment = `my lost removal settled by ${settledBy}, then Remove of the other photo gets a ${String(status)}`;
        const form = await open(
          withPhotos(READY, ({ line_id }) =>
            line_id === "Bed" ? [photo("f-9"), photo("f-8")] : [],
          ),
        );
        await removePhoto(moment);
        if (settledBy === "its own read") {
          form.loseAnswer();
          await settle();
        } else {
          const removeNow = form.loseUntilLater();
          await settle();
          if (settledBy === "the 404") removeNow();
          await removePhoto(moment);
          if (settledBy === "the 404") await refuse(form, 404, NO_PHOTO);
          else await answer(form);
        }
        if (pageButton("Remove photo 2"))
          report.say(moment, "both photos are there: this measures nothing");
        await removePhoto(moment);
        await refuseLater(form, moment, isRefused(REMOVAL));
        cleanup();
      }
      // A Finish is settled by a higher version, here of the person's own later save.
      {
        const moment = `my lost Finish settled by my saved mark, both signed again, then my second Finish gets a ${String(status)}`;
        const form = await open(BOTH_SIGNED);
        toSign(moment);
        await pressFinish(moment);
        await refuse(form, 503);
        toRooms(moment);
        await mark(moment, "Bed", "Missing");
        await answer(form);
        toSign(moment);
        for (const label of ["Tenant signs here", "Staff member signs here"]) {
          await sign(moment, label);
          await answer(form);
        }
        await pressFinish(moment);
        report.equal(
          moment,
          "other steps sent",
          form.othersSent(),
          "Finish, TENANT_SIGNATURE, STAFF_SIGNATURE, Finish",
        );
        await refuseLater(form, moment, isRefused("Finish"));
        cleanup();
      }
    }

    // JIW-05. A step got no clear answer, and the read after it has more than the person's own
    // change: the page also says that somebody else changed the inspection.
    interface Lost {
      what: string;
      /** How the page names it. Null: a change, which is in the list. */
      name: string | null;
      start: JointInspection;
      send: (moment: string) => Promise<void>;
    }
    const lostMark: Lost = {
      what: "mark",
      name: null,
      start: ROOMS,
      send: (moment) => mark(moment, "Lamp", "Good"),
    };
    const lostPhoto: Lost = {
      what: "photo",
      name: "Bedroom · Bed, A photo",
      start: ROOMS,
      send: async (moment) => {
        const box = photoBoxOf("Bed");
        if (report.isOn(moment, "the button for a photo", box))
          choosePhoto(box);
        await settle();
      },
    };
    const lostSignature: Lost = {
      what: "signature",
      name: TENANT_SIGNATURE_NAME,
      start: READY,
      send: async (moment) => {
        toSign(moment);
        await sign(moment, "Tenant signs here");
      },
    };
    const lostRemoval: Lost = {
      what: "removal",
      name: REMOVAL,
      start: READY,
      send: removePhoto,
    };
    const lostFinish: Lost = {
      what: "Finish",
      name: "Finish",
      start: BOTH_SIGNED,
      send: async (moment) => {
        toSign(moment);
        await pressFinish(moment);
      },
    };
    for (const { what, name, start, send } of [
      lostMark,
      lostPhoto,
      lostSignature,
      lostRemoval,
      lostFinish,
    ])
      for (const how of ["at once", "after Try again"]) {
        const moment = `my ${what} got a 503, their note came with the read ${how}`;
        const form = await open(start);
        await send(moment);
        form.changeElsewhere({
          ...withBed(start, { note: "their text" }),
          signatures: NOT_SIGNED,
        });
        if (how === "after Try again") form.holdReads();
        await refuse(form, 503);
        if (how === "after Try again") {
          await failReads(form);
          await tryAgain(form, moment);
        }
        report.says(moment, `${CHANGED} ${READ_AGAIN}`);
        if (name !== null) report.saysNotKnown(moment, name);
        // The two sentences stand one after the other. When the second one is missing, the line
        // above has said so.
        else if (pageSays(CHANGED))
          report.says(moment, `${NO_CLEAR_ANSWER}. ${CHANGED} ${READ_AGAIN}`);
        else report.says(moment, `${NO_CLEAR_ANSWER}.`);
        cleanup();
      }

    // Passes on the old code too, and must stay so: the read has only the person's own late step.
    for (const { what, start, send } of [lostMark, lostPhoto, lostSignature]) {
      const moment = `my ${what} saved, only its answer lost`;
      const form = await open(start);
      await send(moment);
      form.loseAnswer();
      await settle();
      report.says(moment, NOT_KNOWN_START);
      report.saysNot(moment, CHANGED);
      cleanup();
    }

    expect([...new Set(report.problems)].join("\n")).toBe("");
  });

  it("TEST-FE-3006 (UX-45, UX-46, DL-436, T123) Joint Inspection: a lost signature stays not known after a later refusal, a wrong key count stays in its box and is not sent, and a refused Other 0 says what to do first", async () => {
    await effectsAreLate();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (give) => {
        give(new Blob(["x"], { type: "image/png" }));
      },
    );
    const report = collect();
    const CHANGED = "Someone changed this inspection meanwhile.";
    const FINISHED = "This inspection is finished.";
    const NOT_READ = "It could not be read again.";
    const NOT_SAVED = "This was not saved. Check the connection and try again.";
    const NO_RIGHT = "Your role cannot do this.";
    const REASON = "The reason of the server.";
    const SIGN_AGAIN =
      "A change after signing clears both signatures. Sign again.";
    const BED_PHOTO = "Bedroom · Bed, A photo";
    const TENANT_PAD = "Tenant signs here";
    const STAFF_PAD = "Staff member signs here";
    const THEIR_FINISH: Partial<JointInspection> = {
      status: "DONE",
      signatures: SIGNED,
      done_at: "2026-11-16T03:15:00Z",
      done_by: "Staff One",
    };
    const TENANT_SIGNED: JointInspection = {
      ...READY,
      signatures: { tenant: SIGNED.tenant, staff: null },
    };
    const BOTH_SIGNED: JointInspection = { ...READY, signatures: SIGNED };
    const refusedNamed = (name: string) => `This did not go through: ${name}.`;
    type Form = ReturnType<typeof openForm>;

    const open = async (start: JointInspection) => {
      const form = openForm(start);
      await screen.findByRole("group", { name: "Lamp" });
      return form;
    };
    const toRooms = (moment: string) =>
      report.press(moment, "step 1", buttonIn("Steps", /Rooms/));
    const toKeys = (moment: string) =>
      report.press(moment, "step 2", buttonIn("Steps", /Keys and meters$/));
    const toSign = (moment: string) =>
      report.press(moment, "step 3", buttonIn("Steps", /Sign$/));
    const refuse = async (form: Form, status: number, words?: string) => {
      form.refuse(new JointError(status, words));
      await settle();
    };
    const answer = async (form: Form, saved?: JointInspection) => {
      form.answer(saved);
      await settle();
    };
    const sendPhoto = async (moment: string) => {
      const box = photoBoxOf("Bed");
      if (report.isOn(moment, "the button for a photo", box)) choosePhoto(box);
      await settle();
    };
    /** Types with the cursor in the box, and leaves it. "stay": the cursor stays in the box. */
    const typeIn = async (
      moment: string,
      what: string,
      find: () => Control,
      value: string,
      stay?: "stay",
    ) => {
      report.type(moment, what, find(), value, "cursor");
      if (stay === undefined)
        act(() => {
          find()?.blur();
        });
      await settle();
    };

    // JIX-01. A signature got no clear answer. A later refusal says nothing about that press.
    interface Signer {
      sent: string;
      name: string;
      pad: string;
      start: JointInspection;
      /** The label of the other person. */
      otherPad: string;
    }
    const signers: readonly Signer[] = [
      {
        sent: "TENANT_SIGNATURE",
        name: TENANT_SIGNATURE_NAME,
        pad: TENANT_PAD,
        start: READY,
        otherPad: STAFF_PAD,
      },
      {
        sent: "STAFF_SIGNATURE",
        name: "The staff member's signature",
        pad: STAFF_PAD,
        start: TENANT_SIGNED,
        otherPad: TENANT_PAD,
      },
    ];
    /** Signs in the box of this person. When a signature shows there, "Sign again" comes first. */
    const sign = async (moment: string, label: string) => {
      const find = () => screen.queryByRole("img", { name: label });
      const signed = find()?.closest("figure");
      if (signed)
        report.press(
          moment,
          `Sign again of "${label}"`,
          within(signed).queryByRole("button", { name: "Sign again" }),
        );
      const pad = find();
      const around = pad?.parentElement;
      if (!pad || !around) {
        report.say(moment, `the box "${label}" is not on the page`);
        return;
      }
      fireEvent.pointerDown(pad);
      fireEvent.pointerUp(pad);
      report.press(
        moment,
        "Save signature",
        within(around).queryByRole("button", { name: "Save signature" }),
      );
      await settle();
    };
    /** How often a signature of this person was sent. A press that is not sent measures nothing. */
    const sentTimes = (
      moment: string,
      form: Form,
      { sent }: Signer,
      want: number,
    ) => {
      const times = form
        .othersSent()
        .split(", ")
        .filter((what) => what === sent).length;
      report.equal(moment, `${sent} sent, times`, String(times), String(want));
    };
    /** The step on its way is refused, and `check` runs. A 401 is the end of the sign-in: the read
     * after it fails too, and `check` runs then and once more after "Try again". */
    const refuseAndCheck = async (
      form: Form,
      moment: string,
      status: number,
      check: (moment: string) => void,
    ) => {
      if (status !== 401) {
        await refuse(form, status, status === 422 ? REASON : undefined);
        check(moment);
        return;
      }
      form.holdReads();
      await refuse(form, status);
      for (let turn = 0; turn < 2; turn += 1) {
        form.endReads("fail");
        form.holdReads();
        await settle();
      }
      report.says(`${moment}, its read failed`, NOT_READ);
      check(`${moment}, its read failed`);
      report.press(moment, "Try again", pageButton("Try again"));
      await settle();
      form.endReads("work");
      await settle();
      check(`${moment}, after Try again`);
    };
    /** `why`: the reason after "not known". `alone`: the reason when nothing earlier is unclear. */
    const refusals = [
      { status: 401, why: "", alone: NOT_SAVED },
      { status: 403, why: ` ${NO_RIGHT}`, alone: NO_RIGHT },
      { status: 422, why: ` ${REASON}`, alone: REASON },
    ] as const;
    const staysNotKnown = (name: string, why: string) => (moment: string) => {
      const end = `: ${name}. Check the inspection.${why}`;
      if (!pageSays(`${NO_CLEAR_ANSWER}${end}`)) {
        report.say(
          moment,
          `the page does not say "…saved in the inspection${end}" as a whole sentence`,
        );
        return;
      }
      report.saysNot(moment, refusedNamed(name));
      report.saysNot(moment, NOT_SAVED);
    };
    const isRefused = (name: string, why: string) => (moment: string) => {
      report.says(moment, `${refusedNamed(name)} ${why}`);
      report.saysNot(moment, NOT_KNOWN_START);
    };

    const STRAIGHT = "";
    const CLOSE = "Close, ";
    const SECOND_503 = "a second 503, ";
    const THEIR_PHOTO = "their photo, ";
    const OTHER_PERSON = "the other person's signature, ";
    for (const signer of signers)
      for (const { status, why } of refusals)
        for (const between of status === 403
          ? [STRAIGHT, CLOSE, SECOND_503, THEIR_PHOTO, OTHER_PERSON]
          : [STRAIGHT]) {
          const { sent, name, pad, otherPad } = signer;
          const moment = `${sent} got a 503, ${between}then a ${String(status)}`;
          // The tenant's new signature clears the one of the staff member, so that person can sign
          // between only when both signed before. The lost press is "Sign again" then.
          const form = await open(
            between === OTHER_PERSON && pad === TENANT_PAD
              ? BOTH_SIGNED
              : signer.start,
          );
          toSign(moment);
          await sign(moment, pad);
          if (between === THEIR_PHOTO)
            form.changePhotosElsewhere(({ line_id, photos }) =>
              line_id === "Bed"
                ? [...photos, { file_id: "f-8", media_type: "image/jpeg" }]
                : photos,
            );
          await refuse(form, 503);
          // Passes on the old code too, and must stay so: the first answer is not clear.
          report.saysNotKnown(`${moment}, before it`, name);
          if (between === CLOSE) {
            report.press(moment, "Close", pageButton("Close"));
            await settle();
            // Passes on the old code too, and must stay so: "Close" takes the line away.
            report.saysNot(`${moment}, after Close`, NOT_KNOWN_START);
          }
          if (between === SECOND_503) {
            await sign(moment, pad);
            await refuse(form, 503);
          }
          if (between === THEIR_PHOTO && pad === STAFF_PAD) {
            // Passes on the old code too, and must stay so: the tenant's signature is cleared.
            report.says(moment, SIGN_AGAIN);
            await sign(moment, TENANT_PAD);
            await answer(form);
          }
          if (between === OTHER_PERSON) {
            await sign(moment, otherPad);
            await answer(form);
          }
          await sign(moment, pad);
          sentTimes(moment, form, signer, between === SECOND_503 ? 3 : 2);
          await refuseAndCheck(form, moment, status, staysNotKnown(name, why));
          cleanup();
        }

    // All cases from here to the key counts pass on the old code too, and must stay so.
    // No earlier press is unclear, or the lost signature is settled: the refusal is known then.
    for (const signer of signers) {
      const { sent, name, pad, start } = signer;
      for (const { status, alone } of refusals) {
        const moment = `the first ${sent} gets a ${String(status)}`;
        const form = await open(start);
        toSign(moment);
        await sign(moment, pad);
        await refuseAndCheck(form, moment, status, isRefused(name, alone));
        cleanup();
      }
      for (const settledBy of [
        "the next press",
        "a read with a new file",
        "a 412 of the next press",
      ]) {
        const moment = `a lost ${sent} settled by ${settledBy}, then one more press gets a 403`;
        const form = await open(start);
        toSign(moment);
        await sign(moment, pad);
        if (settledBy === "a read with a new file") {
          form.loseAnswer();
          await settle();
          // The app cannot tell whose signature it is, so the line stays until the next press.
          report.saysNotKnown(`${moment}, before it`, name);
          if (!screen.queryByRole("img", { name: pad })?.closest("figure"))
            report.say(moment, "the signature of the read does not show");
        } else {
          await refuse(form, 503);
          await sign(moment, pad);
          if (settledBy === "the next press") {
            await answer(form);
            report.saysNot(`${moment}, before it`, NOT_KNOWN_START);
          } else {
            // A signature never raises the version: the higher one is somebody else's change, and
            // the page says so at once, not only after the read.
            form.changeElsewhere({});
            form.holdReads();
            await refuse(form, 412);
            const check = isRefused(name, CHANGED);
            check(`${moment}, while the read after the 412 runs`);
            form.endReads("work");
            await settle();
            check(`${moment}, after the read of the 412`);
          }
        }
        await sign(moment, pad);
        sentTimes(
          moment,
          form,
          signer,
          settledBy === "a read with a new file" ? 2 : 3,
        );
        await refuseAndCheck(form, moment, 403, isRefused(name, NO_RIGHT));
        cleanup();
      }

      // A lost signature makes no other step "not known".
      {
        const moment = `${sent} got a 503, then my photo gets a 403`;
        const form = await open(start);
        toSign(moment);
        await sign(moment, pad);
        await refuse(form, 503);
        toRooms(moment);
        await sendPhoto(moment);
        await refuse(form, 403);
        report.says(moment, NO_RIGHT);
        report.saysNot(moment, `${NO_CLEAR_ANSWER}.`);
        report.saysNot(moment, `: ${BED_PHOTO}. Check the inspection.`);
        report.saysNotKnown(moment, name);
        cleanup();
      }
      {
        const moment = `${sent} got a 503, then my mark gets a 412, while the read runs`;
        const form = await open(start);
        toSign(moment);
        await sign(moment, pad);
        await refuse(form, 503);
        toRooms(moment);
        report.press(moment, "Broken of Lamp", markOf("Lamp", "Broken"));
        await settle();
        form.changeElsewhere(withBed(start, { note: "their text" }));
        form.holdReads();
        await refuse(form, 412);
        report.says(moment, CHANGED);
        report.saysNot(
          moment,
          "This inspection has changed since the app last read it.",
        );
        report.saysNot(moment, `${NO_CLEAR_ANSWER}.`);
        cleanup();
      }
      {
        const moment = `${sent} got a 503, their Finish came with the read`;
        const form = await open(start);
        toSign(moment);
        await sign(moment, pad);
        form.changeElsewhere(THEIR_FINISH);
        await refuse(form, 503);
        report.says(moment, FINISHED);
        report.saysNotKnown(moment, name);
        cleanup();
      }
    }

    // The key counts. The saved count of the door keys is 2.
    const COUNTS: JointInspection = {
      ...READY,
      keys: { ...READY.keys, door_keys: 2 },
    };
    const COUNT_BAD = "Write a whole number from 0 to 99.";
    const countNamed = (count: string) =>
      `Not saved: Keys, Door keys: ${count}.`;
    const doorKeys = (): Control => screen.queryByLabelText("Door keys");

    // JIT-03, JIU-01, JIU-02. In the test browser a box for numbers gives "3-", Khmer digits, "1 2"
    // and "12 keys" as an empty text, and the old code sends an empty count for them. A real browser
    // can drop some of these signs while they are typed. The old code puts the old count back for
    // 100, 3.5, 1e2 and -1, and it sends 1e1 as 10 and 3.0 as 3.
    for (const wrong of [
      "3-",
      "៣",
      "12 keys",
      "1 2",
      "100",
      "3.5",
      "1e2",
      "-1",
      "1e1",
      "3.0",
    ]) {
      let moment = `count ${wrong} typed`;
      const form = await open(COUNTS);
      toKeys(moment);
      await typeIn(moment, "Door keys", doorKeys, wrong, "stay");
      const isMarked = () => {
        const box = doorKeys();
        report.says(moment, COUNT_BAD);
        // Without the sentence there is nothing to mark: the line above has said so.
        if (!pageSays(COUNT_BAD)) return;
        report.holds(moment, box, wrong);
        report.equal(
          moment,
          "the box is marked as wrong =",
          box?.getAttribute("aria-invalid") ?? "false",
          "true",
        );
        const read = (box?.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .map((id) => document.getElementById(id)?.textContent ?? "");
        if (!read.join(" ").includes(COUNT_BAD))
          report.say(
            moment,
            `a screen reader does not read "${COUNT_BAD}" with the box`,
          );
      };
      isMarked();
      const wasSaid = pageSays(COUNT_BAD);
      moment = `count ${wrong}, box left`;
      act(() => {
        doorKeys()?.blur();
      });
      await settle();
      report.equal(moment, "sent", form.sent(), "");
      report.holds(moment, doorKeys(), wrong);
      // When it was missing before, the line above has said so.
      if (wasSaid) isMarked();
      report.equal(moment, "reload asks =", String(reloadAsks()), "true");
      // The question itself is the same for each count.
      if (wrong === "100") report.asks(moment, true);
      cleanup();
    }

    // Right counts. Only the one with spaces fails on the old code (it is sent as an empty count).
    // The others pass on it too, and must stay so.
    for (const { typed, count, shows } of [
      { typed: " 3 ", count: "3", shows: "3" },
      { typed: "", count: "null", shows: "" },
      { typed: "  ", count: "null", shows: "" },
      { typed: "0", count: "0", shows: "0" },
      { typed: "99", count: "99", shows: "99" },
      { typed: "12", count: "12", shows: "12" },
      // Zeros in front are dropped first.
      { typed: "007", count: "7", shows: "7" },
      { typed: "000", count: "0", shows: "0" },
      // The saved count again: nothing to send.
      { typed: "02", count: null, shows: "2" },
    ]) {
      const moment = `the right count "${typed}", box left`;
      const form = await open(COUNTS);
      toKeys(moment);
      // The number keys of a phone.
      report.equal(
        moment,
        "the box asks for the keys",
        String(doorKeys()?.getAttribute("inputmode")),
        "numeric",
      );
      await typeIn(moment, "Door keys", doorKeys, typed);
      report.equal(
        moment,
        "sent",
        form.sent(),
        count === null ? "" : `version 1: keys door_keys ${count}`,
      );
      report.holds(moment, doorKeys(), shows);
      report.saysNot(moment, COUNT_BAD);
      await answer(form);
      report.asks(`${moment}, and saved`, false);
      cleanup();
    }

    // Another step takes the box away. The count is named, and nothing asks about it any more.
    for (const wrong of ["3-", "100"]) {
      let moment = `the wrong count ${wrong}, then step 1`;
      const form = await open(COUNTS);
      toKeys(moment);
      await typeIn(moment, "Door keys", doorKeys, wrong);
      toRooms(moment);
      await settle();
      if (doorKeys())
        report.say(moment, "the box is still there: this measures nothing");
      report.says(moment, `${countNamed(wrong)} ${COUNT_BAD}`);
      report.equal(moment, "sent", form.sent(), "");
      // Sent as an empty count: the rest is about another save.
      if (form.sent() !== "") {
        cleanup();
        continue;
      }
      report.asks(moment, false);
      const wasNamed = pageSays(countNamed(wrong));
      moment = `${moment}, and back in step 2`;
      toKeys(moment);
      await settle();
      report.holds(moment, doorKeys(), "2");
      if (wasNamed) report.says(moment, `${countNamed(wrong)} ${COUNT_BAD}`);
      moment = `${moment}, then 3`;
      await typeIn(moment, "Door keys", doorKeys, "3");
      report.equal(moment, "sent", form.sent(), "version 1: keys door_keys 3");
      report.saysNot(moment, countNamed(wrong));
      await answer(form);
      report.asks(moment, false);
      cleanup();
    }
    // A wrong reading beside it keeps its own sentence.
    {
      const moment = "a wrong count and a wrong reading, then step 1";
      const form = await open({ ...COUNTS, meters: DRAFT.meters });
      toKeys(moment);
      await typeIn(moment, "Door keys", doorKeys, "100");
      await typeIn(
        moment,
        "Meter reading",
        () => readingOf(ELECTRICITY.name),
        ELECTRICITY.wrong,
      );
      toRooms(moment);
      await settle();
      report.says(moment, `${countNamed("100")} ${COUNT_BAD}`);
      // Passes on the old code too, and must stay so.
      report.says(
        moment,
        `Not saved: Electricity meter, Meter reading: ${ELECTRICITY.wrong}. Write the number on the meter, for example 1250.5`,
      );
      report.equal(moment, "sent", form.sent(), "");
      cleanup();
    }

    // Step 3. The counts go on the signed inspection, and Finish uses the saved count. So the line
    // stands above the signatures until "Close". It does not go away by itself, also not after a
    // signature is saved.
    for (const wrong of ["3-", "100"]) {
      const start = `the wrong count ${wrong}, then step 3`;
      const words = `${countNamed(wrong)} ${COUNT_BAD}`;
      const form = await open(COUNTS);
      toKeys(start);
      await typeIn(start, "Door keys", doorKeys, wrong, "stay");
      report.pressBy("tap", start, "Next: Sign", pageButton("Next: Sign"));
      await settle();
      const isAbove = (moment: string) => {
        const named = screen
          .queryAllByRole("alert")
          .find((one) => plain(one).includes(words));
        const pad = screen.queryByRole("img", { name: TENANT_PAD });
        if (!named) report.say(moment, `the page does not say "${words}"`);
        else if (!pad)
          report.say(moment, "the box of the tenant is not on the page");
        else if (
          named.compareDocumentPosition(pad) !==
          Node.DOCUMENT_POSITION_FOLLOWING
        )
          report.say(moment, `"${words}" does not stand above the signatures`);
      };
      isAbove(start);
      report.equal(start, "sent", form.sent(), "");
      // Sent as an empty count: nobody can sign, and the rest is about another save.
      if (form.sent() !== "") {
        cleanup();
        continue;
      }
      report.says(start, "Door keys 2 · Key cards 1");
      report.asks(start, false);
      for (const { sent, pad } of signers) {
        const moment = `${start}, ${sent} saved`;
        await sign(moment, pad);
        await answer(form);
        isAbove(moment);
      }
      const moment = `${start}, after Close`;
      // Without the line there is nothing to close: the lines above have said so.
      if (pageSays(countNamed(wrong)))
        report.press(moment, "Close", pageButton("Close"));
      await settle();
      report.saysNot(moment, countNamed(wrong));
      report.press(moment, "Finish", pageButton("Finish"));
      await settle();
      report.equal(
        moment,
        "other steps sent",
        form.othersSent(),
        "TENANT_SIGNATURE, STAFF_SIGNATURE, Finish",
      );
      cleanup();
    }

    // Somebody else's Finish takes the box away.
    {
      const moment = "the wrong count 100 in the box, then their Finish";
      const form = await open(COUNTS);
      toKeys(moment);
      await typeIn(
        moment,
        "Key cards",
        () => screen.queryByLabelText("Key cards"),
        "3",
      );
      await typeIn(moment, "Door keys", doorKeys, "100", "stay");
      const own = savedWith(COUNTS, form.saves[0] ?? {});
      await answer(form, {
        ...own,
        ...THEIR_FINISH,
        version: own.version + 1,
      });
      if (doorKeys())
        report.say(moment, "the box is still there: this measures nothing");
      report.says(moment, `${countNamed("100")} ${FINISHED}`);
      report.saysNot(moment, COUNT_BAD);
      const place = document.activeElement;
      if (
        pageSays(countNamed("100")) &&
        (place === null ||
          place === document.body ||
          !plain(place).includes(countNamed("100")))
      )
        report.say(moment, "the focus is not on the message with the count");
      cleanup();
    }

    // Somebody else changed that count. The corrected one is not sent over theirs.
    for (const came of ["after the box was left", "while it was typed"]) {
      let moment = `the wrong count 100, their 5 came ${came}`;
      const form = await open(COUNTS);
      await sendPhoto(moment);
      toKeys(moment);
      await typeIn(
        moment,
        "Door keys",
        doorKeys,
        "100",
        came === "while it was typed" ? "stay" : undefined,
      );
      form.changeElsewhere({ keys: { ...COUNTS.keys, door_keys: 5 } });
      await answer(form);
      act(() => {
        doorKeys()?.blur();
      });
      await settle();
      report.holds(moment, doorKeys(), "100");
      moment = `${moment}, then corrected to 3`;
      await typeIn(moment, "Door keys", doorKeys, "3");
      report.equal(moment, "sent", form.sent(), "");
      // Saved over their count: there is nothing left to decide.
      if (form.sent() === "") {
        report.says(moment, CHANGED);
        report.equal(
          moment,
          "the list of changes has",
          listed().join(" | "),
          "Keys, Door keys: 3 (saved now: 5)",
        );
      }
      cleanup();
    }

    // JIW-06. The server refuses Other 0 while "What other keys" has a text, and gives no reason.
    const FIRST_CLEAR =
      'First clear the text in "What other keys". Then write 0 again.';
    const TEXT = "Bicycle shed";
    const WITH_TEXT: JointInspection = {
      ...READY,
      keys: { ...READY.keys, other_keys: 1, other_keys_note: TEXT },
    };
    const NO_TEXT: JointInspection = {
      ...READY,
      keys: { ...READY.keys, other_keys: 1 },
    };
    const other = (): Control => screen.queryByLabelText("Other");
    const otherText = (): Control => screen.queryByLabelText("What other keys");
    /** The person does what the sentence says. The server keeps no empty text. */
    const clearAndWrite0 = async (
      form: Form,
      moment: string,
      now: JointInspection,
    ) => {
      const before = form.sent();
      const { version } = now;
      await typeIn(moment, "What other keys", otherText, "");
      await answer(form, {
        ...now,
        version: version + 1,
        keys: { ...now.keys, other_keys_note: null },
      });
      await typeIn(moment, "Other", other, "0");
      report.equal(
        moment,
        "sent",
        form.sent(),
        `${before}; version ${String(version)}: keys other_keys_note ; version ${String(version + 1)}: keys other_keys 0`,
      );
      await answer(form);
      report.saysNot(moment, "Not saved:");
      report.asks(moment, false);
    };
    {
      let moment = "Other 0 while a text is saved, the 422 without a reason";
      const form = await open(WITH_TEXT);
      toKeys(moment);
      await typeIn(moment, "Other", other, "0");
      report.equal(moment, "sent", form.sent(), "version 1: keys other_keys 0");
      await refuse(form, 422);
      report.says(moment, `Not saved: Keys, Other: 0. ${FIRST_CLEAR}`);
      report.saysNot(moment, NOT_SAVED);
      report.holds(moment, other(), "1");
      // The page does not clear the text by itself.
      report.holds(moment, otherText(), TEXT);
      moment = `${moment}, then the text cleared and 0 again`;
      await clearAndWrite0(form, moment, WITH_TEXT);
      cleanup();
    }
    // These pass on the old code too, and must stay so: the sentence is only for that one case.
    for (const { what, start, name, count, reason } of [
      {
        what: "Door keys 0 while a text is saved",
        start: WITH_TEXT,
        name: "Door keys",
        count: "0",
        reason: undefined,
      },
      {
        what: "Other 5 while a text is saved",
        start: WITH_TEXT,
        name: "Other",
        count: "5",
        reason: undefined,
      },
      {
        what: "Other 0 with no saved text",
        start: NO_TEXT,
        name: "Other",
        count: "0",
        reason: undefined,
      },
      {
        what: "Other 0 while a text is saved, with a reason of the server",
        start: WITH_TEXT,
        name: "Other",
        count: "0",
        reason: REASON,
      },
    ]) {
      const moment = `${what}, the 422`;
      const form = await open(start);
      toKeys(moment);
      await typeIn(moment, name, () => screen.queryByLabelText(name), count);
      await refuse(form, 422, reason);
      report.says(
        moment,
        `Not saved: Keys, ${name}: ${count}. ${reason ?? NOT_SAVED}`,
      );
      report.saysNot(moment, FIRST_CLEAR);
      cleanup();
    }

    // The box "What other keys" also shows while a text is saved and Other is empty (question 1 A).
    {
      let moment = "Other emptied while a text is saved";
      const form = await open(WITH_TEXT);
      toKeys(moment);
      await typeIn(moment, "Other", other, "");
      await answer(form);
      const now = savedWith(WITH_TEXT, { keys: { other_keys: null } });
      report.isOn(moment, "the box What other keys", otherText());
      if (otherText()) report.holds(moment, otherText(), TEXT);
      moment = `${moment}, then Other 0 gets the 422 without a reason`;
      await typeIn(moment, "Other", other, "0");
      await refuse(form, 422);
      report.says(moment, `Not saved: Keys, Other: 0. ${FIRST_CLEAR}`);
      moment = `${moment}, then the text cleared and 0 again`;
      // Without the box the person cannot do it: the line above has said so.
      if (otherText()) await clearAndWrite0(form, moment, now);
      cleanup();
    }
    {
      const moment = "their empty Other came while I typed in What other keys";
      const form = await open(WITH_TEXT);
      await sendPhoto(moment);
      toKeys(moment);
      await typeIn(moment, "What other keys", otherText, "Gate", "stay");
      form.changeElsewhere({ keys: { ...WITH_TEXT.keys, other_keys: null } });
      await answer(form);
      report.holds(moment, otherText(), "Gate");
      // Without the box there is nothing to leave: the line above has said so.
      if (otherText()) {
        report.saysNot(moment, "The box you typed in is gone.");
        act(() => {
          otherText()?.blur();
        });
        await settle();
        report.equal(
          moment,
          "sent",
          form.sent(),
          "version 2: keys other_keys_note Gate",
        );
      }
      cleanup();
    }
    // Passes on the old code too, and must stay so: with no saved text there is no such box.
    {
      const moment = "Other emptied with no saved text";
      const form = await open(NO_TEXT);
      toKeys(moment);
      await typeIn(moment, "Other", other, "");
      await answer(form);
      if (otherText())
        report.say(
          moment,
          "the box What other keys is on the page, want it gone",
        );
      cleanup();
    }

    // JSC-01. Somebody else sets Other to 0 while a text is typed in "What other keys". The server
    // refuses that text and gives no reason: the page says what to do, not "Check the connection".
    const TEXT_NAMED = "Not saved: Keys, What other keys: Gate.";
    const WRITE_COUNT =
      "Other is 0 now. If there are other keys, first write how many. Then write the text again.";
    const SAVE_THESE = "Save these changes";
    /** The person types "Gate", their Other 0 comes, and "Save these changes" gets a 422. */
    const textAtOther0 = async (
      moment: string,
      start: JointInspection,
      reason?: string,
    ) => {
      const form = await open(start);
      await sendPhoto(moment);
      toKeys(moment);
      await typeIn(moment, "What other keys", otherText, "Gate", "stay");
      form.changeElsewhere({
        keys: { ...start.keys, other_keys: 0, other_keys_note: null },
      });
      await answer(form);
      report.equal(
        moment,
        "the list of changes has",
        listed().join(" | "),
        "Keys, What other keys: Gate (saved now: —)",
      );
      report.press(moment, SAVE_THESE, pageButton(SAVE_THESE));
      await settle();
      report.equal(
        moment,
        "sent",
        form.sent(),
        "version 2: keys other_keys_note Gate",
      );
      await refuse(form, 422, reason);
      return form;
    };
    for (const { before, start } of [
      { before: "no text was saved", start: NO_TEXT },
      { before: "they cleared the saved text too", start: WITH_TEXT },
    ]) {
      let moment = `their Other 0 while I typed in What other keys, ${before}, "${SAVE_THESE}" gets the 422 without a reason`;
      const form = await textAtOther0(moment, start);
      report.says(moment, `${TEXT_NAMED} ${WRITE_COUNT}`);
      report.saysNot(moment, "connection");
      // The rest passes on the code before too, and must stay so: the person does what it says.
      moment = `${moment}, then Other 2 and the text again`;
      await typeIn(moment, "Other", other, "2");
      await answer(form);
      await typeIn(moment, "What other keys", otherText, "Gate");
      report.equal(
        moment,
        "sent",
        form.sent(),
        "version 2: keys other_keys_note Gate; version 2: keys other_keys 2; version 3: keys other_keys_note Gate",
      );
      await answer(form);
      report.saysNot(moment, "Not saved:");
      report.asks(moment, false);
      cleanup();
    }

    // JSC-01 and JSC-02. A finished inspection has no such boxes: each of the two lines says that it
    // is finished, and tells nobody to write.
    for (const who of ["my Finish", "their Finish"])
      for (const { what, named, refused } of [
        {
          what: "Other 0 refused while a text is saved",
          named: "Not saved: Keys, Other: 0.",
          refused: async (moment: string) => {
            const form = await open(WITH_TEXT);
            toKeys(moment);
            await typeIn(moment, "Other", other, "0");
            await refuse(form, 422);
            return form;
          },
        },
        {
          what: "the text of What other keys refused at Other 0",
          named: TEXT_NAMED,
          refused: (moment: string) => textAtOther0(moment, NO_TEXT),
        },
      ]) {
        const moment = `${what}, then ${who}`;
        const form = await refused(moment);
        // Passes on the code before too, and must stay so: without the line this measures nothing.
        report.says(`${moment}, before it`, named);
        if (who === "my Finish") {
          toSign(moment);
          for (const { pad } of signers) {
            await sign(moment, pad);
            await answer(form);
          }
          report.press(moment, "Finish", pageButton("Finish"));
          await settle();
          await answer(form);
        } else {
          toRooms(moment);
          await sendPhoto(moment);
          form.changeElsewhere(THEIR_FINISH);
          await refuse(
            form,
            409,
            "This Joint Inspection is finished and cannot change",
          );
        }
        if (buttonIn("Steps", /Rooms/))
          report.say(moment, "it is not finished: this measures nothing");
        report.says(moment, `${named} ${FINISHED}`);
        for (const words of [
          "First clear the text",
          "first write how many",
          "Then write",
          "connection",
        ])
          report.saysNot(moment, words);
        cleanup();
      }

    // These pass on the code before too, and must stay so: the sentence of JSC-01 is only for a text
    // that is refused without a reason while the saved Other is 0.
    {
      const moment =
        "the text of What other keys at Other 0, the 422 with a reason of the server";
      await textAtOther0(moment, NO_TEXT, REASON);
      report.says(moment, `${TEXT_NAMED} ${REASON}`);
      report.saysNot(moment, WRITE_COUNT);
      cleanup();
    }
    for (const { what, start, label, value, name } of [
      {
        what: "the text of What other keys while the saved Other is 1",
        start: NO_TEXT,
        label: "What other keys",
        value: "Gate",
        name: TEXT_NAMED,
      },
      {
        what: "the text of What other keys while the saved Other is empty",
        start: {
          ...WITH_TEXT,
          keys: { ...WITH_TEXT.keys, other_keys: null },
        },
        label: "What other keys",
        value: "Gate",
        name: TEXT_NAMED,
      },
      {
        what: "Door keys 5 while the saved Other is 0",
        start: READY,
        label: "Door keys",
        value: "5",
        name: "Not saved: Keys, Door keys: 5.",
      },
    ]) {
      const moment = `${what}, the 422 without a reason`;
      const form = await open(start);
      toKeys(moment);
      await typeIn(moment, label, () => screen.queryByLabelText(label), value);
      await refuse(form, 422);
      report.says(moment, `${name} ${NOT_SAVED}`);
      report.saysNot(moment, WRITE_COUNT);
      cleanup();
    }

    expect([...new Set(report.problems)].join("\n")).toBe("");
  });

  it("TEST-FE-2972 (UX-42, UX-45, T88) a form dialog: at the moment the answer to a save shows, Escape and the phone's Back close it once, by its newest close rule; from the moment a save shows as running they do not close it", async () => {
    await effectsAreLate();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE,
    }));
    const problems: string[] = [];

    for (const [name, ownEscape] of [
      ["A form dialog", false],
      ["A form dialog with its own Escape rule", true],
    ] as const)
      for (const [key, press] of Object.entries(CLOSE_KEYS))
        for (const start of ["in the press", "after a wait"] as const) {
          let endCheck: () => void = () => undefined;
          let giveAnswer: () => void = () => undefined;
          const check = new Promise<void>((resolve) => {
            endCheck = resolve;
          });
          const answer = new Promise<void>((resolve) => {
            giveAnswer = resolve;
          });
          const closed: string[] = [];
          render(
            <SaveDialog
              answer={answer}
              check={start === "in the press" ? null : check}
              onClosed={(rule) => {
                closed.push(rule);
              }}
              ownEscape={ownEscape}
            />,
          );
          expect(
            onDialogStep(),
            `${name}: no history step on a phone, so Back measures nothing`,
          ).toBe(true);

          /** One press. `want` is the rule that closes the dialog, or null when it stays open. */
          const pressAt = (moment: string, want: string | null) => {
            closed.length = 0;
            press();
            const where = `${name}, ${key} ${moment}`;
            const times = want === null ? 0 : 1;
            if (closed.length !== times)
              problems.push(
                `${where}: closed ${String(closed.length)} times, want ${String(times)}`,
              );
            else if (want !== null && closed[0] !== want)
              problems.push(
                `${where}: closed by "${String(closed[0])}", want "${want}"`,
              );
          };

          fireEvent.click(screen.getByRole("button", { name: "Save" }));
          if (start === "in the press") {
            pressAt("while the save runs", null);
            giveAnswer();
            await screen.findByText(NOT_KNOWN_YET);
            pressAt(
              "at the moment the answer shows",
              `the rule of ${ownEscape ? "Escape" : "Cancel"}, read the page again`,
            );
          } else {
            endCheck();
            await screen.findByText("Saving…");
            pressAt("at the moment the save shows as running", null);
          }

          // The dialog takes its history step away a little later. The next one opens after that.
          cleanup();
          await waitFor(() => {
            expect(onDialogStep()).toBe(false);
          });
        }

    expect(problems, problems.join("\n")).toEqual([]);
  });
});

const notUsed = () => Promise.reject(new Error("not used in this test"));
const noAnswer = () => new Promise<never>(() => undefined);

/** A promise, and the two ways to end it from outside. */
function held<T>() {
  let give: (value: T) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const answer = new Promise<T>((resolve, reject) => {
    give = resolve;
    fail = reject;
  });
  return { answer, give, fail };
}

/** Does this way to leave ask a question now? The person stays, and the address stays the same. */
function asksWhen(go: () => void): boolean {
  const here = window.location.hash;
  const ask = vi.fn(() => false);
  vi.stubGlobal("confirm", ask);
  go();
  window.history.replaceState(null, "", here);
  return ask.mock.calls.length > 0;
}

/** The ways to leave a money window. The press is the last one: only after it does the late work of
 * React run, so all three measure the same moment. */
const LEAVE_WAYS: readonly (readonly [string, () => boolean])[] = [
  ["a reload", reloadAsks],
  [
    "the browser's Back",
    () =>
      asksWhen(() => {
        const oldURL = window.location.href;
        window.history.replaceState(null, "", hashForPage("home"));
        window.dispatchEvent(
          new HashChangeEvent("hashchange", {
            oldURL,
            newURL: window.location.href,
          }),
        );
      }),
  ],
  [
    '"Back to Payments"',
    () =>
      asksWhen(() => {
        const link = screen.queryByRole("button", { name: "Back to Payments" });
        // "Payment recorded" has no such link: this is what the link does.
        if (link === null) goBack("payments");
        else fireEvent.click(link);
      }),
  ],
];

const PAYER = "customer-1";
const PAYER_DATA: InvoicesData = {
  invoices: [],
  names: new Map([[PAYER, "Test Tenant"]]),
  phones: new Map(),
  leaseUnits: new Map(),
  customerUnits: new Map([[PAYER, "U101"]]),
  customerLeases: new Map([[PAYER, "lease-1"]]),
  capabilities: [],
};
const RECORDED: ReceiveResult = {
  paymentId: "payment-1",
  receiptNumber: "RCP000001",
  currency: "USD",
  receivedMinor: 40_000,
  usdCents: 40_000,
  allocations: [
    { kind: "INVOICE", invoiceNumber: "INV000001", amount: 40_000 },
  ],
  left: 0,
  credit: 0,
};

/** The real Receive payment with a Customer who owes $400.00 in cash. */
async function openReceivePayment() {
  const { answer, give, fail } = held<ReceiveResult>();
  const api: PaymentsApi = {
    payable: () =>
      Promise.resolve([
        {
          kind: "INVOICE",
          id: "inv-1",
          invoiceId: "inv-1",
          invoiceNumber: "INV000001",
          category: "RENT",
          dueDate: "2026-10-05",
          owed: 40_000,
        },
      ]),
    methods: () =>
      Promise.resolve([{ id: "cash", code: "CASH", displayName: "Cash" }]),
    khrRate: () => Promise.resolve(null),
    receive: () => answer,
    confirm: notUsed,
    summary: notUsed,
    receipt: notUsed,
    reprint: notUsed,
    lateCharge: notUsed,
    reduceLateCharge: notUsed,
  };
  render(
    <ReceivePayment
      api={api}
      data={PAYER_DATA}
      language="en"
      onSaved={() => undefined}
      propertyId="prop-1"
    />,
  );
  fireEvent.change(screen.getByLabelText(/^Customer/), {
    target: { value: PAYER },
  });
  await screen.findAllByText("INV000001");
  await settle();
  return {
    give,
    fail,
    typeAmount: () => {
      const box = document.getElementById("rp-amt");
      if (box === null) throw new Error("no box for the amount");
      fireEvent.change(box, { target: { value: "400.00" } });
    },
    send: async () => {
      fireEvent.click(screen.getByRole("button", { name: "Receive payment" }));
      const step = await screen.findByRole("dialog");
      fireEvent.click(
        within(step).getByRole("button", { name: "Receive payment" }),
      );
      await settle();
    },
  };
}

/** A money window in small, as New Reservation, Receive deposit and Sign Lease are one: it asks as
 * long as it is open, and the answer to its save closes it. */
function MoneyWindow() {
  useLeaveGuard(true, "en");
  return <p>The money window is open</p>;
}
function MoneyWindowPage({ answer }: { answer: Promise<void> }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    void answer.then(() => {
      setOpen(false);
    });
  }, [answer]);
  return (
    <>
      <BackLink language="en" parent="payments" />
      {open ? <MoneyWindow /> : <p>The money window is closed</p>}
    </>
  );
}

function unitWithRent(number: string, cents: number | null): UnitResource {
  return {
    unit_id: `unit-${number}`,
    unit_number: number,
    status: "VACANT",
    default_monthly_rent_usd_cents: cents,
  } as UnitResource;
}
const RENT_UNITS = [
  unitWithRent("U401", 45_000),
  unitWithRent("U402", 50_000),
  unitWithRent("U403", null),
];
const RENT = "Monthly Rent";
const DEPOSIT = "Security Deposit";

/** The real New Lease, at the moment its boxes show. */
async function openNewLease(mode: LeaseFormMode) {
  render(
    <LeaseForm
      api={{} as LeaseApi}
      customerApi={{
        list: () =>
          Promise.resolve({ items: [], next_cursor: null, can_manage: true }),
      }}
      language="en"
      metersApi={{ loadMeters: noAnswer }}
      mode={mode}
      propertyId="prop-1"
      reservationApi={{ get: notUsed }}
      servicesApi={{ read: noAnswer, addService: notUsed }}
      unitApi={{
        list: () =>
          Promise.resolve({
            items: RENT_UNITS,
            next_cursor: null,
            can_manage: true,
          }),
        get: () => Promise.resolve(unitWithRent("P01", 3_500)),
      }}
    />,
  );
  await screen.findByLabelText(RENT);
}

/** The date box in a form that an answer draws. Most forms keep each text that is typed. With
 * `wholeDaysOnly` the form keeps whole days only, as the three boxes of Statements do. */
function DateForm({
  answer,
  wholeDaysOnly,
}: {
  answer: Promise<void>;
  wholeDaysOnly: boolean;
}) {
  const [shown, setShown] = useState(false);
  const [day, setDay] = useState("2026-02-15");
  const [language, setLanguage] = useState<"en" | "km">("en");
  useEffect(() => {
    void answer.then(() => {
      setShown(true);
    });
  }, [answer]);
  if (!shown) return <p>Loading</p>;
  const set = (name: string, press: () => void) => (
    <button onClick={press} type="button">
      {name}
    </button>
  );
  return (
    <>
      <label htmlFor="day">Day</label>
      <DateInput
        id="day"
        language={language}
        onChange={(next) => {
          if (!wholeDaysOnly || isDay(next)) setDay(next);
        }}
        value={day}
      />
      {set("Set 20 March", () => {
        setDay("2026-03-20");
      })}
      {set("Set no day", () => {
        setDay("");
      })}
      {set("Set Khmer", () => {
        setLanguage("km");
      })}
      <output>{day}</output>
    </>
  );
}

/** One change by a person: the new text, and the cursor where the change was made. */
function editAt(box: HTMLInputElement, value: string, cursor: number) {
  fireEvent.change(box, {
    target: { value, selectionStart: cursor, selectionEnd: cursor },
  });
}

/** A Lease warning in small. It has typed values until the answer says that it is recorded. */
function WarningDraft({
  answer,
  onDirty,
}: {
  answer: Promise<void>;
  onDirty: (value: boolean) => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [recorded, setRecorded] = useState(false);
  useEffect(() => {
    void answer.then(() => {
      setDirty(false);
      setRecorded(true);
    });
  }, [answer]);
  useEnforcementDraft(dirty, onDirty);
  return (
    <>
      <label>
        Reason
        <input
          onChange={() => {
            setDirty(true);
          }}
        />
      </label>
      {recorded && <p>The warning is recorded</p>}
    </>
  );
}

describe("On a slow device: boxes and questions (T119)", () => {
  it("TEST-FE-3036 (UX-45, T119) a money window: at the moment the page says that the payment is recorded, or the window has closed after its save, a reload, Back and Back to Payments no longer ask; before that, and after no clear answer, they ask", async () => {
    await effectsAreLate();
    const address = hashForPage("payments", "receive");
    window.history.replaceState(null, "", address);
    const problems: string[] = [];
    const words = (asks: boolean) => (asks ? "asks" : "does not ask");
    const check = (moment: string, want: boolean) => {
      for (const [way, asks] of LEAVE_WAYS) {
        const found = asks();
        if (found !== want)
          problems.push(
            `${moment}: ${way} ${words(found)}, want: ${words(want)}`,
          );
      }
    };

    let payment = await openReceivePayment();
    check("Receive payment, nothing typed", false);
    payment.typeAmount();
    check("Receive payment, an amount typed", true);
    await payment.send();
    check("Receive payment, while the payment runs", true);
    payment.give(RECORDED);
    await screen.findByText("Payment recorded");
    check('Receive payment, at the moment "Payment recorded" shows', false);
    await settle();
    check('Receive payment, a while after "Payment recorded"', false);
    cleanup();

    payment = await openReceivePayment();
    payment.typeAmount();
    await payment.send();
    payment.fail(new Error("no answer"));
    await settle();
    check("Receive payment, after no clear answer", true);
    cleanup();

    const { answer, give } = held<undefined>();
    render(<MoneyWindowPage answer={answer} />);
    check("A money window that is open", true);
    give(undefined);
    await screen.findByText("The money window is closed");
    check("A money window, at the moment its save has closed it", false);
    cleanup();

    window.history.replaceState(null, "", hashForPage("home"));
    expect(problems.join("\n")).toBe("");
  });

  it("TEST-FE-3038 (UX-45, DL-110, T119) New Lease: a Monthly Rent or Security Deposit typed as soon as the form shows stays; a box that is not typed follows the chosen Unit", async () => {
    await effectsAreLate();
    const problems: string[] = [];
    const type = (label: string, value: string) => {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    };
    const check = (moment: string, typed: string, want: [string, string]) => {
      for (const [index, label] of [RENT, DEPOSIT].entries()) {
        const { value } = screen.getByLabelText<HTMLInputElement>(label);
        if (value !== want[index])
          problems.push(
            `${moment}: ${label === typed ? "" : `${label} `}"${value}", want "${String(want[index])}"`,
          );
      }
    };

    for (const [name, mode, usual] of [
      ["New Lease", { kind: "unit", unitId: "unit-U401" }, "450.00"],
      ["New Lease with no Unit chosen", { kind: "new" }, ""],
      ["New Parking agreement", { kind: "space", unitId: "unit-P01" }, "35.00"],
    ] as const) {
      await openNewLease(mode);
      type(RENT, "600");
      await settle();
      // The Security Deposit is one month's Rent until it is typed itself.
      check(`${name}, ${RENT} typed as the form shows`, RENT, ["600", "600"]);
      cleanup();

      await openNewLease(mode);
      type(DEPOSIT, "700");
      await settle();
      check(`${name}, ${DEPOSIT} typed as the form shows`, DEPOSIT, [
        usual,
        "700",
      ]);
      cleanup();

      await openNewLease(mode);
      type(RENT, "600");
      type(DEPOSIT, "700");
      await settle();
      check(`${name}, both typed as the form shows`, "", ["600", "700"]);
      cleanup();
    }

    // These pass on the code before too, and must stay so: a Unit is chosen, and then another one.
    for (const [what, label, value, wants] of [
      [
        "nothing typed",
        "",
        "",
        [
          ["450.00", "450.00"],
          ["500.00", "500.00"],
          ["", ""],
        ],
      ],
      [
        `${DEPOSIT} typed before`,
        DEPOSIT,
        "700",
        [
          ["450.00", "700"],
          ["500.00", "700"],
          ["", "700"],
        ],
      ],
      [
        `${RENT} typed before`,
        RENT,
        "600",
        [
          ["600", "600"],
          ["600", "600"],
          ["600", "600"],
        ],
      ],
    ] as [string, string, string, [string, string][]][]) {
      await openNewLease({ kind: "new" });
      await settle();
      if (label !== "") type(label, value);
      for (const [index, want] of wants.entries()) {
        const unit = RENT_UNITS[index];
        if (unit === undefined) throw new Error("no such Unit");
        type("Unit", unit.unit_id);
        await settle();
        check(
          `New Lease, ${what}, then Unit ${unit.unit_number} chosen`,
          "",
          want,
        );
      }
      cleanup();
    }

    expect(problems.join("\n")).toBe("");
  });

  it("TEST-FE-3040 (UX-45, T119) a date box: a date corrected in the middle as soon as the box shows keeps its text and its cursor, also in a form that keeps whole days only; a day from the calendar or from the form still takes its place", async () => {
    await effectsAreLate();
    const problems: string[] = [];
    const HALF = "15/0/2026";

    for (const wholeDaysOnly of [false, true]) {
      const form = wholeDaysOnly ? "Date box, whole days only" : "Date box";
      const corrected = `${form}, corrected as it shows`;
      const { answer, give } = held<undefined>();
      render(<DateForm answer={answer} wholeDaysOnly={wholeDaysOnly} />);
      give(undefined);
      const box = await screen.findByLabelText<HTMLInputElement>("Day");
      const holds = (moment: string, want: string) => {
        if (box.value !== want)
          problems.push(`${moment}: "${box.value}", want "${want}"`);
      };
      const cursorAt = (moment: string, want: number) => {
        if (box.selectionStart !== want)
          problems.push(
            `${moment}: the cursor is at ${String(box.selectionStart)}, want ${String(want)}`,
          );
      };
      const formHas = (moment: string, want: string) => {
        const found = screen.getByRole("status").textContent;
        if (found !== want)
          problems.push(`${moment}: the form has "${found}", want "${want}"`);
      };
      const press = (name: string) => {
        fireEvent.click(screen.getByRole("button", { name }));
      };

      // The 2 of the month is taken out, and then a 3 is typed where the cursor is.
      editAt(box, HALF, 4);
      await settle();
      holds(corrected, HALF);
      cursorAt(corrected, 4);
      const cursor = box.selectionStart ?? 0;
      editAt(
        box,
        `${box.value.slice(0, cursor)}3${box.value.slice(cursor)}`,
        cursor + 1,
      );
      await settle();
      holds(`${corrected}, then the next digit`, "15/03/2026");
      formHas(`${corrected}, then the next digit`, "2026-03-15");

      // The rest passes on the code before too, and must stay so.
      press("Calendar");
      press("Today");
      const today = screen.getByRole("status").textContent;
      if (!isDay(today))
        problems.push(
          `${form}, Today in the calendar: the form has "${today}"`,
        );
      holds(
        `${form}, Today in the calendar`,
        today.split("-").reverse().join("/"),
      );
      editAt(box, HALF, 4);
      press("Set Khmer");
      await settle();
      holds(`${form}, half typed, then another language`, HALF);
      cursorAt(`${form}, half typed, then another language`, 4);
      press("Set 20 March");
      await settle();
      holds(`${form}, half typed, then a day from the form`, "20/03/2026");
      formHas(`${form}, half typed, then a day from the form`, "2026-03-20");
      press("Set no day");
      await settle();
      holds(`${form}, a whole day, then cleared by the form`, "");
      press("Set 20 March");
      await settle();
      holds(`${form}, empty, then a day from the form`, "20/03/2026");
      cleanup();
    }

    expect(problems.join("\n")).toBe("");
  });

  it("TEST-FE-3042 (UX-45, DL-243, T119) Joint Inspection: the signature pad that shows after the first signature is saved has its full size at the first touch, so the first line is not wiped", async () => {
    await effectsAreLate();
    // The test browser draws nothing. A new size wipes a real pad, so the size is what counts. With
    // no layout here the pad takes 600 by 200.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (give) => {
        give(new Blob(["x"], { type: "image/png" }));
      },
    );
    const problems: string[] = [];
    const form = openForm(READY);
    await screen.findByRole("group", { name: "Lamp" });
    const toSign = buttonIn("Steps", /Sign$/);
    if (!toSign) throw new Error("no step Sign");
    fireEvent.click(toSign);
    const first = screen.getByRole("img", { name: "Tenant signs here" });
    fireEvent.pointerDown(first);
    fireEvent.pointerUp(first);
    fireEvent.click(screen.getByRole("button", { name: "Save signature" }));
    await settle();
    form.answer();

    const pad = await screen.findByRole<HTMLCanvasElement>("img", {
      name: "Staff member signs here",
    });
    const { width, height } = pad;
    fireEvent.pointerDown(pad);
    fireEvent.pointerMove(pad);
    fireEvent.pointerUp(pad);
    if (width !== 600)
      problems.push(
        `Signature pad: ${String(width)} wide at the first touch, want 600`,
      );
    if (height !== 200)
      problems.push(
        `Signature pad: ${String(height)} high at the first touch, want 200`,
      );
    await settle();
    if (pad.width !== width || pad.height !== height)
      problems.push(
        `Signature pad: its size changes to ${String(pad.width)} by ${String(pad.height)} after the first line, which wipes the line`,
      );
    expect(problems.join("\n")).toBe("");
  });

  it("TEST-FE-3044 (UX-45, T119) a Lease warning: at the moment the page says that it is recorded, its values no longer count as not sent", async () => {
    await effectsAreLate();
    const problems: string[] = [];
    let notSent = false;
    const onDirty = (value: boolean) => {
      notSent = value;
    };
    const check = (moment: string, want: boolean) => {
      if (notSent !== want)
        problems.push(
          `Lease warning, ${moment}: ${want ? "does not count" : "still counts"} as not sent`,
        );
    };
    const { answer, give } = held<undefined>();
    render(<WarningDraft answer={answer} onDirty={onDirty} />);
    check("nothing typed", false);
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Noise at night" },
    });
    check("typed", true);
    give(undefined);
    await screen.findByText("The warning is recorded");
    check("at the moment it is recorded", false);
    await settle();
    check("a while after it is recorded", false);
    expect(problems.join("\n")).toBe("");
  });
});
