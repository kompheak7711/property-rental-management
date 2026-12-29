# 006 — UI Specification

**Document Status:** Owner Review
**Authority:** Downstream of `001_DOMAIN_MODEL.md` through `005_API_SPECIFICATION.md`
**Scope:** Staff-facing web interface for approved Property Rental Management workflows
**Requirement identifiers:** `UI-*`

---

# 1. Purpose

This document defines a practical, accessible React/TypeScript user interface for
Property Management staff. The UI exposes only actions authorized by upstream
business rules and the API. It must not create policy through labels, defaults, or
editable fields.

The backend remains authoritative for calculations, authorization, status
transitions, concurrency, and financial integrity.

Layout and look (page headers, buttons, tabs, number cards, spacing, text sizes) are in `docs/UI_STANDARD.md` (DL-388). This document says what each screen shows, its states and its accessibility.

Amended by DL-400 (owner, 2026-12-23): `docs/UI_STANDARD.md` also holds the rules for the smallest screen width (UX-51), for how numbers, US dollars, percents and units are written (UX-52 to UX-54), for the main area, the skip link and the order of headings (UX-55), and for what a screen shows while a person waits (UX-56). They are not repeated here.

# 2. UX Principles

## UI-001 — Current, Historical, Calculated, and Editable Distinction

Every record view must visually distinguish:

- current authoritative state;
- historical events and superseded values;
- server-calculated values;
- editable source data; and
- auditable actions that create a new event.

## UI-002 — No Silent Financial Editing

Issued Invoices, confirmed Payments, Allocations, Credits, Refunds, Reversals,
Deposit dispositions, and closed Settlements must not appear as ordinary editable
forms. Corrections use explicit authorized actions with reason and consequence.

## UI-003 — Server Authority

Client validation improves usability but never substitutes for API validation.
After every command, the UI renders the server-returned result rather than
predicting success.

## UI-004 — Capability-sensitive Controls

Navigation, actions, fields, exports, and audit views reflect the authenticated
user's capabilities. Hidden or disabled controls are usability features; API
authorization remains mandatory.

Amended by DL-444 (owner, 2026-12-26; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) a control that a person has no right to is hidden, never shown as off with "Manager only" (UX-90).

## UI-005 — Financial Clarity

Amounts always display currency, exact formatting, source/selected rate when
relevant, and whether a value is source, calculated, outstanding, available,
held, applied, refunded, or reversed.

Amended by DL-074 (owner, 2026-10-20): riel is written with ៛ after the number.

## UI-006 — Historical Visibility

Current views link to complete history. History must not be concealed behind an
edit mode or replaced by only the latest value.

## UI-007 — Accessible Operation

All workflows support keyboard navigation, visible focus, semantic labels, error
association, accessible tables/dialogs, and status announcements.

Amended by DL-074 (owner, 2026-10-04): the accessibility target is WCAG 2.2 level AA.

Amended by DL-107 (V1-060 B6, 2026-10-28): a button never looks like a text box. Buttons have a light green fill, green words and a green edge (words 4.5:1, edges 3:1, in light and dark); text boxes stay Paper with a grey edge.

