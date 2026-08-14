const test = require("node:test");
const assert = require("node:assert/strict");

const {
  CUSTOM_PACKAGE_IDENTITY_KEY,
  createCustomPackageBookingIdentity,
  stripReservedBookingIdentity,
  withCustomPackageBookingIdentity,
  customerBookingDisplayModel
} = require("../src/services/booking/customer-booking-display");

test("Builder standalone booking keeps a Custom Package customer identity and itemized summary", () => {
  const customerSelections = withCustomPackageBookingIdentity(
    { structured_services: [{ service_name: "Premium Filipino Buffet" }] },
    createCustomPackageBookingIdentity()
  );
  const display = customerBookingDisplayModel({
    package_name: "Premium Filipino Buffet, Adult Chairs",
    customer_selections: JSON.stringify(customerSelections),
    selected_addons: "[]",
    booking_items_text: "Adult Chairs|||Backdrop Set"
  });
  assert.equal(display.display_title, "Custom Package");
  assert.equal(display.selection_mode, "standalone");
  assert.deepEqual(display.component_summary, ["Premium Filipino Buffet", "Adult Chairs", "Backdrop Set"]);
});

test("Builder base Package is shown as context while normal bookings remain unchanged", () => {
  const identity = createCustomPackageBookingIdentity({ packageId: 12, packageName: "Package A" });
  const display = customerBookingDisplayModel({
    package_name: "Package A",
    customer_selections: withCustomPackageBookingIdentity({}, identity)
  });
  assert.equal(display.display_title, "Custom Package");
  assert.equal(display.base_package_name, "Package A");
  assert.equal(customerBookingDisplayModel({ package_name: "Wedding Package", customer_selections: "{}" }).display_title, "Wedding Package");
});

test("manual customer selections cannot preserve the reserved Builder identity key", () => {
  const clean = stripReservedBookingIdentity({ [CUSTOM_PACKAGE_IDENTITY_KEY]: createCustomPackageBookingIdentity(), note: "Keep" });
  assert.equal(clean[CUSTOM_PACKAGE_IDENTITY_KEY], undefined);
  assert.equal(clean.note, "Keep");
});

test("trusted Builder snapshot unifies Booking and linked Shop totals", () => {
  const identity = createCustomPackageBookingIdentity({
    packageId: 12,
    packageName: "Package A",
    trustedCheckout: {
      eventType: "Debut",
      eventDate: "2026-08-26",
      guestCount: 50,
      cateringPax: 50,
      configuredTotal: 35500,
      salesItems: [{
        inventory_id: 81,
        item_name: "Souvenirs",
        qty: 3,
        requested_quantity: 50,
        billing_quantity: 3,
        coverage_quantity: 60,
        price_unit: "per pack",
        pieces_per_pack: 20,
        billing_unit_label: "packs"
      }]
    }
  });
  const display = customerBookingDisplayModel({
    event_type: "Debut",
    event_date: "2026-08-26",
    package_name: "Package A",
    customer_selections: withCustomPackageBookingIdentity(
      { structured_services: [{ service_name: "Catering" }] },
      identity
    ),
    booking_items_text: "Backdrop",
    sales_items_text: "Souvenirs",
    checkout_booking_subtotal: 34300,
    checkout_sales_subtotal: 1200,
    amount_paid: 10300,
    linked_sales_amount_paid: 1200
  });

  assert.equal(display.is_custom_package, true);
  assert.equal(display.display_title, "Custom Package");
  assert.equal(display.total, 35500);
  assert.equal(display.amount_paid, 11500);
  assert.equal(display.balance, 24000);
  assert.equal(display.selection_count, 3);
  assert.deepEqual(display.selection_preview, ["Catering", "Backdrop", "Souvenirs"]);
  assert.deepEqual(display.custom_package_snapshot.shop_items[0], {
    inventory_id: 81,
    item_name: "Souvenirs",
    billing_quantity: 3,
    requested_quantity: 50,
    coverage_quantity: 60,
    price_unit: "per pack",
    pieces_per_pack: 20,
    capacity_per_set: null,
    billing_unit_label: "packs"
  });
});
