// AI staff design PR 3 (DL-367): the words of the page each AI has (header, tabs, the Owner's
// On and Off switch and its reason box, This month). The English lines under the names are the
// mock-up's (04/12/2026). All Khmer here is new and needs the native check.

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
  // The Today tab until PR 4 fills it.
  today_title: ["Today", "ថ្ងៃនេះ"],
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
    "These settings were in Administration, Settings before. They work the same.",
    "ការកំណត់ទាំងនេះពីមុននៅក្នុង រដ្ឋបាល ការកំណត់។ វាដំណើរការដូចមុន។",
  ],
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

/** The AI's name ("Tenant helper"). */
export function aiName(language: Language, staff: AiStaffId): string {
  return ast(language, `name_${staff}`);
}

/** The one line under the AI's name, from the mock-up. */
export function aiLine(language: Language, staff: AiStaffId): string {
  return ast(language, `line_${staff}`);
}
