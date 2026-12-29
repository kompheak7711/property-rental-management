# 04 Glossary (UI v81)

Branch `ui-v81`, 07/11/2026. The words the app uses after batch 5, so every screen says the same thing. Source: the 02/11 terms, the owner decisions in 03_WORDING_REVIEW.md, the owner's spreadsheet (accepted 07/11) and design v81. Khmer is not changed here, except the names in the last section and the Khmer names of the three Notices tabs in the section before it.

## Records and people

| Use | Do not use | Note |
|---|---|---|
| Customer | client, guest (for a Lease) | The record and the name on Invoices and Receipts. |
| Tenant | renter | A person living under a Lease. Used in bot texts and sentences about that person. |
| Primary Tenant | main tenant | The one Tenant who signs and pays. |
| Signer, Occupant | co-tenant | Other people on a Lease. |
| Past customers, Past tenant | Former | No current Lease or Reservation. |
| Guest | | Short stays only. |
| Employee, Past employees | staff member, Left | Employees and payroll. |
| Property | Building (menu) | The whole place. |
| Unit | room, apartment | Always capital U. |
| Lease | contract | |
| Reservation, New Reservation | booking (monthly), Make Reservation | A Unit held before a Lease. |
| Booking | | Short stays only. |
| Viewing, Viewing request | visit, Visit request | A customer who asks to see a Unit. |

## Documents and money

| Use | Do not use | Note |
|---|---|---|
| Invoice, Receipt, Refund | bill (to a Customer) | Capital first letter. Prefixes never change. |
| Quotation | Quote (to a Customer), Repair Quotation | The offer of products or services to a Customer (QT number). When the Customer signs, the Invoice is issued. A repair has no Quotation: it is a Problem report. Short stays say "quote" for a price sent to a guest. |
| Notice, Notice number | Letter, Letter number | Day 20 and day 30 notices. |
| Move-out | Move out (noun) | |
| Security Deposit | deposit (alone, when unclear) | |
| Late-payment charge | late fee | "Adjust charge", with "Manager only" beside the button. |
| Balance due | Left to pay | |
| Accounts receivable · Invoices (1100) | Customer debt | Ledger account names (migration 360). |
| Accounts receivable · late-payment charges (1110) | | |
| Unapplied payments (2210) | Customer credit (account) | |
| Retained earnings (3900) | | |
| Owner's capital, Owner's drawing | Owner money | Capital contribution, Owner's drawing. |
| Fund transfer | Move money | |
| Reconcile, Reconciled | Match, Matched | Bank and cash. |
| Unposted records | Needs check (Ledger) | HR keeps "Needs review" for scans. |
| Reimburse | pay back | Staff spending. |
| Overdue | Late (as a status) | "Late" stays for a person's attendance. |

## States and actions

| Use | Do not use | Note |
|---|---|---|
| Approvals | Waiting for approval (page) | Page and menu name. |
| Pending approval, Pending | Waiting, Waits for | |
| Processed today | Decided today | |
| Rejected | Refused | One word app-wide for a decision by the Owner, a Manager or other staff. The tenant's answer to a repair amount on a Problem report is "Rejected" too. |
| Customer declined | Customer refused, Rejected | The Customer says no to a Quotation. It is the Customer's decision, not ours. |
| Audit log | History (the page) | Record pages keep a "History" card and button. |
| Housekeeping | Cleaning (team, tab) | The Unit status "Cleaning" stays. |
| Unavailable | Not available | |
| Enter | Type | "Enter the reading." |
| Choose | Pick | "Choose a date." |
| Select | Tick | "Select one or more." |
| Loaded, could not be loaded | read, could not be read | |
| could not be saved | refused, the server said | No raw server words on screen. |
| Send for approval | Send to the Owner (button) | The message after still names who gets it. |
| Rehire | Hire again | |

## Style

- Sentence case for titles and buttons. No ALL CAPS, except the "REPRINT" stamp on a printed copy.
- Buttons stay short. A role is shown beside a button ("Manager only"), never inside it.
- One of a thing reads as one: "1 day", "1 person", "1 Unit" (English only).
- Dates stay dd/mm/yyyy (for example 07/11/2026).
- Labels have no end period. Messages, errors and empty-state lines are sentences and keep it.

