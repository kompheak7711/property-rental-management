// AI staff design PR 3 (DL-367): the four AI pages. Each one puts the AI's history page in the
// Chats tab (Work log for the Accountant AI) and the AI's settings cards, moved here unchanged
// from Administration, Settings, in the Settings tab. The switch saves each AI's settings back
// as they were read, with only On or Off changed.
// PR 4 (DL-368): each page gives its own Today sections, and its main setting for This month.

import { useMemo } from "react";

import { AccountantAiSettingsCard } from "../accountantai/AccountantAiCard";
import { AccountantAiHistoryPage } from "../accountantai/AccountantAiHistoryPage";
import {
  type AccountantAiApi,
  accountantAiApi,
} from "../accountantai/accountantAiClient";
import { aat } from "../accountantai/text";
import { type AiOfficeApi, aiOfficeApi } from "../aioffice/aiOfficeClient";
import { AiManagerSettingsCard } from "../aimanager/AiManagerCard";
import { AiManagerHistoryPage } from "../aimanager/AiManagerHistoryPage";
import { type AiManagerApi, aiManagerApi } from "../aimanager/aiManagerClient";
import { ReportsGroupCard } from "../aimanager/ReportsGroupCard";
import {
  type ReportsGroupApi,
  reportsGroupApi,
} from "../aimanager/reportsGroupClient";
import { ait } from "../aimanager/text";
import { FrontDeskAiTab } from "../frontdeskai/FrontDeskAiCard";
import { FrontDeskAiHistoryPage } from "../frontdeskai/FrontDeskAiHistoryPage";
import {
  type FrontDeskAiApi,
  frontDeskAiApi,
} from "../frontdeskai/frontDeskAiClient";
import { fdt } from "../frontdeskai/text";
import type { Language } from "../signInText";
import { TenantHelperSettingsCard } from "../tenanthelper/TenantHelperCard";
import { TenantHelperHistoryPage } from "../tenanthelper/TenantHelperHistoryPage";
import {
  type TenantHelperApi,
  tenantHelperApi,
} from "../tenanthelper/tenantHelperClient";
import { tht } from "../tenanthelper/text";
import { type AiPower, AiStaffPage } from "./AiStaffPage";
import { AccountantToday, HandoversToday, ManagerToday } from "./TodayParts";
import { ast } from "./text";

interface PageProps {
  active: boolean;
  language: Language;
  propertyId: string;
  capabilities: ReadonlySet<string> | null;
  /** The AI team reads: the day for the status, Today and This month, the Reports list, and the
   *  decisions on suggestions (tests pass a fake). */
  office?: Pick<AiOfficeApi, "day" | "reports" | "decide" | "faqDecide">;
}

export function aiManagerPower(api: AiManagerApi): AiPower {
  return {
    async turn(propertyId, enabled, reason) {
      const card = await api.read(propertyId);
      await api.save(propertyId, card.version, {
        enabled,
        owner_telegram_user_id: card.owner_telegram_user_id,
        report_time: card.report_time,
        big_payment_usd_cents: card.big_payment_usd_cents,
        quiet_from: card.quiet_from,
        quiet_until: card.quiet_until,
        monthly_limit_usd_cents: card.monthly_limit_usd_cents,
        reason,
      });
    },
    async setting(propertyId) {
      const card = await api.read(propertyId);
      return { key: "set_quiet", values: [card.quiet_from, card.quiet_until] };
    },
    onText: (language) => ait(language, "ai_on_help"),
    offText: (language) =>
      `${ast(language, "manager_off")} ${ait(language, "am_off_note")}`,
  };
}

export function tenantHelperPower(api: TenantHelperApi): AiPower {
  return {
    async turn(propertyId, enabled, reason) {
      const card = await api.read(propertyId);
      await api.save(propertyId, card.version, {
        enabled,
        monthly_limit_usd_cents: card.monthly_limit_usd_cents,
        daily_answers_per_tenant: card.daily_answers_per_tenant,
        reason,
      });
    },
    async setting(propertyId) {
      const card = await api.read(propertyId);
      return { key: "set_tenant", values: [card.daily_answers_per_tenant] };
    },
    onText: (language) => tht(language, "th_on_help"),
    offText: (language) => tht(language, "th_off_help"),
  };
}

