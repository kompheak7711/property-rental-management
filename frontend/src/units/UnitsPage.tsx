// V1-058 R2: the Units page of the rebuilt app. "#/units" shows the list; "#/units/<Unit id>"
// shows the Unit page.

import {
  type Building,
  type BuildingApi,
  activeBuildings,
  buildingApi as defaultBuildingApi,
} from "../buildingClient";
import type { InvoiceApi } from "../invoiceClient";
import type { JointApi } from "../joint/jointClient";
import {
  type ProductsApi,
  productsApi as defaultProductsApi,
} from "../products/productsClient";
import { serviceSettingsApi } from "../settings/serviceSettingsClient";
import "../shell/screens.css";

import { useCallback, useEffect, useRef, useState } from "react";

import type { LeaseApi } from "../leaseClient";
import type { ReservationApi } from "../reservationClient";
import { todayInPhnomPenh } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { openPageInAddress, useHashDetail } from "../shell/useHashPage";
import type { Language } from "../signInText";
import {
  type UnitApi,
  type UnitResource,
  UnitUnavailableError,
} from "../unitClient";
import { type BuildingsRead, useBuildingChoice } from "../shell/buildingChoice";
import { isForRent } from "./ForRent";
import {
  NewUnitDialog,
  type NewUnitLeft,
  type NewUnitSend,
} from "./UnitDialogs";
import { type ReservationsRead, UnitDetail } from "./UnitDetail";
import { NotForRentCard, UnitsList } from "./UnitsList";
import { type UnitTextKey, ut } from "./text";
import { type UtilityPricesApi, UtilityPricesStrip } from "./UtilityPrices";
import type { RentTermsServicesApi } from "./RentTerms";
import { UnitsData, loadUnitsData, reservationFor } from "./unitsData";

export interface UnitsPageProps {
  language: Language;
  propertyId: string;
  /** Only the page that is shown loads; a hidden page waits until it is opened. */
  active: boolean;
  unitApi: UnitApi;
  leaseApi: LeaseApi;
  reservationApi: ReservationApi;
  capabilities: ReadonlySet<string> | null;
  /** V1-061: the Utility prices and the Unit's Meters. */
  utilityApi: UtilityPricesApi;
  /** V1-061 (DL-110): the Property's Services; the real server when not given. */
  servicesApi?: RentTermsServicesApi;
  /** V1.1 part 5 (DL-122): products and stock; the real server when not given. */
  productsApi?: ProductsApi;
  /** Property fix 5: the Unit page lists the current Lease's unpaid Invoices. */
  invoiceApi?: Pick<InvoiceApi, "list">;
  /** DL-244: the Unit page lists the Unit's Joint Inspections. */
  jointApi?: Pick<JointApi, "list">;
  /** DL-250: the buildings; the real server when not given. */
  buildingApi?: Pick<BuildingApi, "list" | "moveUnit">;
}

/** What was read last. It is shown only for its own Property. */
interface PageData extends UnitsData {
  of: string;
  /** The last read of the Settings lists failed; `lists` are then older ones, or null. */
  listsFailed: boolean;
  /** A later read was refused for a missing right: the list does not show until a read works. An
   * open New Unit and the page of a Unit still use it. */
  noRight?: boolean;
}

/** The list as read, but a Unit that was saved meanwhile keeps its newer version. */
function withNewest<Data extends UnitsData>(
  data: Data,
  known: UnitResource[],
): Data {
  const units = [...data.units, ...data.notForRent]
    .map(
      (unit) =>
        known.find(
          (other) =>
            other.unit_id === unit.unit_id && other.version > unit.version,
        ) ?? unit,
    )
    .sort((left, right) =>
      left.unit_number.localeCompare(right.unit_number, undefined, {
        numeric: true,
      }),
    );
  return {
    ...data,
    units: units.filter(isForRent),
    notForRent: units.filter((unit) => !isForRent(unit)),
  };
}

/** The list with a new Unit, in its right place and only once. */
function withUnit<Data extends UnitsData>(
  data: Data,
  unit: UnitResource,
): Data {
  const known = [...data.units, ...data.notForRent];
  const others = known.filter((other) => other.unit_id !== unit.unit_id);
  return withNewest(
    { ...data, units: [...others, unit], notForRent: [] },
    known,
  );
}

