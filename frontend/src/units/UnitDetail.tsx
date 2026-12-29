// V1-058 R2: the Unit page (DESIGN.md "Units (round 2)", owner 13/10/2026 18:08). Left: Unit
// details with the photo place, fact tiles, notes and the inventory. Right: Current Lease,
// Reservation or Availability; Lease history; Meters; Invoices for this Unit; History.
// V1-060 B6 (DL-107, owner 28/10/2026): each button opens its own place: New Lease opens the New
// Lease form with this Unit chosen (or the draft from its Booking), and Open Lease, Open draft
// Lease and Open Reservation open that record, not the list.

import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  LatestNote,
  RecordViewPage,
  ViewAllButton,
  latestOf,
  rvt,
  useHashView,
} from "../shell/recordViews";
import { BackLink } from "../shell/backNav";

import {
  type Building,
  type BuildingApi,
  buildingName,
} from "../buildingClient";
import type { InvoiceApi, InvoiceResource } from "../invoiceClient";
import { cents } from "../invoices/invoicesData";
import type { LeaseApi, LeaseResource } from "../leaseClient";
import type { JointApi } from "../joint/jointClient";
import { UnitJointCard } from "../joint/UnitJointCard";
import type { ProductsApi } from "../products/productsClient";
import { UnitInventoryCard } from "../products/UnitInventory";
import type { ReservationResource } from "../reservationClient";
import {
  dayText,
  momentText,
  todayInPhnomPenh,
  usdFromCents,
} from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import {
  UnitApi,
  UnitInvalidError,
  UnitRequestError,
  UnitResource,
  UnitSetupLists,
  UnitTimelineEvent,
  UnitUnavailableError,
} from "../unitClient";
import { ForRentDialog, isForRent, isInUse } from "./ForRent";
import { type RentTermsServicesApi, RentTermsCard } from "./RentTerms";
import {
  ChangeBuildingDialog,
  ChangeStatusDialog,
  UpdateUnitDialog,
} from "./UnitDialogs";
import { UnitFeaturesPanel } from "./UnitFeatures";
import { UnitChip, floorText } from "./UnitsList";
import { type UnitTextKey, ut } from "./text";
import { type UtilityPricesApi, UnitUtilitiesCard } from "./UtilityPrices";
import { itemName, typeName } from "./unitsData";
import { PageHeader } from "../shell/layouts";

type LeaseKind = "current" | "draft" | "ended" | "terminated" | "cancelled";

function leaseKind(lease: LeaseResource, today: string): LeaseKind {
  if (lease.status === "DRAFTED") return "draft";
  if (lease.status === "CANCELLED") return "cancelled";
  if (lease.status === "TERMINATED") return "terminated";
  return lease.end_date !== null && lease.end_date < today
    ? "ended"
    : "current";
}

const LEASE_CHIPS: Record<LeaseKind, [Tone, "check" | undefined]> = {
  current: ["ok", "check"],
  draft: ["info", undefined],
  ended: ["neutral", undefined],
  terminated: ["neutral", undefined],
  cancelled: ["neutral", undefined],
};

function LeaseChip({
  language,
  lease,
  today,
}: {
  language: Language;
  lease: LeaseResource;
  today: string;
}) {
  const kind = leaseKind(lease, today);
  const [tone, icon] = LEASE_CHIPS[kind];
  return (
    <Chip icon={icon} tone={tone}>
      {ut(language, `lk_${kind}`)}
    </Chip>
  );
}

