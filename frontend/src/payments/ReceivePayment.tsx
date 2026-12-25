// V1-058 R5c-2: Receive payment (DESIGN.md "What this money pays for"; DL-077, DL-029). Money pays
// Invoices when it is received: the app ticks the oldest Due Date first, a late-payment charge
// right after its own Invoice, and staff change the ticks only when the Customer names what to
// pay. Pressing Receive payment in the dialog is the staff confirmation; the server saves the
// payment, its Receipt and what it pays in one step, and the same values keep one key, so
// pressing again after no answer saves once. After no clear answer every press keeps that key,
// also with changed values, until it is known what was saved (DL-413).
//
// UI v81 module batch 2 (Payments, owner 12/11/2026): the page is on the shared layouts
// (PageHeader with the Back link on top, FormLayout, FieldGrid) and has the design's side column:
// the payer's Customer card and the "Exchange rate for riel" card. Layout and display only: what
// the form checks and sends is unchanged.

import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { BackLink } from "../shell/backNav";
import { FieldGrid, FormLayout, FullRow, PageHeader } from "../shell/layouts";

import type { InvoicesData } from "../invoices/invoicesData";
import { centsOf, payerIds } from "../invoices/invoicesData";
import { InvoiceClientError } from "../invoiceClient";
import {
  dayText,
  momentText,
  todayInPhnomPenh,
  usdFromCents,
} from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { goToPlace } from "../shell/focusRefused";
import { useLeaveGuard, useNotSentGuard } from "../shell/leaveGuard";
import { PHONE } from "../shell/screenWidths";
import { typedRiel as wholeRiel } from "../shell/typedAmount";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type PayableItem,
  type PayProblem,
  payProblem,
  paysOf,
  pickedTotal,
  planFor,
} from "./payFor";
import { PayerCard, type PayerCardReads } from "./PayerCard";
import type {
  KhrRate,
  PaymentMethodOption,
  PaymentsApi,
  ReceiveInput,
  ReceiveResult,
} from "./paymentsClient";
import { ReadFailed, RielRateCard } from "./RielRateCard";
import { pyt, type PaymentsTextKey } from "./text";

type Field = "cust" | "amt" | "method" | "when" | "ref" | "payfor";
type Currency = "USD" | "KHR";
type Outcome =
  | "out_unknown"
  | "out_refused"
  | "out_changed"
  | "out_too_many"
  | "out_reused"
  | "out_still_changed"
  | "out_still_refused"
  | "pf_err_more"
  | null;

/** One press on Receive payment: what it sent, and the Customer's name then. */
interface Press {
  sent: string;
  body: ReceiveInput;
  payer: string;
  /** No clear answer came back, so this press may be the saved payment. */
  unclear: boolean;
}

/**
 * The presses from the first one with no clear answer until it is known what was saved (DL-413).
 * They all have one key, so the server saves at most one of them.
 */
interface Unsettled {
  presses: readonly Press[];
  /** The server said that one of them is saved, but its answer could not be fetched yet. */
  saved: boolean;
}

/** The result, and what it says about the other presses. */
interface Done extends ReceiveResult {
  /** The Customer's name at the press: a later list may no longer have that Customer. */
  payer: string;
  /** An earlier press was the saved one, not the last press. */
  byEarlier: boolean;
  /** The presses that were not saved, without those with the same money as the saved payment. */
  notSaved: readonly Press[];
}

const IDS: Record<Field, string> = {
  cust: "rp-cust",
  amt: "rp-amt",
  method: "rp-method",
  when: "rp-when",
  ref: "rp-ref",
  payfor: "rp-pf-first",
};

/** Cash needs no reference; every other method does (DESIGN.md Payment Methods). */
export function needsReference(
  method: PaymentMethodOption | undefined,
): boolean {
  return method !== undefined && method.code.trim().toUpperCase() !== "CASH";
}

/** Now in Phnom Penh as "25/10/2026, 14:05". */
export function nowText(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Phnom_Penh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("day")}/${part("month")}/${part("year")}, ${part("hour")}:${part("minute")}`;
}

/** "25/10/2026, 14:05" in Phnom Penh → an RFC 3339 time, or null. */
export function receivedAt(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4}),? (\d{2}):(\d{2})$/.exec(
    value.trim(),
  );
  if (match === null) return null;
  const [, day = "", month = "", year = "", hour = "", minute = ""] = match;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:00+07:00`;
  const date = new Date(iso);
  if (
    Number.isNaN(date.getTime()) ||
    Number(hour) > 23 ||
    nowText(date) !== `${day}/${month}/${year}, ${hour}:${minute}`
  )
    return null;
  return iso;
}

/** Whole riel (DL-407), or null when it is not clear, or 0. */
export function rielOf(text: string): number | null {
  const value = wholeRiel(text);
  return value === 0 ? null : value;
}

/** Riel to pay for a dollar amount at the app rate, rounded up (BR-MONEY-005 to 008). */
export function rielFor(cents: number, rate: number): number {
  return Math.ceil((cents * rate) / 100);
}

/** The dollar value of riel at the app rate, when the riel is exactly what that value costs. */
export function centsForRiel(riel: number, rate: number): number | null {
  const cents = Math.floor((riel * 100) / rate);
  if (cents > 0 && rielFor(cents, rate) === riel) return cents;
  if (rielFor(cents + 1, rate) === riel) return cents + 1;
  return null;
}

