# 10 UI standard audit

Date: 08/12/2026. Branch `docs/ui-standard`, from `implementation/foundation` at `2448fed0`.

This is phase 1 of the UI standard: what the code does today, before any rule is
written. It changes no code. The standard itself (`docs/UI_STANDARD.md`) is phase 2.

How it was made: the code was read, not the running app. No screen was opened and no
test was run. The page table comes from a search of every screen file for the shared
parts and from reading each page's header call.
Line numbers are those of commit `2448fed0`.

## 1. Counts

| What | Count |
|---|---|
| Screen files (`frontend/src/**/*.tsx`, tests left out) | 238 |
| Files that use `PageHead` (`shell/pageHead.tsx`) | 51 |
| Files that use `PageHeader` (`shell/layouts.tsx`) | 19 |
| Files that use `TabHead` (`shell/layouts.tsx`) | 4 |
| Files that use `PageHeader` or `TabHead` | 23 |
| Files that use both `PageHead` and `PageHeader` or `TabHead` | 6 |
| Files that use `CardGrid` | 2, both Home (`home/HomeScreen.tsx`, `home/OwnerMoney.tsx`) |
| Files that build their own `.ui-kpis` grid | 20 |
| Files that use `DetailLayout` | 3 (`InvoiceDetail`, `LeaseDetail`, `ReceiptPage`) |
| Files that use `FormLayout` | 2 (`LeaseForm`, `ReceivePayment`) |
| Files that use `ListLayout` | 0 |
| Page ids in `shell/navigation.ts` | 55, plus My account |
| Shapes of the shell's page head | 3 (see section 3) |
| Looks of a tab row | 4 (see section 3) |
| Looks of a number card | 3, plus 2 one-page looks (see section 5, finding 5) |

The six files that use both header parts: `hr/PayrollPage.tsx`,
`problems/ProblemReportsPage.tsx`, `reports/ReportsPage.tsx`,
`shortstays/ShortStaysPage.tsx`, `utilities/MetersTab.tsx`, `utilities/UtilitiesPage.tsx`.

## 2. Page table

Words used in the table:

- **PH**: `PageHead`. The shell (`shell/AppShell.tsx`) draws the title; the page sends
  its sub-line and buttons into the shell's head.
- **PHr**: `PageHeader`. The page draws its own head; the shell draws none.
- **TH**: `TabHead`. The page's own tab row is the head; the title is for screen readers
  only and the sub-line is hidden.
- **Head A**: the shell's plain head. Title, sub-line under it, buttons at the right
  (`AppShell.tsx:873-881`).
- **Head B**: head A with the menu item's name as the title and the shell's tab row
  under it (`AppShell.tsx:500-501`, `883`; DL-341, DL-348).
- **Head C**: the shell's tab row is the head. The title is for screen readers only,
  the sub-line is hidden, and the buttons sit at the right end of the tab row
  (`AppShell.tsx:77-93` `TABBED_HEAD`, `817-871`).
- **under\***: the sub-line is under the title, but beside it when the fitted look is
  on (section 5, finding 1).
- **Card A, B, C**: the number-card looks of finding 5.
- **filled**: the filled green main button (`ui-btn primary`). **plain**: an outline
  button (`ui-btn`). **red**: `ui-btn danger`.

### Menu pages

