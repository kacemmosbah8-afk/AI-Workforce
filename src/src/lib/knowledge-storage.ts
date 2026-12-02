import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import pdfParse from "pdf-parse";
import { randomUUID } from "node:crypto";

const bucket = process.env.AIW_KNOWLEDGE_BUCKET || "aiw-knowledge";

function storageClient() {
  const { AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_ENDPOINT_URL_S3, AWS_REGION } = process.env;
  if (!AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY || !AWS_ENDPOINT_URL_S3 || !AWS_REGION) {
    throw new Error("Knowledge storage is not configured.");
  }
  return new S3Client({
    region: AWS_REGION,
    endpoint: AWS_ENDPOINT_URL_S3,
    forcePathStyle: true,
    credentials: { accessKeyId: AWS_ACCESS_KEY_ID, secretAccessKey: AWS_SECRET_ACCESS_KEY },
  });
}

export function makeKnowledgeObjectKey(workspaceId: string, agentId: string, fileName: string) {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "document";
  return `${workspaceId}/${agentId}/${randomUUID()}/${safeName}`;
}

export async function uploadKnowledgeObject(key: string, body: Buffer, contentType: string) {
  const client = storageClient();
  try {
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentLength: body.byteLength,
      ContentType: contentType || "application/octet-stream",
      CacheControl: "private, no-store",
    }));
  } finally {
    client.destroy();
  }
}

export async function deleteKnowledgeObject(key: string) {
  const client = storageClient();
  try {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } finally {
    client.destroy();
  }
}

export async function extractKnowledgeText(fileName: string, mimeType: string, body: Buffer) {
  const extension = fileName.toLowerCase().split(".").pop() || "";
  if (mimeType === "application/pdf" || extension === "pdf") {
    if (body.byteLength < 5 || body.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("The uploaded file does not have a valid PDF signature.");
    }
    const parsed = await pdfParse(body);
    return String(parsed.text || "").replace(/\u0000/g, "").trim();
  }
  const supported = new Set([
    "text/plain", "text/markdown", "text/csv", "application/json",
    "text/html", "application/xhtml+xml",
  ]);
  const supportedExtensions = new Set(["txt", "md", "csv", "json", "html", "htm"]);
  if (!supported.has(mimeType) && !supportedExtensions.has(extension)) {
    throw new Error("Unsupported file type. Upload PDF, TXT, Markdown, CSV, JSON or HTML.");
  }
  const raw = body.toString("utf8").replace(/^\uFEFF/, "");
  if (mimeType === "text/html" || extension === "html" || extension === "htm") {
    return raw
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/\s+/g, " ")
      .trim();
  }
  return raw.trim();
}

export function splitKnowledgeText(value: string) {
  const clean = value.replace(/\s+/g, " ").trim();
  const chunks: string[] = [];
  for (let index = 0; index < clean.length; index += 1800) {
    const part = clean.slice(index, index + 1800).trim();
    if (part) chunks.push(part);
  }
  return chunks.slice(0, 500);
}

function isPublicIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const [a,b,c,d] = address.split(".").map(Number);
    if ([a,b,c,d].some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 0 || b === 2 || b === 168)) return false;
    if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (family === 6) {
    const ip = address.toLowerCase();
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      return isIP(mapped) === 4 && isPublicIp(mapped);
    }
    // Only global unicast (2000::/3) is accepted. This excludes loopback,
    // link-local, unique-local, multicast, unspecified and most reserved ranges.
    return (ip.startsWith("2") || ip.startsWith("3")) &&
      !ip.startsWith("2001:db8:") && !ip.startsWith("2001:10:");
  }
  return false;
}

function validateWebsiteUrl(input: string) {
  const url = new URL(input);
  if (url.protocol !== "https:" || url.username || url.password ||
      (url.port && url.port !== "443") || !url.hostname ||
      url.hostname === "localhost" || url.hostname.endsWith(".localhost") ||
      url.hostname.endsWith(".local") || url.hostname.endsWith(".internal")) {
    throw new Error("Only public HTTPS website URLs are supported.");
  }
  return url;
}

