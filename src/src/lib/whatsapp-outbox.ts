import { pool } from "@/lib/db";
import { sendText } from "@/lib/whatsapp-send";

type ClaimedMessage = {
  outbox_id: string;
  workspace_id: string;
  owner_user_id: string;
  conversation_id: string;
  message_id: string;
  message_content: string;
  attempt_count: number;
};

type DispatchSummary = {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  unknown: number;
};

async function recordFailure(
  client: any,
  item: ClaimedMessage,
  status: "failed" | "unknown",
  code: string,
) {
  await client.query("begin");
  try {
    await client.query(
      `update public.messages
          set status='failed',
              metadata=metadata || jsonb_build_object('delivery_state',$3,'delivery_error_code',$4)
        where workspace_id=$1 and id=$2 and status='queued'`,
      [item.workspace_id, item.message_id, status, code],
    );
    await client.query(
      `update public.whatsapp_outbox
          set status=$3,processing_started_at=null,last_error_code=$4,updated_at=now()
        where workspace_id=$1 and id=$2 and status='processing'`,
      [item.workspace_id, item.outbox_id, status, code],
    );
    if (status === "failed" || status === "unknown") {
      await client.query(
        "update public.conversations set status='handed_off',updated_at=now() where workspace_id=$1 and id=$2 and status in ('open','pending')",
        [item.workspace_id, item.conversation_id],
      );
      await client.query(
        `insert into public.handoffs(workspace_id,conversation_id,reason,status)
         select $1,$2,$3,'open'
         where not exists (
           select 1 from public.handoffs
            where workspace_id=$1 and conversation_id=$2 and status in ('open','accepted')
         )`,
        [item.workspace_id, item.conversation_id, status === "unknown" ? "Channel delivery outcome is uncertain; verify provider status before replying" : "Outbound channel delivery failed; human response required"],
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function recordRetry(client: any, item: ClaimedMessage, code: string): Promise<"queued" | "dead_letter"> {
  const updated = await client.query(
    `update public.whatsapp_outbox
        set status=case when attempt_count>=5 then 'dead_letter' else 'queued' end,
            processing_started_at=null,
            next_attempt_at=now()+make_interval(mins => least(30,power(2,attempt_count)::int)),
            last_error_code=$3,
            updated_at=now()
      where workspace_id=$1 and id=$2 and status='processing'
      returning status`,
    [item.workspace_id, item.outbox_id, code],
  );
  return updated.rows[0]?.status === "dead_letter" ? "dead_letter" : "queued";
}

async function recordSuccess(client: any, item: ClaimedMessage, providerMessageId: string) {
  await client.query("begin");
  try {
    await client.query(
      `update public.messages
          set status='sent',external_message_id=$3,
              metadata=metadata || jsonb_build_object('delivery_state','sent','sent_at',now())
        where workspace_id=$1 and id=$2 and status='queued'`,
      [item.workspace_id, item.message_id, providerMessageId],
    );
    await client.query(
      `update public.whatsapp_outbox
          set status='sent',provider_message_id=$3,processing_started_at=null,
              last_error_code=null,updated_at=now()
        where workspace_id=$1 and id=$2 and status='processing'`,
      [item.workspace_id, item.outbox_id, providerMessageId],
    );
    await client.query(
      "update public.conversations set last_message_at=now(),updated_at=now() where workspace_id=$1 and id=$2",
      [item.workspace_id, item.conversation_id],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * Claims queued messages atomically, then performs provider I/O outside the
 * inbound-message transaction. Ambiguous outcomes are marked unknown and are
 * deliberately not retried to avoid duplicate customer messages.
 */
export async function dispatchWhatsAppOutbox(limit = 20, messageId: string | null = null): Promise<DispatchSummary> {
  const claimed = await pool.query(
    "select * from public.claim_whatsapp_outbox($1,$2)",
    [limit, messageId],
  );
  const items = claimed.rows as ClaimedMessage[];
  const summary: DispatchSummary = { claimed: items.length, sent: 0, retried: 0, failed: 0, unknown: 0 };

  for (const item of items) {
    const client = await pool.connect();
    try {
      await client.query(
        "select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false)",
        [item.owner_user_id, item.workspace_id],
      );
      let delivery;
      try {
        // sendText shares this transaction with the quota lock and usage write.
        // Interactive Inbox sends already run inside tenant()'s transaction.
        await client.query("BEGIN");
        delivery = await sendText(client, item.workspace_id, item.conversation_id, item.message_content, item.message_id);
        await client.query("COMMIT");
      } catch {
        await client.query("ROLLBACK").catch(() => undefined);
        await recordFailure(client, item, "unknown", "provider_outcome_unknown");
        summary.unknown += 1;
        continue;
      }

      if (delivery?.ok) {
        try {
          await recordSuccess(client, item, delivery.id);
          summary.sent += 1;
        } catch {
          // Provider accepted the message but local confirmation failed: never send it again automatically.
          await recordFailure(client, item, "unknown", "provider_accepted_local_confirmation_failed").catch(() => undefined);
          summary.unknown += 1;
        }
        continue;
      }

      if (delivery?.ambiguous) {
        await recordFailure(client, item, "unknown", "provider_response_ambiguous");
        summary.unknown += 1;
        continue;
      }

      if (delivery?.retryable) {
        const retryStatus = await recordRetry(client, item, delivery.error_code ? String(delivery.error_code) : "provider_temporary_rejection");
        if (retryStatus === "dead_letter") {
          await recordFailure(client, item, "failed", "retry_limit_reached");
          summary.failed += 1;
        } else {
          summary.retried += 1;
        }
        continue;
      }

      await recordFailure(
        client,
        item,
        "failed",
        delivery?.plan_limit_reached ? "workspace_outbound_message_limit_reached" :
          delivery?.error_code ? String(delivery.error_code) : "provider_rejected_message",
      );
      summary.failed += 1;
    } finally {
      // Session-level tenant context must never leak into the next pooled connection borrower.
      await client.query(
        "select set_config('app.user_id','',false),set_config('app.workspace_id','',false)",
      ).catch(() => undefined);
      client.release();
    }
  }

  return summary;
}
