"use client";

import { useEffect, useState } from "react";

export default function WorkspaceIdentity() {
  const [workspace, setWorkspace] = useState<any>(null);
  useEffect(() => {
    let active = true;
    void fetch("/api/workspace", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (active && data?.workspace) setWorkspace(data.workspace); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);
  const name = workspace?.name || "Workspace";
  return (
    <a className="workspace-switch" href="/workforce/settings" aria-label="Open workspace settings">
      <span className="workspace-avatar">{name.slice(0,1).toUpperCase()}</span>
      <span><b>{name}</b><small>{workspace?.plan_key || "Business workspace"}</small></span>
    </a>
  );
}
