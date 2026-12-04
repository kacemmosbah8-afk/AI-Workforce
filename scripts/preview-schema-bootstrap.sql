-- PREVIEW-ONLY SCHEMA SNAPSHOT
-- PREVIEW-ONLY SCHEMA SNAPSHOT.
-- Generated from production catalog metadata on 2026-12-04.
-- Contains DDL only; no customer rows, secrets, or production data.
-- Apply only to an isolated Preview branch. Never run this file against Production.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

DO $bootstrap_role$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='aiw_app') THEN
    CREATE ROLE aiw_app NOLOGIN;
  END IF;
END $bootstrap_role$;

CREATE TABLE public."activity_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid,
  "event_type" text NOT NULL,
  "entity_type" text,
  "entity_id" uuid,
  "title" text NOT NULL,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."agent_channels" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid NOT NULL,
  "channel_account_id" uuid NOT NULL,
  "is_enabled" boolean DEFAULT true NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."agent_knowledge" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid NOT NULL,
  "source_type" text NOT NULL,
  "title" text NOT NULL,
  "storage_key" text,
  "source_url" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."agent_knowledge_chunks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "knowledge_id" uuid NOT NULL,
  "chunk_index" integer NOT NULL,
  "content" text NOT NULL,
  "embedding" jsonb,
  "token_count" integer,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."agent_tools" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid NOT NULL,
  "tool_key" text NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."agent_versions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "instructions" text DEFAULT ''::text NOT NULL,
  "personality" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "model_provider" text DEFAULT 'openai'::text NOT NULL,
  "model_name" text DEFAULT 'gpt-4.1-mini'::text NOT NULL,
  "temperature" numeric(3,2) DEFAULT 0.4 NOT NULL,
  "max_output_tokens" integer,
  "is_published" boolean DEFAULT false NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."agents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "agent_type" text DEFAULT 'whatsapp_sales'::text NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "current_version_id" uuid,
  "created_by" uuid,
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);

CREATE TABLE public."appointments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid,
  "contact_id" uuid,
  "customer_name" text NOT NULL,
  "customer_phone" text,
  "customer_email" text,
  "service_name" text NOT NULL,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "timezone" text DEFAULT 'UTC'::text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "source" text DEFAULT 'manual'::text NOT NULL,
  "external_calendar_id" text,
  "notes" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."audit_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid,
  "actor_user_id" uuid,
  "action" text NOT NULL,
  "resource_type" text NOT NULL,
  "resource_id" uuid,
  "ip_address" inet,
  "user_agent" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."business_tasks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid,
  "title" text NOT NULL,
  "description" text,
  "status" text DEFAULT 'open'::text NOT NULL,
  "priority" text DEFAULT 'normal'::text NOT NULL,
  "source" text DEFAULT 'manual'::text NOT NULL,
  "due_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."channel_accounts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "channel" text NOT NULL,
  "display_name" text,
  "external_account_id" text NOT NULL,
  "phone_number" text,
  "status" text DEFAULT 'disconnected'::text NOT NULL,
  "credentials_ref" text,
  "credential_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "connected_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."channel_credentials" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "channel_account_id" uuid NOT NULL,
  "encrypted_access_token" text NOT NULL,
  "iv" text NOT NULL,
  "auth_tag" text NOT NULL,
  "key_version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."contacts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "channel" text NOT NULL,
  "external_contact_id" text NOT NULL,
  "name" text,
  "phone" text,
  "email" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."conversations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid,
  "contact_id" uuid NOT NULL,
  "channel_account_id" uuid,
  "status" text DEFAULT 'open'::text NOT NULL,
  "assigned_user_id" uuid,
  "last_message_at" timestamp with time zone,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."handoffs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "conversation_id" uuid NOT NULL,
  "assigned_user_id" uuid,
  "reason" text,
  "status" text DEFAULT 'open'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resolved_at" timestamp with time zone
);

