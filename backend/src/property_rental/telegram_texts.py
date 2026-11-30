# ruff: noqa: E501, RUF001  (DL-279: Chinese and Korean texts use their own punctuation)
"""The fixed texts the bots send, in Khmer and English (bots plan: "The bot replies ... are fixed
texts"). A message in the outbox names a text code and its details; the send job puts them
together here. Only the named fields of a text are filled in; nothing else from the details is
ever sent. Staff texts are Khmer only (owner rule); for them the English is the same Khmer text.
"""

from __future__ import annotations

import string
import urllib.parse
from collections.abc import Mapping
from typing import Final

MAX_FIELD_CHARACTERS: Final = 300
# A field the bot builds itself from fixed texts (My requests), or a long answer or note, may
# be longer.
LONG_FIELDS: Final = {
    "list": 3000,
    "text": 600,
    "answer": 800,
    "note": 500,
    "notice": 1500,
    "reply": 3000,
    "words": 1000,  # a tenant's or customer's own words in a hand-over (DL-290)
    "details": 1000,  # the details of a task given on the AI office page (DL-291)
}
# A keyboard whose buttons the bot builds (FAQ questions, Unit Types, days, months): at most
# this many, each this long.
MAX_CHOICES: Final = 30
MAX_CHOICE_CHARACTERS: Final = 60
MAX_MESSAGE_CHARACTERS: Final = 4000
# DL-279: the languages only the Customer bot speaks besides Khmer and English.
CHAT_ONLY_LANGUAGES: Final = frozenset({"zh", "ko"})

