// AI Manager step 3 (DL-263, mock-up phase 4 "Administration · Settings · AI Manager"): the
// Owner's settings card. Only the Owner (ai_manager.manage) sees the tab; the server checks it
// again. A change needs a reason and is saved with the version read (412 if someone saved first).
// AI Manager upgrade: the Manager's Telegram (DL-288) and the "Day review and needs attention"
// lines (DL-291) are their own sections below, each saved on its own.

import { type FormEvent, useCallback, useEffect, useState } from "react";

import { FieldError } from "../settings/BusinessTab";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import {
  type AiManagerApi,
  type AiManagerCard as Card,
  AiManagerChangedError,
  AiManagerForbiddenError,
  AiManagerInvalidError,
  centsFromText,
  usdText,
} from "./aiManagerClient";
import { ManagerTelegramSection } from "./ManagerTelegramSection";
import { ReviewLinesSection } from "./ReviewLinesSection";
import { ait } from "./text";

interface Draft {
  enabled: boolean;
  account: string;
  report: string;
  big: string;
  quietFrom: string;
  quietUntil: string;
  limit: string;
  reason: string;
}

function draftOf(card: Card): Draft {
  return {
    enabled: card.enabled,
    account:
      card.owner_telegram_user_id === null
        ? ""
        : String(card.owner_telegram_user_id),
    report: card.report_time,
    big: usdText(card.big_payment_usd_cents).slice(1).replace(/,/g, ""),
    quietFrom: card.quiet_from,
    quietUntil: card.quiet_until,
    limit: usdText(card.monthly_limit_usd_cents).slice(1).replace(/,/g, ""),
    reason: "",
  };
}

type FieldErrors = Partial<
  Record<"account" | "big" | "limit" | "reason", string>
>;

