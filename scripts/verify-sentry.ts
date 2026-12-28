import "dotenv/config";
import { captureServerException, parseSentryDsn } from "../server/_core/observability";

async function main() {
  const serverDsn = process.env.SENTRY_DSN?.trim();
  const clientDsn = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim();
  const parsedServer = parseSentryDsn(serverDsn);
  const parsedClient = parseSentryDsn(clientDsn);

  console.log(`[sentry] server DSN configured: ${Boolean(parsedServer)}`);
  console.log(`[sentry] client DSN configured: ${Boolean(parsedClient)}`);

  if (!parsedServer) {
    console.log("[sentry] Set SENTRY_DSN and EXPO_PUBLIC_SENTRY_DSN in .env to enable live reporting.");
    return;
  }

  if (process.argv.includes("--send")) {
    const sent = await captureServerException(new Error("Masari Edu Sentry verification event"), {
      path: "/scripts/verify-sentry",
      tags: { check: "manual_verification" },
    });
    console.log(`[sentry] test event sent: ${sent}`);
    if (!sent) process.exit(1);
  }
}

void main();
