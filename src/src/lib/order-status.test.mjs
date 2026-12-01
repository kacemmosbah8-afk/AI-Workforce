import assert from "node:assert/strict";
import { test } from "node:test";
import { canTransitionOrderStatus } from "./order-status.ts";

test("order lifecycle permits only forward operational transitions", () => {
  const allowed = [
    ["new", "confirmed"],
    ["new", "processing"],
    ["new", "cancelled"],
    ["confirmed", "processing"],
    ["confirmed", "cancelled"],
    ["processing", "shipped"],
    ["processing", "cancelled"],
    ["shipped", "delivered"],
    ["shipped", "returned"],
    ["delivered", "returned"],
  ];
  for (const [current, next] of allowed) assert.equal(canTransitionOrderStatus(current, next), true, current + " -> " + next);
});

test("terminal and backward order transitions are rejected", () => {
  const rejected = [
    ["cancelled", "confirmed"],
    ["returned", "processing"],
    ["delivered", "shipped"],
    ["shipped", "processing"],
    ["confirmed", "new"],
    ["processing", "confirmed"],
  ];
  for (const [current, next] of rejected) assert.equal(canTransitionOrderStatus(current, next), false, current + " -> " + next);
  assert.equal(canTransitionOrderStatus("delivered", "delivered"), true);
});
