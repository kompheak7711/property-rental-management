// DL-381 (app test 06/12/2026 bug 1): the server sends a refusal's reason as
// {"error": {"code", "message"}}. Kept apart from serverText.ts, with no imports, so the
// browser-test project (tsconfig.e2e.json) can check src/hr/hrClient.ts on its own.
// The general answers of every route: they name no reason, so a screen shows its own words.
const GENERAL_CODES: ReadonlySet<string> = new Set([
  "BAD_REQUEST",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "PRECONDITION_FAILED",
  "VALIDATION_ERROR",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "SERVICE_UNAVAILABLE",
  "HTTP_ERROR",
]);

/** The refusal's reason from the server's error envelope (DL-381, app test 06/12/2026 bug 1):
 * `{"error": {"code", "message"}}`. Null when the server gave only its general answer for the
 * status, so the screen keeps its own words for that status. */
export function namedRefusal(
  payload: unknown,
): { code: string; message: string } | null {
  if (typeof payload !== "object" || payload === null) return null;
  const error = (payload as Record<string, unknown>).error;
  if (typeof error !== "object" || error === null) return null;
  const { code, message } = error as Record<string, unknown>;
  if (typeof code !== "string" || typeof message !== "string") return null;
  if (GENERAL_CODES.has(code) || message.trim() === "") return null;
  return { code: code.slice(0, 80), message: message.slice(0, 300) };
}
