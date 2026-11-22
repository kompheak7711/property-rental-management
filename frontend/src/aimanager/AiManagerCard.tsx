// AI Manager step 3 (DL-263, mock-up phase 4 "Administration · Settings · AI Manager"): the
// Owner's settings card. Only the Owner (ai_manager.manage) sees the tab; the server checks it
// again. A change needs a reason and is saved with the version read (412 if someone saved first).

import { type FormEvent, useCallback, useEffect, useState } from "react";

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
    if (account !== "" && !/^\d{1,13}$/.test(account)) {
      setProblem(ait(language, "ai_need_account"));
      return;
    }
    if (draft.enabled && account === "") {
      setProblem(ait(language, "ai_need_account"));
      return;
    }
    const big = centsFromText(draft.big);
    const limit = centsFromText(draft.limit);
    if (big === null || limit === null) {
      setProblem(ait(language, "ai_bad_money"));
      return;
    }
    if (draft.reason.trim() === "") {
      setProblem(ait(language, "ai_need_reason"));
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
    <section aria-labelledby="ai-card-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="ai-card-title">{ait(language, "ai_card_title")}</h2>
        <p className="ui-small ui-muted">{ait(language, "ai_card_sub")}</p>
      </header>
      <form noValidate onSubmit={(event) => void submit(event)}>
        <label className="ui-chk">
          <input
            checked={draft.enabled}
            onChange={(event) => {
              change({ enabled: event.target.checked });
            }}
            type="checkbox"
          />
          {ait(language, "ai_on")}
        </label>
        <div className="ui-field">
          <label htmlFor="ai-account">{ait(language, "ai_account")}</label>
          <input
            aria-describedby="ai-account-help"
            id="ai-account"
            inputMode="numeric"
            onChange={(event) => {
              change({ account: event.target.value });
            }}
            value={draft.account}
          />
          <p className="ui-small ui-muted" id="ai-account-help">
            {ait(language, "ai_account_help")}
          </p>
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
            <input
              id="ai-big"
              inputMode="decimal"
              onChange={(event) => {
                change({ big: event.target.value });
              }}
              value={draft.big}
            />
          </div>
        </div>
        <fieldset className="ui-field">
          <legend>{ait(language, "ai_quiet")}</legend>
          <div className="ui-row2">
            <label>
              {ait(language, "ai_quiet_from")}{" "}
              <input
                onChange={(event) => {
                  change({ quietFrom: event.target.value });
                }}
                type="time"
                value={draft.quietFrom}
              />
            </label>
            <label>
              {ait(language, "ai_quiet_until")}{" "}
              <input
                onChange={(event) => {
                  change({ quietUntil: event.target.value });
                }}
                type="time"
                value={draft.quietUntil}
              />
            </label>
          </div>
        </fieldset>
        <div className="ui-field">
          <label htmlFor="ai-limit">{ait(language, "ai_limit")}</label>
          <input
            aria-describedby="ai-used"
            id="ai-limit"
            inputMode="decimal"
            onChange={(event) => {
              change({ limit: event.target.value });
            }}
            value={draft.limit}
          />
          <p className="ui-small ui-muted" id="ai-used">
            {ait(language, "ai_used", card.month_cost, card.month_used_percent)}
          </p>
        </div>
        <div className="ui-field">
          <label htmlFor="ai-reason">{ait(language, "ai_reason")}</label>
          <input
            id="ai-reason"
            maxLength={500}
            onChange={(event) => {
              change({ reason: event.target.value });
            }}
            value={draft.reason}
          />
        </div>
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        {saved && (
          <p className="ui-small" role="status">
            {ait(language, "ai_saved")}
          </p>
        )}
        <button className="ui-btn primary" disabled={busy} type="submit">
          {ait(language, "ai_save")}
        </button>
      </form>
    </section>
  );
}
