// DL-284: Print card. The Employee card in the owner-approved design "CHETANA staff ID cards"
// (brand-kit/05_Templates/employee-cards, 24/11/2026): bank-card size 54 x 85.6 mm, upright,
// front on page 1 and back on page 2. The card code is kept only as a hash on the server, so the
// card can be printed only while the new code is on screen, right after Create card or Replace
// card. Nothing here is saved: the photo is read from the iPad for this print only.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import logoUrl from "../assets/brand/CHETANA_Logo_Horizontal_Ivory.svg";
import monogramUrl from "../assets/brand/CHETANA_Logo_Monogram-Small_FullColor.svg";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import type { EmployeeDetail, NewCardCode } from "./hrClient";
import { Field } from "./common";
import { ht } from "./text";
import "./staffCard.css";

/** The coloured strip at the foot of the card, by job (design sample, 24/11/2026). */
export function stripeColour(jobCode: string | null | undefined): string {
  if (jobCode === "CLEANER") return "#B9B0A3";
  if (jobCode === "TECHNICIAN") return "#252A28";
  return "#4D6153";
}

function CardFaces({
  person,
  card,
  photo,
}: {
  person: EmployeeDetail;
  card: NewCardCode;
  photo: string | null;
}) {
  const stripe = (
    <div
      className="sc-stripe"
      style={{ background: stripeColour(person.job_title?.code) }}
    >
      <i />
    </div>
  );
  return (
    <>
      <div className="sc-card" data-side="front">
        <div className="sc-hdr">
          <img alt="CHETANA" src={logoUrl} />
        </div>
        <div className="sc-photo">
          {photo === null ? (
            <span className="sc-ph">PHOTO</span>
          ) : (
            <img alt="" src={photo} />
          )}
        </div>
        <div className="sc-name">{person.name_en}</div>
        <div className="sc-kname" lang="km">
          {person.name_km}
        </div>
        {person.job_title !== null && (
          <>
            <div className="sc-job">{person.job_title.name_en}</div>
            <div className="sc-jkm" lang="km">
              {person.job_title.name_km}
            </div>
          </>
        )}
        <div className="sc-idrow">
          <div className="sc-lab">
            Staff ID <span lang="km">· លេខបុគ្គលិក</span>
          </div>
          <div className="sc-val">{person.employee_code}</div>
        </div>
        {stripe}
      </div>
      <div className="sc-card" data-side="back">
        <img alt="" className="sc-mono" src={monogramUrl} />
        <div className="sc-bt">Staff attendance card</div>
        <div className="sc-btk" lang="km">
          កាតវត្តមានបុគ្គលិក
        </div>
        <div className="sc-qr">
          <img
            alt="QR"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(card.qrSvg)}`}
          />
        </div>
        <div className="sc-scan">
          <b>Scan at the office for attendance</b>
          <br />
          <span className="sc-k" lang="km">
            ស្កេននៅការិយាល័យ ដើម្បីកត់វត្តមាន
          </span>
        </div>
        <div className="sc-ret">
          Property of CHETANA Residence. Not transferable.
          <br />
          If found, please return it to the office.
          <br />
          <span className="sc-k" lang="km">
            កាតនេះជាកម្មសិទ្ធិ CHETANA Residence។ បើរើសបាន សូមប្រគល់មកវិញ។
          </span>
        </div>
        {stripe}
      </div>
    </>
  );
}

/** Prints only the card sheet, one side per 54 x 85.6 mm page, then the page is as before. A
 * printer or iPad that cannot use that paper size prints each side at true size on its own page. */
function printCard() {
  document.body.classList.add("sc-printing");
  const size = document.createElement("style");
  size.textContent = "@media print { @page { size: 54mm 85.6mm; margin: 0; } }";
  document.head.appendChild(size);
  const done = () => {
    document.body.classList.remove("sc-printing");
    size.remove();
  };
  window.addEventListener("afterprint", done, { once: true });
  window.print();
}

export function PrintCardDialog({
  language,
  person,
  card,
  onClose,
}: {
  language: Language;
  person: EmployeeDetail;
  card: NewCardCode;
  onClose: () => void;
}) {
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(
    () => () => {
      if (photo !== null) URL.revokeObjectURL(photo);
    },
    [photo],
  );
  return (
    <>
      <Dialog
        actions={
          <button className="ui-btn primary" onClick={printCard} type="button">
            {ht(language, "c_print")}
          </button>
        }
        closeLabel={ht(language, "close")}
        onClose={onClose}
        title={ht(language, "c_print_t", person.employee_code)}
        wide
      >
        <p className="ui-muted">{ht(language, "c_print_note")}</p>
        <div
          className="sc-preview"
          aria-label={ht(language, "c_print_preview")}
          role="group"
        >
          <CardFaces card={card} person={person} photo={photo} />
        </div>
        <Field
          help={ht(language, "c_photo_note")}
          id="hr-card-photo"
          label={ht(language, "c_photo")}
        >
          <input
            accept="image/jpeg,image/png"
            className="hr-file"
            id="hr-card-photo"
            onChange={(event) => {
              const file = event.target.files?.[0];
              setPhoto(file === undefined ? null : URL.createObjectURL(file));
            }}
            type="file"
          />
        </Field>
      </Dialog>
      {createPortal(
        <div aria-hidden="true" className="sc-sheet">
          <CardFaces card={card} person={person} photo={photo} />
        </div>,
        document.body,
      )}
    </>
  );
}
