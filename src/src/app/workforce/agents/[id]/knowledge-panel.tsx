"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type KnowledgeSource = {
  id: string;
  title: string;
  source_type: string;
  source_url: string | null;
  status: string;
  has_file: boolean;
  chunk_count: number;
  created_at: string;
  metadata: { file_name?: string; size_bytes?: number; character_count?: number; website_page_count?: number; website_source_urls?: string[] };
};

export default function AgentKnowledgePanel({ employeeId }: { employeeId: string }) {
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [sourceType, setSourceType] = useState("text");
  const [sourceUrl, setSourceUrl] = useState("");
  const [content, setContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/knowledge`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load knowledge sources.");
    setSources(data.knowledge || []);
  }, [employeeId]);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load knowledge sources."))
      .finally(() => setLoading(false));
  }, [refresh]);

  async function addSource(event: FormEvent) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      let response: Response;
      if (sourceType === "website") {
        response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/knowledge`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, source_type: "website", source_url: sourceUrl }),
        });
      } else if (file) {
        const form = new FormData();
        form.set("file", file);
        form.set("title", title.trim() || file.name);
        response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/knowledge`, {
          method: "POST",
          body: form,
        });
      } else {
        response = await fetch(`/api/agents/${encodeURIComponent(employeeId)}/knowledge`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, source_type: sourceType, content }),
        });
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not add this knowledge source.");
      setTitle(""); setContent(""); setFile(null); setSourceUrl(""); setSourceType("text");
      const input = document.getElementById(`knowledge-file-${employeeId}`) as HTMLInputElement | null;
      if (input) input.value = "";
      setNotice("Knowledge source added and indexed for this employee.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add this knowledge source.");
    } finally {
      setSaving(false);
    }
  }

  async function removeSource(source: KnowledgeSource) {
    if (!window.confirm(`Remove “${source.title}” from this employee's knowledge?`)) return;
    setDeleting(source.id); setError(""); setNotice("");
    try {
      const response = await fetch(
        `/api/agents/${encodeURIComponent(employeeId)}/knowledge?knowledge_id=${encodeURIComponent(source.id)}`,
        { method: "DELETE" },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not remove this knowledge source.");
      setNotice("Knowledge source removed.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove this knowledge source.");
    } finally {
      setDeleting(null);
    }
  }

  const size = (bytes?: number) => {
    if (!bytes) return "";
    return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  };

  return (
    <section className="agent-knowledge-card">
      <div className="agent-knowledge-head">
        <div>
          <span>COMPANY KNOWLEDGE</span>
          <h3>Knowledge base</h3>
          <p>Give this employee trusted information about your company, products, policies and services. Sources are private to your workspace.</p>
        </div>
        <span className="agent-knowledge-count">{sources.length} source{sources.length === 1 ? "" : "s"}</span>
      </div>

      {error && <p className="agent-knowledge-error" role="alert">{error}</p>}
      {notice && <p className="agent-knowledge-notice" role="status">{notice}</p>}

      <form className="agent-knowledge-form" onSubmit={addSource}>
        <div className="agent-knowledge-form-head">
          <b>Add a source</b>
          <small>Upload PDF, TXT, Markdown, CSV, JSON or HTML (maximum 10 MB), or paste text.</small>
        </div>
        <div className="agent-knowledge-input-grid">
          <label>Source title
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={180} placeholder={file?.name || "e.g. Product catalogue"} />
          </label>
          <label>Source type
            <select value={sourceType} onChange={(event) => setSourceType(event.target.value)} disabled={!!file}>
              <option value="text">Company information</option>
              <option value="faq">Frequently asked questions</option>
              <option value="product_catalog">Product catalogue text</option>
              <option value="website">Import a public website</option>
            </select>
          </label>
        </div>
        {sourceType === "website" && <label>Website URL<input type="url" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} maxLength={2048} placeholder="https://example.com/products" required/><small>Imports up to 10 public HTTPS pages on the same domain (5 MB total). Private networks and unsafe redirects are blocked.</small></label>}
        {sourceType !== "website" && <label className="agent-knowledge-file">
          <span>Document upload</span>
          <input
            id={`knowledge-file-${employeeId}`}
            type="file"
            accept=".pdf,.txt,.md,.csv,.json,.html,.htm,application/pdf,text/plain,text/markdown,text/csv,application/json,text/html"
            onChange={(event) => { setFile(event.target.files?.[0] || null); if (event.target.files?.[0]) setContent(""); }}
            disabled={sourceType === "website"}
          />
          {file && <small>{file.name} · {size(file.size)}</small>}
        </label>}
        {sourceType !== "website" && <label className="agent-knowledge-text">
          Or paste knowledge text
          <textarea value={content} onChange={(event) => { setContent(event.target.value); if (event.target.value) setFile(null); }} rows={5} maxLength={500000} disabled={!!file || sourceType === "website"} placeholder="Paste product details, business policies, FAQs, service information or other trusted context…" />
        </label>}
        <div className="agent-knowledge-submit">
          <small>{sourceType === "website" ? "The platform safely fetches and extracts one public HTTPS page into searchable knowledge." : "Text is split into searchable chunks and made available to this employee at runtime."}</small>
          <button type="submit" disabled={saving || (sourceType === "website" ? !/^https:\/\//i.test(sourceUrl.trim()) : (!file && content.trim().length < 10) || (!!file && file.size > 10 * 1024 * 1024))}>
            {saving ? "Processing…" : "＋ Add to knowledge"}
          </button>
        </div>
      </form>

      <div className="agent-knowledge-list">
        {loading ? <p className="agent-knowledge-empty">Loading knowledge sources…</p> :
          sources.length === 0 ? <p className="agent-knowledge-empty">No knowledge sources yet. Add a document or paste trusted company information above.</p> :
          sources.map((source) => (
            <article className="agent-knowledge-row" key={source.id}>
              <span className="agent-knowledge-file-icon">{source.has_file ? "PDF" : source.source_type === "faq" ? "FAQ" : source.source_type === "website" ? "WEB" : "TXT"}</span>
              <div className="agent-knowledge-copy">
                <strong>{source.title}</strong>
                <small>{source.source_type.replaceAll("_", " ")} · {source.chunk_count} chunks {source.metadata?.size_bytes ? `· ${size(source.metadata.size_bytes)}` : ""}{source.metadata?.website_page_count ? ` · ${source.metadata.website_page_count} pages` : ""}</small>
                {source.source_url && <a href={source.source_url} target="_blank" rel="noopener noreferrer">Open source website ↗</a>}
                <em>{new Date(source.created_at).toLocaleDateString()}</em>
              </div>
              <span className={`agent-knowledge-status ${source.status}`}>{source.status}</span>
              <button type="button" onClick={() => void removeSource(source)} disabled={deleting === source.id}>
                {deleting === source.id ? "Removing…" : "Remove"}
              </button>
            </article>
          ))
        }
      </div>
      <p className="agent-knowledge-footnote">Files are stored in a private Neon Object Storage bucket. The model receives extracted text chunks, not direct access to your storage credentials.</p>
    </section>
  );
}