CREATE TABLE public."integrations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "status" text DEFAULT 'disconnected'::text NOT NULL,
  "external_account_id" text,
  "credentials_ref" text,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "connected_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."invitations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "email" text NOT NULL,
  "role" text DEFAULT 'member'::text NOT NULL,
  "token_hash" text NOT NULL,
  "invited_by" uuid NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "accepted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "conversation_id" uuid NOT NULL,
  "external_message_id" text,
  "direction" text NOT NULL,
  "sender_type" text NOT NULL,
  "content" text,
  "content_type" text DEFAULT 'text'::text NOT NULL,
  "media_url" text,
  "status" text DEFAULT 'received'::text NOT NULL,
  "usage_tokens" integer,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."order_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "product_id" uuid,
  "product_name" text NOT NULL,
  "sku" text,
  "quantity" integer NOT NULL,
  "unit_price_minor" bigint NOT NULL,
  "line_total_minor" bigint NOT NULL,
  "attributes" jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE public."orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "conversation_id" uuid,
  "contact_id" uuid NOT NULL,
  "order_number" text NOT NULL,
  "status" text DEFAULT 'new'::text NOT NULL,
  "currency" character(3) DEFAULT 'SAR'::bpchar NOT NULL,
  "subtotal_minor" bigint DEFAULT 0 NOT NULL,
  "shipping_minor" bigint DEFAULT 0 NOT NULL,
  "total_minor" bigint DEFAULT 0 NOT NULL,
  "customer_name" text,
  "customer_phone" text,
  "shipping_address" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."plans" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "plan_key" text NOT NULL,
  "name" text NOT NULL,
  "price_minor" bigint DEFAULT 0 NOT NULL,
  "currency" character(3) DEFAULT 'USD'::bpchar NOT NULL,
  "billing_interval" text DEFAULT 'month'::text NOT NULL,
  "limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "features" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."products" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "sku" text,
  "name" text NOT NULL,
  "description" text,
  "price_minor" bigint NOT NULL,
  "currency" character(3) DEFAULT 'SAR'::bpchar NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."profiles" (
  "id" uuid NOT NULL,
  "email" text NOT NULL,
  "full_name" text,
  "avatar_url" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."report_runs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "schedule_id" uuid,
  "report_type" text NOT NULL,
  "period_start" timestamp with time zone NOT NULL,
  "period_end" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'completed'::text NOT NULL,
  "report_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."report_schedules" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "name" text NOT NULL,
  "report_type" text NOT NULL,
  "frequency" text NOT NULL,
  "timezone" text DEFAULT 'UTC'::text NOT NULL,
  "delivery_channel" text DEFAULT 'dashboard'::text NOT NULL,
  "destination" text,
  "enabled" boolean DEFAULT true NOT NULL,
  "next_run_at" timestamp with time zone,
  "last_run_at" timestamp with time zone,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."subscriptions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "plan_id" uuid NOT NULL,
  "status" text DEFAULT 'trialing'::text NOT NULL,
  "provider" text,
  "provider_subscription_id" text,
  "current_period_start" timestamp with time zone,
  "current_period_end" timestamp with time zone,
  "cancel_at_period_end" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."usage_records" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid,
  "metric_key" text NOT NULL,
  "quantity" bigint DEFAULT 1 NOT NULL,
  "unit" text DEFAULT 'count'::text NOT NULL,
  "period_start" timestamp with time zone NOT NULL,
  "period_end" timestamp with time zone NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."voice_calls" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "agent_id" uuid,
  "contact_id" uuid,
  "provider" text NOT NULL,
  "provider_call_id" text,
  "direction" text NOT NULL,
  "from_number" text,
  "to_number" text,
  "status" text DEFAULT 'queued'::text NOT NULL,
  "started_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  "duration_seconds" integer DEFAULT 0 NOT NULL,
  "transcript" text,
  "summary" text,
  "sentiment" text,
  "recording_url" text,
  "outcome" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."webhook_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid,
  "provider" text NOT NULL,
  "external_event_id" text NOT NULL,
  "event_type" text NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" text DEFAULT 'received'::text NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);

CREATE TABLE public."workflow_runs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "workflow_id" uuid NOT NULL,
  "status" text DEFAULT 'queued'::text NOT NULL,
  "input" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "output" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."workflows" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "trigger_type" text DEFAULT 'manual'::text NOT NULL,
  "enabled" boolean DEFAULT false NOT NULL,
  "definition" jsonb DEFAULT '{"steps": []}'::jsonb NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."workspace_members" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" text DEFAULT 'member'::text NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."workspaces" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "plan_key" text DEFAULT 'free'::text NOT NULL,
  "timezone" text DEFAULT 'UTC'::text NOT NULL,
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);

ALTER TABLE public."activity_events" ADD CONSTRAINT "activity_events_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."activity_events" ADD CONSTRAINT "activity_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_channels" ADD CONSTRAINT "agent_channels_workspace_id_agent_id_fkey" FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."agent_channels" ADD CONSTRAINT "agent_channels_workspace_id_channel_account_id_fkey" FOREIGN KEY (workspace_id, channel_account_id) REFERENCES channel_accounts(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."agent_channels" ADD CONSTRAINT "agent_channels_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."agent_channels" ADD CONSTRAINT "agent_channels_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_channels" ADD CONSTRAINT "agent_channels_workspace_id_agent_id_channel_account_id_key" UNIQUE (workspace_id, agent_id, channel_account_id);

ALTER TABLE public."agent_knowledge" ADD CONSTRAINT "agent_knowledge_source_type_check" CHECK (source_type = ANY (ARRAY['pdf'::text, 'text'::text, 'website'::text, 'product_catalog'::text, 'faq'::text]));

ALTER TABLE public."agent_knowledge" ADD CONSTRAINT "agent_knowledge_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'processing'::text, 'ready'::text, 'failed'::text]));

ALTER TABLE public."agent_knowledge" ADD CONSTRAINT "agent_knowledge_workspace_id_agent_id_fkey" FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."agent_knowledge" ADD CONSTRAINT "agent_knowledge_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."agent_knowledge" ADD CONSTRAINT "agent_knowledge_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_knowledge" ADD CONSTRAINT "agent_knowledge_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."agent_knowledge_chunks" ADD CONSTRAINT "agent_knowledge_chunks_chunk_index_check" CHECK (chunk_index >= 0);

ALTER TABLE public."agent_knowledge_chunks" ADD CONSTRAINT "agent_knowledge_chunks_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."agent_knowledge_chunks" ADD CONSTRAINT "agent_knowledge_chunks_workspace_id_knowledge_id_fkey" FOREIGN KEY (workspace_id, knowledge_id) REFERENCES agent_knowledge(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."agent_knowledge_chunks" ADD CONSTRAINT "agent_knowledge_chunks_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_knowledge_chunks" ADD CONSTRAINT "agent_knowledge_chunks_workspace_id_knowledge_id_chunk_inde_key" UNIQUE (workspace_id, knowledge_id, chunk_index);

ALTER TABLE public."agent_tools" ADD CONSTRAINT "agent_tools_workspace_id_agent_id_fkey" FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."agent_tools" ADD CONSTRAINT "agent_tools_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."agent_tools" ADD CONSTRAINT "agent_tools_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_tools" ADD CONSTRAINT "agent_tools_workspace_id_agent_id_tool_key_key" UNIQUE (workspace_id, agent_id, tool_key);

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_max_output_tokens_check" CHECK (max_output_tokens > 0);

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_temperature_check" CHECK (temperature >= 0::numeric AND temperature <= 2::numeric);

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_version_number_check" CHECK (version_number > 0);

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_workspace_id_agent_id_fkey" FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_pkey" PRIMARY KEY (id);

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_workspace_id_agent_id_version_number_key" UNIQUE (workspace_id, agent_id, version_number);

ALTER TABLE public."agent_versions" ADD CONSTRAINT "agent_versions_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."agents" ADD CONSTRAINT "agents_status_check" CHECK (status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'archived'::text, 'error'::text]));

ALTER TABLE public."agents" ADD CONSTRAINT "agents_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."agents" ADD CONSTRAINT "agents_current_version_fk" FOREIGN KEY (workspace_id, current_version_id) REFERENCES agent_versions(workspace_id, id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public."agents" ADD CONSTRAINT "agents_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."agents" ADD CONSTRAINT "agents_pkey" PRIMARY KEY (id);

