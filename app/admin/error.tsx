"use client";

import { useEffect } from "react";
import { trackStreetEvent } from "@/components/analytics-tracker";
import { EmptyState, LinkButton } from "@/components/admin/ui";

// Admin-aware error boundary. Catches anything thrown while rendering a page
// or layout below app/admin/layout.tsx -- the sidebar/top bar in that layout
// keep rendering around this (error boundaries don't swallow their own
// segment's layout), so a crash never drops back to the generic storefront
// error screen in app/error.tsx.
//
// React render-time errors like this one were previously only
// console.error'd and never reached the tracking pipeline -- the existing
// window.onerror / unhandledrejection listeners in analytics-tracker.tsx
// only catch errors outside React's render cycle. Reusing the same
// trackStreetEvent -> /api/analytics -> site_events path (event_type
// "admin_render_error") means this shows up for free in the admin's own
// Analytics "JS/resource errors" table and in the technical-errors alert
// rule, once that rule's event_type filter is extended to include it.
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("Street admin: unhandled page error", error);
    void trackStreetEvent("admin_render_error", {
      sourceComponent: "admin",
      metadata: {
        message: error.message.slice(0, 500),
        digest: error.digest,
        stack: error.stack?.slice(0, 2000),
      },
    });
  }, [error]);

  return (
    <EmptyState
      title="Something broke on this page"
      action={
        <div className="u-row-12 u-mt-16">
          <button type="button" className="adm-btn" onClick={reset}>Try again</button>
          <LinkButton href="/admin" variant="secondary">Go to admin home</LinkButton>
        </div>
      }
    >
      That&rsquo;s on us, not you. This has already been logged. Try again, or head back to the admin home.
    </EmptyState>
  );
}
