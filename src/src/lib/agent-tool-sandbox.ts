export type SandboxToolKey =
  | "crm.contact.update"
  | "orders.create"
  | "appointments.book"
  | "tasks.create"
  | "conversations.handoff";

type Field = { name: string; type: "string" | "uuid" | "integer" | "array"; required: boolean; description: string };
type Definition = { key: SandboxToolKey; label: string; description: string; fields: Field[] };

export const SANDBOX_TOOL_DEFINITIONS: Definition[] = [
  { key: "crm.contact.update", label: "Update CRM contact", description: "Preview a contact-field update without changing the CRM.", fields: [
    { name: "contact_id", type: "uuid", required: true, description: "Existing contact identifier" },
    { name: "name", type: "string", required: false, description: "New contact name" },
    { name: "email", type: "string", required: false, description: "New contact email" },
    { name: "phone", type: "string", required: false, description: "New contact phone" },
  ] },
  { key: "orders.create", label: "Create order", description: "Preview an order and totals; no order or order items are inserted.", fields: [
    { name: "contact_id", type: "uuid", required: true, description: "Customer contact identifier" },
    { name: "items", type: "array", required: true, description: "Items: [{ product_id, quantity }]" },
    { name: "shipping_minor", type: "integer", required: false, description: "Shipping fee in the currency's minor unit" },
  ] },
  { key: "appointments.book", label: "Book appointment", description: "Preview an appointment booking; no calendar or appointment record is changed.", fields: [
    { name: "customer_name", type: "string", required: true, description: "Customer name" },
    { name: "service_name", type: "string", required: true, description: "Requested service" },
    { name: "starts_at", type: "string", required: true, description: "ISO 8601 start timestamp with timezone" },
    { name: "ends_at", type: "string", required: true, description: "ISO 8601 end timestamp with timezone" },
    { name: "timezone", type: "string", required: true, description: "IANA timezone" },
  ] },
  { key: "tasks.create", label: "Create task", description: "Preview a task assignment; no task is created.", fields: [
    { name: "title", type: "string", required: true, description: "Task title" },
    { name: "description", type: "string", required: false, description: "Task details" },
    { name: "due_at", type: "string", required: false, description: "ISO 8601 due timestamp" },
    { name: "assignee_id", type: "uuid", required: false, description: "Workspace member identifier" },
  ] },
  { key: "conversations.handoff", label: "Human handoff", description: "Preview a handoff request; no conversation is reassigned or changed.", fields: [
    { name: "conversation_id", type: "uuid", required: true, description: "Conversation identifier" },
    { name: "reason", type: "string", required: true, description: "Why a human should take over" },
  ] },
];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value: unknown, field: string, max = 500): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new Error(`"${field}" must be a non-empty string of at most ${max} characters.`);
  return value.trim();
}

function parseIso(value: unknown, field: string): string {
  const raw = cleanString(value, field, 80);
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(raw) || !Number.isFinite(Date.parse(raw))) throw new Error(`"${field}" must be an ISO 8601 timestamp with an explicit timezone.`);
  return new Date(raw).toISOString();
}

