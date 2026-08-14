const test = require("node:test");
const assert = require("node:assert/strict");

const {
  resolveTrustedInventoryRequirement
} = require("../src/services/inventory/trusted-inventory-unit");

test("Souvenir pack billing converts 50 requested pieces into 3 packs", () => {
  const result = resolveTrustedInventoryRequirement({ inventoryItem: { price: 400, price_unit: "per pack", pieces_per_pack: 20 }, requestedQuantity: 50 });
  assert.equal(result.billing_quantity, 3);
  assert.equal(result.coverage_quantity, 60);
  assert.equal(result.subtotal, 1200);
});

test("pack billing rounds 51 pieces to 3 packs and 61 pieces to 4 packs", () => {
  const item = { price: 400, price_unit: "per pack", pieces_per_pack: 20 };
  const first = resolveTrustedInventoryRequirement({ inventoryItem: item, requestedQuantity: 51 });
  const second = resolveTrustedInventoryRequirement({ inventoryItem: item, requestedQuantity: 61 });
  assert.deepEqual([first.billing_quantity, first.coverage_quantity, first.subtotal], [3, 60, 1200]);
  assert.deepEqual([second.billing_quantity, second.coverage_quantity, second.subtotal], [4, 80, 1600]);
});

test("Invitation pack billing uses its trusted 30-piece pack size", () => {
  const result = resolveTrustedInventoryRequirement({ inventoryItem: { price: 150, price_unit: "per pack", pieces_per_pack: 30 }, requestedQuantity: 50 });
  assert.deepEqual([result.billing_quantity, result.coverage_quantity, result.subtotal], [2, 60, 300]);
});

test("capacity-based rental sets convert guest coverage into sets", () => {
  const result = resolveTrustedInventoryRequirement({ inventoryItem: { price: 250, price_unit: "per set", capacity_per_set: 4 }, requestedQuantity: 50, capacityBased: true });
  assert.deepEqual([result.billing_quantity, result.coverage_quantity, result.subtotal], [13, 52, 3250]);
});

test("per-piece and per-rental requirements preserve normal quantities", () => {
  const piece = resolveTrustedInventoryRequirement({ inventoryItem: { price: 25, price_unit: "per piece" }, requestedQuantity: 50 });
  const rental = resolveTrustedInventoryRequirement({ inventoryItem: { price: 1500, price_unit: "per rental" }, requestedQuantity: 1 });
  assert.deepEqual([piece.billing_quantity, piece.coverage_quantity, piece.subtotal], [50, 50, 1250]);
  assert.deepEqual([rental.billing_quantity, rental.coverage_quantity, rental.subtotal], [1, 1, 1500]);
});

test("Package pack inclusion is converted to coverage and only the extra pack is billed", () => {
  const result = resolveTrustedInventoryRequirement({ inventoryItem: { price: 400, price_unit: "per pack", pieces_per_pack: 20 }, requestedQuantity: 50, packageIncludedBillingQuantity: 2 });
  assert.deepEqual([result.package_coverage_quantity, result.remaining_requested_quantity, result.billing_quantity, result.coverage_quantity, result.subtotal], [40, 10, 1, 60, 400]);
});

test("Package set inclusion uses capacity coverage and bills only remaining sets", () => {
  const result = resolveTrustedInventoryRequirement({ inventoryItem: { price: 250, price_unit: "per set", capacity_per_set: 4 }, requestedQuantity: 50, packageIncludedBillingQuantity: 3, capacityBased: true });
  assert.deepEqual([result.package_coverage_quantity, result.remaining_requested_quantity, result.billing_quantity, result.coverage_quantity, result.subtotal], [12, 38, 10, 52, 2500]);
});

test("available inventory stock is compared in billing units", () => {
  const result = resolveTrustedInventoryRequirement({ inventoryItem: { price: 400, price_unit: "per pack", pieces_per_pack: 20, available_quantity: 2 }, requestedQuantity: 50 });
  assert.equal(result.stock_quantity_required, 3);
  assert.equal(result.stock_sufficient, false);
});
