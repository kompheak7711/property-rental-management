// AI staff design PR 3 (DL-367): where each AI's page is. The page is at the address its history
// page had; the menu item and an old link open Today, and "?tab=chats" or "?tab=settings" opens
// that tab.

import { hashForPage, type PageId } from "../shell/navigation";
import type { AiStaffId } from "./AiFace";

export type AiPageTab = "today" | "chats" | "settings";

/** Each AI's page. */
export const AI_PAGE: Record<AiStaffId, PageId> = {
  AI_MANAGER: "aihistory",
  TENANT_HELPER: "helperhistory",
  FRONT_DESK_AI: "deskhistory",
  ACCOUNTANT_AI: "accountanthistory",
};

/** The right that opens an AI's Settings tab and its switch (the Owner's). */
export const AI_MANAGE: Record<AiStaffId, string> = {
  AI_MANAGER: "ai_manager.manage",
  TENANT_HELPER: "tenant_helper.manage",
  FRONT_DESK_AI: "front_desk_ai.manage",
  ACCOUNTANT_AI: "accountant_ai.manage",
};

/** The address of one tab of an AI's page ("#/helperhistory?tab=chats"). */
export function aiPageHash(staff: AiStaffId, tab: AiPageTab): string {
  const page = hashForPage(AI_PAGE[staff]);
  return tab === "today" ? page : `${page}?tab=${tab}`;
}