TEXTS: Final[dict[str, dict[str, str]]] = {
    # Step 1: the test the owner runs after setup ("a test message goes from a test bot into
    # the app and back").
    "base.ping_reply": {
        "km": "✅ ប្រព័ន្ធបានទទួលសាររបស់អ្នក ({bot})។ ការភ្ជាប់ដំណើរការល្អ។",
        "en": "✅ The office app received your message ({bot}). The connection is working.",
    },
    # Step 2a: the Tenant bot, Start, language and linking (owner rules of 2 and 3 Nov 2026;
    # tenant mock-up v15). The Khmer waits for the native-speaker check.
    "tenant.welcome": {
        "km": (
            "សូមស្វាគមន៍មកកាន់ CHETANA Residence support។\n"
            "Welcome to CHETANA Residence support.\n\n"
            "សូមជ្រើសរើសភាសា។ Please choose your language."
        ),
        "en": (
            "សូមស្វាគមន៍មកកាន់ CHETANA Residence support។\n"
            "Welcome to CHETANA Residence support.\n\n"
            "សូមជ្រើសរើសភាសា។ Please choose your language."
        ),
    },
    "tenant.hello": {
        "km": (
            "សង្ឃឹមថាលោកអ្នកសុខសប្បាយជាទេ។\nតើយើងអាចជួយអ្វីលោកអ្នកបានថ្ងៃនេះ?\n"
            "សូមភ្ជាប់កិច្ចសន្យាជួលរបស់លោកអ្នកជាមុនសិន។"
        ),
        "en": (
            "We hope you are doing well.\nHow can we help you today?\nPlease link your Lease first."
        ),
    },
    "tenant.hello_linked": {
        "km": "សូមស្វាគមន៍ {name}។ លោកអ្នកបានភ្ជាប់ជាមួយបន្ទប់ {unit}។ តើលោកអ្នកត្រូវការអ្វី?",
        "en": "Welcome, {name}. You are linked to Unit {unit}. How can we help you today?",
    },
    "tenant.ask_phone": {
        "km": ("សូមចុច «ចែករំលែកលេខទូរស័ព្ទ» ខាងក្រោម។ បន្ទាប់មក សូមសរសេរឈ្មោះ និងលេខបន្ទប់របស់លោកអ្នក។"),
        "en": ("Please tap “Share my phone number” below. Then type your name and your Unit."),
    },
    "tenant.ask_phone_again": {
        "km": "សូមចុច «ចែករំលែកលេខទូរស័ព្ទ» ខាងក្រោម។ មានតែលេខរបស់លោកអ្នកផ្ទាល់ទេ ដែលអាចភ្ជាប់បាន។",
        "en": "Please tap “Share my phone number” below. Only your own phone number can be used.",
    },
    "tenant.ask_name": {
        "km": "សូមអរគុណ។ សូមសរសេរឈ្មោះពេញរបស់លោកអ្នក ដូចក្នុងកិច្ចសន្យាជួល។",
        "en": "Thank you. Please type your full name as written on your Lease.",
    },
    "tenant.ask_unit": {
        "km": "សូមអរគុណ។ សូមសរសេរលេខបន្ទប់របស់លោកអ្នក ឧទាហរណ៍ 305។",
        "en": "Thank you. Please type your Unit number, for example 305.",
    },
    "tenant.linked": {
        "km": (
            "សូមស្វាគមន៍ {name}។ លោកអ្នកបានភ្ជាប់ជាមួយបន្ទប់ {unit}។ តើលោកអ្នកត្រូវការអ្វី?\n\n"
            "យើងប្រើលេខទូរស័ព្ទ ឈ្មោះ និងលេខបន្ទប់របស់លោកអ្នក "
            "តែដើម្បីស្វែងរកកិច្ចសន្យាជួល និងឆ្លើយតបសំណើរបស់លោកអ្នកប៉ុណ្ណោះ។"
        ),
        "en": (
            "Welcome, {name}. You are linked to Unit {unit}. How can we help you "
            "today?\n\nWe use your phone number, name and Unit only to find your "
            "Lease and answer your requests."
        ),
    },
    "tenant.no_match": {
        "km": (
            "យើងរកមិនឃើញអ្នកជួលដែលមានលេខទូរស័ព្ទ ឈ្មោះ និងបន្ទប់នេះទេ។ សូមពិនិត្យ៖\n"
            "• ឈ្មោះពេញរបស់លោកអ្នក ដូចក្នុងកិច្ចសន្យាជួល (លំដាប់ណាក៏បាន)\n"
            "• លេខបន្ទប់របស់លោកអ្នក ឧទាហរណ៍ 305\n"
            "លោកអ្នកនៅសល់ {tries_left} ដងទៀត។"
        ),
        "en": (
            "We could not find a Lease with this phone number, name and Unit. "
            "Please check:\n• Your full name as written on your Lease (any order is "
            "fine)\n• Your Unit number, for example 305\nYou have {tries_left} "
            "attempts left."
        ),
    },
    "tenant.blocked": {
        "km": ("ការភ្ជាប់ត្រូវបានបិទ 24 ម៉ោង បន្ទាប់ពីព្យាយាមខុស 5 ដង។ សូមទាក់ទងការិយាល័យ។"),
        "en": (
            "For your security, linking is paused for 24 hours after 5 failed "
            "attempts. Please contact the office."
        ),
    },
    "tenant.link_first": {
        "km": "សូមភ្ជាប់កិច្ចសន្យាជួលរបស់លោកអ្នកជាមុនសិន។",
        "en": "Please link your Lease first.",
    },
    # DL-214 (owner 11/11/2026): the one-time QR staff show at Lease signing or guest check-in.
    "tenant.linked_code": {
        "km": "សូមស្វាគមន៍ {name}។ លោកអ្នកបានភ្ជាប់ជាមួយបន្ទប់ {unit}។ តើលោកអ្នកត្រូវការអ្វី?",
        "en": "Welcome, {name}. You are linked to Unit {unit}. What do you need?",
    },
    "tenant.code_bad": {
        "km": "QR នេះមិនដំណើរការទៀតទេ។ សូមសុំ QR ថ្មីពីការិយាល័យ។",
        "en": "This QR code does not work any more. Please ask the office for a new one.",
    },
    "tenant.code_ended": {
        "km": "កិច្ចសន្យាជួល ឬការស្នាក់នៅរបស់លោកអ្នកបានបញ្ចប់ហើយ។ សូមទាក់ទងការិយាល័យ។",
        "en": "Your Lease or stay has ended. Please contact the office.",
    },
    # DL-210: what the relay says while the office app is closed (owner 07/11/2026). The relay
    # cannot say the person's name, so "linked" names only the Unit.
    "tenant.linked_offline": {
        "km": ("សូមអរគុណ។ លោកអ្នកបានភ្ជាប់ជាមួយបន្ទប់ {unit} ហើយ។ ប្រសិនបើមានបញ្ហា សូមចុច «រាយការណ៍បញ្ហា»។"),
        "en": (
            "Thank you. You are linked to Unit {unit}. If you have a problem, tap Problem report."
        ),
    },
    "tenant.report_sent_offline": {
        "km": (
            "យើងបានទទួលរបាយការណ៍របស់លោកអ្នកហើយ។ ការិយាល័យរបស់យើងនឹងពិនិត្យមើល។ "
            "លោកអ្នកនឹងទទួលបានលេខរបាយការណ៍ឆាប់ៗនេះ។"
        ),
        "en": (
            "We got your report. Our office will check it. You will get the report number soon."
        ),
    },
    "tenant.report_sent_offline_urgent": {
        "km": (
            "យើងបានទទួលរបាយការណ៍បន្ទាន់របស់លោកអ្នកហើយ។ "
            "យើងបានប្រាប់អ្នកថែទាំដែលកំពុងប្រចាំការភ្លាមៗ។ "
            "ភ្លើងឆេះ ឬគ្រោះថ្នាក់៖ សូមទូរស័ព្ទ 118 ឬ 117 ជាមុនសិន។"
        ),
        "en": (
            "We got your urgent report. We told the caretaker on shift at once. "
            "Fire or danger: call 118 or 117 first."
        ),
    },
    # Invoices on Telegram (DL-211, owner 8 Nov 2026): each issued Invoice and one reminder 3 days
    # before the due date while it is not fully paid. The Khmer waits for the native check.
    "tenant.invoice": {
        "km": (
            "🧾 វិក្កយបត្រថ្មី {number}\n{unit}\n\n{list}\n\n"
            "សរុប៖ {total}\nត្រូវបង់៖ {to_pay}\nកាលបរិច្ឆេទកំណត់បង់៖ {due}\n\n"
            "សូមបង់ប្រាក់មុនកាលបរិច្ឆេទកំណត់។ សូមអរគុណ។"
        ),
        "en": (
            "🧾 New Invoice {number}\n{unit}\n\n{list}\n\n"
            "Total: {total}\nTo pay: {to_pay}\nDue date: {due}\n\n"
            "Please pay by the due date. Thank you."
        ),
    },
    "tenant.invoice_paid": {
        "km": ("🧾 វិក្កយបត្រ {number}\n{unit}\n\n{list}\n\nសរុប៖ {total}\nបានបង់រួចរាល់ហើយ។ សូមអរគុណ។"),
        "en": (
            "🧾 Invoice {number}\n{unit}\n\n{list}\n\n"
            "Total: {total}\nAlready paid in full. Thank you."
        ),
    },
    "tenant.invoice_reminder": {
        "km": (
            "⏰ សូមរំលឹក៖ វិក្កយបត្រ {number} សម្រាប់ {unit} ដល់កាលកំណត់បង់នៅថ្ងៃ {due}។\n"
            "នៅត្រូវបង់៖ {to_pay}\n\n"
            "ប្រសិនបើលោកអ្នកបានបង់រួចហើយ សូមអរគុណ ហើយមិនបាច់ខ្វល់នឹងសារនេះទេ។"
        ),
        "en": (
            "⏰ Reminder: Invoice {number} for {unit} is due on {due}.\n"
            "Still to pay: {to_pay}\n\n"
            "If you have already paid, thank you, and please ignore this message."
        ),
    },
    # DL-215: the Receipt of a Payment. Khmer is new and needs the native check.
    "tenant.receipt": {
        "km": (
            "✅ បង្កាន់ដៃ {number}\n{unit}\n"
            "កាលបរិច្ឆេទ៖ {date}\nបានទទួល៖ {amount} ({method})\n\n{list}\n\n"
            "សូមអរគុណសម្រាប់ការបង់ប្រាក់។"
        ),
        "en": (
            "✅ Receipt {number}\n{unit}\n"
            "Date: {date}\nReceived: {amount} ({method})\n\n{list}\n\n"
            "Thank you for your payment."
        ),
    },
    # DL-244: the copy of a Done Joint Inspection goes as its PDF with this caption. Khmer is
    # new and needs the native check.
    "tenant.joint_inspection": {
        "km": (
            "📋 ការត្រួតពិនិត្យរួម {number}\n{unit} · {kind} · {date}\n\n"
            "នេះជាច្បាប់ចម្លងដែលលោកអ្នក និងបុគ្គលិកបានចុះហត្ថលេខា។ សូមរក្សាទុក។"
        ),
        "en": (
            "📋 Joint Inspection {number}\n{unit} · {kind} · {date}\n\n"
            "This is the copy you and our staff member signed. Please keep it."
        ),
    },
    # DL-216: a notice from the office (water cut, building work). Khmer is new: native check.
    "tenant.notice": {
        "km": "📢 សេចក្តីជូនដំណឹងពីការិយាល័យ\n\n{notice}",
        "en": "📢 Notice from the office\n\n{notice}",
    },
    # DL-237 (owner 13 Nov 2026): the notices of day 10, 20 and 25 of the billed month go by
    # themselves at 09:00 while the Rent is unpaid, and the termination letter of day 30 when a
    # Manager or the Owner sends it. For a linked tenant the message is the notice, so the three
    # notices do not name a paper letter. The two codes of DL-217 keep their fields, so a
    # message queued before DL-237 still reads. Khmer is new and needs the native check.
    "tenant.rent_notice_1": {
        "km": (
            "⚠️ មិនទាន់បង់ថ្លៃឈ្នួល៖ លិខិតជូនដំណឹងទី ១ ក្នុងចំណោម ៣\n{unit}\n"
            "វិក្កយបត្រ {invoice} ដល់កាលកំណត់បង់នៅថ្ងៃ {due}។\n"
            "ថ្លៃឈ្នួលនៅត្រូវបង់៖ {amount}\n\n"
            "សូមបង់ឱ្យបានឆាប់តាមដែលអាចធ្វើបាន ឬទាក់ទងការិយាល័យ ប្រសិនបើមានបញ្ហា។\n"
            "ប្រសិនបើថ្លៃឈ្នួលនៅតែមិនបង់ លិខិតបញ្ចប់កិច្ចសន្យាអាចចេញចាប់ពីថ្ងៃ {letter_day}។\n"
            "សូមសួរការិយាល័យ ប្រសិនបើលោកអ្នកចង់បានលិខិតនេះជាក្រដាស។"
        ),
        "en": (
            "⚠️ Rent not paid: notice 1 of 3\n{unit}\n"
            "Invoice {invoice} was due on {due}.\n"
            "Rent still to pay: {amount}\n\n"
            "Please pay as soon as you can, or contact the office if there is a problem.\n"
            "If the Rent stays unpaid, a termination letter may be issued from {letter_day}.\n"
            "Ask the office if you want this notice on paper."
        ),
    },
    "tenant.rent_warning": {
        "km": (
            "⚠️ មិនទាន់បង់ថ្លៃឈ្នួល៖ លិខិតជូនដំណឹងទី ២ ក្នុងចំណោម ៣\n{unit}\n"
            "វិក្កយបត្រ {invoice} ដល់កាលកំណត់បង់នៅថ្ងៃ {due}។\n"
            "ថ្លៃឈ្នួលនៅត្រូវបង់៖ {amount}\n\n"
            "សូមបង់ឱ្យបានឆាប់តាមដែលអាចធ្វើបាន ឬទាក់ទងការិយាល័យ ប្រសិនបើមានបញ្ហា។\n"
            "ប្រសិនបើថ្លៃឈ្នួលនៅតែមិនបង់ លិខិតបញ្ចប់កិច្ចសន្យាអាចចេញបន្ទាប់។\n"
            "សូមសួរការិយាល័យ ប្រសិនបើលោកអ្នកចង់បានលិខិតនេះជាក្រដាស។"
        ),
        "en": (
            "⚠️ Rent not paid: notice 2 of 3\n{unit}\n"
            "Invoice {invoice} was due on {due}.\n"
            "Rent still to pay: {amount}\n\n"
            "Please pay as soon as you can, or contact the office if there is a problem.\n"
            "If the Rent stays unpaid, a termination letter may follow.\n"
            "Ask the office if you want this notice on paper."
        ),
    },
    "tenant.rent_notice_3": {
        "km": (
            "🔴 មិនទាន់បង់ថ្លៃឈ្នួល៖ លិខិតជូនដំណឹងទី ៣ ក្នុងចំណោម ៣\n{unit}\n"
            "វិក្កយបត្រ {invoice} ដល់កាលកំណត់បង់នៅថ្ងៃ {due}។\n"
            "ថ្លៃឈ្នួលនៅត្រូវបង់៖ {amount}\n\n"
            "នេះជាលិខិតជូនដំណឹងចុងក្រោយ។ ប្រសិនបើថ្លៃឈ្នួលមិនបានបង់គ្រប់មុនថ្ងៃ {letter_day} "
            "លិខិតបញ្ចប់កិច្ចសន្យាអាចចេញ។\n"
            "សូមបង់ ឬទាក់ទងការិយាល័យនៅថ្ងៃនេះ។\n"
            "សូមសួរការិយាល័យ ប្រសិនបើលោកអ្នកចង់បានលិខិតនេះជាក្រដាស។"
        ),
        "en": (
            "🔴 Rent not paid: notice 3 of 3\n{unit}\n"
            "Invoice {invoice} was due on {due}.\n"
            "Rent still to pay: {amount}\n\n"
            "This is the last notice. If the Rent is not paid in full before {letter_day}, "
            "a termination letter may be issued.\n"
            "Please pay or contact the office today.\n"
            "Ask the office if you want this notice on paper."
        ),
    },
    "tenant.rent_default": {
        "km": (
            "🔴 លិខិតបញ្ចប់កិច្ចសន្យា\n{unit}\n"
            "វិក្កយបត្រ {invoice} ដល់កាលកំណត់បង់នៅថ្ងៃ {due}។\n"
            "ថ្លៃឈ្នួលនៅត្រូវបង់៖ {amount}\n\n"
            "ថ្លៃឈ្នួលនៅតែមិនទាន់បង់ បន្ទាប់ពីលិខិតជូនដំណឹងបីលើក។ "
            "ការិយាល័យបានចេញលិខិតបញ្ចប់កិច្ចសន្យា តាមកិច្ចសន្យាជួលរបស់លោកអ្នក នៅថ្ងៃ {date}។\n"
            "សូមទាក់ទងការិយាល័យនៅថ្ងៃនេះ។\n"
            "លិខិតក្រដាសពីការិយាល័យ គឺជាច្បាប់ផ្លូវការ។"
        ),
        "en": (
            "🔴 Termination letter\n{unit}\n"
            "Invoice {invoice} was due on {due}.\n"
            "Rent still to pay: {amount}\n\n"
            "The Rent is still not paid after three notices. "
            "The office issued a termination letter under your Lease on {date}.\n"
            "Please contact the office today.\n"
            "The office's paper letter is the official copy."
        ),
    },
    "tenant.lease_warning": {
        "km": (
            "⚠️ ការព្រមានតាមកិច្ចសន្យាជួល លើកទី {sequence}\n{unit}\n"
            "កាលបរិច្ឆេទ៖ {date}\n\n"
            "អ្វីដែលបានកើតឡើង ({when})៖ {text}\n"
            "ប្រការក្នុងកិច្ចសន្យា៖ {rule}\n\n"
            "សូមទាក់ទងការិយាល័យ ប្រសិនបើលោកអ្នកមានសំណួរ។\n"
            "លិខិតក្រដាសពីការិយាល័យ គឺជាច្បាប់ផ្លូវការ។"
        ),
        "en": (
            "⚠️ Lease warning {sequence}\n{unit}\n"
            "Date: {date}\n\n"
            "What happened ({when}): {text}\n"
            "Lease rule: {rule}\n\n"
            "Please contact the office if you have a question.\n"
            "The office's paper letter is the official copy."
        ),
    },
    # DL-238 (owner 14 Nov 2026): notices for short-stay guests, to the links of the booking
    # (check-in QR). The check-out reminder at 18:00 the evening before, the late check-out notice,
    # the house-rule warnings staff write, and a charge still unpaid. Khmer is new: native check.
    "tenant.ss_check_out": {
        "km": (
            "🧳 រំលឹកអំពីការចាកចេញ\n{unit}\n"
            "ការចាកចេញរបស់លោកអ្នកគឺនៅថ្ងៃស្អែក {date} ម៉ោង {time}។\n"
            "ការចាកចេញយឺតរហូតដល់ម៉ោង {until} មានតម្លៃ {fee}។ "
            "សូមសួរផ្នែកទទួលភ្ញៀវមុនម៉ោង {time}។\n"
            "សូមអរគុណដែលបានស្នាក់នៅជាមួយយើង។"
        ),
        "en": (
            "🧳 Check-out reminder\n{unit}\n"
            "Your check-out is tomorrow, {date}, at {time}.\n"
            "Late check-out until {until} costs {fee}. Please ask the front desk before {time}.\n"
            "Thank you for staying with us."
        ),
    },
    "tenant.ss_check_out_free": {
        "km": (
            "🧳 រំលឹកអំពីការចាកចេញ\n{unit}\n"
            "ការចាកចេញរបស់លោកអ្នកគឺនៅថ្ងៃស្អែក {date} ម៉ោង {time}។\n"
            "ការចាកចេញយឺតរហូតដល់ម៉ោង {until} គឺឥតគិតថ្លៃសម្រាប់ការស្នាក់នៅរបស់លោកអ្នក។ "
            "សូមប្រាប់ផ្នែកទទួលភ្ញៀវមុនម៉ោង {time}។\n"
            "សូមអរគុណដែលបានស្នាក់នៅជាមួយយើង។"
        ),
        "en": (
            "🧳 Check-out reminder\n{unit}\n"
            "Your check-out is tomorrow, {date}, at {time}.\n"
            "Late check-out until {until} is free for your stay. "
            "Please tell the front desk before {time}.\n"
            "Thank you for staying with us."
        ),
    },
    "tenant.ss_check_out_late": {
        "km": (
            "🧳 រំលឹកអំពីការចាកចេញ\n{unit}\n"
            "ការចាកចេញរបស់លោកអ្នកគឺនៅថ្ងៃស្អែក {date} ម៉ោង {until} (ចាកចេញយឺត)។\n"
            "សូមអរគុណដែលបានស្នាក់នៅជាមួយយើង។"
        ),
        "en": (
            "🧳 Check-out reminder\n{unit}\n"
            "Your check-out is tomorrow, {date}, at {until} (late check-out).\n"
            "Thank you for staying with us."
        ),
    },
    "tenant.ss_late": {
        "km": (
            "⏰ ម៉ោងចាកចេញបានហួសហើយ\n{unit}\n"
            "ម៉ោងចាកចេញថ្ងៃនេះគឺ {time}។\n"
            "សូមចាកចេញឥឡូវនេះ ឬមកផ្នែកទទួលភ្ញៀវ ប្រសិនបើលោកអ្នកត្រូវការពេលបន្ថែម។"
        ),
        "en": (
            "⏰ Check-out time has passed\n{unit}\n"
            "Check-out time today was {time}.\n"
            "Please check out now, or come to the front desk if you need more time."
        ),
    },
    "tenant.ss_warning_1": {
        "km": (
            "⚠️ ការព្រមានអំពីវិន័យស្នាក់នៅ លើកទី ១\n{unit}\n"
            "កាលបរិច្ឆេទ៖ {date}\n\n"
            "អ្វីដែលបានកើតឡើង៖ {text}\n\n"
            "សូមគោរពវិន័យស្នាក់នៅ ដែលលោកអ្នកបានចុះហត្ថលេខានៅពេលចូលស្នាក់នៅ។ "
            "ការព្រមានលើកទី ២ គឺជាការព្រមានចុងក្រោយ។"
        ),
        "en": (
            "⚠️ House-rule warning 1\n{unit}\n"
            "Date: {date}\n\n"
            "What happened: {text}\n\n"
            "Please follow the house rules you signed at check-in. "
            "A second warning is the final warning."
        ),
    },
    "tenant.ss_warning_2": {
        "km": (
            "🔴 ការព្រមានចុងក្រោយអំពីវិន័យស្នាក់នៅ\n{unit}\n"
            "កាលបរិច្ឆេទ៖ {date}\n\n"
            "អ្វីដែលបានកើតឡើង៖ {text}\n\n"
            "នេះជាការព្រមានចុងក្រោយ។ ប្រសិនបើវិន័យស្នាក់នៅត្រូវបានបំពានម្តងទៀត "
            "អ្នកគ្រប់គ្រងអាចបញ្ចប់ការស្នាក់នៅរបស់លោកអ្នកមុនកាលកំណត់។ "
            "យប់ដែលមិនបានប្រើ មិនត្រូវបានសងប្រាក់វិញទេ។"
        ),
        "en": (
            "🔴 Final house-rule warning\n{unit}\n"
            "Date: {date}\n\n"
            "What happened: {text}\n\n"
            "This is the final warning. If the house rules are broken again, the manager may "
            "end your stay early. Nights not used are not paid back."
        ),
    },
    "tenant.ss_unpaid": {
        "km": (
            "💳 នៅមានប្រាក់ត្រូវបង់\n{unit}\n"
            "វិក្កយបត្រ {invoice}៖ នៅត្រូវបង់ {amount}។\n"
            "សូមបង់នៅផ្នែកទទួលភ្ញៀវនៅថ្ងៃនេះ។ សូមអរគុណ។"
        ),
        "en": (
            "💳 Payment still due\n{unit}\n"
            "Invoice {invoice}: {amount} still to pay.\n"
            "Please pay at the front desk today. Thank you."
        ),
    },
    "tenant.menu": {
        "km": "តើយើងអាចជួយអ្វីលោកអ្នកបាន?",
        "en": "How can we help you?",
    },
    # Step 2d part 2 (DL-170): Contact office and FAQ (tenant mock-up v15; app screens round 29).
    "tenant.contact_ask": {
        "km": ("សូមសរសេរសាររបស់លោកអ្នក។ ក្រុមការងាររបស់យើងឆ្លើយតបពីថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍ ម៉ោង ០៧:០០ ដល់ ១៧:០០។"),
        "en": ("Please write your message. Our team replies Monday to Saturday, 07:00 to 17:00."),
    },
    "tenant.contact_text_only": {
        "km": "សូមសរសេរសាររបស់លោកអ្នកជាអក្សរ។",
        "en": "Please write your message as text.",
    },
    "tenant.contact_saved": {
        "km": (
            "សូមអរគុណ។ យើងបានទទួលសាររបស់លោកអ្នក ហើយក្រុមការងារនឹងឆ្លើយតបនៅទីនេះ "
            "ពីថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍ ម៉ោង ០៧:០០ ដល់ ១៧:០០។"
        ),
        "en": (
            "Thank you. We have received your message. Our team will reply here, "
            "Monday to Saturday, 07:00 to 17:00."
        ),
    },
    "contact.reply": {
        "km": "ការឆ្លើយតបពីការិយាល័យ៖\n\n{text}",
        "en": "Reply from the office:\n\n{text}",
    },
    "tenant.faq_list": {
        "km": "សំណួរដែលសួរញឹកញាប់។ សូមចុចលើសំណួរមួយ។",
        "en": "Frequently asked questions. Tap a question.",
    },
    "tenant.faq_answer": {
        "km": "{question}\n\n{answer}\n\nមានសំណួរផ្សេងទៀតទេ?",
        "en": "{question}\n\n{answer}\n\nDo you have another question?",
    },
    "tenant.faq_none": {
        "km": "មិនទាន់មានសំណួរនៅឡើយទេ។ សូមចុច «ទាក់ទងការិយាល័យ» ដើម្បីសួរយើង។",
        "en": "There are no questions here yet. Please tap Contact office to ask us.",
    },
    # Step 2b: Problem report (owner rules of 3 Nov 2026, Problem report Part B; tenant
    # mock-up v15). The form itself is the Mini App page in relay/src/tenant_app.ts.
    "tenant.report_kind": {
        "km": (
            "តើជាបញ្ហាប្រភេទណា?\n"
            "• បញ្ហាក្នុងបន្ទប់៖ អ្វីមួយនៅក្នុងបន្ទប់របស់លោកអ្នក។ លោកអ្នកអាចសម្គាល់ថាបន្ទាន់។\n"
            "• បញ្ហាអគារ៖ កន្លែងរួម ឧទាហរណ៍ ជណ្ដើរ ចំណតយានយន្ត ជណ្ដើរយន្ត ឬទ្វារធំ។\n"
            "ភ្លើងឆេះ ឬគ្រោះថ្នាក់ឥឡូវនេះ៖ សូមទូរស័ព្ទ 118 (ពន្លត់អគ្គិភ័យ) ឬ 117 (ប៉ូលិស) ជាមុនសិន។"
        ),
        "en": (
            "What kind of problem is it?\n• Unit problem: something inside your "
            "Unit. You can mark it urgent.\n• Building problem: a shared area, for "
            "example stairs, parking, lift or gate.\nIn an emergency (fire or "
            "danger), call 118 (fire) or 117 (police) first."
        ),
    },
    "tenant.report_received": {
        "km": "យើងបានទទួលរបាយការណ៍ {number} របស់លោកអ្នក។ ស្ថានភាព៖ បានទទួល។\n"
        "យើងនឹងរៀបចំការមកពិនិត្យក្នុងរយៈពេល 1 ថ្ងៃធ្វើការ។",
        "en": "We have received your report {number}.\nWe will schedule a visit "
        "within 1 working day.",
    },
    "tenant.report_received_days": {
        "km": "យើងបានទទួលរបាយការណ៍ {number} របស់លោកអ្នក។ ស្ថានភាព៖ បានទទួល។\n"
        "យើងនឹងរៀបចំការមកពិនិត្យក្នុងរយៈពេល {days} ថ្ងៃធ្វើការ។",
        "en": "We have received your report {number}.\nWe will schedule a visit "
        "within {days} working days.",
    },
    "tenant.report_urgent": {
        "km": "យើងបានទទួលរបាយការណ៍ {number} របស់លោកអ្នក។ ស្ថានភាព៖ បានទទួល។\n"
        "នេះជារឿងបន្ទាន់៖ ក្រុមការងាររបស់យើងនឹងទាក់ទងលោកអ្នកក្នុងរយៈពេល 1 ម៉ោង។",
        "en": "We have received your report {number}.\nAs this is urgent, our team "
        "will contact you within 1 hour.",
    },
    "tenant.report_urgent_hours": {
        "km": "យើងបានទទួលរបាយការណ៍ {number} របស់លោកអ្នក។ ស្ថានភាព៖ បានទទួល។\n"
        "នេះជារឿងបន្ទាន់៖ ក្រុមការងាររបស់យើងនឹងទាក់ទងលោកអ្នកក្នុងរយៈពេល {hours} ម៉ោង។",
        "en": "We have received your report {number}.\nAs this is urgent, our team "
        "will contact you within {hours} hours.",
    },
    "tenant.report_building": {
        "km": "សូមអរគុណ។ យើងបានទទួលរបាយការណ៍ {number} របស់លោកអ្នក។ អ្នកគ្រប់គ្រងនឹងពិនិត្យវា។",
        "en": "Thank you. We have received your report {number}. Our manager will review it.",
    },
    "tenant.report_building_urgent": {
        "km": "សូមអរគុណ។ យើងបានទទួលរបាយការណ៍ {number} របស់លោកអ្នក។ "
        "នេះជារឿងបន្ទាន់៖ អ្នកថែទាំដែលកំពុងប្រចាំការនឹងមក។",
        "en": "Thank you. We have received your report {number}. As this is urgent, "
        "our caretaker on duty is on the way.",
    },
    "tenant.report_joined": {
        "km": "សូមអរគុណ។ យើងបានទទួលរបាយការណ៍ {number} របស់លោកអ្នក។ "
        "វាជាបញ្ហាដូចគ្នានឹង {main} ដែលយើងកំពុងដោះស្រាយរួចហើយ។",
        "en": "Thank you. We have received your report {number}. It is the same "
        "problem as {main}, which we are already working on.",
    },
    "tenant.report_not_linked": {
        "km": "កិច្ចសន្យាជួលរបស់លោកអ្នកមិនបានភ្ជាប់ទៀតទេ ដូច្នេះយើងមិនអាចរក្សាទុករបាយការណ៍នេះបានទេ។ "
        "សូមភ្ជាប់ម្ដងទៀត ឬទូរស័ព្ទមកការិយាល័យ។",
        "en": "Your Lease is no longer linked, so we could not save this report. "
        "Please link your Lease again, or call the office.",
    },
    "tenant.report_invalid": {
        "km": "យើងមិនអាចរក្សាទុករបាយការណ៍នេះបានទេ។ សូមបើកទម្រង់ម្ដងទៀត ហើយព្យាយាមម្ដងទៀត។",
        "en": "We could not save this report. Please open the form and try again.",
    },
    # Step 2d part 1 (DL-129): the tenant hears each step of a report and checks the repair
    # (tenant mock-up v15). The Khmer waits for the native-speaker check.
    "tenant.step_received": {
        "km": "យើងបានទទួលរបាយការណ៍ {number} របស់លោកអ្នក។ ស្ថានភាព៖ បានទទួល។",
        "en": "We have received your report {number}.",
    },
    "tenant.step_on_way": {
        "km": "{number}៖ ក្រុមការងាររបស់យើងកំពុងធ្វើដំណើរមក។",
        "en": "{number}: our team is on the way.",
    },
    "tenant.step_planned": {
        "km": "{number}៖ {technician} នឹងមកពិនិត្យនៅថ្ងៃ {day} ម៉ោង {time}។",
        "en": "{number}: {technician} will come on {day} at {time} to inspect the problem.",
    },
    "tenant.step_checked": {
        "km": "{number}៖ អ្នកបច្ចេកទេសរបស់យើងបានពិនិត្យរកមូលហេតុ។ យើងនឹងប្រាប់លោកអ្នកពីជំហានបន្ទាប់ឆាប់ៗនេះ។",
        "en": "{number}: our technician has inspected the problem. We will update "
        "you on the next step soon.",
    },
    "tenant.step_checked_fixed": {
        "km": "{number}៖ អ្នកបច្ចេកទេសរបស់យើងបានជួសជុលបញ្ហាបន្ទាន់ ហើយបានពិនិត្យរកមូលហេតុ។ "
        "យើងនឹងប្រាប់លោកអ្នកពីជំហានបន្ទាប់ឆាប់ៗនេះ។",
        "en": "{number}: our technician fixed the urgent problem and inspected the "
        "cause. We will update you on the next step soon.",
    },
    "tenant.step_owner_pays": {
        "km": "{number}៖ អ្នកបច្ចេកទេសរបស់យើងបានពិនិត្យហើយ។ យើងនឹងជួសជុលដោយមិនគិតថ្លៃលោកអ្នកទេ។ "
        "{technician} នឹងធ្វើការជួសជុល។",
        "en": "{number}: our technician has inspected the problem. We will repair it "
        "at no cost to you. {technician} will do the repair.",
    },
    "tenant.step_parts": {
        "km": "{number}៖ យើងកំពុងរង់ចាំគ្រឿងបន្លាស់។ យើងនឹងប្រាប់លោកអ្នកបន្ត។",
        "en": "{number}: we are waiting for parts. We will update you.",
    },
    "tenant.step_parts_arrived": {
        "km": "{number}៖ គ្រឿងបន្លាស់បានមកដល់ហើយ។ {technician} នឹងធ្វើការជួសជុល។",
        "en": "{number}: the parts arrived. {technician} will do the repair.",
    },
    "tenant.step_done_check": {
        "km": "{number}៖ ជួសជុលរួចរាល់ហើយ។ សូមពិនិត្យ ហើយចុច «ជួសជុលរួច» ឬ «មិនទាន់រួច»។ "
        "បើគ្មានការឆ្លើយតបក្នុងរយៈពេល {days} ថ្ងៃ វានឹងបិទដោយខ្លួនឯង។",
        "en": "{number}: the repair is complete. Please check and tap Fixed or Not "
        "fixed. If we do not hear from you within {days} days, the report will "
        "close automatically.",
    },
    "tenant.step_done": {
        "km": "{number}៖ ការជួសជុលបានរួចរាល់។ សូមអរគុណ។",
        "en": "{number}: the repair is done. Thank you.",
    },
    "tenant.step_repair_job": {
        "km": "{number}៖ សូមអរគុណ។ យើងបានរៀបចំការជួសជុល។",
        "en": "{number}: thank you. We have planned a repair.",
    },
    "tenant.step_cleaning": {
        "km": "{number}៖ សូមអរគុណ។ ក្រុមសម្អាតរបស់យើងបានដោះស្រាយរួចហើយ។",
        "en": "{number}: thank you. Our housekeeping team has taken care of it.",
    },
    "tenant.step_handled": {
        "km": "{number}៖ សូមអរគុណ។ អ្នកគ្រប់គ្រងបានដោះស្រាយរួចហើយ។",
        "en": "{number}: thank you. Our manager has taken care of it.",
    },
    "tenant.step_not_accepted": {
        "km": "{number}៖ យើងបានបិទរបាយការណ៍នេះ ព្រោះវាមិនមែនជាការជួសជុលទេ។ បើមានសំណួរ សូមទាក់ទងការិយាល័យ។",
        "en": "{number}: we closed this report because it is not a repair. "
        "Please contact the office if you have a question.",
    },
    "tenant.step_closed": {
        "km": "{number} បានបិទហើយ។ សូមអរគុណ។",
        "en": "{number} is closed. Thank you.",
    },
    "tenant.step_reopened": {
        "km": "{number} បានបើកម្ដងទៀត។ អ្នកបច្ចេកទេសរបស់យើងនឹងមកម្ដងទៀត។",
        "en": "{number} is open again. Our technician will come back.",
    },
    "tenant.step_joined": {
        "km": "របាយការណ៍ {number} របស់លោកអ្នកត្រូវបានភ្ជាប់ទៅ {main} ដែលជាបញ្ហាដូចគ្នា។ "
        "លោកអ្នកនឹងទទួលបានព័ត៌មានថ្មីៗរបស់វា។",
        "en": "Your report {number} has been merged with {main}, as it is the same "
        "problem. You will receive updates on {main}.",
    },
    "tenant.check_fixed": {
        "km": "សូមអរគុណ។ {number} បានបិទហើយ។",
        "en": "Thank you. {number} is closed.",
    },
    "tenant.check_not_fixed": {
        "km": "សូមទោស។ {number} បានបើកម្ដងទៀត។ អ្នកបច្ចេកទេសរបស់យើងនឹងមកម្ដងទៀត។",
        "en": "We are sorry. {number} has been reopened. Our technician will come back.",
    },
    "tenant.check_nothing": {
        "km": "ឥឡូវនេះ គ្មានការជួសជុលណាមួយរង់ចាំការពិនិត្យរបស់លោកអ្នកទេ។",
        "en": "There are no repairs waiting for you to check.",
    },
    "tenant.my_requests": {
        "km": "សំណើរបស់លោកអ្នក (បន្ទប់ {unit})៖\n\n{list}",
        "en": "Your requests (Unit {unit}):\n\n{list}",
    },
    "tenant.my_none": {
        "km": "លោកអ្នកមិនមានសំណើដែលកំពុងបើកទេឥឡូវនេះ។",
        "en": "You have no open requests now.",
    },
    # DL-273 (Tenant helper, AI staff 2): the relay's answer to a linked person's own words.
    # The Khmer needs the owner's check.
    "tenant.helper_checking": {
        "km": "កំពុងពិនិត្យ...",
        "en": "Checking...",
    },
    # DL-294 (owner 30 Nov 2026): said only while the server is down (on the cloud server the
    # office is never "closed"); the person gets "tenant.system_back" when it collects again.
    "tenant.helper_closed": {
        "km": (
            "ប្រព័ន្ធរបស់យើងកំពុងផ្អាកមួយរយៈខ្លី។ យើងបានរក្សាទុកសាររបស់លោកអ្នកហើយ។ "
            "យើងនឹងឆ្លើយលោកអ្នក នៅពេលប្រព័ន្ធដំណើរការវិញ។"
        ),
        "en": (
            "Our system is down for a short time. We saved your message. We will answer you "
            "when it is back."
        ),
    },
    # DL-294: one message, by the relay, to each person who heard that the system is down.
    "tenant.system_back": {
        "km": "យើងបានត្រឡប់មកវិញហើយ។ យើងកំពុងឆ្លើយសាររបស់លោកអ្នកឥឡូវនេះ។",
        "en": "We are back. We are answering your message now.",
    },
    # DL-272 (Tenant helper step 4): the replies to a tenant's own words. The Khmer needs the
    # owner's check.
    "tenant.helper_hello": {
        "km": (
            "ខ្ញុំជាជំនួយការ AI របស់ CHETANA។ ខ្ញុំឆ្លើយពីកំណត់ត្រារបស់លោកអ្នក។ "
            "សម្រាប់រឿងផ្សេងទៀត ការិយាល័យរបស់យើងនឹងជួយលោកអ្នក។"
        ),
        "en": (
            "I am the CHETANA AI helper. I answer from your records. For anything else, our "
            "office will help you."
        ),
    },
    "tenant.helper_answer": {
        "km": "{reply}\n\n🤖 AI",
        "en": "{reply}\n\n🤖 AI",
    },
    "tenant.helper_passed_soon": {
        "km": "ខ្ញុំបានបញ្ជូនសាររបស់លោកអ្នកទៅការិយាល័យរបស់យើងហើយ។ ការិយាល័យនឹងឆ្លើយលោកអ្នកឆាប់ៗនេះ។",
        "en": "I have passed your message to our office. Our office will answer you soon.",
    },
    "tenant.helper_passed_later": {
        "km": (
            "ខ្ញុំបានបញ្ជូនសាររបស់លោកអ្នកទៅការិយាល័យរបស់យើងហើយ។ ការិយាល័យបើកនៅម៉ោង {opens}។ "
            "យើងនឹងឆ្លើយលោកអ្នកនៅពេលនោះ។"
        ),
        "en": (
            "I have passed your message to our office. Our office opens at {opens}. We will "
            "answer you then."
        ),
    },
    "tenant.helper_passed_monday": {
        "km": (
            "ខ្ញុំបានបញ្ជូនសាររបស់លោកអ្នកទៅការិយាល័យរបស់យើងហើយ។ ការិយាល័យបើកនៅថ្ងៃច័ន្ទ ម៉ោង {opens}។ "
            "យើងនឹងឆ្លើយលោកអ្នកនៅពេលនោះ។"
        ),
        "en": (
            "I have passed your message to our office. Our office opens on Monday at "
            "{opens}. We will answer you then."
        ),
    },
    "tenant.helper_limit": {
        "km": "លោកអ្នកបានសួរសំណួរច្រើនហើយថ្ងៃនេះ។ សូមប្រើប៊ូតុងខាងក្រោម ឬទាក់ទងការិយាល័យ។",
        "en": (
            "You have asked many questions today. Please use the buttons below, or Contact office."
        ),
    },
    "tenant.helper_off": {
        "km": "សូមប្រើប៊ូតុងខាងក្រោម ឬទាក់ទងការិយាល័យ។",
        "en": "Please use the buttons below, or Contact office.",
    },
    # Tenant helper step 5 (DL-272, owner 24 Nov 2026, Flows 2 and 3). The Khmer words need the
    # native check; the Pay words are the approved words of the Invoice (DL-270).
    "tenant.helper_draft": {
        "km": (
            "របាយការណ៍បញ្ហារបស់លោកអ្នករួចរាល់ហើយ៖\n{kind} · {type}\nបន្ទាន់៖ {urgent}\n“{text}”\n"
            "ចុច ផ្ញើ ដើម្បីផ្ញើ ឬ កែប្រែ ដើម្បីកែជាមុនសិន។"
        ),
        "en": (
            "Your Problem report is ready:\n{kind} · {type}\nUrgent: {urgent}\n“{text}”\n"
            "Tap Send to send it, or Change to fix it first."
        ),
    },
    "tenant.helper_pay": {
        "km": (
            "សូមបង់ប្រាក់តាមរយៈ ឃ្យូអកូដ នៅលើវិក្កយបត្រ។ បញ្ចូលទឹកប្រាក់ {amount} "
            "និងសរសេរលេខ {invoice} នៅក្នុងកំណត់សម្គាល់។"
        ),
        "en": "Pay via QR Code on invoice. Enter {amount} and write {invoice} in the payment note.",
    },
    "tenant.helper_pay_office": {
        "km": "សូមបង់ប្រាក់នៅការិយាល័យ។",
        "en": "Please pay at the office.",
    },
    "tenant.helper_paid": {
        "km": "វិក្កយបត្រ {invoice} មិនមានអ្វីត្រូវបង់ទៀតទេ។",
        "en": "Invoice {invoice} has nothing left to pay.",
    },
    "tenant.helper_button_pay": {
        "km": "បង់តាម ABA QR · {invoice}",
        "en": "Pay with ABA QR · {invoice}",
    },
    "tenant.helper_button_send": {"km": "ផ្ញើ", "en": "Send"},
    "tenant.helper_button_change": {"km": "កែប្រែ", "en": "Change"},
    "tenant.helper_yes": {"km": "បាទ/ចាស", "en": "Yes"},
    "tenant.helper_no": {"km": "ទេ", "en": "No"},
    "tenant.my_line": {
        "km": "{number} · {type}៖ {status}",
        "en": "{number} · {type}: {status}",
    },
    "tenant.my_visit": {
        "km": "   មកពិនិត្យ៖ {day} ម៉ោង {time}, {technician}",
        "en": "   Visit: {day} at {time}, {technician}",
    },
    "tenant.my_joined": {
        "km": "{number} · {type}៖ ភ្ជាប់ទៅ {main}",
        "en": "{number} · {type}: merged with {main}",
    },
    # Step 3a (DL-171): the Customer bot, from the owner-approved CRM mock-up (customer bot view)
    # and the FAQ document. Texts marked "new" are not in the mock-up and need the Khmer check.
    "customer.welcome": {
        "km": (
            "សូមស្វាគមន៍មកកាន់ CHETANA Residence។\n"
            "Welcome to CHETANA Residence.\n\n"
            "សូមជ្រើសរើសភាសា។ Please choose a language."
        ),
        "en": (
            "សូមស្វាគមន៍មកកាន់ CHETANA Residence។\n"
            "Welcome to CHETANA Residence.\n\n"
            "សូមជ្រើសរើសភាសា។ Please choose a language."
        ),
    },
    "customer.menu": {
        "km": "តើយើងអាចជួយអ្វីលោកអ្នកបាន?",
        "en": "How can we help you today?",
    },
    "customer.contact_phone": {
        "km": "សូមចែករំលែកលេខទូរស័ព្ទ ដើម្បីឱ្យផ្នែកបម្រើអតិថិជនរបស់យើងអាចទាក់ទងលោកអ្នកបាន។",
        "en": "Please share your phone number so our customer service team can reach you.",
    },
    "customer.contact_ask": {
        "km": "សូមសរសេរសាររបស់លោកអ្នក។",
        "en": "Please write your message.",
    },
    "customer.contact_saved": {
        "km": ("សូមអរគុណ។ ផ្នែកបម្រើអតិថិជនរបស់យើងនឹងឆ្លើយតបពីថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍ ម៉ោង ០៧:០០ ដល់ ១៧:០០។"),
        "en": (
            "Thank you. Our customer service team will reply Monday to Saturday, 07:00 to 17:00."
        ),
    },
    "customer.ask_how": {
        "km": "តើយើងគួរទាក់ទងអ្នកតាមរបៀបណា?",
        "en": "How should we contact you?",
    },
    "customer.ask_phone": {
        "km": "សូមចែករំលែកលេខទូរស័ព្ទរបស់អ្នក។ បុគ្គលិកនឹងប្រើវាដើម្បីហៅទៅអ្នក។",
        "en": "Please share your phone number. Staff will use it to call you.",
    },
    # new
    "customer.phone_again": {
        "km": "សូមចុច «ចែករំលែកលេខទូរស័ព្ទ» ខាងក្រោម។ យើងត្រូវការលេខរបស់លោកអ្នកផ្ទាល់។",
        "en": "Please tap “Share my phone number” below. We need your own number.",
    },
    "customer.ask_email": {
        "km": "សូមសរសេរអាសយដ្ឋានអ៊ីមែលរបស់អ្នក។",
        "en": "Please type your email address.",
    },
    # new
    "customer.email_again": {
        "km": "អាសយដ្ឋានអ៊ីមែលនេះមិនត្រឹមត្រូវ។ សូមសរសេរម្ដងទៀត ឧទាហរណ៍ name@example.com។",
        "en": "This email address does not look right. Please type it again, "
        "for example name@example.com.",
    },
    "customer.ask_name": {
        "km": "តើអ្នកឈ្មោះអ្វី?",
        "en": "What is your name?",
    },
    "customer.ask_type": {
        "km": "តើអ្នកចង់បានប្រភេទបន្ទប់មួយណា?",
        "en": "Which Unit Type do you want?",
    },
    # new
    "customer.type_again": {
        "km": "សូមចុចលើប្រភេទបន្ទប់មួយខាងក្រោម។",
        "en": "Please tap one of the Unit Types below.",
    },
    "customer.ask_day": {
        "km": "តើអ្នកចង់មកមើលនៅថ្ងៃណា?",
        "en": "Which day would you like to come for a viewing?",
    },
    # new
    "customer.day_again": {
        "km": (
            "សូមជ្រើសរើសថ្ងៃខាងក្រោម ឬសរសេរថ្ងៃ ឧទាហរណ៍ 12/11។ "
            "ថ្ងៃមកមើលគឺពី ២ ដល់ ៣០ ថ្ងៃខាងមុខ ពីថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍។"
        ),
        "en": (
            "Please choose a day below or type one, for example 12/11 (day/month). "
            "Viewings are available 2 to 30 days from today, Monday to Saturday."
        ),
    },
    "customer.ask_part": {
        "km": "ពេលព្រឹក ឬពេលរសៀល?",
        "en": "Morning or afternoon?",
    },
    "customer.ask_move": {
        "km": "តើអ្នកចង់ចូលស្នាក់នៅពេលណា?",
        "en": "When do you want to move in?",
    },
    "customer.ask_note": {
        "km": "មានអ្វីផ្សេងទៀតដែលយើងគួរដឹងទេ? អ្នកអាចរំលងបាន។",
        "en": "Anything else we should know? You can skip this.",
    },
    "customer.check": {
        "km": (
            "សូមពិនិត្យសំណើរបស់អ្នក។\n\n"
            "ឈ្មោះ៖ {name}\nទូរស័ព្ទ៖ {phone}\nទាក់ទងតាម៖ {contact}\n"
            "ប្រភេទបន្ទប់៖ {type}\nមកមើល៖ {visit}\nចូលស្នាក់នៅ៖ {move}\nកំណត់សម្គាល់៖ {note}"
        ),
        "en": (
            "Please check your request.\n\nName: {name}\nPhone: {phone}\nContact by: "
            "{contact}\nUnit Type: {type}\nViewing: {visit}\nMove-in: {move}\nNote: "
            "{note}"
        ),
    },
    # new
    "customer.no_day": {"km": "មិនទាន់កំណត់", "en": "Not chosen yet"},
    "customer.request_received": {
        "km": (
            "យើងបានទទួលសំណើរបស់អ្នក។ លេខ៖ {number}។\n"
            "បុគ្គលិកនឹងហៅទៅអ្នកក្នុងរយៈពេល 2 ម៉ោងធ្វើការ។\n"
            "ម៉ោងធ្វើការ៖ ថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍ ម៉ោង 07:00 ដល់ 17:00។"
        ),
        "en": (
            "Thank you. We have received your request. Reference number: "
            "{number}.\nOur team will contact you within 2 working hours.\nWorking "
            "hours: Monday to Saturday, 07:00 to 17:00."
        ),
    },
    # new
    "customer.request_joined": {
        "km": (
            "យើងមានសំណើរបស់អ្នករួចហើយ ({main})។ យើងបានបន្ថែមព័ត៌មាននេះទៅវា (លេខ៖ {number})។\n"
            "បុគ្គលិកនឹងហៅទៅអ្នកក្នុងរយៈពេល 2 ម៉ោងធ្វើការ។\n"
            "ម៉ោងធ្វើការ៖ ថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍ ម៉ោង 07:00 ដល់ 17:00។"
        ),
        "en": (
            "We already have your request ({main}). We have added these details to "
            "it (reference number {number}).\nOur team will contact you within 2 "
            "working hours.\nWorking hours: Monday to Saturday, 07:00 to 17:00."
        ),
    },
    # DL-213: what the relay says to a sent request (DL-219: every time, at once). DL-294 (owner
    # 30 Nov 2026): no "Our office is closed now" (the cloud server is always on); while the
    # server is down, "customer.inquiry_down".
    "customer.inquiry_offline": {
        "km": (
            "សូមអរគុណ។ យើងបានទទួលសំណើរបស់អ្នក។ យើងនឹងផ្ញើលេខសំណើទៅអ្នកឆាប់ៗនេះ "
            "ហើយហៅទៅអ្នកក្នុងម៉ោងធ្វើការ។\n"
            "ម៉ោងធ្វើការ៖ ថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍ ម៉ោង 07:00 ដល់ 17:00។"
        ),
        "en": (
            "Thank you. We received your request. We will send you the request number soon "
            "and call you in working hours.\n"
            "Working hours: Monday to Saturday, 07:00 to 17:00."
        ),
    },
    "customer.inquiry_down": {
        "km": (
            "សូមអរគុណ។ យើងបានទទួលសំណើរបស់អ្នក។ ប្រព័ន្ធរបស់យើងកំពុងផ្អាកមួយរយៈខ្លី។ "
            "យើងនឹងផ្ញើលេខសំណើទៅអ្នក នៅពេលប្រព័ន្ធដំណើរការវិញ។\n"
            "ម៉ោងធ្វើការ៖ ថ្ងៃច័ន្ទ ដល់ថ្ងៃសៅរ៍ ម៉ោង 07:00 ដល់ 17:00។"
        ),
        "en": (
            "Thank you. We received your request. Our system is down for a short time. "
            "We will send you the request number when it is back.\n"
            "Working hours: Monday to Saturday, 07:00 to 17:00."
        ),
    },
    "customer.blocked": {
        "km": "យើងមិនអាចទទួលសំណើពីគណនីនេះបានទេ។ សូមមកការិយាល័យ ឬទូរស័ព្ទមកយើង។",
        "en": "We cannot take requests from this account. Please visit or call the office.",
    },
    "customer.visit_booked": {
        "km": (
            "ការមកមើលរបស់អ្នកត្រូវបានកក់។\n"
            "ថ្ងៃ៖ {day} ម៉ោង {time}\n"
            "អាសយដ្ឋាន៖ {address}\n"
            "បុគ្គលិក៖ {staff}\n"
            "បើចង់ប្ដូរម៉ោង សូមចុច «ទាក់ទងការិយាល័យ»។"
        ),
        "en": (
            "Your viewing is booked.\nDate: {day} at {time}\nAddress: "
            "{address}\nStaff: {staff}\nTo change the time, tap Contact office."
        ),
    },
    "customer.visit_moved": {
        "km": (
            "ការមកមើលរបស់អ្នកត្រូវបានប្ដូរ។\n"
            "ថ្ងៃថ្មី៖ {day} ម៉ោង {time}\n"
            "អាសយដ្ឋាន៖ {address}\n"
            "បុគ្គលិក៖ {staff}\n"
            "បើចង់ប្ដូរម៉ោង សូមចុច «ទាក់ទងការិយាល័យ»។"
        ),
        "en": (
            "Your viewing has been rescheduled.\nNew date: {day} at {time}\nAddress: "
            "{address}\nStaff: {staff}\nTo change the time, tap Contact office."
        ),
    },
    "customer.visit_reminder": {
        "km": ("រំលឹក៖ ការមកមើល CHETANA Residence របស់អ្នកគឺនៅថ្ងៃស្អែក {day} ម៉ោង {time}។ ជួបគ្នាឆាប់ៗ។"),
        "en": (
            "Reminder: your viewing at CHETANA Residence is tomorrow, {day} at "
            "{time}. See you soon."
        ),
    },
    # Step 4a: the Staff bot (Khmer only, owner rule; the English is the same Khmer text).
    # The Khmer waits for the native-speaker check.
    "staff.ask_phone": {
        "km": (
            "សួស្តី! នេះជាបូតបុគ្គលិក CHETANA។\n"
            "សូមចុច «ចែករំលែកលេខទូរស័ព្ទ» ខាងក្រោម ដើម្បីស្នើសុំចូលប្រើ។ ម្ចាស់ ឬអ្នកគ្រប់គ្រងនឹងអនុម័ត។"
        ),
        "en": (
            "សួស្តី! នេះជាបូតបុគ្គលិក CHETANA។\n"
            "សូមចុច «ចែករំលែកលេខទូរស័ព្ទ» ខាងក្រោម ដើម្បីស្នើសុំចូលប្រើ។ ម្ចាស់ ឬអ្នកគ្រប់គ្រងនឹងអនុម័ត។"
        ),
    },
    "staff.waiting": {
        "km": "សូមអរគុណ។ សំណើរបស់អ្នកបានផ្ញើហើយ។ អ្នកនឹងទទួលបានសារ នៅពេលម្ចាស់ ឬអ្នកគ្រប់គ្រងអនុម័ត។",
        "en": "សូមអរគុណ។ សំណើរបស់អ្នកបានផ្ញើហើយ។ អ្នកនឹងទទួលបានសារ នៅពេលម្ចាស់ ឬអ្នកគ្រប់គ្រងអនុម័ត។",
    },
    "staff.hello": {
        "km": "សួស្តី {name}។ សូមចុច «របាយការណ៍» ដើម្បីចូលធ្វើការ ចេញពីការងារ ឬបំពេញទម្រង់។",
        "en": "សួស្តី {name}។ សូមចុច «របាយការណ៍» ដើម្បីចូលធ្វើការ ចេញពីការងារ ឬបំពេញទម្រង់។",
    },
    "staff.approved": {
        "km": "អ្នកត្រូវបានអនុម័តហើយ។ សូមចុច «របាយការណ៍» ដើម្បីចាប់ផ្តើម។",
        "en": "អ្នកត្រូវបានអនុម័តហើយ។ សូមចុច «របាយការណ៍» ដើម្បីចាប់ផ្តើម។",
    },
    "staff.refused": {
        "km": "សំណើរបស់អ្នកមិនត្រូវបានអនុម័តទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
        "en": "សំណើរបស់អ្នកមិនត្រូវបានអនុម័តទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
    },
    "staff.not_ready": {
        "km": "បូតបុគ្គលិកមិនទាន់រៀបចំរួចនៅឡើយទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
        "en": "បូតបុគ្គលិកមិនទាន់រៀបចំរួចនៅឡើយទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
    },
    "staff.check_in_ok": {
        "km": "✅ បានចូលធ្វើការ ម៉ោង {time} នៅ {place}។",
        "en": "✅ បានចូលធ្វើការ ម៉ោង {time} នៅ {place}។",
    },
    "staff.check_in_late": {
        "km": "✅ បានចូលធ្វើការ ម៉ោង {time}។ យឺត {minutes} នាទី។",
        "en": "✅ បានចូលធ្វើការ ម៉ោង {time}។ យឺត {minutes} នាទី។",
    },
    "staff.check_in_needs_check": {
        "km": "✅ បានចូលធ្វើការ ម៉ោង {time}។ អ្នកគ្រប់គ្រងនឹងពិនិត្យទីតាំងរបស់អ្នក។",
        "en": "✅ បានចូលធ្វើការ ម៉ោង {time}។ អ្នកគ្រប់គ្រងនឹងពិនិត្យទីតាំងរបស់អ្នក។",
    },
    "staff.check_out_ok": {
        "km": "✅ បានចេញពីការងារ ម៉ោង {time}។ អរគុណ!",
        "en": "✅ បានចេញពីការងារ ម៉ោង {time}។ អរគុណ!",
    },
    "staff.card_in_ok": {
        "km": "✅ បានកត់ត្រាការចូលធ្វើការរបស់ {name} ម៉ោង {time}។",
        "en": "✅ បានកត់ត្រាការចូលធ្វើការរបស់ {name} ម៉ោង {time}។",
    },
    "staff.card_out_ok": {
        "km": "✅ បានកត់ត្រាការចេញពីការងាររបស់ {name} ម៉ោង {time}។",
        "en": "✅ បានកត់ត្រាការចេញពីការងាររបស់ {name} ម៉ោង {time}។",
    },
    "staff.card_not_ready": {
        "km": "❌ ការស្កេនកាតមិនទាន់រៀបចំរួចនៅឡើយទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
        "en": "❌ ការស្កេនកាតមិនទាន់រៀបចំរួចនៅឡើយទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
    },
    "staff.refused_other": {
        "km": "❌ មិនអាចកត់ត្រាបានទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
        "en": "❌ មិនអាចកត់ត្រាបានទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
    },
    "staff.check_refused_bad_scan": {
        "km": "❌ មិនអាចអាន QR បានទេ។ សូមស្កេនម្តងទៀត។",
        "en": "❌ មិនអាចអាន QR បានទេ។ សូមស្កេនម្តងទៀត។",
    },
    "staff.check_refused_not_linked": {
        "km": "❌ គណនីរបស់អ្នកមិនទាន់បានភ្ជាប់ទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
        "en": "❌ គណនីរបស់អ្នកមិនទាន់បានភ្ជាប់ទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
    },
    "staff.check_refused_location_off": {
        "km": "❌ សូមបើក Location នៅលើទូរស័ព្ទ ហើយស្កេនម្តងទៀត។",
        "en": "❌ សូមបើក Location នៅលើទូរស័ព្ទ ហើយស្កេនម្តងទៀត។",
    },
    "staff.check_refused_qr_unknown": {
        "km": "❌ QR នេះមិនមែនជា QR ចូលធ្វើការរបស់ CHETANA ទេ។",
        "en": "❌ QR នេះមិនមែនជា QR ចូលធ្វើការរបស់ CHETANA ទេ។",
    },
    "staff.check_refused_qr_replaced": {
        "km": "❌ QR នេះចាស់ហើយ។ សូមស្កេន QR ថ្មីនៅទីតាំង។",
        "en": "❌ QR នេះចាស់ហើយ។ សូមស្កេន QR ថ្មីនៅទីតាំង។",
    },
    "staff.check_refused_not_working": {
        "km": "❌ ថ្ងៃនេះអ្នកមិនមានវេនធ្វើការទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
        "en": "❌ ថ្ងៃនេះអ្នកមិនមានវេនធ្វើការទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
    },
    "staff.check_refused_already_in": {
        "km": "❌ អ្នកបានចូលធ្វើការរួចហើយ។",
        "en": "❌ អ្នកបានចូលធ្វើការរួចហើយ។",
    },
    "staff.check_refused_too_early": {
        "km": "❌ ឆាប់ពេក។ វេនរបស់អ្នកចាប់ផ្តើមម៉ោង {starts}។ សូមស្កេនម្តងទៀតជិតម៉ោងចាប់ផ្តើម។",
        "en": "❌ ឆាប់ពេក។ វេនរបស់អ្នកចាប់ផ្តើមម៉ោង {starts}។ សូមស្កេនម្តងទៀតជិតម៉ោងចាប់ផ្តើម។",
    },
    "staff.check_refused_not_checked_in": {
        "km": "❌ អ្នកមិនទាន់បានចូលធ្វើការទេ ដូច្នេះមិនអាចចេញបានទេ។",
        "en": "❌ អ្នកមិនទាន់បានចូលធ្វើការទេ ដូច្នេះមិនអាចចេញបានទេ។",
    },
    "staff.check_refused_month_locked": {
        "km": "❌ ខែនេះបានបិទសម្រាប់ប្រាក់ខែហើយ។ សូមសួរអ្នកគ្រប់គ្រង។",
        "en": "❌ ខែនេះបានបិទសម្រាប់ប្រាក់ខែហើយ។ សូមសួរអ្នកគ្រប់គ្រង។",
    },
    "staff.check_refused_not_caretaker": {
        "km": "❌ មានតែអ្នកថែរក្សាអគារ ឬអ្នកអនុម័តទេ ដែលអាចស្កេនកាតបាន។",
        "en": "❌ មានតែអ្នកថែរក្សាអគារ ឬអ្នកអនុម័តទេ ដែលអាចស្កេនកាតបាន។",
    },
    "staff.check_refused_card_unknown": {"km": "❌ កាតនេះមិនស្គាល់ទេ។", "en": "❌ កាតនេះមិនស្គាល់ទេ។"},
    "staff.check_refused_card_stopped": {
        "km": "❌ កាតនេះត្រូវបានប្តូរហើយ។ សូមប្រើកាតថ្មី។",
        "en": "❌ កាតនេះត្រូវបានប្តូរហើយ។ សូមប្រើកាតថ្មី។",
    },
    "staff.check_refused_own_card": {
        "km": "❌ អ្នកមិនអាចស្កេនកាតរបស់ខ្លួនឯងបានទេ។ សូមប្រើ «ចូល» ឬ «ចេញ» នៅលើទូរស័ព្ទរបស់អ្នក។",
        "en": "❌ អ្នកមិនអាចស្កេនកាតរបស់ខ្លួនឯងបានទេ។ សូមប្រើ «ចូល» ឬ «ចេញ» នៅលើទូរស័ព្ទរបស់អ្នក។",
    },
    "staff.check_refused_need_reason": {"km": "❌ សូមជ្រើសរើសមូលហេតុ។", "en": "❌ សូមជ្រើសរើសមូលហេតុ។"},
    "staff.check_refused_need_photo": {"km": "❌ សូមថតរូបបុគ្គលិក។", "en": "❌ សូមថតរូបបុគ្គលិក។"},
    # DL-213: what the relay says to a scan or a form (DL-219: every time, at once). DL-294 (owner
    # 30 Nov 2026): no "the office is closed" (the cloud server is always on); while the server
    # is down, the "_down" words, and "staff.system_back" when it collects again.
    "staff.check_offline": {
        "km": ("✅ បានទទួលការស្កេនរបស់អ្នក។ ម៉ោងស្កេនត្រូវបានរក្សាទុក។ លទ្ធផលនឹងមកក្នុងពេលបន្តិចទៀត។"),
        "en": ("✅ បានទទួលការស្កេនរបស់អ្នក។ ម៉ោងស្កេនត្រូវបានរក្សាទុក។ លទ្ធផលនឹងមកក្នុងពេលបន្តិចទៀត។"),
    },
    "staff.check_down": {
        "km": (
            "✅ បានទទួលការស្កេនរបស់អ្នក។ ម៉ោងស្កេនត្រូវបានរក្សាទុក។ "
            "ប្រព័ន្ធកំពុងផ្អាកមួយរយៈខ្លី។ លទ្ធផលនឹងមក នៅពេលប្រព័ន្ធដំណើរការវិញ។"
        ),
        "en": (
            "✅ បានទទួលការស្កេនរបស់អ្នក។ ម៉ោងស្កេនត្រូវបានរក្សាទុក។ "
            "ប្រព័ន្ធកំពុងផ្អាកមួយរយៈខ្លី។ លទ្ធផលនឹងមក នៅពេលប្រព័ន្ធដំណើរការវិញ។"
        ),
    },
    "staff.form_offline": {
        "km": "✅ បានទទួល។ ទម្រង់របស់អ្នកត្រូវបានរក្សាទុក។ លេខនឹងមកក្នុងពេលបន្តិចទៀត។",
        "en": "✅ បានទទួល។ ទម្រង់របស់អ្នកត្រូវបានរក្សាទុក។ លេខនឹងមកក្នុងពេលបន្តិចទៀត។",
    },
    "staff.form_down": {
        "km": (
            "✅ បានទទួល។ ទម្រង់របស់អ្នកត្រូវបានរក្សាទុក។ ប្រព័ន្ធកំពុងផ្អាកមួយរយៈខ្លី។ លេខនឹងមក នៅពេលប្រព័ន្ធដំណើរការវិញ។"
        ),
        "en": (
            "✅ បានទទួល។ ទម្រង់របស់អ្នកត្រូវបានរក្សាទុក។ ប្រព័ន្ធកំពុងផ្អាកមួយរយៈខ្លី។ លេខនឹងមក នៅពេលប្រព័ន្ធដំណើរការវិញ។"
        ),
    },
    "staff.system_back": {
        "km": "✅ ប្រព័ន្ធដំណើរការវិញហើយ។ លទ្ធផលរបស់អ្នកនឹងមកឥឡូវនេះ។",
        "en": "✅ ប្រព័ន្ធដំណើរការវិញហើយ។ លទ្ធផលរបស់អ្នកនឹងមកឥឡូវនេះ។",
    },
    "staff.report_offline_urgent": {
        "km": (
            "🚨 បានទទួលរបាយការណ៍បន្ទាន់។ អ្នកថែរក្សាអគារវេន និងអ្នកគ្រប់គ្រងបានទទួលដំណឹងភ្លាមៗ។ "
            "លេខរបាយការណ៍នឹងមកពេលក្រោយ។ ភ្លើងឆេះ 118 · ប៉ូលិស 117"
        ),
        "en": (
            "🚨 បានទទួលរបាយការណ៍បន្ទាន់។ អ្នកថែរក្សាអគារវេន និងអ្នកគ្រប់គ្រងបានទទួលដំណឹងភ្លាមៗ។ "
            "លេខរបាយការណ៍នឹងមកពេលក្រោយ។ ភ្លើងឆេះ 118 · ប៉ូលិស 117"
        ),
    },
    # Step 4b (DL-175): Report a problem, Close job and the urgent alert.
    "staff.report_saved": {
        "km": ("✅ បានទទួល {number}។ បានរក្សាទុកក្នុង «របាយការណ៍បញ្ហា»។ អ្នកគ្រប់គ្រងនឹងរៀបចំការងារ។"),
        "en": ("✅ បានទទួល {number}។ បានរក្សាទុកក្នុង «របាយការណ៍បញ្ហា»។ អ្នកគ្រប់គ្រងនឹងរៀបចំការងារ។"),
    },
    "staff.report_urgent": {
        "km": (
            "🚨 បានទទួល {number} (បន្ទាន់)។ អ្នកថែរក្សាអគារវេន"
            " និងអ្នកគ្រប់គ្រងបានទទួលដំណឹងភ្លាមៗ។ ភ្លើងឆេះ 118 · ប៉ូលិស"
            " 117"
        ),
        "en": (
            "🚨 បានទទួល {number} (បន្ទាន់)។ អ្នកថែរក្សាអគារវេន"
            " និងអ្នកគ្រប់គ្រងបានទទួលដំណឹងភ្លាមៗ។ ភ្លើងឆេះ 118 · ប៉ូលិស"
            " 117"
        ),
    },
    "staff.report_joined": {
        "km": "✅ {number} បានភ្ជាប់ទៅ {main} (បញ្ហាដូចគ្នា)។ សូមអរគុណ។",
        "en": "✅ {number} បានភ្ជាប់ទៅ {main} (បញ្ហាដូចគ្នា)។ សូមអរគុណ។",
    },
    "staff.report_invalid": {
        "km": (
            "❌ របាយការណ៍មិនទាន់គ្រប់គ្រាន់។ សូមជ្រើសប្រភេទ បន្ទប់"
            " ឬកន្លែង បញ្ហា ថតរូប ១ សន្លឹក ហើយសរសេរ ឬថតសារជាសំឡេង។"
        ),
        "en": (
            "❌ របាយការណ៍មិនទាន់គ្រប់គ្រាន់។ សូមជ្រើសប្រភេទ បន្ទប់"
            " ឬកន្លែង បញ្ហា ថតរូប ១ សន្លឹក ហើយសរសេរ ឬថតសារជាសំឡេង។"
        ),
    },
    "staff.close_done": {
        "km": "✅ {number} រួចរាល់ · គ្មានថ្លៃ។",
        "en": "✅ {number} រួចរាល់ · គ្មានថ្លៃ។",
    },
    "staff.close_done_cost": {
        "km": ("✅ {number} រួចរាល់ · ${amount} + វិក្កយបត្រ។ អ្នកគ្រប់គ្រងនឹងពិនិត្យថ្លៃ។"),
        "en": ("✅ {number} រួចរាល់ · ${amount} + វិក្កយបត្រ។ អ្នកគ្រប់គ្រងនឹងពិនិត្យថ្លៃ។"),
    },
    "staff.close_not_open": {
        "km": "❌ {number} មិនមែនជាការងារដែលរង់ចាំជួសជុលទៀតទេ។",
        "en": "❌ {number} មិនមែនជាការងារដែលរង់ចាំជួសជុលទៀតទេ។",
    },
    "staff.close_cost_checked": {
        "km": ("❌ ថ្លៃរបស់ {number} ត្រូវបានពិនិត្យរួចហើយ។ សូមទាក់ទងអ្នកគ្រប់គ្រង។"),
        "en": ("❌ ថ្លៃរបស់ {number} ត្រូវបានពិនិត្យរួចហើយ។ សូមទាក់ទងអ្នកគ្រប់គ្រង។"),
    },
    "staff.close_not_technician": {
        "km": "❌ មានតែអ្នកបច្ចេកទេសទេ ដែលអាចបិទការងារបាន។",
        "en": "❌ មានតែអ្នកបច្ចេកទេសទេ ដែលអាចបិទការងារបាន។",
    },
    "staff.close_invalid": {
        "km": ("❌ សូមថតរូបក្រោយជួសជុល ហើយជ្រើសថ្លៃ (មានថ្លៃ ត្រូវមានចំនួន និងរូបថតវិក្កយបត្រ)។"),
        "en": ("❌ សូមថតរូបក្រោយជួសជុល ហើយជ្រើសថ្លៃ (មានថ្លៃ ត្រូវមានចំនួន និងរូបថតវិក្កយបត្រ)។"),
    },
    "staff.meter_sent": {
        "km": "✅ បានទទួលអំណានមីទ័រ {count}។ អ្នកគ្រប់គ្រងនឹងពិនិត្យ និងបញ្ជាក់ មុនចេញវិក្កយបត្រទឹកភ្លើង។",
        "en": "✅ បានទទួលអំណានមីទ័រ {count}។ អ្នកគ្រប់គ្រងនឹងពិនិត្យ និងបញ្ជាក់ មុនចេញវិក្កយបត្រទឹកភ្លើង។",
    },
    "staff.meter_sent_flagged": {
        "km": "✅ បានទទួលអំណានមីទ័រ {count} · {flagged} ត្រូវពិនិត្យ។ អ្នកគ្រប់គ្រងនឹងពិនិត្យ និងបញ្ជាក់។",
        "en": "✅ បានទទួលអំណានមីទ័រ {count} · {flagged} ត្រូវពិនិត្យ។ អ្នកគ្រប់គ្រងនឹងពិនិត្យ និងបញ្ជាក់។",
    },
    "staff.meter_not_reader": {
        "km": "❌ ទម្រង់អំណានមីទ័រ សម្រាប់អ្នកអានមីទ័រប៉ុណ្ណោះ។",
        "en": "❌ ទម្រង់អំណានមីទ័រ សម្រាប់អ្នកអានមីទ័រប៉ុណ្ណោះ។",
    },
    "staff.meter_invalid": {
        "km": "❌ អំណានមិនត្រឹមត្រូវ។ សូមពិនិត្យលេខ ហើយផ្ញើម្តងទៀត។",
        "en": "❌ អំណានមិនត្រឹមត្រូវ។ សូមពិនិត្យលេខ ហើយផ្ញើម្តងទៀត។",
    },
    "staff.meter_again": {
        "km": "🔁 សូមកត់អំណាន {units} ម្តងទៀត ហើយផ្ញើក្នុងទម្រង់អំណានមីទ័រ។",
        "en": "🔁 សូមកត់អំណាន {units} ម្តងទៀត ហើយផ្ញើក្នុងទម្រង់អំណានមីទ័រ។",
    },
    "staff.meter_check_saved": {
        "km": "✅ បានផ្ញើសំណើពិនិត្យមីទ័រ {number} ទៅក្រុមបច្ចេកទេស។",
        "en": "✅ បានផ្ញើសំណើពិនិត្យមីទ័រ {number} ទៅក្រុមបច្ចេកទេស។",
    },
    "staff.meter_check_invalid": {
        "km": "❌ សូមជ្រើសមីទ័រ និងបញ្ហា (ផ្សេងៗ ត្រូវសរសេរកំណត់សម្គាល់)។",
        "en": "❌ សូមជ្រើសមីទ័រ និងបញ្ហា (ផ្សេងៗ ត្រូវសរសេរកំណត់សម្គាល់)។",
    },
    "staff.checklist_sent": {
        "km": "✅ បានទទួលបញ្ជីប្រចាំថ្ងៃ៖ ធ្វើរួច {done}/{total}។ អរគុណ!",
        "en": "✅ បានទទួលបញ្ជីប្រចាំថ្ងៃ៖ ធ្វើរួច {done}/{total}។ អរគុណ!",
    },
    "staff.checklist_sent_problems": {
        "km": (
            "✅ បានទទួលបញ្ជីប្រចាំថ្ងៃ៖ ធ្វើរួច {done}/{total} · មិនបានធ្វើ ឬមានបញ្ហា {problems}។ "
            "បើមានអ្វីខូច សូមរាយការណ៍បញ្ហាផងដែរ។"
        ),
        "en": (
            "✅ បានទទួលបញ្ជីប្រចាំថ្ងៃ៖ ធ្វើរួច {done}/{total} · មិនបានធ្វើ ឬមានបញ្ហា {problems}។ "
            "បើមានអ្វីខូច សូមរាយការណ៍បញ្ហាផងដែរ។"
        ),
    },
    "staff.checklist_not_cleaner": {
        "km": "❌ បញ្ជីសម្អាត សម្រាប់តែអ្នកសម្អាតប៉ុណ្ណោះ។",
        "en": "❌ បញ្ជីសម្អាត សម្រាប់តែអ្នកសម្អាតប៉ុណ្ណោះ។",
    },
    "staff.checklist_not_caretaker": {
        "km": "❌ បញ្ជីវេន និងការល្បាត សម្រាប់តែអ្នកថែរក្សាអគារប៉ុណ្ណោះ។",
        "en": "❌ បញ្ជីវេន និងការល្បាត សម្រាប់តែអ្នកថែរក្សាអគារប៉ុណ្ណោះ។",
    },
    "staff.checklist_not_technician": {
        "km": "❌ បញ្ជីបច្ចេកទេស សម្រាប់តែអ្នកបច្ចេកទេសប៉ុណ្ណោះ។",
        "en": "❌ បញ្ជីបច្ចេកទេស សម្រាប់តែអ្នកបច្ចេកទេសប៉ុណ្ណោះ។",
    },
    "staff.checklist_no_shift": {
        "km": "❌ ឥឡូវនេះ អ្នកមិនមានវេនក្នុងបញ្ជីបុគ្គលិកទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
        "en": "❌ ឥឡូវនេះ អ្នកមិនមានវេនក្នុងបញ្ជីបុគ្គលិកទេ។ សូមសួរអ្នកគ្រប់គ្រង។",
    },
    "staff.checklist_nothing_due": {
        "km": "📌 ថ្ងៃនេះគ្មានការងារក្នុងបញ្ជីនេះទេ។",
        "en": "📌 ថ្ងៃនេះគ្មានការងារក្នុងបញ្ជីនេះទេ។",
    },
    "staff.checklist_invalid": {
        "km": "❌ មិនអាចរក្សាទុកបញ្ជីបានទេ។ សូមឆ្លើយគ្រប់ការងារ ហើយផ្ញើម្តងទៀត។",
        "en": "❌ មិនអាចរក្សាទុកបញ្ជីបានទេ។ សូមឆ្លើយគ្រប់ការងារ ហើយផ្ញើម្តងទៀត។",
    },
    "staff.patrol_sent": {
        "km": "✅ បានទទួលការល្បាត {round} នៅម៉ោង {at}។",
        "en": "✅ បានទទួលការល្បាត {round} នៅម៉ោង {at}។",
    },
    "staff.patrol_done_before": {
        "km": "📌 ការល្បាត {round} បានផ្ញើរួចហើយ នៅម៉ោង {at}។",
        "en": "📌 ការល្បាត {round} បានផ្ញើរួចហើយ នៅម៉ោង {at}។",
    },
    "staff.patrol_too_early": {
        "km": "❌ មិនទាន់ដល់ម៉ោងល្បាត {round} នៅឡើយទេ។ អាចផ្ញើបាន 30 នាទីមុនម៉ោង។",
        "en": "❌ មិនទាន់ដល់ម៉ោងល្បាត {round} នៅឡើយទេ។ អាចផ្ញើបាន 30 នាទីមុនម៉ោង។",
    },
    "staff.patrol_invalid": {
        "km": "❌ សូមជ្រើសកន្លែងដែលបានល្បាត ហើយផ្ញើម្តងទៀត។",
        "en": "❌ សូមជ្រើសកន្លែងដែលបានល្បាត ហើយផ្ញើម្តងទៀត។",
    },
    "staff.unit_check_good": {
        "km": "✅ បានទទួលការត្រួតពិនិត្យបន្ទប់។ ល្អទាំងអស់។ អរគុណ!",
        "en": "✅ បានទទួលការត្រួតពិនិត្យបន្ទប់។ ល្អទាំងអស់។ អរគុណ!",
    },
    "staff.unit_check_findings": {
        "km": (
            "✅ បានទទួលការត្រួតពិនិត្យបន្ទប់ · រកឃើញ {count}៖ {numbers}។"
            " បានរក្សាទុកក្នុង «របាយការណ៍បញ្ហា»។ អ្នកគ្រប់គ្រងនឹងរៀបចំការងារ។"
        ),
        "en": (
            "✅ បានទទួលការត្រួតពិនិត្យបន្ទប់ · រកឃើញ {count}៖ {numbers}។"
            " បានរក្សាទុកក្នុង «របាយការណ៍បញ្ហា»។ អ្នកគ្រប់គ្រងនឹងរៀបចំការងារ។"
        ),
    },
    "staff.unit_check_invalid": {
        "km": ("❌ សូមជ្រើសបន្ទប់ ប្រភេទ និងតំបន់។ តំបន់ខូច ឬបាត់ ត្រូវសរសេរ និងថតរូប (សរុបរហូតដល់ 5)។"),
        "en": ("❌ សូមជ្រើសបន្ទប់ ប្រភេទ និងតំបន់។ តំបន់ខូច ឬបាត់ ត្រូវសរសេរ និងថតរូប (សរុបរហូតដល់ 5)។"),
    },
    "staff.tech_only": {
        "km": "❌ ទម្រង់នេះ សម្រាប់តែអ្នកបច្ចេកទេស និងអ្នកអនុម័តប៉ុណ្ណោះ។",
        "en": "❌ ទម្រង់នេះ សម្រាប់តែអ្នកបច្ចេកទេស និងអ្នកអនុម័តប៉ុណ្ណោះ។",
    },
    "staff.maint_checked": {
        "km": "✅ {number} បានពិនិត្យរួច។ អ្នកគ្រប់គ្រងនឹងសម្រេចថាអ្នកណាបង់ ក្នុងកម្មវិធី។",
        "en": "✅ {number} បានពិនិត្យរួច។ អ្នកគ្រប់គ្រងនឹងសម្រេចថាអ្នកណាបង់ ក្នុងកម្មវិធី។",
    },
    "staff.maint_fixed": {
        "km": ("✅ {number} បានពិនិត្យ និងជួសជុលរួច។ អ្នកគ្រប់គ្រងនឹងសម្រេចថាអ្នកណាបង់ ក្នុងកម្មវិធី។"),
        "en": ("✅ {number} បានពិនិត្យ និងជួសជុលរួច។ អ្នកគ្រប់គ្រងនឹងសម្រេចថាអ្នកណាបង់ ក្នុងកម្មវិធី។"),
    },
    "staff.maint_not_planned": {
        "km": "❌ {number} មិនមែនជាការមកពិនិត្យដែលបានរៀបចំទៀតទេ។",
        "en": "❌ {number} មិនមែនជាការមកពិនិត្យដែលបានរៀបចំទៀតទេ។",
    },
    "staff.maint_invalid": {
        "km": (
            "❌ សូមជ្រើសការងារ របៀបចូលបន្ទប់ មូលហេតុ ហើយថតរូប 1 ដល់ 5 សន្លឹក។ ជួសជុលភ្លាមៗ បានតែការងារបន្ទាន់ប៉ុណ្ណោះ។"
        ),
        "en": (
            "❌ សូមជ្រើសការងារ របៀបចូលបន្ទប់ មូលហេតុ ហើយថតរូប 1 ដល់ 5 សន្លឹក។ ជួសជុលភ្លាមៗ បានតែការងារបន្ទាន់ប៉ុណ្ណោះ។"
        ),
    },
    "staff.daily_summary": {
        "km": "📋 សង្ខេបប្រចាំថ្ងៃ {date}\n\n{list}",
        "en": "📋 សង្ខេបប្រចាំថ្ងៃ {date}\n\n{list}",
    },
    "staff.urgent": {
        "km": "🚨 បន្ទាន់ {number}៖ {type} · {where}។ សូមទៅមើលភ្លាមៗ។",
        "en": "🚨 បន្ទាន់ {number}៖ {type} · {where}។ សូមទៅមើលភ្លាមៗ។",
    },
    # DL-210: the same alert sent by the relay while the office app is closed (no number yet).
    "staff.urgent_offline": {
        "km": "🚨 បន្ទាន់៖ {type} · {where}។ សូមទៅមើលភ្លាមៗ។ លេខរបាយការណ៍នឹងមកពេលក្រោយ។",
        "en": "🚨 បន្ទាន់៖ {type} · {where}។ សូមទៅមើលភ្លាមៗ។ លេខរបាយការណ៍នឹងមកពេលក្រោយ។",
    },
    # DL-236 (owner 13 Nov 2026): the front desk gave this person a Housekeeping task. The Khmer
    # waits for the native-speaker check.
    "staff.task_given": {
        "km": "🧹 ការងារថ្មីសម្រាប់អ្នក៖ {task} · បន្ទប់ {unit} · ថ្ងៃ {day}។",
        "en": "🧹 ការងារថ្មីសម្រាប់អ្នក៖ {task} · បន្ទប់ {unit} · ថ្ងៃ {day}។",
    },
    # The cleaner's tap on Cleaned or Not cleaned (owner card 14 Nov 2026: "Telegram: get and
    # tick tasks").
    "staff.task_done": {
        "km": "✅ បានកត់ត្រា៖ បន្ទប់ {unit} សម្អាតរួច។ អរគុណ!",
        "en": "✅ បានកត់ត្រា៖ បន្ទប់ {unit} សម្អាតរួច។ អរគុណ!",
    },
    "staff.task_why": {
        "km": "បន្ទប់ {unit}៖ ហេតុអ្វីមិនបានសម្អាត? សូមជ្រើសរើស។",
        "en": "បន្ទប់ {unit}៖ ហេតុអ្វីមិនបានសម្អាត? សូមជ្រើសរើស។",
    },
    "staff.task_skipped": {
        "km": "✅ បានកត់ត្រា៖ បន្ទប់ {unit} មិនបានសម្អាតថ្ងៃនេះ។",
        "en": "✅ បានកត់ត្រា៖ បន្ទប់ {unit} មិនបានសម្អាតថ្ងៃនេះ។",
    },
    "staff.task_closed": {
        "km": "ការងារបន្ទប់ {unit} នេះបានបញ្ចប់រួចហើយ។",
        "en": "ការងារបន្ទប់ {unit} នេះបានបញ្ចប់រួចហើយ។",
    },
    "staff.task_not_due": {
        "km": "ការងារបន្ទប់ {unit} នេះមិនទាន់ដល់ថ្ងៃទេ។",
        "en": "ការងារបន្ទប់ {unit} នេះមិនទាន់ដល់ថ្ងៃទេ។",
    },
    "staff.task_not_yours": {
        "km": "ការងារនេះមិនមែនសម្រាប់អ្នកទេ។ សូមសួរផ្នែកទទួលភ្ញៀវ។",
        "en": "ការងារនេះមិនមែនសម្រាប់អ្នកទេ។ សូមសួរផ្នែកទទួលភ្ញៀវ។",
    },
    # DL-242 (owner 16 Nov 2026): the cleaner's tap on Unit OK or Problem found after a short
    # stay. The Khmer waits for the native-speaker check.
    "staff.unit_ok": {
        "km": "✅ បានកត់ត្រា៖ បន្ទប់ {unit} ពិនិត្យរួច គ្មានបញ្ហា។ អរគុណ!",
        "en": "✅ បានកត់ត្រា៖ បន្ទប់ {unit} ពិនិត្យរួច គ្មានបញ្ហា។ អរគុណ!",
    },
    "staff.unit_problem": {
        "km": "⚠️ បានកត់ត្រា៖ បន្ទប់ {unit} មានបញ្ហា។ ផ្នែកទទួលភ្ញៀវនឹងមកមើល។ អរគុណ!",
        "en": "⚠️ បានកត់ត្រា៖ បន្ទប់ {unit} មានបញ្ហា។ ផ្នែកទទួលភ្ញៀវនឹងមកមើល។ អរគុណ!",
    },
    # AI Manager upgrade step 3 (DL-289): a task given from the AI Manager's suggestion card, with
    # Done and Cannot do; Cannot do asks "Why?" with Telegram's reply box. Staff read Khmer only;
    # the Khmer waits for the native-speaker check.
    "staff.work_new": {
        "km": "📋 ការងារថ្មី {number}\n{title}\nកន្លែង៖ {where}\nថ្ងៃកំណត់៖ {due}",
        "en": "📋 ការងារថ្មី {number}\n{title}\nកន្លែង៖ {where}\nថ្ងៃកំណត់៖ {due}",
    },
    # AI Manager upgrade step 6 (DL-291): a task given by hand on the AI office page (New task),
    # with the details as the Owner or the Manager wrote them. The Khmer waits for the
    # native-speaker check.
    "staff.work_new_details": {
        "km": "📋 ការងារថ្មី {number}\n{title}\n{details}\nកន្លែង៖ {where}\nថ្ងៃកំណត់៖ {due}",
        "en": "📋 ការងារថ្មី {number}\n{title}\n{details}\nកន្លែង៖ {where}\nថ្ងៃកំណត់៖ {due}",
    },
    "staff.work_reminder": {
        "km": "⏰ រំលឹក៖ ការងារ {number} ដល់ថ្ងៃកំណត់ថ្ងៃនេះ។\n{title}",
        "en": "⏰ រំលឹក៖ ការងារ {number} ដល់ថ្ងៃកំណត់ថ្ងៃនេះ។\n{title}",
    },
    "staff.work_done": {
        "km": "✅ បានកត់ត្រា៖ ការងារ {number} រួចរាល់។ អរគុណ!",
        "en": "✅ បានកត់ត្រា៖ ការងារ {number} រួចរាល់។ អរគុណ!",
    },
    "staff.work_why": {
        "km": "ការងារ {number}៖ ហេតុអ្វីមិនអាចធ្វើបាន? សូមសរសេរខ្លីៗ ជាការឆ្លើយតបនៅទីនេះ។",
        "en": "ការងារ {number}៖ ហេតុអ្វីមិនអាចធ្វើបាន? សូមសរសេរខ្លីៗ ជាការឆ្លើយតបនៅទីនេះ។",
    },
    "staff.work_noted": {
        "km": "✅ បានកត់ត្រា៖ ការងារ {number} មិនអាចធ្វើបាន។ យើងបានប្រាប់អ្នកដែលផ្ដល់ការងារ។",
        "en": "✅ បានកត់ត្រា៖ ការងារ {number} មិនអាចធ្វើបាន។ យើងបានប្រាប់អ្នកដែលផ្ដល់ការងារ។",
    },
    "staff.work_closed": {
        "km": "ការងារ {number} នេះបានបញ្ចប់រួចហើយ។",
        "en": "ការងារ {number} នេះបានបញ្ចប់រួចហើយ។",
    },
    "staff.work_not_yours": {
        "km": "ការងារនេះមិនមែនសម្រាប់អ្នកទេ។ សូមសួរការិយាល័យ។",
        "en": "ការងារនេះមិនមែនសម្រាប់អ្នកទេ។ សូមសួរការិយាល័យ។",
    },
    # AI Manager upgrade step 4 (DL-290): a question to an employee with Yes, No and Write an
    # answer, and a tenant's or customer's question the AI could not answer, for the Front desk
    # with Reply, then Send and Change. Staff read Khmer only; the Khmer waits for the
    # native-speaker check.
    "staff.ask": {
        "km": "❓ សំណួរពី AI Manager\n{question}\n\nសូមចុច «បាទ/ចាស» ឬ «ទេ» ឬសរសេរចម្លើយ។",
        "en": "❓ សំណួរពី AI Manager\n{question}\n\nសូមចុច «បាទ/ចាស» ឬ «ទេ» ឬសរសេរចម្លើយ។",
    },
    "staff.ask_thanks": {
        "km": "✅ អរគុណ! ចម្លើយរបស់អ្នកត្រូវបានរក្សាទុក។",
        "en": "✅ អរគុណ! ចម្លើយរបស់អ្នកត្រូវបានរក្សាទុក។",
    },
    "staff.ask_write": {
        "km": "✍️ សូមសរសេរចម្លើយរបស់អ្នក ជាការឆ្លើយតបនៅទីនេះ។\n{question}",
        "en": "✍️ សូមសរសេរចម្លើយរបស់អ្នក ជាការឆ្លើយតបនៅទីនេះ។\n{question}",
    },
    "staff.ask_answered": {
        "km": "សំណួរនេះបានឆ្លើយរួចហើយ។ អរគុណ!",
        "en": "សំណួរនេះបានឆ្លើយរួចហើយ។ អរគុណ!",
    },
    "staff.ask_not_yours": {
        "km": "សំណួរនេះមិនមែនសម្រាប់អ្នកទេ។",
        "en": "សំណួរនេះមិនមែនសម្រាប់អ្នកទេ។",
    },
    "staff.handover": {
        "km": "📩 សំណួរដែល AI មិនអាចឆ្លើយ ({source})\nពី៖ {who}\nសង្ខេប AI៖ {summary}\nពាក្យរបស់គាត់៖ «{words}»\n\nចុច «ឆ្លើយ» ដើម្បីសរសេរចម្លើយ។ ចម្លើយរបស់អ្នកនឹងផ្ញើទៅគាត់ ដូចដែលអ្នកសរសេរ ពីការិយាល័យ។",
        "en": "📩 សំណួរដែល AI មិនអាចឆ្លើយ ({source})\nពី៖ {who}\nសង្ខេប AI៖ {summary}\nពាក្យរបស់គាត់៖ «{words}»\n\nចុច «ឆ្លើយ» ដើម្បីសរសេរចម្លើយ។ ចម្លើយរបស់អ្នកនឹងផ្ញើទៅគាត់ ដូចដែលអ្នកសរសេរ ពីការិយាល័យ។",
    },
    "staff.handover_translated": {
        "km": "📩 សំណួរដែល AI មិនអាចឆ្លើយ ({source})\nពី៖ {who}\nសង្ខេប AI៖ {summary}\nពាក្យរបស់គាត់៖ «{words}»\nបកប្រែ៖ «{translated}»\n\nចុច «ឆ្លើយ» ដើម្បីសរសេរចម្លើយ។ ចម្លើយរបស់អ្នកនឹងផ្ញើទៅគាត់ ដូចដែលអ្នកសរសេរ ពីការិយាល័យ។",
        "en": "📩 សំណួរដែល AI មិនអាចឆ្លើយ ({source})\nពី៖ {who}\nសង្ខេប AI៖ {summary}\nពាក្យរបស់គាត់៖ «{words}»\nបកប្រែ៖ «{translated}»\n\nចុច «ឆ្លើយ» ដើម្បីសរសេរចម្លើយ។ ចម្លើយរបស់អ្នកនឹងផ្ញើទៅគាត់ ដូចដែលអ្នកសរសេរ ពីការិយាល័យ។",
    },
    "staff.handover_write": {
        "km": "✍️ សូមសរសេរចម្លើយទៅ {who} ជាការឆ្លើយតបនៅទីនេះ (យ៉ាងច្រើន ៦០០ តួអក្សរ)។",
        "en": "✍️ សូមសរសេរចម្លើយទៅ {who} ជាការឆ្លើយតបនៅទីនេះ (យ៉ាងច្រើន ៦០០ តួអក្សរ)។",
    },
    "staff.handover_too_long": {
        "km": "✍️ ចម្លើយវែងពេក (យ៉ាងច្រើន ៦០០ តួអក្សរ)។ សូមសរសេរម្ដងទៀតឱ្យខ្លីជាងនេះ ជាការឆ្លើយតបនៅទីនេះ។",
        "en": "✍️ ចម្លើយវែងពេក (យ៉ាងច្រើន ៦០០ តួអក្សរ)។ សូមសរសេរម្ដងទៀតឱ្យខ្លីជាងនេះ ជាការឆ្លើយតបនៅទីនេះ។",
    },
    "staff.handover_draft": {
        "km": "ចម្លើយរបស់អ្នកទៅ {who}៖\n\n{text}\n\nចុច «ផ្ញើ» ដើម្បីផ្ញើ ឬ «កែ» ដើម្បីសរសេរម្ដងទៀត។",
        "en": "ចម្លើយរបស់អ្នកទៅ {who}៖\n\n{text}\n\nចុច «ផ្ញើ» ដើម្បីផ្ញើ ឬ «កែ» ដើម្បីសរសេរម្ដងទៀត។",
    },
    "staff.handover_sent": {
        "km": "✅ បានផ្ញើចម្លើយទៅ {who} ហើយ។ អរគុណ!",
        "en": "✅ បានផ្ញើចម្លើយទៅ {who} ហើយ។ អរគុណ!",
    },
    "staff.handover_answered": {
        "km": "សំណួរនេះបានឆ្លើយរួចហើយដោយ {name} ម៉ោង {time}។",
        "en": "សំណួរនេះបានឆ្លើយរួចហើយដោយ {name} ម៉ោង {time}។",
    },
    "staff.handover_old": {
        "km": "នេះជាចម្លើយចាស់។ សូមចុច «ផ្ញើ» នៅក្រោមចម្លើយថ្មីបំផុតរបស់អ្នក។",
        "en": "នេះជាចម្លើយចាស់។ សូមចុច «ផ្ញើ» នៅក្រោមចម្លើយថ្មីបំផុតរបស់អ្នក។",
    },
    "staff.handover_not_yours": {
        "km": "សំណួរនេះមិនមែនសម្រាប់អ្នកទេ។",
        "en": "សំណួរនេះមិនមែនសម្រាប់អ្នកទេ។",
    },
    "staff.handover_not_sent": {
        "km": "មិនអាចផ្ញើពីទីនេះបានទេ។ សូមប្រាប់ការិយាល័យ។",
        "en": "មិនអាចផ្ញើពីទីនេះបានទេ។ សូមប្រាប់ការិយាល័យ។",
    },
    # Report states as the tenant sees them (the app's words, Building > Problem reports).
    "status.RECEIVED": {"km": "បានទទួល", "en": "Received"},
    "status.PLANNED": {"km": "បានរៀបចំការមកពិនិត្យ", "en": "Visit planned"},
    "status.CHECKED": {"km": "បានពិនិត្យ", "en": "Checked"},
    "status.WAITING_TENANT": {"km": "រង់ចាំចម្លើយរបស់លោកអ្នក", "en": "Waiting for your answer"},
    "status.REPAIR_PLANNED": {"km": "បានរៀបចំការជួសជុល", "en": "Repair planned"},
    "status.WAITING_PARTS": {"km": "រង់ចាំគ្រឿងបន្លាស់", "en": "Waiting for parts"},
    "status.DONE": {"km": "រួចរាល់ សូមពិនិត្យ", "en": "Done, please check"},
    "status.CLOSED": {"km": "បានបិទ", "en": "Closed"},
    "status.NOT_ACCEPTED": {"km": "មិនមែនជាការជួសជុល", "en": "Not a repair"},
    "status.JOINED": {"km": "បានភ្ជាប់", "en": "Merged"},
    # Button labels (no fields). The bot reads a tap as the label's text in either language.
    "button.link": {"km": "ភ្ជាប់កិច្ចសន្យាជួល", "en": "Link my Lease"},
    "button.share_phone": {"km": "ចែករំលែកលេខទូរស័ព្ទ", "en": "Share my phone number"},
    "button.problem": {"km": "រាយការណ៍បញ្ហា", "en": "Report a problem"},
    "button.my_requests": {"km": "សំណើរបស់ខ្ញុំ", "en": "My requests"},
    "button.faq": {"km": "សំណួរញឹកញាប់", "en": "FAQ"},
    "button.contact": {"km": "ទាក់ទងការិយាល័យ", "en": "Contact office"},
    "button.unit_problem": {"km": "បញ្ហាក្នុងបន្ទប់", "en": "Unit problem"},
    "button.building_problem": {"km": "បញ្ហាអគារ", "en": "Building problem"},
    "button.back_menu": {"km": "ត្រឡប់ទៅម៉ឺនុយ", "en": "Back to menu"},
    "button.fixed": {"km": "ជួសជុលរួច", "en": "Fixed"},
    "button.not_fixed": {"km": "មិនទាន់រួច", "en": "Not fixed"},
    "button.khmer": {"km": "ភាសាខ្មែរ", "en": "ភាសាខ្មែរ"},
    "button.english": {"km": "English", "en": "English"},
    # Customer bot buttons (step 3a, CRM mock-up).
    "button.inquiry": {"km": "ផ្ញើការសាកសួរ", "en": "Send an inquiry"},
    "button.by_telegram": {"km": "Telegram", "en": "Telegram"},
    "button.by_email": {"km": "អ៊ីមែល", "en": "Email"},
    "button.by_phone": {"km": "ទូរស័ព្ទ ឬ SMS", "en": "Phone call or SMS"},
    "button.by_whatsapp": {"km": "WhatsApp", "en": "WhatsApp"},
    "button.morning": {"km": "ពេលព្រឹក", "en": "Morning"},
    "button.afternoon": {"km": "ពេលរសៀល", "en": "Afternoon"},
    "button.later": {"km": "ក្រោយ", "en": "Later"},
    "button.skip": {"km": "រំលង", "en": "Skip"},
    # Staff bot (step 4a): the button that opens the Staff forms; Khmer only.
    "button.reports": {"km": "របាយការណ៍", "en": "របាយការណ៍"},
}

