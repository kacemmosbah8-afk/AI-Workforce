import { tenant } from "@/lib/tenant";

type TestRunOutcome = {
  runId: string;
  agentId: string;
  versionId: string;
  scenarioId: string;
  caseId?: string | null;
  language: "en" | "ar";
  customerMessage: string;
  employeeReply?: string | null;
  status: "passed" | "failed" | "blocked" | "unscored";
  evaluation: Record<string, unknown>;
  score?: number | null;
  passed?: boolean | null;
  metrics?: Record<string, unknown>;
  sources?: Array<{ title: string; chunk_index: number }>;
  errorCode?: string | null;
};

export async function createAgentTestRun(agentId: string, versionId: string, requestKey: string, suiteId?: string | null) {
  return tenant(async (client, workspaceId) => {
    const inserted = await client.query(
      "insert into agent_test_runs(workspace_id,agent_id,run_type,status,candidate_version_id,suite_id,request_key,created_by,started_at) values($1,$2,case when $4::uuid is null then 'single' else 'suite' end,'running',$3,$4,$5,nullif(current_setting('app.user_id',true),'')::uuid,now()) on conflict (workspace_id,agent_id,request_key) where request_key is not null do nothing returning id",
      [workspaceId, agentId, versionId, suiteId ?? null, requestKey]
    );
    if (inserted.rows[0]?.id) return { id: inserted.rows[0].id as string, reused: false };
    const existing = await client.query(
      "select id,status from agent_test_runs where workspace_id=$1 and agent_id=$2 and request_key=$3",
      [workspaceId, agentId, requestKey]
    );
    if (!existing.rows[0]) throw new Error("Could not create a durable employee test run.");
    return { id: existing.rows[0].id as string, reused: true, status: existing.rows[0].status as string };
  });
}

export async function finishAgentTestRun(input: TestRunOutcome) {
  return tenant(async (client, workspaceId) => {
    await client.query(
      "insert into agent_test_results(workspace_id,run_id,agent_id,case_id,scenario_id,version_id,status,language,customer_message,employee_reply,evaluation,score,passed,error_code,metrics,retrieved_sources) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15::jsonb,$16::jsonb)",
      [workspaceId, input.runId, input.agentId, input.caseId ?? null, input.scenarioId, input.versionId, input.status, input.language,
        input.customerMessage, input.employeeReply ?? null, JSON.stringify(input.evaluation), input.score ?? null,
        input.passed ?? null, input.errorCode ?? null, JSON.stringify(input.metrics ?? {}), JSON.stringify(input.sources ?? [])]
    );
    const passed = input.status === "passed" ? 1 : 0;
    const failed = input.status === "failed" ? 1 : 0;
    const blocked = input.status === "blocked" ? 1 : 0;
    const finalStatus = input.status === "passed" ? "passed" : input.status === "failed" ? "failed" : input.status === "blocked" ? "blocked" : "partial";
    await client.query(
      "update agent_test_runs set status=$3,total_count=1,passed_count=$4,failed_count=$5,blocked_count=$6,average_score=$7,summary=$8::jsonb,metrics=$9::jsonb,finished_at=now() where workspace_id=$1 and id=$2",
      [workspaceId, input.runId, finalStatus, passed, failed, blocked, input.score ?? null,
        JSON.stringify({ scenario_id: input.scenarioId, error_code: input.errorCode ?? null }),
        JSON.stringify(input.metrics ?? {})]
    );
  });
}

export async function blockAgentTestRun(input: {
  runId: string; agentId: string; versionId: string; scenarioId: string; caseId?: string | null;
  language: "en" | "ar"; customerMessage: string; code: string; message: string;
}) {
  return finishAgentTestRun({
    ...input, status: "blocked", evaluation: { summary: input.message }, errorCode: input.code,
  });
}
