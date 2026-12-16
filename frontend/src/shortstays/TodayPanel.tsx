// Leasing batch (owner 13/11/2026, design FINAL): beside the Calendar, the quick numbers (full
// tonight, arriving, leaving, not paid, booking sites) and the Today panel. Each guest who
// arrives or leaves today has one button: Check in or Check out, or the step still missing
// before a check-in (Pay, Take deposit, Add ID number, Room not ready), which opens the
// booking where that step is done. The checks are the database's (migration 20270602_312):
// paid, the deposit held, the guest's ID number, the room ready; the two ticks are asked here.
// Display only: the server checks every step again.
// T09c (DL-388): the guests who leave today and "N staying" come from the bookings read, with the
// rule Home counts by. The calendar read from today on leaves out a booking whose check-out day is
// today; it gives the other numbers (tonight, arriving, not paid, rooms to clean).

import { useCallback, useEffect, useRef, useState } from "react";

import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import { stepProblem } from "./BookingDetail";
import { forShortStays, leavesOn, nightOf } from "./nights";
import {
  addDays,
  type Booking,
  type CalendarBooking,
  type ShortStaysApi,
  type SiteCalendar,
  type StayCalendar,
} from "./shortStaysClient";
import { timeText } from "./StaySteps";
import { st, type StaysTextKey } from "./text";

/** The days the quick numbers look ahead for bookings not paid yet. */
const AHEAD = 14;

type NextStep = "pay" | "deposit" | "id" | "room" | "in";

/** What an arriving guest still needs before the check-in, in the order the desk does it. */
export function nextStep(booking: Booking): NextStep {
  if (booking.payment !== "PAID" && booking.payment !== "PAID_ON_SITE")
    return "pay";
  if (booking.deposit?.status !== "HELD") return "deposit";
  if (!booking.guest_has_id) return "id";
  if (booking.unit_status !== "VACANT") return "room";
  return "in";
}

interface TodayData {
  calendar: StayCalendar;
  arriving: Booking[];
  leaving: Booking[];
  /** Every checked-in guest, also one who leaves today or is late (Home's "staying now"). */
  staying: number;
  /** null: the person may not see them, or only their read failed. */
  sites: SiteCalendar[] | null;
}

function stays(calendar: StayCalendar): (CalendarBooking & {
  unit_number: string;
})[] {
  return calendar.units.flatMap((unit) =>
    unit.bookings.map((booking) => ({
      ...booking,
      unit_number: unit.unit_number,
    })),
  );
}

/** "13/11 09:45": the day, month and time in Phnom Penh (owner 14/11/2026). */
function shortMoment(value: string): string {
  const full = momentText(value);
  const [day, time] = full.split(" ");
  return day === undefined || time === undefined
    ? full
    : `${day.slice(0, 5)} ${time}`;
}