export function validateSandboxInput(toolKey: string, raw: unknown): { key: SandboxToolKey; input: Record<string, unknown> } {
  const definition = SANDBOX_TOOL_DEFINITIONS.find((item) => item.key === toolKey);
  if (!definition) throw new Error("This tool is not supported by the safe sandbox.");
  if (!isRecord(raw)) throw new Error("Tool input must be a JSON object.");
  const allowed = new Set(definition.fields.map((field) => field.name));
  const unexpected = Object.keys(raw).filter((key) => !allowed.has(key));
  if (unexpected.length) throw new Error(`Unsupported field(s): ${unexpected.join(", ")}.`);
  for (const field of definition.fields) if (field.required && raw[field.name] === undefined) throw new Error(`"${field.name}" is required.`);

  const input: Record<string, unknown> = {};
  if (definition.key === "crm.contact.update") {
    if (!uuid.test(String(raw.contact_id || ""))) throw new Error('"contact_id" must be a valid UUID.');
    input.contact_id = raw.contact_id;
    for (const field of ["name", "phone", "email"] as const) {
      if (raw[field] !== undefined) input[field] = cleanString(raw[field], field, field === "name" ? 120 : 254);
    }
    if (input.email && !email.test(String(input.email))) throw new Error('"email" must be a valid email address.');
    if (Object.keys(input).length === 1) throw new Error("Provide at least one CRM field to update.");
  } else if (definition.key === "orders.create") {
    if (!uuid.test(String(raw.contact_id || ""))) throw new Error('"contact_id" must be a valid UUID.');
    if (!Array.isArray(raw.items) || raw.items.length < 1 || raw.items.length > 30) throw new Error('"items" must contain between 1 and 30 items.');
    const items = raw.items.map((item, index) => {
      if (!isRecord(item) || !uuid.test(String(item.product_id || ""))) throw new Error(`Item ${index + 1} has an invalid product_id.`);
      if (!Number.isInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 100) throw new Error(`Item ${index + 1} quantity must be an integer from 1 to 100.`);
      return { product_id: item.product_id, quantity: item.quantity };
    });
    const shipping = raw.shipping_minor === undefined ? 0 : raw.shipping_minor;
    if (!Number.isSafeInteger(shipping) || Number(shipping) < 0 || Number(shipping) > 100000000) throw new Error('"shipping_minor" must be a non-negative integer.');
    input.contact_id = raw.contact_id; input.items = items; input.shipping_minor = shipping;
  } else if (definition.key === "appointments.book") {
    input.customer_name = cleanString(raw.customer_name, "customer_name", 120);
    input.service_name = cleanString(raw.service_name, "service_name", 160);
    input.starts_at = parseIso(raw.starts_at, "starts_at");
    input.ends_at = parseIso(raw.ends_at, "ends_at");
    if (Date.parse(String(input.ends_at)) <= Date.parse(String(input.starts_at))) throw new Error('"ends_at" must be later than "starts_at".');
    input.timezone = cleanString(raw.timezone, "timezone", 80);
    try { new Intl.DateTimeFormat("en", { timeZone: String(input.timezone) }); } catch { throw new Error('"timezone" must be a valid IANA timezone.'); }
  } else if (definition.key === "tasks.create") {
    input.title = cleanString(raw.title, "title", 180);
    if (raw.description !== undefined) input.description = cleanString(raw.description, "description", 2000);
    if (raw.due_at !== undefined) input.due_at = parseIso(raw.due_at, "due_at");
    if (raw.assignee_id !== undefined) {
      if (!uuid.test(String(raw.assignee_id))) throw new Error('"assignee_id" must be a valid UUID.');
      input.assignee_id = raw.assignee_id;
    }
  } else {
    if (!uuid.test(String(raw.conversation_id || ""))) throw new Error('"conversation_id" must be a valid UUID.');
    input.conversation_id = raw.conversation_id;
    input.reason = cleanString(raw.reason, "reason", 1000);
  }
  return { key: definition.key, input };
}

export function createSandboxPreview(toolKey: SandboxToolKey, input: Record<string, unknown>) {
  const definition = SANDBOX_TOOL_DEFINITIONS.find((item) => item.key === toolKey)!;
  const steps: Record<SandboxToolKey, string[]> = {
    "crm.contact.update": ["Resolve the contact inside the current workspace", "Validate the requested field changes", "Apply the update only after explicit live-action authorization"],
    "orders.create": ["Resolve the contact and active products inside the current workspace", "Recalculate all prices from the trusted product catalog", "Require customer confirmation before creating the order"],
    "appointments.book": ["Check live calendar availability for the requested time and timezone", "Check for conflicts before booking", "Require customer confirmation and verify the provider response"],
    "tasks.create": ["Validate the assignee belongs to the current workspace", "Check due-date and task policy", "Create the task only after live-action authorization"],
    "conversations.handoff": ["Resolve the conversation inside the current workspace", "Preserve conversation context and reason", "Reassign to an eligible human queue only after authorization"],
  };
  return {
    mode: "dry_run" as const,
    tool_key: toolKey,
    tool_label: definition.label,
    status: "preview_only" as const,
    input,
    planned_steps: steps[toolKey],
    effects: { database_writes: 0, external_requests: 0, messages_sent: 0, records_created: 0, records_updated: 0 },
    notice: "This is a validated preview only. No live action has been executed and no target record or provider state has been verified.",
  };
}