Amended by DL-308 (owner, plan item D2, 2026-12-03; the rules are the owner's answers in DL-277, DL-304 and DL-306):

- Text is at least 12 px in English and 13 px in Khmer, in a scale of about 7 named sizes (DL-304 Q2; built by plan item U3).
- No state is shown by colour alone (WCAG 1.4.1). The booking colours stay, and every booking bar also has words (DL-304 Q5; built by plan item U10).
- A button that deletes, ends or undoes a record (for example Delete Draft, Cancel Reservation, Terminate, Void, Reverse payment, Disable, Remove link) is red at every screen width (DL-277, DL-306; built).

Amended by DL-309 (owner, 7 Nov 2026, UI v81 round 3; recorded by plan item D2b, 2026-12-03): the button look in the DL-107 note above is replaced. The rule that a button never looks like a text box stays.

- A plain button is an outline button, as in design v81: a Paper fill (in dark, the dark card colour), a dark edge and bold, centred words in the text colour, with no shadow. Under the pointer its fill changes shade.
- Its bold, centred words and its hover shade tell it from a text box, whose words are normal and start at the left.
- Only the one main action of an area is a filled green button, with Paper words.
- The chosen part of a switch has the selected-card look: a tint with a green line under it and bold words, not a green fill. So an area never shows two filled buttons.
- The words on a button reach 4.5:1 on its fill and under the pointer, and its edge 3:1 on cards and on the page, in light and dark (TEST-FE-1076). Destructive buttons are red (DL-306, above).

Amended by DL-438 (owner, 2026-12-25; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) a step in a row of a list, and most steps of an opened record, are a sign with no border and no fill. On the phone page of an opened record (under 640 px) the main step is a button in words, only the steps that UX-62 names as signs are signs, and the others are rows with words. A step in a row of a list stays a sign on a phone (UX-60). This replaces the outline button there. Such a sign has a name for a screen reader, a tooltip, a visible focus ring and a press area of 44 × 44 px, and it reaches 3:1 on its background (WCAG 2.2 AA).

Amended by DL-440 (owner, 2026-12-25; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) a box inside a row of a list or a table has a line under it in place of its edge (UX-75). The line reaches 3:1 on its background, the box has a name for a screen reader, and words say what a colour of the line means.

Amended by DL-442 (owner, 2026-12-25 and 2026-12-26; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) the chosen half of the language box and the chosen mark of a Joint Inspection have a fill (UX-85, UX-86). Each has its word as its name, a screen reader hears if it is chosen, and the sign reaches 3:1 on its fill.

# 3. Application Shell and Navigation

Amended by DL-305 (owner, 29 Nov 2026, plan item U1; WCAG 2.4.2 Page Titled): the browser tab names the open page in the app's language, then the app: "Invoices · CHETANA Residence Management" (Khmer: "វិក្កយបត្រ · CHETANA Residence Management"). The sign-in screens, and any time no page is open, show "CHETANA Residence Management".

## UI-008 — Primary Navigation

The application shell provides capability-sensitive navigation to:

1. Dashboard
2. Units
3. Customers
4. Reservations
5. Leases
6. Billing
7. Utilities
8. Payments and Credits
9. Move-out and Settlements
10. Reports
11. Audit History
12. Configuration and Administration

Items with no permitted content are hidden or shown as unavailable according to
security design; direct URL access still uses server authorization.

Amended by DL-308 (owner, plan item D2, 2026-12-03): the list above is from before DL-074. The menu as built has Home and seven sections, in this order (an item's tabs in brackets):

1. Home.
2. Operations: Payments; Invoices (Invoices, Quotations); Utilities; Approvals.
3. Leasing: Viewing requests; Long stays (Reservations, Leases, Move-outs); Short stays; Notices; Customers.
4. Property: Units; Parking; Inspections; Problem reports; Products (Products, Stock movements, Storage locations).
5. Ledger: Spending (Requests, Expenses, Supplier bills); Books (Journal entries, Needs check, Chart of accounts); Financial reports (Financial statements, Budget); Assets and cash (Fixed assets, Bank and cash); Month-end close (Month-end close, Books check).
6. Human resources: Employees; Salary loans; Payroll; Attendance.
7. AI staff: AI office; AI Manager; Tenant helper; Front desk AI; Accountant AI.
8. Administration: Reports; Audit log; Telegram (Linked tenants, Sent on Telegram, Contact office, FAQ, Office news, Telegram health); Users and access; Settings.

A tab shows only to a person who holds one of its page's capabilities (everyone signed in, for a page that needs none), and a menu item shows when at least one of its tabs does; the rest are hidden, never shown as unavailable. The menu is display only: every route still checks the capability on the server. At 1080 px wide and narrower the menu is a drawer behind the ☰ button (DL-304 Q4). The sections, items, tabs and their order are set in one place, `MENU` in `frontend/src/shell/navigation.ts`; a change there is also made in this list.

Amended by DL-444 (owner, 2026-12-24; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) Units and Parking are one page "Units" with two tabs, "Units" and "Parking". In the menu Parking is a line under "Units", not an item of its own. Nothing else in the menu changes.

## UI-009 — Global Context

The shell displays Property name, Property-local date/time context, authenticated
user, environment indicator outside production, and application build identifier
in an appropriate support area.

Amended by DL-074 (owner, 2026-10-20): the app names itself "CHETANA Residence Management" and uses the CHETANA brand kit. Screens are in Khmer and English, with a ខ្មែរ / EN switch that changes every label; the app name stays in English in both. A native Khmer speaker checks the Khmer text before release.

Amended by DL-406 (owner, 23 Dec 2026): the language switch is hidden and the screens are in English only, until the owner turns it on again.

Amended by DL-444 (owner, 2026-12-25; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) the real logo stands in place of the letters: 36 px high in the head of a phone, and on the sign-in page 260 px wide on a computer and 150 px on a phone. The design session added the side menu, 38 px high, as the app has it today.

## UI-010 — Global Search

Authorized users may search by stable identifiers and approved identifying fields
for Units, Customers, Reservations, Leases, Invoices, and Payments. Results are
grouped by type and Property scope and reveal only authorized summary fields.

Amended by DL-074 (owner, 2026-10-04): the top bar search finds Units, Customer names, phone numbers, and Invoice, Receipt and Refund numbers. It never searches or shows ID numbers. Leases and Reservations are found by their Unit, and a Payment by its Receipt number.

Amended by DL-444 (owner, 2026-12-23 and 2026-12-24; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) the top bar has a bell that opens the list of notifications (UX-97, UX-98). The app has no such list yet; it needs the server.

## UI-011 — Breadcrumbs and Deep Links

Record screens provide breadcrumbs and stable deep links. Links between Customer,
Unit, Reservation, Lease, Invoice, Payment, and Settlement preserve workflow
context without duplicating state in the URL.

Amended by DL-308 (owner, plan item D2, 2026-12-03): record screens have no breadcrumbs. They have a "Back to X" link and stable addresses:

- Every page has its own address (`#/<page>`), and a record page its own (`#/<page>/<record>`), so it can be bookmarked or sent as a link.
- A long list on a record (History, Receipts) shows only the latest few, with a button to a full page of its own at the record's address with `?view=<name>`.
- "Back to X" names the page the person came from and returns to it with its tab, filters, sort, page number and scroll place. It is the browser's own Back, so the browser's Back button does the same. When the record was opened directly (a bookmark or a typed address), Back opens the parent list. While a money window is open, or a Joint Inspection form holds a change that is not saved (DL-424), "Back to X" asks first, as the browser's Back does (DL-113, DL-413).
- Changing a tab or sub-tab replaces the address instead of adding a step, so Back does not walk through tabs.
- On the Unit page, Open Lease, Open draft Lease and Open Reservation open that record, not its list (DL-107).
- The rules are built in `frontend/src/shell/backNav.tsx` and `frontend/src/shell/recordViews.tsx`.

Amended by DL-438 (owner, 2026-12-24; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) the link shows an arrow and the page's name, without "Back to". Where it goes does not change.

# 4. Common Screen States

## UI-012 — Loading

Use a visible loading state that preserves page structure where practical. Buttons
that submitted an in-flight command prevent accidental duplicate submission while
allowing navigation warnings when appropriate.

## UI-013 — Empty

Empty states explain what the list represents and present an authorized next action
only when upstream rules permit it. An empty state must not imply missing data is
zero financial value unless the server confirms that value.

## UI-014 — Error

Errors display a safe summary, correlation identifier, retry option for retryable
reads, and field-level details for validation. They never expose stack traces,
SQL, secrets, or unauthorized record existence.

Built on Receive payment (task T100): the Invoice, Lease and Customer lists count as one read. When one fails, the page says so with Retry. When the lists were loaded before, the form or the result stays with them and says that the list of Customers may be old.

Built on Invoices (task T106): with one building chosen, a failed read of the Leases or the Units shows a notice with Retry in place of the cards, the totals and the list. With All buildings the Invoices show as before.

Built on the Building switch, Leases and Move-outs (tasks T110 and T111): when the list of buildings could not be loaded, the last good list and the chosen building stay, and a notice with Retry stands under the switch. With one building chosen, a failed read of the Units shows a notice with Retry in place of the list on Leases, and of the cards and the list on Move-outs.

Built on New Unit and New space on Parking (tasks T110 and T111): when the list of buildings could not be loaded, the Building box keeps the last good list, and a notice with Retry stands in the window. What was typed stays. With All buildings chosen, the box of New space starts empty and Save asks for the building.

Built on New Unit (task T130): when the Services could not be loaded, the window says that it saves the Unit without them, with Retry. After an ended sign-in or a missing right it says so, without Retry. What was typed stays. Once the Unit is saved in part, or it is not known if it was saved, the window says only that the Services could not be loaded, without Retry.

Built on the page of one Unit (task T130): "not found" shows only when the server says so. A missing right and an ended sign-in have their own words, with no Retry. Any other failed read has Retry. When the Leases or the Reservations could not be loaded, a notice with Retry says so, also when an older Reservation is still shown, and only a Unit with the status Vacant is called vacant. When the History could not be loaded, a notice with Retry says so, and it is not called empty. It is also not called empty while the Unit is read again after a saved change, or when that read failed. Retry reads the Unit and the list with the Reservations again, and the page says that the Unit is read again until both have answered. A conflict in Update Unit, Change status, For rent, Rent and Services or the features does the same, and the page says that someone else changed the Unit first. The buttons that change the Unit are then off until both have answered, and stay off when the Unit could not be loaded. "Its latest details are shown now" comes only when the Unit could be loaded. When the Settings lists could not be loaded, a notice with Retry says that names, and for a person who may change Units also buttons, are missing. Lists that were loaded before stay, and the notice says that names may be old. The full History page shows the same messages and Retry, but not the one about the Settings lists.

Built on the Receipt (task T106): while the Customer's name could not be loaded, Print Receipt and Reprint are off and a notice with Retry says so. When only the Unit could not be loaded, both stay on and a notice with Retry says that no Unit is on the Receipt. When the lists were loaded before and have the name and the Unit, the Receipt prints and shows no notice.

Built on the Receipt (task T110): while the building of the Unit is read, Print Receipt and Reprint are off. When it could not be loaded, both are on and a notice with Retry says that its name and address are not on the Receipt.

Built on the Customer card (task T128): when one of its reads fails, the card shows one Retry, which reads the whole card again. A read that the person has no right to, or a Customer that is not found, brings no Retry.

## UI-015 — Conflict

Concurrency or stale-version conflicts state that data changed, reload the current
server record, preserve the user's unsent source input where safe, and require a
fresh decision. The UI must not overwrite automatically.

Built on the page of one Invoice (task T113): after a conflict in Issue, Adjust, Void, Delete Draft or the late-payment change, the old Invoice goes at once and the page says that it is read again. When that read fails, a notice with Retry says so. "It is shown again as it is now" shows only with the new Invoice. What was typed is not kept, except where UI-017 says that a press is kept.

Built on the page of one Invoice (task T113, DL-419, DL-421, DL-423, DL-425): when the conflict comes after a press with no clear answer in Issue, Adjust, Bill the missed amount, Void, Delete Draft or the late-payment change, the page says that it is not known if the change was saved, not that the Invoice changed meanwhile.

Built on the Receipt (task T118): when the first press of Reverse payment is refused as a conflict, the dialog says that the payment changed meanwhile and that the press changed nothing, and its button goes off. Cancel reads the Receipt again; it stays, with its three buttons off, until a read works, and a notice with Retry says when that read fails. What was typed is not kept. When the server names a closed Final Settlement, moved money or Credit that must stay with its Customer, the dialog says why the payment cannot be reversed here, its button goes off, and Cancel reads nothing. When the server answers that the payment is not found, the dialog says that the app could not find it or that the account has no right to reverse it, turns the button off, and Cancel reads nothing. After each of these refusals the dialog shows only that sentence, not what the reversal would undo and not the reason fields (task T128).

## UI-016 — Forbidden

Forbidden views/actions explain insufficient permission without revealing
restricted data. Authentication expiry directs the user through reauthentication
without replaying a financial command blindly.

Built on Receive payment (task T100): a person who may not read Leases or Customers still gets the form. It says which list the account cannot see and what is missing, with no Retry.

Built on Invoices (task T106): with one building chosen, a person who may not read Leases sees a notice that says so, with no Retry, in place of the cards, the totals and the list. With All buildings the Invoices show.

Built on the Building switch (task T111): a person who may not read Units sees no switch and no notice, and the lists show all buildings.

Built on New Unit (task T110): with two or more buildings, a person without Settings access sees no Building box and reads that the Unit will be saved in the first building.

Built on Receive payment (task T106): a person who may not read Invoices gets the form with the Customers who have a Lease, and a notice with no Retry. Only a person who may read neither Invoices nor Leases gets the notice in place of the form, because nobody could be chosen.

Built on the Receipt (task T106): a person who may not read Customers or Leases can print. A notice with no Retry says which list the account cannot see and what is missing on the Receipt. For a person who may not read Invoices, an Invoice number is plain text. A person who may read neither can print also while the Invoices are read or could not be loaded, because no read could bring the name or the Unit (task T118).

## UI-017 — Success

Success feedback identifies the created event/record and links to its details.
Financial success messages include amount/currency and current resulting state.

Amended by DL-395 (owner, 2026-12-16): two cases are neither a plain success nor a plain error.

1. Saved, but the read after it failed. The screen says it was saved, shows "—" for the number it could not read, and says not to send it again. It never says "not saved". Built on Supplier bills, Expenses and Expense requests, in the three money dialogs of Bank and cash (Move money, Owner money, Top up petty cash) and in Add fixed asset. Built on Opening and Budget too (task T31): the saved message stays above the notice of the failed read. There is no "—", because the message has no number that comes from that read, and no sentence against sending again, because after the failed read the page has no send button until a read works. Before that, while the read after the save still runs, the old page stays under the saved message with its send buttons on. Built on Month end (task T36): when the read after Close year fails, the dialog closes and the page says that the year is closed, with "—" for the entry and not to send it again.
   - The Today panel of Short stays (task T09d): when its own read fails after a saved check-in or check-out, it shows the saved message, "This could not be loaded." and Try again, with no number cards and no "—", and it needs no sentence against sending again, because the old button is gone and nothing can be sent again.
   - Built on Receive payment (task T92): when the read after the save fails, "Payment recorded" stays with its receipt number, and a notice with Retry says that the payment is saved, not to record it again, and that the list of Customers may be old. There is no "—", because every number shown comes from the save itself. A read that fails while the form is open leaves the form, what was typed and the key of its payment, with the same notice about the list. A Customer that the new list no longer has stays chosen in the open form, and named in the result.
   - Built on the Receipt (task T106): when the read after a reprint or a reversal fails, the page stays and says, with Retry, that the step is saved and not to do it again. After a reversal the page shows Reversed at once, and it does not print until the read answers. After a reprint the list of reprints says that the newest one is not in it yet. The Customer card is read again each time the Receipt is read again, and never shows the old amounts meanwhile (task T118). The message after a reversal names the amount of the payment and says what is owed again or taken back; "Paid for" says that the payment pays nothing, and the message of an earlier reprint goes. The lists of the Payments page are read again too, so a guest without a Lease can be chosen on Receive payment (task T128).
   - Built on the page of one Invoice (task T113): when the read after a saved late-payment change fails, the saved message stays above a notice with Retry, and the old Invoice does not show. After a saved Issue, Adjust or Void the Customer card is read again too (task T118).
   - Built on the page of one Unit (task T130): when the read after a saved change fails, the saved message stays and the page shows the saved change. A notice says that the change is saved and not to make it again, with Retry, but without Retry after an ended sign-in. When the Unit is not found or the person may not see it, the Unit goes and the saved message stays.
2. Not known if it was saved: the save was sent, and the connection was lost, the answer could not be read or the server answered with a 5xx. The screen never says "not saved". It says that it is not known, and to reload the page and check before trying again. Where the save takes a key against a repeat, it says instead to press the same button again, or to press Cancel and check the page. A refusal (4xx), a save that was never sent and a failed step before the save are not this case: they keep the text that is true for them, but not after an earlier press with no clear answer in the same dialog or form. What they show then: where the save takes a key, DL-397 says it, and DL-413 for Receive payment. Where it takes no key, the sentence that it is not known stays, and the server's reason comes after it when a 409 or 422 gives one (task T49).
   - Built: the sentence, in the save dialogs and forms of the nine Ledger pages (Supplier bills, Expenses, Expense requests, Bank and cash, Fixed assets, Month end, Budget, Books check, Opening). On the first three, in the three money dialogs of Bank and cash and in Add fixed asset, it is the one with the same button.
   - Built on Supplier bills, Expenses and Expense requests (tasks T22c, T22d and T22h), in the three money dialogs of Bank and cash (task T26) and in Add fixed asset (task T26b): Save stays on, and pressing it again in the same dialog sends the same key, so the save counts once. Save goes off when the answer to a press says that an earlier try was saved, or when a later press gets a refusal that does not say if it was (DL-397). Cancel reads the list, the open request, the Bank and cash page or the Fixed assets page again. The old rows, the old request, the old balances or the old register do not show while it is read. A read of the page that fails never takes away an open dialog or its message. A money dialog keeps the balances and the exchange rate it was opened with. The three buttons that open the money dialogs are off whenever Bank and cash is being read (after Cancel, after a save, after a change of month and on coming back to the page), so a dialog never opens with balances that are being read again. When Bank and cash is read again after Cancel, what was ticked or typed there and not saved is cleared. Add fixed asset keeps the register and the form it was opened with, and Add is off whenever either of them is being read. When only the form cannot be read, the page says that some of it could not be loaded, with Try again. When the item is stored and the years typed for it could not be set, the dialog stays open with the sentence of the same button: the next press adds no second item and sets the years. "Sold or thrown away" on the same page takes no key and keeps the sentence to reload the page and check. It too keeps the item and the form it was opened with, and never opens again by itself. Since task T49 its Cancel reads the page again too, and so does Cancel in the dialog that refuses a waiting cash count on Bank and cash, which also reads the waiting counts. Since task T36 Cancel in Close month and Close year reads Month end again, with the focus kept on the page. Since task T51 Cancel in Budget's Send back reads the page again after no clear answer. Cancel in the dialogs of Opening and Books check reads nothing yet.
   - Built on Supplier bills (task T48): a bill to pay later that waits for the Owner (DL-373) shows at the top of Still to pay, with no Pay and no Decide. Under Overdue and Paid one line above the list says how many wait. The number cards and the count of the list never hold it, because it is not in the books. The list of waiting bills is read again after a save and after Cancel with no clear answer; in both cases the old waiting rows do not show and "Add supplier bill" is off while it is read. When it cannot be read, the page says so, with Try again, and "Add supplier bill" stays off until it is read. On coming back to the page the list is read again too, but the old waiting rows stay and "Add supplier bill" stays on until the new answer comes. A big expense paid at once and a refused one show on Expenses only, and the Owner decides there.
   - Built on Short stays, for the steps of a stay (task T09e). In the Today panel the button of the Check in or Check out dialog is off after it, and Cancel reads the Calendar and the panel again; the old numbers and guests do not show meanwhile. The page of one booking has no dialog: it reads the booking again by itself, the old booking stays in view with what was typed, and no step can be sent until a read works. On that page every message of a step that did not go through, a refusal too, is brought into view and gets the focus. Not built on Short stays for a new booking, a guest note, a complaint, a refund, who cleans and a calendar link: they still say "This was not saved".
   - Built on the Joint Inspection form (task T123, DL-420, DL-424, DL-426, DL-428): a change that does not go through stays on the form and is listed, beside the value saved now once the form was read again, until the person saves it or leaves it out. A signature, a photo removal or Finish that got no clear answer or was refused is named above the list, with a button "Close", and so is a photo with no clear answer; none of these is sent again by the app. A photo that the server does not take (its size, its kind, a sixth photo of a line, the photos folder) is named above the list. A photo refused for another reason stays in the list. When the inspection is finished meanwhile, the list holds only what is not in it. After a save with no clear answer the page says that someone changed the inspection only when it holds more than that save. When only the read after a photo removal fails, the page says that the photo is removed. When Finish or a signature is refused because a signature is missing, the form is read again. A photo that is gone after Remove is named as not in the inspection any more. After a step with no clear answer, a later refusal that does not settle it keeps the sentence that it is not known (DL-430, DL-436), also for a signature. A key count that is not a whole number from 0 to 99 stays in its box with a message and is not sent. When Other keys cannot be 0 because What other keys has a text, the page says to clear the text first. When that text is refused because Other is 0, the page says to write first how many other keys there are, if there are any. After Finish both lines say that the inspection is finished.
   - Built on Start and Replace of a Joint Inspection (task T123, DL-432, DL-434): while a Start is on its way the page says so, and its buttons and the reason box are off. The answer comes into view with the focus when the person is at that place. After no clear answer the page says that it is not known if the inspection was started, and where to look, until the To do list shows its Draft. A late answer opens the new inspection only where the person pressed. An open money window, or changes on the Joint Inspection form that are not saved, ask first; text in another window on the Lease or Move-out page does not. When it does not open, that place says that it is started, with a link to it, also a form or a card that was closed and is opened again. On the Inspections page the message of the list stands above the tabs until an inspection opens there or "Start" is pressed again. While its list is read again after a Start or "Try again", the page says so, the old list stays and Start is off, with "Try again". When it cannot be read, the page says so, with "Try again". When a sign-in ends, the app forgets all of this.
   - Built in the shared `Dialog`, for every form dialog that tells it that a save is running (task T22e): while a save runs, Cancel, Escape and the phone's Back (a window under 640 px) do not close the dialog, and a Back of two or more steps at once does not leave its page, so it is still open when the answer comes. After the answer Back closes it again. DL-395 ("Not built") names the exceptions: "Add Customer" opened from another form does not tell it yet, and a Back of two or more steps can still leave the page when it goes out of the app or when the browser history is full.
   - Built on Budget (task T31): the red message of a send, an approval or a "Send back" that is not known stays above the notice when a read of the page fails, only for the Property and year it is about.
   - Built on Budget (task T51): after a send with no clear answer, after a send refused as a conflict (409) and at Cancel of "Send back" after no clear answer, the page reads itself again; the sheet and the typed amounts stay in view while it reads. A later refusal shows that it is not known first, then the server's reason. A refusal's message stays after a read of the same year, until the next press. Each red message shows only for its own Property and year. While a send runs, and after one with no clear answer, the page does not say that its amounts are only on this screen, and the Sign out question says that it is not known yet if the amounts sent were saved.
   - Built on Receive payment (task T95, DL-413): after no clear answer the form names each different payment that may be saved, after Cancel, Clear or another Customer too, until the answer is known. The confirm step names them as soon as presses with different values got no clear answer. Until then every press sends the same key, also with changed values, so only one payment is saved, and a later refusal shows the warning first, then its reason. When the server says that an earlier press was saved, the page shows that payment and names what was not saved. Cancel reads nothing again.
   - Built on Receive payment (task T103, DL-413): when the confirm step closes and the form has a message, after Cancel with a payment that may be saved or when the Invoices changed, the message comes into view and gets the focus. While a payment may be saved, Sign out asks first and names it; Cancel keeps the form, its warning and its key.
   - Built on the Receipt (task T113, DL-417): in Reprint and Reverse payment a refusal after a press with no clear answer says that it is not known, and the button goes off. Cancel reads the Receipt again; it stays, with its three buttons off, until a read works. Opened again, the dialog has the same reason and key. Until a read works the Reprints card says that it is not known if the reprint was recorded (task T118).
   - Built on the page of one Invoice (task T113, DL-419): in Adjust, Bill the missed amount and Void a refusal after a press with no clear answer says that it is not known, the button goes off, and what was typed is locked. Cancel takes the old Invoice away and reads it again; the page says that it is not known if the change was saved, also when that read fails. Adjust and Bill the missed amount, opened again, have the same values and key.
   - Built on the page of one Invoice (task T113, DL-421): the late-payment change does the same as Adjust, and keeps its values and key until a press is saved. While a press of Adjust, Bill the missed amount or the late-payment change is kept, the page says that it is not known, also after another window was opened and closed and after another change was saved. The sentence is away only while a window is open.
   - Built on the page of one Invoice (task T113, DL-423): Issue does the same as Void. What was chosen is locked while the window is open, and after Cancel the window opens empty, because a Draft is issued only once. On a void Invoice the sentence about a kept press of Adjust says that the History shows if the Adjustment was saved, and the one about Bill the missed amount says that a new Draft is in the list of Invoices if it was billed. While a late-payment change is locked in its window, the hints under Reduce and Waive do not show.
   - Built on the page of one Invoice (task T113, DL-425): Delete Draft takes no key, so after no clear answer it says to press Delete Draft again, or to press Cancel and check if the Draft is still there. A later refusal says that it is not known, and the button goes off. When the server answers 404, the app reads the Invoice first: when the Draft is there, it was not deleted; when it is not found, the list opens with no word that it was deleted; when that read fails, the window says that it is not known. After Cancel, or a conflict, that follows no clear answer the Invoice is read again, and when it is not found the page says that the Draft is not there any more, or that the person may not see it.
   - Built on the page of one Unit (task T130): Update Unit and Change status take no key, so after no clear answer the button goes off, and Cancel reads the Unit and the list again. When For rent is saved and the other changes are not, or that is not known, the window and the page say so. In New Unit the button goes off too after no clear answer to the first save: the window says to press Cancel and check the list, and names what was not sent. Cancel reads the list again, and New Unit is off until it is read. A message over the list then says if a Unit with that number is there now, with Retry when the list could not be read. When Back or Forward opens the page of a Unit while New Unit is open, the window closes, and what it said waits over the list. While its save still runs, the list says that a new Unit is being saved; after a refusal it says that the Unit was not saved, and why. When the list could not be read because of an ended sign-in or a missing right, the page says so, without Retry. Without the right only the list, its number cards, the Units not for rent and the button New Unit go. When the Unit is saved and not everything that the person chose after it, the window names the Unit and each chosen thing (another building, Not for rent, Rent and Services) as saved, not saved, not known or not sent. A refused one does not stop the next one; no clear answer does. OK opens the page of the Unit and Cancel goes back to the list, and both say the same as the window. When everything is saved, the page of the new Unit says that it was added.
   - A text may say "saved only once" only where the server takes a key against a repeat of the same save.

# 5. Tables, Filters, Search, and Sorting

## UI-018 — Standard Table Behavior

Data tables support server-side pagination, deterministic sorting, accessible
headers, total/next-page context where available, and preserved filters during
detail navigation.

Amended by DL-440 (owner, 2026-12-23 and 2026-12-28; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) a list on a phone (under 640 px) is a stack: some rows show, and the whole list opens in place (UX-69). A table that is only read is drawn as rows there too, folded only where its agreed drawing folds it, and does not scroll sideways. A screen reader hears if a stack or a folded table is open.

## UI-019 — Standard Filters

Only meaningful approved fields are filterable, including status, date/period,
Unit, Customer, Lease association, Invoice category, Payment method, and audit
actor/action where applicable.

Amended by DL-440 (owner, 2026-12-25; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) a search box and a filter have no visible label; the name stays for a screen reader (UX-66). On a phone the filters are in a sheet, except the search and the Period or the Month (UX-67, UX-68). On the Audit log "When" is in the sheet too. The sign says its name and how many are on ("Filters, 1 on").

## UI-020 — Monetary Columns

Monetary columns right-align values, include currency in header or each cell, avoid
ambiguous color-only meaning, and expose exact values to assistive technology.

## UI-021 — Export

Export appears only for supported reports/lists and authorized users. The dialog
shows filters, scope, sensitive-data warning, and audit consequence. Export does
not introduce a new report calculation.

# 6. Dashboard

## UI-022 — Dashboard Purpose

The dashboard summarizes existing authoritative records for operational attention.
It must not create a new financial status or policy.

## UI-023 — Dashboard Cards

Where supported by existing data, show:

- Unit occupancy/reservation state counts;
- ACTIVE Reservations nearing expiration;
- Leases approaching End Date;
- missing or pending monthly Utility Readings;
- broken-Meter charges pending future history;
- outstanding Invoice totals by currency/status;
- unallocated Payment totals;
- pending authorized workflow items; and
- failed or overdue scheduled jobs visible to operators.

Each card links to its filtered source list and states the as-of time.

Amended by DL-072 (owner, 2026-10-04): "Leases approaching End Date" means 60 days or less before the End Date, and "ACTIVE Reservations nearing expiration" means 14 days or less before the Expiration Date. The dashboard also shows: Rent nonpayment day-20 warnings and day-30 defaults that are due, overdue Initial Rent, financial drafts waiting for approval, Deposits waiting for a decision, and Final Settlements not yet closed. Not built yet (V1-057).

Amended by DL-079 (owner, 2026-10-20): the Home page has eight cards in two rows with counts and totals (for example occupancy, outstanding Invoices, unallocated Payments, broken-meter charges, failed jobs). The dated items (expiring Reservations, Leases near their End Date, missing Readings, day-20 and day-30 letters, overdue Initial Rent, drafts waiting for approval, Deposits waiting for a decision, open Final Settlements, "Refund due by") go in a to-do list grouped Overdue, Today, This week, Later. Each card and to-do shows its as-of time and opens its page. Not built yet (V1-057).

Amended by DL-388 (owner, 2026-12-08): the Home page has 16 cards, four per row, in the order recorded in DL-388. It replaces the eight cards of DL-079. The layout of the cards is in `docs/UI_STANDARD.md` (UX-20 to UX-28).

Amended by DL-444 (owner, 2026-12-27; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) Home has the layout of its own agreed drawing in place of the 16 cards (UX-92).

## UI-024 — Financial Dashboard Values

Dashboard totals are server-calculated, currency-separated unless an approved
conversion basis is explicit, and never silently sum USD and KHR.

Amended by DL-072 (owner, 2026-10-04): the approved basis is DL-060: totals are in USD; KHR is never added to USD.

# 7. Unit Screens

## UI-025 — Unit List

Display Unit identifier/name, current occupancy/reservation summary, active Meter
summary, current Lease summary, and operational alerts. Filters include current
state and Meter/Reading attention where supported.

## UI-026 — Unit Detail

Tabs or sections include:

- Overview
- Reservations
- Leases and Occupancy
- Meters and Readings
- Billing history
- Audit history

Historical and future non-overlapping Leases are distinct from current occupancy.

Amended by DL-078 (owner, 2026-10-20): Unit detail shows floor, Unit Type, size in m², bedrooms, bathrooms, view, kitchen, Room features, notes and the Unit inventory with its History.

Amended by DL-110 (V1-061, owner 2026-10-29): Unit detail shows the default Rent and the required Services, and a Manager or the Owner changes them with "Rent and Services". It shows "Electricity and water": each Meter (working, or broken since a day), the price in force with its start day and the next price; a kind with no Meter says the Unit is not billed for it. The Units list shows today's electricity and water prices. New Lease and Make Reservation start at the default Rent; New Lease ticks the required Services and they cannot be unticked; a Rent below the default shows that a Manager or the Owner must agree it.

## UI-027 — Unit Actions

Authorized actions may update editable Unit source data or start an approved
Reservation/Lease/Meter workflow. The UI must not offer generic deletion for a Unit
with historical references.

Amended by DL-078 (owner, 2026-10-20): New Unit and Update Unit pick from the DL-075 lists; the Unit number cannot be changed.

Amended by DL-107 (V1-060 B6, 2026-10-28): New Lease on the Unit page opens the New Lease form with that Unit chosen (with an active Reservation, the draft from that Booking); Open Lease, Open draft Lease and Open Reservation open that record.

# 8. Customer Screens

## UI-028 — Customer List

Search and display approved identifying/contact fields and concise current
relationship indicators. Do not assign permanent Customer types.

Amended by DL-078 (owner, 2026-10-20): the Customers page search may find a Customer by ID or passport number; the result list does not show the ID number (SEC-041). The top bar search never searches ID numbers.

Amended by DL-442 (owner, 2026-12-27; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) the list of a box that picks a Customer shows the ID or passport number beside the name and the phone number, only to a person who may already see it on the page of the Customer (UX-83). The list on the Customers page and the top bar search do not change.

## UI-029 — Customer Detail

Show identity/contact source data and role-based relationships:

- Reservations;
- Leases as Primary Tenant or Signer;
- Occupancy;
- Invoices;
- Payments and active Allocations;
- Customer Credit;
- Refunds; and
- audit history.

Amended by DL-078 (owner, 2026-10-20): Customer detail shows legal name, date of birth, gender, nationality, ID number / Passport number, phone, email, address and memo.

## UI-030 — Customer Financial Summary

Display currency-separated outstanding Invoice and separate Late-payment Charge
obligations, unallocated Payment, and available Customer Credit values with links to
underlying events. Deposit liability is shown separately and never merged into Credit.

## UI-104 — Customer Account Ledger

Provide a dedicated read-only chronological Customer Account Ledger view sourced from
API-093. It shows authoritative obligation composition, Invoices, separate Late-payment
Charges, Payments and applications, Customer Credit events, Refunds, separately
identifiable Deposit liabilities, current amount owed, available Customer Credit,
timestamps, and stable source links.

The UI must not present this view as a General Ledger, journal-entry workspace,
Accounts Payable system, or editable financial source of truth.

Amended by V1-056 sub-slice 8a-2: the history labels the event `DEPOSIT_APPLIED` "Deposit
applied". The Deposit history screen lists each Final Settlement Deposit application with
its amount, target and governing Final Settlement.

Amended by V1-056 sub-slice 10c-2a-1: the history labels the event
`DEPOSIT_APPLICATION_REVERSED` "Deposit application reversed"; the Deposit history screen lists
each reversal with its amount and governing Final Settlement.

# 9. Reservation Workflow

## UI-031 — Reservation List

List `ACTIVE`, `CANCELLED`, and `COMPLETED` Reservations only; do not display or
create `EXPIRED` or `MOVED_IN` Reservation statuses. Show Unit, Customer, date range,
Expiration Date, Security Deposit progress, and next permitted action.

## UI-032 — Create Reservation

The form selects one Customer and one available Unit, captures authoritative dates
and agreed monthly Rent inputs, and shows the minimum partial Security Deposit
requirement. Creation must not invent a Reservation Deposit type.

The form sends no receipt time; the server records the database's own time as the holding
deposit's receipt and acceptance time (owner answer (a) to Q-2026-10-20-147, V1-056
sub-slice 10i-4b).

Amended by DL-109 (V1-060 B7 second review, 2026-10-28): after a lost answer every box that makes up the Payment or the Reservation stays fixed until the server answers, and Try again sends the very same requests. A refusal after a lost Reservation answer looks the Reservation up by its own id and opens it when it is there. When the money is saved but the Reservation is not, the dialog says so with the Receipt number and says not to receive the money again; while the money may be saved, Close asks once more. Less than the suggested Security Deposit waits until the person's rights are read, and a Unit that is not vacant is never kept from the address.

Amended by DL-109 (V1-060 B7 third review, 2026-10-28): in Make Reservation and Receive Security Deposit, a Try again after a lost answer that never leaves the browser stays not known. While the money may be saved, Escape only asks, and only the "Close anyway" button closes the dialog. Closing Make Reservation reads the Reservations list again, and closing Receive Security Deposit reads the Lease again. When the money is saved but the Reservation is refused as changed, the words do not ask to change the Unit or the Customer, which stay fixed. A whole day pasted as eight digits over a date box gets its slashes.

## UI-033 — Reservation Detail

Show current status, Property-local expiration, source dates, Security Deposit
receipts, extension Notice history, resulting Lease when any, and cancellation or
move-in event history.

## UI-034 — Extend Reservation

The action is available only when the server reports eligibility. The dialog shows
remaining days, maximum 14-day extension, resulting Expiration Date, one-extension
limit, and Notice to be recorded.

The screen sends no approval time; the server records the database's own time and the
Notice shows it (BR-RES-010, owner answer (a) to Q-2026-10-14-112 point 1, V1-056
sub-slice 10i-3).

Amended by DL-080 (owner, 2026-10-20): Extend Reservation needs a Manager.

## UI-035 — Cancel Reservation

Cancellation requires an approved reason and confirmation. Property-caused
cancellation clearly shows the required Security Deposit Refund consequence when
applicable. Customer-caused cancellation or expiration shows the received Security
Deposit as non-refundable and previews the required explicit linked disposition
event, amount, governing Reservation/cause, authorization, and audit facts before
confirmation. Expiration displays reason `RESERVATION_EXPIRED` rather than a new
status; no path offers a free-form forfeiture.

# 10. Lease Workflow

## UI-036 — Lease List

Support status, Unit, Customer, date, current/future/historical period, and
approaching-End-Date filters. A future signed non-overlapping renewal is visually
distinct from the current Lease.

Amended by DL-080 (owner, 2026-10-20): a Lease has no number; it is named by its Unit, for example "Lease · U204".

## UI-037 — Lease Draft

Capture Unit, Primary Tenant, contractual dates, Rent terms, approved fixed Service
terms, pet terms, Deposit terms, and Signers/Occupants without treating common
rental behavior as policy defaults.

## UI-038 — Signers

Allow multiple Lease Signers with Primary Tenant identification and joint-
responsibility disclosure. Signer rows are editable only while the Lease is DRAFTED
and become immutable after signing.

## UI-039 — Occupants

Manage Occupants separately from Signers. Clearly label that occupancy does not
itself establish signer responsibility.

Amended by DL-111 (V1-061, owner 2026-10-29): each person living there has Move out on the Lease page, except the Primary Tenant (who leaves with the Lease). The dialog asks for the day and a reason; for a Joint Signer it lists every other Signer, each to tick that they agree, and says the person stays a Signer of the Lease. The only Signer still living there sees why they cannot move out yet, with no Move out.

## UI-040 — Sign Lease

Show a pre-signing summary and server validation of non-overlapping contractual
period, required parties/terms, and source values. Signing is an explicit auditable
action, not a generic status edit.

The screen sends no signing time with a Signer signature (UI-038) or the Lease
signing; it shows the times the server records, which are the database's own time,
in the Signer rows and the Lease timeline (BR-AUDIT-003, Q-2026-10-14-110).

Amended by DL-080 (owner, 2026-10-20): Sign Lease needs a Manager.

Amended by DL-108 (V1-060 B7, 2026-10-28): Sign Lease sends the ticked Signers, the reason and the money received as one request at the Lease version it showed; the server saves the Payment, the signatures, the signing, the Initial Rent Invoice and the Security Deposit together, or nothing, and the dialog says so. After no answer, Try again sends the very same request with the same key, and nothing can be changed until an answer comes; after a refusal nothing was saved, so the values may change, and changed values are a new request.

Amended by DL-109 (V1-060 B7 second review, 2026-10-28): a draft whose Reservation ended, or whose Unit another Reservation holds, is refused before any money, and the dialog says to ask the Owner or a Manager; dates that another signed Lease covers are refused by name. Closing Sign Lease reads the Lease again. The Lease page says when a draft's Security Deposit is being read or could not be read, never none.

## UI-041 — Renewal

Create a successor Lease linked to the current Lease, allowing preparation and
signing before current End Date only when periods do not overlap. Do not label it
automatic month-to-month renewal.

## UI-042 — Lease Timeline

Show drafting, signing, move-in, Lease-violation warnings, Rent-nonpayment case/events,
Termination Notices, occupancy changes, renewal, termination, move-out, and Settlement
events in chronological order with links to their distinct source records. The UI must
not merge Lease-violation warnings with Rent-nonpayment milestones.

Unpaid Initial obligation (V1-055 slice 9c): a signed Lease the viewer may terminate offers the form
"Terminate for an unpaid Initial obligation" with the governing reference BR-LEASE-005, the signed clause, approved
grounds, authorization and evidence references, and either an applicable notice or the reason none applies. A
TERMINATED Lease offers the explicit follow-up forms "Customer never moved in" (VOID or credit the Initial Rent
Invoice, release the Unit to VACANT or CLEANING with a reason; since V1-056 slice 6 the Security Deposit stays held until
a forfeiture draft is confirmed by a `financial.approve` holder) and "Customer moved in" (credit the Rent after the
termination date). Each follow-up asks for confirmation, is recorded once, and a retry of an
unchanged form reuses its identities. The Rent nonpayment workflow also lists unpaid Initial Rent alerts read only. The permanent Lease timeline names each follow-up and links it to its termination event.

Lease Utility records (V1-055 slice 9d): the Utility workspace offers, for one Lease, the Utility baseline (one validated
Reading per Meter dated on the baseline date), the final Utility inputs for a departure (a Reading, an approved estimate
or an explicit unresolved reason per Meter), the final Utility Invoice and the catch-up Invoice, each with an optional
authorized Due Date that needs its reason. A list of unbilled Utility periods shows why a period is unbilled and lets
staff select an eligible period for the explicit catch-up. Commands ask for confirmation, create no Reading, and a retry of
an unchanged form is replayed. Refusals show a plain-language text for the server's stable reason code.

Billing run diagnostics and Adjustment refusals (V1-055 slice 9d): an inspected billing run shows its item counts by outcome, each
attempt, and a table of every item with the reason in plain language (already invoiced, no longer eligible, not moved in,
Property-borne consumption, failed). A refused debit Adjustment on a fully paid line says so and points to a one-time
charge; a refused Adjustment amount states both balance rules.

# 11. Move-in Workflow

## UI-043 — Move-in Checklist

Show server-evaluated prerequisites, including signed Lease, Reservation/Unit
consistency, required Security and conditional Pet Deposit state, Signers,
Occupants, and move-in evidence/readings where required.

## UI-044 — Conditional Pet Deposit Display

Pet Deposit appears required only when both pet approval and applicable signed
Lease terms require it. Possible future pet ownership must not create a Deposit
requirement.

## UI-045 — Complete Move-in

One explicit confirmation coordinates actual move-in/Occupancy, Reservation
`COMPLETED`, Unit `OCCUPIED`, and Security Deposit continuity. Partial failure must
not be shown as success.

# 12. Billing Workspace

## UI-046 — Billing Navigation

Billing contains Invoices, scheduled generation runs, Rates/Services where
permitted, and Adjustments. Utility source entry remains in Utilities but links to
resulting Invoices.

## UI-047 — Invoice List

Display Invoice number/ID, exactly one Customer, optional zero-or-one Lease,
category, issue date, due date, currency, original/adjusted amount, outstanding
balance, and status. Lease-less Invoices are valid where their approved obligation
requires no Lease.

## UI-048 — Invoice Detail

Separate:

- immutable issued header and lines;
- explicit Customer and optional Lease context;
- source records/calculation evidence;
- active and reversed Allocations/Credits/Deposit applications;
- Adjustments;
- derived balance/status; and
- audit timeline.

Amended by DL-080 (owner, 2026-10-20): the printed Invoice is A4: Khmer above English, dates dd/mm/yyyy, 24-hour times, riel as ៛ after the number, Invoice spelled វិក្កយបត្រ everywhere, no address or phone in the header, the full-colour logo, the ABA KHQR code, and on a reprint the mark "REPRINT · ច្បាប់ចម្លង" with the reprint date. No VAT. "Move-out" is a screen label only; the records keep the DL-020 categories.

Amended by DL-270 (owner, 23 Nov 2026): the ABA KHQR code on the printed Invoice is the business's own QR uploaded in Settings (the picture that came with the app while none is uploaded), with the template words "Pay via QR Code on invoice. Enter $X and write INV… in the payment note." The PDF the Tenant bot sends shows the same QR and words, with no end date.

Amended by DL-295 (owner, 30 Nov 2026): the printed Invoice and the Tenant bot's Invoice PDF use only the Invoice QR saved in Settings, with the same box and words. With no QR saved, both have no QR and say "Please pay at the office." / "សូមបង់ប្រាក់នៅការិយាល័យ។". No picture comes with the app any more and no PayWay QR is made for an Invoice. While the QR loads, or when it cannot be read, the sheet shows no picture and Print Invoice waits; a failed read shows "QR code could not load. Reload before printing." with a Reload button.

Amended by DL-303 (owner, 29 Nov and 2 Dec 2026; U9 step 2): the Invoice page beside the status card is the server's Invoice page (DL-302), the same page the Tenant bot sends as a PDF, shown in a frame where no script runs and scaled to its column. While it loads, a note says "Loading the Invoice…"; when it cannot load, an alert says "The Invoice could not load." with Reload. Print Invoice opens the PDF of the same page in a new tab, to print from there (it no longer waits for the QR code). The app has no Invoice page of its own any more.

Amended by DL-444 (owner, 2026-12-27; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) an opened Invoice on a phone (under 640 px) shows the button "View Invoice" in place of the frame (UX-96).

## UI-049 — Draft Invoice

Draft entry exposes only fields/categories authorized by API/product requirements.
Rent requires the applicable signed Lease. Optional Lease association does not
expose an arbitrary charge mechanism.

## UI-050 — Issue Invoice

Issue confirmation shows Customer, optional Lease, lines, currency, amount, period,
due date, and duplicate/source validation. Server-calculated fields are read-only.

## UI-051 — Adjust Invoice

The action selects debit or Credit Adjustment, exact amount/currency, reason, and
supporting source context. It previews resulting balance/status but records a new
Adjustment rather than editing the issued Invoice.

The debit option is unavailable for a fully paid line and explains that the amount must
be billed as a one-time charge. A credit preview shows any amount that will become
Customer Credit.

## UI-052 — Void Invoice

Exceptional voiding requires capability, reason, consequence preview, and explicit
confirmation. If active applications block voiding, link to required reversal
workflows. The original remains visible as `VOID`.

## UI-105 — Late-payment Review, Decision, and Charge

Provide an authorized workspace corresponding to API-091. For an eligible overdue
Invoice, show:

- source Invoice and Customer;
- Due Date;
- remaining overdue balance at assessment;
- normal/default rate of exactly 10%;
- calculated default Charge amount;
- prior-decision/blocking state; and
- final management action.

The final action offers only `CONFIRMED_DEFAULT`, `REDUCED`, or `WAIVED`. REDUCED
captures the exact approved USD amount below the calculated default amount. The UI must
not force an approved reduced amount into whole-basis-point percentage precision or
invent an additional rounding rule.

After confirmation, display the immutable final decision and, when positive, the
resulting separate immediately payable Late-payment Charge. The UI must clearly state
that the Charge is not an Invoice, Invoice line, Invoice category, Miscellaneous
Charge, or increase to the source Invoice balance/status.

Authorized Charge corrections/reversals use explicit DB-INV-009/API-091 actions,
reason, consequence preview, confirmation, and append-only history. They never reopen
or replace the final decision.

Amended by DL-076 (owner, 2026-10-20): the screen shows the charges the app added and lets the Owner or a Manager reduce or waive one after a Customer complaint, with one of three fixed reasons and a required "What happened" text. Next month's Invoice shows "Unpaid late-payment charge" with its amount outside the Invoice total, and the Receipt has a "Paid for" table.

# 13. Rent and Fixed Service UI

## UI-053 — Scheduled Rent Runs

Show Property-local logical billing period, eligible Leases, generated/skipped/
failed results, duplicate prevention outcome, timestamps, and links to Invoices.
Retries use the same logical run identity.

## UI-054 — Rent Calculation Detail

Show monthly Rent source, represented period, proration inputs/formula when
applicable, exact rounding result, fixed Service lines, and applicable Lease.

## UI-055 — Service Configuration

Authorized users may maintain configured Service identities and effective-dated rates
permitted by the API. A Service becomes billable only when an applicable
Owner-approved Service approval period and applicable Lease Service term exist.

The initial production UI treats Trash Collection as the currently approved billable
Service. Internet and Monthly Cleaning must not be presented as currently provided or
billable because they have no approved active period. Historical selections are
read-only. No generic one-time Service option is added.

# 14. Utilities UI

## UI-056 — Meter List and Detail

Show Unit, Utility Type, serial/identity, installation/replacement dates, current
assignment, and complete Reading history.

## UI-057 — Install or Replace Meter

Capture source identity/dates and required boundary Reading evidence. Preview which
Meter becomes current; preserve the replaced Meter history.

## UI-058 — Reading Entry

Support efficient authorized monthly entry with Unit/Meter context, previous
Reading, period, current value, validation, and clear per-row success/error. Bulk
entry, if implemented, must preserve item-level results and must not bypass rules.

## UI-059 — Reading Correction

A correction action displays original value and affected calculations, requires
reason/authorization, and records history. It must not silently rewrite an issued
Utility Invoice.

## UI-060 — Utility Rate History

Show effective-dated Rate history. New Rate entry is an auditable source-data action;
it captures and displays advance-notice timestamp/evidence and rejects an Effective
Date not later than the Property-local notice date. Issued Invoices retain their
selected generation-date Rate.

## UI-061 — Utility Calculation Detail

Show Meter/Readings, consumption period, consumption, Invoice generation date,
selected Rate/effective-date evidence, and line amount.

## UI-062 — Broken-meter Handling

Display the authoritative basis used by the server:

- when three or more complete historical actual periods exist for the same Unit and
  Utility Type, use and show the three most recent complete prior periods;
- when exactly one or two complete historical actual periods exist, use and show all
  available one or two periods as the weighted historical basis; or
- when zero complete historical actual periods exist, show
  `PENDING_FUTURE_ACTUAL_BASIS` until one complete future actual period for the same
  Unit and Utility Type exists.

Show total basis consumption, represented basis days, weighted daily average, affected
unmeasured days, calculation result, and whether the charge remains pending. Do not
offer another/comparable Unit, arbitrary-estimate input, omission of available
one/two-period history, or averaging of separately rounded period averages.

# 15. Payments and Allocations UI

## UI-063 — Confirm Payment

Capture Customer, amount/currency, method, received timestamp, payer/reference, and
required evidence. Payment confirmation does not auto-select Invoices or create
Credit.

Replaced by DL-077 (owner, 2026-10-20): "Payment confirmation does not auto-select Invoices" is replaced: when the amount is entered, the app ticks Invoices oldest Due Date first, each late-payment charge right after its own Invoice. Staff change the ticks only when the Customer names an Invoice, and changing the ticks sets the amount to the ticked total. A third-party payer's money gets no automatic ticks. Pressing Receive payment saves the Payment and its Allocations in one step. Money waits only when it is more than everything owed or nothing is owed, and is not called Credit before the Customer chooses. No upload button until the later file storage step.

## UI-064 — Exchange-rate Panel

For required USD/KHR conversion, show:

- ABA-equivalent Sell reference source/value/timestamp;
- automatic-source success or authorized manual fallback reason;
- fixed `0.5%` markup (DL-228: no mark-up since 13 Nov 2026; shown as "None", and "0.5%" only on older records);
- upward-rounded whole-KHR System Exchange Rate;
- USD amount;
- unrounded calculation where safe; and
- final upward-rounded KHR payable.

Markup and rounding fields are calculated and not editable.

## UI-065 — Payment Detail

Show `RECEIVED` or `REVERSED`, source receipt facts, currency/FX evidence, active and
reversed Allocations, authorized Credit/Refund dispositions, available unallocated
amount, and audit timeline.

## UI-066 — Manual Allocation Workspace

Authorized staff choose a RECEIVED Payment and eligible obligation targets: an
Invoice or separate Late-payment Charge. The UI shows Payment availability and each
target's outstanding balance, prevents obvious over-allocation, and submits explicit
Allocation commands. Server transaction rules remain authoritative.

For a normal undesignated Customer Payment, show the server's FIFO proposal across
applicable Invoices by oldest Due Date with stable tie ordering; staff must still
confirm/post it. Show Customer-designated eligible Invoice or Late-payment Charge
intent when present. A third-party payer remains distinct from the financially
responsible Customer and its Payment remains limited to the recorded designation
rather than spread across unrelated obligations.

A Late-payment Charge target is displayed as a separate obligation and Allocation to
it must never appear to reduce the source Invoice.

Amended by DL-077 (owner, 2026-10-20): the allocation workspace is used for money that waits and after a reversal; ordinary payments are allocated on the Receive payment screen in the same step (UI-063).

## UI-067 — Allocation Reversal

Show original Allocation, resulting Payment/target-obligation effects, reason, and
explicit confirmation. Record a reversal event; do not delete the Allocation.

## UI-106 — Receipt and Reprint

Payment detail links to the one immutable numbered Receipt created for the confirmed
Payment. The Receipt screen displays its stable Receipt identity/number, Payment,
Customer, issuance facts, and current joined Payment/application context without
turning displayed derived amounts into Receipt-owned financial values.

Authorized reprint uses the same Receipt UUID and Receipt Number and requires the
API-092 reprint action. Show actor, timestamp, required reason, and optional delivery
reference in reprint history. Reprinting must never appear to create another Payment,
another Receipt identity, or another money-received event. A reversed Payment retains
its original Receipt as historical evidence.

Amended by DL-080 (owner, 2026-10-20): the printed Receipt is A5, with the same language, date, time, riel, header and logo rules as the printed Invoice (UI-048) and the reprint mark "REPRINT · ច្បាប់ចម្លង" with the reprint date.

Built (task T106): when the Receipt prints without a name or a Unit, and when it does not print, is in UI-014 and UI-016.

Amended by DL-444 (owner, 2026-12-27; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) an opened Receipt on a phone (under 640 px) shows the button "View Receipt" in place of the paper (UX-96).

## UI-068 — Overpayment Choices

Unallocated excess remains labeled as part of the Payment. Offer Customer Credit or
Refund disposition only through separately authorized actions. Do not label excess
as Credit before recognition.

# 16. Customer Credit and Refund UI

## UI-069 — Credit Ledger

Show each recognition/source, application, reversal, available balance, currency,
and linked Customer/financial events. Credit is separate from Deposit and Payment.
Customer Credit is shown in USD accounting value; KHR-originated source amount and
receipt exchange rate remain visible as historical evidence, not a KHR Credit
balance.

## UI-070 — Apply Credit

Authorized action selects an eligible Invoice or separate Late-payment Charge target
and exact amount, validates availability and context, shows the resulting target
balance/status or Charge balance, and records a Customer Credit application. It is not
implemented as Payment Allocation.

A Late-payment Charge application reduces only that separate Charge and must never be
displayed as reducing the source Invoice.

## UI-071 — Refund Workspace

Create a Refund only from an API-reported eligible source: Property-caused
Reservation Security Deposit Refund, eligible unallocated Payment value, eligible
Customer Credit, a Deposit Refund required by Final Settlement, or the qualifying
active-Lease Pet Deposit Refund path under UI-107.

Show authoritative source, maximum refundable amount, currency and applicable
exchange facts, reason, authorization, and consequence. Do not invent a delivery
method or pending/failed business status absent from the authoritative API/model.

Show only USD as the payout and accounting currency for every Refund (DL-060).
For eligible KHR-origin Payment excess or Credit, show the available recorded USD
value and original KHR/FX source evidence for audit. Do not offer a KHR Refund,
convert a KHR remainder, or request a Refund-date rate.

## UI-072 — Refund History

Display the authoritative completed Refund event, its source, amount/currency,
exchange facts where applicable, processing facts, authorization, and linked
corrections. Do not invent requested/pending/failed Refund business statuses.

For an erroneous completed Refund, the correction action records only verified
returned value in exact USD cents with return timestamp/method reference, reason,
and authorization; it does not imply a collection right or erase the payout. The UI
must not imply a Refund right absent from upstream rules. Partial returns of USD
Refunds require no KHR rounding; historical source and conversion facts remain intact.

## UI-107 — Active-Lease Pet Deposit Refund

For a SIGNED Lease with an approved pet, provide the authorized API-094 workflow:

1. record that the approved pet permanently left;
2. display the Pet Deposit and relevant pet-related obligations;
3. perform the qualifying refund review after those obligations are resolved; and
4. when the server reports a refundable balance, continue to the explicit Refund
   action using that Pet Deposit and review.

The pet-departure event does not terminate the Lease or itself authorize a Refund.
The qualifying review shows permanent-departure evidence, reviewed obligations,
resolved finding/reference, remaining refundable Pet Deposit, reason, actor, and
authorization.

This workflow must not create or require Final Settlement, apply the Pet Deposit to an
Invoice, refund Security Deposit during the SIGNED Lease, or imply that the Refund
limits any remaining Customer liability.

# 17. Reversal UI

## UI-073 — Payment Reversal

Present original Payment and complete active downstream impact. Require resolution
or coordinated reversal of affected Allocations/Credit events, Deposit Receipts,
Deposit Applications/Dispositions, and required verified Refund returns as specified.
Provide the authorized Deposit Receipt reversal action and require reason,
authorization, and explicit irreversible-action confirmation.

Amended by DL-245 (owner, 2026-11-17): the Receipt page has "Reverse payment" for a person who
holds `payments.reverse`, `payments.allocations.reverse` and `credits.reverse` (Managers and the
Owner). Its window lists each Invoice that is owed again and any Customer Credit taken back, with
the amounts, and asks for a reason ("Wrong payment method", "Wrong Customer", "Wrong amount",
"Money did not arrive" or "Other" with what happened). One server command reverses the
Allocations, the unused Customer Credit and the Payment together, or nothing. A Payment that also
paid a deposit, whose Credit was used, or that was refunded is refused with "Undo those first";
those are undone on their own screens. The Customer page marks a reversed Receipt "Reversed".

## UI-074 — Reversal Result

After success, display linked reversal event, Payment `REVERSED`, recomputed Invoice
balances/statuses, Deposit/Credit balances, and preserved original history.

# 18. Warning, Termination, and Move-out UI

## UI-075 — Lease Violation Warning Letters

Show DB-LEASE-005/API-067 Lease-violation warnings by Lease with warning sequence,
violation date, warning date, violation description, governing Lease provision,
communication evidence, and actor. Creating a Lease-violation warning does not create
a Rent-nonpayment milestone, fee, or automatic termination.

## UI-108 — Rent Nonpayment Cases and Events

Provide a separate workspace for API-095 Rent-nonpayment cases and events. Opening a
case requires selection of the applicable issued, non-VOID Rent Invoice line for the
same Lease and financially responsible Customer. Show the Rent line, source Invoice,
Due Date snapshot, current remaining Rent balance, and case history. Do not derive the
case from a mixed Invoice's total balance.

Only the authoritative event actions are available:

- `TWENTY_DAY_WARNING`;
- `THIRTY_DAY_SERIOUS_DEFAULT`;
- `CURE`; and
- `AUTHORIZED_FOLLOW_UP`.

The UI shows server-evaluated milestone eligibility and remaining Rent. The 20-day
warning requires its Notice/document reference; the 30-day Serious Nonpayment Default
requires the approved milestone and positive remaining Rent. Cure and authorized
follow-up preserve prior history.

No event control may imply automatic Lease termination, Occupancy closure, Move-out,
Unit status change, Final Settlement, fee, or separate penalty. Any termination
continues through the explicit Lease termination workflow.

Show day one, the current day number and the day 20 and day 30 dates. A case already
past day 20 or day 30 shows a prominent staff alert. The Invoice Due Date is shown
separately and labelled as the late-payment boundary.

## UI-076 — Termination Workflow

Guide authorized staff through approved grounds, Notice/evidence, effective date,
and business-action confirmation. Avoid generic status PATCH or unsupported penalty,
forfeiture, Rent, or Refund promises.

For voluntary early termination, show full Rent for the move-out calendar month,
applicable Utility/fixed Service/other approved obligations, Security Deposit
non-refundability as an explicit disposition, separately settled Pet Deposit, no
standard early-termination fee, and no later-month Rent after termination. For
violation termination, show and validate at least three documented warning letters
and the signed-Lease authority.

For an unpaid Initial Rent Invoice, show the signed-Lease clause reference and the path
that applies: never moved in (Invoice VOID or credit Adjustment of the unpaid remainder
with reason, Unit returned to VACANT; the Security Deposit stays held until a forfeiture
draft is confirmed by a `financial.approve` holder, V1-056 slice 6) or moved in (Invoice kept, prorated credit Adjustment for the
days after termination, move-out). Every step requires explicit authorized confirmation.

Neither termination form sends a termination time; the server records the database's
own time, and a retry of the same form replays the first result (BR-AUDIT-003, owner
answer (a) to Q-2026-10-14-112 point 1, V1-056 sub-slice 10i-1).

Amended by DL-080 (owner, 2026-10-20): Terminate Lease needs a Manager.

## UI-077 — Continued Occupancy

When occupancy continues after contractual End Date, show the mismatch and require
an authorized Property Management action under the signed Lease. Do not label it
automatic month-to-month tenancy.

## UI-078 — Move-out Checklist

Capture actual Move-out Date, Occupancy closure, final Meter Readings, inspection
findings, approved final charge sources, keys/evidence where upstream requirements
support them, and unresolved items. Completing Move-out does not imply Settlement
closure.

Show the final Utility Invoice created from the final Readings and its proposed Due Date.
A Damage charge is entered per finding with amount, reason and evidence reference by an
authorized user.

Amended by DL-105 (V1-060 B6, 2026-10-28): when the final Utility Invoice is refused because no electricity or water rate is in effect today, the dialog says so and points to Settings, Rates and services; any other refusal says the step was not saved, never that the hand-back was not saved.

# 19. Final Settlement UI

## UI-079 — Settlement Queue

List terminated Leases requiring their exactly one Final Settlement and Settlements
in preparation/closure states supported by the API.

## UI-080 — Settlement Detail

Display:

- terminated Lease and responsible Customers/Signers;
- outstanding approved obligations and Adjustments;
- active Allocations and Customer Credit applications;
- Security Deposit and Pet Deposit separately;
- each proposed Deposit disposition/application/Refund;
- resulting Customer amount due or Refund result;
- immutable closing-balance-due snapshot separately from later corrected position;
  and
- complete source/audit links.

## UI-081 — Settlement Preparation

Inputs are limited to approved source evidence and explicitly authorized actions.
Calculated totals, Deposit availability, and resulting balances are server-owned and
read-only.

Present the approved order explicitly:

1. finalize valid charges;
2. apply authorized Customer Credit first;
3. apply Pet Deposit to authorized pet-related Invoice lines under
   `PET_RELATED_FIRST`;
4. permit explicitly authorized Security Deposit applications under
   `SECURITY_EXPLICIT`;
5. permit any remaining Pet Deposit to be explicitly applied to any valid remaining
   Settlement Invoice line under `PET_REMAINDER_EXPLICIT`;
6. record the remaining Customer balance; and
7. explicitly Refund remaining refundable Deposit balances.

Every Deposit target and amount requires explicit authorization. Do not reuse Payment
FIFO, an inferred Deposit-type FIFO, or oldest-Due ordering for Deposit applications.

Amended by DL-106 (V1-060 B6, 2026-10-28): when the termination keeps a Deposit and its kept record is not confirmed, the Final Settlement step offers the Owner or a Manager (`deposits.dispose`) "Record kept Security Deposit" or "Record kept Pet Deposit". The dialog names the whole held amount and the ground, asks for a reason and records a draft that the Owner or a Manager confirms in Waiting for approval; while it waits, the step says so and links to Waiting for approval for a person who may approve.

## UI-082 — Close Settlement

Require all server preconditions, authorization, reason/confirmation, and an exact
final summary. Closure creates auditable events; it never rewrites ordinary
Invoices or treats Deposits as pre-settlement Credit.

## UI-083 — Settlement Correction

Any approved correction is an explicit linked event/action and preserves the
original closed Settlement. Provide the explicit Deposit Application reversal action
when applicable and render every source/application/reversal chain. Generic editing
is prohibited.

# 20. Audit and History Views

## UI-084 — Record Timeline

Each significant record provides a chronological timeline of source changes,
business actions, actor/system identity, timestamps, reasons, prior/resulting state,
and linked records as authorized.

## UI-085 — Global Audit Search

Authorized users may filter by date, actor, action, record type/ID, Customer, Unit,
Lease, and correlation identifier. Results paginate and protect sensitive data.

Amended by DL-072 (owner, 2026-10-04): every audit search writes an audit event. By default only the Owner and the Manager may search audit.

## UI-086 — Reversal Chains

Financial history views render original event, application/allocation, reversal or
Adjustment, and resulting state as a linked chain rather than a flattened mutable
row.

## UI-087 — Audit Export

Authorized export states filters/scope, produces a tamper-evident or integrity-
verifiable artifact where specified technically, and creates its own audit event.

Amended by DL-072 (owner, 2026-10-04): the file is CSV, and its SHA-256 fingerprint is saved in its own audit event.

# 21. Reports

## UI-088 — Supported Reports

Reports may present existing authoritative data for:

- Unit occupancy/reservation/Lease state;
- Lease dates and approaching End Dates;
- Invoice register and outstanding balances;
- Payment/Allocation register and unallocated amounts;
- Customer Credit ledger;
- Deposit liability and disposition ledger;
- Utility consumption/Rate/Invoice history;
- Final Settlement register; and
- audit activity.

These reports do not authorize forecasting, new accounting classifications, fees,
or financial consolidation rules.

Amended by DL-072 (owner, 2026-10-04; answer 10 changed 2026-10-20 and 2026-10-21): all 9 reports are built. Staff get only reports 1, 2 and 7 (report 7 shows consumption without Rate or Invoice amounts), with no money totals. Overdue groups are 1 to 19, 20 to 29, and 30 days or more; a recurring monthly Rent Invoice counts from the 1st of the billed month (BR-LEASE-026), every other Invoice from the day after its Due Date (BR-INV-051). The monthly money-collected summary shows the money received in a month as: Paid to Invoices by DL-020 category, Late-payment Charges paid, money to a Deposit, money kept as Customer Credit, Refunded from the Payment, and not yet allocated; a Payment reversal is a minus line in the month of the reversal; the lines add up to the money received less reversals. No printable Customer statement. Not built yet (V1-057).

Amended by DL-079 (owner, 2026-10-20): four "Totals by Unit and month" reports come first (Total Income, Total Payment, Total Electricity, Total Water; Owner and Manager only), then the nine above in this order: Invoice register and balances, Payments and allocations, Utility consumption, Customer Credit ledger, Deposit liability and disposition, Final Settlement register, Unit occupancy, Lease dates, Audit activity. Staff keep Unit occupancy, Lease dates and Utility consumption (without amounts). The Payments report has no separate "Move-out charges" line, and its Paid to Invoices equals the Invoice register Paid total. Not built yet (V1-057).

Amended by DL-444 (owner, 2026-12-26; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) each report has its figures at the top, then its chart, then its table (UX-93).

## UI-089 — Report Parameters

Every report shows Property scope, as-of or date range, filters, currencies,
calculation basis, generated timestamp, and source links where interactive.

Amended by DL-072 (owner, 2026-10-04): totals are in USD; the Payment register also shows the KHR amount received and the exchange rate, as information only.

Amended by DL-079 (owner, 2026-10-20): every report summary has a chart; money charts are in USD only (riel at its recorded USD value), and a report without money gets a count bar chart.

Amended by DL-108 (V1-060 B7, 2026-10-28): a Totals table counts whole months, so picked days widen to their whole months and the parameter bar says "Totals count whole months."; while only some rows are shown, the table footer says "Total, all N rows"; a chart that shows only the last 31 days with events says so in its title.

Amended by DL-109 (V1-060 B7 second review, 2026-10-28): the table footer says "Total, all rows", with no number, because a report may join the server's rows into fewer lines; Pick dates pressed again keeps the days typed.

Amended by DL-444 (owner, 2026-12-26; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) not every report has a chart, and a ring stands in place of one or two bars (UX-94).

## UI-090 — Currency Separation

Unless an explicitly authorized historical conversion basis exists, reports keep
USD and KHR amounts separate rather than adding them.

Amended by DL-072 (owner, 2026-10-04): DL-060 is that basis: report totals are the recorded USD accounting values, and KHR amounts are shown only as information, never added to USD.

# 22. Configuration and Administration

## UI-091 — Business Configuration

Capability-authorized screens manage approved configured data such as accepted
Payment Methods, Utility Rates, Service Rates, Property timezone, and capability
bundles. Effective-dated history is visible and protected.

Amended by DL-074 (owner, 2026-10-20): the Owner, or a user the Owner ticks for "Settings access", may change the settings. Only the Owner gives or removes Settings access, and the Owner always has it. Every change is dated, written to the audit history, and never changes an issued Invoice, Receipt or Refund.

Amended by DL-075 (owner, 2026-10-20): the Settings screens hold the billing calendar, Reservation limits, Payment Methods, number letters and next numbers, Utility Rates (a new Rate starts on a reading day), Services, move-out cleaning rate groups and the Unit setup lists (Floors, Unit Types, Views, Kitchens, Room features), with today's values as defaults.

Amended by DL-270 (owner, 23 Nov 2026): Settings, Business, General has the card "ABA QR code on Invoices" (the whole width, under Payment Methods). It shows the uploaded QR, who uploaded it and when ("From a PDF (its first page)" for a PDF), and the buttons "Upload QR code" (or "Upload a new one") and "Remove" (asks first). The file picker takes JPG, PNG or PDF up to 10 MB; a file of another type or a larger file is refused before it is sent, and a refusal from the server says why in plain words. The note says the QR is printed on every Invoice in the app and on Telegram, has no end date, the tenant enters the amount and the Invoice number, and the staff record each payment in Receive payment.

Amended by DL-271 (owner, 25 Nov 2026): the card is named "ABA QR code for payments" and takes the full ABA sticker. It shows two pictures: "Tenant bot shows" (the sticker as uploaded, which the Tenant bot's Pay with ABA QR sends) and "Invoices print" (only the QR code, cut out by the app). The printed Invoice shows the cut-out QR code. A file with no QR code that can be read is refused: "No QR code can be read in this file. Try a clearer picture of the sticker." The note says to upload the full ABA sticker and what each place shows.

Amended by DL-299 (owner, 29 Nov 2026; plan item F1, step 2): Settings, Business, General has two QR cards. The first is named "ABA QR code on Invoices" again (DL-270); its sticker picture is captioned "Tenant bot shows, while it has no QR of its own", and its note and messages say the Tenant bot shows the sticker only while no Tenant bot QR is saved. Under it, the whole width, the card "ABA QR code for the Tenant bot" takes the QR the Tenant bot's Pay with ABA QR sends whole: the same file picker, refusals, Upload QR code (or Upload a new one) and Remove (asks first) as the Invoice QR card; it shows the picture whole (no cut-out QR) with who uploaded it and when. With none saved it says the Tenant bot sends the sticker from the card above, or asks the tenant to pay at the office when there is none. When the two QR codes say different things, the card warns: "This QR code is not the same as the one on Invoices. Tenants who use the Tenant bot will pay into a different account. Check that both are right." The upload is still saved. The card reads its warning again after the Invoice QR changes. The Khmer words are Claude's and need the owner's native check.

## UI-092 — User and Capability Administration

Authorized administrators may create/disable accounts, configure role bundles and
capabilities, revoke sessions, and inspect authorization history. Role labels do
not imply hard-coded business authority.

Amended by DL-074 (owner, 2026-10-04): the default bundles are Owner (every capability, including user accounts, role bundles and settings), Manager (no user or role administration) and Staff (daily data entry only); the bundles stay configurable. Only the Owner may reset Manager and Staff accounts (DL-058).

## UI-093 — Operational Status

Authorized operators can view deployed version, API/worker health, last scheduled
runs, migration version, and backup freshness without seeing secrets.

Amended by DL-074 (owner, 2026-10-04): the health page is for the Owner and the Manager.

## UI-109 — Local Sign-in and Enumeration Safety

The sign-in experience accepts local username and password and does not require an
external identity provider. It uses generic failure and recovery responses that do not
reveal account existence, lifecycle state, MFA enrollment, or privilege class. The UI
does not offer security questions or SMS authentication/recovery.

Amended by DL-080 (owner, 2026-10-20): after 5 wrong tries the person waits 15 minutes; the wait message is the same whether or not the account exists.

Amended by DL-081 (owner's wait rule, recorded 2026-10-23 with login sub-slice L3b; replaces the values above): after 3 wrong tries in a row the person waits 5 minutes; after 2 more wrong tries (5 in a row) 15 minutes; after that every 2 more wrong tries mean another 15-minute wait, until a correct sign-in. The wait message is the same whether or not the account exists; the sign-in screen shows it from the API's 429 answer (L6).

Amended by DL-081 (login sub-slice L6, Q-2026-10-24-187): the sign-in screens of the owner's mock-up in the CHETANA brand, in Khmer and English (a ខ្មែរ | EN switch kept on the device). A full-screen layer hides the whole app until the server says the sign-in is complete; a brand panel (logo, "Residence Management", three facts) sits beside one card, and below 900px the panel becomes a top bar. Every field has a visible label; a missing or badly shaped field shows its error under it (aria-invalid, aria-describedby) and gets focus, and nothing is sent; an answer from the server shows one notice (role alert) that gets focus. A wrong username or password gives one message ("The username or password is not right. Check both and try again."); a 429 gives "Too many tries. Wait N minutes, then try again." from the seconds of `Retry-After` (1 minute, or more rounded up). Password and code fields are cleared after every failed try. "Forgot your password?" explains that the Owner resets a Manager's or Staff member's password in person and that only the server emergency procedure resets the Owner's; it sends nothing.

Amended by DL-406 (owner, 23 Dec 2026): the language switch is hidden and the screens are in English only, until the owner turns it on again.

Amended by DL-442 (owner, 2026-12-26; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) every password box has an eye inside it in place of the button "Show" (UX-84), and the two languages are one box with two halves (UX-85). The box shows only while the language switch is on (DL-406).

## UI-110 — MFA Enrollment and Challenge

Owner and Manager are directed through protected standards-based MFA enrollment before
normal privileged use. Staff can operate without MFA unless enabled and can securely
enroll when authorized. Enrollment, verification, reset, disablement, and recovery
surfaces protect secret material and never imply authorization from a role label alone.

Amended by DL-081 (login sub-slice L6, Q-2026-10-24-187): the "Two-step sign-in" screen asks for the 6-digit code (numbers only, `one-time-code`) and can switch to a recovery code; a wrong code gives "That code is not right. Type the newest code from your phone."; a code step older than 5 minutes (10 for a new password) sends the person back to sign in. "Set up two-step sign-in" shows three numbered steps with the QR code the server makes and the key in groups of four; the key and the picture are dropped as soon as the code is confirmed. The first 10 recovery codes then show once in a numbered list with "Copy codes" and a box to tick before "Finish and open the app".

Amended by DL-081 (login sub-slice L7a, Q-2026-10-24-188): recovery codes are 12 symbols in three groups of four, such as 7KQ4-M2XD-9PRT, so a person can copy them by hand; the recovery-code box and its message show that example. The person may type a code in small or capital letters, with or without the dashes.

## UI-111 — Session Expiration and Reauthentication

The UI handles 30-minute inactivity expiry and 24-hour absolute expiry without claiming
unsaved commands succeeded, clears accessible session material, and returns the user to
sign-in. High-risk administration presents recent-reauthentication/additional-factor
requirements while preserving server-side capability checks.

Amended by DL-081 (login sub-slice L3d-2): when an administration action answers
`403 REAUTHENTICATION_REQUIRED`, the screen asks for the password and the sign-in code
(`POST /auth/reauthenticate`), keeps what the user typed, and sends the action again; the screens
come with login sub-slice L6.

Amended by DL-081 (login sub-slice L6, Q-2026-10-24-187): the session timer opens "You were signed out" with the text for 30 minutes without use, or for the 24-hour limit when that comes first, and "Sign in again"; Sign out opens the sign-in screen with "You are signed out." Before either signed-out screen the app asks the server, and a session it still holds for the same person keeps the app open (every request moves the 30 minutes on). The person's display name shows beside Sign out. A 401 on another page still shows that page's own message until the screen rebuild. While a request runs, its button reads "Please wait…" (`aria-busy` on the form), and "Back to sign in" drops the answer of a request still running; while the set-up picture is fetched the set-up screen says "Getting your QR code…" and shows no code box, and a set-up that cannot start sends the person back to sign in with the wait or the "could not reach" message. Passwords and codes are read from their boxes and never kept in the screen's state, so they never appear in the page's HTML. The account screen shows the live recovery-code set ("Your recovery codes: N still work.", with when and how they were made) and "Replace my recovery codes", which names that set, or "Generate one-time recovery codes" when there is none.

Amended by DL-399 (owner, 2026-12-17): when the session timer opens "You were signed out" while this tab holds Budget amounts that are not sent, or not known to be sent, the screen also says that they are still in this tab, and that the same person can sign in again here and open Budget to go on. It does not say that they were not sent, because a send may have ended with no clear answer.

## UI-112 — Recovery Codes and Administrative Recovery

Recovery codes are presented once in a protected flow with secure-storage and single-use
guidance. Used codes cannot be displayed or reused. Authorized Owner administration may
initiate Manager/Staff recovery with explicit consequence and audit confirmation; Staff
is never shown recovery authority for Owner/Manager, and no Manager recovery of Staff is
implied.

Amended by DL-080 (owner, 2026-10-20): after an Owner reset, the one-time password works for 24 hours and must be changed at the first sign-in; the new password follows the 15 to 128 character rule.

Amended by DL-081 (login sub-slice L4): the account form shows a new account's one-time password, and the reset its new one, once in a "One-time password" box with its end time and the button "I gave it to the person—clear it"; the reset form asks only for the reason and "also reset MFA", and its confirmation says the person gets a one-time password. After a sign-in with a one-time password the sign-in screen asks "Choose your own password" (the new password twice); a rule refusal shows the server's rule and keeps the form; if the change did not finish, sign-in returns with "The password change did not finish. Sign in with your new password. If it is not accepted, sign in with your one-time password." The designed screens come with L6.

Amended by DL-081 (login sub-slice L6, Q-2026-10-24-187): the one-time password screen is "Choose a new password" with a live list (at least 15 characters with the count, no more than 128, not a common password checked when saving, both boxes match), characters counted as Unicode code points after NFC like the server; the server's rule refusal shows "This password is too common or too easy to guess. Choose another." under the field. After a sign-in with a recovery code the app shows "Recovery code used. If your phone is lost, ask the Owner to reset your two-step sign-in. Make new recovery codes after you sign in with your phone again." (the server does not give the number left at sign-in, and a recovery-code session cannot make new codes).

## UI-113 — No First-Owner Web Bootstrap

The web application exposes no “Create First Owner” route. Before bootstrap it may show
only a non-secret deployment-readiness message; initial Owner creation occurs through
the protected production-server command-line procedure.

# 23. Forms and Validation

## UI-094 — Field Requirements

Labels identify required fields, units, currency, timezone/date interpretation,
and valid formats before submission. Error summaries link to invalid fields.

Amended by DL-308 (owner, plan item D2, 2026-12-03; the rule is the owner's answer in DL-304 Q7):

- Every form: when a refused Save leaves a field marked wrong, the cursor goes to the first wrong field, which is scrolled into view, unless the form has already put the cursor on a field of its own choice (built 29 Nov 2026 for every form in the app, `useFocusAfterRefusedForm` in `frontend/src/shell/focusRefused.ts`).
- A long form (more than about 8 fields, or with sections) also shows an error summary at its top. Each line of the summary names a wrong field and links to it (built by plan item U8).
- A short form has no summary.

Amended by DL-317 (owner, plan item U8, 2026-12-03): the summary is built for every form in the app (`ErrorSummaries` in `frontend/src/shell/errorSummary.tsx`). A form is long when it has more than 8 fields (a group of option buttons or check boxes counts as one field; buttons are not fields) or 2 or more section headings. After a refused Save the summary says how many boxes to check ("Check these 4 boxes"), and each of its lines gives a wrong box's label and red message and moves the cursor to that box. It comes only at a Save. From then on it lists the boxes that are marked now: a line goes as soon as the mark of its box goes, without a new press, a box marked later gets a line, and the summary goes away when no box is marked (DL-416). A form that already shows its own summary (Receive payment, Create Invoice) keeps it and gets no second one. On Receive payment a line of the summary, with the red mark and the message of its field, goes as soon as the field is right, without a new press. There a press while the riel rate or the list of what is owed is still loading, or could not be loaded, marks its field and says so.

Amended by DL-442 (owner, 2026-12-26, and 2026-12-28 for UX-80; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) a long form on a phone is cut into short pages (UX-79). "Next" checks its own page and shows no summary; the summary comes at the last button (UX-80). After "Next" the focus goes to the top of the new page, and a screen reader hears the step.

## UI-095 — Dates and Periods

Display dates in Property-local business context and timestamps with timezone where
material. Consumption/billing periods show inclusive/exclusive boundaries
unambiguously.

Amended by DL-074 (owner, 2026-10-20): dates are shown as dd/mm/yyyy everywhere, for example 05/11/2026; periods as 01/11/2026 - 30/11/2026; times in 24-hour form in the Property's local time.

## UI-096 — Money Inputs

Money inputs accept only exact supported decimal formats, display currency, reject
excess precision, and convert to API minor/whole units deterministically. No binary
floating-point calculation is used for displayed authoritative results.

## UI-097 — Reasons

When upstream requires a reason, use an explicit required field and any configured
reason code plus explanatory text. Do not use a generic checkbox as the sole audit
reason.

Amended by DL-074 (owner, 2026-10-20): reasons are free text, with one exception: reducing or waiving a late-payment charge uses one of three fixed reasons plus a required "What happened" text.

# 24. Confirmation Dialogs

## UI-098 — Significant Action Confirmation

Confirmations are required for at least:

- Reservation cancellation;
- Lease signing and termination;
- Invoice issuance, Adjustment, and exceptional void;
- final Late-payment Decision and authorized Late-payment Charge correction/reversal;
- Payment confirmation and Reversal;
- Allocation and Allocation Reversal;
- Customer Credit recognition/application/reversal;
- Receipt reprint when submitted as an auditable reprint action;
- Refund;
- active-Lease Pet Deposit qualifying review and resulting Refund;
- Deposit disposition/application/reversal where applicable;
- Rent-nonpayment milestone/follow-up posting;
- Final Settlement closure/correction;
- Meter replacement/Reading correction affecting billing; and
- authorization/role changes.

## UI-099 — Confirmation Content

A confirmation identifies the action, target, amount/currency where applicable,
resulting status/consequence, reason requirement, and whether a new immutable audit
or financial event will be created.

## UI-100 — No Misleading Destructive Language

Use “void,” “reverse,” “adjust,” “cancel,” or “deactivate” according to the actual
business action. Do not label an append-only correction as “delete.”

# 25. Responsive and Browser Behavior

## UI-101 — Desktop-first Staff Workflow

The primary layout supports desktop/laptop property-management work with efficient
tables and keyboard entry. Essential review and confirmation remains usable on
smaller screens without hiding financial context.

Amended by DL-074 (owner, 2026-10-20): full work is supported on desktop, laptop and iPad, in portrait and landscape, with touch targets at least 44px tall, in the latest Chrome, Edge and Safari (Safari on iPad included). Phones are for viewing and confirming, but every screen must still display on a phone.

Amended by DL-400 (owner, 2026-12-23): full work is supported on a phone too. This replaces "Phones are for viewing and confirming" in the note above. The smallest width is in `docs/UI_STANDARD.md` (UX-51).

Amended by DL-440 (owner, 2026-12-28; decided, not built yet): on a page in the new design (`docs/UI_STANDARD.md`, section 3.9) a link in a table may be 24 px high to press, only from 1024 px on a device with a mouse or a touchpad (UX-74). Touch targets stay at least 44 px.

## UI-102 — Unsaved Changes

Editable source-data forms warn before losing unsaved changes. Auditable commands
are not stored for blind automatic replay after navigation or connectivity loss.

Amended by DL-399 (owner, 2026-12-17): the amounts put on the Budget page stay in the memory of the open tab when the sign-in ends, and the same person finds them on Budget after a new sign-in in that tab; nothing is sent by itself. They are lost at Sign out (which asks first), at a reload or when the tab closes (the browser asks first, also on the signed-out and sign-in screens), and when another person's sign-in in that tab succeeds. Amounts in an open account dialog are lost when the sign-in ends.

## UI-103 — Connectivity Loss

The UI reports offline/API-unavailable state and does not claim success. Financial
commands require a confirmed server response or later explicit reconciliation by
idempotency key.

# 26. Traceability

Every `BR-X-NNN` reference below also cites the exact same-suffix `PR-X-NNN` under
the 003 bijection; wildcards and inclusive ranges expand identically.

| UI area | Upstream authority |
|---|---|
| Reservation | `BR-RES-*`, applicable `PR-*` |
| Lease/Occupancy | `BR-LEASE-*`, `BR-OCC-*`, `BR-DEP-*` |
| Deposits/Pets | `BR-DEP-*` |
| Active-Lease Pet Deposit Refund | `BR-DEP-*`, `BR-REFUND-*` |
| Rent/Services | `BR-RENT-*`, `BR-SVC-*` |
| Utilities | `BR-UTIL-*` |
| Invoices/Adjustments | `BR-INV-*` |
| Late-payment Decision/Charge | `BR-INV-051` through `BR-INV-055`, `BR-LATE-*` |
| Payments/Allocations | `BR-PAY-*` |
| Receipt/Reprint | `BR-RECEIPT-*` |
| Customer Account Ledger | `BR-LEDGER-*` |
| Credit/Refund/Reversal | `BR-CREDIT-*`, `BR-REFUND-*` |
| Rent Nonpayment | `BR-LEASE-026` through `BR-LEASE-030`, applicable `BR-PAY-*` |
| Termination/Move-out | `BR-LEASE-017` through `BR-LEASE-030`, `BR-MOVEOUT-*`, `BR-SETTLE-*` |
| Final Settlement | `BR-SETTLE-*` |
| Currency/FX | `BR-MONEY-*` |
| Audit/Authorization | `BR-AUDIT-*`, `BR-AUTH-*`, `008_SECURITY_MODEL.md` |
| Authentication, MFA, sessions, and recovery | `PR-CAP-009`, `SEC-009` through `SEC-018`, `SEC-071` through `SEC-075`, `DL-055` through `DL-059` |

# 27. OPEN OWNER DECISION

## OOD-UI-001 — Brand and Visual Design Tokens

**Question:** Which final brand colors, typography, logo, and visual design tokens
must the application use?

**Current treatment:** Use an accessible, neutral staff-oriented design system;
visual branding can change without changing business workflows.

**RESOLVED by DL-074 (owner, 2026-10-20):** the CHETANA brand kit (logo, colours and fonts) of the owner's design file DESIGN.md, which comes into the repository with the screen rebuild; the app name is "CHETANA Residence Management". Technical names do not change.

**Blocking:** No.

## OOD-UI-002 — Certified Browser/Device Matrix

**Question:** Which browsers and managed devices must be formally supported?

**Current treatment:** Implement standards-compliant responsive web behavior and
record the certification matrix in testing/deployment configuration.

**RESOLVED by DL-074 (owner, 2026-10-20):** desktop, laptop and iPad (both directions) in the latest Chrome, Edge and Safari, Safari on iPad included; phones for viewing and confirming, every screen still displays on a phone.

Amended by DL-400 (owner, 2026-12-23): phones are for full work too (UI-101).

**Blocking:** No.


# 28. Completion Criteria

This UI Specification is complete for Owner Review when:

- navigation and every requested lifecycle workflow are defined;
- current, historical, calculated, and editable data are distinct;
- financial actions use explicit confirmations and append-only history;
- Pet Deposit, Invoice ownership, Utility Rate, broken-Meter, FX rounding, and
  Settlement rules are represented without reinterpretation;
- all major views include loading, empty, error, conflict, and authorization states;
- accessibility, tables, search, filters, sorting, and reports are specified; and
- the remaining nonblocking brand/design-token and browser/device certification
  questions are explicit and no fallback business policy is implied.
