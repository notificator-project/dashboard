const webflowApi = 'https://api.webflow.com/v2';

type WebflowSite = { id?: string; displayName?: string; name?: string };

async function readError(response: Response) {
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { message?: string; error?: string };
    return body.message || body.error || `Webflow returned ${response.status}.`;
  } catch {
    return text || `Webflow returned ${response.status}.`;
  }
}

/** Verify that an OAuth token can access the requested site. */
export async function verifyWebflowSite(accessToken: string, siteId: string) {
  const response = await fetch(`${webflowApi}/sites/${encodeURIComponent(siteId)}`, {
    headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return { ok: false as const, error: await readError(response) };
  const site = (await response.json()) as WebflowSite;
  if (site.id !== siteId) return { ok: false as const, error: 'Webflow returned a different site.' };
  return { ok: true as const, site };
}

/** Remove a webhook from Webflow. A 404 is treated as already removed. */
export async function deleteWebflowWebhook(accessToken: string, siteId: string, webhookId: string) {
  const response = await fetch(`${webflowApi}/sites/${encodeURIComponent(siteId)}/webhooks/${encodeURIComponent(webhookId)}`, {
    method: 'DELETE',
    headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` },
  });
  if (response.ok || response.status === 404) return { ok: true as const };
  return { ok: false as const, error: await readError(response) };
}
