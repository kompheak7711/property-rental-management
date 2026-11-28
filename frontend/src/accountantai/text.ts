// Accountant AI step 6 (DL-281): the words of the settings tab and the history page, from the
// phase 4 mock-up. All Khmer here is new and needs the native check.

import type { Language } from "../signInText";

const TEXT = {
  aa_card_title: ["Accountant AI", "AI គណនេយ្យករ"],
  aa_card_sub: [
    "Only the Owner sees this tab. Changes take effect at once.",
    "មានតែម្ចាស់ទេដែលឃើញផ្ទាំងនេះ។ ការផ្លាស់ប្ដូរមានប្រសិទ្ធភាពភ្លាមៗ។",
  ],
  aa_on: ["Accountant AI on", "បើក AI គណនេយ្យករ"],
  aa_on_help: [
    "On: Read the bill shows on the Expense forms, the night check adds the AI checks, and closed months get a note.",
    "បើក៖ ប៊ូតុងអានវិក្កយបត្របង្ហាញលើទម្រង់ចំណាយ ការពិនិត្យពេលយប់បន្ថែមការពិនិត្យ AI ហើយខែដែលបានបិទទទួលបានកំណត់ចំណាំ។",
  ],
  aa_off_help: [
    "Off: no AI. Bills are typed by hand, the night check runs the simple checks only and no month note is written.",
    "បិទ៖ គ្មាន AI ទេ។ វិក្កយបត្រត្រូវវាយដោយដៃ ការពិនិត្យពេលយប់ធ្វើតែការពិនិត្យសាមញ្ញ ហើយមិនសរសេរកំណត់ចំណាំប្រចាំខែទេ។",
  ],
  aa_limit: ["Monthly AI cost limit", "កម្រិតថ្លៃ AI ប្រចាំខែ"],
  aa_used: [
    "Used this month: {0} ({1}%). The AI Manager bot warns you at 80% and 100%.",
    "ប្រើខែនេះ៖ {0} ({1}%)។ បូតអ្នកគ្រប់គ្រង AI ព្រមានអ្នកនៅ 80% និង 100%។",
  ],
  aa_reason: ["Reason for the change", "មូលហេតុនៃការផ្លាស់ប្ដូរ"],
  aa_required: ["Required", "ត្រូវការ"],
  aa_save: ["Save", "រក្សាទុក"],
  aa_saving: ["Saving…", "កំពុងរក្សាទុក…"],
  aa_saved_on: [
    "Saved. The Accountant AI is on.",
    "បានរក្សាទុក។ AI គណនេយ្យករបានបើក។",
  ],
  aa_saved_off: [
    "Saved. The Accountant AI is off.",
    "បានរក្សាទុក។ AI គណនេយ្យករបានបិទ។",
  ],
  aa_bad_money: [
    "Type an amount from 0.00 to 1000.00, like 20.00.",
    "សូមវាយចំនួនពី 0.00 ដល់ 1000.00 ដូចជា 20.00។",
  ],
  aa_need_reason: [
    "Write why you make this change.",
    "សូមសរសេរមូលហេតុនៃការផ្លាស់ប្ដូរនេះ។",
  ],
  aa_invalid: [
    "Check the values: one is outside what the app allows.",
    "សូមពិនិត្យតម្លៃ៖ មួយនៅក្រៅអ្វីដែលកម្មវិធីអនុញ្ញាត។",
  ],
  aa_changed: [
    "Someone saved these settings first. The newest ones are shown; save again.",
    "មានគេរក្សាទុកមុន។ កំពុងបង្ហាញការកំណត់ថ្មីបំផុត សូមរក្សាទុកម្ដងទៀត។",
  ],
  aa_failed: [
    "The Accountant AI could not be read or saved. Try again.",
    "មិនអាចអាន ឬរក្សាទុក AI គណនេយ្យករបានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  aa_forbidden: [
    "You do not have the right to see this.",
    "អ្នកមិនមានសិទ្ធិមើលនេះទេ។",
  ],
  aa_loading: ["Loading…", "កំពុងផ្ទុក…"],
  aa_retry: ["Try again", "ព្យាយាមម្ដងទៀត"],
  ah_sub: [
    "Every reading, check and note, newest first. Owner only. Read only. Kept 12 months.",
    "ការអាន ការពិនិត្យ និងកំណត់ចំណាំទាំងអស់ ថ្មីបំផុតមុន។ តែម្ចាស់។ អានបានតែប៉ុណ្ណោះ។ រក្សាទុក ១២ ខែ។",
  ],
  ah_job: ["Job", "ការងារ"],
  ah_all: ["All jobs", "ការងារទាំងអស់"],
  ah_when: ["Date and time", "កាលបរិច្ឆេទ និងម៉ោង"],
  ah_who: ["Who", "អ្នកណា"],
  ah_did: ["What the AI did", "អ្វីដែល AI បានធ្វើ"],
  ah_result: ["Result", "លទ្ធផល"],
  ah_cost: ["Cost", "ថ្លៃ"],
  ah_app: ["App", "កម្មវិធី"],
  ah_none: [
    "No Accountant AI work in the last 12 months.",
    "គ្មានការងាររបស់ AI គណនេយ្យករក្នុង ១២ ខែចុងក្រោយទេ។",
  ],
  ah_none_job: [
    "Nothing for this job in the last 12 months.",
    "គ្មានអ្វីសម្រាប់ការងារនេះក្នុង ១២ ខែចុងក្រោយទេ។",
  ],
  ah_more: ["Show older", "បង្ហាញចាស់ជាងនេះ"],
  job_READ_BILL: ["Read the bill", "អានវិក្កយបត្រ"],
  job_BOOKS_CHECK: ["Books check", "ពិនិត្យសៀវភៅបញ្ជី"],
  job_MONTH_NOTE: ["Month note", "កំណត់ចំណាំប្រចាំខែ"],
  // Read the bill.
  rb_read: ["Read {0} fields from a bill", "បានអាន {0} ចំណុចពីវិក្កយបត្រ"],
  rb_read_from: [
    "Read {0} fields from a {1} bill",
    "បានអាន {0} ចំណុចពីវិក្កយបត្រ {1}",
  ],
  rb_riel: ["{0} riel", "{0} រៀល"],
  rb_unreadable: [
    "Could not read the photo ({0})",
    "មិនអាចអានរូបថតបានទេ ({0})",
  ],
  rb_why_BLURRED: ["blurred", "មិនច្បាស់"],
  rb_why_NOT_A_BILL: ["not a bill", "មិនមែនវិក្កយបត្រ"],
  rb_why_TWO_TOTALS: ["two totals", "មានសរុបពីរ"],
  rb_why_OTHER: ["other", "ផ្សេងទៀត"],
  rb_failed: [
    "The AI could not read it this time",
    "AI មិនអាចអានវាបានលើកនេះទេ",
  ],
  rb_limit: [
    "Not read: the month's AI limit was reached",
    "មិនបានអាន៖ ដល់កម្រិត AI ប្រចាំខែហើយ",
  ],
  rb_off: [
    "Not read: the Accountant AI was off",
    "មិនបានអាន៖ AI គណនេយ្យករត្រូវបានបិទ",
  ],
  rb_reading: ["Reading now", "កំពុងអាន"],
  rb_sent: ["Sent with {0}", "បានផ្ញើជាមួយ {0}"],
  rb_not_sent: ["Not on a record yet", "មិនទាន់នៅលើកំណត់ត្រាទេ"],
  // Books check.
  bc_did: [
    "Night check: {0} to fix, {1} to check, {2} for your information",
    "ការពិនិត្យពេលយប់៖ {0} ត្រូវកែ {1} ត្រូវពិនិត្យ {2} សម្រាប់ព័ត៌មាន",
  ],
  bc_reasons: [
    "The AI wrote {0} of {1} reasons for unusual amounts",
    "AI បានសរសេរមូលហេតុ {0} ក្នុងចំណោម {1} សម្រាប់ចំនួនខុសធម្មតា",
  ],
  bc_nothing: [
    "No unusual amount to ask about",
    "គ្មានចំនួនខុសធម្មតាដែលត្រូវសួរទេ",
  ],
  bc_off: [
    "Simple checks only: the Accountant AI was off",
    "តែការពិនិត្យសាមញ្ញ៖ AI គណនេយ្យករត្រូវបានបិទ",
  ],
  bc_limit: [
    "Simple checks only: the month's AI limit was reached",
    "តែការពិនិត្យសាមញ្ញ៖ ដល់កម្រិត AI ប្រចាំខែហើយ",
  ],
  bc_failed: [
    "The AI reasons were not written this time",
    "មូលហេតុរបស់ AI មិនត្រូវបានសរសេរលើកនេះទេ",
  ],
  bc_asking: ["Asking the AI now", "កំពុងសួរ AI"],
  // Month note.
  mn_did: ["Note for {0}, try {1}", "កំណត់ចំណាំសម្រាប់ {0} លើកទី {1}"],
  mn_did_words: [
    "Note for {0}, try {1}, {2} words",
    "កំណត់ចំណាំសម្រាប់ {0} លើកទី {1} {2} ពាក្យ",
  ],
  mn_shown: [
    "Shown; all {0} numbers match",
    "បានបង្ហាញ៖ លេខទាំង {0} ត្រូវគ្នា",
  ],
  mn_wrong: [
    "Stopped: it wrote {0}, which did not match",
    "បានបញ្ឈប់៖ វាបានសរសេរ {0} ដែលមិនត្រូវគ្នា",
  ],
  mn_long: ["Stopped: longer than 200 words", "បានបញ្ឈប់៖ វែងជាង ២០០ ពាក្យ"],
  mn_off: [
    "Not written: the Accountant AI was off",
    "មិនបានសរសេរ៖ AI គណនេយ្យករត្រូវបានបិទ",
  ],
  mn_limit: [
    "Not written: the month's AI limit was reached",
    "មិនបានសរសេរ៖ ដល់កម្រិត AI ប្រចាំខែហើយ",
  ],
  mn_failed: [
    "The AI could not write it this time",
    "AI មិនអាចសរសេរវាបានលើកនេះទេ",
  ],
  mn_writing: ["Writing now", "កំពុងសរសេរ"],
} as const satisfies Record<string, readonly [string, string]>;

export type AccountantTextKey = keyof typeof TEXT;

export function hasAccountantText(key: string): key is AccountantTextKey {
  return Object.hasOwn(TEXT, key);
}

/** The words for `key`, with {0}, {1} … filled in. */
export function aat(
  language: Language,
  key: AccountantTextKey,
  ...values: (string | number)[]
): string {
  const text: string = TEXT[key][language === "km" ? 1 : 0];
  return text.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}