| Page | File | Header | Sub-line | Buttons, main button | Tabs | Filters | Card grid | Number cards |
|---|---|---|---|---|---|---|---|---|
| Home | `home/HomeScreen.tsx` | PHr | none | Title line, right. Filled first, then plain | none | none | `CardGrid` × 3 | A |
| Payments | `payments/PaymentsList.tsx` | PH, head A | none; the period switch takes its place, beside the title | Right. One filled | none | Period switch in the head; filter row above the cards; switch in the list bar | own `.ui-kpis` | A |
| Invoices | `invoices/InvoicesList.tsx` | PH, head C | sent, hidden | Right end of tab row. One filled | Shell tab row, underline | Filter row and switch above the table | own `.ui-kpis` | A |
| Quotations | `quotations/QuotationsPage.tsx` | PH, head C | sent, hidden | Right end of tab row. One filled | Shell tab row, underline | List bar | own `.ui-kpis` | A |
| Utilities | `utilities/UtilitiesPage.tsx`, `MetersTab.tsx` | TH + PH | sent, hidden | Right end of tab row. Readings: one plain. Meters: one filled | In-page links, underline | Filter row and switch | Meters: own `.ui-kpis` | A |
| Approvals | `approvals/ApprovalsPage.tsx` | none | none | None in the head | none | List bar | own `.ui-kpis` | A |
| Viewing requests | `telegram/VisitRequestsPageView.tsx` | PH, head A | under\* | None in the head | none | List bar | own `.ui-kpis` | A |
| Long stays: Reservations | `reservations/ReservationsList.tsx` | PH, head C | sent, hidden | Right end of tab row | Shell tab row, underline | List bar | own `.ui-kpis` | A |
| Long stays: Leases | `leases/LeasesList.tsx` | PH, head C | sent, hidden | Right end of tab row. One filled | Shell tab row, underline | List bar | own `.ui-kpis` | A |
| Long stays: Move-outs | `moveout/MoveoutPage.tsx` | PH, head C | sent, hidden | None | Shell tab row, underline | List bar | own `.ui-kpis` | A |
| Short stays (3 tabs) | `shortstays/ShortStaysPage.tsx` | TH + PH | sent, hidden | Right end of tab row. One filled | In-page links, underline | Filter rows and two switches | none | none |
| Notices | `letters/LettersPage.tsx`, `GuestNotices.tsx` | PH, head A | under\* | None in the head | In-page links, underline, under the head | List bar | own `.ui-kpis` × 2 | A |
| Customers | `customers/CustomersList.tsx` | PH, head A | under\* | Right. One filled | none | Filter row, list bar | own `.ui-kpis` | A |
| Units | `units/UnitsList.tsx` | PH, head A | under\* | Right. One filled | none | Filter row, switch, list bar | own `.ui-kpis` | A |
| Parking | `parking/ParkingPage.tsx` | PH, head A | under\* | Right. One filled | none | Filter row, list bar | own `.ui-kpis` | A |
| Inspections | `inspections/InspectionsPage.tsx` | PH, head A | none (empty) | Right. One filled | `SubTabs` box (button-group look) | Switch | none | none |
| Problem reports | `problems/ProblemReportsPage.tsx`, `MonthlyReport.tsx` | TH + PH | sent, hidden | Right end of tab row. One filled. Monthly report: a month list in the buttons' place | In-page links, underline | Filter row and switch | Monthly report: own `.ui-kpis` | A, own markup |
| Products, Stock movements, Storage locations | `products/ProductsPage.tsx` | PH, head C | none | Right end of tab row. Stock: filled first, then two plain | Shell tab row, underline | Filter row and switch | none | none |
| Ledger: Overview | `ledger/OverviewPage.tsx` | PH, head A | under | None | none | none | own cards | own look |
| Money in and out: Bank and cash | `ledger/BankCashPage.tsx` | PH, head B | under\* | Right. Filled first, then two plain | Shell tab row, underline | Switch | none | none |
| Money in and out: Expense requests | `ledger/RequestsTab.tsx` | PH, head B | under\* | Right. Plain first, filled last | Shell tab row, underline | none | own `.ui-kpis` | A |
| Money in and out: Expenses | `ledger/ExpensesTab.tsx` | PH, head B | under\* | Right. One filled | Shell tab row, underline | none | none | none |
| Money in and out: Supplier bills | `ledger/BillsTab.tsx` | PH, head B | under\* | Right. One filled | Shell tab row, underline | none | own `.ui-kpis` | A |
| Financial reports: Financial statements | `ledger/LedgerPage.tsx:1770` | PH, head B | under\* | List: none. One report: three plain | Shell tab row, underline | List: none. One report: month and date boxes in a row under the head (`LedgerPage.tsx:1814-1870`) | none | none |
| Financial reports: Budget | `ledger/BudgetPage.tsx` | PH, head B | under\* | None in the head | Shell tab row, underline | Switch | none | none |
| Month end: Month-end close | `ledger/MonthEndPage.tsx` | PH, head B | under\* | None in the head | Shell tab row, underline | none | none | none |
| Month end: Needs check | `ledger/LedgerPage.tsx:664` | PH, head B | under\* | None | Shell tab row, underline | none | none | none |
| Month end: Books check | `ledger/BooksCheckPage.tsx` | PH, head B | under\* | None in the head | Shell tab row, underline | none | none | none |
| Month end: Books reconciliation | `ledger/LedgerPage.tsx:1969` | PH, head B | under\* | None | Shell tab row, underline | none | none | none |
| Accounting: Journal entries | `ledger/LedgerPage.tsx:299` | PH, head B | under\* | None | Shell tab row, underline | A month box in a row at the top of the card (`LedgerPage.tsx:315-320`) | none | none |
| Accounting: Chart of accounts | `ledger/ChartPage.tsx`, `LedgerPage.tsx:1242` | PH, head B | under\* | None | Shell tab row, underline | List: none. One account: two date boxes (`LedgerPage.tsx:1389-1399`) | none | none |
| Accounting: Fixed assets | `ledger/FixedAssetsPage.tsx` | PH, head B | under\* | Right. One filled | Shell tab row, underline | none | none | none |
| Accounting: Opening balances | `ledger/OpeningPage.tsx` | PH, head B | under\* | None in the head | Shell tab row, underline | none | none | none |
| HR overview | `hr/HrOverviewPage.tsx` | PH, head A | under | Right. One plain, no filled | none | none | own grid `.hr-ov` | C |
| Employees | `hr/EmployeesPage.tsx` | PH, head A | under\* | Right. One filled | none | Switch in the card's top row | none | none |
| Salary loans | `hr/LoansPage.tsx` | PH, head A | under\* | Right. One filled | none | none | none | none |
| Payroll | `hr/PayrollPage.tsx` | PH, head A | under\* | None in the head | none | none | none | none |
| Attendance | `hr/AttendancePage.tsx` | PH, head A | under\* | None | Five views as a button group | Title, day buttons and shift switch in one row | own `.hr-ov-tiles` | C |
| AI team | `aioffice/AiOfficePage.tsx`, `AiTeam.tsx` | PH, head A | under\* | None in the head | none | Filter row and switch | own `.ui-kpis` | own look |
| AI Manager, Tenant helper, Front desk AI, Accountant AI | `aistaff/AiStaffPage.tsx` | PHr, with a picture | under | Right: a status word and an On/Off switch | `SubTabs` box (button-group look) | Filter row on the history tab | none | none |
| Reports | `reports/ReportsPage.tsx` | PH, head A | under | None | none | none | none | none |
| Audit log | `history/HistoryPage.tsx` | PH, head A | under\* | Right. One plain | none | Filter form and switch | none | none |
| Telegram (6 tabs) | `telegram/*.tsx` | PH, head C; Notices: none | sent, hidden | Right end of tab row. FAQ: one filled | Shell tab row, underline | List bar | Health: own `.ui-kpis` | B |
| Users and access | `settings/SettingsPage.tsx:650` | TH | none | None in the head | `SubTabs` box as the head | none | none | none |
| Settings | `settings/SettingsPage.tsx:620` | TH | none | None in the head | In-page links, underline; a `SubTabs` box inside two tabs | none; Unit setup has one switch (`settings/UnitSetupTab.tsx:749`) | none | none |
| My account | `App.tsx:2211` | own markup: older classes (`workspace-panel`, `workspace-heading`) and its own `<h2>` title (`App.tsx:2215-2217`) | none | None in the head. Buttons in its cards have no button class (`App.tsx:2247`) | none | none | none | none |

