import "./globals.css";
import type { Metadata } from "next";
import { getPublicSiteUrl } from "@/lib/seo";

const siteUrl = getPublicSiteUrl();
export const metadata: Metadata = {
  ...(siteUrl ? { metadataBase: siteUrl } : {}),
  title: {
    default: "AI Employees for Business",
    template: "%s | AI Workforce",
  },
  description: "Create and coordinate AI employees for customer support, sales follow-up and business operations in one connected workspace.",
  applicationName: "AI Workforce",
  robots: { index: false, follow: false },
};

const structuredData = siteUrl ? {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": new URL("/#organization", siteUrl).toString(),
      name: "AI Workforce",
      url: siteUrl.toString(),
    },
    {
      "@type": "SoftwareApplication",
      "@id": new URL("/#software", siteUrl).toString(),
      name: "AI Workforce",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: siteUrl.toString(),
      description: "A workspace for coordinating AI employees across customer support, sales follow-up and business operations.",
      publisher: { "@id": new URL("/#organization", siteUrl).toString() },
    },
  ],
} : null;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = structuredData ? JSON.stringify(structuredData).replace(/</g, "\\u003c") : "";
  return (
    <html lang="en">
      <body>
        {children}
        {structuredData ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} /> : null}
      </body>
    </html>
  );
}
