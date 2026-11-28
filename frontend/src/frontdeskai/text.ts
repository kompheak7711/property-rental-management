// Front desk AI step 6 (DL-280): the words of the settings tab (settings, office days, photos),
// the history page, the Contact office "From Front desk AI" mark and the Visit requests "Filled by
// Front desk AI" mark, from the phase 4 mock-up. All Khmer here is new and needs the native check.

import type { Language } from "../signInText";

const TEXT = {
  fd_tab: ["Front desk AI", "ផ្នែកទទួលភ្ញៀវ AI"],
  fd_card_sub: [
    "Only the Owner sees this tab. Changes take effect at once.",
    "មានតែម្ចាស់ទេដែលឃើញផ្ទាំងនេះ។ ការផ្លាស់ប្ដូរមានប្រសិទ្ធភាពភ្លាមៗ។",
  ],
  fd_on: ["Front desk AI on", "បើកផ្នែកទទួលភ្ញៀវ AI"],
  fd_on_help: [
    "On: people who write to the Customer bot get answers from the AI in Khmer, English, Chinese or Korean.",
    "បើក៖ អ្នកដែលសរសេរទៅបូតអតិថិជន ទទួលចម្លើយពី AI ជាភាសាខ្មែរ អង់គ្លេស ចិន ឬកូរ៉េ។",
  ],
  fd_off_help: [
    "Off: the Customer bot works exactly as today. Typed text shows the menu.",
    "បិទ៖ បូតអតិថិជនដំណើរការដូចសព្វថ្ងៃ។ អក្សរដែលវាយបង្ហាញម៉ឺនុយ។",
  ],
  fd_limit: ["Monthly AI cost limit", "កម្រិតថ្លៃ AI ប្រចាំខែ"],
  fd_used: [
    "Used this month: {0} ({1}%). The AI Manager bot warns you at 80%.",
    "ប្រើខែនេះ៖ {0} ({1}%)។ បូតអ្នកគ្រប់គ្រង AI ព្រមានអ្នកនៅ 80%។",
  ],
  fd_per_day: [
    "AI answers per person per day",
    "ចម្លើយ AI ក្នុងមួយនាក់ ក្នុងមួយថ្ងៃ",
  ],
  fd_per_day_help: [
    "After this, the person gets the menu buttons only until the next day.",
    "បន្ទាប់ពីនេះ អ្នកនោះទទួលបានតែប៊ូតុងម៉ឺនុយ រហូតដល់ថ្ងៃបន្ទាប់។",
  ],
  fd_memory: ["Days the AI remembers a chat", "ចំនួនថ្ងៃដែល AI ចាំការជជែក"],
  fd_memory_help: [
    "The AI reads the person's chat of these last days, from 1 to 30.",
    "AI អានការជជែករបស់អ្នកនោះ ក្នុងចំនួនថ្ងៃចុងក្រោយនេះ ពី 1 ដល់ 30។",
  ],
  fd_keep: ["Months chats are kept", "ចំនួនខែរក្សាការជជែក"],
  fd_keep_help: [
    "Older chats are deleted for privacy, from 1 to 60 months.",
    "ការជជែកចាស់ជាងនេះត្រូវលុប ដើម្បីឯកជនភាព ពី 1 ដល់ 60 ខែ។",
  ],
  fd_reason: ["Reason for the change", "មូលហេតុនៃការផ្លាស់ប្ដូរ"],
  fd_required: ["Required", "ត្រូវការ"],
  fd_save: ["Save", "រក្សាទុក"],
  fd_saving: ["Saving…", "កំពុងរក្សាទុក…"],
  fd_saved_on: [
    "Saved. The Front desk AI is on.",
    "បានរក្សាទុក។ ផ្នែកទទួលភ្ញៀវ AI បានបើក។",
  ],
  fd_saved_off: [
    "Saved. The Front desk AI is off. The bot works as today.",
    "បានរក្សាទុក។ ផ្នែកទទួលភ្ញៀវ AI បានបិទ។ បូតដំណើរការដូចសព្វថ្ងៃ។",
  ],
  fd_bad_money: ["Type an amount like 30.00.", "សូមវាយចំនួនដូចជា 30.00។"],
  fd_bad_count: [
    "Type a whole number from 1 to 200.",
    "សូមវាយលេខគត់ពី 1 ដល់ 200។",
  ],
  fd_bad_days: [
    "Type a whole number from 1 to 30.",
    "សូមវាយលេខគត់ពី 1 ដល់ 30។",
  ],
  fd_bad_months: [
    "Type a whole number from 1 to 60.",
    "សូមវាយលេខគត់ពី 1 ដល់ 60។",
  ],
  fd_need_reason: [
    "Write why you make this change.",
    "សូមសរសេរមូលហេតុនៃការផ្លាស់ប្ដូរនេះ។",
  ],
  fd_invalid: [
    "Check the values: one is outside what the app allows.",
    "សូមពិនិត្យតម្លៃ៖ មួយនៅក្រៅអ្វីដែលកម្មវិធីអនុញ្ញាត។",
  ],
  fd_changed: [
    "Someone saved first. The newest values are shown; save again.",
    "មានគេរក្សាទុកមុន។ កំពុងបង្ហាញតម្លៃថ្មីបំផុត សូមរក្សាទុកម្ដងទៀត។",
  ],
  fd_failed: [
    "The Front desk AI could not be read or saved. Try again.",
    "មិនអាចអាន ឬរក្សាទុកផ្នែកទទួលភ្ញៀវ AI បានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  fd_forbidden: [
    "You do not have the right to see this.",
    "អ្នកមិនមានសិទ្ធិមើលនេះទេ។",
  ],
  fd_loading: ["Loading…", "កំពុងផ្ទុក…"],
  fd_retry: ["Try again", "ព្យាយាមម្ដងទៀត"],
  fd_cancel: ["Cancel", "បោះបង់"],
  // Office days, shared with the Tenant helper.
  od_title: ["Office days", "ថ្ងៃធ្វើការ"],
  od_sub: [
    "The Front desk AI and the Tenant helper use these days and hours to tell people when the office answers.",
    "ផ្នែកទទួលភ្ញៀវ AI និងជំនួយការ AI អ្នកជួល ប្រើថ្ងៃ និងម៉ោងនេះ ដើម្បីប្រាប់មនុស្សថា ការិយាល័យឆ្លើយពេលណា។",
  ],
  od_days: ["Open days", "ថ្ងៃបើក"],
  od_morning: ["Morning", "ពេលព្រឹក"],
  od_afternoon: ["Afternoon", "ពេលរសៀល"],
  od_opens: ["{0} opens", "{0} បើក"],
  od_closes: ["{0} closes", "{0} បិទ"],
  od_bad_days: ["Pick at least one day.", "សូមជ្រើសយ៉ាងហោចណាស់មួយថ្ងៃ។"],
  od_bad_times: [
    "Each part must open before it closes, and the morning must end before the afternoon starts.",
    "ពេលនីមួយៗត្រូវបើកមុនបិទ ហើយពេលព្រឹកត្រូវចប់មុនពេលរសៀលចាប់ផ្ដើម។",
  ],
  od_saved: [
    "Saved. The AI staff use the new office days.",
    "បានរក្សាទុក។ បុគ្គលិក AI ប្រើថ្ងៃធ្វើការថ្មី។",
  ],
  day_1: ["Mon", "ច័ន្ទ"],
  day_2: ["Tue", "អង្គារ"],
  day_3: ["Wed", "ពុធ"],
  day_4: ["Thu", "ព្រហស្បតិ៍"],
  day_5: ["Fri", "សុក្រ"],
  day_6: ["Sat", "សៅរ៍"],
  day_7: ["Sun", "អាទិត្យ"],
  // Photos of each Unit type.
  ph_title: ["Photos of each Unit type", "រូបថតនៃប្រភេទបន្ទប់នីមួយៗ"],
  ph_sub: [
    "The AI sends these when a person asks to see a Unit type. At most 5 a type. JPG, PNG or WebP up to 15 MB; the app makes each one at most 1600 pixels a side and removes the camera's details.",
    "AI ផ្ញើរូបទាំងនេះ ពេលមនុស្សសុំមើលប្រភេទបន្ទប់។ យ៉ាងច្រើន 5 រូប ក្នុងមួយប្រភេទ។ JPG, PNG ឬ WebP រហូតដល់ 15 MB។ កម្មវិធីធ្វើឱ្យរូបនីមួយៗធំបំផុត 1600 ភីកសែល ហើយលុបព័ត៌មានកាមេរ៉ា។",
  ],
  ph_count: ["{0} of 5 photos", "{0} ក្នុង 5 រូប"],
  ph_none: ["No photos yet.", "មិនទាន់មានរូបថតទេ។"],
  ph_no_types: [
    "No Unit types yet. Add them in Settings, Units.",
    "មិនទាន់មានប្រភេទបន្ទប់ទេ។ សូមបន្ថែមនៅ ការកំណត់ › បន្ទប់។",
  ],
  ph_add: ["Add photo", "បន្ថែមរូបថត"],
  ph_add_to: ["Add a photo to {0}", "បន្ថែមរូបថតទៅ {0}"],
  ph_file: ["File: {0}", "ឯកសារ៖ {0}"],
  ph_upload: ["Upload", "ផ្ទុកឡើង"],
  ph_uploading: ["Uploading…", "កំពុងផ្ទុកឡើង…"],
  ph_full: [
    "This type has 5 photos. Remove one first.",
    "ប្រភេទនេះមាន 5 រូបហើយ។ សូមដករូបមួយចេញមុន។",
  ],
  ph_remove: ["Remove", "ដកចេញ"],
  ph_remove_title: ["Remove photo of {0}", "ដករូបថតនៃ {0}"],
  ph_remove_q: [
    "The AI stops sending this photo. The history keeps who removed it and when.",
    "AI ឈប់ផ្ញើរូបនេះ។ ប្រវត្តិរក្សាថាអ្នកណាដកចេញ និងពេលណា។",
  ],
  ph_alt: ["Photo {0} of {1}", "រូបទី {0} នៃ {1}"],
  ph_added: ["Photo added to {0}.", "បានបន្ថែមរូបថតទៅ {0}។"],
  ph_removed: ["Photo removed.", "បានដករូបថតចេញ។"],
  ph_e_type: ["Use a JPG, PNG or WebP photo.", "សូមប្រើរូបថត JPG, PNG ឬ WebP។"],
  ph_e_big: [
    "The photo is larger than 15 MB or has too many pixels.",
    "រូបថតធំជាង 15 MB ឬមានភីកសែលច្រើនពេក។",
  ],
  ph_e_small: [
    "The photo is too small: at least 100 pixels a side.",
    "រូបថតតូចពេក៖ យ៉ាងហោចណាស់ 100 ភីកសែល។",
  ],
  ph_e_thin: ["The photo is too long and thin.", "រូបថតវែង និងស្ដើងពេក។"],
  ph_e_read: ["The photo could not be read.", "មិនអាចអានរូបថតបានទេ។"],
  ph_e_same: [
    "This photo is already shown for this type.",
    "រូបនេះបានបង្ហាញសម្រាប់ប្រភេទនេះរួចហើយ។",
  ],
  ph_e_failed: [
    "The photo could not be saved. Try again.",
    "មិនអាចរក្សាទុករូបថតបានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  // History page.
  dh_sub: [
    "Every Front desk AI chat, newest first. Owner and Manager. Read only.",
    "ការជជែកផ្នែកទទួលភ្ញៀវ AI ទាំងអស់ ថ្មីបំផុតមុន។ ម្ចាស់ និងអ្នកគ្រប់គ្រង។ អានបានតែប៉ុណ្ណោះ។",
  ],
  dh_language: ["Language", "ភាសា"],
  dh_all: ["All languages", "ភាសាទាំងអស់"],
  lang_km: ["Khmer", "ខ្មែរ"],
  lang_en: ["English", "អង់គ្លេស"],
  lang_zh: ["Chinese", "ចិន"],
  lang_ko: ["Korean", "កូរ៉េ"],
  dh_when: ["Date and time", "កាលបរិច្ឆេទ និងម៉ោង"],
  dh_person: ["Person", "អ្នកសរសេរ"],
  dh_question: ["Question", "សំណួរ"],
  dh_answer: ["AI answer", "ចម្លើយ AI"],
  dh_marks: ["Marks", "សញ្ញា"],
  dh_cost: ["Cost", "ថ្លៃ"],
  dh_none: ["No chats yet.", "មិនទាន់មានការជជែកទេ។"],
  dh_none_lang: ["No chats in this language.", "គ្មានការជជែកជាភាសានេះទេ។"],
  dh_more: ["Show older", "បង្ហាញចាស់ជាងនេះ"],
  dh_no_answer: ["No answer yet", "មិនទាន់មានចម្លើយ"],
  m_passed: ["Passed to front desk: {0}", "បានបញ្ជូនទៅផ្នែកទទួលភ្ញៀវ៖ {0}"],
  m_limit: ["Limit reached", "ដល់កម្រិត"],
  m_request: ["Visit request filled", "បានបំពេញសំណើមកមើល"],
  m_photos: ["Photos sent", "បានផ្ញើរូបថត"],
  r_NOT_KNOWN: ["AI did not know", "AI មិនដឹង"],
  r_DISCOUNT: ["Asked for a lower price", "សុំតម្លៃទាបជាងនេះ"],
  r_COMPLAINT: ["Complaint", "ពាក្យបណ្ដឹង"],
  r_LEGAL: ["Legal question", "សំណួរច្បាប់"],
  r_GROUP_DEAL: ["Group or company deal", "កិច្ចព្រមព្រៀងក្រុម ឬក្រុមហ៊ុន"],
  r_ANGRY: ["Angry message", "សារខឹង"],
  r_ASKED_FOR_PERSON: ["Asked for a person", "សុំនិយាយជាមួយមនុស្ស"],
  r_TOO_OLD: ["Waited over 12 hours", "រង់ចាំលើស 12 ម៉ោង"],
  r_TENANT: ["A tenant wrote", "អ្នកជួលបានសរសេរ"],
  // Contact office mark.
  from_desk: ["From Front desk AI", "ពីផ្នែកទទួលភ្ញៀវ AI"],
  late: ["Late", "យឺត"],
  ai_summary: ["AI summary: {0}", "សេចក្ដីសង្ខេប AI៖ {0}"],
  in_en: ["In English: {0}", "ជាភាសាអង់គ្លេស៖ {0}"],
  in_km: ["In Khmer: {0}", "ជាភាសាខ្មែរ៖ {0}"],
  draft: ["AI draft reply", "សេចក្ដីព្រាងចម្លើយរបស់ AI"],
  draft_gone: ["AI draft discarded", "បានបោះបង់សេចក្ដីព្រាង AI"],
  draft_use: ["Use draft", "ប្រើសេចក្ដីព្រាង"],
  draft_discard: ["Discard draft", "បោះបង់សេចក្ដីព្រាង"],
  draft_why: ["Why is the draft not used?", "ហេតុអ្វីមិនប្រើសេចក្ដីព្រាងនេះ?"],
  draft_discarded: ["Draft discarded.", "បានបោះបង់សេចក្ដីព្រាង។"],
  draft_e: [
    "The draft could not be discarded. Try again.",
    "មិនអាចបោះបង់សេចក្ដីព្រាងបានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  // Visit requests mark.
  filled: ["Filled by Front desk AI", "បំពេញដោយផ្នែកទទួលភ្ញៀវ AI"],
  k_SHORT_STAY: ["Short stay", "ស្នាក់នៅរយៈពេលខ្លី"],
  k_VISIT: ["Visit", "មកមើល"],
  stay: ["{0} to {1}, {2} guests", "{0} ដល់ {1}, ភ្ញៀវ {2} នាក់"],
  price_shown: ["Price shown: {0}", "តម្លៃដែលបានបង្ហាញ៖ {0}"],
  call_note: ["Call note: {0}", "កំណត់ចំណាំហៅ៖ {0}"],
} as const satisfies Record<string, readonly [string, string]>;

export type DeskTextKey = keyof typeof TEXT;

/** The words for `key`, with {0}, {1} … filled in. */
export function fdt(
  language: Language,
  key: DeskTextKey,
  ...values: (string | number)[]
): string {
  const text: string = TEXT[key][language === "km" ? 1 : 0];
  return text.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}
