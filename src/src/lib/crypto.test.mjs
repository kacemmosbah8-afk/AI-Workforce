import assert from "node:assert/strict";
import { test } from "node:test";
import { seal, unseal } from "./crypto.ts";

test("AES-256-GCM seals and opens secrets without exposing plaintext", () => {
  const previous = process.env.APP_ENCRYPTION_KEY;
  process.env.APP_ENCRYPTION_KEY = "ab".repeat(32);
  try {
    const secret = "EAA-test-business-token-do-not-log";
    const sealed = seal(secret);
    assert.notEqual(sealed.encrypted_access_token, secret);
    assert.equal(unseal(sealed.encrypted_access_token, sealed.iv, sealed.auth_tag), secret);
    assert.notEqual(sealed.iv, "");
    assert.notEqual(sealed.auth_tag, "");
  } finally {
    if (previous === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previous;
  }
});

test("AES-256-GCM refuses missing, malformed and incorrect-length keys", () => {
  const previous = process.env.APP_ENCRYPTION_KEY;
  try {
    for (const invalid of [undefined, "", "not-hex", "ab".repeat(31), "ab".repeat(33)]) {
      if (invalid === undefined) delete process.env.APP_ENCRYPTION_KEY;
      else process.env.APP_ENCRYPTION_KEY = invalid;
      assert.throws(() => seal("secret"), /APP_ENCRYPTION_KEY/);
    }
  } finally {
    if (previous === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previous;
  }
});

test("AES-256-GCM rejects tampered ciphertext", () => {
  const previous = process.env.APP_ENCRYPTION_KEY;
  process.env.APP_ENCRYPTION_KEY = "cd".repeat(32);
  try {
    const sealed = seal("secret");
    const tampered = Buffer.from(sealed.encrypted_access_token, "base64");
    tampered[0] ^= 1;
    assert.throws(
      () => unseal(tampered.toString("base64"), sealed.iv, sealed.auth_tag),
    );
  } finally {
    if (previous === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previous;
  }
});
