import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const access = await tenant(async () => true);
  if (access === null) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  }

  const appId = process.env.META_APP_ID?.trim() || "";
  const configId = process.env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID?.trim() || "";
  const graphVersion = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  const configured = Boolean(
    appId &&
    configId &&
    process.env.META_APP_SECRET &&
    process.env.APP_ENCRYPTION_KEY &&
    /^[a-f0-9]{64}$/i.test(process.env.APP_ENCRYPTION_KEY) &&
    process.env.WHATSAPP_VERIFY_TOKEN?.trim() &&
    /^v\d+\.\d+$/.test(graphVersion)
  );

  return Response.json({
    configured,
    app_id: configured ? appId : null,
    config_id: configured ? configId : null,
    graph_api_version: graphVersion,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
