// Makes e2e/fixtures/hr.har.json: made-up server answers for the Human resources pages.
//
// The screen check (e2e/screens.spec.ts) replays this file, so the HR overview, Employees, an
// employee's page and its tabs (DL-360), Salary loans, Payroll (the list and one month) and Attendance show a busy
// property without a database (HR design, phase 6, DL-359, DL-355). The day is Friday 4 December 2026, 09:15 in Phnom
// Penh. Every name, phone and number here is made up. The answers are typed with the app's own
// HR client types, so their shape is the one the pages read.
//
// The sign-in answers come from e2e/fixtures/administration.har.json, as for the Ledger data.
//
// Run from the frontend folder, then commit the new file:
//     node --experimental-strip-types e2e/make_hr_fixture.ts

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type {
  AttendanceDay,
  AttendanceMonth,
  AttendanceWeek,
  DayLine,
  Employee,
  EmployeeCard,
  EmployeeDetail,
  HrChoices,
  HrOverview,
  JobTitle,
  Loan,
  LoanList,
  OvertimeList,
  PayrollDetail,
  PayrollList,
  PayrollPerson,
  PayrollRun,
  PlaceList,
  Shift,
  ShiftCode,
  StaffRequest,
  TodayLine,
} from "../src/hr/hrClient";

const HERE = import.meta.dirname;
const PROPERTY = "aca23090-bbd6-4e7d-a2cb-ea4f3b55130d";
const ORIGIN = "https://127.0.0.1:5173";
const HR = `/api/v1/properties/${PROPERTY}/hr`;
const TODAY = "2026-12-04";
const STAMP = "2026-12-04T02:10:00.000Z";
/** Sign-in and menu answers the app asks for on every page (from the administration data). */
const BOOT = [
  "/api/v1/auth/session",
  "/api/v1/auth/recovery-codes",
  "/api/v1/identity/me/access",
  "/api/v1/financial-workspaces",
  "/api/v1/lease-enforcement-workspaces",
  `/api/v1/properties/${PROPERTY}/billing-capabilities`,
];

/** A fixed made-up id, so the file is the same on every run. */
function made(kind: string, n: number): string {
  const prefix = kind.charCodeAt(0).toString(16);
  return `00000000-0000-4000-8000-${prefix}${String(n).padStart(10, "0")}`;
}

const at = (day: string, time: string) => `${day}T${time}:00+07:00`;

/* ---------- Jobs and shifts (the seeded ones, migrations 300 and 304) ---------- */

const job = (
  n: number,
  code: string,
  name_en: string,
  name_km: string,
  shifts = false,
  daysOff: number | null = null,
): JobTitle => ({
  id: made("a", n),
  code,
  name_en,
  name_km,
  uses_shifts: shifts,
  days_off_per_month: daysOff,
});

const MANAGER = job(1, "MANAGER", "Manager", "អ្នកគ្រប់គ្រង");
const DESK = job(2, "FRONT_DESK", "Front desk", "បុគ្គលិកទទួលភ្ញៀវ");
const ACCOUNTANT = job(3, "ACCOUNTANT", "Accountant", "គណនេយ្យករ");
const TECHNICIAN = job(4, "TECHNICIAN", "Technician", "ជាងបច្ចេកទេស");
const CLEANER = job(5, "CLEANER", "Cleaner", "អ្នកសម្អាត", false, 2);
const CARETAKER = job(
  6,
  "CARETAKER",
  "Property Caretaker",
  "អ្នកថែរក្សាអគារ",
  true,
  2,
);

const SHIFTS: Shift[] = [
  {
    code: "MORNING",
    starts_at: "06:30",
    ends_at: "15:30",
    name_en: "Morning",
    name_km: "វេនព្រឹក",
  },
  {
    code: "AFTERNOON",
    starts_at: "14:30",
    ends_at: "23:30",
    name_en: "Afternoon",
    name_km: "វេនរសៀល",
  },
  {
    code: "NIGHT",
    starts_at: "22:30",
    ends_at: "07:30",
    name_en: "Night",
    name_km: "វេនយប់",
  },
  {
    code: "OFFICE",
    starts_at: "07:00",
    ends_at: "17:00",
    break_starts_at: "11:00",
    break_ends_at: "13:00",
    name_en: "Office hours",
    name_km: "ម៉ោងការិយាល័យ",
  },
];

/* ---------- Employees ---------- */

interface Person {
  n: number;
  en: string;
  km: string;
  phone: string;
  job: JobTitle;
  shift: ShiftCode;
  dayOff: number | null;
  hired: string;
  salary: number;
  aba: boolean;
  telegram: Employee["telegram"][number]["report_role"] | null;
  state?: Employee["state"];
  left?: string;
}