### Record pages

| Page | File | Header | Sub-line | Buttons, main button | Layout |
|---|---|---|---|---|---|
| Unit | `units/UnitDetail.tsx:532` | PHr | under | Right. Filled first | own |
| Customer | `customers/CustomerDetail.tsx:339` | PH with its own title row | under its own title | Right. Filled first | own |
| Reservation | `reservations/ReservationDetail.tsx:242` | PHr | under | Right. Filled first | own |
| Lease | `leases/LeaseDetail.tsx:674` | PHr | under | Right. Filled first, red third | `DetailLayout` |
| New lease | `leases/LeaseForm.tsx:879` | PHr | under | None in the head | `FormLayout` |
| Move-out | `moveout/MoveoutPage.tsx:1195` | PH with its own title row | under its own title | Right | own |
| Invoice | `invoices/InvoiceDetail.tsx:499` | PHr | under | Right. Filled first; red buttons after the plain ones | `DetailLayout` |
| New invoice | `invoices/CreateInvoice.tsx:747` | PHr | under | None in the head | own `ui-split` |
| Quotation | `quotations/QuotationDetail.tsx:242` | PHr | under | Right. Filled first | own |
| New quotation | `quotations/NewQuotation.tsx:402` | PHr | under | None in the head | own `ui-split` |
| Receipt | `payments/ReceiptPage.tsx:515` | PHr | under | Right. Two plain, red last, no filled | `DetailLayout` |
| Receive payment | `payments/ReceivePayment.tsx:715` | PHr | under | None in the head | `FormLayout` |
| Meter | `utilities/MetersTab.tsx:519` | PHr | under | Right. Working: two plain. Broken: one filled | own |
| Problem report | `problems/ProblemReportDetail.tsx:349` | PHr | under | Right | own |
| New problem report | `problems/NewProblemReport.tsx:325` | PHr | none | None in the head | own form |
| Joint inspection | `joint/JointInspectionForm.tsx:270` | PHr | under | Right. One plain | own |
| Short-stay booking | `shortstays/BookingDetail.tsx:245` | PH with its own title row | under its own title | None in the head | own |
| New booking | `shortstays/NewBooking.tsx:672` | PH with its own title | under its own title | None in the head | own |
| Expense request | `ledger/RequestDetailView.tsx:154` | PH with its own title row | under its own title | Right. The list of buttons is drawn in reverse order | own |
| Employee | `hr/EmployeeView.tsx:251` | PHr | under | Right. Plain, then red, no filled | own, `SubTabs` box, C tiles |
| Payroll month | `hr/PayrollPage.tsx:568` | PHr | under | Right. To send: plain, then filled (last). To approve: filled (first), then plain | own |
| One report | `reports/ReportsPage.tsx:568`, `:213` | PHr with Back and a badge | under | None | own, filter row under the head |

## 3. The two header components

### What each does

| | `PageHead` (`shell/pageHead.tsx`) | `PageHeader` (`shell/layouts.tsx:30-103`) | `TabHead` (`shell/layouts.tsx:110-150`) |
|---|---|---|---|
| Who draws the title | The shell, from the page's name | The page (`title`) | The page; for screen readers only |
| Sub-line | `sub`, or the first child | `summary`, under the title | Hidden |
| Buttons | `actions`, or the other children | `actions`, right of the title | At the right end of the tab row |
| Back link | none | `back`, above the title | none |
| Status badge | none | `badge`, beside the title | none |
| Picture | none | `lead`, left of the title | none |
| Number font for the title | none | `numeric` | none |
| Tabs | The shell's tab row (head B or C) | none; the shell draws no tab row | `tabs`, any markup |
| How it reaches the screen | Moves its parts into the shell's head (a portal). Draws a plain `.ui-head` row when there is no shell head | Draws in place and tells the shell to draw no head | Draws in place, tells the shell to draw no head, and gives the page below it a new place for its buttons |
| Checks its input | No. Children are any markup | Yes. Named parts only | Partly. `tabs` is any markup |
| Tests | TEST-FE-2610, 2611, 2640 (by page) | TEST-FE-1917, 1918, 1919 | none of its own |

### Who uses which

- `PageHead`: 51 files. Every list page, every Ledger page, every HR list page, every
  Telegram page.
- `PageHeader`: 19 files. Home, the four AI pages, and most record and form pages.
- `TabHead`: 4 files. Utilities, Short stays, Problem reports, Settings (with Users and
  access).
- Five record pages use `PageHead` and put their own `<h2>` title row inside it:
  Customer, Move-out, Short-stay booking, New booking and Expense request. They get the
  record look without `PageHeader`.

### Why the pages drifted

1. `PageHead` takes any children. A page can send a switch as the sub-line (Payments),
   a month list as the buttons (Monthly report), or a second title (five record pages).
2. The shell has three head shapes (A, B, C), picked by a list of page ids in
   `AppShell.tsx:77-93`. A new page gets a shape by being added to that list or not.
