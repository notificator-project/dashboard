import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { decryptWebflowSecret } from '@/lib/webflow/crypto';
import { deleteWebflowWebhook, verifyWebflowSite } from '@/lib/webflow/api';

async function currentClient() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function GET() {
  const { supabase, user } = await currentClient();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data: integrations, error } = await supabase
    .from('webflow_integrations')
    .select('id, webflow_site_id, webflow_site_name, api_key_id, status, created_at, updated_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
  if (error) return NextResponse.json({ error: 'Unable to load integrations.' }, { status: 500 });
  const { data: scenarios } = await supabase
    .from('webflow_scenarios')
    .select('id, integration_id, name, trigger_type, webhook_id, form_name, title_template, body_template, severity, enabled, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
  const scenarioMap = new Map<string, NonNullable<typeof scenarios>>();
  for (const scenario of scenarios || []) {
    const current = scenarioMap.get(scenario.integration_id) || [];
    current.push(scenario);
    scenarioMap.set(scenario.integration_id, current);
  }
  return NextResponse.json({ integrations: (integrations || []).map((integration) => ({ ...integration, webflow_scenarios: scenarioMap.get(integration.id) || [] })) }, { headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: Request) {
  const { supabase, user } = await currentClient();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json()) as Record<string, unknown>;
  const sourceIntegrationId = typeof body.sourceIntegrationId === 'string' ? body.sourceIntegrationId : '';
  const siteId = typeof body.siteId === 'string' ? body.siteId.trim() : '';
  const siteName = typeof body.siteName === 'string' ? body.siteName.trim() : '';
  const apiKeyId = typeof body.apiKeyId === 'string' ? body.apiKeyId.trim() : '';
  if (!sourceIntegrationId || !siteId || !apiKeyId) return NextResponse.json({ error: 'Choose a Webflow site and API key.' }, { status: 400 });
  const [{ data: source }, { data: apiKey }] = await Promise.all([
    supabase.from('webflow_integrations').select('encrypted_access_token').eq('id', sourceIntegrationId).eq('user_id', user.id).maybeSingle(),
    supabase.from('api_keys').select('id').eq('id', apiKeyId).eq('key_type', 'public_client').eq('user_id', user.id).is('revoked_at', null).maybeSingle(),
  ]);
  if (!source) return NextResponse.json({ error: 'Webflow connection not found.' }, { status: 404 });
  if (!apiKey) return NextResponse.json({ error: 'Choose an active API key owned by this account.' }, { status: 400 });
  const siteCheck = await verifyWebflowSite(decryptWebflowSecret(source.encrypted_access_token), siteId);
  if (!siteCheck.ok) return NextResponse.json({ error: `That Webflow site is not accessible by this connection: ${siteCheck.error}` }, { status: 403 });
  const { data: existing } = await supabase.from('webflow_integrations').select('id').eq('user_id', user.id).eq('webflow_site_id', siteId).maybeSingle();
  const query = existing
    ? supabase.from('webflow_integrations').update({ webflow_site_name: siteName || null, encrypted_access_token: source.encrypted_access_token, api_key_id: apiKeyId, status: 'connected', updated_at: new Date().toISOString() }).eq('id', existing.id)
    : supabase.from('webflow_integrations').insert({ user_id: user.id, webflow_site_id: siteId, webflow_site_name: siteName || null, encrypted_access_token: source.encrypted_access_token, api_key_id: apiKeyId, status: 'connected' });
  const { data, error } = await query.select('id, webflow_site_id, webflow_site_name, api_key_id, status').single();
  if (error || !data) return NextResponse.json({ error: 'Unable to add the Webflow site.' }, { status: 500 });
  return NextResponse.json({ integration: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const { supabase, user } = await currentClient();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json()) as Record<string, unknown>;
  const id = typeof body.id === 'string' ? body.id : '';
  const requestedStatus = typeof body.status === 'string' ? body.status : '';
  if (id && (requestedStatus === 'connected' || requestedStatus === 'disabled')) {
    const { data, error } = await supabase
      .from('webflow_integrations')
      .update({ status: requestedStatus, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', user.id)
      .select('id, webflow_site_id, webflow_site_name, api_key_id, status')
      .maybeSingle();
    if (error || !data) return NextResponse.json({ error: 'Unable to update the Webflow site status.' }, { status: error ? 500 : 404 });
    return NextResponse.json({ integration: data });
  }
  const siteId = typeof body.siteId === 'string' ? body.siteId.trim() : '';
  const siteName = typeof body.siteName === 'string' ? body.siteName.trim() : '';
  const apiKeyId = typeof body.apiKeyId === 'string' ? body.apiKeyId.trim() : '';
  if (!id || !siteId || !apiKeyId) return NextResponse.json({ error: 'Choose a Webflow site and API key.' }, { status: 400 });
  const { data: apiKey } = await supabase
    .from('api_keys')
    .select('id, key_type')
    .eq('id', apiKeyId)
    .eq('key_type', 'public_client')
    .eq('user_id', user.id)
    .is('revoked_at', null)
    .maybeSingle();
  if (!apiKey) return NextResponse.json({ error: 'Choose an active API key owned by this account.' }, { status: 400 });
  const { data: currentIntegration } = await supabase.from('webflow_integrations').select('encrypted_access_token').eq('id', id).eq('user_id', user.id).maybeSingle();
  if (!currentIntegration) return NextResponse.json({ error: 'Webflow site not found.' }, { status: 404 });
  const siteCheck = await verifyWebflowSite(decryptWebflowSecret(currentIntegration.encrypted_access_token), siteId);
  if (!siteCheck.ok) return NextResponse.json({ error: `That Webflow site is not accessible by this connection: ${siteCheck.error}` }, { status: 403 });
  const { data, error } = await supabase
    .from('webflow_integrations')
    .update({ webflow_site_id: siteId, webflow_site_name: siteName || null, api_key_id: apiKeyId, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id, webflow_site_id, webflow_site_name, api_key_id, status')
    .maybeSingle();
  if (error || !data) return NextResponse.json({ error: 'Unable to save the Webflow site.' }, { status: error ? 500 : 404 });
  return NextResponse.json({ integration: data });
}

export async function DELETE(request: Request) {
  const { supabase, user } = await currentClient();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Integration not found.' }, { status: 400 });
  const { data: integration } = await supabase.from('webflow_integrations').select('id, webflow_site_id, encrypted_access_token').eq('id', id).eq('user_id', user.id).maybeSingle();
  if (!integration) return NextResponse.json({ error: 'Integration not found.' }, { status: 404 });
  const { data: primaryScenarios } = await supabase.from('webflow_scenarios').select('id').eq('integration_id', id).eq('user_id', user.id);
  const { data: assignments } = await supabase.from('webflow_scenario_sites').select('webhook_id').eq('integration_id', id);
  const webhookIds = new Set((assignments || []).map((item) => item.webhook_id));
  for (const scenario of primaryScenarios || []) {
    const { data: primary } = await supabase.from('webflow_scenarios').select('webhook_id').eq('id', scenario.id).maybeSingle();
    if (primary?.webhook_id) webhookIds.add(primary.webhook_id);
  }
  if (integration.webflow_site_id && webhookIds.size) {
    const accessToken = decryptWebflowSecret(integration.encrypted_access_token);
    for (const webhookId of webhookIds) {
      const result = await deleteWebflowWebhook(accessToken, integration.webflow_site_id, webhookId);
      if (!result.ok) {
        await supabase.from('webflow_integrations').update({ status: 'disabled', updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.id);
        return NextResponse.json({ error: 'The Webflow webhooks could not be removed. The site was disabled; try disconnecting again.' }, { status: 502 });
      }
    }
  }
  for (const scenario of primaryScenarios || []) {
    const { data: replacement } = await supabase
      .from('webflow_scenario_sites')
      .select('integration_id, webhook_id')
      .eq('scenario_id', scenario.id)
      .neq('integration_id', id)
      .limit(1)
      .maybeSingle();
    if (replacement) {
      await supabase.from('webflow_scenarios').update({ integration_id: replacement.integration_id, webhook_id: replacement.webhook_id, updated_at: new Date().toISOString() }).eq('id', scenario.id).eq('user_id', user.id);
    }
  }
  const { error } = await supabase.from('webflow_integrations').delete().eq('id', id).eq('user_id', user.id);
  if (error) return NextResponse.json({ error: 'Unable to disconnect Webflow.' }, { status: 500 });
  return NextResponse.json({ ok: true });
}