const PEOPLE: Person[] = [
  {
    n: 1,
    en: "Chan Dara",
    km: "ចាន់ ដារ៉ា",
    phone: "012 345 678",
    job: MANAGER,
    shift: "OFFICE",
    dayOff: 7,
    hired: "2024-02-01",
    salary: 65_000,
    aba: true,
    telegram: "AUTHORIZER",
  },
  {
    n: 2,
    en: "Sok Vanna",
    km: "សុខ វណ្ណា",
    phone: "015 882 410",
    job: CARETAKER,
    shift: "MORNING",
    dayOff: null,
    hired: "2025-03-03",
    salary: 32_000,
    aba: true,
    telegram: "CARETAKER",
  },
  {
    n: 3,
    en: "Keo Sophea",
    km: "កែវ សុភា",
    phone: "096 214 553",
    job: CARETAKER,
    shift: "NIGHT",
    dayOff: null,
    hired: "2025-08-18",
    salary: 32_000,
    aba: false,
    telegram: "CARETAKER",
  },
  {
    n: 4,
    en: "Lim Sreypov",
    km: "លឹម ស្រីពៅ",
    phone: "010 776 129",
    job: DESK,
    shift: "OFFICE",
    dayOff: 7,
    hired: "2025-11-10",
    salary: 38_000,
    aba: true,
    telegram: null,
  },
  {
    n: 5,
    en: "Keo Rithy",
    km: "កែវ រិទ្ធី",
    phone: "093 402 871",
    job: CLEANER,
    shift: "OFFICE",
    dayOff: null,
    hired: "2026-01-05",
    salary: 25_000,
    aba: false,
    telegram: "CLEANER",
  },
  {
    n: 6,
    en: "Mao Sokha",
    km: "ម៉ៅ សុខា",
    phone: "017 903 264",
    job: TECHNICIAN,
    shift: "OFFICE",
    dayOff: 7,
    hired: "2025-05-12",
    salary: 42_000,
    aba: true,
    telegram: "TECHNICIAN",
  },
  {
    n: 7,
    en: "Nget Sreyleak",
    km: "ង៉ែត ស្រីលក្ខណ៍",
    phone: "011 638 905",
    job: ACCOUNTANT,
    shift: "OFFICE",
    dayOff: 7,
    hired: "2026-04-01",
    salary: 45_000,
    aba: true,
    telegram: null,
  },
  {
    n: 8,
    en: "Pich Sopheap",
    km: "ពេជ្រ សុភាព",
    phone: "017 552 903",
    job: CLEANER,
    shift: "OFFICE",
    dayOff: null,
    hired: "2027-01-04",
    salary: 25_000,
    aba: false,
    telegram: null,
    state: "STARTS_LATER",
  },
  {
    n: 9,
    en: "Heng Bopha",
    km: "ហេង បុប្ផា",
    phone: "016 220 487",
    job: CLEANER,
    shift: "OFFICE",
    dayOff: null,
    hired: "2025-06-02",
    salary: 25_000,
    aba: false,
    telegram: null,
    state: "LEFT",
    left: "2026-10-31",
  },
];

const code = (n: number) => `E-${String(n).padStart(3, "0")}`;

// HR design PR 2 (DL-356): sex, nationality and a contract for everyone; Heng Bopha (9) was
// added before 04/12/2026 and still misses her emergency contact and contract.
const FEMALE = new Set([3, 4, 7, 8, 9]);
const OLD_RECORD = 9;

function contractOf(person: Person): Employee["contract"] {
  if (person.n === OLD_RECORD) return null;
  return {
    contract_id: made("a", person.n),
    contract_type: "UDC",
    starts_on: person.hired,
    ends_on: null,
    probation_ends_on: null,
    at: at(person.hired, "09:00"),
  };
}

function employee(person: Person): Employee {
  return {
    employee_id: made("e", person.n),
    employee_code: code(person.n),
    name_en: person.en,
    name_km: person.km,
    sex: FEMALE.has(person.n) ? "FEMALE" : "MALE",
    nationality: "KH",
    contract: contractOf(person),
    missing: person.n === OLD_RECORD ? ["EMERGENCY_CONTACT", "CONTRACT"] : [],
    phone: person.phone,
    version: 3,
    user: null,
    hired_on: person.hired,
    left_on: person.left ?? null,
    state: person.state ?? "ACTIVE",
    job_title: person.job,
    shift_code: person.shift,
    usual_day_off: person.dayOff,
    pay: {
      effective_date: person.hired,
      monthly_salary_usd_cents: person.salary,
      payment_method: person.aba ? "ABA" : "CASH_USD",
      aba_account_name: person.aba ? person.en.toUpperCase() : null,
      aba_account_number: person.aba
        ? `000 ${String(person.n * 111).padStart(3, "0")} 4${String(person.n)}8`
        : null,
    },
    telegram:
      person.telegram === null
        ? []
        : [
            {
              link_id: made("b", person.n),
              telegram_user_id: 7_000_100 + person.n,
              report_role: person.telegram,
              linked_at: at("2026-11-04", "10:20"),
            },
          ],
  };
}

const EMPLOYEES = PEOPLE.map(employee);
const byNumber = (n: number): Person => {
  const found = PEOPLE.find((person) => person.n === n);
  if (found === undefined) throw new Error(`no person ${String(n)}`);
  return found;
};
const named = (n: number) => {
  const person = byNumber(n);
  return {
    employee_id: made("e", n),
    employee_code: code(n),
    name_en: person.en,
    name_km: person.km,
  };
};