ALTER TABLE public."agents" ADD CONSTRAINT "agents_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."appointments" ADD CONSTRAINT "appointments_check" CHECK (ends_at > starts_at);

ALTER TABLE public."appointments" ADD CONSTRAINT "appointments_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'cancelled'::text, 'completed'::text, 'no_show'::text]));

ALTER TABLE public."appointments" ADD CONSTRAINT "appointments_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."appointments" ADD CONSTRAINT "appointments_pkey" PRIMARY KEY (id);

ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES profiles(id);

ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_pkey" PRIMARY KEY (id);

ALTER TABLE public."business_tasks" ADD CONSTRAINT "business_tasks_priority_check" CHECK (priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]));

ALTER TABLE public."business_tasks" ADD CONSTRAINT "business_tasks_status_check" CHECK (status = ANY (ARRAY['open'::text, 'in_progress'::text, 'waiting'::text, 'completed'::text, 'cancelled'::text]));

ALTER TABLE public."business_tasks" ADD CONSTRAINT "business_tasks_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."business_tasks" ADD CONSTRAINT "business_tasks_pkey" PRIMARY KEY (id);

ALTER TABLE public."channel_accounts" ADD CONSTRAINT "channel_accounts_channel_check" CHECK (channel = ANY (ARRAY['whatsapp'::text, 'instagram'::text, 'webchat'::text]));

ALTER TABLE public."channel_accounts" ADD CONSTRAINT "channel_accounts_status_check" CHECK (status = ANY (ARRAY['connected'::text, 'disconnected'::text, 'pending'::text, 'error'::text]));

ALTER TABLE public."channel_accounts" ADD CONSTRAINT "channel_accounts_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."channel_accounts" ADD CONSTRAINT "channel_accounts_pkey" PRIMARY KEY (id);

ALTER TABLE public."channel_accounts" ADD CONSTRAINT "channel_accounts_channel_external_account_id_key" UNIQUE (channel, external_account_id);

ALTER TABLE public."channel_accounts" ADD CONSTRAINT "channel_accounts_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."channel_credentials" ADD CONSTRAINT "channel_credentials_key_version_check" CHECK (key_version > 0);

ALTER TABLE public."channel_credentials" ADD CONSTRAINT "channel_credentials_account_fk" FOREIGN KEY (workspace_id, channel_account_id) REFERENCES channel_accounts(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."channel_credentials" ADD CONSTRAINT "channel_credentials_workspace_fk" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."channel_credentials" ADD CONSTRAINT "channel_credentials_pkey" PRIMARY KEY (id);

ALTER TABLE public."channel_credentials" ADD CONSTRAINT "channel_credentials_account_unique" UNIQUE (workspace_id, channel_account_id);

ALTER TABLE public."contacts" ADD CONSTRAINT "contacts_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."contacts" ADD CONSTRAINT "contacts_pkey" PRIMARY KEY (id);

ALTER TABLE public."contacts" ADD CONSTRAINT "contacts_workspace_id_channel_external_contact_id_key" UNIQUE (workspace_id, channel, external_contact_id);

ALTER TABLE public."contacts" ADD CONSTRAINT "contacts_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."conversations" ADD CONSTRAINT "conversations_status_check" CHECK (status = ANY (ARRAY['open'::text, 'pending'::text, 'handed_off'::text, 'closed'::text, 'archived'::text]));

ALTER TABLE public."conversations" ADD CONSTRAINT "conversations_assigned_user_id_fkey" FOREIGN KEY (assigned_user_id) REFERENCES profiles(id);

ALTER TABLE public."conversations" ADD CONSTRAINT "conversations_workspace_id_agent_id_fkey" FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id);

ALTER TABLE public."conversations" ADD CONSTRAINT "conversations_workspace_id_channel_account_id_fkey" FOREIGN KEY (workspace_id, channel_account_id) REFERENCES channel_accounts(workspace_id, id);

ALTER TABLE public."conversations" ADD CONSTRAINT "conversations_workspace_id_contact_id_fkey" FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id);

ALTER TABLE public."conversations" ADD CONSTRAINT "conversations_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."conversations" ADD CONSTRAINT "conversations_pkey" PRIMARY KEY (id);

ALTER TABLE public."conversations" ADD CONSTRAINT "conversations_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."handoffs" ADD CONSTRAINT "handoffs_status_check" CHECK (status = ANY (ARRAY['open'::text, 'accepted'::text, 'resolved'::text, 'cancelled'::text]));

ALTER TABLE public."handoffs" ADD CONSTRAINT "handoffs_assigned_user_id_fkey" FOREIGN KEY (assigned_user_id) REFERENCES profiles(id);

