// AI Manager step 3 (DL-263): the words of the settings card and the history page, from the
// phase 4 mock-up. All Khmer here is new and needs the native check.

import type { Language } from "../signInText";

const TEXT = {
  ai_tab: ["AI Manager", "អ្នកគ្រប់គ្រង AI"],
  ai_card_title: ["AI Manager settings", "ការកំណត់អ្នកគ្រប់គ្រង AI"],
  ai_card_sub: [
    "Only the Owner sees this card. Changes take effect at once.",
    "មានតែម្ចាស់ទេដែលឃើញកាតនេះ។ ការផ្លាស់ប្ដូរមានប្រសិទ្ធភាពភ្លាមៗ។",
  ],
  ai_on: ["AI Manager on", "បើកអ្នកគ្រប់គ្រង AI"],
  ai_account: [
    "Owner's Telegram account number",
    "លេខគណនី Telegram របស់ម្ចាស់",
  ],
  ai_account_help: [
    "The AI Manager bot shows this number when you send it /start.",
    "បូត AI បង្ហាញលេខនេះ ពេលអ្នកផ្ញើ /start។",
  ],
  ai_report: [
    "Morning report time (every day)",
    "ម៉ោងរបាយការណ៍ពេលព្រឹក (រៀងរាល់ថ្ងៃ)",
  ],
  ai_big: ["Big payment warning from", "ព្រមានការបង់ប្រាក់ធំចាប់ពី"],
  ai_quiet: [
    "Quiet hours (urgent problems still sent)",
    "ម៉ោងស្ងាត់ (បញ្ហាបន្ទាន់នៅតែផ្ញើ)",
  ],
  ai_quiet_from: ["From", "ពី"],
  ai_quiet_until: ["Until", "ដល់"],
  ai_limit: ["Monthly AI cost limit", "កម្រិតថ្លៃ AI ប្រចាំខែ"],
  ai_used: ["Used {0} this month ({1}%)", "ប្រើ {0} ខែនេះ ({1}%)"],
  ai_reason: ["Reason for the change", "មូលហេតុនៃការផ្លាស់ប្ដូរ"],
  ai_on_help: [
    "On: the bot answers your questions, sends the morning report and warns you.",
    "បើក៖ បូតឆ្លើយសំណួររបស់អ្នក ផ្ញើរបាយការណ៍ពេលព្រឹក និងព្រមានអ្នក។",
  ],
  ai_off_help: [
    'Off: the bot answers "This bot is private." to everyone, you too. Tick it, write a reason and save to turn it on.',
    'បិទ៖ បូតឆ្លើយ "This bot is private." ទៅគ្រប់គ្នា រួមទាំងអ្នក។ សូមធីក សរសេរមូលហេតុ ហើយរក្សាទុក ដើម្បីបើក។',
  ],
  ai_required: ["Required", "ត្រូវការ"],
  ai_save: ["Save", "រក្សាទុក"],
  ai_saving: ["Saving…", "កំពុងរក្សាទុក…"],
  ai_saved_on: [
    "Saved. The AI Manager is on: send it a question in Telegram.",
    "បានរក្សាទុក។ អ្នកគ្រប់គ្រង AI បានបើក៖ សូមផ្ញើសំណួរក្នុង Telegram។",
  ],
  ai_saved_off: [
    "Saved. The AI Manager is off and answers nobody.",
    "បានរក្សាទុក។ អ្នកគ្រប់គ្រង AI បានបិទ ហើយមិនឆ្លើយនរណាទេ។",
  ],
  ai_need_account: [
    "To turn the AI Manager on, type the Owner's Telegram account number.",
    "ដើម្បីបើក សូមវាយលេខគណនី Telegram របស់ម្ចាស់។",
  ],
  ai_need_reason: ["Write a reason.", "សូមសរសេរមូលហេតុ។"],
  ai_bad_money: ["Type an amount like 500.00.", "សូមវាយចំនួនដូចជា 500.00។"],
  ai_invalid: [
    "Check the values: one is outside what the app allows.",
    "សូមពិនិត្យតម្លៃ៖ មួយនៅក្រៅអ្វីដែលកម្មវិធីអនុញ្ញាត។",
  ],
  ai_changed: [
    "Someone saved these settings first. The newest ones are shown; save again.",
    "មានគេរក្សាទុកមុន។ កំពុងបង្ហាញការកំណត់ថ្មីបំផុត សូមរក្សាទុកម្ដងទៀត។",
  ],
  ai_failed: [
    "The AI Manager settings could not be read or saved. Try again.",
    "មិនអាចអាន ឬរក្សាទុកការកំណត់បានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  ai_forbidden: [
    "Only the Owner may see the AI Manager.",
    "មានតែម្ចាស់ទេដែលអាចមើលអ្នកគ្រប់គ្រង AI។",
  ],
  ai_loading: ["Loading…", "កំពុងផ្ទុក…"],
  ai_retry: ["Try again", "ព្យាយាមម្ដងទៀត"],
  ah_title: ["AI Manager history", "ប្រវត្តិអ្នកគ្រប់គ្រង AI"],
  ah_sub: [
    "Every message to and from the bot, newest first. Owner only. Read only.",
    "សារទាំងអស់ទៅ និងពីបូត ថ្មីបំផុតមុន។ សម្រាប់ម្ចាស់តែប៉ុណ្ណោះ។ អានបានតែប៉ុណ្ណោះ។",
  ],
  ah_when: ["Date and time", "កាលបរិច្ឆេទ និងម៉ោង"],
  ah_type: ["Type", "ប្រភេទ"],
  ah_message: ["Message", "សារ"],
  ah_answer: ["AI answer", "ចម្លើយ AI"],
  ah_cost: ["Cost", "ថ្លៃ"],
  ah_none: ["No messages yet.", "មិនទាន់មានសារទេ។"],
  ah_more: ["Show older", "បង្ហាញចាស់ជាងនេះ"],
  ah_sent_by_app: ["Sent by the app", "ផ្ញើដោយកម្មវិធី"],
  k_QUESTION: ["Question", "សំណួរ"],
  k_ANSWER: ["Answer", "ចម្លើយ"],
  k_MORNING_REPORT: ["Morning report", "របាយការណ៍ពេលព្រឹក"],
  k_WARNING: ["Warning", "ការព្រមាន"],
  k_BLOCKED: ["Blocked", "បានបិទ"],
  k_LIMIT: ["Cost limit", "កម្រិតថ្លៃ"],
  k_NOTICE: ["Notice", "សេចក្ដីជូនដំណឹង"],
} as const satisfies Record<string, readonly [string, string]>;

export type AiTextKey = keyof typeof TEXT;

/** The words for `key`, with {0}, {1} … filled in. */
export function ait(
  language: Language,
  key: AiTextKey,
  ...values: (string | number)[]
): string {
  const text: string = TEXT[key][language === "km" ? 1 : 0];
  return text.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}
