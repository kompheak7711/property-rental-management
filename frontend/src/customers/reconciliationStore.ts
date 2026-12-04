// R7a (DL-321): the saved customer reconciliation, moved unchanged out of App.tsx. A Customer
// command whose result is not yet known is kept here, sealed with a non-extractable AES key held
// in IndexedDB, under the browser's lock, so a reload or a second tab finds it and checks it
// before another Customer command is sent.

import type { CustomerReconciliationRequirement } from "./CustomerManagement";

export const CUSTOMER_RECONCILIATION_STORAGE_KEY =
  "property-rental.customer-reconciliation.v2";
const CUSTOMER_RECONCILIATION_DATABASE =
  "property-rental.customer-reconciliation.v1";
const CUSTOMER_RECONCILIATION_KEY_STORE = "non-extractable-keys";
const CUSTOMER_RECONCILIATION_KEY_ID = "customer-command-gate-v1";
const CUSTOMER_RECONCILIATION_SEALED_PREFIX = `${CUSTOMER_RECONCILIATION_STORAGE_KEY}.sealed.`;

interface SealedCustomerReconciliation {
  ciphertext: string;
  iv: string;
  version: 1;
}

let customerReconciliationDatabase: Promise<IDBDatabase> | null = null;

function openCustomerReconciliationDatabase(): Promise<IDBDatabase> {
  if (customerReconciliationDatabase !== null) {
    return customerReconciliationDatabase;
  }
  customerReconciliationDatabase = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(CUSTOMER_RECONCILIATION_DATABASE, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (
        !database.objectStoreNames.contains(CUSTOMER_RECONCILIATION_KEY_STORE)
      ) {
        database.createObjectStore(CUSTOMER_RECONCILIATION_KEY_STORE);
      }
    };
    request.onerror = () => {
      customerReconciliationDatabase = null;
      reject(
        request.error ??
          new Error("Customer coordination database unavailable"),
      );
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        customerReconciliationDatabase = null;
      };
      resolve(request.result);
    };
  });
  return customerReconciliationDatabase;
}

function databaseRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onerror = () => {
      reject(request.error ?? new Error("Browser storage failed"));
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
  });
}

function databaseTransactionCommitted(
  transaction: IDBTransaction,
): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.onabort = () => {
      reject(
        transaction.error ?? new Error("Browser storage transaction aborted"),
      );
    };
    transaction.onerror = () => {
      reject(
        transaction.error ?? new Error("Browser storage transaction failed"),
      );
    };
    transaction.oncomplete = () => {
      resolve();
    };
  });
}

async function customerReconciliationKey(): Promise<CryptoKey> {
  const database = await openCustomerReconciliationDatabase();
  const read = database.transaction(
    CUSTOMER_RECONCILIATION_KEY_STORE,
    "readonly",
  );
  const existing = await databaseRequest<unknown>(
    read
      .objectStore(CUSTOMER_RECONCILIATION_KEY_STORE)
      .get(CUSTOMER_RECONCILIATION_KEY_ID),
  );
  if (existing !== undefined) return existing as CryptoKey;
  const created = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const write = database.transaction(
    CUSTOMER_RECONCILIATION_KEY_STORE,
    "readwrite",
  );
  const committed = databaseTransactionCommitted(write);
  await databaseRequest(
    write
      .objectStore(CUSTOMER_RECONCILIATION_KEY_STORE)
      .put(created, CUSTOMER_RECONCILIATION_KEY_ID),
  );
  await committed;
  return created;
}

function encodeBytes(value: ArrayBuffer | Uint8Array): string {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window.btoa(binary);
}

function decodeBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = window.atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function sealCustomerReconciliation(
  requirement: CustomerReconciliationRequirement,
): Promise<string> {
  const key = await customerReconciliationKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(requirement)),
  );
  return JSON.stringify({
    ciphertext: encodeBytes(ciphertext),
    iv: encodeBytes(iv),
    version: 1,
  } satisfies SealedCustomerReconciliation);
}