ALTER TABLE public."handoffs" ADD CONSTRAINT "handoffs_workspace_id_conversation_id_fkey" FOREIGN KEY (workspace_id, conversation_id) REFERENCES conversations(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."handoffs" ADD CONSTRAINT "handoffs_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."handoffs" ADD CONSTRAINT "handoffs_pkey" PRIMARY KEY (id);

ALTER TABLE public."integrations" ADD CONSTRAINT "integrations_status_check" CHECK (status = ANY (ARRAY['connected'::text, 'disconnected'::text, 'error'::text, 'pending'::text]));

ALTER TABLE public."integrations" ADD CONSTRAINT "integrations_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."integrations" ADD CONSTRAINT "integrations_pkey" PRIMARY KEY (id);

ALTER TABLE public."integrations" ADD CONSTRAINT "integrations_workspace_id_provider_external_account_id_key" UNIQUE (workspace_id, provider, external_account_id);

ALTER TABLE public."invitations" ADD CONSTRAINT "invitations_role_check" CHECK (role = ANY (ARRAY['admin'::text, 'manager'::text, 'member'::text, 'viewer'::text]));

ALTER TABLE public."invitations" ADD CONSTRAINT "invitations_invited_by_fkey" FOREIGN KEY (invited_by) REFERENCES profiles(id);

ALTER TABLE public."invitations" ADD CONSTRAINT "invitations_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."invitations" ADD CONSTRAINT "invitations_pkey" PRIMARY KEY (id);

ALTER TABLE public."invitations" ADD CONSTRAINT "invitations_token_hash_key" UNIQUE (token_hash);

ALTER TABLE public."messages" ADD CONSTRAINT "messages_direction_check" CHECK (direction = ANY (ARRAY['inbound'::text, 'outbound'::text, 'system'::text]));

ALTER TABLE public."messages" ADD CONSTRAINT "messages_sender_type_check" CHECK (sender_type = ANY (ARRAY['contact'::text, 'agent'::text, 'human'::text, 'system'::text]));

ALTER TABLE public."messages" ADD CONSTRAINT "messages_status_check" CHECK (status = ANY (ARRAY['received'::text, 'queued'::text, 'sent'::text, 'delivered'::text, 'read'::text, 'failed'::text]));

ALTER TABLE public."messages" ADD CONSTRAINT "messages_workspace_id_conversation_id_fkey" FOREIGN KEY (workspace_id, conversation_id) REFERENCES conversations(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."messages" ADD CONSTRAINT "messages_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."messages" ADD CONSTRAINT "messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."order_items" ADD CONSTRAINT "order_items_line_total_minor_check" CHECK (line_total_minor >= 0);

ALTER TABLE public."order_items" ADD CONSTRAINT "order_items_quantity_check" CHECK (quantity > 0);

ALTER TABLE public."order_items" ADD CONSTRAINT "order_items_unit_price_minor_check" CHECK (unit_price_minor >= 0);

ALTER TABLE public."order_items" ADD CONSTRAINT "order_items_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."order_items" ADD CONSTRAINT "order_items_workspace_id_order_id_fkey" FOREIGN KEY (workspace_id, order_id) REFERENCES orders(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."order_items" ADD CONSTRAINT "order_items_workspace_id_product_id_fkey" FOREIGN KEY (workspace_id, product_id) REFERENCES products(workspace_id, id);

ALTER TABLE public."order_items" ADD CONSTRAINT "order_items_pkey" PRIMARY KEY (id);

ALTER TABLE public."orders" ADD CONSTRAINT "orders_shipping_minor_check" CHECK (shipping_minor >= 0);

ALTER TABLE public."orders" ADD CONSTRAINT "orders_status_check" CHECK (status = ANY (ARRAY['new'::text, 'confirmed'::text, 'processing'::text, 'shipped'::text, 'delivered'::text, 'cancelled'::text, 'returned'::text]));

ALTER TABLE public."orders" ADD CONSTRAINT "orders_subtotal_minor_check" CHECK (subtotal_minor >= 0);

ALTER TABLE public."orders" ADD CONSTRAINT "orders_total_minor_check" CHECK (total_minor >= 0);

ALTER TABLE public."orders" ADD CONSTRAINT "orders_workspace_id_contact_id_fkey" FOREIGN KEY (workspace_id, contact_id) REFERENCES contacts(workspace_id, id);

ALTER TABLE public."orders" ADD CONSTRAINT "orders_workspace_id_conversation_id_fkey" FOREIGN KEY (workspace_id, conversation_id) REFERENCES conversations(workspace_id, id);

ALTER TABLE public."orders" ADD CONSTRAINT "orders_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."orders" ADD CONSTRAINT "orders_pkey" PRIMARY KEY (id);

ALTER TABLE public."orders" ADD CONSTRAINT "orders_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."orders" ADD CONSTRAINT "orders_workspace_id_order_number_key" UNIQUE (workspace_id, order_number);

ALTER TABLE public."plans" ADD CONSTRAINT "plans_billing_interval_check" CHECK (billing_interval = ANY (ARRAY['month'::text, 'year'::text]));

ALTER TABLE public."plans" ADD CONSTRAINT "plans_price_minor_check" CHECK (price_minor >= 0);

ALTER TABLE public."plans" ADD CONSTRAINT "plans_pkey" PRIMARY KEY (id);

ALTER TABLE public."plans" ADD CONSTRAINT "plans_plan_key_key" UNIQUE (plan_key);

ALTER TABLE public."products" ADD CONSTRAINT "products_price_minor_check" CHECK (price_minor >= 0);

ALTER TABLE public."products" ADD CONSTRAINT "products_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."products" ADD CONSTRAINT "products_pkey" PRIMARY KEY (id);

ALTER TABLE public."products" ADD CONSTRAINT "products_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."products" ADD CONSTRAINT "products_workspace_id_sku_key" UNIQUE (workspace_id, sku);

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY (id) REFERENCES neon_auth."user"(id) ON DELETE CASCADE;

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);

ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_email_key" UNIQUE (email);

ALTER TABLE public."report_runs" ADD CONSTRAINT "report_runs_status_check" CHECK (status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text]));

ALTER TABLE public."report_runs" ADD CONSTRAINT "report_runs_schedule_id_fkey" FOREIGN KEY (schedule_id) REFERENCES report_schedules(id) ON DELETE SET NULL;

ALTER TABLE public."report_runs" ADD CONSTRAINT "report_runs_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."report_runs" ADD CONSTRAINT "report_runs_pkey" PRIMARY KEY (id);

ALTER TABLE public."report_schedules" ADD CONSTRAINT "report_schedules_delivery_channel_check" CHECK (delivery_channel = ANY (ARRAY['dashboard'::text, 'email'::text, 'whatsapp'::text]));

ALTER TABLE public."report_schedules" ADD CONSTRAINT "report_schedules_frequency_check" CHECK (frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text]));

ALTER TABLE public."report_schedules" ADD CONSTRAINT "report_schedules_report_type_check" CHECK (report_type = ANY (ARRAY['daily_summary'::text, 'weekly_summary'::text, 'calls'::text, 'appointments'::text, 'sales'::text, 'agent_performance'::text, 'custom'::text]));

ALTER TABLE public."report_schedules" ADD CONSTRAINT "report_schedules_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."report_schedules" ADD CONSTRAINT "report_schedules_pkey" PRIMARY KEY (id);

ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_status_check" CHECK (status = ANY (ARRAY['trialing'::text, 'active'::text, 'past_due'::text, 'cancelled'::text, 'expired'::text]));

ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES plans(id);

ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_pkey" PRIMARY KEY (id);

ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_key" UNIQUE (workspace_id);

