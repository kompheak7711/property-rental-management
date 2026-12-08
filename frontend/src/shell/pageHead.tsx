// UI standard UX-01 (DL-388, DL-389): every page head is drawn by PageHeader (layouts.tsx). The
// shell tells it, through this context, the title of the page on screen, the name a Back link
// uses and the tabs of the open menu item. A page's PageHeader tells the shell it is there; for
// a page that draws none, the shell draws one itself.

import { type MouseEvent, type ReactNode, createContext } from "react";

/** One tab of a page header's tab row (UI standard UX-04). */
export interface HeaderTab {
  key: string;
  label: ReactNode;
  href: string;
  /** The open tab. */
  current: boolean;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}

/** A page header's tab row: what a screen reader calls the row, and its tabs. */
export interface HeaderTabs {
  label: string;
  items: readonly HeaderTab[];
}

export interface PageHeadSlots {
  /** The page on screen (AppShell's page id); a change makes every head look again. */
  page: string | null;
  /** UI standard UX-05: the title of the page on screen, for a PageHeader with no title of its
   *  own. It names the menu item when the item has tabs, else the page. Null without a shell. */
  title: string | null;
  /** What a Back link calls the page on screen ("Back to Leases"). */
  label: string | null;
  /** UI standard UX-04: the tabs of the open menu item; null when it has one page. */
  tabs: HeaderTabs | null;
  /** A page's own PageHeader takes the head; the shell then draws none of its own while that
   *  page is on screen. */
  ownHead: (owned: boolean) => void;
}

export const PageHeadContext = createContext<PageHeadSlots>({
  page: null,
  title: null,
  label: null,
  tabs: null,
  ownHead: () => undefined,
});
