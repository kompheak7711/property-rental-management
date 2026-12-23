// General Ledger phase 6 step 6 part 4 (mock-up v76, app26 vFassets): Office › Ledger tab Fixed
// assets. Items of the Asset limit or more; the app makes the depreciation entry at the end of
// each month. Adding an item records an Expense on an asset account (expenses.record): the
// server adds it to the register with the years from Business rules. Other years are set after
// with ledger.fixed_assets. The server checks everything again.

import "../shell/screens.css";

import { type FormEvent, useCallback, useEffect, useState } from "react";

import { centsFromText } from "../products/productsClient";
import { DateInput } from "../shell/DateInput";
import { dayText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { Chip, Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type AssetRegister,
  type AssetsApi,
  assetsApi as defaultAssetsApi,
  type FixedAsset,
} from "./assetsClient";
import {
  amountText,
  BillField,
  billProblem,
  billSent,
  rielToCents,
  sendWithBill,
  useBill,
} from "./BillField";
import { LedgerError } from "./ledgerClient";
import { accountName, money, useRead, Waiting } from "./LedgerPage";
import {
  type SpendingApi,
  type SpendingForm,
  spendingApi as defaultSpendingApi,
} from "./spendingClient";
import {
  aboveLimit,
  afterSave,
  BigExpenseNote,
  bigExpenseLabel,
  savedText,
} from "./spendingParts";
import {
  addDays,
  AmountField,
  Done,
  Failure,
  FieldError,
  pick,
  SupplierField,
  supplierId,
  useBusy,
  useKeptFocus,
  useSave,
} from "./parts";
import { lt, monthLabel } from "./text";
import { PageHeader } from "../shell/layouts";

export interface FixedAssetsPageProps {
  language: Language;
  propertyId: string;
  active: boolean;
  capabilities: ReadonlySet<string> | null;
  api?: AssetsApi;
  spendingApi?: SpendingApi;
}

const ASSET_ACCOUNTS = ["1520", "1530", "1510"] as const;
const PAID_FROM = ["1020", "1010", "1030"] as const;
const LATER = "LATER";

/** The data that Add fixed asset was opened with. A read of the page never takes the dialog away, and
 * never changes what a second press sends (DL-397). */
interface Opened {
  data: AssetRegister;
  form: SpendingForm;
}

/** The same for "Sold or thrown away", which sends no key. */
interface Leaving {
  item: FixedAsset;
  form: SpendingForm;
}

/** `useRead` that also says if its data is the answer of the newest read that has started. Until
 * then Add fixed asset cannot be opened with the older data (DL-397). */
function useNewestRead<T>(
  active: boolean,
  read: () => Promise<T>,
): ReturnType<typeof useRead<T>> & { upToDate: boolean } {
  const [newest, setNewest] = useState<symbol | null>(null);
  const readRound = useCallback(async () => {
    const round = Symbol();
    setNewest(round);
    return { value: await read(), round };
  }, [read]);
  const answer = useRead(active, readRound);
  return {
    ...answer,
    data: answer.data?.value ?? null,
    upToDate: answer.data?.round === newest,
  };
}

/** The last day of the month after the one of `day`: the first depreciation entry. */
function firstDepreciation(day: string): string {
  const [year = 0, month = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
}

export function FixedAssetsPage({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultAssetsApi,
  spendingApi = defaultSpendingApi,
}: FixedAssetsPageProps) {
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);
  const canAdd = may("expenses.record");
  // DL-376: only the Owner marks an item sold or thrown away.
  const canDispose = may("ledger.fixed_assets");
  const needsForm = canAdd || canDispose;
  const read = useCallback(() => api.read(propertyId), [api, propertyId]);
  const answer = useNewestRead<AssetRegister>(
    active && propertyId !== "",
    read,
  );
  const readForm = useCallback(
    () => spendingApi.form(propertyId),
    [spendingApi, propertyId],
  );
  const form = useNewestRead<SpendingForm>(
    active && needsForm && propertyId !== "",
    readForm,
  );
  const [adding, setAdding] = useState<Opened | null>(null);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  /** How many items this page has taken off the books. */
  const [left, setLeft] = useState(0);
  const [done, setDone] = useState<string | null>(null);
  const { region, keepFocus } = useKeptFocus();
  const shutAdding = () => {
    keepFocus();
    setAdding(null);
  };
  // After no clear answer the save may be in the books, so the old register goes until it is read
  // (DL-395).
  const readAgain = () => {
    answer.startOver();
    form.reload();
  };
  // `Dialog` gives the focus back to the button of the item, which goes when the new register is
  // read. So after that save the region takes the focus from it. This runs after `Dialog` is gone.
  useEffect(() => {
    if (left > 0) region.current?.focus({ preventScroll: true });
  }, [left, region]);
  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "no_property")}</p>
      </div>
    );
  }
  const data = answer.data;
  const formData = form.data;
  return (
    <>
      <PageHeader
        actions={
          canAdd && (
            <button
              className="ui-btn primary"
              disabled={!answer.upToDate || !form.upToDate}
              onClick={() => {
                if (data === null || formData === null) return;
                setDone(null);
                setAdding({ data, form: formData });
              }}
              aria-label={lt(language, "fa_new")}
              title={lt(language, "fa_new")}
              type="button"
            >
              <Icon name="plus" small />
              {lt(language, "b_asset")}
            </button>
          )
        }
        summary={lt(language, "hd_fassets")}
      />
      <Done text={done} />
      {needsForm && data !== null && formData === null && (
        <Waiting
          failed={form.failed}
          failedText="form_failed"
          language={language}
          onRetry={() => {
            keepFocus();
            form.reload();
          }}
        />
      )}
      <section
        aria-label={lt(language, "fa_list")}
        className="ui-card"
        ref={region}
        tabIndex={-1}
      >
        {data === null ? (
          <Waiting
            failed={answer.failed}
            language={language}
            onRetry={() => {
              keepFocus();
              answer.reload();
              if (form.failed) form.reload();
            }}
          />
        ) : (
          <Register
            data={data}
            language={language}
            onDispose={
              canDispose && formData !== null
                ? (item) => {
                    setDone(null);
                    setLeaving({ item, form: formData });
                  }
                : undefined
            }
          />
        )}
      </section>
      {leaving !== null && (
        <DisposeDialog
          api={api}
          form={leaving.form}
          item={leaving.item}
          language={language}
          onClose={(notKnown) => {
            keepFocus();
            setLeaving(null);
            if (notKnown) readAgain();
          }}
          onSaved={(text) => {
            setLeaving(null);
            setLeft((count) => count + 1);
            setDone(text);
            answer.reload();
          }}
          propertyId={propertyId}
        />
      )}
      {adding !== null && (
        <AddAssetDialog
          api={api}
          canSetYears={may("ledger.fixed_assets")}
          overLimit={may("expenses.approve_over_limit")}
          data={adding.data}
          form={adding.form}
          language={language}
          onClose={(notKnown) => {
            shutAdding();
            if (notKnown) readAgain();
          }}
          onSaved={(text) => {
            shutAdding();
            setDone(text);
            answer.reload();
            form.reload();
          }}
          propertyId={propertyId}
          spendingApi={spendingApi}
        />
      )}
    </>
  );
}

