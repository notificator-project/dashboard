-- Prevent one account from claiming another account's Webflow site.
begin;

drop index if exists public.webflow_integrations_user_site_idx;
create unique index webflow_integrations_site_idx
  on public.webflow_integrations (webflow_site_id)
  where webflow_site_id is not null;

drop policy if exists "Owners manage Webflow integrations" on public.webflow_integrations;
create policy "Owners manage Webflow integrations" on public.webflow_integrations
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (
      api_key_id is null
      or exists (
        select 1
        from public.api_keys api_key
        where api_key.id = webflow_integrations.api_key_id
          and api_key.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "Owners manage Webflow scenarios" on public.webflow_scenarios;
create policy "Owners manage Webflow scenarios" on public.webflow_scenarios
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.webflow_integrations integration
      where integration.id = webflow_scenarios.integration_id
        and integration.user_id = (select auth.uid())
    )
  );

commit;
