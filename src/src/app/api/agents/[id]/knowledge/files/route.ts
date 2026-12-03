import { tenant } from "@/lib/tenant";
import { assertKnowledgeStorageLimit, PlanLimitError } from "@/lib/usage";
import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { isSameOriginRequest } from "@/lib/request-security";

export const runtime = "nodejs";
export const maxDuration = 60;

const headers = { "Cache-Control": "private, no-store" };

function storage() {
  const bucket = process.env.AIW_KNOWLEDGE_BUCKET?.trim();
  const region = process.env.AWS_REGION?.trim();
  const endpoint = process.env.AWS_ENDPOINT_URL_S3?.trim();
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();
  if (!bucket || !region || !endpoint || !accessKeyId || !secretAccessKey) return null;
  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  return { bucket, client };
}

function split(text: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  const chunks: string[] = [];
  for (let index = 0; index < clean.length; index += 1800) {
    const chunk = clean.slice(index, index + 1800).trim();
    if (chunk) chunks.push(chunk);
  }
  return chunks.slice(0, 500);
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await tenant(async (client, workspaceId) => {
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id],
    );
    if (!agent.rows[0]) return null;
    return (await client.query(
      "select id,title,source_type,status,metadata,created_at,updated_at from public.agent_knowledge where workspace_id=$1 and agent_id=$2 order by created_at desc",
      [workspaceId, id],
    )).rows;
  });
  return result === null
    ? Response.json({ error: "Agent not found or unauthorized" }, { status: 404, headers })
    : Response.json({ files: result }, { headers });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400, headers });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data;")) return Response.json({ error: "Expected multipart form data." }, { status: 415, headers });
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > 11 * 1024 * 1024) return Response.json({ error: "Upload must be smaller than 10 MB." }, { status: 413, headers });
  const store = storage();
  if (!store) return Response.json({ error: "Private knowledge storage is not configured on the platform." }, { status: 503, headers });

  let form: FormData;
  try { form = await request.formData(); }
  catch { return Response.json({ error: "Expected multipart form data." }, { status: 400, headers }); }
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Choose a PDF file." }, { status: 400, headers });
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    return Response.json({ error: "Only PDF files are supported." }, { status: 415, headers });
  }
  if (file.size < 1 || file.size > 10 * 1024 * 1024) {
    return Response.json({ error: "PDF must be smaller than 10 MB." }, { status: 413, headers });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    return Response.json({ error: "This file is not a valid PDF document." }, { status: 415, headers });
  }

  let extracted = "";
  try {
    const module: any = await import("pdf-parse");
    const parse = module.default || module;
    const parsed = await parse(bytes);
    extracted = String(parsed.text || "");
  } catch {
    return Response.json({ error: "Could not read this PDF. Try another file." }, { status: 422, headers });
  }
  const chunks = split(extracted);
  if (!chunks.length) return Response.json({ error: "No readable text was found in this PDF." }, { status: 422, headers });
  const sizeBytes = file.size + Buffer.byteLength(extracted, "utf8");

  try {
    const result = await tenant(async (client, workspaceId) => {
      const agent = await client.query(
        "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
        [workspaceId, id],
      );
      if (!agent.rows[0]) return { missing: true as const };

      await assertKnowledgeStorageLimit(client, workspaceId, sizeBytes);
      const key = "workspaces/" + workspaceId + "/agents/" + id + "/" + randomUUID() + ".pdf";
      await store.client.send(new PutObjectCommand({
        Bucket: store.bucket,
        Key: key,
        Body: bytes,
        ContentType: "application/pdf",
        Metadata: { workspace: workspaceId.slice(0, 36) },
      }));

      try {
        const saved = await client.query(
          `insert into public.agent_knowledge
            (workspace_id,agent_id,source_type,title,storage_key,status,metadata)
           values ($1,$2,'pdf',$3,$4,'processing',$5::jsonb)
           returning id`,
          [workspaceId, id, file.name.slice(0, 180), key, JSON.stringify({
            size_bytes: sizeBytes,
            original_file_size: file.size,
            chunk_count: chunks.length,
          })],
        );
        const knowledgeId = saved.rows[0].id;
        for (let index = 0; index < chunks.length; index += 1) {
          await client.query(
            "insert into public.agent_knowledge_chunks(workspace_id,knowledge_id,chunk_index,content,token_count) values($1,$2,$3,$4,$5)",
            [workspaceId, knowledgeId, index, chunks[index], Math.ceil(chunks[index].length / 4)],
          );
        }
        await client.query(
          "update public.agent_knowledge set status='ready',updated_at=now() where workspace_id=$1 and id=$2",
          [workspaceId, knowledgeId],
        );
        return { file: { id: knowledgeId, title: file.name, status: "ready", chunk_count: chunks.length } };
      } catch (error) {
        await store.client.send(new DeleteObjectCommand({ Bucket: store.bucket, Key: key })).catch(() => undefined);
        throw error;
      }
    });

    if (result === null) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
    if (result.missing) return Response.json({ error: "Agent not found." }, { status: 404, headers });
    return Response.json(result, { status: 201, headers });
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402, headers });
    }
    return Response.json({ error: "Could not store or index this PDF. Check private storage configuration and try again." }, { status: 503, headers });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400, headers });
  if (!isSameOriginRequest(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  const knowledgeId = new URL(request.url).searchParams.get("knowledge_id");
  const store = storage();
  if (!knowledgeId) return Response.json({ error: "knowledge_id is required." }, { status: 400, headers });
  if (!store) return Response.json({ error: "Private knowledge storage is not configured on the platform." }, { status: 503, headers });

  try {
    const result = await tenant(async (client, workspaceId) => {
      const row = await client.query(
        "select id,storage_key from public.agent_knowledge where workspace_id=$1 and agent_id=$2 and id=$3",
        [workspaceId, id, knowledgeId],
      );
      if (!row.rows[0]) return false;
      if (row.rows[0].storage_key) {
        await store.client.send(new DeleteObjectCommand({ Bucket: store.bucket, Key: row.rows[0].storage_key }));
      }
      await client.query(
        "delete from public.agent_knowledge where workspace_id=$1 and agent_id=$2 and id=$3",
        [workspaceId, id, knowledgeId],
      );
      return true;
    });
    return result === null
      ? Response.json({ error: "Unauthorized" }, { status: 401, headers })
      : !result
        ? Response.json({ error: "File not found." }, { status: 404, headers })
        : Response.json({ deleted: true }, { headers });
  } catch {
    return Response.json({ error: "Could not delete the knowledge file. Please retry." }, { status: 503, headers });
  }
}
