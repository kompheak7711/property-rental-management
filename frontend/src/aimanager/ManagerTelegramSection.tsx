// AI Manager upgrade step 1 (DL-288): the "Manager's Telegram" line on the Owner's AI Manager
// settings card. The Owner picks the Manager's app account and types the Manager's Telegram
// account number; the bot then answers the Manager too, with only the Manager's rights. A change
// needs a reason and is saved with the version read (412 if someone saved first).

import { type FormEvent, useState } from "react";

import { FieldError } from "../settings/BusinessTab";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import {
  type AiManagerApi,
  type AiManagerCard as Card,
  AiManagerChangedError,
  AiManagerInvalidError,
} from "./aiManagerClient";
import { ait } from "./text";

type Errors = Partial<Record<"user" | "account" | "reason", string>>;

export function ManagerTelegramSection({
  api,
  language,
  propertyId,
  card,
  onCard,
}: {
  api: AiManagerApi;
  language: Language;
  propertyId: string;
  card: Card;
  onCard: (next: Card) => void;
}) {
  const [user, setUser] = useState(card.manager_actor_id ?? "");
  const [account, setAccount] = useState(
    card.manager_telegram_user_id === null
      ? ""
      : String(card.manager_telegram_user_id),
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<"set" | "cleared" | null>(null);
  const [busy, setBusy] = useState(false);

  // A newer card (saved here, above, or by someone else) shows its saved Manager. The check runs
  // while rendering, not in an effect: an effect ran after the first paint and could undo a
  // Manager picked at once (the flaky TEST-FE-2502, as in ReviewLinesSection).
  const savedManager = `${card.manager_actor_id ?? ""}|${String(card.manager_telegram_user_id ?? "")}`;
  const [shownManager, setShownManager] = useState(savedManager);
  if (shownManager !== savedManager) {
    setShownManager(savedManager);
    setUser(card.manager_actor_id ?? "");
    setAccount(
      card.manager_telegram_user_id === null
        ? ""
        : String(card.manager_telegram_user_id),
    );
  }

  // The saved Manager stays in the list even if the role was taken away since.
  const choices =
    card.manager_actor_id !== null &&
    !card.manager_choices.some(
      (choice) => choice.actor_id === card.manager_actor_id,
    )
      ? [
          ...card.manager_choices,
          {
            actor_id: card.manager_actor_id,
            name: card.manager_name ?? card.manager_actor_id,
          },
        ]
      : card.manager_choices;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = account.trim();
    const found: Errors = {};
    if (typed !== "" && !/^\d{1,13}$/.test(typed)) {
      found.account = ait(language, "am_bad_account");
    } else if (typed !== "" && Number(typed) === card.owner_telegram_user_id) {
      found.account = ait(language, "am_owner_account");
    } else if ((user === "") !== (typed === "")) {
      found[user === "" ? "user" : "account"] = ait(language, "am_need_both");
    }
    if (reason.trim() === "") found.reason = ait(language, "ai_need_reason");
    setErrors(found);
    setProblem(null);
    setSaved(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const next = await api.saveManager(propertyId, card.version, {
        manager_actor_id: user === "" ? null : user,
        manager_telegram_user_id: typed === "" ? null : Number(typed),
        reason: reason.trim(),
      });
      onCard(next);
      setReason("");
      setSaved(next.manager_actor_id === null ? "cleared" : "set");
    } catch (error) {
      if (error instanceof AiManagerChangedError) {
        setProblem(ait(language, "ai_changed"));
        try {
          onCard(await api.read(propertyId));
        } catch {
          setProblem(ait(language, "ai_failed"));
        }
      } else if (error instanceof AiManagerInvalidError) {
        setProblem(ait(language, "am_invalid"));
      } else {
        setProblem(ait(language, "ai_failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  const languageName =
    card.manager_language === null
      ? null
      : ait(
          language,
          card.manager_language === "km" ? "am_lang_km" : "am_lang_en",
        );

  return (
    <section aria-labelledby="ai-manager-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="ai-manager-title">{ait(language, "am_title")}</h2>
        <p className="ui-small ui-muted">{ait(language, "am_sub")}</p>
      </header>
      <p className="ui-small" data-testid="ai-manager-now">
        {card.manager_actor_id === null ||
        card.manager_telegram_user_id === null
          ? ait(language, "am_now_none")
          : ait(
              language,
              "am_now",
              card.manager_name ?? "",
              card.manager_telegram_user_id,
            )}
        {card.manager_actor_id !== null && (
          <>
            {" "}
            {languageName === null
              ? ait(language, "am_language_none")
              : ait(language, "am_language", languageName)}
          </>
        )}
      </p>
      {!card.enabled && card.manager_actor_id !== null && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{ait(language, "am_off_note")}</p>
        </div>
      )}
      <form
        className="ui-formpage ui-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div className="ui-field">
          <label htmlFor="ai-manager-user">{ait(language, "am_user")}</label>
          <select
            aria-describedby={
              errors.user === undefined ? undefined : "ai-manager-user-e"
            }
            aria-invalid={errors.user !== undefined}
            id="ai-manager-user"
            onChange={(event) => {
              setUser(event.target.value);
              setSaved(null);
            }}
            value={user}
          >
            <option value="">{ait(language, "am_user_none")}</option>
            {choices.map((choice) => (
              <option key={choice.actor_id} value={choice.actor_id}>
                {choice.name}
              </option>
            ))}
          </select>
          {choices.length === 0 && (
            <p className="help">{ait(language, "am_no_choices")}</p>
          )}
          <FieldError id="ai-manager-user-e" text={errors.user ?? null} />
        </div>
        <div className="ui-field">
          <label htmlFor="ai-manager-account">
            {ait(language, "am_account")}
          </label>
          <input
            aria-describedby={
              errors.account === undefined
                ? "ai-manager-account-help"
                : "ai-manager-account-help ai-manager-account-e"
            }
            aria-invalid={errors.account !== undefined}
            autoComplete="off"
            id="ai-manager-account"
            inputMode="numeric"
            onChange={(event) => {
              setAccount(event.target.value);
              setSaved(null);
            }}
            value={account}
          />
          <p className="help" id="ai-manager-account-help">
            {ait(language, "am_account_help")}
          </p>
          <FieldError id="ai-manager-account-e" text={errors.account ?? null} />
        </div>
        <div className="ui-field">
          <label htmlFor="ai-manager-reason">
            {ait(language, "am_reason")}
            <span className="req">{ait(language, "ai_required")}</span>
          </label>
          <input
            aria-describedby={
              errors.reason === undefined ? undefined : "ai-manager-reason-e"
            }
            aria-invalid={errors.reason !== undefined}
            autoComplete="off"
            id="ai-manager-reason"
            maxLength={500}
            onChange={(event) => {
              setReason(event.target.value);
            }}
            value={reason}
          />
          <FieldError id="ai-manager-reason-e" text={errors.reason ?? null} />
        </div>
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        {saved !== null && (
          <div className="ui-notice info" role="status">
            <Icon name="check" />
            <p>
              {ait(language, saved === "set" ? "am_saved" : "am_saved_none")}
            </p>
          </div>
        )}
        <div className="ui-actions">
          <button className="ui-btn" disabled={busy} type="submit">
            {ait(language, busy ? "ai_saving" : "am_save")}
          </button>
        </div>
      </form>
    </section>
  );
}
