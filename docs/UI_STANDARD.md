# UI standard

**Document Status:** Owner Review
**Authority:** DL-388, DL-389, DL-390, DL-400, DL-404, DL-406, DL-438, DL-440, DL-442, DL-444, DL-446. Downstream of `006_UI_SPECIFICATION.md`.
**Scope:** The layout and look of every screen of the signed-in app
**Rule identifiers:** `UX-*`

---

# 1. Scope and precedence

Read this file before any UI work. It says how a screen is laid out and how it looks.
It does not say what a screen shows.

| Question | Where the answer is |
|---|---|
| How is a screen laid out, and how does it look? | This file |
| What does each screen show? Which screen states? Accessibility? | `docs/006_UI_SPECIFICATION.md` |
| Brand: logo, colours, fonts, voice | `DESIGN.md` (private, not in the repository) |
| Why and when was a rule made? | `docs/010_DECISION_LOG.md` |
| What did the design look like before? | Design v81 mock-up and `docs/ui-audit/02_DESIGN_V81_CHANGES.md`. History only |
| How do I review one screen? | `docs/ui-audit/06_SCREEN_CHECKLIST.md`, the review form |

If two files disagree: `006` wins on what a screen shows and on accessibility. This
file wins on layout and look. A later decision-log entry wins over both, and must
change the file it overrides in the same commit (section 6).

Not every screen follows these rules yet. `docs/ui-audit/10_UI_STANDARD_AUDIT.md` lists
where the code differs on 08/12/2026. A screen moves onto the standard when it is next
changed, or in its own pull request. New code follows the standard from the first day.

**The new design.** The owner finished the design review on 27/12/2026. Its rules are in
section 3.9. They are decided and not built, and they do not describe the app of today. A
page follows section 3.9 only when it is on the list "Pages in the new design" there. A page
on the second list there, "Pages with parts of the new design", follows only the rules named
beside it, in the part named there. Any
other page is checked against sections 3.1 to 3.8 only, and a difference from section 3.9
is not a fault. For a page on the list, a rule of section 3.9 wins over an older rule that
says something else. The pull request that builds a page adds it to the list.

One exception: the paper document sheets. The Receipt sheet (`payments/ReceiptDocument.tsx`)
and the Quotation sheet (`quotations/QuotationDocument.tsx`), and any later sheet built the
same way on `shell/paperSheet.css`, are exempt from UX-35 to UX-40, UX-47 and UX-48: a
paper document follows its print template, and the sheet stays white with its own colours
in the dark look (DL-390). Every other rule applies to the sheets, Latin digits (UX-50)
included. The rest of the Receipt and Quotation pages follows every rule.

# 2. Principles

1. **Visual hierarchy and layout.** Main actions and key numbers stand out by size,
   contrast and space. Flexbox lays out one-direction rows and toolbars. Grid lays out
   multi-column layouts and dashboards. Both live inside the shared components, never in
   page code.
2. **Consistency.** Use familiar patterns. Navigation, buttons and states are the same
   on every page.
3. **Error prevention and feedback.** Check input. Confirm before a destructive action.
   Show clear loading, empty, error and success states.
4. **Accessibility and responsiveness.** Contrast, keyboard and focus, touch targets,
   phone and computer widths.
5. **Data display.** Money is right-aligned in tabular figures. Dates are dd/mm/yyyy.
   Every number is in Latin digits (0 to 9), in Khmer too. Zeros are quiet. Colour
   appears only when a number needs attention. An empty value shows "—".
6. **English screens and two themes.** While the language switch is off, the screens are
   in English only (UX-57). A label that has Khmer text still fits in Khmer. Colours come
   only from the CSS settings, so light and dark both work.

# 3. Rules

Each rule is a yes or no question about a screen. "Component" is the shared part that
carries the rule. "Enforced by" is a test, a screen check (`frontend/e2e/screens.spec.ts`,
checks 1 to 8), a proposed test of section 5 (P1 to P9), or "review".

## 3.1 Page header

| Rule | Is it true? | Component | Source | Enforced by |
|---|---|---|---|---|
| UX-01 | The page head is drawn by `PageHeader` and by nothing else. Page code has no title row of its own, no `PageHead` and no `TabHead`. The header is the first thing in the page: only the Back link and the notice for the whole app are above the title, and a page's own warning or saved message is under the header (DL-389). The title is on the first line of the header at one height on every page, with or without a line under it and with or without buttons (DL-389). | `PageHeader` | DL-388, DL-389 | TEST-FE-2770 (P1), screen checks 9 and 10 |
| UX-02 | The title is at the left of the title line. The page's buttons are at the right of the same line, centred on it; the line under the title moves neither the title nor the buttons (DL-389). On a phone (under 640 px) the buttons may wrap to a row under the title (DL-390). | `PageHeader` | DL-388, DL-359, DL-389, DL-390 | TEST-FE-1917, TEST-FE-2771, screen check 10 |
| UX-03 | The sub-line is one short sentence under the title. It is never beside the title, and the fitted look of a list page never moves it. A page whose sub-line was hidden when `PageHeader` was built on every page has none (DL-389). | `PageHeader` `summary` | DL-388, DL-389, DL-341 | TEST-FE-2767, TEST-FE-2772; P6 |
| UX-04 | Tabs for the page's sections sit under the title line and the sub-line, in the header's `tabs` part. | `PageHeader` `tabs` | DL-388 | TEST-FE-2767, TEST-FE-2774, TEST-FE-2775, TEST-FE-2806; P7 |
| UX-05 | On a page with tabs, the title names the menu item and the tabs name its pages. The title is always visible. | `PageHeader` | DL-348, DL-388 | TEST-FE-2630, TEST-FE-2610, TEST-FE-2768 |
| UX-06 | Filters, switches, search boxes and pick lists sit below the header, never in the title line or the sub-line. | `FilterBar`, `ListLayout` bar | DL-388 | TEST-FE-2771, TEST-FE-2772, TEST-FE-1293; review |
| UX-07 | A record page has its Back link above the title, its status badge beside the title and its one-line summary under it. The Back link names the page the person came from (the open tab), never the menu item. | `PageHeader` `back`, `badge`, `summary` | UI-011, DL-389 | TEST-FE-1917, TEST-FE-2769, TEST-FE-2773 |
| UX-08 | A screen has one `<h1>`, the title, and a hidden page draws no head. | `PageHeader` | UI-007 | TEST-FE-1918, TEST-FE-2768, TEST-FE-2482, screen check 9 |

## 3.2 Buttons

| Rule | Is it true? | Component | Source | Enforced by |
|---|---|---|---|---|
| UX-09 | An area (a page head, a card, a dialog, a form) shows at most one filled button: its main action. | `PageHeader`, `PanelHeader`, `Dialog` | UI-007 (DL-309) | TEST-FE-2612, TEST-FE-2773, TEST-FE-2778 (page heads); P2 |
| UX-10 | The main action is the rightmost button of its row, and it is the filled one. Plain buttons are to its left. One exception: in a dialog whose only job is to confirm a destructive action, the red button is the main action and is rightmost, with Cancel to its left and no filled button. | `PageHeader`, `PanelHeader`, `Dialog` | DL-388 | TEST-FE-2773, TEST-FE-1145, TEST-FE-2778 (page heads), TEST-FE-2777 (Receive payment form), TEST-FE-2888, 2890 and 2892 (a dialog that undoes a record: the red button rightmost, Cancel to its left, no filled button); P2 |
| UX-11 | A button that deletes, ends or undoes a record is red, at every width. See UI-007. | `ui-btn danger`, `Dialog` `danger` | UI-007 (DL-306) | TEST-FE-2562, TEST-FE-2888, 2890 and 2892 (Reverse payment on a Receipt; Void, Reverse payment, Refuse a waiting count and Sold or thrown away on the Ledger) |
| UX-12 | A red button that is not the main action (UX-10) is at the left of its row, furthest from the filled button. In a dialog only Cancel is to its left. | `PageHeader`, `Dialog` | DL-388 | TEST-FE-2771, TEST-FE-2773, TEST-FE-2778 (page heads); P2 |
| UX-13 | A destructive action is confirmed in a dialog that names the record, before anything is saved. | `Dialog` | DL-388 | review |
| UX-14 | A plain button is an outline button and never looks like a text box. | `ui-btn` | UI-007 (DL-107, DL-309) | TEST-FE-1076 |
| UX-15 | A control that needs a right the user does not have is shown disabled, with "Manager only" as text beside it, never inside it; the two wrap together. A user with the right sees the control without the text. | `WithNote` (`locked`), `RightNote` | DL-277, DL-392 | Screen check 4, TEST-FE-1917, TEST-FE-2786 to 2790 |

`Dialog` draws its buttons in this order: Cancel, then the buttons the page sends, then
its submit button (`shell/ui.tsx:220-241`). That button is filled, or red when the page
passes `danger` for a dialog that deletes, ends or undoes a record (UX-11). Then it is
the main action under the exception of UX-10. Close month, Close year and Post opening
balances keep the filled button (E6). Before PF1, of its 12 uses with a red button, 11
were confirm dialogs (Cancel, red) and 1 had all three (Cancel, red, filled).

## 3.3 Tabs and filters

| Rule | Is it true? | Component | Source | Enforced by |
|---|---|---|---|---|
| UX-16 | The sections of a page are underline tabs: a line under the row, a green line under the open tab. One look for page tabs and for tabs inside a page. | `PageHeader` `tabs`, `SubTabs` | DL-388 | TEST-FE-1933, TEST-FE-2784, TEST-FE-2785, TEST-FE-2806; P7 |
| UX-17 | A boxed row of buttons is always a filter or a choice. It never moves between sections of a page. | `FilterBar` (`ui-seg`) | DL-388 | TEST-FE-2785, TEST-FE-2806; P7 |
| UX-18 | The open tab and the chosen part of a switch have the selected look, never a green fill. | `SubTabs`, `ui-seg` | UI-007 (DL-309) | TEST-FE-1076 |
| UX-19 | A long tab row scrolls sideways in its own box, with the open tab in view. The page never scrolls sideways. | `PageHeader` `tabs` | DL-388, DL-389 | Screen check 1, TEST-FE-2776 |

## 3.4 Number cards

