// One signed Meta webhook endpoint handles WhatsApp Cloud API and Instagram Messaging events.
export const runtime = "nodejs";
export const maxDuration = 60;
export { GET, POST } from "../whatsapp/route";
