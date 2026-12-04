const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const {
  normalizeTrustedBookingDisplayFields
} = require("../src/services/booking/customer-booking-display");
const {
  loadTrustedBookingReceipt
} = require("../src/services/booking/trusted-booking-receipt");

const receiptRoutes = read("src/routes/booking/booking-receipt-routes.js");
const trustedLoader = read("src/services/booking/trusted-booking-receipt.js");
const bookingDesk = read("public/js/admin/features/ops-booking-desk.js");
const ledger = read("public/js/admin/features/ops-ledger.js");
const adminCss = read("public/css/admin.css");

test("trusted display normalization exposes persisted event metadata without using the customer address", () => {
  const normalized = normalizeTrustedBookingDisplayFields({
    address: "Customer home address",
    venue_address: "  ",
    guest_count: "",
    customer_selections: JSON.stringify({
      venue_address: "PartyShop Events Hall",
      booking_notes: "Use the side entrance",
      guest_count: 80
    })
  });

  assert.equal(normalized.venue_address, "PartyShop Events Hall");
  assert.equal(normalized.notes, "Use the side entrance");
  assert.equal(normalized.guest_count, 80);
  assert.notEqual(normalized.venue_address, "Customer home address");
});

test("dedicated persisted event fields take priority over customer selections", () => {
  const normalized = normalizeTrustedBookingDisplayFields({
    venue_address: "Dedicated venue",
    notes: "Dedicated notes",
    guest_count: 25,
    customer_selections: {
      venue_address: "Selection venue",
      booking_notes: "Selection notes",
      guest_count: 50
    }
  });

  assert.deepEqual(normalized, {
    venue_address: "Dedicated venue",
    notes: "Dedicated notes",
    guest_count: 25
  });
});

test("trusted loader returns standalone Booking items and services without modifying records", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("FROM transactions t")) return [];
    if (sql.includes("FROM booking_items")) {
      return [{ id: 1, item_name: "Backdrop Set", qty: 1, unit_price: 1500, subtotal: 1500 }];
    }
    if (sql.includes("FROM booking_service_selections")) {
      return [{ service_id: 2, service_name: "Styling", qty: 1, unit_price: 500, subtotal: 500 }];
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

  const receipt = await loadTrustedBookingReceipt({
    bookingRow: { id: 968, customer_id: 12, package_name: "Backdrop Set", subtotal: 1500 },
    customerId: 12
  }, query);

  assert.equal(receipt.booking_items[0].item_name, "Backdrop Set");
  assert.equal(receipt.services[0].service_name, "Styling");
  assert.deepEqual(receipt.shop_items, []);
  assert.equal(receipt.combined_receipt, null);
  assert.equal(calls.length, 3);
  assert.doesNotMatch(calls.map(call => call.sql).join("\n"), /\b(?:INSERT|UPDATE|DELETE)\b/i);
});

test("trusted loader binds combined Shop Items and fulfillment to the persisted customer", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("FROM transactions t")) return [];
    if (sql.includes("FROM booking_items")) return [];
    if (sql.includes("FROM sales_orders")) {
      return [{
        id: 4,
        inventory_id: 8,
        item_name: "Balloon Helium",
        qty: 5,
        unit_price: 50,
        subtotal: 250,
        pieces_per_pack: 20,
        fulfillment_method: "delivery",
        fulfillment_date: "2026-09-10",
        fulfillment_time: "09:30",
        delivery_address: "Event loading entrance",
        contact_phone: "09170000000"
      }];
    }
    if (sql.includes("FROM booking_service_selections")) return [];
    throw new Error(`Unexpected query: ${sql}`);
  };

  const receipt = await loadTrustedBookingReceipt({
    bookingRow: {
      id: 968,
      booking_code: "BK-2026-968",
      customer_id: 12,
      checkout_group_id: 30,
      linked_sales_order_id: 31,
      linked_order_code: "SO-2026-031",
      checkout_booking_subtotal: 1500,
      checkout_sales_subtotal: 250
    },
    customerId: 12
  }, query);

  assert.equal(receipt.booking.is_combined_checkout, true);
  assert.equal(receipt.shop_items[0].item_name, "Balloon Helium");
  assert.equal(receipt.shop_items[0].pieces_per_pack, 20);
  assert.deepEqual(receipt.shop_fulfillment, {
    method: "delivery",
    date: "2026-09-10",
    time: "09:30",
    address: "Event loading entrance",
    contact_number: "09170000000"
  });
  const shopCall = calls.find(call => call.sql.includes("FROM sales_orders"));
  assert.deepEqual(shopCall.params, [30, 12]);
});

