// The printed sheet on its page (V1-058 R5; R11 moved it here from invoices/InvoiceDocument.tsx):
// the Invoice, Receipt and Quotation pages show their sheet scaled to the column.

import { type ReactNode, useEffect, useRef } from "react";

/**
 * The sheet at the width of its column, at most 1.6 times its size; printing shows it at its
 * real size.
 */
export function SheetFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outer = frame.current;
    const inner = sheet.current;
    if (outer === null || inner === null) return;
    const fit = () => {
      inner.style.transform = "none";
      inner.style.marginBottom = "0";
      const width = inner.offsetWidth;
      const height = inner.offsetHeight;
      if (width === 0) return;
      const scale = Math.min(1.6, (outer.clientWidth - 4) / width);
      inner.style.transform = `scale(${String(scale)})`;
      inner.style.marginBottom = `${String(height * scale - height)}px`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <figure className="ui-sheetwrap" ref={frame}>
      <div className="ui-sheet" ref={sheet}>
        {children}
      </div>
    </figure>
  );
}
