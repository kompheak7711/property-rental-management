import { FormEvent, useCallback, useState } from "react";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { PageHead } from "../shell/pageHead";
import { Chip, Dialog } from "../shell/ui";
import { type Language } from "../signInText";
import { ExpenseDialog } from "./ExpenseDialog";
import { money, useRead, Waiting } from "./LedgerPage";
import { Done, Failure, useBusy } from "./parts";
import {
  type ExpenseRow,
  type SpendingApi,
  type SpendingForm,
} from "./spendingClient";
import { EntryLines, named, ReasonField, type Rights } from "./spendingParts";
import { lt } from "./text";

/* ---------- Expenses ---------- */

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
  const list = useRead<ExpenseRow[]>(active, readList);
  const form = useRead<SpendingForm>(active, readForm);
  const [open, setOpen] = useState(false);
  const [voiding, setVoiding] = useState<ExpenseRow | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const formData = form.data;
  const rows = list.data;
  return (
    <>
      <Done text={done} />
      {/* Owner 16/11/2026: the button sits under the tab row like the other Ledger tabs. */}
      <PageHead active={active}>
        <div>
          <h2 id="ex-title">{lt(language, "x_title")}</h2>
          <p>{lt(language, "x_sub")}</p>
        </div>
        {rights.pay && (
          <span className="ui-actions">
            <button
              className="ui-btn primary"
              disabled={formData === null}
              onClick={() => {
                setDone(null);
                setOpen(true);
              }}
              aria-label={lt(language, "x_new")}
              title={lt(language, "x_new")}
              type="button"
            >
              <Icon name="plus" small />
              {lt(language, "b_expense")}
            </button>
          </span>
        )}
      </PageHead>
      <section aria-labelledby="ex-title" className="ui-card pad0">
        {rows === null ? (
          <div className="pad">
            <Waiting
              failed={list.failed}
              language={language}
              onRetry={list.reload}
            />
          </div>
        ) : rows.length === 0 ? (
          <p className="ui-empty pad">{lt(language, "x_none")}</p>
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{lt(language, "no")}</th>
                  <th scope="col">{lt(language, "date")}</th>
                  <th scope="col">{lt(language, "x_sup")}</th>
                  <th scope="col">{lt(language, "x_for")}</th>
                  <th className="r" scope="col">
                    {lt(language, "amount")}
                  </th>
                  <th scope="col">{lt(language, "x_from")}</th>
                  <th scope="col">{lt(language, "col_status")}</th>
                  {rights.pay && <th scope="col">{lt(language, "x39_act")}</th>}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 80).map((row) => (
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
                    </td>
                    <td className="ui-num">{dayText(row.expense_date)}</td>
                    <td>{row.supplier_name ?? "—"}</td>
                    <td>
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
                    <td>
                      {row.paid_from_code === null
                        ? lt(language, "x_later")
                        : named(
                            language,
                            row.paid_from_code,
                            row.paid_from_name,
                            row.paid_from_name_km,
                          )}
                    </td>
                    <td>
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
                    {rights.pay && (
                      <td>
                        {row.status === "POSTED" &&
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
        <p className="ui-muted pad">
          <Icon name="info" small />{" "}
          {lt(language, "gl_x_limit", money(formData?.expense_limit_cents))}
        </p>
      </section>
      {voiding !== null && (
        <VoidExpenseDialog
          api={api}
          expense={voiding}
          language={language}
          onClose={() => {
            setVoiding(null);
          }}
          onDone={(text) => {
            setVoiding(null);
            setDone(text);
            list.reload();
          }}
          propertyId={propertyId}
        />
      )}
      {open && formData !== null && (
        <ExpenseDialog
          api={api}
          form={formData}
          language={language}
          onClose={() => {
            setOpen(false);
          }}
          onSaved={(text) => {
            setOpen(false);
            setDone(text);
            list.reload();
            form.reload();
          }}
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
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const work = useBusy(language);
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
      await api.voidExpense(propertyId, expense.id, why);
      const row = (await api.expenses(propertyId)).find(
        (item) => item.id === expense.id,
      );
      return lt(
        language,
        "x39_void_done",
        expense.expense_number,
        row?.void_entry_number ?? "",
      );
    }, onDone);
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={lt(language, "x39_void")}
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
