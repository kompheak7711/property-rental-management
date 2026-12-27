// DL-201, DL-243: one Joint Inspection, "#/inspections/ji:<id>". A Draft is the tablet form in
// three steps (rooms and items; keys and meters; sign). A Done or Replaced one is read only,
// with its Problem reports, photos and both signatures; a Manager can replace a Done one.
// Every change saves at once; the server checks every right and rule again.
// DL-340 (owner 04/12/2026, "Full redesign"): the form shows one room at a time with room
// buttons that count the lines left, a progress bar, the move-in photos beside each move-out
// line and a bar fixed at the bottom with Back and Next; plus the review's fixes (Phnom Penh
// times, "Meter reading", lines not marked stand out, a safe red photo remove).

import "./joint.css";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { BackLink } from "../shell/backNav";
import { goToPlace } from "../shell/focusRefused";
import { momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { PageHeader } from "../shell/layouts";
import { confirmLeave, useNotSentGuard } from "../shell/leaveGuard";
import { hashForPage } from "../shell/navigation";
import { openPageInAddress } from "../shell/useHashPage";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import { serverWords } from "../shell/serverText";
import { measurementUnitLabel } from "../utilities/measurementUnits";
import {
  type FileRole,
  type JointApi,
  type JointChanges,
  JointError,
  type JointFinished,
  type JointInspection,
  type JointKeys,
  type JointLine,
  type JointMeter,
  type JointResult,
  type JointRow,
  type Utility,
} from "./jointClient";
import { Progress } from "./Progress";
import { SignaturePad } from "./SignaturePad";
import { dayText, jt } from "./text";
import {
  amount,
  boxesOf,
  hasBox,
  hasOtherBox,
  isSame,
  raisedBy,
  valueOf,
  withChanges,
} from "./waitingChanges";

const READING = /^[0-9]{1,13}(\.[0-9]{1,6})?$/;
/** A key count, 0 to 99. Zeros in front do not count (DL-436). */
const COUNT = /^0*[0-9]{1,2}$/;
const KEY_NAMES = [
  "door_keys",
  "key_cards",
  "mailbox_keys",
  "other_keys",
] as const;
const RANK: Record<JointResult, number> = { GOOD: 0, BROKEN: 1, MISSING: 2 };
export const RESULT_TONE: Record<JointResult, Tone> = {
  GOOD: "ok",
  BROKEN: "warn",
  MISSING: "err",
};
export const STATUS_TONE: Record<JointInspection["status"], Tone> = {
  DRAFT: "warn",
  DONE: "ok",
  REPLACED: "neutral",
};

/** "U305 · Move-out", how a Joint Inspection is named on screen. */
export function kindTitle(
  language: Language,
  unit: string,
  kind: JointInspection["kind"],
): string {
  return jt(language, "form_title", unit, jt(language, kind));
}

/** A move-out line worse than at move-in (or with no move-in record) is new. */
export function isNew(line: JointLine): boolean {
  return (
    line.result !== null &&
    line.result !== "GOOD" &&
    (line.move_in_result === null ||
      RANK[line.result] > RANK[line.move_in_result])
  );
}

function lineName(language: Language, line: JointLine): string {
  if (line.line_kind === "PLACE") return jt(language, "room_itself");
  const name =
    language === "en" ? line.item_name : (line.item_name_km ?? line.item_name);
  return name ?? "";
}

function groupName(language: Language, line: JointLine): string {
  return language === "en" ? line.group_en : (line.group_km ?? line.group_en);
}

/** One step that waits to be sent. A mark, a text, a count or a reading has `changes`. A photo, a
 * signature, Remove photo and Finish have a `name`, as the page says it. */
interface Step {
  changes?: JointChanges;
  name?: string;
  kind?: "photo" | "finish";
  /** Of a photo. */
  role?: FileRole;
  /** Of Remove photo: the id of the photo, and what the page says when it is not there any more. */
  photo?: string;
  gone?: string;
  /** Of a signature: whose. And the file it had before a press with no clear answer. */
  signs?: "tenant" | "staff";
  had?: string;
  /** What the page says when `send` gives null: it is done, and only the read after it failed. */
  done?: string;
  /** Not sent before the person says so: somebody else changed the box while its text was typed, or
   * the box is gone. */
  asks?: "e_stale" | "box_gone";
  send: (now: JointInspection) => Promise<JointInspection | null>;
}

/** What a change, a removal, a signature or Finish asks for, to compare. */
const keyOf = ({ changes, photo, signs, kind }: Step) =>
  JSON.stringify([changes, photo, signs, kind === "finish"]);

/** The words with a dot at the end. Some reasons of the server have none. */
const sentence = (words: string) =>
  /[.?!។]$/.test(words) ? words : `${words}.`;

/** One box, mark or named step, with its new value in `words` and the value saved now. `same`: the
 * two are equal. `good`: a Note on a line that is Good, where the form has no box for it. `wrong`:
 * what to write, for a count or a reading in a wrong form, never sent, and for Other keys and their
 * text that do not go together; a finished inspection says that it is finished instead. `gone`:
 * somebody else's Finish took its box away. `replaces`: a photo of a meter that has one now. */
interface Part {
  what: string;
  words: string;
  saved?: string;
  same?: boolean;
  good?: boolean;
  replaces?: boolean;
  wrong?: "count_bad" | "reading_bad" | "clear_first" | "count_first";
  gone?: boolean;
}

/** A box tells the form at each key press what it would save, and if its old text is back. `wrong`:
 * the text of a count or a reading in a wrong form. It is not sent, and it stays in its box when the
 * box is left. */
type OnType = (changes: JointChanges, same: boolean, wrong?: string) => void;

/** The text of one box that is not sent. `theirs`: somebody else changed the box since then. */
interface Typed {
  changes: JointChanges;
  same: boolean;
  wrong?: string;
  theirs: boolean;
}

interface Waiting {
  steps: readonly Step[];
  /** Set after a save that did not go through: nothing is sent until the person decides. `why` is
   * null when `refused` says it. `unclear`: it is not known if the step was saved. */
  stop: {
    why: string | null;
    read: `read_${"runs" | "works" | "failed"}`;
    unclear?: boolean;
  } | null;
  /** What is named above the list: a value that does not fit, and each named step that did not go
   * through or got no clear answer. */
  refused: readonly Part[];
}

const NOTHING_WAITS: Waiting = { steps: [], stop: null, refused: [] };

/** A change waits, or the form does not know yet what the server has. */
function waits({ steps, stop }: Waiting): boolean {
  return steps.length > 0 || (stop !== null && stop.read !== "read_works");
}

function linePlace(language: Language, line: JointLine): string {
  return `${groupName(language, line)} · ${lineName(language, line)}`;
}

/** Each thing a step changes. `list`: all steps that wait, for the list on the page. Then the parts
 * also have each saved tick that the server takes off with the step. */
function partsOf(
  language: Language,
  inspection: JointInspection,
  one: Omit<Step, "send">,
  list: readonly Omit<Step, "send">[] = [],
): Part[] {
  type Value = string | number | boolean | null;
  const { changes, name: step, role } = one;
  const form = withChanges(inspection, list);
  const before = withChanges(inspection, list.slice(0, list.indexOf(one)));
  const after = withChanges(before, [one]);
  const parts: Part[] = [];
  const text = (value: Value) => {
    if (typeof value === "boolean") return jt(language, value ? "yes" : "no");
    return value === null || value === "" ? "—" : String(value);
  };
  const add = (
    what: string,
    value: Value | undefined,
    saved: Value,
    good = false,
    same = value !== undefined && text(value) === text(saved),
  ) => {
    if (value === undefined) return;
    const words = `${what}: ${text(value)}`;
    parts.push({ what, words, saved: text(saved), same, good });
  };
  const replaces =
    inspection.status === "DRAFT" &&
    inspection.meters.some(
      ({ utility_type, photo }) => utility_type === role && photo !== null,
    );
  if (step !== undefined) parts.push({ what: step, words: step, replaces });
  for (const change of changes?.lines ?? []) {
    const line = inspection.lines.find(
      ({ line_id }) => line_id === change.line_id,
    );
    if (line === undefined) continue;
    const place = linePlace(language, line);
    add(
      place,
      change.result && jt(language, change.result),
      line.result && jt(language, line.result),
    );
    const good = form.lines.some(
      ({ line_id, result }) => line_id === line.line_id && result === "GOOD",
    );
    add(`${place}, ${jt(language, "note")}`, change.note, line.note, good);
    for (const name of ["tenant_caused", "pet_caused"] as const) {
      const isOn = ({ lines }: JointInspection) =>
        lines.some((own) => own.line_id === line.line_id && own[name]);
      const goes =
        list.length > 0 && line[name] && isOn(before) && !isOn(after);
      const value = change[name] ?? (goes ? false : undefined);
      add(`${place}, ${jt(language, name)}`, value, line[name]);
    }
  }
  for (const name of [...KEY_NAMES, "other_keys_note"] as const)
    add(
      `${jt(language, "keys")}, ${jt(language, name)}`,
      changes?.keys?.[name],
      inspection.keys[name],
    );
  for (const { utility_type, reading } of changes?.meters ?? []) {
    const saved =
      inspection.meters.find((meter) => meter.utility_type === utility_type)
        ?.reading ?? null;
    const what = `${jt(language, utility_type)}, ${jt(language, "reading")}`;
    add(what, reading, saved, false, amount(reading) === amount(saved));
  }
  return parts;
}

function groups(lines: readonly JointLine[]): JointLine[][] {
  const found: JointLine[][] = [];
  for (const line of lines) {
    const last = found.at(-1);
    if (last?.[0]?.group_en === line.group_en) last.push(line);
    else found.push([line]);
  }
  return found;
}

/** The first room with a line not marked yet, or the first room. */
function firstOpenRoom(lines: readonly JointLine[]): number {
  const found = groups(lines).findIndex((room) =>
    room.some((line) => line.result === null),
  );
  return Math.max(found, 0);
}

export function readyToSign(inspection: JointInspection): boolean {
  return (
    inspection.lines.every(
      (line) =>
        line.result !== null && (line.result === "GOOD" || line.note !== null),
    ) &&
    inspection.meters.every((meter) => meter.reading !== null) &&
    KEY_NAMES.every((name) => inspection.keys[name] !== null)
  );
}

function errorText(language: Language, error: unknown): string {
  if (error instanceof JointError) {
    if (error.status === 412) return jt(language, "e_stale");
    if (error.status === 403) return jt(language, "e_forbidden");
    if (error.status === 413 || error.status === 415)
      return jt(language, "e_picture");
    if (
      (error.status === 409 || error.status === 422 || error.status === 404) &&
      error.detail !== null
    )
      return serverWords(language, { code: error.code, message: error.detail });
  }
  return jt(language, "e_other");
}

/** Each place on screen that can start an inspection: a form, a Lease card, the Inspections page. */
interface StartPlace {
  key: string;
  place: string;
  notOpened?: () => void;
}
const startPlaces = new Set<StartPlace>();
/** Counts the answers that were lost and the reads of the list, to know which came first. */
let turns = 0;
export const nextTurn = () => ++turns;
/** Each Lease and kind whose Start got no clear answer, with the turn of that answer, until a 409, a
 * Start that works, or its Draft is shown (`draftsShown`). */
const lostStarts = new Map<string, number>();
const startName = (propertyId: string, leaseId: string, kind: string) =>
  `${propertyId}:${leaseId}:${kind}`;
interface Said {
  text: string | null;
  busy: boolean;
  /** The Lease and kind of the Start (`startName`). */
  what?: string;
  /** It is not known if it was started, since this turn. */
  lost?: number;
  /** The inspection that is started and did not open. */
  made?: Pick<JointRow, "inspection_id" | "inspection_number">;
}
/** What each place, with its Property, says about its last Start, and if that is on its way. Kept
 * here, so a form or a card that was closed and opened again says it too. */
const said = new Map<string, Said>();
const saidListeners = new Set<() => void>();
const onSaid = (listener: () => void) => {
  saidListeners.add(listener);
  return () => {
    saidListeners.delete(listener);
  };
};
const tellPlaces = () => {
  saidListeners.forEach((listener) => {
    listener();
  });
};
const say = (key: string, next: Said) => {
  said.set(key, next);
  tellPlaces();
};
const NOTHING_SAID: Said = { text: null, busy: false };

let signIns = 0;
/** A sign-in ended (DL-434): the next person sees nothing of the Starts before, and the answer of one
 * that is still on its way does nothing. */
export function forgetStarts() {
  signIns += 1;
  lostStarts.clear();
  said.clear();
  tellPlaces();
}

/** The Inspections page shows these rows, read at the turn `sent`. A Draft among them settles each
 * Start of its Lease and kind that was lost before that read (DL-434). */
export function draftsShown(
  propertyId: string,
  sent: number,
  rows: readonly JointRow[],
) {
  for (const row of rows) {
    if (row.status !== "DRAFT") continue;
    const what = startName(propertyId, row.lease_id, row.kind);
    if ((lostStarts.get(what) ?? sent) < sent) lostStarts.delete(what);
    said.forEach((one, key) => {
      if (one.what === what && (one.lost ?? sent) < sent)
        say(key, { ...NOTHING_SAID, made: row });
    });
  }
}

/** An inspection opened on the Inspections page: what that page and the Lease cards said about a
 * Start before goes. A form (`ji:`) says its own until it is closed. `lostStarts` stays. */
export function inspectionOpened(propertyId: string) {
  said.forEach(({ busy }, key) => {
    if (!busy && key.startsWith(`${propertyId}:`) && !key.includes(":ji:"))
      say(key, NOTHING_SAID);
  });
}

/** Start or replace an inspection (DL-432). A late answer opens the new one only at the address and in
 * the `place` (with its Property) where the person pressed, also when that place was closed and opened
 * again meanwhile. `notOpened`: called when the new one did not open. */
export function useStart(
  language: Language,
  api: JointApi,
  propertyId: string,
  place: string,
  notOpened?: () => void,
) {
  const key = `${propertyId}:${place}`;
  // In the same step as the draw, so an answer never meets the Property of the draw before.
  useLayoutEffect(() => {
    const mine = { key, place, notOpened };
    startPlaces.add(mine);
    return () => {
      startPlaces.delete(mine);
      if (said.get(key)?.busy === true) return;
      // The sentence goes when its form or card is closed. A place that is drawn again at once, or
      // for another Property, is not closed.
      queueMicrotask(() => {
        if (![...startPlaces].some((one) => one.place === place))
          said.delete(key);
      });
    };
  }, [key, place, notOpened]);

  const refusal = (what: string, caught: unknown): string => {
    const { status, detail, code } =
      caught instanceof JointError ? caught : new JointError();
    const noAnswer = status === null || status >= 500;
    if (noAnswer) lostStarts.set(what, nextTurn());
    // The server looks first for a Draft of this Lease and kind.
    if (status === 409) lostStarts.delete(what);
    let reason = "";
    if (status === 403) reason = jt(language, "e_forbidden");
    else if (!noAnswer && status !== 401 && detail !== null)
      reason = serverWords(language, { code, message: detail });
    if (code === "JOINT_INSPECTION_STARTED")
      reason += ` ${jt(language, "look_continue")}`;
    if (lostStarts.has(what))
      return `${jt(language, "start_not_known")} ${reason}`.trim();
    return reason === "" ? jt(language, "start_failed") : reason;
  };

  const start = async (body: Parameters<JointApi["start"]>[1]) => {
    const address = window.location.hash;
    const signIn = signIns;
    const what = startName(propertyId, body.lease_id, body.kind);
    say(key, { text: null, busy: true, what });
    try {
      const made = await api.start(propertyId, body);
      if (signIn !== signIns) return;
      lostStarts.delete(what);
      const isHere =
        window.location.hash === address &&
        [...startPlaces].some((one) => one.key === key);
      if (isHere && confirmLeave()) {
        say(key, NOTHING_SAID);
        openPageInAddress("inspections", false, `ji:${made.inspection_id}`);
        return;
      }
      say(key, { ...NOTHING_SAID, made });
    } catch (caught) {
      if (signIn !== signIns) return;
      const text = refusal(what, caught);
      say(key, { text, busy: false, what, lost: lostStarts.get(what) });
    }
    startPlaces.forEach((one) => {
      if (one.key === key) one.notOpened?.();
    });
  };

  const { text, busy, what, made } =
    useSyncExternalStore(onSaid, () => said.get(key)) ?? NOTHING_SAID;
  const clear = () => {
    say(key, NOTHING_SAID);
  };
  return {
    key,
    text: made ? jt(language, "is_started", made.inspection_number) : text,
    busy,
    made,
    /** The Start of this Lease and kind is on its way: its own button says so. */
    isStarting: (leaseId: string, kind: JointInspection["kind"]) =>
      busy && what === startName(propertyId, leaseId, kind),
    start,
    clear,
  };
}
export type Starter = ReturnType<typeof useStart>;

/** The message at `place` may take the focus: it is on screen, no other window is open, and the
 * cursor is in no box outside its own form, card or window. */
function mayTakeFocus(place: HTMLElement): boolean {
  const box = document.activeElement?.closest("input, select, textarea");
  const own = place.closest('[role="dialog"], form, .ui-card');
  const windows = [...document.querySelectorAll('[role="dialog"]')];
  return (
    place.closest("[hidden]") === null &&
    (!box || own?.contains(box) === true) &&
    windows.every((one) => one.contains(place) || one.closest("[hidden]"))
  );
}

/** What a place says about its Start (DL-434): that it is on its way, or what came of it. An answer
 * that comes while the person is there comes into view with the focus; an old one does not. Until then
 * the focus is on what is around the pressed button or box, which is off, and the page stays there. */
export function StartMessage({
  language,
  starter: { key, text, busy, made },
}: {
  language: Language;
  starter: Starter;
}) {
  const message = useRef<HTMLDivElement>(null);
  const before = useRef({ key: "", busy });
  // In the same step as the draw: a moment later the browser takes the focus from what is off.
  useLayoutEffect(() => {
    const { current: place } = message;
    const pressed = document.activeElement;
    const changed = before.current.key === key && before.current.busy !== busy;
    before.current = { key, busy };
    if (!changed) return;
    if (place !== null && mayTakeFocus(place)) goToPlace(place);
    const around = pressed?.matches(":disabled") && pressed.parentElement;
    if (!busy || !around) return;
    around.tabIndex = -1;
    around.focus({ preventScroll: true });
  }, [busy, key]);
  if (busy)
    return (
      <p className="ui-muted" role="status">
        {jt(language, "start_runs")}
      </p>
    );
  if (text === null) return null;
  return (
    <div
      className={made ? "ui-notice ok" : "ui-notice warn"}
      ref={message}
      role={made ? "status" : "alert"}
      tabIndex={-1}
    >
      <Icon name={made ? "check" : "alert"} />
      <div className="ui-stack">
        <p>{text}</p>
        {made && (
          <div className="ui-actions">
            <a
              className="ui-btn ui-btn-wrap"
              href={hashForPage("inspections", `ji:${made.inspection_id}`)}
            >
              {jt(language, "go_on", made.inspection_number)}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

export interface JointFormProps {
  language: Language;
  propertyId: string;
  inspectionId: string;
  api: JointApi;
  may: (capability: string) => boolean;
}

export function JointInspectionForm({
  language,
  propertyId,
  inspectionId,
  api,
  may,
}: JointFormProps) {
  const [inspection, setInspection] = useState<JointInspection | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState(NOTHING_WAITS);
  const [notice, setNotice] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  // The room on screen in step 1; null until the form is read, then the first room with lines
  // left.
  const [room, setRoom] = useState<number | null>(null);
  const [finished, setFinished] = useState<JointFinished | null>(null);
  const replacement = useStart(language, api, propertyId, `ji:${inspectionId}`);
  const current = useRef<JointInspection | null>(null);
  // The same as `waiting`, for a step that is on its way when the next one is pressed.
  const line = useRef(NOTHING_WAITS);
  // Each step with no clear answer, but not a photo, until it is settled (DL-428, DL-430, DL-436).
  const lost = useRef<readonly Step[]>([]);
  const lostFinish = () => lost.current.some(({ kind }) => kind === "finish");
  const isLost = (step: Step) =>
    lost.current.some((one) => keyOf(one) === keyOf(step));
  const forget = (step: Step) => {
    lost.current = lost.current.filter((one) => keyOf(one) !== keyOf(step));
  };
  const sending = useRef(false);
  // How many changes the list showed when a press on one of its buttons began.
  const seen = useRef<number | null>(null);
  // The new text of the box that the cursor has not left, and each count or reading in a wrong form
  // that still stands in its box (DL-424). The state is only for the questions before leaving.
  const typed = useRef<readonly Typed[]>([]);
  const [typing, setTyping] = useState(false);
  const setTyped = (next: readonly Typed[]) => {
    typed.current = next;
    setTyping(next.some(({ same }) => !same));
  };
  const isTheirs = (changes: JointChanges) =>
    typed.current.some(
      (one) => one.theirs && boxesOf(one.changes) === boxesOf(changes),
    );
  const onType: OnType = (changes, same, wrong) => {
    const others = typed.current.filter(
      (one) => boxesOf(one.changes) !== boxesOf(changes),
    );
    setTyped([...others, { changes, same, wrong, theirs: isTheirs(changes) }]);
  };
  // `onlyHere`: the changes are gone when another page opens, so a no to Sign out stays here.
  useNotSentGuard(
    typing || waiting.steps.length > 0,
    jt(language, "sign_out_q"),
    true,
    jt(language, "leave_q"),
  );

  // On some tablets a tap leaves the cursor in the box, and its text would be lost. So the box is
  // left here, after the finger is up and before the click: earlier the page could move under the
  // finger, and at the click itself a tick is lost. A scroll sends neither of these two events. The
  // whole page counts, with the menu, the top bar and Sign out.
  useEffect(() => {
    let toLeave: HTMLInputElement | null = null;
    const down = ({ target }: MouseEvent) => {
      const box = document.activeElement;
      toLeave =
        box instanceof HTMLInputElement &&
        box.closest(".ji-form") !== null &&
        ![box, ...(box.labels ?? [])].some((own) =>
          own.contains(target as Node),
        )
          ? box
          : null;
    };
    const up = () => {
      toLeave?.blur();
      toLeave = null;
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("mouseup", up);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("mouseup", up);
    };
  }, []);

  // How many texts are in the list because their box is gone. The page moves to the message, or to
  // the one above it that names a count or a reading in a wrong form whose box is gone.
  const gone =
    waiting.stop === null
      ? 0
      : waiting.steps.filter(({ asks }) => asks === "box_gone").length;
  const wrongGone = waiting.refused.some((one) => one.gone);
  const message = useRef<HTMLDivElement>(null);
  const named = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (gone > 0 && message.current !== null) goToPlace(message.current);
    else if (wrongGone && named.current !== null) goToPlace(named.current);
  }, [gone, wrongGone]);

  const show = useCallback((next: JointInspection) => {
    current.current = next;
    setInspection(next);
  }, []);

  const load = useCallback(() => {
    setFailed(false);
    void api
      .get(propertyId, inspectionId)
      .then(show)
      .catch((caught: unknown) => {
        if (caught instanceof JointError && caught.status === 404)
          setMissing(true);
        else setFailed(true);
      });
  }, [api, propertyId, inspectionId, show]);

  useEffect(() => {
    load();
  }, [load]);

  // The form opens on the first room with lines left, and then stays on the room the staff
  // member chose (it does not jump away when the room is finished). Set while the form is drawn,
  // not after it: on a slow tablet a room pressed at once would jump back (T104).
  if (room === null && inspection !== null)
    setRoom(firstOpenRoom(inspection.lines));

  const put = (next: Partial<Waiting>) => {
    line.current = { ...line.current, ...next };
    setWaiting(line.current);
  };

  /** Names these above the list. The same words are never there twice. */
  const nameAbove = (
    parts: readonly Part[],
    key: "not_saved_one" | "not_known_one" | "not_through",
    why = "",
  ) => {
    const lines = parts.map(({ what, words, wrong, gone }) => ({
      what,
      words: `${jt(language, key, words)} ${why}`.trim(),
      wrong,
      gone,
    }));
    const others = line.current.refused.filter(
      ({ words }) => !lines.some((one) => one.words === words),
    );
    put({ refused: [...others, ...lines] });
  };

  /** The lines above the list that are not about the same box, mark or named step. */
  const notAbout = (parts: readonly Part[]) =>
    line.current.refused.filter(
      ({ what }) => !parts.some((one) => one.what === what),
    );

  /** The photo of this removal is not there any more. The page says so in place of "not known",
   * which stays only for another lost removal of the same line: it has the same name. */
  const nameGone = ({ name = "", gone = "" }: Step) => {
    const unknown = jt(language, "not_known_one", name);
    const another = lost.current.some((one) => one.name === name);
    const others = line.current.refused.filter(
      ({ words }) => words !== gone && (another || !words.startsWith(unknown)),
    );
    put({ refused: [...others, { what: name, words: gone }] });
  };

  /** A count or a reading in a wrong form whose box goes away: the page names it as it was typed, and
   * nothing asks about it. */
  const nameWrong = ({ changes, wrong = "" }: Typed) => {
    if (current.current === null) return;
    const gone = current.current.status !== "DRAFT";
    const parts = partsOf(language, current.current, { changes }).map(
      ({ what }): Part => ({
        what,
        words: `${what}: ${wrong}`,
        wrong: changes.keys === undefined ? "reading_bad" : "count_bad",
        gone,
      }),
    );
    put({ refused: notAbout(parts) });
    nameAbove(parts, "not_saved_one");
  };

  /** Text that is not sent joins the list when the form has no box for it any more. */
  const keepTyped = () => {
    const { current: saved } = current;
    if (saved === null) return;
    const form = withChanges(saved, line.current.steps);
    const lost = typed.current.filter(
      ({ changes }) => !hasBox(form, changes, saved),
    );
    setTyped(typed.current.filter((one) => !lost.includes(one)));
    for (const one of lost) {
      const { changes, same, wrong } = one;
      const mine = withChanges(form, [{ changes }]);
      if (wrong !== undefined) nameWrong(one);
      else if (!same && valueOf(mine, changes) !== valueOf(form, changes))
        void save(changes, "box_gone");
    }
  };

  /** Shows a new read, which can be the answer of the step `done`. True: it has more than my own
   * changes. The server takes a change or Finish only at the version it was sent at. So at most one
   * lost change is in it, and none when `done` itself raised the version. A higher version settles
   * them all, also when only `done` raised it. The server takes a removal at any version: only the
   * photo being gone settles it. A signature raises no version: another file of it settles it too. */
  const showNew = (next: JointInspection, done?: Step): boolean => {
    const had = current.current ?? next;
    const now = withChanges(had, done === undefined ? [] : [done]);
    const raised = raisedBy(had, done?.changes);
    const late = (raised === 1 ? [] : lost.current)
      .filter(({ changes }) => changes !== undefined)
      .map((one) => withChanges(now, [one]));
    const mine = [now, ...late];
    const more = next.version - had.version - raised;
    const theirs =
      more > 1 || (more === 1 && !late.some((own) => isSame(next, own)));
    const settled = next.version > had.version || next.status !== "DRAFT";
    const photos = next.lines.flatMap((one) =>
      one.photos.map(({ file_id }) => file_id),
    );
    const removed = lost.current.filter(
      ({ photo }) => photo !== undefined && !photos.includes(photo),
    );
    lost.current = lost.current.filter((one) => {
      if (one.photo !== undefined) return !removed.includes(one);
      const file = one.signs && next.signatures[one.signs]?.file_id;
      return !settled && (file === undefined || file === one.had);
    });
    removed.forEach(nameGone);
    const { tenant, staff } = next.signatures;
    if (tenant !== null && staff !== null) setNotice(null);
    else if (
      (had.signatures.tenant !== null || had.signatures.staff !== null) &&
      tenant === null &&
      staff === null
    )
      setNotice(jt(language, "sign_cleared"));
    typed.current = typed.current.map((one) => {
      const { changes, same, theirs } = one;
      const changed = mine.every(
        (had) => valueOf(next, changes) !== valueOf(had, changes),
      );
      return { ...one, theirs: theirs || (!same && changed) };
    });
    show(next);
    keepTyped();
    return theirs;
  };

  const showDone = (done: JointFinished) => {
    setFinished(done);
    setNotice(null);
  };

  /** After a save that did not go through: what the server has now. The changes stay. `unclear`: it
   * is not known if the step was saved, so somebody else's change in the read is said too. */
  const readAgain = async (why: string | null, unclear = false) => {
    put({ stop: { why, read: "read_runs" } });
    let next: JointInspection;
    try {
      next = await api.get(propertyId, inspectionId);
    } catch {
      put({ stop: { why, read: "read_failed", unclear } });
      return;
    }
    const isDone = lostFinish() && next.status !== "DRAFT";
    const theirs = showNew(next);
    if (next.status === "DRAFT") {
      const stale = jt(language, "e_stale");
      let reason = why;
      if (theirs && why === jt(language, "e_changed")) reason = stale;
      else if (theirs && unclear)
        reason = why === null ? stale : `${sentence(why)} ${stale}`;
      put({ stop: { why: reason, read: "read_works" } });
      return;
    }
    // A finished inspection cannot change: the app knows what it has, and if a lost Finish worked.
    const { inspection_number } = next;
    const steps = line.current.steps.filter((one) =>
      partsOf(language, next, one).some(({ same }) => same !== true),
    );
    const none = steps.length === 0;
    if (isDone) {
      const what = jt(language, "finish");
      showDone({ inspection_number, reports: [], damage_findings: 0 });
      put({ refused: notAbout([{ what, words: what }]) });
    }
    const left = why?.replace(jt(language, "e_not_known"), "").trim() ?? "";
    const other = left === "" ? null : left;
    const reason = none ? jt(language, "is_finished") : other;
    put({
      steps,
      stop: isDone && none ? null : { why: reason, read: "read_works" },
    });
  };

  /** Sends the steps that wait, one at a time, each at the version the one before left. */
  const sendAll = async (): Promise<void> => {
    if (sending.current) return;
    sending.current = true;
    const takeOut = (done: Step) => {
      put({ steps: line.current.steps.filter((one) => one !== done) });
    };
    while (line.current.stop === null) {
      const [first] = line.current.steps;
      const now = current.current;
      if (first === undefined || now === null) break;
      if (first.asks !== undefined) {
        put({ stop: { why: jt(language, first.asks), read: "read_works" } });
        break;
      }
      try {
        const saved = await first.send(now);
        forget(first);
        if (saved === null) {
          takeOut(first);
          put({ stop: { why: first.done ?? null, read: "read_failed" } });
          break;
        }
        takeOut(first);
        const theirs = showNew(saved, first);
        // The answer is a new read. When it brings somebody else's change, what waits is not sent
        // over it, as after a 412. A finished inspection refuses the next step itself.
        if (theirs && line.current.steps.length > 0 && saved.status === "DRAFT")
          put({ stop: { why: jt(language, "e_stale"), read: "read_works" } });
      } catch (caught) {
        const { status, detail } =
          caught instanceof JointError ? caught : new JointError();
        // Only this value does not fit. A 422 of Finish or of a signature is about the inspection:
        // the signatures can be gone, and only a read shows it.
        const unfit =
          status === 413 ||
          status === 415 ||
          (status === 422 &&
            (first.changes !== undefined || first.kind === "photo"));
        // The photos folder is not set up: the server says why, and it kept nothing.
        const noFolder = status === 503 && detail?.includes("folder") === true;
        const noAnswer = !noFolder && (status === null || status >= 500);
        // The photo to remove is gone. Another 404 does not say so.
        if (
          first.photo !== undefined &&
          status === 404 &&
          detail?.includes("the photo does not exist") === true
        ) {
          takeOut(first);
          forget(first);
          nameGone(first);
          await readAgain(null);
          continue;
        }
        // With a lost change or Finish the new version can be my own: the read tells. A removal and a
        // signature do not raise it.
        const unclear =
          status === 412 &&
          lost.current.some(
            ({ photo, signs }) => photo === undefined && signs === undefined,
          );
        // This refusal says nothing about an earlier press for the same thing with no clear answer.
        // A 412 does: at the new version that press is not in the inspection, or the read tells.
        const notKnown =
          noAnswer || (status !== 412 && !unfit && isLost(first));
        // The server says that it is finished: perhaps by my Finish that lost its answer.
        const maybeDone =
          first.kind === "finish" &&
          status === 409 &&
          detail?.includes("is finished") === true;
        if (noAnswer && first.kind !== "photo") {
          const had = first.signs && now.signatures[first.signs]?.file_id;
          lost.current = [...lost.current, { ...first, had }];
        }
        // The server takes no text of Other keys while they are 0, and gives no reason for it.
        const { other_keys, other_keys_note } = first.changes?.keys ?? {};
        let wrong: Part["wrong"];
        if (status === 422 && detail === null) {
          if (other_keys === 0 && now.keys.other_keys_note !== null)
            wrong = "clear_first";
          else if (other_keys_note && now.keys.other_keys === 0)
            wrong = "count_first";
        }
        const why = noFolder
          ? jt(language, "e_files")
          : unclear
            ? jt(language, "e_changed")
            : errorText(language, caught);
        // After "not known" the page never says "This was not saved".
        const reason = maybeDone || why === jt(language, "e_other") ? "" : why;
        // A photo that may be saved, a signature, a removal or Finish is never sent again.
        const again =
          first.changes !== undefined ||
          (first.kind === "photo" && !notKnown && !noFolder);
        if (again && !unfit) {
          const unknown = `${jt(language, "e_not_known")} ${reason}`.trim();
          await readAgain(notKnown ? unknown : why, notKnown);
          continue;
        }
        takeOut(first);
        const parts = partsOf(language, now, first).map(
          (part): Part => ({ ...part, wrong }),
        );
        const how = again ? "not_saved_one" : "not_through";
        if (notKnown) nameAbove(parts, "not_known_one", reason);
        else nameAbove(parts, how, unclear || wrong !== undefined ? "" : why);
        // When only this value does not fit, the others go on.
        if (unfit) keepTyped();
        else await readAgain(unclear ? why : null, notKnown);
      }
    }
    sending.current = false;
  };

  /** Puts a step in the line. After a stop it joins the list and is not sent by itself. */
  const run = (next: Step): Promise<void> => {
    const { steps, stop } = line.current;
    const now = current.current;
    put({
      steps: [...steps, next],
      stop: waits(line.current) ? stop : null,
      // A line above the list stays until Close, or until the same thing is done again.
      refused: notAbout(now === null ? [] : partsOf(language, now, next)),
    });
    return sendAll();
  };

  const save = (
    changes: JointChanges,
    asks: Step["asks"] = isTheirs(changes) ? "e_stale" : undefined,
  ) =>
    run({ changes, asks, send: (now) => api.save(propertyId, now, changes) });
  const addPhoto = (role: FileRole, file: Blob, place: string, id?: string) =>
    run({
      kind: "photo",
      role,
      name: `${place}, ${jt(language, "wait_photo")}`,
      send: (now) => api.addFile(propertyId, now, role, file, id),
    });
  const removeFile = (fileId: string, place: string) =>
    run({
      name: `${place}, ${jt(language, "photo_remove")}`,
      photo: fileId,
      gone: jt(language, "photo_gone", place),
      done: jt(language, "photo_removed", place),
      send: async (now) => {
        await api.removeFile(propertyId, fileId);
        return api.get(propertyId, now.inspection_id).catch(() => null);
      },
    });

  const back = <BackLink language={language} parent="inspections" />;
  if (missing)
    return (
      <>
        {back}
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{jt(language, "missing_one")}</p>
        </div>
      </>
    );
  if (inspection === null)
    return failed ? (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{jt(language, "failed")}</p>
        <button className="ui-btn" onClick={load} type="button">
          {jt(language, "retry")}
        </button>
      </div>
    ) : (
      <p className="ui-muted" role="status">
        {jt(language, "loading")}
      </p>
    );

  const head = (
    <PageHeader
      back={back}
      badge={
        <Chip tone={STATUS_TONE[inspection.status]}>
          {jt(language, inspection.status)}
        </Chip>
      }
      summary={[
        inspection.inspection_number,
        inspection.tenant_name,
        inspection.lease_number,
        dayText(inspection.inspection_date),
      ]
        .filter(Boolean)
        .join(" · ")}
      title={kindTitle(language, inspection.unit_number, inspection.kind)}
      actions={
        inspection.status !== "DRAFT" && (
          <a
            className="ui-btn"
            href={api.pdfUrl(propertyId, inspection.inspection_id)}
            rel="noopener"
            target="_blank"
          >
            <Icon name="print" />
            {jt(language, "print")}
          </a>
        )
      }
    />
  );

  const { steps, stop } = waiting;
  const draft = inspection.status === "DRAFT";
  const button = (
    name: "retry" | "wait_leave_out" | "wait_save",
    press: (listed: number) => void,
  ) => (
    <button
      className={name === "wait_save" ? "ui-btn primary" : "ui-btn"}
      onClick={() => {
        press(seen.current ?? steps.length);
        seen.current = null;
      }}
      onMouseDown={() => {
        seen.current = steps.length;
      }}
      type="button"
    >
      {jt(language, name)}
    </button>
  );
  const messages = (
    <>
      {finished !== null && (
        <div className="ui-notice ok" role="status">
          <Icon name="check" />
          <p>
            {jt(language, "finished", finished.inspection_number)}{" "}
            {finished.reports.length > 0 &&
              jt(
                language,
                "finished_reports",
                finished.reports.join(", "),
              )}{" "}
            {finished.damage_findings > 0 &&
              jt(language, "finished_findings", finished.damage_findings)}
          </p>
        </div>
      )}
      {notice !== null && (
        <div className="ui-notice info" role="status">
          <Icon name="info" />
          <p>{notice}</p>
        </div>
      )}
      {waiting.refused.length > 0 && (
        <div className="ui-notice warn" ref={named} role="alert" tabIndex={-1}>
          <Icon name="alert" />
          <div className="ui-stack">
            {waiting.refused.map(({ words, wrong }, index) => (
              <p key={index}>
                {words}
                {wrong !== undefined &&
                  ` ${jt(language, draft ? wrong : "is_finished")}`}
              </p>
            ))}
            <div className="ui-actions">
              <button
                className="ui-btn"
                onClick={() => {
                  const { current: now } = line;
                  put({ refused: [], stop: waits(now) ? now.stop : null });
                }}
                type="button"
              >
                {jt(language, "close")}
              </button>
            </div>
          </div>
        </div>
      )}
      {stop !== null && (
        <div className="ui-notice warn" ref={message} tabIndex={-1}>
          <Icon name="alert" />
          <div className="ui-stack">
            <p role="alert">
              {stop.why !== null && `${sentence(stop.why)} `}
              {draft &&
                gone > 0 &&
                stop.why !== jt(language, "box_gone") &&
                `${jt(language, "box_gone")} `}
              {jt(language, stop.read)}
            </p>
            {steps.length > 0 && (
              <div>
                <p>{jt(language, draft ? "wait_list" : "wait_finished")}</p>
                <ul>
                  {steps
                    .flatMap((one) => partsOf(language, inspection, one, steps))
                    .filter(({ same }) => draft || same !== true)
                    .map(({ words, saved, good, replaces }, index) => (
                      <li key={index}>
                        {(saved === undefined && !replaces) ||
                        stop.read !== "read_works"
                          ? words
                          : jt(
                              language,
                              replaces
                                ? "wait_replaces"
                                : good
                                  ? "wait_good"
                                  : "wait_one",
                              words,
                              saved ?? "",
                              jt(language, "GOOD"),
                            )}
                      </li>
                    ))}
                </ul>
              </div>
            )}
            {stop.read === "read_failed" && (
              <div className="ui-actions">
                {button("retry", () => void readAgain(stop.why, stop.unclear))}
              </div>
            )}
            {stop.read === "read_works" && steps.length > 0 && (
              <div className="ui-actions">
                {button("wait_leave_out", (listed) => {
                  // The text of a box that this press left joined the list after it began: it stays.
                  const rest = line.current.steps.slice(listed);
                  put({ steps: rest, stop: rest.length > 0 ? stop : null });
                })}
                {draft &&
                  button("wait_save", (listed) => {
                    // Such a text was not shown beside the value saved now: this press sends nothing.
                    if (line.current.steps.length > listed) return;
                    put({
                      stop: null,
                      steps: line.current.steps.map((one) => ({
                        ...one,
                        asks: undefined,
                      })),
                    });
                    void sendAll();
                  })}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );

  if (inspection.status !== "DRAFT")
    return (
      <>
        {head}
        {messages}
        <DoneView
          api={api}
          inspection={inspection}
          language={language}
          may={may}
          propertyId={propertyId}
          replacement={replacement}
        />
      </>
    );

  const canRecord = may("joint_inspections.record");
  // Remove photo, Save signature and Finish use only what is saved: off while a change waits.
  const busy = waits(waiting);
  // The boxes and marks show the changes that wait too. The page to sign shows only what is saved.
  const shown = step === 3 ? inspection : withChanges(inspection, steps);
  const stepNames = ["step1", "step2", "step3"] as const;
  const rooms = groups(shown.lines);
  const leftIn = (lines: readonly JointLine[]) =>
    lines.filter((line) => line.result === null).length;
  const shownRoom = Math.min(
    room ?? firstOpenRoom(inspection.lines),
    Math.max(rooms.length - 1, 0),
  );
  const marked = shown.lines.filter((line) => line.result !== null).length;
  const roomName = (index: number) => {
    const first = rooms[index]?.[0];
    return first === undefined ? "" : groupName(language, first);
  };
  const goStep = (next: 1 | 2 | 3) => {
    if (next !== step) {
      const all = typed.current;
      setTyped(all.filter(({ wrong }) => wrong === undefined));
      all.filter(({ wrong }) => wrong !== undefined).forEach(nameWrong);
    }
    setStep(next);
    window.scrollTo(0, 0);
  };
  const goRoom = (next: number) => {
    setRoom(next);
    window.scrollTo(0, 0);
  };
  const ready = readyToSign(inspection);
  const { tenant, staff } = inspection.signatures;
  const finish = () =>
    run({
      kind: "finish",
      name: jt(language, "finish"),
      send: async (now) => {
        const done = await api.finish(propertyId, now);
        showDone(done.finished);
        return done.inspection;
      },
    });

  let backButton: ReactNode = null;
  let nextButton: ReactNode = null;
  if (step === 1 && shownRoom > 0)
    backButton = (
      <button
        className="ui-btn"
        onClick={() => {
          goRoom(shownRoom - 1);
        }}
        type="button"
      >
        <Icon name="back" small />
        {roomName(shownRoom - 1)}
      </button>
    );
  if (step > 1)
    backButton = (
      <button
        className="ui-btn"
        onClick={() => {
          goStep((step - 1) as 1 | 2);
        }}
        type="button"
      >
        <Icon name="back" small />
        {jt(language, "prev")}
      </button>
    );
  if (step === 1 && shownRoom < rooms.length - 1)
    nextButton = (
      <button
        className="ui-btn primary"
        onClick={() => {
          goRoom(shownRoom + 1);
        }}
        type="button"
      >
        {roomName(shownRoom + 1)}
        <Icon name="forward" small />
      </button>
    );
  else if (step < 3)
    nextButton = (
      <button
        className="ui-btn primary"
        onClick={() => {
          goStep((step + 1) as 2 | 3);
        }}
        type="button"
      >
        {jt(
          language,
          "next_step",
          jt(language, step === 1 ? "step2" : "step3"),
        )}
        <Icon name="forward" small />
      </button>
    );
  else
    nextButton = (
      <button
        className="ui-btn primary"
        disabled={
          busy || !canRecord || !ready || tenant === null || staff === null
        }
        onClick={() => {
          void finish();
        }}
        type="button"
      >
        <Icon name="check" />
        {jt(language, "finish")}
      </button>
    );

  return (
    <div
      className="ji-form"
      onBlur={() => {
        // The box itself was told first, and its text is in the line now. A count or a reading in a
        // wrong form is not: it stays in its box.
        setTyped(typed.current.filter(({ wrong }) => wrong !== undefined));
      }}
    >
      {head}
      {inspection.replaces !== null && (
        <p className="ui-small ui-muted">
          {jt(language, "replaces", inspection.replaces.inspection_number)}
          {inspection.replace_reason !== null &&
            ` · ${inspection.replace_reason}`}
        </p>
      )}
      <Progress
        language={language}
        lines={inspection.lines.length}
        marked={marked}
      />
      <nav aria-label={jt(language, "steps")} className="ji-steps">
        {stepNames.map((name, index) => (
          <button
            aria-current={step === index + 1 ? "step" : undefined}
            key={name}
            onClick={() => {
              goStep((index + 1) as 1 | 2 | 3);
            }}
            type="button"
          >
            <span className="ji-stepno">{index + 1}</span>
            {jt(language, name)}
          </button>
        ))}
        <span aria-live="polite" className="ui-small ui-muted ji-saved">
          {steps.length > 0 && stop === null ? jt(language, "saving") : ""}
        </span>
      </nav>
      {messages}
      {!canRecord && (
        <p className="ui-small ui-muted">{jt(language, "not_allowed")}</p>
      )}
      {step === 1 && (
        <>
          <nav aria-label={jt(language, "rooms")} className="ji-rooms">
            {rooms.map((lines, index) => {
              const left = leftIn(lines);
              return (
                <button
                  aria-current={index === shownRoom ? "true" : undefined}
                  aria-label={
                    left > 0
                      ? `${roomName(index)} ${jt(language, "left_n", left)}`
                      : roomName(index)
                  }
                  className={left === 0 ? "done" : undefined}
                  key={`${lines[0]?.group_en ?? ""}:${String(index)}`}
                  onClick={() => {
                    goRoom(index);
                  }}
                  type="button"
                >
                  {left === 0 && <Icon name="check" small />}
                  {roomName(index)}
                  {left > 0 && (
                    <span className="ji-left ui-num">
                      {jt(language, "left_n", left)}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          <LinesStep
            api={api}
            busy={!canRecord}
            inspection={shown}
            language={language}
            lines={rooms[shownRoom] ?? []}
            onAddPhoto={(file, line) =>
              addPhoto("PHOTO", file, linePlace(language, line), line.line_id)
            }
            onRemovePhoto={
              busy
                ? null
                : (fileId, line) =>
                    void removeFile(fileId, linePlace(language, line))
            }
            onSave={save}
            onType={onType}
            propertyId={propertyId}
          />
        </>
      )}
      {step === 2 && (
        <KeysStep
          api={api}
          busy={!canRecord}
          hasOther={hasOtherBox(shown, inspection)}
          inspection={shown}
          language={language}
          onMeterPhoto={(role, file) =>
            addPhoto(role, file, jt(language, role))
          }
          onSave={save}
          onType={onType}
          propertyId={propertyId}
        />
      )}
      {step === 3 && (
        <SignStep
          api={api}
          busy={busy || !canRecord}
          inspection={inspection}
          language={language}
          onSign={(role, picture) =>
            run({
              name: jt(
                language,
                role === "TENANT_SIGNATURE"
                  ? "tenant_signature"
                  : "staff_signature",
              ),
              signs: role === "TENANT_SIGNATURE" ? "tenant" : "staff",
              send: (now) => api.addFile(propertyId, now, role, picture),
            })
          }
          propertyId={propertyId}
        />
      )}
      <div className="ji-bar">
        <div className="ji-bar-in">
          {backButton ?? <span />}
          {nextButton}
        </div>
      </div>
    </div>
  );
}

function Photos({
  api,
  propertyId,
  language,
  photos,
  busy,
  max,
  onAdd,
  onRemove,
  label,
  altKey = "photo_n",
}: {
  api: JointApi;
  propertyId: string;
  language: Language;
  photos: readonly { file_id: string }[];
  busy: boolean;
  max: number;
  onAdd?: (file: File) => void;
  /** Null: a change waits. The question still opens, but its Remove is off. */
  onRemove?: ((fileId: string) => void) | null;
  label: string;
  /** How each picture is named for a screen reader. */
  altKey?: "photo_n" | "move_in_photo_n";
}) {
  // Review fix 7: removing a photo is red and asks once more, so a slip of the finger on the
  // tablet does not lose it.
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <div className="ji-photos">
      {photos.map((photo, index) => (
        <figure key={photo.file_id}>
          <a
            href={api.fileUrl(propertyId, photo.file_id)}
            rel="noreferrer"
            target="_blank"
          >
            <img
              alt={jt(language, altKey, index + 1)}
              src={api.fileUrl(propertyId, photo.file_id)}
            />
          </a>
          {onRemove !== undefined && asking !== photo.file_id && (
            <button
              aria-label={`${jt(language, "photo_remove")} ${String(index + 1)}`}
              className="ji-photo-x"
              disabled={busy}
              onClick={() => {
                setAsking(photo.file_id);
              }}
              type="button"
            >
              <Icon name="x" small />
            </button>
          )}
          {onRemove !== undefined && asking === photo.file_id && (
            <figcaption className="ji-photo-ask">
              <span className="ui-small">{jt(language, "photo_remove_q")}</span>
              <button
                className="ui-btn danger"
                disabled={busy || onRemove === null}
                onClick={() => {
                  setAsking(null);
                  onRemove?.(photo.file_id);
                }}
                type="button"
              >
                {jt(language, "photo_remove_yes")}
              </button>
              <button
                className="ui-btn"
                onClick={() => {
                  setAsking(null);
                }}
                type="button"
              >
                {jt(language, "photo_keep")}
              </button>
            </figcaption>
          )}
        </figure>
      ))}
      {onAdd !== undefined && photos.length < max && (
        <label
          className={
            busy ? "ui-btn ji-addphoto disabled" : "ui-btn ji-addphoto"
          }
        >
          <Icon name="upload" small />
          {label}
          <input
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="ui-sr"
            disabled={busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file !== undefined) onAdd(file);
            }}
            type="file"
          />
        </label>
      )}
    </div>
  );
}

/** The text of a box that saves when it is left. It starts as the saved text, and a new saved text
 * takes its place. That happens while the box is drawn, not after it: on a slow tablet, text typed
 * at once after the box shows or is on again would be wiped (T104). Text that the person typed and
 * has not left yet keeps its place (T123). `type` is for a key press: it also tells the form, with
 * `changesOf` the text. `right`: what a count or a reading must look like; `bad`: it does not. */
function useDraft(
  saved: string,
  onType: OnType,
  changesOf: (text: string) => JointChanges,
  right = /^/,
) {
  const isBad = (text: string) =>
    text.trim() !== "" && !right.test(text.trim());
  const [draft, setDraft] = useState(saved);
  const [last, setLast] = useState(saved);
  if (last !== saved) {
    setLast(saved);
    if (draft === last || draft.trim() === saved) setDraft(saved);
  }
  const type = (text: string) => {
    setDraft(text);
    const wrong = isBad(text) ? text.trim() : undefined;
    onType(changesOf(text), text === saved, wrong);
  };
  return [draft, type, setDraft, isBad(draft)] as const;
}

function NoteBox({
  lineId,
  language,
  value,
  busy,
  needed,
  onSave,
  onType,
}: {
  lineId: string;
  language: Language;
  value: string | null;
  busy: boolean;
  needed: boolean;
  onSave: (changes: JointChanges) => Promise<void>;
  onType: OnType;
}) {
  const id = `ji-note-${lineId}`;
  const changesOf = (text: string): JointChanges => ({
    lines: [{ line_id: lineId, note: text.trim() }],
  });
  const [draft, type] = useDraft(value ?? "", onType, changesOf);
  const empty = needed && draft.trim() === "";
  return (
    <div className="ui-field ji-note">
      <label htmlFor={id}>{jt(language, "note")}</label>
      <input
        aria-describedby={empty ? `${id}-need` : undefined}
        className="ji-input"
        aria-invalid={empty ? true : undefined}
        disabled={busy}
        id={id}
        maxLength={500}
        onBlur={() => {
          if (draft.trim() !== (value ?? "")) void onSave(changesOf(draft));
        }}
        onChange={(event) => {
          type(event.currentTarget.value);
        }}
        placeholder={jt(language, "note_need")}
        type="text"
        value={draft}
      />
      {empty && (
        <p className="ui-small warn" id={`${id}-need`}>
          {jt(language, "note_need")}
        </p>
      )}
    </div>
  );
}

function LinesStep({
  api,
  propertyId,
  language,
  inspection,
  lines,
  busy,
  onSave,
  onType,
  onAddPhoto,
  onRemovePhoto,
}: {
  api: JointApi;
  propertyId: string;
  language: Language;
  inspection: JointInspection;
  /** The lines of the room on screen. */
  lines: readonly JointLine[];
  busy: boolean;
  onSave: (changes: JointChanges) => Promise<void>;
  onType: OnType;
  onAddPhoto: (file: File, line: JointLine) => Promise<void>;
  onRemovePhoto: ((fileId: string, line: JointLine) => void) | null;
}) {
  const moveOut = inspection.kind === "MOVE_OUT";
  const first = lines[0];
  if (first === undefined) return null;
  const name = groupName(language, first);
  const open = lines.filter((line) => line.result === null);
  return (
    <>
      {moveOut && inspection.move_in_id === null && (
        <p className="ui-notice info" role="note">
          <Icon name="info" />
          <span>{jt(language, "out_no_move_in")}</span>
        </p>
      )}
      <section aria-label={name} className="ui-card ji-group">
        <div className="ui-chead">
          <h2>{name}</h2>
          <button
            className="ui-btn"
            disabled={busy || open.length === 0}
            onClick={() => {
              void onSave({
                lines: open.map((line) => ({
                  line_id: line.line_id,
                  result: "GOOD",
                })),
              });
            }}
            title={jt(language, "all_good_h", name)}
            type="button"
          >
            <Icon name="check" small />
            {jt(language, "all_good")}
          </button>
        </div>
        {moveOut && (
          <p className="ui-small ui-muted">{jt(language, "tenant_caused_h")}</p>
        )}
        <ul className="ui-plain ji-lines">
          {lines.map((line) => (
            <LineRow
              api={api}
              busy={busy}
              key={line.line_id}
              language={language}
              line={line}
              moveOut={moveOut}
              onAddPhoto={onAddPhoto}
              onRemovePhoto={onRemovePhoto}
              onSave={onSave}
              onType={onType}
              propertyId={propertyId}
            />
          ))}
        </ul>
      </section>
    </>
  );
}

function LineRow({
  api,
  propertyId,
  language,
  line,
  moveOut,
  busy,
  onSave,
  onType,
  onAddPhoto,
  onRemovePhoto,
}: {
  api: JointApi;
  propertyId: string;
  language: Language;
  line: JointLine;
  moveOut: boolean;
  busy: boolean;
  onSave: (changes: JointChanges) => Promise<void>;
  onType: OnType;
  onAddPhoto: (file: File, line: JointLine) => Promise<void>;
  onRemovePhoto: ((fileId: string, line: JointLine) => void) | null;
}) {
  const results: JointResult[] =
    line.line_kind === "ITEM"
      ? ["GOOD", "BROKEN", "MISSING"]
      : ["GOOD", "BROKEN"];
  const name = lineName(language, line);
  const problem = line.result !== null && line.result !== "GOOD";
  const fresh = moveOut && isNew(line);
  const type =
    language === "en"
      ? line.item_type_name
      : (line.item_type_name_km ?? line.item_type_name);
  return (
    <li
      className={
        line.result === null
          ? "ji-line open"
          : problem
            ? "ji-line problem"
            : "ji-line"
      }
    >
      <div className="ji-linehead">
        <div className="ji-linename">
          <b>{name}</b>
          {type !== null && type !== name && (
            <span className="ui-sub2">{type}</span>
          )}
          {line.quantity !== null && line.quantity > 1 && (
            <span className="ui-num ui-muted">
              {" "}
              {jt(language, "qty", line.quantity)}
            </span>
          )}
          {moveOut && (
            <span className="ui-sub2">
              {line.move_in_result === null
                ? jt(language, "at_move_in_none")
                : jt(
                    language,
                    "at_move_in",
                    jt(language, line.move_in_result) +
                      (line.move_in_note === null
                        ? ""
                        : ` (${line.move_in_note})`),
                  )}
            </span>
          )}
          {line.result === null && (
            <span className="ui-sub2 ji-notyet">
              {jt(language, "not_marked")}
            </span>
          )}
          {fresh && <Chip tone="warn">{jt(language, "new_since")}</Chip>}
          {moveOut && line.move_in_photos.length > 0 && (
            <div className="ji-before">
              <span className="ui-small ui-muted">
                {jt(language, "move_in_photos")}
              </span>
              <Photos
                altKey="move_in_photo_n"
                api={api}
                busy
                label=""
                language={language}
                max={0}
                photos={line.move_in_photos}
                propertyId={propertyId}
              />
            </div>
          )}
        </div>
        <div aria-label={name} className="ui-seg ji-results" role="group">
          {results.map((result) => (
            <button
              aria-pressed={line.result === result}
              className={`ji-${result.toLowerCase()}`}
              disabled={busy}
              key={result}
              onClick={() => {
                if (line.result !== result)
                  void onSave({
                    lines: [{ line_id: line.line_id, result }],
                  });
              }}
              type="button"
            >
              {jt(language, result)}
            </button>
          ))}
        </div>
      </div>
      {problem && (
        <div className="ji-linemore">
          <NoteBox
            busy={busy}
            language={language}
            lineId={line.line_id}
            needed
            onSave={onSave}
            onType={onType}
            value={line.note}
          />
          <Photos
            api={api}
            busy={busy}
            label={jt(language, "photo_add")}
            language={language}
            max={5}
            onAdd={(file) => {
              void onAddPhoto(file, line);
            }}
            onRemove={
              onRemovePhoto &&
              ((fileId) => {
                onRemovePhoto(fileId, line);
              })
            }
            photos={line.photos}
            propertyId={propertyId}
          />
          {fresh && (
            <div className="ji-ticks">
              <label className="ui-chk">
                <input
                  checked={line.tenant_caused}
                  disabled={busy}
                  onChange={(event) => {
                    void onSave({
                      lines: [
                        {
                          line_id: line.line_id,
                          tenant_caused: event.currentTarget.checked,
                        },
                      ],
                    });
                  }}
                  type="checkbox"
                />
                {jt(language, "tenant_caused")}
              </label>
              {line.tenant_caused && (
                <label className="ui-chk">
                  <input
                    checked={line.pet_caused}
                    disabled={busy}
                    onChange={(event) => {
                      void onSave({
                        lines: [
                          {
                            line_id: line.line_id,
                            pet_caused: event.currentTarget.checked,
                          },
                        ],
                      });
                    }}
                    type="checkbox"
                  />
                  {jt(language, "pet_caused")}
                </label>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function KeyBox({
  name,
  language,
  value,
  given,
  busy,
  onSave,
  onType,
}: {
  name: (typeof KEY_NAMES)[number];
  language: Language;
  value: number | null;
  given: number | null | undefined;
  busy: boolean;
  onSave: (count: number | null) => void;
  onType: OnType;
}) {
  const countOf = (text: string) =>
    COUNT.test(text.trim()) ? Number(text.trim()) : null;
  const [draft, type, setDraft, bad] = useDraft(
    value === null ? "" : String(value),
    onType,
    (text) => ({ keys: { [name]: countOf(text) } }),
    COUNT,
  );
  const id = `ji-key-${name}`;
  return (
    <div className="ui-field">
      <label htmlFor={id}>{jt(language, name)}</label>
      <input
        aria-describedby={bad ? `${id}-bad` : undefined}
        aria-invalid={bad ? true : undefined}
        className="ji-input ji-count ui-num"
        disabled={busy}
        id={id}
        inputMode="numeric"
        onBlur={() => {
          if (bad) return;
          const count = countOf(draft);
          // "01" shows as 1, as it is saved.
          setDraft(count === null ? "" : String(count));
          if (count !== value) onSave(count);
        }}
        onChange={(event) => {
          type(event.currentTarget.value);
        }}
        type="text"
        value={draft}
      />
      {bad && (
        <p className="ui-error" id={`${id}-bad`}>
          {jt(language, "count_bad")}
        </p>
      )}
      {given !== undefined && given !== null && (
        <p className="help">{jt(language, "keys_given", given)}</p>
      )}
    </div>
  );
}

function MeterBox({
  api,
  propertyId,
  language,
  meter,
  busy,
  onSave,
  onType,
  onPhoto,
}: {
  api: JointApi;
  propertyId: string;
  language: Language;
  meter: JointMeter;
  busy: boolean;
  onSave: (reading: string | null) => void;
  onType: OnType;
  onPhoto: (file: File) => void;
}) {
  const { utility_type } = meter;
  const [draft, type, , bad] = useDraft(
    meter.reading ?? "",
    onType,
    (text) => ({
      meters: [
        { utility_type, reading: text.trim() === "" ? null : text.trim() },
      ],
    }),
    READING,
  );
  const id = `ji-meter-${utility_type}`;
  const differs =
    meter.reading !== null &&
    meter.utilities_reading !== null &&
    Number(meter.reading) !== Number(meter.utilities_reading);
  return (
    <section aria-labelledby={`${id}-t`} className="ui-card ji-meter">
      <h2 id={`${id}-t`}>
        {jt(language, meter.utility_type)}{" "}
        <span className="ui-num ui-muted">{meter.serial_number}</span>
      </h2>
      <div className="ui-field">
        <label htmlFor={id}>
          {jt(language, "reading")} (
          {measurementUnitLabel(meter.measurement_unit_code)})
        </label>
        <input
          aria-describedby={bad ? `${id}-bad` : undefined}
          aria-invalid={bad ? true : undefined}
          className="ji-input ji-reading ui-num"
          disabled={busy}
          id={id}
          inputMode="decimal"
          onBlur={() => {
            if (bad) return;
            const trimmed = draft.trim();
            const reading = trimmed === "" ? null : trimmed;
            if (reading !== meter.reading) onSave(reading);
          }}
          onChange={(event) => {
            type(event.currentTarget.value);
          }}
          type="text"
          value={draft}
        />
        {bad && (
          <p className="ui-error" id={`${id}-bad`}>
            {jt(language, "reading_bad")}
          </p>
        )}
        {meter.move_in_reading !== null && (
          <p className="help">
            {jt(language, "move_in_reading", meter.move_in_reading)}
          </p>
        )}
      </div>
      {differs && (
        <p className="ui-notice warn" role="status">
          <Icon name="alert" />
          <span>
            {jt(language, "utilities_differs", meter.utilities_reading ?? "")}
          </span>
        </p>
      )}
      <Photos
        api={api}
        busy={busy}
        label={jt(language, "meter_photo")}
        language={language}
        max={1}
        onAdd={onPhoto}
        photos={meter.photo === null ? [] : [meter.photo]}
        propertyId={propertyId}
      />
    </section>
  );
}

function KeysStep({
  api,
  propertyId,
  language,
  inspection,
  hasOther,
  busy,
  onSave,
  onType,
  onMeterPhoto,
}: {
  api: JointApi;
  propertyId: string;
  language: Language;
  inspection: JointInspection;
  /** The box "What other keys" shows. */
  hasOther: boolean;
  busy: boolean;
  onSave: (changes: JointChanges) => Promise<void>;
  onType: OnType;
  onMeterPhoto: (role: Utility, file: File) => Promise<void>;
}) {
  const given = inspection.move_in_keys;
  const short =
    inspection.kind === "MOVE_OUT" &&
    given !== null &&
    KEY_NAMES.some((name) => {
      const now = inspection.keys[name];
      const before = given[name];
      return now !== null && before !== null && now < before;
    });
  const [otherNote, typeOtherNote] = useDraft(
    inspection.keys.other_keys_note ?? "",
    onType,
    (text) => ({ keys: { other_keys_note: text.trim() } }),
  );
  const saveKey = (keys: Partial<JointKeys>) => {
    void onSave({ keys });
  };
  return (
    <>
      <section aria-labelledby="ji-keys" className="ui-card">
        <h2 id="ji-keys">{jt(language, "keys")}</h2>
        <div className="ji-keys">
          {KEY_NAMES.map((name) => (
            <KeyBox
              busy={busy}
              given={given?.[name]}
              key={name}
              language={language}
              name={name}
              onSave={(count) => {
                saveKey({ [name]: count });
              }}
              onType={onType}
              value={inspection.keys[name]}
            />
          ))}
        </div>
        {hasOther && (
          <div className="ui-field">
            <label htmlFor="ji-key-note">
              {jt(language, "other_keys_note")}
            </label>
            <input
              className="ji-input"
              disabled={busy}
              id="ji-key-note"
              maxLength={200}
              onBlur={() => {
                if (
                  otherNote.trim() !== (inspection.keys.other_keys_note ?? "")
                )
                  saveKey({ other_keys_note: otherNote.trim() });
              }}
              onChange={(event) => {
                typeOtherNote(event.currentTarget.value);
              }}
              type="text"
              value={otherNote}
            />
          </div>
        )}
        {short && (
          <p className="ui-notice warn" role="status">
            <Icon name="alert" />
            <span>{jt(language, "keys_short")}</span>
          </p>
        )}
      </section>
      <section aria-labelledby="ji-meters" className="ui-stack">
        <h2 className="ui-sr" id="ji-meters">
          {jt(language, "meters")}
        </h2>
        {inspection.meters.length === 0 ? (
          <p className="ui-muted">{jt(language, "no_meters")}</p>
        ) : (
          inspection.meters.map((meter) => (
            <MeterBox
              api={api}
              busy={busy}
              key={meter.utility_type}
              language={language}
              meter={meter}
              onPhoto={(file) => {
                void onMeterPhoto(meter.utility_type, file);
              }}
              onSave={(reading) => {
                void onSave({
                  meters: [{ utility_type: meter.utility_type, reading }],
                });
              }}
              onType={onType}
              propertyId={propertyId}
            />
          ))
        )}
      </section>
    </>
  );
}

function Summary({
  language,
  inspection,
}: {
  language: Language;
  inspection: JointInspection;
}) {
  const count = (result: JointResult) =>
    inspection.lines.filter((line) => line.result === result).length;
  const caused = inspection.lines.filter((line) => line.tenant_caused).length;
  return (
    <p className="ji-summary">
      <Chip tone="ok">{jt(language, "sum_good", count("GOOD"))}</Chip>{" "}
      <Chip tone="warn">{jt(language, "sum_broken", count("BROKEN"))}</Chip>{" "}
      <Chip tone="err">{jt(language, "sum_missing", count("MISSING"))}</Chip>{" "}
      {inspection.kind === "MOVE_OUT" && caused > 0 && (
        <Chip tone="info">{jt(language, "sum_caused", caused)}</Chip>
      )}
    </p>
  );
}

function SignStep({
  api,
  propertyId,
  language,
  inspection,
  busy,
  onSign,
}: {
  api: JointApi;
  propertyId: string;
  language: Language;
  inspection: JointInspection;
  busy: boolean;
  onSign: (role: FileRole, picture: Blob) => Promise<void>;
}) {
  const ready = readyToSign(inspection);
  const problems = inspection.lines.filter(
    (line) => line.result !== null && line.result !== "GOOD",
  );
  const { tenant, staff } = inspection.signatures;
  const [againTenant, setAgainTenant] = useState(false);
  const [againStaff, setAgainStaff] = useState(false);
  return (
    <>
      <section aria-labelledby="ji-check" className="ui-card ji-check">
        <h2 id="ji-check">{jt(language, "sign_check")}</h2>
        <Summary inspection={inspection} language={language} />
        {problems.length > 0 && (
          <ul className="ui-plain ji-problems">
            {problems.map((line) => (
              <li key={line.line_id}>
                <Chip tone={RESULT_TONE[line.result ?? "GOOD"]}>
                  {jt(language, line.result ?? "GOOD")}
                </Chip>{" "}
                {groupName(language, line)} · {lineName(language, line)}
                {line.note !== null && (
                  <span className="ui-sub2">{line.note}</span>
                )}
                {line.tenant_caused && (
                  <span className="ui-sub2">
                    {jt(language, "tenant_caused")}
                    {line.pet_caused && ` · ${jt(language, "pet_caused")}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="ui-small">
          {jt(language, "keys")}:{" "}
          {KEY_NAMES.map(
            (name) =>
              `${jt(language, name)} ${String(inspection.keys[name] ?? "–")}`,
          ).join(" · ")}
        </p>
        {inspection.meters.map((meter) => (
          <p className="ui-small" key={meter.utility_type}>
            {jt(language, meter.utility_type)}:{" "}
            <span className="ui-num">
              {meter.reading ?? "–"}{" "}
              {measurementUnitLabel(meter.measurement_unit_code)}
            </span>
          </p>
        ))}
      </section>
      {!ready ? (
        <p className="ui-notice warn" role="status">
          <Icon name="alert" />
          <span>{jt(language, "not_ready")}</span>
        </p>
      ) : (
        <section aria-labelledby="ji-sign-t" className="ui-card ji-signs">
          <div>
            <h2 id="ji-sign-t">{jt(language, "step3")}</h2>
            <p className="ui-small ui-muted">{jt(language, "sign_hint")}</p>
          </div>
          {tenant !== null && !againTenant ? (
            <Signed
              api={api}
              fileId={tenant.file_id}
              label={jt(language, "tenant_sign")}
              language={language}
              note={jt(language, "signed_at", momentText(tenant.signed_at))}
              onAgain={
                busy
                  ? undefined
                  : () => {
                      setAgainTenant(true);
                    }
              }
              propertyId={propertyId}
            />
          ) : (
            <SignaturePad
              busy={busy}
              label={jt(language, "tenant_sign")}
              language={language}
              onSave={(picture) => {
                void onSign("TENANT_SIGNATURE", picture).then(() => {
                  setAgainTenant(false);
                });
              }}
            />
          )}
          {tenant === null ? (
            <p className="ui-small ui-muted">{jt(language, "tenant_first")}</p>
          ) : staff !== null && !againStaff ? (
            <Signed
              api={api}
              fileId={staff.file_id}
              label={jt(language, "staff_sign")}
              language={language}
              note={jt(
                language,
                "signed_by",
                staff.name ?? "",
                momentText(staff.signed_at),
              )}
              onAgain={
                busy
                  ? undefined
                  : () => {
                      setAgainStaff(true);
                    }
              }
              propertyId={propertyId}
            />
          ) : (
            <SignaturePad
              busy={busy}
              label={jt(language, "staff_sign")}
              language={language}
              onSave={(picture) => {
                void onSign("STAFF_SIGNATURE", picture).then(() => {
                  setAgainStaff(false);
                });
              }}
            />
          )}
        </section>
      )}
      <p className="ui-small ui-muted">{jt(language, "finish_h")}</p>
    </>
  );
}

function Signed({
  api,
  propertyId,
  fileId,
  label,
  note,
  language,
  onAgain,
}: {
  api: JointApi;
  propertyId: string;
  fileId: string;
  label: string;
  note: string;
  language: Language;
  onAgain?: () => void;
}) {
  return (
    <figure className="ji-signed">
      <figcaption className="ui-flabel">{label}</figcaption>
      <img alt={label} src={api.fileUrl(propertyId, fileId)} />
      <p className="ui-small ui-muted">{note}</p>
      {onAgain !== undefined && (
        <button className="ui-btn link" onClick={onAgain} type="button">
          {jt(language, "sign_again")}
        </button>
      )}
    </figure>
  );
}

function DoneView({
  api,
  propertyId,
  language,
  inspection,
  may,
  replacement,
}: {
  api: JointApi;
  propertyId: string;
  language: Language;
  inspection: JointInspection;
  may: (capability: string) => boolean;
  replacement: Starter;
}) {
  const [pressed, setPressed] = useState(false);
  // Open by itself when the form is opened again while a replacement is on its way or has an answer.
  const replacing = pressed || replacement.busy || replacement.text !== null;
  const canReplace =
    inspection.status === "DONE" && may("joint_inspections.replace");
  const moveOut = inspection.kind === "MOVE_OUT";
  const { tenant, staff } = inspection.signatures;
  return (
    <>
      {inspection.replaced_by !== null && (
        <p className="ui-notice info" role="status">
          <Icon name="info" />
          <span>
            {jt(language, "replaced_by", "")}
            <a
              className="ui-num"
              href={hashForPage(
                "inspections",
                `ji:${inspection.replaced_by.inspection_id}`,
              )}
            >
              {inspection.replaced_by.inspection_number}
            </a>
          </span>
        </p>
      )}
      <section aria-labelledby="ji-done-t" className="ui-card ji-donecard">
        <div className="ui-chead">
          <h2 id="ji-done-t">
            {jt(
              language,
              inspection.status === "DONE" ? "finished_t" : "REPLACED",
            )}
          </h2>
          {canReplace && !replacing && (
            <button
              className="ui-btn ji-noprint"
              onClick={() => {
                setPressed(true);
              }}
              type="button"
            >
              {jt(language, "replace")}
            </button>
          )}
        </div>
        <p className="ui-small ui-muted">
          {inspection.done_at !== null &&
            jt(
              language,
              "done_on",
              momentText(inspection.done_at),
              inspection.done_by ?? "",
            )}
          {inspection.replaces !== null &&
            ` · ${jt(language, "replaces", inspection.replaces.inspection_number)}`}
          {inspection.replace_reason !== null &&
            ` · ${inspection.replace_reason}`}
        </p>
        <Summary inspection={inspection} language={language} />
        {canReplace && replacing && (
          <ReplaceForm
            inspection={inspection}
            language={language}
            onCancel={() => {
              setPressed(false);
              replacement.clear();
            }}
            replacement={replacement}
          />
        )}
      </section>
      {groups(inspection.lines).map((lines) => {
        const first = lines[0];
        if (first === undefined) return null;
        const name = groupName(language, first);
        return (
          <section
            aria-label={name}
            className="ui-card ji-group"
            key={`${first.group_en}:${String(first.ordinal)}`}
          >
            <h2>{name}</h2>
            <ul className="ui-plain ji-lines">
              {lines.map((line) => (
                <li className="ji-line" key={line.line_id}>
                  <div className="ji-linehead">
                    <div className="ji-linename">
                      <b>{lineName(language, line)}</b>
                      {line.quantity !== null && line.quantity > 1 && (
                        <span className="ui-num ui-muted">
                          {" "}
                          {jt(language, "qty", line.quantity)}
                        </span>
                      )}
                      {moveOut && line.move_in_result !== null && (
                        <span className="ui-sub2">
                          {jt(
                            language,
                            "at_move_in",
                            jt(language, line.move_in_result),
                          )}
                        </span>
                      )}
                      {line.note !== null && (
                        <span className="ui-sub2">{line.note}</span>
                      )}
                    </div>
                    <div className="ji-done-marks">
                      {line.result !== null && (
                        <Chip tone={RESULT_TONE[line.result]}>
                          {jt(language, line.result)}
                        </Chip>
                      )}
                      {moveOut && isNew(line) && (
                        <Chip tone="warn">{jt(language, "new_since")}</Chip>
                      )}
                      {line.tenant_caused && (
                        <Chip tone="info">
                          {jt(language, "tenant_caused")}
                          {line.pet_caused &&
                            ` · ${jt(language, "pet_caused")}`}
                        </Chip>
                      )}
                      {line.problem_report !== null && (
                        <a
                          className="ui-num ji-link"
                          href={hashForPage(
                            "problems",
                            `pr:${line.problem_report.report_id}`,
                          )}
                        >
                          {jt(
                            language,
                            "report",
                            line.problem_report.report_number,
                          )}
                        </a>
                      )}
                    </div>
                  </div>
                  {line.photos.length > 0 && (
                    <Photos
                      api={api}
                      busy
                      label=""
                      language={language}
                      max={0}
                      photos={line.photos}
                      propertyId={propertyId}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section aria-labelledby="ji-done-keys" className="ui-card">
        <h2 id="ji-done-keys">
          {jt(language, "keys")} · {jt(language, "meters")}
        </h2>
        <p>
          {KEY_NAMES.map(
            (name) =>
              `${jt(language, name)} ${String(inspection.keys[name] ?? "–")}`,
          ).join(" · ")}
          {inspection.keys.other_keys_note !== null &&
            ` (${inspection.keys.other_keys_note})`}
        </p>
        {inspection.meters.map((meter) => (
          <div key={meter.utility_type}>
            <p>
              {jt(language, meter.utility_type)}{" "}
              <span className="ui-num">
                {meter.serial_number}: {meter.reading ?? "–"}{" "}
                {measurementUnitLabel(meter.measurement_unit_code)}
              </span>
            </p>
            {meter.photo !== null && (
              <Photos
                api={api}
                busy
                label=""
                language={language}
                max={0}
                photos={[meter.photo]}
                propertyId={propertyId}
              />
            )}
          </div>
        ))}
      </section>
      <section className="ui-card ji-signs">
        {tenant !== null && (
          <Signed
            api={api}
            fileId={tenant.file_id}
            label={jt(language, "tenant_sign")}
            language={language}
            note={jt(language, "signed_at", momentText(tenant.signed_at))}
            propertyId={propertyId}
          />
        )}
        {staff !== null && (
          <Signed
            api={api}
            fileId={staff.file_id}
            label={jt(language, "staff_sign")}
            language={language}
            note={jt(
              language,
              "signed_by",
              staff.name ?? "",
              momentText(staff.signed_at),
            )}
            propertyId={propertyId}
          />
        )}
      </section>
    </>
  );
}

function ReplaceForm({
  language,
  inspection,
  replacement,
  onCancel,
}: {
  language: Language;
  inspection: JointInspection;
  replacement: Starter;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const { busy, start } = replacement;
  return (
    <form
      className="ji-noprint ji-replace"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (reason.trim() === "") return;
        void start({
          lease_id: inspection.lease_id,
          kind: inspection.kind,
          replaces_id: inspection.inspection_id,
          reason: reason.trim(),
        });
      }}
    >
      <h3>{jt(language, "replace_t", inspection.inspection_number)}</h3>
      <p className="ui-small ui-muted">{jt(language, "replace_h")}</p>
      <div className="ui-field">
        <label htmlFor="ji-reason">{jt(language, "reason")}</label>
        <input
          aria-describedby={
            tried && reason.trim() === "" ? "ji-reason-need" : undefined
          }
          aria-invalid={tried && reason.trim() === "" ? true : undefined}
          className="ji-input"
          disabled={busy}
          id="ji-reason"
          maxLength={500}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
          type="text"
          value={reason}
        />
        {tried && reason.trim() === "" && (
          <p className="ui-error" id="ji-reason-need">
            {jt(language, "reason_need")}
          </p>
        )}
      </div>
      <StartMessage language={language} starter={replacement} />
      <div className="ui-actions">
        <button
          className="ui-btn"
          disabled={busy}
          onClick={onCancel}
          type="button"
        >
          {jt(language, "cancel")}
        </button>
        <button className="ui-btn primary" disabled={busy} type="submit">
          {jt(language, "start_replace")}
        </button>
      </div>
    </form>
  );
}