# DL-279 (Front desk AI, owner 24 Nov 2026: "Khmer, English, Chinese & Korean"): the Customer
# bot also speaks Chinese (zh) and Korean (ko). Written by Claude; a native speaker checks them
# later (owner's phase 2 answer). Only the Customer bot's texts and buttons have them; any other
# text shows English to a Chinese or Korean speaker (see render). The FAQ stays Khmer and English.
_WELCOME_MORE: Final = (
    "\n欢迎光临 CHETANA Residence。请选择语言。"
    "\nCHETANA Residence에 오신 것을 환영합니다. 언어를 선택해 주세요."
)
TEXTS["customer.welcome"] = {
    language: TEXTS["customer.welcome"]["km"] + _WELCOME_MORE
    for language in ("km", "en", "zh", "ko")
}
_HOURS_ZH: Final = "工作时间：周一至周六 07:00 至 17:00。"
_HOURS_KO: Final = "근무 시간: 월요일~토요일 07:00~17:00."
CHAT_LANGUAGE_TEXTS: Final[dict[str, dict[str, str]]] = {
    "customer.menu": {"zh": "今天有什么可以帮您？", "ko": "오늘 무엇을 도와드릴까요?"},
    "customer.ask_how": {"zh": "我们应该如何联系您？", "ko": "어떻게 연락드릴까요?"},
    "customer.ask_phone": {
        "zh": "请分享您的电话号码，工作人员会用它给您打电话。",
        "ko": "전화번호를 공유해 주세요. 직원이 이 번호로 전화드립니다.",
    },
    "customer.phone_again": {
        "zh": "请点击下方的“分享我的电话号码”。我们需要您本人的号码。",
        "ko": "아래의 “내 전화번호 공유”를 눌러 주세요. 본인 번호가 필요합니다.",
    },
    "customer.ask_email": {"zh": "请输入您的电子邮件地址。", "ko": "이메일 주소를 입력해 주세요."},
    "customer.email_again": {
        "zh": "这个电子邮件地址似乎不正确。请重新输入，例如 name@example.com。",
        "ko": "이메일 주소가 올바르지 않은 것 같습니다. 다시 입력해 주세요. 예: name@example.com",
    },
    "customer.ask_name": {"zh": "请问您的姓名？", "ko": "성함이 어떻게 되세요?"},
    "customer.ask_type": {"zh": "您想要哪种房型？", "ko": "어떤 방 유형을 원하세요?"},
    "customer.type_again": {
        "zh": "请点击下方的一个房型。",
        "ko": "아래에서 방 유형 하나를 눌러 주세요.",
    },
    "customer.ask_day": {"zh": "您想哪天来看房？", "ko": "어느 날 방을 보러 오시겠어요?"},
    "customer.day_again": {
        "zh": "请在下方选择日期，或输入日期，例如 12/11（日/月）。看房时间为今天起 2 至 30 天内，周一至周六。",
        "ko": "아래에서 날짜를 선택하거나 입력해 주세요. 예: 12/11 (일/월). 방문은 오늘부터 2~30일 이내, 월요일부터 토요일까지 가능합니다.",
    },
    "customer.ask_part": {"zh": "上午还是下午？", "ko": "오전과 오후 중 언제가 좋으세요?"},
    "customer.ask_move": {"zh": "您想什么时候入住？", "ko": "언제 입주하고 싶으세요?"},
    "customer.ask_note": {
        "zh": "还有其他需要我们知道的吗？可以跳过。",
        "ko": "저희가 알아야 할 다른 사항이 있나요? 건너뛰셔도 됩니다.",
    },
    "customer.no_day": {"zh": "尚未选择", "ko": "아직 선택하지 않음"},
    "customer.check": {
        "zh": "请核对您的请求。\n\n姓名：{name}\n电话：{phone}\n联系方式：{contact}\n房型：{type}\n看房：{visit}\n入住：{move}\n备注：{note}",
        "ko": "요청 내용을 확인해 주세요.\n\n이름: {name}\n전화: {phone}\n연락 방법: {contact}\n방 유형: {type}\n방문: {visit}\n입주: {move}\n메모: {note}",
    },
    "customer.request_received": {
        "zh": "谢谢。我们已收到您的请求。参考编号：{number}。\n我们的团队会在 2 个工作小时内联系您。\n"
        + _HOURS_ZH,
        "ko": "감사합니다. 요청을 받았습니다. 참조 번호: {number}.\n담당 팀이 근무 시간 기준 2시간 이내에 연락드립니다.\n"
        + _HOURS_KO,
    },
    "customer.request_joined": {
        "zh": "我们已经有您的请求（{main}）。我们已把这些信息加到其中（参考编号 {number}）。\n我们的团队会在 2 个工作小时内联系您。\n"
        + _HOURS_ZH,
        "ko": "이미 요청({main})이 접수되어 있습니다. 이 내용을 해당 요청에 추가했습니다(참조 번호 {number}).\n담당 팀이 근무 시간 기준 2시간 이내에 연락드립니다.\n"
        + _HOURS_KO,
    },
    # DL-294: no "the office is closed"; while the server is down, "customer.inquiry_down".
    "customer.inquiry_offline": {
        "zh": "谢谢。我们已收到您的请求。我们会尽快把请求编号发给您，并在工作时间给您打电话。\n"
        + _HOURS_ZH,
        "ko": "감사합니다. 요청을 받았습니다. 곧 요청 번호를 보내드리고 근무 시간에 전화드리겠습니다.\n"
        + _HOURS_KO,
    },
    "customer.inquiry_down": {
        "zh": "谢谢。我们已收到您的请求。我们的系统暂时停止运行。系统恢复后，我们会把请求编号发给您。\n"
        + _HOURS_ZH,
        "ko": "감사합니다. 요청을 받았습니다. 시스템이 잠시 중단되었습니다. 시스템이 복구되면 요청 번호를 보내드리겠습니다.\n"
        + _HOURS_KO,
    },
    "customer.blocked": {
        "zh": "我们无法接受此账号的请求。请到访或致电办公室。",
        "ko": "이 계정으로는 요청을 받을 수 없습니다. 사무실을 방문하시거나 전화해 주세요.",
    },
    "customer.contact_phone": {
        "zh": "请分享您的电话号码，以便我们的客服团队与您联系。",
        "ko": "고객 서비스 팀이 연락드릴 수 있도록 전화번호를 공유해 주세요.",
    },
    "customer.contact_ask": {"zh": "请写下您的留言。", "ko": "메시지를 작성해 주세요."},
    "customer.contact_saved": {
        "zh": "谢谢。我们的客服团队会在周一至周六 07:00 至 17:00 回复您。",
        "ko": "감사합니다. 고객 서비스 팀이 월요일부터 토요일, 07:00~17:00에 답변드립니다.",
    },
    "tenant.contact_text_only": {
        "zh": "请用文字写下您的留言。",
        "ko": "메시지를 텍스트로 작성해 주세요.",
    },
    "tenant.faq_none": {
        "zh": "这里还没有问题。请点击“联系办公室”询问我们。",
        "ko": "아직 등록된 질문이 없습니다. “사무실에 문의”를 눌러 물어봐 주세요.",
    },
    "tenant.faq_list": {
        "zh": "常见问题。请点击一个问题。",
        "ko": "자주 묻는 질문입니다. 질문을 눌러 주세요.",
    },
    "tenant.faq_answer": {
        "zh": "{question}\n\n{answer}\n\n您还有其他问题吗？",
        "ko": "{question}\n\n{answer}\n\n다른 질문이 있으신가요?",
    },
    "button.inquiry": {"zh": "发送咨询", "ko": "문의 보내기"},
    "button.faq": {"zh": "常见问题", "ko": "자주 묻는 질문"},
    "button.contact": {"zh": "联系办公室", "ko": "사무실에 문의"},
    "button.back_menu": {"zh": "返回菜单", "ko": "메뉴로 돌아가기"},
    "button.share_phone": {"zh": "分享我的电话号码", "ko": "내 전화번호 공유"},
    "button.by_telegram": {"zh": "Telegram", "ko": "Telegram"},
    "button.by_email": {"zh": "电子邮件", "ko": "이메일"},
    "button.by_phone": {"zh": "电话或短信", "ko": "전화 또는 문자"},
    "button.by_whatsapp": {"zh": "WhatsApp", "ko": "WhatsApp"},
    "button.morning": {"zh": "上午", "ko": "오전"},
    "button.afternoon": {"zh": "下午", "ko": "오후"},
    "button.later": {"zh": "以后再说", "ko": "나중에"},
    "button.skip": {"zh": "跳过", "ko": "건너뛰기"},
}
for _code, _more in CHAT_LANGUAGE_TEXTS.items():
    TEXTS[_code].update(_more)
