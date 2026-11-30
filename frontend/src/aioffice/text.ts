// AI Manager upgrade step 6 (DL-291): the words of the AI office page and New task, from the
// phase 4 mock-up. All Khmer here is new and needs the native check.

import type { Language } from "../signInText";

const TEXT = {
  ao_sub: [
    "What each AI staff did, one day at a time. Each line opens the record it is about. Only the buttons that also exist in the bot work here.",
    "អ្វីដែលបុគ្គលិក AI នីមួយៗបានធ្វើ ម្ដងមួយថ្ងៃ។ បន្ទាត់នីមួយៗបើកកំណត់ត្រាដែលវានិយាយអំពី។ មានតែប៊ូតុងដែលមានក្នុងបូតដែរប៉ុណ្ណោះ ដែលប្រើបាននៅទីនេះ។",
  ],
  ao_prev: ["Previous day", "ថ្ងៃមុន"],
  ao_next: ["Next day", "ថ្ងៃបន្ទាប់"],
  ao_today: ["Today", "ថ្ងៃនេះ"],
  ao_day_today: ["{0} · Today", "{0} · ថ្ងៃនេះ"],
  ao_loading: ["Loading…", "កំពុងផ្ទុក…"],
  ao_lists: ["Lists of the day", "បញ្ជីប្រចាំថ្ងៃ"],
  ao_failed: [
    "The AI office could not be read. Try again.",
    "មិនអាចអានការិយាល័យ AI បានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  ao_retry: ["Try again", "ព្យាយាមម្ដងទៀត"],
  ao_forbidden: [
    "The AI office is for the Owner and the Manager.",
    "ការិយាល័យ AI សម្រាប់ម្ចាស់ និងអ្នកគ្រប់គ្រង។",
  ],
  // The AI staff cards.
  st_AI_MANAGER: ["AI Manager", "អ្នកគ្រប់គ្រង AI"],
  st_TENANT_HELPER: ["Tenant helper", "ជំនួយការ AI អ្នកជួល"],
  st_FRONT_DESK_AI: ["Front desk AI", "AI ផ្នែកទទួលភ្ញៀវ"],
  st_ACCOUNTANT_AI: ["Accountant AI", "AI គណនេយ្យករ"],
  st_off: ["Off", "បិទ"],
  st_nothing: ["Nothing this day", "គ្មានអ្វីនៅថ្ងៃនេះ"],
  st_cost: ["{0} of {1} this month", "{0} ក្នុងចំណោម {1} ខែនេះ"],
  st_used: ["{0}% of this month's limit used", "បានប្រើ {0}% នៃកម្រិតខែនេះ"],
  st_history: ["Open the history", "បើកប្រវត្តិ"],
  n_reviews_1: ["1 review", "ការពិនិត្យ 1"],
  n_reviews: ["{0} reviews", "ការពិនិត្យ {0}"],
  n_suggestions_1: ["1 suggestion", "ការណែនាំ 1"],
  n_suggestions: ["{0} suggestions", "ការណែនាំ {0}"],
  n_questions_1: ["1 question to staff", "សំណួរទៅបុគ្គលិក 1"],
  n_questions: ["{0} questions to staff", "សំណួរទៅបុគ្គលិក {0}"],
  n_warnings_1: ["1 warning", "ការព្រមាន 1"],
  n_warnings: ["{0} warnings", "ការព្រមាន {0}"],
  n_answers_1: ["1 answer", "ចម្លើយ 1"],
  n_answers: ["{0} answers", "ចម្លើយ {0}"],
  n_faq_1: ["1 FAQ suggestion", "សំណើ FAQ 1"],
  n_faq: ["{0} FAQ suggestions", "សំណើ FAQ {0}"],
  n_handovers_1: ["1 hand-over", "ការបញ្ជូនបន្ត 1"],
  n_handovers: ["{0} hand-overs", "ការបញ្ជូនបន្ត {0}"],
  n_requests_1: ["1 request card", "កាតសំណើ 1"],
  n_requests: ["{0} request cards", "កាតសំណើ {0}"],
  n_bills_read_1: ["1 bill read", "វិក្កយបត្របានអាន 1"],
  n_bills_read: ["{0} bills read", "វិក្កយបត្របានអាន {0}"],
  n_bills_not_read_1: ["1 bill not read", "វិក្កយបត្រមិនបានអាន 1"],
  n_bills_not_read: ["{0} bills not read", "វិក្កយបត្រមិនបានអាន {0}"],
  books_ok: ["Books check: no problem", "ការពិនិត្យបញ្ជី៖ គ្មានបញ្ហា"],
  books_found: [
    "Books check: {0} to fix, {1} to check",
    "ការពិនិត្យបញ្ជី៖ ត្រូវកែ {0}, ត្រូវពិនិត្យ {1}",
  ],
  books_running: ["Books check: running", "ការពិនិត្យបញ្ជី៖ កំពុងដំណើរការ"],
  books_no_ai: [
    "Books check: done without AI",
    "ការពិនិត្យបញ្ជី៖ ធ្វើដោយគ្មាន AI",
  ],
  books_failed: ["Books check: failed", "ការពិនិត្យបញ្ជី៖ បរាជ័យ"],
  // Suggestions.
  sg_title: ["Suggestions", "ការណែនាំ"],
  sg_none: ["No suggestions this day.", "គ្មានការណែនាំនៅថ្ងៃនេះទេ។"],
  sg_time: ["Time", "ម៉ោង"],
  sg_what: ["What needs attention", "អ្វីដែលត្រូវយកចិត្តទុកដាក់"],
  sg_suggested: ["AI suggested", "AI បានណែនាំ"],
  sg_happened: ["What happened", "អ្វីបានកើតឡើង"],
  sg_by: ["Decided by", "សម្រេចដោយ"],
  sg_due: ["{0}, due {1}", "{0}, ថ្ងៃកំណត់ {1}"],
  sg_no_person: ["Nobody picked yet", "មិនទាន់ជ្រើសនរណាទេ"],
  sg_given: ["Task given: {0}", "បានផ្ដល់ការងារ៖ {0}"],
  sg_given_to: ["{0}, due {1}", "{0}, ថ្ងៃកំណត់ {1}"],
  sg_not_now: ["Not now", "មិនមែនឥឡូវ"],
  sg_not_decided: ["Not decided", "មិនបានសម្រេច"],
  sg_waiting: ["Waiting", "កំពុងរង់ចាំ"],
  sg_give: ["Give task", "ផ្ដល់ការងារ"],
  sg_change: ["Change", "ផ្លាស់ប្ដូរ"],
  sg_cancel: ["Cancel", "បោះបង់"],
  sg_who: ["Who", "នរណា"],
  sg_when: ["Due day", "ថ្ងៃកំណត់"],
  sg_pick: ["Pick an employee", "ជ្រើសបុគ្គលិក"],
  sg_in_app: ["{0}, {1} (AI office)", "{0}, {1} (ការិយាល័យ AI)"],
  sg_in_bot: ["{0}, {1}", "{0}, {1}"],
  sg_done_given: [
    "Task given. The employee has it in the Staff bot now.",
    "បានផ្ដល់ការងារ។ បុគ្គលិកទទួលបានវាក្នុងបូតបុគ្គលិកហើយ។",
  ],
  sg_done_not_now: [
    "Closed as Not now. The AI will not suggest it again for 3 days.",
    "បានបិទជា មិនមែនឥឡូវ។ AI នឹងមិនណែនាំម្ដងទៀតរយៈពេល 3 ថ្ងៃ។",
  ],
  sg_r_ALREADY: [
    "Someone decided this card first. The newest is shown.",
    "មានគេសម្រេចកាតនេះមុនហើយ។ កំពុងបង្ហាញថ្មីបំផុត។",
  ],
  sg_r_DECIDED: [
    "Someone decided this card first. The newest is shown.",
    "មានគេសម្រេចកាតនេះមុនហើយ។ កំពុងបង្ហាញថ្មីបំផុត។",
  ],
  sg_r_CLOSED: [
    "This card is closed: it was not decided in time.",
    "កាតនេះបានបិទ៖ មិនបានសម្រេចទាន់ពេលទេ។",
  ],
  sg_r_NOT_FREE: [
    "This employee does not work on that day. Pick another employee or day.",
    "បុគ្គលិកនេះមិនធ្វើការនៅថ្ងៃនោះទេ។ សូមជ្រើសបុគ្គលិក ឬថ្ងៃផ្សេង។",
  ],
  sg_r_NO_PERSON: [
    "Pick an employee first with Change.",
    "សូមជ្រើសបុគ្គលិកជាមុនសិន ដោយប្រើ ផ្លាស់ប្ដូរ។",
  ],
  sg_r_OUT_OF_RANGE: [
    "The due day must be from today to 7 days ahead.",
    "ថ្ងៃកំណត់ត្រូវចាប់ពីថ្ងៃនេះ ដល់ 7 ថ្ងៃខាងមុខ។",
  ],
  sg_r_other: [
    "The app did not take this. The newest is shown.",
    "កម្មវិធីមិនបានទទួលយកទេ។ កំពុងបង្ហាញថ្មីបំផុត។",
  ],
  // Tasks.
  tk_title: ["Tasks", "ការងារ"],
  tk_new: ["New task", "ការងារថ្មី"],
  tk_none: ["No tasks this day.", "គ្មានការងារនៅថ្ងៃនេះទេ។"],
  tk_task: ["Task", "ការងារ"],
  tk_employee: ["Employee", "បុគ្គលិក"],
  tk_due: ["Due", "ថ្ងៃកំណត់"],
  tk_status: ["Status", "ស្ថានភាព"],
  tk_given_by: ["Given by", "ផ្ដល់ដោយ"],
  tk_OPEN: ["Open", "បើក"],
  tk_LATE: ["Late", "យឺត"],
  tk_DONE: ["Done", "រួចរាល់"],
  tk_DONE_at: ["Done {0}", "រួចរាល់ {0}"],
  tk_CANNOT_DO: ["Cannot do", "មិនអាចធ្វើបាន"],
  tk_note: ["Note: {0}", "កំណត់ចំណាំ៖ {0}"],
  tk_ai: ["AI suggested", "AI បានណែនាំ"],
  tk_hand: ["by hand", "ដោយដៃ"],
  tk_given_at: ["{0}, {1}", "{0}, {1}"],
  // New task.
  nt_title: ["New task", "ការងារថ្មី"],
  nt_sub: [
    "The employee gets it in the Staff bot at once, with Done and Cannot do.",
    "បុគ្គលិកទទួលបានវាក្នុងបូតបុគ្គលិកភ្លាមៗ ជាមួយ រួចរាល់ និង មិនអាចធ្វើបាន។",
  ],
  nt_due: ["Due day", "ថ្ងៃកំណត់"],
  nt_due_help: [
    "From today to 7 days ahead.",
    "ចាប់ពីថ្ងៃនេះ ដល់ 7 ថ្ងៃខាងមុខ។",
  ],
  nt_employee: ["Employee", "បុគ្គលិក"],
  nt_pick: ["Pick an employee", "ជ្រើសបុគ្គលិក"],
  nt_employee_help: [
    "Only employees linked to the Staff bot and not on leave that day.",
    "មានតែបុគ្គលិកដែលភ្ជាប់បូតបុគ្គលិក ហើយមិនឈប់សម្រាកនៅថ្ងៃនោះប៉ុណ្ណោះ។",
  ],
  nt_no_people: [
    "Nobody can take a task that day: no employee linked to the Staff bot is at work.",
    "គ្មាននរណាអាចទទួលការងារនៅថ្ងៃនោះទេ៖ គ្មានបុគ្គលិកភ្ជាប់បូតបុគ្គលិកធ្វើការទេ។",
  ],
  nt_about: ["About (if there is one)", "អំពី (បើមាន)"],
  nt_nothing: ["Nothing", "គ្មាន"],
  nt_units: ["Units", "បន្ទប់"],
  nt_reports: ["Open Problem reports", "របាយការណ៍បញ្ហាដែលបើក"],
  nt_unit: ["Unit {0}", "បន្ទប់ {0}"],
  nt_report: ["{0} · {1}", "{0} · {1}"],
  nt_urgent: ["urgent", "បន្ទាន់"],
  nt_task_title: ["Title", "ចំណងជើង"],
  nt_details: ["Details", "ព័ត៌មានលម្អិត"],
  nt_details_help: [
    "Sent as you write it. Staff read Khmer best.",
    "ផ្ញើដូចដែលអ្នកសរសេរ។ បុគ្គលិកអានភាសាខ្មែរបានល្អបំផុត។",
  ],
  nt_required: ["Required", "ត្រូវការ"],
  nt_give: ["Give task", "ផ្ដល់ការងារ"],
  nt_giving: ["Giving…", "កំពុងផ្ដល់…"],
  nt_cancel: ["Cancel", "បោះបង់"],
  nt_need_employee: ["Pick an employee.", "សូមជ្រើសបុគ្គលិក។"],
  nt_need_title: ["Write a title.", "សូមសរសេរចំណងជើង។"],
  nt_long_title: [
    "The title can be up to 100 letters.",
    "ចំណងជើងអាចមានរហូតដល់ 100 តួអក្សរ។",
  ],
  nt_long_details: [
    "The details can be up to 1,000 letters.",
    "ព័ត៌មានលម្អិតអាចមានរហូតដល់ 1,000 តួអក្សរ។",
  ],
  nt_bad_day: [
    "Pick a day from today to 7 days ahead.",
    "សូមជ្រើសថ្ងៃចាប់ពីថ្ងៃនេះ ដល់ 7 ថ្ងៃខាងមុខ។",
  ],
  nt_given: [
    "Task {0} given. {1} has it in the Staff bot now.",
    "បានផ្ដល់ការងារ {0}។ {1} ទទួលបានវាក្នុងបូតបុគ្គលិកហើយ។",
  ],
  nt_e_AI_OFFICE_NOT_FREE: [
    "This employee does not work on that day. Pick another employee or day.",
    "បុគ្គលិកនេះមិនធ្វើការនៅថ្ងៃនោះទេ។ សូមជ្រើសបុគ្គលិក ឬថ្ងៃផ្សេង។",
  ],
  nt_e_AI_OFFICE_NOT_LINKED: [
    "This employee is not linked to the Staff bot.",
    "បុគ្គលិកនេះមិនបានភ្ជាប់បូតបុគ្គលិកទេ។",
  ],
  nt_e_AI_OFFICE_OUT_OF_RANGE: [
    "Pick a day from today to 7 days ahead.",
    "សូមជ្រើសថ្ងៃចាប់ពីថ្ងៃនេះ ដល់ 7 ថ្ងៃខាងមុខ។",
  ],
  nt_e_AI_OFFICE_NOT_FOUND: [
    "This employee, Unit or Problem report is not at this Property any more. Pick again.",
    "បុគ្គលិក បន្ទប់ ឬរបាយការណ៍បញ្ហានេះលែងនៅអចលនទ្រព្យនេះហើយ។ សូមជ្រើសម្ដងទៀត។",
  ],
  nt_e_other: [
    "The app did not accept this task. Check the values and try again.",
    "កម្មវិធីមិនទទួលយកការងារនេះទេ។ សូមពិនិត្យតម្លៃ ហើយព្យាយាមម្ដងទៀត។",
  ],
  nt_failed: [
    "The task could not be given. Try again.",
    "មិនអាចផ្ដល់ការងារបានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  nt_choices_failed: [
    "The employees for that day could not be read. Try again.",
    "មិនអាចអានបុគ្គលិកសម្រាប់ថ្ងៃនោះបានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  // Questions to staff.
  qs_title: ["Questions to staff", "សំណួរទៅបុគ្គលិក"],
  qs_none: ["No questions this day.", "គ្មានសំណួរនៅថ្ងៃនេះទេ។"],
  qs_time: ["Time", "ម៉ោង"],
  qs_to: ["To", "ទៅ"],
  qs_question: ["Question", "សំណួរ"],
  qs_answer: ["Answer", "ចម្លើយ"],
  qs_yes: ["Yes, {0}", "បាទ/ចាស, {0}"],
  qs_no: ["No, {0}", "ទេ, {0}"],
  qs_replied: ["Replied, {0}", "បានឆ្លើយ, {0}"],
  qs_no_answer: [
    "No answer in 2 office hours",
    "គ្មានចម្លើយក្នុង 2 ម៉ោងការិយាល័យ",
  ],
  qs_waiting: ["Waiting", "កំពុងរង់ចាំ"],
  // Hand-overs.
  ho_title: ["Hand-overs", "ការបញ្ជូនបន្ត"],
  ho_none: ["No hand-overs this day.", "គ្មានការបញ្ជូនបន្តនៅថ្ងៃនេះទេ។"],
  ho_time: ["Time", "ម៉ោង"],
  ho_from: ["From", "ពី"],
  ho_summary: ["The AI's summary", "សេចក្ដីសង្ខេបរបស់ AI"],
  ho_sent: ["Sent to", "ផ្ញើទៅ"],
  ho_answer: ["Answer", "ចម្លើយ"],
  ho_manager: ["the Manager", "អ្នកគ្រប់គ្រង"],
  ho_answered: ["{0} replied, {1}", "{0} បានឆ្លើយ, {1}"],
  ho_waiting: ["Waiting", "កំពុងរង់ចាំ"],
  ho_src_tenant: [
    "Tenant helper could not answer",
    "ជំនួយការ AI អ្នកជួលមិនអាចឆ្លើយបាន",
  ],
  ho_src_desk: [
    "Front desk AI could not answer",
    "AI ផ្នែកទទួលភ្ញៀវមិនអាចឆ្លើយបាន",
  ],
  // FAQ suggestions.
  fq_title: ["FAQ suggestions", "សំណើ FAQ"],
  fq_none: ["No FAQ suggestions this day.", "គ្មានសំណើ FAQ នៅថ្ងៃនេះទេ។"],
  fq_question: ["Question", "សំណួរ"],
  fq_answer: ["Answer (English and Khmer)", "ចម្លើយ (អង់គ្លេស និងខ្មែរ)"],
  fq_for: ["For", "សម្រាប់"],
  fq_BOTH: [
    "Tenant helper and Front desk AI",
    "ជំនួយការ AI អ្នកជួល និង AI ផ្នែកទទួលភ្ញៀវ",
  ],
  fq_TENANT: ["Tenant helper", "ជំនួយការ AI អ្នកជួល"],
  fq_CUSTOMER: ["Front desk AI", "AI ផ្នែកទទួលភ្ញៀវ"],
  fq_happened: ["What happened", "អ្វីបានកើតឡើង"],
  fq_by: ["Decided by", "សម្រេចដោយ"],
  fq_added: ["Added to FAQ", "បានបន្ថែមទៅ FAQ"],
  fq_no: ["No", "ទេ"],
  fq_not_decided: ["Not decided", "មិនបានសម្រេច"],
  fq_waiting: ["Waiting", "កំពុងរង់ចាំ"],
  fq_add: ["Add to FAQ", "បន្ថែមទៅ FAQ"],
  fq_say_no: ["No", "ទេ"],
  fq_done_added: [
    "Added to the FAQ. All AI staff use it from now on.",
    "បានបន្ថែមទៅ FAQ។ បុគ្គលិក AI ទាំងអស់ប្រើវាចាប់ពីឥឡូវ។",
  ],
  fq_done_no: [
    "Closed as No. The AI staff do not use it.",
    "បានបិទជា ទេ។ បុគ្គលិក AI មិនប្រើវាទេ។",
  ],
  // Record links.
  ln_unit: ["Unit {0}", "បន្ទប់ {0}"],
  // All reports in one place (DL-292): the Reports list. The Khmer is new and needs the
  // native check.
  rp_title: ["Reports", "របាយការណ៍"],
  rp_topics: ["Report topics", "ប្រធានបទរបាយការណ៍"],
  rp_all: ["All", "ទាំងអស់"],
  rp_DAILY: ["Daily reports", "របាយការណ៍ប្រចាំថ្ងៃ"],
  rp_URGENT: ["Urgent", "បន្ទាន់"],
  rp_MONEY: ["Money", "ប្រាក់"],
  rp_TASKS: ["Tasks", "ការងារ"],
  rp_AI_STAFF: ["AI staff", "បុគ្គលិក AI"],
  rp_search: ["Search all days", "ស្វែងរកគ្រប់ថ្ងៃ"],
  rp_search_hint: ["Search all days, e.g. U305", "ស្វែងរកគ្រប់ថ្ងៃ ឧ. U305"],
  rp_search_button: ["Search", "ស្វែងរក"],
  rp_clear: ["Clear search", "សម្អាតការស្វែងរក"],
  rp_searching: ["Searching…", "កំពុងស្វែងរក…"],
  rp_short: [
    "Type at least 2 letters to search.",
    "សូមវាយយ៉ាងហោចណាស់ 2 តួអក្សរ ដើម្បីស្វែងរក។",
  ],
  rp_search_failed: [
    "The search did not work. Try again.",
    "ការស្វែងរកមិនដំណើរការទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  rp_found: [
    '{0} found for "{1}" in all days. Clear the search to go back to the day.',
    'រកឃើញ {0} សម្រាប់ "{1}" ក្នុងគ្រប់ថ្ងៃ។ សម្អាតការស្វែងរក ដើម្បីត្រឡប់ទៅថ្ងៃនោះវិញ។',
  ],
  rp_found_max: [
    'The newest {0} found for "{1}" in all days. Add more words to find fewer. Clear the search to go back to the day.',
    'របាយការណ៍ថ្មីបំផុត {0} សម្រាប់ "{1}" ក្នុងគ្រប់ថ្ងៃ។ បន្ថែមពាក្យ ដើម្បីរកឱ្យចំជាងនេះ។ សម្អាតការស្វែងរក ដើម្បីត្រឡប់ទៅថ្ងៃនោះវិញ។',
  ],
  rp_failed: [
    "The reports could not be read. Try again.",
    "មិនអាចអានរបាយការណ៍បានទេ។ សូមព្យាយាមម្ដងទៀត។",
  ],
  rp_none: ["No reports here.", "គ្មានរបាយការណ៍នៅទីនេះទេ។"],
  rp_none_found: [
    "No report has these words.",
    "គ្មានរបាយការណ៍ណាមានពាក្យទាំងនេះទេ។",
  ],
  rp_note: [
    "Tap a report to open it. The Manager sees the Manager's own copy of the AI reviews. A report shows only to people with the right to see what it is about, such as payments.",
    "ចុចលើរបាយការណ៍ ដើម្បីបើកវា។ អ្នកគ្រប់គ្រងឃើញច្បាប់ចម្លងរបស់ខ្លួននៃការពិនិត្យ AI។ របាយការណ៍បង្ហាញតែអ្នកដែលមានសិទ្ធិមើលរឿងដែលវានិយាយអំពី ដូចជាការទូទាត់។",
  ],
} as const satisfies Record<string, readonly [string, string]>;

export type AoTextKey = keyof typeof TEXT;

/** The words for `key`, with {0}, {1} … filled in. */
export function aot(
  language: Language,
  key: AoTextKey,
  ...values: (string | number)[]
): string {
  const text: string = TEXT[key][language === "km" ? 1 : 0];
  return text.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}

/** Whether a text key exists (for codes from the server). */
export function hasAoText(key: string): key is AoTextKey {
  return Object.hasOwn(TEXT, key);
}

const WEEKDAYS = {
  en: [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ],
  km: [
    "ថ្ងៃអាទិត្យ",
    "ថ្ងៃច័ន្ទ",
    "ថ្ងៃអង្គារ",
    "ថ្ងៃពុធ",
    "ថ្ងៃព្រហស្បតិ៍",
    "ថ្ងៃសុក្រ",
    "ថ្ងៃសៅរ៍",
  ],
} as const;

/** "2026-11-29" → "Sunday 29/11/2026" (dd/mm/yyyy, the app's way). */
export function dayName(language: Language, day: string): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  const names = language === "km" ? WEEKDAYS.km : WEEKDAYS.en;
  return `${names[weekday] ?? ""} ${String(date).padStart(2, "0")}/${String(month).padStart(2, "0")}/${String(year)}`;
}
