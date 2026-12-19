// General Ledger phase 6 step 6 (mock-up lopen, app26 vOpen26): Opening balances. Ledger design 6
// (DL-346): its own tab under Accounting ("#/lopening"), with the page head of every Ledger page. The Owner (ledger.opening_balances) starts the books on 1 January of the first
// year, types the accounts the app does not work out, and posts one balanced entry; the control
// accounts come from the app's own lists. Once posted, the opening balances are locked. The
// server checks every right and number again.

import "../shell/screens.css";

import { type FormEvent, useCallback, useState } from "react";

import { centsFromText } from "../products/productsClient";
import { DateInput } from "../shell/DateInput";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { PageHeader } from "../shell/layouts";
import { Chip, Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import { accountName, money, useRead, Waiting } from "./LedgerPage";
import {
  type NewOpeningAsset,
  type OpeningAccount,
  type OpeningApi,
  type OpeningAsset,
  type OpeningLine,
  type OpeningSheet,
  openingApi as defaultOpeningApi,
  type TypedLine,
} from "./openingClient";
import { Done, Failure, FieldError, useBusy } from "./parts";
import { lt } from "./text";

export interface OpeningBalancesProps {
  language: Language;
  propertyId: string;
  active: boolean;
  /** ledger.opening_balances: start the books, type the lines and post them (the Owner). */
  canEdit: boolean;
  api?: OpeningApi;
}

function totals(lines: readonly OpeningLine[]): {
  debit: number;
  credit: number;
} {
  return lines.reduce(
    (sum, line) => ({
      debit: sum.debit + line.debit_cents,
      credit: sum.credit + line.credit_cents,
    }),
    { debit: 0, credit: 0 },
  );
}

function LinesTable({
  language,
  lines,
  notes,
  footer,
}: {
  language: Language;
  lines: readonly OpeningLine[];
  notes: boolean;
  footer?: { debit: number; credit: number };
}) {
  return (
    <div className="ui-tablewrap">
      <table className="ui-table">
        <thead>
          <tr>
            <th scope="col">{lt(language, "account")}</th>
            {notes && <th scope="col">{lt(language, "ow_note")}</th>}
            <th className="r" scope="col">
              {lt(language, "debit")}
            </th>
            <th className="r" scope="col">
              {lt(language, "credit")}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            // A posted entry has one line per old asset, so an account can show twice.
            <tr key={`${line.account_code}-${String(index)}`}>
              <td>
                <a
                  className="ui-num"
                  href={hashForPage("chart", line.account_code)}
                >
                  {line.account_code}
                </a>{" "}
                {accountName(language, line)}
              </td>
              {notes && <td>{line.memo ?? ""}</td>}
              <td className="r ui-num">
                {line.debit_cents > 0 ? money(line.debit_cents) : ""}
              </td>
              <td className="r ui-num">
                {line.credit_cents > 0 ? money(line.credit_cents) : ""}
              </td>
            </tr>
          ))}
        </tbody>
        {footer !== undefined && (
          <tfoot>
            <tr>
              <th scope="row" colSpan={notes ? 2 : 1}>
                {lt(language, "total")}
              </th>
              <td className="r ui-num">{money(footer.debit)}</td>
              <td className="r ui-num">{money(footer.credit)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

export function OpeningBalances({
  language,
  propertyId,
  active,
  canEdit,
  api = defaultOpeningApi,
}: OpeningBalancesProps) {
  const read = useCallback(() => api.read(propertyId), [api, propertyId]);
  const { data, failed, reload } = useRead<OpeningSheet>(active, read);
  const [done, setDone] = useState<{ propertyId: string; text: string } | null>(
    null,
  );
  const head = <PageHeader summary={lt(language, "ob_sub")} />;
  // Also without the sheet: what was saved stays said when the read after it fails (DL-395).
  const saved = (
    <Done text={done?.propertyId === propertyId ? done.text : null} />
  );
  if (data === null) {
    return (
      <>
        {head}
        {saved}
        <Waiting failed={failed} language={language} onRetry={reload} />
      </>
    );
  }
  const finish = (text: string) => {
    setDone({ propertyId, text });
    reload();
  };
  return (
    <>
      {head}
      {saved}
      {data.opening === null ? (
        <StartCard
          api={api}
          canEdit={canEdit}
          data={data}
          language={language}
          onDone={finish}
          propertyId={propertyId}
        />
      ) : data.opening.status === "POSTED" ? (
        <PostedCard data={data} language={language} />
      ) : (
        <DraftCards
          api={api}
          canEdit={canEdit}
          data={data}
          language={language}
          onDone={finish}
          onOpen={() => {
            setDone(null);
          }}
          propertyId={propertyId}
        />
      )}
    </>
  );
}

/* ---------- Before the books start ---------- */

function StartCard({
  language,
  propertyId,
  data,
  canEdit,
  api,
  onDone,
}: {
  language: Language;
  propertyId: string;
  data: OpeningSheet;
  canEdit: boolean;
  api: OpeningApi;
  onDone: (text: string) => void;
}) {
  const [year, setYear] = useState(
    String(data.first_year ?? Number(data.today.slice(0, 4)) + 1),
  );
  const [error, setError] = useState<string | null>(null);
  const { busy, failure, run } = useBusy(language);
  const typed = /^\d{4}$/.test(year.trim()) ? Number(year.trim()) : null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (typed === null || typed < 2000 || typed > 2100) {
      setError(lt(language, "ob_e_year"));
      return;
    }
    setError(null);
    run(
      () => api.begin(propertyId, typed),
      () => {
        onDone(lt(language, "ob_started", `01/01/${String(typed)}`));
      },
    );
  };
  return (
    <section aria-labelledby="ob-start" className="ui-card">
      <h2 id="ob-start">{lt(language, "ob_start")}</h2>
      <p>{lt(language, "ob_none")}</p>
      {canEdit ? (
        <form noValidate onSubmit={submit}>
          <div className="ui-field">
            <label htmlFor="ob-year">
              {lt(language, "ob_year")}
              <span className="req">{lt(language, "required")}</span>
            </label>
            <input
              aria-describedby={
                [
                  typed === null ? "" : "ob-year-n",
                  error === null ? "" : "ob-year-e",
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              aria-invalid={error !== null}
              id="ob-year"
              inputMode="numeric"
              onChange={(event) => {
                setYear(event.target.value);
              }}
              value={year}
            />
            {typed !== null && (
              <p className="ui-muted" id="ob-year-n">
                {lt(language, "ob_year_n", String(typed), String(typed - 1))}
              </p>
            )}
            <FieldError id="ob-year-e" text={error} />
          </div>
          <Failure text={failure} />
          <button className="ui-btn primary" disabled={busy} type="submit">
            <Icon name="check" small />
            {lt(language, "ob_start")}
          </button>
        </form>
      ) : (
        <p className="ui-muted">
          <Icon name="lock" small /> {lt(language, "ob_owner")}
        </p>
      )}
    </section>
  );
}

/* ---------- Started, not posted ---------- */

function DraftCards({
  language,
  propertyId,
  data,
  canEdit,
  api,
  onDone,
  onOpen,
}: {
  language: Language;
  propertyId: string;
  data: OpeningSheet;
  canEdit: boolean;
  api: OpeningApi;
  onDone: (text: string) => void;
  /** A dialog opens: the message of an earlier save never stands beside what becomes of this one. */
  onOpen: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [items, setItems] = useState(false);
  const [posting, setPosting] = useState(false);
  const opening = data.opening;
  if (opening === null) return null;
  const all = totals([...data.typed, ...data.worked_out]);
  const off = all.debit - all.credit;
  const balanced = off === 0 && all.debit > 0;
  const canPost = canEdit && balanced && data.needs_check === 0;
  return (
    <>
      <section aria-labelledby="ob-typed" className="ui-card pad0">
        <header className="ui-chead pad">
          <div>
            <h2 id="ob-typed">
              {lt(language, "ob_on", dayText(opening.start_date))}{" "}
              <Chip icon="clock" tone="neutral">
                {lt(language, "ob_draft")}
              </Chip>
            </h2>
            <p className="ui-muted">
              <strong>{lt(language, "ob_typed_t")}.</strong>{" "}
              {lt(language, "ob_typed_s")}
            </p>
          </div>
          {canEdit && (
            <span className="ui-actions">
              <button
                className="ui-btn"
                onClick={() => {
                  onOpen();
                  setEditing(true);
                }}
                type="button"
              >
                <Icon name="list" small />
                {lt(language, "ob_type")}
              </button>
            </span>
          )}
        </header>
        {data.typed.length === 0 ? (
          <p className="pad ui-muted">{lt(language, "ob_typed_none")}</p>
        ) : (
          <LinesTable language={language} lines={data.typed} notes />
        )}
      </section>
      <AssetsCard
        assets={data.assets}
        canEdit={canEdit}
        language={language}
        onType={() => {
          onOpen();
          setItems(true);
        }}
        start={opening.start_date}
      />
      <section aria-labelledby="ob-worked" className="ui-card pad0">
        <header className="ui-chead pad">
          <div>
            <h2 id="ob-worked">{lt(language, "ob_worked_t")}</h2>
            <p className="ui-muted">{lt(language, "ob_worked_s")}</p>
          </div>
        </header>
        {data.worked_out.length === 0 ? (
          <p className="pad ui-muted">{lt(language, "ob_worked_none")}</p>
        ) : (
          <LinesTable
            language={language}
            lines={data.worked_out}
            notes={false}
          />
        )}
      </section>
      <section aria-labelledby="ob-sum" className="ui-card">
        <h2 id="ob-sum">{lt(language, "total")}</h2>
        <p>
          {lt(language, "debit")}{" "}
          <span className="ui-num">{money(all.debit)}</span> ·{" "}
          {lt(language, "credit")}{" "}
          <span className="ui-num">{money(all.credit)}</span>{" "}
          {balanced && (
            <Chip icon="check" tone="ok">
              {lt(language, "balanced")}
            </Chip>
          )}
        </p>
        {off !== 0 && (
          <p className="ui-error" role="status">
            {lt(language, "ob_off", money(Math.abs(off)))}
          </p>
        )}
        {all.debit === 0 && all.credit === 0 && (
          <p className="ui-muted" role="status">
            {lt(language, "ob_empty")}
          </p>
        )}
        {data.needs_check > 0 && (
          <p className="ui-error" role="status">
            {lt(language, "ob_nc", String(data.needs_check))}{" "}
            <a href={hashForPage("needscheck")}>{lt(language, "nc_title")}</a>
          </p>
        )}
        {canEdit ? (
          <button
            className="ui-btn primary"
            disabled={!canPost}
            onClick={() => {
              onOpen();
              setPosting(true);
            }}
            type="button"
          >
            <Icon name="lock" small />
            {lt(language, "ob_post")}
          </button>
        ) : (
          <p className="ui-muted">
            <Icon name="lock" small /> {lt(language, "ob_owner")}
          </p>
        )}
      </section>
      {editing && (
        <TypeDialog
          accounts={
            // DL-375: with items, 1500 to 1590 come from them and are not typed.
            data.assets.length === 0
              ? data.accounts
              : data.accounts.filter((account) => !isAssetCode(account.code))
          }
          api={api}
          language={language}
          lines={data.typed}
          onClose={() => {
            setEditing(false);
          }}
          onSaved={() => {
            setEditing(false);
            onDone(lt(language, "ob_saved"));
          }}
          propertyId={propertyId}
        />
      )}
      {items && (
        <AssetsDialog
          accounts={data.accounts.filter(
            (account) => isAssetCode(account.code) && account.code !== "1590",
          )}
          api={api}
          assets={data.assets}
          language={language}
          onClose={() => {
            setItems(false);
          }}
          onSaved={() => {
            setItems(false);
            onDone(lt(language, "oa_saved"));
          }}
          propertyId={propertyId}
          start={opening.start_date}
        />
      )}
      {posting && (
        <PostDialog
          api={api}
          day={dayText(opening.start_date)}
          language={language}
          onClose={() => {
            setPosting(false);
          }}
          onPosted={() => {
            setPosting(false);
            onDone(lt(language, "ob_posted"));
          }}
          propertyId={propertyId}
        />
      )}
    </>
  );
}

/* ---------- DL-375: things owned before the start ---------- */

function isAssetCode(code: string): boolean {
  return /^15[0-39]0$/.test(code);
}

function AssetsCard({
  language,
  assets,
  start,
  canEdit,
  onType,
}: {
  language: Language;
  assets: readonly OpeningAsset[];
  start: string;
  canEdit: boolean;
  onType?: () => void;
}) {
  const posted = assets.some((asset) => asset.asset_number !== null);
  return (
    <section aria-labelledby="oa-t" className="ui-card pad0">
      <header className="ui-chead pad">
        <div>
          <h2 id="oa-t">
            {lt(language, "oa_t")}{" "}
            <span className="ui-count ui-num">{assets.length}</span>
          </h2>
          <p className="ui-muted">{lt(language, "oa_s", dayText(start))}</p>
        </div>
        {canEdit && onType !== undefined && (
          <span className="ui-actions">
            <button className="ui-btn" onClick={onType} type="button">
              <Icon name="list" small />
              {lt(language, "oa_type")}
            </button>
          </span>
        )}
      </header>
      {assets.length === 0 ? (
        <p className="pad ui-muted">{lt(language, "oa_none")}</p>
      ) : (
        <div className="ui-tablewrap">
          <table className="ui-table">
            <thead>
              <tr>
                <th scope="col">{lt(language, "oa_item")}</th>
                <th scope="col">{lt(language, "oa_bought")}</th>
                <th className="r" scope="col">
                  {lt(language, "fa_cost")}
                </th>
                <th className="r" scope="col">
                  {lt(language, "fa_life")}
                </th>
                <th className="r" scope="col">
                  {lt(language, "oa_before")}
                </th>
                {posted && <th scope="col">{lt(language, "oa_asset")}</th>}
              </tr>
            </thead>
            <tbody>
              {assets.map((asset, index) => (
                <tr key={`${asset.item}-${String(index)}`}>
                  <td>
                    {asset.item}
                    <span className="ui-sub2">
                      {asset.account_code} · {accountName(language, asset)}
                    </span>
                  </td>
                  <td className="ui-num">{dayText(asset.bought_on)}</td>
                  <td className="r ui-num">{money(asset.cost_cents)}</td>
                  <td className="r">
                    {asset.useful_life_years === null
                      ? lt(language, "fa_land")
                      : lt(
                          language,
                          "fa_years",
                          String(asset.useful_life_years),
                        )}
                  </td>
                  <td className="r ui-num">
                    {money(asset.depreciation_before_cents)}
                  </td>
                  {posted && (
                    <td>
                      {asset.asset_number !== null && (
                        <a
                          className="ui-num"
                          href={hashForPage("fassets", asset.asset_number)}
                        >
                          {asset.asset_number}
                        </a>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** A row's red message and the boxes it is about (UX-46): only those boxes are marked. */
interface RowError {
  text: string;
  boxes: readonly string[];
}

/** The marks of one box of a row: wrong or not, and when wrong, its row's message. */
function rowMark(id: string, error: RowError | undefined, box: string) {
  const wrong = error?.boxes.includes(box) === true;
  return {
    "aria-describedby": wrong ? `${id}-e` : undefined,
    "aria-invalid": wrong,
  };
}

interface AssetRow {
  key: number;
  item: string;
  code: string;
  bought: string;
  cost: string;
  years: string;
  before: string;
}

function AssetsDialog({
  language,
  propertyId,
  accounts,
  assets,
  start,
  api,
  onClose,
  onSaved,
}: {
  language: Language;
  propertyId: string;
  accounts: readonly OpeningAccount[];
  assets: readonly OpeningAsset[];
  start: string;
  api: OpeningApi;
  onClose: () => void;
  onSaved: () => void;
}) {
  const empty = (key: number): AssetRow => ({
    key,
    item: "",
    code: "1520",
    bought: "",
    cost: "",
    years: "",
    before: "",
  });
  const [rows, setRows] = useState<AssetRow[]>(() =>
    assets.length === 0
      ? [empty(0)]
      : assets.map((asset, index) => ({
          key: index,
          item: asset.item,
          code: asset.account_code,
          bought: asset.bought_on,
          cost: amountText(asset.cost_cents),
          years:
            asset.useful_life_years === null
              ? ""
              : String(asset.useful_life_years),
          before: amountText(asset.depreciation_before_cents),
        })),
  );
  const [errors, setErrors] = useState<Record<number, RowError>>({});
  const { busy, failure, run } = useBusy(language);
  const change = (key: number, patch: Partial<AssetRow>) => {
    setRows((now) =>
      now.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  };
  const nextKey = rows.reduce((top, row) => Math.max(top, row.key), -1) + 1;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<number, RowError> = {};
    const out: NewOpeningAsset[] = [];
    for (const row of rows) {
      const cost = centsFromText(row.cost);
      const before = row.before.trim() === "" ? 0 : centsFromText(row.before);
      const land = row.code === "1500";
      const years = /^\d+$/.test(row.years.trim())
        ? Number(row.years.trim())
        : null;
      const wrong = (box: string, text: string) => {
        found[row.key] = { text, boxes: [box] };
      };
      if (row.item.trim() === "") wrong("n", lt(language, "oa_e_name"));
      else if (cost === null || cost < 1) wrong("c", lt(language, "oa_e_cost"));
      else if (row.bought === "" || row.bought >= start)
        wrong("d", lt(language, "oa_e_day", dayText(start)));
      // Years and depreciation are hidden for land, so the message marks the account.
      else if (land && (row.years.trim() !== "" || (before ?? 0) > 0))
        wrong("a", lt(language, "oa_land"));
      else if (!land && (years === null || years < 1 || years > 100))
        wrong("y", lt(language, "oa_e_years"));
      else if (before === null || before > cost)
        wrong("b", lt(language, "oa_e_before"));
      else
        out.push({
          item: row.item.trim(),
          account_code: row.code,
          cost_cents: cost,
          bought_on: row.bought,
          useful_life_years: land ? null : years,
          depreciation_before_cents: before,
        });
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    run(
      () => api.setAssets(propertyId, out),
      () => {
        onSaved();
      },
    );
  };
  return (
    <Dialog
      busy={busy}
      closeLabel={lt(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={lt(language, "save")}
      title={lt(language, "oa_t")}
      wide
    >
      <p className="ui-muted">{lt(language, "oa_s", dayText(start))}</p>
      {rows.map((row, index) => {
        const id = `oa-row-${String(row.key)}`;
        const label = row.item.trim() === "" ? String(index + 1) : row.item;
        const land = row.code === "1500";
        const mark = (box: string) => rowMark(id, errors[row.key], box);
        const day = mark("d");
        return (
          <fieldset className="ui-field" key={row.key}>
            <legend className="ui-sr">{label}</legend>
            <div className="ui-row2">
              <div className="ui-field">
                <label htmlFor={`${id}-n`}>{lt(language, "oa_item")}</label>
                <input
                  {...mark("n")}
                  autoComplete="off"
                  id={`${id}-n`}
                  maxLength={200}
                  onChange={(event) => {
                    change(row.key, { item: event.target.value });
                  }}
                  value={row.item}
                />
              </div>
              <div className="ui-field">
                <label htmlFor={`${id}-a`}>{lt(language, "account")}</label>
                <select
                  {...mark("a")}
                  id={`${id}-a`}
                  onChange={(event) => {
                    const code = event.target.value;
                    change(
                      row.key,
                      code === "1500"
                        ? { code, years: "", before: "" }
                        : { code },
                    );
                  }}
                  value={row.code}
                >
                  {accounts.map((account) => (
                    <option key={account.code} value={account.code}>
                      {account.code} · {accountName(language, account)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="ui-row2">
              <div className="ui-field">
                <label htmlFor={`${id}-d`}>{lt(language, "oa_bought")}</label>
                <DateInput
                  calendarLabel={lt(language, "oa_bought")}
                  describedBy={day["aria-describedby"]}
                  id={`${id}-d`}
                  invalid={day["aria-invalid"]}
                  language={language}
                  onChange={(value) => {
                    change(row.key, { bought: value });
                  }}
                  value={row.bought}
                />
              </div>
              <div className="ui-field">
                <label htmlFor={`${id}-c`}>{lt(language, "fa_cost")}</label>
                <div className="ui-money">
                  <span aria-hidden="true">$</span>
                  <input
                    {...mark("c")}
                    autoComplete="off"
                    id={`${id}-c`}
                    inputMode="decimal"
                    onChange={(event) => {
                      change(row.key, { cost: event.target.value });
                    }}
                    value={row.cost}
                  />
                </div>
              </div>
            </div>
            {!land && (
              <div className="ui-row2">
                <div className="ui-field">
                  <label htmlFor={`${id}-y`}>{lt(language, "fa_life")}</label>
                  <input
                    {...mark("y")}
                    autoComplete="off"
                    className="short ui-num"
                    id={`${id}-y`}
                    inputMode="numeric"
                    onChange={(event) => {
                      change(row.key, { years: event.target.value });
                    }}
                    value={row.years}
                  />
                </div>
                <div className="ui-field">
                  <label htmlFor={`${id}-b`}>{lt(language, "oa_before")}</label>
                  <div className="ui-money">
                    <span aria-hidden="true">$</span>
                    <input
                      {...mark("b")}
                      autoComplete="off"
                      id={`${id}-b`}
                      inputMode="decimal"
                      onChange={(event) => {
                        change(row.key, { before: event.target.value });
                      }}
                      value={row.before}
                    />
                  </div>
                </div>
              </div>
            )}
            <FieldError id={`${id}-e`} text={errors[row.key]?.text ?? null} />
            <button
              className="ui-btn"
              onClick={() => {
                setRows((now) => now.filter((item) => item.key !== row.key));
              }}
              type="button"
            >
              <Icon name="x" small />
              {lt(language, "oa_remove", label)}
            </button>
          </fieldset>
        );
      })}
      <button
        className="ui-btn"
        onClick={() => {
          setRows((now) => [...now, empty(nextKey)]);
        }}
        type="button"
      >
        <Icon name="plus" small />
        {lt(language, "oa_add")}
      </button>
      <Failure text={failure} />
    </Dialog>
  );
}

interface Row {
  key: number;
  code: string;
  debit: string;
  credit: string;
  memo: string;
}

function amountText(cents: number): string {
  return cents > 0 ? (cents / 100).toFixed(2) : "";
}

function TypeDialog({
  language,
  propertyId,
  accounts,
  lines,
  api,
  onClose,
  onSaved,
}: {
  language: Language;
  propertyId: string;
  accounts: readonly OpeningAccount[];
  lines: readonly OpeningLine[];
  api: OpeningApi;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    lines.length === 0
      ? [{ key: 0, code: "", debit: "", credit: "", memo: "" }]
      : lines.map((line, index) => ({
          key: index,
          code: line.account_code,
          debit: amountText(line.debit_cents),
          credit: amountText(line.credit_cents),
          memo: line.memo ?? "",
        })),
  );
  const [errors, setErrors] = useState<Record<number, RowError>>({});
  const [error, setError] = useState<string | null>(null);
  const { busy, failure, run } = useBusy(language);
  const change = (key: number, patch: Partial<Row>) => {
    setRows((now) =>
      now.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  };
  const nextKey = rows.reduce((top, row) => Math.max(top, row.key), -1) + 1;
  const debitSum = rows.reduce(
    (sum, row) => sum + (centsFromText(row.debit) ?? 0),
    0,
  );
  const creditSum = rows.reduce(
    (sum, row) => sum + (centsFromText(row.credit) ?? 0),
    0,
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<number, RowError> = {};
    const seen = new Set<string>();
    const out: TypedLine[] = [];
    for (const row of rows) {
      const debit = row.debit.trim() === "" ? 0 : centsFromText(row.debit);
      const credit = row.credit.trim() === "" ? 0 : centsFromText(row.credit);
      if (row.code === "") {
        found[row.key] = { text: lt(language, "ob_e_acct"), boxes: ["a"] };
      } else if (seen.has(row.code)) {
        found[row.key] = { text: lt(language, "ob_e_twice"), boxes: ["a"] };
      } else if (
        debit === null ||
        credit === null ||
        debit > 0 === credit > 0
      ) {
        // The box that is not an amount; when both are amounts, both boxes.
        const notAmounts = [
          ...(debit === null ? ["d"] : []),
          ...(credit === null ? ["c"] : []),
        ];
        found[row.key] = {
          text: lt(language, "ob_e_one"),
          boxes: notAmounts.length > 0 ? notAmounts : ["d", "c"],
        };
      } else {
        out.push({
          account_code: row.code,
          debit_cents: debit,
          credit_cents: credit,
          memo: row.memo.trim() === "" ? null : row.memo.trim(),
        });
      }
      seen.add(row.code);
    }
    setErrors(found);
    if (rows.length === 0) {
      setError(lt(language, "ob_e_lines"));
      return;
    }
    setError(null);
    if (Object.keys(found).length > 0) return;
    run(
      () => api.setLines(propertyId, out),
      () => {
        onSaved();
      },
    );
  };
  return (
    <Dialog
      busy={busy}
      closeLabel={lt(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={lt(language, "save")}
      title={lt(language, "ob_type")}
      wide
    >
      <p className="ui-muted">{lt(language, "ob_typed_s")}</p>
      {rows.map((row, index) => {
        const id = `ob-row-${String(row.key)}`;
        const chosen = accounts.find((account) => account.code === row.code);
        const label =
          chosen === undefined
            ? String(index + 1)
            : `${chosen.code} · ${accountName(language, chosen)}`;
        const mark = (box: string) => rowMark(id, errors[row.key], box);
        return (
          <fieldset className="ui-field" key={row.key}>
            <legend className="ui-sr">{label}</legend>
            <div className="ui-row2">
              <div className="ui-field">
                <label htmlFor={`${id}-a`}>{lt(language, "account")}</label>
                <select
                  {...mark("a")}
                  id={`${id}-a`}
                  onChange={(event) => {
                    change(row.key, { code: event.target.value });
                  }}
                  value={row.code}
                >
                  <option value="">{lt(language, "ob_pick")}</option>
                  {accounts.map((account) => (
                    <option key={account.code} value={account.code}>
                      {account.code} · {accountName(language, account)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="ui-field">
                <label htmlFor={`${id}-m`}>{lt(language, "ow_note")}</label>
                <input
                  autoComplete="off"
                  id={`${id}-m`}
                  maxLength={500}
                  onChange={(event) => {
                    change(row.key, { memo: event.target.value });
                  }}
                  value={row.memo}
                />
              </div>
            </div>
            <div className="ui-row2">
              <div className="ui-field">
                <label htmlFor={`${id}-d`}>{lt(language, "debit")}</label>
                <div className="ui-money">
                  <span aria-hidden="true">$</span>
                  <input
                    {...mark("d")}
                    autoComplete="off"
                    id={`${id}-d`}
                    inputMode="decimal"
                    onChange={(event) => {
                      change(row.key, { debit: event.target.value });
                    }}
                    value={row.debit}
                  />
                </div>
              </div>
              <div className="ui-field">
                <label htmlFor={`${id}-c`}>{lt(language, "credit")}</label>
                <div className="ui-money">
                  <span aria-hidden="true">$</span>
                  <input
                    {...mark("c")}
                    autoComplete="off"
                    id={`${id}-c`}
                    inputMode="decimal"
                    onChange={(event) => {
                      change(row.key, { credit: event.target.value });
                    }}
                    value={row.credit}
                  />
                </div>
              </div>
            </div>
            <FieldError id={`${id}-e`} text={errors[row.key]?.text ?? null} />
            <button
              className="ui-btn"
              onClick={() => {
                setRows((now) => now.filter((item) => item.key !== row.key));
              }}
              type="button"
            >
              <Icon name="x" small />
              {lt(language, "ob_remove", label)}
            </button>
          </fieldset>
        );
      })}
      <button
        className="ui-btn"
        onClick={() => {
          setRows((now) => [
            ...now,
            { key: nextKey, code: "", debit: "", credit: "", memo: "" },
          ]);
        }}
        type="button"
      >
        <Icon name="plus" small />
        {lt(language, "ob_add")}
      </button>
      <p>
        {lt(language, "total")}: {lt(language, "debit")}{" "}
        <span className="ui-num">{money(debitSum)}</span> ·{" "}
        {lt(language, "credit")}{" "}
        <span className="ui-num">{money(creditSum)}</span>
      </p>
      <FieldError id="ob-lines-e" text={error} />
      <Failure text={failure} />
    </Dialog>
  );
}

function PostDialog({
  language,
  propertyId,
  day,
  api,
  onClose,
  onPosted,
}: {
  language: Language;
  propertyId: string;
  day: string;
  api: OpeningApi;
  onClose: () => void;
  onPosted: () => void;
}) {
  const { busy, failure, run } = useBusy(language);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run(
      () => api.post(propertyId),
      () => {
        onPosted();
      },
    );
  };
  return (
    <Dialog
      busy={busy}
      closeLabel={lt(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={lt(language, "ob_post")}
      title={lt(language, "ob_post")}
    >
      <p>{lt(language, "ob_post_n", day)}</p>
      <Failure text={failure} />
    </Dialog>
  );
}

/* ---------- Posted and locked (the mock-up's view) ---------- */

function PostedCard({
  language,
  data,
}: {
  language: Language;
  data: OpeningSheet;
}) {
  const opening = data.opening;
  if (opening === null) return null;
  const sum = totals(data.posted);
  return (
    <section aria-labelledby="ob-posted" className="ui-card pad0">
      <header className="ui-chead pad">
        <h2 id="ob-posted">
          {lt(language, "ob_on", dayText(opening.start_date))}{" "}
          <Chip icon="lock" tone="neutral">
            {lt(language, "ob_locked")}
          </Chip>
        </h2>
      </header>
      <LinesTable footer={sum} language={language} lines={data.posted} notes />
      {data.assets.length > 0 && (
        <AssetsCard
          assets={data.assets}
          canEdit={false}
          language={language}
          start={opening.start_date}
        />
      )}
      <div className="pad">
        <p>
          {sum.debit === sum.credit && (
            <Chip icon="check" tone="ok">
              {lt(language, "balanced")}
            </Chip>
          )}{" "}
          {opening.entry_number !== null && (
            // Ledger design 6 (DL-346): a link the size of a button, to press on a phone.
            <a
              className="ui-btn link ui-num"
              href={hashForPage("journal", opening.entry_number)}
            >
              {lt(language, "ob_entry", opening.entry_number)}
            </a>
          )}
        </p>
        {opening.posted_by_name !== null && (
          <p className="ui-muted">
            {lt(
              language,
              "ob_by",
              opening.posted_by_name,
              momentText(opening.posted_at),
            )}
          </p>
        )}
        <p className="ui-muted">
          <Icon name="lock" small /> {lt(language, "ob_note")}
        </p>
      </div>
    </section>
  );
}
