"use client";

import { Brand } from "@/components/ui";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="error-page">
      <Brand />
      <div className="empty large">
        <h1>Something went wrong.</h1>
        <p>We couldn't load the board. Check the connection and try again. Your listings are not changed.</p>
        <button className="button primary" onClick={reset}>
          Try again
        </button>
      </div>
    </main>
  );
}
