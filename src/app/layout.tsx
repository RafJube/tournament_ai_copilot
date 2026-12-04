import type { Metadata } from "next";
import { Suspense } from "react";
import { Barlow, Barlow_Condensed, Geist_Mono } from "next/font/google";
import { SiteHeader } from "@/components/site-header";
import { brandCss } from "@/lib/platform/schema";
import { loadPlatformSettings } from "@/lib/platform/settings";
import "./globals.css";

// Scoreboard look: Barlow for text, Barlow Condensed for titles, times and scores
const barlow = Barlow({ variable: "--font-geist-sans", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const barlowCondensed = Barlow_Condensed({ variable: "--font-barlow-condensed", subsets: ["latin"], weight: ["600", "700", "800"] });

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Tournament AI Copilot",
  description: "Moins de gestion, plus de sport.",
};

// Applies the saved theme (else the system preference) before first paint to avoid a flash.
const themeScript = `try{var s=localStorage.getItem("theme");var d=s?s==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d)}catch(e){}`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const { brandColor } = await loadPlatformSettings(); // the dominant colour, set in Admin > Config (cached)
  return (
    <html
      lang="fr"
      suppressHydrationWarning
      className={`${barlow.variable} ${barlowCondensed.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <style dangerouslySetInnerHTML={{ __html: brandCss(brandColor) }} />
      </head>
      <body className="min-h-full flex flex-col">
        {/* language and session are request data: they must be read under <Suspense> (Cache Components) */}
        <Suspense fallback={<div className="h-[53px] border-b" />}>
          <SiteHeader />
        </Suspense>
        <Suspense fallback={null}>{children}</Suspense>
      </body>
    </html>
  );
}
