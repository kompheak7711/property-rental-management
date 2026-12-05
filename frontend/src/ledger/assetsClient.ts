// General Ledger phase 6 step 6 part 4: Fixed assets. An item is added by recording an Expense
// on an asset account; the server adds it to the register, takes its years from Business rules
// and makes the depreciation entry each month. This client only reads and sends.

import {
  csrfToken,
  list,
  maybeText,
  record,
  request,
  text,
  whole,
} from "./ledgerClient";

export interface FixedAsset {
  id: string;
  asset_number: string;
  item: string;
  account_code: string;
  account_name: string;
  account_name_km: string | null;
  unit_number: string | null;
  cost_cents: number;
  bought_on: string;
  useful_life_years: number | null;
  status: string;
  monthly_cents: number;
  depreciation_cents: number;
  value_cents: number;
  expense_number: string | null;
  request_number: string | null;
  expense_id: string | null;
  /** DL-375: typed in the Assets list of the opening balances. */
  from_opening: boolean;
  /** DL-376: the day it was sold or thrown away, the money and the gain (less than 0: a loss). */
  disposal: Disposal | null;
}

export interface Disposal {
  disposed_on: string;
  received_cents: number;
  gain_cents: number;
  reason: string;
}

/** DL-376: sold (money into a dollar cash or bank account) or thrown away (no money). */
export interface DisposeForm {
  disposed_on: string;
  received_cents: number;
  received_into: string | null;
  reason: string;
}

export interface AssetRegister {
  today: string;
  assets: FixedAsset[];
  accumulated_cents: number;
  asset_limit_cents: number | null;
  /** Years for each asset account from Business rules today (1510, 1520, 1530). */
  years: Record<string, number | null>;
  last_depreciation: { entry_date: string; entry_number: string } | null;
}

export interface AssetsApi {
  read: (propertyId: string) => Promise<AssetRegister>;
  changeLife: (
    propertyId: string,
    assetId: string,
    years: number,
    reason: string,
  ) => Promise<void>;
  dispose: (
    propertyId: string,
    assetId: string,
    form: DisposeForm,
  ) => Promise<void>;
}

function root(propertyId: string): string {
  return `/api/v1/properties/${encodeURIComponent(propertyId)}/ledger`;
}

function maybeWhole(value: unknown): number | null {
  return value === null || value === undefined ? null : whole(value);
}

function disposalOf(value: unknown): Disposal | null {
  if (value === null || value === undefined) return null;
  const row = record(value);
  return {
    disposed_on: text(row.disposed_on),
    received_cents: whole(row.received_cents),
    gain_cents: whole(row.gain_cents),
    reason: text(row.reason),
  };
}

async function send(path: string, body: object): Promise<void> {
  await request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken(),
    },
    body: JSON.stringify(body),
  });
}

export const assetsApi: AssetsApi = {
  async read(propertyId) {
    const data = record(await request(`${root(propertyId)}/asset-register`));
    const years = record(data.years ?? {});
    const last =
      data.last_depreciation === null || data.last_depreciation === undefined
        ? null
        : record(data.last_depreciation);
    return {
      today: text(data.today),
      assets: list(data.assets).map((item) => {
        const row = record(item);
        return {
          id: text(row.id),
          asset_number: text(row.asset_number),
          item: text(row.item),
          account_code: text(row.account_code),
          account_name: text(row.account_name),
          account_name_km: maybeText(row.account_name_km),
          unit_number: maybeText(row.unit_number),
          cost_cents: whole(row.cost_cents),
          bought_on: text(row.bought_on),
          useful_life_years: maybeWhole(row.useful_life_years),
          status: text(row.status),
          monthly_cents: whole(row.monthly_cents),
          depreciation_cents: whole(row.depreciation_cents),
          value_cents: whole(row.value_cents),
          expense_number: maybeText(row.expense_number),
          request_number: maybeText(row.request_number),
          expense_id: maybeText(row.expense_id),
          from_opening: row.from_opening === true,
          disposal: disposalOf(row.disposal),
        };
      }),
      accumulated_cents: whole(data.accumulated_cents),
      asset_limit_cents: maybeWhole(data.asset_limit_cents),
      years: Object.fromEntries(
        Object.entries(years).map(([code, value]) => [code, maybeWhole(value)]),
      ),
      last_depreciation:
        last === null
          ? null
          : {
              entry_date: text(last.entry_date),
              entry_number: text(last.entry_number),
            },
    };
  },
  async changeLife(propertyId, assetId, years, reason) {
    await send(
      `${root(propertyId)}/fixed-assets/${encodeURIComponent(assetId)}/life`,
      { years, reason },
    );
  },
  async dispose(propertyId, assetId, form) {
    await send(
      `${root(propertyId)}/fixed-assets/${encodeURIComponent(assetId)}/dispose`,
      {
        disposed_on: form.disposed_on,
        reason: form.reason,
        ...(form.received_cents > 0
          ? {
              received_cents: form.received_cents,
              received_into: form.received_into,
            }
          : {}),
      },
    );
  },
};