3. The fitted look changes the head of a list page when its table has rows (finding 1).
4. `PageHeader` was built in round 5 "then every page moves onto" it
   (`layouts.tsx:1-8`). Only 19 files moved.

### What merging them into one would take

1. Give `PageHeader` a `tabs` part, drawn under the title row. `TabHead` then becomes
   `PageHeader` with `tabs` and is removed.
2. Move the shell's tab row for menu items with tabs into that `tabs` part, so one
   component draws every tab row. The three head shapes become one.
3. Move the 51 `PageHead` files onto `PageHeader`: `sub` becomes `summary`, the buttons
   become `actions`, the title is `pageName(page, language)`.
4. Take the title, sub-line and buttons out of `AppShell.tsx:817-881`, and remove
   `PageHeadContext`'s `sub` and `actions`.
5. Remove the CSS that belongs to the old shapes: `.shell-head*` (`shell.css:768-910`,
   `1393-1560`), `.ui-head` (`screens.css:39-57`), the `.ui-headseg` rules, and the
   fitted look's head rules (`screens.css:909-918`, `974-987`).
6. Update the tests that read the shell's head: TEST-FE-2610, 2611, 2612, 2630, 2640
   and the `App.test.tsx` and `AppShell.test.tsx` cases that look for `#page-title` in
   `.shell-head`.
7. Do it one menu group at a time, each with the screen check at all sizes.

This is code work for later pull requests. This audit changes nothing.

### Recommendation: keep `PageHeader`

- It already holds every part a head needs: Back, title, badge, sub-line, buttons,
  picture.
- Its parts are named, so a page cannot send a switch as the sub-line or a second
  title. That closes cause 1.
- It draws in the page, not through a portal into the shell. One place to read, one
  place to test.
- It has its own tests (TEST-FE-1917 to 1919).
- Round 5 already chose it.

What `PageHead` does that must be kept: a page that is hidden draws no head. `PageHeader`
already does this for its own head (`layouts.tsx:58-67`).

## 4. Existing rules

### `docs/006_UI_SPECIFICATION.md`

| Rule | In one line | State |
|---|---|---|
| UI-007 keyboard, focus, labels | All work by keyboard, visible focus, labels | Holds in code for focus (`shell.css:1034`); not checked page by page here |
| UI-007 (DL-107) button look | Light green fill for every button | Replaced by a later decision (DL-309) |
| UI-007 (DL-308) text sizes | 12 px English, 13 px Khmer, 7 sizes | Holds in code (TEST-FE-2565) |
| UI-007 (DL-308) no state by colour alone | Words with every colour | Holds in code for the booking bars; not checked elsewhere here |
| UI-007 (DL-308) red destructive buttons | Delete, end and undo buttons are red | Holds in code (TEST-FE-2562) |
| UI-007 (DL-309) one filled button per area | Only the main action is filled | Holds on every head read: none shows two filled buttons at once. Not the same everywhere: "Add employee" is filled on Employees (`hr/EmployeesPage.tsx:185`) and plain on HR overview (`hr/HrOverviewPage.tsx:660`) |
| UI-007 (DL-309) button contrast | 4.5:1 words, 3:1 edge, light and dark | Holds in code (TEST-FE-1076) |
| UI-012 Loading | A visible loading state that keeps the page's shape | Holds in part: the head shows while a page loads; a shared `Skeleton` exists (`shell/ui.tsx:724`) but pages mostly show a line of text |
| UI-013 Empty | Says what the list is; no false zero | Not checked here |
| UI-014 Error | Safe summary, retry | Not checked here |
| UI-015 Conflict | Says the data changed, reloads | Not checked here |
| UI-016 Forbidden | Says no permission | Not checked here |
| UI-017 Success | Names the record made | Not checked here |
| UI-018 Tables | Paging, sorting, kept filters | Not checked here |
| UI-019 Filters | Only approved fields | Not checked here |
| UI-020 Money columns | Right-aligned, currency shown | Holds in the shared styles (`.ui-num`, `screens.css:4-7`); not checked table by table |
| UI-023 Dashboard cards | The list of cards; each links to its list and gives its as-of time | Replaced in part by later decisions: DL-079 (eight cards in two rows) and then the owner's list of 12/11/2026 (`home/HomeScreen.tsx:5-10`). "Each card links to its list" holds. "States the as-of time" on each card is broken: a card has a note only when it adds to the number |

The states UI-012 to UI-017 need their own page-by-page check. It is outside this audit.

### `02_DESIGN_V81_CHANGES.md`: rules still in force

| Rule (round) | State |
|---|---|
| One head row: title and sub-line left, buttons right (round 2) | Broken in code: three head shapes and the fitted look (finding 1) |
| Card grids: phone 2 per row, cards of one row share a height, labels 2 lines, notes 3 (round 3) | Holds in code (`screens.css:380-505`) |
| Card grids: desktop 4 per row, balanced (round 3) | Replaced by a later decision: 5 per row from 700 px (round 10, then every card row on 16/11/2026) |
| Outline buttons, one filled per area (round 3) | Recorded as DL-309; see above |
| List pages fit the screen from 1024 × 700; only the table scrolls (round 3) | Holds in code (`shell/tableFit.ts`). It also changes the head (finding 1) |
| Shared layouts; every page moves onto them (round 5) | Broken in code: 23 of the 68 files with a page head moved; `ListLayout` has no user; `CardGrid` only Home |
| `DetailLayout` 60/40, one column under 1024 px (round 5) | Holds where used (3 files) |
| `FormLayout`: fields left, summary right, two fields per row (round 5) | Holds where used (2 files) |
| "Manager only" is text beside a button, never inside (round 5) | Holds in code (screen check 4) |
| The screen check: overflow, 44 px, contrast, cut text, lone card, stacked tables (round 5) | Holds (`frontend/e2e/screens.spec.ts:50-266`) |
| Home: five cards per row from 700 px (round 10) | Holds in code. The `five` setting itself does nothing now: `CardGrid` adds the class `ui-five` (`layouts.tsx:298`) and no CSS rule names it; every card row gets five per row (`screens.css:457-478`) |
| 44 px for buttons, switches, tabs and number cards, also in the tighter look (round 12) | Holds in code (screen check 2) |
| Quiet motion and a press state (DL-267) | Holds in code (`shell/motion.css`) |
| Phone buttons: "Manager only" stays with its button; red destructive buttons (DL-277) | Holds in code (`layouts.tsx:163-185`, TEST-FE-2562) |

