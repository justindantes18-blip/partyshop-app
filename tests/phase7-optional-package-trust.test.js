const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createTrustedBookingManifestResolver
} = require("../src/services/booking/trusted-booking-manifest");

function optionalHarness({ relation = {}, variants = [] } = {}) {
  const packageItem = {
    package_item_id: 21,
    package_id: 10,
    inventory_id: 50,
    qty_needed: 30,
    is_included: 0,
    is_priced_addon: 1,
    requires_variant_selection: 0,
    requires_reference_image: 0,
    item_name: "Party Chairs",
    item_type: "for_rent",
    status: "active",
    price: 25,
    ...relation
  };
  const query = async sql => {
    if (sql.includes("FROM inventory_variants")) return variants;
    return [];
  };
  return createTrustedBookingManifestResolver({
    query,
    packageLoader: async () => ({
      package: { id: 10, price: 1000, status: "active" },
      services: [],
      inventoryItems: [packageItem]
    }),
    inventoryResolver: async () => ({ bookingItems: [], eventAddons: [] }),
    validateStructuredServiceSelections: async () => ({ services: [], total: 0 }),
    validateTrustedServiceAddons: async () => ({ items: [], total: 0 })
  });
}

function optionalLine(overrides = {}) {
  return {
    package_id: 10,
    package_item_id: 21,
    inventory_id: 50,
    qty: 1,
    item_type: "for_rent",
    ...overrides
  };
}

test("non-package item cannot impersonate an optional package relation", async () => {
  await assert.rejects(
    optionalHarness()({ packageId: 10, bookingItems: [{ inventory_id: 50, qty: 1, item_type: "for_rent" }] }),
    error => error.code === "DUPLICATE_PACKAGE_ITEM"
  );
});

test("non-selectable package relation is rejected", async () => {
  await assert.rejects(
    optionalHarness({ relation: { is_priced_addon: 0 } })({ packageId: 10, bookingItems: [optionalLine()] }),
    error => error.code === "PACKAGE_ITEM_RELATION_INVALID"
  );
});

test("valid priced optional package item uses trusted quantity", async () => {
  const manifest = await optionalHarness()({
    packageId: 10,
    bookingItems: [optionalLine({ qty: 1 })]
  });
  assert.equal(manifest.rental_items[0].qty, 30);
  assert.equal(manifest.rental_items[0].price, 25);
});

test("valid optional package Shop Item resolves only to sale_items", async () => {
  const manifest = await optionalHarness({
    relation: { item_name: "Party Favors", item_type: "for_sale", qty_needed: 12, price: 45 }
  })({
    packageId: 10,
    eventAddons: [optionalLine({ item_type: "for_sale", qty: 1 })]
  });
  assert.equal(manifest.sale_items.length, 1);
  assert.equal(manifest.sale_items[0].qty, 12);
  assert.equal(manifest.sale_items[0].price, 45);
  assert.equal(manifest.rental_items.length, 0);
  assert.equal(manifest.trustedInventory.eventAddons.length, 0);
});

test("customer payload construction preserves package relation identity for optional rentals", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "../public/js/customer/app.js"), "utf8");
  assert.match(source, /package_id:\s*positiveCartInteger\(item\.source_package_id \|\| item\.package_id\)/);
  assert.match(source, /package_item_id:\s*positiveCartInteger\(item\.package_item_id\)/);
  assert.match(source, /selectedVariants\?\.\[item\.inventory_id\]\?\.variant_id/);
});

test("inactive inventory behind an optional relation is rejected", async () => {
  await assert.rejects(
    optionalHarness({ relation: { status: "inactive" } })({ packageId: 10, bookingItems: [optionalLine()] }),
    error => error.code === "PACKAGE_ITEM_RELATION_INVALID"
  );
});

test("required variant is validated by trusted variant identity", async () => {
  const resolve = optionalHarness({
    relation: { requires_variant_selection: 1 },
    variants: [{ id: 8, inventory_id: 50, color: "White", size: "Standard", quantity: 40, status: "available" }]
  });
  await assert.rejects(
    resolve({ packageId: 10, bookingItems: [optionalLine()] }),
    error => error.code === "PACKAGE_ITEM_VARIANT_REQUIRED"
  );
  await assert.rejects(
    resolve({ packageId: 10, bookingItems: [optionalLine({ variant_id: 99 })] }),
    error => error.code === "PACKAGE_ITEM_VARIANT_INVALID"
  );
  const accepted = await resolve({ packageId: 10, bookingItems: [optionalLine({ variant_id: 8 })] });
  assert.equal(accepted.rental_items[0].variant_id, 8);
  assert.equal(accepted.rental_items[0].selected_color, "White");
});

test("required reference configuration is enforced", async () => {
  const resolve = optionalHarness({ relation: { requires_reference_image: 1 } });
  await assert.rejects(
    resolve({ packageId: 10, bookingItems: [optionalLine()] }),
    error => error.code === "PACKAGE_ITEM_REFERENCE_REQUIRED"
  );
  const accepted = await resolve({
    packageId: 10,
    bookingItems: [optionalLine()],
    uploadedReferences: [{ path: "/uploads/reference.jpg", name: "reference.jpg" }],
    physicalReferenceSelections: [{ package_item_id: 21, inventory_id: 50, reference_image_index: 0 }]
  });
  assert.equal(accepted.rental_items[0].reference_images[0].path, "/uploads/reference.jpg");
});

test("duplicate optional package item relation is rejected", async () => {
  await assert.rejects(
    optionalHarness()({ packageId: 10, bookingItems: [optionalLine(), optionalLine()] }),
    error => error.code === "DUPLICATE_PACKAGE_ITEM"
  );
});
