// V1-058 R5: the Invoices page of the rebuilt app. "#/invoices" shows the list;
// "#/invoices/inv:<id>" one Invoice; "#/invoices/for:<Customer id>" the list for one Customer;
// "#/invoices/edit:<id>" Edit items of a Draft made with Create Invoice (DL-103). V1.1 part 6
// (DL-123): "#/invoices/new" opens New Quotation, which replaced Create Invoice.
// The billing runs and the Due Date settings stay in the earlier forms that App shows under this
// page until Settings and Home take them over.

import type { InvoiceDocumentApi } from "./invoiceDocumentClient";
import "../shell/screens.css";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { buildingName } from "../buildingClient";
import type { CustomerApi } from "../customerClient";
import type { CustomerLedgerApi } from "../customerLedgerClient";
import type { PayerCardReads } from "../payments/PayerCard";
import type { reportsApi } from "../reportsClient";
import type { InvoiceApi } from "../invoiceClient";
import type { LeaseApi } from "../leaseClient";
import type { PaymentsApi } from "../payments/paymentsClient";
import { todayInPhnomPenh } from "../shell/format";
import { Icon } from "../shell/icons";
import { openPageInAddress, useHashDetail } from "../shell/useHashPage";
import type { Language } from "../signInText";
import { CreateInvoice } from "./CreateInvoice";
import { InvoiceDetail } from "./InvoiceDetail";
import { InvoicesList } from "./InvoicesList";
import { useBuildingChoice } from "../shell/buildingChoice";
import {
  type InvoicesData,
  loadInvoicesData,
  invoicesInBuilding,
} from "./invoicesData";
import { ivt } from "./text";

export interface InvoicesPageProps {
  language: Language;
  propertyId: string;
  /** Only the page that is shown loads; a hidden page waits until it is opened. */
  active: boolean;
  invoiceApi: Pick<
    InvoiceApi,
    | "list"
    | "get"
    | "issue"
    | "createWithItems"
    | "replaceItems"
    | "adjust"
    | "void"
    | "deleteDraft"
  >;
  leaseApi: Pick<LeaseApi, "list">;
  customerApi: Pick<CustomerApi, "list"> & Partial<Pick<CustomerApi, "get">>;
  /** The shared Customer card beside an Invoice (UI v81 module batch 3). */
  ledgerApi?: Pick<CustomerLedgerApi, "read">;
  actorId?: string;
  reports?: Pick<typeof reportsApi, "customerPaidOnTime">;
  /** The late-payment card on the Invoice page (R5d). */
  lateApi?: Pick<PaymentsApi, "lateCharge" | "reduceLateCharge">;
  /** U9 (DL-303): the Invoice page from the server; the real server when not given. */
  invoiceDocumentApi?: InvoiceDocumentApi;
  capabilities: ReadonlySet<string> | null;
  /** Today in Phnom Penh; tests pass a fixed day. */
  today?: string;
}