TEXTS.update(
    {
        # The two new language buttons, each in its own language.
        "button.chinese": {language: "中文" for language in ("km", "en", "zh", "ko")},
        "button.korean": {language: "한국어" for language in ("km", "en", "zh", "ko")},
        # DL-279: the relay's answer to a new customer's own words while the Front desk AI is
        # on. The Khmer is the Tenant helper's (DL-273) and needs the owner's check.
        "customer.ai_checking": {
            "km": "កំពុងពិនិត្យ...",
            "en": "Checking...",
            "zh": "正在查询...",
            "ko": "확인 중입니다...",
        },
        # DL-294 (owner 30 Nov 2026): said only while the server is down; the person gets
        # "customer.system_back" when it collects again. Chinese and Korean need a native
        # speaker's check.
        "customer.ai_closed": {
            "km": TEXTS["tenant.helper_closed"]["km"],
            "en": TEXTS["tenant.helper_closed"]["en"],
            "zh": "我们的系统暂时停止运行。我们已保存您的消息，系统恢复后会回复您。",
            "ko": "시스템이 잠시 중단되었습니다. 메시지는 저장되었습니다. 시스템이 복구되면 답변드리겠습니다.",
        },
        "customer.system_back": {
            "km": TEXTS["tenant.system_back"]["km"],
            "en": TEXTS["tenant.system_back"]["en"],
            "zh": "我们已恢复。现在正在回复您的消息。",
            "ko": "시스템이 복구되었습니다. 지금 메시지에 답변드리고 있습니다.",
        },
        # DL-278 (Front desk AI step 4): the office's replies to a new customer's own words.
        # The Khmer follows the Tenant helper's (DL-272) and needs the owner's check; Chinese and
        # Korean need a native speaker's check.
        "customer.ai_hello": {
            "km": (
                "ខ្ញុំជាជំនួយការ AI របស់ CHETANA។ ខ្ញុំឆ្លើយពីព័ត៌មានដែលយើងបានអនុម័ត។ "
                "សម្រាប់រឿងផ្សេងទៀត បុគ្គលិកកន្លែងទទួលភ្ញៀវរបស់យើងនឹងជួយលោកអ្នក។"
            ),
            "en": (
                "I am the CHETANA AI helper. I answer from our approved information. For "
                "anything else, our front desk will help you."
            ),
            "zh": "我是 CHETANA 的 AI 助手。我根据我们核准的信息回答。其他问题由我们的前台为您服务。",
            "ko": (
                "저는 CHETANA AI 도우미입니다. 승인된 정보로만 답변드립니다. 그 밖의 일은 "
                "프런트 데스크가 도와드립니다."
            ),
        },
        "customer.ai_answer": {
            language: "{reply}\n\n🤖 AI" for language in ("km", "en", "zh", "ko")
        },
        "customer.ai_passed_soon": {
            "km": ("ខ្ញុំបានបញ្ជូនសាររបស់លោកអ្នកទៅបុគ្គលិកកន្លែងទទួលភ្ញៀវរបស់យើងហើយ។ ពួកគេនឹងឆ្លើយលោកអ្នកឆាប់ៗនេះ។"),
            "en": "I have passed your message to our front desk. They will answer you soon.",
            "zh": "我已将您的留言转给我们的前台。他们会尽快回复您。",
            "ko": "메시지를 프런트 데스크에 전달했습니다. 곧 답변드리겠습니다.",
        },
        "customer.ai_passed_later": {
            "km": (
                "ខ្ញុំបានបញ្ជូនសាររបស់លោកអ្នកទៅបុគ្គលិកកន្លែងទទួលភ្ញៀវរបស់យើងហើយ។ "
                "ការិយាល័យបើកនៅ {opens}។ យើងនឹងឆ្លើយលោកអ្នកនៅពេលនោះ។"
            ),
            "en": (
                "I have passed your message to our front desk. Our office opens at {opens}. We "
                "will answer you then."
            ),
            "zh": "我已将您的留言转给我们的前台。办公室开门时间：{opens}。届时我们会回复您。",
            "ko": "메시지를 프런트 데스크에 전달했습니다. 사무실은 {opens}에 엽니다. 그때 답변드리겠습니다.",
        },
        "customer.ai_limit": {
            "km": "លោកអ្នកបានសួរសំណួរច្រើនហើយថ្ងៃនេះ។ សូមប្រើប៊ូតុងខាងក្រោម ឬទាក់ទងការិយាល័យ។",
            "en": (
                "You have asked many questions today. Please use the buttons below, or Contact "
                "office."
            ),
            "zh": "您今天已经问了很多问题。请使用下方按钮，或联系办公室。",
            "ko": "오늘 질문을 많이 하셨습니다. 아래 버튼을 사용하시거나 사무실에 연락해 주세요.",
        },
        "customer.ai_off": {
            "km": "សូមប្រើប៊ូតុងខាងក្រោម ឬទាក់ទងការិយាល័យ។",
            "en": "Please use the buttons below, or Contact office.",
            "zh": "请使用下方按钮，或联系办公室。",
            "ko": "아래 버튼을 사용하시거나 사무실에 연락해 주세요.",
        },
        "customer.ai_tenant": {
            "km": "លោកអ្នកជាអ្នកជួលរបស់យើង។ សូមប្រើ Tenant bot របស់យើងសម្រាប់សំណួររបស់លោកអ្នក។",
            "en": "You are one of our tenants. Please ask your question in our Tenant bot.",
            "zh": "您是我们的租户。请在我们的租户机器人（Tenant bot）中提问。",
            "ko": "고객님은 저희 입주자이십니다. 입주자 봇(Tenant bot)에서 질문해 주세요.",
        },
        # The request card the AI filled (owner: the customer still shares the phone and taps
        # Send). The next question is the Customer bot's own "How should we contact you?".
        "customer.ai_card": {
            "km": (
                "ខ្ញុំបានបំពេញសំណើសម្រាប់លោកអ្នក៖ {type}, {when}។ "
                "ដើម្បីផ្ញើវា សូមប្រាប់យើងថាតើយើងគួរទាក់ទងលោកអ្នកតាមរបៀបណា។"
            ),
            "en": (
                "I have filled a request for you: {type}, {when}. To send it, tell us how our "
                "front desk should contact you."
            ),
            "zh": "我已为您填写了申请：{type}，{when}。要发送，请告诉我们前台应如何联系您。",
            "ko": (
                "요청서를 작성해 드렸습니다: {type}, {when}. 보내시려면 프런트 데스크가 어떻게 "
                "연락드리면 좋을지 알려 주세요."
            ),
        },
        # The photos of a Unit type from Settings (step 5): the caption of the first photo.
        "customer.ai_photos": {
            "km": "📷 រូបថតបន្ទប់ប្រភេទ {type} របស់យើង។ បន្ទប់ដែលលោកអ្នកជួលអាចមើលទៅខុសគ្នាបន្តិច។",
            "en": ("📷 Photos of our {type} Units. The Unit you rent may look a little different."),
            "zh": "📷 我们的{type}房型照片。您租的房间可能略有不同。",
            "ko": "📷 저희 {type} 객실 사진입니다. 임대하실 객실은 조금 다를 수 있습니다.",
        },
    }
)

