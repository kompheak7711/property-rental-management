// U4 (DL-311; the owner's answer Q4 in DL-304): one phone limit. A phone is under 640 px, a
// tablet 640 to 1023 px and a desktop 1024 px and up; the menu is a drawer at 1080 px and
// narrower. Every media rule of the app uses these widths or one of the parts' own widths below.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { DESKTOP, PHONE, TABLET_UP } from "./screenWidths";

/** Every CSS file of the app, with its media rules' widths ("max-width: 639px"). */
function mediaWidths(): { file: string; width: string }[] {
  const found: { file: string; width: string }[] = [];
  for (const entry of readdirSync("src", { recursive: true })) {
    const file = String(entry);
    if (!file.endsWith(".css")) continue;
    const css = readFileSync(join("src", file), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    for (const media of css.matchAll(/@media[^{]*/g))
      for (const width of media[0].matchAll(/(max|min)-width:\s*(\d+)px/g))
        found.push({
          file,
          width: `${width[1] ?? ""}-width: ${width[2] ?? ""}px`,
        });
  }
  return found;
}

/** The three widths, the drawer, and the parts' own widths the owner kept (DL-311). */
const ALLOWED = new Set([
  "max-width: 639px",
  "min-width: 640px",
  "max-width: 1023px",
  "min-width: 1024px",
  "max-width: 1080px",
  "min-width: 1081px",
  // The parts' own widths, kept as they were.
  "max-width: 480px",
  "max-width: 520px",
  "max-width: 600px",
  "max-width: 620px",
  "min-width: 700px",
  "max-width: 760px",
  "max-width: 900px",
  "min-width: 1200px",
  "max-width: 1280px",
  "max-width: 1399px",
]);

describe("Screen widths", () => {
  it("TEST-FE-2563 a phone is under 640 px, a tablet 640 to 1023 px and a desktop 1024 px and up, in every media rule and in the code", () => {
    expect(PHONE).toBe("(max-width: 639px)");
    expect(TABLET_UP).toBe("(min-width: 640px)");
    expect(DESKTOP).toBe("(min-width: 1024px)");
    const widths = mediaWidths();
    expect(widths.length).toBeGreaterThan(50);
    // A 640 px window is a tablet, and a 1024 px window a desktop.
    const wrong = widths.filter(({ width }) =>
      [
        "max-width: 640px",
        "min-width: 641px",
        "max-width: 1024px",
        "min-width: 1023px",
      ].includes(width),
    );
    expect(wrong).toEqual([]);
    // A new width needs a decision first.
    expect(widths.filter(({ width }) => !ALLOWED.has(width))).toEqual([]);
    // The phone's Back closes a drawer only on a phone.
    expect(readFileSync("src/shell/ui.tsx", "utf8")).toContain(
      "window.matchMedia(PHONE)",
    );
  });
});
