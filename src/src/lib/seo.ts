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
  return {
    title: input.title,
    description: input.description,
    keywords: input.keywords,
    ...(siteUrl ? { alternates: { canonical: new URL(input.path, siteUrl).toString() } } : {}),
    openGraph: {
      type: "website",
      title: input.title,
      description: input.description,
      ...(siteUrl ? { url: new URL(input.path, siteUrl).toString() } : {}),
      siteName: "AI Workforce",
    },
    robots: { index: true, follow: true },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description: input.description,
    },
  };
}
