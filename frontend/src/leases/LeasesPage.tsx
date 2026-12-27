// V1-058 R3: the Leases page of the rebuilt app. "#/leases" shows the list; "#/leases/<Lease
// id>" shows the Lease page and "#/leases/new" the New Lease form (UI v81 pilot: both on the
// shared layouts; the earlier English forms are no longer shown under this page).

import "../shell/screens.css";

import { useCallback, useEffect, useRef, useState } from "react";

import type { DepositApi } from "../depositClient";
import type { LeaseApi } from "../leaseClient";
import type { CustomerApi } from "../customerClient";
import type { CustomerCommandGate } from "../customers/commands";
import type { ReservationApi } from "../reservationClient";
import type { UnitApi } from "../unitClient";
import type { UtilityApi } from "../utilityClient";
import { todayInPhnomPenh } from "../shell/format";
import { Icon } from "../shell/icons";
import { useHashDetail } from "../shell/useHashPage";
import type { Language } from "../signInText";
import type { LettersApi } from "../letters/lettersClient";
import { LeaseDetail } from "./LeaseDetail";
import type { ServiceSettingsApi } from "../settings/serviceSettingsClient";
import { LeaseForm, formModeOf } from "./LeaseForm";
import { UnitsFailed, useBuildingChoice } from "../shell/buildingChoice";
import { LeasesList } from "./LeasesList";
import {
  DepositCell,
  LeasesData,
  loadDepositCells,
  loadLeasesData,
} from "./leasesData";
import type { PaymentsApi } from "../payments/paymentsClient";
import type { CustomerLedgerApi } from "../customerLedgerClient";
import type { reportsApi } from "../reportsClient";
import type { SettlementApi } from "../settlementClient";
import type { SigningApi } from "./SignLeaseDialog";
import { lt } from "./text";

export interface LeasesPageProps {
  language: Language;
  propertyId: string;
  /** Only the page that is shown loads; a hidden page waits until it is opened. */
  active: boolean;
  api: LeaseApi;
  depositApi: DepositApi;
  reservationApi: Pick<ReservationApi, "list" | "get">;
  customerApi: Pick<CustomerApi, "get" | "list">;
  unitApi: Pick<UnitApi, "list" | "get">;
  lettersApi: Pick<LettersApi, "warnings" | "notices" | "recordNotice">;
  capabilities: ReadonlySet<string> | null;
  /** The Services from Settings for the New Lease form; the real server when not given. */
  servicesApi?: Pick<ServiceSettingsApi, "read" | "addService">;
  /** The Unit's meters for the New Lease form; the real server when not given. */
  metersApi?: Pick<UtilityApi, "loadMeters">;
  /** V1-060 B6: New Customer from the New Lease form; left out, the button is not shown. */
  customerCreateApi?: CustomerApi;
  customerGate?: CustomerCommandGate;
  /** V1-060 B6 (DL-100): the draft's Security Deposit and Sign Lease with money; the real
   * server when not given. */
  settlementApi?: SigningApi &
    Pick<
      SettlementApi,
      "planSecurityDeposit" | "planPetDeposit" | "receiveSecurityDeposit"
    >;
  paymentsApi?: PaymentsApi;
  /** UI v81 pilot: the Lease page's Customer card (the ledger position and "Paid on time"). */
  ledgerApi?: Pick<CustomerLedgerApi, "read">;
  actorId?: string;
  reports?: Pick<typeof reportsApi, "customerPaidOnTime">;
}

