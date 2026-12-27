// T123 (UX-42, UX-45, DL-434): what the app says about a Start of a Joint Inspection, in the four
// places that have one: the form (a replacement), the Lease card, the list of the Inspections page
// and its Start window. TEST-FE-3004. Made-up data only.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import {
  type AuthenticationApi,
  AuthenticationError,
  type SessionData,
} from "../authClient";
import { InspectionsPage } from "../inspections/InspectionsPage";
import {
  type InspectionLeaseRow,
  type ProblemsApi,
  problemsApi,
} from "../problems/problemsClient";
import { useLeaveGuard } from "../shell/leaveGuard";
import { useHashPage } from "../shell/useHashPage";
import {
  type JointApi,
  JointError,
  type JointInspection,
  type JointRow,
  jointApi,
} from "./jointClient";
import { LeaseJointCard } from "./LeaseJointCard";

const ON_ITS_WAY =
  "The inspection is being started. The buttons here are off until the answer comes.";
const STARTING = "Starting…";
const LIST_READING = "The list is being read again.";
const LIST_FAILED = "The inspections could not be loaded.";
const NOT_KNOWN =
  "The app did not get a clear answer, so it is not known if the inspection was started. Look for it under Continue on the Inspections page first.";
const IS_STARTED =
  "The inspection is started: JI000002. Look for it under Continue on the Inspections page.";
const NO_RIGHT = "Your role cannot do this.";
const ALREADY = "This inspection is already started. Open it and go on.";
const LOOK_FOR_IT = "Look for it under Continue on the Inspections page.";
const IS_DONE = "This inspection is done. A Manager can replace it.";
const LINK = "Go on with JI000002";

const LIST = "#/inspections";
const OTHER_PAGE = "#/units";
const OPENED = "#/inspections/ji%3Aji-new";

const PLACES = ["form", "card", "list", "window"] as const;
type Place = (typeof PLACES)[number];
const ADDRESS: Record<Place, string> = {
  form: "#/inspections/ji%3Aji-1",
  card: "#/leases/lease-1",
  list: LIST,
  window: LIST,
};
const START_BUTTON: Record<Place, string> = {
  form: "Start the replacement",
  card: "Start move-in inspection",
  list: "Start U101 · Move-in",
  window: "Move-in U101",
};

const noAnswer = () => new JointError(503);
const noRight = () => new JointError(403);
const alreadyStarted = () =>
  new JointError(409, ALREADY, "JOINT_INSPECTION_STARTED");

/** Each place that the page was asked to scroll to. jsdom has no scrollIntoView. */
const scrolled: { place: Element; block: string | undefined }[] = [];

