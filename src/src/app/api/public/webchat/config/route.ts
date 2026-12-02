import { createHash, randomBytes } from "node:crypto";
import { pool } from "@/lib/db";
import { makeReply } from "@/lib/agent-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const privateHeaders = { "Cache-Control": "no-store" };

function originOf(request: Request): string | null {
  const raw = request.headers.get("origin");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!["https:","http:"].includes(url.protocol) ||
        (url.protocol === "http:" && !["localhost","127.0.0.1"].includes(url.hostname)) ||
        url.origin !== raw) return null;
    return url.origin;
  } catch { return null; }
}
function cors(origin: string) {
  return {
    ...privateHeaders,
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}
function hash(value: string) { return createHash("sha256").update(value).digest("hex"); }
function keyHash(value: unknown): string | null {
  if (typeof value !== "string" || !/^aw_live_[A-Za-z0-9_-]{35,80}$/.test(value)) return null;
  return hash(value);
}
function visitorHash(request: Request): string | null {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  return /^[A-Za-z0-9_-]{40,60}$/.test(token) ? hash(token) : null;
}
function ipHash(request: Request, origin: string, salt: string) {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const ip = request.headers.get("x-real-ip") || forwarded.split(",").at(-1)?.trim() || "unknown";
  return hash(ip + "|" + origin + "|" + salt);
}
function rateLimited(error: unknown) {
  return !!error && typeof error === "object" && "code" in error && (error as {code?:string}).code === "P0001";
}

export async function OPTIONS(request: Request) {
  const origin = originOf(request);
  return origin ? new Response(null,{status:204,headers:cors(origin)}) : new Response(null,{status:403,headers:privateHeaders});
}

export async function GET(request: Request) {
  const origin = originOf(request);
  if (!origin) return Response.json({error:"A valid website origin is required."},{status:403,headers:privateHeaders});
  const url = new URL(request.url);
  const publicKey = url.searchParams.get("key");
  const digest = keyHash(publicKey);
  if (!digest) return Response.json({error:"Invalid Live Chat key."},{status:400,headers:cors(origin)});
  const result = await pool.query(
    "select * from public.get_public_webchat_config($1,$2)",
    [digest,origin],
  );
  if (!result.rows[0]) return Response.json({error:"Live Chat is unavailable for this website."},{status:404,headers:cors(origin)});
  return Response.json({config:result.rows[0]},{headers:cors(origin)});
}
