// Tenant helper step 6 (DL-274): the words of the settings tab, the history page and the
// "From Tenant helper" mark, from the phase 4 mock-up. All Khmer here is new and needs the
// native check.

import type { Language } from "../signInText";

const TEXT = {
  th_tab: ["Tenant helper", "ជំនួយការ AI អ្នកជួល"],
  th_card_title: ["Tenant helper", "ជំនួយការ AI អ្នកជួល"],
  th_card_sub: [
    "Only the Owner sees this tab. Changes take effect at once.",
    "មានតែម្ចាស់ទេដែលឃើញផ្ទាំងនេះ។ ការផ្លាស់ប្ដូរមានប្រសិទ្ធភាពភ្លាមៗ។",
  ],
  th_on: ["Tenant helper on", "បើកជំនួយការ AI អ្នកជួល"],
  th_on_help: [
    "On: linked tenants can type questions and the AI answers from the app.",
    "បើក៖ អ្នកជួលដែលបានភ្ជាប់អាចវាយសំណួរ ហើយ AI ឆ្លើយពីកម្មវិធី។",
  ],
  th_off_help: [
    "Off: the Tenant bot works exactly as today. Typed text shows the menu.",
    "បិទ៖ បូតអ្នកជួលដំណើរការដូចសព្វថ្ងៃ។ អក្សរដែលវាយបង្ហាញម៉ឺនុយ។",
  ],
  th_limit: ["Monthly AI cost limit", "កម្រិតថ្លៃ AI ប្រចាំខែ"],
  th_used: [
    "Used this month: {0} ({1}%). The AI Manager bot warns you at 80%.",
    "ប្រើខែនេះ៖ {0} ({1}%)។ បូតអ្នកគ្រប់គ្រង AI ព្រមានអ្នកនៅ 80%។",
  ],
  th_per_day: [
    "AI answers per tenant per day",
    "ចម្លើយ AI ក្នុងមួយអ្នកជួល ក្នុងមួយថ្ងៃ",
  ],
  th_per_day_help: [
    "After this, the tenant gets the menu buttons only until the next day.",
    "បន្ទាប់ពីនេះ អ្នកជួលទទួលបានតែប៊ូតុងម៉ឺនុយ រហូតដល់ថ្ងៃបន្ទាប់។",
  ],
  th_reason: ["Reason for the change", "មូលហេតុនៃការផ្លាស់ប្ដូរ"],
  th_required: ["Required", "ត្រូវការ"],
  th_save: ["Save", "រក្សាទុក"],
  th_saving: ["Saving…", "កំពុងរក្សាទុក…"],
  th_saved_on: [
    "Saved. The Tenant helper is on.",
    "បានរក្សាទុក។ ជំនួយការ AI អ្នកជួលបានបើក។",
  ],
  th_saved_off: [
    "Saved. The Tenant helper is off. The bot works as today.",
    "បានរក្សាទុក។ ជំនួយការ AI អ្នកជួលបានបិទ។ បូតដំណើរការដូចសព្វថ្ងៃ។",
  ],
  th_bad_money: ["Type an amount like 30.00.", "សូមវាយចំនួនដូចជា 30.00។"],
  th_bad_count: [
    "Type a whole number from 1 to 200.",
    "សូមវាយលេខគត់ពី 1 ដល់ 200។",
  ],
  th_need_reason: [
    "Write why you make this change.",
    "សូមសរសេរមូលហេតុនៃការផ្លាស់ប្ដូរនេះ។",
  ],
  th_invalid: [
    "Check the values: one is outside what the app allows.",
    "សូមពិនិត្យតម្លៃ៖ មួយនៅក្រៅអ្វីដែលកម្មវិធីអនុញ្ញាត។",
  ],
  th_changed: [
    "Someone saved these settings first. The newest ones are shown; save again.",
    "មានគេរក្សាទុកមុន។ កំពុងបង្ហាញការកំណត់ថ្មីបំផុត សូមរក្សាទុកម្ដងទៀត។",
  ],
  th_failed: [
    "The Tenant helper could not be read or saved. Try again.",
    "មិនអាចអាន ឬរក្សាទុកជំនួយការ AI អ្នកជួលបានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  th_forbidden: [
    "You do not have the right to see this.",
    "អ្នកមិនមានសិទ្ធិមើលនេះទេ។",
  ],
  th_loading: ["Loading…", "កំពុងផ្ទុក…"],
  th_retry: ["Try again", "ព្យាយាមម្ដងទៀត"],
  hh_sub: [
    "Every AI chat, newest first. Owner and Manager. Read only.",
    "ការជជែក AI ទាំងអស់ ថ្មីបំផុតមុន។ ម្ចាស់ និងអ្នកគ្រប់គ្រង។ អានបានតែប៉ុណ្ណោះ។",
  ],
  hh_unit: ["Unit", "បន្ទប់"],
  hh_all_units: ["All Units", "បន្ទប់ទាំងអស់"],
  hh_when: ["Date and time", "កាលបរិច្ឆេទ និងម៉ោង"],
  hh_tenant: ["Tenant", "អ្នកជួល"],
  hh_question: ["Question", "សំណួរ"],
  hh_answer: ["AI answer", "ចម្លើយ AI"],
  hh_marks: ["Marks", "សញ្ញា"],
  hh_cost: ["Cost", "ថ្លៃ"],
  hh_none: ["No chats yet.", "មិនទាន់មានការជជែកទេ។"],
  hh_none_unit: ["No chats for this Unit.", "គ្មានការជជែកសម្រាប់បន្ទប់នេះទេ។"],
  hh_more: ["Show older", "បង្ហាញចាស់ជាងនេះ"],
  hh_no_answer: ["No answer yet", "មិនទាន់មានចម្លើយ"],
  m_filled: ["Problem report filled", "បានបំពេញរបាយការណ៍បញ្ហា"],
  m_sent: ["Sent: {0}", "បានផ្ញើ៖ {0}"],
  m_not_sent: ["Not sent", "មិនបានផ្ញើ"],
  m_waiting_send: ["Waiting for Send", "កំពុងរង់ចាំការផ្ញើ"],
  m_urgent: ["Urgent", "បន្ទាន់"],
  m_passed: ["Passed to office: {0}", "បានបញ្ជូនទៅការិយាល័យ៖ {0}"],
  m_limit: ["Limit reached", "ដល់កម្រិត"],
  from_helper: ["From Tenant helper", "ពីជំនួយការ AI អ្នកជួល"],
  ai_summary: ["AI summary: {0}", "សេចក្ដីសង្ខេប AI៖ {0}"],
  r_NOT_KNOWN: ["AI did not know", "AI មិនដឹង"],
  r_COMPLAINT: ["Complaint", "ពាក្យបណ្ដឹង"],
  r_MONEY_DISPUTE: ["Money dispute", "វិវាទប្រាក់"],
  r_LEGAL: ["Legal question", "សំណួរច្បាប់"],
  r_MOVING_OUT: ["Moving out early", "ចាកចេញមុនកាលកំណត់"],
  r_ANGRY: ["Angry message", "សារខឹង"],
  r_ASKED_FOR_PERSON: ["Asked for a person", "សុំនិយាយជាមួយមនុស្ស"],
  r_TOO_OLD: ["Waited over 12 hours", "រង់ចាំលើស 12 ម៉ោង"],
  r_LEASE_ENDED: ["Lease ended", "កិច្ចសន្យាបានបញ្ចប់"],
} as const satisfies Record<string, readonly [string, string]>;

export type HelperTextKey = keyof typeof TEXT;

/** The words for `key`, with {0}, {1} … filled in. */
export function tht(
  language: Language,
  key: HelperTextKey,
  ...values: (string | number)[]
): string {
  const text: string = TEXT[key][language === "km" ? 1 : 0];
  return text.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}