async function requestPinnedWebsite(url: URL, address: string, family: number) {
  return new Promise<{ status: number; location: string | null; contentType: string; body: Buffer }>((resolve, reject) => {
    const request = httpsRequest({
      protocol: "https:",
      hostname: url.hostname,
      port: 443,
      method: "GET",
      path: url.pathname + url.search,
      servername: url.hostname,
      headers: {
        "User-Agent": "AI-Workforce-KnowledgeBot/1.0 (+https://ai-workforce.app)",
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8",
        "Accept-Encoding": "identity",
      },
      lookup: ((_hostname: string, _options: unknown, callback: (error: Error | null, address: string, family: number) => void) => {
        callback(null, address, family);
      }) as never,
    }, (response) => {
      const status = response.statusCode || 0;
      const location = typeof response.headers.location === "string" ? response.headers.location : null;
      const contentType = String(response.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      if ([301,302,303,307,308].includes(status)) {
        response.resume();
        resolve({ status, location, contentType, body: Buffer.alloc(0) });
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error("Website returned HTTP " + status + "."));
        return;
      }
      if (!["text/html", "application/xhtml+xml", "text/plain"].includes(contentType)) {
        response.resume();
        reject(new Error("Website did not return readable HTML or text."));
        return;
      }
      const declared = Number(response.headers["content-length"] || 0);
      if (declared > 2 * 1024 * 1024) {
        response.destroy();
        reject(new Error("Website page exceeds the 2 MB import limit."));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.byteLength;
        if (size > 2 * 1024 * 1024) {
          response.destroy(new Error("Website page exceeds the 2 MB import limit."));
          return;
        }
        chunks.push(bytes);
      });
      response.on("end", () => resolve({ status, location: null, contentType, body: Buffer.concat(chunks) }));
      response.on("error", reject);
    });
    request.setTimeout(5000, () => request.destroy(new Error("Website request timed out.")));
    request.on("error", reject);
    request.end();
  });
}

export async function fetchWebsiteKnowledge(input: string) {
  const startUrl = validateWebsiteUrl(input);
  const allowedOrigin = startUrl.origin;
  const queue: URL[] = [startUrl];
  const visited = new Set<string>();
  const pages: Array<{ url: string; body: Buffer }> = [];
  let totalBytes = 0;

  while (queue.length && pages.length < 10 && totalBytes < 5 * 1024 * 1024) {
    const next = queue.shift()!;
    next.hash = "";
    if (visited.has(next.toString())) continue;
    visited.add(next.toString());

    let url = validateWebsiteUrl(next.toString());
    let response: { status: number; location: string | null; contentType: string; body: Buffer } | null = null;
    for (let redirects = 0; redirects <= 3; redirects += 1) {
      if (url.origin !== allowedOrigin) throw new Error("Website import is restricted to the original domain.");
      const addresses = await lookup(url.hostname, { all: true, verbatim: true });
      if (!addresses.length || addresses.some((item) => !isPublicIp(item.address))) {
        throw new Error("Website host resolves to a non-public network address.");
      }
      const address = addresses[0];
      const result = await requestPinnedWebsite(url, address.address, address.family);
      if ([301,302,303,307,308].includes(result.status)) {
        if (!result.location || redirects === 3) throw new Error("Website redirected too many times.");
        url = validateWebsiteUrl(new URL(result.location, url).toString());
        continue;
      }
      response = result;
      break;
    }
    if (!response) continue;
    if (pages.length === 0 && response.body.byteLength === 0) throw new Error("The website page is empty.");
    pages.push({ url: url.toString(), body: response.body });
    totalBytes += response.body.byteLength;

    const html = response.body.toString("utf8");
    const links = html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'<>]+)["'][^>]*>/gi);
    for (const match of links) {
      if (queue.length + pages.length >= 20) break;
      try {
        const link = new URL(match[1].replace(/&amp;/gi, "&"), url);
        if (link.origin !== allowedOrigin || !["https:"].includes(link.protocol)) continue;
        link.hash = "";
        link.search = "";
        if (/\.(?:pdf|png|jpe?g|gif|svg|webp|zip|mp4|mp3|css|js|xml|ico)(?:$|\?)/i.test(link.pathname)) continue;
        if (!visited.has(link.toString())) queue.push(link);
      } catch {
        // Ignore malformed or non-HTTP links from untrusted page markup.
      }
    }
  }

  if (!pages.length) throw new Error("No readable pages were found on this website.");
  const combined = pages.map((page) =>
    "<h1>Source page: " + page.url.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</h1>\n" + page.body.toString("utf8")
  ).join("\n<hr>\n");
  return {
    finalUrl: startUrl.toString(),
    contentType: "text/html",
    body: Buffer.from(combined, "utf8"),
    pageCount: pages.length,
    sourceUrls: pages.map((page) => page.url),
  };
}
