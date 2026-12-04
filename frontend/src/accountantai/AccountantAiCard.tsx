// Accountant AI step 6 (DL-281, mock-up phase 4 "Administration · Settings · Accountant AI"):
// the Owner's settings tab. Only the Owner (accountant_ai.manage) sees the tab; the server checks
// it again. A change needs a reason and is saved with the version read (412 if someone saved
// first). The Business rule "Unusual expense" stays on the Business rules tab.

import { type FormEvent, useCallback, useEffect, useState } from "react";

import { centsFromText, usdText } from "../aimanager/aiManagerClient";
import { FieldError } from "../settings/BusinessTab";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import {
  type AccountantAiApi,
  type AccountantAiCard as Card,
  AccountantAiChangedError,
  AccountantAiForbiddenError,
  AccountantAiInvalidError,
} from "./accountantAiClient";
import { aat } from "./text";

interface Draft {
  enabled: boolean;
  limit: string;
  reason: string;
}

function draftOf(card: Card): Draft {
  return {
    enabled: card.enabled,
    limit: usdText(card.monthly_limit_usd_cents).slice(1).replace(/,/g, ""),
    reason: "",
  };
}

type FieldErrors = Partial<Record<"limit" | "reason", string>>;

export function AccountantAiSettingsCard({
  api,
  language,
  propertyId,
  active,
}: {
  api: AccountantAiApi;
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
        error instanceof AccountantAiForbiddenError ? "forbidden" : "failed",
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
    // Every wrong field is marked at once, next to the field (screen checklist rule 13i).
    const found: FieldErrors = {};
    if (limit === null || limit > 100_000) {
      found.limit = aat(language, "aa_bad_money");
    }
    if (draft.reason.trim() === "") {
      found.reason = aat(language, "aa_need_reason");
    }
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0 || limit === null) {
      return;
    }
    setBusy(true);
    try {
      const next = await api.save(propertyId, card.version, {
        enabled: draft.enabled,
        monthly_limit_usd_cents: limit,
        reason: draft.reason.trim(),
      });
      setCard(next);
      setDraft(draftOf(next));
      setSaved(true);
    } catch (error) {
      if (error instanceof AccountantAiChangedError) {
        setProblem(aat(language, "aa_changed"));
        try {
          const latest = await api.read(propertyId);
          setCard(latest);
          setDraft({ ...draftOf(latest), reason: draft.reason });
        } catch {
          setState("failed");
        }
      } else if (error instanceof AccountantAiInvalidError) {
        setProblem(aat(language, "aa_invalid"));
      } else {
        setProblem(aat(language, "aa_failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  if (state === "forbidden") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{aat(language, "aa_forbidden")}</p>
      </div>
    );
  }
  if (state === "failed") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{aat(language, "aa_failed")}</p>
        <button className="ui-btn" onClick={() => void load()} type="button">
          {aat(language, "aa_retry")}
        </button>
      </div>
    );
  }
  if (state === "loading" || card === null || draft === null) {
    return (
      <p className="ui-muted" role="status">
        {aat(language, "aa_loading")}
      </p>
    );
  }
  return (
    <section aria-labelledby="aa-card-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="aa-card-title">{aat(language, "aa_card_title")}</h2>
        <p className="ui-small ui-muted">{aat(language, "aa_card_sub")}</p>
      </header>
      <form
        className="ui-formpage ui-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div className="ui-field">
          <label className="ui-chk">
            <input
              aria-describedby="aa-on-help"
              checked={draft.enabled}
              onChange={(event) => {
                change({ enabled: event.target.checked });
              }}
              type="checkbox"
            />
            {aat(language, "aa_on")}
          </label>
          <p className="help" id="aa-on-help">
            {aat(language, draft.enabled ? "aa_on_help" : "aa_off_help")}
          </p>
        </div>
        <div className="ui-field">
          <label htmlFor="aa-limit">{aat(language, "aa_limit")}</label>
          <div className="ui-money">
            <span aria-hidden="true">$</span>
            <input
              aria-describedby={
                errors.limit === undefined ? "aa-used" : "aa-used aa-limit-e"
              }
              aria-invalid={errors.limit !== undefined}
              id="aa-limit"
              inputMode="decimal"
              onChange={(event) => {
                change({ limit: event.target.value });
              }}
              value={draft.limit}
            />
          </div>
          <p className="help" id="aa-used">
            {aat(language, "aa_used", card.month_cost, card.month_used_percent)}
          </p>
          <FieldError id="aa-limit-e" text={errors.limit ?? null} />
        </div>
        <div className="ui-field">
          <label htmlFor="aa-reason">
            {aat(language, "aa_reason")}
            <span className="req">{aat(language, "aa_required")}</span>
          </label>
          <input
            aria-describedby={
              errors.reason === undefined ? undefined : "aa-reason-e"
            }
            aria-invalid={errors.reason !== undefined}
            autoComplete="off"
            id="aa-reason"
            maxLength={500}
            onChange={(event) => {
              change({ reason: event.target.value });
            }}
            value={draft.reason}
          />
          <FieldError id="aa-reason-e" text={errors.reason ?? null} />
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
              {aat(language, card.enabled ? "aa_saved_on" : "aa_saved_off")}
            </p>
          </div>
        )}
        <div className="ui-actions">
          <button className="ui-btn primary" disabled={busy} type="submit">
            {aat(language, busy ? "aa_saving" : "aa_save")}
          </button>
        </div>
      </form>
    </section>
  );
}
