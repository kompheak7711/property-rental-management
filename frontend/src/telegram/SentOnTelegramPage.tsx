import { useState } from "react";
import { useCardLabels } from "../shell/cardLabels";
import { dayText, momentText, usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import { Chip } from "../shell/ui";
import { type Language } from "../signInText";
import { NoProperty, type TelegramPageProps, usePage, Waiting } from "./parts";
import {
  type InvoicesPage,
  type ReceiptsPage,
  type TelegramApi,
  telegramApi as defaultTelegramApi,
  type TelegramReceipt,
  type WarningsPage,
} from "./telegramClient";
import { tt } from "./text";

// Owner 17/11/2026: Linked tenants was too long to scroll, so what was sent on Telegram
// (Invoices, Receipts, Warnings) is its own tab.
export function SentOnTelegramPage({
  language,
  propertyId,
  active,
  api = defaultTelegramApi,
}: TelegramPageProps) {
  // Owner 17/11/2026 11:04: each list grows long, so one shows at a time.
  const [which, setWhich] = useState<SentList>("invoices");
  if (propertyId === "") return <NoProperty language={language} />;
  const shared = { active, api, language, propertyId };
  return (
    <>
      <PageHead>
        <p>{tt(language, "sent_sub")}</p>
      </PageHead>
      <div
        aria-label={tt(language, "sent_show")}
        className="ui-seg tg-sent-switch"
        role="group"
      >
        {SENT_LISTS.map((list) => (
          <button
            aria-pressed={which === list}
            key={list}
            onClick={() => {
              setWhich(list);
            }}
            type="button"
          >
            {tt(language, `sent_${list}` as const)}
          </button>
        ))}
      </div>
      {which === "invoices" && <InvoicesOnTelegram {...shared} />}
      {which === "receipts" && <ReceiptsOnTelegram {...shared} />}
      {which === "warnings" && <WarningsOnTelegram {...shared} />}
    </>
  );
}

const SENT_LISTS = ["invoices", "receipts", "warnings"] as const;
type SentList = (typeof SENT_LISTS)[number];

// Invoices on Telegram (DL-211): who got each issued Invoice, and who needs a paper copy.

function invoiceReached(invoice: {
  sent: readonly { state: string }[];
}): "sent" | "waiting" | "failed" | "none" {
  if (invoice.sent.length === 0) return "none";
  if (invoice.sent.some((person) => person.state === "SENT")) return "sent";
  if (invoice.sent.every((person) => person.state === "GAVE_UP"))
    return "failed";
  return "waiting";
}

/** Administration review fix 7: a long list shows its newest rows first. */
const FIRST = 5;

function ShowAll({
  all,
  count,
  language,
  onShow,
}: {
  all: boolean;
  count: number;
  language: Language;
  onShow: (all: boolean) => void;
}) {
  if (count <= FIRST) return null;
  return (
    <div className="ui-tfoot ui-tfoot-row">
      <span>
        {all
          ? tt(language, "list_all", count)
          : tt(language, "list_some", FIRST, count)}
      </span>
      <button
        aria-expanded={all}
        className="ui-btn"
        onClick={() => {
          onShow(!all);
        }}
        type="button"
      >
        {all ? tt(language, "show_fewer") : tt(language, "show_all", count)}
      </button>
    </div>
  );
}

function InvoicesOnTelegram({
  language,
  propertyId,
  active,
  api,
}: {
  language: Language;
  propertyId: string;
  active: boolean;
  api: TelegramApi;
}) {
  const page = usePage<InvoicesPage>(propertyId, active, api.invoices);
  const data = page.data;
  const table = useCardLabels();
  // Administration review fix 7 (owner 13/11/2026): the 5 newest, then "Show all".
  const [all, setAll] = useState(false);
  // Telegram review fix 1 (owner 17/11/2026): a fully paid Invoice needs no paper copy, so it
  // shows "Paid" and is not counted in the warning.
  const paper =
    data === null
      ? 0
      : data.invoices.filter((invoice) => {
          if (invoice.to_pay_usd_cents === 0) return false;
          const reached = invoiceReached(invoice);
          return reached === "none" || reached === "failed";
        }).length;
  return (
    <section aria-labelledby="tg-invoices" className="ui-card pad0">
      <div className="ui-listbar">
        <h2 id="tg-invoices">{tt(language, "inv_h")}</h2>
      </div>
      {data === null ? (
        <Waiting failed={page.failed} language={language} onRetry={page.load} />
      ) : (
        <>
          {paper > 0 && (
            <div className="ui-notice warn" role="status">
              <Icon name="alert" />
              <p>{tt(language, "inv_paper_t", paper)}</p>
            </div>
          )}
          {data.invoices.length === 0 ? (
            <p className="ui-empty">{tt(language, "inv_none")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table className="ui-table ui-rowcards ui-rc-one" ref={table}>
                <thead>
                  <tr>
                    <th scope="col">{tt(language, "c_invoice")}</th>
                    <th scope="col">{tt(language, "c_unit")}</th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_cust")}
                    </th>
                    <th scope="col">{tt(language, "c_due")}</th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_to_pay")}
                    </th>
                    <th scope="col">{tt(language, "c_telegram")}</th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_reminder")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(all ? data.invoices : data.invoices.slice(0, FIRST)).map(
                    (invoice) => {
                      const reached = invoiceReached(invoice);
                      const paid = invoice.to_pay_usd_cents === 0;
                      const sentCount = invoice.sent.filter(
                        (person) => person.state === "SENT",
                      ).length;
                      return (
                        <tr key={invoice.id}>
                          <td className="ui-num">{invoice.number}</td>
                          <td>{invoice.unit_number ?? ""}</td>
                          <td className="ui-wide">{invoice.customer}</td>
                          <td className="ui-num">
                            {dayText(invoice.due_date)}
                          </td>
                          <td className="ui-wide ui-num">
                            {usdFromCents(invoice.to_pay_usd_cents)}
                          </td>
                          <td>
                            {reached === "sent" && (
                              <Chip tone="ok">
                                {tt(language, "inv_sent", sentCount)}
                              </Chip>
                            )}
                            {reached === "waiting" && (
                              <Chip tone="warn">
                                {tt(language, "inv_waiting")}
                              </Chip>
                            )}
                            {reached === "failed" && !paid && (
                              <Chip tone="err">
                                {tt(language, "inv_failed")}
                              </Chip>
                            )}
                            {reached === "none" && !paid && (
                              <Chip tone="err">
                                {tt(language, "inv_paper")}
                              </Chip>
                            )}
                            {(reached === "none" || reached === "failed") &&
                              paid && (
                                <Chip tone="ok">
                                  {tt(language, "inv_paid")}
                                </Chip>
                              )}
                          </td>
                          <td className="ui-wide ui-num">
                            {invoice.reminded_at !== null
                              ? momentText(invoice.reminded_at)
                              : paid
                                ? tt(language, "inv_no_need")
                                : tt(language, "inv_no_reminder")}
                          </td>
                        </tr>
                      );
                    },
                  )}
                </tbody>
              </table>
            </div>
          )}
          <ShowAll
            all={all}
            count={data.invoices.length}
            language={language}
            onShow={setAll}
          />
          <p className="ui-tfoot">
            {tt(language, "inv_sub", data.rules.remind_days, data.rules.days)}
          </p>
        </>
      )}
    </section>
  );
}

