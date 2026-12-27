// DL-243: the Joint Inspection screens. TEST-FE-2290 to TEST-FE-2299.
// DL-244: the printed copy and the Unit page card. TEST-FE-2305 and TEST-FE-2306.
// DL-340: the form room by room, move-in photos and the review fixes. TEST-FE-2606 to 2609.
// DL-432: a Start with no clear answer and a late answer. TEST-FE-2998.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InspectionsPage } from "../inspections/InspectionsPage";
import { type ProblemsApi, reportOf } from "../problems/problemsClient";
import { useLeaveGuard } from "../shell/leaveGuard";
import {
  type FileRole,
  type JointApi,
  type JointChanges,
  JointError,
  type JointInspection,
  type JointLine,
  type JointRow,
  inspectionOf,
} from "./jointClient";
import { LeaseJointCard } from "./LeaseJointCard";
import { UnitJointCard } from "./UnitJointCard";

const PROPERTY = "p-1";
const ALL = new Set([
  "units.read",
  "joint_inspections.record",
  "joint_inspections.replace",
]);
const STAFF = new Set(["units.read", "joint_inspections.record"]);

beforeEach(() => {
  window.location.hash = "#/inspections";
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  HTMLCanvasElement.prototype.toBlob = function toBlob(callback: BlobCallback) {
    callback(new Blob(["signature"], { type: "image/png" }));
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

function line(extra: Partial<JointLine>): JointLine {
  return {
    line_id: "l-bed",
    ordinal: 1,
    line_kind: "PLACE",
    group_en: "Bedroom",
    group_km: "បន្ទប់គេង",
    item_name: null,
    item_name_km: null,
    item_type_name: null,
    item_type_name_km: null,
    quantity: null,
    result: null,
    note: null,
    tenant_caused: false,
    pet_caused: false,
    move_in_result: null,
    move_in_note: null,
    problem_report: null,
    finding_id: null,
    photos: [],
    move_in_photos: [],
    ...extra,
  };
}

function inspection(extra: Partial<JointInspection> = {}): JointInspection {
  return {
    inspection_id: "ji-1",
    inspection_number: "JI260001",
    kind: "MOVE_IN",
    status: "DRAFT",
    version: 1,
    inspection_date: "2026-11-16",
    lease_id: "lease-1",
    lease_number: "U101L0026",
    unit_id: "u-101",
    unit_number: "U101",
    tenant_name: "Sok Dara",
    move_in_id: null,
    move_in_number: null,
    replaces: null,
    replace_reason: null,
    replaced_by: null,
    keys: {
      door_keys: null,
      key_cards: null,
      mailbox_keys: null,
      other_keys: null,
      other_keys_note: null,
    },
    move_in_keys: null,
    started_by: "Chan Staff",
    done_at: null,
    done_by: null,
    lines: [
      line({}),
      line({
        line_id: "l-bed-item",
        ordinal: 2,
        line_kind: "ITEM",
        item_name: "Bed",
        item_type_name: "Furniture",
        quantity: 1,
      }),
      line({
        line_id: "l-ac",
        ordinal: 3,
        line_kind: "BUILT_IN",
        group_en: "Built-in",
        group_km: "ភ្ជាប់ជាប់",
        item_name: "Air conditioner",
      }),
    ],
    meters: [
      {
        utility_type: "ELECTRICITY",
        serial_number: "MEL260001",
        measurement_unit_code: "KWH",
        reading: null,
        utilities_reading: null,
        move_in_reading: null,
        photo: null,
      },
    ],
    signatures: { tenant: null, staff: null },
    move_out_inspection_id: null,
    ...extra,
  };
}

function row(extra: Partial<JointRow> = {}): JointRow {
  return {
    inspection_id: "ji-1",
    inspection_number: "JI260001",
    kind: "MOVE_IN",
    status: "DONE",
    inspection_date: "2026-11-16",
    lease_id: "lease-1",
    lease_number: "U101L0026",
    unit_id: "u-101",
    unit_number: "U101",
    tenant_name: "Sok Dara",
    problems: 1,
    new_problems: null,
    marked: 3,
    lines: 3,
    replaces_number: null,
    replaced_by_number: null,
    done_at: "2026-11-16T03:00:00Z",
    ...extra,
  };
}

/** A fake server that applies each change to one inspection. */
function fakeApi(start: JointInspection, rows: JointRow[] = []) {
  let current = start;
  const saves: JointChanges[] = [];
  const files: { role: FileRole; lineId: string | undefined }[] = [];
  const bump = (next: Partial<JointInspection>) => {
    current = { ...current, ...next, version: current.version + 1 };
    return current;
  };
  const api: JointApi = {
    list: vi.fn(() => Promise.resolve(rows)),
    get: vi.fn(() => Promise.resolve(current)),
    start: vi.fn(() =>
      Promise.resolve({ ...current, inspection_id: "ji-new" }),
    ),
    save: vi.fn(
      (_property: string, seen: JointInspection, changes: JointChanges) => {
        if (seen.version !== current.version)
          return Promise.reject(new JointError(412));
        saves.push(changes);
        const lines = current.lines.map((entry) => {
          const change = changes.lines?.find(
            (item) => item.line_id === entry.line_id,
          );
          if (change === undefined) return entry;
          return {
            ...entry,
            ...(change.result === undefined ? {} : { result: change.result }),
            ...(change.note === undefined ? {} : { note: change.note }),
            ...(change.tenant_caused === undefined
              ? {}
              : { tenant_caused: change.tenant_caused }),
            ...(change.pet_caused === undefined
              ? {}
              : { pet_caused: change.pet_caused }),
          };
        });
        const meters = current.meters.map((meter) => {
          const change = changes.meters?.find(
            (item) => item.utility_type === meter.utility_type,
          );
          return change === undefined
            ? meter
            : { ...meter, reading: change.reading };
        });
        return Promise.resolve(
          bump({
            lines,
            meters,
            keys: { ...current.keys, ...changes.keys },
            signatures: { tenant: null, staff: null },
          }),
        );
      },
    ),
    addFile: vi.fn(
      (
        _property: string,
        _seen: JointInspection,
        role: FileRole,
        _file: Blob,
        lineId?: string,
      ) => {
        files.push({ role, lineId });
        const signed = {
          file_id: `f-${role}`,
          signed_at: "2026-11-16T03:10:00Z",
        };
        if (role === "TENANT_SIGNATURE")
          return Promise.resolve(
            bump({ signatures: { tenant: signed, staff: null } }),
          );
        if (role === "STAFF_SIGNATURE")
          return Promise.resolve(
            bump({
              signatures: {
                tenant: current.signatures.tenant,
                staff: { ...signed, name: "Chan Staff" },
              },
            }),
          );
        return Promise.resolve(bump({}));
      },
    ),
    removeFile: vi.fn(() => Promise.resolve()),
    fileUrl: (_property, fileId) => `/files/${fileId}`,
    pdfUrl: (_property, inspectionId) => `/copies/${inspectionId}.pdf`,
    finish: vi.fn(() => {
      current = { ...current, status: "DONE", version: current.version + 1 };
      return Promise.resolve({
        inspection: current,
        finished: {
          inspection_number: current.inspection_number,
          reports: ["UP260007"],
          damage_findings: 0,
        },
      });
    }),
  };
  return { api, saves, files, now: () => current };
}

// The Property's older move-out inspections and Unit checks: none here.
const NO_OTHER_INSPECTIONS = {
  inspections: () =>
    Promise.resolve({
      as_of: "2026-11-16",
      move_outs: [],
      unit_checks: [],
      leases: [],
    }),
} as unknown as ProblemsApi;

function openForm(api: JointApi, capabilities: ReadonlySet<string> = ALL) {
  window.location.hash = "#/inspections/ji%3Aji-1";
  render(
    <InspectionsPage
      api={NO_OTHER_INSPECTIONS}
      capabilities={capabilities}
      jointApi={api}
      language="en"
      propertyId={PROPERTY}
    />,
  );
}

describe("Joint Inspection (DL-243)", () => {
  it("TEST-FE-2290 (DL-340) lists Drafts to continue first and finished Joint Inspections on Done, with their kind, problems and status, filters them and opens one", async () => {
    const { api } = fakeApi(inspection(), [
      row({}),
      row({
        inspection_id: "ji-2",
        inspection_number: "JI260002",
        kind: "MOVE_OUT",
        status: "DRAFT",
        marked: 1,
      }),
      row({
        inspection_id: "ji-3",
        inspection_number: "JI260003",
        kind: "MOVE_OUT",
        status: "DONE",
        problems: 2,
        new_problems: 1,
        replaces_number: "JI260002",
      }),
    ]);
    render(
      <InspectionsPage
        api={NO_OTHER_INSPECTIONS}
        capabilities={ALL}
        jointApi={api}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const going = await screen.findByRole("region", { name: "Continue 1" });
    expect(
      within(going).getByRole("progressbar", { name: "1 of 3 lines marked" }),
    ).toBeInTheDocument();
    expect(
      within(going).getByRole("link", { name: "Continue JI260002" }),
    ).toHaveAttribute("href", "#/inspections/ji%3Aji-2");
    expect(api.list).toHaveBeenCalledWith(PROPERTY);
    fireEvent.click(screen.getByRole("tab", { name: /Done/ }));
    const done = screen.getByRole("region", { name: "Joint Inspections 2" });
    expect(
      within(done).getByText(/Problems: 2 \(1 new\) · Replaces JI260002/),
    ).toBeInTheDocument();
    fireEvent.click(within(done).getByRole("button", { name: "Move-in" }));
    expect(
      within(
        screen.getByRole("region", { name: "Joint Inspections 1" }),
      ).getAllByRole("listitem"),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Move-out" }));
    expect(screen.getByRole("link", { name: "Open JI260003" })).toHaveAttribute(
      "href",
      "#/inspections/ji%3Aji-3",
    );
    // There are no older move-out inspections, so that list is not shown.
    expect(
      screen.queryByRole("heading", { name: /Older move-out/ }),
    ).toBeNull();
  });

  it("TEST-FE-2291 marks a line with one tap and marks a whole room Good with All good", async () => {
    const { api, saves } = fakeApi(inspection());
    openForm(api);
    const bedroom = await screen.findByRole("region", { name: "Bedroom" });
    fireEvent.click(
      within(within(bedroom).getByRole("group", { name: "Bed" })).getByRole(
        "button",
        { name: "Broken" },
      ),
    );
    await waitFor(() => {
      expect(saves).toEqual([
        { lines: [{ line_id: "l-bed-item", result: "BROKEN" }] },
      ]);
    });
    fireEvent.click(within(bedroom).getByRole("button", { name: "All good" }));
    await waitFor(() => {
      expect(saves[1]).toEqual({
        lines: [{ line_id: "l-bed", result: "GOOD" }],
      });
    });
    // A place is Good or Broken; only an item can be Missing.
    const room = within(bedroom).getByRole("group", {
      name: "The room itself",
    });
    expect(within(room).queryByRole("button", { name: "Missing" })).toBeNull();
    expect(
      within(within(bedroom).getByRole("group", { name: "Bed" })).getByRole(
        "button",
        { name: "Missing" },
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2292 a Broken line asks for a note, saves it on leaving the box and takes photos", async () => {
    const { api, saves, files } = fakeApi(
      inspection({
        lines: [line({ result: "BROKEN" })],
      }),
    );
    openForm(api);
    const note = await screen.findByLabelText("Note");
    expect(note).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByText("Write what is wrong").length).toBeGreaterThan(
      0,
    );
    fireEvent.change(note, { target: { value: "  Window latch broken " } });
    fireEvent.blur(note);
    await waitFor(() => {
      expect(saves).toEqual([
        { lines: [{ line_id: "l-bed", note: "Window latch broken" }] },
      ]);
    });
    const picture = new File(["x"], "latch.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Add photo"), {
      target: { files: [picture] },
    });
    await waitFor(() => {
      expect(files).toEqual([{ role: "PHOTO", lineId: "l-bed" }]);
    });
  });

  it("TEST-FE-2293 at move-out shows the move-in result, marks a worse line New since move-in and ticks Tenant caused and pet", async () => {
    const { api, saves } = fakeApi(
      inspection({
        kind: "MOVE_OUT",
        move_in_id: "ji-0",
        lines: [
          line({ move_in_result: "GOOD", result: "BROKEN", note: "Hole" }),
          line({
            line_id: "l-door",
            ordinal: 2,
            line_kind: "ITEM",
            item_name: "Door",
            move_in_result: "BROKEN",
            move_in_note: "Scratch",
            result: "BROKEN",
            note: "Scratch",
          }),
        ],
      }),
    );
    openForm(api);
    expect(await screen.findByText("At move-in: Good")).toBeInTheDocument();
    expect(
      screen.getByText("At move-in: Broken (Scratch)"),
    ).toBeInTheDocument();
    // Only the worse line can be Tenant caused.
    expect(screen.getAllByText("New since move-in")).toHaveLength(1);
    expect(
      screen.getAllByRole("checkbox", { name: "Tenant caused" }),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("checkbox", { name: "Tenant caused" }));
    await waitFor(() => {
      expect(saves).toEqual([
        { lines: [{ line_id: "l-bed", tenant_caused: true }] },
      ]);
    });
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Caused by a pet" }),
    );
    await waitFor(() => {
      expect(saves[1]).toEqual({
        lines: [{ line_id: "l-bed", pet_caused: true }],
      });
    });
  });

  it("TEST-FE-2294 saves the keys and the meter number and warns when Utilities or the move-in keys differ", async () => {
    const { api, saves } = fakeApi(
      inspection({
        kind: "MOVE_OUT",
        move_in_id: "ji-0",
        move_in_keys: {
          door_keys: 2,
          key_cards: 1,
          mailbox_keys: 1,
          other_keys: 0,
        },
        meters: [
          {
            utility_type: "ELECTRICITY",
            serial_number: "MEL260001",
            measurement_unit_code: "KWH",
            reading: null,
            utilities_reading: "1300",
            move_in_reading: "1000.5",
            photo: null,
          },
        ],
      }),
    );
    openForm(api);
    fireEvent.click(
      within(
        await screen.findByRole("navigation", { name: "Steps" }),
      ).getByRole("button", { name: /Keys and meters/ }),
    );
    expect(screen.getByText("Given at move-in: 2")).toBeInTheDocument();
    expect(screen.getByText("At move-in: 1000.5")).toBeInTheDocument();
    const doors = screen.getByLabelText("Door keys");
    fireEvent.change(doors, { target: { value: "1" } });
    fireEvent.blur(doors);
    await waitFor(() => {
      expect(saves).toEqual([{ keys: { door_keys: 1 } }]);
    });
    expect(
      await screen.findByText("Fewer keys than were given at move-in."),
    ).toBeInTheDocument();
    const reading = screen.getByLabelText("Meter reading (kWh)");
    fireEvent.change(reading, { target: { value: "12,5" } });
    expect(
      screen.getByText("Write the number on the meter, for example 1250.5"),
    ).toBeInTheDocument();
    fireEvent.change(reading, { target: { value: "1250.5" } });
    fireEvent.blur(reading);
    await waitFor(() => {
      expect(saves[1]).toEqual({
        meters: [{ utility_type: "ELECTRICITY", reading: "1250.5" }],
      });
    });
    expect(
      await screen.findByText(
        "Utilities has 1300 for this day. Check the meter again.",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2295 the tenant signs first, then the staff member, and Finish makes the Problem reports", async () => {
    const ready = inspection({
      lines: [line({ result: "BROKEN", note: "Window latch" })],
      meters: [],
      keys: {
        door_keys: 2,
        key_cards: 1,
        mailbox_keys: 1,
        other_keys: 0,
        other_keys_note: null,
      },
    });
    const { api, files } = fakeApi(ready);
    openForm(api);
    fireEvent.click(await screen.findByRole("button", { name: /Sign/ }));
    expect(screen.getByText("1 Broken")).toBeInTheDocument();
    expect(screen.getByText("The tenant signs first.")).toBeInTheDocument();
    const finish = screen.getByRole("button", { name: "Finish" });
    expect(finish).toBeDisabled();
    // An empty pad is not a signature.
    fireEvent.click(screen.getByRole("button", { name: "Save signature" }));
    expect(screen.getByText("Sign in the box first.")).toBeInTheDocument();
    const pad = screen.getByRole("img", { name: "Tenant signs here" });
    fireEvent.pointerDown(pad, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(pad, { clientX: 40, clientY: 30 });
    fireEvent.pointerUp(pad);
    fireEvent.click(screen.getByRole("button", { name: "Save signature" }));
    const staffPad = await screen.findByRole("img", {
      name: "Staff member signs here",
    });
    expect(files).toEqual([{ role: "TENANT_SIGNATURE", lineId: undefined }]);
    fireEvent.pointerDown(staffPad, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(staffPad, { clientX: 50, clientY: 20 });
    fireEvent.click(screen.getByRole("button", { name: "Save signature" }));
    await screen.findByText(/Signed by Chan Staff/);
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(
      await screen.findByText(/Problem reports made: UP260007\./),
    ).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
  });

  it("TEST-FE-2296 a form not ready to sign says what is missing, and a change made elsewhere reads the form again", async () => {
    const { api } = fakeApi(inspection());
    vi.mocked(api.save).mockRejectedValueOnce(new JointError(412));
    openForm(api);
    fireEvent.click(await screen.findByRole("button", { name: /Sign/ }));
    expect(
      screen.getByText(/Before signing: mark every line/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Tenant signs here" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Rooms and items/ }));
    const bedroom = screen.getByRole("region", { name: "Bedroom" });
    fireEvent.click(within(bedroom).getByRole("button", { name: "All good" }));
    expect(
      await screen.findByText(
        "Someone changed this inspection meanwhile. It was read again.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledTimes(2);
    });
  });

  it("TEST-FE-2297 a done inspection is read only with its Problem reports, and only a Manager replaces it with a reason", async () => {
    const done = inspection({
      status: "DONE",
      done_at: "2026-11-16T04:00:00Z",
      done_by: "Chan Staff",
      lines: [
        line({
          result: "BROKEN",
          note: "Window latch",
          problem_report: { report_id: "r-7", report_number: "UP260007" },
        }),
      ],
      signatures: {
        tenant: { file_id: "f-t", signed_at: "2026-11-16T03:50:00Z" },
        staff: {
          file_id: "f-s",
          signed_at: "2026-11-16T03:55:00Z",
          name: "Chan Staff",
        },
      },
    });
    const { api } = fakeApi(done);
    openForm(api, STAFF);
    expect(
      await screen.findByRole("link", { name: "Problem report UP260007" }),
    ).toHaveAttribute("href", "#/problems/pr%3Ar-7");
    expect(screen.queryByRole("button", { name: "Broken" })).toBeNull();
    expect(
      screen.getByRole("img", { name: "Tenant signs here" }),
    ).toHaveAttribute("src", "/files/f-t");
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    cleanup();
    openForm(api, ALL);
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Start the replacement" }),
    );
    expect(screen.getByText("Say why it is replaced.")).toBeInTheDocument();
    expect(api.start).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Why is it replaced?"), {
      target: { value: "Wrong key count" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Start the replacement" }),
    );
    await waitFor(() => {
      expect(api.start).toHaveBeenCalledWith(PROPERTY, {
        lease_id: "lease-1",
        kind: "MOVE_IN",
        replaces_id: "ji-1",
        reason: "Wrong key count",
      });
    });
    await waitFor(() => {
      expect(window.location.hash).toBe("#/inspections/ji%3Aji-new");
    });
  });

  it("TEST-FE-2298 the Lease card warns when the move-in inspection is not done and starts one; a role without the right only sees it", async () => {
    const { api } = fakeApi(inspection(), [
      row({
        kind: "MOVE_OUT",
        status: "DRAFT",
        inspection_id: "ji-5",
        inspection_number: "JI260005",
      }),
    ]);
    const may = (capability: string) => STAFF.has(capability);
    render(
      <LeaseJointCard
        api={api}
        kinds={["MOVE_IN", "MOVE_OUT"]}
        language="en"
        leaseId="lease-1"
        may={may}
        propertyId={PROPERTY}
      />,
    );
    expect(
      await screen.findByText("Move-in inspection not done"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Go on with JI260005" }),
    ).toHaveAttribute("href", "#/inspections/ji%3Aji-5");
    fireEvent.click(
      screen.getByRole("button", { name: "Start move-in inspection" }),
    );
    await waitFor(() => {
      expect(api.start).toHaveBeenCalledWith(PROPERTY, {
        lease_id: "lease-1",
        kind: "MOVE_IN",
      });
    });
    cleanup();
    render(
      <LeaseJointCard
        api={api}
        kinds={["MOVE_OUT"]}
        language="en"
        leaseId="lease-1"
        may={() => false}
        propertyId={PROPERTY}
      />,
    );
    expect(
      await screen.findByText("Your role cannot do Joint Inspections."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start/ })).toBeNull();
  });

  it("TEST-FE-2299 reads a Problem report made by a Joint Inspection and refuses a Joint Inspection it does not understand", () => {
    const parsed = inspectionOf({
      ...inspection(),
      lines: inspection().lines,
    });
    expect(parsed.inspection_number).toBe("JI260001");
    expect(() => inspectionOf({ ...inspection(), kind: "MID_LEASE" })).toThrow(
      JointError,
    );
    const report = reportOf({
      report_id: "r-7",
      report_number: "UP260007",
      kind: "UNIT",
      status: "RECEIVED",
      state: "RECEIVED",
      late: null,
      repeat: null,
      unit_id: "u-101",
      unit_number: "U101",
      floor: null,
      customer_id: null,
      customer_name: null,
      place_item_id: null,
      place_number: null,
      place_en: null,
      place_kh: null,
      problem_place: null,
      problem_type: {
        id: "t-other",
        code: "OTHER",
        name_en: "Other",
        name_kh: null,
        icon: "wrench",
        always_urgent: false,
      },
      description:
        "Move-in Joint Inspection JI260001: Bedroom: Broken. Window latch",
      urgent: false,
      may_enter: false,
      best_time: "ANY",
      source: "JOINT_INSPECTION",
      reported_by: null,
      created_at: "2026-11-16T04:00:00Z",
      version: 1,
    });
    expect(report.source).toBe("JOINT_INSPECTION");
  });
  it("TEST-FE-2305 a done inspection opens its PDF copy to print or save, a Draft has none", async () => {
    const { api } = fakeApi(
      inspection({
        status: "DONE",
        done_at: "2026-11-16T04:00:00Z",
        done_by: "Chan Staff",
      }),
    );
    openForm(api);
    const link = await screen.findByRole("link", { name: "Print or save PDF" });
    expect(link).toHaveAttribute("href", "/copies/ji-1.pdf");
    expect(link).toHaveAttribute("target", "_blank");
    cleanup();
    openForm(fakeApi(inspection()).api);
    await waitFor(() => {
      expect(
        screen.queryByRole("link", { name: "Print or save PDF" }),
      ).toBeNull();
    });
  });

  it("TEST-FE-2306 the Unit page lists the Unit's inspections newest first and leaves out other Units", async () => {
    const list = vi.fn(() =>
      Promise.resolve([
        row(),
        row({
          inspection_id: "ji-2",
          inspection_number: "JI260002",
          unit_id: "u-999",
        }),
        row({
          inspection_id: "ji-3",
          inspection_number: "JI260003",
          inspection_date: "2026-11-20",
          kind: "MOVE_OUT",
        }),
      ]),
    );
    render(
      <UnitJointCard
        api={{ list }}
        language="en"
        propertyId={PROPERTY}
        unitId="u-101"
      />,
    );
    const newest = await screen.findByRole("link", { name: "JI260003" });
    expect(newest).toHaveAttribute("href", "#/inspections/ji%3Aji-3");
    const numbers = screen.getAllByRole("link").map((one) => one.textContent);
    expect(numbers).toEqual(["JI260003", "JI260001"]);
    expect(list).toHaveBeenCalledWith(PROPERTY);
  });

  it("TEST-FE-2606 (DL-340) the form shows one room at a time with how many lines are left, a progress bar, and Next in the bottom bar", async () => {
    const { api } = fakeApi(inspection());
    openForm(api);
    expect(
      await screen.findByRole("heading", { level: 1, name: "U101 · Move-in" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "0 of 3 lines marked" }),
    ).toBeInTheDocument();
    const rooms = screen.getByRole("navigation", { name: "Rooms" });
    expect(
      within(rooms).getByRole("button", { name: "Bedroom 2 left" }),
    ).toHaveAttribute("aria-current", "true");
    expect(screen.queryByRole("region", { name: "Built-in" })).toBeNull();
    // A line not marked yet says so.
    expect(screen.getAllByText("Not marked yet")).toHaveLength(2);
    fireEvent.click(
      within(screen.getByRole("region", { name: "Bedroom" })).getByRole(
        "button",
        { name: "All good" },
      ),
    );
    // The room is finished but stays on screen until the next room is chosen.
    expect(
      await within(rooms).findByRole("button", { name: "Bedroom" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Bedroom" })).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "2 of 3 lines marked" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Built-in" }));
    expect(
      screen.getByRole("region", { name: "Built-in" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Next: Keys and meters" }),
    );
    expect(screen.getByLabelText("Door keys")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next: Sign" }));
    expect(screen.getByRole("button", { name: "Finish" })).toBeDisabled();
  });

  it("TEST-FE-2607 (DL-340) a move-out line shows the photos taken of it at move-in", async () => {
    const { api } = fakeApi(
      inspection({
        kind: "MOVE_OUT",
        move_in_id: "ji-0",
        lines: [
          line({
            move_in_result: "GOOD",
            move_in_photos: [{ file_id: "f-in", media_type: "image/jpeg" }],
          }),
        ],
      }),
    );
    openForm(api);
    expect(await screen.findByText("Photos at move-in")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Move-in photo 1" }),
    ).toHaveAttribute("src", "/files/f-in");
    // A move-in photo cannot be removed from the move-out form.
    expect(screen.queryByRole("button", { name: /Remove photo/ })).toBeNull();
    expect(
      screen.getByText(
        /Lines with Tenant caused ticked become damage findings/,
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2608 (DL-340) removing a photo is red and asks once more", async () => {
    const { api } = fakeApi(
      inspection({
        lines: [
          line({
            result: "BROKEN",
            note: "Crack",
            photos: [{ file_id: "f-1", media_type: "image/jpeg" }],
          }),
        ],
      }),
    );
    openForm(api);
    const remove = await screen.findByRole("button", {
      name: "Remove photo 1",
    });
    expect(remove).toHaveClass("ji-photo-x");
    fireEvent.click(remove);
    expect(screen.getByText("Remove this photo?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(api.removeFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
    const yes = screen.getByRole("button", { name: "Remove" });
    expect(yes).toHaveClass("danger");
    fireEvent.click(yes);
    await waitFor(() => {
      expect(api.removeFile).toHaveBeenCalledWith(PROPERTY, "f-1");
    });
  });

  it("TEST-FE-2609 (DL-340) times are Phnom Penh times, the finished summary is one card with Replace, and the meter box says Meter reading", async () => {
    const done = inspection({
      status: "DONE",
      done_at: "2026-11-16T04:00:00Z",
      done_by: "Chan Staff",
      lines: [line({ result: "GOOD" })],
      signatures: {
        tenant: { file_id: "f-t", signed_at: "2026-11-16T03:50:00Z" },
        staff: {
          file_id: "f-s",
          signed_at: "2026-11-16T03:55:00Z",
          name: "Chan Staff",
        },
      },
    });
    openForm(fakeApi(done).api);
    const card = await screen.findByRole("region", { name: "Finished" });
    expect(
      within(card).getByText("Done 16/11/2026 11:00 by Chan Staff"),
    ).toBeInTheDocument();
    expect(
      within(card).getByRole("button", { name: "Replace" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Signed 16/11/2026 10:50")).toBeInTheDocument();
    cleanup();
    window.location.hash = "#/inspections/ji%3Aji-1";
    render(
      <InspectionsPage
        api={NO_OTHER_INSPECTIONS}
        capabilities={ALL}
        jointApi={fakeApi(inspection()).api}
        language="km"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      within(
        await screen.findByRole("navigation", { name: "ជំហាន" }),
      ).getByRole("button", { name: /កូនសោ និងនាឡិកា/ }),
    );
    expect(screen.getByLabelText("អំណាន (kWh)")).toBeInTheDocument();
  });
});

const NOT_KNOWN =
  "The app did not get a clear answer, so it is not known if the inspection was started. Look for it under Continue on the Inspections page first.";
const IS_STARTED =
  "The inspection is started: JI000002. Look for it under Continue on the Inspections page.";
const NOT_STARTED =
  "The inspection was not started. Check the connection and try again.";
const NOT_SAVED = "This was not saved";
const NO_RIGHT = "Your role cannot do this.";
const ALREADY = "This inspection is already started. Open it and go on.";
const NOT_SIGNED = "This Lease is not signed.";
const LIST_FAILED = "The inspections could not be loaded.";
const LEAVE_QUESTION =
  "Leave this page? Some changes on this Joint Inspection may not be saved. What is not saved will be lost.";

const formAddress = (id: string) => `#/inspections/ji%3A${id}`;
const OPENED = formAddress("ji-new");
const OTHER_PAGE = "#/units";

/** Each place where a person can start a Joint Inspection. */
const PLACES = [
  "the form",
  "the Lease card",
  "the Inspections page",
  "the Start window",
] as const;
type Place = (typeof PLACES)[number];
const ADDRESS: Record<Place, string> = {
  "the form": formAddress("ji-1"),
  "the Lease card": "#/leases/lease-1",
  "the Inspections page": "#/inspections",
  "the Start window": "#/inspections",
};
/** Which Start: the first one, one for another Lease, or one for the other kind. */
type Which = "first" | "lease" | "kind";
/** The form has none: another Lease or kind is another form (`OTHER_FORM`). */
const START_BUTTON: Record<
  Exclude<Place, "the form">,
  Record<Which, string>
> = {
  "the Lease card": {
    first: "Start move-in inspection",
    lease: "Start move-in inspection",
    kind: "Start move-out inspection",
  },
  "the Inspections page": {
    first: "Start U101 · Move-in",
    lease: "Start U102 · Move-in",
    kind: "Start U101 · Move-out",
  },
  "the Start window": {
    first: "Move-in U101",
    lease: "Move-in U102",
    kind: "Move-out U101",
  },
};
const OTHER_FORM: Record<Which, string> = {
  first: "ji-1",
  lease: "ji-2",
  kind: "ji-3",
};

/** Lets everything that is on its way arrive. The test never waits for words that may not come. */
async function settle() {
  await act(async () => {
    for (let turn = 0; turn < 3; turn += 1)
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
  });
}

/** Opens another address, as a link does. */
async function go(address: string) {
  if (window.location.hash === address) return;
  act(() => {
    window.history.pushState(null, "", address);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await settle();
}

const plain = (element: Element) =>
  element.textContent.replace(/\s+/g, " ").trim();
const pageSays = (words: string) => plain(document.body).includes(words);
/** The button with this name. `queryByRole` takes too long for so many cases. */
const buttonNamed = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? plain(button)) === name,
  );
/** The start of a long sentence, for a message. */
const startOf = (words: string) =>
  words.length > 84 ? `${words.slice(0, 84)}…` : words;

/** An open money window: leaving asks first. */
function MoneyWindow() {
  useLeaveGuard(true, "en");
  return null;
}

describe("Start of a Joint Inspection (T123)", () => {
  it("TEST-FE-2998 (UX-45, DL-432, T123) a Start or a replacement with no clear answer says that it is not known if the inspection was started, and a late answer opens it only where the person pressed", async () => {
    /** Everything that is wrong, in all places, so one run shows it all. */
    const wrong: string[] = [];
    const asked: string[] = [];
    let leaves = true;
    vi.spyOn(window, "confirm").mockImplementation((question = "") => {
      asked.push(question);
      return leaves;
    });
    let count = 0;

    /** Draws one place. Each case has its own Property and Leases, so no case knows another one. */
    const open = async (place: Place, start?: JointInspection) => {
      cleanup();
      asked.length = 0;
      leaves = true;
      count += 1;
      const mine = {
        property: `property-${String(count)}`,
        lease: `lease-${String(count)}`,
      };
      const second = `second-${String(count)}`;
      const done = (inspection_id: string, extra: Partial<JointInspection>) =>
        inspection({
          inspection_id,
          status: "DONE",
          version: 9,
          done_at: "2026-11-16T04:00:00Z",
          done_by: "Staff One",
          lease_id: mine.lease,
          lines: [line({ result: "BROKEN", note: "Crack" })],
          ...extra,
        });
      const finished = done("ji-1", {});
      const records = new Map<string, JointInspection>([
        ["ji-1", start ?? finished],
        ["ji-2", done("ji-2", { lease_id: second, unit_number: "U102" })],
        ["ji-3", done("ji-3", { kind: "MOVE_OUT" })],
        ["ji-new", inspection({ inspection_id: "ji-new" })],
      ]);
      const sent: {
        resolve: (made: JointInspection) => void;
        reject: (error: Error) => void;
      }[] = [];
      const list = vi.fn(() => Promise.resolve<JointRow[]>([]));
      const api: JointApi = {
        ...fakeApi(finished).api,
        list,
        get: (property, id) => {
          const found = records.get(id);
          return found === undefined || property !== mine.property
            ? Promise.reject(new JointError(404))
            : Promise.resolve(found);
        },
        start: () =>
          new Promise((resolve, reject) => {
            sent.push({ resolve, reject });
          }),
        // Somebody else finished the inspection meanwhile.
        save: () => {
          records.set("ji-1", finished);
          return Promise.reject(
            new JointError(409, "This Joint Inspection is finished."),
          );
        },
      };
      const leaseRow = (lease_id: string, unit_number: string) => ({
        lease_id,
        lease_number: `${unit_number}L0001`,
        status: "SIGNED" as const,
        unit_id: unit_number,
        unit_number,
        tenant_name: "Tenant One",
        start_date: "2026-11-16",
        move_out_date: "2026-11-20",
        renewal: false,
        renewed: false,
        move_in: null,
        move_out: null,
      });
      const problems = {
        inspections: (property: string) =>
          Promise.resolve({
            as_of: "2026-11-16",
            move_outs: [],
            unit_checks: [],
            leases:
              property === mine.property
                ? [leaseRow(mine.lease, "U101"), leaseRow(second, "U102")]
                : [leaseRow(`${property}-lease`, "U901")],
          }),
      } as unknown as ProblemsApi;
      const draw = (at: { property: string; lease: string }, key = "same") =>
        place === "the Lease card" ? (
          <LeaseJointCard
            api={api}
            key={key}
            kinds={["MOVE_IN", "MOVE_OUT"]}
            language="en"
            leaseId={at.lease}
            may={() => true}
            propertyId={at.property}
          />
        ) : (
          <InspectionsPage
            api={problems}
            capabilities={ALL}
            jointApi={api}
            language="en"
            propertyId={at.property}
          />
        );
      window.history.pushState(null, "", ADDRESS[place]);
      const { rerender } = render(draw(mine));
      await settle();

      let when = "";
      const check = (right: boolean, words: string) => {
        const message = `${place}, ${when}: ${words}`;
        if (!right && !wrong.includes(message)) wrong.push(message);
      };
      const click = (name: string) => {
        const button = buttonNamed(name);
        check(button !== undefined, `the button "${name}" is not there`);
        if (button !== undefined) fireEvent.click(button);
      };
      const show = async (
        at: { property: string; lease: string },
        key?: string,
      ) => {
        rerender(draw(at, key));
        await settle();
      };
      return {
        mine,
        second,
        list,
        check,
        click,
        show,
        /** What happened before the checks that follow, for the message. */
        now: (words: string) => {
          when = words;
        },
        /** Presses Start. It is on its way until `answer`. */
        press: async (which: Which = "first") => {
          if (place === "the form") {
            await go(formAddress(OTHER_FORM[which]));
            if (screen.queryByLabelText("Why is it replaced?") === null)
              click("Replace");
            const reason = screen.queryByLabelText("Why is it replaced?");
            if (reason !== null)
              fireEvent.change(reason, { target: { value: "Wrong keys" } });
            click("Start the replacement");
          } else {
            if (place === "the Lease card")
              await show({
                ...mine,
                lease: which === "lease" ? second : mine.lease,
              });
            if (
              place === "the Start window" &&
              screen.queryByRole("dialog") === null
            )
              click("Start inspection");
            click(START_BUTTON[place][which]);
          }
          await settle();
        },
        /** The answer to the oldest Start comes now. */
        answer: async (how: JointError | "started") => {
          const oldest = sent.shift();
          check(oldest !== undefined, "no Start was sent");
          if (how !== "started") oldest?.reject(how);
          else
            oldest?.resolve(
              inspection({
                inspection_id: "ji-new",
                inspection_number: "JI000002",
              }),
            );
          await settle();
        },
        says: (...sentences: string[]) => {
          for (const words of sentences)
            check(pageSays(words), `the page does not say "${startOf(words)}"`);
        },
        saysNot: (...sentences: string[]) => {
          for (const words of sentences)
            check(!pageSays(words), `the page says "${startOf(words)}"`);
        },
        isAt: (want: string) => {
          const { hash } = window.location;
          check(hash === want, `the address is "${hash}", want "${want}"`);
        },
        wasAsked: (want: string) => {
          const questions = asked.join(" + ");
          check(questions === want, `asked "${questions}", want "${want}"`);
        },
        /** How many Starts were sent and have no answer yet. */
        onTheirWay: () => sent.length,
        buttonIs: (name: string, want: "on" | "off" | "not there") => {
          const off = buttonNamed(name)?.disabled;
          const is = off === undefined ? "not there" : off ? "off" : "on";
          check(is === want, `the button ${name} is ${is}, want ${want}`);
        },
      };
    };

    for (const place of PLACES) {
      const address = ADDRESS[place];

      // No clear answer, and then a refusal of a second press for the same Lease and kind. That
      // refusal says nothing about the first press.
      for (const [lost, first, refused, later] of [
        ["a 503", new JointError(503), "a 401", new JointError(401)],
        ["no answer", new JointError(), "a 403", new JointError(403)],
        [
          "a 503",
          new JointError(503),
          "a 422",
          new JointError(422, NOT_SIGNED),
        ],
      ] as const) {
        const one = await open(place);
        one.now(`after ${lost}`);
        await one.press();
        await one.answer(first);
        one.says(NOT_KNOWN);
        one.saysNot(NOT_SAVED, NOT_STARTED);
        one.now(`after ${lost} and then ${refused}`);
        await one.press();
        await one.answer(later);
        one.says(NOT_KNOWN);
        if (later.detail !== null) one.says(later.detail);
        one.saysNot(NOT_SAVED, NOT_STARTED);
      }

      // The first press is refused: nothing was started, and the page says so.
      const refused = await open(place);
      refused.now("after a first 401");
      await refused.press();
      await refused.answer(new JointError(401));
      refused.says(NOT_STARTED);
      refused.saysNot(NOT_SAVED, NOT_KNOWN);
      refused.now("after a first 403");
      await refused.press();
      await refused.answer(new JointError(403));
      refused.says(NO_RIGHT);
      refused.saysNot(NOT_SAVED, NOT_KNOWN);
      // Passes before the change too, and must stay so: a 409 shows only the server's words.
      refused.now("after a first 409");
      await refused.press();
      await refused.answer(new JointError(409, ALREADY));
      refused.says(ALREADY);
      refused.saysNot(NOT_SAVED, NOT_STARTED, NOT_KNOWN);

      // The next three pass before the change too, and must stay so. A 409 or a Start that works
      // settles the lost one, and a lost one says nothing about another Lease or kind.
      const settled = await open(place);
      settled.now("after a 503 and then a 409");
      await settled.press();
      await settled.answer(new JointError(503));
      await settled.press();
      await settled.answer(new JointError(409, ALREADY));
      settled.says(ALREADY);
      settled.saysNot(NOT_KNOWN);
      settled.now("after a 503, a 409 and then a 422");
      await settled.press();
      await settled.answer(new JointError(422, NOT_SIGNED));
      settled.says(NOT_SIGNED);
      settled.saysNot(NOT_KNOWN);

      const works = await open(place);
      works.now("after a 503 and then a Start that works");
      await works.press();
      await works.answer(new JointError(503));
      await works.press();
      await works.answer("started");
      works.isAt(OPENED);
      works.now("after a 503, a Start that works and then a 422");
      await go(address);
      await works.press();
      await works.answer(new JointError(422, NOT_SIGNED));
      works.says(NOT_SIGNED);
      works.saysNot(NOT_KNOWN);

      for (const which of ["lease", "kind"] as const) {
        const other = await open(place);
        other.now(`after a 503, and then a 422 for another ${which}`);
        await other.press();
        await other.answer(new JointError(503));
        await other.press(which);
        await other.answer(new JointError(422, NOT_SIGNED));
        other.says(NOT_SIGNED);
        other.saysNot(NOT_KNOWN);
      }

      // The answer comes late: the person is on another page, or has another inspection open.
      for (const elsewhere of [OTHER_PAGE, formAddress("ji-2")]) {
        const late = await open(place);
        late.now(`the answer comes at ${elsewhere}`);
        await late.press();
        await go(elsewhere);
        const reads = late.list.mock.calls.length;
        await late.answer("started");
        late.isAt(elsewhere);
        late.wasAsked("");
        // The form is closed when another page opens, so nothing of it is left to say more.
        if (place === "the form" || elsewhere !== OTHER_PAGE) continue;
        if (place !== "the Lease card")
          late.check(
            late.list.mock.calls.length > reads,
            "the list is not read again",
          );
        late.now(`back after the answer came at ${elsewhere}`);
        await go(address);
        late.says(IS_STARTED);
        // Before the change this passes for another reason: the wrong page opened and closed again.
        late.buttonIs(START_BUTTON[place].kind, "on");
      }

      // These two pass before the change too, and must stay so: with nothing unsaved the new
      // inspection opens with no question, also after the person left and came back.
      for (const cameBack of [false, true]) {
        const same = await open(place);
        same.now(cameBack ? "left and came back" : "stayed at the address");
        await same.press();
        if (cameBack) {
          await go(OTHER_PAGE);
          await go(address);
        }
        await same.answer("started");
        same.isAt(OPENED);
        same.wasAsked("");
      }

      // The Property changes, or the Lease of the card, and the address does not. The Lease page
      // and the Move-out page then draw a new card, so the card is also drawn anew here.
      const changes: { what: string; property?: true; anew?: true }[] = [
        { what: "another Property", property: true },
        ...(place === "the Lease card"
          ? ([
              {
                what: "another Property, a new card",
                property: true,
                anew: true,
              },
              { what: "another Lease" },
              { what: "another Lease, a new card", anew: true },
            ] as const)
          : []),
      ];
      for (const { what, property, anew } of changes) {
        const change = async (one: Awaited<ReturnType<typeof open>>) => {
          await one.show(
            property === true
              ? { property: "property-other", lease: "lease-other" }
              : { ...one.mine, lease: one.second },
            anew === true ? "anew" : undefined,
          );
        };
        const started = await open(place);
        started.now(`${what}, and then the answer comes`);
        await started.press();
        await change(started);
        await started.answer("started");
        started.isAt(address);
        started.saysNot(NOT_KNOWN, IS_STARTED);

        // The next three pass before the change too, because the sentences do not exist yet.
        const lost = await open(place);
        lost.now(`${what}, and then no answer`);
        await lost.press();
        await change(lost);
        await lost.answer(new JointError());
        lost.saysNot(NOT_KNOWN, IS_STARTED);

        const kept = await open(place);
        kept.now(`no answer, and then ${what}`);
        await kept.press();
        await kept.answer(new JointError());
        await change(kept);
        kept.saysNot(NOT_KNOWN, IS_STARTED);

        const later = await open(place);
        later.now(`the answer comes at ${OTHER_PAGE}, and then ${what}`);
        await later.press();
        await go(OTHER_PAGE);
        await later.answer("started");
        await change(later);
        await go(address);
        later.saysNot(NOT_KNOWN, IS_STARTED);
      }
    }

    // The replacement is on its way: Cancel would hide what comes of it.
    const cancel = await open("the form");
    cancel.now("the replacement is on its way");
    await cancel.press();
    cancel.buttonIs("Cancel", "off");
    cancel.now("the replacement is refused");
    await cancel.answer(new JointError(409, ALREADY));
    cancel.buttonIs("Cancel", "on");

    // Somebody else finished the inspection, and the form still lists what is not saved.
    for (const stays of [true, false]) {
      const unsaved = await open("the form", inspection());
      unsaved.now(
        `text not saved, and the person ${stays ? "stays" : "leaves"}`,
      );
      unsaved.click("All good");
      await settle();
      unsaved.says("These changes are not in it:");
      await unsaved.press();
      leaves = !stays;
      await unsaved.answer("started");
      unsaved.wasAsked(LEAVE_QUESTION);
      unsaved.isAt(stays ? ADDRESS["the form"] : OPENED);
      if (stays) unsaved.says(IS_STARTED, "These changes are not in it:");
    }

    // The replacement is on its way, and the person leaves the form and comes back. The box of
    // Replace may be open or closed then, so the test opens it when it can.
    const form = ADDRESS["the form"];
    const openBox = () => {
      const replace = buttonNamed("Replace");
      if (
        screen.queryByLabelText("Why is it replaced?") === null &&
        replace !== undefined
      )
        fireEvent.click(replace);
    };
    for (const elsewhere of [OTHER_PAGE, formAddress("ji-2")]) {
      const back = await open("the form");
      back.now(`the replacement is on its way, back from ${elsewhere}`);
      await back.press();
      await go(elsewhere);
      await go(form);
      openBox();
      back.check(
        buttonNamed("Cancel")?.disabled !== false,
        "the button Cancel is on, want off or not there",
      );
      const reason = screen.queryByLabelText("Why is it replaced?");
      if (reason !== null)
        fireEvent.change(reason, { target: { value: "Wrong keys" } });
      const again = buttonNamed("Start the replacement");
      if (again !== undefined) fireEvent.click(again);
      await settle();
      back.check(
        back.onTheirWay() === 1,
        `${String(back.onTheirWay())} replacements are on their way, want 1`,
      );
      // Passes before the change too, and must stay so: the answer turns the buttons on again.
      back.now(`the replacement is refused, back from ${elsewhere}`);
      await back.answer(new JointError(409, ALREADY));
      back.says(ALREADY);
      openBox();
      back.buttonIs("Cancel", "on");
      back.buttonIs("Start the replacement", "on");
    }

    // Left the form and came back before the answer. Nobody presses Replace again.
    const unclear = await open("the form");
    unclear.now("back before a 503, Replace is not pressed again");
    await unclear.press();
    await go(OTHER_PAGE);
    await go(form);
    await unclear.answer(new JointError(503));
    unclear.says(NOT_KNOWN);

    const stayed = await open("the form");
    stayed.now(
      'back before a Start that works, "Stay", Replace is not pressed again',
    );
    await stayed.press();
    await go(OTHER_PAGE);
    await go(form);
    render(<MoneyWindow />);
    leaves = false;
    await stayed.answer("started");
    stayed.isAt(form);
    stayed.check(
      asked.length === 1,
      `the leave question came ${String(asked.length)} times, want 1`,
    );
    stayed.says(IS_STARTED);

    // The same, but the answer comes while the person is away.
    for (const [what, how, sentence] of [
      ["a 503", new JointError(503), NOT_KNOWN],
      ["a Start that works", "started", IS_STARTED],
      ["a 401", new JointError(401), NOT_STARTED],
      ["a 409", new JointError(409, ALREADY), ALREADY],
    ] as const) {
      const after = await open("the form");
      after.now(`back after ${what}, Replace is not pressed again`);
      await after.press();
      await go(OTHER_PAGE);
      await after.answer(how);
      await go(form);
      after.says(sentence);
      // Passes before the change too, and must stay so: nothing is on its way any more.
      openBox();
      after.buttonIs("Cancel", "on");
      after.buttonIs("Start the replacement", "on");
    }

    // The sentence over the list goes when an inspection opens on the Inspections page.
    const page = "the Inspections page";
    const list = ADDRESS[page];
    for (const sentence of [NOT_KNOWN, IS_STARTED])
      for (const way of ["from the list", "by its address"]) {
        const lost = sentence === NOT_KNOWN;
        const over = await open(page);
        over.list.mockResolvedValue([
          row({
            inspection_id: "ji-new",
            inspection_number: "JI000002",
            status: "DRAFT",
          }),
        ]);
        await over.press();
        if (!lost) await go(OTHER_PAGE);
        await over.answer(lost ? new JointError(503) : "started");
        // Passes before the change too, and must stay so: that page opens no inspection.
        over.now("back from a page that opens no inspection");
        await go(OTHER_PAGE);
        await go(list);
        over.says(sentence);

        over.now(`an inspection was opened ${way}`);
        if (way === "from the list") {
          const link = screen.queryByLabelText("Continue JI000002");
          over.check(link !== null, 'the link "Continue" is not there');
          if (link !== null) fireEvent.click(link);
          await settle();
          over.isAt(OPENED);
        } else {
          await go(OTHER_PAGE);
          await go(formAddress("ji-2"));
        }
        await go(list);
        over.buttonIs(START_BUTTON[page].first, "on");
        over.saysNot(sentence);
        if (!lost) continue;
        // Passes before the change too, and must stay so: only the sentence goes. The app still
        // remembers that the first Start is not settled.
        for (const status of [401, 403]) {
          over.now(
            `an inspection was opened ${way}, and then a ${String(status)}`,
          );
          await over.press();
          await over.answer(new JointError(status));
          over.says(NOT_KNOWN);
        }
      }

    // "Start" in the list, and another tab is opened before the answer.
    for (const tab of ["Done", "Unit checks"])
      for (const sentence of [NOT_KNOWN, IS_STARTED]) {
        const other = await open(page);
        const openTab = (name: string) => {
          const found = [
            ...document.querySelectorAll<HTMLElement>('[role="tab"]'),
          ].find((one) => plain(one).startsWith(name));
          other.check(found !== undefined, `the tab "${name}" is not there`);
          if (found !== undefined) fireEvent.click(found);
        };
        const saysOnce = () => {
          const times = plain(document.body).split(sentence).length - 1;
          other.check(
            times === 1,
            `the page says "${startOf(sentence)}" ${String(times)} times, want 1`,
          );
        };
        other.now(`the answer comes on the tab ${tab}`);
        await other.press();
        openTab(tab);
        await other.answer(
          sentence === NOT_KNOWN ? new JointError(503) : "started",
        );
        saysOnce();
        // Passes before the change too, and must stay so.
        other.now(`the answer came on the tab ${tab}, and then the tab To do`);
        openTab("To do");
        saysOnce();
      }

    // The Start did not open, and the read of the list after it fails.
    for (const place of [page, "the Start window"] as const)
      for (const sentence of [NOT_KNOWN, IS_STARTED]) {
        const unread = await open(place);
        unread.now(
          `the list cannot be read after ${sentence === NOT_KNOWN ? "a 503" : "a Start that works and did not open"}`,
        );
        await unread.press();
        if (sentence === IS_STARTED) await go(OTHER_PAGE);
        unread.list.mockRejectedValue(new JointError(503));
        await unread.answer(
          sentence === NOT_KNOWN ? new JointError(503) : "started",
        );
        await go(list);
        unread.says(LIST_FAILED);
        // These two pass before the change too, and must stay so: the old list and the sentence.
        unread.buttonIs(START_BUTTON[place].first, "on");
        unread.says(sentence);

        unread.list.mockResolvedValue([]);
        const reads = unread.list.mock.calls.length;
        unread.click("Try again");
        await settle();
        unread.check(
          unread.list.mock.calls.length > reads,
          "the list is not read again",
        );
        unread.now("the list is read again");
        unread.saysNot(LIST_FAILED);
        unread.buttonIs("Try again", "not there");
      }

    expect(wrong.length, `\n${wrong.join("\n")}\n`).toBe(0);
  });
});