| Rule | Is it true? | Component | Source | Enforced by |
|---|---|---|---|---|
| UX-20 | Every row of number cards is a `CardGrid`. Page code has no card grid of its own. | `CardGrid` | DL-388 | TEST-FE-2780 (P1) |
| UX-21 | The grid has 4 columns when it is at least 920 px wide and 2 columns when it is narrower. Never 3, never 5. It measures its own width, not the window's. | `CardGrid` | DL-388 | Screen checks 5b and 12, TEST-FE-1940; P3 |
| UX-22 | Every card has the same width. A last row that is not full is left-aligned, with empty places. No card stretches. | `CardGrid` | DL-388 | Screen checks 5b and 12, TEST-FE-1940; P3 |
| UX-23 | Every card in one grid has the same height. | `CardGrid` | DL-388 | Screen checks 5b and 12, TEST-FE-1940; P3 |
| UX-24 | The gap between cards is 12 px. | `CardGrid` | DL-388 | TEST-FE-1940; P3 |
| UX-25 | There is one number-card look: icon and label at the left, the number at the top right, an optional note under them. | `CountCard` | DL-388 | P1, P9 |
| UX-26 | Colour means "act now". A card has colour only when its number needs action and is above 0 (Late, Absent today, Overdue). "Late" means late and unpaid: money already received, such as late-payment charges paid, needs no action and stays plain. A 0 is quiet. Good news (Checked in, Paid) stays plain. | `CountCard` | DL-388, DL-387, DL-390 | P9 |
| UX-27 | A label takes at most 2 lines and a note at most 3. A number, a count or an amount, is never cut and never wraps. It sits beside the label when it fits there. Only when it does not fit, it goes under the label, at the right. | `CountCard` | DL-388 | Screen check 3; P3 |
| UX-28 | A card that opens or filters a list is a link or a button, and says so to a screen reader. | `CountCard` | UI-023, UI-007 | review |

Why 920 px. The longest Khmer card label, "ប្រាក់បុរេប្រទានមិនទាន់ជម្រះ" (Outstanding
advances), is 157 px wide at 14 px in Siemreap. A card must hold it on one line: 2 px
edge + 32 px padding + 28 px icon and gap + 157 px label = 219 px. Four cards and three
12 px gaps are 912 px, rounded up to 920. At 920 px a card has 159 px for its label
line, so a two-digit count (10 px gap + 31 px) sits beside a label of up to 118 px and
goes under a longer one (UX-27). From 1080 px every Khmer label has a two-digit count
beside it. The 157 px was measured with HarfBuzz on the repository's font file, outside
a browser. The pull request that built `CardGrid` measured it in the browser (Chromium,
in Khmer, 12/12/2026): the label is 156.9 px; in a grid 920 px wide a card is 221 px and
its label line 159 px, so the label fits on one line.

In windows. The content is the window less the menu (252 px open, 84 px folded, a
drawer at 1080 px and under) and 48 px of page padding. 1440, 1366 and 1280 px with the
menu open give 1140, 1066 and 980 px, so 4 columns. An iPad on its side at 1024 px gives
976 px, so 4. A window of 1081 to 1219 px with the menu open (an iPad on its side at
1180 or 1194 px) gives under 920 px, so 2; with the menu folded, 4. An iPad upright and
a phone get 2.

## 3.5 Page layouts

| Rule | Is it true? | Component | Source | Enforced by |
|---|---|---|---|---|
| UX-29 | A record page is a `DetailLayout`: main cards about 60%, side cards about 40%, one column under 1024 px. | `DetailLayout`, `FactList` | DL-388 | TEST-FE-1920 |
| UX-30 | A form page is a `FormLayout`: the fields at the left, the summary at the right and in view while scrolling. Two short fields per row from 640 px, one on a phone. | `FormLayout`, `FieldGrid`, `FullRow` | DL-388 | TEST-FE-1920 |
| UX-31 | A list page is a `ListLayout`: the bar with the count and filters, then the table. From 1024 × 700 px only the table scrolls. | `ListLayout`, `DataTable` | DL-388 | TEST-FE-1916 |
| UX-32 | The fitted look of a list page changes spacing only. It never moves the head and never makes a control smaller than 44 px. | `ListLayout` | DL-388 | P6, Screen check 2 |
| UX-33 | An overview page puts its section cards in two equal columns from 1024 px and one column under it. Cards in one row have the same height. | `OverviewGrid` | DL-388 | Screen check 14; P1; review |
| UX-34 | A card's top row has padding, its title at the left and at most one group of controls at the right. A second group goes on the next row. No title touches the card's edge. | `PanelHeader`, `ListLayout` bar | DL-388 | Screen check 15 (Attendance), review |

## 3.6 Settings: spacing, type, corners, widths, colour

| Rule | Is it true? | Component | Source | Enforced by |
|---|---|---|---|---|
| UX-35 | Every gap, padding and margin is 2, 4, 6, 8, 10, 12, 14, 16, 20 or 24 px. The page frame keeps its own larger values. | CSS settings | DL-388 | P4 |
| UX-36 | Every text size is one of the seven settings: `--fs-xs` 12 px (13 px in Khmer), `--fs-s` 14, `--fs-m` 15, `--fs-body` 16, `--fs-l` 18, `--fs-xl` 22, `--fs-xxl` 28 px. | CSS settings | UI-007 (DL-313) | TEST-FE-2565, screen check 8 |
| UX-37 | No label is set in capitals or with letter spacing. The one exception is the DEVELOPMENT mark beside the app name. | CSS | DL-388, DL-387 | Screen check 14 (HR overview card titles and labels); P5 |
| UX-38 | Every corner is 0 or one of the five corner settings. | CSS settings | DL-312 | TEST-FE-2564 |
| UX-39 | A media rule uses only the widths of DL-311: phone under 640 px, tablet 640 to 1023 px, desktop from 1024 px, the menu drawer at 1080 px, the large screen from 1600 px (owner 12/11/2026 and 16/11/2026), and the listed part widths. The 700 px card width is gone. | CSS, `shell/screenWidths.ts` | DL-311, DL-388, DL-390 | TEST-FE-2563 |
| UX-40 | Every colour on a screen comes from a CSS setting. No colour is typed as a number outside the settings. | CSS settings | DL-388 | P5 |

The spacing scale is the ten values the CSS uses most: of 1,065 gaps, paddings and
margins counted on 08/12/2026, 1,005 (94%) are already on it. The other 60 move to the
nearest value in a later code pull request. The seven text sizes are those of DL-313;
all seven are in use (14 px most, on 110 rules).

## 3.7 Accessibility, Khmer, themes, data

These rules point to `006`. They do not repeat its text.