beforeEach(() => {
  scrolled.length = 0;
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value(this: Element, how?: ScrollIntoViewOptions) {
      scrolled.push({ place: this, block: how?.block });
    },
  });
  // A device of its own: Node on some computers has no storage that works in a test.
  const device = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    clear: () => {
      device.clear();
    },
    getItem: (key: string) => device.get(key) ?? null,
    key: (index: number) => [...device.keys()][index] ?? null,
    get length() {
      return device.size;
    },
    removeItem: (key: string) => {
      device.delete(key);
    },
    setItem: (key: string, value: string) => {
      device.set(key, value);
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

function inspection(extra: Partial<JointInspection>): JointInspection {
  return {
    inspection_id: "ji-new",
    inspection_number: "JI000002",
    kind: "MOVE_IN",
    status: "DRAFT",
    version: 1,
    inspection_date: "2026-11-16",
    lease_id: "lease-1",
    lease_number: "U101L0001",
    unit_id: "U101",
    unit_number: "U101",
    tenant_name: "Tenant One",
    move_in_id: null,
    move_in_number: null,
    replaces: null,
    replace_reason: null,
    replaced_by: null,
    keys: {
      door_keys: 1,
      key_cards: 0,
      mailbox_keys: 0,
      other_keys: 0,
      other_keys_note: null,
    },
    move_in_keys: null,
    started_by: "Staff One",
    done_at: null,
    done_by: null,
    lines: [],
    meters: [],
    signatures: { tenant: null, staff: null },
    move_out_inspection_id: null,
    ...extra,
  };
}

/** The Draft that a Start made, as the list of the Inspections page has it. */
function draftRow(lease_id: string, extra: Partial<JointRow> = {}): JointRow {
  return {
    inspection_id: "ji-new",
    inspection_number: "JI000002",
    kind: "MOVE_IN",
    status: "DRAFT",
    inspection_date: "2026-11-16",
    lease_id,
    lease_number: "U101L0001",
    unit_id: "U101",
    unit_number: "U101",
    tenant_name: "Tenant One",
    problems: 0,
    new_problems: null,
    marked: 0,
    lines: 3,
    replaces_number: null,
    replaced_by_number: null,
    done_at: null,
    ...extra,
  };
}

interface Waiting<T> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

/** The server of one Property. Each Start waits until the test answers it. A read of the list
 * answers at once with `rows`, and with `hold` it waits too. */
function openOffice(lease: string) {
  const starts: Waiting<JointInspection>[] = [];
  const reads: Waiting<JointRow[]>[] = [];
  const office = {
    starts,
    reads,
    hold: false,
    rows: [] as JointRow[],
    sentReads: 0,
  };
  const leaseRow = (
    lease_id: string,
    unit_number: string,
  ): InspectionLeaseRow => ({
    lease_id,
    lease_number: `${unit_number}L0001`,
    status: "SIGNED",
    unit_id: unit_number,
    unit_number,
    tenant_name: "Tenant One",
    start_date: "2026-11-16",
    move_out_date: "2026-11-20",
    renewal: false,
    renewed: false,
    move_in: null,
    move_out: null,
  });
  const no = () => Promise.reject(new JointError(404));
  const joint: JointApi = {
    list: (_property, leaseId) => {
      // The Lease card reads only its own Lease.
      if (leaseId !== undefined) return Promise.resolve([]);
      office.sentReads += 1;
      if (!office.hold) return Promise.resolve(office.rows);
      return new Promise((resolve, reject) => {
        reads.push({ resolve, reject });
      });
    },
    get: (_property, id) =>
      Promise.resolve(
        id === "ji-1"
          ? inspection({
              inspection_id: "ji-1",
              inspection_number: "JI000001",
              status: "DONE",
              lease_id: lease,
              done_at: "2026-11-16T04:00:00Z",
              done_by: "Staff One",
            })
          : inspection({ inspection_id: id, lease_id: lease }),
      ),
    start: () =>
      new Promise((resolve, reject) => {
        starts.push({ resolve, reject });
      }),
    save: no,
    addFile: no,
    removeFile: no,
    finish: no,
    fileUrl: (_property, id) => `/files/${id}`,
    pdfUrl: (_property, id) => `/copies/${id}.pdf`,
  };
  const problems: ProblemsApi = {
    ...problemsApi,
    inspections: () =>
      Promise.resolve({
        as_of: "2026-11-16",
        move_outs: [],
        unit_checks: [],
        leases: [leaseRow(lease, "U101"), leaseRow(`${lease}-second`, "U102")],
      }),
  };
  return Object.assign(office, { joint, problems });
}
type Office = ReturnType<typeof openOffice>;

/** The Inspections page and a Lease page, as the app has them: both stay, one is on screen. */
function Pages({
  office,
  propertyId,
  leaseId,
}: {
  office: Office;
  propertyId: string;
  leaseId: string;
}) {
  const page = useHashPage();
  return (
    <>
      <div data-page="inspections" hidden={page !== "inspections"}>
        <InspectionsPage
          active={page === "inspections"}
          api={office.problems}
          jointApi={office.joint}
          language="en"
          propertyId={propertyId}
        />
      </div>
      <div data-page="leases" hidden={page !== "leases"}>
        <LeaseJointCard
          api={office.joint}
          kinds={["MOVE_IN", "MOVE_OUT"]}
          language="en"
          leaseId={leaseId}
          may={() => true}
          propertyId={propertyId}
        />
      </div>
      <label>
        Another box
        <input type="text" />
      </label>
    </>
  );
}

/** An open money window: leaving asks first. */
function MoneyWindow() {
  useLeaveGuard(true, "en");
  return null;
}

/** Lets everything that is on its way arrive. The test never waits for words that may not come. */
async function settle() {
  await act(async () => {
    for (let turn = 0; turn < 3; turn += 1)
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
  });
}

/** Opens another address, as a link does. */
async function go(address: string) {
  if (window.location.hash === address) return;
  act(() => {
    window.history.pushState(null, "", address);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await settle();
}

const plain = (element: Element | null) =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const buttonsIn = (area: Element | null) =>
  area === null ? [] : [...area.querySelectorAll("button")];
/** The button with this name. `queryByRole` takes too long for so many cases. */
const buttonIn = (area: Element | null, name: string) =>
  buttonsIn(area).find(
    (button) => (button.getAttribute("aria-label") ?? plain(button)) === name,
  );
/** The page that is on screen. */
const pageNow = () =>
  document.querySelector(
    '[data-page="inspections"]:not([hidden]), [data-page="leases"]:not([hidden])',
  );
const dialogNow = () =>
  pageNow()?.querySelector<HTMLElement>('[role="dialog"]') ?? null;

/** Presses as a person does: the button has the focus then. */
function pressButton(button: HTMLElement) {
  act(() => {
    button.focus();
  });
  fireEvent.click(button);
}

/** The start of a long sentence, for a message. */
const startOf = (words: string) =>
  words.length > 60 ? `${words.slice(0, 60)}…` : words;

describe("The messages of Start of a Joint Inspection (T123)", () => {
  it("TEST-FE-3004 (UX-42, UX-45, DL-434, T123) the answer to a Start comes into view with the focus, a started inspection has a link, words say that a Start is on its way and that the list is being read again, a Draft shown under Continue ends not known, and Sign out forgets it all", async () => {
    /** Everything that is wrong, one line for each place and moment, so one run shows it all. */
    const wrong = new Map<string, Set<string>>();
    const asked: string[] = [];
    let leaves = true;
    vi.spyOn(window, "confirm").mockImplementation((question = "") => {
      asked.push(question);
      return leaves;
    });
    let count = 0;

    /** What can be pressed and seen at one place, in `Pages` and in the whole app. */
    const at = (place: Place, office: Office, lease: string) => {
      let when = "";
      const check = (right: boolean, words: string) => {
        if (right) return;
        const moment = `${place}, ${when}`;
        wrong.set(moment, (wrong.get(moment) ?? new Set()).add(words));
      };
      const area = () => (place === "window" ? dialogNow() : pageNow());
      const click = (name: string, where: Element | null = area()) => {
        const button = buttonIn(where, name);
        check(button !== undefined, `the button "${name}" is not there`);
        if (button !== undefined) pressButton(button);
        return button;
      };
      const reason = () =>
        area()?.querySelector<HTMLInputElement>("#ji-reason") ?? null;
      let pressed: HTMLElement | undefined;

      const saysIt = (words: string) => plain(area()).includes(words);
      const onScreen = (element: Element, words: string) =>
        element !== document.body && plain(element).startsWith(words);
      const link = () =>
        [...(area()?.querySelectorAll("a") ?? [])].find(
          (one) => plain(one) === LINK,
        );

      const one = {
        office,
        lease,
        area,
        check,
        click,
        link,
        reason,
        saysIt,
        /** What happened before the checks that follow, for the message. */
        now: (words: string) => {
          when = words;
        },
        /** Opens the box of Replace, or the Start window, when it is not open. */
        openPlace: () => {
          if (place === "form" && reason() === null) click("Replace");
          if (place === "window" && dialogNow() === null)
            click("Start inspection", pageNow());
        },
        /** Presses Start, or Enter in the reason box. It is on its way until `answer`. */
        press: async (how: "Start" | "Enter" = "Start") => {
          await go(ADDRESS[place]);
          one.openPlace();
          const box = reason();
          if (box !== null)
            fireEvent.change(box, { target: { value: "Wrong keys" } });
          if (how === "Start") pressed = click(START_BUTTON[place]);
          else {
            pressed = buttonIn(area(), START_BUTTON[place]);
            check(
              box !== null && pressed !== undefined,
              "there is no reason box with a Start button",
            );
            act(() => {
              box?.focus();
            });
            // As a browser does: Enter clicks the button of the form, and the focus stays in the box.
            if (box !== null && pressed !== undefined)
              if (fireEvent.keyDown(box, { key: "Enter" }))
                fireEvent.click(pressed);
          }
          await settle();
        },
        /** A person with a keyboard still sees where they are: the focus is in the place of the
         * press, on something that is on screen and not off. */
        hasFocus: () => {
          const { activeElement } = document;
          const own =
            place === "form" ? (reason()?.closest("form") ?? null) : area();
          const on =
            activeElement === null || activeElement === document.body
              ? "nothing"
              : activeElement.id === "ji-reason"
                ? "the reason box"
                : `"${startOf(activeElement.getAttribute("aria-label") ?? plain(activeElement))}"`;
          const fault =
            on === "nothing"
              ? "want something in this place"
              : activeElement?.matches(":disabled") === true
                ? "which is off"
                : activeElement?.closest(
                      '[hidden], [inert], [aria-hidden="true"], .ui-sr',
                    )
                  ? "which is not on screen"
                  : own?.contains(activeElement) !== true
                    ? "which is outside this place"
                    : null;
          check(fault === null, `the focus is on ${on}, ${fault ?? ""}`);
        },
        /** The answer to the oldest Start comes now. */
        answer: async (how: JointError | "started") => {
          const oldest = office.starts.shift();
          check(oldest !== undefined, "no Start was sent");
          if (how !== "started") oldest?.reject(how);
          else oldest?.resolve(inspection({ lease_id: lease }));
          await settle();
        },
        /** The answer to a read of the list that waits. */
        read: async (which: "oldest" | "newest", how: JointRow[] | "fails") => {
          const read =
            which === "oldest" ? office.reads.shift() : office.reads.pop();
          check(read !== undefined, "no read of the list was sent");
          if (how === "fails") read?.reject(noAnswer());
          else read?.resolve(how);
          await settle();
        },
        says: (...sentences: string[]) => {
          for (const words of sentences)
            check(saysIt(words), `the page does not say "${startOf(words)}"`);
        },
        saysNot: (...sentences: string[]) => {
          for (const words of sentences)
            check(!saysIt(words), `the page says "${startOf(words)}"`);
        },
        /** The message has the focus, and the page was asked to bring it to the middle. */
        isInView: (words: string) => {
          check(
            document.activeElement !== null &&
              onScreen(document.activeElement, words),
            "the answer has not the focus",
          );
          check(
            scrolled.some(
              ({ place: to, block }) =>
                onScreen(to, words) && block === "center",
            ),
            "the page is not asked to scroll to the answer",
          );
        },
        isNotMoved: (words: string) => {
          check(
            document.activeElement === null ||
              !onScreen(document.activeElement, words),
            "the answer takes the focus",
          );
          check(
            !scrolled.some(({ place: to }) => onScreen(to, words)),
            "the page scrolls to the answer",
          );
        },
        /** A person who is told so by a screen reader: an alert, or a status. */
        roleOf: (words: string) =>
          [
            ...(area()?.querySelectorAll('[role="alert"], [role="status"]') ??
              []),
          ]
            .filter((element) => plain(element).includes(words))
            .at(-1),
        /** The words and the buttons while the Start is on its way. */
        isOnItsWay: () => {
          const { roleOf } = one;
          check(
            saysIt(ON_ITS_WAY),
            "no words say that the Start is on its way",
          );
          if (saysIt(ON_ITS_WAY))
            check(
              roleOf(ON_ITS_WAY)?.getAttribute("role") === "status",
              "the words that the Start is on its way are not a status",
            );
          if (place === "form")
            check(reason()?.disabled === true, "the reason box is on");
          if (place === "list" || place === "window") {
            const starting = buttonsIn(area()).filter(
              (button) => plain(button) === STARTING,
            );
            check(
              starting.length === 1 && starting[0] === pressed,
              `"${STARTING}" is on ${String(starting.length)} buttons, want only the pressed one`,
            );
          }
          // Passes before the change too, and must stay so.
          check(
            (pressed?.isConnected === true
              ? pressed
              : buttonIn(area(), START_BUTTON[place])
            )?.matches(":disabled") === true,
            "the pressed button is on",
          );
        },
        startIs: (want: "on" | "off", name = START_BUTTON[place]) => {
          const off = buttonIn(area(), name)?.disabled;
          const is = off === undefined ? "not there" : off ? "off" : "on";
          check(is === want, `the button "${name}" is ${is}, want ${want}`);
        },
        /** The app remembers no lost Start: a refusal says only its own reason. */
        isForgotten: async (words: string) => {
          when = `${words}, and then a 403`;
          await one.press();
          await one.answer(noRight());
          one.says(NO_RIGHT);
          check(!saysIt(NOT_KNOWN), "still not known if it was started");
        },
        /** The app still remembers the lost Start. */
        isRemembered: async (words: string) => {
          when = `${words}, and then a 403`;
          await one.press();
          await one.answer(noRight());
          one.says(NOT_KNOWN, NO_RIGHT);
        },
      };
      return one;
    };

    /** Draws the pages. Each case has its own Property and Leases, so no case knows another one. */
    const open = async (place: Place) => {
      cleanup();
      asked.length = 0;
      scrolled.length = 0;
      leaves = true;
      count += 1;
      const lease = `lease-${String(count)}`;
      const office = openOffice(lease);
      window.history.pushState(null, "", ADDRESS[place]);
      render(
        <Pages
          leaseId={lease}
          office={office}
          propertyId={`property-${String(count)}`}
        />,
      );
      await settle();
      return at(place, office, lease);
    };
    type One = Awaited<ReturnType<typeof open>>;
    /** The person says "Stay" to the leave question, so a Start that works does not open. */
    const stay = () => {
      render(<MoneyWindow />);
      leaves = false;
    };

    for (const place of PLACES) {
      // ---- the words while it is on its way, and the answer in view ----
      for (const [what, how, words, sentence, role] of [
        ["a 403", noRight(), NO_RIGHT, NO_RIGHT, "alert"],
        ["a 503", noAnswer(), NOT_KNOWN, NOT_KNOWN, "alert"],
        [
          "a 409, already started",
          alreadyStarted(),
          ALREADY,
          `${ALREADY} ${LOOK_FOR_IT}`,
          "alert",
        ],
        [
          "a 409, done",
          new JointError(409, IS_DONE, "JOINT_INSPECTION_DONE"),
          IS_DONE,
          IS_DONE,
          "alert",
        ],
        [
          "a Start that worked and did not open",
          "started",
          IS_STARTED,
          IS_STARTED,
          "status",
        ],
      ] as const) {
        const one = await open(place);
        one.now("the Start is on its way");
        await one.press();
        one.isOnItsWay();
        one.hasFocus();
        one.now(`after ${what}`);
        if (how === "started") stay();
        await one.answer(how);
        one.says(words);
        one.isInView(words);
        if (sentence !== words)
          one.check(
            one.saysIt(sentence),
            "already started, but not where to look",
          );
        // Passes before the change too, and must stay so: only a started one has a place to look.
        if (words === IS_DONE) one.saysNot(LOOK_FOR_IT);
        const message = one.roleOf(words);
        one.check(
          message?.getAttribute("role") === role,
          `the answer is ${message?.getAttribute("role") ?? "no message"}, want ${role}`,
        );
        // These pass before the change too, and must stay so: nothing is on its way any more.
        one.saysNot(ON_ITS_WAY, STARTING);
        one.startIs("on");
        if (place === "form")
          one.check(one.reason()?.disabled === false, "the reason box is off");

        if (how !== "started") continue;
        one.check(
          message !== undefined &&
            message.closest(".ui-error, .ui-notice.warn") === null,
          "the success is drawn as an error or a warning",
        );
        const link = one.link();
        one.check(link !== undefined, "there is no link to JI000002");
        if (link === undefined) continue;
        one.check(
          link.getAttribute("href") === OPENED,
          "the link goes to another address",
        );
        asked.length = 0;
        leaves = true;
        fireEvent.click(link);
        await settle();
        one.check(
          window.location.hash === OPENED,
          "the link does not open the inspection",
        );
        one.check(
          asked.length === 1,
          `the link asks ${String(asked.length)} times before leaving, want 1`,
        );
      }

      // ---- the person left and came back while it is on its way ----
      const back = await open(place);
      back.now("opened again while the Start is on its way");
      await back.press();
      await go(OTHER_PAGE);
      await go(ADDRESS[place]);
      back.openPlace();
      back.isOnItsWay();

      // The next two pass before the change too, and must stay so: an answer never moves a person
      // who is on another page, or who types in another box.
      const old = await open(place);
      old.now("the answer came on another page");
      await old.press();
      await go(OTHER_PAGE);
      await old.answer(noAnswer());
      old.isNotMoved(NOT_KNOWN);
      await go(ADDRESS[place]);
      old.says(NOT_KNOWN);
      old.isNotMoved(NOT_KNOWN);

      const types = await open(place);
      types.now("the cursor is in another box");
      await types.press();
      const box = screen.getByLabelText("Another box");
      act(() => {
        box.focus();
      });
      await types.answer(noAnswer());
      types.says(NOT_KNOWN);
      types.isNotMoved(NOT_KNOWN);
      types.check(
        document.activeElement === box,
        "the cursor left the other box",
      );
    }

    // Enter in the reason box sends the replacement too. The box goes off while it has the focus.
    const enter = await open("form");
    enter.now("the Start is on its way after Enter in the reason box");
    await enter.press("Enter");
    enter.isOnItsWay();
    enter.hasFocus();
    // Passes before the change too, and must stay so: the answer takes the focus.
    enter.now("after Enter in the reason box and a 503");
    await enter.answer(noAnswer());
    enter.says(NOT_KNOWN);
    enter.isInView(NOT_KNOWN);

    // Passes before the change too, and must stay so: the Start of the list has its answer while
    // the person types in the Start window.
    const inWindow = await open("list");
    inWindow.now("the cursor is in the Start window");
    await inWindow.press();
    inWindow.click("Start inspection");
    const find = document.querySelector<HTMLElement>("#insp-find");
    act(() => {
      find?.focus();
    });
    await inWindow.answer(noAnswer());
    inWindow.says(NOT_KNOWN);
    inWindow.isNotMoved(NOT_KNOWN);
    inWindow.check(
      find !== null && document.activeElement === find,
      "the cursor left the box of the Start window",
    );

    // ---- the list is being read again ----
    /** The line above the tabs and in the open Start window, and every Start of the two. */
    const isRead = (one: One, reads: boolean) => {
      const page = pageNow();
      const dialog = dialogNow();
      const line = [...(page?.querySelectorAll("*") ?? [])]
        .filter(
          (element) =>
            dialog?.contains(element) !== true &&
            !element.contains(dialog) &&
            plain(element).includes(LIST_READING),
        )
        .at(-1);
      const tabs = page?.querySelector('[role="tablist"]') ?? null;
      if (reads) {
        one.check(
          line !== undefined &&
            tabs !== null &&
            (line.compareDocumentPosition(tabs) &
              Node.DOCUMENT_POSITION_FOLLOWING) !==
              0,
          "nothing above the tabs says that the list is being read",
        );
        if (dialog !== null)
          one.check(
            plain(dialog).includes(LIST_READING),
            "nothing in the Start window says that the list is being read",
          );
      } else
        one.check(
          !plain(page).includes(LIST_READING),
          "the page says that the list is being read",
        );
      for (const [where, name] of [
        [page, START_BUTTON.list],
        [dialog, START_BUTTON.window],
      ] as const) {
        if (where === null) continue;
        const off = buttonIn(where, name)?.disabled;
        const is = off === undefined ? "not there" : off ? "off" : "on";
        const want = reads ? "off" : "on";
        one.check(is === want, `the button "${name}" is ${is}, want ${want}`);
      }
    };
    /** The read never answers. The person starts it again where the line stands. */
    const readsAgain = async (one: One): Promise<boolean> => {
      const button = buttonIn(one.area(), "Try again");
      const canPress = button?.disabled === false;
      one.check(
        canPress,
        'the list is being read and never answers: no "Try again" there',
      );
      if (button === undefined || !canPress) return false;
      const before = one.office.sentReads;
      pressButton(button);
      await settle();
      one.check(
        one.office.sentReads === before + 1,
        `"Try again" reads the list ${String(one.office.sentReads - before)} times, want 1`,
      );
      return true;
    };
    /** A Start with no clear answer. The read of the list after it waits. */
    const lose = async (one: One, how: JointError | "started" = noAnswer()) => {
      await one.press();
      if (how === "started") stay();
      one.office.hold = true;
      await one.answer(how);
    };
    const stray = [
      draftRow("lease-stray", {
        inspection_id: "ji-old",
        inspection_number: "JI000009",
      }),
    ];

    for (const place of ["list", "window"] as const) {
      for (const [what, how] of [
        ["a 503", noAnswer()],
        ["a Start that worked and did not open", "started"],
      ] as const) {
        const one = await open(place);
        one.now(`the list is read after ${what}`);
        await lose(one, how);
        isRead(one, true);
        // Passes before the change too, and must stay so.
        one.now(`the list was read after ${what}`);
        await one.read("newest", []);
        isRead(one, false);
      }

      // The read fails: Start is on again, with the notice and "Try again".
      const failed = await open(place);
      await lose(failed);
      // Passes before the change too, and must stay so.
      failed.now("the read of the list failed");
      await failed.read("newest", "fails");
      isRead(failed, false);
      failed.check(
        plain(pageNow()).includes(LIST_FAILED),
        "the page does not say that the list could not be read",
      );
      failed.now('the list is read after "Try again"');
      failed.click("Try again", pageNow());
      await settle();
      isRead(failed, true);
      failed.check(
        !plain(pageNow()).includes(LIST_FAILED),
        "the page still says that the list could not be read",
      );
      if (await readsAgain(failed)) {
        isRead(failed, true);
        failed.now('the list was read after a second "Try again"');
        await failed.read("newest", []);
        isRead(failed, false);
      }

      // The first read never answers, and the person starts it again.
      const hangs = await open(place);
      hangs.now("the read after a 503 never answers");
      await lose(hangs);
      if (await readsAgain(hangs)) {
        isRead(hangs, true);
        hangs.now("the first read never answered, and the new one worked");
        await hangs.read("newest", []);
        isRead(hangs, false);
      }

      // The read before ends first. Only the newest read counts.
      for (const how of [stray, "fails"] as const) {
        const end = how === "fails" ? "failed" : "worked";
        const older = await open(place);
        older.now("the read after a 503 never answers");
        await lose(older);
        if (!(await readsAgain(older))) continue;
        older.now(`the older read ${end}, and the newest is on its way`);
        await older.read("oldest", how);
        isRead(older, true);
        older.check(
          !/JI000009|could not be loaded/.test(plain(pageNow())),
          "the page shows what the older read brought",
        );
        older.now(`the older read ${end}, and then the newest worked`);
        await older.read("newest", []);
        isRead(older, false);
      }
    }

    // Two Starts, of the list and of the Start window, with no clear answer: two reads, also
    // without "Try again".
    for (const how of [stray, "fails"] as const) {
      const end = how === "fails" ? "failed" : "worked";
      const two = await open("list");
      two.now("two Starts are on their way");
      await two.press();
      two.click("Start inspection");
      two.click("Move-in U102", dialogNow());
      await settle();
      two.office.hold = true;
      await two.answer(noAnswer());
      await two.answer(noAnswer());
      two.check(
        two.office.reads.length === 2,
        `${String(two.office.reads.length)} reads are on their way, want 2`,
      );
      two.now(`two reads, the older ${end}, and the newest is on its way`);
      await two.read("oldest", how);
      isRead(two, true);
      // These pass before the change too, and must stay so.
      two.check(
        !/JI000009|could not be loaded/.test(plain(pageNow())),
        "the page shows what the older read brought",
      );
      two.now(`two reads, the older ${end}, and the newest worked`);
      await two.read("newest", []);
      isRead(two, false);
    }

    // Passes before the change too, and must stay so: the list that is read because the person
    // comes back to the page says nothing, and Start stays on.
    const cameBack = await open("list");
    cameBack.now("back on the page, no Start was pressed");
    cameBack.office.hold = true;
    await go(OTHER_PAGE);
    await go(LIST);
    isRead(cameBack, false);

    // ---- the app has shown the Draft under Continue ----
    for (const place of PLACES) {
      const shown = await open(place);
      shown.now("after a 503, and the Draft was shown under Continue");
      await shown.press();
      shown.office.rows = [draftRow(shown.lease)];
      await shown.answer(noAnswer());
      if (place === "form" || place === "card") await go(LIST);
      shown.check(
        plain(pageNow()).includes("JI000002"),
        "the Draft is not shown under Continue",
      );
      await go(ADDRESS[place]);
      // The form is closed when the list opens, so nothing of it is left to change.
      if (place !== "form") {
        shown.check(
          !shown.saysIt(NOT_KNOWN),
          "still not known after the Draft was shown",
        );
        shown.says(IS_STARTED);
        shown.check(
          shown.link()?.getAttribute("href") === OPENED,
          "there is no link to JI000002",
        );
      }
      await shown.isForgotten("after the Draft was shown under Continue");
    }

    // These four, and the early read after them, pass before the change too, and must stay so.
    for (const [what, extra] of [
      ["another Lease", { lease_id: "lease-other" }],
      ["the other kind", { kind: "MOVE_OUT" }],
      ["a finished one", { status: "DONE" }],
      ["a replaced one", { status: "REPLACED" }],
    ] as const) {
      const other = await open("list");
      other.now(`after a 503, and the list has only ${what}`);
      await other.press();
      other.office.rows = [draftRow(other.lease, extra)];
      await other.answer(noAnswer());
      other.says(NOT_KNOWN);
      other.saysNot(IS_STARTED);
      await other.isRemembered(`the list has only ${what}`);
    }

    // A read that was sent before the lost answer says nothing about that Start.
    const early = await open("card");
    await early.press();
    early.office.hold = true;
    await go(LIST);
    await early.answer(noAnswer());
    early.now("a read that was sent before the 503 shows a Draft");
    await early.read("oldest", [draftRow(early.lease)]);
    early.check(
      plain(pageNow()).includes("JI000002"),
      "the Draft is not shown under Continue",
    );
    await go(ADDRESS.card);
    early.says(NOT_KNOWN);
    early.saysNot(IS_STARTED);
    await early.isRemembered("a read that was sent before the 503");

    // Another tab is open: the Draft is not on screen until the person opens "To do".
    const tabbed = await open("list");
    const openTab = async (name: string) => {
      const tab = [
        ...(pageNow()?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
      ].find((element) => plain(element).startsWith(name));
      tabbed.check(tab !== undefined, `the tab "${name}" is not there`);
      if (tab !== undefined) fireEvent.click(tab);
      await settle();
    };
    await tabbed.press();
    await openTab("Done");
    tabbed.office.rows = [draftRow(tabbed.lease)];
    await tabbed.answer(noAnswer());
    // Passes before the change too, and must stay so.
    tabbed.now("after a 503, and the tab Done is open");
    tabbed.says(NOT_KNOWN);
    tabbed.saysNot(IS_STARTED);
    tabbed.now("after a 503, and then the tab To do shows the Draft");
    await openTab("To do");
    tabbed.check(
      !tabbed.saysIt(NOT_KNOWN),
      "still not known after the Draft was shown",
    );
    tabbed.says(IS_STARTED);

    // ---- the whole app: a sign-in ends ----
    const beforeTheEnd = () => Date.parse("2026-08-22T10:10:00Z");
    const afterTheEnd = () => Date.parse("2026-08-22T10:30:01Z");
    const sessionOf = (actor_id: string): SessionData => ({
      actor_id,
      authenticated_at: "2026-08-22T10:00:00Z",
      last_activity_at: "2026-08-22T10:00:00Z",
      idle_expires_at: "2026-08-22T10:30:00Z",
      absolute_expires_at: "2026-08-23T10:00:00Z",
      mfa_assurance: "totp",
      reauthenticated_at: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          new Response(JSON.stringify({ error: {} }), { status: 403 }),
        ),
      ),
    );
    type End =
      | "Sign out"
      | "30 minutes without use"
      | "a sign-in of another person in another tab";

    /** The app in a new browser tab. The first person is signed in, on the Inspections page. */
    const openApp = async (end: End, reaches = true) => {
      cleanup();
      count += 1;
      const lease = `lease-${String(count)}`;
      const property = `property-${String(count)}`;
      const office = openOffice(lease);
      vi.spyOn(jointApi, "list").mockImplementation(office.joint.list);
      vi.spyOn(jointApi, "get").mockImplementation(office.joint.get);
      vi.spyOn(jointApi, "start").mockImplementation(office.joint.start);
      let person = "";
      const unused = () => Promise.reject(new AuthenticationError());
      const authentication: AuthenticationApi = {
        signIn: ({ username }) => {
          person = username;
          return Promise.resolve({
            phase: "authenticated",
            session: sessionOf(username),
          });
        },
        changePassword: unused,
        completeMfa: unused,
        beginMfaEnrollment: unused,
        confirmMfaEnrollment: unused,
        inspectSession: () =>
          end === "a sign-in of another person in another tab"
            ? Promise.resolve(sessionOf("person-three"))
            : Promise.reject(new AuthenticationError()),
        reauthenticate: unused,
        issueRecoveryCodes: unused,
        regenerateRecoveryCodes: unused,
        liveRecoveryCodeSet: () => Promise.resolve(null),
        logout: () => (reaches ? Promise.resolve() : unused()),
      };
      const accessApi = {
        read: () =>
          Promise.resolve({
            actor_id: person,
            capabilities: ["units.read", "joint_inspections.record"].map(
              (capability) => ({ capability, property_ids: [property] }),
            ),
          }),
      };
      const tree = (now: () => number) => (
        <App
          accessApi={accessApi}
          api={authentication}
          buildId="test-build"
          environment="development"
          now={now}
          problemsApi={office.problems}
        />
      );
      window.history.pushState(null, "", LIST);
      const { rerender } = render(tree(beforeTheEnd));
      const signIn = async (username: string) => {
        const again = buttonIn(document.body, "Sign in again");
        if (again !== undefined) fireEvent.click(again);
        fireEvent.change(screen.getByLabelText("Username"), {
          target: { value: username },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
          target: { value: "made-up" },
        });
        const button = buttonIn(document.body, "Sign in");
        if (button === undefined) throw new Error("no Sign in button");
        fireEvent.click(button);
        await waitFor(() => {
          expect(buttonIn(document.body, "Sign out")).toBeDefined();
        });
        await go(LIST);
        await waitFor(() => {
          expect(buttonIn(pageNow(), START_BUTTON.list)).toBeDefined();
        });
        await settle();
      };
      await signIn("person-one");
      const one = at("list", office, lease);
      return {
        ...one,
        signIn,
        endSignIn: async () => {
          if (end === "Sign out") {
            const button = buttonIn(document.body, "Sign out");
            if (button === undefined) throw new Error("no Sign out button");
            fireEvent.click(button);
            await settle();
            if (!reaches) return;
          } else rerender(tree(afterTheEnd));
          await waitFor(() => {
            expect(buttonIn(document.body, "Sign out")).toBeUndefined();
          });
          if (end !== "Sign out") rerender(tree(beforeTheEnd));
          await settle();
        },
        /** The next person sees nothing of the first one's Start. */
        isClean: () => {
          const { hash } = window.location;
          one.check(
            hash === LIST,
            `a late answer opened the first person's inspection ("${hash}")`,
          );
          one.check(
            ![ON_ITS_WAY, NOT_KNOWN, IS_STARTED].some((words) =>
              plain(pageNow()).includes(words),
            ),
            "the next person sees the first person's message",
          );
        },
      };
    };

    for (const end of [
      "Sign out",
      "30 minutes without use",
      "a sign-in of another person in another tab",
    ] as const) {
      const before = await openApp(end);
      before.now(`a 503, and then ${end}`);
      await before.press();
      await before.answer(noAnswer());
      // Passes before the change too, and must stay so.
      before.says(NOT_KNOWN);
      await before.endSignIn();
      await before.signIn("person-two");
      before.isClean();
      await before.isForgotten(`a 503, and then ${end}`);

      // The Start is still on its way when the sign-in ends.
      for (const [what, how] of [
        ["started", "started"],
        ["a 503", noAnswer()],
      ] as const)
        for (const signedIn of [true, false]) {
          // The other ends go the same way through the app, so one case each is enough.
          if (end !== "Sign out" && !(signedIn && how === "started")) continue;
          const late = await openApp(end);
          await late.press();
          await late.endSignIn();
          const moment = `${end}, and a late answer (${what}) ${signedIn ? "after the next sign-in" : "on the sign-in screen"}`;
          late.now(moment);
          if (signedIn) {
            await late.signIn("person-two");
            late.isClean();
            late.startIs("on");
            await late.answer(how);
          } else {
            await late.answer(how);
            await late.signIn("person-two");
          }
          late.isClean();
          await go(LIST);
          await late.isForgotten(moment);
        }
    }

    // The next person has a Start of the same Lease on its way when the first one's answer comes.
    const both = await openApp("Sign out");
    await both.press();
    await both.endSignIn();
    await both.signIn("person-two");
    both.now("Sign out, and the next person presses Start too");
    await both.press();
    both.check(
      both.office.starts.length === 2,
      `${String(both.office.starts.length)} Starts are on their way, want 2`,
    );
    if (both.office.starts.length === 2) {
      await both.answer("started");
      both.check(
        window.location.hash === LIST,
        "a late answer opened the first person's inspection",
      );
      both.isOnItsWay();
      await both.answer("started");
      both.check(
        window.location.hash === OPENED,
        "the next person's own Start does not open",
      );
    }

    // Passes before the change too, and must stay so: Sign out did not reach the server, so the
    // person is still signed in and nothing is forgotten.
    const kept = await openApp("Sign out", false);
    kept.now("Sign out failed, and then a 503");
    await kept.press();
    await kept.endSignIn();
    await kept.answer(noAnswer());
    kept.says(NOT_KNOWN);
    kept.now("a 503, and then Sign out failed");
    await kept.endSignIn();
    kept.says(NOT_KNOWN);
    await kept.isRemembered("a 503, and then Sign out failed");
    await kept.press();
    await kept.endSignIn();
    await kept.answer("started");
    kept.now("Sign out failed, and then the Start worked");
    kept.check(window.location.hash === OPENED, "the inspection does not open");

    const lines = [...wrong].map(
      ([moment, words]) => `${moment}: ${[...words].join("; ")}`,
    );
    expect(lines.length, `\n${lines.join("\n")}\n`).toBe(0);
  });
});
