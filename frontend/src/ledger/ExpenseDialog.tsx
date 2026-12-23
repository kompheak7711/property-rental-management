import { FormEvent, useState } from "react";
import { centsFromText } from "../products/productsClient";
import { DateInput } from "../shell/DateInput";
import { Icon } from "../shell/icons";
import { Dialog } from "../shell/ui";
import { type Language } from "../signInText";
import { type BillRead, type ReadingForm } from "./billClient";
import {
  AiMark,
  amountText,
  BillField,
  billProblem,
  billSent,
  rielToCents,
  sendWithBill,
  useAiMarks,
  useBill,
} from "./BillField";
import { accountName, money } from "./LedgerPage";
import {
  addDays,
  AmountField,
  Failure,
  FieldError,
  pick,
  SupplierField,
  supplierId,
  useSave,
} from "./parts";
import { type SpendingApi, type SpendingForm } from "./spendingClient";
import {
  aboveLimit,
  afterSave,
  BigExpenseNote,
  bigExpenseLabel,
  savedText,
} from "./spendingParts";
import { lt } from "./text";

/** Record a bill (Expenses) or Add supplier bill (Supplier bills, paid later). */
export function ExpenseDialog({
  language,
  propertyId,
  form,
  pay,
  overLimit,
  api,
  onClose,
  onSaved,
}: {
  language: Language;
  propertyId: string;
  form: SpendingForm;
  pay: "now" | "later";
  /** Holds `expenses.approve_over_limit` (the Owner): above the limit, posts with a note. */
  overLimit: boolean;
  api: SpendingApi;
  /** True when a save got no clear answer, so the page reads its list again (DL-395). */
  onClose: (notKnown: boolean) => void;
  onSaved: (text: string) => void;
}) {
  const work = useSave(language);
  const [day, setDay] = useState(form.today);
  /** Due date: the bill date plus the days of the Business rule, until a bill is read. The AI reads
   * no due date, so the box is then empty, but a day the person typed stays (DL-281, T61). */
  const [due, setDue] = useState({
    day: addDays(form.today, form.bill_days),
    typed: false,
  });
  const [wasRead, setWasRead] = useState(false);
  const noDue = wasRead && due.day === "";
  const [amount, setAmount] = useState("");
  const [supplier, setSupplier] = useState("");
  const accounts = form.accounts.filter((item) =>
    pay === "now"
      ? item.account_type !== "ASSET"
      : item.account_type !== "ASSET" ||
        item.code === "1200" ||
        item.code === "1300",
  );
  const [account, setAccount] = useState(pick(accounts, "6010"));
  const [from, setFrom] = useState(pick(form.money_accounts, "1020"));
  const [reference, setReference] = useState("");
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const cents = centsFromText(amount);
  // DL-373: above the Expense limit it waits for the Owner; the Owner's own needs a note.
  const [note, setNote] = useState("");
  const limit = form.expense_limit_cents;
  const big = aboveLimit(cents, limit);
  // Accountant AI (DL-281): the expense keeps its bill; the AI may read it.
  const { bill, setBill, warn, sameBill } = useBill({
    currency: "USD",
    amount: cents,
    supplier,
    day,
    number: reference,
  });
  const marks = useAiMarks();
  const readingForm: ReadingForm =
    pay === "later" || from === "LATER" ? "SUPPLIER_BILL" : "RECORD_EXPENSE";

  function filled(read: BillRead) {
    const fields: string[] = [];
    setWasRead(true);
    setDue((now) => (now.typed ? now : { day: "", typed: false }));
    if (read.bill_date !== null && read.bill_date <= form.today) {
      setDay(read.bill_date);
      fields.push("day");
    }
    if (read.total_minor !== null && read.currency === "USD") {
      setAmount(amountText(read.total_minor, "USD"));
      fields.push("amount");
    } else if (
      read.total_minor !== null &&
      read.currency === "KHR" &&
      form.rate !== null
    ) {
      setAmount(
        amountText(rielToCents(read.total_minor, form.rate.khr_per_usd), "USD"),
      );
      fields.push("amount");
    }
    const name = read.supplier_name ?? read.supplier_read;
    if (name !== null) {
      setSupplier(name);
      fields.push("supplier");
    }
    if (
      read.account_code !== null &&
      accounts.some((item) => item.code === read.account_code)
    ) {
      setAccount(read.account_code);
      fields.push("account");
    }
    if (read.bill_number !== null) {
      setReference(read.bill_number);
      fields.push("reference");
    }
    marks.set(fields);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: Record<string, string | null> = {};
    if (day === "") found.day = lt(language, "er_e_date");
    if (cents === null) found.amount = lt(language, "x_e_amt");
    if (supplier.trim() === "") found.supplier = lt(language, "x_e_sup");
    const later = pay === "later" || from === "LATER";
    // Record a bill has no Due date box: the server sets the day.
    if (pay === "later" && (due.day === "" || due.day < day))
      found.due = lt(language, "sb_e_due");
    if (big && overLimit && note.trim() === "")
      found.note = lt(language, "hx_note_e");
    const problem = billProblem(language, bill);
    if (problem !== null) found.bill = problem;
    setErrors(found);
    if (Object.keys(found).length > 0 || cents === null) return;
    const warned = bill.repeats !== null;
    const chosen = accounts.find((item) => item.code === account);
    const description =
      reference.trim() !== ""
        ? reference.trim()
        : `${supplier.trim()} · ${chosen === undefined ? account : chosen.name_en}`;
    work.run(
      async () => {
        const supplierRef = await supplierId(api, propertyId, form, supplier);
        const send = async () => {
          const made = await api.recordExpense(
            propertyId,
            {
              expense_date: day,
              account_code: account,
              description,
              amount_cents: cents,
              paid_from_code: later ? null : from,
              supplier_id: supplierRef,
              bill_number: reference.trim() === "" ? null : reference.trim(),
              due_date: pay === "later" ? due.day : null,
              unit_id: null,
              bill: billSent(bill),
              note: big && overLimit ? note.trim() : null,
            },
            work.key,
          );
          if (made.waiting) return lt(language, "hx_sent");
          const rows = await afterSave(() => api.expenses(propertyId));
          const row = rows?.find((item) => item.id === made.id);
          return pay === "later"
            ? savedText(
                language,
                rows,
                "sb_saved",
                row?.supplier_bill_number,
                row?.entry_number,
              )
            : savedText(
                language,
                rows,
                "x_saved",
                row?.expense_number,
                row?.entry_number,
              );
        };
        return sendWithBill(
          api.bill,
          propertyId,
          bill,
          {
            currency: "USD",
            spent_on: day,
            supplier_id: supplierRef,
            amount_cents: cents,
            riel_amount: null,
            bill_number: reference.trim() === "" ? null : reference.trim(),
            skip_request: null,
            skip_expense: null,
          },
          send,
          work.notKnown,
          sameBill,
        );
      },
      (result) => {
        if ("repeats" in result) {
          warn(result.repeats);
          setErrors((now) => ({
            ...now,
            repeat: warned ? lt(language, "bl_e_repeat_why") : null,
          }));
          return;
        }
        onSaved(result.sent);
      },
    );
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={bigExpenseLabel(language, cents, limit, overLimit)}
      submitOff={work.sendOff}
      title={lt(language, pay === "now" ? "x_new" : "sb_new")}
    >
      <BillField
        api={api.bill}
        error={errors.bill ?? null}
        form={readingForm}
        language={language}
        onChange={setBill}
        onRead={filled}
        propertyId={propertyId}
        rate={form.rate}
        repeatError={errors.repeat ?? null}
        value={bill}
      />
      {pay === "later" && (
        <SupplierField
          error={errors.supplier ?? null}
          form={form}
          id="xp-sup"
          label={lt(language, "x_sup")}
          language={language}
          mark={<AiMark language={language} show={marks.has("supplier")} />}
          onChange={(value) => {
            setSupplier(value);
            marks.clear("supplier");
          }}
          required
          value={supplier}
        />
      )}
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="xp-day">
            {lt(language, pay === "now" ? "date" : "sb_date")}
            <AiMark language={language} show={marks.has("day")} />
            <span className="req">{lt(language, "required")}</span>
          </label>
          <DateInput
            calendarLabel={lt(language, "date")}
            describedBy={(errors.day ?? null) === null ? undefined : "xp-day-e"}
            id="xp-day"
            invalid={(errors.day ?? null) !== null}
            language={language}
            onChange={(value) => {
              setDay(value);
              marks.clear("day");
              if (value !== "" && !wasRead)
                setDue({ day: addDays(value, form.bill_days), typed: false });
            }}
            required
            value={day}
          />
          <FieldError id="xp-day-e" text={errors.day ?? null} />
        </div>
        {pay === "now" ? (
          <AmountField
            error={errors.amount ?? null}
            id="xp-amount"
            label={lt(language, "amount")}
            language={language}
            mark={<AiMark language={language} show={marks.has("amount")} />}
            onChange={(value) => {
              setAmount(value);
              marks.clear("amount");
            }}
            value={amount}
          />
        ) : (
          <div className="ui-field">
            <label htmlFor="xp-due">
              {lt(language, "sb_due")}
              <span className="req">{lt(language, "required")}</span>
            </label>
            <DateInput
              calendarLabel={lt(language, "sb_due")}
              describedBy={
                [
                  noDue ? "xp-due-h" : "",
                  (errors.due ?? null) === null ? "" : "xp-due-e",
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              id="xp-due"
              invalid={(errors.due ?? null) !== null}
              language={language}
              onChange={(value) => {
                setDue({ day: value, typed: value !== "" });
              }}
              required
              value={due.day}
            />
            {noDue && (
              <p className="ui-muted" id="xp-due-h">
                {lt(language, "bl_no_due", String(form.bill_days))}
              </p>
            )}
            <FieldError id="xp-due-e" text={errors.due ?? null} />
          </div>
        )}
      </div>
      {pay === "now" && (
        <SupplierField
          error={errors.supplier ?? null}
          form={form}
          id="xp-sup"
          label={lt(language, "x_sup")}
          language={language}
          mark={<AiMark language={language} show={marks.has("supplier")} />}
          onChange={(value) => {
            setSupplier(value);
            marks.clear("supplier");
          }}
          required
          value={supplier}
        />
      )}
      <div className="ui-field">
        <label htmlFor="xp-for">
          {lt(language, "x_for")}
          <AiMark language={language} show={marks.has("account")} />
        </label>
        <select
          id="xp-for"
          onChange={(event) => {
            setAccount(event.target.value);
            marks.clear("account");
          }}
          value={account}
        >
          <optgroup label={lt(language, "t_expenses")}>
            {accounts
              .filter((item) => item.account_type !== "ASSET")
              .map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code} · {accountName(language, item)}
                </option>
              ))}
          </optgroup>
          {pay === "later" && (
            <optgroup label={lt(language, "t_assets")}>
              {accounts
                .filter((item) => item.account_type === "ASSET")
                .map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.code} · {accountName(language, item)}
                  </option>
                ))}
            </optgroup>
          )}
        </select>
        {marks.has("account") && bill.accountReason !== null && (
          <p className="ui-muted">
            {lt(language, "bl_because", bill.accountReason)}
          </p>
        )}
      </div>
      {pay === "now" ? (
        <>
          <div className="ui-field">
            <label htmlFor="xp-from">{lt(language, "x_from")}</label>
            <select
              id="xp-from"
              onChange={(event) => {
                setFrom(event.target.value);
              }}
              value={from}
            >
              {form.money_accounts.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code} · {accountName(language, item)}
                </option>
              ))}
              <option value="LATER">{lt(language, "x_later")}</option>
            </select>
          </div>
          <div className="ui-field">
            <label htmlFor="xp-ref">
              {lt(language, "x_ref")}
              <AiMark language={language} show={marks.has("reference")} />
            </label>
            <input
              autoComplete="off"
              id="xp-ref"
              onChange={(event) => {
                setReference(event.target.value);
                marks.clear("reference");
              }}
              value={reference}
            />
          </div>
        </>
      ) : (
        <div className="ui-row2">
          <AmountField
            error={errors.amount ?? null}
            id="xp-amount"
            label={lt(language, "amount")}
            language={language}
            mark={<AiMark language={language} show={marks.has("amount")} />}
            onChange={(value) => {
              setAmount(value);
              marks.clear("amount");
            }}
            value={amount}
          />
          <div className="ui-field">
            <label htmlFor="xp-ref">
              {lt(language, "sb_ref")}
              <AiMark language={language} show={marks.has("reference")} />
            </label>
            <input
              autoComplete="off"
              id="xp-ref"
              onChange={(event) => {
                setReference(event.target.value);
                marks.clear("reference");
              }}
              value={reference}
            />
          </div>
        </div>
      )}
      <BigExpenseNote
        cents={cents}
        error={errors.note ?? null}
        language={language}
        limit={limit}
        note={note}
        onChange={setNote}
        owner={overLimit}
      />
      <p className="ui-muted">
        <Icon name="info" small />{" "}
        {pay === "now"
          ? lt(language, "x_sub").split(". ").slice(1, 3).join(". ") + "."
          : lt(language, "sb_new_n", money(form.asset_limit_cents))}
      </p>
      <Failure text={work.failure} />
    </Dialog>
  );
}
