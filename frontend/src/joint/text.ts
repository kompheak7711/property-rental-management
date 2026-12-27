// DL-243: the words of the Joint Inspection. Khmer is new and needs the native check.

import { englishOnly, type Language } from "../signInText";

const TEXT = {
  ji: ["Joint Inspection", "ការត្រួតពិនិត្យរួម"],
  ji_many: ["Joint Inspections", "ការត្រួតពិនិត្យរួម"],
  ji_sub: [
    "Move-in and move-out checks of the room, signed by the tenant and staff",
    "ការត្រួតពិនិត្យបន្ទប់ពេលចូល និងចាកចេញ ដែលអ្នកជួល និងបុគ្គលិកចុះហត្ថលេខា",
  ],
  MOVE_IN: ["Move-in", "ពេលចូល"],
  MOVE_OUT: ["Move-out", "ពេលចាកចេញ"],
  DRAFT: ["Draft", "សេចក្តីព្រាង"],
  DONE: ["Done", "រួចរាល់"],
  REPLACED: ["Replaced", "បានជំនួស"],
  GOOD: ["Good", "ល្អ"],
  BROKEN: ["Broken", "ខូច"],
  MISSING: ["Missing", "បាត់"],
  all: ["All", "ទាំងអស់"],
  f_kind: ["Kind", "ប្រភេទ"],
  f_status: ["Status", "ស្ថានភាព"],
  c_no: ["Number", "លេខ"],
  c_kind: ["Kind", "ប្រភេទ"],
  c_unit: ["Unit", "បន្ទប់"],
  c_lease: ["Lease and tenant", "កិច្ចសន្យា និងអ្នកជួល"],
  c_date: ["Date", "កាលបរិច្ឆេទ"],
  c_problems: ["Problems", "បញ្ហា"],
  c_status: ["Status", "ស្ថានភាព"],
  none: ["No Joint Inspections yet.", "មិនទាន់មានការត្រួតពិនិត្យរួមនៅឡើយ។"],
  f_none: [
    "No Joint Inspection matches these filters.",
    "គ្មានការត្រួតពិនិត្យរួមត្រូវនឹងតម្រងទាំងនេះទេ។",
  ],
  loading: ["Loading…", "កំពុងផ្ទុក…"],
  failed: [
    "The Joint Inspections could not be read.",
    "មិនអាចអានការត្រួតពិនិត្យរួមបានទេ។",
  ],
  retry: ["Try again", "ព្យាយាមម្តងទៀត"],
  marked_of: ["{0} of {1} marked", "បានសម្គាល់ {0} ក្នុងចំណោម {1}"],
  new_n: ["{0} new", "{0} ថ្មី"],
  no_problems: ["None", "គ្មាន"],
  replaces: ["Replaces {0}", "ជំនួស {0}"],
  replaced_by: ["Replaced by {0}", "ត្រូវបានជំនួសដោយ {0}"],
  back: ["Back to Inspections", "ត្រឡប់ទៅការត្រួតពិនិត្យ"],
  // The form
  step1: ["Rooms and items", "បន្ទប់ និងរបស់របរ"],
  step2: ["Keys and meters", "កូនសោ និងនាឡិកា"],
  step3: ["Sign", "ចុះហត្ថលេខា"],
  steps: ["Steps", "ជំហាន"],
  next: ["Next", "បន្ទាប់"],
  prev: ["Back", "ថយក្រោយ"],
  all_good: ["All good", "ល្អទាំងអស់"],
  all_good_h: [
    "Mark every line not yet marked in {0} as Good",
    "សម្គាល់ជួរដែលមិនទាន់សម្គាល់ក្នុង {0} ថាល្អ",
  ],
  note: ["Note", "កំណត់ចំណាំ"],
  note_need: ["Write what is wrong", "សរសេរអ្វីដែលខុស"],
  photo_add: ["Add photo", "បន្ថែមរូបថត"],
  photo_remove: ["Remove photo", "ដករូបថតចេញ"],
  photo_n: ["Photo {0}", "រូបថត {0}"],
  photo_max: ["At most 5 photos", "រូបថតច្រើនបំផុត 5"],
  at_move_in: ["At move-in: {0}", "ពេលចូល៖ {0}"],
  at_move_in_none: ["Not checked at move-in", "មិនបានពិនិត្យពេលចូល"],
  new_since: ["New since move-in", "ថ្មីតាំងពីពេលចូល"],
  tenant_caused: ["Tenant caused", "អ្នកជួលបង្ក"],
  pet_caused: ["Caused by a pet", "បង្កដោយសត្វចិញ្ចឹម"],
  tenant_caused_h: [
    "Lines with Tenant caused ticked become damage findings on the Move-out page. The Manager decides the charge there.",
    "ជួរដែលធីក «អ្នកជួលបង្ក» ក្លាយជាការរកឃើញការខូចខាតនៅលើទំព័រចាកចេញ។ អ្នកគ្រប់គ្រងសម្រេចការគិតថ្លៃនៅទីនោះ។",
  ],
  qty: ["× {0}", "× {0}"],
  room_itself: ["The room itself", "បន្ទប់ផ្ទាល់"],
  keys: ["Keys", "កូនសោ"],
  door_keys: ["Door keys", "កូនសោទ្វារ"],
  key_cards: ["Key cards", "កាតសោ"],
  mailbox_keys: ["Mailbox keys", "កូនសោប្រអប់សំបុត្រ"],
  other_keys: ["Other", "ផ្សេងៗ"],
  other_keys_note: ["What other keys", "កូនសោផ្សេងទៀតអ្វីខ្លះ"],
  keys_given: ["Given at move-in: {0}", "បានផ្តល់ពេលចូល៖ {0}"],
  keys_short: [
    "Fewer keys than were given at move-in.",
    "កូនសោតិចជាងចំនួនដែលបានផ្តល់ពេលចូល។",
  ],
  meters: ["Meters", "នាឡិកា"],
  ELECTRICITY: ["Electricity meter", "នាឡិកាអគ្គិសនី"],
  WATER: ["Water meter", "នាឡិកាទឹក"],
  // DL-340 review fix 2: the number read off the meter is a reading (Khmer អំណាន).
  reading: ["Meter reading", "អំណាន"],
  reading_bad: [
    "Write the number on the meter, for example 1250.5",
    "សរសេរលេខលើនាឡិកា ឧទាហរណ៍ 1250.5",
  ],
  meter_photo: ["Photo of the meter", "រូបថតនាឡិកា"],
  utilities_differs: [
    "Utilities has {0} for this day. Check the meter again.",
    "ផ្នែកសេវាប្រើប្រាស់មាន {0} សម្រាប់ថ្ងៃនេះ។ សូមពិនិត្យនាឡិកាម្តងទៀត។",
  ],
  move_in_reading: ["At move-in: {0}", "ពេលចូល៖ {0}"],
  no_meters: [
    "This Unit has no meter in use.",
    "បន្ទប់នេះគ្មាននាឡិកាកំពុងប្រើទេ។",
  ],
  // Signing
  sign_check: [
    "Read this with the tenant before signing.",
    "សូមអានជាមួយអ្នកជួលមុនពេលចុះហត្ថលេខា។",
  ],
  sum_good: ["{0} Good", "ល្អ {0}"],
  sum_broken: ["{0} Broken", "ខូច {0}"],
  sum_missing: ["{0} Missing", "បាត់ {0}"],
  sum_caused: ["{0} the tenant caused", "អ្នកជួលបង្ក {0}"],
  not_ready: [
    "Before signing: mark every line, write a note for each problem, the keys and the meter readings.",
    "មុនពេលចុះហត្ថលេខា៖ សម្គាល់គ្រប់ជួរ សរសេរកំណត់ចំណាំសម្រាប់បញ្ហានីមួយៗ កូនសោ និងអំណាននាឡិកា។",
  ],
  tenant_sign: ["Tenant signs here", "អ្នកជួលចុះហត្ថលេខានៅទីនេះ"],
  staff_sign: ["Staff member signs here", "បុគ្គលិកចុះហត្ថលេខានៅទីនេះ"],
  tenant_first: ["The tenant signs first.", "អ្នកជួលចុះហត្ថលេខាមុន។"],
  sign_clear: ["Clear", "លុប"],
  sign_save: ["Save signature", "រក្សាហត្ថលេខា"],
  sign_again: ["Sign again", "ចុះហត្ថលេខាម្តងទៀត"],
  signed_at: ["Signed {0}", "បានចុះហត្ថលេខា {0}"],
  signed_by: ["Signed by {0}, {1}", "ចុះហត្ថលេខាដោយ {0}, {1}"],
  sign_empty: ["Sign in the box first.", "សូមចុះហត្ថលេខាក្នុងប្រអប់ជាមុន។"],
  sign_cleared: [
    "A change after signing clears both signatures. Sign again.",
    "ការកែប្រែក្រោយចុះហត្ថលេខា លុបហត្ថលេខាទាំងពីរ។ សូមចុះហត្ថលេខាម្តងទៀត។",
  ],
  finish: ["Finish", "បញ្ចប់"],
  finish_h: [
    "Finishing makes a Problem report for each new Broken or Missing line.",
    "ការបញ្ចប់ បង្កើតរបាយការណ៍បញ្ហាសម្រាប់ជួរខូច ឬបាត់ថ្មីនីមួយៗ។",
  ],
  finished: ["{0} is done.", "{0} រួចរាល់។"],
  finished_reports: [
    "Problem reports made: {0}.",
    "របាយការណ៍បញ្ហាដែលបានបង្កើត៖ {0}។",
  ],
  finished_findings: [
    "{0} damage finding(s) are on the Move-out page for the Manager.",
    "ការរកឃើញការខូចខាត {0} នៅលើទំព័រចាកចេញសម្រាប់អ្នកគ្រប់គ្រង។",
  ],
  saving: ["Saving…", "កំពុងរក្សាទុក…"],
  saved: ["Saved", "បានរក្សាទុក"],
  // Done view
  done_on: ["Done {0} by {1}", "រួចរាល់ {0} ដោយ {1}"],
  report: ["Problem report {0}", "របាយការណ៍បញ្ហា {0}"],
  finding: ["Damage finding", "ការរកឃើញការខូចខាត"],
  replace: ["Replace", "ជំនួស"],
  replace_t: ["Replace {0}", "ជំនួស {0}"],
  replace_h: [
    "A new inspection starts from what this one says. When it is signed, it takes this one's place.",
    "ការត្រួតពិនិត្យថ្មីចាប់ផ្តើមពីអ្វីដែលមួយនេះនិយាយ។ ពេលចុះហត្ថលេខា វាជំនួសមួយនេះ។",
  ],
  reason: ["Why is it replaced?", "ហេតុអ្វីបានជាជំនួស?"],
  reason_need: ["Say why it is replaced.", "សូមប្រាប់ហេតុផលនៃការជំនួស។"],
  start_replace: ["Start the replacement", "ចាប់ផ្តើមការជំនួស"],
  cancel: ["Cancel", "បោះបង់"],
  // DL-244: the Unit page card. Khmer is new and needs the native check.
  unit_all: ["See all {0} on Inspections", "មើលទាំង {0} នៅការត្រួតពិនិត្យ"],
  // DL-244: opens the PDF copy, the same file the Tenant bot sends.
  print: ["Print or save PDF", "បោះពុម្ព ឬរក្សាទុក PDF"],
  // Lease card and Move-out page
  lease_t: ["Joint Inspection", "ការត្រួតពិនិត្យរួម"],
  start_in: ["Start move-in inspection", "ចាប់ផ្តើមការត្រួតពិនិត្យពេលចូល"],
  start_out: ["Start move-out inspection", "ចាប់ផ្តើមការត្រួតពិនិត្យពេលចាកចេញ"],
  go_on: ["Go on with {0}", "បន្តជាមួយ {0}"],
  open: ["Open {0}", "បើក {0}"],
  in_missing: [
    "Move-in inspection not done",
    "មិនទាន់ធ្វើការត្រួតពិនិត្យពេលចូល",
  ],
  out_missing: [
    "Do the move-out Joint Inspection before the Final Settlement.",
    "សូមធ្វើការត្រួតពិនិត្យរួមពេលចាកចេញ មុនការទូទាត់ចុងក្រោយ។",
  ],
  out_no_move_in: [
    "There was no move-in inspection, so every problem counts as new.",
    "គ្មានការត្រួតពិនិត្យពេលចូល ដូច្នេះបញ្ហាទាំងអស់រាប់ជាថ្មី។",
  ],
  not_allowed: [
    "Your role cannot do Joint Inspections.",
    "តួនាទីរបស់អ្នកមិនអាចធ្វើការត្រួតពិនិត្យរួមបានទេ។",
  ],
  // Errors
  e_stale: [
    "Someone changed this inspection meanwhile.",
    "មានគេកែប្រែការត្រួតពិនិត្យនេះក្នុងពេលនោះ។",
  ],
  // DL-428: it can be the person's own change, so nobody is named.
  e_changed: englishOnly(
    "This inspection has changed since the app last read it.",
  ),
  // T123 (DL-420): after a save that does not go through.
  e_not_known: englishOnly(
    "The app did not get a clear answer, so it is not known if this was saved in the inspection.",
  ),
  read_runs: englishOnly("It is being read again."),
  read_works: ["It was read again.", "វាត្រូវបានអានម្តងទៀត។"],
  read_failed: englishOnly("It could not be read again."),
  wait_list: englishOnly("These changes wait on this form:"),
  wait_finished: englishOnly(
    "This inspection is finished. These changes are not in it:",
  ),
  is_finished: englishOnly("This inspection is finished."),
  wait_one: englishOnly("{0} (saved now: {1})"),
  wait_good: englishOnly("{0} (saved now: {1}; this line is {2})"),
  wait_replaces: englishOnly("{0} (it replaces the photo that is saved now)"),
  box_gone: englishOnly(
    "The box you typed in is gone. Your text is in the list.",
  ),
  wait_photo: englishOnly("A photo"),
  wait_save: englishOnly("Save these changes"),
  wait_leave_out: englishOnly("Do not save these changes"),
  not_saved_one: englishOnly("Not saved: {0}."),
  // DL-436: a wrong key count, Other keys that cannot be 0 yet, and their text while Other is 0.
  count_bad: englishOnly("Write a whole number from 0 to 99."),
  clear_first: englishOnly(
    'First clear the text in "What other keys". Then write 0 again.',
  ),
  count_first: englishOnly(
    "Other is 0 now. If there are other keys, first write how many. Then write the text again.",
  ),
  // DL-426: a photo, a signature, a photo removal and Finish are named.
  not_known_one: englishOnly(
    "The app did not get a clear answer, so it is not known if this was saved in the inspection: {0}. Check the inspection.",
  ),
  not_through: englishOnly("This did not go through: {0}."),
  photo_removed: englishOnly("The photo is removed: {0}."),
  // DL-430: the app does not know who removed it, so nobody is named.
  photo_gone: englishOnly(
    "The photo that you asked to remove is not in the inspection any more: {0}.",
  ),
  tenant_signature: englishOnly("The tenant's signature"),
  staff_signature: englishOnly("The staff member's signature"),
  sign_out_q: englishOnly(
    "Sign out now? Some changes on this Joint Inspection may not be saved. What is not saved will be lost.",
  ),
  leave_q: englishOnly(
    "Leave this page? Some changes on this Joint Inspection may not be saved. What is not saved will be lost.",
  ),
  yes: englishOnly("Yes"),
  no: englishOnly("No"),
  e_forbidden: [
    "Your role cannot do this.",
    "តួនាទីរបស់អ្នកមិនអាចធ្វើការនេះបានទេ។",
  ],
  e_picture: [
    "Use a JPG, PNG or WEBP picture of at most 10 MB.",
    "សូមប្រើរូបភាព JPG, PNG ឬ WEBP មិនលើស 10 MB។",
  ],
  e_files: [
    "The app cannot keep photos yet. Ask the Owner to set up the photos folder.",
    "កម្មវិធីមិនទាន់អាចរក្សារូបថតបានទេ។ សូមស្នើម្ចាស់ឱ្យរៀបចំថតរូបថត។",
  ],
  e_other: [
    "This was not saved. Check the connection and try again.",
    "មិនបានរក្សាទុកទេ។ សូមពិនិត្យការតភ្ជាប់ ហើយព្យាយាមម្តងទៀត។",
  ],
  missing_one: [
    "This Joint Inspection was not found.",
    "រកមិនឃើញការត្រួតពិនិត្យរួមនេះទេ។",
  ],
  // DL-340 (owner 04/12/2026, "Full redesign"): the Inspections page opens on the work to do.
  // Khmer is new and needs the native check.
  page_loading: ["Loading inspections…", "កំពុងផ្ទុកការត្រួតពិនិត្យ…"],
  page_failed: [
    "The inspections could not be loaded.",
    "មិនអាចផ្ទុកការត្រួតពិនិត្យបានទេ។",
  ],
  page_right: [
    "You need the right Read Units to see inspections.",
    "អ្នកត្រូវមានសិទ្ធិ អានបន្ទប់ ដើម្បីមើលការត្រួតពិនិត្យ។",
  ],
  sum_late: ["{0} late", "យឺត {0}"],
  sum_today: ["{0} today", "ថ្ងៃនេះ {0}"],
  sum_week: ["{0} this week", "សប្តាហ៍នេះ {0}"],
  sum_progress: ["{0} in progress", "កំពុងធ្វើ {0}"],
  sum_clear: ["Nothing due this week", "គ្មានអ្វីដល់ពេលសប្តាហ៍នេះទេ"],
  start_new: ["Start inspection", "ចាប់ផ្តើមការត្រួតពិនិត្យ"],
  tabs: ["Inspection lists", "បញ្ជីការត្រួតពិនិត្យ"],
  tab_todo: ["To do", "ត្រូវធ្វើ"],
  tab_done: ["Done", "រួចរាល់"],
  tab_checks: ["Unit checks", "ការត្រួតពិនិត្យបន្ទប់"],
  continue_t: ["Continue", "បន្ត"],
  continue_h: [
    "Inspections started and not finished yet.",
    "ការត្រួតពិនិត្យដែលបានចាប់ផ្តើម តែមិនទាន់បញ្ចប់។",
  ],
  due_t: ["Due", "ដល់ពេល"],
  due_h: [
    "Leases that start or end from 7 days ago to 7 days ahead, with no Joint Inspection yet.",
    "កិច្ចសន្យាដែលចាប់ផ្តើម ឬបញ្ចប់ពី 7 ថ្ងៃមុន ដល់ 7 ថ្ងៃខាងមុខ ដែលមិនទាន់មានការត្រួតពិនិត្យរួម។",
  ],
  recent_t: ["Done recently", "រួចរាល់ថ្មីៗ"],
  all_done: ["All done inspections", "ការត្រួតពិនិត្យរួចរាល់ទាំងអស់"],
  todo_none_t: ["Nothing to do now", "គ្មានអ្វីត្រូវធ្វើឥឡូវនេះទេ"],
  todo_none: [
    "No Lease starts or ends in the next 7 days without a Joint Inspection.",
    "គ្មានកិច្ចសន្យាចាប់ផ្តើម ឬបញ្ចប់ក្នុង 7 ថ្ងៃខាងមុខ ដែលគ្មានការត្រួតពិនិត្យរួមទេ។",
  ],
  late: ["Late", "យឺត"],
  today: ["Today", "ថ្ងៃនេះ"],
  lease_starts: ["Lease starts {0}", "កិច្ចសន្យាចាប់ផ្តើម {0}"],
  lease_ends: ["Lease ends {0}", "កិច្ចសន្យាបញ្ចប់ {0}"],
  start: ["Start", "ចាប់ផ្តើម"],
  go_on_btn: ["Continue", "បន្ត"],
  open_btn: ["Open", "បើក"],
  more_n: ["Show {0} more", "បង្ហាញ {0} ទៀត"],
  progress_of: ["{0} of {1} lines marked", "បានសម្គាល់ {0} ក្នុងចំណោម {1} ជួរ"],
  problems_n: ["Problems: {0}", "បញ្ហា៖ {0}"],
  problems_none: ["No problems", "គ្មានបញ្ហា"],
  problems_new: ["Problems: {0} ({1} new)", "បញ្ហា៖ {0} ({1} ថ្មី)"],
  done_none: [
    "No finished inspection yet.",
    "មិនទាន់មានការត្រួតពិនិត្យដែលបានបញ្ចប់ទេ។",
  ],
  older_t: [
    "Older move-out inspections (before Joint Inspections)",
    "ការត្រួតពិនិត្យពេលចាកចេញចាស់ៗ (មុនការត្រួតពិនិត្យរួម)",
  ],
  findings_n: ["Findings: {0}", "លទ្ធផល៖ {0}"],
  uc_none_t: ["No Unit check yet", "មិនទាន់មានការត្រួតពិនិត្យបន្ទប់ទេ"],
  uc_none: [
    "Staff send Unit checks from the Telegram Staff bot.",
    "បុគ្គលិកផ្ញើការត្រួតពិនិត្យបន្ទប់ពីបូតបុគ្គលិក Telegram។",
  ],
  k_REGULAR: ["Regular check", "ការត្រួតពិនិត្យធម្មតា"],
  k_AFTER_REPAIR: ["After repair", "បន្ទាប់ពីជួសជុល"],
  checked_by: ["Checked by {0}", "ត្រួតពិនិត្យដោយ {0}"],
  reports_none: ["All good", "ល្អទាំងអស់"],
  start_t: ["Start an inspection", "ចាប់ផ្តើមការត្រួតពិនិត្យ"],
  start_help: [
    "Find the Unit. The app finds its Lease.",
    "ស្វែងរកបន្ទប់។ កម្មវិធីរកកិច្ចសន្យារបស់វា។",
  ],
  start_find: ["Unit or tenant", "បន្ទប់ ឬអ្នកជួល"],
  start_none: [
    "No Lease matches. Only signed Leases can be inspected.",
    "គ្មានកិច្ចសន្យាត្រូវគ្នាទេ។ មានតែកិច្ចសន្យាដែលបានចុះហត្ថលេខាទេ ដែលអាចត្រួតពិនិត្យបាន។",
  ],
  start_failed: [
    "The inspection was not started. Check the connection and try again.",
    "មិនបានចាប់ផ្តើមការត្រួតពិនិត្យទេ។ សូមពិនិត្យការតភ្ជាប់ ហើយព្យាយាមម្តងទៀត។",
  ],
  // DL-432: a Start with no clear answer, and one whose answer came too late to open it.
  start_not_known: englishOnly(
    "The app did not get a clear answer, so it is not known if the inspection was started. Look for it under Continue on the Inspections page first.",
  ),
  is_started: englishOnly(
    "The inspection is started: {0}. Look for it under Continue on the Inspections page.",
  ),
  // DL-434: where a started one is, a Start on its way, and the list after it.
  look_continue: englishOnly(
    "Look for it under Continue on the Inspections page.",
  ),
  start_runs: englishOnly(
    "The inspection is being started. The buttons here are off until the answer comes.",
  ),
  starting: englishOnly("Starting…"),
  list_again: englishOnly("The list is being read again."),
  close: ["Close", "បិទ"],
  // The form, DL-340.
  form_title: ["{0} · {1}", "{0} · {1}"],
  rooms: ["Rooms", "បន្ទប់"],
  left_n: ["{0} left", "នៅសល់ {0}"],
  not_marked: ["Not marked yet", "មិនទាន់សម្គាល់"],
  next_step: ["Next: {0}", "បន្ទាប់៖ {0}"],
  move_in_photos: ["Photos at move-in", "រូបថតពេលចូល"],
  move_in_photo_n: ["Move-in photo {0}", "រូបថតពេលចូល {0}"],
  photo_remove_q: ["Remove this photo?", "ដករូបថតនេះចេញ?"],
  photo_remove_yes: ["Remove", "ដកចេញ"],
  photo_keep: ["Keep", "ទុក"],
  sign_hint: [
    "Sign with a finger inside the box, then tap Save signature.",
    "ចុះហត្ថលេខាដោយម្រាមដៃក្នុងប្រអប់ រួចចុច រក្សាហត្ថលេខា។",
  ],
  finished_t: ["Finished", "បានបញ្ចប់"],
  replace_btn: ["Replace this inspection", "ជំនួសការត្រួតពិនិត្យនេះ"],
} as const;

export type JointTextKey = keyof typeof TEXT;

export function jt(
  language: Language,
  key: JointTextKey,
  ...values: (string | number)[]
): string {
  let words: string = TEXT[key][language === "en" ? 0 : 1];
  values.forEach((value, index) => {
    // A function, so that a "$" in a text a person typed is shown as typed.
    words = words.replace(`{${String(index)}}`, () => String(value));
  });
  return words;
}

/** "2026-11-16" as "16/11/2026", as the app writes days. */
export function dayText(day: string): string {
  return day.slice(0, 10).split("-").reverse().join("/");
}
