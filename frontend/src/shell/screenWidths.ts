// U4 (DL-311; the owner's answer Q4 in DL-304): the three screen widths. A phone is under 640 px,
// a tablet 640 to 1023 px and a desktop 1024 px and up. The menu is a drawer at 1080 px and
// narrower, apart from these three. CSS cannot use these names in a media rule, so the CSS writes
// the same numbers; TEST-FE-2563 checks that every media rule uses them or a width on its list.

/** A phone: under 640 px. */
export const PHONE = "(max-width: 639px)";

/** A tablet or wider: 640 px and up. */
export const TABLET_UP = "(min-width: 640px)";

/** A desktop: 1024 px and up. */
export const DESKTOP = "(min-width: 1024px)";
