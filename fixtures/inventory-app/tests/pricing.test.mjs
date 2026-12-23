import test from "node:test";
import assert from "node:assert/strict";
import { subtotal } from "../src/pricing.ts";

test("subtotal includes quantity", () => {
  assert.equal(subtotal([{ sku: "A", price: 12, quantity: 3 }]), 36);
});
