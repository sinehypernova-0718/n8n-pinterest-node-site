import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Navigation } from "@/components/navigation/Navigation";
import { Footer } from "@/components/footer/Footer";
import { project } from "@/lib/metadata";

const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-sans",
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});
const interTight = localFont({
  src: "./fonts/inter-tight-latin-wght-normal.woff2",
  weight: "300 700",
  style: "normal",
  variable: "--font-display",
  display: "swap",
  fallback: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
});
const jetbrains = localFont({
  src: "./fonts/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  style: "normal",
  variable: "--font-mono",
  display: "swap",
  fallback: ["ui-monospace", "SF Mono", "Menlo", "monospace"],
});

export const metadata: Metadata = {
  metadataBase: project.siteUrl ? new URL(project.siteUrl) : undefined,
  title: { default: `${project.name} — ${project.tagline}`, template: `%s — ${project.name}` },
  description: project.description,
  keywords: ["n8n", "pinterest", "n8n community node", "pinterest api", "workflow automation"],
  authors: [{ name: project.author }],
  creator: project.author,
  openGraph: { type: "website", title: `${project.name} — ${project.tagline}`, description: project.description, siteName: project.name, locale: "en_US" },
  twitter: { card: "summary_large_image", title: `${project.name} — ${project.tagline}`, description: project.description },
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${jetbrains.variable}`}>
      <body className="min-h-screen bg-background font-sans antialiased">
        <div className="relative flex min-h-screen flex-col">
          <Navigation />
          <main className="flex-1">{children}</main>
          <Footer />
        </div>
      </body>
    </html>
  );
}
