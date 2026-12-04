import { PostHog } from 'posthog-node';

const posthog = new PostHog(process.env.POSTHOG_KEY ?? '');

export async function POST() {
  // …create the checkout session, then, once the payment provider confirms:
  posthog.capture({ distinctId: 'user_123', event: 'subscription_started', properties: { plan: 'pro', amount: 29 } });
  return Response.json({ ok: true });
}
