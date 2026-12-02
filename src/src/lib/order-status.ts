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
