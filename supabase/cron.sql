-- Scheduler for the Vercel deployment. Run AFTER schema.sql, in the Supabase SQL editor.
--
-- Vercel functions have no background timers and its free plan only offers daily
-- cron, so Supabase (pg_cron + pg_net, both on the free plan) calls the backend.
--
-- FIRST store the two values below. Run this once, with your own values, and do
-- not save them into this file:
--
--   select vault.create_secret('https://YOUR-BACKEND.vercel.app', 'beast_backend_url');
--   select vault.create_secret('THE SAME VALUE AS CRON_SECRET ON VERCEL', 'beast_cron_secret');
--
-- Safe to run again: scheduling a job under an existing name replaces it.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- In its own schema: `public` is exposed through the API, and this reads secrets.
create schema if not exists beast_private;
revoke all on schema beast_private from public;

create or replace function beast_private.run_job(job text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  base text := (select decrypted_secret from vault.decrypted_secrets where name = 'beast_backend_url');
  secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'beast_cron_secret');
begin
  if base is null or secret is null then
    raise exception 'store beast_backend_url and beast_cron_secret in Vault first (see the top of cron.sql)';
  end if;
  return net.http_post(
    url := rtrim(base, '/') || '/api/cron/' || job,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 290000
  );
end $$;
revoke all on function beast_private.run_job(text) from public;

-- Each job holds a lease while it runs, so a slow run is skipped, never doubled.
select cron.schedule('beast-signals',  '* * * * *',           $$select beast_private.run_job('signals')$$);
select cron.schedule('beast-flow',     '* * * * *',           $$select beast_private.run_job('flow')$$);
select cron.schedule('beast-positions','* * * * *',           $$select beast_private.run_job('positions')$$);
select cron.schedule('beast-arbitrage','1-59/2 * * * *',      $$select beast_private.run_job('arbitrage')$$);
select cron.schedule('beast-poll',     '*/2 * * * *',         $$select beast_private.run_job('poll')$$);
select cron.schedule('beast-dex',      '3-59/10 * * * *',     $$select beast_private.run_job('dex')$$);
select cron.schedule('beast-autoexec', '7-59/10 * * * *',     $$select beast_private.run_job('autoexec')$$);
select cron.schedule('beast-daily',    '0 8 * * *',           $$select beast_private.run_job('daily')$$);
select cron.schedule('beast-improve',  '17 */6 * * *',        $$select beast_private.run_job('improve')$$);

select cron.schedule('beast-wallets',  '*/2 * * * *',        $$select beast_private.run_job('wallets')$$);
select cron.schedule('beast-ideas',    '30 21 * * *',         $$select beast_private.run_job('ideas')$$);

-- The free plan holds 500 MB. Pool payloads are by far the largest rows, so they
-- are slimmed first. The rest stays two weeks: the weekly training reads it, and keeps
-- what it learned from it outside the database.
create or replace function beast_private.prune() returns void
language sql set search_path = '' as $$
  update public.dex_snapshots set raw = null where raw is not null and ts < now() - interval '2 days';
  delete from public.dex_snapshots   where ts < now() - interval '14 days';
  delete from public.money_movements where ts < now() - interval '7 days';
  delete from public.whale_flows     where ts < now() - interval '30 days';
  -- What the strategies learn from. A year is far more than they read back.
  delete from public.lab_trades      where status = 'settled' and settled_at < now() - interval '1 year';
  delete from public.raw_signals     where created_at < now() - interval '30 days';
  delete from public.ai_signals      where created_at < now() - interval '90 days' and order_id is null;
  delete from public.research_logs   where created_at < now() - interval '30 days';
  delete from cron.job_run_details   where end_time < now() - interval '3 days';
$$;
revoke all on function beast_private.prune() from public;
select cron.schedule('beast-prune', '41 3 * * *', $$select beast_private.prune()$$);

-- To check:  select jobname, status, return_message, start_time from cron.job_run_details d join cron.job j using (jobid) order by start_time desc limit 20;
--            select id, status_code, left(content::text, 200) from net._http_response order by id desc limit 20;
-- To stop:   select cron.unschedule('beast-poll');
