import type { MetadataRoute } from "next";
import { getPublicSiteUrl } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getPublicSiteUrl();
  if (!siteUrl) return [];
  const paths = [
    "/",
    "/ai-employee-platform",
    "/ai-customer-service",
    "/ai-ecommerce",
    "/ai-sales-automation",
    "/ai-phone-agent",
    "/resources",
    "/resources/ai-employees-for-small-business",
    "/resources/customer-support-automation",
    "/resources/ai-agents-vs-ai-employees",
  ];
  return paths.map((path) => ({
    url: new URL(path, siteUrl).toString(),
    lastModified: new Date(),
    changeFrequency: path === "/" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : 0.8,
  }));
}
