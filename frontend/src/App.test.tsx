import { defaultEnforcementServices } from "./leases/leaseEnforcementUi";
import type { EnforcementClient } from "./leases/leaseEnforcementClient";
import {
  ids as enforcementIds,
  readData as enforcementReadData,
} from "./test/leaseEnforcementFixtures";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import type { CustomerReconciliationRequirement } from "./customers/CustomerManagement";
import {
  clearCustomerReconciliation,
  reserveCustomerReconciliation,
} from "./customers/reconciliationStore";
import { defaultFinancialUiServices } from "./financial/FinancialManagement";
import {
  FINANCIAL_CAPABILITIES,
  createFinancialReferenceClient,
} from "./financial/financialReferenceClient";
import {
  AuthenticationApi,
  AuthenticationError,
  PasswordRuleError,
  RecoveryCodeSetSummary,
  SessionData,
  SessionExpiredError,
} from "./authClient";
import {
  PropertyBusinessConfiguration,
  PropertyConfigurationApi,
  PropertyConfigurationUnavailableError,
} from "./propertyClient";
import {
  CustomerApi,
  CustomerDetail,
  CustomerRequestError,
} from "./customerClient";
import {
  invoiceApi as invoiceClient,
  InvoiceClientError,
} from "./invoiceClient";
import { leaseApi as leaseClient, type LeaseResource } from "./leaseClient";
import type { BudgetApi, BudgetSheet } from "./ledger/budgetClient";
import { LedgerError } from "./ledger/ledgerClient";
import type {
  PaymentsApi,
  ReceiveInput,
  ReceiveResult,
} from "./payments/paymentsClient";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    clear: () => {
      values.clear();
    },
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

let indexedDatabaseReadGate: Promise<void> | null = null;
let indexedDatabaseWriteAborts = false;
let indexedDatabaseOpenCount = 0;
let indexedDatabaseVersionChange: (() => void) | null = null;

function memoryIndexedDatabase(): IDBFactory {
  const values = new Map<IDBValidKey, unknown>();
  let initialized = false;
  function request<T>(
    result: T,
    gate: Promise<void> | null = null,
  ): IDBRequest<T> {
    const pending = { result, error: null } as unknown as IDBRequest<T>;
    void (gate ?? Promise.resolve()).then(() => {
      queueMicrotask(() => {
        pending.onsuccess?.(new Event("success"));
      });
    });
    return pending;
  }
  function databaseConnection(): IDBDatabase {
    const database = {
      close: () => undefined,
      createObjectStore: () => {
        initialized = true;
        return {};
      },
      objectStoreNames: { contains: () => initialized },
      onversionchange: null,
      transaction: (_store: string, mode?: IDBTransactionMode) => {
        const transaction = {
          error: null,
          onabort: null,
          oncomplete: null,
          onerror: null,
          objectStore: () => ({
            get: (key: IDBValidKey) => {
              const gate = indexedDatabaseReadGate;
              indexedDatabaseReadGate = null;
              return request(values.get(key), gate);
            },
            put: (value: unknown, key: IDBValidKey) => {
              const pending = request(key);
              void Promise.resolve().then(() => {
                queueMicrotask(() => {
                  queueMicrotask(() => {
                    if (indexedDatabaseWriteAborts) {
                      transaction.onabort?.(new Event("abort"));
                    } else {
                      values.set(key, value);
                      transaction.oncomplete?.(new Event("complete"));
                    }
                  });
                });
              });
              return pending;
            },
          }),
        } as unknown as IDBTransaction;
        if (mode !== "readwrite") {
          queueMicrotask(() => {
            transaction.oncomplete?.(new Event("complete"));
          });
        }
        return transaction;
      },
    } as unknown as IDBDatabase;
    return database;
  }
  return {
    open: () => {
      indexedDatabaseOpenCount += 1;
      const database = databaseConnection();
      const pending = {
        error: null,
        result: database,
      } as unknown as IDBOpenDBRequest;
      queueMicrotask(() => {
        if (!initialized) {
          pending.onupgradeneeded?.(
            Object.assign(new Event("upgradeneeded"), {
              newVersion: 1,
              oldVersion: 0,
            }),
          );
        }
        pending.onsuccess?.(new Event("success"));
        indexedDatabaseVersionChange = () => {
          database.onversionchange?.(
            Object.assign(new Event("versionchange"), {
              newVersion: 2,
              oldVersion: 1,
            }),
          );
        };
      });
      return pending;
    },
  } as unknown as IDBFactory;
}

