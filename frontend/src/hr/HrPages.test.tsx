// HRIS phase 6: the four HR screens with a fake server. Sample names and salaries only.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { ErrorSummaries } from "../shell/errorSummary";
import { useFocusAfterRefusedForm } from "../shell/focusRefused";
import { MENU, pageAllowed } from "../shell/navigation";
import { AttendancePage } from "./AttendancePage";
import { failureText } from "./common";
import { countryChoices } from "./countries";
import { EmployeesPage, monthsAfter } from "./EmployeesPage";
import { HrOverviewPage } from "./HrOverviewPage";
import {
  type AttendanceDay,
  type AttendanceMonth,
  type AttendanceWeek,
  type DayLine,
  type Employee,
  type EmployeeDetail,
  type HrApi,
  type HistoryLine,
  type HrChoices,
  HrError,
  hrApi,
  type HrOverview,
  type LoanList,
  type OvertimeList,
  type PayrollDetail,
  type PayrollList,
  type PlaceList,
  type ShiftCode,
  type TodayState,
} from "./hrClient";
import { LoansPage } from "./LoansPage";
import { PayrollPage } from "./PayrollPage";
import { stripeColour } from "./StaffCardPrint";

// DL-388 answer b: the server says where each person stands today and who is absent today.
interface StandingLine extends DayLine {
  state: TodayState;
  absent: boolean;
}
interface StandingDay extends AttendanceDay {
  absent_today: number | null;
  people: StandingLine[];
}
interface StandingOverview extends HrOverview {
  absent_today?: number;
}
/** What the server sends for one person: not in yet and marked ABSENT by hand are both absent. */
const standing = (state: TodayState) => ({
  state,
  absent: state === "NOT_IN" || state === "ABSENT",
});

const PROPERTY = "prop-1";
// DL-284: a sample card code and a tiny sample QR picture; the real picture comes from the server.
const CARD_CODE = `CHETANA-E-${"0123456789abcdef".repeat(4)}`;
const CARD_QR =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#fff"/></svg>';

const CLEANER = {
  id: "job-1",
  code: "CLEANER",
  name_en: "Cleaner",
  name_km: "អ្នកសម្អាត",
  uses_shifts: false,
};

const CARETAKER = {
  id: "job-2",
  code: "CARETAKER",
  name_en: "Property Caretaker",
  name_km: "អ្នកថែរក្សាអគារ",
  uses_shifts: true,
  days_off_per_month: 2,
};

const DARA: Employee = {
  employee_id: "emp-1",
  employee_code: "E-001",
  name_en: "Chan Dara",
  name_km: "ចាន់ ដារ៉ា",
  phone: "012 345 678",
  version: 3,
  user: null,
  hired_on: "2026-08-22",
  left_on: null,
  state: "ACTIVE",
  job_title: CLEANER,
  shift_code: "MORNING",
  usual_day_off: 7,
  pay: {
    effective_date: "2026-08-22",
    monthly_salary_usd_cents: 30_000,
    payment_method: "ABA",
    aba_account_name: "SAMPLE NAME",
    aba_account_number: "000 123 456",
  },
  telegram: [
    {
      link_id: "link-1",
      telegram_user_id: 9001,
      report_role: "CLEANER",
      linked_at: "2026-11-04T10:00:00+07:00",
    },
  ],
};

const SOK: Employee = {
  ...DARA,
  employee_id: "emp-2",
  employee_code: "E-002",
  name_en: "Sok Vanna",
  name_km: "សុខ វណ្ណា",
  state: "LEFT",
  left_on: "2026-10-31",
  telegram: [],
};

const DETAIL: EmployeeDetail = {
  ...DARA,
  can_see_salaries: true,
  history: [
    {
      event_id: "ev-1",
      event_type: "HIRED",
      effective_date: "2026-08-22",
      job_title_id: "job-1",
      job_title_en: "Cleaner",
      job_title_km: "អ្នកសម្អាត",
      shift_code: "MORNING",
      usual_day_off: 7,
      reason: "New employee",
      at: "2026-11-04T10:00:00+07:00",
      by: "Owner",
    },
  ],
  identity: null,
  documents: [],
  telegram_history: [],
};

const CHOICES: HrChoices = {
  today: "2026-11-05",
  shifts: [
    {
      code: "MORNING",
      starts_at: "06:30",
      ends_at: "15:30",
      name_en: "Morning",
      name_km: "វេនព្រឹក",
    },
  ],
  job_titles: [CLEANER, CARETAKER],
  free_users: [],
  next_employee_code: "E-003",
  pay_day: 5,
  loan_pct: 5000,
  is_owner: false,
  can_manage: true,
  can_see_salaries: true,
  can_change_salaries: true,
};

const LOANS: LoanList = {
  today: "2026-11-05",
  loan_pct: 5000,
  open_max: 1,
  can_prepare: true,
  can_approve: true,
  loans: [
    {
      loan_id: "loan-1",
      loan_number: "SL260001",
      employee_id: "emp-1",
      employee_code: "E-001",
      name_en: "Chan Dara",
      name_km: "ចាន់ ដារ៉ា",
      state: "WAITING",
      amount_usd_cents: 10_000,
      repaid_usd_cents: 0,
      owed_usd_cents: 10_000,
      repayment_plan: "NEXT_SALARY",
      monthly_repayment_usd_cents: null,
      payout_method: "CASH_USD",
      request_channel: "TELEGRAM",
      requested_on: "2026-11-04",
      reason: "School fees",
      paid_on: null,
      repayments: [],
      created_at: "2026-11-04T10:00:00+07:00",
      created_by: "Accountant",
      decision: null,
    },
  ],
};

const RUN: PayrollDetail = {
  run_id: "run-1",
  run_number: "PAY260001",
  salary_month: "2026-10-01",
  run_kind: "REGULAR",
  corrects_run_id: null,
  pay_date: "2026-11-05",
  state: "LIST_MADE",
  events: [
    {
      event_type: "LIST_MADE",
      reason: null,
      own_request_note: null,
      at: "2026-11-01T08:00:00+07:00",
      by: "App",
    },
  ],
  earnings_usd_cents: 30_000,
  deductions_usd_cents: 968,
  net_pay_usd_cents: 29_032,
  people: [
    {
      employee_id: "emp-1",
      employee_code: "E-001",
      name_en: "Chan Dara",
      name_km: "ចាន់ ដារ៉ា",
      payment_method: "ABA",
      aba_account_name: "SAMPLE NAME",
      aba_account_number: "000 123 456",
      earnings_usd_cents: 30_000,
      deductions_usd_cents: 968,
      net_pay_usd_cents: 29_032,
      lines: [
        {
          line_id: "line-1",
          component: "BASE_SALARY",
          direction: "EARNING",
          amount_usd_cents: 30_000,
          source: "LIST",
          reason: "Salary for 10/2026",
          days_worked: 31,
          days_in_month: 31,
          hours: null,
          salary_loan_id: null,
          name_en: "Salary",
          name_km: "ប្រាក់ខែ",
        },
        {
          line_id: "line-2",
          component: "DAYS_NOT_WORKED",
          direction: "DEDUCTION",
          amount_usd_cents: 968,
          source: "ATTENDANCE",
          reason: "1 day(s) absent",
          days_worked: 1,
          days_in_month: 31,
          hours: null,
          salary_loan_id: null,
          name_en: "Days not worked",
          name_km: "ថ្ងៃមិនបានធ្វើការ",
        },
      ],
      payslip: null,
    },
  ],
};

const PAYROLLS: PayrollList = {
  runs: [],
  today: "2026-11-01",
  pay_day: 5,
  next_month: "2026-10-01",
  components: [],
  can_prepare: true,
  can_approve: true,
  can_pay: true,
};

const DAY: StandingDay = {
  day: "2026-11-04",
  today: "2026-11-05",
  // Only the sheet of today has the number.
  absent_today: null,
  locked: false,
  can_manage: true,
  shifts: CHOICES.shifts,
  people: [
    {
      employee_id: "emp-1",
      employee_code: "E-001",
      name_en: "Chan Dara",
      name_km: "ចាន់ ដារ៉ា",
      job_en: "Property Caretaker",
      job_km: "អ្នកថែរក្សាអគារ",
      uses_shifts: true,
      planned_shift: "MORNING",
      day_off: false,
      entry_id: "en-1",
      shift_code: "MORNING",
      status: "WORKED",
      check_in_at: "2026-11-04T06:50:00+07:00",
      check_out_at: "2026-11-04T15:31:00+07:00",
      source: "QR_PHONE",
      reason: null,
      fixed: false,
      late_minutes: 20,
      no_check_out: false,
      ...standing("LATE"),
      scans: [
        {
          scan_id: "scan-1",
          direction: "IN",
          method: "PHONE",
          place_en: "Office",
          place_km: "ការិយាល័យ",
          scanned_at: "2026-11-04T06:50:00+07:00",
          distance_m: 240,
          needs_check: true,
          accepted: false,
          card_reason: null,
          card_reason_text: null,
          has_photo: false,
          scanned_by_en: null,
          scanned_by_km: null,
        },
      ],
    },
  ],
};

const WEEK: AttendanceWeek = {
  monday: "2026-11-02",
  days_off_per_week: 1,
  people: [
    {
      employee_id: "emp-1",
      employee_code: "E-001",
      name_en: "Chan Dara",
      name_km: "ចាន់ ដារ៉ា",
      uses_shifts: false,
      days: [2, 3, 4, 5, 6, 7, 8].map((date) => ({
        work_date: `2026-11-0${String(date)}`,
        works: true,
        shift_code: "MORNING" as const,
        day_off: false,
        planned: false,
      })),
    },
  ],
};

const OVERTIME: OvertimeList = {
  month: "2026-11-01",
  can_request: true,
  can_approve: true,
  requests: [
    {
      request_id: "ot-1",
      overtime_number: "OT260001",
      employee_id: "emp-1",
      employee_code: "E-001",
      name_en: "Chan Dara",
      name_km: "ចាន់ ដារ៉ា",
      work_date: "2026-11-06",
      starts_at: "15:30",
      ends_at: "18:30",
      reason: "Deep clean",
      normal_hours: 3,
      night_hours: 0,
      asked_by: "Manager",
      asked_at: "2026-11-05T09:00:00+07:00",
      decision: null,
      decision_reason: null,
      decided_by: null,
      decided_at: null,
      counts: false,
    },
  ],
};

const PLACES: PlaceList = {
  is_owner: true,
  qr_distance_m: 100,
  places: [
    {
      place_id: "pl-1",
      code: "OFFICE",
      name_en: "Office",
      name_km: "ការិយាល័យ",
      latitude: null,
      longitude: null,
      pin_set_at: null,
      qr_made_at: null,
      qr_count: 0,
    },
  ],
};

const ID_DETAILS = {
  id_type: "NATIONAL_ID",
  id_number: "010101010",
  date_of_birth: "1995-04-14",
  place_of_birth: "Kandal",
  home_address: "Sample street, Phnom Penh",
};
const ID_PHOTO = {
  file_name: "id.jpg",
  media_type: "image/jpeg",
  content_base64: btoa("sample ID"),
};

// HR design PR 2 (DL-356): every new employee has a sex, a nationality (Cambodia unless
// changed), an emergency contact and a contract type.
const NEW_ITEMS = {
  sex: "FEMALE",
  nationality: "KH",
  emergency_contact: {
    name: "Chan Sokha",
    relation: "MOTHER",
    phone: "012888214",
  },
  contract: { contract_type: "UDC" },
};

/** Fill the ID details, the ID photo and the other required items of the Add employee form. */
function fillId(box: HTMLElement) {
  fireEvent.click(within(box).getByLabelText("Female"));
  fireEvent.change(within(box).getByLabelText(/^Emergency contact name/), {
    target: { value: "Chan Sokha" },
  });
  fireEvent.change(within(box).getByLabelText(/^Relation/), {
    target: { value: "MOTHER" },
  });
  fireEvent.change(within(box).getByLabelText(/^Emergency contact phone/), {
    target: { value: "012888214" },
  });
  fireEvent.click(within(box).getByLabelText("No end date (UDC)"));
  fireEvent.change(within(box).getByLabelText(/ID card or passport number/), {
    target: { value: "010101010" },
  });
  fireEvent.change(within(box).getByLabelText(/Date of birth/), {
    target: { value: "14/04/1995" },
  });
  fireEvent.change(within(box).getByLabelText(/Place of birth/), {
    target: { value: "Kandal" },
  });
  fireEvent.change(within(box).getByLabelText(/Home address/), {
    target: { value: "Sample street, Phnom Penh" },
  });
  fireEvent.change(within(box).getByLabelText(/Photo of the ID card/), {
    target: {
      files: [new File(["sample ID"], "id.jpg", { type: "image/jpeg" })],
    },
  });
}

// HR design 3 (DL-355): an Owner's overview on Friday 04/12/2026, with every card. Sample names.
const OVERVIEW: StandingOverview = {
  today: "2026-12-04",
  absent_today: 1,
  can_add_employee: true,
  needs: [
    {
      kind: "STAFF_REQUEST",
      count: 1,
      given_name: "Lim Sreypov",
      at: "2026-12-03T09:15:00+07:00",
    },
    {
      kind: "LOAN_APPROVE",
      count: 4,
      amount_usd_cents: 33000,
      people: [
        {
          name_en: "Chan Dara",
          name_km: "ចាន់ ដារ៉ា",
          amount_usd_cents: 10000,
        },
        {
          name_en: "Heng Rithy",
          name_km: "ហេង រិទ្ធី",
          amount_usd_cents: 8000,
        },
        { name_en: "Sok Vanna", name_km: "សុខ វណ្ណា", amount_usd_cents: 5000 },
      ],
    },
    {
      kind: "OVERTIME",
      count: 1,
      first: {
        name_en: "Heng Rithy",
        name_km: "ហេង រិទ្ធី",
        work_date: "2026-12-05",
        starts_at: "2026-12-05T11:00:00+00:00",
        ends_at: "2026-12-05T14:00:00+00:00",
      },
    },
    {
      kind: "SCAN_CHECK",
      count: 2,
      first: { name_en: "Chea Vibol", name_km: "ជា វិបុល", day: "2026-12-03" },
    },
    {
      kind: "NO_CHECK_OUT",
      count: 1,
      first: { name_en: "Keo Sophea", name_km: "កែវ សុភា", day: "2026-12-02" },
    },
    {
      kind: "PAYROLL",
      count: 1,
      step: "APPROVE",
      state: "SENT_FOR_APPROVAL",
      run_id: "run-11",
      run_number: "PR-2026-11",
      salary_month: "2026-11-01",
      run_kind: "REGULAR",
      pay_date: "2026-12-05",
      last_by: "Sample Accountant",
      last_at: "2026-12-03T16:00:00+07:00",
      people: 6,
      paid: 0,
    },
  ],
  today_sheet: (
    [
      ["e-1", "Chan Dara", "IN", "OFFICE", "07:00"],
      ["e-2", "Heng Rithy", "IN", "OFFICE", "07:00"],
      ["e-3", "Keo Sophea", "NOT_IN", "MORNING", "06:30"],
      ["e-4", "Lim Sreypov", "LATE", "OFFICE", "07:00"],
      ["e-5", "Nget Bopha", "IN", "OFFICE", "07:00"],
      ["e-6", "Chea Vibol", "LATER", "NIGHT", "22:30"],
      ["e-7", "Sok Vanna", "DAY_OFF", "OFFICE", "07:00"],
    ] satisfies [string, string, TodayState, ShiftCode, string][]
  ).map(([id, name, state, shift, from]) => ({
    employee_id: id,
    employee_code: id.toUpperCase(),
    name_en: name,
    name_km: "",
    job_en: shift === "OFFICE" ? "Cleaner" : "Property Caretaker",
    job_km: "",
    shift_code: shift,
    starts_at: from,
    late_minutes: state === "LATE" ? 12 : null,
    ...standing(state),
  })),
  pay: {
    pay_day: "2026-12-05",
    salary_month: "2026-11-01",
    open_loans: 3,
    owed_usd_cents: 23000,
    payroll: {
      run_id: "run-11",
      run_number: "PR-2026-11",
      salary_month: "2026-11-01",
      run_kind: "REGULAR",
      corrects_run_id: null,
      pay_date: "2026-12-05",
      state: "SENT_FOR_APPROVAL",
      events: [
        {
          event_type: "LIST_MADE",
          reason: null,
          own_request_note: null,
          at: "2026-12-01T10:00:00+07:00",
          by: "Sample Accountant",
        },
        {
          event_type: "SENT_FOR_APPROVAL",
          reason: null,
          own_request_note: null,
          at: "2026-12-03T16:00:00+07:00",
          by: "Sample Accountant",
        },
      ],
      earnings_usd_cents: 190000,
      deductions_usd_cents: 6000,
      net_pay_usd_cents: 184000,
      people: 6,
      paid: 0,
    },
  },
  coming_up: [
    {
      day: "2026-12-08",
      kind: "BIRTHDAY",
      employee_id: "e-5",
      employee_code: "E-5",
      name_en: "Nget Bopha",
      name_km: "ង៉ែត បុប្ផា",
    },
    {
      day: "2026-12-15",
      kind: "START",
      employee_id: "e-8",
      employee_code: "E-8",
      name_en: "Lim Sreypov",
      name_km: "",
      job_en: "Cleaner",
      job_km: "អ្នកសម្អាត",
    },
    {
      day: "2026-12-20",
      kind: "FILE_EXPIRES",
      employee_id: "e-1",
      employee_code: "E-1",
      name_en: "Chan Dara",
      name_km: "",
      title: "Sample ID card",
      document_kind: "ID_CARD",
    },
    {
      day: "2026-12-22",
      kind: "ANNIVERSARY",
      employee_id: "e-2",
      employee_code: "E-2",
      name_en: "Heng Rithy",
      name_km: "",
      years: 1,
    },
    {
      day: "2026-12-31",
      kind: "LAST_DAY",
      employee_id: "e-7",
      employee_code: "E-7",
      name_en: "Sok Vanna",
      name_km: "",
      job_en: "Technician",
      job_km: "",
    },
  ],
};

function fakeApi(overrides: Partial<HrApi> = {}): HrApi {
  return {
    overview: vi.fn(() => Promise.resolve(OVERVIEW)),
    employees: vi.fn(() => Promise.resolve([DARA, SOK])),
    employee: vi.fn(() => Promise.resolve(DETAIL)),
    choices: vi.fn(() => Promise.resolve(CHOICES)),
    addEmployee: vi.fn(() =>
      Promise.resolve({ ...DETAIL, name_en: "Keo Sophea" }),
    ),
    employeeStep: vi.fn(() => Promise.resolve(DETAIL)),
    addDocument: vi.fn(() => Promise.resolve(DETAIL)),
    documentUrl: () => "/doc",
    staffRequests: vi.fn(() => Promise.resolve([])),
    decideStaffRequest: vi.fn(() => Promise.resolve()),
    card: vi.fn(() =>
      Promise.resolve({
        works: true,
        left_on: null,
        can_replace: true,
        cards: [],
      }),
    ),
    newCard: vi.fn(() => Promise.resolve({ code: CARD_CODE, qrSvg: CARD_QR })),
    loans: vi.fn(() => Promise.resolve(LOANS)),
    addLoan: vi.fn(() => Promise.resolve()),
    decideLoan: vi.fn(() => Promise.resolve()),
    payOutLoan: vi.fn(() => Promise.resolve()),
    payrolls: vi.fn(() => Promise.resolve(PAYROLLS)),
    payroll: vi.fn(() => Promise.resolve(RUN)),
    makePayroll: vi.fn(() => Promise.resolve(RUN)),
    makeCorrection: vi.fn(() => Promise.resolve(RUN)),
    payrollStep: vi.fn(() => Promise.resolve(RUN)),
    paySalary: vi.fn(() => Promise.resolve()),
    reversePayment: vi.fn(() => Promise.resolve()),
    day: vi.fn(() => Promise.resolve(DAY)),
    week: vi.fn(() => Promise.resolve(WEEK)),
    month: vi.fn(() =>
      Promise.resolve({ month: "2026-11-01", locked: false, people: [] }),
    ),
    enterDay: vi.fn(() => Promise.resolve(DAY)),
    planDay: vi.fn(() => Promise.resolve(WEEK)),
    overtime: vi.fn(() => Promise.resolve(OVERTIME)),
    askOvertime: vi.fn(() => Promise.resolve(OVERTIME)),
    decideOvertime: vi.fn(() => Promise.resolve(OVERTIME)),
    acceptScan: vi.fn(() => Promise.resolve()),
    photoUrl: () => "/photo",
    places: vi.fn(() => Promise.resolve(PLACES)),
    setPin: vi.fn(() => Promise.resolve(PLACES)),
    newPlaceQr: vi.fn(() => Promise.resolve("QR-CODE-1")),
    ...overrides,
  };
}

