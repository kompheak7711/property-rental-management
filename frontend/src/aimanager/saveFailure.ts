// AI staff design PR 6 (DL-370): the line of a failed save, shared by the sections of the AI
// Manager's settings, and whether someone saved first (then the section reads the card again).

import type { Language } from "../signInText";
import {
  AiManagerChangedError,
  AiManagerInvalidError,
} from "./aiManagerClient";
import { ait } from "./text";

/** The line of a failed save of any part of the AI Manager's settings. */
export function managerFailure(
  language: Language,
  error: unknown,
  invalid: "ai_invalid" | "am_invalid" = "ai_invalid",
): { text: string; changed: boolean } {
  if (error instanceof AiManagerChangedError) {
    return { text: ait(language, "ai_changed"), changed: true };
  }
  return {
    text: ait(
      language,
      error instanceof AiManagerInvalidError ? invalid : "ai_failed",
    ),
    changed: false,
  };
}
