// U5 (DL-312; the owner's answer Q3 in DL-304): corner sizes are 4, 8, 12 and 999 px (pills),
// plus circles, as named tokens. Every corner on a screen is one of the tokens or 0; only the
// printed sheets keep their corners in mm.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const TOKENS = {
  "--radius-s": "4px",
  "--radius-m": "8px",
  "--radius-l": "12px",
  "--radius-pill": "999px",
  "--radius-circle": "50%",
};

/** The printed sheets: their corners are paper sizes in mm. */
const PRINTED = new Set([
  "shell/paperSheet.css",
  "payments/receiptDocument.css",
  "hr/staffCard.css",
]);

/** Every border-radius value of the app's CSS, with its file. */
function corners(): { file: string; value: string }[] {
  const found: { file: string; value: string }[] = [];
  for (const entry of readdirSync("src", { recursive: true })) {
    const file = String(entry);
    if (!file.endsWith(".css")) continue;
    const css = readFileSync(join("src", file), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    for (const match of css.matchAll(/border(?:-[a-z]+)*-radius:\s*([^;]+);/g))
      found.push({ file, value: (match[1] ?? "").trim() });
  }
  return found;
}

describe("Corners", () => {
  it("TEST-FE-2564 every corner on a screen is 0 or one of the five corner tokens (4, 8, 12, 999 px and circles); only the printed sheets keep mm corners", () => {
    const root = readFileSync("src/shell/shell.css", "utf8");
    for (const [name, value] of Object.entries(TOKENS))
      expect(root).toContain(`  ${name}: ${value};`);
    // The old single token is gone.
    expect(root).not.toMatch(/--radius:/);
    const all = corners();
    expect(all.length).toBeGreaterThan(100);
    const allowed = new Set([
      "0",
      ...Object.keys(TOKENS).map((name) => `var(${name})`),
    ]);
    const wrong = all.filter(
      ({ file, value }) =>
        !value
          .split(/\s+(?![^(]*\))/)
          .every(
            (part) =>
              allowed.has(part) ||
              (PRINTED.has(file) && /^[0-9.]+mm$/.test(part)),
          ),
    );
    expect(wrong).toEqual([]);
  });
});
