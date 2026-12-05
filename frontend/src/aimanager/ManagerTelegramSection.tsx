// AI Manager upgrade step 1 (DL-288): the "Manager's Telegram" line on the Owner's AI Manager
// settings card. The Owner picks the Manager's app account and types the Manager's Telegram
// account number; the bot then answers the Manager too, with only the Manager's rights. A change
// needs a reason and is saved with the version read (412 if someone saved first). AI staff design
// PR 6 (DL-370): a short section like the others, with its own Save bar; the reason box shows
// after a change.

import {
  SettingsSection,
  UnitField,
  useSections,
} from "../aistaff/SettingsParts";
import { FieldError } from "../settings/BusinessTab";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import { managerFailure } from "./saveFailure";
import {
  type AiManagerApi,
  type AiManagerCard as Card,
} from "./aiManagerClient";
import { ait } from "./text";

type Field = "user" | "account";

function fieldsOf(card: Card): Record<Field, string> {
  return {
    user: card.manager_actor_id ?? "",
    account:
      card.manager_telegram_user_id === null
        ? ""
        : String(card.manager_telegram_user_id),
  };
}

const SECTIONS: Record<"manager", readonly Field[]> = {
  manager: ["user", "account"],
};

export function ManagerTelegramSection({
  api,
  language,
  propertyId,
  card,
  onCard,
  onLost,
}: {
  api: AiManagerApi;
  language: Language;
  propertyId: string;
  card: Card;
  onCard: (next: Card) => void;
  onLost: () => void;
}) {
  const form = useSections(card, onCard, {
    fieldsOf,
    sections: SECTIONS,
    check: (_section, fields) => {
      const typed = fields.account.trim();
      const found: Partial<Record<Field, string>> = {};
      if (typed !== "" && !/^\d{1,13}$/.test(typed)) {
        found.account = ait(language, "am_bad_account");
      } else if (
        typed !== "" &&
        Number(typed) === card.owner_telegram_user_id
      ) {
        found.account = ait(language, "am_owner_account");
      } else if ((fields.user === "") !== (typed === "")) {
        found[fields.user === "" ? "user" : "account"] = ait(
          language,
          "am_need_both",
        );
      }
      return found;
    },
    save: (fields, reason) => {
      const typed = fields.account.trim();
      return api.saveManager(propertyId, card.version, {
        manager_actor_id: fields.user === "" ? null : fields.user,
        manager_telegram_user_id: typed === "" ? null : Number(typed),
        reason,
      });
    },
    reread: () => api.read(propertyId),
    failure: (error) => managerFailure(language, error, "am_invalid"),
    lost: onLost,
  });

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

  const languageName =
    card.manager_language === null
      ? null
      : ait(
          language,
          card.manager_language === "km" ? "am_lang_km" : "am_lang_en",
        );
  const userError = form.error("manager", "user");

  return (
    <SettingsSection
      form={form}
      id="ai-manager"
      language={language}
      savedText={ait(
        language,
        card.manager_actor_id === null ? "am_saved_none" : "am_saved",
      )}
      section="manager"
      title={ait(language, "am_title")}
    >
      <p className="ais-sec-note">{ait(language, "am_sub")}</p>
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
      <div className="ui-field">
        <label htmlFor="ai-manager-user">{ait(language, "am_user")}</label>
        <select
          aria-describedby={
            userError === null ? undefined : "ai-manager-user-e"
          }
          aria-invalid={userError !== null}
          id="ai-manager-user"
          onChange={(event) => {
            form.set("user", event.target.value);
          }}
          value={form.value("user")}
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
        <FieldError id="ai-manager-user-e" text={userError} />
      </div>
      <UnitField
        form={form}
        help={ait(language, "am_account_help")}
        id="ai-manager-account"
        label={ait(language, "am_account")}
        language={language}
        name="account"
        section="manager"
      />
    </SettingsSection>
  );
}
