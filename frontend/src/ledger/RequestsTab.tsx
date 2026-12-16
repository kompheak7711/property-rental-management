import { Fragment, useCallback, useRef, useState } from "react";
import { dayText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { CardGrid, PageHeader } from "../shell/layouts";
import { CountCard } from "../shell/ui";
import { useHashDetail } from "../shell/useHashPage";
import { type Language } from "../signInText";
import { ActionDialog } from "./ActionDialog";
import { accountName, money, useRead, Waiting } from "./LedgerPage";
import { Done } from "./parts";
import { RequestDetailView } from "./RequestDetailView";
import { RequestDialog } from "./RequestDialog";
import {
  type ExpenseRequest,
  type SpendingApi,
  type SpendingForm,
} from "./spendingClient";
import {
  ACTION_ICON,
  ACTION_TEXT,
  canApprove,
  type ExpenseLimit,
  isLate,
  isOwed,
  MoreChips,
  nextAction,
  orDash,
  overLimit,
  paidFromText,
  type RequestAction,
  requestDay,
  type Rights,
  StatusChip,
} from "./spendingParts";
import { type LedgerTextKey, lt } from "./text";

/* ---------- Expense requests ---------- */

type RequestFilter = "open" | "all" | "wait" | "adv" | "late" | "owed";

function waitingText(
  language: Language,
  request: ExpenseRequest,
  rights: Rights,
  actorId: string | null,
  limit: ExpenseLimit,
): string {
  if (request.status === "WAITING") {
    if (request.requested_by === actorId) return lt(language, "er_n_self");
    if (!rights.overLimit) {
      if (limit === undefined) return "—";
      if (overLimit(request, limit)) return lt(language, "er_n_owner");
    }
    return lt(language, "er_n_wait");
  }
  if (
    request.status === "APPROVED" ||
    request.status === "PAID_OUT" ||
    isOwed(request)
  )
    return lt(language, "er_n_acct");
  return "—";
}

export function RequestsTab({
  language,
  propertyId,
  active,
  rights,
  actorId,
  api,
}: {
  language: Language;
  propertyId: string;
  active: boolean;
  rights: Rights;
  actorId: string | null;
  api: SpendingApi;
}) {
  const detail = useHashDetail("exreqs");
  const readList = useCallback(
    () => api.requests(propertyId),
    [api, propertyId],
  );
  const readForm = useCallback(() => api.form(propertyId), [api, propertyId]);
  const list = useRead<ExpenseRequest[]>(active && detail === null, readList);
  const form = useRead<SpendingForm>(active, readForm);
  const [filter, setFilter] = useState<RequestFilter>("open");
  // An open dialog keeps the form it was opened with, so a read that fails never takes it away
  // (DL-395).
  const [dialog, setDialog] = useState<
    | { kind: "new"; urgent: boolean; form: SpendingForm }
    | { kind: RequestAction; request: ExpenseRequest; form: SpendingForm }
    | null
  >(null);
  const [done, setDone] = useState<string | null>(null);
  // Goes up when the open request must be read again.
  const [round, setRound] = useState(0);
  const region = useRef<HTMLElement>(null);

  const shutDialog = () => {
    // Dialog gives the focus back to the button that opened it. When that button is gone or off,
    // the region keeps the focus (UX-42).
    region.current?.focus({ preventScroll: true });
    setDialog(null);
  };
  /** Opens the record `number`; with none, the page stays where it is. */
  const finished = (text: string, number: string | null) => {
    shutDialog();
    setDone(text);
    if (number !== null) window.location.hash = hashForPage("exreqs", number);
    setRound((now) => now + 1);
    list.reload();
    form.reload();
  };
  const closeDialog = (notKnown: boolean) => {
    shutDialog();
    if (!notKnown) return;
    // The save may have gone through, so the old rows and the old request go until they are read
    // again (DL-395).
    setRound((now) => now + 1);
    list.startOver();
    form.reload();
  };

  const formData = form.data;
  const openNew = (urgent: boolean) => {
    if (formData === null) return;
    setDone(null);
    setDialog({ kind: "new", urgent, form: formData });
  };
  const openAction = (kind: RequestAction, request: ExpenseRequest) => {
    if (formData === null) return;
    setDone(null);
    setDialog({ kind, request, form: formData });
  };
  const formNotice = formData === null && (
    <Waiting
      failed={form.failed}
      failedText="form_failed"
      language={language}
      onRetry={form.reload}
    />
  );
  // The same key with the list, without it and on the page of one request, so an open dialog stays
  // open and is never made new.
  const dialogs = (
    <Fragment key="dialogs">
      {dialog === null ? null : dialog.kind === "new" ? (
        <RequestDialog
          api={api}
          form={dialog.form}
          language={language}
          onClose={closeDialog}
          onSent={finished}
          propertyId={propertyId}
          urgent={dialog.urgent}
        />
      ) : (
        <ActionDialog
          action={dialog.kind}
          api={api}
          form={dialog.form}
          language={language}
          onClose={closeDialog}
          onDone={(text) => {
            finished(text, null);
          }}
          propertyId={propertyId}
          request={dialog.request}
        />
      )}
    </Fragment>
  );

  if (detail !== null) {
    return (
      <>
        <RequestDetailView
          actorId={actorId}
          active={active}
          api={api}
          form={formData}
          formNotice={formNotice}
          key={detail}
          language={language}
          number={detail}
          onAction={openAction}
          propertyId={propertyId}
          region={region}
          rights={rights}
          round={round}
          top={<Done text={done} />}
        />
        {dialogs}
      </>
    );
  }

  const limit: ExpenseLimit = formData?.expense_limit_cents;
  const days = orDash(formData?.report_days);
  const rows = list.data;
  const header = (
    <PageHeader
      actions={
        rights.send && (
          <>
            <button
              className="ui-btn"
              disabled={formData === null || rows === null}
              onClick={() => {
                openNew(true);
              }}
              aria-label={lt(language, "er_new_rep")}
              title={lt(language, "er_new_rep")}
              type="button"
            >
              <Icon name="plus" small />
              {lt(language, "b_report")}
            </button>
            <button
              className="ui-btn primary"
              disabled={formData === null || rows === null}
              onClick={() => {
                openNew(false);
              }}
              aria-label={lt(language, "er_new")}
              title={lt(language, "er_new")}
              type="button"
            >
              <Icon name="plus" small />
              {lt(language, "b_request")}
            </button>
          </>
        )
      }
      summary={lt(language, "hd_exreqs")}
    />
  );
  const abilities: string[] = [];
  if (rights.overLimit) abilities.push(lt(language, "er_can_all"));
  else if (rights.approve)
    abilities.push(lt(language, "er_can_lim", orDash(limit, money)));
  if (rights.pay) abilities.push(lt(language, "er_can_pay"));
  if (abilities.length === 0) abilities.push(lt(language, "er_can_send"));
  const seesAll = rights.approve || rights.overLimit || rights.pay;

  if (rows === null) {
    return (
      <>
        {header}
        <Done text={done} />
        {/* The same key as below: one region stays on the page, so it keeps the focus. */}
        <section
          aria-label={lt(language, "er_t")}
          className="ui-card"
          key="requests"
          ref={region}
          tabIndex={-1}
        >
          <Waiting
            failed={list.failed}
            language={language}
            onRetry={() => {
              list.reload();
              if (form.failed) form.reload();
            }}
          />
        </section>
        {dialogs}
      </>
    );
  }
  const sets: Record<RequestFilter, ExpenseRequest[]> = {
    wait: rows.filter((row) => row.status === "WAITING"),
    adv: rows.filter((row) => row.status === "PAID_OUT"),
    late: rows.filter(isLate),
    owed: rows.filter(isOwed),
    open: rows.filter(
      (row) =>
        row.status === "WAITING" ||
        row.status === "APPROVED" ||
        row.status === "PAID_OUT" ||
        isOwed(row),
    ),
    all: rows,
  };
  const sum = (
    items: ExpenseRequest[],
    value: (row: ExpenseRequest) => number,
  ) => items.reduce((total, row) => total + value(row), 0);
  // Without the limit it is not known which of the others' requests this person may approve.
  const forYouUnread =
    limit === undefined &&
    rights.approve &&
    !rights.overLimit &&
    sets.wait.some((row) => row.requested_by !== actorId);
  const forYou = sets.wait.filter((row) =>
    canApprove(row, rights, actorId, limit),
  ).length;
  const shown = sets[filter];
  const listTitle: Record<RequestFilter, LedgerTextKey> = {
    all: "er_c_all",
    open: "er_list_open",
    wait: "er_c_wait",
    adv: "er_c_adv",
    late: "er_c_late",
    owed: "er_c_owed",
  };
  const choose = (next: RequestFilter) => {
    setFilter(filter === next ? "open" : next);
  };
  return (
    <>
      {header}
      <Done text={done} />
      {formNotice}
      <section
        aria-label={lt(language, "er_t")}
        className="ui-card"
        key="requests"
        ref={region}
        tabIndex={-1}
      >
        <div className="ui-notice info" role="status">
          <Icon name="customers" />
          <p>
            {abilities.join(" ")}
            {!seesAll && (
              <>
                <br />
                {lt(language, "er_own_only")}
              </>
            )}
          </p>
        </div>
      </section>
      <section aria-labelledby="er-open" className="ui-card">
        <div className="ui-chead">
          <h2 id="er-open">{lt(language, "er_open_t")}</h2>
          {filter !== "open" && (
            <button
              className="ui-btn link"
              onClick={() => {
                setFilter("open");
              }}
              type="button"
            >
              {lt(language, "er_c_open")}
            </button>
          )}
        </div>
        <CardGrid>
          <CountCard
            icon="clock"
            label={lt(language, "er_c_wait")}
            note={
              money(sum(sets.wait, (row) => row.amount_cents)) +
              (forYouUnread || forYou > 0
                ? ` · ${lt(language, "er_for_you", forYouUnread ? "—" : String(forYou))}`
                : "")
            }
            onPress={() => {
              choose("wait");
            }}
            pressed={filter === "wait"}
            tone="warn"
            value={sets.wait.length}
          />
          <CountCard
            icon="payments"
            label={lt(language, "er_c_adv")}
            note={lt(language, "er_c_n", String(sets.adv.length))}
            onPress={() => {
              choose("adv");
            }}
            pressed={filter === "adv"}
            tone="info"
            value={sets.adv.length}
            valueText={money(sum(sets.adv, (row) => row.amount_cents))}
          />
          <CountCard
            icon="alert"
            label={lt(language, "er_c_late")}
            note={lt(language, "er_c_late_s", days)}
            onPress={() => {
              choose("late");
            }}
            pressed={filter === "late"}
            tone="err"
            value={sets.late.length}
          />
          <CountCard
            icon="customers"
            label={lt(language, "er_c_owed")}
            onPress={() => {
              choose("owed");
            }}
            pressed={filter === "owed"}
            tone="brand"
            value={sets.owed.length}
            valueText={money(sum(sets.owed, (row) => row.owed_to_staff_cents))}
          />
        </CardGrid>
      </section>
      <section aria-labelledby="er-list" className="ui-card pad0">
        <div className="ui-chead pad">
          <h2 id="er-list">
            {lt(language, listTitle[filter])}{" "}
            <span className="ui-count ui-num">{shown.length}</span>
          </h2>
          {filter !== "all" && (
            <button
              className="ui-btn link"
              onClick={() => {
                setFilter("all");
              }}
              type="button"
            >
              {lt(language, "er_c_all")}
            </button>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="ui-empty pad">{lt(language, "er_none")}</p>
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{lt(language, "er_no")}</th>
                  <th scope="col">{lt(language, "er_for")}</th>
                  <th className="r" scope="col">
                    {lt(language, "er_amt")}
                  </th>
                  <th scope="col">{lt(language, "er_from")}</th>
                  <th scope="col">{lt(language, "col_status")}</th>
                  <th scope="col">{lt(language, "er_next")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const action = nextAction(row, rights, actorId, limit);
                  return (
                    <tr key={row.id}>
                      <td>
                        <a
                          className="ui-num"
                          href={hashForPage("exreqs", row.request_number)}
                        >
                          {row.request_number}
                        </a>
                        <span className="ui-sub2 ui-num">
                          {dayText(requestDay(row))}
                        </span>
                        <span className="ui-sub2">
                          {row.requested_by_name ?? lt(language, "by_unknown")}
                        </span>
                      </td>
                      <td>
                        {accountName(language, {
                          name_en: row.account_name,
                          name_km: row.account_name_km,
                        })}
                        {row.unit_number !== null && (
                          <span className="ui-sub2">
                            <b>{lt(language, "er_unit")}</b> {row.unit_number}
                          </span>
                        )}
                        <span className="ui-sub2">{row.description}</span>
                      </td>
                      <td className="r ui-num">
                        {money(row.amount_cents)}
                        {row.original_currency === "KHR" &&
                          row.original_amount_minor !== null && (
                            <span className="ui-sub2">
                              {row.original_amount_minor.toLocaleString(
                                "en-US",
                              )}{" "}
                              ៛
                            </span>
                          )}
                      </td>
                      <td>{paidFromText(language, row)}</td>
                      <td>
                        <StatusChip language={language} request={row} />
                        <MoreChips language={language} request={row} />
                      </td>
                      <td>
                        {action === null ? (
                          <span className="ui-muted">
                            {waitingText(language, row, rights, actorId, limit)}
                          </span>
                        ) : (
                          <button
                            className="ui-btn primary"
                            disabled={formData === null}
                            onClick={() => {
                              openAction(action, row);
                            }}
                            type="button"
                          >
                            <Icon name={ACTION_ICON[action]} small />
                            {lt(language, ACTION_TEXT[action])}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="ui-muted pad">
          <Icon name="info" small />{" "}
          {lt(language, "gl_x_limit", orDash(limit, money))}{" "}
          {lt(language, "er_due_n", days)}
        </p>
      </section>
      {dialogs}
    </>
  );
}
