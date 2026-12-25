// T123 (DL-420): the Joint Inspection form as the person left it. Each change waits in line on the
// form until it is saved; the boxes and marks show it at once.

import type { JointChanges, JointInspection } from "./jointClient";

/** The server keeps no empty text. */
const filled = (text: string | null) => (text === "" ? null : text);

/** What the server has, with the changes that wait on top, the oldest first. */
export function withChanges(
  inspection: JointInspection,
  waiting: readonly { changes?: JointChanges }[],
): JointInspection {
  return waiting.reduce((now, { changes }) => {
    const keys = { ...now.keys, ...changes?.keys };
    return {
      ...now,
      lines: now.lines.map((line) => {
        const change = changes?.lines?.find(
          (one) => one.line_id === line.line_id,
        );
        const next = { ...line, ...change };
        return { ...next, note: filled(next.note) };
      }),
      keys: { ...keys, other_keys_note: filled(keys.other_keys_note) },
      meters: now.meters.map((meter) => ({
        ...meter,
        ...changes?.meters?.find(
          (one) => one.utility_type === meter.utility_type,
        ),
      })),
    };
  }, inspection);
}