# The keyboards a message can show under the chat. Each button is a label code above; a
# button that asks for the person's own phone number is marked.
KEYBOARDS: Final[dict[str, list[list[str]]]] = {
    "tenant.language": [["button.khmer", "button.english"]],
    "tenant.start": [["button.link"]],
    "tenant.share_phone": [["button.share_phone"]],
    "tenant.menu": [["button.problem", "button.my_requests"], ["button.faq", "button.contact"]],
    "tenant.reject": [["button.link", "button.contact"]],
    "tenant.check": [["button.fixed", "button.not_fixed"], ["button.my_requests"]],
    "tenant.back": [["button.back_menu"]],
    # Step 3a: the Customer bot; DL-279: four languages.
    "customer.language": [["button.khmer", "button.english"], ["button.chinese", "button.korean"]],
    "customer.menu": [["button.inquiry"], ["button.faq", "button.contact"]],
    "customer.how": [
        ["button.by_telegram", "button.by_email"],
        ["button.by_phone", "button.by_whatsapp"],
        ["button.back_menu"],
    ],
    "customer.share_phone": [["button.share_phone"], ["button.back_menu"]],
    "customer.part": [["button.morning", "button.afternoon"], ["button.back_menu"]],
    "customer.skip": [["button.skip"], ["button.back_menu"]],
    "customer.send": [["button.inquiry"], ["button.back_menu"]],
    # Step 4a: the Staff bot.
    "staff.share_phone": [["button.share_phone"]],
}
# Keyboards whose first buttons the bot builds (details[field], one button a row), followed by
# fixed rows.
CHOICE_KEYBOARDS: Final[dict[str, tuple[str, list[list[str]]]]] = {
    "tenant.faq": ("choices", [["button.back_menu"]]),
    "customer.faq": ("choices", [["button.back_menu"]]),
    "customer.types": ("choices", [["button.back_menu"]]),
    "customer.days": ("choices", [["button.skip"], ["button.back_menu"]]),
    "customer.months": ("choices", [["button.later"], ["button.back_menu"]]),
}
CONTACT_BUTTONS: Final = frozenset({"button.share_phone"})
# Buttons on the message itself that open a Mini App form on the relay
# (https://<relay>/app/<bot>?form=<form>&lang=<language>). Telegram signs who opens it.
APP_KEYBOARDS: Final[dict[str, tuple[str, list[list[tuple[str, str]]]]]] = {
    "tenant.report_kind": (
        "tenant",
        [[("button.unit_problem", "unit")], [("button.building_problem", "building")]],
    ),
    "staff.open": ("staff", [[("button.reports", "home")]]),
}
REMOVE_KEYBOARD: Final = "remove"
# DL-289: Telegram's reply box, so the answer names the message it answers ("Why?").
FORCE_REPLY_KEYBOARD: Final = "force_reply"
# Tenant helper step 5 (DL-272): buttons made from the message's details.
HELPER_PAY_KEYBOARD: Final = "tenant.helper_pay"
HELPER_DRAFT_KEYBOARD: Final = "tenant.helper_draft"
HELPER_PAY_TAP: Final = "th:pay:"
MAX_PAY_BUTTONS: Final = 5
MAX_TAP_BYTES: Final = 64  # Telegram's longest callback_data
MAX_DRAFT_TEXT: Final = 300