/** Sok Vanna's page: a caretaker on the morning shift, with Telegram, ID, files and history. */
const VANNA_CONTRACTS: NonNullable<EmployeeDetail["contracts"]> = [
  {
    contract_id: made("a", 22),
    contract_type: "FDC",
    starts_on: "2026-01-04",
    ends_on: "2028-01-03",
    probation_ends_on: null,
    reason: "Second contract, 2 years",
    at: at("2026-01-02", "10:15"),
    by: "Owner",
  },
  {
    contract_id: made("a", 21),
    contract_type: "FDC",
    starts_on: "2025-03-03",
    ends_on: "2026-01-03",
    probation_ends_on: "2025-05-02",
    reason: "New employee",
    at: at("2025-02-24", "09:30"),
    by: "Owner",
  },
];

const VANNA: EmployeeDetail = {
  ...employee(byNumber(2)),
  contract: VANNA_CONTRACTS[0] ?? null,
  contracts: VANNA_CONTRACTS,
  emergency_contact: {
    name: "Sok Chenda",
    relation: "WIFE",
    phone: "017 555 214",
    at: at("2025-02-24", "09:30"),
  },
  can_see_salaries: true,
  history: [
    {
      event_id: made("c", 2),
      event_type: "SHIFT_CHANGE",
      effective_date: "2026-06-01",
      job_title_id: CARETAKER.id,
      job_title_en: CARETAKER.name_en,
      job_title_km: CARETAKER.name_km,
      shift_code: "MORNING",
      usual_day_off: null,
      reason: "Asked for day work",
      at: at("2026-05-25", "14:05"),
      by: "Chan Dara",
    },
    {
      event_id: made("c", 1),
      event_type: "HIRED",
      effective_date: "2025-03-03",
      job_title_id: CARETAKER.id,
      job_title_en: CARETAKER.name_en,
      job_title_km: CARETAKER.name_km,
      shift_code: "NIGHT",
      usual_day_off: null,
      reason: "New employee",
      at: at("2025-02-24", "09:30"),
      by: "Owner",
    },
  ],
  pay_history: [
    {
      pay_term_id: made("d", 2),
      effective_date: "2026-01-01",
      monthly_salary_usd_cents: 32_000,
      payment_method: "ABA",
      aba_account_name: "SOK VANNA",
      aba_account_number: "000 222 428",
      reason: "Yearly raise",
      at: at("2025-12-20", "16:40"),
      by: "Owner",
    },
    {
      pay_term_id: made("d", 1),
      effective_date: "2025-03-03",
      monthly_salary_usd_cents: 28_000,
      payment_method: "CASH_USD",
      aba_account_name: null,
      aba_account_number: null,
      reason: "New employee",
      at: at("2025-02-24", "09:30"),
      by: "Owner",
    },
  ],
  identity: {
    id_type: "NATIONAL_ID",
    id_number: "011 245 678",
    date_of_birth: "1994-06-12",
    place_of_birth: "Kandal",
    nssf_number: "1203 4455 67",
    home_address: "Village 3, Chak Angre Leu, Phnom Penh",
  },
  documents: [
    {
      document_id: made("f", 1),
      kind: "ID_CARD",
      title: "National ID card",
      original_name: "id-card-front.jpg",
      media_type: "image/jpeg",
      byte_size: 412_334,
      expires_on: "2026-12-20",
      at: at("2025-02-24", "09:32"),
    },
    {
      document_id: made("f", 2),
      kind: "CONTRACT",
      title: "Work contract 2026",
      original_name: "contract-2026.pdf",
      media_type: "application/pdf",
      byte_size: 1_204_880,
      expires_on: null,
      at: at("2026-01-02", "10:15"),
    },
  ],
  telegram_history: employee(byNumber(2)).telegram,
};

const CARD: EmployeeCard = {
  works: true,
  left_on: null,
  can_replace: true,
  cards: [
    { number: 1, since: "2026-11-10", reason: "First card", by: "Owner" },
  ],
};

const CHOICES: HrChoices = {
  today: TODAY,
  shifts: SHIFTS,
  job_titles: [MANAGER, DESK, ACCOUNTANT, TECHNICIAN, CLEANER, CARETAKER],
  free_users: [],
  next_employee_code: "E-010",
  pay_day: 5,
  loan_pct: 5000,
  is_owner: true,
  can_manage: true,
  can_see_salaries: true,
  can_change_salaries: true,
};

const REQUESTS: StaffRequest[] = [
  {
    request_id: made("g", 1),
    telegram_user_id: 7_000_210,
    given_name: "Sreymom",
    phone: "+855 96 555 0142",
    received_at: at("2026-12-03", "16:20"),
  },
];

/* ---------- Salary loans ---------- */