beforeEach(() => {
  indexedDatabaseVersionChange?.();
  indexedDatabaseReadGate = null;
  indexedDatabaseWriteAborts = false;
  indexedDatabaseOpenCount = 0;
  indexedDatabaseVersionChange = null;
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
  Object.defineProperty(window, "indexedDB", {
    configurable: true,
    value: memoryIndexedDatabase(),
  });
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (
        _name: string,
        _options: LockOptions,
        callback: (lock: unknown) => unknown,
      ) => Promise.resolve(callback(null)),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

const session: SessionData = {
  actor_id: "actor-1",
  authenticated_at: "2026-08-22T10:00:00Z",
  last_activity_at: "2026-08-22T10:00:00Z",
  idle_expires_at: "2026-08-22T10:30:00Z",
  absolute_expires_at: "2026-08-23T10:00:00Z",
  mfa_assurance: "totp",
  reauthenticated_at: "2026-08-22T10:05:00Z",
};

const customerReconciliationKey = "property-rental.customer-reconciliation.v2";

async function storeCustomerReconciliation(
  requirement: CustomerReconciliationRequirement,
) {
  expect(await reserveCustomerReconciliation(requirement)).toMatchObject({
    reserved: true,
  });
}

function mockAuthenticationApi(
  overrides: Partial<AuthenticationApi> = {},
): AuthenticationApi {
  return {
    signIn: vi.fn().mockResolvedValue({ phase: "authenticated", session }),
    changePassword: vi
      .fn()
      .mockResolvedValue({ phase: "authenticated", session }),
    completeMfa: vi.fn().mockResolvedValue({ phase: "authenticated", session }),
    beginMfaEnrollment: vi.fn().mockResolvedValue({
      method: "totp",
      provisioning_uri:
        "otpauth://totp/PropertyRental:test?secret=JBSWY3DPEHPK3PXP",
      qr_code_svg:
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>',
    }),
    confirmMfaEnrollment: vi
      .fn()
      .mockResolvedValue({ phase: "authenticated", session }),
    inspectSession: vi.fn().mockResolvedValue(session),
    reauthenticate: vi.fn().mockResolvedValue(session),
    issueRecoveryCodes: vi.fn().mockResolvedValue({
      set_id: "set-1",
      codes: ["code-one", "code-two"],
    }),
    regenerateRecoveryCodes: vi.fn().mockResolvedValue({
      set_id: "set-2",
      codes: ["replacement-one", "replacement-two"],
    }),
    liveRecoveryCodeSet: vi.fn().mockResolvedValue(null),
    logout: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const configuredProperty: PropertyBusinessConfiguration = {
  property_id: "property-1",
  name: "Riverside",
  address_text: "Phnom Penh",
  description: null,
  business_name: null,
  timezone_name: "Asia/Phnom_Penh",
  payment_methods: [],
  version: 3,
};

function propertyApiDouble(
  overrides: Partial<PropertyConfigurationApi> = {},
): PropertyConfigurationApi {
  return {
    load: vi.fn().mockResolvedValue(configuredProperty),
    updateSource: vi.fn(),
    updatePaymentMethods: vi.fn(),
    ...overrides,
  };
}

function customerApiDouble(overrides: Partial<CustomerApi> = {}): CustomerApi {
  return {
    list: vi.fn().mockResolvedValue({
      items: [],
      next_cursor: null,
      can_manage: true,
    }),
    get: vi.fn().mockRejectedValue(new Error("not used")),
    commandStatus: vi.fn().mockRejectedValue(new Error("not used")),
    create: vi.fn().mockRejectedValue(new Error("not used")),
    update: vi.fn().mockRejectedValue(new Error("not used")),
    deactivate: vi.fn().mockRejectedValue(new Error("not used")),
    financialSummary: vi.fn().mockRejectedValue(new Error("not used")),
    ...overrides,
  };
}

function reconciledCustomer(
  customerId: string,
  legalName = "Reconciled Customer",
): CustomerDetail {
  return {
    customer_id: customerId,
    legal_name: legalName,
    id_document_number: "N 0123456",
    date_of_birth: null,
    gender: null,
    nationality: null,
    phone_number: null,
    email_address: null,
    contact_address: null,
    memo: null,
    version: 1,
    active: true,
    deactivated_at: null,
    deactivation_reason: null,
    relationships: {
      reservations: [],
      primary_tenant_leases: [],
      signer_leases: [],
      occupancies: [],
      invoices: [],
      payments: [],
      customer_credit: [],
      refunds: [],
    },
    audit_history: [],
    audit_history_next_cursor: null,
    can_manage: true,
    can_deactivate: true,
    can_view_audit: false,
    audit_history_available: false,
  };
}

// V1-058 R1: every page has its own address; a test opens a page the way the menu link does.
function openPage(page: string) {
  act(() => {
    window.history.replaceState(null, "", `#/${page}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

function renderPropertyConfigurationApp(propertyApi: PropertyConfigurationApi) {
  render(
    <App
      api={mockAuthenticationApi()}
      buildId="test-build"
      environment="development"
      now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      propertyApi={propertyApi}
    />,
  );
}

async function signInAndLoadProperty(propertyId = "property-1") {
  openPage("settings");
  fireEvent.change(screen.getByLabelText("Username"), {
    target: { value: "manager" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const input = await screen.findByLabelText(
    "Configuration Property identifier",
  );
  fireEvent.change(input, { target: { value: propertyId } });
  fireEvent.click(
    screen.getByRole("button", { name: "Load business configuration" }),
  );
  return input;
}

function expectPropertyManagementHidden() {
  expect(
    screen.getByRole("heading", { name: "Business configuration access" }),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("Property name")).not.toBeInTheDocument();
}

describe("local sign-in", () => {
  it("TEST-FE-111 sends no Customer command when the encryption-key transaction aborts", async () => {
    indexedDatabaseWriteAborts = true;
    const requirement = {
      actorId: "actor-1",
      commandNonce: "12121212-1212-4212-8212-121212121212",
      kind: "create" as const,
      customerId: "customer-aborted-key",
      propertyId: "property-1",
      resultFingerprint: "b".repeat(64),
      requestFingerprint: "a".repeat(64),
      createSource: { legal_name: "Already created elsewhere" },
    };

    expect(await reserveCustomerReconciliation(requirement)).toEqual({
      existing: null,
      reserved: false,
      storageAvailable: false,
    });
    expect(window.localStorage.length).toBe(0);
  });

  it("TEST-FE-141 reopens Customer coordination storage after an IndexedDB version change", async () => {
    const first = {
      actorId: "actor-version-1",
      commandNonce: "14114114-1141-4141-8141-141141141141",
      kind: "create" as const,
      customerId: "customer-version-1",
      propertyId: "property-1",
      resultFingerprint: "b".repeat(64),
      requestFingerprint: "a".repeat(64),
      createSource: { legal_name: "First version" },
    };
    expect(await reserveCustomerReconciliation(first)).toMatchObject({
      reserved: true,
      storageAvailable: true,
    });
    expect(indexedDatabaseOpenCount).toBe(1);

    indexedDatabaseVersionChange?.();
    expect(await clearCustomerReconciliation(first)).toEqual({
      status: "cleared",
    });
    expect(indexedDatabaseOpenCount).toBe(2);
    const second = {
      ...first,
      actorId: "actor-version-2",
      commandNonce: "14114114-1141-4141-8141-141141141142",
      customerId: "customer-version-2",
      createSource: { legal_name: "Second version" },
    };
    expect(await reserveCustomerReconciliation(second)).toMatchObject({
      reserved: true,
      storageAvailable: true,
    });
    expect(indexedDatabaseOpenCount).toBe(2);
  });

  it("TEST-FE-001 renders an accessible local username and password form", () => {
    render(<App environment="development" buildId="test-build" />);

    // Login sub-slice L6: the full-screen sign-in layer in the CHETANA brand.
    expect(screen.getByRole("img", { name: "CHETANA" })).toBeInTheDocument();
    expect(screen.getByText("Residence Management")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAccessibleName("Sign in");
    expect(screen.getByLabelText("Username")).toHaveAttribute(
      "autocomplete",
      "username",
    );
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "autocomplete",
      "current-password",
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toHaveAttribute(
      "type",
      "submit",
    );
  });

  it("TEST-FE-002 shows safe support metadata outside production", () => {
    render(<App environment="development" buildId="test-build" />);

    expect(screen.getByText("development")).toBeInTheDocument();
    expect(screen.getByText("Build test-build")).toBeInTheDocument();
  });

  it("TEST-FE-003 does not show the environment indicator in production", () => {
    render(<App environment="production" buildId="release-1" />);

    expect(screen.queryByText("production")).not.toBeInTheDocument();
    expect(screen.getByText("Build release-1")).toBeInTheDocument();
  });

  it("TEST-FE-004 submits the labeled controls through the semantic form", async () => {
    const authenticate = vi.fn().mockResolvedValue({
      phase: "authenticated",
      session,
    });
    render(
      <App
        environment="development"
        buildId="test-build"
        authenticate={authenticate}
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "local-user" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "local-password" },
    });
    const form = screen
      .getByRole("button", { name: "Sign in" })
      .closest("form");
    expect(form).not.toBeNull();
    if (form === null) {
      throw new Error("sign-in form is missing");
    }
    fireEvent.submit(form);

    await waitFor(() => {
      expect(authenticate).toHaveBeenCalledWith({
        username: "local-user",
        password: "local-password",
      });
    });
    // UI v81 round 2: the app opens on Home with no welcome banner.
    expect(
      await screen.findByRole("heading", { level: 1, name: "Home" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument();
  });

  it("TEST-FE-221 mounts the Utilities workflow only in the authenticated workspace", async () => {
    openPage("utilities");
    const authenticate = vi.fn().mockResolvedValue({
      phase: "authenticated",
      session,
    });
    render(
      <App
        environment="development"
        buildId="utility-integration"
        authenticate={authenticate}
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    expect(
      screen.queryByRole("heading", { name: "Utilities" }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "utility-user" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "protected-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByRole("heading", { name: "Utilities", level: 3 }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-005 announces one generic, associated authentication failure", async () => {
    const authenticate = vi
      .fn()
      .mockRejectedValue(new Error("account disabled"));
    render(
      <App
        environment="development"
        buildId="test-build"
        authenticate={authenticate}
      />,
    );

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "possible-owner" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "The username or password is not right. Check both and try again.",
    );
    expect(alert).not.toHaveTextContent("disabled");
    expect(alert).toHaveFocus();
    expect(screen.getByRole("main")).toHaveAccessibleName("Sign in");
  });

  it("TEST-FE-006 exposes no first-Owner, external-provider, SMS, or security-question flow", () => {
    render(<App environment="development" buildId="test-build" />);

    expect(screen.queryByText(/create first owner/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/google|microsoft|auth0/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/sms|security question/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Forgot your password?" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-007 keeps native controls focusable in a logical keyboard order", () => {
    render(<App environment="development" buildId="test-build" />);

    const username = screen.getByLabelText("Username");
    const password = screen.getByLabelText("Password");
    const show = screen.getByRole("button", { name: "Show password" });
    const submit = screen.getByRole("button", { name: "Sign in" });
    const form = submit.closest("form");

    expect(form).not.toBeNull();
    expect(form?.querySelectorAll("input, button")).toEqual(
      expect.objectContaining({
        0: username,
        1: password,
        2: show,
        3: submit,
        length: 4,
      }),
    );

    for (const control of [username, password, show, submit]) {
      control.focus();
      expect(control).toHaveFocus();
    }
  });

  it("TEST-FE-008 allows retry after a generic failure, keeping the username and clearing the password", async () => {
    const authenticate = vi
      .fn()
      .mockRejectedValueOnce(new Error("unknown account"))
      .mockResolvedValueOnce({ phase: "authenticated", session });
    render(
      <App
        environment="development"
        buildId="test-build"
        authenticate={authenticate}
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "local-user" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "local-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The username or password is not right.",
    );
    // Login sub-slice L6: a password field is cleared after every failed try.
    expect(screen.getByLabelText("Username")).toHaveValue("local-user");
    expect(screen.getByLabelText("Password")).toHaveValue("");

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "local-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    // UI v81 round 2: the app opens on Home with no welcome banner.
    expect(
      await screen.findByRole("heading", { level: 1, name: "Home" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument();
    expect(authenticate).toHaveBeenCalledTimes(2);
  });

  it("TEST-FE-009 completes TOTP or single-use recovery-code challenge without revealing account state", async () => {
    const completeMfa = vi
      .fn()
      .mockResolvedValue({ phase: "authenticated", session });
    const api = mockAuthenticationApi({
      signIn: vi
        .fn()
        .mockResolvedValue({ phase: "mfa_required", session: null }),
      completeMfa,
    });
    render(
      <App
        api={api}
        environment="development"
        buildId="test-build"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "local-user" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "local-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByRole("heading", { name: "Two-step sign-in" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Lost your phone? Use a recovery code",
      }),
    );
    fireEvent.change(screen.getByLabelText("Recovery code"), {
      target: { value: " one-time-code " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(completeMfa).toHaveBeenCalledWith({
        method: "recovery_code",
        code: "one-time-code",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Recovery code used. If your phone is lost, ask the Owner to reset your two-step sign-in.",
    );
    expect(screen.queryByText(/account disabled/i)).not.toBeInTheDocument();
  });

  it("TEST-FE-010 presents enrollment material once and confirms protected TOTP enrollment", async () => {
    const api = mockAuthenticationApi({
      signIn: vi
        .fn()
        .mockResolvedValue({ phase: "mfa_enrollment_required", session: null }),
    });
    render(<App api={api} environment="development" buildId="test-build" />);
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByRole("heading", { name: "Set up two-step sign-in" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("img", {
        name: "QR code for your authenticator app",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("JBSW Y3DP EHPK 3PXP")).toBeInTheDocument();
    expect(api.beginMfaEnrollment).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("6-digit code"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => {
      expect(api.confirmMfaEnrollment).toHaveBeenCalledWith("123456");
    });
    expect(
      await screen.findByRole("heading", { name: "Your recovery codes" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("JBSW Y3DP EHPK 3PXP")).not.toBeInTheDocument();
  });

  it("TEST-FE-011 returns expired sessions to sign-in without claiming unsaved commands succeeded", async () => {
    vi.useFakeTimers();
    const api = mockAuthenticationApi({
      // L6 review round 1: the server is asked first and says the session ended.
      inspectSession: vi.fn().mockRejectedValue(new AuthenticationError()),
    });
    render(
      <App
        api={api}
        environment="development"
        buildId="test-build"
        now={() => new Date("2026-08-22T10:29:59Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "local-user" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("main")).toHaveAccessibleName("Home");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    // Login sub-slice L6: the signed-out screen for 30 minutes without use.
    expect(screen.getByRole("main")).toHaveAccessibleName(
      "You were signed out",
    );
    expect(
      screen.getByText(/Nobody used the app on this computer for 30 minutes/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Anything you had not saved was not saved/),
    ).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("TEST-FE-710 stays signed in and says so when sign-out does not reach the server", async () => {
    const api = mockAuthenticationApi({
      logout: vi.fn().mockRejectedValue(new Error("offline")),
    });
    render(
      <App
        api={api}
        environment="development"
        buildId="test-build"
        now={() => new Date("2026-08-22T10:01:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "local-user" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    // V1-058 R1: the signed-in app is the shell, whose work area is named after the open page.
    await screen.findByRole("button", { name: "Sign out" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    // Login L8 review: the server's session may still be alive, so the next person must not
    // get a sign-in screen that hides it.
    expect(
      await screen.findByText(/Sign out did not reach the office computer/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Sign in" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeEnabled();
    expect(api.logout).toHaveBeenCalledOnce();
  });

  it("TEST-FE-2863 asks at sign out while Budget has amounts that are not sent, and another page of the app keeps them with no question", async () => {
    // UX-57 (DL-406): the language switch is off in the app; this test turns it on.
    vi.stubGlobal("chetanaLanguageSwitch", true);
    // The owner's words of 17/12/2026 (T30), character for character.
    const question = {
      en: "Sign out now? The budget amounts you typed are not sent yet. If you sign out, they are lost.",
      km: "ចាកចេញឥឡូវនេះឬ? ចំនួនថវិកាដែលអ្នកបានវាយមិនទាន់បានផ្ញើទេ។ ប្រសិនបើអ្នកចាកចេញ ចំនួនទាំងនេះនឹងបាត់។",
    };
    const sheet: BudgetSheet = {
      today: "2026-08-22",
      years: [{ fiscal_year: 2027, status: "OPEN" }],
      year: 2027,
      accounts: [
        {
          code: "6050",
          name_en: "Repairs and maintenance",
          name_km: null,
          account_type: "EXPENSE",
        },
      ],
      budgets: [],
      earlier_lines: [],
    };
    const budgetApi: BudgetApi = {
      read: vi.fn(() => Promise.resolve(sheet)),
      send: vi.fn(() => Promise.resolve()),
      decide: vi.fn(() => Promise.resolve()),
    };
    const authentication = mockAuthenticationApi();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    openPage("budget");
    render(
      <App
        accessApi={{
          read: vi.fn().mockResolvedValue({
            actor_id: session.actor_id,
            capabilities: ["ledger.read", "ledger.budgets.prepare"].map(
              (capability) => ({ capability, property_ids: ["property-1"] }),
            ),
          }),
        }}
        api={authentication}
        budgetApi={budgetApi}
        buildId="test-build"
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "accountant" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: /^6050 ·/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("December"), {
      target: { value: "300" },
    });
    const use = within(dialog).getAllByRole("button").at(-1);
    if (use === undefined) throw new Error("the dialog has no button");
    fireEvent.click(use);

    const questions = () => confirm.mock.calls.length;
    /** A menu link: the address changes, and the browser says which address it was. */
    const follow = (page: string) => {
      const oldURL = window.location.href;
      act(() => {
        window.history.pushState(null, "", `#/${page}`);
        window.dispatchEvent(
          new HashChangeEvent("hashchange", {
            oldURL,
            newURL: window.location.href,
          }),
        );
      });
    };
    const budgetShows = (moment: string) => {
      const page = document.querySelector<HTMLElement>('[data-page="budget"]');
      if (page === null) throw new Error(`${moment}: no Budget page`);
      expect(page, `${moment}: Budget is not the page shown`).toBeVisible();
      expect(
        within(page).getByRole("row", { name: /^6050 ·/ }),
        `${moment}: the typed amount is gone`,
      ).toHaveTextContent("$300.00");
    };

    budgetShows("after the dialog");
    follow("account");
    expect(document.querySelector('[data-page="budget"]')).not.toBeVisible();
    follow("budget");
    expect(
      questions(),
      `Another page of the app and back: questions ${String(questions())}, want 0`,
    ).toBe(0);
    budgetShows("after another page of the app");

    // Cancel: still signed in, and Budget opens again with the amounts.
    follow("account");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(
      questions(),
      `Sign out with amounts not sent: questions ${String(questions())}, want 1`,
    ).toBe(1);
    expect(confirm).toHaveBeenLastCalledWith(question.en);
    expect(authentication.logout).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#/budget");
    budgetShows("after Cancel");

    fireEvent.click(screen.getByRole("button", { name: "ខ្មែរ" }));
    fireEvent.click(screen.getByRole("button", { name: "ចាកចេញ" }));
    expect(confirm).toHaveBeenLastCalledWith(question.km);
    expect(authentication.logout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "EN" }));

    // OK: signed out, and nothing asks any more.
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(questions()).toBe(3);
    expect(await screen.findByLabelText("Username")).toBeInTheDocument();
    expect(authentication.logout).toHaveBeenCalledOnce();
    const reload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(reload);
    expect(
      reload.defaultPrevented,
      "after sign out a reload still asks about the budget",
    ).toBe(false);
  });

  it("TEST-FE-2871 keeps the amounts put on Budget, and its sends with no clear answer, when the sign-in ends, until the same person signs in again in this tab; a failed try of another person deletes nothing, and a sign-in of another person or Sign out deletes them", async () => {
    // UX-57 (DL-406): the language switch is off in the app; this test turns it on.
    vi.stubGlobal("chetanaLanguageSwitch", true);
    // The owner's words of 17/12/2026 (T50), character for character.
    const kept = {
      en: "The budget amounts you put on the Budget page are still in this tab. Sign in again here and open Budget to go on. If you reload or close this tab, or another person signs in here, amounts that are not sent are lost.",
      km: "ចំនួនថវិកាដែលអ្នកបានដាក់នៅទំព័រថវិកា នៅតែមានក្នុងផ្ទាំងនេះ។ សូមចូលម្តងទៀតនៅទីនេះ ហើយបើកទំព័រថវិកា ដើម្បីបន្ត។ ប្រសិនបើអ្នកផ្ទុកទំព័រឡើងវិញ បិទផ្ទាំងនេះ ឬមានអ្នកផ្សេងចូលនៅទីនេះ ចំនួនដែលមិនទាន់ផ្ញើនឹងបាត់។",
    };
    const notKnown = "it is not known if this was saved";
    const sheet: BudgetSheet = {
      today: "2026-08-22",
      years: [{ fiscal_year: 2027, status: "OPEN" }],
      year: 2027,
      accounts: [
        {
          code: "6050",
          name_en: "Repairs and maintenance",
          name_km: null,
          account_type: "EXPENSE",
        },
      ],
      budgets: [],
      earlier_lines: [],
    };
    const people = new Map([
      ["accountant", "actor-1"],
      ["other-accountant", "actor-2"],
    ]);
    const beforeTheEnd = () => new Date("2026-08-22T10:10:00Z").getTime();
    const afterTheEnd = () => new Date("2026-08-23T10:00:01Z").getTime();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);

    /** The app in a new tab, with the first person signed in and 300 typed for December. */
    const openTab = async (end: "30-minute" | "24-hour" = "30-minute") => {
      cleanup();
      confirm.mockClear();
      const wrong: string[] = [];
      let person = "";
      let readFails = false;
      const budgetApi: BudgetApi = {
        read: () =>
          readFails
            ? Promise.reject(new LedgerError())
            : Promise.resolve(sheet),
        send: vi.fn(() => Promise.resolve()),
        decide: () => Promise.resolve(),
      };
      const authentication = mockAuthenticationApi({
        signIn: ({ username, password }) => {
          if (password === "wrong")
            return Promise.reject(new AuthenticationError());
          if (password === "then-a-code")
            return Promise.resolve({ phase: "mfa_required", session: null });
          person = people.get(username) ?? "";
          return Promise.resolve({
            phase: "authenticated",
            session: {
              ...session,
              actor_id: person,
              // The 24-hour limit comes first when the 30 minutes end after it.
              ...(end === "24-hour"
                ? { idle_expires_at: "2026-08-23T10:20:00Z" }
                : {}),
            },
          });
        },
        completeMfa: () => Promise.reject(new AuthenticationError()),
        // The server is asked when the time is over, and says that the session ended.
        inspectSession: () => Promise.reject(new AuthenticationError()),
      });
      const accessApi = {
        read: () =>
          Promise.resolve({
            actor_id: person,
            capabilities: ["ledger.read", "ledger.budgets.prepare"].map(
              (capability) => ({ capability, property_ids: ["property-1"] }),
            ),
          }),
      };
      const at = (now: () => number) => (
        <App
          accessApi={accessApi}
          api={authentication}
          budgetApi={budgetApi}
          buildId="test-build"
          environment="development"
          now={now}
        />
      );
      const { rerender } = render(at(beforeTheEnd));

      const budgetPage = () => {
        const page = document.querySelector<HTMLElement>(
          '[data-page="budget"]',
        );
        if (page === null) throw new Error("no Budget page");
        return page;
      };
      const enter = (username: string, password: string) => {
        const again = screen.queryByRole("button", { name: "Sign in again" });
        if (again !== null) fireEvent.click(again);
        fireEvent.change(screen.getByLabelText("Username"), {
          target: { value: username },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
          target: { value: password },
        });
        fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      };
      const signIn = async (username: string) => {
        enter(username, "password");
        await screen.findByRole("button", { name: "Sign out" });
        openPage("budget");
      };
      /** What Budget shows for the whole year of the account. */
      const amount = async () => {
        const row = await within(budgetPage()).findByRole("row", {
          name: /^6050 ·/,
        });
        return within(row).getAllByRole("cell").at(-1)?.textContent;
      };
      const tab = {
        budgetApi,
        budgetPage,
        enter,
        signIn,
        /** The time is over: the app asks the server, and the signed-out screen shows. */
        endSignIn: async () => {
          rerender(at(afterTheEnd));
          expect(
            await screen.findByRole("heading", { name: "You were signed out" }),
          ).toBeInTheDocument();
          expect(
            screen.getByText(
              end === "24-hour"
                ? /You were signed in for 24 hours/
                : /Nobody used the app on this computer for 30 minutes/,
            ),
          ).toBeInTheDocument();
          rerender(at(beforeTheEnd));
        },
        failReads: (fails: boolean) => {
          readFails = fails;
        },
        wantAmount: async (moment: string, want: string) => {
          const found = await amount();
          if (found !== want)
            wrong.push(
              `${moment}: the typed amount is ${String(found)}, want ${want}`,
            );
        },
        wantReload: (moment: string, want: "asks" | "does not ask") => {
          const reload = new Event("beforeunload", { cancelable: true });
          window.dispatchEvent(reload);
          const found = reload.defaultPrevented ? "asks" : "does not ask";
          if (found !== want)
            wrong.push(`${moment}: a reload ${found}, want: ${want}`);
        },
        wantKept: (moment: string, language: "en" | "km" = "en") => {
          const words = screen.getByRole("main").textContent;
          if (!words.includes(kept[language]))
            wrong.push(
              `${moment}: the sentence that the amounts are still in this tab is not there (${language})`,
            );
          // It may be sent: only the owner's sentence speaks of amounts that are not sent.
          if (/not sent/i.test(words.replace(kept.en, "")))
            wrong.push(`${moment}: the screen says that they are not sent`);
        },
        wantNotKnown: (moment: string) => {
          if (!budgetPage().textContent.includes(notKnown))
            wrong.push(
              `${moment}: Budget does not say that it is not known if the send was saved`,
            );
        },
        wrong,
        /** One line for each wrong state of this tab. */
        report: (name: string) => {
          expect.soft(wrong.length, `${name}:\n${wrong.join("\n")}\n`).toBe(0);
        },
      };

      await signIn("accountant");
      fireEvent.click(
        await within(budgetPage()).findByRole("button", { name: /^6050 ·/ }),
      );
      const dialog = screen.getByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText("December"), {
        target: { value: "300" },
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Use these amounts" }),
      );
      expect(await amount()).toBe("$300.00");
      return tab;
    };

    for (const end of ["30-minute", "24-hour"] as const) {
      const tab = await openTab(end);
      await tab.endSignIn();
      const signedOut = `on the signed-out screen after the ${end} end`;
      tab.wantKept(signedOut);
      fireEvent.click(screen.getByRole("button", { name: "ខ្មែរ" }));
      tab.wantKept(signedOut, "km");
      fireEvent.click(screen.getByRole("button", { name: "EN" }));
      tab.wantReload(signedOut, "asks");
      await tab.signIn("accountant");
      await tab.wantAmount(
        `after the ${end} end and a new sign-in of the same person`,
        "$300.00",
      );
      tab.report(`The ${end} end`);
    }

    {
      const tab = await openTab();
      await tab.endSignIn();
      tab.enter("other-accountant", "wrong");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The username or password is not right.",
      );
      tab.wantReload("after a wrong password of another person", "asks");
      tab.enter("other-accountant", "then-a-code");
      fireEvent.change(await screen.findByLabelText("6-digit code"), {
        target: { value: "123456" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "That code is not right.",
      );
      tab.wantReload("after a wrong code of another person", "asks");
      fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
      await tab.signIn("accountant");
      await tab.wantAmount(
        "after two failed tries of another person and a new sign-in of the first",
        "$300.00",
      );
      tab.report("A failed try of another person");
    }

    {
      const tab = await openTab();
      let endSend = (): void => undefined;
      vi.mocked(tab.budgetApi.send).mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          endSend = () => {
            reject(new LedgerError());
          };
        }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Send to the Owner" }),
      );
      await tab.endSignIn();
      await tab.signIn("other-accountant");
      await tab.wantAmount("after a sign-in of another person", "$0.00");
      await act(async () => {
        endSend();
        await Promise.resolve();
      });
      if (tab.budgetPage().textContent.includes(notKnown))
        tab.wrong.push(
          "after a sign-in of another person: Budget speaks of the first person's send",
        );
      tab.wantReload("after a sign-in of another person", "does not ask");
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await screen.findByLabelText("Username");
      if (confirm.mock.calls.length > 0)
        tab.wrong.push(
          "at the sign out of another person: the app asks about the first person's amounts",
        );
      await tab.signIn("accountant");
      await tab.wantAmount(
        "after another person and a new sign-in of the first",
        "$0.00",
      );
      tab.report("A sign-in of another person");
    }

    {
      const tab = await openTab();
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await screen.findByLabelText("Username");
      if (screen.getByRole("main").textContent.includes(kept.en))
        tab.wrong.push(
          "after Sign out: the screen says that the amounts are still in this tab",
        );
      tab.wantReload("after Sign out", "does not ask");
      await tab.signIn("accountant");
      await tab.wantAmount(
        "after Sign out and a new sign-in of the same person",
        "$0.00",
      );
      tab.report("Sign out");
    }

    // DL-395: a send with no clear answer may be saved, so it is never forgotten.
    for (const ends of [
      "before the sign-in ends",
      "on the signed-out screen",
      "after the new sign-in",
    ] as const) {
      const tab = await openTab();
      let endSend = (): void => undefined;
      vi.mocked(tab.budgetApi.send).mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          endSend = () => {
            reject(new LedgerError());
          };
        }),
      );
      const noAnswer = async () => {
        // T51: Budget reads itself again after no clear answer. That read fails here, so the send
        // stays not known.
        tab.failReads(true);
        await act(async () => {
          endSend();
          await Promise.resolve();
        });
      };
      fireEvent.click(
        screen.getByRole("button", { name: "Send to the Owner" }),
      );
      if (ends === "before the sign-in ends") {
        await noAnswer();
        expect(tab.budgetPage()).toHaveTextContent(notKnown);
      }
      await tab.endSignIn();
      if (ends === "on the signed-out screen") await noAnswer();
      tab.wantKept("on the signed-out screen");
      const back = "after a new sign-in of the same person";
      if (ends === "after the new sign-in") {
        await tab.signIn("accountant");
        await tab.wantAmount(back, "$300.00");
        await noAnswer();
        tab.wantNotKnown(back);
      } else {
        // Only a read that works can tell what became of the send, so this one fails first.
        tab.failReads(true);
        await tab.signIn("accountant");
        const retry = await within(tab.budgetPage()).findByRole("button", {
          name: "Try again",
        });
        tab.wantNotKnown(back);
        tab.failReads(false);
        fireEvent.click(retry);
        await tab.wantAmount(back, "$300.00");
      }
      tab.report(`A send that ends with no clear answer ${ends}`);
    }
  });

  it("TEST-FE-2937 (UX-45, DL-413) Sign out asks first while a payment may be saved, and a no or a failed sign-out keeps the form, its warning and its key", async () => {
    // The words of the approved plan (T103), character for character.
    const MAY_BE_SAVED =
      "Sign out now? It is not known if a payment was saved: $400.00 from Test Tenant. If you sign out, this warning is gone. Look in Payments before you record it again.";
    const EARLIER_SAVED =
      "Sign out now? An earlier press was saved. What you entered after it was not. If you sign out, this warning is gone. Look in Payments before you record it again.";
    const BUDGET_NOT_SENT =
      "Sign out now? The budget amounts you typed are not sent yet. If you sign out, they are lost.";
    /** How each warning on the form starts. */
    const NOT_KNOWN =
      "It is not known if a payment was saved: $400.00 from Test Tenant.";
    const SAVED_BEFORE = "An earlier press was saved.";

    const TENANT = "customer-one";
    const REFUSED = new InvoiceClientError(409, "CONFLICT", false);
    const beforeTheEnd = () => new Date("2026-08-22T10:10:00Z").getTime();
    const afterTheEnd = () => new Date("2026-08-23T10:00:01Z").getTime();
    const confirm = vi.spyOn(window, "confirm");
    const settle = () =>
      act(async () => {
        await new Promise((done) => {
          setTimeout(done, 0);
        });
      });
    const count = (many: number, word: string) =>
      `${String(many)} ${word}${many === 1 ? "" : "s"}`;
    /** Soft, so that one run names every wrong case. */
    const want = (where: string, wanted: string, found: string) => {
      expect
        .soft(found, `${where}: expected ${wanted}; found ${found}`)
        .toBe(wanted);
    };

    /**
     * The app in a new tab, signed in, with Receive payment open and $400.00 typed. `sends`: what
     * becomes of each send. "lost": the server handles it, and its answer does not come back. The
     * server saves a new key once, gives the first answer again for the same values, and refuses
     * other values with a stored key.
     */
    const openForm = async ({
      sends = [],
      budget = false,
      logout = () => Promise.resolve(),
    }: {
      sends?: ("answer" | "lost" | InvoiceClientError)[];
      /** $300.00 is typed on Budget first, and is not sent. */
      budget?: boolean;
      logout?: () => Promise<void>;
    } = {}) => {
      cleanup();
      confirm.mockReset();
      confirm.mockReturnValue(false);

      const keys = new Set<string>();
      const stored = new Map<
        string,
        { values: string; result: ReceiveResult }
      >();
      const save = (input: ReceiveInput, key: string): ReceiveResult => {
        const values = JSON.stringify(input);
        const first = stored.get(key);
        if (first !== undefined) {
          if (first.values !== values)
            throw new InvoiceClientError(409, "IDEMPOTENCY_KEY_REUSED", false);
          return first.result;
        }
        const cents = input.amount.minor_units;
        const result: ReceiveResult = {
          paymentId: `payment-${String(stored.size + 1)}`,
          receiptNumber: `RCP${String(260_101 + stored.size)}`,
          currency: "USD",
          receivedMinor: cents,
          usdCents: cents,
          allocations: [
            { kind: "INVOICE", invoiceNumber: "INV260006", amount: cents },
          ],
          left: 0,
          credit: 0,
        };
        stored.set(key, { values, result });
        return result;
      };
      const notUsed = () => Promise.reject(new Error("not used"));
      const paymentsApi: PaymentsApi = {
        payable: () =>
          Promise.resolve([
            {
              kind: "INVOICE",
              id: "inv-one",
              invoiceId: "inv-one",
              invoiceNumber: "INV260006",
              category: "RENT",
              dueDate: "2026-08-05",
              owed: 50_000,
            },
          ]),
        methods: () =>
          Promise.resolve([
            { id: "method-cash", code: "CASH", displayName: "Cash" },
          ]),
        khrRate: () => Promise.resolve({ rate: 4_000 }),
        receive: (_property, input, key) =>
          new Promise((resolve) => {
            keys.add(key);
            const send = sends.shift() ?? "answer";
            if (send === "answer") {
              resolve(save(input, key));
              return;
            }
            if (send !== "lost") throw send;
            try {
              save(input, key);
            } catch {
              // Refused: nothing is saved, and nobody hears of it.
            }
            throw new InvoiceClientError(null, "NETWORK", true);
          }),
        confirm: notUsed,
        summary: notUsed,
        receipt: notUsed,
        reprint: notUsed,
        lateCharge: notUsed,
        reduceLateCharge: notUsed,
      };

      const sheet: BudgetSheet = {
        today: "2026-08-22",
        years: [{ fiscal_year: 2027, status: "OPEN" }],
        year: 2027,
        accounts: [
          {
            code: "6050",
            name_en: "Repairs and maintenance",
            name_km: null,
            account_type: "EXPENSE",
          },
        ],
        budgets: [],
        earlier_lines: [],
      };
      const budgetApi: BudgetApi = {
        read: () => Promise.resolve(sheet),
        send: () => Promise.resolve(),
        decide: () => Promise.resolve(),
      };
      const authentication = mockAuthenticationApi({
        // The server is asked when the time is over, and says that the session ended.
        inspectSession: () => Promise.reject(new AuthenticationError()),
        logout: vi.fn(logout),
      });
      const accessApi = {
        read: () =>
          Promise.resolve({
            actor_id: session.actor_id,
            capabilities: [
              "payments.read",
              "payments.record",
              "payments.allocate",
              "invoices.read",
              "leases.read",
              "customers.read",
              "ledger.read",
              "ledger.budgets.prepare",
            ].map((capability) => ({
              capability,
              property_ids: ["property-1"],
            })),
          }),
      };
      const invoiceApi = {
        ...invoiceClient,
        list: () =>
          Promise.resolve({ items: [], next_cursor: null, capabilities: [] }),
      };
      const leaseApi = {
        ...leaseClient,
        list: () =>
          Promise.resolve({
            items: [
              {
                lease_id: "lease-one",
                unit_number: "U204",
                primary_tenant_id: TENANT,
                primary_tenant_name: "Test Tenant",
                status: "SIGNED",
                start_date: "2026-03-01",
              } as LeaseResource,
            ],
            next_cursor: null,
            can_create: false,
          }),
      };
      const customerApi = customerApiDouble();
      const at = (now: () => number) => (
        <App
          accessApi={accessApi}
          api={authentication}
          budgetApi={budgetApi}
          buildId="test-build"
          customerApi={customerApi}
          environment="development"
          invoiceApi={invoiceApi}
          leaseApi={leaseApi}
          now={now}
          paymentsApi={paymentsApi}
        />
      );
      openPage(budget ? "budget" : "payments/receive");
      const { rerender } = render(at(beforeTheEnd));
      fireEvent.change(screen.getByLabelText("Username"), {
        target: { value: "manager" },
      });
      fireEvent.change(screen.getByLabelText("Password"), {
        target: { value: "password" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      if (budget) {
        fireEvent.click(await screen.findByRole("button", { name: /^6050 ·/ }));
        const dialog = screen.getByRole("dialog");
        fireEvent.change(within(dialog).getByLabelText("December"), {
          target: { value: "300" },
        });
        fireEvent.click(
          within(dialog).getByRole("button", { name: "Use these amounts" }),
        );
        openPage("payments/receive");
      }

      const field = (id: string) =>
        document.getElementById(id) as HTMLInputElement | null;
      const type = (id: string, value: string) => {
        const box = field(id);
        if (box === null) throw new Error(`no field ${id}`);
        fireEvent.change(box, { target: { value } });
      };
      await waitFor(() => {
        expect(field("rp-method")?.value).toBe("method-cash");
      });
      type("rp-cust", TENANT);
      await settle();
      type("rp-amt", "400.00");

      const inStep = async (name: string) => {
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", { name }),
        );
        await settle();
      };
      /** One press on Receive payment, in the form and in the confirm step. */
      const press = async () => {
        const button = field("rp-amt")
          ?.closest("form")
          ?.querySelector<HTMLElement>('button[type="submit"]');
        if (button === null || button === undefined)
          throw new Error("no Receive payment button");
        fireEvent.click(button);
        await settle();
        await inStep("Receive payment");
      };
      /** The form with its amount and its warning, or what shows in its place. */
      const shows = (): string => {
        const amount = field("rp-amt");
        if (amount !== null && amount.closest("[hidden]") === null) {
          const words = [...document.querySelectorAll(".ui-notice.warn")]
            .map((notice) => notice.textContent)
            .join(" ");
          const warning = [NOT_KNOWN, SAVED_BEFORE].find((start) =>
            words.includes(start),
          );
          return `the form with ${amount.value} and ${warning === undefined ? "no warning" : `the warning "${warning}"`}`;
        }
        const signedOut =
          screen.queryByRole("button", { name: "Sign out" }) === null;
        return `the form gone (${signedOut ? "signed out" : `at ${window.location.hash}`})`;
      };
      return {
        authentication,
        type,
        press,
        cancel: () => inStep("Cancel"),
        shows,
        signOut: async () => {
          fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
          await settle();
        },
        /** The time is over: the app asks the server, and the signed-out screen shows. */
        endSignIn: async () => {
          rerender(at(afterTheEnd));
          expect(
            await screen.findByRole("heading", { name: "You were signed out" }),
          ).toBeInTheDocument();
        },
        questions: () => confirm.mock.calls.map(([question]) => question),
        /** How many questions came, and what shows then; the words of a question that came. */
        wantQuestion: (where: string, question: string, wanted: string) => {
          const asked = confirm.mock.calls.map(([words]) => words);
          want(
            where,
            `1 question and ${wanted}`,
            `${count(asked.length, "question")} and ${shows()}`,
          );
          if (asked.length > 0)
            want(`${where}, the words`, question, asked.join(" / "));
        },
        /** The key is kept: the next press saves nothing more and shows the one payment. */
        wantOnePayment: async (where: string) => {
          const words = (payments: number, sent: number, recorded: boolean) =>
            `${count(payments, "payment")} saved with ${count(sent, "key")} and ${recorded ? '"Payment recorded" with RCP260101' : "no result"}`;
          const wanted = words(1, 1, true);
          if (field("rp-amt") === null) {
            want(`${where}, the next press`, wanted, "no form to press on");
            return;
          }
          await press();
          want(
            `${where}, the next press`,
            wanted,
            words(
              stored.size,
              keys.size,
              screen.queryByText("Payment recorded") !== null &&
                document.body.textContent.includes("RCP260101"),
            ),
          );
        },
      };
    };
    const FORM = `the form with 400.00 and the warning "${NOT_KNOWN}"`;

    // 1. A payment that may be saved, and Cancel.
    let where = "Sign out while a payment may be saved, then Cancel";
    let tab = await openForm({ sends: ["lost"] });
    await tab.press();
    await tab.cancel();
    want("No clear answer, then Cancel in the confirm step", FORM, tab.shows());
    await tab.signOut();
    tab.wantQuestion(where, MAY_BE_SAVED, FORM);
    await tab.wantOnePayment(where);

    // 2. The server said that an earlier press was saved, and its answer was lost again.
    where = "Sign out after an earlier press was saved, then Cancel";
    const FORM_SAVED = `the form with 450.00 and the warning "${SAVED_BEFORE}"`;
    tab = await openForm({ sends: ["lost", "answer", "lost"] });
    await tab.press();
    await tab.cancel();
    tab.type("rp-amt", "450.00");
    await tab.press();
    await tab.cancel();
    want("An earlier press was saved, then Cancel", FORM_SAVED, tab.shows());
    await tab.signOut();
    tab.wantQuestion(where, EARLIER_SAVED, FORM_SAVED);
    await tab.wantOnePayment(where);

    // 3. Budget has amounts that are not sent too. Whichever question gets the no, the person stays
    // on the form: another page would close it, and its key would be gone.
    for (const [no, yes] of [
      ["every question", []],
      ["the question about Budget", [MAY_BE_SAVED]],
      ["the question about the payment", [BUDGET_NOT_SENT]],
    ] as const) {
      where = `Sign out while Budget amounts are not sent and a payment may be saved, no to ${no}`;
      tab = await openForm({ sends: ["lost"], budget: true });
      await tab.press();
      await tab.cancel();
      confirm.mockImplementation((question) =>
        yes.some((words) => words === question),
      );
      await tab.signOut();
      want(where, FORM, tab.shows());
      await tab.wantOnePayment(where);
    }

    // 4. OK signs out, and nothing asks after it.
    where = "Sign out while a payment may be saved, then OK";
    tab = await openForm({ sends: ["lost"] });
    await tab.press();
    await tab.cancel();
    confirm.mockReturnValue(true);
    await tab.signOut();
    tab.wantQuestion(where, MAY_BE_SAVED, "the form gone (signed out)");
    expect(tab.authentication.logout).toHaveBeenCalledOnce();
    const reload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(reload);
    want(
      `${where}, a reload after it`,
      "no question",
      reload.defaultPrevented ? "a question" : "no question",
    );

    // 5. OK, but the server does not confirm the sign-out: the person stays signed in.
    where = "Sign out while a payment may be saved, OK, not confirmed";
    tab = await openForm({
      sends: ["lost"],
      logout: () => Promise.reject(new Error("offline")),
    });
    await tab.press();
    await tab.cancel();
    confirm.mockReturnValue(true);
    await tab.signOut();
    expect(
      await screen.findByText(/Sign out did not reach the office computer/),
    ).toBeInTheDocument();
    tab.wantQuestion(where, MAY_BE_SAVED, FORM);
    await tab.wantOnePayment(where);

    // 6. The sign-in ends by itself: nothing asks and nothing holds the person.
    tab = await openForm({ sends: ["lost"] });
    await tab.press();
    await tab.cancel();
    await tab.endSignIn();
    want(
      "The sign-in ends while a payment may be saved",
      "0 questions",
      count(tab.questions().length, "question"),
    );

    // 7. No payment may be saved: Sign out does not ask.
    for (const [what, sends, before] of [
      ["an amount is only typed", [], () => Promise.resolve()],
      [
        "the only press was refused",
        [REFUSED],
        async () => {
          await tab.press();
          await tab.cancel();
        },
      ],
      ["the payment is saved", ["answer"], () => tab.press()],
    ] as const) {
      tab = await openForm({ sends: [...sends] });
      await before();
      await tab.signOut();
      want(
        `Sign out when ${what}`,
        "0 questions and the form gone (signed out)",
        `${count(tab.questions().length, "question")} and ${tab.shows()}`,
      );
      expect(tab.authentication.logout).toHaveBeenCalledOnce();
    }
  });

  it("TEST-FE-013 presents recovery codes once and clears accessible material on acknowledgement", async () => {
    openPage("account");
    const api = mockAuthenticationApi();
    render(
      <App
        api={api}
        environment="development"
        buildId="test-build"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "owner" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Generate one-time recovery codes",
      }),
    );

    expect(
      await screen.findByRole("region", { name: "One-time recovery codes" }),
    ).toHaveTextContent("code-one");
    fireEvent.click(
      screen.getByRole("button", {
        name: "I saved these codes—clear them",
      }),
    );
    expect(
      screen.queryByRole("region", { name: "One-time recovery codes" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("code-one")).not.toBeInTheDocument();
  });

  it("TEST-FE-707 shows the live recovery-code set and replaces it by its id, and a refused read keeps the person signed in", async () => {
    openPage("account");
    let answerLiveSet!: (value: RecoveryCodeSetSummary) => void;
    const api = mockAuthenticationApi({
      liveRecoveryCodeSet: vi
        .fn()
        .mockReturnValueOnce(
          new Promise<RecoveryCodeSetSummary>((resolve) => {
            answerLiveSet = resolve;
          }),
        )
        .mockResolvedValue({
          set_id: "set-2",
          created_at: "2026-08-22T10:10:00Z",
          made_by: "regenerated",
          usable_count: 2,
        }),
    });
    render(
      <App
        api={api}
        environment="development"
        buildId="test-build"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "owner" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByRole("heading", { name: "Recovery safety" }),
    ).toBeInTheDocument();
    // Review round 2: nothing about the codes while the read runs.
    expect(
      screen.queryByText(/Your recovery codes could not be checked/),
    ).not.toBeInTheDocument();
    await act(async () => {
      answerLiveSet({
        set_id: "bootstrap-set",
        created_at: "2026-08-20T08:00:00Z",
        made_by: "other",
        usable_count: 10,
      });
      await Promise.resolve();
    });
    expect(
      await screen.findByText(
        "Your recovery codes: 10 still work. Made by the server set-up 20/08/2026 15:00.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Generate one-time recovery codes",
      }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Replace my recovery codes" }),
    );
    await waitFor(() => {
      expect(api.regenerateRecoveryCodes).toHaveBeenCalledWith("bootstrap-set");
    });
    expect(
      await screen.findByRole("region", { name: "One-time recovery codes" }),
    ).toHaveTextContent("replacement-one");
    fireEvent.click(
      screen.getByRole("button", { name: "I saved these codes—clear them" }),
    );
    expect(
      await screen.findByText(/Your recovery codes: 2 still work\. Replaced/),
    ).toBeInTheDocument();
    cleanup();

    const refused = mockAuthenticationApi({
      liveRecoveryCodeSet: vi.fn().mockRejectedValue(new AuthenticationError()),
    });
    render(
      <App
        api={refused}
        environment="development"
        buildId="test-build"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "owner" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByText(/Your recovery codes could not be checked/),
    ).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAccessibleName("My account");
    expect(refused.logout).not.toHaveBeenCalled();
  });

  it("TEST-FE-682 asks for a new password after a one-time password and shows the rule", async () => {
    const changePassword = vi
      .fn()
      .mockRejectedValueOnce(new PasswordRuleError())
      .mockResolvedValueOnce({
        phase: "mfa_enrollment_required",
        session: null,
      });
    const api = mockAuthenticationApi({
      signIn: vi.fn().mockResolvedValue({
        phase: "password_change_required",
        session: null,
      }),
      changePassword,
    });
    render(<App api={api} environment="development" buildId="test-build" />);
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "staff-one" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "k7m2-x9qp-4hrt-w3nd" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByRole("heading", { name: "Choose a new password" }),
    ).toBeInTheDocument();
    expect(screen.getByText("At least 15 characters")).toBeInTheDocument();
    expect(screen.getByText("No more than 128 characters")).toBeInTheDocument();

    const save = screen.getByRole("button", { name: "Save new password" });
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "a long new password of mine" },
    });
    fireEvent.change(screen.getByLabelText("Enter the new password again"), {
      target: { value: "a different long password" },
    });
    fireEvent.click(save);
    expect(
      await screen.findByText("The two new passwords are not the same."),
    ).toBeInTheDocument();
    expect(changePassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Enter the new password again"), {
      target: { value: "a long new password of mine" },
    });
    fireEvent.click(save);
    expect(
      await screen.findByText(
        "This password is too common or too easy to guess. Choose another.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("New password")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "a long new password of mine" },
    });
    fireEvent.change(screen.getByLabelText("Enter the new password again"), {
      target: { value: "a long new password of mine" },
    });
    fireEvent.click(save);
    expect(
      await screen.findByRole("heading", { name: "Set up two-step sign-in" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Password changed. You are signed out on every other computer.",
      ),
    ).toBeInTheDocument();
    expect(changePassword).toHaveBeenCalledTimes(2);
    expect(changePassword).toHaveBeenLastCalledWith(
      "a long new password of mine",
    );
  });

  it.each([new SessionExpiredError(), new Error("network")])(
    "TEST-FE-683 returns to sign-in when the password change did not finish",
    async (failure) => {
      const api = mockAuthenticationApi({
        signIn: vi.fn().mockResolvedValue({
          phase: "password_change_required",
          session: null,
        }),
        changePassword: vi.fn().mockRejectedValue(failure),
      });
      render(<App api={api} environment="development" buildId="test-build" />);
      fireEvent.change(screen.getByLabelText("Username"), {
        target: { value: "staff-one" },
      });
      fireEvent.change(screen.getByLabelText("Password"), {
        target: { value: "k7m2-x9qp-4hrt-w3nd" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      fireEvent.change(await screen.findByLabelText("New password"), {
        target: { value: "a long new password of mine" },
      });
      fireEvent.change(screen.getByLabelText("Enter the new password again"), {
        target: { value: "a long new password of mine" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Save new password" }),
      );
      expect(
        await screen.findByText(
          "The password change did not finish. Sign in with your new password. If it is not accepted, sign in with your one-time password.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: "Sign in" }),
      ).toBeInTheDocument();
    },
  );

  it("TEST-FE-015 restores a valid server session after a browser refresh", async () => {
    openPage("account");
    const restoredSession = {
      ...session,
      idle_expires_at: "2099-08-22T10:30:00Z",
      absolute_expires_at: "2099-08-23T10:00:00Z",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            data: restoredSession,
            meta: { request_id: "restore-session" },
          }),
        ),
      ),
    );

    render(<App environment="development" buildId="test-build" />);

    expect(
      await screen.findByRole("heading", { name: "Account and access" }),
    ).toBeInTheDocument();
  });

  it("TEST-FE-2499 shows the My account page in Khmer with Phnom Penh times", async () => {
    // UX-57 (DL-406): the language switch is off in the app; this test turns it on.
    vi.stubGlobal("chetanaLanguageSwitch", true);
    window.localStorage.setItem("chetana.language", "km");
    openPage("account");
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            data: {
              ...session,
              idle_expires_at: "2099-08-22T10:30:00Z",
              absolute_expires_at: "2099-08-23T10:00:00Z",
            },
            meta: { request_id: "restore-session" },
          }),
        ),
      ),
    );

    render(<App environment="development" buildId="test-build" />);

    expect(
      await screen.findByRole("heading", { name: "គណនី និងការចូលប្រើ" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "សុវត្ថិភាពលេខកូដសង្គ្រោះ" }),
    ).toBeInTheDocument();
    expect(screen.getByText("22/08/2099 17:30")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Account and access" }),
    ).not.toBeInTheDocument();
    window.localStorage.removeItem("chetana.language");
  });

  it("TEST-FE-016 shows and updates capability-checked Property business configuration", async () => {
    const configured: PropertyBusinessConfiguration = {
      property_id: "property-1",
      name: "Riverside",
      address_text: "Phnom Penh",
      description: null,
      business_name: null,
      timezone_name: "Asia/Phnom_Penh",
      payment_methods: [
        {
          code: "BANK",
          display_name: "Bank transfer",
          accepted: true,
          aba_qr: false,
        },
      ],
      version: 3,
    };
    const updateSource = vi.fn().mockResolvedValue({
      ...configured,
      name: "Riverside Apartments",
      version: 4,
    });
    const propertyApi: PropertyConfigurationApi = {
      load: vi.fn().mockResolvedValue(configured),
      updateSource,
      updatePaymentMethods: vi.fn(),
    };
    renderPropertyConfigurationApp(propertyApi);
    await signInAndLoadProperty();

    expect(await screen.findByDisplayValue("Riverside")).toBeInTheDocument();
    expect(screen.getByText("Asia/Phnom_Penh")).toBeInTheDocument();
    expect(screen.getByLabelText(/Bank transfer.*accepted/)).toBeChecked();
    fireEvent.change(screen.getByLabelText("Property name"), {
      target: { value: "Riverside Apartments" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save Property source data" }),
    );
    await waitFor(() => {
      expect(updateSource).toHaveBeenCalledWith(configured, {
        name: "Riverside Apartments",
        address_text: "Phnom Penh",
      });
    });
  });

  it("TEST-FE-020 keeps the management screen hidden when server capability authorization is denied", async () => {
    const propertyApi = propertyApiDouble({
      load: vi
        .fn()
        .mockRejectedValue(new PropertyConfigurationUnavailableError()),
    });
    renderPropertyConfigurationApp(propertyApi);
    await signInAndLoadProperty();

    expect(
      await screen.findByText(
        "Business configuration is not available for this session and property.",
      ),
    ).toBeInTheDocument();
    expectPropertyManagementHidden();
  });

  it("TEST-FE-021 hides loaded management controls when source-update authorization is revoked", async () => {
    const propertyApi = propertyApiDouble({
      updateSource: vi
        .fn()
        .mockRejectedValue(new PropertyConfigurationUnavailableError()),
    });
    renderPropertyConfigurationApp(propertyApi);
    await signInAndLoadProperty();
    fireEvent.click(
      await screen.findByRole("button", { name: "Save Property source data" }),
    );

    await screen.findByRole("heading", {
      name: "Business configuration access",
    });
    expectPropertyManagementHidden();
  });

  it("TEST-FE-022 hides loaded management controls when configuration-update authorization is revoked", async () => {
    const propertyApi = propertyApiDouble({
      updatePaymentMethods: vi
        .fn()
        .mockRejectedValue(new PropertyConfigurationUnavailableError()),
    });
    renderPropertyConfigurationApp(propertyApi);
    await signInAndLoadProperty();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Save Payment Method configuration",
      }),
    );

    await screen.findByRole("heading", {
      name: "Business configuration access",
    });
    expectPropertyManagementHidden();
  });

  it("TEST-FE-023 ignores a stale Property load that resolves after sign-out", async () => {
    let resolveLoad!: (value: PropertyBusinessConfiguration) => void;
    const propertyApi = propertyApiDouble({
      load: vi.fn().mockReturnValue(
        new Promise<PropertyBusinessConfiguration>((resolve) => {
          resolveLoad = resolve;
        }),
      ),
    });
    renderPropertyConfigurationApp(propertyApi);
    await signInAndLoadProperty();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByLabelText("Username")).toBeInTheDocument();

    await act(async () => {
      resolveLoad(configuredProperty);
      await Promise.resolve();
    });

    expect(
      screen.queryByRole("heading", { name: "Business configuration" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Property name")).not.toBeInTheDocument();
  });

  it("TEST-FE-071 protects dirty Customer forms from in-app sign-out", async () => {
    openPage("customers");
    const authentication = mockAuthenticationApi();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <App
        api={authentication}
        buildId="test-build"
        customerApi={customerApiDouble()}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(
      await screen.findByLabelText("Customer Property identifier"),
      { target: { value: "property-1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.change(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Unsent Customer" } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(confirm).toHaveBeenCalledOnce();
    expect(authentication.logout).not.toHaveBeenCalled();
    expect(
      screen.getByLabelText("Legal name", { selector: "#customer-legal-name" }),
    ).toHaveValue("Unsent Customer");
    expect(
      screen.getByText(
        "Sign out was cancelled; unsaved Customer values were preserved.",
      ),
    ).toBeInTheDocument();
  });

  it("TEST-FE-072 hides a pending command and requires reconciliation after sign-out", async () => {
    openPage("customers");
    let finishCreate!: (value: Parameters<CustomerApi["update"]>[0]) => void;
    const pendingCreate = new Promise<Parameters<CustomerApi["update"]>[0]>(
      (resolve) => {
        finishCreate = resolve;
      },
    );
    const authentication = mockAuthenticationApi();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const customers = customerApiDouble({
      get: vi
        .fn()
        .mockImplementation((customerId: string) =>
          Promise.resolve(reconciledCustomer(customerId, "Pending Customer")),
        ),
      commandStatus: vi
        .fn()
        .mockImplementation((_: string, customerId: string) =>
          Promise.resolve({
            recorded: true,
            customer: reconciledCustomer(customerId, "Pending Customer"),
          }),
        ),
      create: vi.fn().mockReturnValue(pendingCreate),
      financialSummary: vi.fn().mockResolvedValue({
        source_status: "UNAVAILABLE_UNTIL_FINANCIAL_SOURCES_ARE_IMPLEMENTED",
        source_availability: {
          deposits: "UNAVAILABLE_NOT_IMPLEMENTED",
          invoices: "UNAVAILABLE_NOT_IMPLEMENTED",
          late_charges: "UNAVAILABLE_NOT_IMPLEMENTED",
          payments: "UNAVAILABLE_NOT_IMPLEMENTED",
          customer_credit: "UNAVAILABLE_NOT_IMPLEMENTED",
        },
        currency_summaries: [],
        deposit_liabilities: [],
        deposit_liabilities_page: { next_cursor: null, limit: 50 },
        deposit_aggregate: {
          count: 0,
          required_usd_cents: 0,
          received_usd_cents: 0,
          held_refundable_usd_cents: 0,
          outstanding_required_usd_cents: 0,
        },
        customer_credit_is_separate_from_deposit: true,
      }),
    });
    render(
      <App
        api={authentication}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(
      await screen.findByLabelText("Customer Property identifier"),
      { target: { value: "property-1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.change(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Pending Customer" } },
    );
    fireEvent.change(
      screen.getByLabelText("ID number / Passport number", {
        selector: "#customer-id-number",
      }),
      { target: { value: "N 0123456" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));
    await waitFor(() => {
      expect(customers.create).toHaveBeenCalledOnce();
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(confirm).toHaveBeenCalledOnce();
    expect(authentication.logout).toHaveBeenCalledOnce();
    expect(
      screen.queryByLabelText("Customer Property identifier"),
    ).not.toBeInTheDocument();
    await screen.findByLabelText("Username");

    await act(async () => {
      finishCreate({
        customer_id: "customer-created",
        legal_name: "Pending Customer",
        id_document_number: null,
        date_of_birth: null,
        gender: null,
        nationality: null,
        phone_number: null,
        email_address: null,
        contact_address: null,
        memo: null,
        version: 1,
        active: true,
        deactivated_at: null,
        deactivation_reason: null,
        relationships: {
          reservations: [],
          primary_tenant_leases: [],
          signer_leases: [],
          occupancies: [],
          invoices: [],
          payments: [],
          customer_credit: [],
          refunds: [],
        },
        audit_history: [],
        audit_history_next_cursor: null,
        can_manage: true,
        can_deactivate: true,
        can_view_audit: false,
        audit_history_available: false,
      });
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByText(/A Customer command outcome is unknown/),
    ).toBeInTheDocument();
    // A new sign-in starts on Home.
    openPage("customers");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Check the prior Customer command status",
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "I verified the prior Customer command result",
      }),
    );
    await waitFor(() => {
      expect(
        screen.queryByText(/A prior Customer command may have completed/),
      ).not.toBeInTheDocument();
    });
  });

  it("TEST-FE-076 marks an in-flight Customer outcome unknown on session expiry", async () => {
    openPage("customers");
    vi.useFakeTimers();
    let finishCreate!: (value: Parameters<CustomerApi["update"]>[0]) => void;
    const pendingCreate = new Promise<Parameters<CustomerApi["update"]>[0]>(
      (resolve) => {
        finishCreate = resolve;
      },
    );
    const expiringSession = {
      ...session,
      idle_expires_at: "2026-08-22T10:10:01Z",
    };
    const authentication = mockAuthenticationApi({
      signIn: vi.fn().mockResolvedValue({
        phase: "authenticated",
        session: expiringSession,
      }),
      // L6 review round 1: the server is asked first and says the session ended.
      inspectSession: vi.fn().mockRejectedValue(new AuthenticationError()),
    });
    const customers = customerApiDouble({
      create: vi.fn().mockReturnValue(pendingCreate),
    });
    render(
      <App
        api={authentication}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(screen.getByLabelText("Customer Property identifier"), {
      target: { value: "property-1" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Load Customers",
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(
      screen.getByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Pending Customer" } },
    );
    fireEvent.change(
      screen.getByLabelText("ID number / Passport number", {
        selector: "#customer-id-number",
      }),
      { target: { value: "N 0123456" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));

    await vi.waitFor(() => {
      expect(customers.create).toHaveBeenCalledOnce();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(
      screen.getByRole("heading", { name: "You were signed out" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/session expired while a Customer command was pending/),
    ).toBeInTheDocument();
    await act(async () => {
      finishCreate({
        customer_id: "customer-created",
        legal_name: "Pending Customer",
        id_document_number: null,
        date_of_birth: null,
        gender: null,
        nationality: null,
        phone_number: null,
        email_address: null,
        contact_address: null,
        memo: null,
        version: 1,
        active: true,
        deactivated_at: null,
        deactivation_reason: null,
        relationships: {
          reservations: [],
          primary_tenant_leases: [],
          signer_leases: [],
          occupancies: [],
          invoices: [],
          payments: [],
          customer_credit: [],
          refunds: [],
        },
        audit_history: [],
        audit_history_next_cursor: null,
        can_manage: true,
        can_deactivate: true,
        can_view_audit: false,
        audit_history_available: false,
      });
      await Promise.resolve();
    });
    vi.useRealTimers();
  });

  it("TEST-FE-101 keeps an unresolved Customer command pending at later session expiry", async () => {
    openPage("customers");
    vi.useFakeTimers();
    const expiringSession = {
      ...session,
      idle_expires_at: "2026-08-22T10:10:01Z",
    };
    const authentication = mockAuthenticationApi({
      signIn: vi.fn().mockResolvedValue({
        phase: "authenticated",
        session: expiringSession,
      }),
      // L6 review round 1: the server is asked first and says the session ended.
      inspectSession: vi.fn().mockRejectedValue(new AuthenticationError()),
    });
    const customers = customerApiDouble({
      create: vi
        .fn()
        .mockRejectedValue(
          new CustomerRequestError("Outcome unknown", [], null, true),
        ),
    });
    render(
      <App
        api={authentication}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(screen.getByLabelText("Customer Property identifier"), {
      target: { value: "property-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(
      screen.getByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Possibly Created" } },
    );
    fireEvent.change(
      screen.getByLabelText("ID number / Passport number", {
        selector: "#customer-id-number",
      }),
      { target: { value: "N 0123456" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));
    await vi.waitFor(() => {
      expect(customers.create).toHaveBeenCalledOnce();
    });
    expect(
      screen.getByText(/Customer creation outcome is unknown/),
    ).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(
      screen.getByRole("heading", { name: "You were signed out" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/session expired while a Customer command was pending/),
    ).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("TEST-FE-079 requires list reconciliation after an ambiguous Customer create", async () => {
    openPage("customers");
    const customers = customerApiDouble({
      get: vi
        .fn()
        .mockImplementation((customerId: string) =>
          Promise.resolve(reconciledCustomer(customerId, "Possibly Created")),
        ),
      commandStatus: vi
        .fn()
        .mockImplementation((_: string, customerId: string) =>
          Promise.resolve({
            recorded: true,
            customer: reconciledCustomer(customerId, "Possibly Created"),
          }),
        ),
      create: vi
        .fn()
        .mockRejectedValue(
          new CustomerRequestError(
            "The Customer creation outcome is unknown.",
            [],
            null,
            true,
          ),
        ),
    });
    render(
      <App
        api={mockAuthenticationApi()}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(
      await screen.findByLabelText("Customer Property identifier"),
      { target: { value: "property-1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.change(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Possibly Created" } },
    );
    fireEvent.change(
      screen.getByLabelText("ID number / Passport number", {
        selector: "#customer-id-number",
      }),
      { target: { value: "N 0123456" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));

    expect(
      await screen.findByText(/Customer creation outcome is unknown/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create Customer" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Check the prior Customer command status",
      }),
    );
    expect(
      await screen.findByRole("button", {
        name: "I verified the prior Customer command result",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create Customer" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "I verified the prior Customer command result",
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Create Customer" }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
    ).toHaveValue("");
  });

  it("TEST-FE-087 safely retries an authoritatively absent creation with the same identity", async () => {
    openPage("customers");
    const commandId = "11111111-1111-4111-8111-111111111111";
    vi.spyOn(crypto, "randomUUID").mockReturnValue(commandId);
    const customers = customerApiDouble({
      commandStatus: vi
        .fn()
        .mockResolvedValue({ recorded: false, customer: null }),
      create: vi
        .fn()
        .mockRejectedValueOnce(
          new CustomerRequestError(
            "The Customer creation outcome is unknown.",
            [],
            null,
            true,
          ),
        )
        .mockResolvedValueOnce(reconciledCustomer(commandId)),
    });
    render(
      <App
        api={mockAuthenticationApi()}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(
      await screen.findByLabelText("Customer Property identifier"),
      { target: { value: "property-1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.change(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Possibly Created" } },
    );
    fireEvent.change(
      screen.getByLabelText("ID number / Passport number", {
        selector: "#customer-id-number",
      }),
      { target: { value: "N 0123456" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));
    await screen.findByText(/Customer creation outcome is unknown/);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Check the prior Customer command status",
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "I verified the Customer was not created",
      }),
    );
    expect(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
    ).toHaveValue("Possibly Created");
    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));
    await waitFor(() => {
      expect(customers.create).toHaveBeenCalledTimes(2);
    });
    expect(customers.create).toHaveBeenNthCalledWith(
      1,
      "property-1",
      commandId,
      expect.objectContaining({ legal_name: "Possibly Created" }),
      commandId,
    );
    expect(customers.create).toHaveBeenNthCalledWith(
      2,
      "property-1",
      commandId,
      expect.objectContaining({ legal_name: "Possibly Created" }),
      commandId,
    );
  });

  it("TEST-FE-080 restores an unresolved Customer command gate after reload", async () => {
    openPage("customers");
    const customers = customerApiDouble({
      create: vi
        .fn()
        .mockRejectedValue(
          new CustomerRequestError(
            "The Customer creation outcome is unknown.",
            [],
            null,
            true,
          ),
        ),
    });
    const authentication = mockAuthenticationApi();
    const first = render(
      <App
        api={authentication}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(
      await screen.findByLabelText("Customer Property identifier"),
      { target: { value: "property-1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.change(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Possibly Created" } },
    );
    fireEvent.change(
      screen.getByLabelText("ID number / Passport number", {
        selector: "#customer-id-number",
      }),
      { target: { value: "N 0123456" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));
    await screen.findByText(/Customer creation outcome is unknown/);
    expect(window.localStorage.length).toBe(2);
    const opaqueHandle = window.localStorage.getItem(customerReconciliationKey);
    expect(opaqueHandle).toMatch(/^[0-9a-f-]{36}$/i);
    expect(opaqueHandle).not.toContain("actor-1");
    expect(opaqueHandle).not.toContain("property-1");
    expect(opaqueHandle).not.toContain("Possibly Created");
    expect(window.sessionStorage.length).toBe(0);
    const sealed = window.localStorage.getItem(
      `${customerReconciliationKey}.sealed.${opaqueHandle ?? ""}`,
    );
    expect(sealed).not.toContain("actor-1");
    expect(sealed).not.toContain("property-1");
    expect(sealed).not.toContain("Possibly Created");
    first.unmount();

    render(
      <App
        api={mockAuthenticationApi()}
        buildId="test-build"
        customerApi={customerApiDouble()}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByText(/A prior Customer command may have completed/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create Customer" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-085 does not expose one actor's unresolved command to another actor", async () => {
    await storeCustomerReconciliation({
      actorId: "actor-1",
      commandNonce: "66666666-6666-4666-8666-666666666666",
      kind: "create",
      customerId: "customer-command-1",
      propertyId: "property-1",
      resultFingerprint: "b".repeat(64),
      requestFingerprint: "a".repeat(64),
    });
    // Review round 1 of V1-058 R1: open the Customers page, so the check is not met by a hidden page.
    openPage("customers");
    const otherActor = { ...session, actor_id: "actor-2" };
    render(
      <App
        api={mockAuthenticationApi({
          signIn: vi.fn().mockResolvedValue({
            phase: "authenticated",
            session: otherActor,
          }),
        })}
        buildId="test-build"
        customerApi={customerApiDouble()}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "other-manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    // V1-058 R2: the Customers page has its own status line, so find the notice by its words.
    await waitFor(() => {
      expect(
        screen
          .getAllByRole("status")
          .some((element) =>
            element.textContent.includes("coordination is unavailable"),
          ),
      ).toBe(true);
    });
    expect(
      screen.queryByText(/A prior Customer command may have completed/),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAccessibleName("Customers");
    expect(
      screen.queryByRole("button", { name: "Create Customer" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-814 shows only the open page and the menu items the person may use, and fills the one Property", async () => {
    const read = vi.fn().mockResolvedValue({
      actor_id: session.actor_id,
      capabilities: [
        { capability: "identity.read_self", property_ids: [] },
        { capability: "units.read", property_ids: ["property-1"] },
        { capability: "customers.read", property_ids: ["property-1"] },
      ],
    });
    render(
      <App
        accessApi={{ read }}
        api={mockAuthenticationApi()}
        buildId="test-build"
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "staff" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(read).toHaveBeenCalledTimes(1);
    });
    const menu = screen.getByRole("navigation", { name: "Menu" });
    await waitFor(() => {
      expect(
        within(menu)
          .getAllByRole("link")
          .map((link) => link.textContent),
      ).toEqual(["Home", "Customers", "Units", "Parking", "Inspections"]);
    });
    // On Home, the Units page is mounted but neither shown nor in the accessibility tree.
    const unitsPage = document.querySelector('[data-page="units"]');
    expect(unitsPage).not.toBeNull();
    expect(unitsPage).not.toBeVisible();
    openPage("units");
    expect(unitsPage).toBeVisible();
    expect(screen.getByRole("main")).toHaveAccessibleName("Units");
    // A page the person may not use says so and shows nothing of it.
    openPage("settings");
    expect(screen.getByText(/Your account cannot use this page/)).toBeVisible();
    expect(document.querySelector('[data-page="settings"]')).not.toBeVisible();
    // The Property box of Settings (hidden here) is filled with the one Property. (The earlier
    // account form's box went with that form, access review fix 13, owner 17/11/2026.)
    expect(
      screen.getByLabelText("Configuration Property identifier"),
    ).toHaveValue("property-1");
  });

  it("TEST-FE-088 synchronizes an actor's unresolved command gate across tabs", async () => {
    openPage("customers");
    render(
      <App
        api={mockAuthenticationApi()}
        buildId="test-build"
        customerApi={customerApiDouble()}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByLabelText("Customer Property identifier");
    const key = customerReconciliationKey;
    const requirement: CustomerReconciliationRequirement = {
      actorId: "actor-1",
      commandNonce: "77777777-7777-4777-8777-777777777777",
      kind: "create",
      customerId: "customer-command-cross-tab",
      propertyId: "property-1",
      resultFingerprint: "b".repeat(64),
      requestFingerprint: "a".repeat(64),
    };
    await storeCustomerReconciliation(requirement);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key,
        newValue: requirement.commandNonce,
      }),
    );
    expect(
      await screen.findByText(/A prior Customer command may have completed/),
    ).toBeInTheDocument();

    window.localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: null }));
    await waitFor(() => {
      expect(
        screen.queryByText(/A prior Customer command may have completed/),
      ).not.toBeInTheDocument();
    });
    // V1-058 R2: the Customers page has its own status line, so find the notice by its words.
    await waitFor(() => {
      expect(
        screen
          .getAllByRole("status")
          .some((element) =>
            element.textContent.includes("resolved in another tab"),
          ),
      ).toBe(true);
    });
    fireEvent.change(screen.getByLabelText("Customer Property identifier"), {
      target: { value: "property-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    expect(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
    ).toHaveValue("");
  });

  it("TEST-FE-103 ignores a stale encrypted gate read after a newer clear event", async () => {
    render(
      <App
        api={mockAuthenticationApi()}
        buildId="test-build"
        customerApi={customerApiDouble()}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByLabelText("Customer Property identifier");
    const requirement: CustomerReconciliationRequirement = {
      actorId: "actor-1",
      commandNonce: "99999999-9999-4999-8999-999999999999",
      kind: "create",
      customerId: "customer-command-stale-read",
      propertyId: "property-1",
      resultFingerprint: "b".repeat(64),
      requestFingerprint: "a".repeat(64),
    };
    await storeCustomerReconciliation(requirement);
    let releaseRead!: () => void;
    indexedDatabaseReadGate = new Promise((resolve) => {
      releaseRead = resolve;
    });
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: customerReconciliationKey,
        newValue: requirement.commandNonce,
      }),
    );
    await waitFor(() => {
      expect(indexedDatabaseReadGate).toBeNull();
    });

    window.localStorage.removeItem(customerReconciliationKey);
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: customerReconciliationKey,
        newValue: null,
      }),
    );
    // V1-058 R2: the Customers page has its own status line, so find the notice by its words.
    await waitFor(() => {
      expect(
        screen
          .getAllByRole("status")
          .some((element) =>
            element.textContent.includes("resolved in another tab"),
          ),
      ).toBe(true);
    });
    releaseRead();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "resolved in another tab",
    );
    expect(
      screen.queryByText(/A prior Customer command may have completed/),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-092 serializes simultaneous Customer reservations before either command is sent", async () => {
    let lockQueue = Promise.resolve<unknown>(undefined);
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: vi.fn(
          (
            _name: string,
            _options: LockOptions,
            callback: (lock: unknown) => unknown,
          ) => {
            const result = lockQueue.then(() => callback(null));
            lockQueue = result.then(
              () => undefined,
              () => undefined,
            );
            return result;
          },
        ),
      },
    });
    const firstRequirement = {
      actorId: "actor-1",
      commandNonce: "22222222-2222-4222-8222-222222222222",
      kind: "create" as const,
      customerId: "customer-command-first",
      propertyId: "property-1",
      resultFingerprint: "b".repeat(64),
      requestFingerprint: "a".repeat(64),
    };
    const secondRequirement = {
      ...firstRequirement,
      commandNonce: "33333333-3333-4333-8333-333333333333",
      customerId: "customer-command-second",
    };

    const [first, second] = await Promise.all([
      reserveCustomerReconciliation(firstRequirement),
      reserveCustomerReconciliation(secondRequirement),
    ]);

    expect(first).toEqual({
      existing: null,
      reserved: true,
      storageAvailable: true,
    });
    expect(second).toEqual({
      existing: firstRequirement,
      reserved: false,
      storageAvailable: true,
    });
    expect(window.localStorage.length).toBe(2);
  });

  it("TEST-FE-094 never lets a late command completion clear a newer durable gate", async () => {
    const firstRequirement = {
      actorId: "actor-1",
      commandNonce: "44444444-4444-4444-8444-444444444444",
      kind: "update" as const,
      customerId: "customer-same",
      propertyId: "property-1",
      resultFingerprint: "a".repeat(64),
      requestFingerprint: "a".repeat(64),
    };
    const newerRequirement = {
      ...firstRequirement,
      commandNonce: "55555555-5555-4555-8555-555555555555",
      resultFingerprint: "b".repeat(64),
      requestFingerprint: "b".repeat(64),
    };

    expect(await reserveCustomerReconciliation(firstRequirement)).toMatchObject(
      {
        reserved: true,
      },
    );
    expect(await clearCustomerReconciliation(firstRequirement)).toEqual({
      status: "cleared",
    });
    expect(await reserveCustomerReconciliation(newerRequirement)).toMatchObject(
      {
        reserved: true,
      },
    );

    expect(await clearCustomerReconciliation(firstRequirement)).toEqual({
      status: "superseded",
      requirement: newerRequirement,
    });
    expect(window.localStorage.getItem(customerReconciliationKey)).toBe(
      newerRequirement.commandNonce,
    );
  });

  it("TEST-FE-115 clears the active gate before best-effort sealed cleanup", async () => {
    const requirement = {
      actorId: "actor-1",
      commandNonce: "66666666-6666-4666-8666-666666666666",
      kind: "update" as const,
      customerId: "customer-clear-order",
      propertyId: "property-1",
      resultFingerprint: "c".repeat(64),
      requestFingerprint: "d".repeat(64),
    };
    expect(await reserveCustomerReconciliation(requirement)).toMatchObject({
      reserved: true,
    });
    const sealedKey = `${customerReconciliationKey}.sealed.${requirement.commandNonce}`;
    const removeItem = window.localStorage.removeItem.bind(window.localStorage);
    vi.spyOn(window.localStorage, "removeItem").mockImplementation((key) => {
      if (key === sealedKey) throw new Error("browser closed during cleanup");
      removeItem(key);
    });

    expect(await clearCustomerReconciliation(requirement)).toEqual({
      status: "cleared",
    });
    expect(window.localStorage.getItem(customerReconciliationKey)).toBeNull();
    expect(window.localStorage.getItem(sealedKey)).not.toBeNull();
  });

  it("TEST-FE-135 treats a matching gate cleared by another tab as reconciled", async () => {
    openPage("customers");
    const commandId = "77777777-7777-4777-8777-777777777777";
    vi.spyOn(crypto, "randomUUID").mockReturnValue(commandId);
    const customers = customerApiDouble({
      get: vi
        .fn()
        .mockImplementation((customerId: string) =>
          Promise.resolve(reconciledCustomer(customerId, "Cross-tab Customer")),
        ),
      commandStatus: vi
        .fn()
        .mockImplementation((_: string, customerId: string) =>
          Promise.resolve({
            recorded: true,
            customer: reconciledCustomer(customerId, "Cross-tab Customer"),
          }),
        ),
      create: vi
        .fn()
        .mockRejectedValue(
          new CustomerRequestError(
            "The Customer creation outcome is unknown.",
            [],
            null,
            true,
          ),
        ),
    });
    render(
      <App
        api={mockAuthenticationApi()}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(
      await screen.findByLabelText("Customer Property identifier"),
      { target: { value: "property-1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.change(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Cross-tab Customer" } },
    );
    fireEvent.change(
      screen.getByLabelText("ID number / Passport number", {
        selector: "#customer-id-number",
      }),
      { target: { value: "N 0123456" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));
    await screen.findByText(/Customer creation outcome is unknown/);
    const checkStatus = screen.getByRole("button", {
      name: "Check the prior Customer command status",
    });
    await waitFor(() => {
      expect(checkStatus).toBeEnabled();
    });
    fireEvent.click(checkStatus);
    const reconcile = await screen.findByRole("button", {
      name: "I verified the prior Customer command result",
    });
    await waitFor(() => {
      expect(reconcile).toBeEnabled();
    });
    window.localStorage.removeItem(customerReconciliationKey);
    fireEvent.click(reconcile);

    expect(
      await screen.findByRole("button", { name: "Create Customer" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The Customer reconciliation gate was already resolved in another tab.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/A newer Customer command gate remains active/),
    ).not.toBeInTheDocument();
  }, 15000);

  it("TEST-FE-093 sends no Customer command when durable coordination is unavailable", async () => {
    openPage("customers");
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    const customers = customerApiDouble();
    render(
      <App
        api={mockAuthenticationApi()}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(
      await screen.findByLabelText("Customer Property identifier"),
      { target: { value: "property-1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.change(
      await screen.findByLabelText("Legal name", {
        selector: "#customer-legal-name",
      }),
      { target: { value: "Blocked command" } },
    );
    fireEvent.change(
      screen.getByLabelText("ID number / Passport number", {
        selector: "#customer-id-number",
      }),
      { target: { value: "N 0123456" } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Create Customer" }));

    expect(
      await screen.findByText(
        "Customer command coordination is unavailable. No command was sent; restore durable browser coordination before retrying.",
      ),
    ).toBeInTheDocument();
    expect(customers.create).not.toHaveBeenCalled();
  });

  it("TEST-FE-109 keeps Customer reads available when durable mutation coordination is unavailable", async () => {
    openPage("customers");
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    const detail = reconciledCustomer("customer-readable", "Readable Customer");
    const customers = customerApiDouble({
      list: vi.fn().mockResolvedValue({
        items: [
          {
            customer_id: detail.customer_id,
            legal_name: detail.legal_name,
            active: true,
            relationship_indicators: [],
          },
        ],
        next_cursor: null,
        can_manage: true,
      }),
      get: vi.fn().mockResolvedValue(detail),
      financialSummary: vi.fn().mockResolvedValue({
        source_status: "UNAVAILABLE_UNTIL_FINANCIAL_SOURCES_ARE_IMPLEMENTED",
        source_availability: {
          deposits: "UNAVAILABLE_NOT_IMPLEMENTED",
          invoices: "UNAVAILABLE_NOT_IMPLEMENTED",
          late_charges: "UNAVAILABLE_NOT_IMPLEMENTED",
          payments: "UNAVAILABLE_NOT_IMPLEMENTED",
          customer_credit: "UNAVAILABLE_NOT_IMPLEMENTED",
        },
        currency_summaries: [],
        deposit_liabilities: [],
        deposit_liabilities_page: { next_cursor: null, limit: 50 },
        deposit_aggregate: {
          count: 0,
          required_usd_cents: 0,
          received_usd_cents: 0,
          held_refundable_usd_cents: 0,
          outstanding_required_usd_cents: 0,
        },
        customer_credit_is_separate_from_deposit: true,
      }),
    });
    render(
      <App
        api={mockAuthenticationApi()}
        buildId="test-build"
        customerApi={customers}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    fireEvent.change(
      await screen.findByLabelText("Customer Property identifier"),
      { target: { value: "property-1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Readable Customer" }),
    );

    expect(await screen.findByText("Readable Customer")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: "Customer command coordination unavailable",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create Customer" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Update Customer" }),
    ).not.toBeInTheDocument();
  });

  it("TEST-FE-110 prevents delayed session restoration from replacing a newer sign-in", async () => {
    const oldRequirement: CustomerReconciliationRequirement = {
      actorId: "actor-1",
      commandNonce: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      kind: "create",
      customerId: "customer-old-session",
      propertyId: "property-1",
      resultFingerprint: "b".repeat(64),
      requestFingerprint: "a".repeat(64),
    };
    await storeCustomerReconciliation(oldRequirement);
    let releaseStoredGate!: () => void;
    indexedDatabaseReadGate = new Promise<void>((resolve) => {
      releaseStoredGate = resolve;
    });
    const newerSession: SessionData = {
      ...session,
      actor_id: "actor-2",
      idle_expires_at: "2026-08-22T11:30:00Z",
      absolute_expires_at: "2026-08-24T10:00:00Z",
    };
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const data = path.endsWith("/auth/session")
        ? session
        : { phase: "authenticated", session: newerSession };
      return Promise.resolve(
        new Response(
          JSON.stringify({ data, meta: { request_id: "request-1" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <App
        buildId="test-build"
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/v1/auth/session",
        expect.objectContaining({ method: "GET" }),
      );
    });
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("24/08/2026 17:00")).toBeInTheDocument();

    releaseStoredGate();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("24/08/2026 17:00")).toBeInTheDocument();
    expect(screen.queryByText("23/08/2026 17:00")).not.toBeInTheDocument();
  });

  it("TEST-FE-706 keeps a session restore that finishes during a sign-in from opening the app", async () => {
    const newerSession: SessionData = {
      ...session,
      actor_id: "actor-2",
      idle_expires_at: "2026-08-22T11:30:00Z",
      absolute_expires_at: "2026-08-24T10:00:00Z",
    };
    const answers: Record<string, (data: unknown) => void> = {};
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      return new Promise<Response>((resolve) => {
        answers[path.endsWith("/auth/session") ? "restore" : "login"] = (
          data,
        ) => {
          resolve(
            new Response(
              JSON.stringify({ data, meta: { request_id: "request-1" } }),
              {
                status: 200,
                headers: { "Content-Type": "application/json" },
              },
            ),
          );
        };
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <App
        buildId="test-build"
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    await waitFor(() => {
      expect(answers.restore).toBeDefined();
    });
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(answers.login).toBeDefined();
    });

    // L6 review round 1: the older session answers while the sign-in is on its way.
    await act(async () => {
      answers.restore?.(session);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByRole("main")).toHaveAccessibleName("Sign in");
    expect(screen.queryByText("23/08/2026 17:00")).not.toBeInTheDocument();

    await act(async () => {
      answers.login?.({ phase: "authenticated", session: newerSession });
      await Promise.resolve();
    });
    expect(await screen.findByText("24/08/2026 17:00")).toBeInTheDocument();
  });

  it("TEST-FE-073 removes Customer commands while logout is pending", async () => {
    let finishLogout!: () => void;
    const pendingLogout = new Promise<void>((resolve) => {
      finishLogout = resolve;
    });
    const authentication = mockAuthenticationApi({
      logout: vi.fn().mockReturnValue(pendingLogout),
    });
    render(
      <App
        api={authentication}
        buildId="test-build"
        customerApi={customerApiDouble()}
        environment="development"
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "manager" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByLabelText("Customer Property identifier");

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(authentication.logout).toHaveBeenCalledOnce();
    expect(
      screen.queryByLabelText("Customer Property identifier"),
    ).not.toBeInTheDocument();
    finishLogout();
    await screen.findByLabelText("Username");
  });

  it("TEST-FE-024 ignores an older successful Property load after a newer authorization denial", async () => {
    let resolveFirstLoad!: (value: PropertyBusinessConfiguration) => void;
    const propertyApi = propertyApiDouble({
      load: vi
        .fn()
        .mockReturnValueOnce(
          new Promise<PropertyBusinessConfiguration>((resolve) => {
            resolveFirstLoad = resolve;
          }),
        )
        .mockRejectedValueOnce(new PropertyConfigurationUnavailableError()),
    });
    renderPropertyConfigurationApp(propertyApi);
    const propertyId = await signInAndLoadProperty();
    fireEvent.change(propertyId, { target: { value: "property-2" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Load business configuration" }),
    );
    expect(
      await screen.findByText(
        "Business configuration is not available for this session and property.",
      ),
    ).toBeInTheDocument();

    await act(async () => {
      resolveFirstLoad(configuredProperty);
      await Promise.resolve();
    });

    expect(
      screen.queryByRole("heading", { name: "Business configuration" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Property name")).not.toBeInTheDocument();
  });

  it("TEST-FE-025 clears loaded management controls when the Property identifier changes", async () => {
    const propertyApi = propertyApiDouble();
    renderPropertyConfigurationApp(propertyApi);
    const propertyId = await signInAndLoadProperty();
    expect(await screen.findByLabelText("Property name")).toBeInTheDocument();

    fireEvent.change(propertyId, { target: { value: "property-2" } });

    expectPropertyManagementHidden();
  });

  it("TEST-FE-026 ignores an in-flight Property load when the identifier changes", async () => {
    let resolveLoad!: (value: PropertyBusinessConfiguration) => void;
    const propertyApi = propertyApiDouble({
      load: vi.fn().mockReturnValue(
        new Promise<PropertyBusinessConfiguration>((resolve) => {
          resolveLoad = resolve;
        }),
      ),
    });
    renderPropertyConfigurationApp(propertyApi);
    const propertyId = await signInAndLoadProperty();

    fireEvent.change(propertyId, { target: { value: "property-2" } });
    await act(async () => {
      resolveLoad(configuredProperty);
      await Promise.resolve();
    });

    expectPropertyManagementHidden();
  });
});

describe("financial panel session integration", () => {
  it.each([false, true])(
    "TEST-FE-498 removes financial access and aborts discovery during logout, delayed=%s",
    async (delayed) => {
      openPage("payments");
      const actorId = "70000000-0000-4000-8000-000000000001",
        signedIn = { ...session, actor_id: actorId };
      let releaseDiscovery!: () => void, releaseLogout!: () => void;
      const discoveryGate = new Promise<void>((resolve) => {
          releaseDiscovery = resolve;
        }),
        logoutGate = new Promise<void>((resolve) => {
          releaseLogout = resolve;
        }),
        calls: {
          method: string | undefined;
          headers: Headers;
          signal: AbortSignal | null | undefined;
        }[] = [];
      const references = createFinancialReferenceClient(async (_url, init) => {
        const headers = new Headers(init?.headers);
        calls.push({ method: init?.method, headers, signal: init?.signal });
        if (delayed) await discoveryGate;
        const requestId = headers.get("X-Request-ID");
        return new Response(
          JSON.stringify({
            data: [],
            page: { limit: 100, next_cursor: null },
            meta: { actor_id: actorId, request_id: requestId },
          }),
          {
            headers: {
              "Content-Type": "application/json",
              "X-Request-ID": requestId ?? "",
            },
          },
        );
      });
      const authentication = mockAuthenticationApi({
        signIn: vi
          .fn()
          .mockResolvedValue({ phase: "authenticated", session: signedIn }),
        inspectSession: vi.fn().mockResolvedValue(signedIn),
        logout: vi.fn().mockReturnValue(logoutGate),
      });
      render(
        <App
          api={authentication}
          buildId="synthetic-financial-integration"
          environment="development"
          customerApi={customerApiDouble()}
          financialServices={{ ...defaultFinancialUiServices, references }}
          now={() => new Date("2026-08-22T10:10:00Z").getTime()}
        />,
      );
      expect(
        screen.queryByRole("heading", { name: "Financial records" }),
      ).toBeNull();
      fireEvent.change(screen.getByLabelText("Username"), {
        target: { value: "synthetic-manager" },
      });
      fireEvent.change(screen.getByLabelText("Password"), {
        target: { value: "synthetic-password" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await screen.findByRole("heading", { name: "Financial records" });
      await waitFor(() => {
        expect(calls).toHaveLength(1);
      });
      expect(calls[0]?.headers.get("X-Billing-Actor-ID")).toBe(actorId);
      expect(calls[0]?.method).toBe("GET");
      if (!delayed)
        await screen.findByText(
          "No financial Property access is available for this account.",
        );
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      expect(authentication.logout).toHaveBeenCalledOnce();
      expect(
        screen.queryByRole("heading", { name: "Financial records" }),
      ).toBeNull();
      expect(calls[0]?.signal?.aborted).toBe(true);
      await act(async () => {
        releaseDiscovery();
        await Promise.resolve();
      });
      expect(screen.queryByLabelText("Financial Property")).toBeNull();
      releaseLogout();
      await screen.findByLabelText("Username");
      expect(calls).toHaveLength(1);
    },
  );
});

describe("financial drafts during App logout and expiry", () => {
  it.each([false, true])(
    "TEST-FE-525 protects voluntary sign-out drafts and immediately clears forced expiry, forced=%s",
    async (forced) => {
      openPage("payments");
      const actorId = "70000000-0000-4000-8000-000000000001",
        propertyId = "70000000-0000-4000-8000-000000000002",
        sourceId = "70000000-0000-4000-8000-000000000003",
        signedIn = { ...session, actor_id: actorId },
        grants = Object.fromEntries(
          FINANCIAL_CAPABILITIES.map((name) => [
            name,
            name === "refunds.create",
          ]),
        ),
        discard = vi.spyOn(window, "confirm").mockReturnValue(false);
      const calls: {
        method: string | undefined;
        signal: AbortSignal | null | undefined;
      }[] = [];
      const references = createFinancialReferenceClient((url, init) => {
        if (typeof url !== "string")
          throw new Error("Expected finite synthetic financial read");
        calls.push({ method: init?.method, signal: init?.signal });
        const headers = new Headers(init?.headers),
          requestId = headers.get("X-Request-ID"),
          workspace = url.includes("financial-workspaces");
        if (!workspace && !url.includes("financial-capabilities"))
          throw new Error("Unexpected financial request");
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: workspace
                ? [
                    {
                      property_id: propertyId,
                      name: "Synthetic draft Property",
                      timezone: "Asia/Phnom_Penh",
                      capabilities: grants,
                    },
                  ]
                : { property_id: propertyId, capabilities: grants },
              ...(workspace ? { page: { limit: 100, next_cursor: null } } : {}),
              meta: {
                actor_id: actorId,
                request_id: requestId,
                ...(workspace ? {} : { property_id: propertyId }),
              },
            }),
            {
              headers: {
                "Content-Type": "application/json",
                "X-Request-ID": requestId ?? "",
              },
            },
          ),
        );
      });
      const recovery = {
        ...defaultFinancialUiServices.recovery,
        load: vi.fn(() => Promise.resolve({ kind: "ready" as const })),
        submit: vi.fn(() =>
          Promise.reject(new Error("Unexpected financial submission")),
        ),
      };
      let releaseLogout!: () => void;
      const logout = new Promise<void>((resolve) => {
        releaseLogout = resolve;
      });
      const authentication = mockAuthenticationApi({
        signIn: vi
          .fn()
          .mockResolvedValue({ phase: "authenticated", session: signedIn }),
        inspectSession: vi.fn().mockResolvedValue(signedIn),
        logout: vi.fn().mockReturnValue(logout),
      });
      const props = {
        api: authentication,
        buildId: "synthetic-financial-drafts",
        environment: "development",
        customerApi: customerApiDouble(),
        financialServices: {
          ...defaultFinancialUiServices,
          references,
          recovery,
        },
      };
      try {
        const view = render(
          <App
            {...props}
            now={() => new Date("2026-08-22T10:10:00Z").getTime()}
          />,
        );
        fireEvent.change(screen.getByLabelText("Username"), {
          target: { value: "synthetic-manager" },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
          target: { value: "synthetic-password" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
        await screen.findByRole("heading", { name: "Financial records" });
        await screen.findByRole("option", { name: "Synthetic draft Property" });
        fireEvent.change(screen.getByLabelText("Financial Property"), {
          target: { value: propertyId },
        });
        const region = await screen.findByRole("region", {
          name: "Refund workspace",
        });
        fireEvent.change(within(region).getByLabelText("Source reference"), {
          target: { value: sourceId },
        });
        fireEvent.change(within(region).getByLabelText("Refund amount (USD)"), {
          target: { value: "123.45" },
        });
        fireEvent.change(within(region).getByLabelText("Reason"), {
          target: { value: "Synthetic unsent financial evidence" },
        });
        const signals = calls.map((call) => call.signal?.aborted);
        if (forced) {
          view.rerender(
            <App
              {...props}
              now={() => new Date("2026-08-24T10:10:00Z").getTime()}
            />,
          );
          await screen.findByRole("heading", { name: "You were signed out" });
          expect(discard).not.toHaveBeenCalled();
          expect(authentication.logout).not.toHaveBeenCalled();
        } else {
          fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
          expect(discard).toHaveBeenCalledWith(
            "Discard unsaved financial form values and sign out?",
          );
          expect(authentication.logout).not.toHaveBeenCalled();
          expect(
            within(region).getByLabelText("Refund amount (USD)"),
          ).toHaveValue("123.45");
          expect(within(region).getByLabelText("Reason")).toHaveValue(
            "Synthetic unsent financial evidence",
          );
          expect(calls.map((call) => call.signal?.aborted)).toEqual(signals);
          discard.mockReturnValue(true);
          fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
          expect(authentication.logout).toHaveBeenCalledOnce();
          expect(
            screen.queryByRole("heading", { name: "Financial records" }),
          ).toBeNull();
          releaseLogout();
          await screen.findByLabelText("Username");
        }
        expect(
          screen.queryByDisplayValue("Synthetic unsent financial evidence"),
        ).toBeNull();
        expect(calls[0]?.signal?.aborted).toBe(true);
        expect(calls.every((call) => call.method === "GET")).toBe(true);
        expect(recovery.submit).not.toHaveBeenCalled();
        const unloaded = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(unloaded);
        expect(unloaded.defaultPrevented).toBe(false);
      } finally {
        discard.mockRestore();
        releaseLogout();
      }
    },
  );
});

describe("Customer ledger App integration", () => {
  it("TEST-FE-578 opens ledger from the Customer detail and aborts its read when logout begins, without replay after sign-in", async () => {
    openPage("customers");
    const actorId = "00000000-0000-4000-8000-000000000001",
      customerId = "00000000-0000-4000-8000-000000000003",
      propertyId = "00000000-0000-4000-8000-000000000002";
    const signedIn = { ...session, actor_id: actorId };
    let releaseLogout!: () => void;
    const logout = new Promise<void>((resolve) => {
      releaseLogout = resolve;
    });
    const authentication = mockAuthenticationApi({
      signIn: vi
        .fn()
        .mockResolvedValue({ phase: "authenticated", session: signedIn }),
      inspectSession: vi.fn().mockResolvedValue(signedIn),
      logout: vi.fn().mockReturnValue(logout),
    });
    const customerApi = customerApiDouble({
      list: vi.fn().mockResolvedValue({
        items: [
          {
            customer_id: customerId,
            legal_name: "Synthetic ledger Customer",
            active: true,
            relationship_indicators: [],
          },
        ],
        next_cursor: null,
        can_manage: false,
      }),
      get: vi.fn().mockResolvedValue({
        ...reconciledCustomer(customerId, "Synthetic ledger Customer"),
        can_manage: false,
        can_deactivate: false,
      }),
    });
    const read = vi.fn<
      import("./customerLedgerClient").CustomerLedgerApi["read"]
    >(
      () =>
        new Promise(() => {
          /* Synthetic noncooperating ledger read. */
        }),
    );
    render(
      <App
        api={authentication}
        buildId="synthetic-ledger-integration"
        environment="development"
        customerApi={customerApi}
        ledgerApi={{ read }}
        now={() => new Date("2026-08-22T10:10:00Z").getTime()}
      />,
    );
    const signIn = async () => {
      fireEvent.change(screen.getByLabelText("Username"), {
        target: { value: "synthetic-manager" },
      });
      fireEvent.change(screen.getByLabelText("Password"), {
        target: { value: "synthetic-password" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await screen.findByLabelText("Customer Property identifier");
    };
    await signIn();
    expect(read).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Customer Property identifier"), {
      target: { value: propertyId },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load Customers" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Open Synthetic ledger Customer",
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Open account ledger" }),
    );
    await waitFor(() => {
      expect(read).toHaveBeenCalledTimes(1);
    });
    expect(read.mock.calls[0]?.[0]).toMatchObject({
      section: "history",
      customerId,
    });
    expect(read.mock.calls[0]?.[1]).toMatchObject({ actorId, propertyId });
    expect(customerApi.create).not.toHaveBeenCalled();
    expect(customerApi.update).not.toHaveBeenCalled();
    expect(customerApi.deactivate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(read.mock.calls[0]?.[1].signal.aborted).toBe(true);
    expect(
      screen.queryByRole("heading", { name: "Customer account ledger" }),
    ).not.toBeInTheDocument();
    releaseLogout();
    await screen.findByLabelText("Username");
    await signIn();
    // A new sign-in starts on Home.
    openPage("customers");
    expect(read).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Open Customer account ledger" }),
    ).toBeInTheDocument();
  });
});

describe("Lease enforcement drafts during App logout and expiry", () => {
  it.each([false, true])(
    "TEST-FE-614 protects unsaved enforcement values and invalidates forced expiry, forced=%s",
    async (forced) => {
      openPage("letters");
      const signedIn = { ...session, actor_id: enforcementIds.actor };
      const discard = vi.spyOn(window, "confirm").mockReturnValue(false);
      const read = vi.fn<EnforcementClient["read"]>(async (scope, input) =>
        Promise.resolve({
          data: enforcementReadData(input, false, ["leases.warn"]),
          actorId: scope.actorId,
          propertyId: scope.propertyId,
          requestId: crypto.randomUUID(),
        }),
      );
      const reads: EnforcementClient = { read };
      const recovery = {
        ...defaultEnforcementServices.recovery,
        load: vi.fn(() => Promise.resolve({ kind: "ready" as const })),
        submit: vi.fn(() =>
          Promise.reject(new Error("Unexpected enforcement submission")),
        ),
      };
      let releaseLogout!: () => void;
      const logout = new Promise<void>((resolve) => {
        releaseLogout = resolve;
      });
      const authentication = mockAuthenticationApi({
        signIn: vi
          .fn()
          .mockResolvedValue({ phase: "authenticated", session: signedIn }),
        inspectSession: vi.fn().mockResolvedValue(signedIn),
        logout: vi.fn().mockReturnValue(logout),
      });
      const props = {
        api: authentication,
        buildId: "synthetic-enforcement-drafts",
        environment: "development",
        customerApi: customerApiDouble(),
        enforcementServices: { reads, recovery },
      };
      try {
        const view = render(
          <App
            {...props}
            now={() => new Date("2026-08-22T10:10:00Z").getTime()}
          />,
        );
        fireEvent.change(screen.getByLabelText("Username"), {
          target: { value: "synthetic-manager" },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
          target: { value: "synthetic-password" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
        await screen.findByRole("option", { name: "Synthetic River Property" });
        fireEvent.change(screen.getByLabelText("Lease enforcement Property"), {
          target: { value: enforcementIds.property },
        });
        await screen.findByRole("option", { name: /SYNTHETIC-A1/ });
        fireEvent.change(screen.getByLabelText("Lease for general warnings"), {
          target: { value: enforcementIds.lease },
        });
        const form = await screen.findByRole("form", {
          name: "Record Lease warning",
        });
        fireEvent.change(within(form).getByLabelText("Violation description"), {
          target: { value: "Synthetic unsent Lease evidence" },
        });
        const calls = read.mock.calls;
        if (forced) {
          view.rerender(
            <App
              {...props}
              now={() => new Date("2026-08-24T10:10:00Z").getTime()}
            />,
          );
          await screen.findByRole("heading", { name: "You were signed out" });
          expect(discard).not.toHaveBeenCalled();
          expect(authentication.logout).not.toHaveBeenCalled();
        } else {
          fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
          expect(discard).toHaveBeenCalledWith(
            "Discard unsaved Lease warning or nonpayment form values and sign out?",
          );
          expect(authentication.logout).not.toHaveBeenCalled();
          expect(
            within(form).getByLabelText("Violation description"),
          ).toHaveValue("Synthetic unsent Lease evidence");
          discard.mockReturnValue(true);
          fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
          expect(authentication.logout).toHaveBeenCalledOnce();
          expect(
            screen.queryByLabelText("Lease enforcement Property"),
          ).not.toBeInTheDocument();
          releaseLogout();
          await screen.findByLabelText("Username");
        }
        expect(
          screen.queryByDisplayValue("Synthetic unsent Lease evidence"),
        ).not.toBeInTheDocument();
        expect(calls[0]?.[0].signal.aborted).toBe(true);
        expect(recovery.submit).not.toHaveBeenCalled();
      } finally {
        releaseLogout();
        discard.mockRestore();
      }
    },
  );
});