### Decision-log entries on layout or look

| DL | Rule in one line | State |
|---|---|---|
| DL-074 | WCAG 2.2 AA; phone, iPad both ways, desktop; dd/mm/yyyy dates | In force |
| DL-079 | Home has eight cards in two rows and a grouped to-do list | Replaced: the card list of 12/11/2026; the to-do list stays |
| DL-107 | A button never looks like a text box | In force; its button colours replaced by DL-309 |
| DL-267 | Quiet motion; a button shows it is pressed | In force |
| DL-277 | Phone: note with its button, red destructive buttons, Home buttons side by side | In force |
| DL-304 | The owner's answers on text sizes, corners, widths, booking colours, sign-in, form errors | In force |
| DL-305 | Each page names itself in the browser tab | In force (TEST-FE-2561) |
| DL-306 | Every destructive button is red | In force (TEST-FE-2562) |
| DL-308 | Records the UI-007 notes above | In force |
| DL-309 | Plain buttons are outline; one filled button per area | In force; says nothing on where the filled button sits (finding 2) |
| DL-311 | Phone under 640 px, tablet 640 to 1023 px, desktop from 1024 px; drawer at 1080 px; ten other widths allowed | In force (TEST-FE-2563) |
| DL-312 | Five corner sizes | In force (TEST-FE-2564) |
| DL-313 | Seven text sizes; 13 px smallest in Khmer | In force (TEST-FE-2565) |
| DL-314 | Every text colour 4.5:1 on every background, light and dark | In force (TEST-FE-2566) |
| DL-315 | The sign-in screen follows the device's dark setting | In force |
| DL-317 | A refused long form shows an error summary at its top | In force |
| DL-341 | Every Ledger page: title, one short line, buttons, tab row under them; one filled button | In force; the button order differs between two tabs (finding 2) |
| DL-348 | Where a tab row shows under the title, the title names the menu item | In force (TEST-FE-2630) |
| DL-349 | The Users tab shows its name once | In force |
| DL-355 | HR overview: Needs you 7 of 12 beside Today 5 of 12, then Pay and Coming up 6 and 6 | In force; it is finding 4 |
| DL-359 | Each HR page shows its title once, short line under it, button at the right | In force |
| DL-360 | The Employees list and an employee's page with six tabs | In force |
| DL-361 | The Attendance today count on top of the daily sheet | In force; it is part of findings 5 and 7 |
| DL-365 | AI history tables show the whole row | In force |
| DL-366 to DL-370 | The AI pages: a face, one status word, one page per AI with head and tabs | In force |
| DL-387 | A quieter frame: no spaced capitals, weight 500 titles, plain stat cards, grey pills for quiet states | In force; `hr/hr.css:393-394` still has spaced capitals (finding 6) |
| Owner 12/11/2026, no DL | Home cards five per row | In force until the standard replaces it |
| Owner 16/11/2026, no DL | Every card row five per row; the number at the top right of every card | In force; recorded only in code comments (`screens.css:449-456`, `ui.tsx:59-60`) |
| Owner 13/11/2026, no DL | The tab row is the head on Invoices, Long stays, Products and Telegram | In force; recorded only in code comments (`AppShell.tsx:818-822`) |

Three owner decisions on layout have no decision-log entry. The standard's entry should
name them.

### `AGENTS.md` lines 85 to 95

| Line | Rule | State |
|---|---|---|
| 86 | TypeScript strict mode | Not checked here |
| 87 | Avoid `any` | Not checked here |
| 88 | API access in a client layer | Not checked here |
| 89 | Loading, empty, success and error states | As UI-012 to UI-017 above |
| 90 | Validate forms before submission | Not checked here |
| 91 | Accessible labels and keyboard navigation | As UI-007 above |
| 92 | "Follow the existing design system" | Cannot be checked: no file says what the design system is. This is the gap the standard fills |
| 93 | No business logic that belongs on the backend | Broken once: Attendance works out "Not in yet" in the browser (finding 7) |

### `06_SCREEN_CHECKLIST.md`

A list of 22 yes or no questions for reviewing a screen (16/11/2026). The request for
this audit did not name it. It overlaps the standard: rule 11 (44 px), 15 (one filled
button), 18 (card grids: 4 per row from 1024 px, which the code no longer does) and 19
(the fitted list page). The standard should either replace it or point to it. See
question 9.

### Settings in the CSS (names only)

- **Colour** (`shell/shell.css:5-130`, light and dark): `--bg`, `--surface`,
  `--sunken`, `--input`, `--border`, `--border-strong`, `--text`, `--text-2`, `--muted`,
  `--heading`, `--link`, `--primary`, `--primary-hover`, `--primary-pressed`,
  `--on-primary`, `--accent`, `--accent-text`, `--focus`, `--hover`, `--selected`,
  `--ok`, `--ok-bg`, `--warn`, `--warn-bg`, `--err`, `--err-bg`, `--info`, `--info-bg`,
  `--scrim`, `--shadow`, `--btn-bg`, `--btn-hover`, `--btn-text`, `--btn-edge`,
  `--btn-shadow`, `--nav-bg`, `--nav-text`, `--nav-muted`, `--nav-hover`,
  `--nav-active-bg`, `--nav-active-text`.
