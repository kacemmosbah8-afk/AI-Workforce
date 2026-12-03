const transitions: Record<string, ReadonlySet<string>> = {
  new: new Set(["confirmed", "processing", "cancelled"]),
  confirmed: new Set(["processing", "cancelled"]),
  processing: new Set(["shipped", "cancelled"]),
  shipped: new Set(["delivered", "returned"]),
  delivered: new Set(["returned"]),
  cancelled: new Set(),
  returned: new Set(),
};

export function canTransitionOrderStatus(current: string, next: string): boolean {
  if (current === next) return true;
  return transitions[current]?.has(next) === true;
}

export async function restockOrderInventory(client: any, workspaceId: string, orderId: string) {
  const items = await client.query(
    "select product_id,quantity from public.order_items where workspace_id=$1 and order_id=$2 and product_id is not null",
    [workspaceId, orderId],
  );
  let restocked = 0;
  for (const item of items.rows) {
    const reserveKey = "order:" + orderId + ":" + item.product_id + ":reserve";
    const reservation = await client.query(
      "select id from public.inventory_movements where workspace_id=$1 and idempotency_key=$2 limit 1",
      [workspaceId, reserveKey],
    );
    if (!reservation.rows[0]) continue;
    const movement = await client.query(
      "insert into public.inventory_movements(workspace_id,product_id,movement_type,quantity_delta,reason,reference_type,reference_id,idempotency_key,actor_user_id) values($1,$2,'order_restock',$3,'Stock returned from order','order',$4,$5,NULLIF(current_setting('app.user_id',true),'')::uuid) on conflict (workspace_id,idempotency_key) do nothing returning id",
      [workspaceId, item.product_id, item.quantity, orderId, "order:" + orderId + ":" + item.product_id + ":restock"],
    );
    if (!movement.rows[0]) continue;
    await client.query(
      "update public.products set stock_quantity=stock_quantity+$3,updated_at=now() where workspace_id=$1 and id=$2",
      [workspaceId, item.product_id, item.quantity],
    );
    restocked += Number(item.quantity);
  }
  return restocked;
}

