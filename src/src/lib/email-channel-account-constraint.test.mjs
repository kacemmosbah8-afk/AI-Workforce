import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migration = await readFile(new URL("../../migrations/20270112_email_channel_accounts.sql", import.meta.url), "utf8");
const contextMigration = await readFile(new URL("../../migrations/20261228_email_channel_context.sql", import.meta.url), "utf8");
const sender = await readFile(new URL("./whatsapp-send.ts", import.meta.url), "utf8");

test("email is allowed as a first-class channel account", () => {
  assert.match(migration, /channel IN \('whatsapp','instagram','webchat','email'\)/i);
  assert.match(contextMigration, /ca\.channel='email'/i);
  assert.match(sender, /ca\.channel in \('whatsapp','instagram','email'\)/i);
});

test("email remains platform-managed and does not require customer Meta credentials", () => {
  assert.match(sender, /process\.env\.RESEND_API_KEY/);
  assert.match(sender, /account\.channel === "email"/);
  assert.match(sender, /from: account\.external_account_id/);
});