export function InvoicesPage({
  language,
  propertyId,
  active,
  invoiceApi,
  leaseApi,
  customerApi,
  lateApi,
  invoiceDocumentApi,
  capabilities,
  today: fixedToday,
  ledgerApi,
  actorId,
  reports,
}: InvoicesPageProps) {
  const detail = useHashDetail("invoices");
  // DL-250 step 3: the list shows the building chosen in the side menu.
  const choice = useBuildingChoice();
  const invoiceId =
    detail?.startsWith("inv:") === true ? detail.slice(4) : null;
  const customerId =
    detail?.startsWith("for:") === true ? detail.slice(4) : null;
  const editId = detail?.startsWith("edit:") === true ? detail.slice(5) : null;
  const today = fixedToday ?? todayInPhnomPenh();
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);
  const mayCustomers = may("customers.read");
  const mayInvoices = may("invoices.read");
  const payerCard = useMemo<PayerCardReads | undefined>(() => {
    const get = customerApi.get;
    if (get === undefined) return undefined;
    return {
      customerApi: { get: (id) => get.call(customerApi, id) },
      ledgerApi,
      actorId,
      reports,
      mayCustomers,
      mayInvoices,
    };
  }, [actorId, customerApi, ledgerApi, mayCustomers, mayInvoices, reports]);
  const [data, setData] = useState<InvoicesData | null>(null);
  // An old "Create Invoice" address opens New Quotation.
  useEffect(() => {
    if (active && detail === "new")
      openPageInAddress("quotations", true, "new");
  }, [active, detail]);
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(false);
  const sequence = useRef(0);

  const load = useCallback(() => {
    if (propertyId === "") return;
    const operation = ++sequence.current;
    setFailed(false);
    setReading(true);
    void loadInvoicesData({ invoiceApi, leaseApi, customerApi }, propertyId)
      .then((loaded) => {
        if (operation !== sequence.current) return;
        setData(loaded);
        setReading(false);
      })
      .catch(() => {
        if (operation !== sequence.current) return;
        setFailed(true);
        setReading(false);
      });
  }, [customerApi, invoiceApi, leaseApi, propertyId]);

  // Another Property never shows the Invoices of the one before.
  useEffect(() => {
    sequence.current++;
    setData(null);
  }, [propertyId]);

  // Read again each time the page is opened, so it shows what others changed meanwhile.
  useEffect(() => {
    if (active) load();
  }, [active, load]);

  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{ivt(language, "no_property")}</p>
      </div>
    );
  }

  // The Invoice page reads its own record, so it does not wait for the list.
  if (invoiceId !== null) {
    return (
      <InvoiceDetail
        api={invoiceApi}
        capabilities={capabilities}
        data={data}
        invoiceId={invoiceId}
        key={`${invoiceId}:${propertyId}`}
        lateApi={lateApi}
        invoiceDocumentApi={invoiceDocumentApi}
        onChanged={load}
        payerCard={payerCard}
        propertyId={propertyId}
        language={language}
        today={today}
      />
    );
  }

  const leasesRead = data?.leaseList === "read";
  // Retry reads only what failed: the lists of this page, the Units of the building choice.
  const retry = () => {
    if (failed || !leasesRead) load();
    if (choice.unitsRead === "failed") choice.readAgain();
  };
  const notice = (text: string, withRetry: boolean) => (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{text}</p>
      {withRetry && (
        <button className="ui-btn" onClick={retry} type="button">
          {ivt(language, "retry")}
        </button>
      )}
    </div>
  );
  const loading = (
    <p className="ui-muted" role="status">
      {ivt(language, "loading")}
    </p>
  );
  const failure = failed && notice(ivt(language, "failed"), true);
  if (data === null) return failure || loading;
  if (editId !== null && may("invoices.create")) {
    return (
      <CreateInvoice
        api={invoiceApi}
        data={data}
        editId={editId}
        key={`${editId}:${propertyId}`}
        language={language}
        onSaved={load}
        propertyId={propertyId}
      />
    );
  }
  // T106 (UX-45): one building is chosen, and without the Leases and the Units the app does not
  // know which Invoices are its own. A total of all buildings under its name would be untrue, so
  // a notice stands in place of the cards, the totals and the list.
  if (choice.chosen !== null && (!leasesRead || choice.unitsRead !== "read")) {
    if (failure) return failure;
    const noRight = !leasesRead && !may("leases.read");
    if (choice.unitsRead === "loading" || (reading && !leasesRead && !noRight))
      return loading;
    return notice(
      ivt(
        language,
        noRight
          ? "building_no_right"
          : leasesRead
            ? "building_units_failed"
            : "building_leases_failed",
        buildingName(language, choice.chosen),
      ),
      !noRight,
    );
  }
  return (
    <InvoicesList
      canCreate={may("quotations.make")}
      customerId={customerId}
      data={
        choice.chosen === null
          ? data
          : invoicesInBuilding(data, choice.showsUnit)
      }
      language={language}
      onClearCustomer={() => {
        openPageInAddress("invoices");
      }}
      today={today}
      top={failure}
    />
  );
}