ALTER TABLE public."usage_records" ADD CONSTRAINT "usage_records_quantity_check" CHECK (quantity >= 0);

ALTER TABLE public."usage_records" ADD CONSTRAINT "usage_records_workspace_id_agent_id_fkey" FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id);

ALTER TABLE public."usage_records" ADD CONSTRAINT "usage_records_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."usage_records" ADD CONSTRAINT "usage_records_pkey" PRIMARY KEY (id);

ALTER TABLE public."voice_calls" ADD CONSTRAINT "voice_calls_direction_check" CHECK (direction = ANY (ARRAY['inbound'::text, 'outbound'::text]));

ALTER TABLE public."voice_calls" ADD CONSTRAINT "voice_calls_duration_seconds_check" CHECK (duration_seconds >= 0);

ALTER TABLE public."voice_calls" ADD CONSTRAINT "voice_calls_status_check" CHECK (status = ANY (ARRAY['queued'::text, 'ringing'::text, 'in_progress'::text, 'completed'::text, 'failed'::text, 'transferred'::text, 'no_answer'::text]));

ALTER TABLE public."voice_calls" ADD CONSTRAINT "voice_calls_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."voice_calls" ADD CONSTRAINT "voice_calls_pkey" PRIMARY KEY (id);

ALTER TABLE public."webhook_events" ADD CONSTRAINT "webhook_events_status_check" CHECK (status = ANY (ARRAY['received'::text, 'processing'::text, 'processed'::text, 'failed'::text, 'ignored'::text]));

ALTER TABLE public."webhook_events" ADD CONSTRAINT "webhook_events_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."webhook_events" ADD CONSTRAINT "webhook_events_pkey" PRIMARY KEY (id);

ALTER TABLE public."webhook_events" ADD CONSTRAINT "webhook_events_provider_external_event_id_key" UNIQUE (provider, external_event_id);

ALTER TABLE public."workflow_runs" ADD CONSTRAINT "workflow_runs_status_check" CHECK (status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'cancelled'::text, 'needs_approval'::text]));

ALTER TABLE public."workflow_runs" ADD CONSTRAINT "workflow_runs_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."workflow_runs" ADD CONSTRAINT "workflow_runs_workspace_id_workflow_id_fkey" FOREIGN KEY (workspace_id, workflow_id) REFERENCES workflows(workspace_id, id) ON DELETE CASCADE;

ALTER TABLE public."workflow_runs" ADD CONSTRAINT "workflow_runs_pkey" PRIMARY KEY (id);

ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_trigger_type_check" CHECK (trigger_type = ANY (ARRAY['manual'::text, 'schedule'::text, 'event'::text, 'webhook'::text]));

ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id);

ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_pkey" PRIMARY KEY (id);

ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."workspace_members" ADD CONSTRAINT "workspace_members_role_check" CHECK (role = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text, 'member'::text, 'viewer'::text]));

ALTER TABLE public."workspace_members" ADD CONSTRAINT "workspace_members_status_check" CHECK (status = ANY (ARRAY['invited'::text, 'active'::text, 'suspended'::text]));

ALTER TABLE public."workspace_members" ADD CONSTRAINT "workspace_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE public."workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_fkey" FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE public."workspace_members" ADD CONSTRAINT "workspace_members_pkey" PRIMARY KEY (id);

ALTER TABLE public."workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_id_key" UNIQUE (workspace_id, id);

ALTER TABLE public."workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_user_id_key" UNIQUE (workspace_id, user_id);

ALTER TABLE public."workspaces" ADD CONSTRAINT "workspaces_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES profiles(id);

ALTER TABLE public."workspaces" ADD CONSTRAINT "workspaces_pkey" PRIMARY KEY (id);

ALTER TABLE public."workspaces" ADD CONSTRAINT "workspaces_slug_key" UNIQUE (slug);

CREATE INDEX activity_events_workspace_time_idx ON public.activity_events USING btree (workspace_id, occurred_at DESC);

CREATE INDEX idx_agent_versions_agent ON public.agent_versions USING btree (workspace_id, agent_id, version_number DESC);

CREATE INDEX idx_agents_workspace_status ON public.agents USING btree (workspace_id, status);

CREATE INDEX appointments_workspace_starts_idx ON public.appointments USING btree (workspace_id, starts_at);

CREATE INDEX idx_audit_logs_workspace_created ON public.audit_logs USING btree (workspace_id, created_at DESC);

CREATE INDEX business_tasks_workspace_status_idx ON public.business_tasks USING btree (workspace_id, status, created_at DESC);

CREATE INDEX idx_contacts_workspace_phone ON public.contacts USING btree (workspace_id, phone);

CREATE INDEX idx_conversations_workspace_status_last ON public.conversations USING btree (workspace_id, status, last_message_at DESC);

CREATE INDEX idx_handoffs_workspace_status ON public.handoffs USING btree (workspace_id, status, created_at DESC);

CREATE INDEX idx_messages_conversation_created ON public.messages USING btree (workspace_id, conversation_id, created_at DESC);

CREATE UNIQUE INDEX uq_messages_external_id ON public.messages USING btree (workspace_id, external_message_id) WHERE (external_message_id IS NOT NULL);

CREATE INDEX idx_orders_workspace_status_created ON public.orders USING btree (workspace_id, status, created_at DESC);

CREATE INDEX idx_products_workspace_active ON public.products USING btree (workspace_id, is_active);

CREATE INDEX report_runs_workspace_created_idx ON public.report_runs USING btree (workspace_id, created_at DESC);

CREATE UNIQUE INDEX report_schedules_workspace_id_id_key ON public.report_schedules USING btree (workspace_id, id);

CREATE INDEX idx_usage_workspace_metric_period ON public.usage_records USING btree (workspace_id, metric_key, period_start, period_end);

CREATE UNIQUE INDEX voice_calls_provider_call_id_key ON public.voice_calls USING btree (provider, provider_call_id) WHERE (provider_call_id IS NOT NULL);