export function AiManagerSettingsCard({
  api,
  language,
  propertyId,
  active,
}: {
  api: AiManagerApi;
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
        error instanceof AiManagerForbiddenError ? "forbidden" : "failed",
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
    const account = draft.account.trim();
    const big = centsFromText(draft.big);
    const limit = centsFromText(draft.limit);
    // Every wrong field is marked at once, next to the field (screen checklist rule 13i).
    const found: FieldErrors = {};
    if (
      (account !== "" && !/^\d{1,13}$/.test(account)) ||
      (draft.enabled && account === "")
    ) {
      found.account = ait(language, "ai_need_account");
    }
    if (big === null) found.big = ait(language, "ai_bad_money");
    if (limit === null) found.limit = ait(language, "ai_bad_money");
    if (draft.reason.trim() === "")
      found.reason = ait(language, "ai_need_reason");
    setErrors(found);
    if (Object.keys(found).length > 0 || big === null || limit === null) {
      setProblem(null);
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      const next = await api.save(propertyId, card.version, {
        enabled: draft.enabled,
        owner_telegram_user_id: account === "" ? null : Number(account),
        report_time: draft.report,
        big_payment_usd_cents: big,
        quiet_from: draft.quietFrom,
        quiet_until: draft.quietUntil,
        monthly_limit_usd_cents: limit,
        reason: draft.reason.trim(),
      });
      setCard(next);
      setDraft(draftOf(next));
      setSaved(true);
    } catch (error) {
      if (error instanceof AiManagerChangedError) {
        setProblem(ait(language, "ai_changed"));
        try {
          const latest = await api.read(propertyId);
          setCard(latest);
          setDraft({ ...draftOf(latest), reason: draft.reason });
        } catch {
          setState("failed");
        }
      } else if (error instanceof AiManagerInvalidError) {
        setProblem(ait(language, "ai_invalid"));
      } else {
        setProblem(ait(language, "ai_failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  if (state === "forbidden") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{ait(language, "ai_forbidden")}</p>
      </div>
    );
  }
  if (state === "failed") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{ait(language, "ai_failed")}</p>
        <button className="ui-btn" onClick={() => void load()} type="button">
          {ait(language, "ai_retry")}
        </button>
      </div>
    );
  }
  if (state === "loading" || card === null || draft === null) {
    return (
      <p className="ui-muted" role="status">
        {ait(language, "ai_loading")}
      </p>
    );
  }
  return (
    <>
      <section aria-labelledby="ai-card-title" className="ui-card">
        <header className="ui-chead">
          <h2 id="ai-card-title">{ait(language, "ai_card_title")}</h2>
          <p className="ui-small ui-muted">{ait(language, "ai_card_sub")}</p>
        </header>
        <form
          className="ui-formpage ui-form"
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          <div className="ui-field">
            <label className="ui-chk">
              <input
                aria-describedby="ai-on-help"
                checked={draft.enabled}
                onChange={(event) => {
                  change({ enabled: event.target.checked });
                }}
                type="checkbox"
              />
              {ait(language, "ai_on")}
            </label>
            <p className="help" id="ai-on-help">
              {ait(language, card.enabled ? "ai_on_help" : "ai_off_help")}
            </p>
          </div>
          <div className="ui-field">
            <label htmlFor="ai-account">{ait(language, "ai_account")}</label>
            <input
              aria-describedby={
                errors.account === undefined
                  ? "ai-account-help"
                  : "ai-account-help ai-account-e"
              }
              aria-invalid={errors.account !== undefined}
              autoComplete="off"
              id="ai-account"
              inputMode="numeric"
              onChange={(event) => {
                change({ account: event.target.value });
              }}
              value={draft.account}
            />
            <p className="help" id="ai-account-help">
              {ait(language, "ai_account_help")}
            </p>
            <FieldError id="ai-account-e" text={errors.account ?? null} />
          </div>
          <div className="ui-row2">
            <div className="ui-field">
              <label htmlFor="ai-report">{ait(language, "ai_report")}</label>
              <input
                id="ai-report"
                onChange={(event) => {
                  change({ report: event.target.value });
                }}
                type="time"
                value={draft.report}
              />
            </div>
            <div className="ui-field">
              <label htmlFor="ai-big">{ait(language, "ai_big")}</label>
              <div className="ui-money">
                <span aria-hidden="true">$</span>
                <input
                  aria-describedby={
                    errors.big === undefined ? undefined : "ai-big-e"
                  }
                  aria-invalid={errors.big !== undefined}
                  id="ai-big"
                  inputMode="decimal"
                  onChange={(event) => {
                    change({ big: event.target.value });
                  }}
                  value={draft.big}
                />
              </div>
              <FieldError id="ai-big-e" text={errors.big ?? null} />
            </div>
          </div>
          <fieldset className="ui-radios">
            <legend>{ait(language, "ai_quiet")}</legend>
            <div className="ui-row2">
              <div className="ui-field">
                <label htmlFor="ai-quiet-from">
                  {ait(language, "ai_quiet_from")}
                </label>
                <input
                  id="ai-quiet-from"
                  onChange={(event) => {
                    change({ quietFrom: event.target.value });
                  }}
                  type="time"
                  value={draft.quietFrom}
                />
              </div>
              <div className="ui-field">
                <label htmlFor="ai-quiet-until">
                  {ait(language, "ai_quiet_until")}
                </label>
                <input
                  id="ai-quiet-until"
                  onChange={(event) => {
                    change({ quietUntil: event.target.value });
                  }}
                  type="time"
                  value={draft.quietUntil}
                />
              </div>
            </div>
          </fieldset>
          <div className="ui-field">
            <label htmlFor="ai-limit">{ait(language, "ai_limit")}</label>
            <div className="ui-money">
              <span aria-hidden="true">$</span>
              <input
                aria-describedby={
                  errors.limit === undefined ? "ai-used" : "ai-used ai-limit-e"
                }
                aria-invalid={errors.limit !== undefined}
                id="ai-limit"
                inputMode="decimal"
                onChange={(event) => {
                  change({ limit: event.target.value });
                }}
                value={draft.limit}
              />
            </div>
            <p className="help" id="ai-used">
              {ait(
                language,
                "ai_used",
                card.month_cost,
                card.month_used_percent,
              )}
            </p>
            <FieldError id="ai-limit-e" text={errors.limit ?? null} />
          </div>
          <div className="ui-field">
            <label htmlFor="ai-reason">
              {ait(language, "ai_reason")}
              <span className="req">{ait(language, "ai_required")}</span>
            </label>
            <input
              aria-describedby={
                errors.reason === undefined ? undefined : "ai-reason-e"
              }
              aria-invalid={errors.reason !== undefined}
              autoComplete="off"
              id="ai-reason"
              maxLength={500}
              onChange={(event) => {
                change({ reason: event.target.value });
              }}
              value={draft.reason}
            />
            <FieldError id="ai-reason-e" text={errors.reason ?? null} />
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
                {ait(language, card.enabled ? "ai_saved_on" : "ai_saved_off")}
              </p>
            </div>
          )}
          <div className="ui-actions">
            <button className="ui-btn primary" disabled={busy} type="submit">
              {ait(language, busy ? "ai_saving" : "ai_save")}
            </button>
          </div>
        </form>
      </section>
      <ManagerTelegramSection
        api={api}
        card={card}
        language={language}
        // Only the card (its version and the Manager) changes; unsaved edits above stay.
        onCard={setCard}
        propertyId={propertyId}
      />
      <ReviewLinesSection
        api={api}
        card={card}
        language={language}
        onCard={setCard}
        propertyId={propertyId}
      />
    </>
  );
}