export function frontDeskAiPower(api: FrontDeskAiApi): AiPower {
  return {
    async turn(propertyId, enabled, reason) {
      const card = await api.read(propertyId);
      await api.save(propertyId, card.version, {
        enabled,
        monthly_limit_usd_cents: card.monthly_limit_usd_cents,
        daily_answers_per_person: card.daily_answers_per_person,
        memory_days: card.memory_days,
        keep_months: card.keep_months,
        reason,
      });
    },
    async setting(propertyId) {
      const card = await api.read(propertyId);
      return { key: "set_person", values: [card.daily_answers_per_person] };
    },
    onText: (language) => fdt(language, "fd_on_help"),
    offText: (language) => fdt(language, "fd_off_help"),
  };
}

export function accountantAiPower(api: AccountantAiApi): AiPower {
  return {
    async turn(propertyId, enabled, reason) {
      const card = await api.read(propertyId);
      await api.save(propertyId, card.version, {
        enabled,
        monthly_limit_usd_cents: card.monthly_limit_usd_cents,
        reason,
      });
    },
    onText: (language) => aat(language, "aa_on_help"),
    offText: (language) => aat(language, "aa_off_help"),
  };
}

export function AiManagerPage({
  api = aiManagerApi,
  groupApi = reportsGroupApi,
  office = aiOfficeApi,
  ...page
}: PageProps & { api?: AiManagerApi; groupApi?: ReportsGroupApi }) {
  const power = useMemo(() => aiManagerPower(api), [api]);
  return (
    <AiStaffPage
      {...page}
      chats={(shown) => (
        <AiManagerHistoryPage
          active={shown}
          api={api}
          language={page.language}
          propertyId={page.propertyId}
        />
      )}
      office={office}
      power={power}
      settings={(shown) => (
        <>
          <AiManagerSettingsCard
            active={shown}
            api={api}
            language={page.language}
            propertyId={page.propertyId}
          />
          <ReportsGroupCard
            active={shown}
            api={groupApi}
            language={page.language}
            propertyId={page.propertyId}
          />
        </>
      )}
      staff="AI_MANAGER"
      today={(context) => (
        <ManagerToday
          {...context}
          language={page.language}
          office={office}
          propertyId={page.propertyId}
        />
      )}
    />
  );
}

export function TenantHelperPage({
  api = tenantHelperApi,
  office = aiOfficeApi,
  ...page
}: PageProps & { api?: TenantHelperApi }) {
  const power = useMemo(() => tenantHelperPower(api), [api]);
  return (
    <AiStaffPage
      {...page}
      chats={(shown) => (
        <TenantHelperHistoryPage
          active={shown}
          api={api}
          language={page.language}
          propertyId={page.propertyId}
        />
      )}
      office={office}
      power={power}
      settings={(shown) => (
        <TenantHelperSettingsCard
          active={shown}
          api={api}
          language={page.language}
          propertyId={page.propertyId}
        />
      )}
      staff="TENANT_HELPER"
      today={({ data }) => (
        <HandoversToday
          data={data}
          language={page.language}
          staff="TENANT_HELPER"
        />
      )}
    />
  );
}

export function FrontDeskAiPage({
  api = frontDeskAiApi,
  office = aiOfficeApi,
  ...page
}: PageProps & { api?: FrontDeskAiApi }) {
  const power = useMemo(() => frontDeskAiPower(api), [api]);
  return (
    <AiStaffPage
      {...page}
      chats={(shown) => (
        <FrontDeskAiHistoryPage
          active={shown}
          api={api}
          language={page.language}
          propertyId={page.propertyId}
        />
      )}
      office={office}
      power={power}
      settings={(shown) => (
        <FrontDeskAiTab
          active={shown}
          api={api}
          language={page.language}
          propertyId={page.propertyId}
        />
      )}
      staff="FRONT_DESK_AI"
      today={({ data }) => (
        <HandoversToday
          data={data}
          language={page.language}
          staff="FRONT_DESK_AI"
        />
      )}
    />
  );
}

export function AccountantAiPage({
  api = accountantAiApi,
  office = aiOfficeApi,
  ...page
}: PageProps & { api?: AccountantAiApi }) {
  const power = useMemo(() => accountantAiPower(api), [api]);
  return (
    <AiStaffPage
      {...page}
      chats={(shown) => (
        <AccountantAiHistoryPage
          active={shown}
          api={api}
          language={page.language}
          propertyId={page.propertyId}
        />
      )}
      office={office}
      power={power}
      settings={(shown) => (
        <AccountantAiSettingsCard
          active={shown}
          api={api}
          language={page.language}
          propertyId={page.propertyId}
        />
      )}
      staff="ACCOUNTANT_AI"
      today={({ data, card }) => (
        <AccountantToday
          api={api}
          card={card}
          data={data}
          language={page.language}
          propertyId={page.propertyId}
        />
      )}
    />
  );
}