class TextError(KeyError):
    """The text code is unknown, or a field it needs is missing."""


def text_fields(code: str) -> set[str]:
    template = TEXTS[code]["en"]
    return {name for _, name, _, _ in string.Formatter().parse(template) if name}


def render(code: str, language: str, details: Mapping[str, object]) -> str:
    """The message text for one outbox row."""
    texts = TEXTS.get(code)
    if texts is None:
        raise TextError(code)
    # A Chinese or Korean speaker reads English where a text has no Chinese or Korean (DL-279).
    fallback = "en" if language in CHAT_ONLY_LANGUAGES else "km"
    template = texts.get(language) or texts[fallback]
    values: dict[str, str] = {}
    for name in text_fields(code):
        value = details.get(name)
        if value is None or isinstance(value, dict | list):
            raise TextError(f"{code}.{name}")
        values[name] = str(value)[: LONG_FIELDS.get(name, MAX_FIELD_CHARACTERS)]
    return template.format_map(values)[:MAX_MESSAGE_CHARACTERS]


def keyboard_markup(
    code: str | None,
    language: str,
    app_host: str | None = None,
    details: Mapping[str, object] | None = None,
) -> dict[str, object] | None:
    """Telegram's reply_markup for a keyboard code, or None when the message has none."""
    if code is None:
        return None
    if code == REMOVE_KEYBOARD:
        return {"remove_keyboard": True}
    if code == FORCE_REPLY_KEYBOARD:
        return {"force_reply": True}
    if code in CHOICE_KEYBOARDS:
        field, fixed_rows = CHOICE_KEYBOARDS[code]
        choices = (details or {}).get(field)
        if not isinstance(choices, list) or not all(isinstance(item, str) for item in choices):
            raise TextError(f"keyboard.{code}.{field}")
        built: list[list[dict[str, object]]] = [
            [{"text": choice[:MAX_CHOICE_CHARACTERS]}]
            for choice in choices[:MAX_CHOICES]
            if choice.strip()
        ]
        built += [[{"text": render(label, language, {})} for label in row] for row in fixed_rows]
        return {"keyboard": built, "resize_keyboard": True}
    if code == HELPER_PAY_KEYBOARD:
        return _helper_pay_markup(language, details or {})
    if code == HELPER_DRAFT_KEYBOARD:
        if not app_host:
            raise TextError(f"keyboard.{code}.no_app_host")
        return _helper_draft_markup(language, app_host, details or {})
    if code in APP_KEYBOARDS:
        if not app_host:
            raise TextError(f"keyboard.{code}.no_app_host")
        page, app_rows = APP_KEYBOARDS[code]
        return {
            "inline_keyboard": [
                [
                    {
                        "text": render(label, language, {}),
                        "web_app": {
                            "url": f"https://{app_host}/app/{page}?form={form}&lang={language}"
                        },
                    }
                    for label, form in row
                ]
                for row in app_rows
            ]
        }
    rows = KEYBOARDS.get(code)
    if rows is None:
        raise TextError(f"keyboard.{code}")
    keyboard = [
        [
            {"text": render(label, language, {}), "request_contact": True}
            if label in CONTACT_BUTTONS
            else {"text": render(label, language, {})}
            for label in row
        ]
        for row in rows
    ]
    return {"keyboard": keyboard, "resize_keyboard": True}