- **Colour, one part each**: `--danger-pressed`, `--lift-shadow` (`shell/motion.css`);
  `--chart-1` to `--chart-8` (`reports/reports.css`); `--ss-*` booking colours
  (`shortstays/shortStays.css`); `--ai-manager`, `--ai-helper`, `--ai-desk`,
  `--ai-accountant` (`aistaff/aiStaff.css`); `--si-*`, the sign-in screen's own copy
  (`signin/signIn.css`); `--billing-evidence-border` (`styles.css`).
- **Type**: `--font-en`, `--font-km`, `--font-num`; `--fs-xs`, `--fs-s`, `--fs-m`,
  `--fs-body`, `--fs-l`, `--fs-xl`, `--fs-xxl`.
- **Corners**: `--radius-s`, `--radius-m`, `--radius-l`, `--radius-pill`,
  `--radius-circle`.
- **Motion**: `--ease`.
- **Layout**: `--nav-width`.
- **Spacing**: none. Every gap and padding is typed in px. The shared parts use 4, 8,
  10, 12, 14, 16, 18, 20 and 24 px. See question 6.

### Breakpoints the CSS uses

| Width | Use | Count of media rules |
|---|---|---|
| `max-width: 639px` | Phone (DL-311) | 63 |
| `min-width: 640px` | Tablet and up | 7 |
| `min-width: 640px` and `max-width: 1023px` | Tablet | 7 |
| `max-width: 1023px` | Phone and tablet | 8 |
| `min-width: 1024px` | Desktop | 5 |
| `max-width: 1080px`, `min-width: 1081px` | The menu is a drawer | 4, 3 |
| `min-width: 700px` | Five cards per row | 1, plus 1 with `max-width: 1080px` |
| 480, 520, 600, 620, 760, 900, 1280, 1399 px (`max-width`), 1200 px (`min-width`) | Parts that fold at their own width (allowed by DL-311) | 1 to 7 each |
| `max-width: 36rem` | `styles.css`, the older forms | 2 |
| 1024 × 700, 1000 px tall, 1600 px wide | The fitted look, in code (`shell/tableFit.ts:23-39`), not in CSS | - |

The number cards are the only part that changes at 700 px. Nothing else uses it.

## 5. The seven findings

### 1. Page headers differ

Confirmed. There are four causes.

- **Home**: buttons on the title line. Home uses `PageHeader` with buttons and no
  sub-line (`home/HomeScreen.tsx:1113-1131`, `1138-1140`), so the head is one line.
- **Payments**: the period switch beside the title. The page sends the switch as the
  first child of `PageHead` (`payments/PaymentsList.tsx:192-195`, `223`), and the first
  child is the sub-line (`shell/pageHead.tsx:74-75`). A special rule then puts a switch
  in the sub-line's place on the title's row (`shell/shell.css:810-815`).
- **Bank and cash**: sub-line beside the title. **Expense requests** and **HR
  overview**: sub-line under the title. All three send the same parts
  (`ledger/BankCashPage.tsx:142-143`, `ledger/RequestsTab.tsx:163-164`,
  `hr/HrOverviewPage.tsx:656-672`). The difference is the fitted look. When a page has a
  table with at least one row on a window of 1024 × 700 or more, `shell/tableFit.ts`
  adds `ui-fit` to the body (`tableFit.ts:186-193`, `297-308`), and `ui-short` when the
  window is under 1600 px wide and under 1000 px tall. With `ui-short` or `ui-mid` the
  title and the sub-line share one line and the buttons are centred on it
  (`shell/screens.css:909-918`, `974-983`). A page with no table rows keeps the plain
  head: the sub-line under the title (`shell/shell.css:776-778`) and the buttons lined up
  with the bottom of the title and sub-line together (`shell.css:768-774`,
  `align-items: flex-end`). On the screen that reads as centred, because the button is
  44 px and the two lines are about 60 px.
  So the same page changes its head with its data: Expense requests with rows in its
  table looks like Bank and cash. HR overview has no table, so it never does.
- **Attendance**: no buttons, section tabs as button groups. The page sends only a
  sub-line (`hr/AttendancePage.tsx:112`). Its five views (daily sheet, weekly plan,
  month, overtime, QR locations) are a switch, `ui-seg hr-views`
  (`AttendancePage.tsx:113-130`), not tabs. A switch is the look for filters
  (`screens.css:309-346`).

### 2. The filled main button is first on Home and Bank and cash, last on Expense requests

Confirmed. The order is the order the page writes its buttons; nothing sorts them.

- Home: filled "Receive payment" first, then plain (`home/HomeScreen.tsx:1113-1131`).
- Bank and cash: filled "Transfer" first, then two plain
  (`ledger/BankCashPage.tsx:148`, `163`, `178`).
- Expense requests: plain first, filled last (`ledger/RequestsTab.tsx:168`, `182`).

Filled first is the common order (Invoice, Lease, Quotation, Reservation and Unit
records, Stock movements). Filled last is on Expense requests and on a payroll month to send
(`hr/PayrollPage.tsx:574`, `585`). The same payroll page puts it first when the month
is to approve (`PayrollPage.tsx:608`, `618`).
No rule gives the order. DL-309 says only how many filled buttons an area has.