const loan = (
  n: number,
  person: number,
  state: Loan["state"],
  amount: number,
  repaid: number,
  extra: Partial<Loan>,
): Loan => ({
  loan_id: made("h", n),
  loan_number: `SL26${String(n).padStart(4, "0")}`,
  ...named(person),
  state,
  amount_usd_cents: amount,
  repaid_usd_cents: repaid,
  owed_usd_cents: state === "REFUSED" ? 0 : amount - repaid,
  repayment_plan: "NEXT_SALARY",
  monthly_repayment_usd_cents: null,
  payout_method: "CASH_USD",
  request_channel: "APP",
  requested_on: TODAY,
  reason: "",
  paid_on: null,
  repayments: [],
  created_at: at(TODAY, "08:00"),
  created_by: "Nget Sreyleak",
  decision: null,
  ...extra,
});

const LOANS: LoanList = {
  today: TODAY,
  loan_pct: 5000,
  open_max: 1,
  can_prepare: true,
  can_approve: true,
  loans: [
    loan(7, 5, "WAITING", 8_000, 0, {
      request_channel: "TELEGRAM",
      reason: "Motorbike repair",
      created_at: at(TODAY, "07:42"),
      created_by: "Keo Rithy",
    }),
    loan(6, 2, "APPROVED", 10_000, 0, {
      requested_on: "2026-12-02",
      reason: "School fees for my son",
      payout_method: "ABA_JOINT",
      created_at: at("2026-12-02", "09:10"),
      decision: {
        decision: "APPROVED",
        reason: null,
        own_request_note: null,
        at: at("2026-12-02", "18:30"),
        by: "Owner",
      },
    }),
    loan(5, 4, "PAID_OUT", 15_000, 5_000, {
      requested_on: "2026-10-06",
      reason: "Family medical bill",
      repayment_plan: "MONTHLY_AMOUNT",
      monthly_repayment_usd_cents: 5_000,
      paid_on: "2026-10-07",
      repayments: [
        {
          run_number: "PAY260010",
          salary_month: "2026-10-01",
          amount_usd_cents: 5_000,
        },
      ],
      created_at: at("2026-10-06", "10:05"),
      decision: {
        decision: "APPROVED",
        reason: null,
        own_request_note: null,
        at: at("2026-10-06", "17:00"),
        by: "Owner",
      },
    }),
    loan(4, 3, "REFUSED", 20_000, 0, {
      requested_on: "2026-09-14",
      reason: "New phone",
      request_channel: "TELEGRAM",
      created_at: at("2026-09-14", "21:15"),
      created_by: "Keo Sophea",
      decision: {
        decision: "REFUSED",
        reason: "More than half a month's salary",
        own_request_note: null,
        at: at("2026-09-15", "08:40"),
        by: "Owner",
      },
    }),
    loan(3, 1, "REPAID", 20_000, 20_000, {
      requested_on: "2026-08-03",
      reason: "Rent deposit",
      paid_on: "2026-08-04",
      repayments: [
        {
          run_number: "PAY260008",
          salary_month: "2026-08-01",
          amount_usd_cents: 20_000,
        },
      ],
      created_at: at("2026-08-03", "11:20"),
      decision: {
        decision: "APPROVED",
        reason: null,
        own_request_note: null,
        at: at("2026-08-03", "16:45"),
        by: "Owner",
      },
    }),
  ],
};

/* ---------- Payroll ---------- */

const WORKING = [1, 2, 3, 4, 5, 6, 7];

function person(n: number, month: string, paid: boolean): PayrollPerson {
  const who = byNumber(n);
  const lines: PayrollPerson["lines"] = [
    {
      line_id: made("i", n * 10 + 1),
      component: "BASE_SALARY",
      direction: "EARNING",
      amount_usd_cents: who.salary,
      source: "LIST",
      reason: null,
      days_worked: 30,
      days_in_month: 30,
      hours: null,
      salary_loan_id: null,
      name_en: "Salary",
      name_km: "ប្រាក់ខែ",
    },
  ];
  if (n === 2)
    lines.push({
      line_id: made("i", n * 10 + 2),
      component: "OVERTIME",
      direction: "EARNING",
      amount_usd_cents: 2_400,
      source: "ATTENDANCE",
      reason: "OT260031, OT260034",
      days_worked: null,
      days_in_month: null,
      hours: 12,
      salary_loan_id: null,
      name_en: "Overtime",
      name_km: "ម៉ោងបន្ថែម",
    });
  if (n === 4)
    lines.push({
      line_id: made("i", n * 10 + 3),
      component: "LOAN_REPAYMENT",
      direction: "DEDUCTION",
      amount_usd_cents: 5_000,
      source: "LIST",
      reason: "SL260005",
      days_worked: null,
      days_in_month: null,
      hours: null,
      salary_loan_id: made("h", 5),
      name_en: "Loan repayment",
      name_km: "សងប្រាក់កម្ចី",
    });
  if (n === 5)
    lines.push({
      line_id: made("i", n * 10 + 4),
      component: "DAYS_NOT_WORKED",
      direction: "DEDUCTION",
      amount_usd_cents: 833,
      source: "ATTENDANCE",
      reason: "1 day absent",
      days_worked: 29,
      days_in_month: 30,
      hours: null,
      salary_loan_id: null,
      name_en: "Days not worked",
      name_km: "ថ្ងៃមិនបានធ្វើការ",
    });
  const earnings = lines
    .filter((line) => line.direction === "EARNING")
    .reduce((sum, line) => sum + line.amount_usd_cents, 0);
  const deductions = lines
    .filter((line) => line.direction === "DEDUCTION")
    .reduce((sum, line) => sum + line.amount_usd_cents, 0);
  const net = earnings - deductions;
  return {
    ...named(n),
    payment_method: who.aba ? "ABA" : "CASH_USD",
    aba_account_name: who.aba ? who.en.toUpperCase() : null,
    aba_account_number: who.aba
      ? `000 ${String(n * 111).padStart(3, "0")} 4${String(n)}8`
      : null,
    lines,
    earnings_usd_cents: earnings,
    deductions_usd_cents: deductions,
    net_pay_usd_cents: net,
    payslip: paid
      ? {
          payslip_id: made("j", n),
          entry_id: null,
          earnings_usd_cents: earnings,
          deductions_usd_cents: deductions,
          net_pay_usd_cents: net,
          payment: {
            payment_id: made("k", n),
            paid_on: `${month.slice(0, 8)}05`,
            method: who.aba ? "ABA_JOINT" : "CASH_USD",
            amount_usd_cents: net,
            bank_reference: who.aba
              ? `FT2611${String(n).padStart(4, "0")}`
              : null,
            own_request_note: null,
          },
        }
      : null,
  };
}