function Register({
  language,
  data,
  onDispose,
}: {
  language: Language;
  data: AssetRegister;
  /** DL-376: the Owner's "Sold or thrown away" on an item in use. */
  onDispose?: (item: FixedAsset) => void;
}) {
  const items = data.assets.filter((item) => item.status !== "VOID");
  // An item sold or thrown away is out of the books: no cost and no value left.
  const cost = items
    .filter((item) => item.disposal === null)
    .reduce((sum, item) => sum + item.cost_cents, 0);
  const soFar = items.reduce((sum, item) => sum + item.depreciation_cents, 0);
  const matches = soFar === data.accumulated_cents;
  const last = data.last_depreciation;
  return (
    <>
      <h2>
        {lt(language, "fa_list")}{" "}
        <span className="ui-count ui-num">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="ui-muted">{lt(language, "fa_none")}</p>
      ) : (
        <div className="ui-tablewrap">
          {/* T37 (UX-47): the long headings wrap on a desktop and the item name wraps, so the
              table fits its box at 1440 px. */}
          <table className="ui-table ui-thwrap">
            <thead>
              <tr>
                <th scope="col">{lt(language, "no")}</th>
                <th scope="col">{lt(language, "fa_item")}</th>
                <th className="r" scope="col">
                  {lt(language, "fa_cost")}
                </th>
                <th className="r" scope="col">
                  {lt(language, "fa_life")}
                </th>
                <th className="r" scope="col">
                  {lt(language, "fa_mon")}
                </th>
                <th className="r" scope="col">
                  {lt(language, "fa_sofar")}
                </th>
                <th className="r" scope="col">
                  {lt(language, "fa_now")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <span className="ui-num">{item.asset_number}</span>
                    <span className="ui-sub2 ui-num">
                      {dayText(item.bought_on)}
                    </span>
                  </td>
                  <td className="wrap">
                    {item.item}
                    {item.unit_number !== null && (
                      <span className="ui-sub2">
                        <b>{lt(language, "er_unit")}</b> {item.unit_number}
                      </span>
                    )}
                    <span className="ui-sub2">
                      {item.account_code} ·{" "}
                      {accountName(language, {
                        name_en: item.account_name,
                        name_km: item.account_name_km,
                      })}
                    </span>
                    {item.from_opening && (
                      <span className="ui-sub2">
                        {lt(language, "fa_opening")}
                      </span>
                    )}
                    {item.disposal !== null && (
                      <span className="ui-sub2">
                        <Chip icon="check" tone="neutral">
                          {item.disposal.received_cents > 0
                            ? lt(
                                language,
                                "fd_sold",
                                dayText(item.disposal.disposed_on),
                                money(item.disposal.received_cents),
                              )
                            : lt(
                                language,
                                "fd_thrown",
                                dayText(item.disposal.disposed_on),
                              )}
                        </Chip>
                      </span>
                    )}
                    {onDispose !== undefined && item.status === "IN_USE" && (
                      <span className="ui-sub2">
                        <button
                          className="ui-btn danger"
                          onClick={() => {
                            onDispose(item);
                          }}
                          aria-label={lt(language, "fd_t", item.item)}
                          type="button"
                        >
                          {lt(language, "fd_btn")}
                        </button>
                      </span>
                    )}
                    {item.request_number !== null && (
                      <span className="ui-sub2">
                        {lt(language, "er_from_req")}{" "}
                        <a
                          className="ui-num"
                          href={hashForPage("exreqs", item.request_number)}
                        >
                          {item.request_number}
                        </a>
                      </span>
                    )}
                  </td>
                  <td className="r ui-num">{money(item.cost_cents)}</td>
                  <td className="r">
                    {item.useful_life_years === null
                      ? lt(language, "fa_land")
                      : lt(
                          language,
                          "fa_years",
                          String(item.useful_life_years),
                        )}
                  </td>
                  <td className="r ui-num">{money(item.monthly_cents)}</td>
                  <td className="r ui-num">{money(item.depreciation_cents)}</td>
                  <td className="r ui-num">{money(item.value_cents)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={2} scope="row">
                  {lt(language, "total")}
                </th>
                <td className="r ui-num">{money(cost)}</td>
                <td />
                <td />
                <td className="r ui-num">{money(soFar)}</td>
                <td className="r ui-num">{money(cost - soFar)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p>
        {matches ? (
          <Chip icon="check" tone="ok">
            {lt(language, "ok")}
          </Chip>
        ) : (
          <Chip icon="alert" tone="err">
            {lt(language, "bad")}
          </Chip>
        )}{" "}
        {lt(language, "fa_check", money(data.accumulated_cents))}
      </p>
      <p className="ui-muted">
        <Icon name="info" small />{" "}
        {lt(language, "fa_note", money(data.asset_limit_cents ?? 0))}
        {last !== null && (
          <>
            {" "}
            <EntryLink
              language={language}
              month={monthLabel(language, last.entry_date)}
              number={last.entry_number}
            />
          </>
        )}
      </p>
    </>
  );
}

/** The month before the one of `day`, as "February 2027": depreciation stops at its end. */
function monthBefore(language: Language, day: string): string {
  const [year = 0, month = 1] = day.split("-").map(Number);
  const end = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  return monthLabel(language, end);
}

function DisposeDialog({
  language,
  propertyId,
  item,
  form,
  api,
  onClose,
  onSaved,
}: {
  language: Language;
  propertyId: string;
  item: FixedAsset;
  form: SpendingForm;
  api: AssetsApi;
  /** `notKnown`: the item may be off the books, so the page must be read again. */
  onClose: (notKnown: boolean) => void;
  onSaved: (text: string) => void;
}) {
  const work = useBusy(language);
  const into = PAID_FROM.map((code) =>
    form.money_accounts.find((account) => account.code === code),
  ).filter((account) => account !== undefined);
  const [day, setDay] = useState(form.today);
  const [received, setReceived] = useState("0");
  const [to, setTo] = useState(pick(into, "1010"));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const cents = received.trim() === "" ? 0 : centsFromText(received);
  const sold = cents !== null && cents > 0;
  const gain = cents === null ? null : cents - item.value_cents;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: Record<string, string | null> = {};
    if (day === "" || day < item.bought_on || day > form.today)
      found.day = lt(language, "fd_e_day");
    if (cents === null) found.money = lt(language, "fd_e_money");
    if (sold && to === "") found.into = lt(language, "fd_e_into");
    if (reason.trim() === "") found.why = lt(language, "fd_e_why");
    setErrors(found);
    if (Object.keys(found).length > 0 || cents === null) return;
    work.run(
      () =>
        api.dispose(propertyId, item.id, {
          disposed_on: day,
          received_cents: cents,
          received_into: sold ? to : null,
          reason: reason.trim(),
        }),
      () => {
        onSaved(lt(language, "fd_saved", item.asset_number));
      },
    );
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
      submitLabel={lt(language, sold ? "fd_sold_b" : "fd_thrown_b")}
      aria-label={lt(language, "fd_t", item.item)}
      title={lt(language, "fd_t", `${item.item} · ${item.asset_number}`)}
    >
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="fd-d">
            {lt(language, "fd_day")}
            <span className="req">{lt(language, "required")}</span>
          </label>
          <DateInput
            calendarLabel={lt(language, "fd_day")}
            id="fd-d"
            language={language}
            onChange={setDay}
            required
            value={day}
          />
          <FieldError id="fd-d-e" text={errors.day ?? null} />
        </div>
        <AmountField
          error={errors.money ?? null}
          id="fd-m"
          label={lt(language, "fd_money")}
          language={language}
          onChange={setReceived}
          value={received}
        />
      </div>
      {sold && (
        <div className="ui-field">
          <label htmlFor="fd-to">{lt(language, "fd_into")}</label>
          <select
            id="fd-to"
            onChange={(event) => {
              setTo(event.target.value);
            }}
            value={to}
          >
            {into.map((choice) => (
              <option key={choice.code} value={choice.code}>
                {choice.code} · {accountName(language, choice)}
              </option>
            ))}
          </select>
          <FieldError id="fd-to-e" text={errors.into ?? null} />
        </div>
      )}
      <div className="ui-field">
        <label htmlFor="fd-why">
          {lt(language, "reason")}
          <span className="req">{lt(language, "required")}</span>
        </label>
        <input
          aria-describedby={errors.why ? "fd-why-e" : undefined}
          autoComplete="off"
          id="fd-why"
          maxLength={500}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          value={reason}
        />
        <FieldError id="fd-why-e" text={errors.why ?? null} />
      </div>
      <div aria-live="polite" className="ui-notice" role="status">
        <Icon name="info" />
        <p>
          {lt(language, "fd_sum", money(item.value_cents), money(cents ?? 0))}{" "}
          {gain !== null &&
            gain !== 0 &&
            lt(
              language,
              gain > 0 ? "fd_gain" : "fd_loss",
              money(Math.abs(gain)),
            )}{" "}
          {day !== "" && lt(language, "fd_stop", monthBefore(language, day))}
        </p>
      </div>
      <Failure text={work.failure} />
    </Dialog>
  );
}

/** "Last depreciation entry: October 2026, JE…." with the entry as a link. */
function EntryLink({
  language,
  month,
  number,
}: {
  language: Language;
  month: string;
  number: string;
}) {
  const [before = "", after = ""] = lt(
    language,
    "fa_last",
    month,
    "\u0000",
  ).split("\u0000");
  return (
    <>
      {before}
      {/* "ui-no" gives the link in this sentence its 44 px pressable area (DL-342). */}
      <a className="ui-no ui-num" href={hashForPage("journal", number)}>
        {number}
      </a>
      {after}
    </>
  );
}

function AddAssetDialog({
  language,
  propertyId,
  data,
  form,
  canSetYears,
  overLimit,
  api,
  spendingApi,
  onClose,
  onSaved,
}: {
  language: Language;
  propertyId: string;
  data: AssetRegister;
  form: SpendingForm;
  canSetYears: boolean;
  /** DL-373: the Owner posts above the Expense limit with a note; others send it to the Owner. */
  overLimit: boolean;
  api: AssetsApi;
  spendingApi: SpendingApi;
  /** `notKnown`: the item may be saved, so the page must be read again. */
  onClose: (notKnown: boolean) => void;
  onSaved: (text: string) => void;
}) {
  const work = useSave(language);
  const limit = data.asset_limit_cents ?? form.asset_limit_cents ?? 0;
  const accounts = ASSET_ACCOUNTS.map((code) =>
    form.accounts.find((item) => item.code === code),
  ).filter((item) => item !== undefined);
  const payFrom = PAID_FROM.map((code) =>
    form.money_accounts.find((item) => item.code === code),
  ).filter((item) => item !== undefined);
  const ruleYears = (code: string) => data.years[code] ?? null;
  const [item, setItem] = useState("");
  const [account, setAccount] = useState(pick(accounts, "1520"));
  const [unit, setUnit] = useState("");
  const [day, setDay] = useState(form.today);
  const [cost, setCost] = useState("");
  const [years, setYears] = useState(String(ruleYears(account) ?? ""));
  // An earlier press sent years of its own, so the item may no longer have those of the rule.
  const [yearsSent, setYearsSent] = useState(false);
  const [from, setFrom] = useState(pick(payFrom, "1020"));
  const [supplier, setSupplier] = useState("");
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const cents = centsFromText(cost);
  const [note, setNote] = useState("");
  const big = aboveLimit(cents, form.expense_limit_cents);
  const wholeYears = /^\d+$/.test(years.trim()) ? Number(years.trim()) : null;
  const later = from === LATER;
  // Accountant AI (DL-281): a bought asset keeps its bill too; the AI may read it.
  const { bill, setBill, warn, sameBill } = useBill({
    currency: "USD",
    amount: cents,
    supplier: later ? supplier : null,
    day,
  });
  const hint =
    cents !== null && wholeYears !== null && wholeYears > 0 && day !== ""
      ? lt(
          language,
          "fa_new_m",
          money(Math.floor(cents / (wholeYears * 12))),
          dayText(firstDepreciation(day)),
        )
      : lt(language, "fa_new_n", money(limit));

  /** Sets the typed years when the stored item has others. `added` is undefined when the register
   * could not be read. The item is stored by now, so any failure here is "no clear answer": the
   * same button sends the same key, adds no second item and comes back to this step (DL-397). */
  async function setTypedYears(added: FixedAsset | undefined, typed: number) {
    if (added === undefined) {
      if (yearsSent || typed !== ruleYears(account)) throw new LedgerError();
      return;
    }
    if (added.useful_life_years === typed) return;
    setYearsSent(true);
    const why = lt(language, "fa_life_why");
    try {
      await api.changeLife(propertyId, added.id, typed, why);
    } catch {
      throw new LedgerError();
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: Record<string, string | null> = {};
    if (item.trim() === "") found.item = lt(language, "fa_e_name");
    if (day === "") found.day = lt(language, "er_e_date");
    if (cents === null) found.cost = lt(language, "x_e_amt");
    else if (cents < limit)
      found.cost = lt(language, "fa_e_small", money(limit));
    if (wholeYears === null || wholeYears < 1 || wholeYears > 50)
      found.years = lt(language, "fa_e_life");
    if (later && supplier.trim() === "")
      found.supplier = lt(language, "x_e_sup");
    if (big && overLimit && note.trim() === "")
      found.note = lt(language, "hx_note_e");
    const problem = billProblem(language, bill);
    if (problem !== null) found.bill = problem;
    setErrors(found);
    if (Object.keys(found).length > 0 || cents === null || wholeYears === null)
      return;
    const name = item.trim();
    const warned = bill.repeats !== null;
    work.run(
      async () => {
        const supplierRef = later
          ? await supplierId(spendingApi, propertyId, form, supplier)
          : null;
        const sent = await sendWithBill(
          spendingApi.bill,
          propertyId,
          bill,
          {
            currency: "USD",
            spent_on: day,
            supplier_id: supplierRef,
            amount_cents: cents,
            riel_amount: null,
            bill_number: null,
            skip_request: null,
            skip_expense: null,
          },
          () =>
            spendingApi.recordExpense(
              propertyId,
              {
                expense_date: day,
                account_code: account,
                description: name,
                amount_cents: cents,
                paid_from_code: later ? null : from,
                supplier_id: supplierRef,
                bill_number: null,
                due_date: later ? addDays(day, form.bill_days) : null,
                unit_id: unit === "" ? null : unit,
                bill: billSent(bill),
                note: big && overLimit ? note.trim() : null,
              },
              work.key,
            ),
          work.notKnown,
          sameBill,
        );
        if ("repeats" in sent) return sent;
        // DL-373: it waits for the Owner, so there is no asset in the register yet.
        if (sent.sent.waiting) return { saved: lt(language, "hx_sent") };
        const made = sent.sent.id;
        const register = await afterSave(() => api.read(propertyId));
        const added = register?.assets.find((row) => row.expense_id === made);
        // For a person who may not set years, the item keeps the years of the server.
        if (canSetYears) await setTypedYears(added, wholeYears);
        const rows = await afterSave(() => spendingApi.expenses(propertyId));
        const row = rows?.find((expense) => expense.id === made);
        return {
          saved: savedText(
            language,
            register && rows,
            "fa_saved",
            added?.asset_number,
            row?.entry_number,
          ),
        };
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
        onSaved(result.saved);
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
      submitLabel={bigExpenseLabel(
        language,
        cents,
        form.expense_limit_cents,
        overLimit,
      )}
      submitOff={work.sendOff}
      aria-label={lt(language, "fa_new")}
      title={lt(language, "fa_new")}
    >
      <div className="ui-field">
        <label htmlFor="fa-n">
          {lt(language, "fa_item")}
          <span className="req">{lt(language, "required")}</span>
        </label>
        <input
          aria-describedby={errors.item ? "fa-n-e" : undefined}
          aria-invalid={(errors.item ?? null) !== null}
          autoComplete="off"
          id="fa-n"
          onChange={(event) => {
            setItem(event.target.value);
          }}
          value={item}
        />
        <FieldError id="fa-n-e" text={errors.item ?? null} />
      </div>
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="fa-acc">{lt(language, "account")}</label>
          <select
            id="fa-acc"
            onChange={(event) => {
              const code = event.target.value;
              if (years === String(ruleYears(account) ?? "")) {
                setYears(String(ruleYears(code) ?? ""));
              }
              setAccount(code);
            }}
            value={account}
          >
            {accounts.map((choice) => (
              <option key={choice.code} value={choice.code}>
                {choice.code} · {accountName(language, choice)}
              </option>
            ))}
          </select>
        </div>
        <div className="ui-field">
          <label htmlFor="fa-u">{lt(language, "er_unit")}</label>
          <select
            id="fa-u"
            onChange={(event) => {
              setUnit(event.target.value);
            }}
            value={unit}
          >
            <option value="">{lt(language, "er_unit_none")}</option>
            {form.units.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.unit_number}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="fa-d">
            {lt(language, "fa_date")}
            <span className="req">{lt(language, "required")}</span>
          </label>
          <DateInput
            calendarLabel={lt(language, "fa_date")}
            describedBy={(errors.day ?? null) === null ? undefined : "fa-d-e"}
            id="fa-d"
            invalid={(errors.day ?? null) !== null}
            language={language}
            onChange={setDay}
            required
            value={day}
          />
          <FieldError id="fa-d-e" text={errors.day ?? null} />
        </div>
        <AmountField
          error={errors.cost ?? null}
          id="fa-c"
          label={lt(language, "fa_cost")}
          language={language}
          onChange={setCost}
          value={cost}
        />
      </div>
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="fa-y">
            {lt(language, "fa_life")}
            <span className="req">{lt(language, "required")}</span>
          </label>
          <input
            aria-describedby={errors.years ? "fa-y-e" : undefined}
            aria-invalid={(errors.years ?? null) !== null}
            autoComplete="off"
            className="short ui-num"
            disabled={!canSetYears}
            id="fa-y"
            inputMode="numeric"
            onChange={(event) => {
              setYears(event.target.value);
            }}
            value={years}
          />
          <FieldError id="fa-y-e" text={errors.years ?? null} />
        </div>
        <div className="ui-field">
          <label htmlFor="fa-from">{lt(language, "x_from")}</label>
          <select
            id="fa-from"
            onChange={(event) => {
              setFrom(event.target.value);
            }}
            value={from}
          >
            {payFrom.map((choice) => (
              <option key={choice.code} value={choice.code}>
                {choice.code} · {accountName(language, choice)}
              </option>
            ))}
            <option value={LATER}>{lt(language, "x_later")}</option>
          </select>
        </div>
      </div>
      {later && (
        <SupplierField
          error={errors.supplier ?? null}
          form={form}
          id="fa-sup"
          label={lt(language, "x_sup")}
          language={language}
          onChange={setSupplier}
          required
          value={supplier}
        />
      )}
      <BillField
        api={spendingApi.bill}
        error={errors.bill ?? null}
        form={later ? "SUPPLIER_BILL" : "RECORD_EXPENSE"}
        language={language}
        onChange={setBill}
        onRead={(read) => {
          if (read.bill_date !== null && read.bill_date <= form.today) {
            setDay(read.bill_date);
          }
          if (read.total_minor !== null && read.currency === "USD") {
            setCost(amountText(read.total_minor, "USD"));
          } else if (
            read.total_minor !== null &&
            read.currency === "KHR" &&
            form.rate !== null
          ) {
            setCost(
              amountText(
                rielToCents(read.total_minor, form.rate.khr_per_usd),
                "USD",
              ),
            );
          }
          const named = read.supplier_name ?? read.supplier_read;
          if (named !== null) setSupplier(named);
        }}
        propertyId={propertyId}
        rate={form.rate}
        repeatError={errors.repeat ?? null}
        value={bill}
      />
      <p aria-live="polite" className="ui-muted">
        {hint}
      </p>
      <BigExpenseNote
        cents={cents}
        error={errors.note ?? null}
        language={language}
        limit={form.expense_limit_cents}
        note={note}
        onChange={setNote}
        owner={overLimit}
      />
      <Failure text={work.failure} />
    </Dialog>
  );
}