async function unsealCustomerReconciliation(value: string): Promise<unknown> {
  const sealed: unknown = JSON.parse(value);
  if (
    typeof sealed !== "object" ||
    sealed === null ||
    !("version" in sealed) ||
    sealed.version !== 1 ||
    !("iv" in sealed) ||
    typeof sealed.iv !== "string" ||
    !("ciphertext" in sealed) ||
    typeof sealed.ciphertext !== "string"
  ) {
    throw new Error("Invalid Customer coordination envelope");
  }
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decodeBytes(sealed.iv) },
    await customerReconciliationKey(),
    decodeBytes(sealed.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
}

function isStoredCustomerSource(
  value: unknown,
  requireLegalName = true,
): boolean {
  if (typeof value !== "object" || value === null) return false;
  const source = value as Record<string, unknown>;
  if (
    (requireLegalName && typeof source.legal_name !== "string") ||
    (!requireLegalName &&
      "legal_name" in source &&
      typeof source.legal_name !== "string")
  )
    return false;
  for (const field of [
    "phone_number",
    "email_address",
    "contact_address",
    "memo",
  ]) {
    if (
      field in source &&
      source[field] !== null &&
      typeof source[field] !== "string"
    ) {
      return false;
    }
  }
  return (
    !("confirmed_distinct" in source) ||
    typeof source.confirmed_distinct === "boolean"
  );
}

type StoredCustomerReconciliation =
  | { status: "empty"; requirement: null }
  | { status: "valid"; requirement: CustomerReconciliationRequirement }
  | { status: "invalid" | "unavailable"; requirement: null };

export async function readStoredCustomerReconciliation(
  actorId: string,
): Promise<StoredCustomerReconciliation> {
  let value: string | null;
  try {
    const opaqueHandle = window.localStorage.getItem(
      CUSTOMER_RECONCILIATION_STORAGE_KEY,
    );
    if (opaqueHandle === null) return { status: "empty", requirement: null };
    if (!/^[0-9a-f-]{36}$/i.test(opaqueHandle)) {
      return { status: "invalid", requirement: null };
    }
    value = window.localStorage.getItem(
      `${CUSTOMER_RECONCILIATION_SEALED_PREFIX}${opaqueHandle}`,
    );
  } catch {
    return { status: "unavailable", requirement: null };
  }
  if (value === null) return { status: "unavailable", requirement: null };
  try {
    const parsed = await unsealCustomerReconciliation(value);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("actorId" in parsed) ||
      !("commandNonce" in parsed) ||
      !("kind" in parsed) ||
      !("customerId" in parsed) ||
      !("propertyId" in parsed) ||
      !("resultFingerprint" in parsed) ||
      !("requestFingerprint" in parsed) ||
      !["create", "update", "deactivate"].includes(String(parsed.kind)) ||
      parsed.actorId !== actorId ||
      typeof parsed.commandNonce !== "string" ||
      parsed.commandNonce.length === 0 ||
      typeof parsed.customerId !== "string" ||
      parsed.customerId.length === 0 ||
      typeof parsed.propertyId !== "string" ||
      parsed.propertyId.length === 0 ||
      typeof parsed.requestFingerprint !== "string" ||
      !/^[0-9a-f]{64}$/.test(parsed.requestFingerprint) ||
      typeof parsed.resultFingerprint !== "string" ||
      !/^[0-9a-f]{64}$/.test(parsed.resultFingerprint) ||
      ("expectedVersion" in parsed &&
        (typeof parsed.expectedVersion !== "number" ||
          !Number.isInteger(parsed.expectedVersion) ||
          parsed.expectedVersion < 1)) ||
      ("createSource" in parsed &&
        !isStoredCustomerSource(parsed.createSource)) ||
      ("updateSource" in parsed &&
        !isStoredCustomerSource(parsed.updateSource, false)) ||
      ("deactivationReason" in parsed &&
        typeof parsed.deactivationReason !== "string")
    ) {
      return { status: "invalid", requirement: null };
    }
    return {
      status: "valid",
      requirement: parsed as CustomerReconciliationRequirement,
    };
  } catch {
    return { status: "invalid", requirement: null };
  }
}

