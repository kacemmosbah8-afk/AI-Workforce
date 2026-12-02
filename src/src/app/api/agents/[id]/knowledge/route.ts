import { randomUUID } from "node:crypto";
import { tenant } from "@/lib/tenant";
import { assertKnowledgeStorageLimit, PlanLimitError } from "@/lib/usage";
import {
  deleteKnowledgeObject,
  extractKnowledgeText,
  fetchWebsiteKnowledge,
  makeKnowledgeObjectKey,
  splitKnowledgeText,
  uploadKnowledgeObject,
} from "@/lib/knowledge-storage";

export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ id: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).origin === new URL(request.url).origin; }
    catch { return false; }
  }
  return request.headers.get("sec-fetch-site") !== "cross-site";
}

export async function GET(_: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400, headers });
  const result = await tenant(async (client, workspaceId) => {
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id],
    );
    if (!agent.rows[0]) return null;
    return (await client.query(
      `select k.id,k.source_type,k.title,k.source_url,k.status,k.metadata,
              (k.storage_key is not null) as has_file,
              k.created_at,k.updated_at,
              (select count(*)::int from public.agent_knowledge_chunks ch
                where ch.workspace_id=k.workspace_id and ch.knowledge_id=k.id) as chunk_count
         from public.agent_knowledge k
        where k.workspace_id=$1 and k.agent_id=$2
        order by k.created_at desc`,
      [workspaceId, id],
    )).rows;
  });

  return result === null
    ? Response.json({ error: "Agent not found or unauthorized" }, { status: 404, headers })
    : Response.json({ knowledge: result }, { headers });
}