function run(
  n: number,
  month: string,
  payDate: string,
  state: PayrollRun["state"],
  paid: boolean,
): PayrollDetail {
  const people = WORKING.map((one) => person(one, payDate, paid));
  const sum = (key: "earnings_usd_cents" | "deductions_usd_cents") =>
    people.reduce((total, one) => total + one[key], 0);
  const events: PayrollRun["events"] = [
    {
      event_type: "LIST_MADE",
      reason: null,
      own_request_note: null,
      at: at(`${payDate.slice(0, 8)}01`, "08:00"),
      by: "Nget Sreyleak",
    },
    {
      event_type: "SENT_FOR_APPROVAL",
      reason: null,
      own_request_note: null,
      at: at(`${payDate.slice(0, 8)}02`, "15:20"),
      by: "Nget Sreyleak",
    },
  ];
  if (state === "APPROVED")
    events.push({
      event_type: "APPROVED",
      reason: null,
      own_request_note: null,
      at: at(`${payDate.slice(0, 8)}03`, "19:05"),
      by: "Owner",
    });
  return {
    run_id: made("m", n),
    run_number: `PAY26${String(n).padStart(4, "0")}`,
    salary_month: month,
    run_kind: "REGULAR",
    corrects_run_id: null,
    pay_date: payDate,
    state,
    events,
    earnings_usd_cents: sum("earnings_usd_cents"),
    deductions_usd_cents: sum("deductions_usd_cents"),
    net_pay_usd_cents: sum("earnings_usd_cents") - sum("deductions_usd_cents"),
    people,
  };
}

const NOVEMBER = run(
  11,
  "2026-11-01",
  "2026-12-05",
  "SENT_FOR_APPROVAL",
  false,
);
const RUNS = [
  NOVEMBER,
  run(10, "2026-10-01", "2026-11-05", "APPROVED", true),
  run(9, "2026-09-01", "2026-10-05", "APPROVED", true),
  run(8, "2026-08-01", "2026-09-05", "APPROVED", true),
];

const PAYROLLS: PayrollList = {
  runs: RUNS.map((one): PayrollRun => {
    const head: Partial<PayrollDetail> = { ...one };
    delete head.people;
    return head as PayrollRun;
  }),
  today: TODAY,
  pay_day: 5,
  next_month: "2026-11-01",
  components: [
    ["BASE_SALARY", "EARNING", "Salary", "ប្រាក់ខែ"],
    ["OVERTIME", "EARNING", "Overtime", "ម៉ោងបន្ថែម"],
    ["BONUS", "EARNING", "Bonus", "ប្រាក់រង្វាន់"],
    ["OTHER_PLUS", "EARNING", "Other plus", "បន្ថែមផ្សេងៗ"],
    ["DAYS_NOT_WORKED", "DEDUCTION", "Days not worked", "ថ្ងៃមិនបានធ្វើការ"],
    ["OTHER_MINUS", "DEDUCTION", "Other minus", "កាត់ផ្សេងៗ"],
    ["LOAN_REPAYMENT", "DEDUCTION", "Loan repayment", "សងប្រាក់កម្ចី"],
  ].map(([componentCode, direction, en, km]) => ({
    code: componentCode ?? "",
    direction: direction === "EARNING" ? "EARNING" : "DEDUCTION",
    in_use: true,
    name_en: en ?? "",
    name_km: km ?? "",
  })),
  can_prepare: true,
  can_approve: true,
  can_pay: true,
};

/* ---------- Attendance ---------- */

type DayFacts = Omit<DayLine, "state" | "absent">;

