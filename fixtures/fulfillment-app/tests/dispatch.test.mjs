import test from "node:test";
import assert from "node:assert/strict";
import { dispatchId, readyOrders } from "../src/dispatch.ts";

test("dispatch ID is a string when no order exists", () => {
  assert.equal(dispatchId(undefined), "");
});
test("only ready orders are returned", () => {
  assert.deepEqual(readyOrders([{ id: "A", ready: false }, { id: "B", ready: true }]), [{ id: "B", ready: true }]);
});