test("customer and back-office receipts reuse the same authorized read-only loader", () => {
  assert.match(receiptRoutes, /\/customer-booking-receipt\/:id[\s\S]*?requireCustomer[\s\S]*?sendBookingReceipt/);
  assert.match(receiptRoutes, /WHERE b\.id = \?[\s\S]*?AND b\.customer_id = \?/);
  assert.match(receiptRoutes, /\/admin-booking-receipt\/:id[\s\S]*?requireBackOffice/);
  assert.match(receiptRoutes, /loadTrustedBookingReceipt/);
  assert.match(trustedLoader, /AND so\.customer_id = \?/);
  assert.doesNotMatch(`${receiptRoutes}\n${trustedLoader}`, /\b(?:INSERT|UPDATE|DELETE)\b/i);
});

test("Staff Booking detail keeps Booking contents separate and links the authoritative Shop Order", () => {
  for (const heading of ["Package", "Selected / Rental Items", "Services", "Event Add-ons"]) {
    assert.match(bookingDesk, new RegExp(heading.replace("/", "\\/")));
  }
  const bookingContents = bookingDesk.slice(bookingDesk.indexOf("function renderWhatTheyOrdered"), bookingDesk.indexOf("function renderLinkedShopOrder"));
  assert.doesNotMatch(bookingContents, /receiptData\?\.shop_items|renderBookingOrderTable\("Shop Items"/);
  assert.match(bookingDesk, /admin-booking-receipt/);
  assert.match(bookingDesk, /receiptData\?\.booking/);
  assert.match(bookingDesk, /Linked Shop Order/);
  assert.match(bookingDesk, /data-open-linked-sales-order/);
  assert.match(bookingDesk, /Booking Amount Paid/);
  assert.match(bookingDesk, /Contact Number/);
  const venueSelector = bookingDesk.match(/const venue = firstValue\(booking, \[([^\]]+)\]/)?.[1] || "";
  assert.match(venueSelector, /"venue_address"/);
  assert.doesNotMatch(venueSelector, /"(?:address|customer_address)"/);

  assert.match(ledger, /const receiptAmount = collectionAmount\(transaction\)/);
  assert.match(ledger, /Amount Collected/);
  assert.match(ledger, /Booking Cumulative Paid/);
  assert.match(ledger, /Balance After/);
  assert.match(ledger, /Payment Date/);
});

test("Booking detail cards are balanced on desktop and stack for tablet and mobile", () => {
  assert.match(adminCss, /\.booking-modal-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(adminCss, /\.booking-modal-grid \.wide\s*\{[\s\S]*?grid-column:\s*1 \/ -1/);
  assert.match(adminCss, /\.booking-order-table table\s*\{[\s\S]*?min-width:\s*680px/);
  assert.match(adminCss, /@media \(max-width: 760px\)[\s\S]*?\.booking-modal-grid,[\s\S]*?grid-template-columns:\s*1fr/);
  assert.match(adminCss, /@media \(min-width: 761px\) and \(max-width: 980px\)[\s\S]*?\.booking-modal-grid\s*\{[\s\S]*?grid-template-columns:\s*1fr/);
});