/** An amount as it was entered: dollars, or riel without its dollar value. */
function enteredText({ currency, minor_units }: ReceiveInput["amount"]) {
  return currency === "USD"
    ? usdFromCents(minor_units)
    : `${minor_units.toLocaleString("en-US")} ៛`;
}

/** The same money: the same amount in the currency it was entered in, from the same Customer. */
function sameMoney({ body: left }: Press, { body: right }: Press): boolean {
  return (
    left.payer_customer_id === right.payer_customer_id &&
    left.amount.currency === right.amount.currency &&
    left.amount.minor_units === right.amount.minor_units
  );
}

/** The presses with this one, each set of values once. */
function withPress(presses: readonly Press[], press: Press): readonly Press[] {
  if (!presses.some((entry) => entry.sent === press.sent))
    return [...presses, press];
  return press.unclear
    ? presses.map((entry) => (entry.sent === press.sent ? press : entry))
    : presses;
}

/** "$400.00 from <Customer> and $450.00 from <Customer>": the same money is named once. */
function pressNames(language: Language, presses: readonly Press[]): string {
  const names = presses
    .filter(
      (press, index) =>
        presses.findIndex((entry) => sameMoney(entry, press)) === index,
    )
    .map((press) =>
      pyt(language, "out_press", enteredText(press.body.amount), press.payer),
    );
  const last = names.pop() ?? "";
  return names.length === 0
    ? last
    : pyt(language, "out_press_and", names.join(", "), last);
}

