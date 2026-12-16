import { type ReactNode, type RefObject, useCallback, useState } from "react";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { BackLink } from "../shell/backNav";
import { PageHeader } from "../shell/layouts";
import { Chip } from "../shell/ui";
import { type Language } from "../signInText";
import { BillView } from "./BillField";
import { LedgerError } from "./ledgerClient";
import { accountName, money, useRead, Waiting } from "./LedgerPage";
import { addDays } from "./parts";
import {
  type ExpenseRequest,
  type RequestDetail,
  type SpendingApi,
  type SpendingForm,
} from "./spendingClient";
import {
  ACTION_ICON,
  ACTION_TEXT,
  canApprove,
  isOwed,
  MoreChips,
  named,
  orDash,
  overLimit,
  paidFromText,
  type RequestAction,
  requestDay,
  type Rights,
  StatusChip,
} from "./spendingParts";
import { lt } from "./text";

function stepText(
  language: Language,
  detail: RequestDetail,
  step: RequestDetail["steps"][number],
): string {
  const who = step.by_name ?? lt(language, "by_unknown");
  if (step.step === "SUBMITTED") return lt(language, "er_s_sent", who);
  if (step.step === "APPROVED") return lt(language, "er_s_ok", who);
  if (step.step === "REFUSED") return lt(language, "er_st_REFUSED");
  if (step.step === "VOID")
    return lt(
      language,
      "er_s_void",
      who,
      step.note ?? detail.void_reason ?? "",
    );
  if (step.step === "DONE") return lt(language, "er_st_DONE");
  return step.step;
}

