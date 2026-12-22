import type { Metadata } from "next";

export function getPublicSiteUrl(): URL | null {
  const raw = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_BASE_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return new URL(url.origin);
  } catch {
    return null;
  }
}

export function pageMetadata(input: {
  title: string;
  description: string;
  path: string;
  keywords: string[];
}): Metadata {
  const siteUrl = getPublicSiteUrl();
  const canonical = siteUrl ? new URL(input.path, siteUrl).toString() : undefined;
  const verification = process.env.GOOGLE_SITE_VERIFICATION?.trim();
  return {
    title: input.title,
    description: input.description,
    keywords: input.keywords,
    ...(canonical ? { alternates: { canonical } } : {}),
    ...(verification ? { verification: { google: verification } } : {}),
    openGraph: {
      type: "website",
      title: input.title,
      description: input.description,
      ...(canonical ? { url: canonical } : {}),
      siteName: "AI Workforce",
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
    },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description: input.description,
    },
  };
}
