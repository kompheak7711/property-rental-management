// Accountant AI step 6 (DL-281, mock-up phase 4 "Administration · Settings · Accountant AI"):
// the Owner's settings tab. Only the Owner (accountant_ai.manage) sees the tab; the server checks
// it again. A change needs a reason and is saved with the version read (412 if someone saved
// first). The Business rule "Unusual expense" stays on the Business rules tab. AI staff design
// PR 6 (DL-370): one short Money limit section with its own Save bar; the reason box shows after
// a change. On and off is the switch at the top of the page (DL-367).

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
  type AccountantAiApi,
  type AccountantAiCard as Card,
  AccountantAiChangedError,
  AccountantAiForbiddenError,
  AccountantAiInvalidError,
} from "./accountantAiClient";
import { aat } from "./text";

type Field = "limit";
type Section = "limit";

function fieldsOf(card: Card): Record<Field, string> {
  return {
    limit: usdText(card.monthly_limit_usd_cents).slice(1).replace(/,/g, ""),
  };
}

const SECTIONS: Record<Section, readonly Field[]> = { limit: ["limit"] };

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
        error instanceof AccountantAiForbiddenError ? "forbidden" : "failed",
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
  if (state === "loading" || card === null) {
    return (
      <p className="ui-muted" role="status">
        {aat(language, "aa_loading")}
      </p>
    );
  }
  return (
    <AccountantSections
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

function AccountantSections({
  api,
  language,
  propertyId,
  card,
  onCard,
  onLost,
}: {
  api: AccountantAiApi;
  language: Language;
  propertyId: string;
  card: Card;
  onCard: (card: Card) => void;
  onLost: () => void;
}) {
  const form = useSections(card, onCard, {
    fieldsOf,
    sections: SECTIONS,
    check: (_section, fields) => {
      const limit = centsFromText(fields.limit);
      return limit === null || limit > 100_000
        ? { limit: aat(language, "aa_bad_money") }
        : {};
    },
    // Checked above: the value is right before a save.
    save: (fields, reason) =>
      api.save(propertyId, card.version, {
        enabled: card.enabled,
        monthly_limit_usd_cents: centsFromText(fields.limit) ?? 0,
        reason,
      }),
    reread: () => api.read(propertyId),
    failure: (error) =>
      error instanceof AccountantAiChangedError
        ? { text: aat(language, "aa_changed"), changed: true }
        : {
            text: aat(
              language,
              error instanceof AccountantAiInvalidError
                ? "aa_invalid"
                : "aa_failed",
            ),
            changed: false,
          },
    lost: onLost,
  });
  return (
    <SettingsSection
      form={form}
      id="aa-money"
      language={language}
      section="limit"
      title={ast(language, "sec_limit")}
    >
      <UnitField
        form={form}
        id="aa-limit"
        label={aat(language, "aa_limit")}
        language={language}
        money
        name="limit"
        section="limit"
        unit={ast(language, "u_month")}
      />
      <UsedBar
        percent={card.month_used_percent}
        text={aat(
          language,
          "aa_used",
          card.month_cost,
          card.month_used_percent,
        )}
      />
    </SettingsSection>
  );
}
