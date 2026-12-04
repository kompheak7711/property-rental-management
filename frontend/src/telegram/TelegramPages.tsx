// Telegram bots step 2c (DL-128, mock-up round 29): Office › Telegram with the tabs Linked
// tenants ("#/tglinks") and Telegram health ("#/tghealth"). Reading needs telegram.read;
// Remove link and Retry show only to a person with telegram.operate. Step 2d part 2 (DL-170):
// the tabs Contact office ("#/tgcontact", telegram.contact) and FAQ ("#/tgfaq", read with
// telegram.contact, changed with telegram.faq; only the Owner approves). Step 3a (DL-171):
// Bookings › Visit requests ("#/visitreqs", visit_requests.read), the requests the Customer bot
// saves. The server checks every right again. No bot key is ever shown.

import "../shell/screens.css";
import "./telegram.css";
import "./visits.css";

export { type TelegramPageProps } from "./parts";
export { NoticesPageView } from "./NoticesPageView";
export { LinkedTenantsPage } from "./LinkedTenantsPage";
export { SentOnTelegramPage } from "./SentOnTelegramPage";
export { TelegramHealthPage } from "./TelegramHealthPage";
export { ContactOfficePage } from "./ContactOfficePage";
export { FaqPageView } from "./FaqPageView";
export { VisitRequestsPageView } from "./VisitRequestsPageView";
export { VisitDeskLines } from "./VisitRequestDialog";
