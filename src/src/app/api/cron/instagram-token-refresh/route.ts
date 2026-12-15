import { getPlatformDatabasePool } from "@/lib/platform-db";
import { seal, unseal } from "@/lib/crypto";
import { refreshInstagramLongLivedToken } from "@/lib/instagram-token-refresh";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

type RefreshCandidate = {
  workspace_id: string;
  channel_account_id: string;
  external_account_id: string;
  credential_metadata: Record<string, unknown> | null;
  encrypted_access_token: string;
  iv: string;
  auth_tag: string;
  refresh_lease_id: string;
};

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const pool = getPlatformDatabasePool();
  if (!pool) {
    return Response.json({ error: "Platform refresh database is not configured." }, { status: 503, headers });
  }

  const client = await pool.connect();
  let candidates: RefreshCandidate[] = [];
  let expiredDisabled = 0;
  try {
    await client.query("BEGIN");
    const expired = await client.query(
      `UPDATE public.channel_accounts ca
          SET status='pending',connected_at=NULL,
              credential_metadata=COALESCE(ca.credential_metadata,'{}'::jsonb) || '{"token_refresh_status":"expired_reconnect_required"}'::jsonb,
              updated_at=now()
         WHERE ca.channel='instagram' AND ca.status='connected'
           AND EXISTS (SELECT 1 FROM public.channel_credentials cc
                        WHERE cc.workspace_id=ca.workspace_id AND cc.channel_account_id=ca.id
                          AND cc.expires_at <= now())
         RETURNING ca.workspace_id,ca.id`,
    );
    expiredDisabled = expired.rowCount || 0;
    await client.query(
      `UPDATE public.agent_channels ac SET is_enabled=false
        WHERE ac.is_enabled=true
          AND EXISTS (SELECT 1 FROM public.channel_credentials cc
                       JOIN public.channel_accounts ca
                         ON ca.workspace_id=cc.workspace_id AND ca.id=cc.channel_account_id
                       WHERE cc.workspace_id=ac.workspace_id
                         AND cc.channel_account_id=ac.channel_account_id
                         AND ca.channel='instagram'
                         AND cc.expires_at <= now())`,
    );
    const claimed = await client.query(
      `WITH due AS (
         SELECT cc.workspace_id,cc.channel_account_id
           FROM public.channel_credentials cc
           JOIN public.channel_accounts ca
             ON ca.workspace_id=cc.workspace_id AND ca.id=cc.channel_account_id
          WHERE ca.channel='instagram'
            AND ca.status IN ('pending','connected')
            AND cc.expires_at > now()
            AND cc.expires_at <= now() + interval '14 days'
            AND cc.token_issued_at <= now() - interval '24 hours'
            AND (cc.refresh_lease_expires_at IS NULL OR cc.refresh_lease_expires_at < now())
          ORDER BY cc.expires_at ASC
          LIMIT 5
          FOR UPDATE OF cc SKIP LOCKED
       )
       UPDATE public.channel_credentials cc
          SET refresh_lease_id=gen_random_uuid(),
              refresh_lease_expires_at=now()+interval '5 minutes',
              refresh_attempted_at=now(),
              updated_at=now()
         FROM due
        WHERE cc.workspace_id=due.workspace_id
          AND cc.channel_account_id=due.channel_account_id
       RETURNING cc.workspace_id,cc.channel_account_id,cc.encrypted_access_token,cc.iv,cc.auth_tag,
                 cc.refresh_lease_id,
                 (SELECT ca.external_account_id FROM public.channel_accounts ca
                   WHERE ca.workspace_id=cc.workspace_id AND ca.id=cc.channel_account_id) AS external_account_id,
                 (SELECT ca.credential_metadata FROM public.channel_accounts ca
                   WHERE ca.workspace_id=cc.workspace_id AND ca.id=cc.channel_account_id) AS credential_metadata`,
    );
    candidates = claimed.rows as RefreshCandidate[];
    await client.query("COMMIT");
  } catch {
    await client.query("ROLLBACK").catch(() => undefined);
    return Response.json({ error: "Could not claim Instagram refresh work." }, { status: 500, headers });
  } finally {
    client.release();
  }

  let refreshed = 0;
  let deferred = 0;
  let reconnectRequired = 0;

  await Promise.all(candidates.map(async (candidate) => {
    const leaseId = candidate.refresh_lease_id;
    try {
      const currentToken = unseal(candidate.encrypted_access_token, candidate.iv, candidate.auth_tag);
      const result = await refreshInstagramLongLivedToken(currentToken, candidate.external_account_id);
      const encrypted = seal(result.accessToken);
      const expiresAt = new Date(Date.now() + result.expiresIn * 1000);
      const update = await pool.query(
        `UPDATE public.channel_credentials
            SET encrypted_access_token=$4,iv=$5,auth_tag=$6,
                expires_at=$7,token_issued_at=now(),
                refresh_lease_id=NULL,refresh_lease_expires_at=NULL,
                refresh_error=NULL,updated_at=now()
          WHERE workspace_id=$1 AND channel_account_id=$2 AND refresh_lease_id=$3
          RETURNING channel_account_id`,
        [candidate.workspace_id,candidate.channel_account_id,leaseId,
         encrypted.encrypted_access_token,encrypted.iv,encrypted.auth_tag,expiresAt],
      );
      if (update.rowCount) {
        const metadata = {
          ...(candidate.credential_metadata || {}),
          instagram_username: result.username,
          token_expires_at: expiresAt.toISOString(),
          last_token_refresh_at: new Date().toISOString(),
          token_refresh_status: "healthy",
        };
        await pool.query(
          `UPDATE public.channel_accounts
              SET credential_metadata=$3::jsonb,updated_at=now()
            WHERE workspace_id=$1 AND id=$2 AND channel='instagram'`,
          [candidate.workspace_id,candidate.channel_account_id,JSON.stringify(metadata)],
        );
        refreshed += 1;
      } else {
        deferred += 1;
      }
    } catch {
      // Never log provider responses, tokens, or cryptographic material.
      const result = await pool.query(
        `UPDATE public.channel_credentials
            SET refresh_lease_id=NULL,refresh_lease_expires_at=NULL,
                refresh_error='refresh_failed',updated_at=now()
          WHERE workspace_id=$1 AND channel_account_id=$2 AND refresh_lease_id=$3
          RETURNING expires_at`,
        [candidate.workspace_id,candidate.channel_account_id,leaseId],
      );
      const expiry = result.rows[0]?.expires_at ? new Date(result.rows[0].expires_at) : null;
      if (expiry && expiry.getTime() <= Date.now() + 48 * 60 * 60 * 1000) {
        const metadata = {
          ...(candidate.credential_metadata || {}),
          token_refresh_status: "reconnect_required",
          token_refresh_error: "refresh_failed",
        };
        await pool.query(
          `UPDATE public.channel_accounts
              SET status='pending',connected_at=NULL,
                  credential_metadata=$3::jsonb,updated_at=now()
            WHERE workspace_id=$1 AND id=$2 AND channel='instagram'`,
          [candidate.workspace_id,candidate.channel_account_id,JSON.stringify(metadata)],
        );
        await pool.query(
          `UPDATE public.agent_channels ac SET is_enabled=false
            WHERE ac.workspace_id=$1 AND ac.channel_account_id=$2
              AND EXISTS (
                SELECT 1 FROM public.channel_accounts ca
                 WHERE ca.workspace_id=ac.workspace_id
                   AND ca.id=ac.channel_account_id
                   AND ca.channel='instagram'
              )`,
          [candidate.workspace_id,candidate.channel_account_id],
        );
        reconnectRequired += 1;
      } else {
        deferred += 1;
      }
    }
  }));

  return Response.json({
    ok: true,
    claimed: candidates.length,
    refreshed,
    deferred,
    reconnectRequired: reconnectRequired + expiredDisabled,
  }, { headers });
}
