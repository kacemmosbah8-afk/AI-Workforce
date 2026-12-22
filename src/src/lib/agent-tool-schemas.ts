import type { SandboxToolKey } from "./agent-tool-sandbox";

export type AgentFunctionTool = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

const TOOL_SCHEMAS: Record<SandboxToolKey, AgentFunctionTool> = {
  "crm.contact.update": {
    type: "function",
    function: {
      name: "crm_contact_update",
      description: "Update an existing CRM contact. This runs automatically only when the workspace owner explicitly enables automatic execution for this employee; otherwise it requires owner/admin approval.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          contact_id: { type: "string", format: "uuid", description: "Existing customer contact ID" },
          name: { type: "string", maxLength: 120 },
          email: { type: "string", maxLength: 254 },
          phone: { type: "string", maxLength: 254 },
        },
        required: ["contact_id"],
      },
    },
  },
  "crm.deal.create": {
    type: "function",
    function: {
      name: "crm_deal_create",
      description: "Create a sales opportunity for a customer in the workspace CRM. This runs automatically only when the workspace owner explicitly enables automatic execution for this employee; otherwise it requires owner/admin approval.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          contact_id: { type: "string", format: "uuid", description: "Existing customer contact ID" },
          title: { type: "string", minLength: 1, maxLength: 200 },
          amount: { type: "number", minimum: 0, maximum: 999999999999.99 },
          currency: { type: "string", pattern: "^[A-Z]{3}$" },
          stage: { type: "string", enum: ["lead","qualified","proposal","negotiation","won","lost"] },
          probability: { type: "integer", minimum: 0, maximum: 100 },
          expected_close_date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
          source: { type: "string", maxLength: 120 },
          notes: { type: "string", maxLength: 5000 },
          owner_user_id: { type: "string", format: "uuid" },
        },
        required: ["contact_id","title"],
      },
    },
  },
  "orders.create": {
    type: "function",
    function: {
      name: "orders_create",
      description: "Create an order using active workspace catalog products. Prices are always read from the trusted catalog. This action always requires owner/admin approval before creation.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          contact_id: { type: "string", format: "uuid" },
          items: {
            type: "array",
            minItems: 1,
            maxItems: 30,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                product_id: { type: "string", format: "uuid" },
                quantity: { type: "integer", minimum: 1, maximum: 100 },
              },
              required: ["product_id", "quantity"],
            },
          },
        },
        required: ["contact_id", "items"],
      },
    },
  },
  "appointments.book": {
    type: "function",
    function: {
      name: "appointments_book",
      description: "Book an appointment. Workspace schedule conflicts are checked again at execution time. This can run automatically only when the workspace owner explicitly enables it; otherwise it requires owner/admin approval.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          customer_name: { type: "string", maxLength: 120 },
          contact_id: { type: "string", format: "uuid", description: "Optional current workspace customer contact ID" },
          service_name: { type: "string", maxLength: 160 },
          starts_at: { type: "string", description: "ISO 8601 timestamp with explicit timezone" },
          ends_at: { type: "string", description: "ISO 8601 timestamp with explicit timezone" },
          timezone: { type: "string", description: "IANA timezone, e.g. Asia/Riyadh" },
        },
        required: ["customer_name", "service_name", "starts_at", "ends_at", "timezone"],
      },
    },
  },
  "tasks.create": {
    type: "function",
    function: {
      name: "tasks_create",
      description: "Create an internal workspace task. An optional assignee must be an active workspace member. This can run automatically only when the workspace owner explicitly enables it; otherwise it requires owner/admin approval.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string", maxLength: 180 },
          description: { type: "string", maxLength: 2000 },
          due_at: { type: "string", description: "ISO 8601 timestamp with explicit timezone" },
          assignee_id: { type: "string", format: "uuid" },
        },
        required: ["title"],
      },
    },
  },
  "conversations.handoff": {
    type: "function",
    function: {
      name: "conversations_handoff",
      description: "Hand an open customer conversation to a human. This can run automatically only when the workspace owner explicitly enables it; otherwise it requires owner/admin approval.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          conversation_id: { type: "string", format: "uuid" },
          reason: { type: "string", maxLength: 1000 },
        },
        required: ["conversation_id", "reason"],
      },
    },
  },
};

export const AGENT_TOOL_FUNCTION_KEYS: Record<string, SandboxToolKey> = {
  crm_contact_update: "crm.contact.update",
  crm_deal_create: "crm.deal.create",
  orders_create: "orders.create",
  appointments_book: "appointments.book",
  tasks_create: "tasks.create",
  conversations_handoff: "conversations.handoff",
};

export function getAgentFunctionTools(enabledKeys: readonly string[]): AgentFunctionTool[] {
  return (Object.keys(TOOL_SCHEMAS) as SandboxToolKey[])
    .filter((key) => enabledKeys.includes(key))
    .map((key) => TOOL_SCHEMAS[key]);
}