// Receipts on Telegram (DL-215): who got each Receipt, and who may need a paper copy.

function ReceiptsOnTelegram({
  language,
  propertyId,
  active,
  api,
}: {
  language: Language;
  propertyId: string;
  active: boolean;
  api: TelegramApi;
}) {
  const page = usePage<ReceiptsPage>(propertyId, active, api.receipts);
  const data = page.data;
  const table = useCardLabels();
  const [all, setAll] = useState(false);
  const reachedOf = (receipt: TelegramReceipt) => invoiceReached(receipt);
  const paper =
    data === null
      ? 0
      : data.receipts.filter((receipt) => {
          if (receipt.status !== "RECEIVED") return false;
          const reached = reachedOf(receipt);
          return reached === "none" || reached === "failed";
        }).length;
  return (
    <section aria-labelledby="tg-receipts" className="ui-card pad0">
      <div className="ui-listbar">
        <h2 id="tg-receipts">{tt(language, "rec_h")}</h2>
      </div>
      {data === null ? (
        <Waiting failed={page.failed} language={language} onRetry={page.load} />
      ) : (
        <>
          {paper > 0 && (
            <div className="ui-notice warn" role="status">
              <Icon name="alert" />
              <p>{tt(language, "rec_paper_t", paper)}</p>
            </div>
          )}
          {data.receipts.length === 0 ? (
            <p className="ui-empty">{tt(language, "rec_none")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table className="ui-table ui-rowcards ui-rc-one" ref={table}>
                <thead>
                  <tr>
                    <th scope="col">{tt(language, "c_receipt")}</th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_cust")}
                    </th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_made")}
                    </th>
                    <th scope="col">{tt(language, "c_amount")}</th>
                    <th scope="col">{tt(language, "c_telegram")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(all ? data.receipts : data.receipts.slice(0, FIRST)).map(
                    (receipt) => {
                      const reached = reachedOf(receipt);
                      const sentCount = receipt.sent.filter(
                        (person) => person.state === "SENT",
                      ).length;
                      return (
                        <tr key={receipt.id}>
                          <td className="ui-num">{receipt.number}</td>
                          <td className="ui-wide">{receipt.customer}</td>
                          <td className="ui-wide ui-num">
                            {momentText(receipt.issued_at)}
                          </td>
                          <td className="ui-num">
                            {usdFromCents(receipt.amount_usd_cents)}
                          </td>
                          <td>
                            {receipt.status !== "RECEIVED" ? (
                              <Chip tone="warn">
                                {tt(language, "rec_reversed")}
                              </Chip>
                            ) : reached === "sent" ? (
                              <Chip tone="ok">
                                {tt(language, "inv_sent", sentCount)}
                              </Chip>
                            ) : reached === "waiting" ? (
                              <Chip tone="warn">
                                {tt(language, "inv_waiting")}
                              </Chip>
                            ) : reached === "failed" ? (
                              <Chip tone="err">
                                {tt(language, "inv_failed")}
                              </Chip>
                            ) : (
                              <Chip tone="err">
                                {tt(language, "inv_paper")}
                              </Chip>
                            )}
                          </td>
                        </tr>
                      );
                    },
                  )}
                </tbody>
              </table>
            </div>
          )}
          <ShowAll
            all={all}
            count={data.receipts.length}
            language={language}
            onShow={setAll}
          />
          <p className="ui-tfoot">{tt(language, "rec_sub", data.rules.days)}</p>
        </>
      )}
    </section>
  );
}

// Warnings on Telegram (DL-217): who got each late Rent letter and Lease warning.

const WARNING_KINDS = {
  RENT_10: "warn_RENT_10",
  RENT_20: "warn_RENT_20",
  RENT_25: "warn_RENT_25",
  RENT_30: "warn_RENT_30",
  LEASE_WARNING: "warn_LEASE_WARNING",
} as const;

function warningKindText(language: Language, kind: string): string {
  return kind in WARNING_KINDS
    ? tt(language, WARNING_KINDS[kind as keyof typeof WARNING_KINDS])
    : kind;
}

function WarningsOnTelegram({
  language,
  propertyId,
  active,
  api,
}: {
  language: Language;
  propertyId: string;
  active: boolean;
  api: TelegramApi;
}) {
  const page = usePage<WarningsPage>(propertyId, active, api.warnings);
  const data = page.data;
  const table = useCardLabels();
  const paper =
    data === null
      ? 0
      : data.warnings.filter((warning) => {
          const reached = invoiceReached(warning);
          return reached === "none" || reached === "failed";
        }).length;
  return (
    <section aria-labelledby="tg-warnings" className="ui-card pad0">
      <div className="ui-listbar">
        <h2 id="tg-warnings">{tt(language, "warn_h")}</h2>
      </div>
      {data === null ? (
        <Waiting failed={page.failed} language={language} onRetry={page.load} />
      ) : (
        <>
          {paper > 0 && (
            <div className="ui-notice warn" role="status">
              <Icon name="alert" />
              <p>{tt(language, "warn_paper_t", paper)}</p>
            </div>
          )}
          {data.warnings.length === 0 ? (
            <p className="ui-empty">{tt(language, "warn_none")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table className="ui-table ui-rowcards ui-rc-one" ref={table}>
                <thead>
                  <tr>
                    <th scope="col">{tt(language, "c_warning")}</th>
                    <th scope="col">{tt(language, "c_unit")}</th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_cust")}
                    </th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_recorded")}
                    </th>
                    <th scope="col">{tt(language, "c_telegram")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.warnings.map((warning) => {
                    const reached = invoiceReached(warning);
                    const sentCount = warning.sent.filter(
                      (person) => person.state === "SENT",
                    ).length;
                    return (
                      <tr key={warning.id}>
                        <td>{warningKindText(language, warning.kind)}</td>
                        <td className="ui-num">{warning.unit_number}</td>
                        <td className="ui-wide">{warning.customer}</td>
                        <td className="ui-wide ui-num">
                          {momentText(warning.recorded_at)}
                        </td>
                        <td>
                          {reached === "sent" ? (
                            <Chip tone="ok">
                              {tt(language, "inv_sent", sentCount)}
                            </Chip>
                          ) : reached === "waiting" ? (
                            <Chip tone="warn">
                              {tt(language, "inv_waiting")}
                            </Chip>
                          ) : reached === "failed" ? (
                            <Chip tone="err">{tt(language, "inv_failed")}</Chip>
                          ) : (
                            <Chip tone="err">
                              {tt(language, "warn_letter")}
                            </Chip>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="ui-tfoot">
            {tt(language, "warn_sub", data.rules.days)}
          </p>
        </>
      )}
    </section>
  );
}
