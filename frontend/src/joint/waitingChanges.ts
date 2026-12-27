// T123 (DL-420): the Joint Inspection form as the person left it. Each change waits in line on the
// form until it is saved; the boxes and marks show it at once.

import type { JointChanges, JointInspection, JointKeys } from "./jointClient";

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

/** A reading, to compare. The server writes 1200 as "1200.000000". */
export const amount = (reading: string | null = null) =>
  reading === null || Number.isNaN(Number(reading)) ? reading : Number(reading);

/** The marks, notes, ticks, keys and readings, to compare. A photo does not raise the version, so
 * photos are not in it. */
const values = ({ lines, keys, meters }: JointInspection) =>
  JSON.stringify([
    lines.map((line) => [
      line.result,
      line.note,
      line.tenant_caused,
      line.pet_caused,
    ]),
    [keys.door_keys, keys.key_cards, keys.mailbox_keys, keys.other_keys],
    keys.other_keys_note,
    meters.map(({ reading }) => amount(reading)),
  ]);

export const isSame = (one: JointInspection, other: JointInspection) =>
  values(one) === values(other);

/** What the boxes named in `changes` (a Note, a count, a text of the keys, a reading) have in
 * `inspection`, to compare. */
export function valueOf(
  inspection: JointInspection,
  { lines = [], keys = {}, meters = [] }: JointChanges,
): string {
  return JSON.stringify([
    lines.map(
      (box) =>
        inspection.lines.find(({ line_id }) => line_id === box.line_id)?.note,
    ),
    Object.keys(keys).map((name) => inspection.keys[name as keyof JointKeys]),
    meters.map((box) =>
      amount(
        inspection.meters.find(
          ({ utility_type }) => utility_type === box.utility_type,
        )?.reading,
      ),
    ),
  ]);
}

/** Which boxes `changes` names, to compare. A mark or a tick is no box. */
export const boxesOf = ({ lines = [], keys = {}, meters = [] }: JointChanges) =>
  JSON.stringify([
    lines.map(({ line_id, note }) => note !== undefined && line_id),
    Object.keys(keys),
    meters.map(({ utility_type }) => utility_type),
  ]);

/** "What other keys" has a box with Other keys above 0, and while a text of it is saved (DL-436). A
 * text that only waits gives it no box. */
export const hasOtherBox = (form: JointInspection, saved: JointInspection) =>
  (form.keys.other_keys ?? 0) > 0 || saved.keys.other_keys_note !== null;

/** The `form`, what is `saved` with the changes that wait, has the boxes named in `changes`: a Note
 * only on a line that is Broken or Missing, "What other keys" as above, and nothing after Finish. */
export function hasBox(
  form: JointInspection,
  changes: JointChanges,
  saved: JointInspection,
): boolean {
  const { status, lines, meters } = form;
  return (
    status === "DRAFT" &&
    (changes.lines ?? []).every((box) =>
      lines.some(
        ({ line_id, result }) =>
          line_id === box.line_id && result !== null && result !== "GOOD",
      ),
    ) &&
    (changes.keys?.other_keys_note === undefined || hasOtherBox(form, saved)) &&
    (changes.meters ?? []).every((box) =>
      meters.some(({ utility_type }) => utility_type === box.utility_type),
    )
  );
}

/** By how much the server raises the version for these changes: 1 when a value is new, and always
 * for keys. A photo, a signature and a removal have no changes and do not raise it. */
export function raisedBy(now: JointInspection, changes?: JointChanges): 0 | 1 {
  if (changes === undefined) return 0;
  const isNew = !isSame(withChanges(now, [{ changes }]), now);
  return isNew || changes.keys !== undefined ? 1 : 0;
}
