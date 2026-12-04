// AI Manager step 3 (DL-263, mock-up phase 4 "Administration · Settings · AI Manager"): the
// Owner's settings card. Only the Owner (ai_manager.manage) sees the tab; the server checks it
// again. A change needs a reason and is saved with the version read (412 if someone saved first).
// AI Manager upgrade: the Manager's Telegram (DL-288) and the "Day review and needs attention"
// lines (DL-291) are their own sections below, each saved on its own. AI staff design PR 6
// (DL-370): the settings are four short sections (Your Telegram, Reports and warnings, Quiet
// hours, Money limit), each with its own Save bar; the reason box shows after a change, and
// saving one section sends the other values as read. On and off is the switch at the top of the
// page (DL-367).

import { useCallback, useEffect, useState } from "react";

import {
  SettingsSection,
  UnitField,
  UsedBar,
  useSections,
} from "../aistaff/SettingsParts";
import { ast } from "../aistaff/text";
import { Icon } from "../shell/icons";
import type { Language } from "../signInText";
import {
  type AiManagerApi,
  type AiManagerCard as Card,
  AiManagerForbiddenError,
  centsFromText,
  usdText,
} from "./aiManagerClient";
import { ManagerTelegramSection } from "./ManagerTelegramSection";
import { ReviewLinesSection } from "./ReviewLinesSection";
import { managerFailure } from "./saveFailure";
import { ait } from "./text";

type Field =
  | "account"
  | "report"
  | "big"
  | "quietFrom"
  | "quietUntil"
  | "limit";
type Section = "telegram" | "reports" | "quiet" | "limit";

function fieldsOf(card: Card): Record<Field, string> {
  return {
    account:
      card.owner_telegram_user_id === null
        ? ""
        : String(card.owner_telegram_user_id),
    report: card.report_time,
    big: usdText(card.big_payment_usd_cents).slice(1).replace(/,/g, ""),
    quietFrom: card.quiet_from,
    quietUntil: card.quiet_until,
    limit: usdText(card.monthly_limit_usd_cents).slice(1).replace(/,/g, ""),
  };
}

const SECTIONS: Record<Section, readonly Field[]> = {
  telegram: ["account"],
  reports: ["report", "big"],
  quiet: ["quietFrom", "quietUntil"],
  limit: ["limit"],
};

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
  const [state, setState] = useState<
    "loading" | "ready" | "failed" | "forbidden"
  >("loading");

  const load = useCallback(async () => {
    setState("loading");
    try {
      setCard(await api.read(propertyId));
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
  if (state === "loading" || card === null) {
    return (
      <p className="ui-muted" role="status">
        {ait(language, "ai_loading")}
      </p>
    );
  }
  const lost = () => {
    setState("failed");
  };
  return (
    <>
      <ManagerSections
        api={api}
        card={card}
        language={language}
        onCard={setCard}
        onLost={lost}
        propertyId={propertyId}
      />
      <ManagerTelegramSection
        api={api}
        card={card}
        language={language}
        // Only the card (its version and the Manager) changes; unsaved edits above stay.
        onCard={setCard}
        onLost={lost}
        propertyId={propertyId}
      />
      <ReviewLinesSection
        api={api}
        card={card}
        language={language}
        onCard={setCard}
        onLost={lost}
        propertyId={propertyId}
      />
    </>
  );
}

function ManagerSections({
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
  onCard: (card: Card) => void;
  onLost: () => void;
}) {
  const form = useSections(card, onCard, {
    fieldsOf,
    sections: SECTIONS,
    check: (section, fields) => {
      const found: Partial<Record<Field, string>> = {};
      if (section === "telegram") {
        const account = fields.account.trim();
        // The AI Manager answers only the Owner's account: while it is on, the number is needed.
        if (
          (account !== "" && !/^\d{1,13}$/.test(account)) ||
          (card.enabled && account === "")
        ) {
          found.account = ait(language, "ai_need_account");
        }
      } else if (section === "reports") {
        if (centsFromText(fields.big) === null) {
          found.big = ait(language, "ai_bad_money");
        }
      } else if (section === "limit") {
        if (centsFromText(fields.limit) === null) {
          found.limit = ait(language, "ai_bad_money");
        }
      }
      return found;
    },
    // Checked above: the section's values are right, the others are as read.
    save: (fields, reason) => {
      const account = fields.account.trim();
      return api.save(propertyId, card.version, {
        enabled: card.enabled,
        owner_telegram_user_id: account === "" ? null : Number(account),
        report_time: fields.report,
        big_payment_usd_cents: centsFromText(fields.big) ?? 0,
        quiet_from: fields.quietFrom,
        quiet_until: fields.quietUntil,
        monthly_limit_usd_cents: centsFromText(fields.limit) ?? 0,
        reason,
      });
    },
    reread: () => api.read(propertyId),
    failure: (error) => managerFailure(language, error),
    lost: onLost,
  });
  return (
    <>
      <SettingsSection
        form={form}
        id="ai-tg"
        language={language}
        section="telegram"
        title={ast(language, "sec_telegram")}
      >
        <UnitField
          form={form}
          help={ait(language, "ai_account_help")}
          id="ai-account"
          label={ait(language, "ai_account")}
          language={language}
          name="account"
          section="telegram"
        />
      </SettingsSection>
      <SettingsSection
        form={form}
        id="ai-reports"
        language={language}
        section="reports"
        title={ast(language, "sec_reports")}
      >
        <UnitField
          form={form}
          id="ai-report"
          label={ait(language, "ai_report")}
          language={language}
          name="report"
          section="reports"
          time
        />
        <UnitField
          form={form}
          id="ai-big"
          label={ait(language, "ai_big")}
          language={language}
          money
          name="big"
          section="reports"
          unit={ast(language, "u_or_more")}
        />
      </SettingsSection>
      <SettingsSection
        form={form}
        id="ai-quiet"
        language={language}
        section="quiet"
        title={ast(language, "sec_quiet")}
      >
        <p className="ais-sec-note">{ast(language, "quiet_help")}</p>
        <div className="ui-row2">
          <UnitField
            form={form}
            id="ai-quiet-from"
            label={ait(language, "ai_quiet_from")}
            language={language}
            name="quietFrom"
            section="quiet"
            time
          />
          <UnitField
            form={form}
            id="ai-quiet-until"
            label={ait(language, "ai_quiet_until")}
            language={language}
            name="quietUntil"
            section="quiet"
            time
          />
        </div>
      </SettingsSection>
      <SettingsSection
        form={form}
        id="ai-money"
        language={language}
        section="limit"
        title={ast(language, "sec_limit")}
      >
        <UnitField
          form={form}
          id="ai-limit"
          label={ait(language, "ai_limit")}
          language={language}
          money
          name="limit"
          section="limit"
          unit={ast(language, "u_month")}
        />
        <UsedBar
          percent={card.month_used_percent}
          text={ait(
            language,
            "ai_used",
            card.month_cost,
            card.month_used_percent,
          )}
        />
      </SettingsSection>
    </>
  );
}
