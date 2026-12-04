const CUSTOM_PACKAGE_BOOKING_ORIGIN = "custom_package_builder";
const CUSTOM_PACKAGE_IDENTITY_KEY = "_trusted_transaction_identity";

function parseStoredObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function createCustomPackageBookingIdentity({
  packageId = null,
  packageName = "",
  trustedCheckout = null
} = {}) {
  const normalizedPackageId = Number(packageId || 0) || null;
  const trustedShopItems = Array.isArray(trustedCheckout?.salesItems)
    ? trustedCheckout.salesItems.map(item => ({
        inventory_id: Number(item.inventory_id || 0) || null,
        item_name: String(item.item_name || "").trim(),
        billing_quantity: Math.max(1, Number(item.billing_quantity || item.qty || 1)),
        requested_quantity: Math.max(1, Number(item.requested_quantity || item.qty || 1)),
        coverage_quantity: Math.max(1, Number(item.coverage_quantity || item.qty || 1)),
        price_unit: String(item.price_unit || "per item").trim(),
        pieces_per_pack: Number(item.pieces_per_pack || 0) || null,
        capacity_per_set: Number(item.capacity_per_set || 0) || null,
        billing_unit_label: String(item.billing_unit_label || "items").trim()
      }))
    : [];

  return {
    version: 1,
    booking_origin: CUSTOM_PACKAGE_BOOKING_ORIGIN,
    display_title: "Custom Package",
    base_package_id: normalizedPackageId,
    base_package_name: normalizedPackageId ? String(packageName || "").trim() : "",
    selection_mode: normalizedPackageId ? "base_package" : "standalone",
    snapshot: trustedCheckout
      ? {
          event_type: String(trustedCheckout.eventType || "").trim(),
          event_date: String(trustedCheckout.eventDate || "").trim(),
          guest_count: Number(trustedCheckout.guestCount || 0) || null,
          catering_pax: Number(trustedCheckout.cateringPax || 0) || null,
          trusted_total: Number(trustedCheckout.configuredTotal || 0),
          shop_items: trustedShopItems
        }
      : null
  };
}

function stripReservedBookingIdentity(customerSelections) {
  const clean = { ...parseStoredObject(customerSelections) };
  delete clean[CUSTOM_PACKAGE_IDENTITY_KEY];
  return clean;
}

function withCustomPackageBookingIdentity(customerSelections, identity) {
  return {
    ...stripReservedBookingIdentity(customerSelections),
    [CUSTOM_PACKAGE_IDENTITY_KEY]: identity
  };
}

function uniqueNames(values = []) {
  return [...new Set(values.map(value => String(value || "").trim()).filter(Boolean))];
}

function getTrustedCustomPackageIdentity(booking = {}) {
  const selections = parseStoredObject(booking.customer_selections);
  const identity = parseStoredObject(selections[CUSTOM_PACKAGE_IDENTITY_KEY]);
  return identity.booking_origin === CUSTOM_PACKAGE_BOOKING_ORIGIN &&
    identity.display_title === "Custom Package"
    ? identity
    : null;
}

function trustedMoney(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : fallback;
}

function nonEmptyText(...values) {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
}

function legacyVenueFromPackageName(packageName) {
  const text = String(packageName || "");
  const match = text.match(/\bVenue\s*:\s*(.+)$/i);
  return match ? String(match[1] || "").trim() : "";
}

function normalizeTrustedBookingDisplayFields(booking = {}) {
  const selections = parseStoredObject(booking.customer_selections);
  const identity = getTrustedCustomPackageIdentity(booking);
  const snapshot = parseStoredObject(identity?.snapshot);
  const rawGuestCount = [booking.guest_count, selections.guest_count, snapshot.guest_count]
    .find(value => value !== null && value !== undefined && String(value).trim() !== "");
  const guestNumber = Number(rawGuestCount);
  return {
    venue_address: nonEmptyText(
      booking.venue,
      booking.venue_address,
      booking.event_venue,
      booking.event_location,
      selections.venue_address,
      legacyVenueFromPackageName(booking.package_name)
    ),
    notes: nonEmptyText(
      booking.notes,
      booking.booking_notes,
      booking.special_notes,
      booking.event_notes,
      selections.booking_notes
    ),
    guest_count: rawGuestCount !== null && rawGuestCount !== undefined && rawGuestCount !== "" && Number.isFinite(guestNumber)
      ? guestNumber
      : null
  };
}