function Kv({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="ui-kv">
      {rows.map(([term, value]) => (
        <div key={term} style={{ display: "contents" }}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function period(lease: LeaseResource): string {
  return `${dayText(lease.start_date)} – ${dayText(lease.end_date)}`;
}

function money(cents: number | null): string {
  return cents === null ? "—" : usdFromCents(cents);
}

interface HistoryLine {
  at: string;
  text: string;
}

/** The Unit's own audit events, with the Lease and Reservation steps for this Unit. */
function historyLines(
  language: Language,
  events: UnitTimelineEvent[],
  leases: LeaseResource[],
  reservation: ReservationResource | null,
): HistoryLine[] {
  const lines: HistoryLine[] = [];
  for (const event of events) {
    if (event.action === "unit.created") {
      lines.push({ at: event.occurred_at, text: ut(language, "h_created") });
    } else if (event.action === "unit.for_rent_changed") {
      const state = event.resulting_state as { for_rent?: boolean } | null;
      lines.push({
        at: event.occurred_at,
        text: ut(
          language,
          state?.for_rent === false ? "h_for_rent_no" : "h_for_rent_yes",
        ),
      });
    } else if (event.action === "unit.rent_terms_changed") {
      lines.push({ at: event.occurred_at, text: ut(language, "h_rent_terms") });
    } else if (event.action === "unit.inventory_updated") {
      lines.push({ at: event.occurred_at, text: ut(language, "h_inventory") });
    } else if (event.action === "unit.status_changed") {
      const state = event.resulting_state as { status?: string } | null;
      const status = state?.status ?? "";
      const name = (
        [
          "VACANT",
          "RESERVED",
          "OCCUPIED",
          "CLEANING",
          "UNDER_MAINTENANCE",
          "OUT_OF_SERVICE",
          "SHORT_STAY",
        ] as const
      ).find((value) => value === status);
      lines.push({
        at: event.occurred_at,
        text: ut(
          language,
          "h_status",
          name === undefined ? status : ut(language, `s_${name}`),
          event.reason,
        ),
      });
    } else {
      lines.push({ at: event.occurred_at, text: ut(language, "h_updated") });
    }
  }
  for (const lease of leases) {
    if (lease.signed_at !== null)
      lines.push({
        at: lease.signed_at,
        text: ut(language, "h_signed", lease.primary_tenant_name),
      });
    for (const occupancy of lease.occupancies) {
      lines.push({
        at: occupancy.move_in_date,
        text: ut(language, "h_movein", occupancy.customer_name),
      });
      if (occupancy.move_out_date !== null)
        lines.push({
          at: occupancy.move_out_date,
          text: ut(language, "h_moveout", occupancy.customer_name),
        });
    }
    if (lease.terminated_at !== null)
      lines.push({
        at: lease.terminated_at,
        text: ut(
          language,
          "h_terminated",
          lease.primary_tenant_name,
          dayText(lease.actual_termination_date),
        ),
      });
  }
  if (reservation !== null)
    lines.push({
      at: reservation.reservation_date,
      text: ut(
        language,
        "h_reserved",
        reservation.customer_name,
        dayText(reservation.effective_expiration_date),
      ),
    });
  // Newest first; a date without a time sorts as the start of that day.
  return lines.sort((left, right) => right.at.localeCompare(left.at));
}

function when(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayText(value) : momentText(value);
}

/** Only the server can say that there is no such Unit; an address that is no Unit id gets 422. */
function readProblem(error: unknown): UnitTextKey {
  if (error instanceof UnitUnavailableError)
    return error.status === 401 ? "unit_signed_out" : "unit_no_right";
  return error instanceof UnitInvalidError ||
    (error instanceof UnitRequestError && error.status === 404)
    ? "unit_missing"
    : "unit_failed";
}

/** The last read of the Reservations, which come with the list: "reading" only when this page asked
 *  for it, "failed" also when the person may not read them. */
export type ReservationsRead = "read" | "reading" | "failed";

export interface UnitDetailProps {
  language: Language;
  unitId: string;
  propertyId: string;
  unitApi: UnitApi;
  leaseApi: LeaseApi;
  lists: UnitSetupLists | null;
  /** The last read of the Settings lists failed; `lists` are then older ones, or null. */
  listsFailed: boolean;
  canManage: boolean;
  /** The active Reservation of this Unit from the list, or null. */
  reservation: ReservationResource | null;
  reservationsRead: ReservationsRead;
  capabilities: ReadonlySet<string> | null;
  onChanged: (unit: UnitResource) => void;
  /** Reads the list again, which has the Reservations. */
  onReadList: () => void;
  /** V1-061: the Unit's Meters and the Utility prices. */
  utilityApi: UtilityPricesApi;
  /** V1-061 (DL-110): the Property's Services, for the required Services. */
  servicesApi: RentTermsServicesApi;
  /** V1.1 part 5 (DL-122): the Unit inventory form moves items through stock. */
  productsApi: ProductsApi;
  /** Property fix 5 (owner 14/11/2026): the current Lease's unpaid Invoices. */
  invoiceApi?: Pick<InvoiceApi, "list">;
  /** DL-244: the Unit's Joint Inspections. */
  jointApi?: Pick<JointApi, "list">;
  /** DL-250: the buildings not removed; the building shows only with two or more. */
  buildings?: Building[] | null;
  buildingApi?: Pick<BuildingApi, "moveUnit">;
  /** T130: what New Unit left to say when it opened this page; `onForget` takes it away. */
  fromNewUnit: {
    saved: string | null;
    left: { words: string } | null;
  } | null;
  onForget: () => void;
}

export function UnitDetail({
  language,
  unitId,
  propertyId,
  unitApi,
  leaseApi,
  lists,
  listsFailed,
  canManage,
  reservation,
  reservationsRead,
  capabilities,
  onChanged: changeList,
  onReadList,
  utilityApi,
  servicesApi,
  productsApi,
  invoiceApi,
  jointApi,
  buildings = null,
  buildingApi,
  fromNewUnit,
  onForget,
}: UnitDetailProps) {
  const khmer = language === "km";
  const view = useHashView();
  const [unit, setUnit] = useState<UnitResource | null>(null);
  const [reading, setReading] = useState(true);
  // Why the last read of the Unit failed; it stays while the Unit is read again.
  const [failed, setFailed] = useState<UnitTextKey | null>(null);
  const [events, setEvents] = useState<UnitTimelineEvent[]>([]);
  // The last read of the History failed; `events` are then those read before, or none.
  const [historyFailed, setHistoryFailed] = useState(false);
  const [leases, setLeases] = useState<LeaseResource[] | null>(null);
  const [dialog, setDialog] = useState<
    "update" | "status" | "for_rent" | "building" | null
  >(null);
  const [changed, setNotice] = useState<string | null>(null);
  const notice = changed ?? fromNewUnit?.saved ?? null;
  // After a change that was refused or is not known: what came of it, and the words after it once the
  // Unit is read.
  const [warning, setWarning] = useState<[UnitTextKey, UnitTextKey] | null>(
    null,
  );
  // The message box; it takes the focus when the pressed button goes away or off (UX-42).
  const message = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);
  const today = todayInPhnomPenh();
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);

  const load = useCallback(() => {
    const operation = ++sequence.current;
    setReading(true);
    void Promise.all([
      unitApi.get(unitId),
      unitApi.timeline(unitId).catch(() => null),
      leaseApi.list(propertyId, { unit_id: unitId }).catch(() => null),
    ])
      .then(([loaded, timeline, unitLeases]) => {
        if (operation !== sequence.current) return;
        setUnit(loaded);
        setReading(false);
        setFailed(null);
        setHistoryFailed(timeline === null);
        if (timeline !== null) setEvents(timeline.items);
        setLeases(unitLeases?.items ?? null);
      })
      .catch((error: unknown) => {
        if (operation !== sequence.current) return;
        setReading(false);
        setFailed(readProblem(error));
      });
  }, [leaseApi, propertyId, unitApi, unitId]);

  useEffect(() => {
    setUnit(null);
    setNotice(null);
    setDialog(null);
    load();
  }, [load]);

  // New Unit closed when this page opened, so the focus has no button to go back to (UX-42).
  useEffect(() => {
    if (fromNewUnit !== null) message.current?.focus();
  }, []);

  // A Unit that cannot be shown any more takes the button with the focus away.
  useEffect(() => {
    const lost = document.activeElement === document.body;
    if (failed !== null && unit !== null && lost)
      message.current?.focus({ preventScroll: true });
  }, [failed, unit]);

  const readAgain = () => {
    message.current?.focus({ preventScroll: true });
    load();
    onReadList();
  };
  /** The window closes, and the page is read again: its latest details can be a new Reservation. */
  const onReadAgain = (
    said: UnitTextKey,
    onceRead: UnitTextKey,
    saved: UnitResource | null = null,
  ) => {
    setDialog(null);
    setNotice(null);
    if (saved !== null) onChanged(saved);
    setWarning([said, onceRead]);
    readAgain();
  };
  const onConflict = () => {
    onReadAgain("af_conflict", "conflict");
  };
  /** A window opens: what the page says about the change before it goes. */
  const clearMessages = () => {
    onForget();
    setNotice(null);
    setWarning(null);
  };
  /** The server's own answer goes on the page at once, so a failed read cannot hide it. */
  const onChanged = (saved: UnitResource) => {
    setUnit(saved);
    setWarning(null);
    changeList(saved);
  };

  // Why the page has no Leases: the read failed, or the person may not read them.
  const noLeases =
    leases !== null ? null : may("leases.read") ? "leases_failed" : "a_unknown";
  const tenanciesFailed =
    noLeases === "leases_failed" ||
    (reservationsRead === "failed" && may("reservations.read"));
  const mayChange = canManage && unit?.can_manage !== false;
  // What is missing without the Settings lists; the full History page uses none of them.
  const listsWords =
    listsFailed &&
    view !== "history" &&
    (lists !== null ? "old_lists" : mayChange ? "no_lists" : "no_lists_reader");
  const incomplete = tenanciesFailed || historyFailed || listsWords !== false;
  // After Retry, a conflict or no clear answer the page waits for the Unit and for the list.
  const listAsked = reservationsRead === "reading";
  const waiting = reading || listAsked;
  // The History has lines of the Leases and the Reservations too, so it is called empty only when
  // the last read of all of them worked.
  const noHistory =
    tenanciesFailed || historyFailed
      ? "history_part"
      : waiting
        ? "af_reading"
        : failed !== null
          ? "history_part"
          : "history_none";
  // Until a read works, a change would be made on old details, or made twice.
  const locked = warning !== null && (waiting || failed !== null);
  const first = warning?.[0] ?? (notice !== null && "af_saved");
  let words: (UnitTextKey | false)[] = [];
  if (
    listAsked ||
    (reading && (failed !== null || warning !== null || incomplete))
  )
    words = [first, "af_reading"];
  else if (failed !== null)
    words = [
      first,
      failed === "unit_failed" && unit !== null ? "af_failed" : failed,
    ];
  // "conflict" says itself that someone else was first.
  else if (warning !== null)
    words = first === "af_conflict" ? [warning[1]] : [...warning];
  if (failed === null && !waiting)
    words.push(
      listsWords,
      tenanciesFailed && "tenancies_failed",
      historyFailed && "history_failed",
    );
  // While the Unit is read the first time, only what New Unit left shows.
  if (unit === null && failed === null) words = [];
  const said = [
    fromNewUnit?.left?.words ?? "",
    ...words.map((key) => (key === false ? "" : ut(language, key))),
  ]
    .filter((part) => part !== "")
    .join(" ");

  const back = <BackLink language={language} parent="units" />;
  // The same key at both places, so the box and its focus stay when the page around it changes.
  const messages = (
    <div
      className={notice !== null || said !== "" ? "ui-stack" : "ui-live"}
      key="messages"
      ref={message}
      tabIndex={-1}
    >
      {notice !== null && (
        <div className="ui-notice ok" role="status">
          <Icon name="check" />
          <p>{notice}</p>
        </div>
      )}
      {said !== "" && (
        <div
          className="ui-notice warn"
          role={warning === null ? "status" : "alert"}
        >
          <Icon name="alert" />
          <p>{said}</p>
          {!waiting &&
            (failed === "unit_failed" || (failed === null && incomplete)) && (
              <button className="ui-btn" onClick={readAgain} type="button">
                {ut(language, "retry")}
              </button>
            )}
        </div>
      )}
    </div>
  );

  if (
    failed === "unit_missing" ||
    failed === "unit_no_right" ||
    (failed !== null && unit === null)
  ) {
    return (
      <>
        {back}
        {messages}
      </>
    );
  }
  if (unit === null) {
    return (
      <>
        {back}
        {messages}
        <p className="ui-muted" role="status">
          {ut(language, "loading")}
        </p>
      </>
    );
  }

  const current =
    leases?.find((lease) => leaseKind(lease, today) === "current") ?? null;
  const draft = leases?.find((lease) => lease.status === "DRAFTED") ?? null;
  const past = (leases ?? [])
    .filter((lease) => lease !== current && lease.status !== "DRAFTED")
    .sort((left, right) =>
      (right.start_date ?? "").localeCompare(left.start_date ?? ""),
    );
  const manage = mayChange && lists !== null;
  // V1.1 rework part 1: a Unit not for rent gets no Reservation and no Lease.
  const forRent = isForRent(unit);
  const canLease =
    forRent &&
    // C2 (DL-241): a Signed Lease that starts later still holds the Unit.
    unit.lease_starts_on == null &&
    (["VACANT", "CLEANING", "UNDER_MAINTENANCE"].includes(unit.status) ||
      (unit.status === "RESERVED" && reservation !== null && draft === null));
  const type = typeName(lists, unit.unit_type, khmer);

  const fact = (label: string, value: ReactNode) => (
    <div className="ui-fact" key={label}>
      <small>{label}</small>
      <b>{value}</b>
    </div>
  );
  const notRecorded = ut(language, "not_recorded");
  // DL-250: the building shows only when there are two or more.
  const shownBuildings =
    buildings !== null && buildings.length >= 2 ? buildings : null;
  const unitBuilding = shownBuildings?.find(
    (item) => item.building_id === unit.building_id,
  );

  let now: ReactNode;
  if (current !== null) {
    const occupants = current.occupancies.filter(
      (occupancy) => occupancy.move_out_date === null,
    );
    now = (
      <section aria-labelledby="unit-now" className="ui-card">
        <div className="ui-chead">
          <h2 id="unit-now">{ut(language, "current_lease")}</h2>
          <LeaseChip language={language} lease={current} today={today} />
        </div>
        <Kv
          rows={[
            [ut(language, "primary"), current.primary_tenant_name],
            [
              ut(language, "period"),
              <span className="ui-num">{period(current)}</span>,
            ],
            [
              ut(language, "rent"),
              <span className="ui-num">
                {money(current.monthly_rent_usd_cents)}
              </span>,
            ],
            [
              ut(language, "signers"),
              current.signers.map((signer) => signer.customer_name).join(", "),
            ],
            [
              ut(language, "occupants"),
              occupants.length === 0 ? (
                <span className="ui-muted">{ut(language, "no_movein")}</span>
              ) : (
                occupants.map((occupancy) => occupancy.customer_name).join(", ")
              ),
            ],
          ]}
        />
        {may("leases.read") && (
          <div className="ui-qa">
            <a
              className="ui-btn"
              href={hashForPage("leases", current.lease_id)}
            >
              <Icon name="lease" />
              {ut(language, "open_lease")}
            </a>
          </div>
        )}
      </section>
    );
  } else if (reservation !== null) {
    now = (
      <section aria-labelledby="unit-now" className="ui-card">
        <div className="ui-chead">
          <h2 id="unit-now">{ut(language, "reservation")}</h2>
          <Chip icon="check" tone="ok">
            {ut(language, "rs_active")}
          </Chip>
        </div>
        <Kv
          rows={[
            [ut(language, "customer"), reservation.customer_name],
            [
              ut(language, "reserved_on"),
              <span className="ui-num">
                {dayText(reservation.reservation_date)}
              </span>,
            ],
            [
              ut(language, "expires"),
              <span className="ui-num">
                {dayText(reservation.effective_expiration_date)}
              </span>,
            ],
            [
              ut(language, "agreed_rent"),
              <span className="ui-num">
                {usdFromCents(reservation.agreed_monthly_rent_usd_cents)}
              </span>,
            ],
            [
              ut(language, "deposit_received"),
              <span className="ui-num">
                {usdFromCents(reservation.deposit_received_usd_cents)}{" "}
                <span className="ui-muted">
                  / {usdFromCents(reservation.deposit_required_usd_cents)}
                </span>
              </span>,
            ],
          ]}
        />
        {may("reservations.read") && (
          <div className="ui-qa">
            <a
              className="ui-btn"
              href={hashForPage("reservations", reservation.reservation_id)}
            >
              <Icon name="calendar" />
              {ut(language, "open_reservation")}
            </a>
          </div>
        )}
      </section>
    );
  } else {
    const key =
      !(may("leases.read") && may("reservations.read")) &&
      (unit.status === "OCCUPIED" || unit.status === "RESERVED")
        ? "a_unknown"
        : unit.status === "CLEANING" ||
            unit.status === "UNDER_MAINTENANCE" ||
            unit.status === "OUT_OF_SERVICE" ||
            unit.status === "SHORT_STAY"
          ? (`a_${unit.status}` as const)
          : unit.for_rent === false
            ? "fr_no"
            : unit.status === "VACANT"
              ? "a_VACANT"
              : "status_is";
    now = (
      <section aria-labelledby="unit-now" className="ui-card">
        <h2 id="unit-now">{ut(language, "availability")}</h2>
        <p>{ut(language, key, ut(language, `s_${unit.status}`))}</p>
        {unit.lease_starts_on != null && (
          <p>{ut(language, "a_lease_from", dayText(unit.lease_starts_on))}</p>
        )}
      </section>
    );
  }

  const history = historyLines(language, events, leases ?? [], reservation);

  if (view === "history")
    return (
      <RecordViewPage
        language={language}
        parent="units"
        parentDetail={unitId}
        recordName={unit.unit_number}
        title={rvt(language, "history_title", unit.unit_number)}
      >
        {messages}
        {history.length === 0 ? (
          <p className="ui-small ui-muted">{ut(language, noHistory)}</p>
        ) : (
          <ol className="ui-timeline">
            {history.map((line, index) => (
              <li key={`${line.at}-${String(index)}`}>
                <div>
                  {line.text}
                  <small className="ui-num">{when(line.at)}</small>
                </div>
              </li>
            ))}
          </ol>
        )}
      </RecordViewPage>
    );

  return (
    <>
      {/* Property fix 4 (owner 14/11/2026): one head, as on the Lease page: Back on top, the
          Unit number with its status, and the buttons on the right. Open Lease is in the
          Current Lease card only. */}
      <PageHeader
        actions={
          <>
            {forRent &&
              unit.status === "VACANT" &&
              unit.lease_starts_on == null &&
              may("reservations.create") && (
                <a
                  className="ui-btn primary"
                  href={hashForPage("reservations", `new:${unit.unit_id}`)}
                >
                  <Icon name="calendar" />
                  {ut(language, "make_reservation")}
                </a>
              )}
            {canLease && may("leases.draft") && (
              <a
                className={
                  unit.status === "VACANT" ? "ui-btn" : "ui-btn primary"
                }
                href={hashForPage(
                  "leases",
                  reservation === null
                    ? `unit:${unit.unit_id}`
                    : `new:${reservation.reservation_id}`,
                )}
              >
                <Icon name="lease" />
                {ut(
                  language,
                  reservation === null ? "new_lease" : "new_lease_from_res",
                )}
              </a>
            )}
            {draft !== null && may("leases.read") && (
              <a
                className="ui-btn primary"
                href={hashForPage("leases", draft.lease_id)}
              >
                <Icon name="lease" />
                {ut(language, "open_draft")}
              </a>
            )}
            {reservation !== null && may("reservations.read") && (
              <a
                className="ui-btn"
                href={hashForPage("reservations", reservation.reservation_id)}
              >
                <Icon name="calendar" />
                {ut(language, "open_reservation")}
              </a>
            )}
            {manage && (
              <>
                <button
                  className="ui-btn"
                  disabled={locked}
                  onClick={() => {
                    clearMessages();
                    setDialog("status");
                  }}
                  type="button"
                >
                  <Icon name="swap" />
                  {ut(language, "change_status")}
                </button>
                <button
                  className="ui-btn"
                  disabled={locked}
                  onClick={() => {
                    clearMessages();
                    setDialog("update");
                  }}
                  type="button"
                >
                  <Icon name="swap" />
                  {ut(language, "update_unit")}
                </button>
              </>
            )}
          </>
        }
        back={back}
        badge={
          <>
            <UnitChip language={language} status={unit.status} />
            {!forRent && <Chip tone="neutral">{ut(language, "fr_no")}</Chip>}
          </>
        }
        numeric
        title={unit.unit_number}
      />
      {messages}
      <div className="ui-split">
        <div className="ui-stack">
          <section aria-labelledby="unit-details" className="ui-card">
            <h2 id="unit-details">{ut(language, "details")}</h2>
            <div
              aria-label={ut(language, "no_photo")}
              className="ui-photo ui-photo-small"
              role="img"
            >
              <Icon name="units" />
              <span>{ut(language, "no_photo")}</span>
            </div>
            <div className="ui-facts">
              {fact(
                ut(language, "fr_col"),
                <>
                  {ut(language, forRent ? "fr_yes" : "fr_no")}
                  {manage && !isInUse(unit) && (
                    <button
                      className="ui-btn link"
                      disabled={locked}
                      onClick={() => {
                        clearMessages();
                        setDialog("for_rent");
                      }}
                      type="button"
                    >
                      {ut(language, "fr_change")}
                    </button>
                  )}
                </>,
              )}
              {shownBuildings !== null &&
                fact(
                  ut(language, "building"),
                  <>
                    {/* T110: "—" when it is recorded, but the list of buildings is too old. */}
                    {unitBuilding !== undefined
                      ? buildingName(language, unitBuilding)
                      : unit.building_id == null
                        ? notRecorded
                        : "—"}
                    {manage &&
                      may("settings.manage") &&
                      buildingApi !== undefined &&
                      !isInUse(unit) &&
                      reservation === null &&
                      (leases === null || leases.length === 0) && (
                        <button
                          className="ui-btn link"
                          disabled={locked}
                          onClick={() => {
                            clearMessages();
                            setDialog("building");
                          }}
                          type="button"
                        >
                          {ut(language, "bl_change")}
                        </button>
                      )}
                  </>,
                )}
              {fact(ut(language, "floor"), floorText(language, unit.floor))}
              {fact(ut(language, "type"), type)}
              {fact(
                ut(language, "size"),
                unit.size_square_metres === null ? (
                  notRecorded
                ) : (
                  <span className="ui-num">
                    {ut(language, "m2", Number(unit.size_square_metres))}
                  </span>
                ),
              )}
              {fact(
                ut(language, "view"),
                unit.view_item_id === null
                  ? notRecorded
                  : (itemName(lists, unit.view_item_id, khmer) ??
                      ut(language, "no_name")),
              )}
            </div>
            {!forRent && (
              <p className="ui-small ui-muted">
                <Icon name="info" small /> {ut(language, "fr_unit_help")}
              </p>
            )}
            {unit.notes !== null && <p className="ui-small">{unit.notes}</p>}
            {/* V1.1 (DL-115 (I)): the features list replaces Bedrooms, Bathrooms, Kitchen and
                the Room features. */}
            <UnitFeaturesPanel
              api={unitApi}
              canManage={mayChange && !locked}
              language={language}
              lists={lists}
              onConflict={onConflict}
              onOpen={clearMessages}
              onSaved={(saved) => {
                setNotice(ut(language, "uf_saved", saved.unit_number));
                onChanged(saved);
                load();
              }}
              unit={unit}
            />
            <UnitInventoryCard
              api={productsApi}
              capabilities={capabilities}
              key={unit.unit_id}
              language={language}
              propertyId={propertyId}
              unitId={unit.unit_id}
              unitNumber={unit.unit_number}
            />
          </section>
          <RentTermsCard
            canManage={mayChange && !locked}
            language={language}
            onConflict={onConflict}
            onOpen={clearMessages}
            onSaved={(saved) => {
              setNotice(ut(language, "rt_saved", saved.unit_number));
              onChanged(saved);
              load();
            }}
            propertyId={propertyId}
            servicesApi={servicesApi}
            unit={unit}
            unitApi={unitApi}
          />
        </div>
        <div className="ui-stack">
          {now}
          <section aria-labelledby="unit-past" className="ui-card">
            <h2 id="unit-past">{ut(language, "past_leases")}</h2>
            {past.length === 0 ? (
              <p className="ui-small ui-muted">
                {ut(language, noLeases ?? "no_past")}
              </p>
            ) : (
              <ul className="ui-apps">
                {past.map((lease) => (
                  <li key={lease.lease_id}>
                    <span>
                      <b>{lease.primary_tenant_name}</b>
                      <small className="ui-num">
                        {dayText(lease.start_date)} –{" "}
                        {dayText(
                          lease.status === "TERMINATED"
                            ? lease.actual_termination_date
                            : lease.end_date,
                        )}{" "}
                        · {money(lease.monthly_rent_usd_cents)}
                      </small>
                    </span>
                    <LeaseChip
                      language={language}
                      lease={lease}
                      today={today}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
          <UnitUtilitiesCard
            allowed={may("utility.read")}
            api={utilityApi}
            canAddMeter={canManage && may("utility_meters.manage")}
            language={language}
            propertyId={propertyId}
            today={today}
            unit={unit}
          />
          {jointApi !== undefined && (
            <UnitJointCard
              api={jointApi}
              language={language}
              propertyId={propertyId}
              unitId={unitId}
            />
          )}
          {invoiceApi !== undefined && may("invoices.read") && (
            <UnitInvoicesCard
              api={invoiceApi}
              language={language}
              lease={current}
              noLeases={noLeases}
              propertyId={propertyId}
            />
          )}
          <section aria-labelledby="unit-history" className="ui-card">
            <h2 id="unit-history">{ut(language, "history")}</h2>
            <LatestNote
              language={language}
              shown={Math.min(5, history.length)}
              total={history.length}
            />
            {history.length === 0 ? (
              <p className="ui-small ui-muted">{ut(language, noHistory)}</p>
            ) : (
              <ol className="ui-timeline">
                {latestOf(history).map((line, index) => (
                  <li key={`${line.at}-${String(index)}`}>
                    <div>
                      {line.text}
                      <small className="ui-num">{when(line.at)}</small>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {history.length > 5 && (
              <ViewAllButton
                label={rvt(language, "history_btn")}
                total={history.length}
                view="history"
              />
            )}
          </section>
        </div>
      </div>
      {dialog === "update" && lists !== null && (
        <UpdateUnitDialog
          api={unitApi}
          language={language}
          lists={lists}
          onClose={() => {
            setDialog(null);
          }}
          onReadAgain={onReadAgain}
          onSaved={(saved) => {
            setDialog(null);
            setNotice(ut(language, "saved", saved.unit_number));
            onChanged(saved);
            load();
          }}
          unit={unit}
        />
      )}
      {dialog === "building" &&
        shownBuildings !== null &&
        buildingApi !== undefined && (
          <ChangeBuildingDialog
            buildingApi={buildingApi}
            buildings={shownBuildings}
            language={language}
            onClose={() => {
              setDialog(null);
            }}
            onConflict={() => {
              load();
            }}
            onMoved={(moved, building) => {
              setDialog(null);
              setNotice(
                ut(
                  language,
                  "bl_moved",
                  moved.unit_number,
                  buildingName(language, building),
                ),
              );
              onChanged(moved);
              load();
            }}
            unit={unit}
          />
        )}
      {dialog === "for_rent" && (
        <ForRentDialog
          api={unitApi}
          language={language}
          onClose={() => {
            setDialog(null);
          }}
          onConflict={onConflict}
          onSaved={(saved) => {
            setDialog(null);
            setNotice(
              ut(
                language,
                isForRent(saved) ? "fr_saved_yes" : "fr_saved_no",
                saved.unit_number,
              ),
            );
            onChanged(saved);
            load();
          }}
          unit={unit}
        />
      )}
      {dialog === "status" && (
        <ChangeStatusDialog
          api={unitApi}
          blocked={
            current !== null || unit.status === "OCCUPIED"
              ? "lease"
              : reservation !== null || unit.status === "RESERVED"
                ? "reservation"
                : null
          }
          language={language}
          onClose={() => {
            setDialog(null);
          }}
          onReadAgain={onReadAgain}
          onSaved={(saved) => {
            setDialog(null);
            setNotice(
              ut(
                language,
                "status_saved",
                saved.unit_number,
                ut(language, `s_${saved.status}`),
              ),
            );
            onChanged(saved);
            load();
          }}
          unit={unit}
        />
      )}
    </>
  );
}

/** Property fix 5 (owner 14/11/2026): the unpaid Invoices of the Unit's current Lease, each
 *  one a link to the Invoice. */
function UnitInvoicesCard({
  api,
  language,
  lease,
  noLeases,
  propertyId,
}: {
  api: Pick<InvoiceApi, "list">;
  language: Language;
  lease: LeaseResource | null;
  /** Why it is not known if a Lease is running, or null. */
  noLeases: UnitTextKey | null;
  propertyId: string;
}) {
  const leaseId = lease?.lease_id ?? null;
  const [rows, setRows] = useState<InvoiceResource[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (leaseId === null) return;
    let live = true;
    setFailed(false);
    void Promise.all(
      (["UNPAID", "PARTIALLY_PAID"] as const).map((status) =>
        api.list(propertyId, { lease_id: leaseId, status }),
      ),
    )
      .then((pages) => {
        if (!live) return;
        setRows(
          pages
            .flatMap((page) => page.items)
            .filter((invoice) => cents(invoice.outstanding_balance) > 0)
            .sort((left, right) =>
              (left.due_date ?? "").localeCompare(right.due_date ?? ""),
            ),
        );
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [api, leaseId, propertyId]);
  let body: ReactNode;
  if (leaseId === null) body = ut(language, noLeases ?? "inv_no_lease");
  else if (failed) body = ut(language, "inv_failed");
  else if (rows === null) body = ut(language, "loading");
  else if (rows.length === 0) body = ut(language, "inv_none");
  else body = null;
  return (
    <section aria-labelledby="unit-invoices" className="ui-card">
      <h2 id="unit-invoices">{ut(language, "invoices")}</h2>
      {body !== null ? (
        <p className="ui-small ui-muted">{body}</p>
      ) : (
        <ul className="ui-plain ui-unitinv">
          {(rows ?? []).map((invoice) => (
            <li key={invoice.id}>
              <a className="ui-num" href={hashForPage("invoices", invoice.id)}>
                {invoice.invoice_number}
              </a>
              <span className="ui-muted">
                {invoice.due_date === null
                  ? ""
                  : ut(language, "inv_due", dayText(invoice.due_date))}
              </span>
              <b className="ui-num">
                {usdFromCents(cents(invoice.outstanding_balance))}
              </b>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
