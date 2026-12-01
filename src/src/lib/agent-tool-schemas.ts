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
      description: "Propose an update to an existing CRM contact. This action requires workspace owner/admin approval before it is applied.",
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
  "orders.create": {
    type: "function",
    function: {
      name: "orders_create",
      description: "Propose an order using active workspace catalog products. Prices are always read from the trusted catalog. Owner/admin approval is required before creation.",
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
          shipping_minor: { type: "integer", minimum: 0, maximum: 100000000, description: "Shipping fee in currency minor units" },
        },
        required: ["contact_id", "items"],
      },
    },
  },
  "appointments.book": {
    type: "function",
    function: {
      name: "appointments_book",
      description: "Propose an appointment. Workspace availability is checked again at execution time. Owner/admin approval is required.",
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
      description: "Propose an internal workspace task. An optional assignee must be an active workspace member. Owner/admin approval is required.",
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
      description: "Propose handing an open customer conversation to a human. Owner/admin approval is required.",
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
