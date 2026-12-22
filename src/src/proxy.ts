import { auth } from "@/lib/auth/server";

export default auth.middleware({
  loginUrl: "/auth/sign-in",
  publicRoutes: [
    "/",
    "/ai-employee-platform",
    "/ai-customer-service",
    "/ai-receptionist",
    "/ai-appointment-booking",
    "/whatsapp-ai",
    "/ai-ecommerce",
    "/ai-sales-automation",
    "/ai-phone-agent",
    "/resources",
    "/chat",
    "/invite/accept",
    "/sitemap.xml",
    "/robots.txt",
    "/auth/sign-in",
    "/auth/sign-up",
    "/auth/verify-email",
  ],
});

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico).*)"],
};
