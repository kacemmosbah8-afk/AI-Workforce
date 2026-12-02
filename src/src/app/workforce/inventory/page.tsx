"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Product = {
  id: string;
  name: string;
  sku: string | null;
  price_minor: number | string;
  currency: string;
  is_active: boolean;
  track_inventory: boolean;
  stock_quantity: number;
  low_stock_threshold: number;
};
type Movement = {
  id: string;
  product_id: string;
  product_name: string;
  movement_type: string;
  quantity_delta: number;
  reason: string;
  created_at: string;
};

export default function InventoryPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newProduct, setNewProduct] = useState({ name: "", sku: "", price: "", currency: "SAR", stock: "0", threshold: "5" });
  const [adjustment, setAdjustment] = useState({ product_id: "", quantity_delta: "1", reason: "" });

  const refresh = useCallback(async () => {
    const response = await fetch("/api/inventory", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load inventory.");
    setProducts(data.products || []);
    setMovements(data.movements || []);
    setAdjustment((current) => ({ ...current, product_id: current.product_id || data.products?.[0]?.id || "" }));
  }, []);

  useEffect(() => {
    void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load inventory."))
      .finally(() => setLoading(false));
  }, [refresh]);

  async function createProduct(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/products", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newProduct.name, sku: newProduct.sku, price_minor: Math.round(Number(newProduct.price) * 100),
          currency: newProduct.currency, stock_quantity: Number(newProduct.stock),
          low_stock_threshold: Number(newProduct.threshold), track_inventory: true,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create product.");
      setNewProduct({ name: "", sku: "", price: "", currency: "SAR", stock: "0", threshold: "5" });
      setNotice("Product created and inventory tracking enabled.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create product.");
    } finally { setSaving(false); }
  }

  async function enableTracking(product: Product) {
    setError(""); setNotice("");
    try {
      const response = await fetch("/api/inventory", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_id: product.id, enable_tracking: true, initial_stock: 0, low_stock_threshold: product.low_stock_threshold, reason: "Inventory tracking enabled" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not enable inventory tracking.");
      setNotice("Inventory tracking enabled for " + product.name + ". Add its opening stock with an adjustment.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not enable inventory tracking.");
    }
  }

  async function adjustStock(event: FormEvent) {
    event.preventDefault(); setAdjusting(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/inventory", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product_id: adjustment.product_id,
          quantity_delta: Number(adjustment.quantity_delta),
          reason: adjustment.reason,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not adjust stock.");
      setAdjustment((current) => ({ ...current, reason: "", quantity_delta: "1" }));
      setNotice("Stock updated. The movement was recorded in the inventory ledger.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not adjust stock.");
    } finally { setAdjusting(false); }
  }

  const tracked = products.filter((product) => product.track_inventory);
  const lowStock = tracked.filter((product) => product.stock_quantity <= product.low_stock_threshold);
  const totalUnits = tracked.reduce((sum, product) => sum + Number(product.stock_quantity || 0), 0);
  const money = (minor: number | string, currency: string) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(minor) / 100);

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/workforce"><span className="brand-mark">W</span><span>workforce<span className="brand-dot">.</span></span></a>
        <div className="workspace-switch"><span className="workspace-avatar">W</span><span><b>Workspace</b><small>Operations</small></span><span className="chevron">⌄</span></div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav">
          <a href="/workforce"><span>▦</span> Overview</a>
          <a href="/workforce#employees"><span>◈</span> AI employees</a>
          <a href="/workforce/inbox"><span>▤</span> Inbox</a>
          <a href="/workforce/calendar"><span>▦</span> Calendar</a>
          <a href="/workforce/tasks"><span>☑</span> Tasks</a>
          <a href="/workforce/live-chat"><span>▣</span> Live Chat</a>
          <a href="/workforce/handoffs"><span>↗</span> Human handoffs</a>
          <a href="/workforce/crm"><span>◫</span> CRM & records</a>
          <a className="active" href="/workforce/inventory"><span>▣</span> Inventory</a>
          <a href="/workforce/automations"><span>⌘</span> Automations</a>
          <a href="/workforce/voice"><span>◖</span> Voice calls</a>
          <a href="/workforce/reports"><span>▥</span> Reports</a>
          <a href="/workforce/integrations"><span>◉</span> Integrations</a>
        </nav>
        <div className="sidebar-bottom"><div className="nav-label">SETTINGS</div><a href="/workforce/settings" className="side-link">⚙ Settings</a></div>
      </aside>
      <section className="main-panel">
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> Inventory</div><div className="top-actions"><span className="live-status"><i/> Stock control</span></div></header>
        <div className="page-content inventory-page">
          <div className="page-heading"><div><div className="eyebrow">PRODUCTS & STOCK CONTROL</div><h1>Inventory</h1><p>Track stock levels, record adjustments and prevent overselling on tracked products.</p></div></div>
          {error && <div className="notice" role="alert">{error}</div>}
          {notice && <div className="inventory-notice" role="status">{notice}</div>}
          <div className="metric-grid">
            <article className="metric-card"><div className="metric-top"><span>Products</span><span className="metric-icon">▣</span></div><strong>{loading ? "—" : products.length}</strong><small>In this workspace</small></article>
            <article className="metric-card"><div className="metric-top"><span>Tracked products</span><span className="metric-icon">◉</span></div><strong>{loading ? "—" : tracked.length}</strong><small>Stock enforcement enabled</small></article>
            <article className="metric-card"><div className="metric-top"><span>Low stock</span><span className="metric-icon">!</span></div><strong>{loading ? "—" : lowStock.length}</strong><small>At or below threshold</small></article>
            <article className="metric-card"><div className="metric-top"><span>Units on hand</span><span className="metric-icon">▤</span></div><strong>{loading ? "—" : totalUnits.toLocaleString()}</strong><small>Across tracked products</small></article>
          </div>

          <div className="inventory-work-grid">
            <section className="panel-card inventory-form-card">
              <div className="section-head"><div><h2>Add a product</h2><p>New products track inventory by default.</p></div></div>
              <form className="inventory-form" onSubmit={createProduct}>
                <label>Product name<input value={newProduct.name} onChange={(event) => setNewProduct((current) => ({ ...current, name: event.target.value }))} maxLength={180} required placeholder="e.g. Classic black abaya"/></label>
                <label>SKU (optional)<input value={newProduct.sku} onChange={(event) => setNewProduct((current) => ({ ...current, sku: event.target.value }))} maxLength={80} placeholder="SKU-001"/></label>
                <div className="inventory-two-fields">
                  <label>Price<input type="number" min="0" step="0.01" value={newProduct.price} onChange={(event) => setNewProduct((current) => ({ ...current, price: event.target.value }))} required placeholder="0.00"/></label>
                  <label>Currency<select value={newProduct.currency} onChange={(event) => setNewProduct((current) => ({ ...current, currency: event.target.value }))}><option value="SAR">SAR</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="DZD">DZD</option><option value="GBP">GBP</option></select></label>
                </div>
                <div className="inventory-two-fields">
                  <label>Initial stock<input type="number" min="0" max="1000000" step="1" value={newProduct.stock} onChange={(event) => setNewProduct((current) => ({ ...current, stock: event.target.value }))} required/></label>
                  <label>Low-stock alert at<input type="number" min="0" max="1000000" step="1" value={newProduct.threshold} onChange={(event) => setNewProduct((current) => ({ ...current, threshold: event.target.value }))} required/></label>
                </div>
                <button className="primary-button" disabled={saving}>{saving ? "Creating…" : "＋ Create product"}</button>
              </form>
            </section>
            <section className="panel-card inventory-form-card">
              <div className="section-head"><div><h2>Adjust stock</h2><p>Every change is recorded in the movement ledger.</p></div></div>
              <form className="inventory-form" onSubmit={adjustStock}>
                <label>Product<select value={adjustment.product_id} onChange={(event) => setAdjustment((current) => ({ ...current, product_id: event.target.value }))} required><option value="">Select a product</option>{tracked.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.stock_quantity} in stock</option>)}</select></label>
                <label>Quantity change<input type="number" min="-100000" max="100000" step="1" value={adjustment.quantity_delta} onChange={(event) => setAdjustment((current) => ({ ...current, quantity_delta: event.target.value }))} required/><small>Use a positive number to add stock or a negative number to remove it.</small></label>
                <label>Reason<input value={adjustment.reason} onChange={(event) => setAdjustment((current) => ({ ...current, reason: event.target.value }))} maxLength={200} required placeholder="e.g. Supplier delivery or damaged item"/></label>
                <button className="secondary-button" disabled={adjusting || tracked.length === 0}>{adjusting ? "Saving…" : "Record stock adjustment"}</button>
              </form>
            </section>
          </div>

          <section className="panel-card inventory-table-card">
            <div className="section-head"><div><h2>Product stock</h2><p>Live quantities and low-stock alerts.</p></div><button className="text-link" type="button" onClick={() => void refresh()}>Refresh ↻</button></div>
            {loading ? <div className="muted-empty">Loading inventory…</div> : products.length === 0 ? <div className="muted-empty">No products yet. Add your first product to start tracking stock.</div> :
              <div className="table-scroll"><table><thead><tr><th>PRODUCT</th><th>SKU</th><th>PRICE</th><th>ON HAND</th><th>LOW STOCK AT</th><th>STATUS</th></tr></thead><tbody>
                {products.map((product) => {
                  const low = product.track_inventory && product.stock_quantity <= product.low_stock_threshold;
                  return <tr key={product.id}><td><b>{product.name}</b></td><td>{product.sku || "—"}</td><td>{money(product.price_minor, product.currency)}</td><td><strong>{product.track_inventory ? product.stock_quantity.toLocaleString() : "Not tracked"}</strong></td><td>{product.track_inventory ? product.low_stock_threshold.toLocaleString() : "—"}</td><td>{!product.track_inventory ? <button type="button" className="inventory-enable-button" onClick={() => void enableTracking(product)}>Enable tracking</button> : <span className={"inventory-status " + (low ? "low" : "healthy")}>{low ? "Low stock" : "In stock"}</span>}</td></tr>;
                })}
              </tbody></table></div>
            }
          </section>

          <section className="panel-card inventory-table-card">
            <div className="section-head"><div><h2>Recent stock movements</h2><p>Order reservations, returns and manual adjustments.</p></div></div>
            {movements.length === 0 ? <div className="muted-empty">Stock movements will appear here when products are adjusted or orders reserve inventory.</div> :
              <div className="table-scroll"><table><thead><tr><th>PRODUCT</th><th>CHANGE</th><th>TYPE</th><th>REASON</th><th>DATE</th></tr></thead><tbody>
                {movements.map((movement) => <tr key={movement.id}><td><b>{movement.product_name}</b></td><td className={movement.quantity_delta > 0 ? "inventory-increase" : "inventory-decrease"}>{movement.quantity_delta > 0 ? "+" : ""}{movement.quantity_delta}</td><td>{movement.movement_type.replaceAll("_", " ")}</td><td>{movement.reason}</td><td>{new Date(movement.created_at).toLocaleString()}</td></tr>)}
              </tbody></table></div>
            }
          </section>
        </div>
      </section>
    </main>
  );
}
