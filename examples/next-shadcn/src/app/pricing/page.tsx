'use client';
import posthog from 'posthog-js';

import { Button } from '@/components/socle/button';

export default function Pricing() {
  return (
    <main className="bg-brand">
      <Button cta="buy_pro" location="pricing_plan" onClick={() => fetch('/api/checkout', { method: 'POST' })}>Buy Pro</Button>
      <button className="rounded-[10px] bg-[#ff6600]" onClick={() => posthog.capture('checkout_started', { plan: 'team' })}>Talk to sales</button>
    </main>
  );
}
