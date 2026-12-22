import type { PoolClient } from "pg";
import { createOrder } from "./order-create.ts";
import type { AgentToolAdapter } from "./agent-tool-adapters";
import type { SandboxToolKey } from "./agent-tool-sandbox";

type ToolInput = Record<string, unknown>;

function requiredText(input: ToolInput, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Missing required ${key}.`);
  return value.trim();
}

export function createDatabaseAgentToolAdapters(
  client: PoolClient,
  workspaceId: string,
  agentId: string,
  actorId: string,
): Partial<Record<SandboxToolKey, AgentToolAdapter>> {
  const crm: AgentToolAdapter = {
    key: "crm.contact.update",
    async execute(input) {
      const contactId = requiredText(input, "contact_id");
      const result = await client.query(
        `update public.contacts
            set name=coalesce($3,name),
                email=coalesce($4,email),
                phone=coalesce($5,phone),
                updated_at=now()
          where workspace_id=$1 and id=$2
          returning id,name,email,phone`,
        [workspaceId, contactId, input.name ?? null, input.email ?? null, input.phone ?? null],
      );
      if (!result.rows[0]) throw new Error("Contact not found in this workspace.");
      return { status: "succeeded", data: result.rows[0] };
    },
  };

  const deal: AgentToolAdapter = {
    key: "crm.deal.create",
    async execute(input) {
      const contactId = requiredText(input, "contact_id");
      const title = requiredText(input, "title");
      const contact = await client.query(
        "select id from public.contacts where workspace_id=$1 and id=$2 limit 1",
        [workspaceId,contactId],
      );
      if (!contact.rows[0]) throw new Error("Deal contact not found in this workspace.");
      const ownerId = typeof input.owner_user_id === "string" ? input.owner_user_id : null;
      if (ownerId) {
        const member = await client.query(
          "select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
          [workspaceId,ownerId],
        );
        if (!member.rows[0]) throw new Error("Deal owner is not an active member of this workspace.");
      }
      const inserted = await client.query(
        `insert into public.crm_deals
          (workspace_id,contact_id,title,amount,currency,stage,probability,expected_close_date,source,notes,owner_user_id,created_by)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         returning id,title,contact_id,amount,currency,stage,probability,expected_close_date,source,notes,owner_user_id,created_at`,
        [
          workspaceId,contactId,title,Number(input.amount ?? 0),String(input.currency || "USD"),
          String(input.stage || "lead"),Number(input.probability ?? 10),
          typeof input.expected_close_date === "string" ? input.expected_close_date : null,
          typeof input.source === "string" ? input.source : null,
          typeof input.notes === "string" ? input.notes : null,
          ownerId,actorId,
        ],
      );
      return { status: "succeeded", data: inserted.rows[0] };
    },
  };

  const order: AgentToolAdapter = {
    key: "orders.create",
    async execute(input) {
      const created = await createOrder(client, workspaceId, {
        contact_id: input.contact_id,
        items: input.items,
        shipping_minor: 0,
        notes: "Created by an AI Workforce employee",
      }, agentId);
      return { status: "succeeded", data: created };
    },
  };

  const appointment: AgentToolAdapter = {
    key: "appointments.book",
    async execute(input) {
      const customerName = requiredText(input, "customer_name");
      const serviceName = requiredText(input, "service_name");
      const startsAt = requiredText(input, "starts_at");
      const endsAt = requiredText(input, "ends_at");
      const timezone = requiredText(input, "timezone");
      let linkedContactId: string | null = null;
      let customerPhone: string | null = null;
      let customerEmail: string | null = null;
      if (typeof input.contact_id === "string") {
        const contact = await client.query(
          "select id,phone,email from public.contacts where workspace_id=$1 and id=$2 limit 1",
          [workspaceId, input.contact_id],
        );
        if (!contact.rows[0]) throw new Error("Appointment contact not found in this workspace.");
        linkedContactId = contact.rows[0].id;
        customerPhone = contact.rows[0].phone;
        customerEmail = contact.rows[0].email;
      }

      // Serialize bookings within a workspace so overlapping concurrent requests cannot both pass the check.
      await client.query("select pg_advisory_xact_lock(hashtext($1),hashtext('appointments'))", [workspaceId]);
      const conflict = await client.query(
        `select id from public.appointments
          where workspace_id=$1 and status not in ('cancelled','no_show')
            and starts_at < $3::timestamptz and ends_at > $2::timestamptz
          limit 1`,
        [workspaceId, startsAt, endsAt],
      );
      if (conflict.rows[0]) throw new Error("The requested time overlaps an existing appointment.");
      const inserted = await client.query(
        `insert into public.appointments
          (workspace_id,agent_id,contact_id,customer_name,customer_phone,customer_email,service_name,starts_at,ends_at,timezone,status,source)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending','ai_employee')
         returning id,contact_id,customer_name,service_name,starts_at,ends_at,timezone,status`,
        [workspaceId, agentId, linkedContactId, customerName, customerPhone, customerEmail, serviceName, startsAt, endsAt, timezone],
      );
      return { status: "succeeded", data: inserted.rows[0] };
    },
  };

  const task: AgentToolAdapter = {
    key: "tasks.create",
    async execute(input) {
      const title = requiredText(input, "title");
      const assigneeId = typeof input.assignee_id === "string" ? input.assignee_id : null;
      if (assigneeId) {
        const member = await client.query(
          "select 1 from public.workspace_members where workspace_id=$1 and user_id=$2 and status='active' limit 1",
          [workspaceId, assigneeId],
        );
        if (!member.rows[0]) throw new Error("Task assignee is not an active member of this workspace.");
      }
      const metadata = assigneeId ? { assigned_user_id: assigneeId } : {};
      const inserted = await client.query(
        `insert into public.business_tasks
          (workspace_id,agent_id,title,description,due_at,source,created_by,metadata)
         values ($1,$2,$3,$4,$5,'ai_employee',$6,$7::jsonb)
         returning id,title,description,status,priority,due_at,created_at,metadata`,
        [workspaceId, agentId, title, input.description ?? null, input.due_at ?? null, actorId, JSON.stringify(metadata)],
      );
      return { status: "succeeded", data: inserted.rows[0] };
    },
  };

  const handoff: AgentToolAdapter = {
    key: "conversations.handoff",
    async execute(input) {
      const conversationId = requiredText(input, "conversation_id");
      const reason = requiredText(input, "reason");
      const conversation = await client.query(
        "select id,status from public.conversations where workspace_id=$1 and id=$2 for update",
        [workspaceId, conversationId],
      );
      if (!conversation.rows[0]) throw new Error("Conversation not found in this workspace.");
      if (["closed", "archived"].includes(conversation.rows[0].status)) throw new Error("This conversation is already closed.");
      const existing = await client.query(
        "select id from public.handoffs where workspace_id=$1 and conversation_id=$2 and status in ('open','accepted') limit 1",
        [workspaceId, conversationId],
      );
      if (existing.rows[0]) throw new Error("This conversation already has an active human handoff.");
      const inserted = await client.query(
        "insert into public.handoffs(workspace_id,conversation_id,reason,status,assigned_user_id) values($1,$2,$3,'open',$4) returning id,conversation_id,reason,status,assigned_user_id,created_at",
        [workspaceId, conversationId, reason, actorId],
      );
      await client.query(
        "update public.conversations set status='handed_off',assigned_user_id=$3,updated_at=now() where workspace_id=$1 and id=$2",
        [workspaceId, conversationId, actorId],
      );
      return { status: "succeeded", data: inserted.rows[0] };
    },
  };

  return {
    "crm.contact.update": crm,
    "crm.deal.create": deal,
    "orders.create": order,
    "appointments.book": appointment,
    "tasks.create": task,
    "conversations.handoff": handoff,
  };
}
