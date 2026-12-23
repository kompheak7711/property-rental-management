import { FormEvent, type ReactNode, useState } from "react";
import { centsFromText } from "../products/productsClient";
import { Icon } from "../shell/icons";
import { Dialog } from "../shell/ui";
import { type Language } from "../signInText";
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
import { AmountField, Failure, FieldError, pick, useSave } from "./parts";
import {
  type ExpenseRequest,
  type SpendingApi,
  type SpendingForm,
} from "./spendingClient";
import {
  afterSave,
  MoneyFrom,
  paidFromText,
  type RequestAction,
  savedText,
} from "./spendingParts";
import { lt } from "./text";

export function ActionDialog({
  language,
  propertyId,
  form,
  request,
  action,
  api,
  onClose,
  onDone,
}: {
  language: Language;
  propertyId: string;
  form: SpendingForm;
  request: ExpenseRequest;
  action: RequestAction;
  api: SpendingApi;
  /** True when a save got no clear answer, so the page is read again (DL-395). */
  onClose: (notKnown: boolean) => void;
  onDone: (text: string) => void;
}) {
  const work = useSave(language);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [from, setFrom] = useState(
    pick(form.money_accounts, action === "payback" ? "1010" : "1030"),
  );
  const [amount, setAmount] = useState((request.amount_cents / 100).toFixed(2));
  const [amountError, setAmountError] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const spent = centsFromText(amount);
  // Accountant AI (DL-281): the bill brought back keeps its photo; the AI may read it.
  const { bill, setBill, warn, sameBill } = useBill({
    currency: "USD",
    amount: spent,
    supplier: request.supplier_id,
    day: form.today,
    number: reference,
  });
  const [billErrors, setBillErrors] = useState<{
    bill: string | null;
    repeat: string | null;
  }>({ bill: null, repeat: null });
  const marks = useAiMarks();
  const forName = accountName(language, {
    name_en: request.account_name,
    name_km: request.account_name_km,
  });
  const who = request.requested_by_name ?? lt(language, "by_unknown");
  const said = lt(
    language,
    "er_ok_n",
    money(request.amount_cents),
    forName,
    who,
  );
  const advanced = request.status === "PAID_OUT" ? request.amount_cents : null;

  let title = "";
  let label = "";
  let body: ReactNode = null;
  let send: (() => Promise<string>) | null = null;
  const readAgain = () =>
    afterSave(() => api.request(propertyId, request.request_number));

  if (action === "approve") {
    title = lt(language, "er_ok_t", request.request_number);
    label = lt(language, "er_approve");
    body = (
      <>
        <p>{said}</p>
        {request.kind === "URGENT_REPORT" && (
          <p className="ui-muted">
            <Icon name="info" small /> {lt(language, "er_ok_post")}
          </p>
        )}
      </>
    );
    send = async () => {
      await api.decide(propertyId, request.id, true, null, work.key);
      return lt(language, "er_ok_done", request.request_number);
    };
  } else if (action === "void") {
    title = lt(language, "er_void_t", request.request_number);
    label = lt(language, "er_void");
    body = (
      <>
        <p>{lt(language, "er_void_n")}</p>
        <div className="ui-field">
          <label htmlFor="ev-reason">
            {lt(language, "reason")}
            <span className="req">{lt(language, "required")}</span>
          </label>
          <input
            autoComplete="off"
            id="ev-reason"
            onChange={(event) => {
              setReason(event.target.value);
            }}
            value={reason}
          />
          <FieldError id="ev-reason-e" text={reasonError} />
        </div>
      </>
    );
    send = async () => {
      await api.voidRequest(propertyId, request.id, reason.trim(), work.key);
      return lt(language, "er_void_done", request.request_number);
    };
  } else if (action === "advance") {
    title = lt(language, "er_give_t", request.request_number);
    label = lt(language, "er_give");
    body = (
      <>
        <p>{said}</p>
        <MoneyFrom
          accounts={form.money_accounts}
          id="eg-from"
          label={lt(language, "er_give_from")}
          language={language}
          onChange={setFrom}
          value={from}
        />
        <p className="ui-muted">
          <Icon name="clock" small />{" "}
          {lt(language, "er_give_n", String(form.report_days))}
        </p>
      </>
    );
    send = async () => {
      await api.giveAdvance(propertyId, request.id, from, form.today, work.key);
      const read = await readAgain();
      return savedText(
        language,
        read,
        "er_give_done",
        read?.advance?.entry_number,
      );
    };
  } else if (action === "bill") {
    title = lt(language, "er_bill_t", request.request_number);
    label = lt(language, "er_bill");
    const change = advanced === null || spent === null ? 0 : advanced - spent;
    body = (
      <>
        <p>
          {advanced === null
            ? `${lt(language, "er_from")}: ${paidFromText(language, request)}`
            : lt(language, "er_bill_adv", money(advanced))}
        </p>
        <BillField
          api={api.bill}
          error={billErrors.bill}
          form="BRING_BILL"
          language={language}
          onChange={setBill}
          onRead={(read) => {
            const fields: string[] = [];
            if (read.total_minor !== null && read.currency === "USD") {
              setAmount(amountText(read.total_minor, "USD"));
              fields.push("amount");
            } else if (
              read.total_minor !== null &&
              read.currency === "KHR" &&
              form.rate !== null
            ) {
              setAmount(
                amountText(
                  rielToCents(read.total_minor, form.rate.khr_per_usd),
                  "USD",
                ),
              );
              fields.push("amount");
            }
            if (read.bill_number !== null) {
              setReference(read.bill_number);
              fields.push("reference");
            }
            marks.set(fields);
          }}
          propertyId={propertyId}
          rate={form.rate}
          repeatError={billErrors.repeat}
          value={bill}
        />
        <div className="ui-row2">
          <AmountField
            error={amountError}
            help={
              change > 0
                ? lt(language, "er_s_change", money(change))
                : change < 0
                  ? lt(language, "er_s_extra", money(-change))
                  : ""
            }
            id="eb-amount"
            label={lt(language, "er_bill_amt")}
            language={language}
            mark={<AiMark language={language} show={marks.has("amount")} />}
            onChange={(value) => {
              setAmount(value);
              marks.clear("amount");
            }}
            value={amount}
          />
          <div className="ui-field">
            <label htmlFor="eb-ref">
              {lt(language, "er_bill_ref")}
              <AiMark language={language} show={marks.has("reference")} />
            </label>
            <input
              autoComplete="off"
              id="eb-ref"
              onChange={(event) => {
                setReference(event.target.value);
                marks.clear("reference");
              }}
              value={reference}
            />
          </div>
        </div>
      </>
    );
    send = async () => {
      await api.recordBill(
        propertyId,
        request.id,
        {
          spent_cents: spent ?? 0,
          spent_on: form.today,
          bill_number: reference.trim() === "" ? null : reference.trim(),
          supplier_id: null,
          due_date: null,
          bill: billSent(bill),
        },
        work.key,
      );
      const read = await readAgain();
      const last = read?.expenses.at(-1);
      return savedText(
        language,
        read,
        "er_bill_done",
        last?.expense_number,
        last?.entry_number,
      );
    };
  } else {
    title = lt(language, "er_back_t", who);
    label = lt(language, "er_payback");
    body = (
      <>
        <p>
          {lt(
            language,
            "er_owed_line",
            who,
            money(request.owed_to_staff_cents),
          )}{" "}
          · {request.request_number}
        </p>
        <MoneyFrom
          accounts={form.money_accounts}
          id="ep-from"
          label={lt(language, "er_back_from")}
          language={language}
          onChange={setFrom}
          value={from}
        />
      </>
    );
    send = async () => {
      await api.payBack(propertyId, request.id, from, form.today, work.key);
      const read = await readAgain();
      const last = read?.paybacks.at(-1);
      return savedText(language, read, "er_back_done", last?.entry_number);
    };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action === "void" && reason.trim() === "") {
      setReasonError(lt(language, "er_e_why"));
      return;
    }
    if (action === "bill" && spent === null) {
      setAmountError(lt(language, "er_e_amt"));
      return;
    }
    if (send === null) return;
    if (action === "bill") {
      const problem = billProblem(language, bill);
      setBillErrors({ bill: problem, repeat: null });
      if (problem !== null) return;
      const warned = bill.repeats !== null;
      const sendBill = send;
      work.run(
        () =>
          sendWithBill(
            api.bill,
            propertyId,
            bill,
            {
              currency: "USD",
              spent_on: form.today,
              // The save sends no supplier: the server takes the one of the request.
              supplier_id: request.supplier_id,
              amount_cents: spent,
              riel_amount: null,
              bill_number: reference.trim() === "" ? null : reference.trim(),
              skip_request: request.id,
              skip_expense: null,
            },
            sendBill,
            work.notKnown,
            sameBill,
          ),
        (result) => {
          if ("repeats" in result) {
            warn(result.repeats);
            setBillErrors({
              bill: null,
              repeat: warned ? lt(language, "bl_e_repeat_why") : null,
            });
            return;
          }
          onDone(result.sent);
        },
      );
      return;
    }
    work.run(send, onDone);
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      danger={action === "void"}
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={label}
      submitOff={work.sendOff}
      title={title}
    >
      {body}
      <Failure text={work.failure} />
    </Dialog>
  );
}
