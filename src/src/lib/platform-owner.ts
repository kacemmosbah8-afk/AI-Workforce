type PlatformOwnerIdentity = {
  id?: string | null;
  email?: string | null;
  emailVerified?: boolean;
};

export function isPlatformOwner(
  user: PlatformOwnerIdentity | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!user?.id) return false;

  const ownerIds = (env.AIW_PLATFORM_OWNER_USER_IDS || "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  const ownerEmails = (env.AIW_PLATFORM_OWNER_EMAILS || "")
    .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);

  return ownerIds.includes(user.id) ||
    Boolean(user.email && user.emailVerified === true && ownerEmails.includes(user.email.toLowerCase()));
}
