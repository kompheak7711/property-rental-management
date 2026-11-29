// V1.3 bug fix 29/11/2026 (browser test report): the words of the My account page in English
// and Khmer. Before this the page was English only (lang="en"). All Khmer here is new and needs
// the native check, like every Khmer text before the app is used.

import type { Language } from "../signInText";

const TEXT = {
  heading: ["Account and access", "គណនី និងការចូលប្រើ"],
  session: ["Current session", "វគ្គចូលប្រើបច្ចុប្បន្ន"],
  idle_expiry: ["Signs out if idle at", "ចាកចេញ បើមិនប្រើរហូតដល់"],
  absolute_expiry: ["Signs out at the latest at", "ចាកចេញយ៉ាងយូរបំផុតនៅ"],
  mfa: ["Second check used", "ការផ្ទៀងផ្ទាត់ទីពីរដែលបានប្រើ"],
  mfa_none: ["None", "គ្មាន"],
  mfa_totp: ["Authenticator code", "លេខកូដកម្មវិធីផ្ទៀងផ្ទាត់"],
  mfa_recovery_code: ["Recovery code", "លេខកូដសង្គ្រោះ"],
  recent: ["Password checked again at", "បានពិនិត្យពាក្យសម្ងាត់ម្តងទៀតនៅ"],
  not_recorded: ["Not yet", "មិនទាន់"],
  unavailable: ["Unavailable", "មិនមាន"],
  session_help: [
    "The app returns to sign-in after 30 minutes without use, or after 24 hours in all. Times are Phnom Penh time.",
    "កម្មវិធីត្រឡប់ទៅទំព័រចូលវិញ បន្ទាប់ពីមិនប្រើ ៣០ នាទី ឬសរុប ២៤ ម៉ោង។ ម៉ោងទាំងនេះជាម៉ោងភ្នំពេញ។",
  ],
  reauth_open: [
    "Check my password again for protected settings",
    "ពិនិត្យពាក្យសម្ងាត់ខ្ញុំម្តងទៀត សម្រាប់ការកំណត់ដែលការពារ",
  ],
  reauth_cancel: ["Cancel password check", "បោះបង់ការពិនិត្យពាក្យសម្ងាត់"],
  password: ["Password", "ពាក្យសម្ងាត់"],
  code: [
    "Authenticator code, when asked",
    "លេខកូដកម្មវិធីផ្ទៀងផ្ទាត់ ពេលត្រូវការ",
  ],
  reauth_confirm: ["Check password", "ពិនិត្យពាក្យសម្ងាត់"],
  reauth_done: [
    "Password checked. You can now change protected settings.",
    "បានពិនិត្យពាក្យសម្ងាត់។ ឥឡូវអ្នកអាចប្តូរការកំណត់ដែលការពារបាន។",
  ],
  reauth_failed: [
    "The password or code was not accepted. Check them and try again.",
    "ពាក្យសម្ងាត់ ឬលេខកូដមិនត្រឹមត្រូវ។ សូមពិនិត្យ ហើយសាកម្តងទៀត។",
  ],
  recovery: ["Recovery safety", "សុវត្ថិភាពលេខកូដសង្គ្រោះ"],
  recovery_help: [
    "Each recovery code works once and is shown only once. Keep them outside the app, in a safe place.",
    "លេខកូដសង្គ្រោះនីមួយៗប្រើបានតែម្តង ហើយបង្ហាញតែម្តង។ សូមរក្សាទុកនៅខាងក្រៅកម្មវិធី ក្នុងកន្លែងមានសុវត្ថិភាព។",
  ],
  recovery_staff: [
    "Staff cannot reset an Owner or Manager account. The office computer checks every right, whatever the role name.",
    "បុគ្គលិកមិនអាចកំណត់គណនីម្ចាស់ ឬអ្នកគ្រប់គ្រងឡើងវិញបានទេ។ កុំព្យូទ័រការិយាល័យពិនិត្យសិទ្ធិគ្រប់យ៉ាង មិនថាតួនាទីឈ្មោះអ្វីទេ។",
  ],
  no_codes: ["You have no recovery codes.", "អ្នកមិនមានលេខកូដសង្គ្រោះទេ។"],
  codes_left: [
    "Your recovery codes: {0} still work. {1} {2}.",
    "លេខកូដសង្គ្រោះរបស់អ្នក៖ {0} នៅប្រើបាន។ {1} {2}។",
  ],
  made_issued: ["First made", "បង្កើតដំបូង"],
  made_regenerated: ["Replaced", "បានជំនួស"],
  made_setup: ["Made by the server set-up", "បង្កើតដោយការដំឡើងម៉ាស៊ីនមេ"],
  reauth_first: [
    "Check your password again before you make or replace recovery codes.",
    "សូមពិនិត្យពាក្យសម្ងាត់ម្តងទៀត មុនពេលបង្កើត ឬជំនួសលេខកូដសង្គ្រោះ។",
  ],
  generate: [
    "Generate one-time recovery codes",
    "បង្កើតលេខកូដសង្គ្រោះប្រើម្តង",
  ],
  check_failed: [
    "Your recovery codes could not be checked. Reload the page to try again.",
    "មិនអាចពិនិត្យលេខកូដសង្គ្រោះរបស់អ្នកបានទេ។ សូមផ្ទុកទំព័រឡើងវិញ ដើម្បីសាកម្តងទៀត។",
  ],
  replace: ["Replace my recovery codes", "ជំនួសលេខកូដសង្គ្រោះរបស់ខ្ញុំ"],
  codes_region: ["One-time recovery codes", "លេខកូដសង្គ្រោះប្រើម្តង"],
  shown_once: ["Shown once:", "បង្ហាញតែម្តង៖"],
  shown_once_help: [
    "save each code outside this app. Each code works only once.",
    "សូមរក្សាទុកលេខកូដនីមួយៗនៅខាងក្រៅកម្មវិធីនេះ។ លេខកូដនីមួយៗប្រើបានតែម្តង។",
  ],
  replace_set: ["Invalidate and replace this set", "បោះបង់ ហើយជំនួសឈុតនេះ"],
  saved: ["I saved these codes—clear them", "ខ្ញុំបានរក្សាទុកហើយ—សម្អាតវាចេញ"],
  cleared: [
    "Recovery codes were cleared from this screen and cannot be shown again.",
    "លេខកូដសង្គ្រោះត្រូវបានសម្អាតពីអេក្រង់នេះ ហើយមិនអាចបង្ហាញម្តងទៀតបានទេ។",
  ],
  generated: [
    "Recovery codes were generated. Save them now; they will not be shown again.",
    "បានបង្កើតលេខកូដសង្គ្រោះ។ សូមរក្សាទុកឥឡូវនេះ ព្រោះវានឹងមិនបង្ហាញម្តងទៀតទេ។",
  ],
  generate_failed: [
    "Recovery codes could not be generated.",
    "មិនអាចបង្កើតលេខកូដសង្គ្រោះបានទេ។",
  ],
  replaced: [
    "The old recovery codes no longer work. Save this new set now.",
    "លេខកូដសង្គ្រោះចាស់លែងប្រើបានហើយ។ សូមរក្សាទុកឈុតថ្មីនេះឥឡូវនេះ។",
  ],
  replace_failed: [
    "Recovery codes could not be replaced.",
    "មិនអាចជំនួសលេខកូដសង្គ្រោះបានទេ។",
  ],
} as const satisfies Record<string, readonly [string, string]>;

export type AccountTextKey = keyof typeof TEXT;

/** The words of the My account page in the chosen language, with {0}, {1}… filled in. */
export function act(
  language: Language,
  key: AccountTextKey,
  ...values: string[]
): string {
  const text = TEXT[key][language === "km" ? 1 : 0];
  return text.replace(
    /\{(\d)\}/g,
    (_, index: string) => values[Number(index)] ?? "",
  );
}