beforeEach(() => {
  window.history.replaceState(null, "", "#/home");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function dialog(): HTMLElement {
  return screen.getByRole("dialog");
}

describe("HRIS phase 6 screens", () => {
  it("TEST-FE-1299 lists working employees with their Telegram link and salary, and Left on its own tab", async () => {
    render(
      <EmployeesPage
        active
        api={fakeApi()}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Chan Dara")).toBeInTheDocument();
    expect(within(table).queryByText("Sok Vanna")).toBeNull();
    expect(within(table).getByText("Telegram linked")).toBeInTheDocument();
    expect(within(table).getByText("$300.00")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Past employees" }));
    expect(
      within(screen.getByRole("table")).getByText("Sok Vanna"),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2371 (V1.3 bug fix, owner 21/11/2026; order from the HR design picture, owner 04/12/2026) the Employee ID has its own column next to the name, not a line under the name", async () => {
    render(
      <EmployeesPage
        active
        api={fakeApi()}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const table = await screen.findByRole("table");
    const heads = within(table)
      .getAllByRole("columnheader")
      .map((th) => th.textContent);
    expect(heads.slice(0, 2)).toEqual(["Employee", "Employee ID"]);
    const name = within(table).getByRole("button", { name: "Chan Dara" });
    const nameCell = name.closest("td");
    if (nameCell === null) throw new Error("The name is in a cell");
    expect(nameCell.textContent).not.toContain("E-001");
    expect(nameCell.className).toContain("ui-rc-title");
    const codeCell = nameCell.nextElementSibling;
    expect(codeCell?.textContent).toBe("E-001");
    // On a phone card the ID is a labelled line; the name is the title with no label.
    expect(codeCell?.getAttribute("data-label")).toBe("Employee ID");
    expect(nameCell.dataset.label).toBeUndefined();
  });

  it("TEST-FE-1300 adds an employee with the salary in whole cents and says it was added", async () => {
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add employee" }),
    );
    const box = dialog();
    fireEvent.change(within(box).getByLabelText(/Name in English/), {
      target: { value: "Keo Sophea" },
    });
    fireEvent.change(within(box).getByLabelText(/Name in Khmer/), {
      target: { value: "កែវ សុភា" },
    });
    fireEvent.change(within(box).getByLabelText("Salary"), {
      target: { value: "285.50" },
    });
    fillId(box);
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    await screen.findByText("Employee Keo Sophea added.");
    expect(api.addEmployee).toHaveBeenCalledWith(PROPERTY, {
      name_en: "Keo Sophea",
      name_km: "កែវ សុភា",
      ...NEW_ITEMS,
      job_title_id: "job-1",
      usual_day_off: 7,
      start_date: "2026-11-05",
      identity: ID_DETAILS,
      id_photo: ID_PHOTO,
      pay: { monthly_salary_usd_cents: 28_550, payment_method: "CASH_USD" },
    });
  });

  it("TEST-FE-1301 an employee page hides pay without See salaries, and Set end date needs why they left (DL-356)", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1?tab=job");
    const api = fakeApi({
      employee: vi.fn(() =>
        Promise.resolve({ ...DETAIL, can_see_salaries: false, pay: undefined }),
      ),
    });
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    await screen.findByText(/Only users with the See salaries/);
    fireEvent.click(screen.getByRole("button", { name: "Set end date" }));
    const box = dialog();
    fireEvent.click(within(box).getByRole("button", { name: "Set end date" }));
    expect(within(box).getByText("Choose why they left.")).toBeInTheDocument();
    expect(api.employeeStep).not.toHaveBeenCalled();
    fireEvent.click(within(box).getByLabelText("Resigned"));
    fireEvent.change(within(box).getByLabelText(/^Note/), {
      target: { value: "Moves away" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Set end date" }));
    await screen.findByText("Chan Dara leaves on 05/11/2026.");
    expect(api.employeeStep).toHaveBeenCalledWith(
      PROPERTY,
      expect.objectContaining({ employee_id: "emp-1", version: 3 }),
      {
        step: "LEAVE",
        effective_date: "2026-11-05",
        leave_type: "RESIGNED",
        reason: "Moves away",
      },
    );
  });

  it("TEST-FE-2496 (browser test 25/11/2026) the employee page's buttons have the words of the dialogs they open", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    render(
      <EmployeesPage
        active
        api={fakeApi()}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Change job or shift" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Change job or shift · Chan Dara" }),
    ).toBeVisible();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    // HR design 4 (DL-360): the salary is on the Job and pay tab.
    fireEvent.click(screen.getByRole("tab", { name: "Job and pay" }));
    fireEvent.click(screen.getByRole("button", { name: "Change salary" }));
    expect(
      screen.getByRole("dialog", { name: "Change salary · Chan Dara" }),
    ).toBeVisible();
    window.history.replaceState(null, "", "#/home");
  });

  it("TEST-FE-2236 Staff review fixes 1, 2 and 8: the employee page's head is the name, each history entry is one block beside its dot, and the ID details have their own card with a dash for an empty value", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const api = fakeApi({
      employee: vi.fn(() =>
        Promise.resolve({
          ...DETAIL,
          identity: { ...ID_DETAILS, nssf_number: null },
        }),
      ),
    });
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Chan Dara" }),
    ).toBeVisible();
    // HR design 4 (DL-360): the history and the ID details are on their own tabs.
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    const history = screen.getByRole("region", { name: "Employment history" });
    const entry = within(history).getAllByRole("listitem")[0];
    expect(entry?.children).toHaveLength(1);
    expect(entry?.textContent).toContain("New employee");
    fireEvent.click(screen.getByRole("tab", { name: "Job and pay" }));
    const idCard = screen.getByRole("region", { name: "ID details" });
    expect(within(idCard).getByText("NSSF number")).toBeVisible();
    expect(
      within(idCard).getByRole("button", { name: "Change ID details" }),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Pay details" })).queryByText(
        "NSSF number",
      ),
    ).toBeNull();
    expect(within(idCard).getAllByText("—").length).toBeGreaterThan(0);
  });

  it("TEST-FE-1302 links a Telegram request to an employee with the ticked roles; only the Owner sees Authorizer", async () => {
    const api = fakeApi({
      staffRequests: vi.fn(() =>
        Promise.resolve([
          {
            request_id: "req-1",
            telegram_user_id: 9002,
            given_name: "New Person",
            phone: "099 000 111",
            received_at: "2026-11-04T10:00:00+07:00",
          },
        ]),
      ),
    });
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Link" }));
    const box = dialog();
    expect(
      within(box).queryByLabelText("Authorizer (approves reports)"),
    ).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "Link" }));
    expect(within(box).getByText("Select one or more.")).toBeInTheDocument();
    fireEvent.click(within(box).getByLabelText("Cleaner reports"));
    fireEvent.click(within(box).getByRole("button", { name: "Link" }));
    await screen.findByText("Chan Dara is linked to Telegram.");
    expect(api.decideStaffRequest).toHaveBeenCalledWith(PROPERTY, "req-1", {
      decision: "LINKED",
      employee_id: "emp-1",
      roles: ["CLEANER"],
    });
  });

  it("TEST-FE-1303 a new salary loan shows the limit, and a refusal needs a reason", async () => {
    const api = fakeApi();
    render(<LoansPage active api={api} language="en" propertyId={PROPERTY} />);
    expect(await screen.findByText("Pending approval")).toBeInTheDocument();
    expect(screen.getByText("Requested via Telegram")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refuse" }));
    let box = dialog();
    fireEvent.click(within(box).getByRole("button", { name: "Refuse" }));
    expect(within(box).getByText("Enter a reason.")).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(api.employees).toHaveBeenCalled();
    });
    fireEvent.click(screen.getByRole("button", { name: "New salary loan" }));
    box = dialog();
    fireEvent.change(within(box).getByLabelText(/Amount/), {
      target: { value: "200" },
    });
    expect(within(box).getByText("Over the limit $150.00")).toBeInTheDocument();
    fireEvent.change(within(box).getByLabelText(/Amount/), {
      target: { value: "120" },
    });
    expect(within(box).getByText("Within limit $150.00")).toBeInTheDocument();
    fireEvent.change(within(box).getByLabelText(/Reason/), {
      target: { value: "Rent" },
    });
    fireEvent.click(
      within(box).getByRole("button", { name: "Send for approval" }),
    );
    await screen.findByText("Salary loan for Chan Dara sent to the Owner.");
    expect(api.addLoan).toHaveBeenCalledWith(PROPERTY, {
      employee_id: "emp-1",
      amount_usd_cents: 12_000,
      payout_method: "CASH_USD",
      repayment_plan: "NEXT_SALARY",
      request_channel: "APP",
      requested_on: "2026-11-05",
      reason: "Rent",
    });
  });

  it("TEST-FE-1304 makes the month's payroll, adds a line and sends it to the Owner", async () => {
    const api = fakeApi();
    render(
      <PayrollPage active api={api} language="en" propertyId={PROPERTY} />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Create payroll for October 2026",
      }),
    );
    await screen.findByText(/Salaries for October 2026/);
    expect(api.makePayroll).toHaveBeenCalledWith(PROPERTY, "2026-10-01");
    expect(
      screen.getByRole("img", { name: "From attendance" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    const box = dialog();
    fireEvent.change(within(box).getByLabelText(/Amount/), {
      target: { value: "20" },
    });
    fireEvent.change(within(box).getByLabelText(/Reason/), {
      target: { value: "Extra work" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Add item" }));
    await screen.findByText("Line added.");
    expect(api.payrollStep).toHaveBeenCalledWith(PROPERTY, "run-1", {
      step: "ADD_LINE",
      employee_id: "emp-1",
      component: "BONUS",
      amount_usd_cents: 2_000,
      reason: "Extra work",
    });
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    await screen.findByText("Sent to the Owner.");
    expect(api.payrollStep).toHaveBeenLastCalledWith(PROPERTY, "run-1", {
      step: "SEND",
    });
  });

  it("TEST-FE-1305 an approved payroll marks each person paid from the joint ABA account", async () => {
    window.history.replaceState(null, "", "#/payroll/run-1");
    const approved: PayrollDetail = {
      ...RUN,
      state: "APPROVED",
      people: RUN.people.map((person) => ({
        ...person,
        payslip: {
          payslip_id: "slip-1",
          entry_id: "je-1",
          earnings_usd_cents: 30_000,
          deductions_usd_cents: 968,
          net_pay_usd_cents: 29_032,
          payment: null,
        },
      })),
    };
    const api = fakeApi({ payroll: vi.fn(() => Promise.resolve(approved)) });
    render(
      <PayrollPage active api={api} language="en" propertyId={PROPERTY} />,
    );
    expect(
      await screen.findByText("Not yet marked paid: 1"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add item" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    const box = dialog();
    expect(
      within(box).getByText(/\$290\.32 to SAMPLE NAME 000 123 456/),
    ).toBeInTheDocument();
    fireEvent.change(within(box).getByLabelText(/ABA reference/), {
      target: { value: "T-55" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Mark paid" }));
    await screen.findByText("Chan Dara marked paid.");
    expect(api.paySalary).toHaveBeenCalledWith(PROPERTY, "slip-1", {
      paid_on: "2026-11-01",
      method: "ABA_JOINT",
      bank_reference: "T-55",
    });
  });

  it("TEST-FE-1306 the daily sheet shows Late and Needs check, accepts a scan and fixes times with a reason", async () => {
    const api = fakeApi();
    render(
      <AttendancePage active api={api} language="en" propertyId={PROPERTY} />,
    );
    expect(await screen.findByText("Late 20 min")).toBeInTheDocument();
    expect(screen.getByText("Needs review")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Accept" }));
    await screen.findByText("Accepted: Chan Dara, 06:50.");
    expect(api.acceptScan).toHaveBeenCalledWith(PROPERTY, "scan-1", null);
    fireEvent.click(screen.getByRole("button", { name: "Edit times" }));
    const box = dialog();
    fireEvent.change(within(box).getByLabelText("Clock-in"), {
      target: { value: "6:3o" },
    });
    fireEvent.change(within(box).getByLabelText(/Reason/), {
      target: { value: "Phone late" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    expect(
      within(box).getByText("Enter a time, for example 07:05.", {
        selector: ".ui-error",
      }),
    ).toBeInTheDocument();
    fireEvent.change(within(box).getByLabelText("Clock-in"), {
      target: { value: "6:30" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await screen.findByText("Attendance corrected for Chan Dara.");
    expect(api.enterDay).toHaveBeenCalledWith(PROPERTY, {
      employee_id: "emp-1",
      work_date: "2026-11-04",
      status: "WORKED",
      shift_code: "MORNING",
      check_in: "06:30",
      check_out: "15:31",
      reason: "Phone late",
    });
  });

  it("TEST-FE-2806 (UX-04, UX-16, UX-17) Attendance moves between its five sections with the underline tabs of the page header, not a boxed switch: each tab opens its section at its own address and adds no history step", async () => {
    // The name of each tab, its address and the heading of the section it opens.
    const views = [
      ["Daily sheet", "#/attendance", /^Daily sheet ·/],
      ["Weekly plan", "#/attendance?show=week", /^Weekly plan ·/],
      ["Overtime", "#/attendance?show=ot", /^Overtime approvals ·/],
      ["Month summary", "#/attendance?show=month", /^Attendance for /],
      ["QR locations", "#/attendance?show=places", /^QR locations$/],
    ] as const;
    const names: readonly string[] = views.map(([name]) => name);
    window.history.replaceState(null, "", "#/attendance");
    render(
      <AttendancePage
        active
        api={fakeApi()}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    await screen.findByRole("region", { name: /^Daily sheet ·/ });
    // The shift switch of the Daily sheet is a filter, so it may be boxed: only the names of
    // the five sections are counted.
    const boxed = [
      ...document.querySelectorAll(".ui-seg button, .ui-seg a"),
    ].flatMap((part) => {
      const name = part.textContent;
      return names.includes(name) ? [name] : [];
    });
    expect(
      boxed,
      `UX-17: Attendance moves between its sections with a boxed switch (ui-seg): ${boxed.join(", ")}; sections are underline tabs in the page header (UX-04, UX-16)`,
    ).toEqual([]);

    const header = document.querySelector<HTMLElement>("header.ui-pagehead");
    if (header === null) throw new Error("Attendance has no page header");
    const row = within(header).getByRole("navigation", { name: "Attendance" });
    expect(row).toHaveClass("shell-tabs");
    expect(screen.getAllByRole("navigation")).toHaveLength(1);
    expect(
      within(row)
        .getAllByRole("link")
        .map((tab) => [tab.textContent, tab.getAttribute("href")]),
    ).toEqual(views.map(([name, address]) => [name, address]));

    const steps = window.history.length;
    // The Daily sheet is open already, so it is pressed last: every press changes the section.
    const [daily, ...others] = views;
    for (const [name, address, section] of [...others, daily]) {
      fireEvent.click(within(row).getByRole("link", { name }));
      expect(
        await screen.findByRole("region", { name: section }),
        `${name} opens its section`,
      ).toBeVisible();
      expect(
        within(row)
          .getAllByRole("link")
          .filter((tab) => tab.hasAttribute("aria-current"))
          .map((tab) => [tab.textContent, tab.getAttribute("aria-current")]),
        `only ${name} is marked as the open tab`,
      ).toEqual([[name, "page"]]);
      expect(window.location.hash, `the address of ${name}`).toBe(address);
      expect(
        window.history.length,
        `${name} adds no step to the browser history`,
      ).toBe(steps);
    }
  });

  it("TEST-FE-1307 the weekly plan warns about too few days off and plans a coming day off", async () => {
    const api = fakeApi();
    render(
      <AttendancePage active api={api} language="en" propertyId={PROPERTY} />,
    );
    await screen.findByText("Late 20 min");
    fireEvent.click(screen.getByRole("link", { name: "Weekly plan" }));
    expect(
      await screen.findByText("Too few days off (minimum 1)"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Plan · Chan Dara · 04/11/2026" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Plan · Chan Dara · 08/11/2026" }),
    );
    const box = dialog();
    fireEvent.click(within(box).getByLabelText("Day off"));
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await screen.findByText("Plan saved.");
    expect(api.planDay).toHaveBeenCalledWith(PROPERTY, {
      employee_id: "emp-1",
      work_date: "2026-11-08",
      shift_code: null,
    });
  });

  it('TEST-FE-2126 (owner 12/11/2026: "check all card is link to correct place") "#/attendance?show=day" opens the daily sheet, also when another view was open; a view chosen by hand is kept in the address (the daily sheet has the plain address)', async () => {
    const api = fakeApi();
    window.history.replaceState(null, "", "#/attendance?show=week");
    render(
      <AttendancePage active api={api} language="en" propertyId={PROPERTY} />,
    );
    expect(
      await screen.findByRole("link", { name: "Weekly plan", current: "page" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Too few days off (minimum 1)"),
    ).toBeInTheDocument();

    // Home's Attendance card.
    window.history.pushState(null, "", "#/attendance?show=day");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(await screen.findByText("Late 20 min")).toBeInTheDocument();
    expect(
      screen
        .getByRole("link", { name: "Daily sheet" })
        .getAttribute("aria-current"),
    ).toBe("page");

    fireEvent.click(screen.getByRole("link", { name: "Overtime" }));
    expect(window.location.hash).toBe("#/attendance?show=ot");
    fireEvent.click(screen.getByRole("link", { name: "Daily sheet" }));
    expect(window.location.hash).toBe("#/attendance");
  });

  it("TEST-FE-2494 (browser test 25/11/2026) Add employee sent empty names every box to fill in", async () => {
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add employee" }),
    );
    const box = dialog();
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    // HR design fix 4 (DL-359): each empty box is marked with its own message.
    expect(
      await within(box).findByText("Enter the name in English."),
    ).toBeVisible();
    for (const [label, message] of [
      [/^Name in English/, "Enter the name in English."],
      [/^Name in Khmer/, "Enter the name in Khmer."],
      [/^ID card or passport number/, "Enter the ID card or passport number."],
      [/^Place of birth/, "Enter the place of birth."],
      [/^Home address/, "Enter the home address."],
      [/^Photo of the ID/, "Add a photo of the ID card or passport."],
    ] as const) {
      const input = within(box).getByLabelText(label);
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input).toHaveAccessibleDescription(message);
    }
    expect(api.addEmployee).not.toHaveBeenCalled();
  });

  it("TEST-FE-1400 Add employee needs the ID details and photo; only the caretaker picks a shift", async () => {
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add employee" }),
    );
    const box = dialog();
    fireEvent.change(within(box).getByLabelText(/Name in English/), {
      target: { value: "Sok Mara" },
    });
    fireEvent.change(within(box).getByLabelText(/Name in Khmer/), {
      target: { value: "សុខ ម៉ារ៉ា" },
    });
    // A cleaner works office hours with a usual day off, and picks no shift.
    expect(within(box).getByText(/Office hours: 7:00 to 11:00/)).toBeVisible();
    expect(within(box).queryByLabelText(/Regular shift/)).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    // Browser test 25/11/2026, HR design fix 4 (DL-359): each box still empty says so.
    for (const message of [
      "Enter the ID card or passport number.",
      "Choose the date of birth.",
      "Enter the place of birth.",
      "Enter the home address.",
      "Add a photo of the ID card or passport.",
    ])
      expect(await within(box).findByText(message)).toBeVisible();
    expect(within(box).queryByText("Enter the name in English.")).toBeNull();
    expect(api.addEmployee).not.toHaveBeenCalled();
    // The Property caretaker picks a shift and has no usual day off.
    fireEvent.change(within(box).getByLabelText(/^Job/), {
      target: { value: "job-2" },
    });
    expect(within(box).queryByLabelText(/Regular day off/)).toBeNull();
    expect(within(box).getByText(/up to 2 per month/)).toBeVisible();
    fireEvent.change(within(box).getByLabelText(/Regular shift/), {
      target: { value: "NIGHT" },
    });
    fireEvent.change(within(box).getByLabelText(/ID type/), {
      target: { value: "PASSPORT" },
    });
    fillId(box);
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    await screen.findByText("Employee Keo Sophea added.");
    expect(api.addEmployee).toHaveBeenCalledWith(PROPERTY, {
      name_en: "Sok Mara",
      name_km: "សុខ ម៉ារ៉ា",
      ...NEW_ITEMS,
      job_title_id: "job-2",
      shift_code: "NIGHT",
      start_date: "2026-11-05",
      identity: { ...ID_DETAILS, id_type: "PASSPORT" },
      id_photo: ID_PHOTO,
    });
  });

  it("TEST-FE-1402 Add employee asks Hire again when the ID number belonged to a leaver", async () => {
    const api = fakeApi();
    vi.mocked(api.addEmployee).mockRejectedValueOnce(
      new HrError(
        422,
        "This ID number belonged to E-003 Sok Mara, who left on 30/06/2026. Hire again?",
      ),
    );
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add employee" }),
    );
    const box = dialog();
    fireEvent.change(within(box).getByLabelText(/Name in English/), {
      target: { value: "Sok Mara" },
    });
    fireEvent.change(within(box).getByLabelText(/Name in Khmer/), {
      target: { value: "សុខ ម៉ារ៉ា" },
    });
    fillId(box);
    expect(within(box).queryByLabelText(/Hire again/)).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    expect(
      await within(box).findByText(/who left on 30\/06\/2026/),
    ).toBeVisible();
    fireEvent.click(within(box).getByLabelText(/Rehire/));
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    await screen.findByText("Employee Keo Sophea added.");
    expect(api.addEmployee).toHaveBeenLastCalledWith(
      PROPERTY,
      expect.objectContaining({ hire_again: true }),
    );
  });

  it("TEST-FE-1403 the NSSF number is optional: Add employee sends it only when typed, and the employee page shows it", async () => {
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add employee" }),
    );
    const box = dialog();
    fireEvent.change(within(box).getByLabelText(/Name in English/), {
      target: { value: "Keo Sophea" },
    });
    fireEvent.change(within(box).getByLabelText(/Name in Khmer/), {
      target: { value: "កែវ សុភា" },
    });
    fillId(box);
    fireEvent.change(within(box).getByLabelText(/NSSF number/), {
      target: { value: " 123456789 " },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    await screen.findByText("Employee Keo Sophea added.");
    expect(api.addEmployee).toHaveBeenLastCalledWith(
      PROPERTY,
      expect.objectContaining({
        identity: { ...ID_DETAILS, nssf_number: "123456789" },
      }),
    );
    cleanup();

    window.history.replaceState(null, "", "#/employees/emp-1?tab=job");
    const page = fakeApi({
      employee: vi.fn(() =>
        Promise.resolve({
          ...DETAIL,
          identity: { ...ID_DETAILS, nssf_number: "987654321" },
        }),
      ),
    });
    render(
      <EmployeesPage
        active
        api={page}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    expect(await screen.findByText("987654321")).toBeVisible();
    expect(screen.getByText("NSSF number")).toBeVisible();
  });

  it("TEST-FE-1401 the weekly plan counts the caretaker's days off a month; office staff plan office hours only", async () => {
    const [first] = WEEK.people;
    if (first === undefined) throw new Error("The sample week has a person");
    const week: AttendanceWeek = {
      ...WEEK,
      people: [
        {
          ...first,
          employee_id: "emp-3",
          employee_code: "E-003",
          name_en: "Sample Caretaker",
          name_km: "គំរូ អ្នកថែរក្សា",
          uses_shifts: true,
          days_off_per_month: 2,
          month_days_off: [{ month: "2026-11-01", planned: 3 }],
        },
        {
          ...first,
          employee_id: "emp-2",
          employee_code: "E-002",
          name_en: "Lim Sokha",
          name_km: "លឹម សុខា",
          uses_shifts: false,
          days: first.days.map((one) => ({
            ...one,
            shift_code: "OFFICE" as const,
          })),
        },
      ],
    };
    const api = fakeApi({ week: vi.fn(() => Promise.resolve(week)) });
    render(
      <AttendancePage active api={api} language="en" propertyId={PROPERTY} />,
    );
    await screen.findByText("Late 20 min");
    fireEvent.click(screen.getByRole("link", { name: "Weekly plan" }));
    // Owner 06/11/2026: the caretaker takes 2 days off a month on request, with no weekly
    // warning; the screen shows each month's count against the 2.
    expect(
      await screen.findAllByText("Too few days off (minimum 1)"),
    ).toHaveLength(1);
    const caretakerRow = screen.getByRole("row", { name: /Sample Caretaker/ });
    expect(within(caretakerRow).queryByText("Fewer than 1 day off")).toBeNull();
    // Staff review fix 7: one month in the week, so only "3 of 2" under "Days off".
    expect(within(caretakerRow).getByText("3 of 2")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Plan · Lim Sokha · 08/11/2026" }),
    );
    const box = dialog();
    expect(
      within(box).getByLabelText("Office hours (7:00–11:00, 13:00–17:00)"),
    ).toBeChecked();
    expect(within(box).queryByLabelText("Morning shift")).toBeNull();
  });

  it("TEST-FE-1308 approves overtime, and a new place QR is shown once after it is made", async () => {
    const api = fakeApi();
    render(
      <AttendancePage active api={api} language="en" propertyId={PROPERTY} />,
    );
    await screen.findByText("Late 20 min");
    fireEvent.click(screen.getByRole("link", { name: "Overtime" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await screen.findByText("Overtime OT260001 approved for Chan Dara.");
    expect(api.decideOvertime).toHaveBeenCalledWith(PROPERTY, "ot-1", {
      decision: "APPROVED",
    });
    fireEvent.click(screen.getByRole("link", { name: "QR locations" }));
    fireEvent.click(await screen.findByRole("button", { name: "Set pin" }));
    let box = dialog();
    fireEvent.change(within(box).getByLabelText("Map pin"), {
      target: { value: "11.6 104.8" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    expect(
      within(box).getByText(/Enter two numbers separated by a comma/),
    ).toBeInTheDocument();
    fireEvent.change(within(box).getByLabelText("Map pin"), {
      target: { value: "11.6045, 104.8902" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await screen.findByText("Pin saved for Office.");
    expect(api.setPin).toHaveBeenCalledWith(PROPERTY, "pl-1", {
      latitude: 11.6045,
      longitude: 104.8902,
    });
    fireEvent.click(screen.getByRole("button", { name: "Create QR code" }));
    box = dialog();
    fireEvent.click(
      within(box).getByRole("button", { name: "Create QR code" }),
    );
    expect(
      await screen.findByText(/the new QR code is QR-CODE-1/),
    ).toBeInTheDocument();
  });

  it("TEST-FE-1309 says why a command was refused: no right, someone else's change, or the server's words", () => {
    expect(failureText("en", new HrError(403, "x"))).toBe(
      "You do not have permission to do this.",
    );
    expect(failureText("en", new HrError(412, null))).toBe(
      "Someone else changed this. Reload it and try again.",
    );
    expect(failureText("en", new HrError(422, "Say why"))).toBe(
      "This could not be saved: Say why",
    );
    expect(failureText("en", new HrError(503, "down"))).toBe(
      "This was not saved. Try again.",
    );
    expect(failureText("en", new Error("x"))).toBe(
      "This was not saved. Try again.",
    );
  });
  it("TEST-FE-2476 Create card opens the print window at once: the front has the name, job and Staff ID in both languages, the back has the QR of the new code", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Create card" }));
    const ask = await screen.findByRole("dialog");
    fireEvent.change(within(ask).getByRole("textbox"), {
      target: { value: "First card" },
    });
    fireEvent.click(within(ask).getByRole("button", { name: "Create card" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Print card E-001",
    });
    expect(api.newCard).toHaveBeenCalledWith(PROPERTY, "emp-1", "First card");
    const preview = within(dialog).getByRole("group", {
      name: "Card front and back",
    });
    const faces = within(preview);
    expect(faces.getByText("Chan Dara")).toBeVisible();
    expect(faces.getByText("ចាន់ ដារ៉ា")).toBeVisible();
    expect(faces.getByText("Cleaner")).toBeVisible();
    expect(faces.getByText("អ្នកសម្អាត")).toBeVisible();
    expect(faces.getByText("E-001")).toBeVisible();
    expect(faces.getByText("Scan at the office for attendance")).toBeVisible();
    expect(faces.getByRole("img", { name: "QR" })).toHaveAttribute(
      "src",
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(CARD_QR)}`,
    );
    // A cleaner's card has the greige strip at the foot.
    const front = preview.querySelector('[data-side="front"] .sc-stripe');
    expect(front).toHaveStyle({ background: "#B9B0A3" });
    // Closed by mistake: the yellow box keeps the code and opens the print window again.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByText(new RegExp(CARD_CODE))).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Print card" }));
    expect(
      await screen.findByRole("dialog", { name: "Print card E-001" }),
    ).toBeVisible();
  });

  it("TEST-FE-2477 Print card prints only the card, one side per bank-card page, and the page is as before afterwards", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const print = vi.fn();
    vi.stubGlobal("print", print);
    render(
      <EmployeesPage
        active
        api={fakeApi()}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Create card" }));
    const ask = await screen.findByRole("dialog");
    fireEvent.change(within(ask).getByRole("textbox"), {
      target: { value: "First card" },
    });
    fireEvent.click(within(ask).getByRole("button", { name: "Create card" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Print card E-001",
    });
    const sheet = document.body.querySelector(":scope > .sc-sheet");
    expect(sheet?.querySelectorAll(".sc-card")).toHaveLength(2);
    // The back holds only the QR of the code, not the code as text (it is 74 letters long).
    expect(
      sheet?.querySelector('[data-side="back"] .sc-qr img'),
    ).not.toBeNull();
    expect(sheet?.textContent).not.toContain(CARD_CODE);
    fireEvent.click(within(dialog).getByRole("button", { name: "Print card" }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.body).toHaveClass("sc-printing");
    const size = Array.from(document.head.querySelectorAll("style")).find(
      (one) => one.textContent.includes("54mm 85.6mm"),
    );
    expect(size).toBeDefined();
    window.dispatchEvent(new Event("afterprint"));
    expect(document.body).not.toHaveClass("sc-printing");
    expect(size?.isConnected).toBe(false);
  });

  it("TEST-FE-2478 a photo picked for the card shows on the front and is not sent to the server", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const made = vi.fn(() => "blob:card-photo");
    const gone = vi.fn();
    const kept = Object.getOwnPropertyDescriptors(URL);
    Object.assign(URL, { createObjectURL: made, revokeObjectURL: gone });
    onTestFinished(() => {
      Object.defineProperties(URL, kept);
    });
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Create card" }));
    const ask = await screen.findByRole("dialog");
    fireEvent.change(within(ask).getByRole("textbox"), {
      target: { value: "First card" },
    });
    fireEvent.click(within(ask).getByRole("button", { name: "Create card" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Print card E-001",
    });
    expect(within(dialog).getByText("PHOTO")).toBeVisible();
    fireEvent.change(within(dialog).getByLabelText("Photo (optional)"), {
      target: {
        files: [new File(["face"], "face.jpg", { type: "image/jpeg" })],
      },
    });
    expect(within(dialog).queryByText("PHOTO")).toBeNull();
    expect(
      dialog.querySelector('[data-side="front"] .sc-photo img'),
    ).toHaveAttribute("src", "blob:card-photo");
    expect(api.addDocument).not.toHaveBeenCalled();
    expect(api.employeeStep).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(gone).toHaveBeenCalledWith("blob:card-photo");
    });
  });

  it("TEST-FE-2479 the client asks for a new card with the CSRF token and refuses an answer without the QR picture", async () => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      value: "__Host-prm_csrf=token-1",
      writable: true,
    });
    const calls: [string, RequestInit | undefined][] = [];
    const answers = [
      { data: { employee_id: "emp-1", code: CARD_CODE, qr_svg: CARD_QR } },
      { data: { employee_id: "emp-1", code: CARD_CODE } },
      { data: { employee_id: "emp-1", code: CARD_CODE, qr_svg: "<img>" } },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string, init?: RequestInit) => {
        calls.push([path, init]);
        return Promise.resolve(
          new Response(JSON.stringify(answers.shift()), { status: 201 }),
        );
      }),
    );
    expect(await hrApi.newCard(PROPERTY, "emp-1", "Card lost")).toEqual({
      code: CARD_CODE,
      qrSvg: CARD_QR,
    });
    const [path, init] = calls[0] ?? ["", undefined];
    expect(path).toBe("/api/v1/properties/prop-1/hr/employees/emp-1/card-qr");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("token-1");
    expect(JSON.parse(init?.body as string)).toEqual({ reason: "Card lost" });
    await expect(hrApi.newCard(PROPERTY, "emp-1", "x")).rejects.toThrow(
      HrError,
    );
    await expect(hrApi.newCard(PROPERTY, "emp-1", "x")).rejects.toThrow(
      HrError,
    );
  });

  it("TEST-FE-2480 the strip at the foot of the card follows the job: greige cleaner, charcoal technician, green for every other job", () => {
    expect(stripeColour("CLEANER")).toBe("#B9B0A3");
    expect(stripeColour("TECHNICIAN")).toBe("#252A28");
    expect(stripeColour("CARETAKER")).toBe("#4D6153");
    expect(stripeColour("FRONT_DESK")).toBe("#4D6153");
    expect(stripeColour(undefined)).toBe("#4D6153");
  });
});

describe("HR design (DL-359, owner 04/12/2026)", () => {
  it("TEST-FE-2640 each HR page shows its short line and no second title (fix 1)", async () => {
    const api = fakeApi();
    const pages = [
      [
        "Employees",
        "Staff details, job titles, Telegram link and employment history.",
        <EmployeesPage
          active
          api={api}
          capabilities={null}
          key="e"
          language="en"
          propertyId={PROPERTY}
        />,
      ],
      [
        "Salary loans",
        "Money lent to staff, repaid from salary.",
        <LoansPage
          active
          api={api}
          key="l"
          language="en"
          propertyId={PROPERTY}
        />,
      ],
      [
        "Payroll",
        "Each month's salaries, checked, approved and paid on pay day.",
        <PayrollPage
          active
          api={api}
          key="p"
          language="en"
          propertyId={PROPERTY}
        />,
      ],
      [
        "Attendance",
        "Shifts worked, lateness, absences, leave and pre-approved overtime.",
        <AttendancePage
          active
          api={api}
          key="a"
          language="en"
          propertyId={PROPERTY}
        />,
      ],
    ] as const;
    for (const [title, line, page] of pages) {
      render(page);
      expect(await screen.findByText(line)).toBeInTheDocument();
      // The shell draws the title; a heading of the same name is for screen readers only.
      for (const heading of screen.queryAllByRole("heading", { name: title }))
        expect(heading).toHaveClass("ui-sr");
      cleanup();
    }
  });

  it("TEST-FE-2641 the weekly plan's days-off warning wraps inside its cell (fix 2)", async () => {
    const api = fakeApi();
    window.history.replaceState(null, "", "#/attendance?show=week");
    render(
      <AttendancePage active api={api} language="en" propertyId={PROPERTY} />,
    );
    const warning = await screen.findByText("Too few days off (minimum 1)");
    expect(warning).toHaveClass("ui-chip");
    expect(warning.closest("td")).toHaveClass("wrap", "hr-offs");
  });

  it("TEST-FE-2642 Create card and Replace card open windows with the same name; only Replace card asks why (fix 3)", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Create card" }));
    const make = await screen.findByRole("dialog", {
      name: "Create card · Chan Dara",
    });
    expect(
      within(make).getByText(
        "Print the new card at once and give it to the employee: its code is shown only once.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(make).getByRole("button", { name: "Create card" }));
    await waitFor(() => {
      expect(api.newCard).toHaveBeenCalledWith(PROPERTY, "emp-1", "");
    });
    cleanup();
    const again = fakeApi({
      card: vi.fn(() =>
        Promise.resolve({
          works: true,
          left_on: null,
          can_replace: true,
          cards: [{ number: 1, since: "2026-11-10", reason: "", by: "Owner" }],
        }),
      ),
    });
    render(
      <EmployeesPage
        active
        api={again}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Replace card" }),
    );
    const replace = await screen.findByRole("dialog", {
      name: "Replace card · Chan Dara",
    });
    fireEvent.click(
      within(replace).getByRole("button", { name: "Replace card" }),
    );
    expect(within(replace).getByText("Enter a reason.")).toBeInTheDocument();
    expect(again.newCard).not.toHaveBeenCalled();
  });

  it("TEST-FE-2643 a refused Add employee marks each empty box red and lists them at the top of the form (fix 4, DL-317)", async () => {
    const api = fakeApi();
    render(
      <>
        <EmployeesPage
          active
          api={api}
          capabilities={null}
          language="en"
          propertyId={PROPERTY}
        />
        <ErrorSummaries language="en" />
      </>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add employee" }),
    );
    const box = dialog();
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    // Names (2), sex, ID number, date and place of birth, address, photo, the emergency
    // contact (3) and the contract type: 12 boxes.
    const summary = await within(box).findByText("Check these 12 boxes");
    expect(
      within(box).getByRole("button", { name: "Sex: Choose male or female." }),
    ).toBeInTheDocument();
    expect(
      within(box).getByRole("button", {
        name: "Contract type: Choose the contract type.",
      }),
    ).toBeInTheDocument();
    expect(
      within(box).getByRole("button", {
        name: "Name in English: Enter the name in English.",
      }),
    ).toBeInTheDocument();
    expect(
      within(box).getByRole("button", {
        name: "Photo of the ID card or passport: Add a photo of the ID card or passport.",
      }),
    ).toBeInTheDocument();
    // The summary is the first thing in the form, above the first box.
    const first = within(box).getByLabelText(/^Name in English/);
    expect(
      summary.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The start date is filled in (today), so it is not marked.
    expect(within(box).getByLabelText(/^Start date/)).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("TEST-FE-2644 the Telegram card has a red Remove Telegram link button, and Set end date is red (fix 5, DL-306)", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const remove = await screen.findByRole("button", {
      name: "Remove Telegram link",
    });
    expect(remove).toHaveClass("ui-btn", "danger");
    expect(remove).not.toHaveClass("link");
    expect(remove.closest("ul")).toHaveClass("ui-ulist", "hr-links");
    expect(screen.getByRole("button", { name: "Set end date" })).toHaveClass(
      "ui-btn",
      "danger",
    );
  });

  it("TEST-FE-2645 a payroll month's total sits under Net pay, and long loan words wrap so the loan buttons stay in view", async () => {
    window.history.replaceState(null, "", "#/payroll/run-1");
    const api = fakeApi();
    render(
      <PayrollPage active api={api} language="en" propertyId={PROPERTY} />,
    );
    const total = await screen.findByRole("rowheader", { name: "Net pay" });
    const table = total.closest("table");
    if (table === null) throw new Error("no table");
    const heads = [...table.querySelectorAll("thead th")];
    const column = heads.findIndex((th) => th.textContent === "Net pay");
    const cells = [...(total.closest("tr")?.children ?? [])];
    let at = 0;
    for (const cell of cells) {
      if (cell.textContent === "$290.32") break;
      at += (cell as HTMLTableCellElement).colSpan;
    }
    expect(at).toBe(column);
    cleanup();
    render(<LoansPage active api={api} language="en" propertyId={PROPERTY} />);
    const state = await screen.findByText("Pending approval");
    expect(state.closest("td")).toHaveClass("wrap");
    expect(
      screen.getByText("Requested via Telegram").closest("td"),
    ).toHaveClass("wrap");
  });
});

describe("HR design PR 2: the new employee items (DL-356, DL-357, owner 04/12/2026)", () => {
  const SOKHA = {
    name: "Chan Sokha",
    relation: "MOTHER" as const,
    phone: "012888214",
    at: "2026-12-04T10:00:00+07:00",
  };
  const FDC = {
    contract_id: "con-1",
    contract_type: "FDC" as const,
    starts_on: "2026-08-22",
    ends_on: "2027-08-21",
    probation_ends_on: "2026-10-22",
    at: "2026-12-04T10:00:00+07:00",
  };
  const COMPLETE: EmployeeDetail = {
    ...DETAIL,
    sex: "FEMALE",
    nationality: "KH",
    contract: FDC,
    missing: [],
    emergency_contact: SOKHA,
    contracts: [{ ...FDC, reason: "New employee", by: "Owner" }],
  };

  it("TEST-FE-2646 Add employee: Cambodia first, a fixed-term contract needs its end date, probation within 3 months, the ID end date is sent", async () => {
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add employee" }),
    );
    const box = dialog();
    const nationality: HTMLSelectElement =
      within(box).getByLabelText(/^Nationality/);
    expect(nationality.value).toBe("KH");
    expect(nationality.options[0]?.textContent).toBe("Cambodia");
    fireEvent.change(within(box).getByLabelText(/Name in English/), {
      target: { value: "Keo Sophea" },
    });
    fireEvent.change(within(box).getByLabelText(/Name in Khmer/), {
      target: { value: "កែវ សុភា" },
    });
    fillId(box);
    // The caretaker's shift says the night shift is for staff aged 18 or older.
    fireEvent.change(within(box).getByLabelText(/^Job/), {
      target: { value: "job-2" },
    });
    expect(
      within(box).getByText(/Night shift is only for staff aged 18 or older/),
    ).toBeVisible();
    expect(within(box).queryByLabelText(/^Contract end date/)).toBeNull();
    fireEvent.click(within(box).getByLabelText("Fixed end date (FDC)"));
    fireEvent.change(within(box).getByLabelText(/^Probation ends/), {
      target: { value: "06/02/2027" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    expect(
      await within(box).findByText("Choose the contract end date."),
    ).toBeVisible();
    expect(
      within(box).getByText("Probation ends within 3 months of the start."),
    ).toBeVisible();
    expect(api.addEmployee).not.toHaveBeenCalled();
    fireEvent.change(within(box).getByLabelText(/^Contract end date/), {
      target: { value: "04/11/2027" },
    });
    fireEvent.change(within(box).getByLabelText(/^Probation ends/), {
      target: { value: "05/02/2027" },
    });
    fireEvent.change(nationality, { target: { value: "TH" } });
    fireEvent.change(within(box).getByLabelText(/^ID end date/), {
      target: { value: "01/01/2030" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    await screen.findByText("Employee Keo Sophea added.");
    expect(api.addEmployee).toHaveBeenCalledWith(
      PROPERTY,
      expect.objectContaining({
        sex: "FEMALE",
        nationality: "TH",
        emergency_contact: NEW_ITEMS.emergency_contact,
        contract: {
          contract_type: "FDC",
          ends_on: "2027-11-04",
          probation_ends_on: "2027-02-05",
        },
        id_expires_on: "2030-01-01",
      }),
    );
  });

  it("TEST-FE-2647 the employee page shows sex, nationality, emergency contact, contract and probation; older staff show Missing", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const api = fakeApi({
      employee: vi.fn(() => Promise.resolve(COMPLETE)),
    });
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const details = await screen.findByRole("region", { name: "Details" });
    const row = (label: string) =>
      within(details).getByText(label, { selector: "dt" })
        .nextElementSibling as HTMLElement;
    expect(row("Sex")).toHaveTextContent("Female");
    expect(row("Nationality")).toHaveTextContent("Cambodia");
    expect(row("Emergency contact")).toHaveTextContent(
      "Chan Sokha (Mother) · 012888214",
    );
    expect(row("Contract")).toHaveTextContent(
      "Fixed end date (FDC) · ends 21/08/2027",
    );
    expect(row("Probation")).toHaveTextContent("Ended 22/10/2026");
    expect(
      within(details).getByRole("button", { name: "New contract" }),
    ).toBeVisible();
    expect(within(details).queryByText("Missing")).toBeNull();
    // Employment history (its own tab, DL-360): the contract is a line of its own.
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    const history = screen.getByRole("region", { name: "Employment history" });
    expect(within(history).getByText(/· Contract$/)).toBeVisible();
    expect(
      within(history).getByText("Fixed end date (FDC) · ends 21/08/2027"),
    ).toBeVisible();
    cleanup();

    // Someone added before 04/12/2026: the four items say Missing, and Add contract.
    window.history.replaceState(null, "", "#/employees/emp-1");
    render(
      <EmployeesPage
        active
        api={fakeApi()}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const old = await screen.findByRole("region", { name: "Details" });
    expect(within(old).getAllByText("Missing")).toHaveLength(4);
    expect(
      within(old).getByRole("button", { name: "Add contract" }),
    ).toBeVisible();
    expect(within(old).queryByText("Probation")).toBeNull();
  });

  it("TEST-FE-2648 Add contract for older staff starts on their start date and sends the CONTRACT step", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add contract" }),
    );
    const box = dialog();
    expect(
      within(box).getByRole("heading", { name: "Add contract · Chan Dara" }),
    ).toBeVisible();
    expect(within(box).getByLabelText(/^Contract start date/)).toHaveValue(
      "22/08/2026",
    );
    fireEvent.click(within(box).getByRole("button", { name: "Add contract" }));
    expect(
      await within(box).findByText("Choose the contract type."),
    ).toBeVisible();
    expect(api.employeeStep).not.toHaveBeenCalled();
    fireEvent.click(within(box).getByLabelText("No end date (UDC)"));
    fireEvent.change(within(box).getByLabelText(/^Probation ends/), {
      target: { value: "22/10/2026" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Add contract" }));
    await screen.findByText("Chan Dara saved.");
    expect(api.employeeStep).toHaveBeenCalledWith(
      PROPERTY,
      expect.objectContaining({ employee_id: "emp-1", version: 3 }),
      {
        step: "CONTRACT",
        effective_date: "2026-08-22",
        contract_type: "UDC",
        probation_ends_on: "2026-10-22",
      },
    );
  });

  it("TEST-FE-2649 Change details completes the missing items; an unchanged emergency contact is not sent again", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const api = fakeApi();
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Change details" }),
    );
    let box = dialog();
    fireEvent.click(within(box).getByLabelText("Male"));
    fireEvent.change(within(box).getByLabelText(/^Nationality/), {
      target: { value: "KH" },
    });
    // A half-typed contact is refused box by box.
    fireEvent.change(within(box).getByLabelText(/^Emergency contact name/), {
      target: { value: "Chan Sokha" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    expect(
      await within(box).findByText("Choose how they are related."),
    ).toBeVisible();
    expect(api.employeeStep).not.toHaveBeenCalled();
    fireEvent.change(within(box).getByLabelText(/^Relation/), {
      target: { value: "SISTER" },
    });
    fireEvent.change(within(box).getByLabelText(/^Emergency contact phone/), {
      target: { value: "012888214" },
    });
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await screen.findByText("Chan Dara saved.");
    expect(api.employeeStep).toHaveBeenCalledWith(
      PROPERTY,
      expect.objectContaining({ employee_id: "emp-1" }),
      {
        step: "DETAILS",
        name_en: "Chan Dara",
        name_km: "ចាន់ ដារ៉ា",
        phone: "012 345 678",
        sex: "MALE",
        nationality: "KH",
        emergency_contact: {
          name: "Chan Sokha",
          relation: "SISTER",
          phone: "012888214",
        },
      },
    );
    cleanup();

    // With the contact already saved and not changed, it is left out.
    const again = fakeApi({
      employee: vi.fn(() => Promise.resolve(COMPLETE)),
    });
    render(
      <EmployeesPage
        active
        api={again}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Change details" }),
    );
    box = dialog();
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await screen.findByText("Chan Dara saved.");
    const sent = vi.mocked(again.employeeStep).mock.calls[0]?.[2];
    expect(sent).toBeDefined();
    expect(sent).not.toHaveProperty("emergency_contact");
  });

  it("TEST-FE-2650 History says why someone left, and a note is shown only when it adds something", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1?tab=hist");
    const left = (id: string, day: string, reason: string): HistoryLine => ({
      event_id: id,
      event_type: "LEFT",
      effective_date: day,
      job_title_id: "job-1",
      job_title_en: "Cleaner",
      job_title_km: "អ្នកសម្អាត",
      shift_code: "MORNING",
      usual_day_off: 7,
      leave_type: "RESIGNED",
      reason,
      at: "2026-11-04T10:00:00+07:00",
      by: "Owner",
    });
    const api = fakeApi({
      employee: vi.fn(() =>
        Promise.resolve({
          ...DETAIL,
          history: [
            ...DETAIL.history,
            left("ev-2", "2026-09-30", "Resigned"),
            left("ev-3", "2026-10-31", "Moves to Siem Reap"),
          ],
        }),
      ),
    });
    render(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const history = await screen.findByRole("region", {
      name: "Employment history",
    });
    expect(within(history).getAllByText("Resigned")).toHaveLength(2);
    expect(within(history).getByText("Moves to Siem Reap")).toBeVisible();
  });

  it("TEST-FE-2651 probation dates: 3 months after the start, the last day of a short month; Cambodia is first in both languages", () => {
    expect(monthsAfter("2026-11-05", 3)).toBe("2027-02-05");
    expect(monthsAfter("2026-11-30", 3)).toBe("2027-02-28");
    expect(monthsAfter("2027-11-30", 3)).toBe("2028-02-29");
    expect(monthsAfter("2026-12-31", 1)).toBe("2027-01-31");
    const english = countryChoices("en");
    expect(english).toHaveLength(249);
    expect(english[0]).toEqual({ code: "KH", name: "Cambodia" });
    expect(english[1]?.name.localeCompare(english[2]?.name ?? "")).toBe(-1);
    expect(countryChoices("km")[0]?.code).toBe("KH");
  });
});

describe("HR design PR 3: the HR overview (DL-355, DL-358, owner 04/12/2026)", () => {
  function renderOverview(api: HrApi, language: "en" | "km" = "en") {
    return render(
      <HrOverviewPage
        active
        api={api}
        language={language}
        propertyId={PROPERTY}
      />,
    );
  }

  it("TEST-FE-2652 Needs you lists the waiting work with its count, words and Open link; scans and check-outs share one line", async () => {
    const api = fakeApi();
    renderOverview(api);
    const needs = await screen.findByRole("region", { name: /Needs you/ });
    expect(api.overview).toHaveBeenCalledWith(PROPERTY);
    // 1 + 4 + 1 + 2 + 1 + 1 waiting things.
    expect(within(needs).getByText("10")).toBeInTheDocument();
    const rows = within(needs).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("b")?.textContent)).toEqual([
      "1 new staff from Telegram",
      "4 salary loans to approve",
      "1 overtime request to approve",
      "2 scans to check · 1 missing check-out",
      "Payroll for November 2026 waits for your approval",
    ]);
    expect(
      within(needs).getByText(
        "Lim Sreypov tapped Start and shared a phone, 03/12",
      ),
    ).toBeVisible();
    expect(
      within(needs).getByText(
        "Chan Dara $100.00 · Heng Rithy $80.00 · Sok Vanna $50.00 · and 1 more",
      ),
    ).toBeVisible();
    // 11:00 UTC is 18:00 in Phnom Penh.
    expect(
      within(needs).getByText("Heng Rithy · Saturday 05/12 · 18:00–21:00"),
    ).toBeVisible();
    expect(
      within(needs).getByText("Chea Vibol, 03/12 · Keo Sophea, 02/12"),
    ).toBeVisible();
    expect(
      within(needs).getByText(
        "Sent for approval by Sample Accountant on 03/12 · pay day is tomorrow",
      ),
    ).toBeVisible();
    const links = within(needs)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(links).toEqual([
      "#/employees",
      "#/loans",
      "#/attendance?show=ot",
      "#/attendance?show=day",
      "#/payroll/run-11",
    ]);
    expect(
      within(needs).getByRole("link", {
        name: "Open: 4 salary loans to approve",
      }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2653 Today counts who is planned, in, late, absent today, on leave and off, and names who is absent today", async () => {
    renderOverview(fakeApi());
    const today = await screen.findByRole("region", { name: /Today/ });
    expect(within(today).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Today Friday 04/12",
    );
    const tile = (label: string) =>
      within(today).getByText(label, { selector: "dt" }).nextElementSibling
        ?.textContent;
    // Planned: everyone but the day off; checked in counts the late one too.
    expect(tile("Planned to work")).toBe("6");
    expect(tile("Checked in")).toBe("4");
    expect(tile("Late")).toBe("1");
    expect(tile("Absent today")).toBe("1");
    expect(tile("On leave")).toBe("0");
    expect(tile("Day off")).toBe("1");
    expect(within(today).getByRole("heading", { level: 3 })).toHaveTextContent(
      "Absent today",
    );
    const list = within(today).getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("KS")).toBeInTheDocument();
    expect(
      within(list).getByRole("link", { name: /^Keo Sophea/ }),
    ).toHaveAttribute("href", "#/employees/e-3");
    expect(
      within(list).getByText("Property Caretaker · Morning shift from 06:30"),
    ).toBeVisible();
    expect(
      within(today).getByRole("link", { name: "Open today's sheet" }),
    ).toHaveAttribute("href", "#/attendance?show=day");
  });

  it("TEST-FE-2654 Pay shows the next pay day, the net pay and the four payroll steps; the step that waits for this person says so", async () => {
    renderOverview(fakeApi());
    const pay = await screen.findByRole("region", { name: "Pay" });
    expect(within(pay).getByText(/Saturday/)).toHaveTextContent(
      "Saturday 05/12/2026 · tomorrow",
    );
    expect(within(pay).getByText("Net pay, November")).toBeVisible();
    expect(within(pay).getByText("$1,840.00")).toBeVisible();
    const steps = within(pay).getByRole("list", {
      name: "Payroll steps, November 2026",
    });
    const items = within(steps).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "List made01/12 ✓",
      "Sent for approval03/12 ✓",
      "ApprovedWaits for you",
      "Paid0 of 6 paid",
    ]);
    expect(items[2]).toHaveAttribute("aria-current", "step");
    expect(items[2]).toHaveClass("now");
    expect(items[0]).toHaveClass("done");
    expect(items[3]).toHaveClass("later");
    expect(within(pay).getByText("3 open salary loans")).toBeVisible();
    expect(within(pay).getByText(/\$230\.00 still owed/)).toBeVisible();
    expect(
      within(pay).getByRole("link", { name: "Open payroll" }),
    ).toHaveAttribute("href", "#/payroll/run-11");
    expect(
      within(pay).getByRole("link", { name: "Salary loans" }),
    ).toHaveAttribute("href", "#/loans");
  });

  it("TEST-FE-2655 Coming up lists the next 30 days; a birthday has no year (DL-358) and an ID card that expires has its chip", async () => {
    renderOverview(fakeApi());
    const coming = await screen.findByRole("region", { name: /Coming up/ });
    const rows = within(coming).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "08/12NBNget Bopha · Birthday",
      "15/12LSLim Sreypov · Starts work, Cleaner",
      "20/12CDChan Dara · ID card expiresExpires soon",
      "22/12HRHeng Rithy · 1 year at CHETANA",
      "31/12SVSok Vanna · Last day, Technician",
    ]);
    expect(
      within(coming).getByRole("link", { name: /Nget Bopha · Birthday/ }),
    ).toHaveAttribute("href", "#/employees/e-5");
    expect(coming.textContent).not.toMatch(/19\d\d|20[01]\d/);
  });

  it("TEST-FE-2656 the page shows only the cards the answer has: no Pay without salaries, and a calm line when nothing waits", async () => {
    const noPay: HrOverview = { ...OVERVIEW };
    delete noPay.pay;
    const api = fakeApi({
      overview: vi.fn(() =>
        Promise.resolve({ ...noPay, needs: [], can_add_employee: false }),
      ),
    });
    renderOverview(api);
    const needs = await screen.findByRole("region", { name: /Needs you/ });
    expect(within(needs).getByText("Nothing needs you now.")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Pay" })).toBeNull();
    // Coming up is alone in its row, so it is full width.
    expect(screen.getByRole("region", { name: /Coming up/ })).toHaveClass(
      "wide",
    );
    expect(screen.queryByRole("button", { name: "Add employee" })).toBeNull();
    expect(api.choices).not.toHaveBeenCalled();

    cleanup();
    const onlyPay: HrOverview = {
      today: OVERVIEW.today,
      needs: [],
      can_add_employee: false,
      pay: {
        pay_day: "2026-12-05",
        salary_month: "2026-11-01",
        open_loans: 0,
        owed_usd_cents: 0,
        payroll: null,
      },
    };
    renderOverview(
      fakeApi({ overview: vi.fn(() => Promise.resolve(onlyPay)) }),
    );
    const pay = await screen.findByRole("region", { name: "Pay" });
    expect(
      within(pay).getByText("The payroll for November 2026 is not made yet."),
    ).toBeVisible();
    expect(within(pay).getByText("No open salary loans")).toBeVisible();
    expect(
      within(pay).getByRole("link", { name: "Open payroll" }),
    ).toHaveAttribute("href", "#/payroll");
    expect(screen.getByRole("region", { name: /Needs you/ })).toHaveClass(
      "wide",
    );
    expect(screen.queryByRole("region", { name: /Today/ })).toBeNull();
    expect(screen.queryByRole("region", { name: /Coming up/ })).toBeNull();
  });

  it("TEST-FE-2657 Add employee on the overview opens the same form and then the new employee's page", async () => {
    const api = fakeApi();
    renderOverview(api);
    const add = await screen.findByRole("button", { name: "Add employee" });
    await waitFor(() => {
      expect(add).toBeEnabled();
    });
    fireEvent.click(add);
    const box = dialog();
    fireEvent.change(within(box).getByLabelText(/Name in English/), {
      target: { value: "Keo Sophea" },
    });
    fireEvent.change(within(box).getByLabelText(/Name in Khmer/), {
      target: { value: "កែវ សុភា" },
    });
    fillId(box);
    fireEvent.click(within(box).getByRole("button", { name: "Add employee" }));
    await waitFor(() => {
      expect(window.location.hash).toBe(`#/employees/${DETAIL.employee_id}`);
    });
    expect(api.addEmployee).toHaveBeenCalledTimes(1);
  });

  it("TEST-FE-2658 the overview reads in Khmer too, with the same numbers", async () => {
    renderOverview(fakeApi(), "km");
    const needs = await screen.findByRole("region", { name: /ត្រូវការអ្នក/ });
    expect(
      within(needs).getByText("បុគ្គលិកថ្មី 1 នាក់ពីតេឡេក្រាម"),
    ).toBeVisible();
    expect(
      screen.getByRole("region", { name: "ប្រាក់ខែ" }),
    ).toBeInTheDocument();
  });
  it("TEST-FE-2659 HR overview is the first Human resources item and opens with any one of the three HR read rights", () => {
    const hr = MENU.find((group) => group.label?.[0] === "Human resources");
    expect(hr?.items.map((item) => item.page)).toEqual([
      "hroverview",
      "employees",
      "loans",
      "payroll",
      "attendance",
    ]);
    for (const right of [
      "hr.employees.read",
      "hr.attendance.read",
      "hr.salaries.read",
    ]) {
      expect(pageAllowed("hroverview", new Set([right]))).toBe(true);
    }
    expect(pageAllowed("hroverview", new Set(["ledger.read"]))).toBe(false);
  });

  it("TEST-FE-2749 Needs you asks to make the payroll of the month that ended, and a pay day that has passed says late (DL-362)", async () => {
    // The owner's test on pay day: November has no payroll yet, October's waits to be sent.
    const payDay = (today: string): HrOverview => ({
      ...OVERVIEW,
      today,
      needs: [
        {
          kind: "PAYROLL_MAKE",
          count: 1,
          salary_month: "2026-11-01",
          pay_date: "2026-12-05",
        },
        {
          kind: "PAYROLL",
          count: 1,
          step: "SEND",
          state: "LIST_MADE",
          run_id: "run-10",
          run_number: "PAY260001",
          salary_month: "2026-10-01",
          run_kind: "REGULAR",
          pay_date: "2026-11-05",
          last_by: "CHETANA Owner",
          last_at: "2026-11-16T10:00:00+07:00",
          people: 0,
          paid: 0,
        },
      ],
    });
    renderOverview(
      fakeApi({ overview: vi.fn(() => Promise.resolve(payDay("2026-12-06"))) }),
    );
    let needs = await screen.findByRole("region", { name: /Needs you/ });
    const rows = within(needs).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("b")?.textContent)).toEqual([
      "Make the payroll for November 2026",
      "Payroll for October 2026 is ready to send for approval",
    ]);
    expect(
      within(needs).getByText("Not made yet · pay day was 05/12 · late"),
    ).toBeVisible();
    expect(
      within(needs).getByText(
        "List made by CHETANA Owner on 16/11 · pay day was 05/11 · late",
      ),
    ).toBeVisible();
    expect(
      within(needs)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["#/payroll", "#/payroll/run-10"]);

    cleanup();
    renderOverview(
      fakeApi({ overview: vi.fn(() => Promise.resolve(payDay("2026-12-05"))) }),
    );
    needs = await screen.findByRole("region", { name: /Needs you/ });
    expect(
      within(needs).getByText("Not made yet · pay day is today"),
    ).toBeVisible();

    cleanup();
    renderOverview(
      fakeApi({ overview: vi.fn(() => Promise.resolve(payDay("2026-12-05"))) }),
      "km",
    );
    needs = await screen.findByRole("region", { name: /ត្រូវការអ្នក/ });
    const [make] = within(needs).getAllByRole("listitem");
    expect(make?.querySelector("b")?.textContent).toMatch(
      /^ធ្វើបញ្ជីប្រាក់ខែ /,
    );
  });
});

describe("HR design PR 4: the Employees list and the employee page (DL-360, owner 04/12/2026)", () => {
  const KEO: Employee = {
    ...DARA,
    employee_id: "emp-3",
    employee_code: "E-003",
    name_en: "Keo Sophea",
    name_km: "កែវ សុភា",
    phone: "015 222 310",
    state: "STARTS_LATER",
    hired_on: "2026-12-15",
    job_title: CARETAKER,
    telegram: [],
  };
  const LIM: Employee = {
    ...DARA,
    employee_id: "emp-4",
    employee_code: "E-004",
    name_en: "Lim Sreypov",
    name_km: "លីម ស្រីពៅ",
    phone: "010 456 882",
    state: "LEAVING",
    left_on: "2026-12-31",
  };
  const line = (employeeId: string, worked: number) => ({
    employee_id: employeeId,
    employee_code: "E-001",
    name_en: "Chan Dara",
    name_km: "ចាន់ ដារ៉ា",
    days_worked: worked,
    times_late: 1,
    days_absent: 0,
    leave_annual: 1,
    leave_sick: 1,
    leave_unpaid: 0,
    days_off: 4,
    no_entry: 0,
    no_check_out: 2,
    overtime_hours: 3,
    overtime_night_hours: 0,
  });
  const MONTHS: Record<string, AttendanceMonth> = {
    now: {
      month: "2026-11-01",
      locked: false,
      people: [line("emp-1", 3), line("emp-9", 20)],
    },
    "2026-10-01": {
      month: "2026-10-01",
      locked: true,
      people: [line("emp-1", 24)],
    },
  };
  function renderPage(api: HrApi, capabilities: ReadonlySet<string> | null) {
    return render(
      <EmployeesPage
        active
        api={api}
        capabilities={capabilities}
        language="en"
        propertyId={PROPERTY}
      />,
    );
  }

  it("TEST-FE-2660 each row has the initials, the phone and the start or last day; search finds a name, phone or Employee ID and the job filter narrows the list with its count", async () => {
    renderPage(
      fakeApi({
        employees: vi.fn(() => Promise.resolve([DARA, KEO, LIM, SOK])),
      }),
      null,
    );
    const table = await screen.findByRole("table");
    expect(screen.getByText("3 active staff")).toBeVisible();
    const dara = within(table)
      .getByRole("button", { name: "Chan Dara" })
      .closest("tr");
    if (dara === null) throw new Error("Chan Dara has a row");
    expect(within(dara).getByText("CD")).toHaveAttribute("aria-hidden", "true");
    expect(within(dara).getByText("012 345 678")).toBeVisible();
    expect(within(table).getByText("Starts 15/12")).toBeVisible();
    expect(within(table).getByText("Last day 31/12")).toBeVisible();
    const search = screen.getByRole("searchbox", { name: "Search employees" });
    const names = () =>
      within(screen.getByRole("table"))
        .getAllByRole("button")
        .map((button) => button.textContent);
    fireEvent.change(search, { target: { value: "015222" } });
    expect(names()).toEqual(["Keo Sophea"]);
    fireEvent.change(search, { target: { value: "e-004" } });
    expect(names()).toEqual(["Lim Sreypov"]);
    fireEvent.change(search, { target: { value: "ដារ៉ា" } });
    expect(names()).toEqual(["Chan Dara"]);
    fireEvent.change(search, { target: { value: "nobody" } });
    expect(
      screen.getByText("No employee matches. Try other words or All jobs."),
    ).toBeVisible();
    expect(screen.getByText("0 active staff")).toBeVisible();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Job"), {
      target: { value: "job-2" },
    });
    expect(names()).toEqual(["Keo Sophea"]);
    expect(screen.getByText("1 active staff")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Job"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Past employees" }));
    expect(names()).toEqual(["Sok Vanna"]);
    expect(screen.getByText("1 past employee")).toBeVisible();
    expect(screen.getByText("Left 31/10/2026")).toBeVisible();
  });

  it("TEST-FE-2661 the employee page's head has the initials, both names, the state, the key facts and the 6 tabs; the tab is kept in the address", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    renderPage(fakeApi(), null);
    const head = await screen.findByRole("region", { name: "Chan Dara" });
    expect(
      within(head).getByRole("heading", { level: 1, name: "Chan Dara" }),
    ).toBeVisible();
    expect(within(head).getByText("CD")).toHaveAttribute("aria-hidden", "true");
    expect(within(head).getByText("ចាន់ ដារ៉ា")).toHaveAttribute("lang", "km");
    expect(within(head).getByText("Active")).toBeVisible();
    expect(within(head).getByText("E-001")).toBeVisible();
    expect(within(head).getByText("Started 22/08/2026")).toBeVisible();
    expect(within(head).getByText("012 345 678")).toBeVisible();
    expect(within(head).getByText("Telegram linked")).toBeVisible();
    expect(
      within(head)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual([
      "Overview",
      "Job and pay",
      "Attendance",
      "Loans and payslips",
      "Documents",
      "History",
    ]);
    expect(within(head).getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(within(head).getByRole("tab", { name: "Documents" }));
    expect(window.location.hash).toBe("#/employees/emp-1?tab=docs");
    expect(screen.getByRole("region", { name: "Documents" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    cleanup();

    // Opened from an address with a tab, the page opens on that tab.
    window.history.replaceState(null, "", "#/employees/emp-1?tab=hist");
    renderPage(fakeApi(), null);
    expect(
      await screen.findByRole("region", { name: "Employment history" }),
    ).toBeVisible();
  });

  it("TEST-FE-2662 the tabs follow the rights: no Attendance tab or This month without the Attendance right, no Loans and payslips without See salaries", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1?tab=loans");
    const api = fakeApi({
      employee: vi.fn(() =>
        Promise.resolve({ ...DETAIL, can_see_salaries: false, pay: undefined }),
      ),
    });
    renderPage(api, new Set(["hr.employees.read"]));
    const head = await screen.findByRole("region", { name: "Chan Dara" });
    expect(
      within(head)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Overview", "Job and pay", "Documents", "History"]);
    // A tab the person may not see opens Overview, with no This month card.
    expect(screen.getByRole("region", { name: "Details" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "This month" })).toBeNull();
    expect(api.month).not.toHaveBeenCalled();
    expect(api.loans).not.toHaveBeenCalled();
    expect(api.payrolls).not.toHaveBeenCalled();
  });

  it("TEST-FE-2663 the Documents tab says when a document expires within 30 days or has expired", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const doc = (id: string, expires: string | null) => ({
      document_id: id,
      kind: "ID_CARD" as const,
      title: `ID card ${id}`,
      original_name: "id.jpg",
      media_type: "image/jpeg",
      byte_size: 1000,
      expires_on: expires,
      at: "2026-11-04T10:00:00+07:00",
    });
    const withDocs = (documents: EmployeeDetail["documents"]) =>
      fakeApi({
        employee: vi.fn(() => Promise.resolve({ ...DETAIL, documents })),
      });
    // Today is 05/11/2026 (CHOICES).
    renderPage(
      withDocs([doc("d1", "2026-12-01"), doc("d2", "2027-06-01")]),
      null,
    );
    expect(
      await screen.findByRole("tab", { name: "Documents 1 expires soon" }),
    ).toBeVisible();
    cleanup();
    renderPage(
      withDocs([doc("d1", "2026-11-20"), doc("d2", "2026-11-30")]),
      null,
    );
    expect(
      await screen.findByRole("tab", { name: "Documents 2 expire soon" }),
    ).toBeVisible();
    cleanup();
    renderPage(
      withDocs([doc("d1", "2026-11-01"), doc("d2", "2026-11-30")]),
      null,
    );
    expect(
      await screen.findByRole("tab", { name: "Documents 1 expired" }),
    ).toBeVisible();
    cleanup();
    renderPage(withDocs([doc("d1", null)]), null);
    expect(await screen.findByRole("tab", { name: "Documents" })).toBeVisible();
  });

  it("TEST-FE-2664 Overview shows this month's days worked, times late and absent; the Attendance tab shows this month and last month", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1");
    const api = fakeApi({
      month: vi.fn((_property: string, month: string | null) => {
        const answer = MONTHS[month ?? "now"];
        return answer === undefined
          ? Promise.reject(new Error("no month"))
          : Promise.resolve(answer);
      }),
    });
    renderPage(api, null);
    const card = await screen.findByRole("region", { name: "This month" });
    await within(card).findByText("Days worked");
    const tile = (box: HTMLElement, name: string) =>
      within(box).getByText(name, { selector: "dt" }).nextElementSibling
        ?.textContent;
    expect(tile(card, "Days worked")).toBe("3");
    expect(tile(card, "Times late")).toBe("1");
    expect(tile(card, "Absent")).toBe("0");
    expect(within(card).queryByText("Overtime hours")).toBeNull();
    fireEvent.click(
      within(card).getByRole("button", { name: "Attendance tab" }),
    );
    expect(window.location.hash).toBe("#/employees/emp-1?tab=att");
    const tab = screen.getByRole("region", { name: "Attendance" });
    const block = async (name: string) => {
      const box = (await within(tab).findByRole("heading", { name }))
        .parentElement;
      if (box === null) throw new Error(`${name} has its block`);
      return box;
    };
    const october = await block("October 2026");
    const now = await block("November 2026");
    expect(tile(now, "Days on leave")).toBe("2");
    expect(tile(now, "No check-out")).toBe("2");
    expect(tile(now, "Overtime hours")).toBe("3");
    expect(tile(october, "Days worked")).toBe("24");
    expect(api.month).toHaveBeenCalledWith(PROPERTY, "2026-10-01");
    expect(
      within(tab).getByRole("link", { name: "Open Attendance" }),
    ).toHaveAttribute("href", "#/attendance?show=month");
  });

  it("TEST-FE-2665 Loans and payslips lists only this person's loans and their last 3 approved payrolls, each line opening that payroll", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1?tab=loans");
    const [first] = LOANS.loans;
    if (first === undefined) throw new Error("The sample has a loan");
    const run = (id: string, month: string, paid: string | null) => ({
      ...RUN,
      run_id: id,
      run_number: `PAY-${id}`,
      salary_month: month,
      state: "APPROVED" as const,
      people: RUN.people.map((person) => ({
        ...person,
        payslip: {
          payslip_id: `slip-${id}`,
          entry_id: null,
          earnings_usd_cents: 30_000,
          deductions_usd_cents: 968,
          net_pay_usd_cents: 29_032,
          payment:
            paid === null
              ? null
              : {
                  payment_id: `pay-${id}`,
                  paid_on: paid,
                  method: "ABA_JOINT" as const,
                  amount_usd_cents: 29_032,
                  bank_reference: null,
                  own_request_note: null,
                },
        },
      })),
    });
    const runs = [
      run("r7", "2026-07-01", "2026-08-05"),
      run("r8", "2026-08-01", "2026-09-05"),
      run("r9", "2026-09-01", "2026-10-05"),
      run("r10", "2026-10-01", null),
    ];
    const api = fakeApi({
      loans: vi.fn(() =>
        Promise.resolve({
          ...LOANS,
          loans: [
            {
              ...first,
              loan_id: "loan-2",
              loan_number: "SL260002",
              state: "PAID_OUT" as const,
              owed_usd_cents: 4_000,
            },
            {
              ...first,
              loan_id: "loan-3",
              loan_number: "SL260003",
              employee_id: "emp-2",
            },
          ],
        }),
      ),
      payrolls: vi.fn(() =>
        Promise.resolve({
          ...PAYROLLS,
          runs: [
            ...runs,
            { ...RUN, run_id: "r11", salary_month: "2026-11-01" },
          ],
        }),
      ),
      payroll: vi.fn((_property: string, runId: string) => {
        const found = runs.find((one) => one.run_id === runId);
        return found === undefined
          ? Promise.reject(new Error("not asked"))
          : Promise.resolve(found);
      }),
    });
    renderPage(api, null);
    const loans = await screen.findByRole("region", { name: "Salary loans" });
    expect(await within(loans).findByText(/SL260002/)).toBeVisible();
    expect(within(loans).getByText(/\$40\.00 still owed/)).toBeVisible();
    expect(within(loans).getByText("Paid out")).toBeVisible();
    expect(within(loans).queryByText(/SL260003/)).toBeNull();
    const slips = screen.getByRole("region", { name: "Payslips" });
    const lines = await within(slips).findAllByRole("link");
    expect(lines.map((link) => link.getAttribute("href"))).toEqual([
      "#/payroll/r10",
      "#/payroll/r9",
      "#/payroll/r8",
    ]);
    expect(lines[0]).toHaveTextContent("October 2026");
    expect(lines[0]).toHaveTextContent("Not paid yet");
    expect(lines[0]).toHaveTextContent("$290.32");
    expect(lines[1]).toHaveTextContent("Paid 05/10/2026");
    // Only the three newest approved payrolls are read; the list being made is not.
    expect(api.payroll).toHaveBeenCalledTimes(3);
  });

  it("TEST-FE-2666 Job and pay lists every contract, newest first, with its start, reason and who added it", async () => {
    window.history.replaceState(null, "", "#/employees/emp-1?tab=job");
    const contract = (
      id: string,
      type: "UDC" | "FDC",
      starts: string,
      ends: string | null,
      reason: string,
    ) => ({
      contract_id: id,
      contract_type: type,
      starts_on: starts,
      ends_on: ends,
      probation_ends_on: null,
      at: "2026-11-04T10:00:00+07:00",
      reason,
      by: "Owner",
    });
    const newest = contract("c2", "UDC", "2027-08-22", null, "Kept on");
    renderPage(
      fakeApi({
        employee: vi.fn(() =>
          Promise.resolve({
            ...DETAIL,
            contract: newest,
            contracts: [
              contract(
                "c1",
                "FDC",
                "2026-08-22",
                "2027-08-21",
                "First contract",
              ),
              newest,
            ],
          }),
        ),
      }),
      null,
    );
    const card = await screen.findByRole("region", { name: "Contracts" });
    const items = within(card).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("No end date (UDC)");
    expect(items[0]).toHaveTextContent("From 22/08/2027 · Kept on");
    expect(items[1]).toHaveTextContent(
      "Fixed end date (FDC) · ends 21/08/2027",
    );
    expect(items[1]).toHaveTextContent("Owner");
    expect(
      within(card).getByRole("button", { name: "New contract" }),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "Pay details" })).toBeVisible();
  });

  it("TEST-FE-2667 the list and the employee page read in Khmer too", async () => {
    render(
      <EmployeesPage
        active
        api={fakeApi()}
        capabilities={null}
        language="km"
        propertyId={PROPERTY}
      />,
    );
    expect(await screen.findByText("បុគ្គលិកសកម្ម 1 នាក់")).toBeVisible();
    expect(
      screen.getByRole("searchbox", { name: "ស្វែងរកបុគ្គលិក" }),
    ).toBeVisible();
    cleanup();
    window.history.replaceState(null, "", "#/employees/emp-1");
    render(
      <EmployeesPage
        active
        api={fakeApi()}
        capabilities={null}
        language="km"
        propertyId={PROPERTY}
      />,
    );
    const head = await screen.findByRole("region", { name: "ចាន់ ដារ៉ា" });
    expect(within(head).getByText("Chan Dara")).toHaveAttribute("lang", "en");
    expect(
      within(head).getByRole("tab", { name: "ទិដ្ឋភាពទូទៅ" }),
    ).toBeVisible();
  });
});

describe("HR design PR 5: Payroll, Salary loans and Attendance (DL-361, owner 04/12/2026)", () => {
  const SENT: PayrollDetail = {
    ...RUN,
    state: "SENT_FOR_APPROVAL",
    events: [
      ...RUN.events,
      {
        event_type: "SENT_FOR_APPROVAL",
        reason: null,
        own_request_note: null,
        at: "2026-11-02T09:00:00+07:00",
        by: "Accountant",
      },
    ],
  };
  const SEPTEMBER: PayrollDetail = {
    ...RUN,
    run_id: "run-0",
    run_number: "PAY260000",
    salary_month: "2026-09-01",
    pay_date: "2026-10-05",
    state: "APPROVED",
  };
  function payrollApi(
    current: PayrollDetail | null,
    more: Partial<PayrollList> = {},
  ) {
    return fakeApi({
      payrolls: vi.fn(() =>
        Promise.resolve({
          ...PAYROLLS,
          ...more,
          runs: current === null ? [] : [current, SEPTEMBER],
        }),
      ),
      payroll: vi.fn(() => Promise.resolve(current ?? RUN)),
    });
  }
  function renderPayroll(api: HrApi, language: "en" | "km" = "en") {
    return render(
      <PayrollPage
        active
        api={api}
        language={language}
        propertyId={PROPERTY}
      />,
    );
  }
  const line = (
    id: string,
    name: string,
    more: Partial<StandingLine>,
  ): StandingLine => {
    const [first] = DAY.people;
    if (first === undefined) throw new Error("The sample has a line");
    return {
      ...first,
      employee_id: id,
      name_en: name,
      entry_id: null,
      status: null,
      check_in_at: null,
      check_out_at: null,
      source: null,
      late_minutes: null,
      scans: [],
      ...standing("NOT_IN"),
      ...more,
    };
  };
  // Today, 07:00 in Phnom Penh: the Morning shift (06:30) has started, the Afternoon one has not.
  const TODAY: StandingDay = {
    ...DAY,
    day: "2026-11-05",
    absent_today: 1,
    shifts: [
      ...CHOICES.shifts,
      {
        code: "AFTERNOON",
        starts_at: "14:00",
        ends_at: "22:00",
        name_en: "Afternoon",
        name_km: "វេនរសៀល",
      },
    ],
    people: [
      line("emp-1", "Chan Dara", {
        status: "WORKED",
        check_in_at: "2026-11-05T06:50:00+07:00",
        late_minutes: 20,
        ...standing("LATE"),
      }),
      line("emp-2", "Sok Vanna", {
        status: "WORKED",
        check_in_at: "2026-11-05T06:20:00+07:00",
        late_minutes: 0,
        ...standing("IN"),
      }),
      line("emp-3", "Keo Sophea", {}),
      line("emp-4", "Lim Sreypov", {
        planned_shift: "AFTERNOON",
        shift_code: null,
        ...standing("LATER"),
      }),
      line("emp-5", "Mao Sokha", {
        status: "LEAVE_SICK",
        ...standing("LEAVE"),
      }),
      line("emp-6", "Nget Sreyleak", {
        status: "DAY_OFF",
        day_off: true,
        ...standing("DAY_OFF"),
      }),
    ],
  };
  /** The browser's own clock on 05/11/2026, as HH:MM in Phnom Penh. */
  function browserClock(time: string) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`2026-11-05T${time}:00+07:00`));
    onTestFinished(() => {
      vi.useRealTimers();
    });
  }
  function atSeven() {
    browserClock("07:00");
  }
  function counts(strip: HTMLElement): Record<string, string> {
    return Object.fromEntries(
      [...strip.querySelectorAll("div")].map((tile) => [
        tile.querySelector("dt")?.textContent ?? "",
        tile.querySelector("dd")?.textContent ?? "",
      ]),
    );
  }

  it("TEST-FE-2740 the rule is one short line; More shows the full rule words, unchanged, and Less hides them", async () => {
    renderPayroll(payrollApi(SENT));
    const more = await screen.findByRole("button", { name: "More" });
    expect(
      screen.getByText(
        /^Rule: salaries are paid on day 5 of the next month\. Salary tax and NSSF are off for now\./,
      ),
    ).toBeVisible();
    const full = screen.getByText(/^Business rule: salaries are paid on day 5/);
    expect(full).not.toBeVisible();
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(full).toBeVisible();
    expect(
      screen.getByText(/^Salary tax and NSSF deductions are turned off/),
    ).toBeVisible();
    const less = screen.getByRole("button", { name: "Less" });
    expect(less).toHaveAttribute("aria-expanded", "true");
    expect(less.getAttribute("aria-controls")).toBe(
      full.parentElement?.getAttribute("id"),
    );
    fireEvent.click(less);
    expect(full).not.toBeVisible();
    cleanup();
    render(
      <LoansPage active api={fakeApi()} language="en" propertyId={PROPERTY} />,
    );
    expect(
      await screen.findByText(
        /^Rule: a loan is up to 50% of one month's salary, at most 1 open per person\. The Owner approves\./,
      ),
    ).toBeVisible();
    const loanRule = screen.getByText(
      /^Business rule: a loan can be up to 50%/,
    );
    expect(loanRule).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(loanRule).toBeVisible();
  });

  it("TEST-FE-2741 the payroll that pays next is a card on top with its four steps, pay day and totals; the others are under Earlier months", async () => {
    renderPayroll(payrollApi(SENT));
    const card = await screen.findByRole("region", { name: "October 2026" });
    expect(
      within(card).getByText("PAY260001 · Pay on 05/11/2026"),
    ).toBeVisible();
    const steps = await within(card).findByRole("list", {
      name: "Payroll steps, October 2026",
    });
    const items = within(steps).getAllByRole("listitem");
    expect(items.map((item) => item.className)).toEqual([
      "done",
      "done",
      "now",
      "later",
    ]);
    expect(items[0]).toHaveTextContent("List made01/11 ✓");
    expect(items[1]).toHaveTextContent("Sent for approval02/11 ✓");
    expect(items[2]).toHaveTextContent("ApprovedWaits for you");
    expect(items[2]).toHaveAttribute("aria-current", "step");
    expect(items[3]).toHaveTextContent("Paid0 of 1 paid");
    const totals = card.querySelector("dl.hr-p-totals");
    if (!(totals instanceof HTMLElement)) throw new Error("no totals");
    expect(within(totals).getByText("People").nextSibling).toHaveTextContent(
      "1",
    );
    expect(within(totals).getByText("Earnings").nextSibling).toHaveTextContent(
      "$300.00",
    );
    expect(
      within(totals).getByText("Deductions").nextSibling,
    ).toHaveTextContent("$9.68");
    expect(within(totals).getByText("Net pay").nextSibling).toHaveTextContent(
      "$290.32",
    );
    expect(
      within(card).getByRole("link", {
        name: "See the 1 person and their lines",
      }),
    ).toHaveAttribute("href", "#/payroll/run-1");
    const earlier = screen.getByRole("region", { name: "Earlier months" });
    const rows = within(earlier).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("September 2026");
    expect(rows[0]).toHaveTextContent("PAY260000");
    expect(rows[0]).toHaveTextContent("Pay on 05/10/2026");
    expect(within(earlier).queryByText("October 2026")).toBeNull();
  });

  it("TEST-FE-2742 the card has the step this person may take now: Send for approval for who prepares, Send back and Approve for who approves", async () => {
    const made = payrollApi(RUN);
    renderPayroll(made);
    const card = await screen.findByRole("region", { name: "October 2026" });
    const steps = await within(card).findByRole("list", {
      name: "Payroll steps, October 2026",
    });
    expect(within(steps).getAllByRole("listitem")[1]).toHaveTextContent(
      "Sent for approvalWaits for you",
    );
    expect(
      within(card).queryByRole("button", { name: "Approve payroll" }),
    ).toBeNull();
    fireEvent.click(
      within(card).getByRole("button", { name: "Send for approval" }),
    );
    await screen.findByText("Sent to the Owner.");
    expect(made.payrollStep).toHaveBeenCalledWith(PROPERTY, "run-1", {
      step: "SEND",
    });
    cleanup();
    renderPayroll(payrollApi(RUN, { can_prepare: false }));
    const other = await screen.findByRole("region", { name: "October 2026" });
    const waiting = await within(other).findByRole("list", {
      name: "Payroll steps, October 2026",
    });
    expect(within(waiting).getAllByRole("listitem")[1]).toHaveTextContent(
      "Sent for approvalWaiting",
    );
    expect(within(other).queryByRole("button")).toBeNull();
    cleanup();
    const sent = payrollApi(SENT);
    renderPayroll(sent);
    const owner = await screen.findByRole("region", { name: "October 2026" });
    expect(
      await within(owner).findByRole("button", { name: "Send back" }),
    ).toBeVisible();
    expect(
      within(owner).queryByRole("button", { name: "Send for approval" }),
    ).toBeNull();
    fireEvent.click(
      within(owner).getByRole("button", { name: "Approve payroll" }),
    );
    expect(
      await screen.findByRole("dialog", { name: /Approve payroll/ }),
    ).toBeVisible();
  });

  it("TEST-FE-2743 a month with no payroll yet says so, with Create payroll for who prepares it, and no Earlier months when there are none", async () => {
    renderPayroll(payrollApi(null));
    const card = await screen.findByRole("region", { name: "October 2026" });
    expect(
      within(card).getByText("Payroll for October 2026 is not made yet."),
    ).toBeVisible();
    expect(
      within(card).getByRole("button", {
        name: "Create payroll for October 2026",
      }),
    ).toBeVisible();
    expect(screen.queryByRole("region", { name: "Earlier months" })).toBeNull();
    cleanup();
    renderPayroll(payrollApi(null, { can_prepare: false }));
    const other = await screen.findByRole("region", { name: "October 2026" });
    expect(
      within(other).getByText("Someone who prepares payroll makes it."),
    ).toBeVisible();
    expect(within(other).queryByRole("button")).toBeNull();
  });

  it("TEST-FE-2744 each salary loan has the initials beside the name, and what is still owed on a paid-out loan stands out", async () => {
    const [first] = LOANS.loans;
    if (first === undefined) throw new Error("The sample has a loan");
    render(
      <LoansPage
        active
        api={fakeApi({
          loans: vi.fn(() =>
            Promise.resolve({
              ...LOANS,
              loans: [
                first,
                {
                  ...first,
                  loan_id: "loan-2",
                  loan_number: "SL260002",
                  employee_id: "emp-2",
                  name_en: "Sok Vanna",
                  state: "PAID_OUT" as const,
                  repaid_usd_cents: 6_000,
                  owed_usd_cents: 4_000,
                },
              ],
            }),
          ),
        })}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const owed = await screen.findByText("$40.00");
    expect(owed.tagName).toBe("B");
    expect(owed).toHaveClass("hr-owed");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    const [waiting, paidOut] = rows;
    if (waiting === undefined || paidOut === undefined)
      throw new Error("two rows");
    expect(within(waiting).getByText("CD")).toHaveClass("hr-av");
    expect(within(waiting).getByText("CD")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(waiting).getByText("—")).toBeVisible();
    expect(within(paidOut).getByText("SV")).toHaveClass("hr-av");
    expect(
      within(paidOut).getByText("Sok Vanna").closest(".hr-who"),
    ).not.toBeNull();
  });

  it("TEST-FE-2745 the daily sheet for today counts who is planned, checked in, late, absent today and on leave; another day has no count", async () => {
    atSeven();
    const api = fakeApi({ day: vi.fn(() => Promise.resolve(TODAY)) });
    render(
      <AttendancePage active api={api} language="en" propertyId={PROPERTY} />,
    );
    const strip = await screen.findByLabelText("Today's count");
    // Day off is not planned; Lim's afternoon shift has not started, so Lim is planned, not late.
    expect(counts(strip)).toEqual({
      "Planned to work": "4",
      "Checked in": "2",
      Late: "1",
      "Absent today": "1",
      "On leave": "1",
    });
    cleanup();
    render(
      <AttendancePage
        active
        api={fakeApi({ day: vi.fn(() => Promise.resolve(DAY)) })}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    await screen.findByText("Late 20 min");
    expect(screen.queryByLabelText("Today's count")).toBeNull();
  });

  it("TEST-FE-2746 on a phone the shift is one drop-down list; it narrows the sheet and the count, in step with the shift buttons", async () => {
    atSeven();
    render(
      <AttendancePage
        active
        api={fakeApi({ day: vi.fn(() => Promise.resolve(TODAY)) })}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const pick = await screen.findByRole("combobox", { name: "Shift" });
    expect(pick.closest("label")).toHaveClass("hr-shift-pick");
    expect(
      within(pick)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([
      "All shifts",
      "Morning shift",
      "Afternoon shift",
      "Night shift",
      "Office hours (7:00–11:00, 13:00–17:00)",
    ]);
    fireEvent.change(pick, { target: { value: "AFTERNOON" } });
    const buttons = screen.getByRole("group", { name: "Shift" });
    expect(buttons).toHaveClass("hr-shift-seg");
    expect(
      within(buttons).getByRole("button", { name: "Afternoon shift" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Lim Sreypov")).toBeVisible();
    expect(screen.queryByText("Keo Sophea")).toBeNull();
    // One shift counts only its own people: the server's 1 is in the Morning shift.
    expect(counts(screen.getByLabelText("Today's count"))).toEqual({
      "Planned to work": "1",
      "Checked in": "0",
      Late: "0",
      "Absent today": "0",
      "On leave": "0",
    });
    fireEvent.click(
      within(buttons).getByRole("button", { name: "All shifts" }),
    );
    expect(pick).toHaveValue("ALL");
  });

  it("TEST-FE-2747 the side menu's plain address always opens the daily sheet, not the view used last (browser test 25/11, finding 8)", async () => {
    window.history.replaceState(null, "", "#/attendance?show=week");
    render(
      <AttendancePage
        active
        api={fakeApi()}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    const views = screen.getByRole("navigation", { name: "Attendance" });
    await waitFor(() => {
      expect(
        within(views).getByRole("link", { name: "Weekly plan" }),
      ).toHaveAttribute("aria-current", "page");
    });
    window.history.replaceState(null, "", "#/attendance");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => {
      expect(
        within(views).getByRole("link", { name: "Daily sheet" }),
      ).toHaveAttribute("aria-current", "page");
    });
    expect(await screen.findByText("Late 20 min")).toBeVisible();
  });

  it("TEST-FE-2748 the payroll card, the short rule line and today's count read in Khmer too", async () => {
    renderPayroll(payrollApi(null), "km");
    expect(
      await screen.findByText(/^ច្បាប់៖ ប្រាក់ខែបើកនៅថ្ងៃទី 5 នៃខែបន្ទាប់។/),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "មើលបន្ថែម" })).toBeVisible();
    expect(
      screen.getByText(/^បញ្ជីប្រាក់ខែ .* មិនទាន់បានធ្វើទេ។$/),
    ).toBeVisible();
    cleanup();
    atSeven();
    render(
      <AttendancePage
        active
        api={fakeApi({ day: vi.fn(() => Promise.resolve(TODAY)) })}
        language="km"
        propertyId={PROPERTY}
      />,
    );
    const strip = await screen.findByLabelText("ចំនួនថ្ងៃនេះ");
    expect(counts(strip)).toEqual({
      គ្រោងធ្វើការ: "4",
      បានចូល: "2",
      យឺត: "1",
      អវត្តមានថ្ងៃនេះ: "1",
      ឈប់សម្រាក: "1",
    });
    expect(screen.getByRole("combobox", { name: "វេន" })).toBeVisible();
  });

  it("TEST-FE-2814 (DL-388 answer b) Attendance and HR overview show one number of who is absent today, the server's own, whatever the browser's clock says, and HR overview names those people", async () => {
    // The server answered at 10:00: the Morning shift has started, the Afternoon one (14:00) has
    // not. The browser's clock is ten hours ahead, so a count made in the browser differs.
    browserClock("20:00");
    const people = [
      line("emp-1", "Keo Sophea", {}),
      line("emp-2", "Lim Sreypov", {
        planned_shift: "AFTERNOON",
        shift_code: null,
        ...standing("LATER"),
      }),
      line("emp-3", "Heng Rithy", {
        status: "ABSENT",
        source: "MANUAL",
        ...standing("ABSENT"),
      }),
      // No planned shift and no clock-in: not counted.
      line("emp-4", "Chea Vibol", {
        planned_shift: null,
        shift_code: null,
        ...standing("LATER"),
      }),
      line("emp-5", "Mao Sokha", {
        status: "LEAVE_SICK",
        ...standing("LEAVE"),
      }),
      line("emp-6", "Nget Sreyleak", {
        status: "DAY_OFF",
        day_off: true,
        ...standing("DAY_OFF"),
      }),
    ];
    const absent = 2;
    const day: StandingDay = { ...TODAY, absent_today: absent, people };
    const overview: StandingOverview = {
      ...OVERVIEW,
      today: day.today,
      absent_today: absent,
      today_sheet: people.map((person) => ({
        employee_id: person.employee_id,
        employee_code: person.employee_code,
        name_en: person.name_en,
        name_km: person.name_km,
        job_en: person.job_en,
        job_km: person.job_km,
        shift_code: person.planned_shift,
        starts_at:
          day.shifts.find((shift) => shift.code === person.planned_shift)
            ?.starts_at ?? null,
        late_minutes: person.late_minutes,
        state: person.state,
        absent: person.absent,
      })),
    };
    const api = fakeApi({
      day: vi.fn(() => Promise.resolve(day)),
      overview: vi.fn(() => Promise.resolve(overview)),
    });
    // The tile by its name, or by the name it had before DL-388, so a failure says what is shown.
    const shown = (box: HTMLElement) => {
      const tiles = counts(box);
      const name = ["Absent today", "Not in yet"].find((one) => one in tiles);
      return name === undefined
        ? "no such number"
        : `"${name}" ${tiles[name] ?? ""}`;
    };

    render(
      <AttendancePage active api={api} language="en" propertyId={PROPERTY} />,
    );
    const attendance = shown(await screen.findByLabelText("Today's count"));
    cleanup();
    render(
      <HrOverviewPage active api={api} language="en" propertyId={PROPERTY} />,
    );
    const card = await screen.findByRole("region", { name: /^Today/ });
    const hrOverview = shown(card);
    const named = within(card)
      .queryAllByRole("listitem")
      .map((item) => item.querySelector("b")?.textContent);

    expect
      .soft(
        { attendance, hrOverview },
        `Absent today: the server says ${String(absent)}; Attendance shows ${attendance}, HR overview shows ${hrOverview}`,
      )
      .toEqual({
        attendance: `"Absent today" ${String(absent)}`,
        hrOverview: `"Absent today" ${String(absent)}`,
      });
    expect
      .soft(
        named,
        `Absent today: the server marks Keo Sophea and Heng Rithy absent; HR overview names ${named.join(", ")}`,
      )
      .toEqual(["Keo Sophea", "Heng Rithy"]);
  });
});

describe("The message about an amount is at its box (UX-46, T67d)", () => {
  const MESSAGE = "Enter an amount, for example 120.00.";

  /** The page with the two rules that App draws once for every form. */
  function AsInApp({ children }: { children: ReactNode }) {
    useFocusAfterRefusedForm();
    return (
      <>
        {children}
        <ErrorSummaries language="en" />
      </>
    );
  }

  const tick = () =>
    act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });

  const type = (label: string | RegExp, value: string) => {
    fireEvent.change(within(dialog()).getByLabelText(label), {
      target: { value },
    });
  };

  /** Presses a button of the open form as a person does: the cursor is on it first. */
  const press = async (name: string) => {
    const button = within(dialog()).getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
    await tick();
  };

  /** Where the cursor is, in words for a failure. */
  const cursor = () => {
    const at = document.activeElement;
    if (at instanceof HTMLButtonElement)
      return `the button "${at.textContent}"`;
    return at === null || at.id === ""
      ? "no box"
      : `the box with the id ${at.id}`;
  };

  /** The mark of one box and the message it points to in its own field, and that the form has no
   * such message at its foot. */
  const look = (
    form: string,
    name: string,
    label: string | RegExp,
    moment: string,
    wrong: boolean,
  ) => {
    const input = within(dialog()).getByLabelText(label);
    const marked = input.getAttribute("aria-invalid") === "true";
    expect
      .soft(
        marked,
        `${form}: the ${name} box is ${marked ? "" : "not "}marked aria-invalid ${moment}`,
      )
      .toBe(wrong);
    const said = (input.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .map((id) => document.getElementById(id))
      .filter(
        (one) =>
          one?.classList.contains("ui-error") === true &&
          input.closest(".ui-field")?.contains(one) === true,
      )
      .map((one) => one?.textContent)
      .join(" ");
    expect
      .soft(
        said,
        `${form}: the message that the ${name} box points to in its own field is "${said}" ${moment}`,
      )
      .toBe(wrong ? MESSAGE : "");
    const foot = within(dialog())
      .queryAllByRole("alert")
      .filter((one) => one.textContent === MESSAGE).length;
    expect
      .soft(
        foot,
        `${form}: "${MESSAGE}" is at the foot of the form, not at the ${name} box, ${moment}`,
      )
      .toBe(0);
  };

  const cursorOn = (
    form: string,
    name: string,
    label: string | RegExp,
    moment: string,
  ) => {
    expect
      .soft(
        document.activeElement === within(dialog()).getByLabelText(label),
        `${form}: the cursor is on ${cursor()}, not on the ${name} box, ${moment}`,
      )
      .toBe(true);
  };

  const show = (page: ReactNode) => {
    cleanup();
    render(<AsInApp>{page}</AsInApp>);
  };
  const openAddEmployee = async (api: HrApi) => {
    window.history.replaceState(null, "", "#/employees");
    show(
      <EmployeesPage
        active
        api={api}
        capabilities={null}
        language="en"
        propertyId={PROPERTY}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Add employee" }),
    );
  };
  const openNewLoan = async (api: HrApi) => {
    window.history.replaceState(null, "", "#/loans");
    show(<LoansPage active api={api} language="en" propertyId={PROPERTY} />);
    await screen.findByText("Pending approval");
    await waitFor(() => {
      expect(api.employees).toHaveBeenCalled();
    });
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "New salary loan" }));
    type(/^Reason/, "Made-up reason");
  };
  const MONTHLY_PLAN = "Monthly installment (set by the Owner)";
  const MONTHLY_BOX = /^Monthly installment ?Required/;

  it("TEST-FE-2920 (UX-46) an unclear amount in the HR forms is marked at its own box with its message under it and the cursor on the first wrong box, and the mark goes as soon as the amount is right", async () => {
    interface AmountForm {
      form: string;
      name: string;
      label: string | RegExp;
      button: string;
      /** Opens the form with every other box right. */
      open: (api: HrApi) => Promise<void>;
      /** The cents of this box in every request that was sent. */
      sent: (api: HrApi) => unknown[];
    }
    const forms: readonly AmountForm[] = [
      {
        form: "Add employee",
        name: "Salary",
        label: "Salary",
        button: "Add employee",
        open: async (api) => {
          await openAddEmployee(api);
          type(/^Name in English/, "Keo Sophea");
          type(/^Name in Khmer/, "កែវ សុភា");
          fillId(dialog());
        },
        sent: (api) =>
          vi
            .mocked(api.addEmployee)
            .mock.calls.map(
              ([, body]) =>
                (body.pay as { monthly_salary_usd_cents: number } | undefined)
                  ?.monthly_salary_usd_cents,
            ),
      },
      {
        form: "Change salary",
        name: "Salary",
        label: "Salary",
        button: "Save",
        open: async (api) => {
          window.history.replaceState(null, "", "#/employees/emp-1?tab=job");
          show(
            <EmployeesPage
              active
              api={api}
              capabilities={null}
              language="en"
              propertyId={PROPERTY}
            />,
          );
          fireEvent.click(
            await screen.findByRole("button", { name: "Change salary" }),
          );
          type(/^Reason/, "Made-up reason");
        },
        sent: (api) =>
          vi
            .mocked(api.employeeStep)
            .mock.calls.map(([, , body]) => body.monthly_salary_usd_cents),
      },
      {
        form: "New salary loan",
        name: "Amount",
        label: /^Amount/,
        button: "Send for approval",
        open: openNewLoan,
        sent: (api) =>
          vi
            .mocked(api.addLoan)
            .mock.calls.map(([, body]) => body.amount_usd_cents),
      },
      {
        form: "New salary loan",
        name: "Monthly installment",
        label: MONTHLY_BOX,
        button: "Send for approval",
        open: async (api) => {
          await openNewLoan(api);
          type(/^Amount/, "120");
          fireEvent.click(within(dialog()).getByLabelText(MONTHLY_PLAN));
        },
        sent: (api) =>
          vi
            .mocked(api.addLoan)
            .mock.calls.map(([, body]) => body.monthly_repayment_usd_cents),
      },
      {
        form: "Payroll, Add item",
        name: "Amount",
        label: /^Amount/,
        button: "Add item",
        open: async (api) => {
          window.history.replaceState(null, "", "#/payroll/run-1");
          show(
            <PayrollPage
              active
              api={api}
              language="en"
              propertyId={PROPERTY}
            />,
          );
          fireEvent.click(
            await screen.findByRole("button", { name: "Add item" }),
          );
          type(/^Reason/, "Made-up reason");
        },
        sent: (api) =>
          vi
            .mocked(api.payrollStep)
            .mock.calls.map(([, , body]) => body.amount_usd_cents),
      },
    ];

    for (const { form, name, label, button, open, sent } of forms) {
      const api = fakeApi();
      await open(api);
      type(label, "12,5");
      look(form, name, label, 'with "12,5" typed, before the press', false);

      await press(button);
      look(form, name, label, 'after "12,5"', true);
      cursorOn(form, name, label, 'after "12,5"');
      expect
        .soft(sent(api), `${form}: "12,5" in the ${name} box was sent`)
        .toEqual([]);

      type(label, "1.250");
      look(form, name, label, 'after "12,5" was changed to "1.250"', true);
      type(label, "12,50");
      look(
        form,
        name,
        label,
        'after it was changed to "12,50", without a press',
        false,
      );
      type(label, "12,5");
      look(form, name, label, 'with "12,5" typed again, before a press', false);

      type(label, "12,50");
      await press(button);
      await waitFor(() => {
        expect(
          sent(api),
          `${form}: the cents sent for "12,50" in the ${name} box`,
        ).toEqual([1_250]);
      });
    }

    // Add employee: Salary is marked in the same press as the other wrong boxes, and has its line
    // in the summary at the top. The cursor is on the first wrong box.
    const all = 'after "12,5" with the other boxes empty';
    const add = fakeApi();
    await openAddEmployee(add);
    type("Salary", "12,5");
    await press("Add employee");
    look("Add employee", "Salary", "Salary", all, true);
    cursorOn("Add employee", "Name in English", /^Name in English/, all);
    expect
      .soft(
        within(dialog()).queryByRole("button", { name: `Salary: ${MESSAGE}` }),
        `Add employee: the summary at the top has no line for Salary ${all}`,
      )
      .not.toBeNull();
    // An empty Salary is allowed, so it is right.
    type("Salary", "");
    look("Add employee", "Salary", "Salary", "after it was emptied", false);
    // Its line in the summary goes with its mark, without a new press (T89).
    await tick();
    expect
      .soft(
        within(dialog()).queryByRole("button", { name: `Salary: ${MESSAGE}` }),
        `Add employee: the summary at the top still has the line "Salary: ${MESSAGE}" after Salary was emptied`,
      )
      .toBeNull();
    expect(add.addEmployee).not.toHaveBeenCalled();

    // New salary loan: both amounts are marked in one press.
    const both = 'after "12,5" and "1.250" in one press';
    const loan = fakeApi();
    await openNewLoan(loan);
    type(/^Amount/, "12,5");
    fireEvent.click(within(dialog()).getByLabelText(MONTHLY_PLAN));
    type(MONTHLY_BOX, "1.250");
    await press("Send for approval");
    const loanLook = (name: string, moment: string, wrong: boolean) => {
      look(
        "New salary loan",
        name,
        name === "Amount" ? /^Amount/ : MONTHLY_BOX,
        moment,
        wrong,
      );
    };
    loanLook("Amount", both, true);
    loanLook("Monthly installment", both, true);
    cursorOn("New salary loan", "Amount", /^Amount/, both);
    type(/^Amount/, "120");
    const first = "after only the Amount was put right";
    loanLook("Amount", first, false);
    loanLook("Monthly installment", first, true);
    // Another repayment plan and back: the box is new, and only a press sets a mark.
    fireEvent.click(
      within(dialog()).getByLabelText("In full from the next salary"),
    );
    fireEvent.click(within(dialog()).getByLabelText(MONTHLY_PLAN));
    loanLook(
      "Monthly installment",
      "after the repayment plan was changed and changed back",
      false,
    );
    expect(loan.addLoan).not.toHaveBeenCalled();
  });

  /** Add employee with every box right; Salary is empty, which is allowed. */
  const openFilledEmployee = async (api: HrApi) => {
    await openAddEmployee(api);
    type(/^Name in English/, "Keo Sophea");
    type(/^Name in Khmer/, "កែវ សុភា");
    fillId(dialog());
  };

  /** The label of a box. One repayment plan starts with the name of the Monthly installment box. */
  const labelOf = (name: string) =>
    name === "Monthly installment" ? MONTHLY_BOX : new RegExp(`^${name}`);

  /** A box by its label, or a group of option buttons by its legend. */
  const boxOf = (name: string): HTMLElement => {
    if (name !== "Sex" && name !== "Contract type")
      return within(dialog()).getByLabelText(labelOf(name));
    const group = within(dialog())
      .getByText(name, { selector: "legend" })
      .closest("fieldset");
    if (group === null) throw new Error(`${name} is a group with a legend`);
    return group;
  };

  const summaryLines = () =>
    [...dialog().querySelectorAll(".ui-errsum-line")].map(
      (line) => line.textContent,
    );

  /** One box is marked with this message at the box and one line in the summary at the top, or
   * (null) has no mark, no message and no line. A short form has no summary. */
  const expectBox = (
    form: string,
    name: string,
    message: string | null,
    moment: string,
    summary = true,
  ) => {
    const box = boxOf(name);
    const found: string[] = [];
    const marked = box.getAttribute("aria-invalid") === "true";
    if (marked !== (message !== null))
      found.push(`the ${name} box is ${marked ? "" : "not "}marked`);
    const said = (box.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .map((id) => document.getElementById(id))
      .filter((one) => one?.classList.contains("ui-error") === true)
      .map((one) => one?.textContent)
      .join(" ");
    if (said !== (message ?? ""))
      found.push(`the message at the ${name} box is "${said}"`);
    const lines = summaryLines().filter(
      (line) => line === name || line.startsWith(`${name}: `),
    );
    const right = message === null ? "" : `${name}: ${message}`;
    if (summary && lines.join(" | ") !== right)
      found.push(
        `the summary line of the ${name} box is "${lines.join(" | ")}"`,
      );
    expect.soft(found, `${form}: ${found.join(", ")}, ${moment}`).toEqual([]);
  };

  it("TEST-FE-2936 (UX-46, T90) a date that is not a real day is marked at its own box together with the other wrong boxes, and is not sent: Add employee and Add contract", async () => {
    // An error in the form's own check comes to the window; the failure then names it.
    const stops: string[] = [];
    const onError = (event: ErrorEvent) => {
      event.preventDefault();
      stops.push(String(event.error));
    };
    window.addEventListener("error", onError);
    onTestFinished(() => {
      window.removeEventListener("error", onError);
    });
    const stopped = () =>
      stops.length === 0
        ? ""
        : `; the check stopped with "${stops.join(", ")}"`;
    /** Sent, or on its way: the button is off while the form saves. */
    const sending = (calls: number) =>
      calls > 0 ||
      dialog().querySelector('button[type="submit"]:disabled') !== null;

    const starts = [
      { typed: "15/13/2026", left: false },
      // The date box marks itself when the cursor leaves it; the form still checks every box.
      { typed: "15/13/2026", left: true },
      { typed: "15/0", left: false },
      { typed: "29/02/2027", left: false },
      { typed: "", left: false },
    ];
    for (const { typed, left } of starts) {
      const api = fakeApi();
      await openFilledEmployee(api);
      type(/^Name in English/, "");
      type(/^Probation ends/, "10/03/2027");
      type(/^Start date/, typed);
      if (left) fireEvent.blur(boxOf("Start date"));
      stops.length = 0;
      await press("Add employee");
      const moment = `after "${typed}" as Start date${left ? " (the cursor left the box)" : ""} with a probation date${stopped()}`;
      expectBox("Add employee", "Start date", "Choose the start date.", moment);
      expectBox(
        "Add employee",
        "Name in English",
        "Enter the name in English.",
        moment,
      );
      expectBox("Add employee", "Probation ends", null, moment);
      expect
        .soft(
          sending(vi.mocked(api.addEmployee).mock.calls.length),
          `Add employee: "${typed}" in the Start date box was sent`,
        )
        .toBe(false);
      // Put right, the same form is sent.
      type(/^Name in English/, "Keo Sophea");
      type(/^Start date/, "10/01/2027");
      await press("Add employee");
      await waitFor(() => {
        expect(
          vi
            .mocked(api.addEmployee)
            .mock.calls.map(([, body]) => body.start_date),
          `Add employee: the start date sent after "${typed}" was put right`,
        ).toEqual(["2027-01-10"]);
      });
    }

    // One date of Add employee is not a real day, and every other box is right.
    const days = [
      ["Start date", "15/13/2026", "Choose the start date."],
      ["Date of birth", "31/02/1995", "Choose the date of birth."],
      ["Contract end date", "31/02/2027", "Choose the contract end date."],
      ["Probation ends", "31/02/2027", "Choose a date."],
    ] as const;
    for (const [name, typed, message] of days) {
      // The server does not answer, so a form that was sent stays open for the check.
      const api = fakeApi({
        addEmployee: vi.fn(() => new Promise<EmployeeDetail>(() => undefined)),
      });
      await openFilledEmployee(api);
      if (name === "Contract end date")
        fireEvent.click(
          within(dialog()).getByLabelText("Fixed end date (FDC)"),
        );
      type(new RegExp(`^${name}`), typed);
      stops.length = 0;
      await press("Add employee");
      const moment = `after "${typed}" in it, the only wrong box${stopped()}`;
      expectBox("Add employee", name, message, moment);
      if (name !== "Start date")
        expectBox(
          "Add employee",
          "Start date",
          null,
          `after "${typed}" in the ${name} box${stopped()}`,
        );
      expect
        .soft(
          sending(vi.mocked(api.addEmployee).mock.calls.length),
          `Add employee: "${typed}" in the ${name} box was sent`,
        )
        .toBe(false);
    }

    // Add contract on the employee page uses the same check.
    for (const typed of ["15/13/2026", "15/0", "29/02/2027", ""]) {
      const api = fakeApi();
      window.history.replaceState(null, "", "#/employees/emp-1");
      show(
        <EmployeesPage
          active
          api={api}
          capabilities={null}
          language="en"
          propertyId={PROPERTY}
        />,
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Add contract" }),
      );
      type(/^Probation ends/, "10/03/2027");
      type(/^Contract start date/, typed);
      stops.length = 0;
      await press("Add contract");
      const moment = `after "${typed}" as Contract start date with a probation date${stopped()}`;
      for (const [name, message] of [
        ["Contract start date", "Choose the start date."],
        ["Contract type", "Choose the contract type."],
        ["Probation ends", null],
      ] as const)
        expectBox("Add contract", name, message, moment, false);
      expect
        .soft(
          sending(vi.mocked(api.employeeStep).mock.calls.length),
          `Add contract: "${typed}" in the Contract start date box was sent`,
        )
        .toBe(false);
      fireEvent.click(within(dialog()).getByLabelText("No end date (UDC)"));
      type(/^Contract start date/, "10/01/2027");
      await press("Add contract");
      await waitFor(() => {
        expect(
          vi
            .mocked(api.employeeStep)
            .mock.calls.map(([, , body]) => body.effective_date),
          `Add contract: the start date sent after "${typed}" was put right`,
        ).toEqual(["2027-01-10"]);
      });
    }
  });

  it("TEST-FE-2938 (UX-46, T90) a press that the form refuses takes the server's older message away from the foot: Add employee, Change salary, New salary loan and Add item", async () => {
    const REFUSED = "Made-up refusal of the server.";
    const atFoot = (words: string) =>
      within(dialog())
        .queryAllByRole("alert")
        .map((one) => one.textContent)
        .filter((text) => text.includes(words));
    const gone = (form: string, words: string, press: string) => {
      const old = atFoot(words);
      expect
        .soft(
          old,
          `${form}: the old server message "${old.join(" | ")}" is still at the foot after a press that the form refused for ${press}`,
        )
        .toEqual([]);
    };
    const forms = [
      {
        form: "Add employee",
        name: "Salary",
        label: "Salary",
        button: "Add employee",
        open: openFilledEmployee,
        refuse: (api: HrApi, error: HrError) => {
          vi.mocked(api.addEmployee).mockRejectedValueOnce(error);
        },
        sent: (api: HrApi) => vi.mocked(api.addEmployee).mock.calls.length,
      },
      {
        form: "Change salary",
        name: "Salary",
        label: "Salary",
        button: "Save",
        open: async (api: HrApi) => {
          window.history.replaceState(null, "", "#/employees/emp-1?tab=job");
          show(
            <EmployeesPage
              active
              api={api}
              capabilities={null}
              language="en"
              propertyId={PROPERTY}
            />,
          );
          fireEvent.click(
            await screen.findByRole("button", { name: "Change salary" }),
          );
          type(/^Reason/, "Made-up reason");
        },
        refuse: (api: HrApi, error: HrError) => {
          vi.mocked(api.employeeStep).mockRejectedValueOnce(error);
        },
        sent: (api: HrApi) => vi.mocked(api.employeeStep).mock.calls.length,
      },
      {
        form: "New salary loan",
        name: "Amount",
        label: /^Amount/,
        button: "Send for approval",
        open: openNewLoan,
        refuse: (api: HrApi, error: HrError) => {
          vi.mocked(api.addLoan).mockRejectedValueOnce(error);
        },
        sent: (api: HrApi) => vi.mocked(api.addLoan).mock.calls.length,
      },
      {
        form: "Payroll, Add item",
        name: "Amount",
        label: /^Amount/,
        button: "Add item",
        open: async (api: HrApi) => {
          window.history.replaceState(null, "", "#/payroll/run-1");
          show(
            <PayrollPage
              active
              api={api}
              language="en"
              propertyId={PROPERTY}
            />,
          );
          fireEvent.click(
            await screen.findByRole("button", { name: "Add item" }),
          );
          type(/^Reason/, "Made-up reason");
        },
        refuse: (api: HrApi, error: HrError) => {
          vi.mocked(api.payrollStep).mockRejectedValueOnce(error);
        },
        sent: (api: HrApi) => vi.mocked(api.payrollStep).mock.calls.length,
      },
    ];
    for (const { form, name, label, button, open, refuse, sent } of forms) {
      const api = fakeApi();
      refuse(api, new HrError(422, REFUSED));
      await open(api);
      type(label, "120");
      await press(button);
      await waitFor(() => {
        expect(atFoot(REFUSED), `${form}: the server's message`).toHaveLength(
          1,
        );
      });
      type(label, "12,5");
      await press(button);
      const wrong = `"12,5" in the ${name} box`;
      look(form, name, label, `after ${wrong}, with an older message`, true);
      gone(form, REFUSED, wrong);
      expect.soft(sent(api), `${form}: ${wrong} was sent`).toBe(1);
      type(label, "120");
      await press(button);
      await waitFor(() => {
        expect(sent(api), `${form}: sent again once put right`).toBe(2);
      });
    }

    // "Hire again?" goes too, and a tick box that is ticked stays ticked.
    const HIRE = "Hire again?";
    const api = fakeApi();
    vi.mocked(api.addEmployee).mockRejectedValueOnce(
      new HrError(422, `This ID number belonged to a made-up leaver. ${HIRE}`),
    );
    await openFilledEmployee(api);
    await press("Add employee");
    fireEvent.click(await within(dialog()).findByLabelText(/^Rehire/));
    type(/^Name in English/, "");
    await press("Add employee");
    gone("Add employee", HIRE, "an empty Name in English box");
    expect
      .soft(
        within(dialog()).queryByRole("checkbox", {
          name: /^Rehire/,
          checked: true,
        }),
        "Add employee: the ticked Rehire box is not there and ticked after a press that the form refused",
      )
      .not.toBeNull();
    type(/^Name in English/, "Keo Sophea");
    await press("Add employee");
    await waitFor(() => {
      expect(
        vi
          .mocked(api.addEmployee)
          .mock.calls.map(([, body]) => body.hire_again),
        "Add employee: hire_again in the two requests",
      ).toEqual([undefined, true]);
    });
  });

  it("TEST-FE-2940 (UX-46, T90) in Add employee the mark, the message and the summary line of a box go as soon as the box is right, without a press, and only a press sets a mark", async () => {
    const FORM = "Add employee";
    const PHOTO = /^Photo of the ID card/;
    const choose = (name: string, bytes?: number) => {
      const file = new File(["sample ID"], name, { type: "image/jpeg" });
      if (bytes !== undefined)
        Object.defineProperty(file, "size", { value: bytes });
      fireEvent.change(within(dialog()).getByLabelText(PHOTO), {
        target: { files: [file] },
      });
    };
    const pick = (label: string) => {
      fireEvent.click(within(dialog()).getByLabelText(label));
    };
    interface Step {
      name: string;
      message: string;
      /** A value that is still wrong: in words, how to give it, and the message then. */
      still?: { words: string; give: () => void; message: string };
      right: () => void;
    }
    const text = (
      name: string,
      message: string,
      right: string,
      half?: string,
    ): Step => {
      const label = new RegExp(`^${name}`);
      return {
        name,
        message,
        ...(half === undefined
          ? {}
          : {
              still: {
                words: `"${half}"`,
                give: () => {
                  type(label, half);
                },
                message,
              },
            }),
        right: () => {
          type(label, right);
        },
      };
    };
    const steps: Step[] = [
      text("Name in English", "Enter the name in English.", "Keo Sophea", "  "),
      text("Name in Khmer", "Enter the name in Khmer.", "កែវ សុភា"),
      {
        name: "Sex",
        message: "Choose male or female.",
        right: () => {
          pick("Female");
        },
      },
      text("Date of birth", "Choose the date of birth.", "14/04/1995", "14/0"),
      text("Place of birth", "Enter the place of birth.", "Kandal"),
      text(
        "ID card or passport number",
        "Enter the ID card or passport number.",
        "010101010",
      ),
      {
        name: "Photo of the ID card or passport",
        message: "Add a photo of the ID card or passport.",
        still: {
          words: "a file over 15 MB",
          give: () => {
            choose("big.jpg", 15 * 1024 * 1024 + 1);
          },
          message: "The file is larger than 15 MB. Choose a smaller file.",
        },
        right: () => {
          choose("id.jpg");
        },
      },
      text("Home address", "Enter the home address.", "Sample street"),
      text(
        "Emergency contact name",
        "Enter the emergency contact name.",
        "Chan Sokha",
      ),
      text("Relation", "Choose how they are related.", "MOTHER"),
      text(
        "Emergency contact phone",
        "Enter the emergency contact phone, 6 to 30 letters.",
        "012888214",
        "01288",
      ),
      text("Start date", "Choose the start date.", "05/11/2026", "05/1"),
      {
        name: "Contract type",
        message: "Choose the contract type.",
        right: () => {
          pick("No end date (UDC)");
        },
      },
      text("Salary", MESSAGE, "285.50"),
    ];

    const api = fakeApi();
    await openAddEmployee(api);
    type(/^Start date/, "");
    type("Salary", "12,5");
    await press(FORM);
    for (const { name, message } of steps)
      expectBox(FORM, name, message, "after a press with every box wrong");

    for (const [at, { name, message, still, right }] of steps.entries()) {
      if (still !== undefined) {
        still.give();
        await tick();
        expectBox(
          FORM,
          name,
          still.message,
          `with ${still.words} in it after the press, where it was "${message}"`,
        );
      }
      right();
      await tick();
      expectBox(FORM, name, null, "after it was put right, without a press");
      const lines = summaryLines();
      const lost = steps
        .slice(at + 1)
        .map((other) => `${other.name}: ${other.message}`)
        .filter((line) => !lines.includes(line));
      expect
        .soft(
          lost,
          `${FORM}: the summary lost "${lost.join(" | ")}" when only the ${name} box was put right`,
        )
        .toEqual([]);
    }

    // Wrong again: only a press sets a mark.
    type(/^Name in English/, "");
    await tick();
    expectBox(
      FORM,
      "Name in English",
      null,
      "after it was put right and emptied again, before a press",
    );
    expect(api.addEmployee).not.toHaveBeenCalled();
    type(/^Name in English/, "Keo Sophea");
    await press(FORM);
    await waitFor(() => {
      expect(api.addEmployee).toHaveBeenCalledTimes(1);
    });

    // Probation is judged against Start date: its mark goes when Start date makes it right, and
    // stays while Start date is half typed.
    const BAD = "Probation ends within 3 months of the start.";
    const dates = fakeApi();
    await openFilledEmployee(dates);
    type(/^Probation ends/, "01/03/2027");
    await press(FORM);
    expectBox(
      FORM,
      "Probation ends",
      BAD,
      "more than 3 months after the start",
    );
    type(/^Start date/, "10/1");
    await tick();
    const half = 'with "10/1" typed as Start date, without a press';
    expectBox(FORM, "Probation ends", BAD, half);
    expectBox(FORM, "Start date", null, half);
    type(/^Start date/, "10/12/2026");
    await tick();
    expectBox(
      FORM,
      "Probation ends",
      null,
      "after a new Start date made it right, without a press",
    );
    expect(dates.addEmployee).not.toHaveBeenCalled();
  });

  // T91: what the server refuses in Add employee and Change salary is stopped in the form.
  const NO_DATE = "Choose a date.";
  const NO_REASON = "Enter a reason.";
  const TOO_HIGH = "Enter an amount up to $999,999.99.";
  const NO_ABA_NAME = "Enter the ABA account name.";
  const BAD_ABA_NUMBER = "Enter the ABA account number, 6 to 30 digits.";
  const SAVED_NUMBER = "000 123 456";

  interface MarkedForm {
    form: string;
    button: string;
    /** A long form lists its wrong boxes at the top. */
    summary: boolean;
    /** The boxes to look at, in the form's order. */
    boxes: readonly string[];
    /** What the server has for this form, when it is not the sample data. */
    data?: () => Partial<HrApi>;
    /** Opens the form with every box right. */
    open: (api: HrApi) => Promise<void>;
    /** Every request that was sent. */
    sent: (api: HrApi) => Record<string, unknown>[];
  }
  /** `open` also gives an ABA account. */
  interface PayForm extends MarkedForm {
    /** The salary and the account in a request. */
    pay: (body: Record<string, unknown>) => unknown;
  }
  const PAY_FORMS: { add: PayForm; change: PayForm } = {
    add: {
      form: "Add employee",
      button: "Add employee",
      summary: true,
      boxes: [
        "ID end date",
        "Salary",
        "ABA account name",
        "ABA account number",
      ],
      open: async (api) => {
        await openFilledEmployee(api);
        type("Salary", "300.00");
        type(/^Payment method/, "ABA");
        type(/^ABA account name/, "SAMPLE NAME");
        type(/^ABA account number/, SAVED_NUMBER);
      },
      sent: (api) =>
        vi.mocked(api.addEmployee).mock.calls.map(([, body]) => body),
      pay: (body) => body.pay,
    },
    // The person's salary and ABA account are saved already, the number with spaces.
    change: {
      form: "Change salary",
      button: "Save",
      summary: false,
      boxes: [
        "Salary",
        "ABA account name",
        "ABA account number",
        "From",
        "Reason",
      ],
      open: async (api) => {
        window.history.replaceState(null, "", "#/employees/emp-1?tab=job");
        show(
          <EmployeesPage
            active
            api={api}
            capabilities={null}
            language="en"
            propertyId={PROPERTY}
          />,
        );
        fireEvent.click(
          await screen.findByRole("button", { name: "Change salary" }),
        );
        type(/^Reason/, "Made-up reason");
      },
      sent: (api) =>
        vi.mocked(api.employeeStep).mock.calls.map(([, , body]) => body),
      pay: (body) => ({
        monthly_salary_usd_cents: body.monthly_salary_usd_cents,
        payment_method: body.payment_method,
        aba_account_name: body.aba_account_name,
        aba_account_number: body.aba_account_number,
      }),
    },
  };

  /** One box: a value that the server refuses, the message for it, and a value that is right. */
  interface Refused {
    name: string;
    typed: string;
    message: string;
    right: string;
  }

  /** The server does not answer, so a form that was sent stays open for the check. */
  const silentApi = (data: Partial<HrApi> = {}) =>
    fakeApi({
      addEmployee: vi.fn(() => new Promise<EmployeeDetail>(() => undefined)),
      employeeStep: vi.fn(() => new Promise<EmployeeDetail>(() => undefined)),
      addLoan: vi.fn(() => new Promise<void>(() => undefined)),
      payOutLoan: vi.fn(() => new Promise<void>(() => undefined)),
      payrollStep: vi.fn(() => new Promise<PayrollDetail>(() => undefined)),
      paySalary: vi.fn(() => new Promise<void>(() => undefined)),
      ...data,
    });

  /** Sent, or on its way: the button is off while the form saves. */
  const wasSent = (on: MarkedForm, api: HrApi) =>
    on.sent(api).length > 0 ||
    dialog().querySelector('button[type="submit"]:disabled') !== null;

  /** These boxes are marked, each with its message, and no other box of the form is. */
  const expectMarks = (
    on: MarkedForm,
    wrong: readonly Refused[],
    moment: string,
  ) => {
    for (const name of on.boxes) {
      const message = wrong.find((one) => one.name === name)?.message ?? null;
      // With Cash the form has no ABA boxes, and a loan paid back at once has no installment.
      if (
        message === null &&
        within(dialog()).queryByLabelText(labelOf(name)) === null
      )
        continue;
      expectBox(on.form, name, message, moment, on.summary);
    }
  };

  const expectEmptyFoot = (on: MarkedForm, moment: string) => {
    const foot = [...dialog().querySelectorAll('.ui-error[role="alert"]')].map(
      (one) => one.textContent,
    );
    expect
      .soft(foot, `${on.form}: the foot says "${foot.join(" | ")}", ${moment}`)
      .toEqual([]);
  };

  const give = (wrong: readonly Refused[], value: "typed" | "right") => {
    for (const one of wrong) type(labelOf(one.name), one[value]);
  };

  /** A press with these wrong values, in the form's order: nothing is sent, and each box is
   * marked. Put right, the marks go without a press, and the form is sent. Gives the request.
   * `when` is added to the words of a failure. */
  const expectRefused = async (
    on: MarkedForm,
    wrong: readonly Refused[],
    when = "",
  ): Promise<Record<string, unknown> | undefined> => {
    const api = silentApi(on.data?.());
    await on.open(api);
    give(wrong, "typed");
    await press(on.button);
    const values =
      wrong
        .map((one) => `"${one.typed}" in the ${one.name} box`)
        .join(" and ") + when;
    const moment = `after a press with ${values}`;
    const sent = wasSent(on, api);
    expect.soft(sent, `${on.form}: ${values} was sent`).toBe(false);
    expectMarks(on, wrong, moment);
    expectEmptyFoot(on, moment);
    // A form that was sent is busy: the rest cannot be measured.
    if (sent) return undefined;
    const first = wrong[0]?.name ?? "";
    cursorOn(on.form, first, labelOf(first), moment);
    give(wrong, "right");
    await tick();
    expectMarks(on, [], `${moment}, then put right without a press`);
    give(wrong, "typed");
    await tick();
    expectMarks(on, [], `${moment}, put right and wrong again before a press`);
    give(wrong, "right");
    await press(on.button);
    await waitFor(() => {
      expect(
        on.sent(api),
        `${on.form}: the requests once ${values} was put right`,
      ).toHaveLength(1);
    });
    return on.sent(api)[0];
  };

  it("TEST-FE-2942 (UX-46, T91) a missing reason and a date that is empty, half typed or not a real day are marked at their own box and not sent: Change salary, and the ID end date of Add employee", async () => {
    const { add, change } = PAY_FORMS;
    const reason = (typed: string): Refused => ({
      name: "Reason",
      typed,
      message: NO_REASON,
      right: "Made-up reason",
    });
    const from = (typed: string): Refused => ({
      name: "From",
      typed,
      message: NO_DATE,
      right: "10/11/2026",
    });
    for (const wrong of [
      [reason("")],
      [reason("   ")],
      [from("")],
      [from("31/02/2027")],
      [from("15/0")],
      [from(""), reason("")],
    ]) {
      const body = await expectRefused(change, wrong);
      if (body !== undefined)
        expect
          .soft(
            [body.effective_date, body.reason],
            "Change salary: the date and the reason that were sent",
          )
          .toEqual([
            wrong.some((one) => one.name === "From")
              ? "2026-11-10"
              : "2026-11-05",
            "Made-up reason",
          ]);
    }

    // The ID end date is optional: an empty one is right too, and is then not sent.
    for (const [typed, right, day] of [
      ["31/02/2027", "28/02/2027", "2027-02-28"],
      ["15/0", "", undefined],
    ] as const) {
      const body = await expectRefused(add, [
        { name: "ID end date", typed, message: NO_DATE, right },
      ]);
      if (body !== undefined)
        expect
          .soft(
            body.id_expires_on,
            `Add employee: the ID end date sent for "${right}"`,
          )
          .toBe(day);
    }

    // An older message of the server goes with the next press that the form refuses.
    const REFUSED = "Made-up refusal of the server.";
    const api = silentApi();
    vi.mocked(api.employeeStep).mockRejectedValueOnce(
      new HrError(422, REFUSED),
    );
    await change.open(api);
    await press(change.button);
    await within(dialog()).findByText(new RegExp(REFUSED));
    type(/^Reason/, "");
    await press(change.button);
    const moment =
      'after a press with "" in the Reason box, with an older message of the server';
    expectMarks(change, [reason("")], moment);
    expectEmptyFoot(change, moment);
    expect(change.sent(api)).toHaveLength(1);
  });

  it("TEST-FE-2944 (UX-46, T91) Add employee and Change salary refuse a salary over $999,999.99 and an ABA name or number that the server refuses, each at its own box, and send what the server takes", async () => {
    const { add, change } = PAY_FORMS;
    const salary = (typed: string, message = TOO_HIGH): Refused => ({
      name: "Salary",
      typed,
      message,
      right: "285.50",
    });
    const abaName = (typed: string): Refused => ({
      name: "ABA account name",
      typed,
      message: NO_ABA_NAME,
      right: "MADE-UP NAME",
    });
    const abaNumber = (typed: string): Refused => ({
      name: "ABA account number",
      typed,
      message: BAD_ABA_NUMBER,
      right: "000 999 111",
    });
    const pay = (cents: number, name: string, number: string) => ({
      monthly_salary_usd_cents: cents,
      payment_method: "ABA",
      aba_account_name: name,
      aba_account_number: number,
    });

    for (const on of [add, change]) {
      for (const wrong of [
        [salary("1,000,000.00")],
        // Eight digits: the amount is clear, only too high.
        [salary("10000000")],
        [abaName("")],
        [abaNumber("")],
        [abaNumber("12345")],
        [abaNumber("ABC 123456")],
        [abaNumber("1".repeat(31))],
        [salary("1000000"), abaName("  "), abaNumber("000-123-456")],
      ]) {
        const body = await expectRefused(on, wrong);
        const has = (name: string) => wrong.some((one) => one.name === name);
        if (body !== undefined)
          expect
            .soft(on.pay(body), `${on.form}: the pay that was sent`)
            .toEqual(
              pay(
                has("Salary") ? 28_550 : 30_000,
                has("ABA account name") ? "MADE-UP NAME" : "SAMPLE NAME",
                has("ABA account number") ? "000 999 111" : SAVED_NUMBER,
              ),
            );
      }

      // What the server takes is sent, with no mark.
      const cash = (cents: number) => ({
        monthly_salary_usd_cents: cents,
        payment_method: "CASH_USD",
      });
      const taken: [words: string, fill: () => void, sent: unknown][] = [
        [
          `the ABA account number "${SAVED_NUMBER}", with spaces`,
          () => undefined,
          pay(30_000, "SAMPLE NAME", SAVED_NUMBER),
        ],
        // Digits and spaces count together, from 6 to 30.
        ...["123456", "12 345", "1".repeat(30)].map(
          (typed): [string, () => void, unknown] => [
            `the ABA account number "${typed}"`,
            () => {
              type(/^ABA account number/, typed);
            },
            pay(30_000, "SAMPLE NAME", typed),
          ],
        ),
        [
          'the Salary "$999,999.99"',
          () => {
            type("Salary", "$999,999.99");
          },
          pay(99_999_999, "SAMPLE NAME", SAVED_NUMBER),
        ],
        [
          "Cash and no ABA account",
          () => {
            type(/^ABA account name/, "");
            type(/^ABA account number/, "");
            type(/^Payment method/, "CASH_USD");
          },
          cash(30_000),
        ],
      ];
      // An empty Salary is allowed in Add employee: no pay is sent, so no account is needed.
      if (on === add)
        taken.push([
          "an empty Salary with ABA and no account",
          () => {
            type("Salary", "");
            type(/^ABA account name/, "");
            type(/^ABA account number/, "");
          },
          undefined,
        ]);
      for (const [words, fill, sent] of taken) {
        const api = silentApi();
        await on.open(api);
        fill();
        await press(on.button);
        const moment = `after a press with ${words}`;
        expectMarks(on, [], moment);
        expectEmptyFoot(on, moment);
        const went = wasSent(on, api);
        expect.soft(went, `${on.form}: ${words} was not sent`).toBe(true);
        if (!went) continue;
        await waitFor(() => {
          expect(on.sent(api), `${on.form}: the requests`).toHaveLength(1);
        });
        expect
          .soft(
            on.sent(api).map((body) => on.pay(body)),
            `${on.form}: the pay sent for ${words}`,
          )
          .toEqual([sent]);
      }

      // The ABA marks go with the ABA boxes, and only a press sets them again.
      const api = silentApi();
      await on.open(api);
      type(/^ABA account name/, "");
      type(/^ABA account number/, "");
      await press(on.button);
      if (!wasSent(on, api)) {
        type(/^Payment method/, "CASH_USD");
        await tick();
        type(/^Payment method/, "ABA");
        await tick();
        expectMarks(on, [], "after ABA was changed to Cash and back");
        await press(on.button);
        expectMarks(
          on,
          [abaName(""), abaNumber("")],
          "after a press with ABA chosen again and no account",
        );
        if (on === add) {
          type("Salary", "");
          await tick();
          expectMarks(on, [], "after Salary was emptied, without a press");
        }
      }
    }

    // Every wrong box of Change salary is marked in one press.
    await expectRefused(change, [
      salary("", MESSAGE),
      abaName(""),
      abaNumber(""),
      { name: "From", typed: "", message: NO_DATE, right: "10/11/2026" },
      {
        name: "Reason",
        typed: "",
        message: NO_REASON,
        right: "Made-up reason",
      },
    ]);

    // While the mark stays, its message says what is wrong now.
    const api = silentApi();
    await change.open(api);
    type("Salary", "1,000,000.00");
    await press(change.button);
    if (!wasSent(change, api)) {
      type("Salary", "12,5");
      await tick();
      expectMarks(
        change,
        [salary("12,5", MESSAGE)],
        'after "1,000,000.00" was refused and changed to "12,5"',
      );
    }
  });

  // T91 part 2: New salary loan, Payroll's Add item, and "Paid on" in Pay out loan and Mark paid.
  const LATE_DATE = "Choose today or an earlier date.";
  const BEFORE_LOAN = "Choose the loan date or a later date.";
  const OVER_LOAN =
    "The monthly installment cannot be more than the loan amount.";
  const OVER_LIMIT = "Over the limit $150.00";
  const SERVER_SAID = "Made-up refusal of the server.";

  interface StepForm extends MarkedForm {
    /** The server refuses the first request. */
    refuse: (api: HrApi, error: HrError) => void;
  }

  /** The device's own clock, as a day and a time in Phnom Penh. The pages were read on
   * 05/11/2026. */
  const deviceClock = (moment: string) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${moment}:00+07:00`));
  };
  const ON_THE_DAY = "2026-11-05T10:00";

  const wrongReason = (typed: string): Refused => ({
    name: "Reason",
    typed,
    message: NO_REASON,
    right: "Made-up reason",
  });
  const wrongDay = (name: string, typed: string, message: string): Refused => ({
    name,
    typed,
    message,
    // The day of the sample loan, so that day itself is right in Pay out loan.
    right: "04/11/2026",
  });
  /** What each date box refuses: empty, half typed, not a real day, and later than today. */
  const wrongDays = (name: string): Refused[] => [
    wrongDay(name, "", NO_DATE),
    wrongDay(name, "05/1", NO_DATE),
    wrongDay(name, "31/02/2026", NO_DATE),
    wrongDay(name, "06/11/2026", LATE_DATE),
  ];

  /** A form with these values is sent, with no mark and nothing at the foot. */
  const expectTaken = async (
    on: MarkedForm,
    words: string,
    fill: () => void,
    sent: Record<string, unknown>,
  ) => {
    const api = silentApi(on.data?.());
    await on.open(api);
    fill();
    await press(on.button);
    const moment = `after a press with ${words}`;
    expectMarks(on, [], moment);
    expectEmptyFoot(on, moment);
    const went = wasSent(on, api);
    expect.soft(went, `${on.form}: ${words} was not sent`).toBe(true);
    if (!went) return;
    await waitFor(() => {
      expect(on.sent(api), `${on.form}: the requests`).toHaveLength(1);
    });
    expect
      .soft(on.sent(api)[0], `${on.form}: the request sent for ${words}`)
      .toMatchObject(sent);
  };

  /** An older message of the server goes with the next press that the form refuses. */
  const expectOldMessageGone = async (on: StepForm, wrong: Refused) => {
    const api = silentApi(on.data?.());
    on.refuse(api, new HrError(422, SERVER_SAID));
    await on.open(api);
    await press(on.button);
    await within(dialog()).findByText(new RegExp(SERVER_SAID));
    give([wrong], "typed");
    await press(on.button);
    const value = `"${wrong.typed}" in the ${wrong.name} box, with an older message of the server`;
    expect.soft(on.sent(api).length, `${on.form}: ${value}, was sent`).toBe(1);
    expectMarks(on, [wrong], `after a press with ${value}`);
    expectEmptyFoot(on, `after a press with ${value}`);
  };

  /** The latest day of a date box is the server's day when the page was read, or the device's day
   * in Phnom Penh when that is later. The calendar offers the same days as the check takes. */
  const expectLatestDay = async (
    on: MarkedForm,
    name: string,
    key: "requested_on" | "paid_on",
  ) => {
    const iso = (day: string) => day.split("/").reverse().join("-");
    for (const [clock, today, tomorrow] of [
      // After midnight, on a page that was left open.
      ["2026-11-06T00:10", "06/11/2026", "07/11/2026"],
      // The device's clock is a day behind.
      ["2026-11-04T10:00", "05/11/2026", "06/11/2026"],
    ] as const) {
      deviceClock(clock);
      const when = ` (page read on 2026-11-05, device's clock at ${clock})`;
      const api = silentApi(on.data?.());
      await on.open(api);
      fireEvent.click(
        within(dialog()).getByRole("button", { name: "Calendar" }),
      );
      const inCalendar = (day: string) =>
        within(dialog()).getByRole<HTMLButtonElement>("button", { name: day });
      const closed = inCalendar(today).disabled;
      expect
        .soft(
          closed,
          `${on.form}: the calendar of the ${name} box does not let a person choose ${today}${when}`,
        )
        .toBe(false);
      expect
        .soft(
          inCalendar(tomorrow).disabled,
          `${on.form}: the calendar of the ${name} box lets a person choose ${tomorrow}${when}`,
        )
        .toBe(true);
      if (closed) type(labelOf(name), today);
      else fireEvent.click(inCalendar(today));
      await press(on.button);
      expectMarks(on, [], `after a press with ${today}${when}`);
      const went = wasSent(on, api);
      expect
        .soft(
          went,
          `${on.form}: ${today} in the ${name} box was not sent${when}`,
        )
        .toBe(true);
      if (went) {
        await waitFor(() => {
          expect(on.sent(api), `${on.form}: the requests`).toHaveLength(1);
        });
        expect
          .soft(
            on.sent(api)[0]?.[key],
            `${on.form}: the day sent for ${today} in the ${name} box${when}`,
          )
          .toBe(iso(today));
      }

      const body = await expectRefused(
        on,
        [{ ...wrongDay(name, tomorrow, LATE_DATE), right: today }],
        when,
      );
      if (body !== undefined)
        expect
          .soft(body[key], `${on.form}: the day sent once put right${when}`)
          .toBe(iso(today));
    }
    deviceClock(ON_THE_DAY);
  };

  /** New salary loan of $120.00 for a person with this salary; `monthly` pays back $60.00 each
   * month. Half of the salary is the limit: $150.00 for $300.00. */
  const loanForm = (
    monthly: boolean,
    salary: number | null = 30_000,
  ): StepForm => ({
    form: "New salary loan",
    button: "Send for approval",
    summary: false,
    boxes: ["Amount", "Monthly installment", "From", "Reason"],
    data: () => ({
      employees: vi.fn(() =>
        Promise.resolve([
          {
            ...DARA,
            pay:
              salary === null
                ? null
                : {
                    effective_date: "2026-08-22",
                    monthly_salary_usd_cents: salary,
                    payment_method: "CASH_USD" as const,
                    aba_account_name: null,
                    aba_account_number: null,
                  },
          },
        ]),
      ),
    }),
    open: async (api) => {
      await openNewLoan(api);
      type(/^Amount/, "120");
      if (!monthly) return;
      fireEvent.click(within(dialog()).getByLabelText(MONTHLY_PLAN));
      type(MONTHLY_BOX, "60");
    },
    sent: (api) => vi.mocked(api.addLoan).mock.calls.map(([, body]) => body),
    refuse: (api, error) => {
      vi.mocked(api.addLoan).mockRejectedValueOnce(error);
    },
  });

  it("TEST-FE-2946 (UX-46, T91) New salary loan marks at its own box, and does not send, a missing reason, a date that is not a real day or is later than today, a loan over the limit and a monthly installment over the loan", async () => {
    onTestFinished(() => {
      vi.useRealTimers();
    });
    deviceClock(ON_THE_DAY);
    const amount = (
      typed: string,
      message: string,
      right = "120",
    ): Refused => ({
      name: "Amount",
      typed,
      message,
      right,
    });
    const each = (typed: string, message: string, right = "60"): Refused => ({
      name: "Monthly installment",
      typed,
      message,
      right,
    });
    const plain = loanForm(false);
    const monthly = loanForm(true);
    // Half of $333.33 is $166.665: the server rounds the limit down.
    const odd = loanForm(false, 33_333);
    const noSalary = loanForm(false, null);

    // The form, its wrong boxes, and what is sent once they are put right.
    const refused: [StepForm, Refused[], Record<string, unknown>][] = [
      [plain, [wrongReason("")], {}],
      [plain, [wrongReason("   ")], {}],
      ...wrongDays("From").map(
        (day): [StepForm, Refused[], Record<string, unknown>] => [
          plain,
          [day],
          { requested_on: "2026-11-04" },
        ],
      ),
      [
        plain,
        [amount("150.01", OVER_LIMIT, "150")],
        { amount_usd_cents: 15_000 },
      ],
      [plain, [amount("1,000,000.00", OVER_LIMIT)], {}],
      // Eight digits: the amount is clear, only too high.
      [plain, [amount("10000000", OVER_LIMIT)], {}],
      [
        odd,
        [amount("166.67", "Over the limit $166.66", "166.66")],
        { amount_usd_cents: 16_666 },
      ],
      [
        noSalary,
        [amount("1,000,000.00", TOO_HIGH, "999,999.99")],
        { amount_usd_cents: 99_999_999 },
      ],
      [noSalary, [amount("10000000", TOO_HIGH)], {}],
      [
        monthly,
        [each("120.01", OVER_LOAN, "120")],
        { monthly_repayment_usd_cents: 12_000 },
      ],
      [
        monthly,
        [each("1,000,000.00", OVER_LOAN)],
        { monthly_repayment_usd_cents: 6_000 },
      ],
      [
        monthly,
        [each("10000000", OVER_LOAN)],
        { monthly_repayment_usd_cents: 6_000 },
      ],
      // The loan is not clear, so the installment is compared with the highest amount only.
      [
        monthly,
        [amount("12,5", MESSAGE), each("1,000,000.00", TOO_HIGH)],
        { monthly_repayment_usd_cents: 6_000 },
      ],
      // Every wrong box is marked in one press.
      [
        monthly,
        [
          amount("200", OVER_LIMIT),
          each("200.01", OVER_LOAN),
          wrongDay("From", "06/11/2026", LATE_DATE),
          wrongReason("   "),
        ],
        {
          monthly_repayment_usd_cents: 6_000,
          requested_on: "2026-11-04",
        },
      ],
      [
        monthly,
        [
          amount("", MESSAGE),
          each("", MESSAGE),
          wrongDay("From", "", NO_DATE),
          wrongReason(""),
        ],
        {
          monthly_repayment_usd_cents: 6_000,
          requested_on: "2026-11-04",
        },
      ],
    ];
    const usual = {
      amount_usd_cents: 12_000,
      requested_on: "2026-11-05",
      reason: "Made-up reason",
    };
    for (const [on, wrong, sent] of refused) {
      const body = await expectRefused(on, wrong);
      if (body !== undefined)
        expect
          .soft(body, `${on.form}: the loan that was sent once put right`)
          .toMatchObject({ ...usual, ...sent });
    }

    // What the server takes is sent, with no mark.
    for (const [on, words, fill, sent] of [
      [
        plain,
        'the Amount "150", exactly the limit',
        () => {
          type(/^Amount/, "150");
        },
        { ...usual, amount_usd_cents: 15_000 },
      ],
      [
        odd,
        'the Amount "166.66", exactly the limit',
        () => {
          type(/^Amount/, "166.66");
        },
        { ...usual, amount_usd_cents: 16_666 },
      ],
      [
        noSalary,
        'the Amount "999,999.99" and no salary known',
        () => {
          type(/^Amount/, "999,999.99");
        },
        { ...usual, amount_usd_cents: 99_999_999 },
      ],
      [
        monthly,
        'the Monthly installment "120", the whole loan',
        () => {
          type(MONTHLY_BOX, "120");
        },
        { ...usual, monthly_repayment_usd_cents: 12_000 },
      ],
      [
        monthly,
        "an installment over the loan, typed before the other plan was chosen",
        () => {
          type(MONTHLY_BOX, "500");
          fireEvent.click(
            within(dialog()).getByLabelText("In full from the next salary"),
          );
        },
        { ...usual, repayment_plan: "NEXT_SALARY" },
      ],
    ] as const)
      await expectTaken(on, words, fill, sent);

    await expectLatestDay(plain, "From", "requested_on");

    // The installment is judged against the loan: its mark stays while the loan is not clear, and
    // goes when a higher loan makes it right.
    const api = silentApi(monthly.data?.());
    await monthly.open(api);
    type(MONTHLY_BOX, "130");
    await press(monthly.button);
    if (!wasSent(monthly, api)) {
      type(/^Amount/, "12,5");
      await tick();
      expectMarks(
        monthly,
        [each("130", OVER_LOAN)],
        'after "130" was refused for a loan of "120" and the loan was changed to "12,5"',
      );
      type(/^Amount/, "130");
      await tick();
      expectMarks(
        monthly,
        [],
        "after a higher loan made the installment right",
      );
      await press(monthly.button);
      await waitFor(() => {
        expect(
          monthly.sent(api),
          "New salary loan: the loan sent with an installment of the same amount",
        ).toMatchObject([
          { amount_usd_cents: 13_000, monthly_repayment_usd_cents: 13_000 },
        ]);
      });
    }

    // The limit is said once: while the amount is typed, and then at the box.
    const limit = silentApi(plain.data?.());
    await plain.open(limit);
    type(/^Amount/, "200");
    const said = (moment: string) => {
      const times = within(dialog()).queryAllByText(OVER_LIMIT).length;
      expect
        .soft(
          times,
          `New salary loan: "${OVER_LIMIT}" is there ${String(times)} times, ${moment}`,
        )
        .toBe(1);
    };
    said('with "200" typed, before the press');
    await press(plain.button);
    said('after a press with "200" in the Amount box');

    for (const [on, wrong] of [
      [plain, wrongReason("")],
      [plain, wrongDay("From", "", NO_DATE)],
      [plain, amount("200", OVER_LIMIT)],
      [monthly, each("120.01", OVER_LOAN)],
    ] as const)
      await expectOldMessageGone(on, wrong);
  });

  it("TEST-FE-2948 (UX-46, T91) Payroll's Add item marks at its own box a missing reason and an amount over $999,999.99, and Pay out loan and Mark paid mark a Paid on that is not a real day, is later than today or is before the loan, and none of them is sent", async () => {
    onTestFinished(() => {
      vi.useRealTimers();
    });
    deviceClock(ON_THE_DAY);
    const openPayroll = async (api: HrApi, name: string) => {
      window.history.replaceState(null, "", "#/payroll/run-1");
      show(
        <PayrollPage active api={api} language="en" propertyId={PROPERTY} />,
      );
      const button = await screen.findByRole("button", { name });
      // The list of the payrolls says which day it is.
      await tick();
      fireEvent.click(button);
    };
    const addItem: StepForm = {
      form: "Payroll, Add item",
      button: "Add item",
      summary: false,
      boxes: ["Amount", "Reason"],
      open: async (api) => {
        await openPayroll(api, "Add item");
        type(/^Amount/, "20");
        type(/^Reason/, "Made-up reason");
      },
      sent: (api) =>
        vi.mocked(api.payrollStep).mock.calls.map(([, , body]) => body),
      refuse: (api, error) => {
        vi.mocked(api.payrollStep).mockRejectedValueOnce(error);
      },
    };
    const payOut: StepForm = {
      form: "Pay out loan",
      button: "Pay out",
      summary: false,
      boxes: ["Paid on"],
      data: () => ({
        loans: vi.fn(() =>
          Promise.resolve({
            ...LOANS,
            loans: LOANS.loans.map((loan) => ({
              ...loan,
              state: "APPROVED" as const,
            })),
          }),
        ),
      }),
      open: async (api) => {
        window.history.replaceState(null, "", "#/loans");
        show(
          <LoansPage active api={api} language="en" propertyId={PROPERTY} />,
        );
        fireEvent.click(await screen.findByRole("button", { name: "Pay out" }));
      },
      sent: (api) =>
        vi
          .mocked(api.payOutLoan)
          .mock.calls.map(([, , day]) => ({ paid_on: day })),
      refuse: (api, error) => {
        vi.mocked(api.payOutLoan).mockRejectedValueOnce(error);
      },
    };
    const markPaid: StepForm = {
      form: "Payroll, Mark paid",
      button: "Mark paid",
      summary: false,
      boxes: ["Paid on"],
      data: () => ({
        payrolls: vi.fn(() =>
          Promise.resolve({ ...PAYROLLS, today: "2026-11-05" }),
        ),
        payroll: vi.fn(() =>
          Promise.resolve({
            ...RUN,
            state: "APPROVED" as const,
            people: RUN.people.map((person) => ({
              ...person,
              payslip: {
                payslip_id: "slip-1",
                entry_id: "je-1",
                earnings_usd_cents: 30_000,
                deductions_usd_cents: 968,
                net_pay_usd_cents: 29_032,
                payment: null,
              },
            })),
          }),
        ),
      }),
      open: (api) => openPayroll(api, "Mark paid"),
      sent: (api) =>
        vi.mocked(api.paySalary).mock.calls.map(([, , body]) => body),
      refuse: (api, error) => {
        vi.mocked(api.paySalary).mockRejectedValueOnce(error);
      },
    };

    const amount = (typed: string, message: string, right = "20"): Refused => ({
      name: "Amount",
      typed,
      message,
      right,
    });
    for (const [wrong, cents] of [
      [[wrongReason("")], 2_000],
      [[wrongReason("   ")], 2_000],
      [[amount("1,000,000.00", TOO_HIGH, "999,999.99")], 99_999_999],
      // Eight digits: the amount is clear, only too high.
      [[amount("10000000", TOO_HIGH)], 2_000],
      // Every wrong box is marked in one press.
      [[amount("1,000,000.00", TOO_HIGH), wrongReason("")], 2_000],
      [[amount("", MESSAGE), wrongReason("")], 2_000],
    ] as const) {
      const body = await expectRefused(addItem, wrong);
      if (body !== undefined)
        expect
          .soft(
            body,
            "Payroll, Add item: the line that was sent once put right",
          )
          .toMatchObject({
            step: "ADD_LINE",
            amount_usd_cents: cents,
            reason: "Made-up reason",
          });
    }
    await expectTaken(
      addItem,
      'the Amount "$999,999.99"',
      () => {
        type(/^Amount/, "$999,999.99");
      },
      { amount_usd_cents: 99_999_999, reason: "Made-up reason" },
    );
    await expectOldMessageGone(addItem, wrongReason(""));
    await expectOldMessageGone(addItem, amount("1,000,000.00", TOO_HIGH));

    for (const on of [payOut, markPaid]) {
      const wrong = wrongDays("Paid on");
      // A loan is not paid out before the day it was asked for, 04/11/2026.
      if (on === payOut)
        wrong.push(wrongDay("Paid on", "03/11/2026", BEFORE_LOAN));
      for (const day of wrong) {
        const body = await expectRefused(on, [day]);
        if (body !== undefined)
          expect
            .soft(body.paid_on, `${on.form}: the day that was sent`)
            .toBe("2026-11-04");
      }
      await expectTaken(on, "today in the Paid on box", () => undefined, {
        paid_on: "2026-11-05",
      });
      await expectLatestDay(on, "Paid on", "paid_on");
      await expectOldMessageGone(on, wrongDay("Paid on", "", NO_DATE));
    }
  });

  // T107: whom Payroll's Add item offers. A new correction payroll starts with no people.
  const CHOOSE_ONE = "Choose the employee.";
  const LIST_LOADING =
    "The list of employees is still loading. Wait until it has loaded, then press Add item again.";
  const LIST_FAILED =
    "The list of employees could not be loaded. Press Try again, then press Add item again.";
  const LIST_NO_RIGHT =
    'Only employees who are already in this payroll can be chosen here. To choose another one you need the right "See employees".';
  const LIST_NOBODY =
    "Nobody worked in this month, so there is nobody to choose.";

  const worker = (
    number: number,
    name: string,
    hired: string,
    left: string | null = null,
  ): Employee => ({
    ...DARA,
    employee_id: `emp-${String(number)}`,
    employee_code: `E-00${String(number)}`,
    name_en: name,
    name_km: "",
    hired_on: hired,
    left_on: left,
    state: left === null ? "ACTIVE" : "LEFT",
    telegram: [],
  });
  // The sample payrolls are for October 2026. The server takes a line for these four.
  const ONE = worker(1, "Chan Dara", "2026-08-22");
  const TWO = worker(2, "Sok Vanna", "2026-08-22");
  const LEFT_FIRST_DAY = worker(3, "Lim Sreypov", "2026-08-22", "2026-10-01");
  const CAME_LAST_DAY = worker(4, "Keo Sophea", "2026-10-31");
  const WORKED = [ONE, TWO, LEFT_FIRST_DAY, CAME_LAST_DAY];
  // It refuses these two: gone the day before the month, and here from the day after it.
  const LEFT_BEFORE = worker(5, "Heng Rithy", "2026-08-22", "2026-09-30");
  const COMES_AFTER = worker(6, "Nget Bopha", "2026-11-01");
  // Not in the order of the Employee ID.
  const STAFF = [
    COMES_AFTER,
    CAME_LAST_DAY,
    TWO,
    LEFT_BEFORE,
    LEFT_FIRST_DAY,
    ONE,
  ];

  /** A payroll in which only these people have a line. */
  const payrollOf = (
    kind: PayrollDetail["run_kind"],
    who: readonly Employee[],
  ): PayrollDetail => ({
    ...RUN,
    ...(kind === "CORRECTION"
      ? {
          run_id: "run-2",
          run_number: "PAY260002",
          run_kind: kind,
          corrects_run_id: "run-1",
        }
      : {}),
    people: who.flatMap((person) =>
      RUN.people.map((line) => ({
        ...line,
        employee_id: person.employee_id,
        employee_code: person.employee_code,
        name_en: person.name_en,
        name_km: person.name_km,
      })),
    ),
  });

  /** Add item on this payroll. `open` fills the Amount and the Reason, not the Name. */
  const addItemOn = (
    words: string,
    run: PayrollDetail,
    employees: () => Promise<Employee[]>,
  ): MarkedForm => ({
    form: `Payroll, Add item on ${words}`,
    button: "Add item",
    summary: false,
    boxes: ["Name", "Amount", "Reason"],
    data: () => ({
      payroll: vi.fn(() => Promise.resolve(run)),
      employees: vi.fn(employees),
    }),
    open: async (api) => {
      window.history.replaceState(null, "", `#/payroll/${run.run_id}`);
      show(
        <PayrollPage active api={api} language="en" propertyId={PROPERTY} />,
      );
      fireEvent.click(await screen.findByRole("button", { name: "Add item" }));
      await tick();
      type(/^Amount/, "20");
      type(/^Reason/, "Made-up reason");
    },
    sent: (api) =>
      vi.mocked(api.payrollStep).mock.calls.map(([, , body]) => body),
  });
  const nobody = (message: string): Refused => ({
    name: "Name",
    typed: "",
    message,
    right: TWO.employee_id,
  });

  const nameList = () =>
    within(dialog()).getByLabelText<HTMLSelectElement>(labelOf("Name"));
  const isOffered = (person: Employee) =>
    [...nameList().options].some((one) => one.value === person.employee_id);

  /** The people in the Name list, without its empty choice. */
  const expectOffered = (
    on: MarkedForm,
    who: readonly Employee[],
    moment: string,
  ) => {
    const found = [...nameList().options]
      .filter((one) => one.value !== "")
      .map((one) => one.textContent);
    const right = who.map((one) => `${one.name_en} · ${one.employee_code}`);
    expect
      .soft(
        found,
        `${on.form}: the Name list offers [${found.join(", ")}], not [${right.join(", ")}], ${moment}`,
      )
      .toEqual(right);
  };
  const expectChosen = (
    on: MarkedForm,
    person: Employee | null,
    moment: string,
  ) => {
    const found = nameList().value;
    const right = person?.employee_id ?? "";
    expect
      .soft(
        found,
        `${on.form}: "${found}" is chosen in the Name box, not "${right}", ${moment}`,
      )
      .toBe(right);
  };

  it("TEST-FE-2950 (UX-46, T107) Payroll's Add item on a correction payroll offers everyone who worked in that month, chooses nobody at the start, marks an empty Name box and sends the line of the person chosen; an approved correction payroll has no button for another correction", async () => {
    for (const [words, who] of [
      ["a new correction payroll", []],
      ["a correction payroll with a line for E-001", [ONE]],
    ] as const) {
      const run = payrollOf("CORRECTION", who);
      const on = addItemOn(words, run, () => Promise.resolve(STAFF));
      const start = "when the form opens";
      const first = silentApi(on.data?.());
      await on.open(first);
      expectOffered(on, WORKED, start);
      expectChosen(on, null, start);
      expectMarks(on, [], start);

      // Nobody chosen: alone, and together with the other wrong boxes.
      for (const wrong of [
        [nobody(CHOOSE_ONE)],
        [
          nobody(CHOOSE_ONE),
          { name: "Amount", typed: "", message: MESSAGE, right: "20" },
          wrongReason(""),
        ],
      ]) {
        const body = await expectRefused(on, wrong);
        if (body !== undefined)
          expect
            .soft(body, `${on.form}: the line that was sent once put right`)
            .toEqual({
              step: "ADD_LINE",
              employee_id: TWO.employee_id,
              component: "BONUS",
              amount_usd_cents: 2_000,
              reason: "Made-up reason",
            });
      }

      for (const person of WORKED) {
        const api = silentApi(on.data?.());
        await on.open(api);
        // A person who is not in the list is named above.
        if (!isOffered(person)) continue;
        type(labelOf("Name"), person.employee_id);
        await press(on.button);
        const moment = `after a press with ${person.employee_code} chosen`;
        expectMarks(on, [], moment);
        expectEmptyFoot(on, moment);
        expect
          .soft(
            vi.mocked(api.payrollStep).mock.calls,
            `${on.form}: the requests ${moment}`,
          )
          .toEqual([
            [
              PROPERTY,
              run.run_id,
              {
                step: "ADD_LINE",
                employee_id: person.employee_id,
                component: "BONUS",
                amount_usd_cents: 2_000,
                reason: "Made-up reason",
              },
            ],
          ]);
      }
    }

    // The server makes a correction only of a regular payroll.
    const CORRECT = "Create correction payroll";
    for (const [kind, words, right] of [
      ["REGULAR", "an approved regular payroll", 1],
      ["CORRECTION", "an approved correction payroll", 0],
    ] as const) {
      const run = { ...payrollOf(kind, [ONE]), state: "APPROVED" as const };
      window.history.replaceState(null, "", `#/payroll/${run.run_id}`);
      show(
        <PayrollPage
          active
          api={fakeApi({ payroll: vi.fn(() => Promise.resolve(run)) })}
          language="en"
          propertyId={PROPERTY}
        />,
      );
      await screen.findByRole("heading", {
        level: 1,
        name: new RegExp(run.run_number),
      });
      // The list of the payrolls says what the person may do.
      await tick();
      const found = screen.queryAllByRole("button", { name: CORRECT }).length;
      expect
        .soft(
          found,
          `Payroll, ${words}: the button "${CORRECT}" is there ${String(found)} times, not ${String(right)}`,
        )
        .toBe(right);
    }
  });

  it("TEST-FE-2952 (UX-45, UX-46, T107) Payroll's Add item says at the Name box that the list of employees is loading, could not be loaded, is not allowed or is empty, and sends nothing with nobody chosen; a regular payroll offers a missing person too and still sends for its first person", async () => {
    const noAnswer = () => new Promise<Employee[]>(() => undefined);
    const refused = (status: number | null) => () =>
      Promise.reject<Employee[]>(new HrError(status));
    const COULD_NOT = "This could not be loaded.";
    const RETRY = "Try again";

    /** How many times the open form says this. */
    const times = (words: string) =>
      dialog().textContent.split(words).length - 1;
    const expectSaid = (on: MarkedForm, words: string, moment: string) => {
      expect
        .soft(
          times(words) > 0,
          `${on.form}: "${words}" is not there, ${moment}`,
        )
        .toBe(true);
    };
    const expectRetry = (on: MarkedForm, right: boolean, moment: string) => {
      const found =
        within(dialog()).queryByRole("button", { name: RETRY }) !== null;
      expect
        .soft(
          found,
          `${on.form}: the button "${RETRY}" is ${found ? "" : "not "}there, ${moment}`,
        )
        .toBe(right);
    };

    interface ListState {
      moment: string;
      employees: () => Promise<Employee[]>;
      /** What the form says before a press, and at the Name box after one with nobody chosen. */
      before: string;
      message: string;
      retry: boolean;
      offered: readonly Employee[];
    }
    const loading: ListState = {
      moment: "while the list of employees is being read",
      employees: noAnswer,
      before: "Loading…",
      message: LIST_LOADING,
      retry: false,
      offered: [],
    };
    const failed: ListState = {
      moment: "after the server failed to give the list of employees (503)",
      employees: refused(503),
      before: COULD_NOT,
      message: LIST_FAILED,
      retry: true,
      offered: [],
    };
    const noRight: ListState = {
      moment: "without the right to see employees (403)",
      employees: refused(403),
      before: LIST_NO_RIGHT,
      message: LIST_NO_RIGHT,
      retry: false,
      offered: [],
    };
    const correction = payrollOf("CORRECTION", []);
    for (const state of [
      loading,
      failed,
      {
        ...failed,
        moment: "after the list of employees got no answer",
        employees: refused(null),
      },
      noRight,
      {
        moment: "when nobody worked in that month",
        employees: () => Promise.resolve([COMES_AFTER, LEFT_BEFORE]),
        before: LIST_NOBODY,
        message: LIST_NOBODY,
        retry: false,
        offered: [],
      },
      {
        moment: "when the list of employees is there",
        employees: () => Promise.resolve(STAFF),
        before: "Choose…",
        message: CHOOSE_ONE,
        retry: false,
        offered: WORKED,
      },
    ]) {
      const on = addItemOn(
        "a new correction payroll",
        correction,
        state.employees,
      );
      const api = silentApi(on.data?.());
      await on.open(api);
      const before = `${state.moment}, before a press`;
      expectSaid(on, state.before, before);
      expectRetry(on, state.retry, before);
      expectOffered(on, state.offered, before);
      expectChosen(on, null, before);
      expectMarks(on, [], before);

      await press(on.button);
      const after = `${state.moment}, after a press with nobody chosen`;
      const sent = wasSent(on, api);
      expect
        .soft(sent, `${on.form}: a line for nobody was sent ${state.moment}`)
        .toBe(false);
      expectMarks(on, [nobody(state.message)], after);
      expectEmptyFoot(on, after);
      expectRetry(on, state.retry, after);
      const said = times(state.message);
      expect
        .soft(
          said,
          `${on.form}: "${state.message}" is there ${String(said)} times, not once, ${after}`,
        )
        .toBe(1);
      if (!sent) cursorOn(on.form, "Name", labelOf("Name"), after);
    }

    // The mark follows the read, without a new press, and Try again reads the list again.
    const reads: {
      give: (people: Employee[]) => void;
      fail: (error: HrError) => void;
    }[] = [];
    const later = addItemOn(
      "a new correction payroll",
      correction,
      () =>
        new Promise<Employee[]>((give, fail) => {
          reads.push({ give, fail });
        }),
    );
    const api = silentApi(later.data?.());
    await later.open(api);
    await press(later.button);
    // A form that was sent is busy: the rest cannot be measured. The loop above names that.
    if (!wasSent(later, api)) {
      expectMarks(later, [nobody(LIST_LOADING)], "while the first read runs");
      expect(reads, `${later.form}: the reads of the employees`).toHaveLength(
        1,
      );
      reads[0]?.fail(new HrError(503));
      await tick();
      expectMarks(later, [nobody(LIST_FAILED)], "after the first read failed");
      fireEvent.click(within(dialog()).getByRole("button", { name: RETRY }));
      await tick();
      expect(
        reads,
        `${later.form}: the reads of the employees after "${RETRY}"`,
      ).toHaveLength(2);
      const again = `after "${RETRY}", while the second read runs`;
      expectMarks(later, [nobody(LIST_LOADING)], again);
      expectRetry(later, false, again);
      reads[1]?.give(STAFF);
      await tick();
      const there = "after the second read gave the list";
      expectOffered(later, WORKED, there);
      expectChosen(later, null, there);
      expectMarks(later, [nobody(CHOOSE_ONE)], there);
      type(labelOf("Name"), ONE.employee_id);
      await tick();
      expectMarks(later, [], "after a person was chosen, without a press");
      expect(later.sent(api)).toEqual([]);
      await press(later.button);
      expect(
        later.sent(api).map((body) => body.employee_id),
        `${later.form}: the people in the requests after the second read`,
      ).toEqual([ONE.employee_id]);
    }

    // A regular payroll in which E-001 is missing: its first person, E-002, stays chosen.
    const regular = payrollOf("REGULAR", [TWO]);
    for (const { moment, employees, before, retry, offered } of [
      { ...loading, offered: [TWO] },
      { ...failed, offered: [TWO] },
      { ...noRight, offered: [TWO] },
      {
        moment: "when the list of employees is there",
        employees: () => Promise.resolve(STAFF),
        before: null,
        retry: false,
        offered: WORKED,
      },
    ]) {
      const on = addItemOn(
        "a regular payroll with a line for E-002 only",
        regular,
        employees,
      );
      const first = silentApi(on.data?.());
      await on.open(first);
      if (before !== null) expectSaid(on, before, moment);
      expectRetry(on, retry, moment);
      expectOffered(on, offered, moment);
      expectChosen(on, TWO, moment);
      for (const person of [TWO, ONE]) {
        const next = silentApi(on.data?.());
        await on.open(next);
        // A person who is not in the list is named above.
        if (!isOffered(person)) continue;
        // The first person is chosen already.
        if (person !== TWO) type(labelOf("Name"), person.employee_id);
        await press(on.button);
        const after = `${moment}, after a press with ${person.employee_code} chosen`;
        expectMarks(on, [], after);
        expectEmptyFoot(on, after);
        expect
          .soft(
            on.sent(next).map((body) => body.employee_id),
            `${on.form}: the people in the requests ${after}`,
          )
          .toEqual([person.employee_id]);
      }
    }
  });
});
