export type RoutableAgent = { id: string; name?: string | null; role?: string | null; goal?: string | null };

const INTENTS: Record<string, string[]> = {
  sales: ["buy","purchase","price","pricing","product","order","catalog","shop","sell","شراء","اشتري","سعر","أسعار","ثمن","منتج","طلب","اطلب","كتالوج","بيع"],
  support: ["help","support","problem","issue","broken","return","refund","complaint","cancel","مساعدة","دعم","مشكلة","عطل","إرجاع","استرجاع","شكوى","الغاء","إلغاء"],
  appointments: ["appointment","booking","book","schedule","availability","meeting","reservation","موعد","حجز","احجز","جدول","توقيت","متاح","مقابلة"],
  billing: ["invoice","payment","billing","subscription","charge","receipt","pay","فاتورة","دفع","اشتراك","فوترة","تسديد","وصل"],
  operations: ["delivery","shipping","shipment","tracking","warehouse","stock","inventory","توصيل","شحن","طرود","تتبع","مخزون","مستودع"],
};

const ROLE_TERMS: Record<string, string[]> = {
  sales: ["sales","seller","commerce","shop","retail","مبيعات","بيع","تجارة","تسويق"],
  support: ["support","service","helpdesk","care","success","خدمة","دعم","مساعدة","عملاء"],
  appointments: ["appointment","booking","scheduler","calendar","موعد","حجز","جدولة"],
  billing: ["billing","finance","accounting","payment","finance","مالية","محاسبة","فوترة","دفع"],
  operations: ["operations","logistics","delivery","fulfillment","warehouse","عمليات","لوجستيك","توصيل","مخزون"],
};

function normalize(value: string): string {
  return value.toLocaleLowerCase().normalize("NFKC").replace(/[\u064B-\u065F\u0670]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي");
}

function countMatches(text: string, terms: string[]): number {
  const normalized = normalize(text);
  const words = new Set(normalized.match(/[\p{L}\p{N}]+/gu) || []);
  return terms.reduce((score, term) => {
    const normalizedTerm = normalize(term);
    // Match complete words for single-token terms; preserve exact phrase matching
    // for multi-word specialist roles without accidental substring hits.
    const matched = normalizedTerm.includes(" ")
      ? normalized.includes(normalizedTerm)
      : words.has(normalizedTerm);
    return score + (matched ? 1 : 0);
  }, 0);
}

export function classifyAgentIntent(message: string): string | null {
  const normalized = normalize(message);
  if (countMatches(normalized, ["refund", "return", "complaint", "cancel", "problem", "issue", "استرجاع", "إرجاع", "شكوى", "مشكلة", "عطل", "إلغاء"]) > 0) return "support";
  const ranked = Object.entries(INTENTS).map(([intent, terms]) => ({ intent, score: countMatches(message, terms) }))
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.score > 0 && ranked[0].score > (ranked[1]?.score || 0) ? ranked[0].intent : null;
}

export function routeToSpecialist(message: string, agents: RoutableAgent[], fallbackAgentId: string): string {
  const intent = classifyAgentIntent(message);
  if (!intent) return fallbackAgentId;
  const terms = ROLE_TERMS[intent];
  const ranked = agents.map((agent) => {
    const roleScore = countMatches(agent.role || "", terms) * 4;
    const nameScore = countMatches(agent.name || "", terms) * 2;
    const goalScore = countMatches(agent.goal || "", terms);
    return { id: agent.id, score: roleScore + nameScore + goalScore };
  }).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const fallback = ranked.find((agent) => agent.id === fallbackAgentId);
  // Require an explicit role/name/goal signal and never switch on an ambiguous tie.
  if (!best || best.score < 2 || best.score <= (fallback?.score || 0) || ranked[1]?.score === best.score) return fallbackAgentId;
  return best.id;
}

type AgentRouterQueryResult = { rows: RoutableAgent[] };
type AgentRouterQueryClient = {
  query(sql: string, values: unknown[]): Promise<AgentRouterQueryResult>;
};

export async function resolveWorkspaceAgent(client: AgentRouterQueryClient, workspaceId: string, fallbackAgentId: string, message: string): Promise<string> {
  const result = await client.query(
    `select id,name,role,goal from public.agents
      where workspace_id=$1 and status='active' and deleted_at is null
      order by id asc limit 50`,
    [workspaceId],
  );
  return routeToSpecialist(message, result.rows, fallbackAgentId);
}