/** Where a person stands today, as app.hr_day_standing reads it at 09:15 (DL-388). */
function standingOf(one: DayFacts): Pick<DayLine, "state" | "absent"> {
  const shift = one.shift_code ?? one.planned_shift;
  const starts = SHIFTS.find((item) => item.code === shift)?.starts_at ?? null;
  const state: DayLine["state"] =
    one.status === "DAY_OFF" || (one.status === null && one.day_off)
      ? "DAY_OFF"
      : one.status?.startsWith("LEAVE") === true
        ? "LEAVE"
        : one.status === "ABSENT"
          ? "ABSENT"
          : one.status === "WORKED"
            ? (one.late_minutes ?? 0) > 0
              ? "LATE"
              : "IN"
            : starts !== null && starts <= "09:15"
              ? "NOT_IN"
              : "LATER";
  return { state, absent: state === "NOT_IN" || state === "ABSENT" };
}

const line = (n: number, extra: Partial<DayFacts> = {}): DayLine => {
  const who = byNumber(n);
  const facts: DayFacts = {
    ...named(n),
    job_en: who.job.name_en,
    job_km: who.job.name_km,
    uses_shifts: who.job.uses_shifts === true,
    planned_shift: who.shift,
    day_off: false,
    entry_id: null,
    shift_code: null,
    status: null,
    check_in_at: null,
    check_out_at: null,
    source: null,
    reason: null,
    fixed: false,
    late_minutes: null,
    no_check_out: null,
    scans: [],
    ...extra,
  };
  return { ...facts, ...standingOf(facts) };
};

const scan = (
  n: number,
  time: string,
  extra: Partial<DayLine["scans"][number]> = {},
): DayLine["scans"][number] => ({
  scan_id: made("n", n),
  direction: "IN",
  method: "PHONE",
  place_en: "Office",
  place_km: "ការិយាល័យ",
  scanned_at: at(TODAY, time),
  distance_m: 12,
  needs_check: false,
  accepted: false,
  card_reason: null,
  card_reason_text: null,
  has_photo: false,
  scanned_by_en: null,
  scanned_by_km: null,
  ...extra,
});

const DAY: AttendanceDay = {
  day: TODAY,
  today: TODAY,
  // Keo Rithy (5): office hours from 07:00 and no clock-in.
  absent_today: 1,
  locked: false,
  can_manage: true,
  shifts: SHIFTS,
  people: [
    line(1, {
      entry_id: made("o", 1),
      shift_code: "OFFICE",
      status: "WORKED",
      check_in_at: at(TODAY, "07:05"),
      source: "QR_PHONE",
      late_minutes: 5,
      scans: [scan(1, "07:05")],
    }),
    line(2, {
      entry_id: made("o", 2),
      shift_code: "MORNING",
      status: "WORKED",
      check_in_at: at(TODAY, "06:24"),
      source: "QR_CARD",
      late_minutes: 0,
      scans: [
        scan(2, "06:24", {
          method: "CARD",
          place_en: "Gate",
          place_km: "ច្រកទ្វារ",
        }),
      ],
    }),
    line(3),
    line(4, {
      entry_id: made("o", 4),
      shift_code: "OFFICE",
      status: "WORKED",
      check_in_at: at(TODAY, "07:25"),
      source: "QR_PHONE",
      late_minutes: 25,
      scans: [scan(4, "07:25", { distance_m: 240, needs_check: true })],
    }),
    line(5),
    line(6, {
      entry_id: made("o", 6),
      shift_code: "OFFICE",
      status: "LEAVE_SICK",
      source: "MANUAL",
      reason: "Fever, called at 06:40",
    }),
    line(7, {
      entry_id: made("o", 7),
      shift_code: "OFFICE",
      status: "WORKED",
      check_in_at: at(TODAY, "06:52"),
      source: "QR_PHONE",
      late_minutes: 0,
      scans: [scan(7, "06:52")],
    }),
  ],
};

const MONDAY = "2026-11-30";
const WEEK_DAYS = [
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
].concat(["2026-12-04", "2026-12-05", "2026-12-06"]);

function weekOf(
  n: number,
  offOn: number[],
  shift: ShiftCode,
): AttendanceWeek["people"][number] {
  const who = byNumber(n);
  const monthly = who.job.days_off_per_month ?? null;
  return {
    ...named(n),
    uses_shifts: who.job.uses_shifts === true,
    days_off_per_month: monthly,
    ...(monthly === null
      ? {}
      : {
          month_days_off: [
            { month: "2026-11-01", planned: 2 },
            { month: "2026-12-01", planned: offOn.length },
          ],
        }),
    days: WEEK_DAYS.map((day, index) => ({
      work_date: day,
      works: true,
      shift_code: offOn.includes(index) ? null : shift,
      day_off: offOn.includes(index),
      planned: offOn.includes(index) && monthly !== null,
    })),
  };
}

const WEEK: AttendanceWeek = {
  monday: MONDAY,
  days_off_per_week: 1,
  people: [
    weekOf(1, [6], "OFFICE"),
    weekOf(2, [3], "MORNING"),
    weekOf(3, [], "NIGHT"),
    // Lim Sreypov swapped her Sunday: no day off this week, so the plan warns.
    weekOf(4, [], "OFFICE"),
    weekOf(5, [5], "OFFICE"),
    weekOf(6, [6], "OFFICE"),
    weekOf(7, [6], "OFFICE"),
  ],
};

