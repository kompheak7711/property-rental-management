import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

// Login sub-slice L7c (owner answer (a) to Q-2026-10-21-159): when the local certificate of
// `scripts/local/make-certificate.sh` is in the ignored `.local/https` folder, the screen server
// uses HTTPS and lets the Mac mini's `.local` name in, so the iPad on the same Wi-Fi can open it
// too. It forwards `/api` to the API on 127.0.0.1:8000, so the screens and the API share one
// origin and the `__Host-` cookies work. Without the certificate it stays plain HTTP, as before;
// but `npm run dev:local` (PRM_LOCAL_HTTPS=1, open to the Wi-Fi) refuses to start without it, so
// a password never crosses the Wi-Fi in plain HTTP. The proxy adds X-Forwarded-For, which the
// API's server trusts from 127.0.0.1 only, so the sign-in waits count each device on its own.
const httpsFolder = fileURLToPath(new URL("../.local/https/", import.meta.url));
const certificateFile = `${httpsFolder}server.pem`;
const keyFile = `${httpsFolder}server-key.pem`;
const localHttps =
  existsSync(certificateFile) && existsSync(keyFile)
    ? { cert: readFileSync(certificateFile), key: readFileSync(keyFile) }
    : undefined;
if (process.env.PRM_LOCAL_HTTPS === "1" && localHttps === undefined) {
  throw new Error(
    "No local certificate: run sh scripts/local/make-certificate.sh first (README, Local run on the Mac mini).",
  );
}

// DL-391: the outside address of "Set up outside access.command" (the Mac test app opened from
// anywhere through a Cloudflare tunnel, behind Cloudflare Access) is let in too. The file holds
// one address, such as test.chetana-residence.com; anything else is ignored.
const outsideAddressFile = fileURLToPath(
  new URL("../.local/outside/address", import.meta.url),
);
const outsideHost = existsSync(outsideAddressFile)
  ? (readFileSync(outsideAddressFile, "utf8").split("\n")[0] ?? "").trim()
  : "";
const outsideHosts =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(
    outsideHost,
  )
    ? [outsideHost]
    : [];

const api = {
  target: "http://127.0.0.1:8000",
  changeOrigin: false,
  xfwd: true,
};

export default defineConfig({
  plugins: [react()],
  server: {
    ...(localHttps === undefined
      ? {}
      : { https: localHttps, allowedHosts: [".local", ...outsideHosts] }),
    proxy: {
      "/api": api,
      // V1-060: the first words of the routes that have no /api/v1 prefix yet; the screens page
      // by the # part only, so these paths never name a screen. Every list of these words is
      // checked against the routes by backend/tests/test_forwarded_addresses.py.
      "^/(buildings|customers|leases|parking-spaces|properties|reservations|unit-setup|units|vehicles)/":
        api,
    },
    // Vite's own list, and the ignored `.local` folder of the local secrets and certificate.
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.local/**"],
    },
  },
  test: {
    environment: "jsdom",
    // UI v81: the Playwright screen checks in e2e/ are not vitest tests (`npm run screens`).
    exclude: [...configDefaults.exclude, "e2e/**"],
    setupFiles: "./src/test/setup.ts",
    // V1-060 (DL-071 answer 13): the longest test takes about 2.5 seconds on an idle machine and
    // timed out at the default 5 seconds when the machine was busy (TEST-FE-087, 128, 258, 420,
    // 488 and others). 60 seconds keeps a stuck test failing while a busy machine passes.
    testTimeout: 60_000,
  },
});