export function LeasesPage({
  language,
  propertyId,
  active,
  api,
  depositApi,
  reservationApi,
  customerApi,
  unitApi,
  lettersApi,
  capabilities,
  servicesApi,
  metersApi,
  customerCreateApi,
  customerGate,
  settlementApi,
  paymentsApi,
  ledgerApi,
  actorId,
  reports,
}: LeasesPageProps) {
  const detail = useHashDetail("leases");
  // DL-250 step 3: the list shows the building chosen in the side menu.
  const choice = useBuildingChoice();
  const [data, setData] = useState<LeasesData | null>(null);
  const [deposits, setDeposits] = useState<Map<string, DepositCell> | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const mayDeposits =
    capabilities === null || capabilities.has("deposits.read");

  const load = useCallback(() => {
    if (propertyId === "") return;
    const operation = ++sequence.current;
    setFailed(false);
    void loadLeasesData(api, propertyId)
      .then(async (loaded) => {
        if (operation !== sequence.current) return;
        setData(loaded);
        const cells = await loadDepositCells(
          depositApi,
          loaded.leases,
          mayDeposits,
        );
        if (operation === sequence.current) setDeposits(cells);
      })
      .catch(() => {
        if (operation === sequence.current) setFailed(true);
      });
  }, [api, depositApi, propertyId, mayDeposits]);

  // Another Property never shows the Leases of the one before.
  useEffect(() => {
    setData(null);
    setDeposits(null);
  }, [propertyId]);

  // Read again each time the page is opened, so it shows what others changed meanwhile.
  useEffect(() => {
    if (active && detail === null) load();
  }, [active, detail, load]);

  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "no_property")}</p>
      </div>
    );
  }

  // New Lease and Renew read what they need themselves.
  const formMode = detail === null ? null : formModeOf(detail);
  if (formMode !== null) {
    return (
      <LeaseForm
        api={api}
        customerApi={customerApi}
        customerCreateApi={customerCreateApi}
        customerGate={
          capabilities === null || capabilities.has("customers.manage")
            ? customerGate
            : undefined
        }
        key={`${detail ?? ""}:${propertyId}`}
        language={language}
        mayLowerRent={
          capabilities === null ? null : capabilities.has("rent.below_default")
        }
        mode={formMode}
        propertyId={propertyId}
        reservationApi={reservationApi}
        metersApi={metersApi}
        servicesApi={servicesApi}
        signingApi={settlementApi}
        unitApi={unitApi}
      />
    );
  }

  // The Lease page reads its own record, so it does not wait for the list.
  if (detail !== null) {
    // "terminate:<id>" opens the Lease with its Terminate dialog (the Letters next step).
    const terminate = detail.startsWith("terminate:");
    return (
      <LeaseDetail
        api={api}
        capabilities={capabilities}
        depositApi={depositApi}
        key={`${detail}:${propertyId}`}
        language={language}
        leaseId={terminate ? detail.slice("terminate:".length) : detail}
        lettersApi={lettersApi}
        terminateOnOpen={terminate}
        propertyId={propertyId}
        reservationApi={reservationApi}
        customerApi={customerApi}
        customerCreateApi={customerCreateApi}
        customerGate={
          capabilities === null || capabilities.has("customers.manage")
            ? customerGate
            : undefined
        }
        paymentsApi={paymentsApi}
        settlementApi={settlementApi}
        unitApi={unitApi}
        ledgerApi={ledgerApi}
        actorId={actorId}
        reports={reports}
      />
    );
  }

  const failure = failed && (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{lt(language, "failed")}</p>
      <button className="ui-btn" onClick={load} type="button">
        {lt(language, "retry")}
      </button>
    </div>
  );
  // T110 (UX-45): without the Units the app does not know which Leases are of the chosen building.
  const unitsRead = choice.chosen === null ? "read" : choice.unitsRead;
  if (data === null || unitsRead === "loading") {
    return (
      failure || (
        <p className="ui-muted" role="status">
          {lt(language, "loading")}
        </p>
      )
    );
  }
  if (unitsRead === "failed")
    return failure || <UnitsFailed language={language} list="leases" />;
  return (
    <LeasesList
      canCreate={
        data.canCreate &&
        (capabilities === null || capabilities.has("leases.draft"))
      }
      data={
        choice.chosen === null
          ? data
          : {
              ...data,
              leases: data.leases.filter((lease) =>
                choice.showsUnit(lease.unit_id),
              ),
            }
      }
      deposits={deposits}
      language={language}
      today={todayInPhnomPenh()}
      top={failure}
    />
  );
}