const MONTH: AttendanceMonth = {
  month: "2026-12-01",
  locked: false,
  people: WORKING.map((n) => ({
    ...named(n),
    days_worked: n === 6 ? 3 : 4,
    times_late: n === 1 || n === 4 ? 1 : 0,
    days_absent: 0,
    leave_annual: 0,
    leave_sick: n === 6 ? 1 : 0,
    leave_unpaid: 0,
    days_off: 0,
    no_entry: n === 3 || n === 5 ? 1 : 0,
    no_check_out: 0,
    overtime_hours: n === 2 ? 3 : 0,
    overtime_night_hours: 0,
  })),
};

// HR design 4 (DL-360): last month on an employee's Attendance tab, closed and full.
const LAST_MONTH: AttendanceMonth = {
  month: "2026-11-01",
  locked: true,
  people: WORKING.map((n) => ({
    ...named(n),
    days_worked: n === 6 ? 22 : 24,
    times_late: n === 2 ? 2 : n === 4 ? 1 : 0,
    days_absent: n === 5 ? 1 : 0,
    leave_annual: n === 3 ? 2 : 0,
    leave_sick: 0,
    leave_unpaid: 0,
    days_off: 4,
    no_entry: 0,
    no_check_out: n === 2 ? 1 : 0,
    overtime_hours: n === 2 ? 6 : 0,
    overtime_night_hours: 0,
  })),
};

const OVERTIME: OvertimeList = {
  month: "2026-12-01",
  can_request: true,
  can_approve: true,
  requests: [
    {
      request_id: made("p", 1),
      overtime_number: "OT260035",
      ...named(2),
      work_date: "2026-12-05",
      starts_at: "15:30",
      ends_at: "18:30",
      reason: "Water tank cleaning",
      normal_hours: 3,
      night_hours: 0,
      asked_by: "Chan Dara",
      asked_at: at("2026-12-03", "16:05"),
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
      place_id: made("q", 1),
      code: "OFFICE",
      name_en: "Office",
      name_km: "ការិយាល័យ",
      latitude: 11.5449,
      longitude: 104.8922,
      pin_set_at: at("2026-11-02", "09:00"),
      qr_made_at: at("2026-11-02", "09:05"),
      qr_count: 1,
    },
    {
      place_id: made("q", 2),
      code: "GATE",
      name_en: "Gate",
      name_km: "ច្រកទ្វារ",
      latitude: 11.5451,
      longitude: 104.8919,
      pin_set_at: at("2026-11-02", "09:10"),
      qr_made_at: at("2026-11-02", "09:12"),
      qr_count: 1,
    },
  ],
};

/* ---------- The file ---------- */

/* ---------- HR overview (DL-355, DL-358) ---------- */

/** Today's line of a person on the daily sheet, read as app.hr_overview reads it (09:15). */
function todayOf(one: DayLine): TodayLine {
  const shift = one.shift_code ?? one.planned_shift;
  const starts = SHIFTS.find((item) => item.code === shift)?.starts_at ?? null;
  return {
    employee_id: one.employee_id,
    employee_code: one.employee_code,
    name_en: one.name_en,
    name_km: one.name_km,
    job_en: one.job_en,
    job_km: one.job_km,
    shift_code: shift,
    starts_at: starts,
    late_minutes: one.late_minutes,
    state: one.state,
    absent: one.absent,
  };
}

const openLoans = LOANS.loans.filter((one) => one.state === "PAID_OUT");
const waitingLoans = (state: Loan["state"]) =>
  LOANS.loans.filter((one) => one.state === state);
const loanLine = (
  kind: "LOAN_APPROVE" | "LOAN_PAY_OUT",
  state: Loan["state"],
) => ({
  kind,
  count: waitingLoans(state).length,
  amount_usd_cents: waitingLoans(state).reduce(
    (total, one) => total + one.amount_usd_cents,
    0,
  ),
  people: waitingLoans(state)
    .slice(0, 3)
    .map((one) => ({
      name_en: one.name_en,
      name_km: one.name_km,
      amount_usd_cents: one.amount_usd_cents,
    })),
});
const toCheck = DAY.people.filter((one) =>
  one.scans.some((item) => item.needs_check),
);
const firstOvertime = OVERTIME.requests[0];
const novemberHead: Partial<PayrollDetail> = { ...NOVEMBER };
delete novemberHead.people;

