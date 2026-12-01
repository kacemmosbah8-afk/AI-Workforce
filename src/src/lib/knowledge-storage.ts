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
