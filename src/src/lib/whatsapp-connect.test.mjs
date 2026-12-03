import assert from "node:assert/strict";
import { test } from "node:test";
import { completeWhatsAppSignup } from "./whatsapp-connect.ts";

const input = {
  code: "embedded-signup-code-123456789",
  phone_number_id: "123456789012345",
  waba_id: "987654321098765",
  business_id: "111222333444555",
  pin: "123456",
};

function response(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function withMetaEnvironment(run) {
  const keys = ["META_APP_ID", "META_APP_SECRET", "META_GRAPH_API_VERSION"];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries({
    META_APP_ID: "test-app-id",
    META_APP_SECRET: "test-app-secret",
    META_GRAPH_API_VERSION: "v27.0",
  })) process.env[key] = value;
  try { await run(); }
  finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("WhatsApp Embedded Signup verifies WABA and requires confirmed subscription and phone registration", async () => {
  await withMetaEnvironment(async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url, init = {}) => {
      const parsed = new URL(String(url));
      requests.push({ path: parsed.pathname, method: init.method || "GET", headers: init.headers || {} });
      if (parsed.pathname.endsWith("/oauth/access_token")) return response({ access_token: "verified-business-access-token" });
      if (parsed.pathname.endsWith("/" + input.waba_id)) return response({ id: input.waba_id });
      if (parsed.pathname.endsWith("/" + input.waba_id + "/subscribed_apps")) return response({ success: true });
      if (parsed.pathname.endsWith("/" + input.phone_number_id + "/register")) return response({ success: true });
      if (parsed.pathname.endsWith("/" + input.phone_number_id)) {
        return response({ id: input.phone_number_id, display_phone_number: "+1 555 0100", verified_name: "Test Business" });
      }
      return response({ error: { message: "unexpected endpoint" } }, 404);
    };
    try {
      const result = await completeWhatsAppSignup(input);
      assert.equal(result.phoneNumberId, input.phone_number_id);
      assert.equal(result.wabaId, input.waba_id);
      assert.equal(result.businessId, input.business_id);
      assert.equal(result.phoneNumber, "+1 555 0100");
      assert.equal(result.verifiedName, "Test Business");
      assert.deepEqual(requests.map((request) => request.method), ["GET", "GET", "POST", "POST", "GET"]);
      assert.ok(requests[2].path.endsWith("/subscribed_apps"));
      assert.ok(requests[3].path.endsWith("/register"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("WhatsApp Embedded Signup stops when Meta does not verify the selected WABA", async () => {
  await withMetaEnvironment(async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url) => {
      const parsed = new URL(String(url));
      requests.push(parsed.pathname);
      if (parsed.pathname.endsWith("/oauth/access_token")) return response({ access_token: "verified-business-access-token" });
      if (parsed.pathname.endsWith("/" + input.waba_id)) return response({ id: "different-waba" });
      return response({ success: true });
    };
    try {
      await assert.rejects(
        () => completeWhatsAppSignup(input),
        /did not verify the selected WhatsApp Business Account/,
      );
      assert.equal(requests.length, 2, "subscription and registration must not run after WABA verification fails");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("WhatsApp Embedded Signup stops when webhook subscription is not confirmed", async () => {
  await withMetaEnvironment(async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url) => {
      const parsed = new URL(String(url));
      requests.push(parsed.pathname);
      if (parsed.pathname.endsWith("/oauth/access_token")) return response({ access_token: "verified-business-access-token" });
      if (parsed.pathname.endsWith("/" + input.waba_id)) return response({ id: input.waba_id });
      if (parsed.pathname.endsWith("/subscribed_apps")) return response({ success: false });
      return response({ success: true });
    };
    try {
      await assert.rejects(
        () => completeWhatsAppSignup(input),
        /did not confirm the WhatsApp webhook subscription/,
      );
      assert.equal(requests.length, 3, "phone registration must not run after subscription fails");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
