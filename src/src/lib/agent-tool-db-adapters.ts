import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { recordUsage } from "./usage.ts";
import type { AgentToolAdapter } from "./agent-tool-adapters";
import type { SandboxToolKey } from "./agent-tool-sandbox";

type ToolInput = Record<string, unknown>;

function requiredText(input: ToolInput, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Missing required ${key}.`);
  return value.trim();
}

function asMinorUnits(value: unknown, label: string): bigint {
  try {
    const amount = BigInt(String(value));
    if (amount < 0n || amount > 9223372036854775807n) throw new Error();
    return amount;
  } catch {
    throw new Error(`Invalid ${label} amount.`);
  }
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

  const order: AgentToolAdapter = {
    key: "orders.create",
    async execute(input) {
      const contactId = requiredText(input, "contact_id");
      const items = input.items as Array<{ product_id: string; quantity: number }>;
      const contact = await client.query(
        "select id,name,phone from public.contacts where workspace_id=$1 and id=$2 limit 1",
        [workspaceId, contactId],
      );
      if (!contact.rows[0]) throw new Error("Customer contact not found in this workspace.");

      const productIds = items.map((item) => item.product_id);
      const products = await client.query(
        "select id,name,sku,price_minor,currency from public.products where workspace_id=$1 and id=any($2::uuid[]) and is_active=true",
        [workspaceId, productIds],
      );
      if (products.rows.length !== items.length) throw new Error("One or more products are unavailable in this workspace.");
      const byId = new Map(products.rows.map((product: any) => [product.id, product]));
      const currencies = new Set(products.rows.map((product: any) => product.currency));
      if (currencies.size !== 1) throw new Error("Products with different currencies cannot be combined into one order.");

      let subtotal = 0n;
      const lineItems = items.map((item) => {
        const product = byId.get(item.product_id) as any;
        if (!product) throw new Error("A requested product is unavailable.");
        const unitPrice = asMinorUnits(product.price_minor, "product");
        const lineTotal = unitPrice * BigInt(item.quantity);
        subtotal += lineTotal;
        return { product, quantity: item.quantity, unitPrice, lineTotal };
      });
      const shipping = asMinorUnits(input.shipping_minor ?? 0, "shipping");
      const total = subtotal + shipping;
      if (total > 9223372036854775807n) throw new Error("Order total exceeds the supported currency range.");

      const orderNumber = `AIW-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
      const inserted = await client.query(
        `insert into public.orders
          (workspace_id,contact_id,order_number,currency,subtotal_minor,shipping_minor,total_minor,customer_name,customer_phone,notes)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         returning id,order_number,status,currency,subtotal_minor,shipping_minor,total_minor,created_at`,
        [workspaceId, contactId, orderNumber, lineItems[0].product.currency, subtotal.toString(), shipping.toString(), total.toString(), contact.rows[0].name, contact.rows[0].phone, "Created by an AI Workforce employee"],
      );
      const orderRow = inserted.rows[0];
      for (const line of lineItems) {
        await client.query(
          `insert into public.order_items
            (workspace_id,order_id,product_id,product_name,sku,quantity,unit_price_minor,line_total_minor)
           values ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [workspaceId, orderRow.id, line.product.id, line.product.name, line.product.sku, line.quantity, line.unitPrice.toString(), line.lineTotal.toString()],
        );
      }
      await recordUsage(client, workspaceId, agentId, "orders_created", 1, "ai_employee_tool");
      return { status: "succeeded", data: { ...orderRow, items: lineItems.map((line) => ({ product_id: line.product.id, name: line.product.name, quantity: line.quantity, unit_price_minor: line.unitPrice.toString(), line_total_minor: line.lineTotal.toString() })) } };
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
        "insert into public.handoffs(workspace_id,conversation_id,reason,status) values($1,$2,$3,'open') returning id,conversation_id,reason,status,created_at",
        [workspaceId, conversationId, reason],
      );
      await client.query(
        "update public.conversations set status='handed_off',updated_at=now() where workspace_id=$1 and id=$2",
        [workspaceId, conversationId],
      );
      return { status: "succeeded", data: inserted.rows[0] };
    },
  };

  return {
    "crm.contact.update": crm,
    "orders.create": order,
    "appointments.book": appointment,
    "tasks.create": task,
    "conversations.handoff": handoff,
  };
}
