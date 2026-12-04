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
  k_HELLO: ["Hello to the Manager", "សារស្វាគមន៍ទៅអ្នកគ្រប់គ្រង"],
  k_DAY_REVIEW: ["Day review", "ការពិនិត្យការងារប្រចាំថ្ងៃ"],
  k_SUGGESTION: ["Suggestion card", "កាតការណែនាំ"],
  k_TASK_NOTE: ["Task note: cannot do", "កំណត់ចំណាំការងារ៖ មិនអាចធ្វើបាន"],
  k_HANDOVER: ["Hand-over to the Manager", "ការបញ្ជូនទៅអ្នកគ្រប់គ្រង"],
  k_FAQ_SUGGESTION: ["FAQ suggestion", "សំណើ FAQ"],
  ah_manager_chat: ["Manager's chat", "ការជជែករបស់អ្នកគ្រប់គ្រង"],
  // DL-288: the Manager in the AI Manager bot.
  am_title: ["Manager's Telegram", "Telegram របស់អ្នកគ្រប់គ្រង"],
  am_sub: [
    "The Manager can ask the AI Manager bot too. The bot answers only what the Manager may see in the app.",
    "អ្នកគ្រប់គ្រងក៏អាចសួរបូតអ្នកគ្រប់គ្រង AI បានដែរ។ បូតឆ្លើយតែអ្វីដែលអ្នកគ្រប់គ្រងអាចមើលក្នុងកម្មវិធីប៉ុណ្ណោះ។",
  ],
  am_now: ["Now: {0}, Telegram {1}.", "ឥឡូវ៖ {0}, Telegram {1}។"],
  am_now_none: [
    "Now: no Manager uses the bot.",
    "ឥឡូវ៖ គ្មានអ្នកគ្រប់គ្រងប្រើបូតទេ។",
  ],
  am_language: ["Language picked: {0}.", "ភាសាដែលបានជ្រើស៖ {0}។"],
  am_language_none: [
    "Language: not picked yet. The Manager taps it under the bot's hello message.",
    "ភាសា៖ មិនទាន់ជ្រើសទេ។ អ្នកគ្រប់គ្រងចុចជ្រើសនៅក្រោមសារស្វាគមន៍របស់បូត។",
  ],
  am_lang_km: ["Khmer", "ខ្មែរ"],
  am_lang_en: ["English", "អង់គ្លេស"],
  am_user: ["Manager's app account", "គណនីកម្មវិធីរបស់អ្នកគ្រប់គ្រង"],
  am_user_none: ["No Manager", "គ្មានអ្នកគ្រប់គ្រង"],
  am_no_choices: [
    "No app account can be the Manager yet. First give a person the Manager role in Users and access.",
    "មិនទាន់មានគណនីកម្មវិធីណាអាចជាអ្នកគ្រប់គ្រងទេ។ សូមផ្ដល់តួនាទីអ្នកគ្រប់គ្រងក្នុង អ្នកប្រើ និងសិទ្ធិ ជាមុនសិន។",
  ],
  am_account: [
    "Manager's Telegram account number",
    "លេខគណនី Telegram របស់អ្នកគ្រប់គ្រង",
  ],
  am_account_help: [
    "The Manager sends /start to the AI Manager bot and tells you the number it shows.",
    "អ្នកគ្រប់គ្រងផ្ញើ /start ទៅបូតអ្នកគ្រប់គ្រង AI ហើយប្រាប់អ្នកពីលេខដែលវាបង្ហាញ។",
  ],
  am_need_both: [
    "Pick the Manager's app account and type the Telegram number, or clear both.",
    "សូមជ្រើសគណនីកម្មវិធី និងវាយលេខ Telegram ឬលុបទាំងពីរ។",
  ],
  am_bad_account: [
    "Type the number the bot showed: digits only.",
    "សូមវាយលេខដែលបូតបានបង្ហាញ៖ តែលេខប៉ុណ្ណោះ។",
  ],
  am_owner_account: [
    "This is the Owner's Telegram number. Type the Manager's own number.",
    "នេះជាលេខ Telegram របស់ម្ចាស់។ សូមវាយលេខផ្ទាល់ខ្លួនរបស់អ្នកគ្រប់គ្រង។",
  ],
  am_invalid: [
    "The app did not accept this Manager. The account must hold the Manager role, and the number must not be the Owner's.",
    "កម្មវិធីមិនទទួលយកអ្នកគ្រប់គ្រងនេះទេ។ គណនីត្រូវមានតួនាទីអ្នកគ្រប់គ្រង ហើយលេខមិនត្រូវជារបស់ម្ចាស់ទេ។",
  ],
  am_off_note: [
    "The AI Manager is off, so the Manager gets nothing until you turn it on.",
    "អ្នកគ្រប់គ្រង AI បានបិទ ដូច្នេះអ្នកគ្រប់គ្រងមិនទទួលអ្វីទេ រហូតដល់អ្នកបើកវា។",
  ],
  am_reason: [
    "Reason for the Manager change",
    "មូលហេតុនៃការផ្លាស់ប្ដូរអ្នកគ្រប់គ្រង",
  ],
  am_save: ["Save Manager", "រក្សាទុកអ្នកគ្រប់គ្រង"],
  am_saved: [
    "Saved. The bot says hello to the Manager within a minute.",
    "បានរក្សាទុក។ បូតនឹងផ្ញើសារស្វាគមន៍ទៅអ្នកគ្រប់គ្រង ក្នុងរយៈពេលមួយនាទី។",
  ],
  am_saved_none: [
    "Saved. No Manager uses the bot now.",
    "បានរក្សាទុក។ ឥឡូវគ្មានអ្នកគ្រប់គ្រងប្រើបូតទេ។",
  ],
  // DL-291: the "Day review and needs attention" lines.
  rv_title: [
    "Day review and needs attention",
    "ការពិនិត្យប្រចាំថ្ងៃ និងអ្វីដែលត្រូវយកចិត្តទុកដាក់",
  ],
  rv_sub: [
    "When the AI Manager sends the day review, and when something counts as needing attention. Each number can be changed.",
    "ពេលអ្នកគ្រប់គ្រង AI ផ្ញើការពិនិត្យប្រចាំថ្ងៃ និងពេលណាអ្វីមួយត្រូវយកចិត្តទុកដាក់។ លេខនីមួយៗអាចផ្លាស់ប្ដូរបាន។",
  ],
  rv_time: [
    "Day review time (every day)",
    "ម៉ោងពិនិត្យប្រចាំថ្ងៃ (រៀងរាល់ថ្ងៃ)",
  ],
  rv_time_help: [
    "What is still open today, and up to 5 suggestions.",
    "អ្វីដែលនៅបើកថ្ងៃនេះ និងការណែនាំរហូតដល់ 5។",
  ],
  rv_numbers: [
    "Needs attention when (you can change each number)",
    "ត្រូវយកចិត្តទុកដាក់ពេល (អ្នកអាចផ្លាស់ប្ដូរលេខនីមួយៗ)",
  ],
  rv_urgent_repair_minutes: [
    "Urgent repair with nobody on it (minutes)",
    "ការជួសជុលបន្ទាន់ដែលគ្មាននរណាធ្វើ (នាទី)",
  ],
  rv_repair_urgent_days: [
    "Urgent repair open (days)",
    "ការជួសជុលបន្ទាន់នៅបើក (ថ្ងៃ)",
  ],
  rv_repair_normal_days: [
    "Normal repair open (days)",
    "ការជួសជុលធម្មតានៅបើក (ថ្ងៃ)",
  ],
  rv_repeat_problem_count: [
    "Same problem in one Unit (times)",
    "បញ្ហាដដែលក្នុងបន្ទប់មួយ (ដង)",
  ],
  rv_repeat_problem_days: [
    "… within this many days",
    "… ក្នុងរយៈពេលប៉ុន្មានថ្ងៃនេះ",
  ],
  rv_meter_late_days: ["Meter reading late (days)", "ការអានកុងទ័រយឺត (ថ្ងៃ)"],
  rv_late_count_per_week: [
    "Late arrivals in one week",
    "ការមកយឺតក្នុងមួយសប្ដាហ៍",
  ],
  rv_expense_wait_days: [
    "Expense request waiting (days)",
    "សំណើចំណាយកំពុងរង់ចាំ (ថ្ងៃ)",
  ],
  rv_fixed: [
    "These stay as agreed: staff checklist done by 18:00, up to 5 suggestions per review, up to 3 questions per employee a day.",
    "ទាំងនេះនៅដដែលដូចបានព្រមព្រៀង៖ បញ្ជីការងារបុគ្គលិករួចមុនម៉ោង 18:00 ការណែនាំរហូតដល់ 5 ក្នុងមួយការពិនិត្យ សំណួររហូតដល់ 3 ក្នុងមួយបុគ្គលិកក្នុងមួយថ្ងៃ។",
  ],
  rv_range: [
    "Type a whole number from {0} to {1}.",
    "សូមវាយលេខគត់ពី {0} ដល់ {1}។",
  ],
  rv_reason: [
    "Reason for the review lines change",
    "មូលហេតុនៃការផ្លាស់ប្ដូរបន្ទាត់ពិនិត្យ",
  ],
  rv_save: ["Save review lines", "រក្សាទុកបន្ទាត់ពិនិត្យ"],
  rv_saved: [
    "Saved. The next review uses the new values.",
    "បានរក្សាទុក។ ការពិនិត្យបន្ទាប់ប្រើតម្លៃថ្មី។",
  ],
  // All reports in one place, step 2 (DL-293): the Reports group card. New Khmer: native check.
  rg_title: ["Reports group", "ក្រុមរបាយការណ៍"],
  rg_sub: [
    "Every report in one private Telegram group with five topics. Only the Owner sees this card.",
    "របាយការណ៍ទាំងអស់ក្នុងក្រុម Telegram ឯកជនមួយ ដែលមានប្រធានបទប្រាំ។ មានតែម្ចាស់ទេដែលឃើញកាតនេះ។",
  ],
  rg_not_linked: ["Not linked", "មិនទាន់ភ្ជាប់"],
  rg_linked: ["Linked", "បានភ្ជាប់"],
  rg_turned_off: ["Turned off", "បានបិទ"],
  rg_someone: ["Someone else is in the group", "មានអ្នកផ្សេងនៅក្នុងក្រុម"],
  rg_step1: [
    "In Telegram, make a new group. Add the CHETANA Manager bot and your Manager.",
    "ក្នុង Telegram សូមបង្កើតក្រុមថ្មី។ បន្ថែមបូត CHETANA Manager និងអ្នកគ្រប់គ្រងរបស់អ្នក។",
  ],
  rg_step2: [
    "Open the group, tap its name, Edit, and turn on Topics.",
    "បើកក្រុម ចុចឈ្មោះក្រុម ចុច Edit ហើយបើក Topics។",
  ],
  rg_step3: [
    'Tap Administrators, Add Admin, pick the bot. Keep "Manage topics" on.',
    'ចុច Administrators, Add Admin ហើយជ្រើសបូត។ ទុក "Manage topics" ឱ្យបើក។',
  ],
  rg_step4: [
    "Send /link in the group. This card then shows the group.",
    "ផ្ញើ /link ក្នុងក្រុម។ បន្ទាប់មក កាតនេះបង្ហាញក្រុម។",
  ],
  rg_need_ai: [
    "Turn on the AI Manager above first. The group works only while the AI Manager is on.",
    "សូមបើកអ្នកគ្រប់គ្រង AI ខាងលើជាមុនសិន។ ក្រុមនេះដំណើរការតែពេលអ្នកគ្រប់គ្រង AI បើក។",
  ],
  rg_group: ["Group", "ក្រុម"],
  rg_linked_at: ["Linked", "ភ្ជាប់នៅ"],
  rg_by_you: ["{0} by you", "{0} ដោយអ្នក"],
  rg_you: ["You", "អ្នក"],
  rg_manager: ["Manager", "អ្នកគ្រប់គ្រង"],
  rg_in: ["In the group", "នៅក្នុងក្រុម"],
  rg_in_named: ["In the group ({0})", "នៅក្នុងក្រុម ({0})"],
  rg_not_in: [
    "Not in the group: reports still go to the private chat",
    "មិននៅក្នុងក្រុម៖ របាយការណ៍នៅតែទៅជជែកឯកជន",
  ],
  rg_not_checked: ["Not checked yet", "មិនទាន់ពិនិត្យ"],
  rg_no_manager: ["No Manager set", "មិនទាន់កំណត់អ្នកគ្រប់គ្រង"],
  rg_others: ["Other people", "អ្នកផ្សេងទៀត"],
  rg_others_warn: [
    "Other people in the group can read every report. Remove anyone who should not be there.",
    "អ្នកផ្សេងទៀតក្នុងក្រុមអាចអានរបាយការណ៍ទាំងអស់។ សូមដកអ្នកដែលមិនគួរនៅចេញ។",
  ],
  rg_joined: [
    "{0} joined at {1}. If you did not add this person, remove them in Telegram. The bot told you in your private chat too.",
    "{0} បានចូលនៅ {1}។ បើអ្នកមិនបានបន្ថែមអ្នកនេះទេ សូមដកគាត់ចេញក្នុង Telegram។ បូតក៏បានប្រាប់អ្នកក្នុងជជែកឯកជនដែរ។",
  ],
  rg_topics: ["Topics", "ប្រធានបទ"],
  rg_none_yet: ["None yet", "មិនទាន់មាន"],
  rg_last: ["Last post", "ការផ្ញើចុងក្រោយ"],
  rg_last_value: ["{0}, {1}", "{0}, {1}"],
  rg_nothing_yet: ["Nothing posted yet", "មិនទាន់ផ្ញើអ្វីទេ"],
  rg_language: ["Language of the reports", "ភាសារបស់របាយការណ៍"],
  rg_lang_en: ["English", "English"],
  rg_lang_km: ["Khmer", "ខ្មែរ"],
  rg_lang_help: [
    "The 18:00 staff summary stays in Khmer.",
    "សង្ខេបបុគ្គលិកម៉ោង 18:00 នៅតែជាភាសាខ្មែរ។",
  ],
  rg_on_help: [
    "Reports go to this group, not to the private chats of the people in it. Cards with buttons and answers to questions stay in the private chat.",
    "របាយការណ៍ទៅក្រុមនេះ មិនទៅជជែកឯកជនរបស់អ្នកដែលនៅក្នុងក្រុមទេ។ កាតដែលមានប៊ូតុង និងចម្លើយសំណួរ នៅតែក្នុងជជែកឯកជន។",
  ],
  rg_off_help: [
    "Turned off: reports go to your private chats. The bot stays in the group and posts nothing.",
    "បានបិទ៖ របាយការណ៍ទៅជជែកឯកជនរបស់អ្នក។ បូតនៅក្នុងក្រុម ប៉ុន្តែមិនផ្ញើអ្វីទេ។",
  ],
  rg_turn_off: ["Turn off", "បិទ"],
  rg_turn_on: ["Turn on", "បើក"],
  rg_forget: ["Forget this group", "បំភ្លេចក្រុមនេះ"],
  rg_forget_title: ["Forget this group?", "បំភ្លេចក្រុមនេះ?"],
  rg_forget_ask: [
    "The app stops using {0}. Reports go to your private chats again. To use a group again, send /link in it.",
    "កម្មវិធីឈប់ប្រើ {0}។ របាយការណ៍ទៅជជែកឯកជនរបស់អ្នកវិញ។ ដើម្បីប្រើក្រុមម្ដងទៀត សូមផ្ញើ /link ក្នុងក្រុមនោះ។",
  ],
  rg_forget_yes: ["Forget it", "បំភ្លេច"],
  rg_cancel: ["Cancel", "បោះបង់"],
  rg_why_bot_removed: [
    "The bot was removed from {0} at {1}.",
    "បូតត្រូវបានដកចេញពី {0} នៅ {1}។",
  ],
  rg_why_group_deleted: [
    "The group {0} was deleted at {1}.",
    "ក្រុម {0} ត្រូវបានលុបនៅ {1}។",
  ],
  rg_why_no_rights: [
    "The bot cannot post in {0} since {1}. It must be an admin.",
    "បូតមិនអាចផ្ញើក្នុង {0} បានទេ ចាប់ពី {1}។ វាត្រូវតែជា admin។",
  ],
  rg_why_topics_off: [
    "Topics were turned off in {0} at {1}.",
    "Topics ត្រូវបានបិទក្នុង {0} នៅ {1}។",
  ],
  rg_why_other: [
    "{0} is not linked any more since {1}.",
    "{0} មិនត្រូវបានភ្ជាប់ទៀតទេ ចាប់ពី {1}។",
  ],
  rg_broken_after: [
    "Reports go to your private chats again. No report is lost: all are in the Reports list on the AI office page.",
    "របាយការណ៍ទៅជជែកឯកជនរបស់អ្នកវិញ។ គ្មានរបាយការណ៍បាត់ទេ៖ ទាំងអស់មាននៅក្នុងបញ្ជីរបាយការណ៍ លើទំព័រការិយាល័យ AI។",
  ],
  rg_relink: [
    'To link again: add the CHETANA Manager bot back as an admin with "Manage topics", keep Topics on, then send /link in the group.',
    'ដើម្បីភ្ជាប់ម្ដងទៀត៖ បន្ថែមបូត CHETANA Manager ជា admin ដែលមាន "Manage topics" ទុក Topics ឱ្យបើក ហើយផ្ញើ /link ក្នុងក្រុម។',
  ],
  rg_the_group: ["the group", "ក្រុមនេះ"],
  rg_changed: [
    "Someone changed the group first. The newest is shown.",
    "មានគេផ្លាស់ប្ដូរក្រុមមុន។ កំពុងបង្ហាញព័ត៌មានថ្មីបំផុត។",
  ],
  rg_gone: [
    "This group is not linked any more. The newest is shown.",
    "ក្រុមនេះមិនត្រូវបានភ្ជាប់ទៀតទេ។ កំពុងបង្ហាញព័ត៌មានថ្មីបំផុត។",
  ],
  rg_failed: [
    "The Reports group could not be read or saved. Try again.",
    "មិនអាចអាន ឬរក្សាទុកក្រុមរបាយការណ៍បានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  rg_saving: ["Saving…", "កំពុងរក្សាទុក…"],
  rg_saved_off: [
    "Turned off. Reports go to your private chats.",
    "បានបិទ។ របាយការណ៍ទៅជជែកឯកជនរបស់អ្នក។",
  ],
  rg_saved_on: [
    "Turned on. New reports go to the group.",
    "បានបើក។ របាយការណ៍ថ្មីទៅក្រុម។",
  ],
  rg_saved_language: [
    "Saved. New reports use this language.",
    "បានរក្សាទុក។ របាយការណ៍ថ្មីប្រើភាសានេះ។",
  ],
  rg_forgotten: [
    "Forgotten. Reports go to your private chats.",
    "បានបំភ្លេច។ របាយការណ៍ទៅជជែកឯកជនរបស់អ្នក។",
  ],
  rg_t_DAILY: ["Daily reports", "របាយការណ៍ប្រចាំថ្ងៃ"],
  rg_t_URGENT: ["Urgent", "បន្ទាន់"],
  rg_t_MONEY: ["Money", "ប្រាក់"],
  rg_t_TASKS: ["Tasks", "ការងារ"],
  rg_t_AI_STAFF: ["AI staff", "បុគ្គលិក AI"],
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
