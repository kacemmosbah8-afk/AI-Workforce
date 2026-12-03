import type { PoolClient } from "pg";
import { seal } from "@/lib/crypto";
import { assertChannelLimit } from "@/lib/usage";

export type WhatsAppSignupInput = {
  code: string;
  phone_number_id: string;
  waba_id: string;
  business_id: string;
  pin: string;
};

export type WhatsAppConnection = {
  accessToken: string;
  phoneNumberId: string;
  wabaId: string;
  businessId: string;
  phoneNumber: string;
  verifiedName: string;
  graphVersion: string;
};

function configuration() {
  const appId = process.env.META_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET?.trim();
  const graphVersion = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  if (!appId || !appSecret || !/^v\d+\.\d+$/.test(graphVersion)) {
    throw new Error("WhatsApp Embedded Signup is not configured on the platform.");
  }
  return { appId, appSecret, graphVersion };
}

async function graphRequest(url: URL, init?: RequestInit): Promise<any> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = data?.error?.code;
    throw new Error("Meta Graph API request failed" + (code ? " (" + String(code) + ")" : "") + ".");
  }
  return data;
}

/** Exchanges the short-lived Embedded Signup code and completes server-to-server onboarding. */
export async function completeWhatsAppSignup(input: WhatsAppSignupInput): Promise<WhatsAppConnection> {
  const { appId, appSecret, graphVersion } = configuration();
  const tokenUrl = new URL("https://graph.facebook.com/" + graphVersion + "/oauth/access_token");
  tokenUrl.searchParams.set("client_id", appId);
  tokenUrl.searchParams.set("client_secret", appSecret);
  tokenUrl.searchParams.set("code", input.code);

  const tokenResult = await graphRequest(tokenUrl);
  const accessToken = tokenResult?.access_token;
  if (typeof accessToken !== "string" || accessToken.length < 20) {
    throw new Error("Meta did not return a valid business access token.");
  }

  const authHeaders = { Authorization: "Bearer " + accessToken };
  const wabaUrl = new URL("https://graph.facebook.com/" + graphVersion + "/" + input.waba_id);
  const waba = await graphRequest(wabaUrl, { headers: authHeaders });
  if (String(waba?.id) !== input.waba_id) {
    throw new Error("Meta did not verify the selected WhatsApp Business Account.");
  }

  const subscribeUrl = new URL("https://graph.facebook.com/" + graphVersion + "/" + input.waba_id + "/subscribed_apps");
  const subscription = await graphRequest(subscribeUrl, { method: "POST", headers: authHeaders });
  if (subscription?.success !== true) {
    throw new Error("Meta did not confirm the WhatsApp webhook subscription.");
  }

  const registerUrl = new URL("https://graph.facebook.com/" + graphVersion + "/" + input.phone_number_id + "/register");
  const registration = await graphRequest(registerUrl, {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", pin: input.pin }),
  });
  if (registration?.success !== true) {
    throw new Error("Meta did not confirm registration of the selected WhatsApp phone number.");
  }

  const phoneUrl = new URL("https://graph.facebook.com/" + graphVersion + "/" + input.phone_number_id);
  phoneUrl.searchParams.set("fields", "id,display_phone_number,verified_name");
  const phone = await graphRequest(phoneUrl, { headers: authHeaders });
  if (String(phone?.id) !== input.phone_number_id || typeof phone?.display_phone_number !== "string") {
    throw new Error("Meta did not confirm the selected WhatsApp phone number.");
  }

  return {
    accessToken,
    phoneNumberId: input.phone_number_id,
    wabaId: input.waba_id,
    businessId: input.business_id,
    phoneNumber: phone.display_phone_number,
    verifiedName: typeof phone.verified_name === "string" ? phone.verified_name : "",
    graphVersion,
  };
}

/** Persists only server-verified provider data; never activates the AI employee. */
export async function persistWhatsAppConnection(
  client: PoolClient,
  workspaceId: string,
  agentId: string,
  connection: WhatsAppConnection,
) {
  const agent = await client.query(
    "select id,current_version_id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
    [workspaceId, agentId],
  );
  if (!agent.rows[0]?.current_version_id) {
    throw new Error("Create and save the AI employee instructions before connecting a channel.");
  }

  await assertChannelLimit(client, workspaceId, "whatsapp", connection.phoneNumberId);
  const encrypted = seal(connection.accessToken);
  const metadata = {
    waba_id: connection.wabaId,
    business_id: connection.businessId,
    verified_name: connection.verifiedName,
    graph_api_version: connection.graphVersion,
    connection_method: "embedded_signup_v4",
  };
  const account = await client.query(
    `insert into public.channel_accounts
      (workspace_id,channel,display_name,external_account_id,phone_number,status,credential_metadata,connected_at,updated_at)
     values ($1,'whatsapp',$2,$3,$4,'connected',$5::jsonb,now(),now())
     on conflict (channel,external_account_id) do update
       set display_name=excluded.display_name,
           phone_number=excluded.phone_number,
           status='connected',
           credential_metadata=excluded.credential_metadata,
           connected_at=now(),
           updated_at=now()
       where public.channel_accounts.workspace_id=excluded.workspace_id
     returning id`,
    [workspaceId, connection.verifiedName || connection.phoneNumber, connection.phoneNumberId, connection.phoneNumber, JSON.stringify(metadata)],
  );
  if (!account.rows[0]) {
    throw new Error("This WhatsApp number is already connected to another workspace.");
  }

  const channelAccountId = account.rows[0].id;
  await client.query(
    `insert into public.channel_credentials
      (workspace_id,channel_account_id,encrypted_access_token,iv,auth_tag,key_version)
     values ($1,$2,$3,$4,$5,1)
     on conflict (workspace_id,channel_account_id) do update
       set encrypted_access_token=excluded.encrypted_access_token,
           iv=excluded.iv,
           auth_tag=excluded.auth_tag,
           key_version=1,
           updated_at=now()`,
    [workspaceId, channelAccountId, encrypted.encrypted_access_token, encrypted.iv, encrypted.auth_tag],
  );
  await client.query(
    `insert into public.agent_channels(workspace_id,agent_id,channel_account_id,is_enabled)
     values ($1,$2,$3,true)
     on conflict (workspace_id,agent_id,channel_account_id)
     do update set is_enabled=true`,
    [workspaceId, agentId, channelAccountId],
  );

  const updated = await client.query(
    `update public.integrations
        set status='connected',external_account_id=$2,
            config=$3::jsonb,connected_at=now(),updated_at=now()
      where workspace_id=$1 and provider='whatsapp'
      returning id`,
    [workspaceId, connection.phoneNumberId, JSON.stringify({ channel_account_id: channelAccountId, ...metadata })],
  );
  if (!updated.rows[0]) {
    await client.query(
      `insert into public.integrations
        (workspace_id,provider,status,external_account_id,config,connected_at)
       values ($1,'whatsapp','connected',$2,$3::jsonb,now())`,
      [workspaceId, connection.phoneNumberId, JSON.stringify({ channel_account_id: channelAccountId, ...metadata })],
    );
  }

  return {
    id: channelAccountId,
    channel: "whatsapp",
    display_name: connection.verifiedName || connection.phoneNumber,
    phone_number: connection.phoneNumber,
    status: "connected",
  };
}
