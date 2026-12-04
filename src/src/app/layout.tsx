import "./globals.css";
import type { Metadata } from "next";
import { getPublicSiteUrl } from "@/lib/seo";

const siteUrl = getPublicSiteUrl();
export const metadata: Metadata = {
  ...(siteUrl ? { metadataBase: siteUrl } : {}),
  title: {
    default: "AI Workforce | AI Employees for Business",
    template: "%s | AI Workforce",
  },
  description: "Create and coordinate AI employees for customer support, sales follow-up and business operations in one connected workspace.",
  applicationName: "AI Workforce",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
