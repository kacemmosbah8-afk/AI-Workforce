import { PoolClient } from "pg";
import { getAuthSession } from "@/lib/auth/server";
import { withWorkspace } from "@/lib/db";

export async function tenant<T>(
  fn: (client: PoolClient, workspaceId: string) => Promise<T>
): Promise<T | null> {
  const { data } = await getAuthSession();
  const user = data?.user;
  if (!user?.id || !user.email) return null;

  return withWorkspace(
    {
      id: user.id,
      email: user.email,
      name: user.name ?? null,
    },
    fn
  );
}