### 3. Home's 16 cards sit 5, 5, 3, 3; Payments' 11 sit 5, 3, 3

Confirmed.

- From 700 px every row of number cards is a wrapping row of five
  (`shell/screens.css:457-466`). When one card is left over, the last six cards are
  three per row (`screens.css:473-478`). 16 cards and 11 cards both leave one over, so
  16 = 5 + 5 + 3 + 3 and 11 = 5 + 3 + 3.
- The rule is for every card row since 16/11/2026 (`screens.css:449-456`). `CardGrid`'s
  `five` (`shell/layouts.tsx:285`, `298`) adds a class that no CSS rule names.
- Home's 16 cards: `home/HomeScreen.tsx:446-741`. Payments' cards:
  `payments/PaymentsList.tsx:382-441`, in its own `.ui-kpis` grid.
- Taller cards: the cards of one row share that row's height, but each row has its own
  height. A card has a second line only when it adds to the number
  (`home/HomeScreen.tsx:9-10`), so a row with such a card is taller than a row without.

### 4. HR overview: top row about 60/40, bottom row 50/50, a gap under "Needs you"

Confirmed. The page has its own twelve-column grid. "Needs you" takes 7 columns and
"Today" 5, about 58/42; "Pay" and "Coming up" take 6 each (`hr/hr.css:162-180`). The
grid sets `align-items: start` (`hr.css:166`), so a card is only as tall as its own
content. When "Today" is taller than "Needs you", the space under "Needs you" is empty.
This is the layout DL-355 approved.

### 5. Three styles of number card

Confirmed, with two more one-page looks.

- **A**: label left, number at the top right, note under them. Class
  `ui-kpi ui-kpi-top`. Home (`home/HomeScreen.tsx:398`, `home/OwnerMoney.tsx:99`), the
  shared `CountCard` (`shell/ui.tsx:38-99`), Payments, and the other list pages. Colour
  only when the number needs someone: a card with 0 gets `none`
  (`shell/ui.tsx:82`, `screens.css:683-685`).
- **B**: label, then the number under it. Class `ui-kpi` alone. Telegram health
  (`telegram/TelegramHealthPage.tsx:129`) and the Short stays week report
  (`shortstays/WeekReport.tsx:184-213`).
- **C**: a tile with a coloured fill and the big number on top. Class `hr-ov-tile`.
  HR overview (`hr/HrOverviewPage.tsx:392-400`), the Attendance daily sheet
  (`hr/AttendancePage.tsx:370-388`) and an employee's page. The colour is fixed per
  tile, not by its number: "Checked in" is always green, "Late" always amber, "Not in
  yet" always red, also at 0 (`HrOverviewPage.tsx:360-363`, `hr/hr.css:343-365`). The
  number is on top because the tile is drawn in reverse order (`hr.css:319-323`).
- The Ledger Overview and the AI team page each have their own card look.

### 6. "NOT IN YET" in spaced capitals; the Attendance daily sheet's top row

Confirmed.

- The "Not in yet" list title on HR overview is set in capitals with letter spacing
  (`hr/hr.css:388-395`). DL-387 took spaced capitals out of the frame; this one is in a
  page's own CSS and was not in that change.
- "Daily sheet" touches the card edge. The card has no padding (`ui-card pad0`,
  `hr/AttendancePage.tsx:283`) and its top row is a plain `ui-filters` row, which has no
  padding of its own (`shell/screens.css:302-307`). HR adds padding to that row only on
  a phone (`hr/hr.css:122-133`). The other list pages use `ui-listbar` for this row,
  which has padding (`screens.css:801`).
- The title, the two day buttons, the five-part shift switch and the lock mark are all
  children of that one row (`hr/AttendancePage.tsx:284-365`), so on a wide screen they
  share one line.

### 7. Three counts for staff not at work

Investigated only. Nothing was changed. The three numbers count three different things.

| Where | What it counts | Worked out | Source |
|---|---|---|---|
| Home, "Attendance" | Lines on today's sheet that need a check: a scan waiting to be accepted, or no check-out after the shift ended. It does not count absent staff | In the browser | `home/OwnerMoney.tsx:244-259`, `home/HomeScreen.tsx:720-736` |
| HR overview, "Not in yet" | People who work today, with no attendance entry, whose shift has started | On the server | `backend/migrations/versions/20271006_493_hr_overview.py:292-304` |
| Attendance, "Not in yet" | People who work today, with no attendance entry, unless their planned shift has not started yet | In the browser | `hr/AttendancePage.tsx:216-227`, `370-388` |

Both "Not in yet" counts read the same people and the same day lines
(`20270502_302_hr_attendance.py:332-399`; the overview calls the same function at
`20271006_493_hr_overview.py:207-214`). They differ in three ways:

1. **A person with no planned shift.** The server compares the shift's start with now.
   With no shift there is no start, the comparison is unknown, and the person falls to
   "Later" (`493_hr_overview.py:303-304`). The browser looks for the shift, finds none,
   and counts the person as "Not in yet" (`AttendancePage.tsx:223-226`). This alone
   gives 1 on HR overview and 2 on Attendance when one such person has no entry.
2. **Which shift.** The server uses the entry's shift, else the planned one. The
   browser uses only the planned one (`AttendancePage.tsx:223-225`).
3. **Which clock, and when.** The server uses its own clock at the moment the overview
   was read. The browser uses its own clock each time the sheet is drawn, in Phnom Penh
   time (`AttendancePage.tsx:275`, `hr/common.tsx:238-248`). An overview read before a
   shift starts keeps its number until it is read again.

