// R1 (DL-297): the parts of the Settings tabs that more than one card shares, kept out of
// BusinessTab.tsx so a card never imports the tab that shows it.

import type { ReactNode } from "react";

export function Card({
  id,
  title,
  action,
  children,
}: {
  id: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="ui-card">
      <header className="ui-chead">
        <h2 id={id}>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}
