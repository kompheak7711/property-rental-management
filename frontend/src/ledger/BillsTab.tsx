import { FormEvent, Fragment, useCallback, useRef, useState } from "react";
import { centsFromText } from "../products/productsClient";
import { DateInput } from "../shell/DateInput";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { CardGrid, PageHeader } from "../shell/layouts";
import { Chip, CountCard, Dialog } from "../shell/ui";
import { type Language } from "../signInText";
import { ExpenseDialog } from "./ExpenseDialog";
import { accountName, money, useRead, Waiting } from "./LedgerPage";
import { AmountField, Done, Failure, pick, useSave } from "./parts";
import {
  type BillPayment,
  type ExpenseHold,
  type SpendingApi,
  type SpendingForm,
  type SupplierBill,
} from "./spendingClient";
import {
  afterSave,
  daysBetween,
  EntryLines,
  MoneyFrom,
  named,
  ReasonField,
  type Rights,
  savedText,
} from "./spendingParts";
import { type LedgerTextKey, lt } from "./text";

/** Reverse a bill payment (mock-up v77): DR the paid-from account, CR 2010. */
function ReversePaymentDialog({
  language,
  propertyId,
  bill,
  payment,
  api,
  onClose,
  onDone,
}: {
  language: Language;
  propertyId: string;
  bill: SupplierBill;
  payment: BillPayment;
  api: SpendingApi;
  onClose: (notKnown: boolean) => void;
  onDone: (text: string) => void;
}) {
  const work = useSave(language);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const why = reason.trim();
    if (why === "") {
      setError(lt(language, "br_e_reason"));
      return;
    }
    setError(null);
    work.run(async () => {
      await api.reverseBillPayment(propertyId, payment.id, why, work.key);
      const bills = await afterSave(() => api.bills(propertyId));
      const again = bills
        ?.find((item) => item.id === bill.id)
        ?.payments.find((item) => item.id === payment.id);
      return savedText(
        language,
        bills,
        "sb39_rev_done",
        bill.bill_number,
        again?.reversal_entry_number,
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
      submitLabel={lt(language, "sb39_rev")}
      submitOff={work.sendOff}
      title={lt(language, "sb39_rev_t", bill.bill_number)}
    >
      <p>
        {lt(
          language,
          "sb39_rev_b",
          money(payment.amount_cents),
          dayText(payment.paid_on),
          named(
            language,
            payment.paid_from_code,
            payment.paid_from_name,
            payment.paid_from_name_km,
          ),
          bill.supplier_name,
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
          {
            code: payment.paid_from_code,
            debit: payment.amount_cents,
            credit: 0,
          },
          { code: "2010", debit: 0, credit: payment.amount_cents },
        ]}
      />
      <p className="ui-muted">
        <Icon name="info" small /> {lt(language, "sb39_rev_n")}
      </p>
      <Failure text={work.failure} />
    </Dialog>
  );
}

/* ---------- Supplier bills ---------- */

type BillFilter = "open" | "late" | "paid";

/**
 * DL-373: a bill to pay later that waits for the Owner, with the seven cells of a bill. It has no
 * bill number and no balance yet, and it is paid only after the Owner approves it on Expenses.
 */
function WaitingBillRow({
  language,
  hold,
}: {
  language: Language;
  hold: ExpenseHold;
}) {
  return (
    <tr>
      <td>
        —<span className="ui-sub2 ui-num">{dayText(hold.expense_date)}</span>
      </td>
      <td className="wrap">
        {hold.supplier_name ?? "—"}
        <span className="ui-sub2">
          {accountName(language, {
            name_en: hold.account_name,
            name_km: hold.account_name_km,
          })}
        </span>
        {hold.bill_number !== null && (
          <span className="ui-sub2">{hold.bill_number}</span>
        )}
        <span className="ui-sub2">
          {lt(
            language,
            "hx_typed_s",
            hold.created_by_name ?? lt(language, "by_unknown"),
            momentText(hold.created_at),
          )}
        </span>
      </td>
      <td className="ui-num">
        {hold.due_date === null ? "—" : dayText(hold.due_date)}
      </td>
      <td className="r ui-num">{money(hold.amount_cents)}</td>
      <td className="r ui-num">—</td>
      <td>
        <Chip icon="clock" tone="warn">
          {lt(language, "hx_st_WAITING")}
        </Chip>
      </td>
      <td />
    </tr>
  );
}

export function BillsTab({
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
  const readList = useCallback(() => api.bills(propertyId), [api, propertyId]);
  const readForm = useCallback(() => api.form(propertyId), [api, propertyId]);
  const list = useRead<SupplierBill[]>(active, readList);
  const form = useRead<SpendingForm>(active, readForm);
  const readHolds = useCallback(
    () => api.expenseHolds(propertyId),
    [api, propertyId],
  );
  // DL-373: a big bill waits for the Owner and is no supplier bill yet, so the list of bills cannot
  // show it. One that was paid at once, or refused, stays on Expenses only.
  const holdList = useRead<ExpenseHold[]>(active, readHolds);
  const holdsRead = holdList.data !== null;
  const waiting = (holdList.data ?? []).filter(
    (hold) => hold.status === "WAITING" && hold.paid_from_code === null,
  );
  const [filter, setFilter] = useState<BillFilter>("open");
  // An open dialog keeps the form it was opened with, so a read that fails never takes it away
  // (DL-395).
  const [adding, setAdding] = useState<SpendingForm | null>(null);
  const [paying, setPaying] = useState<{
    bill: SupplierBill;
    form: SpendingForm;
  } | null>(null);
  const [reversing, setReversing] = useState<{
    bill: SupplierBill;
    payment: BillPayment;
  } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const region = useRef<HTMLElement>(null);
  const formData = form.data;
  const rows = list.data;
  // "Today" comes with the form. While it is not read, no bill is known to be late or not.
  const lateDays = (bill: SupplierBill) =>
    formData === null ? null : daysBetween(bill.due_date, formData.today);
  const header = (
    <PageHeader
      actions={
        rights.pay && (
          <button
            className="ui-btn primary"
            // Off until the page knows what waits, so a waiting bill is not sent again.
            disabled={formData === null || rows === null || !holdsRead}
            onClick={() => {
              setDone(null);
              setAdding(formData);
            }}
            aria-label={lt(language, "sb_new")}
            title={lt(language, "sb_new")}
            type="button"
          >
            <Icon name="plus" small />
            {lt(language, "b_bill")}
          </button>
        )
      }
      summary={lt(language, "hd_bills")}
    />
  );
  const shutDialog = () => {
    // Dialog gives the focus back to the button that opened it. When that button is gone or off,
    // the region keeps the focus (UX-42).
    region.current?.focus({ preventScroll: true });
    setAdding(null);
    setPaying(null);
    setReversing(null);
  };
  const reloadAll = (text: string) => {
    shutDialog();
    setDone(text);
    list.reload();
    // What was saved may wait for the Owner, so the page does not know what waits until it is read.
    holdList.startOver();
    form.reload();
  };
  const closeDialog = (notKnown: boolean) => {
    shutDialog();
    if (!notKnown) return;
    // The bill may be saved, waiting or paid, so the old rows go until the lists are read (DL-395).
    list.startOver();
    holdList.startOver();
    form.reload();
  };
  // The same key with and without the list, so a dialog stays open when the list goes.
  const dialogs = (
    <Fragment key="dialogs">
      {adding !== null && (
        <ExpenseDialog
          api={api}
          form={adding}
          language={language}
          onClose={closeDialog}
          onSaved={reloadAll}
          overLimit={rights.overLimit}
          pay="later"
          propertyId={propertyId}
        />
      )}
      {reversing !== null && (
        <ReversePaymentDialog
          api={api}
          bill={reversing.bill}
          language={language}
          onClose={closeDialog}
          onDone={reloadAll}
          payment={reversing.payment}
          propertyId={propertyId}
        />
      )}
      {paying !== null && (
        <PayBillDialog
          api={api}
          bill={paying.bill}
          form={paying.form}
          language={language}
          onClose={closeDialog}
          onPaid={reloadAll}
          propertyId={propertyId}
        />
      )}
    </Fragment>
  );
  if (rows === null) {
    return (
      <>
        {header}
        <Done text={done} />
        {/* The same key as below: one region stays on the page, so it keeps the focus. */}
        <section
          aria-label={lt(language, "sb_t")}
          className="ui-card"
          key="bills"
          ref={region}
          tabIndex={-1}
        >
          <Waiting
            failed={list.failed}
            language={language}
            onRetry={() => {
              list.reload();
              if (form.failed) form.reload();
              if (holdList.failed) holdList.reload();
            }}
          />
        </section>
        {dialogs}
      </>
    );
  }
  const live = rows.filter((bill) => bill.status !== "VOID");
  const sets: Record<BillFilter, SupplierBill[]> = {
    open: live.filter((bill) => bill.still_to_pay_cents > 0),
    late: live.filter(
      (bill) => bill.still_to_pay_cents > 0 && (lateDays(bill) ?? 0) > 0,
    ),
    paid: live.filter((bill) => bill.still_to_pay_cents <= 0),
  };
  const left = (items: SupplierBill[]) =>
    items.reduce((total, bill) => total + bill.still_to_pay_cents, 0);
  const lateUnread = filter === "late" && formData === null;
  const shown = sets[filter]
    .slice()
    .sort((a, b) =>
      filter === "paid"
        ? b.bill_date.localeCompare(a.bill_date)
        : a.due_date.localeCompare(b.due_date),
    );
  // A waiting bill is neither late nor paid, so its row is only under Still to pay. The cards and
  // the count of the list never hold it: it is not in the books.
  const waitingRows = filter === "open" ? waiting : [];
  const noRows = shown.length === 0 && waitingRows.length === 0;
  const listTitle: Record<BillFilter, LedgerTextKey> = {
    open: "sb_l_open",
    late: "sb_l_late",
    paid: "sb_l_paid",
  };
  return (
    <>
      {header}
      <Done text={done} />
      {formData === null && (
        <Waiting
          failed={form.failed}
          failedText="form_failed"
          language={language}
          onRetry={form.reload}
        />
      )}
      <section
        aria-label={lt(language, "sb_t")}
        className="ui-card"
        key="bills"
        ref={region}
        tabIndex={-1}
      >
        <CardGrid>
          <CountCard
            icon="invoice"
            label={lt(language, "sb_c_open")}
            note={lt(language, "sb_c_n", String(sets.open.length))}
            onPress={() => {
              setFilter("open");
            }}
            pressed={filter === "open"}
            tone="warn"
            value={sets.open.length}
            valueText={money(left(sets.open))}
          />
          <CountCard
            icon="alert"
            label={lt(language, "sb_c_late")}
            note={
              formData === null
                ? undefined
                : lt(language, "sb_c_n", String(sets.late.length))
            }
            onPress={() => {
              setFilter(filter === "late" ? "open" : "late");
            }}
            pressed={filter === "late"}
            tone="err"
            value={sets.late.length}
            valueText={formData === null ? "—" : money(left(sets.late))}
          />
          <CountCard
            icon="check"
            label={lt(language, "sb_c_paid")}
            onPress={() => {
              setFilter(filter === "paid" ? "open" : "paid");
            }}
            pressed={filter === "paid"}
            tone="ok"
            value={sets.paid.length}
          />
        </CardGrid>
      </section>
      <section aria-labelledby="sb-list" className="ui-card pad0">
        <h2 className="pad" id="sb-list">
          {lt(language, listTitle[filter])}{" "}
          <span className="ui-count ui-num">
            {lateUnread ? "—" : shown.length}
          </span>
        </h2>
        {!holdsRead && (
          <div className="ui-chead pad">
            <Waiting
              failed={holdList.failed}
              failedText="holds_failed"
              language={language}
              onRetry={holdList.reload}
            />
          </div>
        )}
        {filter !== "open" && waiting.length > 0 && (
          <p className="pad">
            <Chip icon="clock" tone="warn">
              {lt(language, "hx_st_WAITING")}
            </Chip>{" "}
            <span className="ui-count ui-num">{waiting.length}</span>
          </p>
        )}
        {noRows ? (
          // Never "No supplier bills here" while a bill waits, or while that is not known.
          (lateUnread || (holdsRead && waiting.length === 0)) && (
            <p className="ui-empty pad">
              {lateUnread ? "—" : lt(language, "sb_none")}
            </p>
          )
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{lt(language, "no")}</th>
                  <th scope="col">{lt(language, "x_sup")}</th>
                  <th scope="col">{lt(language, "sb_due")}</th>
                  <th className="r" scope="col">
                    {lt(language, "amount")}
                  </th>
                  <th className="r" scope="col">
                    {lt(language, "sb_left")}
                  </th>
                  <th scope="col">{lt(language, "col_status")}</th>
                  <th scope="col">
                    <span className="ui-sr">{lt(language, "sb_pay")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {waitingRows.map((hold) => (
                  <WaitingBillRow
                    hold={hold}
                    key={hold.id}
                    language={language}
                  />
                ))}
                {shown.map((bill) => {
                  const late = lateDays(bill);
                  const unpaid = bill.still_to_pay_cents > 0;
                  return (
                    <tr key={bill.id}>
                      <td>
                        <span className="ui-num">{bill.bill_number}</span>
                        <span className="ui-sub2 ui-num">
                          {dayText(bill.bill_date)}
                        </span>
                      </td>
                      <td className="wrap">
                        {bill.supplier_name}
                        {bill.account_name !== null && (
                          <span className="ui-sub2">
                            {accountName(language, {
                              name_en: bill.account_name,
                              name_km: bill.account_name_km,
                            })}
                          </span>
                        )}
                        {bill.supplier_reference !== null && (
                          <span className="ui-sub2">
                            {bill.supplier_reference}
                          </span>
                        )}
                        {bill.entry_number !== null && (
                          <span className="ui-sub2">
                            <a
                              className="ui-num"
                              href={hashForPage("journal", bill.entry_number)}
                            >
                              {lt(language, "er_s_entry", bill.entry_number)}
                            </a>
                          </span>
                        )}
                        {bill.payments.map((payment) => {
                          const paidText = lt(
                            language,
                            "sb39_paid",
                            money(payment.amount_cents),
                            dayText(payment.paid_on),
                            named(
                              language,
                              payment.paid_from_code,
                              payment.paid_from_name,
                              payment.paid_from_name_km,
                            ),
                          );
                          const entry = payment.reversed
                            ? payment.reversal_entry_number
                            : payment.entry_number;
                          return (
                            <span className="ui-sub2" key={payment.id}>
                              {payment.reversed ? (
                                <>
                                  <s>{paidText}</s> ·{" "}
                                  {lt(
                                    language,
                                    "sb39_reved",
                                    payment.reversed_by_name ?? "",
                                    momentText(payment.reversed_at),
                                    payment.reversal_reason ?? "",
                                  )}
                                </>
                              ) : (
                                paidText
                              )}
                              {entry !== null && (
                                <>
                                  {" · "}
                                  <a
                                    className="ui-num"
                                    href={hashForPage("journal", entry)}
                                  >
                                    {entry}
                                  </a>
                                </>
                              )}
                              {!payment.reversed && rights.pay && (
                                <>
                                  {" "}
                                  <button
                                    className="ui-btn danger"
                                    onClick={() => {
                                      setDone(null);
                                      setReversing({ bill, payment });
                                    }}
                                    type="button"
                                  >
                                    <Icon name="swap" small />
                                    {lt(language, "sb39_rev")}
                                  </button>
                                </>
                              )}
                            </span>
                          );
                        })}
                      </td>
                      <td className="ui-num">{dayText(bill.due_date)}</td>
                      <td className="r ui-num">{money(bill.amount_cents)}</td>
                      <td className="r ui-num">
                        {money(Math.max(bill.still_to_pay_cents, 0))}
                      </td>
                      <td>
                        {!unpaid ? (
                          <Chip icon="check" tone="ok">
                            {lt(language, "sb_st_paid")}
                          </Chip>
                        ) : late === null ? (
                          "—"
                        ) : late > 0 ? (
                          <Chip icon="alert" tone="err">
                            {lt(language, "sb_st_late", String(late))}
                          </Chip>
                        ) : (
                          <Chip icon="clock" tone="info">
                            {lt(language, "sb_st_open")}
                          </Chip>
                        )}
                      </td>
                      <td>
                        {unpaid && rights.pay && (
                          <button
                            className="ui-btn"
                            disabled={formData === null}
                            onClick={() => {
                              if (formData === null) return;
                              setDone(null);
                              setPaying({ bill, form: formData });
                            }}
                            type="button"
                          >
                            <Icon name="payments" small />
                            {lt(language, "sb_pay")}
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
          <Icon name="info" small /> {lt(language, "sb_note")}
        </p>
      </section>
      {dialogs}
    </>
  );
}

function PayBillDialog({
  language,
  propertyId,
  form,
  bill,
  api,
  onClose,
  onPaid,
}: {
  language: Language;
  propertyId: string;
  form: SpendingForm;
  bill: SupplierBill;
  api: SpendingApi;
  onClose: (notKnown: boolean) => void;
  onPaid: (text: string) => void;
}) {
  const work = useSave(language);
  const [day, setDay] = useState(form.today);
  const [amount, setAmount] = useState(
    (bill.still_to_pay_cents / 100).toFixed(2),
  );
  const [from, setFrom] = useState(pick(form.money_accounts, "1020"));
  const [error, setError] = useState<string | null>(null);
  const cents = centsFromText(amount);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cents === null || cents <= 0) {
      setError(lt(language, "x_e_amt"));
      return;
    }
    if (cents > bill.still_to_pay_cents) {
      setError(lt(language, "sb_e_more", money(bill.still_to_pay_cents)));
      return;
    }
    if (day === "") return;
    setError(null);
    work.run(async () => {
      const made = await api.payBill(
        propertyId,
        bill.id,
        { from_code: from, paid_on: day, amount_cents: cents },
        work.key,
      );
      const bills = await afterSave(() => api.bills(propertyId));
      const paid = bills
        ?.find((item) => item.id === bill.id)
        ?.payments.find((payment) => payment.id === made);
      return savedText(
        language,
        bills,
        "sb_paid",
        bill.bill_number,
        paid?.entry_number,
      );
    }, onPaid);
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={lt(language, "sb_pay")}
      submitOff={work.sendOff}
      title={lt(language, "sb_pay_t", bill.bill_number)}
    >
      <p>
        {bill.supplier_name} · {lt(language, "sb_left")}{" "}
        {money(bill.still_to_pay_cents)}
      </p>
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="sp-day">
            {lt(language, "date")}
            <span className="req">{lt(language, "required")}</span>
          </label>
          <DateInput
            calendarLabel={lt(language, "date")}
            id="sp-day"
            language={language}
            onChange={setDay}
            required
            value={day}
          />
        </div>
        <AmountField
          error={error}
          id="sp-amount"
          label={lt(language, "amount")}
          language={language}
          onChange={setAmount}
          value={amount}
        />
      </div>
      <MoneyFrom
        accounts={form.money_accounts}
        id="sp-from"
        label={lt(language, "x_from")}
        language={language}
        onChange={setFrom}
        value={from}
      />
      <Failure text={work.failure} />
    </Dialog>
  );
}