/** The last read of the whole list. Retry can help only after "failed". */
type ListRead = "reading" | "failed" | "signed_out" | "no_right" | "read";

function whyFailed(error: unknown): ListRead {
  if (!(error instanceof UnitUnavailableError)) return "failed";
  return error.status === 401 ? "signed_out" : "no_right";
}

/** New Unit has sent nothing, and has nothing left to say. */
const NOTHING_SENT = { of: "", busy: false, left: null };

/** T130 (UX-45): what New Unit left to say, for its own Property and at one place. */
interface AfterNewUnit {
  of: string;
  /** The Unit whose page shows it, or null for over the list. */
  at: string | null;
  /** Everything is saved: the green message. */
  saved: string | null;
  /** Not all is saved, or that is not known. */
  left: NewUnitLeft | null;
}

/** It is not known if the Unit was saved, so the list has to be looked at. */
const notKnown = (left?: NewUnitLeft | null) =>
  left?.unit === null && left.refused !== true;

/** In place of the list without the right to see it: only what stands over it. */
const OnlyTop: typeof UnitsList = ({ top }) => <>{top}</>;

/** T130 (UX-42, UX-45): over the list when New Unit was closed and not all is saved, or that is not
 * known. It takes the focus when it comes, and says what the list has once it is read. */
