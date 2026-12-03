// U3 (DL-313; the owner's answer Q2 in DL-304): text is at least 12 px in English and 13 px in
// Khmer, in a scale of seven named sizes: 12, 14, 15, 16, 18, 22 and 28 px. Every text size in
// the app's CSS is one of the tokens; only the printed sheets and print rules keep pt sizes, and a
// KPI number grows and shrinks between two of the sizes to fit its card. The screen checks
// (e2e/screens.spec.ts, check 8) measure the drawn text on every screen as well.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const TOKENS = {
  "--fs-xs": "0.75rem",
  "--fs-s": "0.875rem",
  "--fs-m": "0.9375rem",
  "--fs-body": "1rem",
  "--fs-l": "1.125rem",
  "--fs-xl": "1.375rem",
  "--fs-xxl": "1.75rem",
};

/** The printed sheets: their text sizes are paper sizes in pt. */
const PRINTED = new Set([
  "shell/paperSheet.css",
  "payments/receiptDocument.css",
  "hr/staffCard.css",
  "quotations/quotationDocument.css",
]);

interface Declaration {
  file: string;
  around: string[];
  property: string;
  value: string;
}

/** Every declaration of the app's CSS, with the selectors and @-rules around it. */
function declarations(): Declaration[] {
  const found: Declaration[] = [];
  for (const entry of readdirSync("src", { recursive: true })) {
    const file = String(entry);
    if (!file.endsWith(".css")) continue;
    const css = readFileSync(join("src", file), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const around: string[] = [];
    let text = "";
    const flush = () => {
      const match = /^\s*([a-z-]+)\s*:\s*([\s\S]+)$/.exec(text);
      if (match !== null && around.length > 0)
        found.push({
          file,
          around: [...around],
          property: match[1] ?? "",
          value: (match[2] ?? "").trim(),
        });
      text = "";
    };
    for (const char of css) {
      if (char === "{") {
        around.push(text.trim());
        text = "";
      } else if (char === "}") {
        flush();
        around.pop();
      } else if (char === ";") flush();
      else text += char;
    }
  }
  return found;
}

const TOKEN = /^var\(--fs-(xs|s|m|body|l|xl|xxl)\)$/;
const FITTED =
  /^clamp\(var\(--fs-[a-z]+\), [0-9.]+(cqi|vw), var\(--fs-[a-z]+\)\)$/;

describe("Text sizes", () => {
  it("TEST-FE-2565 every text size on a screen is one of the seven size tokens (12, 14, 15, 16, 18, 22 and 28 px; 13 px for the smallest in Khmer); only printed sheets keep pt sizes", () => {
    const shell = readFileSync("src/shell/shell.css", "utf8");
    for (const [name, value] of Object.entries(TOKENS))
      expect(shell).toContain(`  ${name}: ${value};`);
    expect(shell).toContain('html[lang="km"] {\n  --fs-xs: 0.8125rem;\n}');
    // Text the browser would size by itself: headings, plain buttons, small, code and form fields.
    const paper = ":not(:where(.doc, .sc-card, .sc-scan) *)";
    for (const [selector, size] of [
      [":where(h2)", "xl"],
      [":where(h3)", "l"],
      [":where(h4)", "body"],
      [":where(h5, button, small, code, pre)", "s"],
      [":where(h6)", "xs"],
      [":where(input, select, textarea)", "body"],
    ])
      expect(shell).toContain(
        `${selector ?? ""}${paper} {\n  font-size: var(--fs-${size ?? ""});\n}`,
      );

    const all = declarations();
    const sizes = all.filter(
      ({ file, property }) =>
        !PRINTED.has(file) && (property === "font-size" || property === "font"),
    );
    expect(sizes.length).toBeGreaterThan(150);
    const wrong = sizes.filter(({ around, property, value }) => {
      const print = around.some(
        (rule) => rule.startsWith("@media") && /\bprint\b/.test(rule),
      );
      if (print || value === "inherit") return false;
      if (property === "font") return !/var\(--fs-[a-z]+\)/.test(value);
      if (TOKEN.test(value) || value === "0") return false;
      const selector = around[around.length - 1] ?? "";
      return !(FITTED.test(value) && selector.includes(".ui-kpi-value"));
    });
    expect(wrong).toEqual([]);
  });
});