async function saveDocument(request: Request, agentId: string) {
  let form: FormData;
  try { form = await request.formData(); }
  catch { return Response.json({ error: "Invalid multipart upload." }, { status: 400, headers }); }

  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Choose a document to upload." }, { status: 400, headers });
  if (file.size < 1 || file.size > 10 * 1024 * 1024) {
    return Response.json({ error: "Documents must be between 1 byte and 10 MB." }, { status: 413, headers });
  }

  const title = String(form.get("title") || file.name).trim().slice(0, 180);
  if (!title) return Response.json({ error: "A document title is required." }, { status: 400, headers });

  const access = await tenant(async (client, workspaceId) => {
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, agentId],
    );
    return agent.rows.length > 0;
  });
  if (access === null) return Response.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!access) return Response.json({ error: "Agent not found." }, { status: 404, headers });

  const bytes = Buffer.from(await file.arrayBuffer());
  let extracted: string;
  try {
    extracted = await extractKnowledgeText(file.name, file.type, bytes);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not read this document." },
      { status: 415, headers },
    );
  }

  if (extracted.length < 10 || extracted.length > 500_000) {
    return Response.json({ error: "The document must contain between 10 and 500,000 readable characters." }, { status: 400, headers });
  }
  const chunks = splitKnowledgeText(extracted);
  if (!chunks.length) return Response.json({ error: "No readable text was found in this document." }, { status: 400, headers });

  try {
    const workspaceId = await tenant(async (client, workspaceId) => {
      const agent = await client.query(
        "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
        [workspaceId, agentId],
      );
      if (!agent.rows[0]) return null;
      await assertKnowledgeStorageLimit(client, workspaceId, bytes.byteLength);
      return workspaceId;
    });
    if (workspaceId === null) return Response.json({ error: "Agent not found or unauthorized." }, { status: 404, headers });

    const knowledgeId = randomUUID();
    const objectKey = makeKnowledgeObjectKey(workspaceId, agentId, file.name);
    try {
      await uploadKnowledgeObject(objectKey, bytes, file.type || "application/octet-stream");
    } catch {
      return Response.json({ error: "Private knowledge storage is not configured or unavailable." }, { status: 503, headers });
    }

    try {
      const saved = await tenant(async (client, currentWorkspaceId) => {
        if (currentWorkspaceId !== workspaceId) return null;
        const agent = await client.query(
          "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
          [workspaceId, agentId],
        );
        if (!agent.rows[0]) return null;
        await assertKnowledgeStorageLimit(client, workspaceId, bytes.byteLength);
        await client.query(
          `insert into public.agent_knowledge
            (id,workspace_id,agent_id,source_type,title,storage_key,status,metadata)
           values ($1,$2,$3,$4,$5,$6,'processing',$7::jsonb)`,
          [knowledgeId, workspaceId, agentId, file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf") ? "pdf" : "text",
            title, objectKey, JSON.stringify({
              file_name: file.name.slice(0, 180),
              mime_type: file.type || "application/octet-stream",
              size_bytes: bytes.byteLength,
              character_count: extracted.length,
              chunk_count: chunks.length,
            })],
        );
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
        return { id: knowledgeId, title, source_type: file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf") ? "pdf" : "text", status: "ready", chunk_count: chunks.length };
      });
      if (saved === null) {
        await deleteKnowledgeObject(objectKey).catch(() => undefined);
        return Response.json({ error: "Agent not found or unauthorized." }, { status: 404, headers });
      }
      return Response.json({ knowledge: saved }, { status: 201, headers });
    } catch (error) {
      await deleteKnowledgeObject(objectKey).catch(() => undefined);
      if (error instanceof PlanLimitError) {
        return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402, headers });
      }
      return Response.json({ error: "Could not save this document to the knowledge base." }, { status: 500, headers });
    }
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402, headers });
    }
    return Response.json({ error: "Could not prepare this document." }, { status: 500, headers });
  }
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (!uuid.test(id)) return Response.json({ error: "Invalid employee ID." }, { status: 400, headers });
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });
  if (request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > 10 * 1024 * 1024 + 64 * 1024) return Response.json({ error: "Upload request is too large." }, { status: 413, headers });
    return saveDocument(request, id);
  }

  let body: any;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 520000) {
      return Response.json({ error: "Knowledge source is too large." }, { status: 413, headers });
    }
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400, headers });
  }

  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => !["title", "content", "source_type", "source_url"].includes(key))) {
    return Response.json({ error: "Invalid knowledge source fields." }, { status: 400, headers });
  }
  const access = await tenant(async (client, workspaceId) => {
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id],
    );
    return agent.rows.length > 0;
  });
  if (access === null) return Response.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!access) return Response.json({ error: "Agent not found." }, { status: 404, headers });

  const sourceType = typeof body.source_type === "string" ? body.source_type : "text";
  let sourceUrl = typeof body.source_url === "string" ? body.source_url.trim() : "";
  let content = typeof body.content === "string" ? body.content.trim() : "";
  let websitePageCount = 0;
  let websiteSourceUrls: string[] = [];
  if (!["text", "faq", "website", "product_catalog"].includes(sourceType)) {
    return Response.json({ error: "Unsupported knowledge source type." }, { status: 400, headers });
  }
  if (sourceType === "website") {
    if (!sourceUrl || sourceUrl.length > 2048) return Response.json({ error: "Enter a public HTTPS website URL." }, { status: 400, headers });
    try {
      const website = await fetchWebsiteKnowledge(sourceUrl);
      const extension = website.contentType === "text/plain" ? ".txt" : ".html";
      content = (await extractKnowledgeText(new URL(website.finalUrl).hostname + extension, website.contentType, website.body)).trim();
      sourceUrl = website.finalUrl;
      websitePageCount = website.pageCount;
      websiteSourceUrls = website.sourceUrls;
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Could not import this website." }, { status: 422, headers });
    }
  }
  const titleInput = typeof body.title === "string" ? body.title.trim() : "";
  const title = titleInput || (sourceType === "website" ? new URL(sourceUrl).hostname : "");
  if (!title || title.length > 180 || content.length < 10 || content.length > 500000) {
    return Response.json({ error: "Provide a title and readable knowledge text between 10 and 500,000 characters." }, { status: 400, headers });
  }

  const chunks = splitKnowledgeText(content);
  if (!chunks.length) return Response.json({ error: "No readable text found." }, { status: 400, headers });
  const sizeBytes = Buffer.byteLength(content, "utf8");

  try {
    const result = await tenant(async (client, workspaceId) => {
      const agent = await client.query(
        "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
        [workspaceId, id],
      );
      if (!agent.rows[0]) return null;
      await assertKnowledgeStorageLimit(client, workspaceId, sizeBytes);
      const saved = await client.query(
        `insert into public.agent_knowledge
          (workspace_id,agent_id,source_type,title,source_url,status,metadata)
         values ($1,$2,$3,$4,$5,'processing',$6::jsonb)
         returning id`,
        [workspaceId, id, sourceType, title, sourceUrl || null, JSON.stringify({
          character_count: content.length,
          size_bytes: sizeBytes,
          chunk_count: chunks.length,
          ...(sourceType === "website" ? { website_page_count: websitePageCount, website_source_urls: websiteSourceUrls } : {}),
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
      return { id: knowledgeId, title, source_type: sourceType, status: "ready", chunk_count: chunks.length };
    });

    return result === null
      ? Response.json({ error: "Agent not found or unauthorized." }, { status: 404, headers })
      : Response.json({ knowledge: result }, { status: 201, headers });
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json({ error: error.message, code: error.code, limit: error.limit, used: error.used }, { status: 402, headers });
    }
    return Response.json({ error: "Could not save this knowledge source." }, { status: 500, headers });
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params;
  const knowledgeId = new URL(request.url).searchParams.get("knowledge_id") || "";
  if (!uuid.test(id) || !uuid.test(knowledgeId)) return Response.json({ error: "Invalid knowledge source ID." }, { status: 400, headers });
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers });

  const selected = await tenant(async (client, workspaceId) => {
    const agent = await client.query(
      "select id from public.agents where workspace_id=$1 and id=$2 and deleted_at is null",
      [workspaceId, id],
    );
    if (!agent.rows[0]) return { missing: true as const };
    const knowledge = await client.query(
      "select id,storage_key from public.agent_knowledge where workspace_id=$1 and agent_id=$2 and id=$3",
      [workspaceId, id, knowledgeId],
    );
    return knowledge.rows[0] ? { storageKey: knowledge.rows[0].storage_key as string | null } : { missing: true as const };
  });
  if (selected === null) return Response.json({ error: "Unauthorized." }, { status: 401, headers });
  if ("missing" in selected) return Response.json({ error: "Knowledge source not found." }, { status: 404, headers });

  if (selected.storageKey) {
    try { await deleteKnowledgeObject(selected.storageKey); }
    catch { return Response.json({ error: "Could not remove the stored document. Please retry." }, { status: 503, headers }); }
  }

  const deleted = await tenant(async (client, workspaceId) => {
    await client.query(
      "delete from public.agent_knowledge_chunks where workspace_id=$1 and knowledge_id=$2",
      [workspaceId, knowledgeId],
    );
    const row = await client.query(
      "delete from public.agent_knowledge where workspace_id=$1 and agent_id=$2 and id=$3 returning id",
      [workspaceId, id, knowledgeId],
    );
    return row.rows.length > 0;
  });
  return deleted === null
    ? Response.json({ error: "Unauthorized." }, { status: 401, headers })
    : Response.json({ deleted }, { headers });
}
