// R4 (DL-318): the helpers the colour tests share, so each is written once. Only tests import
// this file: buttons.test.ts (TEST-FE-1076), textContrast.test.tsx (TEST-FE-2566) and
// signInColours.test.tsx (TEST-FE-2567).

/** The declarations of the first rule written as "<selector> {". */
export function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`No rule ${selector}`);
  // The "{" right after the selector: a selector that starts with "@media … {" keeps its own.
  const open = start + selector.length + 1;
  return css.slice(open + 1, css.indexOf("}", open));
}

/** The colour tokens of a rule ("--name: #rrggbb;"), by name. */
export function colourMap(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((match) => [
      match[1] ?? "",
      match[2] ?? "",
    ]),
  );
}

/** A lookup of a rule's colour tokens that fails on a name the rule does not have. */
export function colours(block: string): (name: string) => string {
  const found = colourMap(block);
  return (name) => {
    const value = found.get(name);
    if (value === undefined) throw new Error(`No colour ${name}`);
    return value;
  };
}

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The WCAG contrast ratio of two colours written "#rrggbb". */
export function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort(
    (left, right) => right - left,
  );
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}
