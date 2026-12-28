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
import { openPageInAddress, useHashDetail } from "../shell/useHashPage";
import type { Language } from "../signInText";
import type { UnitApi, UnitResource } from "../unitClient";
import { type BuildingsRead, useBuildingChoice } from "../shell/buildingChoice";
import { isForRent } from "./ForRent";
import { NewUnitDialog } from "./UnitDialogs";
import { type ReservationsRead, UnitDetail } from "./UnitDetail";
import { NotForRentCard, UnitsList } from "./UnitsList";
import { ut } from "./text";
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
  const [failed, setFailed] = useState(false);
  const [reservationsRead, setReservationsRead] =
    useState<ReservationsRead>("read");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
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
    setFailed(false);
    void loadUnitsData({ unitApi, leaseApi, reservationApi }, propertyId)
      .then((loaded) => {
        if (operation !== sequence.current) return;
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
      .catch(() => {
        if (operation !== sequence.current) return;
        setFailed(true);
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

  /** New Unit is closed: a saved Unit goes into the list at once, and the list is read again. */
  function added(unit: UnitResource | null) {
    setAdding(false);
    if (unit !== null)
      setData((current) =>
        current?.of === unit.property_id ? withUnit(current, unit) : current,
      );
    load();
  }

  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{ut(language, "no_property")}</p>
      </div>
    );
  }
  if (failed && data === null) {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{ut(language, "failed")}</p>
        <button className="ui-btn" onClick={load} type="button">
          {ut(language, "retry")}
        </button>
      </div>
    );
  }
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
        key={detail}
        language={language}
        leaseApi={leaseApi}
        lists={data.lists}
        listsFailed={data.listsFailed}
        onChanged={changed}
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
  return (
    <>
      <UnitsList
        data={shownData}
        language={language}
        onNewUnit={
          data.canManage && lists !== null
            ? () => {
                setNotice(null);
                setAdding(true);
              }
            : null
        }
        top={
          <>
            {notice !== null && (
              <div className="ui-notice ok" role="status">
                <Icon name="check" />
                <p>{notice}</p>
              </div>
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
      <NotForRentCard data={shownData} language={language} />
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
            setNotice(ut(language, "new_saved", unit.unit_number));
            added(unit);
            openPageInAddress("units", false, unit.unit_id);
          }}
          onLeft={({ unit }, open) => {
            added(unit);
            if (open && unit !== null)
              openPageInAddress("units", false, unit.unit_id);
          }}
          propertyId={propertyId}
        />
      )}
    </>
  );
}
