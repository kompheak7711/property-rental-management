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
        // As the server does: Good takes both ticks off, and no "Tenant caused" means no pet.
        const tenant =
          next.tenant_caused && next.result !== null && next.result !== "GOOD";
        return {
          ...next,
          note: filled(next.note),
          tenant_caused: tenant,
          pet_caused: tenant && next.pet_caused,
        };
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

/** The lines and the readings, to compare. The server writes 1200 as "1200.000000". */
const values = ({ lines, meters }: JointInspection) =>
  JSON.stringify([
    lines,
    meters.map(({ reading }) => (reading === null ? null : Number(reading))),
  ]);

/** By how much the server raises the version for these changes: 1 when a value is new, and always
 * for keys. A photo, a signature and a removal have no changes and do not raise it. */
export function raisedBy(now: JointInspection, changes?: JointChanges): 0 | 1 {
  if (changes === undefined) return 0;
  const isNew = values(withChanges(now, [{ changes }])) !== values(now);
  return isNew || changes.keys !== undefined ? 1 : 0;
}
