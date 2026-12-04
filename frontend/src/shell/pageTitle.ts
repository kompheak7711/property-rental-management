// U1 (DL-305, WCAG 2.4.2 Page Titled): the browser tab names the open page and the app. The app
// name is the one DL-074 gave it; index.html carries it for the sign-in screens.

import { useEffect } from "react";

export const APP_TITLE = "CHETANA Residence Management";

/** Names the browser tab "<page> · CHETANA Residence Management" while the page is open. */
export function usePageTitle(page: string): void {
  useEffect(() => {
    document.title = `${page} · ${APP_TITLE}`;
  }, [page]);
  useEffect(
    () => () => {
      document.title = APP_TITLE;
    },
    [],
  );
}
