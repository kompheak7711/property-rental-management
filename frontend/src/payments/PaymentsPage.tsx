// V1-058 R5c: the Payments page of the rebuilt app: the list with its eight cards,
// "#/payments/receive" (or "#/payments/receive:<Customer id>") for Receive payment, and
// "#/payments/receipt:<Payment id>" for a Receipt. Matching, Credit and refunds stay in the
// earlier forms that App shows under this page until the next steps.

import "../shell/screens.css";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { CustomerApi } from "../customerClient";
import type { CustomerLedgerApi } from "../customerLedgerClient";
import type { InvoiceApi } from "../invoiceClient";
import {
  type InvoicesData,
  listFailed,
  loadInvoicesData,
  payerIds,
} from "../invoices/invoicesData";
import type { LeaseApi } from "../leaseClient";
import type { reportsApi } from "../reportsClient";
import { Icon } from "../shell/icons";
import { todayInPhnomPenh } from "../shell/format";
import { hashForPage } from "../shell/navigation";
import { useHashDetail } from "../shell/useHashPage";
import type { Language } from "../signInText";
import type { PayerCardReads } from "./PayerCard";
import type { PaymentsApi } from "./paymentsClient";
import { PaymentsList } from "./PaymentsList";
import { ReceiptPage } from "./ReceiptPage";
import { ReceivePayment } from "./ReceivePayment";
import { pyt } from "./text";
import { PageHeader } from "../shell/layouts";

export interface PaymentsPageProps {
  language: Language;
  propertyId: string;
  /** Only the page that is shown loads; a hidden page waits until it is opened. */
  active: boolean;
  paymentsApi: PaymentsApi;
  invoiceApi: Pick<InvoiceApi, "list">;
  leaseApi: Pick<LeaseApi, "list">;
  customerApi: Pick<CustomerApi, "list"> & Partial<Pick<CustomerApi, "get">>;
  capabilities: ReadonlySet<string> | null;
  /** UI v81 batch 2: what the Customer card beside the form and the Receipt reads. */
  ledgerApi?: Pick<CustomerLedgerApi, "read">;
  actorId?: string;
  reports?: Pick<typeof reportsApi, "customerPaidOnTime">;
}

export function PaymentsPage({
  language,
  propertyId,
  active,
  paymentsApi,
  invoiceApi,
  leaseApi,
  customerApi,
  capabilities,
  ledgerApi,
  actorId,
  reports,
}: PaymentsPageProps) {
  const detail = useHashDetail("payments");
  const receiving =
    detail === "receive" || detail?.startsWith("receive:") === true;
  // "receive:<Customer id>:<late-payment charge id>" opens the form with only that charge ticked.
  const [customerId = "", chargeId = ""] =
    detail?.startsWith("receive:") === true ? detail.slice(8).split(":") : [];
  const receiptOf =
    detail?.startsWith("receipt:") === true ? detail.slice(8) : null;
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);
  const mayReceive = may("payments.record");
  const mayList = may("payments.read");
  const mayCustomers = may("customers.read");
  const mayInvoices = may("invoices.read");
  // What the server asks for the two lists that name the Customers.
  const mayLeaseList = may("leases.read");
  const mayCustomerList = mayCustomers || may("customers.manage");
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
  // The last read of the lists; one list that could not be loaded makes it "failed".
  const [read, setRead] = useState<"running" | "failed" | "done">("running");
  const sequence = useRef(0);

  // The app knows the rights a moment after the sign-in. When a list turns out to be one the
  // person may not read, `load` changes, so the page reads again by itself.
  const load = useCallback(() => {
    if (propertyId === "") return;
    const operation = ++sequence.current;
    setRead("running");
    void loadInvoicesData({ invoiceApi, leaseApi, customerApi }, propertyId, {
      invoices: mayInvoices,
      leases: mayLeaseList,
      customers: mayCustomerList,
    })
      .then((loaded) => {
        if (operation !== sequence.current) return;
        const short = listFailed(loaded);
        // Data without a list never takes the place of data that has them all.
        setData((current) =>
          short && current !== null && !listFailed(current) ? current : loaded,
        );
        setRead(short ? "failed" : "done");
      })
      .catch(() => {
        if (operation === sequence.current) setRead("failed");
      });
  }, [
    customerApi,
    invoiceApi,
    leaseApi,
    mayCustomerList,
    mayInvoices,
    mayLeaseList,
    propertyId,
  ]);

  // Another Property never shows the Customers of the one before.
  useEffect(() => {
    sequence.current++;
    setData(null);
  }, [propertyId]);

  // The list and the Receipt use the Customer names and Units too.
  useEffect(() => {
    if (active) load();
  }, [active, load]);

  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{pyt(language, "no_property")}</p>
      </div>
    );
  }

  if (receiving && mayReceive) {
    // Only a page with no data is replaced by a failed read. The open form, or its "Payment
    // recorded", stays and says that the read failed (UX-45). Without the Lease or the Customer
    // list, Customers would be missing or have no name, so that counts as no data here.
    if (data === null || listFailed(data))
      return read === "failed" ? (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{pyt(language, "failed")}</p>
          <button className="ui-btn" onClick={load} type="button">
            {pyt(language, "retry")}
          </button>
        </div>
      ) : (
        <p className="ui-muted" role="status">
          {pyt(language, "loading")}
        </p>
      );
    return (
      <ReceivePayment
        api={paymentsApi}
        customersOld={read === "failed"}
        data={data}
        initialCustomer={payerIds(data).includes(customerId) ? customerId : ""}
        initialPick={chargeId}
        key={`${propertyId}:${customerId}:${chargeId}`}
        language={language}
        onRetryCustomers={load}
        onSaved={load}
        payerCard={payerCard}
        propertyId={propertyId}
      />
    );
  }

  if (receiptOf !== null && may("receipts.read"))
    return (
      <ReceiptPage
        api={paymentsApi}
        data={data}
        key={`${propertyId}:${receiptOf}`}
        language={language}
        mayCustomerList={mayCustomerList}
        mayInvoices={mayInvoices}
        mayLeaseList={mayLeaseList}
        mayReprint={may("receipts.reprint")}
        mayReverse={
          may("payments.reverse") &&
          may("payments.allocations.reverse") &&
          may("credits.reverse")
        }
        namesFailed={read === "failed"}
        namesReading={read === "running"}
        onRetryNames={load}
        payerCard={payerCard}
        paymentId={receiptOf}
        propertyId={propertyId}
      />
    );

  if (mayList && active)
    return (
      <PaymentsList
        api={paymentsApi}
        data={data}
        key={propertyId}
        language={language}
        mayReceive={mayReceive}
        propertyId={propertyId}
        today={todayInPhnomPenh()}
      />
    );

  return (
    <PageHeader
      actions={
        mayReceive && (
          <a
            className="ui-btn primary"
            href={hashForPage("payments", "receive")}
          >
            <Icon name="payments" />
            {pyt(language, "rp_title")}
          </a>
        )
      }
    />
  );
}