CREATE INDEX voice_calls_workspace_created_idx ON public.voice_calls USING btree (workspace_id, created_at DESC);

CREATE INDEX idx_webhook_events_status_received ON public.webhook_events USING btree (status, received_at);

CREATE INDEX workflow_runs_workspace_created_idx ON public.workflow_runs USING btree (workspace_id, created_at DESC);

CREATE INDEX workflows_workspace_enabled_idx ON public.workflows USING btree (workspace_id, enabled, created_at DESC);

CREATE INDEX idx_workspace_members_user ON public.workspace_members USING btree (user_id);

ALTER TABLE public."activity_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_channels" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_knowledge" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_knowledge_chunks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_tools" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agent_versions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agents" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."appointments" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."audit_logs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."business_tasks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."channel_accounts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."channel_credentials" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."contacts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."conversations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."handoffs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."integrations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."invitations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."order_items" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."orders" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."plans" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."products" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."report_runs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."report_schedules" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."subscriptions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."usage_records" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."voice_calls" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."webhook_events" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."workflow_runs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."workflows" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."workspace_members" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."workspaces" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON public."activity_events" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid)) WITH CHECK ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY "agent_channels_tenant_access" ON public."agent_channels" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_channels.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_channels.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "agent_knowledge_tenant_access" ON public."agent_knowledge" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_knowledge.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_knowledge.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "agent_knowledge_chunks_tenant_access" ON public."agent_knowledge_chunks" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_knowledge_chunks.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_knowledge_chunks.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "agent_tools_tenant_access" ON public."agent_tools" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_tools.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_tools.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "agent_versions_tenant_access" ON public."agent_versions" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_versions.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agent_versions.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "agents_tenant_access" ON public."agents" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agents.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = agents.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "tenant_isolation" ON public."appointments" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid)) WITH CHECK ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY "audit_logs_member_read" ON public."audit_logs" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((workspace_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = audit_logs.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "tenant_isolation" ON public."business_tasks" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid)) WITH CHECK ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY "channel_accounts_tenant_access" ON public."channel_accounts" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = channel_accounts.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = channel_accounts.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "channel_credentials_tenant_access" ON public."channel_credentials" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = channel_credentials.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = channel_credentials.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "contacts_tenant_access" ON public."contacts" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = contacts.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = contacts.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "conversations_tenant_access" ON public."conversations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = conversations.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = conversations.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "handoffs_tenant_access" ON public."handoffs" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = handoffs.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = handoffs.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "integrations_tenant_access" ON public."integrations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = integrations.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = integrations.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "invitations_tenant_access" ON public."invitations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = invitations.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = invitations.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "messages_tenant_access" ON public."messages" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = messages.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = messages.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "order_items_tenant_access" ON public."order_items" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = order_items.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = order_items.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "orders_tenant_access" ON public."orders" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = orders.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = orders.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "plans_active_read" ON public."plans" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((is_active = true));

CREATE POLICY "products_tenant_access" ON public."products" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = products.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = products.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "profiles_self_select" ON public."profiles" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((id)::text = current_setting('app.user_id'::text, true)));

CREATE POLICY "tenant_isolation" ON public."report_runs" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid)) WITH CHECK ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY "tenant_isolation" ON public."report_schedules" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid)) WITH CHECK ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY "subscriptions_tenant_access" ON public."subscriptions" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = subscriptions.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = subscriptions.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "usage_records_tenant_access" ON public."usage_records" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = usage_records.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))))) WITH CHECK ((((workspace_id)::text = current_setting('app.workspace_id'::text, true)) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = usage_records.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "tenant_isolation" ON public."voice_calls" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid)) WITH CHECK ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY "webhook_events_member_read" ON public."webhook_events" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((workspace_id IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = webhook_events.workspace_id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text))))));

CREATE POLICY "tenant_isolation" ON public."workflow_runs" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid)) WITH CHECK ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY "tenant_isolation" ON public."workflows" AS PERMISSIVE FOR ALL TO PUBLIC USING ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid)) WITH CHECK ((workspace_id = (NULLIF(current_setting('app.workspace_id'::text, true), ''::text))::uuid));

CREATE POLICY "workspace_members_self_select" ON public."workspace_members" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((user_id)::text = current_setting('app.user_id'::text, true)));

CREATE POLICY "workspaces_member_read" ON public."workspaces" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM workspace_members m
  WHERE ((m.workspace_id = workspaces.id) AND ((m.user_id)::text = current_setting('app.user_id'::text, true)) AND (m.status = 'active'::text)))));