| Rule | Is it true? | Component | Source | Enforced by |
|---|---|---|---|---|
| UX-41 | Every button, link, tab, switch and number card is at least 44 × 44 px to press, at every size. | all | UI-101 (DL-074) | Screen check 2 |
| UX-42 | Every control shows a focus ring when reached by keyboard, and every task can be done by keyboard. | all | UI-007 | TEST-FE-2792 (the ring's 3:1), TEST-FE-2821, 2823 and 2825 (the focus when a Supplier bills, Expense requests or Expenses dialog closes), TEST-FE-2856 and 2860 (the focus when a money dialog of Bank and cash, Add fixed asset or "Sold or thrown away" closes, and while the page is read), TEST-FE-2874 (the same for "Sold or thrown away" and the dialog that refuses a waiting cash count, after no clear answer), TEST-FE-2878 (the same for Close month and Close year on Month end, after no clear answer), TEST-FE-2836 and 2838 (the same for Check in and Check out in the Today panel), TEST-FE-2846 (the focus goes to the message when a step on the page of one booking does not go through), TEST-FE-2919 (the focus when a line of the error summary of Receive payment goes), TEST-FE-2934 (the same for the shared error summary of the long forms), TEST-FE-2935 (the focus goes to the message when the confirm step of Receive payment closes), TEST-FE-2977 (the focus stays in its box while a press of Issue Invoice runs, and after a refusal), TEST-FE-3028, 3030 and screen check 30 (the focus and Tab stay in the shared window while a press runs and after its answer), TEST-FE-3046 and 3048 (Meter readings: after a saved reading the cursor goes on only when the person is in no other place), review |
| UX-43 | Text reaches 4.5:1 on its background and a control's edge 3:1, in light and dark. | CSS settings | UI-007 (DL-314) | TEST-FE-2566, TEST-FE-1076 |
| UX-44 | No state is shown by colour alone: a word or an icon goes with it. | `StatusBadge`, `Chip` | UI-007 (DL-308) | review |
| UX-45 | The page shows the loading, empty, error, conflict, forbidden and success states of UI-012 to UI-017 with the shared parts. A record that was saved is never called not saved when the read after it fails. A save with no clear answer says it is not known if it was saved, and to check first or, where the save takes a key, to press the same button again (UI-017, DL-395, DL-397). Built: that sentence, on the nine Ledger pages and for the steps of a stay on Short stays. After it Save stays on in the dialogs of Supplier bills, Expenses and Expense requests, in the three money dialogs of Bank and cash (Move money, Owner money, Top up petty cash) and in Add fixed asset, where the same key is saved only once. There it goes off only when an answer says that an earlier try was saved, or when a later answer is a refusal that does not say if it was. In the Today panel of Short stays the button goes off. On these five pages and in the Today panel Cancel then reads the list, the open request or the page again, also in four dialogs that take no key: "Sold or thrown away" on Fixed assets, the one that refuses a waiting cash count on Bank and cash, and Close month and Close year on Month end. A Ledger save that takes no key keeps the sentence that it is not known after a later refusal too, with the server's reason after it when there is one. The cash count, which saves one account at a time, names the accounts already saved when a later one is refused or gets no clear answer, and its next press sends only the others. On Budget the page reads itself again after a send with no clear answer, after a send refused as a conflict, and at Cancel of Send back after no clear answer; Sign out asks whether amounts may already be saved. The buttons that open the three money dialogs are off whenever Bank and cash is being read, also after a save, and so is Add on Fixed assets whenever its register or its form is being read. The page of one booking, which has no dialog, reads the booking again by itself, with its steps off until a read works. On Receive payment the warning stays on the form after Cancel, and until the answer is known every press sends the same key, also with changed values, so only one payment is saved (DL-413). When its confirm step closes with a message on the form, the message comes into view and gets the focus, and Sign out asks first while a payment may be saved (DL-413). "Back to …" at its top asks first while an amount is typed or a payment may be saved (DL-413). On Invoices with one building chosen, no total and no list show while the app does not know which Invoices belong to that building: a notice says why, with Retry when a read failed and without Retry when the person may not read Leases. On Leases and Move-outs the same holds for the Units: no list and no count show while they are read or could not be loaded, and a notice with Retry says when that read failed. When the list of buildings could not be loaded, the app keeps the last good list and the chosen building, and a notice with Retry stands under the Building switch. New Unit and New space on Parking show a Building box when the app knows two or more buildings, and save in the building that the box shows. With All buildings chosen, the box of New space starts empty and Save asks for the building. When the list could not be loaded, the box keeps the last good list, with a notice and Retry in the window. A person who may not choose the building of a new Unit reads where it goes. The page of one Unit says "not found" only when the server says so. A missing right and an ended sign-in have their own words, without Retry; any other failed read has Retry. When the read after a saved change fails, the saved message stays, and so does the Unit, unless it is not found or the person may not see it. After a conflict there in Update Unit, Change status, For rent, Rent and Services or the features, the Unit and the list with the Reservations are read again. The buttons that change the Unit are off until both have answered, and stay off when the Unit could not be loaded. When the Leases or the Reservations of the Unit could not be loaded, also when an older Reservation is still shown, a notice with Retry says so, and only a Unit with the status Vacant is called vacant. When the History could not be loaded, a notice with Retry says so, and it is not called empty. It is also not called empty while the Unit is read again after a saved change, or when that read failed. When the Settings lists could not be loaded, a notice with Retry says so, and a name that is missing is called not loaded, not "Not recorded" or "Removed". The full History page shows the same messages, but not the one about the Settings lists, because it uses none of them. After no clear answer in Update Unit or Change status the button goes off, and Cancel reads the Unit and the list again, with the buttons that change the Unit off until both have answered. In New Unit the button goes off too, and Cancel reads the list again. When the Unit is saved and not everything after it (the building, Not for rent, Rent and Services), the window names each one as saved, not saved, not known or not sent. The list, or the page of the new Unit, then says the same. After no clear answer the list also says if a Unit with that number is there now, with Retry when it could not be read, and New Unit is off until it is read. When Back or Forward opens the page of a Unit while New Unit is open, the window closes, and what it said waits over the list. While its save still runs, the list says that a new Unit is being saved; after a refusal it says that the Unit was not saved, and why. When the list could not be read because of an ended sign-in or a missing right, the page says so, without Retry. Without the right only the list, its number cards, the Units not for rent and the button New Unit go. When the Services could not be loaded, New Unit says that it saves the Unit without them, with Retry. After an ended sign-in or a missing right it says so, without Retry. Once the Unit is saved in part, or it is not known if it was saved, it says only that they could not be loaded, without Retry. A Receipt does not print while the building of its Unit is read. When the building could not be loaded, it prints and a notice with Retry says what is missing. A Receipt does not print while the Customer's name could not be loaded: a notice says so, with Retry. When only the Unit could not be loaded, or the person may not read Customers or Leases, it prints and a notice says what is missing. A person who may read neither can print also while the Invoices are read or could not be loaded. When the read after a reprint or a reversal fails, the Receipt stays and says that the step is saved. Each time the Receipt is read again, the Customer card beside it is read again too and shows no old amount meanwhile. The card beside an Invoice does the same after a saved Issue, Adjust or Void. When a read of the Customer card fails, the card shows one Retry, but not for a read that the person has no right to. After a conflict on the page of one Invoice the old Invoice goes at once; the page says that it is read again, and shows a notice with Retry when that read fails. In Reprint and Reverse payment on the Receipt, a refusal after a press with no clear answer says that it is not known and turns the button off. Cancel then reads the Receipt again, with Reverse payment, Reprint and Print Receipt off until a read works, and the dialog keeps its reason and key when it is opened again (DL-417). Until a read works the Reprints card says that it is not known if the reprint was recorded. When the first press of Reverse payment is refused as a conflict, the dialog says that the payment changed and turns the button off, and Cancel reads the Receipt again in the same way. When it is refused because of a closed Final Settlement, moved money or Credit that must stay with its Customer, the dialog says why the payment cannot be reversed here and turns the button off, and Cancel reads nothing. When the server answers that the payment is not found, the dialog says that the app could not find it or that the account has no right to reverse it, turns the button off, and Cancel reads nothing. After each of these refusals the dialog shows only that sentence, not what the reversal would undo and not the reason fields. Each time the Receipt is read again because of a reversal, the lists of the Payments page are read again too. In Issue, Adjust, Bill the missed amount and Void on the page of one Invoice such a refusal says the same and turns the button off, and what was typed is locked. Cancel, or a conflict, then takes the old Invoice away and reads it again, and the page says that it is not known if the change was saved. The late-payment change there does the same (DL-421). Adjust, Bill the missed amount and the late-payment change keep what was sent and its key when they are opened again, and until such a press is settled the page says that it is not known whenever no window is open (DL-419, DL-421). On a void Invoice, which has no Adjust button, that sentence says where to look and names no button to press (DL-423). Delete Draft there takes no key. After no clear answer it says to press Delete Draft again, or to press Cancel and check if the Draft is still there; its button stays on, because a second press can delete nothing more. A later refusal that does not say if the Draft was deleted turns the button off, and Cancel, or a conflict, reads the Invoice again as above. After a 404 the app first looks if the Draft is still there, and it never says then that the Draft was deleted (DL-425). While a save runs, Cancel, Escape and the phone's Back (a window under 640 px) do not close a form dialog, and a Back of two or more steps at once does not leave its page: built in `Dialog`, for every form dialog that tells it that a save is running (`busy`). DL-395 ("Not built") names the exceptions: "Add Customer" opened from another form does not tell it yet, and a Back of two or more steps can still leave the page when it goes out of the app or when the browser history is full. | `Skeleton`, `EmptyState`, notices, `Dialog` | UI-012 to UI-017, DL-395, DL-397, DL-413, DL-417, DL-419, DL-421, DL-423, DL-425 | TEST-FE-2791 (Receive payment reads), TEST-FE-2923 (a press on Receive payment while the riel rate or the list of what is owed is not there), TEST-FE-2925 (Receive payment: "Payment recorded" and the open form stay when the read of the page fails), TEST-FE-2927 (Receive payment after no clear answer: one payment in all, the warning stays, and nothing says that it was not saved while that is not known), TEST-FE-2933 (Receive payment: a Lease or Customer list that fails counts as a failed read, and a list the person may not read is named, without Retry), TEST-FE-2935 and screen check 24 (Receive payment: the message is in view when the confirm step closes), TEST-FE-2937 (Sign out asks while a payment may be saved), TEST-FE-2941 ("Back to …" on Receive payment asks before it leaves), TEST-FE-2945 (Invoices with one building chosen: a Lease or Units read that fails, or a list the person may not read, shows a notice and no total), TEST-FE-3003 (Invoices keep the chosen building when the list of buildings fails), TEST-FE-3005 and 3007 (Leases and Move-outs with one building chosen, when the Units fail), TEST-FE-3009 (the Building switch when a read fails), TEST-FE-3011 (New space on Parking keeps the building), TEST-FE-3013 and screen check 25 (New Unit: the Building box when the list of buildings fails), TEST-FE-3015 (New space on Parking: the Building box, also with All buildings), TEST-FE-3019 and screen check 27 (the page of one Unit when a read fails), TEST-FE-3021 (Update Unit, Change status and New Unit after no clear answer, and a saved change in the Units list), TEST-FE-3023 (New Unit: each thing it sends after the Unit, the grey line that a later change in the window is not sent, and the list after it), TEST-FE-3025 and screen check 29 (what the list and the page of the new Unit say after New Unit), TEST-FE-3027 (New Unit when the Services fail), TEST-FE-3029 (the History when its read fails, or while the Unit is read again), TEST-FE-3031 (New Unit after Back or Forward, also while it saves or when it is refused, and the list without the right), TEST-FE-3033 (why the Services are missing), TEST-FE-3017 (the Receipt while the building is read or could not be loaded), TEST-FE-2947 (the Receipt: a name or a Unit that is missing is never silent, and it does not print without a name that could not be loaded), TEST-FE-2949 (Receive payment and the Receipt for a person who may not read Invoices), TEST-FE-2951 (the Receipt stays when the read after a reprint or a reversal fails), TEST-FE-2953 and 2955 (the page of one Invoice after a conflict, and after a saved late-payment change, when the read fails), TEST-FE-2957 and 2959 (Reprint and Reverse payment after no clear answer, and the Receipt after Cancel), TEST-FE-2979 (the Customer card after a reversal), TEST-FE-2981 (Reverse payment refused as a conflict), TEST-FE-2983 (the Reprints card after no clear answer), TEST-FE-2985 (the Receipt prints for a person who may read neither list), TEST-FE-2987 (the Customer card beside an Invoice after a save), TEST-FE-2989 and 2997 (Reverse payment refused for good), TEST-FE-2999 (a payment that is not found), TEST-FE-3001 (what the dialog shows after a refusal), TEST-FE-2991 (the words on the Receipt after a reversal), TEST-FE-2993 (the lists of the Payments page after a reversal), TEST-FE-2995 (Retry on the Customer card), TEST-FE-2965 and 2967 (Adjust, Bill the missed amount and Void after no clear answer, and the page of one Invoice after Cancel), TEST-FE-2969 and 2971 (the late-payment change after no clear answer, and the warning on the page of one Invoice while a press is not settled), TEST-FE-2973 (Issue after no clear answer, and the page of one Invoice after it), TEST-FE-2975 (Delete Draft after no clear answer and after a 404, and the page of one Invoice after it), TEST-FE-2793, 2795, 2797 and 2799 (Ledger second reads), TEST-FE-2805, 2807, 2809, 2811 and 2813 (Ledger saves), TEST-FE-2815, 2817 and 2819 (Ledger saves with no clear answer), TEST-FE-2821 and 2823 (Save on after one), TEST-FE-2851 and 2853 (the second press with the same key, and what each answer to it shows), TEST-FE-2854 and 2856 (the same for the three money dialogs of Bank and cash, a failed read after the save, the page after Cancel, and their buttons off while the page is read), TEST-FE-2858 and 2860 (the same for Add fixed asset, with its years and a form that cannot be read; and "Sold or thrown away" open while a read fails), TEST-FE-2872 and 2874 (the Ledger saves that take no key: a later refusal after no clear answer, and the page after Cancel in two dialogs), TEST-FE-2876 (Close year: the read after the close fails), TEST-FE-2878 (Cancel in Close month and Close year), TEST-FE-2880 (the cash count: the accounts saved before a later one fails), TEST-FE-2836, 2838, 2840, 2842, 2844 and 2846 (Short stays: a step that does not go through, or a read that fails), TEST-FE-2827, 2829 and 2831 and screen check 16 (the phone's Back while a save runs), screen checks 17 and 17b (a new expense request saved on a phone opens its own page), TEST-FE-2861, 2863, 2865 and 2871 and screen check 20 (Budget amounts that are not sent yet, also when the sign-in ends), TEST-FE-2879 (Budget reads itself again, and the Sign out question), TEST-FE-2867 and 2869 (Budget and Opening: the message of a save stays when the read after it fails), review |
| UX-46 | A form checks its input before it is sent. A refused long form shows the error summary at its top. | `ErrorSummaries` | DL-317 | TEST-FE-2569, TEST-FE-2881, 2883, 2885 and 2887 (the wrong boxes of Budget, Opening, the Expense and Request dialogs, Add fixed asset and the Ledger's shared fields are marked, and the summary lists them), TEST-FE-2903, 2905 and 2907 (an unclear riel amount is refused, and its box is marked with its message at the box: Fund transfer, Cash count, the bank statement, Expense request and Refund), TEST-FE-2921 (Fund transfer: dollars far from the riel at the app's rate are stopped before the send, and the rate box or the riel box is marked), TEST-FE-2917 and 2919 (on Receive payment a mark, its message and its summary line go as soon as the field is right, without a new press), TEST-FE-2923 (there a press while the riel rate or the list of what is owed is still loading, or could not be loaded, marks its field and says so), TEST-FE-2920 (the HR forms: an unclear amount in Add employee, Change salary, New salary loan and Payroll's Add item is marked at its own box), TEST-FE-2922 (Budget: "Fill all months" with an unclear or empty amount keeps the months, and its box is marked), TEST-FE-2924 (the Products and Stock dialogs: a wrong amount, percent, quantity or reorder number is marked at its own box), TEST-FE-2926 (Take out and New purchase of the Unit inventory: a wrong quantity or cost is marked at its own box) |
| UX-47 | Every label, button and tab that has Khmer text fits in Khmer at every size, uncut. Khmer text is at least 13 px. | all | DL-313, DL-386 | Screen checks 3 and 8, screen check 13 (the Supplier bills table), screen check 21 (its row of a bill that waits for the Owner), screen check 22 (the tables of Expenses, Fixed assets and Budget vs actual at 1440×900 and 1366×768), screen check 18 (the column headings of a table that scrolls) (the Khmer checks turn the switch on, UX-57); P8 |
| UX-48 | The screen works in light and in dark with no rule of its own for either. | CSS settings | DL-314, DL-315 | TEST-FE-2566; P8 |
| UX-49 | Amounts are right-aligned in tabular figures, with the currency in the heading or the cell. See UI-020. | `DataTable`, `.ui-num` | UI-020 | Screen check 19 (the value lists of Bank and cash and Month end, and Books check on a phone), review |
| UX-50 | Dates are dd/mm/yyyy. Every number, date and amount is in Latin digits (0 to 9), in English and in Khmer, on the screen and on the paper sheets. An empty value shows "—", never a blank and never a 0 the server did not send. | `dayText` (`shell/format.ts`) | DL-074, UI-013, DL-390 | TEST-FE-2793, 2795, 2797 and 2799 (Ledger second reads), TEST-FE-2805, 2807 and 2809 (the number in a Ledger saved message), TEST-FE-2800 and 2802 (report registers), TEST-FE-2804 (Latest Receipts), TEST-FE-2903 (Fund transfer with no clear rate shows "You receive —"), review |
| UX-57 | While the language switch is off, every screen is in English and shows no language switch, also in a browser that has Khmer saved. A new screen text needs English only, written with `englishOnly("...")`; a new server refusal is written with `ENGLISH_ONLY`. Khmer text that exists stays, with its tests. When a change makes a Khmer text wrong, the text becomes `englishOnly`. A new screen check runs in English only. Words that go to another person in Khmer, or are saved in Khmer, keep both languages: the bots, the PDFs, the paper sheets, the notices and the viewing messages. | `languageSwitchOn`, `englishOnly` (`signInText.ts`), `ENGLISH_ONLY` (`shell/serverText.ts`) | DL-406 | TEST-FE-2894, TEST-FE-2898 (a text written with `englishOnly`) |

**UX-45 on the Joint Inspection form.** A change that is not saved stays on the form and is listed beside the value saved now, and the person decides (DL-420). Text in a box is not saved over somebody else's and not lost, and leaving the page asks first (DL-424). A photo, a signature, a removal and Finish are named when they do not go through (DL-426). A step saved late is not called refused or somebody else's change (DL-428). A refused Finish or signature reads the form again, and a later refusal keeps "not known" (DL-430), also for a signature (DL-436). A Start with no clear answer says that it is not known, and a late one opens only where the person pressed (DL-432). While a Start is on its way the page says so; its answer comes into view with the focus, a started inspection has a link, and a sign-in that ends forgets it all (DL-434). A wrong key count stays in its box with a message and is not sent, and when Other keys cannot be 0, or their text is refused because Other is 0, the page says what to do first, and after Finish that the inspection is finished (DL-436). Tests: TEST-FE-2964, 2966, 2968, 2974, 2976, 2988, 2990, 2992, 2998, 3004 and 3006.

**UX-45 and UX-46 at the moment a page changes.** A value that a person types as soon as its box shows stays, also on a slow device. On New Lease the Unit's default Rent does not take the place of a typed Rent or Security Deposit. In the shared date box the text and the cursor stay. A signature pad has its size before the first touch. The question before leaving a page changes in the same step as the screen: a page that says that a payment or a Lease warning is recorded, and a money window that has closed after its save, do not ask any more. Tests: TEST-FE-3036, 3038, 3040, 3042 and 3044.

## 3.8 Smallest width, numbers, page structure, waiting

| Rule | Is it true? | Component | Source | Enforced by |
|---|---|---|---|---|
| UX-51 | Every screen and every main workflow works in full at 320 px wide: a person can read, type, press and save everything there, not only view it. The page has no sideways scroll (UX-19). A data table may scroll sideways inside its own box. | all | DL-400 | review (the screen checks start at 390 px) |
| UX-52 | A number is written `1,234.56`: a comma between thousands and a point before the decimals. The code fixes this with a named locale (`en-US`). No call that formats a number leaves the locale out. | No shared part for a plain number: the call itself names `en-US`. Dollars: `usdFromCents` (`shell/format.ts`) | DL-400, DL-404 | review |
| UX-53 | An amount in US dollars is shown as `$1,234.56`, always with 2 decimals. A minus amount is `-$1,234.56` and zero is `$0.00`. Four exceptions: a column with the currency in its heading (UX-49) may show its amounts without the `$` sign; the 8 Ledger reports keep the look of DL-342; a price for one kWh or m³ may have more decimals; the scale of a chart and the short amounts under its columns may be rounded (`$25k`). | `usdFromCents` (`shell/format.ts`) | DL-400, DL-342, DL-404 | review |
| UX-54 | A percent is written `12.5%`, with 1 decimal, on every screen. Only a rate that was set with 2 decimals shows both. A unit comes after a space (`125 kWh`) or is in the column heading. A number that is a name (phone, ID, invoice number, unit number, year) has no thousands comma and is left-aligned. | all | DL-400, DL-404 | review |
| UX-55 | The main content is in one `<main>`, and a skip link, the first thing the Tab key reaches, goes to it. The page has one `<h1>` (UX-08). The headings under it are in order, with no level skipped. | the app frame (`AppShell`), `PageHeader` | DL-400 | Screen check 9 (one `<h1>`), review |
| UX-56 | When a wait is over 1 second, the screen shows that it is working. From 2 to 10 seconds, a page or a part of a page that loads shows a skeleton, the shape of what is coming, not only a spinner; a save or another step a person started may show a spinner. Over 10 seconds it shows a progress bar or the step it is on. The loading state itself is UX-45. | `Skeleton` | DL-400, DL-404 | review |

## 3.9 The new design: decided, not built yet

Section 1 says which pages follow these rules. When a rule is built on every page, the
pull request that does it moves the rule to its place in 3.1 to 3.8 and takes the old one
out.

**Pages in the new design:** none yet.

**Pages with parts of the new design:** Settings, Unit setup, the tables of Buildings and of
Unit features: UX-60, UX-71, UX-73 (DL-446). Everything else on such a page is checked
against 3.1 to 3.8. The pull request that builds the whole page moves it to the list above.

"In place of" names the older rule that gives way on a page of the list.

| Rule | Is it true? | In place of | Source | State |
|---|---|---|---|---|
| UX-58 | The Back link is an arrow and the name of the page it goes back to ("Invoices"), without the words "Back to". | The words "Back to X" of UI-011. UX-07 stays. | DL-438 | Decided, not built |
| UX-59 | The page title stands once. The card of a list has no title when it would repeat the page title or the open tab. The list keeps that name for a screen reader. | UX-34, "its title at the left", for such a card | DL-438 | Decided, not built |
| UX-60 | A step in a row of a list is a sign alone: no border, no fill, a press area of 44 × 44 px and a sign of 22 px. Only the sign PAY is 28 px. The name of the step is the tooltip. The name with the record is its name for a screen reader. The press areas in one column have one size. A row has no button in words and no "more" menu. These buttons keep their words, in a row or not: "Approve: post to 6180" and "Reject: count again" on Cash count, "Turn off" on the four AI pages, "Another Invoice" and "Match" on Not matched, and "Write again" on the card "Month note" and "Close year" on Month end. | UX-14 and the outline button of UI-007 | DL-438, DL-440, DL-442, DL-444 | Shared part built, not on every page (DL-446) |
| UX-61 | From 640 px, on the opened page of a record, the main step is the filled button in words. The other steps are signs alone: no border, no fill, a press area of 44 × 44 px, with the names of UX-60. No size is set for a sign at the top of a page. A red sign is the last of the signs, a little apart, before the filled button. This is decided for Invoice, Quotation, Reservation, Lease, move-out, booking, Customer, Unit, Problem report, meter and Expense request. On a Receipt and on an employee every step is a sign. For another page, ask first. | UX-14, and UX-12 for the place of a red sign | DL-438, DL-440 | Decided, not built |
| UX-62 | On a phone (under 640 px) the main step of an opened record is one filled button in words, at full width. The other steps are rows of a list with their words, the red one last. Print and Download may be signs alone. Two pages differ: a Quotation has three signs in a row and the button "Customer signed" under them, and a Receipt has its four steps as signs. | UX-02 (the buttons wrap), UX-14 for the signs, and the phone's "More" menu (DL-277, point 5) | DL-438 | Decided, not built |
| UX-63 | The main button at the top of a page keeps its words and its green fill ("Add" on a phone: UX-64). Two buttons inside a page are signs alone: "Receive payment" on the form Receive payment, from 640 px, with "Clear" beside it as a sign too; and "Receive deposit" on Deposits held. | UX-09 and UX-10, for these two buttons only | DL-438 | Decided, not built |
| UX-64 | The button at the top of a page that starts a new record says "Add" alone when the page title has the name of the record. The open tab counts as the title when the button shows on that tab alone. On a phone it is then the plus sign alone, in a filled button of 44 px. Elsewhere it is the plus sign and the name ("+ Quotation"). Its tooltip and its name for a screen reader are the full words ("Add Customer"). Expense requests has a second button: "New Expense report" is a sign alone beside the green "Add". Inspections differs: the button says "Start inspection", and "Start Unit check" on the tab Unit checks. On a phone it keeps the plus sign. | Nothing. New. | DL-438, DL-440 | Decided, not built |
| UX-65 | One act has one sign on every page. Receive payment and Receive deposit share a sign, and so do Customer signed and Sign Lease, New Customer and Add occupant, and a new Lease and a new Parking agreement. | Nothing. New. | DL-438 | Decided, not built |
| UX-66 | A search box and a filter on the page have no visible label. The name stays as the name for a screen reader. A pick list says by its value what it filters ("All types", not "All"). In the sheet of UX-68 each pick list has its label. | Nothing. New. UX-06 stays. | DL-440 | Decided, not built |
| UX-67 | On a phone (under 640 px) the sign Filters stands inside the search box, at its right end, with a press area of 44 × 44 px. A count on it says how many filters are on; at 0 there is no count. While a text is in the box, an x to the left of the sign clears the text and keeps the filters. The pick list of the Period or the Month stands under the box, in a row of its own, at full width. Every other filter is in the sheet of UX-68. The Audit log differs: its "When" (Today, 7 days, 30 days, All) is in the sheet, and nothing stands under the box. From 640 px every filter is in the bar and there is no sign Filters. Next Invoices has no filters on a phone. For a list with no search box, ask first. | UX-31, "the bar with the count and filters", on a phone | DL-440 | Decided, not built |
| UX-68 | On a phone the sign Filters opens a sheet from the bottom, over the dimmed page. It has the heading "Filters" with an x at its right; one pick list with a label for each filter of the bar, but not the search and not the Period or the Month; a line that says how many rows the choices give; and "Clear filters" at the left and "Show", the filled button, at the right. The Audit log differs: its "When" is in the sheet too. The list changes only at "Show". Then a line above the list names the filters that are on. "Clear filters" sets every pick list back to "All", leaves the sheet open, and keeps the search text and the Period or the Month. It is grey while nothing is chosen. The x, a tap beside the sheet, the phone's Back and Escape close it and change nothing. There is no "Cancel". The focus goes to the heading when the sheet opens, stays inside it, and goes back to the sign when it closes. | The Cancel that `Dialog` draws first (section 3.2) | DL-440 | Decided, not built |
| UX-69 | On a phone a list is a stack, closed when the page opens. The rows that must not hide show in full, at most 3. Under them is one line with the next row, and then a strip that says how many more there are and of which kinds. The chevron of UX-70 opens the whole list in place, and a bar at its foot closes it. The last line of a closed stack is at least 44 px high to press. The search box and the filters stay on the page while the stack is closed. Which rows must not hide is decided for each list when its page is built: ask first. On Utilities every meter that still needs a reading shows, also when there are more than 3. A table that is only read (UX-72) is drawn as rows on a phone too, and does not scroll sideways. It is folded only where the agreed drawing of its page folds it. Which of its rows show first is asked when its page is built. Budget on a phone has one row for each account with its year total, and a tap on the row shows its 12 months. | On a phone: UX-31, and the sideways scroll of UX-51 for a list and for a table that is only read | DL-440, DL-442 | Decided, not built |
| UX-70 | The chevron that opens or closes a part of a page is a sign with no border and no fill, with a press area of 44 × 44 px and a visible focus ring. It points down when the part is closed and up when it is open. The bar at the foot of an opened list has the same look. In a stack the chevron is in the heading or, where the list has no title (UX-59), in the count line. | UX-14, for a chevron | DL-440 | Decided, not built |
| UX-71 | A row of a list table is at least 48 px high, with 12 px above and below the text and 16 px at the sides of a cell. A row with two lines of text is higher. A sign of 44 px does not make a row higher: its cell has less space above and below. This holds on a short screen too. | The tighter rows of the fitted look on a short screen. UX-32 stays for the rest. | DL-440 | Shared part built, not on every page (DL-446) |
| UX-72 | A table that is only read, with no sign in its rows, has rows of 40 px from 1024 px on a device with a mouse or a touchpad. Such tables are, among others, the reports, Journal entries, one Journal entry, an account's entries, Chart of accounts, Opening balances, Books reconciliation, the Audit log and the Month summary of Attendance. On a touch screen, and under 1024 px, UX-71 holds. On a phone the table is drawn as rows (UX-69). | Nothing. New. | DL-440 | Decided, not built |
| UX-73 | In every table on a screen the column names stand at the top of the header row: when one name needs two lines, the others start on its first line. They are 14 px at medium weight. Paper sheets keep their own print style. | Nothing. New. | DL-440 | Shared part built, not on every page (DL-446) |
| UX-74 | A link in a table has a press area at least 24 px high from 1024 px on a device with a mouse or a touchpad, and it does not make the row higher. On a touch screen, and under 1024 px, it is 44 px (UX-41). | UX-41, for such a link | DL-440 | Decided, not built |
| UX-75 | A box inside a row of a list or a table has a line under it and no border. The line reaches 3:1 on its background. A box that is switched off has no line. A box in a form keeps its border. On Utilities the line of a new reading is thicker and brown when the reading must be checked, and thicker and red when it cannot be saved, with words beside it. | The grey edge of a text box in UI-007 (DL-107), for such a box | DL-440 | Decided, not built |
| UX-76 | A row of choice buttons is 44 px high, with its outer line inside that height. Two or three equal choices in one row of a form, a card or a dialog have one width and fill the row or the column of the form. | Nothing. New. UX-41 stays. | DL-440 | Decided, not built |
| UX-77 | A step in the head of a card is a sign alone, with the look and the names of UX-60, unless it is the filled button of the card. A button there that starts a new record is the plus sign and the name ("+ Task"). Add occupant and Add vehicle are signs. On a phone, on the page of an opened record, such a step stays a row with its words (UX-62). | UX-14, for such a step | DL-440 | Decided, not built |
| UX-78 | A long form is a page of its own and a short form is a dialog. Long means what UI-094 says: more than 8 fields, or two or more section headings. Decided by name, whatever their length: Add Customer, Add employee, New Unit, New Lease, New Quotation, Receive payment, Record a bill and Add fixed asset are pages; New space, New Reservation, Add product, New purchase and New salary loan are dialogs. A form that adds a record from inside another form is a dialog, so that the first form is not lost. On a phone a dialog stays a dialog and fills the screen; New space and New Reservation are pages there. On Record a bill the photo of the bill is at the left and the boxes are at the right. | UX-30, "the fields at the left", for Record a bill only | DL-442 | Decided, not built |
| UX-79 | On a phone (under 640 px) a long form that is a page is cut into short pages. Each short page shows its step and name ("Step 1 of 3 · Who they are"), a bar with one part for each page, a green button that names the next page ("Next: ID details"), and "Back", or "Cancel" on the first page. The last page has the form's own button, and only that button saves. What was typed stays. From 640 px the form is not cut. Number of pages: Add employee 5, Receive payment 4, Add Customer, New Lease and Add fixed asset 3, New Reservation, New Unit and Record a bill 2. New Quotation and New space stay one page. For another form, ask first. On Receive payment a tap on the Customer opens the second page. The Joint Inspection differs: it follows the points of its paper ("Step 3 of 6"), with one room or one group of items on a page, and it saves while it is filled in. | UX-30, "one on a phone", for such a form | DL-442 | Decided, not built |
| UX-80 | In a form cut into short pages, "Next" checks the boxes of the open page. When one is wrong, the page stays, the box is marked with its message, and the focus goes to it. "Back" checks nothing and keeps what was typed, and the phone's Back does the same as "Back". The last button checks every page. When a box is wrong or refused then, the error summary stands at the top of the last page, and each line opens the page of its box. | Nothing. New. UX-46 stays. | DL-442 | Decided, not built |
| UX-81 | A button in words that acts stands at the right: in a card, in a step, and in the foot of a form or a dialog. In the foot, "Cancel", "Close" or "Back" is directly to the left of the main button, and every button keeps its words. When a dialog also has a red button beside the filled one, the red button stands between them: Cancel, the red button, the filled button (UX-12). On a phone the main button of a page has the full width, with "Cancel" or "Back" under it; in a dialog this holds when the buttons do not fit in one row. These do not move: a button that changes the day or the period shown, a button that belongs to the box beside it ("Fill all months" on Budget), and equal choices (UX-76). The sheet of filters (UX-68) and the form Receive payment from 640 px (UX-63) have their own places. | Nothing. New. UX-10 to UX-12 stay. | DL-442, DL-444 | Decided, not built |
| UX-82 | In every form the value of a money box or a number box stands at the right: an amount, a quantity, days, a percent, a size, a meter reading. A date, a time and a number that is a name (phone, ID or passport, bank account, receipt, room) stand at the left. | Nothing. New. | DL-442 | Decided, not built |
| UX-83 | A box that picks a Customer opens a list while a person types a name. Each line has the full name, the ID or passport number and the phone number. The ID or passport number shows only to a person who may already see it on the page of the Customer; another person sees the name and the phone number. The list holds only the people who match and has no line that adds somebody. Each box keeps its own rule about who may be picked. The sign "New Customer" stands inside the box, at its right end, with a press area of 44 × 44 px. New Quotation offers only Customers with a signed Lease and has no sign "New Customer". On a New Lease from a Reservation the box Primary Tenant has a fixed Customer and no sign; the boxes Other Signers and Other occupants have the sign. New booking differs: a tap on a line fills the boxes name, ID or passport number and phone, there is no sign in the box, and the button "+ Another guest" under the box "ID or passport number" (on a phone under "Phone") empties the three boxes. Receive payment keeps its own search, by Customer or Unit. | The line on ID numbers of UI-028 and SEC-041, for this list only | DL-442, DL-444 | Decided, not built |
| UX-84 | Every password box has the sign of an eye inside it, at its right end, with a press area of 44 × 44 px. While the letters show, the eye has a line through it. Its tooltip and its name for a screen reader are "Show password" and "Hide password". | The button "Show" on the sign-in page | DL-442 | Decided, not built |
| UX-85 | On the sign-in page the two languages are one box with two halves of one width. Both names stay in view, and Khmer is written in Khmer. The chosen half has the green fill. While the language switch is off (UX-57) the box does not show. | UX-18 and UI-007, "not a green fill", for this box | DL-442 | Decided, not built |
| UX-86 | On a Joint Inspection the marks Good, Damaged and Missing are signs alone, 44 × 44 px, of one size, chosen or not. "Damaged" takes the place of "Broken", the word of today's app; "Broken" stays for a meter and in the Unit inventory. The chosen mark has a fill: green, red or brown. A line at the top of each room shows each sign with its word. In the table of the form on a computer a mark shows one sign, and a tap opens the three. | UX-18 and UI-007, "not a green fill", for these marks | DL-442 | Decided, not built |
| UX-87 | The hint text in an empty box has the colour of the setting `--text-2` (#5C625E in the light look), at every width, and never the browser's own grey. On a New Lease from a Reservation the boxes Unit and Primary Tenant cannot be changed and keep the faint line of `--border`. | UX-43, the 3:1 edge, for these two boxes only | DL-442 | Decided, not built |
| UX-88 | In the light look the focus ring is #FAF8F3 on the dark green (the side menu, and a phone's top bar where it is dark green) and #836547 on a light ground. Both come from a CSS setting (UX-40). The dark look keeps its rings of today. | The ring #F2EEE5 of the side menu today | DL-442 | Decided, not built |
| UX-89 | On a phone the days in the calendar of New booking are at least 37 px wide and 44 px high to press, because seven days of 44 px do not fit at 320 px. | UX-41, for the width of these days | DL-442 | Decided, not built |
| UX-90 | A page, a tab, a report, a card or a button that a person has no right to does not show for that person. No tag and no sentence says who may see a page or press a button ("Owner and Manager", "Manager only"). When the address of such a page is typed, the page of UI-016 shows, and the server checks every request. This is about a right only: a button that is off because of the state of a record stays. The status of the record still says that it waits for approval. A list or a name that could not be read for lack of a right is still named (UI-016). | UX-15 | DL-444 | Decided, not built |
| UX-91 | Quotations and Leases have no number cards. Four figures stand in one card and filter nothing. A row of choices "Status", with a count on each, filters the list. Customers has no number cards and no card of figures: a row "Show" (All, Current tenants, Past tenants), with a count on each, filters the list. "Status" and "Show" are names for a screen reader only (UX-66). For another page with number cards, ask first. | UX-20, UX-25 and UX-28, on these three pages | DL-444 | Decided, not built |
| UX-92 | Home and Receipts keep the layout of their own agreed drawings, and that layout is no rule for any other page. On Home this covers the main and the side column, the headline numbers, the sentence under the title and the charts. On Receipts it covers the list with the opened Receipt beside it. Every other rule holds there too, also the spacing of UX-35 and the keyboard of UX-42. Where a drawing of these two pages breaks another rule, ask when the page is built. | Home: UX-03, UX-20, UX-21, UX-25, UX-33 and the 16 cards of DL-388. Receipts: UX-29 and UX-31. | DL-444 | Decided, not built |
| UX-93 | Every report on the page Reports has one look: its figures at the top, then its chart, then its table with rows of 40 px (UX-72). The list of reports has one row for each report, and a tap on the row opens it. The Final Settlement register has no chart (UX-94). The Short stays report and the Long stays report have their own order: the month, five figures, a ring with a small table, the Units, then the cards. The financial statements of the Ledger keep the look of DL-342. | Nothing. New. | DL-444 | Decided, not built |
| UX-94 | A chart that would have only one or two bars is a ring when its parts make one total. The total stands in the middle, and the amount and the percent of each part stand beside it. A ring has a text for a screen reader that says the total and each part. There is no ring of one part: Utility consumption for one month shows bars for the five Units that use most and a bar "Other Units". There is no chart when the amounts are not parts of one total. When the period has three months or more, the chart has columns by month. Payments and allocations differs: a ring for one month, and columns for two months or more. "Top 5 Units" stays bars, each with its amount and its percent, and a last bar "Other Units". Home differs (UX-92). | UI-089, "every report summary has a chart" and the count bar chart (DL-079) | DL-444 | Decided, not built |
| UX-95 | The Invoice, the Quotation and the Receipt use the owner's Invoice template (`docs/brand/invoice-template.html`). Invoice and Quotation are A4 and Receipt is A5, with Khmer above English. The Joint Inspection paper and the Unit check paper keep their own agreed look, and this rule does not change them. Any other paper has the head, the line and the foot of the Invoice. No paper has the tag "Owner and Manager" (UX-90). | Nothing. New. The exception for paper sheets in section 1 stays. | DL-444 | Decided, not built |
| UX-96 | On a phone (under 640 px) an opened Invoice, Receipt or Quotation does not show its paper. In its place is a button with a sign and words: "View Invoice", "View Receipt" or "View Quotation". It is a plain button, never the filled one: the main step keeps that look (UX-62). From 640 px the paper stays on the page. | The Invoice page in a frame (UI-048, DL-303), on a phone; UX-62 for this one button | DL-444 | Decided, not built |
| UX-97 | A notification has one of three levels, always in this order: Time sensitive, Active, Passive. The list is sorted by level first and then by the newest. Time sensitive shows a sign and the words, never a colour alone. | Nothing. New. | DL-444 | Decided, not built |
| UX-98 | The top bar has a bell on every page, and it opens the same list of notifications everywhere. Its number counts only the unread Time sensitive and Active ones. The bell has a name for a screen reader, with its number. On Home on a computer the bell moves the view to the card Notifications; on a phone it opens the full list. | Nothing. New. | DL-444 | Decided, not built |

# 4. Components

All are in `frontend/src/shell/`. A page uses these and writes no layout CSS of its own.

| Component | File | Carries |
|---|---|---|
| `PageHeader` (with `tabs`) | `layouts.tsx` | UX-01 to UX-10, UX-12, UX-16, UX-19 |
| `RightNote`, `WithNote` | `layouts.tsx` | UX-15 |
| `CardGrid` | `layouts.tsx` | UX-20 to UX-24 |
| `CountCard` | `ui.tsx` | UX-25 to UX-28 |
| `SubTabs`, `SubTabPanel` | `ui.tsx` | UX-16, UX-18 |
| `FilterBar` | `ui.tsx` | UX-06, UX-17 |
| `ListLayout`, `DataTable` | `layouts.tsx`, `ui.tsx` | UX-31, UX-32, UX-49 |
| `DetailLayout`, `FactList` | `layouts.tsx` | UX-29 |
| `FormLayout`, `FieldGrid`, `FullRow` | `layouts.tsx` | UX-30 |
| `OverviewGrid` | `layouts.tsx` | UX-33 |
| `PanelHeader` | `ui.tsx` | UX-09, UX-10, UX-34 |
| `Dialog` | `ui.tsx` | UX-09, UX-10, UX-11, UX-12, UX-13 |
| `Skeleton`, `EmptyState` | `ui.tsx` | UX-45, UX-56 |
| `StatusBadge`, `Chip` | `ui.tsx` | UX-44 |
| `SignButton`, only where section 3.9 holds | `ui.tsx` | UX-60 |
| The class `ui-rows` on a table, only where section 3.9 holds | `screens.css` | UX-71, UX-73 |
| `ErrorSummaries` | `errorSummary.tsx` | UX-46 |
| CSS settings | `shell.css` `:root` | UX-35 to UX-40, UX-43, UX-48 |

`PageHead`, `TabHead` and the shell's own head shapes are removed (DL-389). For a page
that draws no header the shell draws a `PageHeader` itself.

# 5. Checks

## Tests that enforce a rule today

| Test | File | Rules |
|---|---|---|
| TEST-FE-1917, 1918 | `shell/layouts.test.tsx` | UX-02, UX-07, UX-08, UX-15 |
| TEST-FE-2767, 2768 | `shell/layouts.test.tsx` | UX-03, UX-04, UX-05, UX-08, UX-16 |
| TEST-FE-2769 | `shell/AppShell.test.tsx` | UX-01, UX-07 |
| TEST-FE-2770 (P1, the page-header part) | `shell/pageHeaderRule.test.tsx` | UX-01 |
| TEST-FE-2780 (P1, the card-grid part) | `shell/pageHeaderRule.test.tsx` | UX-20 |
| TEST-FE-2784 (P1, the sub-tab part) | `shell/pageHeaderRule.test.tsx` | UX-16 |
| TEST-FE-1933 | `shell/subTabs.test.tsx` | UX-16 |
| TEST-FE-2785 | `ledger/BankCashPage.test.tsx` | UX-16, UX-17 |
| TEST-FE-2861, 2865 | `ledger/BudgetPage.test.tsx` | UX-45 |
| TEST-FE-2867 | `ledger/BudgetPage.test.tsx` | UX-45 |
| TEST-FE-2879 | `ledger/BudgetPage.test.tsx` | UX-45 |
| TEST-FE-2881 | `ledger/BudgetPage.test.tsx` | UX-46 |
| TEST-FE-2922 | `ledger/BudgetPage.test.tsx` | UX-46 |
| TEST-FE-2863 | `App.test.tsx` | UX-45 |
| TEST-FE-2871 | `App.test.tsx` | UX-45 |
| TEST-FE-2937 | `App.test.tsx` | UX-45 |
| TEST-FE-2894 | `languageSwitch.test.tsx` | UX-57 |
| TEST-FE-2806 | `hr/HrPages.test.tsx` | UX-04, UX-16, UX-17 |
| TEST-FE-2920 | `hr/HrPages.test.tsx` | UX-46 |
| TEST-FE-2936, 2938, 2940 | `hr/HrPages.test.tsx` | UX-46 |
| TEST-FE-2942, 2944 | `hr/HrPages.test.tsx` | UX-46 |
| TEST-FE-2946, 2948 | `hr/HrPages.test.tsx` | UX-46 |
| TEST-FE-2950, 2952 | `hr/HrPages.test.tsx` | UX-45, UX-46 |
| TEST-FE-2924 | `products/ProductsPage.test.tsx` | UX-46 |
| TEST-FE-2930 | `products/ProductsPage.test.tsx` | UX-46 |
| TEST-FE-2926 | `products/UnitInventory.test.tsx` | UX-46 |
| TEST-FE-2932 | `products/UnitInventory.test.tsx` | UX-46 |
| TEST-FE-2771 | `payments/PaymentsList.test.tsx` | UX-02, UX-06, UX-12 |
| TEST-FE-2772 | `invoices/InvoicesPage.test.tsx` | UX-01, UX-03, UX-06 |
| TEST-FE-2945 | `invoices/InvoicesPage.test.tsx` | UX-45 |
| TEST-FE-2953 | `invoices/InvoicesPage.test.tsx` | UX-45 |
| TEST-FE-2965, 2967 | `invoices/InvoicesPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2973 | `invoices/InvoicesPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2975 | `invoices/InvoicesPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2977 | `invoices/InvoicesPage.test.tsx` | UX-42 |
| TEST-FE-2987 | `invoices/InvoicesPage.test.tsx` | UX-45 |
| TEST-FE-3003 | `invoices/InvoicesPage.test.tsx` | UX-45 |
| TEST-FE-2773 | `ledger/SpendingPage.test.tsx` | UX-01, UX-07, UX-09, UX-10, UX-12 |
| TEST-FE-2793, 2795, 2797, 2799 | `ledger/SpendingPage.test.tsx` | UX-45, UX-50 |
| TEST-FE-2805, 2807, 2809, 2811, 2813 | `ledger/SpendingPage.test.tsx` | UX-45, UX-50 |
| TEST-FE-2815, 2817 | `ledger/SpendingPage.test.tsx` | UX-45 |
| TEST-FE-2821 | `ledger/SpendingPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2823 | `ledger/SpendingPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2825 | `ledger/SpendingPage.test.tsx` | UX-42 |
| TEST-FE-2829 | `ledger/SpendingPage.test.tsx` | UX-45 |
| TEST-FE-2851, 2853 | `ledger/SpendingPage.test.tsx` | UX-45 |
| TEST-FE-2855 | `ledger/SpendingPage.test.tsx` | UX-45 |
| TEST-FE-2862 | `ledger/SpendingPage.test.tsx` | UX-45 |
| TEST-FE-2866, 2870 | `ledger/SpendingPage.test.tsx` | UX-45 |
| TEST-FE-2868 | `ledger/SpendingPage.test.tsx` | UX-45, UX-50 |
| TEST-FE-2885 | `ledger/SpendingPage.test.tsx` | UX-46 |
| TEST-FE-2890 | `ledger/SpendingPage.test.tsx` | UX-10, UX-11 |
| TEST-FE-2905 | `ledger/SpendingPage.test.tsx` | UX-46 |
| TEST-FE-2774 | `shortstays/ShortStaysPage.test.tsx` | UX-04, UX-05 |
| TEST-FE-2830, 2832, 2834 | `shortstays/ShortStaysPage.test.tsx` | UX-45 |
| TEST-FE-2836, 2838, 2840, 2842, 2844, 2846 | `shortstays/ShortStaysPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2775 | `letters/LettersPage.test.tsx` | UX-04, UX-16 |
| TEST-FE-2776 | `shell/pageHeaderRule.test.tsx` | UX-19 |
| TEST-FE-2777 | `payments/ReceivePayment.test.tsx` | UX-10 |
| TEST-FE-2791 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2917 | `payments/ReceivePayment.test.tsx` | UX-46 |
| TEST-FE-2919 | `payments/ReceivePayment.test.tsx` | UX-42, UX-46 |
| TEST-FE-2923 | `payments/ReceivePayment.test.tsx` | UX-45, UX-46 |
| TEST-FE-2925 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2927 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2933 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2935 | `payments/ReceivePayment.test.tsx` | UX-42, UX-45 |
| TEST-FE-2941 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2947 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2949 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2985 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2993 | `payments/ReceivePayment.test.tsx` | UX-45 |
| TEST-FE-2778 | `payments/PaymentsList.test.tsx` | UX-09, UX-10, UX-12 |
| TEST-FE-2888 | `payments/PaymentsList.test.tsx` | UX-10, UX-11 |
| TEST-FE-2951 | `payments/PaymentsList.test.tsx` | UX-45 |
| TEST-FE-2957, 2959 | `payments/PaymentsList.test.tsx` | UX-45 |
| TEST-FE-2979, 2981, 2983 | `payments/PaymentsList.test.tsx` | UX-45 |
| TEST-FE-2989, 2991 | `payments/PaymentsList.test.tsx` | UX-45 |
| TEST-FE-2997, 2999, 3001 | `payments/PaymentsList.test.tsx` | UX-45 |
| TEST-FE-2995 | `payments/PaymentsBatch.test.tsx` | UX-42, UX-45 |
| TEST-FE-3017 | `payments/receiptBuilding.test.tsx` | UX-42, UX-45 |
| TEST-FE-2800, 2802 | `reports/RegisterView.test.tsx` | UX-50 |
| TEST-FE-2804 | `customers/CustomersPage.test.tsx` | UX-50 |
| TEST-FE-3026 | `settings/UnitSetupTab.test.tsx` | UX-60 |
| TEST-FE-1920 | `shell/layouts.test.tsx` | UX-29, UX-30 |
| TEST-FE-1940 | `shell/layouts.test.tsx` | UX-21, UX-22, UX-23, UX-24 |
| TEST-FE-1916 | `shell/tableFit.test.ts` | UX-31 |
| TEST-FE-1076 | `shell/buttons.test.ts` | UX-14, UX-18, UX-43 |
| TEST-FE-2562 | `shell/destructiveButtons.test.tsx` | UX-11 |
| TEST-FE-2563 | `shell/screenWidths.test.tsx` | UX-39 |
| TEST-FE-2564 | `shell/corners.test.tsx` | UX-38 |
| TEST-FE-2565 | `shell/textSizes.test.tsx` | UX-36 |
| TEST-FE-2566 | `shell/textContrast.test.tsx` | UX-43, UX-48 |
| TEST-FE-2792 | `shell/textContrast.test.tsx` | UX-42 |
| TEST-FE-2569 | `shell/errorSummary.test.tsx` | UX-46 |
| TEST-FE-2934 | `shell/errorSummary.test.tsx` | UX-42, UX-46 |
| TEST-FE-2612 | `ledger/BankCashPage.test.tsx` | UX-09 |
| TEST-FE-2819 | `ledger/BankCashPage.test.tsx` | UX-45 |
| TEST-FE-2854 | `ledger/BankCashPage.test.tsx` | UX-45 |
| TEST-FE-2856 | `ledger/BankCashPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2880 | `ledger/BankCashPage.test.tsx` | UX-45 |
| TEST-FE-2882 | `ledger/BankCashPage.test.tsx` | UX-45 |
| TEST-FE-2903 | `ledger/BankCashPage.test.tsx` | UX-46, UX-50 |
| TEST-FE-2921 | `ledger/BankCashPage.test.tsx` | UX-46 |
| TEST-FE-2858 | `ledger/FixedAssetsPage.test.tsx` | UX-45 |
| TEST-FE-2860 | `ledger/FixedAssetsPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2864 | `ledger/FixedAssetsPage.test.tsx` | UX-45 |
| TEST-FE-2887 | `ledger/FixedAssetsPage.test.tsx` | UX-46 |
| TEST-FE-2872, 2874 | `ledger/notKnownKept.test.tsx` | UX-42, UX-45 |
| TEST-FE-2876 | `ledger/notKnownKept.test.tsx` | UX-45 |
| TEST-FE-2878 | `ledger/notKnownKept.test.tsx` | UX-42, UX-45 |
| TEST-FE-2892 | `ledger/notKnownKept.test.tsx` | UX-10, UX-11 |
| TEST-FE-2893 | `ledger/notKnownKept.test.tsx` | UX-45 |
| TEST-FE-2869 | `ledger/OpeningPage.test.tsx` | UX-45 |
| TEST-FE-2883 | `ledger/OpeningPage.test.tsx` | UX-46 |
| TEST-FE-2889 | `ledger/LedgerPage.test.tsx` | UX-46 |
| TEST-FE-2891 | `ledger/LedgerPage.test.tsx` | UX-45 |
| TEST-FE-2907 | `ledger/LedgerPage.test.tsx` | UX-46 |
| TEST-FE-2898 | `ledger/budgetSendWords.test.tsx` | UX-57 |
| TEST-FE-2786 to 2790 | `invoices/InvoicesPage.test.tsx`, `invoices/LateChargeCard.test.tsx`, `leases/LeasesPage.test.tsx`, `letters/LettersPage.test.tsx`, `utilities/UtilitiesPage.test.tsx` | UX-15 |
| TEST-FE-3046, 3048 | `utilities/UtilitiesPage.test.tsx` | UX-42 |
| TEST-FE-3005 | `leases/LeasesPage.test.tsx` | UX-45 |
| TEST-FE-3007 | `moveout/MoveoutPage.test.tsx` | UX-45 |
| TEST-FE-3011 | `parking/ParkingPage.test.tsx` | UX-45 |
| TEST-FE-3013 | `units/UnitsPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-3019 | `units/UnitsPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-3021 | `units/UnitsPage.test.tsx` | UX-45 |
| TEST-FE-3023 | `units/UnitsPage.test.tsx` | UX-45 |
| TEST-FE-3025 | `units/UnitsPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-3027 | `units/UnitsPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-3029 | `units/UnitsPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-3031 | `units/UnitsPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-3033 | `units/UnitsPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-3015 | `parking/ParkingPage.test.tsx` | UX-42, UX-45 |
| TEST-FE-2955 | `invoices/LateChargeCard.test.tsx` | UX-45 |
| TEST-FE-2969, 2971 | `invoices/LateChargeCard.test.tsx` | UX-42, UX-45 |
| TEST-FE-2610, 2630 | `shell/AppShell.test.tsx` | UX-05 |
| TEST-FE-3009 | `shell/buildingRead.test.tsx` | UX-42, UX-45 |
| TEST-FE-2827, 2831 | `shell/dialogBack.test.tsx` | UX-45 |
| TEST-FE-3028, 3030 | `shell/dialogFocus.test.tsx` | UX-42 |
| TEST-FE-2964, 2966, 2968 | `shell/slowDevice.test.tsx` | UX-45 |
| TEST-FE-2972 | `shell/slowDevice.test.tsx` | UX-42, UX-45 |
| TEST-FE-2974, 2976 | `shell/slowDevice.test.tsx` | UX-45 |
| TEST-FE-2988 | `shell/slowDevice.test.tsx` | UX-42, UX-45 |
| TEST-FE-2990 | `shell/slowDevice.test.tsx` | UX-45 |
| TEST-FE-2992 | `shell/slowDevice.test.tsx` | UX-45 |
| TEST-FE-3006 | `shell/slowDevice.test.tsx` | UX-45, UX-46 |
| TEST-FE-3036, 3038, 3040, 3042, 3044 | `shell/slowDevice.test.tsx` | UX-45, UX-46 |
| TEST-FE-2998 | `joint/JointInspections.test.tsx` | UX-45 |
| TEST-FE-3004 | `joint/StartMessages.test.tsx` | UX-42, UX-45 |
| Screen checks 1 to 4 and 8 | `e2e/screens.spec.ts` | UX-19, UX-41, UX-27, UX-15, UX-36, UX-47 |
| Screen check 14 (the HR overview in English and Khmer: the section cards in two equal columns from 1024 px and one under it, the cards of one row at one height, no capitals and no letter spacing on the card titles and labels) | `e2e/screens.spec.ts` | UX-33, UX-37 |
| Screen check 15 (the top row of the five Attendance cards in English and Khmer: the title and the note under it inside the card, the controls at the right from 640 px and on the title's line from 1024 px, the shift switch on a row of its own) | `e2e/screens.spec.ts` | UX-34 |
| Screen check 16 (Supplier bills at 390×844, in English, opened after Expense requests: Back, pressed twice while a payment is being saved, and then a Back of two steps at once, leave the Pay dialog and the address as they are; after a 503 the dialog says it is not known if this was saved and to press the same button again, its Pay button is on, and Back closes it with the address still Supplier bills; one last Back goes to Expense requests) | `e2e/screens.spec.ts` | UX-45 |
| Screen check 17 (Expense requests at 390×844, in English: a new request is saved with no Back pressed; the form closes and the request's own page shows, with its address; then one Back goes to the list, and the form does not come back) and check 17b (the same save with the length of the browser history held at 1, so that the form takes the new address for a Back: it ends on the list, which shows that check 17 can fail) | `e2e/screens.spec.ts` | UX-45 |
| Screen check 30 (two windows at 1440×900, in English and by keyboard: the confirm step of Receive payment, where every control goes off while the press runs, and the Start window of a Joint Inspection, with made-up data, where the search box stays on; while the answer is held the focus is in the window, Tab and Shift+Tab, three times each, stay inside, and Enter and Space send nothing; after a 503 the focus is still in the window and Shift+Tab stays inside, in Receive payment on its main button; one request was sent in all) | `e2e/screens.spec.ts` | UX-42 |
| Screen check 9 (one page header, one `<h1>`, nothing of the page above the header) | `e2e/screens.spec.ts` | UX-01, UX-08 |
| Screen check 10 (one title line: the title at one height with or without a line under it, with or without buttons and on a record page; a button beside the title centred on its line; Back above the title) | `e2e/screens.spec.ts` | UX-01, UX-02 |
| Screen check 13 (the Supplier bills table at 1440×900 and 1366×768, in English and Khmer: the table is not wider than its box and all seven columns show, uncut) | `e2e/screens.spec.ts` | UX-47 |
| Screen check 21 (a supplier bill that waits for the Owner, on Supplier bills at 1440×900, 1366×768 and 390×844, in English and Khmer: it is the first row of Still to pay, with seven cells, no button and its mark whole; an expense paid at once is not there; the three cards stay the same; on a desktop window the table is not wider than its box, and on a phone the page does not slide sideways) | `e2e/screens.spec.ts` | UX-45, UX-47 |
| Screen check 22 (the tables of Expenses, Fixed assets and Budget vs actual at 1440×900 and 1366×768, in English and Khmer: the table is not wider than its box, every heading and cell shows, and nothing is taken away) | `e2e/screens.spec.ts` | UX-47 |
| Screen check 28 (the tables of Buildings and of Unit features on Settings, Unit setup, with made-up data, at 320×568, 360×740, 390×844, 768×1024, 1024×768 and 1440×900, in English, at 390×844 and 1440×900 also in dark: each step is a sign of 22 px with no border and no fill in a press area of 44 × 44 px, a row is at least 48 px high and the signs do not make it higher, the column names are 14 px and stand at the top, Tab reaches each sign and its ring shows, and the page is not wider than the window) | `e2e/screens.spec.ts` | UX-42, UX-60, UX-71, UX-73 |
| Screen check 24 (Receive payment at 390×844 and 1440×900, in English: after a 503 and Cancel in the confirm step, the whole warning that a payment may be saved is inside the window and under the top bar, and nothing covers it) | `e2e/screens.spec.ts` | UX-42, UX-45 |
| Screen check 25 (Units at 1440×900 and 390×844, in English, with two made-up buildings: after the list of buildings could not be loaded, the open menu shows the notice, and New Unit shows the Building box with a notice and Retry) | `e2e/screens.spec.ts` | UX-45 |
| Screen check 27 (the page of one made-up Unit at 1440×900 and 390×844, in English: after the read of the Unit failed with 500, the page says that the Unit could not be loaded, and not that it was not found; Retry is in view with nothing over it, and the page is not wider than the window) | `e2e/screens.spec.ts` | UX-45 |
| Screen check 18 (a table that scrolls keeps its column headings at the top, with nothing over them, and each row name in its own row: Budget, Chart of accounts, the Weekly plan, the Month summary and the Utilities readings of all months on a computer, Balance sheet and Cash flow on a phone, and every other recorded screen in English at 1440×900 and 390×844; Budget slid sideways at 1440×900, 768×1024 and 390×844, in English, in Khmer and in dark, and as a budget that can be edited: "Account", the account names and the section names stay at the left, and a name that is a button is at least 44 px high) | `e2e/screens.spec.ts` | UX-47 |
| Screen check 19 (the amounts in the value lists of Bank and cash and Month end at 390×844, 1024×768 and 1440×900, and in the rows of Books check at 390×844, in English, in Khmer and in dark, in dark not at 1024×768: each amount on one line with its minus and its currency sign, at the right edge of its list or row, clear of its label and inside its card; a record number in a list on one line; Bank and cash also with a ticked deposit, a riel difference and a matched riel account, Month end also with a loss) | `e2e/screens.spec.ts` | UX-49 |
| Screen check 20 (Budget as a budget that can be edited, at 1440×900 and 390×844, in English, in Khmer and in dark: after an amount of one account is changed in its dialog, the page shows the warning that the amounts are not sent, does not say that they are saved, and is not wider than the window) | `e2e/screens.spec.ts` | UX-45 |
| Screen check 5b (every card grid on every screen at every size, the head-only screens included: 4 a row from 920 px of its own width and 2 under it, each card one quarter of the grid from 920 px and one half under it, the last row at the left, one card width and height), check 12 (Home with 16 cards, in English and Khmer) and check 12b (a stretched card is caught by check 5b) | `e2e/screens.spec.ts` | UX-21, UX-22, UX-23 |

TEST-FE-1933 has changed with underline tabs: it held the boxed sub-tabs of 12/11/2026 and
now holds UX-16. The phone look of the Settings and Users and access sub-tabs as boxes, two
in a row (owner 13/11/2026, Administration review fix 9), is replaced by UX-16: one row of
underline tabs that slides sideways. TEST-FE-1940 and screen check 5 have changed with
`CardGrid`: check 5 no longer measures a card grid, where one card may be alone in the last
row (UX-22).

## Proposed tests

Proposed only, but for three parts of P1. The page-header part is TEST-FE-2770 (DL-389). Its
list holds three Ledger files, each for one `ui-head` row that is a card's title row and
moves with the number cards. The card-grid part (`ui-kpis`, `hr-ov-tiles`) is TEST-FE-2780.
Its list holds the three HR files with the "Today" tiles until they move to `CardGrid`.
The sub-tab part (`ui-subtabs`) is TEST-FE-2784. It has no list: no screen file outside
`shell/` writes the class, and no stylesheet outside `shell/` styles the sub-tab row.

| Test | What fails it | Rules |
|---|---|---|
| P1 | A screen file outside `shell/` that uses `PageHead` or `TabHead`, writes an `<h1>`, or writes one of the classes `ui-kpis`, `ui-head`, `shell-head`, `ui-subtabs`, `hr-ov-tiles`. It starts with a list of today's files, and the list may only get shorter. | UX-01, UX-04, UX-06, UX-20, UX-25, UX-33 |
| P2 | A `PageHeader`, `PanelHeader` or `Dialog` with two filled buttons; a filled button that is not the last; a red button that has a filled button in its row and anything but a dialog's Cancel to its left; or a dialog with a red last button and a first button that is not Cancel. | UX-09, UX-10, UX-12 |
| P3 | A `CardGrid` that is not 4 columns from 920 px of its own width and 2 under it, that has a rule for 3 or 5, whose cards differ in width or height, or that puts a number under its label when it fits beside it. It runs in a browser, in Khmer. | UX-21 to UX-24, UX-27 |
| P4 | A gap, padding or margin in the CSS that is off the scale. | UX-35 |
| P5 | A colour typed as a number outside the settings, or `text-transform: uppercase` or letter spacing on a label other than the DEVELOPMENT mark. | UX-37, UX-40 |
| P6 | A CSS rule under `body.ui-fit` that names the page head. | UX-03, UX-32 |
| P7 | A boxed button row that holds links or tabs, or a `SubTabs` without the underline look. | UX-16, UX-17 |
| P8 | The screen check run again in dark, for every screen, and in Khmer while the language switch is on. | UX-47, UX-48 |
| P9 | A number card with a colour while its number is 0, or a colour on a card that is not a warning. | UX-25, UX-26 |

The page-header part, the card-grid part and the sub-tab part of P1 are built. The
card-grid part stops a page from building its own card grid again; the sub-tab part stops
a page from giving its tab row a look of its own.

# 6. Changing the standard

1. A rule changes only by a decision-log entry. The entry and the edit to this file are
   in the same commit.
2. A page that needs something this file does not cover stops. Ask the owner, add the
   rule here with its entry, then build it in a shared component.
3. Never a one-off. A layout that one page needs is a shared component with a rule, or
   it is not built.
4. A rule that replaces a rule in `006`, in the review form or in a test names what it
   replaces, and that file changes in the same commit or in the pull request that
   builds the rule.