export function RequestDetailView({
  language,
  propertyId,
  active,
  number,
  rights,
  actorId,
  form,
  formNotice,
  api,
  onAction,
  top,
  round,
  region,
}: {
  language: Language;
  propertyId: string;
  active: boolean;
  number: string;
  rights: Rights;
  actorId: string | null;
  form: SpendingForm | null;
  /** Loading, or the failed notice with Retry, while the form is not read. */
  formNotice: ReactNode;
  api: SpendingApi;
  onAction: (kind: RequestAction, request: ExpenseRequest) => void;
  /** A saved message, shown under the header. */
  top?: ReactNode;
  /** Goes up after a save that is, or may be, saved: the request is then read again (DL-395). */
  round: number;
  /** The section under the head. It stays while the request is read, so it keeps the focus. */
  region: RefObject<HTMLElement | null>;
}) {
  const [error, setError] = useState<unknown>(null);
  const read = useCallback(
    () =>
      api.request(propertyId, number).then(
        (detail) => ({ detail, round }),
        (caught: unknown) => {
          setError(caught);
          throw caught;
        },
      ),
    [api, propertyId, number, round],
  );
  const {
    data: answer,
    failed,
    reload,
  } = useRead<{ detail: RequestDetail; round: number }>(active, read);
  // An answer of an earlier round is old, so it does not show while the request is read again.
  const data = answer?.round === round ? answer.detail : null;
  // UI standard UX-07 (DL-388): the standard record head. Back names the page the person came
  // from, or Expense requests on a direct open.
  const back = <BackLink language={language} parent="exreqs" />;
  // The head while the request is read or when it is not found: Back and the number asked for.
  const bare = <PageHeader back={back} numeric title={number} />;
  if (data === null || data.request_number !== number) {
    const notFound =
      failed && error instanceof LedgerError && error.status === 404;
    return (
      <>
        {bare}
        {top}
        {/* The same key as below: one section stays on the page, so it keeps the focus. */}
        <section aria-label={number} key="request" ref={region} tabIndex={-1}>
          {notFound ? (
            <p className="ui-muted">{lt(language, "er_not_found")}</p>
          ) : (
            <Waiting failed={failed} language={language} onRetry={reload} />
          )}
        </section>
      </>
    );
  }
  const limit = form?.expense_limit_cents;
  const days = form?.report_days;
  const actions: RequestAction[] = [];
  if (canApprove(data, rights, actorId, limit)) actions.push("approve");
  if (data.status === "APPROVED" && rights.pay)
    actions.push(data.paid_how === "ADVANCE" ? "advance" : "bill");
  if (data.status === "PAID_OUT" && rights.pay) actions.push("bill");
  if (isOwed(data) && rights.pay) actions.push("payback");
  if (
    (data.status === "WAITING" || data.status === "APPROVED") &&
    (rights.approve || rights.overLimit || data.requested_by === actorId)
  )
    actions.push("void");
  const due =
    data.spent_on === null || days === undefined
      ? null
      : addDays(data.spent_on, days);
  const forName = named(
    language,
    data.account_code,
    data.account_name,
    data.account_name_km,
  );
  const need =
    limit === undefined
      ? "—"
      : overLimit(data, limit)
        ? lt(language, "er_who_own", orDash(limit, money))
        : lt(language, "er_who_acct", money(limit));
  const waitNote =
    data.status !== "WAITING" || canApprove(data, rights, actorId, limit)
      ? null
      : data.requested_by === actorId
        ? lt(language, "er_wait_self")
        : limit === undefined
          ? null
          : overLimit(data, limit)
            ? lt(language, "er_wait_own", orDash(limit, money))
            : lt(language, "er_wait_any");
  const entryLink = (entry: string | null) =>
    entry === null ? null : (
      <a className="ui-num" href={hashForPage("journal", entry)}>
        {lt(language, "er_s_entry", entry)}
      </a>
    );
  const advance = data.advance;
  const fromName = (code: string | null) => {
    const account = form?.money_accounts.find((item) => item.code === code);
    return account === undefined
      ? (code ?? "—")
      : `${account.code} · ${accountName(language, account)}`;
  };
  return (
    <>
      <PageHeader
        actions={
          actions.length > 0 &&
          // The list is in the order of the request's steps and is drawn in reverse. So Void,
          // the red button and the last of the list, is the leftmost (UX-12), and the next
          // step of the request is the rightmost and the one filled button (UX-09, UX-10).
          actions
            .slice()
            .reverse()
            .map((action) => (
              <button
                className={
                  action === "void"
                    ? "ui-btn danger"
                    : action === actions[0]
                      ? "ui-btn primary"
                      : "ui-btn"
                }
                disabled={form === null}
                key={action}
                onClick={() => {
                  onAction(action, data);
                }}
                type="button"
              >
                <Icon name={ACTION_ICON[action]} small />
                {lt(language, ACTION_TEXT[action])}
              </button>
            ))
        }
        back={back}
        badge={
          <>
            <StatusChip language={language} request={data} />
            <MoreChips language={language} request={data} />
          </>
        }
        numeric
        summary={
          <>
            {lt(language, data.kind === "URGENT_REPORT" ? "er_rep" : "er_req")}{" "}
            · <span className="ui-num">{dayText(requestDay(data))}</span> ·{" "}
            {data.requested_by_name ?? lt(language, "by_unknown")}
          </>
        }
        title={data.request_number}
      />
      {top}
      {formNotice}
      <section
        aria-label={number}
        className="ui-split"
        key="request"
        ref={region}
        tabIndex={-1}
      >
        <section aria-labelledby="er-details" className="ui-card">
          <h2 id="er-details">{lt(language, "er_details")}</h2>
          <dl className="ui-kv">
            <dt>{lt(language, "er_urgent")}</dt>
            <dd>
              {lt(
                language,
                data.kind === "URGENT_REPORT" ? "er_u_yes" : "er_u_no",
              )}
            </dd>
            <dt>
              {lt(
                language,
                data.kind === "URGENT_REPORT" ? "er_date_spent" : "er_date",
              )}
            </dt>
            <dd className="ui-num">{dayText(requestDay(data))}</dd>
            <dt>{lt(language, "er_for")}</dt>
            <dd>{forName}</dd>
            <dt>{lt(language, "er_why")}</dt>
            <dd>
              {data.description}
              {data.reason !== data.description && (
                <span className="ui-sub2">{data.reason}</span>
              )}
            </dd>
            <dt>{lt(language, "er_amt")}</dt>
            <dd className="ui-num">
              {money(data.amount_cents)}
              {data.original_currency === "KHR" &&
                data.original_amount_minor !== null && (
                  <span className="ui-sub2">
                    {data.original_amount_minor.toLocaleString("en-US")} ៛
                  </span>
                )}
            </dd>
            <dt>{lt(language, "er_sup_s")}</dt>
            <dd>{data.supplier_name ?? "—"}</dd>
            {data.account_code === "6050" && (
              <>
                <dt>{lt(language, "er_unit")}</dt>
                <dd>{data.unit_number ?? "—"}</dd>
              </>
            )}
            <dt>{lt(language, "er_from")}</dt>
            <dd>{paidFromText(language, data)}</dd>
            <dt>{lt(language, "er_need")}</dt>
            <dd>{need}</dd>
          </dl>
          {/* Accountant AI (DL-281): the bill, its photo and what the AI read. */}
          {data.kind === "URGENT_REPORT" && (
            <BillView
              api={api.bill}
              language={language}
              propertyId={propertyId}
              record={{
                supplier: data.supplier_name,
                totalMinor:
                  data.original_currency === "KHR"
                    ? data.original_amount_minor
                    : data.amount_cents,
                currency: data.original_currency,
                date: data.spent_on,
                accountCode: data.account_code,
                unitNumber: data.unit_number,
                billNumber: null,
              }}
              title={lt(language, "bl_view_t")}
              which={{ request_id: data.id }}
              who={data.requested_by_name ?? lt(language, "by_unknown")}
            />
          )}
          {data.expenses.map((expense) =>
            expense.id === null ? null : (
              <BillView
                api={api.bill}
                key={expense.id}
                language={language}
                propertyId={propertyId}
                record={{
                  supplier: data.supplier_name,
                  totalMinor: expense.amount_cents,
                  currency: "USD",
                  date: expense.expense_date,
                  accountCode: data.account_code,
                  unitNumber: data.unit_number,
                  billNumber: expense.bill_number,
                }}
                title={lt(language, "bl_view_brought", expense.expense_number)}
                which={{ expense_id: expense.id }}
                who={expense.by_name ?? lt(language, "by_unknown")}
              />
            ),
          )}
          {waitNote !== null && (
            <p className="ui-muted">
              <Icon name="clock" small /> {waitNote}
            </p>
          )}
          {actions.length === 0 &&
            data.status !== "DONE" &&
            data.status !== "VOID" &&
            !rights.pay && (
              <p className="ui-muted">
                <Icon name="info" small /> {lt(language, "er_cant")}
              </p>
            )}
        </section>
        <section aria-labelledby="er-steps" className="ui-card">
          <h2 id="er-steps">{lt(language, "er_steps")}</h2>
          <ol className="ui-timeline">
            {data.steps
              .filter(
                (step) => step.step !== "PAID_OUT" && step.step !== "BILL_BACK",
              )
              .map((step) => (
                <li key={`${step.step}-${step.at}`}>
                  <div>
                    <b>{stepText(language, data, step)}</b>
                    <small className="ui-num">{momentText(step.at)}</small>
                    {step.step === "SUBMITTED" &&
                      data.is_late &&
                      data.spent_on !== null && (
                        <small>
                          <Chip icon="alert" tone="err">
                            {lt(language, "er_late")}
                          </Chip>
                          {due !== null &&
                            ` ${lt(language, "er_late_n", dayText(due), orDash(days))}`}
                        </small>
                      )}
                    {step.step === "APPROVED" &&
                      data.own_spending_note !== null && (
                        <small>{lt(language, "er_own_n")}</small>
                      )}
                  </div>
                </li>
              ))}
            {advance !== null && (
              <li>
                <div>
                  <b>
                    {lt(
                      language,
                      "er_s_adv",
                      money(advance.amount_cents),
                      advance.by_name ?? lt(language, "by_unknown"),
                      fromName(advance.from_code),
                    )}
                  </b>
                  <small className="ui-num">{dayText(advance.paid_on)}</small>
                  {entryLink(advance.entry_number)}
                </div>
              </li>
            )}
            {data.expenses.map((expense) => {
              const change =
                advance === null
                  ? 0
                  : advance.amount_cents - expense.amount_cents;
              return (
                <li key={expense.expense_number}>
                  <div>
                    <b>
                      {lt(
                        language,
                        "er_s_bill",
                        money(expense.amount_cents),
                        expense.by_name ?? lt(language, "by_unknown"),
                      )}
                    </b>
                    <small className="ui-num">
                      {dayText(expense.expense_date)} · {expense.expense_number}
                    </small>
                    {change > 0 && (
                      <small>
                        {lt(language, "er_s_change", money(change))}
                      </small>
                    )}
                    {change < 0 && data.paid_how === "ADVANCE" && (
                      <small>
                        {lt(language, "er_s_extra", money(-change))}
                      </small>
                    )}
                    {entryLink(expense.entry_number)}
                  </div>
                </li>
              );
            })}
            {data.paybacks.map((payback) => (
              <li key={`${payback.paid_on}-${payback.entry_number ?? ""}`}>
                <div>
                  <b>
                    {lt(
                      language,
                      "er_s_back",
                      money(payback.amount_cents),
                      data.requested_by_name ?? lt(language, "by_unknown"),
                      payback.by_name ?? lt(language, "by_unknown"),
                    )}
                  </b>
                  <small className="ui-num">{dayText(payback.paid_on)}</small>
                  {entryLink(payback.entry_number)}
                </div>
              </li>
            ))}
          </ol>
          {data.status === "PAID_OUT" && (
            <p className="ui-muted">
              <Icon name="clock" small />{" "}
              {lt(language, "er_give_n", orDash(days))}
            </p>
          )}
        </section>
      </section>
    </>
  );
}