def _helper_pay_markup(language: str, details: Mapping[str, object]) -> dict[str, object]:
    """One "Pay with ABA QR" button for each unpaid Invoice the AI's answer read (DL-272)."""
    numbers = details.get("pay")
    if not isinstance(numbers, list) or not all(isinstance(item, str) for item in numbers):
        raise TextError("tenant helper pay keyboard: no Invoice numbers")
    rows: list[list[dict[str, object]]] = []
    for number in numbers[:MAX_PAY_BUTTONS]:
        tap = HELPER_PAY_TAP + number
        if number.strip() and len(tap.encode()) <= MAX_TAP_BYTES:
            label = render("tenant.helper_button_pay", language, {"invoice": number})
            rows.append([{"text": label, "callback_data": tap}])
    return {"inline_keyboard": rows}


def _helper_draft_markup(
    language: str, app_host: str, details: Mapping[str, object]
) -> dict[str, object]:
    """Send and Change for the Problem report the AI filled (DL-272): both open the normal form
    with the AI's choices picked; Send goes straight to what is left to answer."""
    draft, kind, kind_code = details.get("draft"), details.get("form"), details.get("type_code")
    if not (isinstance(draft, str) and kind in {"unit", "building"} and isinstance(kind_code, str)):
        raise TextError("tenant helper draft keyboard: no draft")
    query = urllib.parse.urlencode(
        {
            "form": kind,
            "lang": language,
            "draft": draft,
            "type": kind_code,
            "urgent": "yes" if details.get("urgent_on") is True else "no",
            "text": str(details.get("text") or "")[:MAX_DRAFT_TEXT],
        }
    )
    page = f"https://{app_host}/app/tenant?{query}"
    return {
        "inline_keyboard": [
            [
                {
                    "text": render("tenant.helper_button_send", language, {}),
                    "web_app": {"url": page + "&go=send"},
                },
                {
                    "text": render("tenant.helper_button_change", language, {}),
                    "web_app": {"url": page},
                },
            ]
        ]
    }


def button_tapped(text: str) -> str | None:
    """The label code a typed text is, in either language, or None."""
    typed = text.strip()
    for code, texts in TEXTS.items():
        if code.startswith("button.") and typed in texts.values():
            return code
    return None