Home showing 0 is not a third opinion on the same thing: nobody had a scan to check or a
missing check-out. The card's name, "Attendance", does not say that.

Which of the three ways gave 1 and 2 at that moment cannot be told from the code alone.
The first is the most likely. To be sure: one read of today's sheet for a person with no
entry and no planned shift.

## 6. The ten biggest inconsistencies

1. Three head shapes in the shell, plus `PageHeader`, plus `TabHead`: five ways to draw
   a page head.
2. The fitted look moves the sub-line and the buttons when a table has rows, so one page
   has two heads.
3. `PageHead` takes any children: a switch as a sub-line, a month list as buttons, a
   second title on five record pages.
4. Four looks for a row of tabs: the shell's underline row, in-page underline links,
   the `SubTabs` box, and a switch used as tabs (Attendance). The `SubTabs` box looks
   like a switch.
5. No rule for the place of the filled button. First on most heads, last on two.
6. Number cards: 20 files build their own grid; `CardGrid` is used only by Home; three
   looks, two more on one page each; HR tiles are coloured at 0.
7. Five cards per row with a one-left-over rule gives 5, 5, 3, 3 and 5, 3, 3. The row
   length changes down the page.
8. HR pages have their own layout: a 7/5 and 6/6 grid, cards that do not stretch, an
   unpadded top row, spaced capitals.
9. The shared layouts of round 5 were never finished: `DetailLayout` 3 files,
   `FormLayout` 2, `ListLayout` 0. Two form pages use an older `ui-split`.
10. One word, three counts: "Attendance" on Home, "Not in yet" twice, worked out in
    three places.

Also found: no spacing settings; three owner layout decisions with no decision-log
entry; the `five` setting and the group switch (`AppShell.tsx:848-869`; no menu item has
groups now) do nothing.

## 7. Questions for the owner

Each has a recommended default. The standard will be written with the defaults unless
the owner says otherwise.

1. **Home order (a).** Four per row: Unpaid, Paid this month, Overdue, Viewing
   requests; Check in today, Check out today, Leases ending soon, Notices due; Vacant
   units, Vacant parking, Problem reports, Missing readings; Low stock, Approvals,
   Absent today, Birthdays. Until the new cards exist, Bookings, Checked in, Parking
   taken and Attendance hold the places of Check in today, Check out today, Vacant
   parking and Absent today.
   **Default: yes, with Birthdays as the 16th.** 16 cards make four full rows of four.
   "Unpaid" is today's "Pending payment" card renamed; say if it is a different number.
2. **"Absent today" (b).** **Default: planned to work today, shift already started, no
   clock-in, not on leave.** Three points to settle with it:
   - A person with no planned shift is not counted (the server's way today).
   - A person marked ABSENT on the sheet by hand is counted.
   - It is worked out on the server only, once, and Home, HR overview and Attendance all
     show that one number. "Not in yet" then becomes the same number under one name.
3. **Which header to keep.** **Default: `PageHeader`**, with a `tabs` part, as in
   section 3.
4. **The fitted look and the head.** **Default: the head never changes.** The sub-line
   is always under the title. The fitted look may still tighten the cards and the table.
   The cost: a list page shows about 20 px less table on a laptop.
5. **Where 4 per row starts.** "4 on a computer, 2 on iPad and phone" needs one width.
   **Default: 4 from 1024 px, 2 under it.** That is the desktop width of DL-311. An iPad
   upright (768 px) gets 2; an iPad on its side (1024 px or more) gets 4. The 700 px
   width goes. Say if an iPad on its side should also get 2.
6. **Cards that do not fill a row of four.** With never 3 per row, 5 cards are 4 + 1.
   **Default: the last row is left-aligned at the same card width, with empty places.**
   No card stretches and no card changes size. This replaces the "no card alone" rule of
   round 3 and its screen check 5.
7. **Tabs on Attendance, and the `SubTabs` box.** **Default: Attendance's five views
   become underline tabs, and `SubTabs` takes the underline look**, so a boxed row of
   buttons always means a filter.
8. **Spacing.** There are no spacing settings. **Default: the standard names a scale of
   4, 8, 12, 16, 20 and 24 px now**, and says a later code pull request adds the
   settings and moves 10, 14 and 18 px to the scale. The standard does not make the
   settings; that is code.
9. **`06_SCREEN_CHECKLIST.md`.** **Default: keep it as the review form, and add one
   line at its top that points to the standard**, with rules 15 and 18 marked as
   replaced. This is one more file in the phase 3 commit than the request lists.
10. **HR overview layout (finding 4).** **Default: both rows 50/50, and cards in one row
    share a height.** This replaces the 7/5 split of DL-355.
11. **HR tiles (finding 5).** **Default: the one card look (A), with colour only when
    the number is above 0 and needs someone.**
12. **The three owner decisions with no decision-log entry** (12/11, 13/11 and
    16/11/2026). **Default: the standard's decision-log entry names them and says which
    it replaces.**

## 8. The owner's answers

Owner, 08/12/2026: phase 1 approved, every default accepted, with these changes.

- Question 2: "not a day off" is part of the definition. The definition is recorded
  only; the code comes in a later pull request.
- Question 5: the number cards switch between 4 and 2 per row on the width of the
  content area, not of the window, so an open or folded menu is handled. The standard
  states the width and why.
- Question 8: the spacing scale is the values the CSS already uses most, counted, so
  the later code pull request changes little. The same for the text sizes.
- Question 11: colour only for a number that needs action and is above 0 (Late, Not in
  yet, Overdue). Good news such as Checked in stays plain.

The answers are recorded in the decision log with the standard (`docs/UI_STANDARD.md`).
