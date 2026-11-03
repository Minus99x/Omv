// Independent trigger only. GitHub retains all engineering and verification gates.
// Cloudflare cron: 11,26,41,56 * * * * (UTC).
const SLOTS = new Set([11, 26, 41, 56]);
const REPO = 'Minus99x/Omv';
const WORKFLOW = 'omegavault-hourly-engineering.yml';

export function validateSlot(scheduledTime) {
  const date = new Date(scheduledTime);
  if (!Number.isFinite(date.getTime()) || date.getUTCSeconds() !== 0 ||
      !SLOTS.has(date.getUTCMinutes())) {
    throw new Error('Refusing dispatch outside approved UTC schedule slots');
  }
  return date.toISOString();
}

export async function dispatch(env, scheduledTime, fetcher = fetch) {
  const slot = validateSlot(scheduledTime);
  if (!env.GITHUB_DISPATCH_TOKEN) throw new Error('Missing GITHUB_DISPATCH_TOKEN');
  const url = `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`;
  const response = await fetcher(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'omegavault-independent-scheduler'
    },
    body: JSON.stringify({ ref: 'main' })
  });
  if (response.status !== 204) {
    // Never log the token or a raw API response that could contain credentials.
    throw new Error(`GitHub dispatch failed: HTTP ${response.status} for slot ${slot}`);
  }
  console.log(`GitHub accepted dispatch for scheduled UTC slot ${slot}; verify run receipt separately`);
  return slot;
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(dispatch(env, controller.scheduledTime));
  }
};
