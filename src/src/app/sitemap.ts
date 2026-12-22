import type { MetadataRoute } from "next";
import { getPublicSiteUrl } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getPublicSiteUrl();
  if (!siteUrl) return [];

  const entries: Array<{ path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"] }> = [
    { path: "/", priority: 1, changeFrequency: "weekly" },
    { path: "/ai-employee-platform", priority: 0.9, changeFrequency: "monthly" },
    { path: "/ai-customer-service", priority: 0.9, changeFrequency: "monthly" },
    { path: "/ai-receptionist", priority: 0.9, changeFrequency: "monthly" },
    { path: "/ai-appointment-booking", priority: 0.9, changeFrequency: "monthly" },
    { path: "/whatsapp-ai", priority: 0.9, changeFrequency: "monthly" },
    { path: "/ai-ecommerce", priority: 0.8, changeFrequency: "monthly" },
    { path: "/ai-sales-automation", priority: 0.8, changeFrequency: "monthly" },
    { path: "/ai-phone-agent", priority: 0.8, changeFrequency: "monthly" },
    { path: "/resources", priority: 0.7, changeFrequency: "weekly" },
    { path: "/resources/ai-employees-for-small-business", priority: 0.7, changeFrequency: "monthly" },
    { path: "/resources/customer-support-automation", priority: 0.7, changeFrequency: "monthly" },
    { path: "/resources/ai-agents-vs-ai-employees", priority: 0.7, changeFrequency: "monthly" },
  ];

  return entries.map(({ path, priority, changeFrequency }) => ({
    url: new URL(path, siteUrl).toString(),
    changeFrequency,
    priority,
  }));
}
