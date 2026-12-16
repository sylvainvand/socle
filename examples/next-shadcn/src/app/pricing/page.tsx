'use client';
import posthog from 'posthog-js';

import { Button } from '@/components/socle/button';

export default function Pricing() {
  return (
    <main className="bg-brand">
      {/* socle-ignore untracked-element: anchor to the plans on the same page */}
      <a href="#plans">See the plans</a>
      <Button cta="buy_pro" location="pricing_plan" onClick={() => fetch('/api/checkout', { method: 'POST' })}>Buy Pro</Button>
      <button className="rounded-[10px] bg-[#ff6600]" onClick={() => posthog.capture('checkout_started', { plan: 'team' })}>Talk to sales</button>
    </main>
  );
}
