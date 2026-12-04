import posthog from 'posthog-js';

import { SocleAnalytics } from '@/components/socle/analytics-provider';
import './globals.css';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-background text-foreground">
        <SocleAnalytics capture={(event, props, opts) => posthog.capture(event, props, opts)} />
        <header>
          <a href="/" data-track="nav_link_clicked" data-track-target="home" data-track-location="header">Acme</a>
          <a href="/pricing">Pricing</a>
        </header>
        {children}
      </body>
    </html>
  );
}