const OVERVIEW: HrOverview = {
  today: TODAY,
  can_add_employee: true,
  needs: [
    {
      kind: "STAFF_REQUEST",
      count: REQUESTS.length,
      given_name: REQUESTS[0]?.given_name ?? null,
      at: REQUESTS[0]?.received_at ?? null,
    },
    loanLine("LOAN_APPROVE", "WAITING"),
    loanLine("LOAN_PAY_OUT", "APPROVED"),
    {
      kind: "OVERTIME",
      count: OVERTIME.requests.filter((one) => one.decision === null).length,
      first:
        firstOvertime === undefined
          ? null
          : {
              name_en: firstOvertime.name_en,
              name_km: firstOvertime.name_km,
              work_date: firstOvertime.work_date,
              starts_at: at(firstOvertime.work_date, firstOvertime.starts_at),
              ends_at: at(firstOvertime.work_date, firstOvertime.ends_at),
            },
    },
    {
      kind: "SCAN_CHECK",
      count: toCheck.length,
      first:
        toCheck[0] === undefined
          ? null
          : {
              name_en: toCheck[0].name_en,
              name_km: toCheck[0].name_km,
              day: TODAY,
            },
    },
    {
      kind: "PAYROLL",
      count: 1,
      step: "APPROVE",
      state: NOVEMBER.state,
      run_id: NOVEMBER.run_id,
      run_number: NOVEMBER.run_number,
      salary_month: NOVEMBER.salary_month,
      run_kind: NOVEMBER.run_kind,
      pay_date: NOVEMBER.pay_date,
      last_by: NOVEMBER.events.at(-1)?.by ?? null,
      last_at: NOVEMBER.events.at(-1)?.at ?? null,
      people: NOVEMBER.people.length,
      paid: 0,
    },
  ],
  today_sheet: DAY.people.map(todayOf),
  absent_today: DAY.people.filter((one) => one.absent).length,
  pay: {
    pay_day: NOVEMBER.pay_date,
    salary_month: NOVEMBER.salary_month,
    payroll: {
      ...(novemberHead as PayrollRun),
      people: NOVEMBER.people.length,
      paid: 0,
    },
    open_loans: openLoans.length,
    owed_usd_cents: openLoans.reduce(
      (total, one) => total + one.owed_usd_cents,
      0,
    ),
  },
  // The next 30 days (to 03/01/2027): Sok Vanna's ID card (her page shows it too) and two
  // birthdays, with this year's date only (DL-358). Pich Sopheap starts on 04/01, one day after.
  coming_up: [
    { day: "2026-12-11", kind: "BIRTHDAY" as const, ...named(7) },
    {
      day: "2026-12-20",
      kind: "FILE_EXPIRES" as const,
      ...named(2),
      title: "National ID card",
      document_kind: "ID_CARD",
    },
    { day: "2026-12-27", kind: "BIRTHDAY" as const, ...named(5) },
  ],
};

const ANSWERS: [string, unknown][] = [
  [`${HR}/overview`, OVERVIEW],
  [`${HR}/employees`, EMPLOYEES],
  [`${HR}/employees/${VANNA.employee_id}`, VANNA],
  [`${HR}/employees/${VANNA.employee_id}/card`, CARD],
  [`${HR}/choices`, CHOICES],
  [`${HR}/staff-requests`, REQUESTS],
  [`${HR}/loans`, LOANS],
  [`${HR}/payrolls`, PAYROLLS],
  ...RUNS.map((one): [string, unknown] => [
    `${HR}/payrolls/${one.run_id}`,
    one,
  ]),
  [`${HR}/attendance/day`, DAY],
  [`${HR}/attendance/week`, WEEK],
  [`${HR}/attendance/month`, MONTH],
  // Asked for by its month, so it comes after this month's answer (the first answer of a
  // plain address wins).
  [`${HR}/attendance/month?month=2026-11-01`, LAST_MONTH],
  [`${HR}/overtime`, OVERTIME],
  [`${HR}/attendance/places`, PLACES],
];

interface HarEntry {
  request: { method: string; url: string };
  response: { content: { text?: string } };
}

const admin = JSON.parse(
  readFileSync(join(HERE, "fixtures", "administration.har.json"), "utf8"),
) as { log: { entries: HarEntry[] } };
const boot = BOOT.map((path) => {
  const found = admin.log.entries.find(
    (entry) => new URL(entry.request.url).pathname === path,
  );
  if (found === undefined) throw new Error(`no sign-in answer for ${path}`);
  return found;
});

const entry = (path: string, data: unknown) => ({
  startedDateTime: STAMP,
  time: 1,
  request: {
    method: "GET",
    url: `${ORIGIN}${path}`,
    httpVersion: "HTTP/1.1",
    headers: [],
    queryString: [],
    cookies: [],
    headersSize: -1,
    bodySize: 0,
  },
  response: {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [],
    cookies: [],
    content: {
      size: -1,
      mimeType: "application/json",
      text: JSON.stringify({ data, meta: { request_id: made("r", 1) } }),
    },
    redirectURL: "",
    headersSize: -1,
    bodySize: -1,
  },
  cache: {},
  timings: { send: 0, wait: 1, receive: 0 },
});

const har = {
  log: {
    version: "1.2",
    creator: { name: "e2e/make_hr_fixture.ts", version: "1" },
    entries: [...boot, ...ANSWERS.map(([path, data]) => entry(path, data))],
  },
};

writeFileSync(
  join(HERE, "fixtures", "hr.har.json"),
  `${JSON.stringify(har, null, 2)}\n`,
);
