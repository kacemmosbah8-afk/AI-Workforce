import { tenant } from "@/lib/tenant";
import { assertKnowledgeStorageLimit, PlanLimitError } from "@/lib/usage";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

function split(text: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  const chunks: string[] = [];
  for (let index = 0; index < clean.length; index += 1800) {
    const part = clean.slice(index, index + 1800).trim();
    if (part) chunks.push(part);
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
      `select k.id,k.source_type,k.title,k.source_url,k.status,k.metadata,k.created_at,k.updated_at,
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

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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

  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  const sourceType = typeof body?.source_type === "string" ? body.source_type : "text";
  const sourceUrl = typeof body?.source_url === "string" ? body.source_url.trim() : "";
  if (!title || title.length > 180 || content.length < 10 || content.length > 500000) {
    return Response.json({ error: "Provide a title and knowledge text between 10 and 500,000 characters." }, { status: 400, headers });
  }
  if (!["text", "faq", "website", "product_catalog"].includes(sourceType)) {
    return Response.json({ error: "Unsupported knowledge source type." }, { status: 400, headers });
  }
  if (sourceType === "website" && sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
    return Response.json({ error: "Website URL must use HTTP or HTTPS." }, { status: 400, headers });
  }

  const chunks = split(content);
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