function customerBookingDisplayModel(booking = {}) {
  const selections = parseStoredObject(booking.customer_selections);
  const identity = getTrustedCustomPackageIdentity(booking);
  const normalizedDisplayFields = normalizeTrustedBookingDisplayFields(booking);
  const bookingSubtotal = trustedMoney(
    booking.checkout_booking_subtotal,
    trustedMoney(booking.subtotal, trustedMoney(booking.amount))
  );
  const salesSubtotal = trustedMoney(booking.checkout_sales_subtotal);
  const bookingPaid = trustedMoney(
    booking.checkout_booking_amount_paid,
    trustedMoney(booking.amount_paid, trustedMoney(booking.paid_amount))
  );
  const salesPaid = trustedMoney(booking.linked_sales_amount_paid);
  const hasLinkedSalesOrder = Number(
    booking.linked_sales_order_id || booking.sales_order_id || 0
  ) > 0;
  const isCombinedCheckout = Number(booking.checkout_group_id || 0) > 0 &&
    (hasLinkedSalesOrder || salesSubtotal > 0);
  const combinedTotal = Number((bookingSubtotal + salesSubtotal).toFixed(2));
  const combinedPaid = Number((bookingPaid + salesPaid).toFixed(2));
  const combinedBalance = Math.max(
    0,
    Number((combinedTotal - combinedPaid).toFixed(2))
  );

  if (!identity) {
    return {
      ...booking,
      ...normalizedDisplayFields,
      is_custom_package: false,
      booking_origin: null,
      display_title: booking.package_name || "Booking",
      base_package_name: "",
      component_summary: [],
      selection_count: 0,
      selection_preview: [],
      is_combined_checkout: isCombinedCheckout,
      booking_subtotal: bookingSubtotal,
      shop_items_subtotal: salesSubtotal,
      booking_amount_paid: bookingPaid,
      shop_items_amount_paid: salesPaid,
      ...(isCombinedCheckout
        ? {
            subtotal: combinedTotal,
            amount: combinedTotal,
            total: combinedTotal,
            amount_paid: combinedPaid,
            paid_amount: combinedPaid,
            balance: combinedBalance
          }
        : {})
    };
  }

  const services = Array.isArray(selections.structured_services) ? selections.structured_services : [];
  const addons = Array.isArray(booking.selected_addons)
    ? booking.selected_addons
    : (() => { try { return JSON.parse(booking.selected_addons || "[]"); } catch { return []; } })();
  const itemNames = String(booking.booking_items_text || "")
    .split("|||")
    .map(value => value.trim())
    .filter(Boolean);
  const salesItemNames = String(booking.sales_items_text || "")
    .split("|||")
    .map(value => value.trim())
    .filter(Boolean);
  const componentSummary = uniqueNames([
    ...services.map(service => service.service_name),
    ...(Array.isArray(addons) ? addons.map(addon => addon.service_name || addon.item_name || addon.name) : []),
    ...itemNames,
    ...salesItemNames
  ]);
  const snapshot = parseStoredObject(identity.snapshot);

  return {
    ...booking,
    ...normalizedDisplayFields,
    is_custom_package: true,
    booking_origin: CUSTOM_PACKAGE_BOOKING_ORIGIN,
    is_combined_checkout: isCombinedCheckout,
    display_title: "Custom Package",
    base_package_name: String(identity.base_package_name || "").trim(),
    selection_mode: identity.selection_mode === "base_package" ? "base_package" : "standalone",
    component_summary: componentSummary,
    selection_count: componentSummary.length,
    selection_preview: componentSummary.slice(0, 3),
    custom_package_snapshot: {
      event_type: String(snapshot.event_type || booking.event_type || "").trim(),
      event_date: String(snapshot.event_date || booking.event_date || "").trim(),
      guest_count: Number(snapshot.guest_count || 0) || null,
      catering_pax: Number(snapshot.catering_pax || 0) || null,
      trusted_total: trustedMoney(snapshot.trusted_total, combinedTotal),
      shop_items: Array.isArray(snapshot.shop_items) ? snapshot.shop_items : []
    },
    booking_subtotal: bookingSubtotal,
    shop_items_subtotal: salesSubtotal,
    booking_amount_paid: bookingPaid,
    shop_items_amount_paid: salesPaid,
    subtotal: combinedTotal,
    amount: combinedTotal,
    total: combinedTotal,
    amount_paid: combinedPaid,
    paid_amount: combinedPaid,
    balance: combinedBalance
  };
}

module.exports = {
  CUSTOM_PACKAGE_BOOKING_ORIGIN,
  CUSTOM_PACKAGE_IDENTITY_KEY,
  createCustomPackageBookingIdentity,
  stripReservedBookingIdentity,
  withCustomPackageBookingIdentity,
  getTrustedCustomPackageIdentity,
  normalizeTrustedBookingDisplayFields,
  customerBookingDisplayModel
};
