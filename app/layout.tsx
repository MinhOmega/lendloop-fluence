import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { ConvexClientProvider } from "@/components/providers";
import { appConfig } from "./server-config";
import "./globals.css";

export const metadata: Metadata = {
  title: "LendLoop | Share more, buy less",
  description: "A friendly neighborhood tool-lending board. Borrow what you need. Lend what you don't.",
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {appConfig ? (
          <ClerkProvider publishableKey={appConfig.clerkKey}>
            <ConvexClientProvider url={appConfig.convexUrl}>{children}</ConvexClientProvider>
          </ClerkProvider>
        ) : (
          children
        )}
      </body>
    </html>
  );
}