CREATE OR REPLACE FUNCTION public.bootstrap_workspace(p_user_id uuid, p_email text, p_full_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 DECLARE
   v_workspace_id uuid;
   v_name text;
   v_slug text;
 BEGIN
   IF p_user_id IS NULL OR p_email IS NULL OR length(trim(p_email)) = 0 THEN
     RAISE EXCEPTION 'Missing authenticated user details';
   END IF;
   INSERT INTO public.profiles(id,email,full_name)
   VALUES (p_user_id, lower(trim(p_email)), nullif(trim(p_full_name),''))
   ON CONFLICT (id) DO UPDATE
     SET email = EXCLUDED.email,
         full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
         updated_at = now();
   SELECT wm.workspace_id INTO v_workspace_id
   FROM public.workspace_members wm
   WHERE wm.user_id = p_user_id AND wm.status = 'active'
   ORDER BY wm.created_at LIMIT 1;
   IF v_workspace_id IS NOT NULL THEN RETURN v_workspace_id; END IF;
   v_name := COALESCE(NULLIF(trim(p_full_name),''), split_part(lower(trim(p_email)),'@',1), 'My workspace') || '''s Workspace';
   v_slug := regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g');
   v_slug := trim(both '-' from v_slug) || '-' || substr(replace(gen_random_uuid()::text,'-',''),1,8);
   INSERT INTO public.workspaces(name,slug,owner_user_id)
   VALUES (v_name,v_slug,p_user_id)
   RETURNING id INTO v_workspace_id;
   INSERT INTO public.workspace_members(workspace_id,user_id,role,status)
   VALUES (v_workspace_id,p_user_id,'owner','active');
   RETURN v_workspace_id;
 END;
 $function$
;

CREATE OR REPLACE FUNCTION public.get_whatsapp_channel_context(p_phone_number_id text)
 RETURNS TABLE(workspace_id uuid, owner_user_id uuid, channel_account_id uuid, phone_number_id text, agent_id uuid, encrypted_access_token text, iv text, auth_tag text, key_version integer)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ SELECT ca.workspace_id,w.owner_user_id,ca.id,ca.external_account_id,ac.agent_id,cc.encrypted_access_token,cc.iv,cc.auth_tag,cc.key_version
FROM public.channel_accounts ca JOIN public.workspaces w ON w.id=ca.workspace_id
JOIN public.channel_credentials cc ON cc.workspace_id=ca.workspace_id AND cc.channel_account_id=ca.id
JOIN public.agent_channels ac ON ac.workspace_id=ca.workspace_id AND ac.channel_account_id=ca.id AND ac.is_enabled=true
JOIN public.agents a ON a.workspace_id=ac.workspace_id AND a.id=ac.agent_id AND a.status='active'
WHERE ca.channel='whatsapp' AND ca.external_account_id=p_phone_number_id AND ca.status='connected'
ORDER BY a.created_at DESC LIMIT 1 $function$
;

CREATE OR REPLACE FUNCTION public.get_whatsapp_channel_secret(p_phone_number_id text)
 RETURNS TABLE(workspace_id uuid, channel_account_id uuid, encrypted_access_token text, iv text, auth_tag text, key_version integer, agent_id uuid)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$ SELECT ca.workspace_id,ca.id,cc.encrypted_access_token,cc.iv,cc.auth_tag,cc.key_version,ac.agent_id
FROM public.channel_accounts ca
JOIN public.channel_credentials cc ON cc.workspace_id=ca.workspace_id AND cc.channel_account_id=ca.id
JOIN public.agent_channels ac ON ac.workspace_id=ca.workspace_id AND ac.channel_account_id=ca.id AND ac.is_enabled=true
JOIN public.agents a ON a.workspace_id=ac.workspace_id AND a.id=ac.agent_id AND a.status='active'
WHERE ca.channel='whatsapp' AND ca.external_account_id=p_phone_number_id AND ca.status='connected'
ORDER BY a.created_at DESC LIMIT 1 $function$
;

CREATE OR REPLACE FUNCTION public.ingest_retell_call_event(p_event jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE c jsonb; wid uuid; aid uuid; cid text; ev text; st text; ca jsonb; dir text; dur integer;
BEGIN
 c := p_event->'call'; cid := c->>'call_id'; ev := p_event->>'event';
 IF cid IS NULL OR cid = '' THEN RETURN false; END IF;
 wid := NULLIF(c#>>'{metadata,workspace_id}','')::uuid;
 IF wid IS NULL THEN RETURN false; END IF;
 aid := NULLIF(c#>>'{metadata,agent_id}','')::uuid;
 dir := CASE WHEN c->>'direction'='inbound' THEN 'inbound' ELSE 'outbound' END;
 ca := COALESCE(c->'call_analysis','{}'::jsonb);
 dur := GREATEST(0,COALESCE(NULLIF(c->>'call_duration_ms','')::integer,0)/1000);
 st := CASE
  WHEN ev='call_started' THEN 'in_progress'
  WHEN COALESCE(c->>'disconnection_reason','') IN ('dial_no_answer','dial_busy','dial_failed','voicemail_reached') THEN 'no_answer'
  WHEN ev IN ('call_ended','call_analyzed') THEN 'completed'
  ELSE 'in_progress' END;
 INSERT INTO public.voice_calls(workspace_id,agent_id,provider,provider_call_id,direction,from_number,to_number,status,started_at,ended_at,duration_seconds,transcript,summary,sentiment,recording_url,outcome,metadata)
 VALUES(wid,aid,'retell',cid,dir,c->>'from_number',c->>'to_number',st,
  CASE WHEN ev='call_started' THEN now() ELSE NULL END,
  CASE WHEN ev IN ('call_ended','call_analyzed') THEN now() ELSE NULL END,
  dur,c->>'transcript',ca->>'call_summary',ca->>'user_sentiment',c->>'recording_url',
  COALESCE(ca->>'call_outcome',c->>'disconnection_reason'),COALESCE(c->'metadata','{}'::jsonb))
 ON CONFLICT(provider,provider_call_id) WHERE provider_call_id IS NOT NULL
 DO UPDATE SET status=EXCLUDED.status,
  started_at=COALESCE(public.voice_calls.started_at,EXCLUDED.started_at),
  ended_at=COALESCE(EXCLUDED.ended_at,public.voice_calls.ended_at),
  duration_seconds=GREATEST(public.voice_calls.duration_seconds,EXCLUDED.duration_seconds),
  transcript=COALESCE(EXCLUDED.transcript,public.voice_calls.transcript),
  summary=COALESCE(EXCLUDED.summary,public.voice_calls.summary),
  sentiment=COALESCE(EXCLUDED.sentiment,public.voice_calls.sentiment),
  recording_url=COALESCE(EXCLUDED.recording_url,public.voice_calls.recording_url),
  outcome=COALESCE(EXCLUDED.outcome,public.voice_calls.outcome),
  metadata=public.voice_calls.metadata || EXCLUDED.metadata;
 RETURN true;
END $function$
;

CREATE OR REPLACE FUNCTION public.ingest_whatsapp_webhook(p_phone_number_id text, p_event_id text, p_event_type text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_workspace_id uuid; v_channel_account_id uuid; v_agent_id uuid; v_event_id uuid;
BEGIN
 SELECT ca.workspace_id,ca.id,ac.agent_id INTO v_workspace_id,v_channel_account_id,v_agent_id
 FROM public.channel_accounts ca
 LEFT JOIN public.agent_channels ac ON ac.workspace_id=ca.workspace_id AND ac.channel_account_id=ca.id AND ac.is_enabled=true
 LEFT JOIN public.agents a ON a.workspace_id=ac.workspace_id AND a.id=ac.agent_id AND a.status='active'
 WHERE ca.channel='whatsapp' AND ca.external_account_id=p_phone_number_id AND ca.status='connected'
 ORDER BY a.created_at DESC NULLS LAST LIMIT 1;
 IF v_workspace_id IS NULL THEN RETURN jsonb_build_object('accepted',false,'reason','unmapped_account'); END IF;
 INSERT INTO public.webhook_events(workspace_id,provider,external_event_id,event_type,payload,status)
 VALUES(v_workspace_id,'whatsapp',p_event_id,p_event_type,COALESCE(p_payload,'{}'::jsonb),'received')
 ON CONFLICT(provider,external_event_id) DO NOTHING RETURNING id INTO v_event_id;
 IF v_event_id IS NULL THEN RETURN jsonb_build_object('accepted',true,'duplicate',true); END IF;
 RETURN jsonb_build_object('accepted',true,'duplicate',false,'workspace_id',v_workspace_id,'channel_account_id',v_channel_account_id,'agent_id',v_agent_id,'event_id',v_event_id);
END; $function$
;

CREATE OR REPLACE FUNCTION public.run_due_reports()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE s record; n integer:=0; pstart timestamptz; pend timestamptz; report jsonb;
BEGIN
 pend:=now();
 FOR s IN SELECT * FROM public.report_schedules WHERE enabled=true AND next_run_at<=pend ORDER BY next_run_at LOOP
  pstart:=COALESCE(s.last_run_at,CASE s.frequency WHEN 'daily' THEN pend-interval '1 day' WHEN 'weekly' THEN pend-interval '7 days' ELSE pend-interval '1 month' END);
  SELECT jsonb_build_object(
   'period',jsonb_build_object('start',pstart,'end',pend),
   'tasks',COALESCE((SELECT jsonb_agg(jsonb_build_object('status',q.status,'count',q.cnt)) FROM (SELECT status,count(*)::integer cnt FROM public.business_tasks WHERE workspace_id=s.workspace_id AND created_at BETWEEN pstart AND pend GROUP BY status) q),'[]'::jsonb),
   'appointments',COALESCE((SELECT jsonb_agg(jsonb_build_object('status',q.status,'count',q.cnt)) FROM (SELECT status,count(*)::integer cnt FROM public.appointments WHERE workspace_id=s.workspace_id AND starts_at BETWEEN pstart AND pend GROUP BY status) q),'[]'::jsonb),
   'calls',COALESCE((SELECT jsonb_agg(jsonb_build_object('status',q.status,'count',q.cnt,'duration_seconds',q.seconds)) FROM (SELECT status,count(*)::integer cnt,coalesce(sum(duration_seconds),0)::integer seconds FROM public.voice_calls WHERE workspace_id=s.workspace_id AND created_at BETWEEN pstart AND pend GROUP BY status) q),'[]'::jsonb),
   'call_summaries',COALESCE((SELECT jsonb_agg(jsonb_build_object('number',q.to_number,'summary',q.summary,'duration_seconds',q.duration_seconds) ORDER BY q.created_at DESC) FROM (SELECT to_number,summary,duration_seconds,created_at FROM public.voice_calls WHERE workspace_id=s.workspace_id AND created_at BETWEEN pstart AND pend AND summary IS NOT NULL ORDER BY created_at DESC LIMIT 20) q),'[]'::jsonb),
   'orders',COALESCE((SELECT jsonb_agg(jsonb_build_object('status',q.status,'count',q.cnt,'revenue_minor',q.revenue,'currency',q.currency)) FROM (SELECT status,count(*)::integer cnt,coalesce(sum(total_minor),0)::bigint revenue,currency FROM public.orders WHERE workspace_id=s.workspace_id AND created_at BETWEEN pstart AND pend GROUP BY status,currency) q),'[]'::jsonb),
   'conversations', (SELECT count(*)::integer FROM public.conversations WHERE workspace_id=s.workspace_id AND created_at BETWEEN pstart AND pend)
  ) INTO report;
  INSERT INTO public.report_runs(workspace_id,schedule_id,report_type,period_start,period_end,report_data)
  VALUES(s.workspace_id,s.id,s.report_type,pstart,pend,report);
  UPDATE public.report_schedules SET last_run_at=pend,next_run_at=CASE s.frequency WHEN 'daily' THEN pend+interval '1 day' WHEN 'weekly' THEN pend+interval '7 days' ELSE pend+interval '1 month' END,updated_at=pend WHERE id=s.id AND workspace_id=s.workspace_id;
  n:=n+1;
 END LOOP;
 RETURN n;
END $function$
;

GRANT USAGE ON SCHEMA public TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."activity_events" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."agent_channels" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."agent_knowledge" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."agent_knowledge_chunks" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."agent_tools" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."agent_versions" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."agents" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."appointments" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."audit_logs" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."business_tasks" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."channel_accounts" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."channel_credentials" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."contacts" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."conversations" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."handoffs" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."integrations" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."invitations" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."messages" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."order_items" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."orders" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."plans" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."products" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."profiles" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."report_runs" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."report_schedules" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."subscriptions" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."usage_records" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."voice_calls" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."webhook_events" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."workflow_runs" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."workflows" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."workspace_members" TO aiw_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."workspaces" TO aiw_app;

GRANT EXECUTE ON FUNCTION public."bootstrap_workspace"(p_user_id uuid, p_email text, p_full_name text) TO aiw_app;

GRANT EXECUTE ON FUNCTION public."get_whatsapp_channel_context"(p_phone_number_id text) TO aiw_app;

GRANT EXECUTE ON FUNCTION public."get_whatsapp_channel_secret"(p_phone_number_id text) TO aiw_app;

GRANT EXECUTE ON FUNCTION public."ingest_retell_call_event"(p_event jsonb) TO aiw_app;

GRANT EXECUTE ON FUNCTION public."ingest_whatsapp_webhook"(p_phone_number_id text, p_event_id text, p_event_type text, p_payload jsonb) TO aiw_app;

GRANT EXECUTE ON FUNCTION public."run_due_reports"() TO aiw_app;
