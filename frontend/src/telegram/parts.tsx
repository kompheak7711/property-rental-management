// R8 (DL-322): the parts every Telegram page shares, moved word for word from TelegramPages.tsx.

import { useCallback, useEffect, useRef, useState } from "react";
import { type FrontDeskAiApi } from "../frontdeskai/frontDeskAiClient";
import { momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { type Language } from "../signInText";
import { type TelegramApi } from "./telegramClient";
import { hasText, tt } from "./text";

export interface TelegramPageProps {
  language: Language;
  propertyId: string;
  /** Only the page that is shown loads; a hidden page waits until it is opened. */
  active: boolean;
  capabilities: ReadonlySet<string> | null;
  api?: TelegramApi;
  /** Contact office: the Front desk AI draft discard (tests pass a fake). */
  deskApi?: FrontDeskAiApi;
}

const OPERATE = "telegram.operate";
export const CONTACT = "telegram.contact";
export const FAQ = "telegram.faq";

export function holds(
  capabilities: ReadonlySet<string> | null,
  capability: string,
): boolean {
  return capabilities === null || capabilities.has(capability);
}

export function mayOperate(capabilities: ReadonlySet<string> | null): boolean {
  return capabilities === null || capabilities.has(OPERATE);
}

/** Reads one page each time it is opened; another Property never shows the one before. */
export function usePage<T>(
  propertyId: string,
  active: boolean,
  read: (propertyId: string) => Promise<T>,
): {
  data: T | null;
  failed: boolean;
  load: () => void;
  set: (value: T) => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(() => {
    if (propertyId === "") return;
    const operation = ++sequence.current;
    setFailed(false);
    void read(propertyId)
      .then((found) => {
        if (operation === sequence.current) setData(found);
      })
      .catch(() => {
        if (operation === sequence.current) setFailed(true);
      });
  }, [propertyId, read]);
  useEffect(() => {
    sequence.current++;
    setData(null);
  }, [propertyId]);
  useEffect(() => {
    if (active) load();
  }, [active, load]);
  const set = useCallback((value: T) => {
    sequence.current++;
    setData(value);
  }, []);
  return { data, failed, load, set };
}

export function Waiting({
  language,
  failed,
  onRetry,
}: {
  language: Language;
  failed: boolean;
  onRetry: () => void;
}) {
  if (!failed)
    return (
      <p className="ui-muted" role="status">
        {tt(language, "loading")}
      </p>
    );
  return (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{tt(language, "failed")}</p>
      <button className="ui-btn" onClick={onRetry} type="button">
        {tt(language, "retry_read")}
      </button>
    </div>
  );
}

export function NoProperty({ language }: { language: Language }) {
  return (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{tt(language, "no_property")}</p>
    </div>
  );
}

export function Done({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <div className="ui-notice ok" role="status">
      <Icon name="check" />
      <p>{text}</p>
    </div>
  );
}

export function errorText(language: Language, code: string | null): string {
  if (code === null) return "";
  const key = `err_${code}`;
  return hasText(key) ? tt(language, key) : code;
}

export function when(value: string | null, language: Language): string {
  return value === null ? tt(language, "never") : momentText(value);
}

export function person(name: string | null, fallback: string): string {
  return name === null || name === "" ? fallback : name;
}

export function pageTitle(
  language: Language,
  which: "contact" | "faq",
): string {
  return which === "contact"
    ? language === "km"
      ? "ទាក់ទងការិយាល័យ"
      : "Contact office"
    : language === "km"
      ? "សំណួរញឹកញាប់"
      : "FAQ";
}