async function persistCustomerReconciliation(
  requirement: CustomerReconciliationRequirement | null,
): Promise<boolean> {
  try {
    if (requirement === null) {
      const opaqueHandle = window.localStorage.getItem(
        CUSTOMER_RECONCILIATION_STORAGE_KEY,
      );
      window.localStorage.removeItem(CUSTOMER_RECONCILIATION_STORAGE_KEY);
      if (opaqueHandle !== null) {
        try {
          window.localStorage.removeItem(
            `${CUSTOMER_RECONCILIATION_SEALED_PREFIX}${opaqueHandle}`,
          );
        } catch {
          // The active gate is already cleared. An unreachable sealed orphan is
          // preferable to restoring a dangling handle that blocks all commands.
        }
      }
    } else {
      const sealed = await sealCustomerReconciliation(requirement);
      window.localStorage.setItem(
        `${CUSTOMER_RECONCILIATION_SEALED_PREFIX}${requirement.commandNonce}`,
        sealed,
      );
      window.localStorage.setItem(
        CUSTOMER_RECONCILIATION_STORAGE_KEY,
        requirement.commandNonce,
      );
    }
    return true;
  } catch {
    return false;
  }
}

interface CustomerReconciliationReservation {
  existing: CustomerReconciliationRequirement | null;
  reserved: boolean;
  storageAvailable: boolean;
}

export function sameCustomerReconciliation(
  left: CustomerReconciliationRequirement | null,
  right: CustomerReconciliationRequirement | null,
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.actorId === right.actorId &&
    left.commandNonce === right.commandNonce &&
    left.kind === right.kind &&
    left.customerId === right.customerId &&
    left.propertyId === right.propertyId &&
    left.resultFingerprint === right.resultFingerprint &&
    left.requestFingerprint === right.requestFingerprint &&
    left.expectedVersion === right.expectedVersion
  );
}

export async function reserveCustomerReconciliation(
  requirement: CustomerReconciliationRequirement,
): Promise<CustomerReconciliationReservation> {
  const lockManager = Reflect.get(navigator, "locks") as
    | LockManager
    | undefined;
  if (lockManager === undefined) {
    return { existing: null, reserved: false, storageAvailable: false };
  }
  try {
    return await lockManager.request(
      `${CUSTOMER_RECONCILIATION_STORAGE_KEY}.lock`,
      { mode: "exclusive" },
      async () => {
        const stored = await readStoredCustomerReconciliation(
          requirement.actorId,
        );
        if (stored.status === "unavailable" || stored.status === "invalid") {
          return {
            existing: null,
            reserved: false,
            storageAvailable: false,
          };
        }
        if (stored.requirement !== null) {
          if (sameCustomerReconciliation(stored.requirement, requirement)) {
            return {
              existing: null,
              reserved: true,
              storageAvailable: true,
            };
          }
          return {
            existing: stored.requirement,
            reserved: false,
            storageAvailable: true,
          };
        }
        const reserved = await persistCustomerReconciliation(requirement);
        return {
          existing: null,
          reserved,
          storageAvailable: reserved,
        };
      },
    );
  } catch {
    return { existing: null, reserved: false, storageAvailable: false };
  }
}

type CustomerReconciliationClearance =
  | { status: "cleared" }
  | {
      status: "superseded";
      requirement: CustomerReconciliationRequirement | null;
    }
  | { status: "unavailable" };

export async function clearCustomerReconciliation(
  requirement: CustomerReconciliationRequirement,
): Promise<CustomerReconciliationClearance> {
  const lockManager = Reflect.get(navigator, "locks") as
    | LockManager
    | undefined;
  if (lockManager === undefined) return { status: "unavailable" };
  try {
    return await lockManager.request(
      `${CUSTOMER_RECONCILIATION_STORAGE_KEY}.lock`,
      { mode: "exclusive" },
      async () => {
        const stored = await readStoredCustomerReconciliation(
          requirement.actorId,
        );
        if (stored.status === "unavailable" || stored.status === "invalid") {
          return { status: "unavailable" } as const;
        }
        if (!sameCustomerReconciliation(stored.requirement, requirement)) {
          return {
            status: "superseded",
            requirement: stored.requirement,
          } as const;
        }
        return (await persistCustomerReconciliation(null))
          ? ({ status: "cleared" } as const)
          : ({ status: "unavailable" } as const);
      },
    );
  } catch {
    return { status: "unavailable" };
  }
}