export function ReceivePayment({
  language,
  propertyId,
  api,
  data,
  initialCustomer = "",
  initialPick = "",
  now: fixedNow,
  onSaved,
  customersOld = false,
  onRetryCustomers,
  payerCard,
}: {
  language: Language;
  propertyId: string;
  api: PaymentsApi;
  data: InvoicesData;
  initialCustomer?: string;
  /** One item to tick alone when the list arrives (the late-payment card's Receive payment). */
  initialPick?: string;
  /** Tests pass a fixed moment. */
  now?: Date;
  /** The lists read again, so they show the new payment. */
  onSaved: () => void;
  /** The last read of the lists failed, so `data` is from before it (UX-45). */
  customersOld?: boolean;
  /** Reads the lists again after a failed read. */
  onRetryCustomers?: () => void;
  /** What the Customer card beside the form reads; left out, the card is not shown. */
  payerCard?: PayerCardReads;
}) {
  const now = useRef(fixedNow ?? new Date()).current;
  const [customer, setCustomer] = useState(initialCustomer);
  const [currency, setCurrency] = useState<Currency>("USD");
  const [amount, setAmount] = useState("");
  const [methodId, setMethodId] = useState("");
  const [when, setWhen] = useState(nowText(now));
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [picks, setPicks] = useState<ReadonlySet<string> | null>(null);
  const [items, setItems] = useState<PayableItem[] | null>(null);
  const [itemsFailed, setItemsFailed] = useState(false);
  // null while the methods are read; "failed" when the read failed (UX-45).
  const [methods, setMethods] = useState<
    PaymentMethodOption[] | null | "failed"
  >(null);
  // The rate is read when the form opens, so the card beside the form always has it.
  // undefined while it is read; null when the server has no rate now; "failed" when the read
  // failed (UX-45).
  const [fx, setFx] = useState<KhrRate | null | undefined | "failed">(
    undefined,
  );
  const rate =
    fx === undefined || fx === "failed" ? undefined : (fx?.rate ?? null);
  const [problems, setProblems] = useState<Field[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  // null while every press had a clear answer.
  const [unsettled, setUnsettled] = useState<Unsettled | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const summary = useRef<HTMLDivElement>(null);
  const identity = useRef<{ sent: string; key: string } | null>(null);
  const reading = useRef(0);
  const readingMethods = useRef(0);
  const readingRate = useRef(0);
  const firstPick = useRef(initialPick);
  // A payment being typed or sent, or one that may be saved, is a money window: Back or reload
  // asks first.
  useLeaveGuard(
    done === null &&
      (amount.trim() !== "" || confirming || busy || unsettled !== null),
    language,
  );

  // The message of the last press is above the fields, and the button that was pressed is under
  // them. So when the confirm step closes with a message on the form, the page and the focus go to
  // it (UX-42). This runs after the step has given the focus back to the button.
  const message = useRef<HTMLDivElement>(null);
  const stepWasOpen = useRef(false);
  useEffect(() => {
    const closed = stepWasOpen.current && !confirming;
    stepWasOpen.current = confirming;
    const place = message.current;
    if (!closed || place === null) return;
    goToPlace(place);
    if (
      typeof window.matchMedia !== "function" ||
      !window.matchMedia(PHONE).matches
    )
      return;
    // On a phone the closed step now goes one step back in the browser history, and the browser may
    // then put the page back where it was. So two frames after that step the page goes to the
    // message once more, unless the person has moved on.
    let frame = 0;
    const again = () => {
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          if (document.activeElement === place) goToPlace(place);
        });
      });
    };
    window.addEventListener("popstate", again, { once: true });
    return () => {
      window.removeEventListener("popstate", again);
      window.cancelAnimationFrame(frame);
    };
  }, [confirming]);

  const listed = payerIds(data).map((id) => ({
    id,
    name: data.names.get(id) ?? pyt(language, "unknown_customer"),
    unit: data.customerUnits.get(id) ?? "",
  }));
  // The chosen Customer, as listed when chosen. A guest with no Lease leaves the list when a
  // payment with no clear answer was saved; the form keeps the guest, so the same press sends the
  // same payment with the same key (UX-45).
  const [kept, setKept] = useState(() =>
    listed.find((entry) => entry.id === initialCustomer),
  );
  const customers = (
    kept === undefined || listed.some((entry) => entry.id === kept.id)
      ? listed
      : [...listed, kept]
  ).sort(
    (left, right) =>
      left.unit.localeCompare(right.unit, undefined, { numeric: true }) ||
      left.name.localeCompare(right.name),
  );
  const chosen = customers.find((entry) => entry.id === customer);
  const method = Array.isArray(methods)
    ? methods.find((entry) => entry.id === methodId)
    : undefined;

  // A failed read says so, with Retry; it is never shown as an empty list (UX-45).
  const readMethods = useCallback(() => {
    const operation = ++readingMethods.current;
    setMethods(null);
    void api
      .methods(propertyId)
      .then((found) => {
        if (operation !== readingMethods.current) return;
        setMethods(found);
        setMethodId((current) => current || (found[0]?.id ?? ""));
      })
      .catch(() => {
        if (operation === readingMethods.current) setMethods("failed");
      });
  }, [api, propertyId]);

  useEffect(() => {
    readMethods();
  }, [readMethods]);

  // A failed read is "failed", with Retry; only the server's own answer of no rate is null,
  // "Not available" (UX-45). The wrapper turns a throw in the client into a failed read.
  const readRate = useCallback(() => {
    const operation = ++readingRate.current;
    setFx(undefined);
    void Promise.resolve()
      .then(() => api.khrRate(propertyId))
      .then((found) => {
        if (operation === readingRate.current) setFx(found ?? null);
      })
      .catch(() => {
        if (operation === readingRate.current) setFx("failed");
      });
  }, [api, propertyId]);

  useEffect(() => {
    readRate();
  }, [readRate]);

  const readItems = useCallback(
    (id: string) => {
      const operation = ++reading.current;
      setItems(null);
      setItemsFailed(false);
      if (id === "") return;
      void api
        .payable(propertyId, id)
        .then((found) => {
          if (operation !== reading.current) return;
          setItems(found);
          // The late-payment card asks for its charge alone, with its amount, once.
          const only = found.find((item) => item.id === firstPick.current);
          firstPick.current = "";
          if (only !== undefined && id === initialCustomer) {
            setPicks(new Set([only.id]));
            setAmount((only.owed / 100).toFixed(2));
          }
        })
        .catch(() => {
          if (operation === reading.current) setItemsFailed(true);
        });
    },
    [api, propertyId],
  );

  useEffect(() => {
    readItems(customer);
  }, [customer, readItems]);

  // The dollar value of the typed amount; riel counts at the app rate.
  const typedRiel = currency === "KHR" ? rielOf(amount) : null;
  const cents =
    currency === "USD"
      ? centsOf(amount)
      : typedRiel === null || !rate
        ? null
        : centsForRiel(typedRiel, rate);
  const list = items ?? [];
  const plan = planFor(list, cents, picks);
  const payIssue: PayProblem | null =
    items === null ? null : payProblem(plan, cents);

  const showAmount = (value: number) => {
    if (currency === "USD") return (value / 100).toFixed(2);
    return rate ? String(rielFor(value, rate)) : "";
  };

  const chooseCustomer = (id: string) => {
    // Another Customer clears the amount, reference, note and ticks (owner, 13/10/2026).
    setCustomer(id);
    setKept(customers.find((entry) => entry.id === id));
    setAmount("");
    setReference("");
    setNote("");
    setPicks(null);
    setProblems(null);
    setOutcome(null);
  };

  const toggle = (item: PayableItem) => {
    const next = new Set(
      picks ?? plan.rows.filter((row) => row.on).map((row) => row.item.id),
    );
    if (next.has(item.id)) next.delete(item.id);
    else next.add(item.id);
    setPicks(next);
    // Ticking by hand sets the amount to the ticked total, in dollars or riel.
    setAmount(next.size === 0 ? "" : showAmount(pickedTotal(list, next)));
  };

  const fieldErrors = (): Field[] => {
    const found: Field[] = [];
    if (chosen === undefined) found.push("cust");
    if (cents === null) found.push("amt");
    if (method === undefined) found.push("method");
    const at = receivedAt(when);
    if (at === null || new Date(at).getTime() > Date.now() + 60_000)
      found.push("when");
    if (needsReference(method) && reference.trim() === "") found.push("ref");
    // Without the list of what the chosen Customer owes, nothing can be received (UX-45).
    if (payIssue !== null || (chosen !== undefined && items === null))
      found.push("payfor");
    return found;
  };

  // Only a press sets a mark. A mark goes as soon as the check of the press finds its field right
  // (UX-46). This looks after every draw, because a tick, the rate or the Method list can put a
  // field right too, and before the screen is painted. No clock draws the form again: "later than
  // now" goes at the next change.
  useLayoutEffect(() => {
    if (problems === null || problems.length === 0) return;
    const wrong = fieldErrors();
    const kept = problems.filter((name) => wrong.includes(name));
    if (kept.length === problems.length) return;
    // The focus is not lost with a line of the summary, or with the summary itself (UX-42).
    const box = summary.current;
    const active = document.activeElement;
    if (box !== null && active !== null && box.contains(active)) {
      const right = problems.filter((name) => !wrong.includes(name));
      const line = right.find(
        (name) => active.getAttribute("href") === `#${IDS[name]}`,
      );
      const field = line ?? right[0];
      if (kept.length === 0 && field !== undefined)
        document.getElementById(IDS[field])?.focus();
      else if (line !== undefined) box.focus();
    }
    setProblems(kept);
  });

  const check = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = fieldErrors();
    setProblems(found);
    if (found.length > 0) {
      setTimeout(() => summary.current?.focus(), 0);
      return;
    }
    setOutcome(null);
    setConfirming(true);
  };

  const input = (): ReceiveInput | null => {
    const at = receivedAt(when);
    if (
      chosen === undefined ||
      cents === null ||
      method === undefined ||
      at === null
    )
      return null;
    return {
      payer_customer_id: chosen.id,
      payment_method_id: method.id,
      received_at: at,
      evidence_reference: needsReference(method)
        ? reference.trim()
        : `Cash received, ${method.displayName}`,
      payer_intent_memo: note.trim() === "" ? null : note.trim(),
      amount:
        currency === "USD"
          ? { currency: "USD", minor_units: cents }
          : { currency: "KHR", minor_units: typedRiel ?? 0 },
      ...(currency === "KHR"
        ? {
            usd_accounting_amount: {
              currency: "USD" as const,
              minor_units: cents,
            },
          }
        : {}),
      pays: paysOf(plan),
    };
  };

  // Sign out closes the form, and its warning and its key are gone. So it asks first while a press
  // is being sent or may be saved, and names each payment that may be saved (DL-413).
  const beingSent = busy ? input() : null;
  const unclear = (unsettled?.presses ?? []).filter((press) => press.unclear);
  useNotSentGuard(
    done === null && (busy || unsettled !== null),
    unsettled?.saved === true
      ? pyt(language, "so_saved")
      : pyt(
          language,
          "so_not_known",
          pressNames(
            language,
            beingSent === null
              ? unclear
              : withPress(unclear, {
                  sent: JSON.stringify(beingSent),
                  body: beingSent,
                  payer: chosen?.name ?? "",
                  unclear: true,
                }),
          ),
        ),
    true,
  );

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = input();
    if (body === null || busy) return;
    const sent = JSON.stringify(body);
    // While an earlier press may be saved, changed values keep its key too: a new key would be a
    // second payment for the server (DL-413).
    if (
      identity.current === null ||
      (unsettled === null && identity.current.sent !== sent)
    )
      identity.current = { sent, key: crypto.randomUUID() };
    const { key } = identity.current;
    const press: Press = {
      sent,
      body,
      payer: chosen?.name ?? "",
      unclear: false,
    };
    const earlier = unsettled?.presses ?? [];
    const savedBefore = unsettled?.saved ?? false;

    const finish = (
      result: ReceiveResult,
      saved: Press,
      byEarlier: boolean,
    ) => {
      setDone({
        ...result,
        payer: saved.payer,
        byEarlier,
        notSaved: withPress(earlier, press).filter(
          (entry) => !sameMoney(entry, saved),
        ),
      });
      setUnsettled(null);
      setConfirming(false);
      onSaved();
    };

    // The server has just said that this key is stored with other values, so nothing sent with it
    // can save anything now. The press with the stored values gets the first answer again.
    const showSaved = async () => {
      for (const entry of earlier) {
        if (!entry.unclear || entry.sent === sent) continue;
        const result = await api
          .receive(propertyId, entry.body, key)
          .catch(() => null);
        if (result === null) continue;
        finish(result, entry, true);
        return;
      }
      setUnsettled({ presses: withPress(earlier, press), saved: true });
    };

    setBusy(true);
    setOutcome(null);
    void api
      .receive(propertyId, body, key)
      .then((result) => {
        finish(result, press, savedBefore);
      })
      .catch(async (error: unknown) => {
        if (!(error instanceof InvoiceClientError) || error.outcomeUnknown) {
          // Once one press is known to be saved, no other one can be.
          const presses = withPress(earlier, {
            ...press,
            unclear: !savedBefore,
          });
          setUnsettled({ presses, saved: savedBefore });
          // "The payment" is clear for one set of values only. With more, the warning names each
          // payment that may be saved.
          if (
            !savedBefore &&
            presses.filter((entry) => entry.unclear).length === 1
          )
            setOutcome("out_unknown");
          return;
        }
        if (unsettled !== null) {
          if (error.code === "IDEMPOTENCY_KEY_REUSED") {
            await showSaved();
            return;
          }
          setUnsettled({ ...unsettled, presses: withPress(earlier, press) });
        }
        if (error.code === "RECEIVE_PAYMENT_CHANGED") {
          // The list is read again and the app ticks oldest first from it.
          setOutcome(unsettled === null ? "out_changed" : "out_still_changed");
          setConfirming(false);
          setPicks(null);
          readItems(chosen?.id ?? "");
          return;
        }
        setOutcome(
          error.code === "RECEIVE_PAYMENT_TOO_MANY"
            ? "out_too_many"
            : error.code === "RECEIVE_PAYMENT_LEFT_WHILE_OWING"
              ? "pf_err_more"
              : error.code === "IDEMPOTENCY_KEY_REUSED"
                ? "out_reused"
                : unsettled === null
                  ? "out_refused"
                  : "out_still_refused",
        );
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const clear = () => {
    chooseCustomer("");
    setWhen(nowText(new Date()));
    if (unsettled === null) identity.current = null;
  };

  const money = (value: number) => usdFromCents(value);
  const amountText = () =>
    currency === "USD" || typedRiel === null
      ? money(cents ?? 0)
      : `${typedRiel.toLocaleString("en-US")} ៛ (${money(cents ?? 0)})`;
  const paidRows = plan.rows.filter((row) => row.on && row.pays > 0);
  const rowName = (item: PayableItem) =>
    item.kind === "INVOICE"
      ? item.category !== null && isCategory(item.category)
        ? `${item.invoiceNumber} · ${pyt(language, item.category)}`
        : item.invoiceNumber
      : pyt(language, "pfl_d", item.invoiceNumber);

  // The list of Customers could not be read again. Retry only reads; it sends nothing.
  const oldCustomers = (key: "customers_old" | "done_customers_old") =>
    customersOld && (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{pyt(language, key)}</p>
        {onRetryCustomers !== undefined && (
          <button className="ui-btn" onClick={onRetryCustomers} type="button">
            {pyt(language, "retry")}
          </button>
        )}
      </div>
    );

  // A list the person may not read: who is missing here, or has no name. Retry would not help.
  const noInvoices = data.invoiceList === "no_right";
  const noLeases = data.leaseList === "no_right";
  const noCustomers = data.customerList === "no_right";
  const notSeen = (noInvoices || noLeases || noCustomers) && (
    <div className="ui-notice" role="note">
      <Icon name="info" />
      <p>
        {pyt(
          language,
          // Without Invoices only the tenants are listed, and a Lease has the name of its tenant.
          noInvoices
            ? noLeases
              ? "no_right_nobody"
              : "no_right_invoices"
            : noLeases && noCustomers
              ? "no_right_both"
              : noLeases
                ? "no_right_leases"
                : "no_right_customers",
        )}
      </p>
    </div>
  );

  if (done !== null) {
    const paid = done.allocations
      .map((entry) =>
        entry.kind === "INVOICE"
          ? `${entry.invoiceNumber} (${money(entry.amount)})`
          : `${pyt(language, "pfl_d", entry.invoiceNumber)} (${money(entry.amount)})`,
      )
      .join(", ");
    const received =
      done.currency === "USD"
        ? money(done.usdCents)
        : `${done.receivedMinor.toLocaleString("en-US")} ៛`;
    const notSaved = pressNames(language, done.notSaved);
    return (
      <>
        <PageHeader title={pyt(language, "done_pay_t")} />
        <section className="ui-card">
          {done.byEarlier && (
            <div className="ui-notice warn" role="status">
              <Icon name="alert" />
              <p>
                {notSaved === ""
                  ? pyt(language, "done_earlier_same")
                  : pyt(language, "done_earlier", notSaved)}
              </p>
            </div>
          )}
          <div className="ui-notice ok" role="status">
            <Icon name="check" />
            <p>
              {done.allocations.length === 0
                ? pyt(
                    language,
                    done.credit > 0 ? "done_pay_credit_all" : "done_pay_kept",
                    received,
                    done.payer,
                    done.receiptNumber,
                  )
                : pyt(
                    language,
                    "done_pay_paid",
                    received,
                    done.payer,
                    done.receiptNumber,
                    paid,
                  )}
            </p>
          </div>
          {!done.byEarlier && notSaved !== "" && (
            <div className="ui-notice warn" role="status">
              <Icon name="alert" />
              <p>{pyt(language, "done_earlier_not", notSaved)}</p>
            </div>
          )}
          {done.allocations.length > 0 && done.credit > 0 && (
            <div className="ui-notice ok" role="note">
              <Icon name="check" />
              <p>{pyt(language, "done_credit", money(done.credit))}</p>
            </div>
          )}
          {done.allocations.length > 0 && done.left > 0 && (
            <div className="ui-notice warn" role="note">
              <Icon name="alert" />
              <p>{pyt(language, "pf_left", money(done.left))}</p>
            </div>
          )}
          {oldCustomers("done_customers_old")}
          <div className="ui-actions">
            <a
              className="ui-btn"
              href={hashForPage("payments", `receipt:${done.paymentId}`)}
            >
              <Icon name="invoice" />
              {pyt(language, "view_receipt")}
            </a>
            <a className="ui-btn" href={hashForPage("payments")}>
              {pyt(language, "back")}
            </a>
            <button
              className="ui-btn primary"
              onClick={() => {
                setDone(null);
                clear();
              }}
              type="button"
            >
              <Icon name="payments" />
              {pyt(language, "done_again")}
            </button>
          </div>
        </section>
      </>
    );
  }

  const head = (
    <PageHeader
      back={<BackLink language={language} parent="payments" />}
      summary={pyt(language, "rp_intro")}
      title={pyt(language, "rp_title")}
    />
  );
  // Nobody can be chosen, so a form could never be sent (UI-016). A form with a chosen Customer or
  // with a payment that may be saved stays.
  if (noInvoices && noLeases && customers.length === 0 && unsettled === null)
    return (
      <>
        {head}
        {notSeen}
      </>
    );

  // What the last press did. While an earlier press may be saved, that comes first, on the form
  // and in the confirm step (UX-45, DL-413).
  const words: string[] = [];
  if (unsettled !== null && outcome !== "out_unknown")
    words.push(
      unsettled.saved
        ? pyt(language, "out_reused")
        : pyt(language, "out_not_known", pressNames(language, unclear)),
    );
  if (outcome !== null)
    words.push(
      outcome === "pf_err_more"
        ? pyt(language, "pf_err_more", money(plan.rest))
        : pyt(language, outcome),
    );
  const pressNotice = words.length > 0 && (
    <div
      className="ui-notice warn"
      ref={message}
      role="alert"
      tabIndex={confirming ? undefined : -1}
    >
      <Icon name="alert" />
      <div>
        {words.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </div>
    </div>
  );

  const shown = new Set(problems ?? []);
  const errorText = (name: Field): string => {
    switch (name) {
      case "cust":
        return pyt(language, "err_cust");
      case "amt":
        if (currency === "KHR" && rate === null)
          return pyt(language, "err_rate");
        // A wrong riel amount comes before a missing rate: it can be put right now.
        if (typedRiel !== null && rate === undefined)
          return pyt(
            language,
            fx === "failed" ? "err_rate_failed" : "err_rate_loading",
          );
        if (currency === "KHR" && typedRiel !== null && rate) {
          const lower = Math.floor((typedRiel * 100) / rate);
          return pyt(
            language,
            "err_riel_grid",
            typedRiel.toLocaleString("en-US"),
            rielFor(lower, rate).toLocaleString("en-US"),
            money(lower),
            rielFor(lower + 1, rate).toLocaleString("en-US"),
            money(lower + 1),
          );
        }
        return pyt(
          language,
          currency === "USD" ? "err_amount" : "err_amount_khr",
        );
      case "method":
        return pyt(language, "err_method");
      case "when":
        return receivedAt(when) === null
          ? pyt(language, "err_when")
          : pyt(language, "err_future");
      case "ref":
        return pyt(language, "err_ref");
      case "payfor":
        if (items === null)
          return pyt(
            language,
            itemsFailed ? "pf_err_failed" : "pf_err_loading",
          );
        return payIssue === null
          ? ""
          : payIssue.kind === "pick"
            ? pyt(language, "pf_err_pick")
            : payIssue.kind === "more"
              ? pyt(language, "pf_err_more", money(payIssue.rest))
              : payIssue.item.kind === "INVOICE"
                ? pyt(language, "pf_err_zero", payIssue.item.invoiceNumber)
                : pyt(language, "pf_err_zero_l", payIssue.item.invoiceNumber);
    }
  };
  const error = (name: Field) =>
    shown.has(name) && (
      <p className="ui-error" id={`${IDS[name]}-err`}>
        <Icon name="alert" small />
        <span>{errorText(name)}</span>
      </p>
    );
  const describedBy = (name: Field, help: boolean) =>
    [help ? `${IDS[name]}-help` : "", shown.has(name) ? `${IDS[name]}-err` : ""]
      .filter(Boolean)
      .join(" ") || undefined;
  const label = (name: Field, key: PaymentsTextKey, required = true) => (
    <label htmlFor={IDS[name]}>
      {pyt(language, key)}
      <span className="req">
        {pyt(language, required ? "required" : "optional")}
      </span>
    </label>
  );

  const payFor = (): ReactNode => {
    if (chosen === undefined)
      return <p className="ui-small ui-muted">{pyt(language, "pf_nocust")}</p>;
    if (itemsFailed)
      return (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{pyt(language, "failed")}</p>
          <button
            className="ui-btn"
            onClick={() => {
              readItems(chosen.id);
            }}
            type="button"
          >
            {pyt(language, "retry")}
          </button>
        </div>
      );
    if (items === null)
      return (
        <p className="ui-muted" role="status">
          {pyt(language, "loading")}
        </p>
      );
    if (list.length === 0)
      return <p className="ui-small">{pyt(language, "pf_none")}</p>;
    const late = list.some((item) => item.kind === "LATE_PAYMENT_CHARGE");
    return (
      <>
        <p className="help">
          {pyt(language, plan.auto ? "pf_help" : "pf_help_own")}
          {late ? ` ${pyt(language, "pfl_hint")}` : ""}
        </p>
        <div className="ui-pf-list">
          {plan.rows.map((row, index) => (
            <label
              className={`ui-pf-row${row.item.kind === "INVOICE" ? "" : " late"}`}
              key={row.item.id}
            >
              <input
                aria-describedby={
                  shown.has("payfor") ? `${IDS.payfor}-err` : undefined
                }
                checked={row.on}
                id={index === 0 ? IDS.payfor : undefined}
                onChange={() => {
                  toggle(row.item);
                }}
                type="checkbox"
              />
              <span className="ui-pf-name">
                {row.item.kind === "INVOICE" ? (
                  <>
                    <b className="ui-num">{row.item.invoiceNumber}</b>
                    {row.item.category !== null && isCategory(row.item.category)
                      ? ` · ${pyt(language, row.item.category)}`
                      : ""}
                    <small className="ui-num">
                      {pyt(language, "due_on")} {dayText(row.item.dueDate)} ·{" "}
                      {pyt(language, "pf_owed", money(row.item.owed))}
                    </small>
                  </>
                ) : (
                  <>
                    <b>{pyt(language, "pfl_row")}</b>
                    <small className="ui-num">
                      {pyt(
                        language,
                        "pfl_on",
                        row.item.invoiceNumber,
                        money(row.item.owed),
                      )}
                    </small>
                  </>
                )}
              </span>
              <span className="ui-pf-pays ui-num">
                {row.on && cents !== null
                  ? pyt(language, "pf_pays", money(row.pays))
                  : ""}
              </span>
            </label>
          ))}
          <div className="ui-pf-foot">
            {!plan.auto && (
              <button
                className="ui-btn link"
                onClick={() => {
                  setPicks(null);
                }}
                type="button"
              >
                {pyt(language, "pf_oldest")}
              </button>
            )}
            <span className="ui-small" role="status">
              {cents === null
                ? pyt(language, "pf_amt_first")
                : plan.rest === 0
                  ? pyt(language, "pf_all_used")
                  : plan.more
                    ? pyt(language, "pf_left_more", money(plan.rest))
                    : pyt(language, "pf_left_credit", money(plan.rest))}
            </span>
          </div>
        </div>
      </>
    );
  };

  // The dollar value typed, or the riel typed with its dollar value, for the rate card.
  const side = (
    <>
      {chosen !== undefined && payerCard !== undefined && (
        <PayerCard
          customerId={chosen.id}
          data={data}
          headingId="rp-cust-card"
          key={chosen.id}
          language={language}
          propertyId={propertyId}
          reads={payerCard}
          today={todayInPhnomPenh(now)}
        />
      )}
      <RielRateCard
        items={list}
        language={language}
        onRetry={readRate}
        rate={fx}
        toRiel={rielFor}
        typedCents={currency === "USD" ? cents : null}
        typedRiel={
          currency === "KHR" && typedRiel !== null
            ? { riel: typedRiel, cents }
            : null
        }
        when={
          fx === "failed" || fx?.at === undefined ? null : momentText(fx.at)
        }
      />
    </>
  );

  return (
    <>
      {head}
      {oldCustomers("customers_old")}
      {notSeen}
      <FormLayout
        className="ui-pageform"
        label={pyt(language, "rp_title")}
        main={
          <div className="ui-card ui-form">
            {!confirming && pressNotice}
            {problems !== null && problems.length > 0 && (
              <div
                className="ui-notice err"
                ref={summary}
                role="alert"
                tabIndex={-1}
              >
                <Icon name="alert" />
                <div>
                  <b>{pyt(language, "err_sum", problems.length)}</b>
                  <ul>
                    {problems.map((name) => (
                      <li key={name}>
                        <a
                          href={`#${IDS[name]}`}
                          onClick={(event) => {
                            event.preventDefault();
                            document.getElementById(IDS[name])?.focus();
                          }}
                        >
                          {errorText(name)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            <FieldGrid>
              <FullRow>
                <div className="ui-field">
                  {label("cust", "f_customer")}
                  <select
                    aria-describedby={describedBy("cust", false)}
                    aria-invalid={shown.has("cust")}
                    id={IDS.cust}
                    onChange={(event) => {
                      chooseCustomer(event.currentTarget.value);
                    }}
                    value={customer}
                  >
                    <option value="">{pyt(language, "f_choose")}</option>
                    {customers.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.unit === ""
                          ? entry.name
                          : `${entry.name} · ${entry.unit}`}
                      </option>
                    ))}
                  </select>
                  {error("cust")}
                </div>
              </FullRow>
              <div className="ui-field">
                <span className="lbl" id="rp-cur">
                  {pyt(language, "f_currency")}
                </span>
                <div aria-labelledby="rp-cur" className="ui-seg" role="group">
                  {(["USD", "KHR"] as const).map((value) => (
                    <button
                      aria-pressed={currency === value}
                      key={value}
                      onClick={() => {
                        setCurrency(value);
                        setAmount("");
                        setPicks(null);
                      }}
                      type="button"
                    >
                      {value === "USD" ? "$" : "៛"}{" "}
                      {pyt(language, value === "USD" ? "cur_USD" : "cur_KHR")}
                    </button>
                  ))}
                </div>
              </div>
              <div className="ui-field">
                {label("amt", "f_amount")}
                <div className="ui-money">
                  <span aria-hidden="true">
                    {currency === "USD" ? "$" : "៛"}
                  </span>
                  <input
                    aria-describedby={describedBy("amt", currency === "KHR")}
                    aria-invalid={shown.has("amt")}
                    autoComplete="off"
                    id={IDS.amt}
                    inputMode={currency === "USD" ? "decimal" : "numeric"}
                    onChange={(event) => {
                      setAmount(event.currentTarget.value);
                    }}
                    value={amount}
                  />
                </div>
                {currency === "KHR" && (
                  <p className="help" id={`${IDS.amt}-help`}>
                    {rate
                      ? `${pyt(language, "fx_system")}: ${rate.toLocaleString("en-US")} ៛ = $1.00 · ${pyt(language, "fx_usd")}: ${cents === null ? "—" : money(cents)}`
                      : fx === "failed"
                        ? pyt(language, "failed")
                        : rate === null
                          ? pyt(language, "err_rate")
                          : pyt(language, "loading")}
                  </p>
                )}
                {error("amt")}
              </div>
              <div className="ui-field">
                {methods === "failed" ? (
                  <>
                    {/* Not a label: it would name Retry, which carries the field's id. */}
                    <span className="lbl">
                      {pyt(language, "f_method")}
                      <span className="req">{pyt(language, "required")}</span>
                    </span>
                    <ReadFailed
                      language={language}
                      onRetry={readMethods}
                      retryId={IDS.method}
                    />
                  </>
                ) : (
                  <>
                    {label("method", "f_method")}
                    <select
                      aria-describedby={describedBy("method", false)}
                      aria-invalid={shown.has("method")}
                      disabled={methods === null}
                      id={IDS.method}
                      onChange={(event) => {
                        setMethodId(event.currentTarget.value);
                      }}
                      value={methodId}
                    >
                      {methods === null ? (
                        <option value="">{pyt(language, "loading")}</option>
                      ) : (
                        methods.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.displayName}
                          </option>
                        ))
                      )}
                    </select>
                  </>
                )}
                {error("method")}
              </div>
              <div className="ui-field">
                {label("when", "f_when")}
                <input
                  aria-describedby={describedBy("when", true)}
                  aria-invalid={shown.has("when")}
                  autoComplete="off"
                  className="ui-num"
                  id={IDS.when}
                  onChange={(event) => {
                    setWhen(event.currentTarget.value);
                  }}
                  value={when}
                />
                <p className="help" id={`${IDS.when}-help`}>
                  {pyt(language, "f_when_help")}
                </p>
                {error("when")}
              </div>
              {needsReference(method) && (
                <div className="ui-field">
                  {label("ref", "f_ref")}
                  <input
                    aria-describedby={describedBy("ref", false)}
                    aria-invalid={shown.has("ref")}
                    autoComplete="off"
                    id={IDS.ref}
                    maxLength={500}
                    onChange={(event) => {
                      setReference(event.currentTarget.value);
                    }}
                    value={reference}
                  />
                  {error("ref")}
                </div>
              )}
              <div className="ui-field">
                <label htmlFor="rp-note">
                  {pyt(language, "f_note")}
                  <span className="req">{pyt(language, "optional")}</span>
                </label>
                <input
                  aria-describedby="rp-note-help"
                  autoComplete="off"
                  id="rp-note"
                  maxLength={2000}
                  onChange={(event) => {
                    setNote(event.currentTarget.value);
                  }}
                  value={note}
                />
                <p className="help" id="rp-note-help">
                  {pyt(language, "f_note_help")}
                </p>
              </div>
              <FullRow>
                {/* With no tick box to go to, the summary's line leads to the group itself. It
                    keeps its tabIndex, so the focus stays when the list arrives (UX-42). */}
                <fieldset
                  aria-describedby={
                    list.length === 0 ? describedBy("payfor", false) : undefined
                  }
                  aria-invalid={shown.has("payfor")}
                  className="ui-payfor"
                  id={list.length === 0 ? IDS.payfor : undefined}
                  tabIndex={-1}
                >
                  <legend>{pyt(language, "pf_t")}</legend>
                  {payFor()}
                  {error("payfor")}
                </fieldset>
              </FullRow>
              <FullRow>
                <div className="ui-actions">
                  <button className="ui-btn" onClick={clear} type="button">
                    {pyt(language, "clear")}
                  </button>
                  <button className="ui-btn primary" type="submit">
                    <Icon name="check" />
                    {pyt(language, "rp_submit")}
                  </button>
                </div>
              </FullRow>
            </FieldGrid>
          </div>
        }
        onSubmit={check}
        side={side}
      />
      {confirming && chosen !== undefined && cents !== null && (
        <Dialog
          busy={busy}
          closeLabel={pyt(language, "cancel")}
          onClose={() => {
            setConfirming(false);
            // The reason of the last press goes; that a press may be saved stays on the form.
            setOutcome(null);
          }}
          onSubmit={save}
          submitLabel={pyt(language, "rp_submit")}
          title={pyt(language, "dlg_pay_t")}
        >
          <dl className="ui-kv">
            <dt>{pyt(language, "f_customer")}</dt>
            <dd>
              {chosen.unit === ""
                ? chosen.name
                : `${chosen.name} · ${chosen.unit}`}
            </dd>
            <dt>{pyt(language, "f_amount")}</dt>
            <dd className="ui-num">{amountText()}</dd>
            <dt>{pyt(language, "f_method")}</dt>
            <dd>{method?.displayName ?? ""}</dd>
            <dt>{pyt(language, "f_when")}</dt>
            <dd className="ui-num">{when.trim()}</dd>
            <dt>{pyt(language, "rc_matched_to")}</dt>
            <dd>
              {paidRows.length === 0 ? (
                pyt(language, "pf_kept", money(cents))
              ) : (
                <ul className="ui-plain">
                  {paidRows.map((row) => (
                    <li key={row.item.id}>
                      {rowName(row.item)}:{" "}
                      <span className="ui-num">{money(row.pays)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
            {paidRows.length > 0 && plan.rest > 0 && (
              <>
                <dt>{pyt(language, "pf_left_t")}</dt>
                <dd>
                  <span className="ui-num">{money(plan.rest)}</span> ·{" "}
                  {pyt(language, "pf_ask")}
                </dd>
              </>
            )}
          </dl>
          <p>{pyt(language, "dlg_pay_c")}</p>
          <p className="ui-small ui-muted">{pyt(language, "pf_two")}</p>
          {pressNotice}
        </Dialog>
      )}
    </>
  );
}

const CATEGORIES = [
  "RENT",
  "UTILITIES",
  "SERVICE_CHARGES",
  "MISCELLANEOUS_CHARGES",
  "DAMAGE_CHARGES",
  "SHORT_STAY",
  "SHORT_STAY_DAMAGE",
  "PRODUCTS",
  "LATE_PAYMENT",
] as const;

function isCategory(value: string): value is (typeof CATEGORIES)[number] {
  return (CATEGORIES as readonly string[]).includes(value);
}