## Home cards (owner 12/11/2026)

| Use | Do not use | Note |
|---|---|---|
| Financial summary | Owner money (on Home) | The Owner's money box on Home. "Owner's capital and drawings" stays the Ledger term. |
| Vacant Units | Occupancy | The card counts only the vacant Units. |
| Vacant parking | Parking taken | The vehicle places free. The note says how many are taken. |
| Check in today | Bookings, Short stay bookings (on Home) | The guests still to check in today. The note says every booking not checked in yet ("3 booked"). |
| Check out today | Checked in, Short stays checked in (on Home) | The guests still to check out today. The note says every guest staying now ("2 staying now"). |
| Low stock | | Products at or below their reorder level. |
| Absent today | Attendance, Attendance needs attention (on Home) | The people absent today, as the server counts them. The note says the scans to check and the missing check-outs. |

## Settings (owner 12/11/2026)

| Use | Do not use | Note |
|---|---|---|
| Exchange | Riel exchange rate | The card on Settings › Business › General. |
| Rate now | | The riel rate the app would use at this moment (ABA Sell rate plus 0.5%, rounded up). "Not available" when the app cannot read it. |
| Last rate used | | The newest confirmed rate, with "ABA rate" or "Entered by hand" and its time. "No riel payment yet." when there is none. |
| Test computer | Needs attention (for health records not set up on a test app) | System health on a test app. The real install keeps "Needs attention". |

## The new design (DL-444): decided, not built

These words hold on a page in the new design (`docs/UI_STANDARD.md`, section 3.9).

| Use | Do not use | Note |
|---|---|---|
| Balance due | Balance, left | The unpaid amount of one Invoice, also the column in the list of Invoices. "Owes" and "owed" may stand for all that a Customer owes. |
| Not matched | left | The part of a payment that is not matched to an Invoice. "Left over" and "Credit left" stay. Bank and cash keeps "Reconciled". |
| Overdue | Late | For tasks and reports too, not only for money. On a phone a row under the heading "Overdue" does not repeat it. "Late" stays for attendance. |
| Reject, Rejected | Refuse, Refused | The button and the status. "Customer declined" on a Quotation stays, because that is the Customer's decision. |
| Units rented | Occupancy | A figure. A reserved Unit is not rented. The report "Unit occupancy" keeps its name. |
| Parking rented | Parking taken | A figure. It counts places. "Vacant Units" and "Vacant parking" stay. |
| Parking space, place | parking place (for the record) | A parking space is the record. A place is the room for one vehicle in it. |
| Force save | Save anyway | Utilities. The Khmer text stays. |
| Damaged | Broken | A mark of a Joint Inspection (UX-86). "Broken" stays for a meter and in the Unit inventory. |
| The tenant signs, the staff member signs | two finger signatures | A person signs with one finger or a stylus. |
| Rent arrears, Lease breach, Guests | the long names, on a tab | The tabs of Notices. Khmer: បំណុលថ្លៃឈ្នួល, រំលោភកិច្ចសន្យា, ភ្ញៀវ. |
| Tenant's signature | Received by the tenant | The last line of the Rent letters and the Termination letter. |
| (no words) | Manager only, Owner and Manager | A button without the right does not show (UX-90). |

## Khmer names (owner, 28/12/2026, DL-444)

One name for each thing, on every screen and every paper and in every bot. Decided, not built: the texts change in later pull requests.

| Thing | Use | Do not use |
|---|---|---|
| Joint Inspection | ការត្រួតពិនិត្យរួមគ្នា | អធិការកិច្ចរួម, ការត្រួតពិនិត្យរួម |
| Regular check | ការពិនិត្យទូទៅ | ពិនិត្យធម្មតា, ការត្រួតពិនិត្យធម្មតា |
| Meter | នាឡិកាស្ទង់ | កុងទ័រ, មីទ័រ, and នាឡិកា alone |