export function TodayPanel({
  language,
  propertyId,
  api,
  may,
  today,
  reloadKey,
  onChanged,
}: {
  language: Language;
  propertyId: string;
  api: ShortStaysApi;
  may: (capability: string) => boolean;
  today: string;
  /** Goes up each time a Calendar read ends, worked or failed; the panel then reads (0: not yet). */
  reloadKey: number;
  /**
   * The Calendar reads again: a check-in or check-out was made, was refused with 409 or 412, or
   * got no clear answer and its dialog was closed.
   */
  onChanged: () => void;
}) {
  const [data, setData] = useState<TodayData | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<{
    kind: "in" | "out";
    booking: Booking;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<StaysTextKey | null>(null);
  /** A step refused with 409 or 412: its dialog is closed and the open panel says why. */
  const [refused, setRefused] = useState<{
    kind: "in" | "out";
    guest: string;
    why: StaysTextKey;
  } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [copy, setCopy] = useState(false);
  const [rules, setRules] = useState(false);
  const [drawer, setDrawer] = useState<"today" | "unpaid" | null>(null);
  const sequence = useRef(0);
  const content = useRef<HTMLDivElement>(null);
  const toContent = useRef(false);
  const maySites = may("short_stays.approve");

  const load = useCallback(() => {
    const operation = ++sequence.current;
    setFailed(false);
    void (async () => {
      const [calendar, bookings] = await Promise.all([
        api.calendar(propertyId, today, AHEAD),
        api.list(propertyId),
      ]);
      const arrivingIds = stays(calendar)
        .filter((b) => b.status === "BOOKED" && b.check_in_on === today)
        .map((b) => b.booking_id);
      const leaving = bookings
        .filter((b) => leavesOn(b, today))
        .sort((a, b) => a.unit_number.localeCompare(b.unit_number));
      const staying = bookings.filter((b) => b.status === "CHECKED_IN").length;
      const [arriving, sites] = await Promise.all([
        Promise.all(arrivingIds.map((id) => api.get(propertyId, id))),
        maySites
          ? api.siteCalendars(propertyId).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (operation === sequence.current)
        setData({ calendar, arriving, leaving, staying, sites });
    })().catch(() => {
      if (operation !== sequence.current) return;
      // A number shows only when the last read worked (UX-45).
      setData(null);
      setFailed(true);
    });
  }, [api, propertyId, today, maySites]);

  // The panel reads after the Calendar's read has ended, worked or failed (reloadKey 1 and up),
  // so it is read once per change.
  useEffect(() => {
    if (reloadKey > 0) load();
  }, [load, reloadKey]);

  // The button that opened the closed dialog is gone, so the open panel's content takes the
  // focus (UX-42).
  useEffect(() => {
    if (asking !== null || !toContent.current) return;
    toContent.current = false;
    content.current?.focus({ preventScroll: true });
  }, [asking]);

  const mayDesk = may("short_stays.desk");

  const open = (booking: { booking_id: string }) =>
    hashForPage("shortstays", `st:${booking.booking_id}`);

  const ask = (kind: "in" | "out", booking: Booking) => {
    setCopy(false);
    setRules(false);
    setProblem(null);
    setRefused(null);
    setAsking({ kind, booking });
  };

  /**
   * Closes the dialog and reads the Calendar, then the panel. The old numbers and buttons go at
   * once, and a read from before the step is dropped, so the step cannot be sent again (UX-45).
   */
  const readAgain = () => {
    sequence.current++;
    setData(null);
    setFailed(false);
    setAsking(null);
    onChanged();
  };

  const shut = () => {
    setDrawer(null);
    setRefused(null);
  };

  const run = () => {
    if (asking === null || problem === "f_unknown") return;
    const { kind, booking } = asking;
    if (kind === "in" && !(copy && rules)) {
      setProblem("td_ticks");
      return;
    }
    setBusy(true);
    setProblem(null);
    void api
      .step(
        propertyId,
        booking.booking_id,
        kind === "in" ? "check-in" : "check-out",
        kind === "in"
          ? {
              version: booking.version,
              id_copy_made: true,
              house_rules_signed: true,
            }
          : { version: booking.version },
      )
      .then(() => {
        setDone(
          st(
            language,
            kind === "in" ? "td_done_in" : "td_done_out",
            booking.guest_name,
          ),
        );
        readAgain();
      })
      .catch((error: unknown) => {
        const why = stepProblem(error);
        setProblem(why);
        if (why !== "f_stale" && why !== "f_not_now") return;
        setRefused({ kind, guest: booking.guest_name, why });
        toContent.current = true;
        readAgain();
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const saved = done !== null && (
    <div className="ui-notice ok" role="status">
      <Icon name="check" />
      <p>{done}</p>
    </div>
  );
  const stepTitle = (kind: "in" | "out", guest: string) =>
    st(language, kind === "in" ? "td_in_t" : "td_out_t", guest);
  const refusal = refused !== null && (
    <div className="ui-notice warn" role="alert">
      <Icon name="alert" />
      <p>
        <b>{stepTitle(refused.kind, refused.guest)}</b>{" "}
        {st(language, refused.why)}
      </p>
    </div>
  );
  // The drawers and this dialog have the same key with and without data, so a read that fails
  // closes none of them.
  const stepDialog = asking !== null && (
    <Dialog
      busy={busy}
      closeLabel={st(language, "td_close")}
      key="step"
      onClose={() => {
        if (busy) return;
        if (problem === "f_unknown") {
          // The step may be saved: look before it is sent again (DL-395).
          toContent.current = true;
          readAgain();
        } else setAsking(null);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        run();
      }}
      submitLabel={st(language, asking.kind === "in" ? "in_b" : "out_b")}
      submitOff={problem === "f_unknown"}
      title={stepTitle(asking.kind, asking.booking.guest_name)}
    >
      {problem !== null && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{st(language, problem)}</p>
        </div>
      )}
      {asking.kind === "in" ? (
        <>
          <p>
            {st(
              language,
              "td_in_s",
              asking.booking.unit_number,
              asking.booking.booking_number,
            )}
          </p>
          <label className="ui-chk">
            <input
              checked={copy}
              disabled={busy}
              onChange={(event) => {
                setCopy(event.currentTarget.checked);
              }}
              type="checkbox"
            />
            {st(language, "in_copy")}
          </label>
          <label className="ui-chk">
            <input
              checked={rules}
              disabled={busy}
              onChange={(event) => {
                setRules(event.currentTarget.checked);
              }}
              type="checkbox"
            />
            {st(language, "in_rules")}
          </label>
        </>
      ) : (
        <p>
          {st(
            language,
            "td_out_s",
            asking.booking.guest_name,
            asking.booking.unit_number,
          )}
        </p>
      )}
    </Dialog>
  );

  if (data === null) {
    const waiting = failed ? (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{st(language, "failed")}</p>
        <button
          className="ui-btn"
          onClick={() => {
            // This button goes away, so an open drawer's content keeps the focus (UX-42).
            content.current?.focus({ preventScroll: true });
            load();
          }}
          type="button"
        >
          {st(language, "retry")}
        </button>
      </div>
    ) : (
      <p className="ui-muted" role="status">
        {st(language, "loading")}
      </p>
    );
    // In the open drawer or on the page, never in both.
    return (
      <>
        {drawer === null && saved}
        {(drawer === null || asking !== null) && waiting}
        {drawer !== null && asking === null && (
          <Dialog
            closeLabel={st(language, "td_shut")}
            drawer
            key={drawer}
            onClose={shut}
            title={
              drawer === "today"
                ? st(language, "td_title", dayText(today))
                : st(language, "td_unpaid")
            }
          >
            <div
              className={drawer === "today" ? "ss-today" : "ui-stack"}
              ref={content}
              tabIndex={-1}
            >
              {saved}
              {refusal}
              {waiting}
            </div>
          </Dialog>
        )}
        {stepDialog}
      </>
    );
  }

  const { calendar, arriving, leaving, staying, sites } = data;
  // Owner 14/11/2026: "Tonight" counts only the Units a short-stay guest can have tonight.
  const forRent = calendar.units.filter((unit) =>
    forShortStays(unit, today, today, today),
  );
  const freeTonight = forRent.filter(
    (unit) => nightOf(unit, today).kind === "FREE",
  ).length;
  const unpaid = stays(calendar)
    .filter(
      (b) =>
        b.status === "BOOKED" &&
        !b.paid &&
        b.check_in_on < addDays(today, AHEAD),
    )
    .sort((a, b) => a.check_in_on.localeCompare(b.check_in_on));
  const toClean = calendar.units.filter((unit) => unit.status === "CLEANING");
  const activeSites = (sites ?? []).filter((site) => site.active);
  const badSites = activeSites.filter((site) => site.last_read_ok === false);

  const stepButton = (booking: Booking) => {
    const step = nextStep(booking);
    if (step === "in")
      return (
        <button
          className="ui-btn primary"
          disabled={!mayDesk}
          onClick={() => {
            ask("in", booking);
          }}
          type="button"
        >
          <Icon name="door" small />
          {st(language, "in_b")}
        </button>
      );
    if (step === "room")
      return (
        <a
          className="ui-btn ss-step"
          href={`${hashForPage("shortstays")}?tab=clean`}
        >
          {st(language, "td_room")}
        </a>
      );
    return (
      <a className="ui-btn ss-step" href={open(booking)}>
        {st(
          language,
          step === "pay"
            ? "td_pay"
            : step === "deposit"
              ? "td_deposit"
              : "td_id",
        )}
      </a>
    );
  };

  const arriveNote = (booking: Booking): { text: string; warn: boolean } => {
    const step = nextStep(booking);
    if (step === "pay")
      return { text: st(language, "td_not_paid"), warn: true };
    if (step === "deposit")
      return { text: st(language, "td_no_deposit"), warn: true };
    return {
      text: `${st(language, "td_paid")} · ${timeText(booking.check_in_time)}`,
      warn: false,
    };
  };

  const kpi = (
    name: StaysTextKey,
    value: number,
    note: string,
    onOpen: () => void,
    warn = false,
  ) => (
    <button
      className={`ss-kpi${warn ? " warn" : ""}`}
      onClick={onOpen}
      type="button"
    >
      <span>{st(language, name)}</span>
      <b className="ui-num">{value}</b>
      {note !== "" && <span>{note}</span>}
    </button>
  );

  return (
    <>
      {drawer === null && saved}
      <div className="ss-kpis">
        <div className="ss-kpi">
          <span>{st(language, "kp_full")}</span>
          {/* Owner 14/11/2026: the number of Units taken tonight only; "3 free" is under it. */}
          <b className="ui-num">{forRent.length - freeTonight}</b>
          <span>{st(language, "kp_full_s", freeTonight)}</span>
        </div>
        {kpi(
          "kp_arrive",
          arriving.length,
          // Owner 14/11/2026: the number only; the names are in the Today panel.
          "",
          () => {
            setDrawer("today");
          },
        )}
        {kpi(
          "kp_leave",
          leaving.length,
          // Owner 14/11/2026: the number only; the names are in the Today panel.
          "",
          () => {
            setDrawer("today");
          },
        )}
        {kpi(
          "kp_unpaid",
          unpaid.length,
          st(language, "kp_unpaid_s"),
          () => {
            setDrawer("unpaid");
          },
          unpaid.length > 0,
        )}
        {maySites && sites === null && (
          <div className="ss-kpi warn" role="status">
            <span>{st(language, "kp_sites")}</span>
            <span className="bad">{st(language, "failed")}</span>
            <button
              className="ui-btn"
              onClick={() => {
                setData(null);
                load();
              }}
              type="button"
            >
              {st(language, "retry")}
            </button>
          </div>
        )}
        {maySites && sites !== null && (
          <a
            className={`ss-kpi${badSites.length > 0 ? " warn" : ""}`}
            href={hashForPage("settings", "sites")}
          >
            {/* Owner 14/11/2026: "Online", with the last read time at the top right. */}
            <span>{st(language, "kp_sites")}</span>
            {activeSites.length > 0 && activeSites[0]?.last_read_at != null && (
              <b className="ui-num ss-kpitime">
                {shortMoment(activeSites[0].last_read_at)}
              </b>
            )}
            {activeSites.length === 0 ? (
              <span>{st(language, "kp_sites_none")}</span>
            ) : (
              badSites.slice(0, 2).map((site) => (
                <span className="bad" key={site.calendar_id}>
                  {st(
                    language,
                    "kp_sites_bad",
                    `${site.site_name} (${site.unit_number})`,
                  )}
                </span>
              ))
            )}
          </a>
        )}
      </div>
      {drawer === "today" && asking === null && (
        <Dialog
          closeLabel={st(language, "td_shut")}
          drawer
          key="today"
          onClose={shut}
          title={st(language, "td_title", dayText(today))}
        >
          <div className="ss-today" ref={content} tabIndex={-1}>
            {saved}
            {refusal}
            <p className="ui-muted">{st(language, "td_staying", staying)}</p>
            <h3>
              {st(language, "td_arrive")} · {arriving.length}
            </h3>
            {arriving.length === 0 ? (
              <p className="ui-small ui-muted">{st(language, "td_none_in")}</p>
            ) : (
              <ul className="ui-plain ss-guests">
                {arriving.map((booking) => {
                  const note = arriveNote(booking);
                  return (
                    <li key={booking.booking_id}>
                      <a href={open(booking)}>
                        <span>
                          <b>{booking.guest_name}</b> ·{" "}
                          <span className="ui-num">{booking.unit_number}</span>
                        </span>
                        <span
                          className={`ui-sub2${note.warn ? " ss-warn" : ""}`}
                        >
                          {note.text}
                        </span>
                      </a>
                      {mayDesk && stepButton(booking)}
                    </li>
                  );
                })}
              </ul>
            )}
            <h3>
              {st(language, "td_leave")} · {leaving.length}
            </h3>
            {leaving.length === 0 ? (
              <p className="ui-small ui-muted">{st(language, "td_none_out")}</p>
            ) : (
              <ul className="ui-plain ss-guests">
                {leaving.map((booking) => (
                  <li key={booking.booking_id}>
                    <a href={open(booking)}>
                      <span>
                        <b>{booking.guest_name}</b> ·{" "}
                        <span className="ui-num">{booking.unit_number}</span>
                      </span>
                      <span className="ui-sub2">
                        {st(
                          language,
                          "td_by",
                          timeText(booking.check_out_time),
                        )}
                      </span>
                    </a>
                    {mayDesk && (
                      <button
                        className="ui-btn"
                        onClick={() => {
                          ask("out", booking);
                        }}
                        type="button"
                      >
                        {st(language, "out_b")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <section className="ss-today-clean">
              <h3>{st(language, "td_clean")}</h3>
              <p className="ui-small">
                {toClean.length === 0
                  ? st(language, "td_clean_none")
                  : toClean.map((unit) => unit.unit_number).join(" · ")}
              </p>
              <a
                className="ss-link44"
                href={`${hashForPage("shortstays")}?tab=clean`}
              >
                {st(language, "td_clean_open")}
              </a>
            </section>
          </div>
        </Dialog>
      )}
      {drawer === "unpaid" && (
        <Dialog
          closeLabel={st(language, "td_shut")}
          drawer
          key="unpaid"
          onClose={() => {
            setDrawer(null);
          }}
          title={st(language, "td_unpaid")}
        >
          <div className="ui-stack" ref={content} tabIndex={-1}>
            <p className="ui-muted">{st(language, "kp_unpaid_s")}</p>
            {unpaid.length === 0 ? (
              <p>{st(language, "td_unpaid_none")}</p>
            ) : (
              <ul className="ui-plain">
                {unpaid.map((booking) => (
                  <li key={booking.booking_id}>
                    <a className="ss-link44" href={open(booking)}>
                      {st(
                        language,
                        "td_unpaid_row",
                        booking.guest_name,
                        booking.unit_number,
                        dayText(booking.check_in_on),
                      )}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Dialog>
      )}
      {stepDialog}
    </>
  );
}
