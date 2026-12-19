import { FormEvent, useCallback, useRef, useState } from "react";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { PageHeader } from "../shell/layouts";
import { Chip, Dialog } from "../shell/ui";
import { type Language } from "../signInText";
import { ExpenseDialog } from "./ExpenseDialog";
import { money, useRead, Waiting } from "./LedgerPage";
import { Done, Failure, FieldError, useSave } from "./parts";
import {
  type ExpenseHold,
  type ExpenseRow,
  type SpendingApi,
  type SpendingForm,
} from "./spendingClient";
import {
  afterSave,
  EntryLines,
  named,
  orDash,
  ReasonField,
  type Rights,
  savedText,
} from "./spendingParts";
import { lt } from "./text";

/* ---------- Expenses ---------- */

/** The list opens with this many expenses, and each press of Show more adds as many. */
const ROWS_STEP = 80;
/**
 * The most expenses the server sends, newest first (LIMIT 500 in
 * backend/src/property_rental/ledger_money_api.py). It does not say whether there are more, so a
 * list this long is never shown as the total.
 */
const SERVER_LIMIT = 500;

export function ExpensesTab({
  language,
  propertyId,
  active,
  rights,
  api,
}: {
  language: Language;
  propertyId: string;
  active: boolean;
  rights: Rights;
  api: SpendingApi;
}) {
  const readList = useCallback(
    () => api.expenses(propertyId),
    [api, propertyId],
  );
  const readForm = useCallback(() => api.form(propertyId), [api, propertyId]);
  const readHolds = useCallback(
    () => api.expenseHolds(propertyId),
    [api, propertyId],
  );
  const list = useRead<ExpenseRow[]>(active, readList);
  const form = useRead<SpendingForm>(active, readForm);
  // DL-373: big expenses that wait for the Owner, and the refused ones, above the posted ones.
  const holdList = useRead<ExpenseHold[]>(active, readHolds);
  const holds = (holdList.data ?? []).filter(
    (hold) => hold.status !== "APPROVED",
  );
  const [deciding, setDeciding] = useState<ExpenseHold | null>(null);
  const acts = rights.pay || rights.overLimit;
  // Record a bill keeps the form it was opened with, so a read that fails never takes the dialog
  // away (DL-395).
  const [open, setOpen] = useState<SpendingForm | null>(null);
  const [voiding, setVoiding] = useState<ExpenseRow | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [shown, setShown] = useState(ROWS_STEP);
  const formData = form.data;
  const rows = list.data;
  const region = useRef<HTMLElement>(null);
  const shutDialog = () => {
    // Dialog gives the focus back to the button that opened it. When that button is gone or off,
    // the region keeps the focus (UX-42).
    region.current?.focus({ preventScroll: true });
    setOpen(null);
    setVoiding(null);
    setDeciding(null);
  };
  const closeDialog = (notKnown: boolean) => {
    shutDialog();
    if (!notKnown) return;
    // The expense may be saved, so the old rows go until the lists are read (DL-395).
    list.startOver();
    holdList.startOver();
    form.reload();
  };
  return (
    <>
      <PageHeader
        actions={
          rights.pay && (
            <button
              className="ui-btn primary"
              disabled={formData === null}
              onClick={() => {
                setDone(null);
                setOpen(formData);
              }}
              aria-label={lt(language, "x_new")}
              title={lt(language, "x_new")}
              type="button"
            >
              <Icon name="plus" small />
              {lt(language, "b_expense")}
            </button>
          )
        }
        summary={lt(language, "hd_expenses")}
      />
      <Done text={done} />
      {rows !== null && formData === null && (
        <Waiting
          failed={form.failed}
          failedText="form_failed"
          language={language}
          onRetry={form.reload}
        />
      )}
      <section
        aria-label={lt(language, "x_title")}
        className="ui-card pad0"
        ref={region}
        tabIndex={-1}
      >
        {rows !== null && holdList.data === null && (
          <div className="ui-chead pad">
            <Waiting
              failed={holdList.failed}
              failedText="holds_failed"
              language={language}
              onRetry={holdList.reload}
            />
          </div>
        )}
        {rows === null ? (
          <div className="pad">
            <Waiting
              failed={list.failed}
              language={language}
              onRetry={() => {
                list.reload();
                if (form.failed) form.reload();
                if (holdList.failed) holdList.reload();
              }}
            />
          </div>
        ) : rows.length === 0 && holds.length === 0 ? (
          holdList.data !== null && (
            <p className="ui-empty pad">{lt(language, "x_none")}</p>
          )
        ) : (
          <div className="ui-tablewrap">
            {/* T37 (UX-47): the table fits its box at 1440 px. The date is under the number,
                as on Supplier bills, and the long text cells wrap. */}
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{lt(language, "no")}</th>
                  <th scope="col">{lt(language, "x_sup")}</th>
                  <th scope="col">{lt(language, "x_for")}</th>
                  <th className="r" scope="col">
                    {lt(language, "amount")}
                  </th>
                  <th scope="col">{lt(language, "x_from")}</th>
                  <th scope="col">{lt(language, "col_status")}</th>
                  {acts && <th scope="col">{lt(language, "x39_act")}</th>}
                </tr>
              </thead>
              <tbody>
                {holds.map((hold) => (
                  <HoldRow
                    acts={acts}
                    hold={hold}
                    key={hold.id}
                    language={language}
                    onDecide={
                      rights.overLimit && hold.status === "WAITING"
                        ? () => {
                            setDone(null);
                            setDeciding(hold);
                          }
                        : null
                    }
                  />
                ))}
                {rows.slice(0, shown).map((row) => (
                  <tr key={row.id}>
                    <td>
                      {row.entry_number === null ? (
                        <span className="ui-num">{row.expense_number}</span>
                      ) : (
                        <a
                          className="ui-num"
                          href={hashForPage("journal", row.entry_number)}
                        >
                          {row.expense_number}
                        </a>
                      )}
                      <span className="ui-sub2 ui-num">
                        {dayText(row.expense_date)}
                      </span>
                    </td>
                    <td className="wrap">{row.supplier_name ?? "—"}</td>
                    <td className="wrap">
                      {named(
                        language,
                        row.account_code,
                        row.account_name,
                        row.account_name_km,
                      )}
                      {row.unit_number !== null && (
                        <span className="ui-sub2">
                          <b>{lt(language, "er_unit")}</b> {row.unit_number}
                        </span>
                      )}
                      <span className="ui-sub2">
                        {row.bill_number ?? row.description}
                      </span>
                      {row.owner_note !== null && (
                        <span className="ui-sub2">
                          {lt(language, "hx_own_note", row.owner_note)}
                        </span>
                      )}
                      {row.request_number !== null && (
                        <span className="ui-sub2">
                          {lt(language, "er_from_req")}{" "}
                          <a
                            className="ui-num"
                            href={hashForPage("exreqs", row.request_number)}
                          >
                            {row.request_number}
                          </a>
                        </span>
                      )}
                    </td>
                    <td className="r ui-num">{money(row.amount_cents)}</td>
                    <td className="wrap">
                      {row.paid_from_code === null
                        ? lt(language, "x_later")
                        : named(
                            language,
                            row.paid_from_code,
                            row.paid_from_name,
                            row.paid_from_name_km,
                          )}
                    </td>
                    <td className="wrap">
                      {row.status === "VOID" ? (
                        <>
                          <Chip tone="neutral">
                            {lt(language, "x_st_VOID")}
                          </Chip>
                          {row.void_reason !== null && (
                            <span className="ui-sub2">
                              {lt(
                                language,
                                "x39_void_s",
                                row.voided_by_name ?? "",
                                momentText(row.voided_at),
                                row.void_reason,
                              )}
                            </span>
                          )}
                        </>
                      ) : (
                        <Chip icon="check" tone="ok">
                          {lt(language, "x_st_POSTED")}
                        </Chip>
                      )}
                    </td>
                    {acts && (
                      <td
                        className={
                          rights.pay &&
                          row.status === "POSTED" &&
                          row.entry_number !== null &&
                          row.bill_has_payments
                            ? "wrap"
                            : undefined
                        }
                      >
                        {rights.pay &&
                          row.status === "POSTED" &&
                          row.entry_number !== null &&
                          (row.bill_has_payments ? (
                            <span className="ui-muted">
                              {lt(
                                language,
                                "x39_paid_first",
                                row.supplier_bill_number ?? "",
                              )}
                            </span>
                          ) : (
                            <button
                              className="ui-btn danger"
                              onClick={() => {
                                setDone(null);
                                setVoiding(row);
                              }}
                              type="button"
                            >
                              <Icon name="x" small />
                              {lt(language, "x39_void")}
                            </button>
                          ))}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows !== null && rows.length > ROWS_STEP && (
          <div className="ui-tfoot ui-tfoot-row">
            <span role="status">
              {lt(
                language,
                rows.length >= SERVER_LIMIT ? "x_newest" : "x_showing",
                String(Math.min(shown, rows.length)),
                String(rows.length),
              )}
            </span>
            {shown < rows.length && (
              <button
                className="ui-btn"
                onClick={() => {
                  setShown(shown + ROWS_STEP);
                }}
                type="button"
              >
                {lt(language, "x_more")}
              </button>
            )}
          </div>
        )}
        <p className="ui-muted pad">
          <Icon name="info" small />{" "}
          {lt(
            language,
            "gl_x_limit",
            orDash(formData?.expense_limit_cents, money),
          )}
        </p>
      </section>
      {deciding !== null && (
        <HoldDialog
          api={api}
          hold={deciding}
          language={language}
          onClose={closeDialog}
          onDone={(text) => {
            shutDialog();
            setDone(text);
            list.reload();
            holdList.reload();
          }}
          propertyId={propertyId}
        />
      )}
      {voiding !== null && (
        <VoidExpenseDialog
          api={api}
          expense={voiding}
          language={language}
          onClose={closeDialog}
          onDone={(text) => {
            shutDialog();
            setDone(text);
            list.reload();
          }}
          propertyId={propertyId}
        />
      )}
      {open !== null && (
        <ExpenseDialog
          api={api}
          form={open}
          language={language}
          onClose={closeDialog}
          onSaved={(text) => {
            shutDialog();
            setDone(text);
            list.reload();
            holdList.reload();
            form.reload();
          }}
          overLimit={rights.overLimit}
          pay="now"
          propertyId={propertyId}
        />
      )}
    </>
  );
}

/** Void an Expense (mock-up v77): a reversing entry today; the row stays as Void. */
function VoidExpenseDialog({
  language,
  propertyId,
  expense,
  api,
  onClose,
  onDone,
}: {
  language: Language;
  propertyId: string;
  expense: ExpenseRow;
  api: SpendingApi;
  onClose: (notKnown: boolean) => void;
  onDone: (text: string) => void;
}) {
  const work = useSave(language);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const from = expense.paid_from_code ?? "2010";
  const fromText =
    expense.paid_from_code === null
      ? lt(language, "x_later")
      : named(
          language,
          expense.paid_from_code,
          expense.paid_from_name,
          expense.paid_from_name_km,
        );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const why = reason.trim();
    if (why === "") {
      setError(lt(language, "br_e_reason"));
      return;
    }
    setError(null);
    work.run(async () => {
      await api.voidExpense(propertyId, expense.id, why, work.key);
      const rows = await afterSave(() => api.expenses(propertyId));
      const row = rows?.find((item) => item.id === expense.id);
      return savedText(
        language,
        rows,
        "x39_void_done",
        expense.expense_number,
        row?.void_entry_number,
      );
    }, onDone);
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      danger
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={lt(language, "x39_void")}
      submitOff={work.sendOff}
      title={lt(language, "x39_void_t", expense.expense_number)}
    >
      <p>
        {lt(
          language,
          "x39_void_b",
          expense.supplier_name ?? "—",
          money(expense.amount_cents),
          fromText,
        )}
      </p>
      <ReasonField
        error={error}
        language={language}
        onChange={setReason}
        value={reason}
      />
      <EntryLines
        language={language}
        lines={[
          { code: from, debit: expense.amount_cents, credit: 0 },
          {
            code: expense.account_code,
            debit: 0,
            credit: expense.amount_cents,
          },
        ]}
      />
      {expense.supplier_bill_number !== null && (
        <p>
          <Icon name="info" small />{" "}
          {lt(language, "x39_void_bill", expense.supplier_bill_number)}
        </p>
      )}
      <p className="ui-muted">
        <Icon name="info" small /> {lt(language, "x39_void_n")}
      </p>
      <Failure text={work.failure} />
    </Dialog>
  );
}

/** DL-373: a big expense that waits for the Owner, or was refused, as a row of the list. */
function HoldRow({
  language,
  hold,
  acts,
  onDecide,
}: {
  language: Language;
  hold: ExpenseHold;
  acts: boolean;
  onDecide: (() => void) | null;
}) {
  return (
    <tr>
      <td>
        —<span className="ui-sub2 ui-num">{dayText(hold.expense_date)}</span>
      </td>
      <td className="wrap">{hold.supplier_name ?? "—"}</td>
      <td className="wrap">
        {named(
          language,
          hold.account_code,
          hold.account_name,
          hold.account_name_km,
        )}
        <span className="ui-sub2">{hold.bill_number ?? hold.description}</span>
      </td>
      <td className="r ui-num">{money(hold.amount_cents)}</td>
      <td className="wrap">
        {hold.paid_from_code === null
          ? lt(language, "x_later")
          : named(
              language,
              hold.paid_from_code,
              hold.paid_from_name,
              hold.paid_from_name_km,
            )}
      </td>
      <td className="wrap">
        {hold.status === "WAITING" ? (
          <Chip icon="clock" tone="warn">
            {lt(language, "hx_st_WAITING")}
          </Chip>
        ) : (
          <Chip tone="neutral">{lt(language, "hx_st_REFUSED")}</Chip>
        )}
        <span className="ui-sub2">
          {hold.status === "WAITING"
            ? lt(
                language,
                "hx_typed_s",
                hold.created_by_name ?? lt(language, "by_unknown"),
                momentText(hold.created_at),
              )
            : lt(
                language,
                "hx_refused_s",
                hold.decided_by_name ?? lt(language, "by_unknown"),
                momentText(hold.decided_at),
                hold.decision_note ?? "",
              )}
        </span>
      </td>
      {acts && (
        <td>
          {onDecide !== null && (
            <button className="ui-btn primary" onClick={onDecide} type="button">
              <Icon name="check" small />
              {lt(language, "hx_decide")}
            </button>
          )}
        </td>
      )}
    </tr>
  );
}

/**
 * DL-373 (mock-up of 04/12/2026, fix 1 step A): the Owner approves a waiting big expense, which
 * posts it on its own date as the person who typed it, or refuses it with a reason.
 */
function HoldDialog({
  language,
  propertyId,
  hold,
  api,
  onClose,
  onDone,
}: {
  language: Language;
  propertyId: string;
  hold: ExpenseHold;
  api: SpendingApi;
  onClose: (notKnown: boolean) => void;
  onDone: (text: string) => void;
}) {
  const work = useSave(language);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const note = reason.trim() === "" ? null : reason.trim();

  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    work.run(async () => {
      const made = await api.decideExpenseHold(
        propertyId,
        hold.id,
        true,
        note,
        work.key,
      );
      const rows = await afterSave(() => api.expenses(propertyId));
      const row = rows?.find((item) => item.id === made);
      return savedText(
        language,
        rows,
        "hx_approved",
        row?.expense_number,
        row?.entry_number,
      );
    }, onDone);
  }

  function refuse() {
    if (note === null) {
      setError(lt(language, "hx_refuse_e"));
      return;
    }
    setError(null);
    work.run(async () => {
      await api.decideExpenseHold(propertyId, hold.id, false, note, work.key);
      return lt(language, "hx_refused");
    }, onDone);
  }

  return (
    <Dialog
      actions={
        <button
          className="ui-btn danger"
          disabled={work.busy || work.sendOff}
          onClick={refuse}
          type="button"
        >
          <Icon name="x" small />
          {lt(language, "hx_refuse")}
        </button>
      }
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={approve}
      submitLabel={lt(language, "hx_approve")}
      submitOff={work.sendOff}
      title={lt(language, "hx_t", money(hold.amount_cents))}
    >
      <dl className="ui-kv">
        <dt>{lt(language, "hx_typed")}</dt>
        <dd>
          {hold.created_by_name ?? lt(language, "by_unknown")},{" "}
          <span className="ui-num">{momentText(hold.created_at)}</span>
        </dd>
        <dt>{lt(language, "date")}</dt>
        <dd className="ui-num">{dayText(hold.expense_date)}</dd>
        <dt>{lt(language, "x_sup")}</dt>
        <dd>{hold.supplier_name ?? "—"}</dd>
        <dt>{lt(language, "x_for")}</dt>
        <dd>
          {named(
            language,
            hold.account_code,
            hold.account_name,
            hold.account_name_km,
          )}
          <span className="ui-sub2">
            {hold.bill_number ?? hold.description}
          </span>
        </dd>
        <dt>{lt(language, "amount")}</dt>
        <dd className="ui-num">{money(hold.amount_cents)}</dd>
        <dt>{lt(language, "x_from")}</dt>
        <dd>
          {hold.paid_from_code === null
            ? lt(language, "x_later")
            : named(
                language,
                hold.paid_from_code,
                hold.paid_from_name,
                hold.paid_from_name_km,
              )}
        </dd>
        <dt>{lt(language, "hx_bill")}</dt>
        <dd>
          {hold.no_bill_reason !== null
            ? lt(language, "hx_no_bill", hold.no_bill_reason)
            : lt(language, "hx_photos", String(hold.photo_ids.length))}
        </dd>
      </dl>
      <div className="ui-field">
        <label htmlFor="hx-reason">{lt(language, "hx_reason")}</label>
        <input
          aria-describedby={error === null ? undefined : "hx-reason-e"}
          autoComplete="off"
          id="hx-reason"
          maxLength={300}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          value={reason}
        />
        <FieldError id="hx-reason-e" text={error} />
      </div>
      <Failure text={work.failure} />
    </Dialog>
  );
}
