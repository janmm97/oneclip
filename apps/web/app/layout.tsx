import type { Metadata, Viewport } from "next";

import { Shell } from "@/components/shell";
import { themeBootScript } from "@/lib/theme";
import "./globals.css";


export const metadata: Metadata = {
  title: "OneClip · Local AI video clipper and editor",
  robots: { index: false, follow: false },
  description: "Local AI video clipper: finds the strongest hooks in your video and renders vertical clips on your machine.",
};

export const viewport: Viewport = { viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-theme is set before paint by themeBootScript, so React sees a different attribute than the server sent.
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body className="min-h-dvh font-sans text-fg antialiased">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
