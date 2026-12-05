// AI staff design PR 3 (DL-367): the words of the page each AI has (header, tabs, the Owner's
// On and Off switch and its reason box, This month). The English lines under the names are the
// mock-up's (04/12/2026). PR 4 (DL-368): the Today tab of each AI. All Khmer here is new and
// needs the native check.

import type { Language } from "../signInText";
import type { AiStaffId } from "./AiFace";

const TEXT = {
  name_AI_MANAGER: ["AI Manager", "អ្នកគ្រប់គ្រង AI"],
  name_TENANT_HELPER: ["Tenant helper", "ជំនួយការ AI អ្នកជួល"],
  name_FRONT_DESK_AI: ["Front desk AI", "AI ផ្នែកទទួលភ្ញៀវ"],
  name_ACCOUNTANT_AI: ["Accountant AI", "AI គណនេយ្យករ"],
  line_AI_MANAGER: [
    "Watches the day for you. Sends reports in Telegram, suggests tasks and asks staff short questions. Never moves money and never approves anything.",
    "តាមដានថ្ងៃនីមួយៗជំនួសអ្នក។ ផ្ញើរបាយការណ៍ក្នុង Telegram ស្នើការងារ និងសួរសំណួរខ្លីៗទៅបុគ្គលិក។ មិនដែលផ្ទេរប្រាក់ ហើយមិនដែលអនុម័តអ្វីទាំងអស់។",
  ],
  line_TENANT_HELPER: [
    "Answers tenants in the Tenant bot, in Khmer and English. Passes what it does not know to the office.",
    "ឆ្លើយអ្នកជួលក្នុងបូតអ្នកជួល ជាភាសាខ្មែរ និងអង់គ្លេស។ បញ្ជូនអ្វីដែលវាមិនដឹងទៅការិយាល័យ។",
  ],
  line_FRONT_DESK_AI: [
    "Answers new customers in the Customer bot, in their own language. Passes what it cannot answer to the front desk.",
    "ឆ្លើយអតិថិជនថ្មីក្នុងបូតអតិថិជន ជាភាសារបស់ពួកគេ។ បញ្ជូនអ្វីដែលវាមិនអាចឆ្លើយបានទៅផ្នែកទទួលភ្ញៀវ។",
  ],
  line_ACCOUNTANT_AI: [
    "Reads bills from photos, checks the books every night from 02:00 and writes a note at month end. Never moves money.",
    "អានវិក្កយបត្រពីរូបថត ពិនិត្យបញ្ជីរៀងរាល់យប់ចាប់ពីម៉ោង 02:00 ហើយសរសេរកំណត់ចំណាំនៅចុងខែ។ មិនដែលផ្ទេរប្រាក់ទេ។",
  ],
  mark: ["AI", "AI"],
  tabs: ["{0} tabs", "ផ្ទាំង {0}"],
  tab_today: ["Today", "ថ្ងៃនេះ"],
  tab_chats: ["Chats", "ការជជែក"],
  tab_log: ["Work log", "កំណត់ហេតុការងារ"],
  tab_settings: ["Settings", "ការកំណត់"],
  on: ["On", "បើក"],
  off: ["Off", "បិទ"],
  // The switch and its box (mock-up board "Turn off an AI").
  turn_off_q: ["Turn off the {0}?", "បិទ {0} ឬ?"],
  turn_on_q: ["Turn on the {0}?", "បើក {0} ឬ?"],
  turn_off: ["Turn off", "បិទ"],
  turn_on: ["Turn on", "បើក"],
  saving: ["Saving…", "កំពុងរក្សាទុក…"],
  cancel: ["Cancel", "បោះបង់"],
  // The AI Manager card's Off line without its "Tick it…" part, which is about the card.
  manager_off: [
    'Off: the bot answers "This bot is private." to everyone, you too.',
    'បិទ៖ បូតឆ្លើយ "This bot is private." ទៅគ្រប់គ្នា រួមទាំងអ្នក។',
  ],
  back_any_time: [
    "Nothing else changes, and you can change it back at any time.",
    "គ្មានអ្វីផ្សេងទៀតផ្លាស់ប្ដូរទេ ហើយអ្នកអាចប្ដូរវាវិញបានគ្រប់ពេល។",
  ],
  reason: ["Reason for the change", "មូលហេតុនៃការផ្លាស់ប្ដូរ"],
  required: ["(required)", "(ត្រូវការ)"],
  reason_kept: [
    "Kept in the history with your name and the time.",
    "រក្សាទុកក្នុងប្រវត្តិ ជាមួយឈ្មោះរបស់អ្នក និងពេលវេលា។",
  ],
  reason_missing: ["Write the reason.", "សូមសរសេរមូលហេតុ។"],
  saved_on: ["Saved. The {0} is on.", "បានរក្សាទុក។ {0} បានបើក។"],
  saved_off: ["Saved. The {0} is off.", "បានរក្សាទុក។ {0} បានបិទ។"],
  sw_changed: [
    "Someone changed these settings just now. Try again.",
    "មាននរណាម្នាក់បានប្ដូរការកំណត់ទាំងនេះមុននេះបន្តិច។ សូមព្យាយាមម្ដងទៀត។",
  ],
  sw_invalid: [
    "The app did not accept this. Open the Settings tab and check the settings first.",
    "កម្មវិធីមិនទទួលយកការនេះទេ។ សូមបើកផ្ទាំងការកំណត់ ហើយពិនិត្យការកំណត់ជាមុនសិន។",
  ],
  sw_forbidden: [
    "Only the Owner may turn this AI on or off.",
    "មានតែម្ចាស់ទេដែលអាចបើក ឬបិទ AI នេះ។",
  ],
  sw_failed: [
    "Not saved. Check the connection and try again.",
    "មិនបានរក្សាទុកទេ។ សូមពិនិត្យការតភ្ជាប់ ហើយព្យាយាមម្ដងទៀត។",
  ],
  // The Today tab (DL-368): the day's numbers, one word under each.
  day_title: ["Today, {0}", "ថ្ងៃនេះ៖ {0}"],
  n_reviews: ["reviews", "ការពិនិត្យ"],
  n_reviews_1: ["review", "ការពិនិត្យ"],
  n_suggestions: ["suggestions", "ការណែនាំ"],
  n_suggestions_1: ["suggestion", "ការណែនាំ"],
  n_questions: ["questions to staff", "សំណួរទៅបុគ្គលិក"],
  n_questions_1: ["question to staff", "សំណួរទៅបុគ្គលិក"],
  n_warnings: ["warnings", "ការព្រមាន"],
  n_warnings_1: ["warning", "ការព្រមាន"],
  n_answers: ["answers", "ចម្លើយ"],
  n_answers_1: ["answer", "ចម្លើយ"],
  n_faq: ["FAQ suggestions", "សំណើ FAQ"],
  n_faq_1: ["FAQ suggestion", "សំណើ FAQ"],
  n_ai_answers: ["answered by the AI", "ឆ្លើយដោយ AI"],
  n_handovers: ["passed to staff", "បានបញ្ជូនទៅបុគ្គលិក"],
  n_requests: ["request cards", "កាតសំណើ"],
  n_requests_1: ["request card", "កាតសំណើ"],
  n_bills_read: ["bills read", "វិក្កយបត្របានអាន"],
  n_bills_read_1: ["bill read", "វិក្កយបត្របានអាន"],
  n_bills_not_read: ["bills not read", "វិក្កយបត្រមិនបានអាន"],
  n_bills_not_read_1: ["bill not read", "វិក្កយបត្រមិនបានអាន"],
  // The AI Manager's Today tab.
  wait_title: ["Waiting for you", "កំពុងរង់ចាំអ្នក"],
  wait_none: ["Nothing waits for you now.", "គ្មានអ្វីរង់ចាំអ្នកឥឡូវនេះទេ។"],
  reports_title: ["Reports today", "របាយការណ៍ថ្ងៃនេះ"],
  reports_none: [
    "No reports sent yet today.",
    "មិនទាន់មានរបាយការណ៍ផ្ញើនៅថ្ងៃនេះទេ។",
  ],
  reports_failed: [
    "The reports could not be read.",
    "មិនអាចអានរបាយការណ៍បានទេ។",
  ],
  reports_all: ["All reports", "របាយការណ៍ទាំងអស់"],
  questions_none: [
    "No questions to staff today.",
    "គ្មានសំណួរទៅបុគ្គលិកនៅថ្ងៃនេះទេ។",
  ],
  question_to: ["To {0}", "ទៅ {0}"],
  // The Tenant helper's and the Front desk AI's Today tab.
  ho_title: ["Hand-overs today", "ការបញ្ជូនបន្តថ្ងៃនេះ"],
  ho_none: ["No hand-overs today.", "គ្មានការបញ្ជូនបន្តនៅថ្ងៃនេះទេ។"],
  ho_waiting: [
    "Passed to {0} · no answer yet",
    "បានបញ្ជូនទៅ {0} · មិនទាន់មានចម្លើយ",
  ],
  ho_office: ["the office", "ការិយាល័យ"],
  ho_answered: ["Answered by {0} at {1}", "ឆ្លើយដោយ {0} នៅម៉ោង {1}"],
  chats_all: ["See all chats", "មើលការជជែកទាំងអស់"],
  // The Accountant AI's Today tab.
  books_title: ["Books check last night", "ការពិនិត្យបញ្ជីយប់មិញ"],
  work_title: ["Today's work", "ការងារថ្ងៃនេះ"],
  work_none: ["No work yet today.", "មិនទាន់មានការងារនៅថ្ងៃនេះទេ។"],
  work_failed: [
    "The work log could not be read.",
    "មិនអាចអានកំណត់ហេតុការងារបានទេ។",
  ],
  work_all: ["See the whole Work log", "មើលកំណត់ហេតុការងារទាំងមូល"],
  // This month: the AI's main setting in one line, for the person who may change it.
  set_quiet: [
    "Quiet hours {0} to {1}: only urgent problems are sent.",
    "ម៉ោងស្ងាត់ {0} ដល់ {1}៖ ផ្ញើតែបញ្ហាបន្ទាន់ប៉ុណ្ណោះ។",
  ],
  set_tenant: [
    "Up to {0} AI answers per tenant a day.",
    "ចម្លើយ AI រហូតដល់ {0} ក្នុងមួយអ្នកជួល ក្នុងមួយថ្ងៃ។",
  ],
  set_person: [
    "Up to {0} AI answers per person a day.",
    "ចម្លើយ AI រហូតដល់ {0} ក្នុងមួយនាក់ ក្នុងមួយថ្ងៃ។",
  ],
  month_title: ["This month", "ខែនេះ"],
  month_cost: ["{0} of {1} ({2}%)", "{0} នៃ {1} ({2}%)"],
  month_warn: [
    "The AI Manager bot warns you at 80%.",
    "បូតអ្នកគ្រប់គ្រង AI ព្រមានអ្នកនៅ 80%។",
  ],
  month_no_cost: [
    "The cost shows to the people who may open this AI's chats.",
    "ថ្លៃបង្ហាញដល់អ្នកដែលអាចបើកការជជែករបស់ AI នេះ។",
  ],
  change_in_settings: ["Change in Settings", "ប្ដូរក្នុងការកំណត់"],
  day_failed: [
    "Today's work could not be read. Try again.",
    "មិនអាចអានការងារថ្ងៃនេះបានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  day_forbidden: [
    "Today's work and the cost show on AI team, for the Owner and the Manager.",
    "ការងារថ្ងៃនេះ និងថ្លៃ បង្ហាញនៅក្រុម AI សម្រាប់ម្ចាស់ និងអ្នកគ្រប់គ្រង។",
  ],
  retry: ["Try again", "ព្យាយាមម្ដងទៀត"],
  loading: ["Loading…", "កំពុងផ្ទុក…"],
  // The Settings tab.
  settings_moved: [
    "These settings were in Administration, Settings before. Nothing in them has changed except the layout.",
    "ការកំណត់ទាំងនេះពីមុននៅក្នុង រដ្ឋបាល ការកំណត់។ គ្មានអ្វីផ្លាស់ប្ដូរទេ លើកលែងតែការរៀបចំ។",
  ],
  // PR 6 (DL-370): the Settings tab in short sections, each with its own Save bar.
  settings_help: [
    "Only you see this tab. Changes work at once. To turn the {0} on or off, use the switch at the top.",
    "មានតែអ្នកទេដែលឃើញផ្ទាំងនេះ។ ការផ្លាស់ប្ដូរមានប្រសិទ្ធភាពភ្លាមៗ។ ដើម្បីបើក ឬបិទ {0} សូមប្រើកុងតាក់នៅខាងលើ។",
  ],
  sec_answers: ["Answers", "ចម្លើយ"],
  sec_limit: ["Money limit", "កម្រិតប្រាក់"],
  sec_memory: ["Memory and keeping", "ការចងចាំ និងការរក្សាទុក"],
  sec_telegram: ["Your Telegram", "Telegram របស់អ្នក"],
  sec_reports: ["Reports and warnings", "របាយការណ៍ និងការព្រមាន"],
  sec_quiet: ["Quiet hours", "ម៉ោងស្ងាត់"],
  sec_saved: [
    "Saved. It works at once.",
    "បានរក្សាទុក។ វាមានប្រសិទ្ធភាពភ្លាមៗ។",
  ],
  unsaved_one: ["1 change not saved", "ការផ្លាស់ប្ដូរ 1 មិនទាន់រក្សាទុក"],
  unsaved_many: ["{0} changes not saved", "ការផ្លាស់ប្ដូរ {0} មិនទាន់រក្សាទុក"],
  save: ["Save", "រក្សាទុក"],
  was: ["Was {0}", "ពីមុន {0}"],
  u_per_tenant: [
    "answers per tenant a day",
    "ចម្លើយ ក្នុងមួយអ្នកជួល ក្នុងមួយថ្ងៃ",
  ],
  u_per_person: [
    "answers per person a day",
    "ចម្លើយ ក្នុងមួយនាក់ ក្នុងមួយថ្ងៃ",
  ],
  u_month: ["a month", "ក្នុងមួយខែ"],
  u_days: ["days", "ថ្ងៃ"],
  u_months: ["months", "ខែ"],
  u_or_more: ["or more", "ឬច្រើនជាងនេះ"],
  quiet_help: [
    "Urgent problems are still sent in these hours.",
    "បញ្ហាបន្ទាន់នៅតែត្រូវផ្ញើក្នុងម៉ោងទាំងនេះ។",
  ],
  // PR 5 (DL-369): the chats as cards with the person on the left and the AI on the right, and
  // the Work log as cards.
  who_tenant: ["Tenant", "អ្នកជួល"],
  who_customer: ["Customer", "អតិថិជន"],
  who_owner: ["Owner", "ម្ចាស់"],
  who_manager: ["Manager", "អ្នកគ្រប់គ្រង"],
  chat_owner: ["Owner's chat", "ការជជែករបស់ម្ចាស់"],
  chat_manager: ["Manager's chat", "ការជជែករបស់អ្នកគ្រប់គ្រង"],
  chat_answered: ["Answered by the AI", "ឆ្លើយដោយ AI"],
  chat_passed_office: ["Passed to the office", "បានបញ្ជូនទៅការិយាល័យ"],
  chat_passed_desk: ["Passed to the front desk", "បានបញ្ជូនទៅផ្នែកទទួលភ្ញៀវ"],
  chat_no_answer: ["No answer yet", "មិនទាន់មានចម្លើយ"],
  chat_app: ["Sent by the app", "ផ្ញើដោយកម្មវិធី"],
  hand_office: [
    "Passed to the office at {0}.",
    "បានបញ្ជូនទៅការិយាល័យនៅម៉ោង {0}។",
  ],
  hand_desk: [
    "Passed to the front desk at {0}.",
    "បានបញ្ជូនទៅផ្នែកទទួលភ្ញៀវនៅម៉ោង {0}។",
  ],
  hand_why: ["Why: {0}.", "មូលហេតុ៖ {0}។"],
  hand_summary: ["Summary for staff: {0}", "សេចក្ដីសង្ខេបសម្រាប់បុគ្គលិក៖ {0}"],
  show_all: ["Show all", "បង្ហាញទាំងអស់"],
  show_less: ["Show less", "បង្ហាញតិចវិញ"],
  for_who: ["for {0}", "សម្រាប់ {0}"],
} as const satisfies Record<string, readonly [string, string]>;

export type AiStaffTextKey = keyof typeof TEXT;

/** The words for `key`, with {0}, {1} … filled in. */
export function ast(
  language: Language,
  key: AiStaffTextKey,
  ...values: (string | number)[]
): string {
  const text: string = TEXT[key][language === "km" ? 1 : 0];
  return text.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}

/** Whether a text key exists (the number words are looked up by the count's name). */
export function hasAstText(key: string): key is AiStaffTextKey {
  return Object.hasOwn(TEXT, key);
}

/** The AI's name ("Tenant helper"). */
export function aiName(language: Language, staff: AiStaffId): string {
  return ast(language, `name_${staff}`);
}

/** The one line under the AI's name, from the mock-up. */
export function aiLine(language: Language, staff: AiStaffId): string {
  return ast(language, `line_${staff}`);
}
