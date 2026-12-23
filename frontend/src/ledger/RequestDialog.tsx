import { FormEvent, useMemo, useState } from "react";
import { centsFromText } from "../products/productsClient";
import { DateInput } from "../shell/DateInput";
import { dayText } from "../shell/format";
import { Icon } from "../shell/icons";
import { typedRiel } from "../shell/typedAmount";
import { Chip, Dialog } from "../shell/ui";
import { type Language } from "../signInText";
import { type BillRead, type RepeatedBill } from "./billClient";
import {
  AiMark,
  amountText,
  BillField,
  BillNumberField,
  billProblem,
  billSent,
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
import {
  type PaidHow,
  type SpendingApi,
  type SpendingForm,
} from "./spendingClient";
import { afterSave, savedText } from "./spendingParts";
import { lt } from "./text";

const REQUEST_FROM = ["ADV", "1030", "1010", "1011", "1020", "LATER"] as const;
const REPORT_FROM = ["OWN", "1030"] as const;

export function RequestDialog({
  language,
  propertyId,
  form,
  urgent: startUrgent,
  api,
  onClose,
  onSent,
}: {
  language: Language;
  propertyId: string;
  form: SpendingForm;
  urgent: boolean;
  api: SpendingApi;
  /** True when a save got no clear answer, so the page is read again (DL-395). */
  onClose: (notKnown: boolean) => void;
  /** The saved message, and the new request's number: null when it is not known. */
  onSent: (text: string, number: string | null) => void;
}) {
  const [urgent, setUrgent] = useState(startUrgent);
  const [day, setDay] = useState(form.today);
  const [account, setAccount] = useState(pick(form.accounts, "6050"));
  const [unit, setUnit] = useState("");
  const [why, setWhy] = useState("");
  const [currency, setCurrency] = useState<"USD" | "KHR">("USD");
  const [amount, setAmount] = useState("");
  const [supplier, setSupplier] = useState("");
  const [from, setFrom] = useState<string>(startUrgent ? "OWN" : "ADV");
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const work = useSave(language);
  const marks = useAiMarks();

  /** The old message at the amount was about the other currency. */
  function changeCurrency(next: "USD" | "KHR") {
    setCurrency(next);
    setErrors((now) => ({ ...now, amount: null }));
  }

  function filled(read: BillRead) {
    const fields: string[] = [];
    if (read.bill_date !== null && read.bill_date <= form.today) {
      setDay(read.bill_date);
      fields.push("day");
    }
    if (
      read.account_code !== null &&
      form.accounts.some((item) => item.code === read.account_code)
    ) {
      setAccount(read.account_code);
      fields.push("account");
    }
    if (
      read.unit_id !== null &&
      form.units.some((item) => item.id === read.unit_id)
    ) {
      setUnit(read.unit_id);
      fields.push("unit");
    }
    if (read.total_minor !== null && read.currency !== null) {
      changeCurrency(read.currency);
      setAmount(amountText(read.total_minor, read.currency));
      fields.push("amount", "currency");
    }
    const name = read.supplier_name ?? read.supplier_read;
    if (name !== null) {
      setSupplier(name);
      fields.push("supplier");
    }
    if (read.bill_number !== null) fields.push("bill_number");
    marks.set(fields);
  }

  const choices: readonly string[] = urgent ? REPORT_FROM : REQUEST_FROM;
  const fromChoices = choices.filter(
    (code) =>
      code === "ADV" ||
      code === "OWN" ||
      code === "LATER" ||
      form.money_accounts.some((item) => item.code === code),
  );
  const chosenFrom = fromChoices.includes(from) ? from : (fromChoices[0] ?? "");
  const rate = form.rate;
  const cents = useMemo(() => {
    if (currency === "USD") return centsFromText(amount);
    const typed = typedRiel(amount);
    if (typed === null || rate === null) return null;
    const value = Math.round((typed * 100) / rate.khr_per_usd);
    return value > 0 ? value : null;
  }, [amount, currency, rate]);
  const riel = typedRiel(amount);
  // Accountant AI (DL-281): an Expense report keeps its bill; the AI may read it.
  const { bill, setBill, warn, sameBill } = useBill({
    currency,
    amount: currency === "KHR" ? riel : cents,
    supplier,
    day,
  });
  const limit = form.expense_limit_cents;
  const help = [
    currency === "KHR" && cents !== null && rate !== null
      ? lt(
          language,
          "er_rate",
          money(cents),
          rate.khr_per_usd.toLocaleString("en-US"),
        )
      : "",
    cents === null
      ? ""
      : limit === null || cents > limit
        ? lt(language, "er_who_own", money(limit))
        : lt(language, "er_who_acct", money(limit)),
  ]
    .filter(Boolean)
    .join(" ");
  const late =
    urgent && day !== "" && addDays(day, form.report_days) < form.today;
  const chosenAccount = form.accounts.find((item) => item.code === account);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: Record<string, string | null> = {};
    if (day === "" || day > form.today) found.day = lt(language, "er_e_date");
    if (why.trim() === "") found.why = lt(language, "er_e_why");
    if (currency === "KHR" && rate === null)
      found.amount = lt(language, "er_no_rate");
    else if (cents === null)
      found.amount = lt(
        language,
        currency === "KHR" ? "er_e_riel" : "er_e_amt",
      );
    if (
      cents !== null &&
      chosenAccount?.account_type === "EXPENSE" &&
      form.asset_limit_cents !== null &&
      cents >= form.asset_limit_cents
    )
      found.account = lt(language, "er_asset_h", money(form.asset_limit_cents));
    if (urgent) found.bill = billProblem(language, bill);
    setErrors(found);
    if (Object.values(found).some((value) => value !== null) || cents === null)
      return;
    let paidHow: PaidHow = "CASH";
    let paidFrom: string | null = chosenFrom;
    if (chosenFrom === "ADV") [paidHow, paidFrom] = ["ADVANCE", null];
    if (chosenFrom === "OWN") [paidHow, paidFrom] = ["OWN_MONEY", null];
    if (chosenFrom === "LATER") [paidHow, paidFrom] = ["PAY_LATER", null];
    const warned = bill.repeats !== null;
    work.run(
      async () => {
        const supplierRef = await supplierId(api, propertyId, form, supplier);
        const send = async () => {
          const made = await api.submitRequest(
            propertyId,
            {
              kind: urgent ? "URGENT_REPORT" : "REQUEST",
              account_code: account,
              description: why.trim(),
              reason: why.trim(),
              amount_cents: cents,
              currency,
              original_amount_minor: currency === "KHR" ? riel : null,
              exchange_rate_record_id:
                currency === "KHR" ? (rate?.id ?? null) : null,
              supplier_id: supplierRef,
              unit_id: account === "6050" && unit !== "" ? unit : null,
              spent_on: urgent ? day : null,
              paid_how: paidHow,
              paid_from_code: paidFrom,
              bill: urgent ? billSent(bill, true) : null,
            },
            work.key,
          );
          const rows = await afterSave(() => api.requests(propertyId));
          const number =
            rows?.find((row) => row.id === made)?.request_number ?? null;
          const kind = lt(language, urgent ? "er_rep" : "er_req");
          return {
            text: savedText(language, rows, "er_sent", number ?? kind),
            number,
          };
        };
        if (!urgent) return { sent: await send() };
        return sendWithBill(
          api.bill,
          propertyId,
          bill,
          {
            currency,
            spent_on: day,
            supplier_id: supplierRef,
            amount_cents: currency === "USD" ? cents : null,
            riel_amount: currency === "KHR" ? riel : null,
            bill_number:
              bill.billNumber.trim() === "" ? null : bill.billNumber.trim(),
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
          warnRepeats(result.repeats, warned);
          return;
        }
        onSent(result.sent.text, result.sent.number);
      },
    );
  }

  function warnRepeats(repeats: RepeatedBill[], warned: boolean) {
    warn(repeats);
    setErrors((now) => ({
      ...now,
      repeat: warned ? lt(language, "bl_e_repeat_why") : null,
    }));
  }

  const fromLabel = (code: string) => {
    if (code === "ADV") return lt(language, "er_f_ADV");
    if (code === "OWN") return lt(language, "er_f_OWN");
    if (code === "LATER") return lt(language, "er_f_LATER");
    const item = form.money_accounts.find((money) => money.code === code);
    return item === undefined
      ? code
      : `${code} · ${accountName(language, item)}`;
  };

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={lt(language, "er_send")}
      submitOff={work.sendOff}
      title={lt(language, urgent ? "er_new_rep" : "er_new")}
    >
      <fieldset className="ui-radios">
        <legend>{lt(language, "er_urgent")}</legend>
        {[false, true].map((value) => (
          <label className="ui-chk" key={String(value)}>
            <input
              checked={urgent === value}
              name="er-urgent"
              onChange={() => {
                setUrgent(value);
              }}
              type="radio"
            />
            <span>{lt(language, value ? "er_u_yes" : "er_u_no")}</span>
          </label>
        ))}
      </fieldset>
      {urgent && (
        <>
          <BillField
            api={api.bill}
            error={errors.bill ?? null}
            form="URGENT_REPORT"
            language={language}
            onChange={setBill}
            onRead={filled}
            propertyId={propertyId}
            readFillsNumber
            repeatError={errors.repeat ?? null}
            value={bill}
          />
          <BillNumberField
            id="bill-urgent_report-number"
            language={language}
            marked={marks.has("bill_number")}
            onChange={(value) => {
              setBill({ ...bill, billNumber: value });
              marks.clear("bill_number");
            }}
            value={bill.billNumber}
          />
        </>
      )}
      <div className="ui-field">
        <label htmlFor="er-day">
          {lt(language, urgent ? "er_date_spent" : "er_date")}
          <AiMark language={language} show={marks.has("day")} />
          <span className="req">{lt(language, "required")}</span>
        </label>
        <DateInput
          calendarLabel={lt(language, urgent ? "er_date_spent" : "er_date")}
          describedBy={(errors.day ?? null) === null ? undefined : "er-day-e"}
          id="er-day"
          invalid={(errors.day ?? null) !== null}
          language={language}
          onChange={(value) => {
            setDay(value);
            marks.clear("day");
          }}
          required
          value={day}
        />
        <FieldError id="er-day-e" text={errors.day ?? null} />
      </div>
      {late && (
        <p className="ui-muted">
          <Chip icon="alert" tone="err">
            {lt(language, "er_late")}
          </Chip>{" "}
          {lt(
            language,
            "er_late_n",
            dayText(addDays(day, form.report_days)),
            String(form.report_days),
          )}
        </p>
      )}
      <div className="ui-field">
        <label htmlFor="er-for">
          {lt(language, "er_for")}
          <AiMark language={language} show={marks.has("account")} />
        </label>
        <select
          aria-describedby={
            (errors.account ?? null) === null ? undefined : "er-for-e"
          }
          aria-invalid={(errors.account ?? null) !== null}
          id="er-for"
          onChange={(event) => {
            setAccount(event.target.value);
            marks.clear("account");
          }}
          value={account}
        >
          <optgroup label={lt(language, "t_expenses")}>
            {form.accounts
              .filter((item) => item.account_type !== "ASSET")
              .map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code} · {accountName(language, item)}
                </option>
              ))}
          </optgroup>
          <optgroup label={lt(language, "t_assets")}>
            {form.accounts
              .filter((item) => item.account_type === "ASSET")
              .map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code} · {accountName(language, item)}
                </option>
              ))}
          </optgroup>
        </select>
        {marks.has("account") && bill.accountReason !== null && (
          <p className="ui-muted">
            {lt(language, "bl_because", bill.accountReason)}
          </p>
        )}
        <FieldError id="er-for-e" text={errors.account ?? null} />
      </div>
      {account === "6050" && (
        <div className="ui-field">
          <label htmlFor="er-unit">
            {lt(language, "er_unit")}
            <AiMark language={language} show={marks.has("unit")} />
          </label>
          <p className="ui-muted" id="er-unit-h">
            {lt(language, "er_unit_h")}
          </p>
          <select
            aria-describedby="er-unit-h"
            id="er-unit"
            onChange={(event) => {
              setUnit(event.target.value);
              marks.clear("unit");
            }}
            value={unit}
          >
            <option value="">{lt(language, "er_unit_none")}</option>
            {form.units.map((item) => (
              <option key={item.id} value={item.id}>
                {item.unit_number}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="ui-field">
        <label htmlFor="er-why">
          {lt(language, "er_why")}
          <span className="req">{lt(language, "required")}</span>
        </label>
        <textarea
          aria-describedby={
            (errors.why ?? null) === null ? undefined : "er-why-e"
          }
          aria-invalid={(errors.why ?? null) !== null}
          id="er-why"
          onChange={(event) => {
            setWhy(event.target.value);
          }}
          rows={2}
          value={why}
        />
        <FieldError id="er-why-e" text={errors.why ?? null} />
      </div>
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="er-cur">
            {lt(language, "er_cur")}
            <AiMark language={language} show={marks.has("currency")} />
          </label>
          <select
            id="er-cur"
            onChange={(event) => {
              changeCurrency(event.target.value === "KHR" ? "KHR" : "USD");
              marks.clear("currency");
            }}
            value={currency}
          >
            <option value="USD">USD $</option>
            <option value="KHR">KHR ៛</option>
          </select>
        </div>
        <AmountField
          error={errors.amount ?? null}
          help={help}
          id="er-amount"
          label={lt(language, "er_amt")}
          language={language}
          mark={<AiMark language={language} show={marks.has("amount")} />}
          onChange={(value) => {
            setAmount(value);
            marks.clear("amount");
          }}
          riel={currency === "KHR"}
          value={amount}
        />
      </div>
      <SupplierField
        error={null}
        form={form}
        id="er-sup"
        label={lt(language, "er_sup")}
        language={language}
        mark={<AiMark language={language} show={marks.has("supplier")} />}
        onChange={(value) => {
          setSupplier(value);
          marks.clear("supplier");
        }}
        value={supplier}
      />
      <div className="ui-field">
        <label htmlFor="er-from">{lt(language, "er_from")}</label>
        <select
          id="er-from"
          onChange={(event) => {
            setFrom(event.target.value);
          }}
          value={chosenFrom}
        >
          {fromChoices.map((code) => (
            <option key={code} value={code}>
              {fromLabel(code)}
            </option>
          ))}
        </select>
      </div>
      {urgent && (
        <p className="ui-muted">
          <Icon name="clock" small />{" "}
          {lt(language, "er_due_n", String(form.report_days))}
        </p>
      )}
      <Failure text={work.failure} />
    </Dialog>
  );
}
