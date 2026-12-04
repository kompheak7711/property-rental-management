// Tenant helper step 6 (DL-274, mock-up phase 4 "Administration · Settings · Tenant helper"):
// the Owner's settings tab. Only the Owner (tenant_helper.manage) sees the tab; the server checks
// it again. A change needs a reason and is saved with the version read (412 if someone saved
// first).

import { type FormEvent, useCallback, useEffect, useState } from "react";

import { centsFromText, usdText } from "../aimanager/aiManagerClient";
import { FieldError } from "../settings/BusinessTab";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import {
  type TenantHelperApi,
  type TenantHelperCard as Card,
  TenantHelperChangedError,
  TenantHelperForbiddenError,
  TenantHelperInvalidError,
} from "./tenantHelperClient";
import { tht } from "./text";

interface Draft {
  enabled: boolean;
  limit: string;
  perDay: string;
  reason: string;
}

function draftOf(card: Card): Draft {
  return {
    enabled: card.enabled,
    limit: usdText(card.monthly_limit_usd_cents).slice(1).replace(/,/g, ""),
    perDay: String(card.daily_answers_per_tenant),
    reason: "",
  };
}

type FieldErrors = Partial<Record<"limit" | "perDay" | "reason", string>>;

/** A whole number of answers from 1 to 200, else null. */
export function answersFromText(text: string): number | null {
  if (!/^\s*\d{1,3}\s*$/.test(text)) return null;
  const value = Number(text.trim());
  return value >= 1 && value <= 200 ? value : null;
}

export function TenantHelperSettingsCard({
  api,
  language,
  propertyId,
  active,
}: {
  api: TenantHelperApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [card, setCard] = useState<Card | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [state, setState] = useState<
    "loading" | "ready" | "failed" | "forbidden"
  >("loading");
  const [problem, setProblem] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const found = await api.read(propertyId);
      setCard(found);
      setDraft(draftOf(found));
      setState("ready");
    } catch (error) {
      setState(
        error instanceof TenantHelperForbiddenError ? "forbidden" : "failed",
      );
    }
  }, [api, propertyId]);

  useEffect(() => {
    if (active && propertyId !== "") void load();
  }, [active, propertyId, load]);

  function change(patch: Partial<Draft>) {
    setDraft((current) =>
      current === null ? current : { ...current, ...patch },
    );
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (card === null || draft === null) return;
    const limit = centsFromText(draft.limit);
    const perDay = answersFromText(draft.perDay);
    // Every wrong field is marked at once, next to the field (screen checklist rule 13i).
    const found: FieldErrors = {};
    if (limit === null || limit > 100_000) {
      found.limit = tht(language, "th_bad_money");
    }
    if (perDay === null) found.perDay = tht(language, "th_bad_count");
    if (draft.reason.trim() === "") {
      found.reason = tht(language, "th_need_reason");
    }
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0 || limit === null || perDay === null) {
      return;
    }
    setBusy(true);
    try {
      const next = await api.save(propertyId, card.version, {
        enabled: draft.enabled,
        monthly_limit_usd_cents: limit,
        daily_answers_per_tenant: perDay,
        reason: draft.reason.trim(),
      });
      setCard(next);
      setDraft(draftOf(next));
      setSaved(true);
    } catch (error) {
      if (error instanceof TenantHelperChangedError) {
        setProblem(tht(language, "th_changed"));
        try {
          const latest = await api.read(propertyId);
          setCard(latest);
          setDraft({ ...draftOf(latest), reason: draft.reason });
        } catch {
          setState("failed");
        }
      } else if (error instanceof TenantHelperInvalidError) {
        setProblem(tht(language, "th_invalid"));
      } else {
        setProblem(tht(language, "th_failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  if (state === "forbidden") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{tht(language, "th_forbidden")}</p>
      </div>
    );
  }
  if (state === "failed") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{tht(language, "th_failed")}</p>
        <button className="ui-btn" onClick={() => void load()} type="button">
          {tht(language, "th_retry")}
        </button>
      </div>
    );
  }
  if (state === "loading" || card === null || draft === null) {
    return (
      <p className="ui-muted" role="status">
        {tht(language, "th_loading")}
      </p>
    );
  }
  return (
    <section aria-labelledby="th-card-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="th-card-title">{tht(language, "th_card_title")}</h2>
        <p className="ui-small ui-muted">{tht(language, "th_card_sub")}</p>
      </header>
      <form
        className="ui-formpage ui-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div className="ui-field">
          <label className="ui-chk">
            <input
              aria-describedby="th-on-help"
              checked={draft.enabled}
              onChange={(event) => {
                change({ enabled: event.target.checked });
              }}
              type="checkbox"
            />
            {tht(language, "th_on")}
          </label>
          <p className="help" id="th-on-help">
            {tht(language, draft.enabled ? "th_on_help" : "th_off_help")}
          </p>
        </div>
        <div className="ui-row2">
          <div className="ui-field">
            <label htmlFor="th-limit">{tht(language, "th_limit")}</label>
            <div className="ui-money">
              <span aria-hidden="true">$</span>
              <input
                aria-describedby={
                  errors.limit === undefined ? "th-used" : "th-used th-limit-e"
                }
                aria-invalid={errors.limit !== undefined}
                id="th-limit"
                inputMode="decimal"
                onChange={(event) => {
                  change({ limit: event.target.value });
                }}
                value={draft.limit}
              />
            </div>
            <p className="help" id="th-used">
              {tht(
                language,
                "th_used",
                card.month_cost,
                card.month_used_percent,
              )}
            </p>
            <FieldError id="th-limit-e" text={errors.limit ?? null} />
          </div>
          <div className="ui-field">
            <label htmlFor="th-per-day">{tht(language, "th_per_day")}</label>
            <input
              aria-describedby={
                errors.perDay === undefined
                  ? "th-per-day-help"
                  : "th-per-day-help th-per-day-e"
              }
              aria-invalid={errors.perDay !== undefined}
              id="th-per-day"
              inputMode="numeric"
              onChange={(event) => {
                change({ perDay: event.target.value });
              }}
              value={draft.perDay}
            />
            <p className="help" id="th-per-day-help">
              {tht(language, "th_per_day_help")}
            </p>
            <FieldError id="th-per-day-e" text={errors.perDay ?? null} />
          </div>
        </div>
        <div className="ui-field">
          <label htmlFor="th-reason">
            {tht(language, "th_reason")}
            <span className="req">{tht(language, "th_required")}</span>
          </label>
          <input
            aria-describedby={
              errors.reason === undefined ? undefined : "th-reason-e"
            }
            aria-invalid={errors.reason !== undefined}
            autoComplete="off"
            id="th-reason"
            maxLength={500}
            onChange={(event) => {
              change({ reason: event.target.value });
            }}
            value={draft.reason}
          />
          <FieldError id="th-reason-e" text={errors.reason ?? null} />
        </div>
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        {saved && (
          <div className="ui-notice info" role="status">
            <Icon name="check" />
            <p>
              {tht(language, card.enabled ? "th_saved_on" : "th_saved_off")}
            </p>
          </div>
        )}
        <div className="ui-actions">
          <button className="ui-btn primary" disabled={busy} type="submit">
            {tht(language, busy ? "th_saving" : "th_save")}
          </button>
        </div>
      </form>
    </section>
  );
}