function NewUnitNotice({
  language,
  left,
  data,
  read,
  onRetry,
}: {
  language: Language;
  left: NewUnitLeft;
  /** The whole list, also when the menu shows one building. */
  data: PageData;
  read: ListRead;
  onRetry: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const say = (key: UnitTextKey) => ut(language, key, left.number);
  const oldLists = read === "read" && data.listsFailed && data.lists !== null;
  const retry = read === "failed" || oldLists;
  const there =
    left.unit ??
    (read === "read" && notKnown(left)
      ? [...data.units, ...data.notForRent].find(
          (unit) => unit.unit_number === left.number,
        )
      : undefined);
  const words = [left.words];
  if (notKnown(left)) words.unshift(say("nu_unknown"));
  if (read !== "read") words.push(say(`nu_${read}`));
  else if (notKnown(left))
    words.push(say(there === undefined ? "nu_none" : "nu_there"));
  if (oldLists) words.push(say("old_lists"));
  return (
    <div className="ui-notice warn" ref={box} tabIndex={-1}>
      <Icon name="alert" />
      <div className="ui-stack">
        {/* The focus reads "is read again…" out, and this the words that come after it. */}
        <p aria-busy={read === "reading"} role="status">
          {words.filter((part) => part !== "").join(" ")}
        </p>
        {(retry || there !== undefined) && (
          <div className="ui-qa">
            {there !== undefined && (
              <a className="ui-btn" href={hashForPage("units", there.unit_id)}>
                {say("nu_open")}
              </a>
            )}
            {retry && (
              <button
                className="ui-btn"
                onClick={() => {
                  // Retry goes away while the list is read (UX-42).
                  box.current?.focus();
                  onRetry();
                }}
                type="button"
              >
                {say("retry")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function UnitsPage({
  language,
  propertyId,
  active,
  unitApi,
  leaseApi,
  reservationApi,
  capabilities,
  utilityApi,
  servicesApi = serviceSettingsApi,
  productsApi = defaultProductsApi,
  invoiceApi,
  jointApi,
  buildingApi = defaultBuildingApi,
}: UnitsPageProps) {
  const detail = useHashDetail("units");
  const choice = useBuildingChoice();
  const [lastRead, setData] = useState<PageData | null>(null);
  const data = lastRead?.of === propertyId ? lastRead : null;
  const [read, setRead] = useState<ListRead>("reading");
  // True from the moment a read starts, so also before the page is drawn with "reading".
  const running = useRef(false);
  const [reservationsRead, setReservationsRead] =
    useState<ReservationsRead>("read");
  const [adding, setAdding] = useState(false);
  // T130: how far the Save of New Unit is, and for which Property.
  const [sending, setSending] = useState<NewUnitSend & { of: string }>(
    NOTHING_SENT,
  );
  const [after, setAfter] = useState<AfterNewUnit | null>(null);
  // The person saw it: on the page of the Unit, or over a list that was read.
  const seen = useRef(false);
  // T110: the last good list of this Property, empty with one building; before it, the menu's.
  const [kept, setKept] = useState({ of: "", buildings: [] as Building[] });
  const buildings = kept.of === propertyId ? kept.buildings : choice.buildings;
  const [listRead, setListRead] = useState<BuildingsRead["listRead"]>("read");
  const sequence = useRef(0);

  const readBuildings = useCallback(
    (operation: number) => {
      setListRead((before) => (before === "read" ? "read" : "loading"));
      void buildingApi
        .list(propertyId)
        .then(({ items }) => {
          if (operation !== sequence.current) return;
          const found = activeBuildings(items);
          setKept({ of: propertyId, buildings: found.length < 2 ? [] : found });
          setListRead("read");
        })
        .catch(() => {
          if (operation === sequence.current) setListRead("failed");
        });
    },
    [buildingApi, propertyId],
  );

  const load = useCallback(() => {
    if (propertyId === "") return;
    const operation = ++sequence.current;
    running.current = true;
    setRead("reading");
    void loadUnitsData({ unitApi, leaseApi, reservationApi }, propertyId)
      .then((loaded) => {
        if (operation !== sequence.current) return;
        running.current = false;
        setRead("read");
        setData((before) => {
          const old = before?.of === propertyId ? before : null;
          return {
            ...withNewest(loaded, [
              ...(old?.units ?? []),
              ...(old?.notForRent ?? []),
            ]),
            of: propertyId,
            lists: loaded.lists ?? old?.lists ?? null,
            listsFailed: loaded.lists === null,
          };
        });
        setReservationsRead(loaded.reservations === null ? "failed" : "read");
      })
      .catch((error: unknown) => {
        if (operation !== sequence.current) return;
        running.current = false;
        const why = whyFailed(error);
        setRead(why);
        if (why === "no_right")
          setData((before) =>
            before?.of === propertyId ? { ...before, noRight: true } : before,
          );
        setReservationsRead("failed");
      });
    readBuildings(operation);
  }, [leaseApi, propertyId, readBuildings, reservationApi, unitApi]);

  // Read again each time the page is opened, so it shows what others changed meanwhile.
  useEffect(() => {
    if (active) load();
  }, [active, load]);

  function changed(unit: UnitResource) {
    setData((current) =>
      current === null ? current : withNewest(current, [unit]),
    );
  }

  const shown =
    active && after?.of === propertyId && after.at === detail ? after : null;
  // What New Unit left goes when the person leaves its place, but only once it was seen there. This
  // stands after the effect that reads the list, so a read that has just started counts.
  useEffect(() => {
    if (shown === null) {
      if (seen.current) setAfter(null);
      seen.current = false;
    } else if (shown.at !== null || (read === "read" && !running.current))
      seen.current = true;
  }, [read, shown]);

  // Back or Forward to the page of a Unit, or another Property, takes New Unit away.
  useEffect(() => {
    setAdding(false);
  }, [detail, propertyId]);
  // What it had left to say then, or says when a late answer comes, waits over the list.
  useEffect(() => {
    const { left, of } = sending;
    if (!adding && left !== null)
      added(left.unit, { saved: null, left }, false, of);
  }, [adding, sending]);

  /** New Unit is closed: a saved Unit goes into the list at once, and the list is read again. With
   * `open` its page opens. What New Unit left to say shows there, or over the list. */
  function added(
    unit: UnitResource | null,
    said: Pick<AfterNewUnit, "saved" | "left">,
    open: boolean,
    of = propertyId,
  ) {
    const at = open && unit !== null ? unit.unit_id : null;
    setAdding(false);
    setSending(NOTHING_SENT);
    setAfter({ ...said, of, at });
    if (unit !== null)
      setData((current) =>
        current?.of === unit.property_id ? withUnit(current, unit) : current,
      );
    // A refusal saved nothing, so the list is right.
    if (said.left?.refused !== true) load();
    if (at !== null) openPageInAddress("units", false, at);
  }

  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{ut(language, "no_property")}</p>
      </div>
    );
  }
  const noRight = data?.noRight === true;
  let why: UnitTextKey | null = null;
  if (read === "signed_out" || read === "no_right") why = `nu_${read}`;
  else if (read === "failed" && (data === null || noRight)) why = "failed";
  else if (read === "reading" && noRight) why = "nu_reading";
  const cannotRead = why !== null && (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{ut(language, why)}</p>
      {why === "failed" && (
        <button className="ui-btn" onClick={load} type="button">
          {ut(language, "retry")}
        </button>
      )}
    </div>
  );
  if (cannotRead !== false && data === null) return cannotRead;
  if (data === null) {
    return (
      <p className="ui-muted" role="status">
        {ut(language, "loading")}
      </p>
    );
  }

  if (detail !== null) {
    return (
      <UnitDetail
        canManage={data.canManage}
        capabilities={capabilities}
        fromNewUnit={shown}
        key={detail}
        language={language}
        leaseApi={leaseApi}
        lists={data.lists}
        listsFailed={data.listsFailed}
        onChanged={changed}
        onForget={() => {
          // What waits for the list is not said here, so a window on this page does not end it.
          if (shown !== null) setAfter(null);
        }}
        onReadList={() => {
          setReservationsRead("reading");
          load();
        }}
        propertyId={propertyId}
        reservation={reservationFor(data, detail)}
        reservationsRead={reservationsRead}
        unitApi={unitApi}
        servicesApi={servicesApi}
        productsApi={productsApi}
        invoiceApi={invoiceApi}
        jointApi={jointApi}
        buildings={buildings}
        buildingApi={buildingApi}
        unitId={detail}
        utilityApi={utilityApi}
      />
    );
  }

  const lists = data.lists;
  // DL-250 step 3: the list shows the building chosen in the side menu.
  const chosenBuilding = choice.chosen;
  const inChosen = (unit: UnitResource) =>
    chosenBuilding === null ||
    unit.building_id == null ||
    unit.building_id === chosenBuilding.building_id;
  const shownData =
    chosenBuilding === null
      ? data
      : {
          ...data,
          units: data.units.filter(inChosen),
          notForRent: data.notForRent.filter(inChosen),
        };
  const List: typeof UnitsList = noRight ? OnlyTop : UnitsList;
  return (
    <>
      <List
        data={shownData}
        language={language}
        newUnitOff={sending.busy || (notKnown(shown?.left) && read !== "read")}
        onNewUnit={
          data.canManage && lists !== null
            ? () => {
                setAfter(null);
                setAdding(true);
              }
            : null
        }
        top={
          <>
            {/* The window shows it itself while it is open. */}
            {sending.busy && !adding && (
              <p className="ui-muted" role="status">
                {ut(language, "nu_saving")}
              </p>
            )}
            {shown?.left == null ? (
              cannotRead
            ) : (
              <NewUnitNotice
                data={data}
                language={language}
                left={shown.left}
                onRetry={load}
                read={read}
              />
            )}
            {data.canManage && lists === null && (
              <div className="ui-notice warn">
                <Icon name="alert" />
                <p>{ut(language, "lists_failed")}</p>
              </div>
            )}
            <UtilityPricesStrip
              allowed={
                capabilities === null || capabilities.has("utility.read")
              }
              api={utilityApi}
              language={language}
              propertyId={propertyId}
              today={todayInPhnomPenh()}
            />
          </>
        }
      />
      {!noRight && <NotForRentCard data={shownData} language={language} />}
      {adding && lists !== null && (
        <NewUnitDialog
          api={unitApi}
          // DL-250: choosing a building moves the new Unit, which needs Settings access.
          buildingApi={
            capabilities === null || capabilities.has("settings.manage")
              ? buildingApi
              : undefined
          }
          buildings={{
            buildings,
            listRead,
            readAgain: () => {
              if (listRead === "failed") readBuildings(sequence.current);
            },
          }}
          preferredBuildingId={choice.chosen?.building_id ?? null}
          servicesApi={servicesApi}
          language={language}
          lists={lists}
          onClose={() => {
            setAdding(false);
          }}
          onCreated={(unit) => {
            const saved = ut(language, "new_saved", unit.unit_number);
            added(unit, { saved, left: null }, true);
          }}
          onLeft={(left, open) => {
            added(left.unit, { saved: null, left }, open);
          }}
          onSend={(send) => {
            setSending({ ...send, of: propertyId });
          }}
          send={sending}
          propertyId={propertyId}
        />
      )}
    </>
  );
}
