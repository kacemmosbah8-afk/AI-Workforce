-- Prevent overlapping scheduled-report workers from generating duplicate runs.
-- The schedule row lock is held until the caller's transaction commits.
BEGIN;

CREATE INDEX IF NOT EXISTS idx_report_schedules_due
  ON public.report_schedules(next_run_at, id)
  WHERE enabled = true AND next_run_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.run_due_reports()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  s record;
  n integer := 0;
  pstart timestamptz;
  pend timestamptz;
  report jsonb;
BEGIN
  pend := clock_timestamp();

  FOR s IN
    SELECT *
      FROM public.report_schedules
     WHERE enabled = true
       AND next_run_at IS NOT NULL
       AND next_run_at <= pend
     ORDER BY next_run_at, id
     FOR UPDATE SKIP LOCKED
  LOOP
    pstart := COALESCE(
      s.last_run_at,
      CASE s.frequency
        WHEN 'daily' THEN pend - interval '1 day'
        WHEN 'weekly' THEN pend - interval '7 days'
        ELSE pend - interval '1 month'
      END
    );

    SELECT jsonb_build_object(
      'period', jsonb_build_object('start', pstart, 'end', pend),
      'tasks', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('status', q.status, 'count', q.cnt))
          FROM (
            SELECT status, count(*)::integer AS cnt
              FROM public.business_tasks
             WHERE workspace_id = s.workspace_id
               AND created_at BETWEEN pstart AND pend
             GROUP BY status
          ) q
      ), '[]'::jsonb),
      'appointments', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('status', q.status, 'count', q.cnt))
          FROM (
            SELECT status, count(*)::integer AS cnt
              FROM public.appointments
             WHERE workspace_id = s.workspace_id
               AND starts_at BETWEEN pstart AND pend
             GROUP BY status
          ) q
      ), '[]'::jsonb),
      'calls', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'status', q.status, 'count', q.cnt, 'duration_seconds', q.seconds
        ))
          FROM (
            SELECT status, count(*)::integer AS cnt,
                   coalesce(sum(duration_seconds), 0)::integer AS seconds
              FROM public.voice_calls
             WHERE workspace_id = s.workspace_id
               AND created_at BETWEEN pstart AND pend
             GROUP BY status
          ) q
      ), '[]'::jsonb),
      'call_summaries', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'number', q.to_number, 'summary', q.summary,
          'duration_seconds', q.duration_seconds
        ) ORDER BY q.created_at DESC)
          FROM (
            SELECT to_number, summary, duration_seconds, created_at
              FROM public.voice_calls
             WHERE workspace_id = s.workspace_id
               AND created_at BETWEEN pstart AND pend
               AND summary IS NOT NULL
             ORDER BY created_at DESC
             LIMIT 20
          ) q
      ), '[]'::jsonb),
      'orders', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'status', q.status, 'count', q.cnt,
          'revenue_minor', q.revenue, 'currency', q.currency
        ))
          FROM (
            SELECT status, count(*)::integer AS cnt,
                   coalesce(sum(total_minor), 0)::bigint AS revenue,
                   currency
              FROM public.orders
             WHERE workspace_id = s.workspace_id
               AND created_at BETWEEN pstart AND pend
             GROUP BY status, currency
          ) q
      ), '[]'::jsonb),
      'conversations', (
        SELECT count(*)::integer
          FROM public.conversations
         WHERE workspace_id = s.workspace_id
           AND created_at BETWEEN pstart AND pend
      )
    ) INTO report;

    INSERT INTO public.report_runs
      (workspace_id, schedule_id, report_type, period_start, period_end, report_data)
    VALUES
      (s.workspace_id, s.id, s.report_type, pstart, pend, report);

    UPDATE public.report_schedules
       SET last_run_at = pend,
           next_run_at = CASE s.frequency
             WHEN 'daily' THEN pend + interval '1 day'
             WHEN 'weekly' THEN pend + interval '7 days'
             ELSE pend + interval '1 month'
           END,
           updated_at = pend
     WHERE id = s.id
       AND workspace_id = s.workspace_id;

    n := n + 1;
  END LOOP;

  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.run_due_reports() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_due_reports() TO aiw_app;

COMMIT;
