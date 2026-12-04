// Tenant helper step 6 (DL-274, mock-up phase 4 "Administration · Settings · Tenant helper"):
// the Owner's settings tab. Only the Owner (tenant_helper.manage) sees the tab; the server checks
// it again. A change needs a reason and is saved with the version read (412 if someone saved
// first). AI staff design PR 6 (DL-370, mock-up "Tenant helper: Settings"): two short sections,
// Answers and Money limit, each with its own Save bar; the reason box shows after a change, and
// saving one section sends the other values as read. On and off is the switch at the top of the
// page (DL-367).

import { useCallback, useEffect, useState } from "react";

import { centsFromText, usdText } from "../aimanager/aiManagerClient";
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
  type TenantHelperApi,
  type TenantHelperCard as Card,
  TenantHelperChangedError,
  TenantHelperForbiddenError,
  TenantHelperInvalidError,
} from "./tenantHelperClient";
import { tht } from "./text";

type Field = "limit" | "perDay";
type Section = "answers" | "limit";

function fieldsOf(card: Card): Record<Field, string> {
  return {
    limit: usdText(card.monthly_limit_usd_cents).slice(1).replace(/,/g, ""),
    perDay: String(card.daily_answers_per_tenant),
  };
}

const SECTIONS: Record<Section, readonly Field[]> = {
  answers: ["perDay"],
  limit: ["limit"],
};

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
        error instanceof TenantHelperForbiddenError ? "forbidden" : "failed",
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
  if (state === "loading" || card === null) {
    return (
      <p className="ui-muted" role="status">
        {tht(language, "th_loading")}
      </p>
    );
  }
  return (
    <HelperSections
      api={api}
      card={card}
      language={language}
      onCard={setCard}
      onLost={() => {
        setState("failed");
      }}
      propertyId={propertyId}
    />
  );
}

function HelperSections({
  api,
  language,
  propertyId,
  card,
  onCard,
  onLost,
}: {
  api: TenantHelperApi;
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
      if (section === "answers") {
        return answersFromText(fields.perDay) === null
          ? { perDay: tht(language, "th_bad_count") }
          : {};
      }
      const limit = centsFromText(fields.limit);
      return limit === null || limit > 100_000
        ? { limit: tht(language, "th_bad_money") }
        : {};
    },
    // Checked above: both values are right before a save.
    save: (fields, reason) =>
      api.save(propertyId, card.version, {
        enabled: card.enabled,
        monthly_limit_usd_cents: centsFromText(fields.limit) ?? 0,
        daily_answers_per_tenant: answersFromText(fields.perDay) ?? 0,
        reason,
      }),
    reread: () => api.read(propertyId),
    failure: (error) =>
      error instanceof TenantHelperChangedError
        ? { text: tht(language, "th_changed"), changed: true }
        : {
            text: tht(
              language,
              error instanceof TenantHelperInvalidError
                ? "th_invalid"
                : "th_failed",
            ),
            changed: false,
          },
    lost: onLost,
  });
  return (
    <>
      <SettingsSection
        form={form}
        id="th-answers"
        language={language}
        section="answers"
        title={ast(language, "sec_answers")}
      >
        <UnitField
          form={form}
          help={tht(language, "th_per_day_help")}
          id="th-per-day"
          label={tht(language, "th_per_day")}
          language={language}
          name="perDay"
          section="answers"
          unit={ast(language, "u_per_tenant")}
        />
      </SettingsSection>
      <SettingsSection
        form={form}
        id="th-money"
        language={language}
        section="limit"
        title={ast(language, "sec_limit")}
      >
        <UnitField
          form={form}
          id="th-limit"
          label={tht(language, "th_limit")}
          language={language}
          money
          name="limit"
          section="limit"
          unit={ast(language, "u_month")}
        />
        <UsedBar
          percent={card.month_used_percent}
          text={tht(
            language,
            "th_used",
            card.month_cost,
            card.month_used_percent,
          )}
        />
      </SettingsSection>
    </>
  );
}
