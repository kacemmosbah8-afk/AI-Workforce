import { randomUUID } from "node:crypto";
import { tenant } from "@/lib/tenant";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const result = await tenant(async (client, workspaceId) => (
    await client.query(
      "select * from public.contacts where workspace_id=$1 order by updated_at desc limit 300",
      [workspaceId],
    )
  ).rows);
  return result === null
    ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
    : Response.json({ contacts: result }, { headers });
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415, headers });
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
    } catch {
      return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
    }
  } else if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  }
  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 8000) return Response.json({ error: "Request is too large." }, { status: 413, headers });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }

  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !["name", "phone", "email"].includes(key))) {
    return Response.json({ error: "Provide only name, phone and email." }, { status: 400, headers });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!name || name.length > 160) return Response.json({ error: "Contact name is required (maximum 160 characters)." }, { status: 400, headers });
  if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) return Response.json({ error: "Phone number must use international E.164 format." }, { status: 400, headers });
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return Response.json({ error: "Enter a valid email address." }, { status: 400, headers });
  if (!phone && !email) return Response.json({ error: "Add a phone number or email address." }, { status: 400, headers });

  const result = await tenant(async (client, workspaceId) => {
    const duplicate = await client.query(
      `select * from public.contacts
        where workspace_id=$1 and
          (($2::text is not null and phone=$2) or ($3::text is not null and lower(email)=lower($3)))
        order by updated_at desc limit 1`,
      [workspaceId, phone || null, email || null],
    );
    if (duplicate.rows[0]) return { contact: duplicate.rows[0], duplicate: true };
    const inserted = await client.query(
      `insert into public.contacts
        (workspace_id,channel,external_contact_id,name,phone,email,metadata)
       values ($1,'manual',$2,$3,$4,$5,'{"source":"manual"}'::jsonb)
       returning *`,
      [workspaceId, "manual:" + randomUUID(), name, phone || null, email || null],
    );
    return { contact: inserted.rows[0], duplicate: false };
  });

  if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  return Response.json(result, { status: result.duplicate ? 200 : 201, headers });
}
