const DIRECT_PACKAGE_BOOKING_KEY = "direct_package_booking";
const CHECKOUT_SELECTION_SOURCE_KEY = "checkout_selection_source";
const CHECKOUT_SELECTION_SOURCES = new Set(["direct_package", "cart", "ai_package"]);
const PACKAGE_CUSTOMIZATION_DRAFTS_KEY = "package_customization_drafts";

function getPackageCustomizationDrafts() {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(PACKAGE_CUSTOMIZATION_DRAFTS_KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function packageCustomizationDraftKey(packageId, item = {}) {
  const serviceId = positiveCartInteger(item.service_id);
  const inventoryId = positiveCartInteger(item.inventory_id) || (!serviceId ? positiveCartInteger(item.id) : null);
  return `package:${positiveCartInteger(packageId) || 0}:${serviceId ? `service:${serviceId}` : `inventory:${inventoryId || 0}`}`;
}

function savePackageCustomizationDraft(key, draft = {}) {
  const drafts = getPackageCustomizationDrafts();
  const message = String(draft.message || "").trim().slice(0, 1000);
  const referenceName = String(draft.reference_name || "").trim().slice(0, 255);
  if (message || referenceName) drafts[key] = { message, reference_name: referenceName };
  else delete drafts[key];
  sessionStorage.setItem(PACKAGE_CUSTOMIZATION_DRAFTS_KEY, JSON.stringify(drafts));
}

function clearPackageCustomizationDrafts() {
  sessionStorage.removeItem(PACKAGE_CUSTOMIZATION_DRAFTS_KEY);
  for (const key of customizationReferenceFiles.keys()) {
    if (String(key).startsWith("package:")) customizationReferenceFiles.delete(key);
  }
}

function buildPackageBookingConfig(pkg = {}) {
  return {
    id: `pkg-${pkg.id}`,
    package_id: Number(pkg.id || pkg.package_id || 0),
    name: pkg.name || pkg.package_name || "Package",
    price: Number(pkg.price || 0),
    qty: 1,
    type: "package",
    image: pkg.image || "",
    images: getPackageGalleryImages(pkg),
    description: pkg.desc || pkg.description || "",
    min_pax: Number(pkg.min_pax || 0) || null,
    max_pax: Number(pkg.max_pax || 0) || null,
    applies_to_all_events: pkg.applies_to_all_events === true || Number(pkg.applies_to_all_events) === 1,
    event_types: Array.isArray(pkg.event_types) ? pkg.event_types.map(value => String(value || "").trim()).filter(Boolean) : [],
    rawItems: getPackageInventoryLines(pkg),
    rawServices: getPackageServiceLines(pkg),
    includedItems: getPackageIncludedInventoryLines(pkg),
    includedServices: getPackageServiceLines(pkg),
    availableAddons: getPackageAddonCandidates(pkg),
    selectedAddons: getSelectedCheckoutAddons().filter(addon => Number(addon.source_package_id || 0) === Number(pkg.id || pkg.package_id || 0)),
    requiredOptions: getPackageRequiredOptionLines(pkg)
  };
}

function setDirectPackageBooking(pkg = {}) {
  const currentPackageId = positiveCartInteger(getDirectPackageBooking()?.package_id);
  const nextPackageId = positiveCartInteger(pkg.id || pkg.package_id);
  if (currentPackageId && currentPackageId !== nextPackageId) clearPackageCustomizationDrafts();
  if (typeof markPendingCheckoutSelectionModified === "function") markPendingCheckoutSelectionModified();
  const config = buildPackageBookingConfig(pkg);
  sessionStorage.setItem(DIRECT_PACKAGE_BOOKING_KEY, JSON.stringify(config));
  return config;
}

function getDirectPackageBooking() {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(DIRECT_PACKAGE_BOOKING_KEY) || "null");
    return parsed && Number(parsed.package_id || 0) ? parsed : null;
  } catch {
    return null;
  }
}

function clearDirectPackageBooking() {
  if (typeof markPendingCheckoutSelectionModified === "function") markPendingCheckoutSelectionModified();
  sessionStorage.removeItem(DIRECT_PACKAGE_BOOKING_KEY);
  clearPackageCustomizationDrafts();
}

function setCheckoutSelectionSource(source) {
  if (CHECKOUT_SELECTION_SOURCES.has(source)) {
    sessionStorage.setItem(CHECKOUT_SELECTION_SOURCE_KEY, source);
    return source;
  }
  sessionStorage.removeItem(CHECKOUT_SELECTION_SOURCE_KEY);
  return "";
}

function getCheckoutSelectionSource() {
  const source = sessionStorage.getItem(CHECKOUT_SELECTION_SOURCE_KEY) || "";
  return CHECKOUT_SELECTION_SOURCES.has(source) ? source : "";
}

function clearCheckoutSelectionSource() {
  sessionStorage.removeItem(CHECKOUT_SELECTION_SOURCE_KEY);
}

function clearDirectCheckoutSelection({ clearAddons = true } = {}) {
  clearDirectPackageBooking();
  if (getPendingCustomerCheckout()?.direct_package) clearPendingCustomerCheckout();
  if (clearAddons) {
    setSelectedCheckoutAddons(getSelectedCheckoutAddons().filter(addon => !Number(addon.source_package_id || 0)));
  }
}

function getActiveAiCheckoutDraftReview() {
  const review = window.aiCheckoutDraft?.review;
  return review && typeof review === "object" ? review : null;
}

function getTrustedAiCheckoutCateringPax() {
  const pax = Number(getActiveAiCheckoutDraftReview()?.catering_pax || 0);
  return Number.isInteger(pax) && pax > 0 ? pax : null;
}

function activeAiCheckoutDraftHasCatering() {
  const review = getActiveAiCheckoutDraftReview();
  return Boolean(review && (review.booking || []).some(component => {
    const kind = String(component.kind || "");
    const category = String(component.category || component.configuration?.category || "").trim().toLowerCase();
    return ["service", "package_service", "package_service_addon"].includes(kind) && (category === "catering" || /\bcatering\b/i.test(String(component.name || "")));
  }));
}

function applyTrustedAiCheckoutDraftToForm() {
  const review = getActiveAiCheckoutDraftReview();
  const date = document.getElementById("cco-date");
  const endDate = document.getElementById("cco-end-date");
  const eventType = document.getElementById("cco-event-type");
  if (!review) {
    if (date?.dataset.aiCheckoutLocked === "1") {
      date.readOnly = false;
      date.value = "";
      delete date.dataset.aiCheckoutLocked;
      date.removeAttribute("aria-readonly");
      refreshCheckoutDateControl(date);
    }
    if (endDate?.dataset.aiCheckoutLocked === "1") {
      endDate.readOnly = false;
      endDate.value = "";
      delete endDate.dataset.aiCheckoutLocked;
      endDate.removeAttribute("aria-readonly");
      refreshCheckoutDateControl(endDate);
    }
    ["cco-start-time", "cco-end-time"].forEach(prefix => {
      const hidden = document.getElementById(prefix);
      const trigger = document.getElementById(`${prefix}-trigger`);
      const slot = document.getElementById(`${prefix}-slot`);
      const custom = document.getElementById(`${prefix}-custom`);
      if (hidden?.dataset.aiCheckoutLocked === "1") {
        hidden.value = "";
        delete hidden.dataset.aiCheckoutLocked;
      }
      if (trigger) trigger.disabled = false;
      if (slot) slot.disabled = false;
      if (custom) custom.disabled = false;
      refreshCustomerTimeControl(prefix);
    });
    if (eventType?.dataset.aiCheckoutLocked === "1") {
      eventType.disabled = false;
      eventType.value = "";
      delete eventType.dataset.aiCheckoutLocked;
      eventType.removeAttribute("aria-disabled");
    }
    syncCheckoutCateringGuestField();
    return false;
  }
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(String(review.event_date || ""))) {
    date.value = String(review.event_date);
    date.readOnly = true;
    date.dataset.aiCheckoutLocked = "1";
    date.setAttribute("aria-readonly", "true");
    refreshCheckoutDateControl(date);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(review.event_end_date || ""))) {
    endDate.value = String(review.event_end_date);
    endDate.readOnly = true;
    endDate.dataset.aiCheckoutLocked = "1";
    endDate.setAttribute("aria-readonly", "true");
    refreshCheckoutDateControl(endDate);
  }
  setCheckoutEventTimeControlValue("cco-start-time", review.event_start_time || "");
  setCheckoutEventTimeControlValue("cco-end-time", review.event_end_time || "");
  ["cco-start-time", "cco-end-time"].forEach(prefix => {
    const hidden = document.getElementById(prefix);
    const trigger = document.getElementById(`${prefix}-trigger`);
    const slot = document.getElementById(`${prefix}-slot`);
    const custom = document.getElementById(`${prefix}-custom`);
    if (hidden) hidden.dataset.aiCheckoutLocked = "1";
    if (trigger) trigger.disabled = true;
    if (slot) slot.disabled = true;
    if (custom) custom.disabled = true;
  });
  const trustedEventType = String(review.event_type || "").trim();
  if (eventType && trustedEventType) {
    if (!Array.from(eventType.options).some(option => option.value === trustedEventType)) eventType.add(new Option(trustedEventType, trustedEventType));
    eventType.value = trustedEventType;
    eventType.disabled = true;
    eventType.dataset.aiCheckoutLocked = "1";
    eventType.setAttribute("aria-disabled", "true");
  }
  syncCheckoutCateringGuestField();
  return true;
}

function resolveActiveCheckoutSelection() {
  if (window.aiCheckoutDraft?.review) {
    const review = window.aiCheckoutDraft.review;
    const items = [...(review.booking || []).map(component => ({ ...component, _ai_portion: "booking" })), ...(review.sales || []).map(component => ({ ...component, _ai_portion: "sale" }))].map(component => ({
      id: `ai-${component.key}`,
      inventory_id: ["rental", "shop_item", "package_item"].includes(component.kind) ? Number(component.id) : null,
      service_id: ["service", "package_service", "package_service_addon"].includes(component.kind) ? Number(component.id) : null,
      package_id: component.kind === "package" ? Number(component.id) : Number(component.package_id || 0) || null,
      name: component.name,
      item_name: component.name,
      type: component.kind === "package" ? "package" : ["service", "package_service", "package_service_addon"].includes(component.kind) ? "service" : "inventory",
      item_type: component._ai_portion === "sale" ? "for_sale" : component.kind === "rental" || component.kind === "package_item_addon" ? "for_rent" : ["service", "package_service", "package_service_addon"].includes(component.kind) ? "service" : component.kind === "package" ? "package" : "package_included",
      qty: Number(component.quantity || 1),
      price: component.included ? 0 : Number(component.unit_price || 0),
      category: component.category || component.configuration?.category || "",
      configuration: component.configuration || {},
      price_unit: component.configuration?.price_unit || "",
      pieces_per_pack: component.configuration?.pieces_per_pack || null,
      capacity_per_set: component.configuration?.capacity_per_set || null,
      requested_quantity: component.configuration?.requested_quantity || null,
      coverage_quantity: component.configuration?.coverage_quantity || null,
      billing_unit_label: component.configuration?.billing_unit_label || "",
      capacity_based: component.configuration?.capacity_based === true,
      is_customizable: component.configuration?.customization_available === true ? 1 : 0,
      customization_request: component.configuration?.customizationMessage || component.configuration?.referencePath
        ? {
            message: String(component.configuration.customizationMessage || ""),
            reference_name: component.configuration.referencePath ? "Saved reference image" : "",
            has_reference: Boolean(component.configuration.referencePath),
            trusted_reference_image: component.configuration.referencePath || ""
          }
        : null,
      ai_checkout_draft: true,
      included: Boolean(component.included)
    }));
    return { source: "ai_checkout_draft", items, directPackage: null };
  }
  const cartItems = getCartDisplayItems(DB.cart());
  const directPackage = getDirectPackageBooking();
  let source = getCheckoutSelectionSource();

  if (source === "cart" && cartItems.length) {
    if (directPackage) clearDirectCheckoutSelection();
    return { source, items: cartItems, directPackage: null };
  }
  if ((source === "direct_package" || source === "ai_package") && directPackage) {
    return { source, items: [directPackage], directPackage };
  }

  if (cartItems.length) {
    if (directPackage) clearDirectCheckoutSelection();
    source = setCheckoutSelectionSource("cart");
    return { source, items: cartItems, directPackage: null };
  }
  if (directPackage) {
    source = setCheckoutSelectionSource(directPackage.custom_ai_package ? "ai_package" : "direct_package");
    return { source, items: [directPackage], directPackage };
  }

  clearCheckoutSelectionSource();
  return { source: "", items: [], directPackage: null };
}

function getActiveDirectPackageBooking() {
  return resolveActiveCheckoutSelection().directPackage;
}

function getActiveCheckoutCart() {
  return resolveActiveCheckoutSelection().items;
}

function getCheckoutComposition(cart = DB.cart()) {
  const optionalPackageSaleItems = getSelectedCheckoutAddons().filter(item =>
    String(item.item_type || "").toLowerCase() === "for_sale" &&
    Number(item.package_item_id || 0) > 0
  );
  const eligibleItems = normalizeCustomerCart([...cart, ...optionalPackageSaleItems])
    .filter(item => isCartCountedItem(item) || item.type === "package");
  const saleItems = [];
  const rentalItems = [];
  const serviceItems = [];
  const eventAddonItems = [];
  const bookingItems = [];

  eligibleItems.forEach(item => {
    const itemType = String(item.item_type || "").toLowerCase();
    if (itemType === "for_sale") {
      saleItems.push(item);
      return;
    }
    if (["for_rent", "event_addon"].includes(itemType)) rentalItems.push(item);
    if (itemType === "event_addon") eventAddonItems.push(item);
    if (itemType === "event_service" || item.type === "service") serviceItems.push(item);
    if (itemType === "for_rent" || ["event_addon", "event_service"].includes(itemType) || item.type === "service" || item.type === "package") {
      bookingItems.push(item);
    }
  });





  const hasBookingItems = bookingItems.length > 0 || Boolean(window.aiCheckoutDraft?.id);
  const hasSaleItems = saleItems.length > 0;
  const hasRentals = CustomerUiUtils.hasReturnableRentalInventory([
    ...eligibleItems,
    ...getSelectedCheckoutAddons()
  ]);
  return {
    mode: hasBookingItems && hasSaleItems ? "combined" : hasBookingItems ? "booking" : "sale",
    bookingItems,
    saleItems,
    rentalItems,
    serviceItems,
    eventAddonItems,
    hasBookingItems,
    hasSaleItems,
    hasRentals,
    bookingLineCount: bookingItems.length,
    saleLineCount: saleItems.length
  };
}

function getCheckoutDurationPreviewValues(
  cart = getActiveCheckoutCart(),
  selectedAddons = getSelectedCheckoutAddons()
) {
  const durations = [];
  const visit = item => {
    if (!item || typeof item !== "object") return;
    const type = String(item.item_type || item.type || "").trim().toLowerCase();
    const serviceIdentity = ["event_service", "service"].includes(type) || Number(item.service_id || 0) > 0;
    if (serviceIdentity) {
      const trusted = getCurrentCheckoutService(item);
      const category = normalizeServiceCategoryName(trusted.category || item.category || "");
      const duration = category === "Catering" ? 0 : Number(CustomerUiUtils.getCanonicalDuration({
        minimum: trusted.min_allowed_hours ?? trusted.min_coverage_hours ?? item.min_allowed_hours ?? item.min_coverage_hours,
        maximum: trusted.max_allowed_hours ?? trusted.max_coverage_hours ?? item.max_allowed_hours ?? item.max_coverage_hours,
        configured: trusted.default_included_hours ?? item.default_included_hours ?? item.configuration?.duration_hours ?? item.host_selection?.duration_hours ?? item.duration_hours
      }));
      if (Number.isFinite(duration) && duration > 0) durations.push(duration);
    }
    [item.rawServices, item.includedServices]
      .filter(Array.isArray)
      .forEach(services => services.forEach(visit));
  };
  [...(Array.isArray(cart) ? cart : []), ...(Array.isArray(selectedAddons) ? selectedAddons : [])].forEach(visit);
  if (typeof document !== "undefined") {
    document.querySelectorAll("[data-package-service-duration]").forEach(input => {
      const duration = Number(input.value);
      if (Number.isFinite(duration) && duration > 0) durations.push(duration);
    });
  }
  return durations;
}

function getCheckoutDurationPreviewHours(
  cart = getActiveCheckoutCart(),
  selectedAddons = getSelectedCheckoutAddons()
) {
  const durations = getCheckoutDurationPreviewValues(cart, selectedAddons);
  return durations.length ? Math.max(...durations) : 0;
}

function checkoutIncludedDurationHelp(
  cart = getActiveCheckoutCart(),
  selectedAddons = getSelectedCheckoutAddons()
) {
  const uniqueDurations = [...new Set(
    getCheckoutDurationPreviewValues(cart, selectedAddons)
      .map(Number)
      .filter(duration => Number.isFinite(duration) && duration > 0)
  )];
  if (uniqueDurations.length === 1) {
    const duration = uniqueDurations[0];
    return `This service includes up to ${duration} hour${duration === 1 ? "" : "s"}. Time beyond the included service duration will be charged at the applicable overtime rate.`;
  }
  if (uniqueDurations.length > 1) {
    return "Each service has its own included duration. Additional time beyond a service's included duration may incur overtime charges.";
  }
  return "Choose your expected event end time.";
}

const PENDING_CUSTOMER_CHECKOUT_KEY = "yps_pending_customer_checkout";
const ACTIVE_CHECKOUT_ATTEMPT_KEY = "yps_active_checkout_attempt";
const ACTIVE_CHECKOUT_ATTEMPT_MODE_KEY = "yps_active_checkout_attempt_mode";
const ACTIVE_CHECKOUT_ATTEMPT_SIGNATURE_KEY = "yps_active_checkout_attempt_signature";
const ACTIVE_CHECKOUT_ATTEMPT_CUSTOMER_KEY = "yps_active_checkout_attempt_customer";

function createCheckoutAttemptKey() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  if (!window.crypto?.getRandomValues) throw new Error("Secure checkout token generation is unavailable.");
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

function getOrCreateCheckoutAttemptKey({ renew = false } = {}) {
  let key = "";
  try {
    key = renew ? "" : sessionStorage.getItem(ACTIVE_CHECKOUT_ATTEMPT_KEY) || "";
    if (!key) {
      key = createCheckoutAttemptKey();
      sessionStorage.setItem(ACTIVE_CHECKOUT_ATTEMPT_KEY, key);
    }
  } catch {
    key = createCheckoutAttemptKey();
  }
  return key;
}

function rememberCheckoutAttemptContext(key, mode, compositionSignature) {
  try {
    sessionStorage.setItem(ACTIVE_CHECKOUT_ATTEMPT_KEY, key);
    sessionStorage.setItem(ACTIVE_CHECKOUT_ATTEMPT_MODE_KEY, mode);
    sessionStorage.setItem(ACTIVE_CHECKOUT_ATTEMPT_SIGNATURE_KEY, compositionSignature);
    sessionStorage.setItem(ACTIVE_CHECKOUT_ATTEMPT_CUSTOMER_KEY, String(getLoggedInCustomer()?.id || 0));
  } catch {}
}

function getPendingCustomerCheckout() {
  try {

    localStorage.removeItem(PENDING_CUSTOMER_CHECKOUT_KEY);
    const stored = JSON.parse(sessionStorage.getItem(PENDING_CUSTOMER_CHECKOUT_KEY) || "null");
    if (!stored) return null;
    const age = Date.now() - Date.parse(stored.created_at);
    if (!Number.isFinite(age) || age < 0 || age > 2 * 60 * 60 * 1000 ||
        Number(stored.customer_id) !== Number(getLoggedInCustomer()?.id || 0) ||
        !["booking", "sale", "combined"].includes(stored.mode)) {
      sessionStorage.removeItem(PENDING_CUSTOMER_CHECKOUT_KEY);
      return null;
    }
    return stored;
  } catch { return null; }
}

function getCheckoutLineSignature(items = []) {
  return (items || [])
    .map(item => {
      const id = String(item?.id || "");
      const invId = Number(item?.inventory_id || 0);
      const svcId = Number(item?.service_id || 0);
      const pkgId = Number(item?.package_id || 0);
      const varId = Number(item?.variant_id || 0);
      const qty = Math.max(1, Number(item?.qty || 1));
      const price = Number(item?.price || 0).toFixed(2);
      const config = normalizeServiceDurationSelection(item?.host_selection, item)
        || item?.selected_options
        || item?.customer_options
        || null;
      const dishes = Array.isArray(item?.selected_catering_dishes) ? [...item.selected_catering_dishes].sort() : null;
      const svcOpts = item?.service_options || null;
      return `${id}:${invId}:${svcId}:${pkgId}:${varId}:${qty}:${price}:${JSON.stringify({
        config,
        dishes,
        svcOpts,
        color: item?.selected_color || "",
        size: item?.selected_size || ""
      })}`;
    })
    .sort()
    .join("|");
}

function getCheckoutAttemptCompositionSignature(items = []) {
  const cateringGuests = checkoutRequiresCateringGuestCount()
    ? String(getTrustedCheckoutCateringPax() || "")
    : "";
  return `${getCheckoutLineSignature(items)}|catering-guests:${cateringGuests}`;
}

function markPendingCheckoutSelectionModified() {
  try {
    const existing = getPendingCustomerCheckout();
    if (!existing) return;
    existing.selection_modified_since_save = true;
    sessionStorage.setItem(PENDING_CUSTOMER_CHECKOUT_KEY, JSON.stringify(existing));
  } catch {}
}

function buildCanonicalSalesItemsSignature(saleItems = []) {
  const aggregated = new Map();
  (saleItems || []).forEach(item => {
    const invId = Number(item?.inventory_id || 0);
    const varId = Number(item?.variant_id || 0);
    const qty = Math.max(1, Number(item?.qty || 1));
    if (!invId) return;
    const key = `${invId}:${varId}`;
    aggregated.set(key, (aggregated.get(key) || 0) + qty);
  });
  return [...aggregated.entries()]
    .map(([key, qty]) => {
      const [invId, varId] = key.split(":").map(Number);
      return { invId, varId, qty };
    })
    .sort((a, b) => a.invId - b.invId || a.varId - b.varId || a.qty - b.qty)
    .map(entry => `${entry.invId}:${entry.varId}:${entry.qty}`)
    .join(",");
}

function buildCurrentReviewedCheckoutSnapshot() {
  const selection = resolveActiveCheckoutSelection();
  const items = selection.items || [];
  const composition = getCheckoutComposition(items);
  const selectedAddons = getSelectedCheckoutAddons();
  const packageConfig = selection.directPackage && typeof collectCheckoutPackageConfiguration === "function"
    ? collectCheckoutPackageConfiguration()
    : { additionalTotal: 0, selectedVariants: {} };
  const bookingSubtotal = typeof getBookingCartSubtotal === "function"
    ? getBookingCartSubtotal(composition.bookingItems || [])
    : 0;
  const salesSubtotal = typeof getBookingCartSubtotal === "function"
    ? getBookingCartSubtotal(composition.saleItems || [])
    : 0;
  const additionalCharges = composition.hasBookingItems
    ? (typeof getCheckoutAddonsTotal === "function" ? getCheckoutAddonsTotal(selectedAddons) : 0) + Number(packageConfig.additionalTotal || 0)
    : 0;
  const paymentOption = composition.mode === "sale" ? "full" : getSelectedBookingPaymentPlan();
  const breakdown = typeof getCheckoutPaymentBreakdown === "function"
    ? getCheckoutPaymentBreakdown({ bookingSubtotal, salesSubtotal, additionalCharges, paymentPlan: paymentOption })
    : { totalOrderValue: 0, requiredPaymentNow: 0, remainingBookingBalance: 0, bookingRequiredNow: 0, salesRequiredNow: 0 };

  const readFieldValue = id => (typeof document !== "undefined" ? String(document.getElementById(id)?.value || "").trim() : "");
  const normalizeDateField = val => (typeof dateOnly === "function" ? dateOnly(val) : String(val || "").trim());
  const eventStartDate = normalizeDateField(readFieldValue("cco-date"));
  const eventEndDate = normalizeDateField(readFieldValue("cco-end-date")) || eventStartDate;

  const eventSchedule = composition.mode !== "sale"
    ? {
        event_date: eventStartDate,
        event_end_date: eventEndDate,
        event_start_time: readFieldValue("cco-start-time"),
        event_end_time: readFieldValue("cco-end-time"),
        event_type: readFieldValue("cco-event-type") || String(checkoutWizardState.eventType || "").trim(),
        rental_return_method: typeof getSelectedRentalReturnMethod === "function" ? getSelectedRentalReturnMethod() : "",
        venue_sig: [
          readFieldValue("cco-venue-province-code"),
          readFieldValue("cco-venue-city-code"),
          readFieldValue("cco-venue-barangay-code"),
          readFieldValue("cco-venue-name")
        ].join("|")
      }
    : null;

  const shopValues = composition.mode !== "booking" && typeof getCheckoutShopFulfillmentValues === "function"
    ? getCheckoutShopFulfillmentValues()
    : (checkoutWizardState.shopFulfillment || {});
  const fulfillment = composition.mode !== "booking"
    ? {
        fulfillment_method: String(shopValues.method || "").trim().toLowerCase(),
        pickup_date: String(shopValues.date || "").trim(),
        pickup_time: String(shopValues.time || "").trim(),
        delivery_address: String(shopValues.method || "").toLowerCase() === "delivery"
          ? String(shopValues.address || "").trim()
          : ""
      }
    : null;

  const cartSignature = getCheckoutLineSignature(items);
  const addonsSignature = getCheckoutLineSignature(selectedAddons);
  const salesItemsSig = buildCanonicalSalesItemsSignature(composition.saleItems);
  const packageId = selection.directPackage?.package_id ? Number(selection.directPackage.package_id) : null;
  const cateringPax = checkoutRequiresCateringGuestCount() ? Number(getTrustedCheckoutCateringPax() || 0) : null;
  const aiIdentity = window.aiCheckoutDraft?.id
    ? `${Number(window.aiCheckoutDraft.id)}:${Number(window.aiCheckoutDraft.version || 0)}`
    : null;

  const fingerprintPayload = {
    mode: composition.mode,
    source: aiIdentity ? "ai_checkout_draft" : selection.source,
    ai: aiIdentity,
    package_id: packageId,
    cart_sig: cartSignature,
    addons_sig: addonsSignature,
    sales_items_sig: salesItemsSig,
    selected_variants: packageConfig.selectedVariants || {},
    catering_pax: cateringPax,
    payment_option: paymentOption,
    event_schedule: eventSchedule,
    fulfillment,
    total_amount: breakdown.totalOrderValue,
    payment_required_now: breakdown.requiredPaymentNow
  };

  return {
    mode: composition.mode,
    source: selection.source,
    package_id: packageId,
    cart_signature: cartSignature,
    addons_signature: addonsSignature,
    sales_items_sig: salesItemsSig,
    payment_option: paymentOption,
    event_schedule: eventSchedule,
    fulfillment,
    totals: {
      booking_subtotal: bookingSubtotal,
      sales_subtotal: salesSubtotal,
      additional_charges: additionalCharges,
      total_amount: breakdown.totalOrderValue,
      payment_required_now: breakdown.requiredPaymentNow,
      remaining_balance: breakdown.remainingBookingBalance
    },
    fingerprint: JSON.stringify(fingerprintPayload)
  };
}

function savePendingCustomerCheckout(details = {}) {
  const selection = resolveActiveCheckoutSelection();
  const directPackage = selection.directPackage;
  const { checkout_url: discardedCheckoutUrl, ...safeDetails } = details;
  const existing = getPendingCustomerCheckout();
  const nextAttemptKey = safeDetails.checkout_attempt_key || checkoutWizardState.attemptKey;
  const sameAttempt = Boolean(existing && existing.checkout_attempt_key && existing.checkout_attempt_key === nextAttemptKey);
  const reviewedSnapshot = buildCurrentReviewedCheckoutSnapshot();
  const pending = {
    ...(sameAttempt ? existing : {}),
    mode: checkoutWizardState.mode,
    checkout_attempt_key: nextAttemptKey,
    ...safeDetails,
    form_draft: captureCheckoutFormDraft(),
    customer_id: Number(getLoggedInCustomer()?.id || 0),
    cart_snapshot: directPackage ? [] : selection.items,
    cart_signature: reviewedSnapshot.cart_signature,
    checkout_fingerprint: reviewedSnapshot.fingerprint,
    reviewed_snapshot: reviewedSnapshot,
    direct_package: directPackage,
    checkout_selection_source: selection.source,
    selected_addons: getSelectedCheckoutAddons(),
    selection_modified_since_save: false,
    restored_on_return: false,
    created_at: new Date().toISOString()
  };
  try {
    sessionStorage.setItem(PENDING_CUSTOMER_CHECKOUT_KEY, JSON.stringify(pending));
  } catch (error) {
    console.error("Unable to persist checkout recovery state:", error);
  }
  return pending;
}

function clearPendingCustomerCheckout() {
  try {
    localStorage.removeItem(PENDING_CUSTOMER_CHECKOUT_KEY);
    sessionStorage.removeItem(PENDING_CUSTOMER_CHECKOUT_KEY);

    sessionStorage.removeItem("yps_checkout_recovery_draft");
    pendingCheckoutFormRestore = null;
  } catch (error) {
    console.error("Unable to clear checkout recovery state:", error);
  }
}

function restorePendingCheckoutCart(pending = getPendingCustomerCheckout()) {
  if (!pending || Number(pending.customer_id) !== Number(getLoggedInCustomer()?.id || 0)) return;
  const selectionChanged = Boolean(pending.selection_modified_since_save);



  if (pending.form_draft) {
    pendingCheckoutFormRestore = selectionChanged
      ? { ...pending.form_draft, ai: window.aiCheckoutDraft || null }
      : pending.form_draft;
  }
  if (pending.checkout_attempt_key) checkoutWizardState.attemptKey = pending.checkout_attempt_key;
  if (selectionChanged || pending.restored_on_return) return;
  if (pending.form_draft?.ai) window.aiCheckoutDraft = pending.form_draft.ai;
  if (pending.form_draft?.shopFulfillment) checkoutWizardState.shopFulfillment = pending.form_draft.shopFulfillment;
  if (pending.form_draft?.paymentPlan) checkoutWizardState.paymentPlan = pending.form_draft.paymentPlan;
  const current = DB.cart();
  if (current.length === 0 && Array.isArray(pending.cart_snapshot) && pending.cart_snapshot.length > 0) {
    DB.set("cart", pending.cart_snapshot.map(item => ({ ...item })));
  }
  if (pending.direct_package && !getDirectPackageBooking()) {
    sessionStorage.setItem(DIRECT_PACKAGE_BOOKING_KEY, JSON.stringify(pending.direct_package));
  }
  if (pending.checkout_selection_source) setCheckoutSelectionSource(pending.checkout_selection_source);
  else if (pending.direct_package) setCheckoutSelectionSource(pending.direct_package.custom_ai_package ? "ai_package" : "direct_package");
  else if ((pending.cart_snapshot || []).length) setCheckoutSelectionSource("cart");
  if (Array.isArray(pending.selected_addons) && !getSelectedCheckoutAddons().length) setSelectedCheckoutAddons(pending.selected_addons);
  if (pending.mode) setCheckoutMode(pending.mode);
  try {
    pending.restored_on_return = true;
    sessionStorage.setItem(PENDING_CUSTOMER_CHECKOUT_KEY, JSON.stringify(pending));
  } catch {}
}

function removeCompletedCheckoutLines(pending = getPendingCustomerCheckout()) {
  if (!pending) return;
  const completedQty = new Map(
    (pending.cart_snapshot || []).map(item => [String(item.id), Math.max(1, Number(item.qty || 1))])
  );
  const remaining = DB.cart().flatMap(item => {
    const paidQty = completedQty.get(String(item.id)) || 0;
    if (!paidQty) return [item];
    const quantityLeft = Number(item.qty || 0) - paidQty;
    return quantityLeft > 0 ? [{ ...item, qty: quantityLeft }] : [];
  });
  DB.set("cart", remaining);
  if (pending.direct_package) clearDirectCheckoutSelection({ clearAddons: false });
  setSelectedCheckoutAddons([]);
  sessionStorage.removeItem("checkout_mode");
  clearCheckoutSelectionSource();
  window.aiCheckoutDraft = null;
}

function isSaleOnlyCart(cart = DB.cart()) {
  return getCheckoutComposition(cart).mode === "sale";
}

function isRentalOnlyCart(cart = getActiveCheckoutCart(), selectedAddons = getSelectedCheckoutAddons()) {
  const bookingItems = [...(cart || []), ...(selectedAddons || [])]
    .filter(item => String(item.item_type || "").toLowerCase() !== "for_sale");
  return bookingItems.length > 0 && bookingItems.every(item =>
    ["for_rent", "event_addon"].includes(String(item.item_type || "").toLowerCase())
  );
}

function buildRentalAvailabilityItems(cart = getActiveCheckoutCart(), selectedAddons = []) {
  const mergedItems = new Map();
  const addInventoryItem = (item, quantityMultiplier = 1) => {
    if (!item || typeof item !== "object") return;
    const rootItemType = String(item.item_type || "").trim().toLowerCase();
    const configuredItemType = String(item.configuration?.item_type || "").trim().toLowerCase();
    const itemType = ["for_rent", "event_addon"].includes(rootItemType) ? rootItemType : configuredItemType;
    if (!["for_rent", "event_addon"].includes(itemType)) return;
    const inventoryId = Number(item.inventory_id || item.configuration?.inventory_id || 0);
    const qty = Number(item.qty_needed ?? item.qty ?? item.quantity ?? 0) * Number(quantityMultiplier || 1);
    if (!Number.isInteger(inventoryId) || inventoryId <= 0 || !Number.isFinite(qty) || qty <= 0) return;

    const existing = mergedItems.get(inventoryId);
    if (existing) {
      existing.qty += qty;
      return;
    }

    mergedItems.set(inventoryId, {
      inventory_id: inventoryId,
      qty,
      item_name: String(item.item_name || item.name || "Rental item"),
      item_type: itemType
    });
  };

  const visit = (item, quantityMultiplier = 1) => {
    addInventoryItem(item, quantityMultiplier);
    const packageItems = [];
    const seenPackageLines = new Set();
    [...(Array.isArray(item?.includedItems) ? item.includedItems : []), ...(Array.isArray(item?.rawItems) ? item.rawItems : [])].forEach(child => {
      const signature = `${Number(child?.inventory_id || child?.configuration?.inventory_id || 0)}:${String(child?.item_type || child?.configuration?.item_type || "").toLowerCase()}:${Number(child?.qty_needed ?? child?.qty ?? child?.quantity ?? 0)}`;
      if (seenPackageLines.has(signature)) return;
      seenPackageLines.add(signature);
      packageItems.push(child);
    });
    packageItems.forEach(child => visit(child, Number(quantityMultiplier || 1) * Math.max(1, Number(item.qty || 1))));
  };

  (cart || []).forEach(item => visit(item));
  (selectedAddons || []).forEach(item => visit(item));

  return Array.from(mergedItems.values());
}

function setCheckoutMode(mode) {
  sessionStorage.setItem("checkout_mode", ["booking", "sale", "combined"].includes(mode) ? mode : "booking");
}

function getCheckoutMode() {
  const savedMode = sessionStorage.getItem("checkout_mode");

  if (["sale", "booking", "combined"].includes(savedMode)) {
    return savedMode;
  }

  const inferredMode = getCheckoutComposition(getCartDisplayItems(DB.cart())).mode;
  setCheckoutMode(inferredMode);
  return inferredMode;
}

function getCheckoutModeLabel() {
  const mode = getCheckoutMode();
  return mode === "combined" ? "Checkout Payment" : mode === "sale" ? "Order Payment" : "Booking Payment";
}

function goToCheckout() {
  startCheckoutFlow();
}

async function startCheckoutFlow() {
  const selection = resolveActiveCheckoutSelection();
  const cart = selection.items;

  if (!cart.length) {
    showToast("error", "No selection yet.");
    return;
  }

  if (!selection.directPackage && typeof validateCartBeforeCheckout === "function") {
    const isValid = await validateCartBeforeCheckout(true);
    if (!isValid) return;
  }

  const composition = getCheckoutComposition(cart);
  const checkoutType = composition.mode;
  setCheckoutMode(checkoutType);

  const customer = getLoggedInCustomer();

  if (!customer) {
    sendGuestToLoginForCheckout(checkoutType);
    return;
  }

  closeCartPanel();
  resetCheckoutWizard(checkoutType);
  switchView("customer", "checkout");
  updateCustomerHeaderUI();
}

function sendGuestToLoginForCheckout(checkoutType = getActiveDirectPackageBooking() ? "booking" : getCheckoutComposition(getActiveCheckoutCart()).mode) {
  closeCartPanel();

  sessionStorage.setItem("checkout_mode", checkoutType);
  sessionStorage.setItem("redirect_after_login", "products_cart");

  showToast("info", checkoutType === "combined"
    ? "Please log in first to continue checkout."
    : checkoutType === "sale"
      ? "Please log in first to continue your order."
      : "Please log in first to continue booking.");
  switchView("auth", "login");
}


function renderCheckout() {
  const cart = getCartDisplayItems(DB.cart());
  const items = document.getElementById('co-items');
  if (!items) return;

  if (!cart.length) {
    items.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
  <span class="material-symbols-rounded">event_available</span>
</div>
        <h3>No selection yet</h3>
        <button class="btn btn-outline btn-sm" data-csp-click="showSection" data-csp-arg-0="guest" data-csp-arg-0-kind="string" data-csp-arg-1="products" data-csp-arg-1-kind="string">Browse Shop Items</button>
      </div>
    `;
    document.getElementById('co-total').textContent = formatPesoText(0);
    return;
  }

  const total = cart.reduce((a, c) => a + (Number(c.price || 0) * Number(c.qty || 0)), 0);

  const paymentLabel = 'Fixed 50% Downpayment';
  const requiredNow = total * 0.50;
  const remainingBalance = total - requiredNow;

  items.innerHTML = `
    <div class="party-summary-list">
    ${cart.map((c, index) => `
      <div class="party-summary-item">
        <div class="party-summary-thumb">
          <div class="party-summary-thumb-fallback">
            <span class="material-symbols-rounded">${c.type === 'package' ? 'redeem' : 'category'}</span>
          </div>
        </div>
        <div class="party-summary-info">
          <strong>${escHtml(c.name)}</strong>
          <small>Quantity: ${c.qty}</small>
        </div>
        <div class="party-summary-price">${formatPesoHtml(Number(c.price || 0) * Number(c.qty || 0))}</div>
      </div>
    `).join('')}
    </div>

    <div class="party-payment-breakdown">
      <div>
        <span>Booking Downpayment</span>
        <strong>${paymentLabel}</strong>
      </div>
      <div class="is-highlight">
        <span>Pay Now</span>
        <strong>${formatPesoHtml(requiredNow)}</strong>
      </div>
      <div>
        <span>Remaining Balance</span>
        <strong>${formatPesoHtml(remainingBalance)}</strong>
      </div>
    </div>
  `;

  const t = document.getElementById('co-total');
  if (t) t.textContent = formatPesoText(total);
}

function guestCheckoutPrompt(){
  if(getLoggedInCustomer()){startCheckoutFlow();}
  else{const p=document.getElementById('co-login-prompt');if(p){p.hidden=false;p.scrollIntoView({behavior:'smooth'});}}
}

function setupCustomerCheckoutDateField() {
  const startInput = document.getElementById("cco-date");
  const endInput = document.getElementById("cco-end-date");
  const todayStr = getTodayLocalDateString();

  if (startInput) {
    startInput.min = todayStr;

    if (startInput.value && isPastBookingDate(startInput.value)) {
      startInput.value = "";
    }

    startInput.removeEventListener("change", syncCheckoutDateRange);
    startInput.addEventListener("change", syncCheckoutDateRange);
  }

  if (endInput) {
    endInput.min = startInput?.value || todayStr;

    if (endInput.value && isPastBookingDate(endInput.value)) {
      endInput.value = "";
    }

    endInput.removeEventListener("change", checkCustomerCheckoutAvailability);
    endInput.addEventListener("change", checkCustomerCheckoutAvailability);
  }
  [startInput, endInput].filter(Boolean).forEach(refreshCheckoutDateControl);
}

async function loadEventAddonPanel() {
  const panel = document.getElementById("cco-addon-list");
  if (!panel) return;

  try {
    let services = Array.isArray(customerServicesCache) ? customerServicesCache : [];
    if (!services.length) {
      const response = await fetch("/api/services");
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.error || "Failed to load services.");
      services = (Array.isArray(data) ? data : []).map(normalizeServiceCatalogItem);
    }

    const eventAddons = [
      ...(Array.isArray(customerInventoryCache) ? customerInventoryCache : []),
      ...(Array.isArray(guestInventoryCache) ? guestInventoryCache : [])
    ].filter(item => String(item.item_type || "").toLowerCase() === "event_addon");
    services = [...services, ...eventAddons];

    const excludedKeys = getActiveCheckoutAddonExclusionKeys();
    services = [...new Map(services
      .map(item => [getCheckoutAddonKey(item), item])
      .filter(([key]) => key && !excludedKeys.has(key))).values()];

    if (!services.length) {
      panel.innerHTML = `<p class="addon-list__empty">No event add-ons are currently available.</p>`;
      return;
    }


    const grouped = {};
    for (const svc of services) {
      const cat = svc.category || "Services";
      if (!grouped[cat]) grouped[cat] = [];
      grouped[cat].push(svc);
    }

    let html = "";
    for (const [cat, items] of Object.entries(grouped)) {
      html += `<div><strong class="addon-group-label">${escHtml(cat)}</strong></div>`;
      for (const svc of items) {
        const isService = isServiceCatalogItem(svc);
        const addonKey = getCheckoutAddonKey(svc);
        const selectedAddon = getSelectedCheckoutAddons().find(item => getCheckoutAddonKey(item) === addonKey);
        const requiresConfiguration = isService && serviceHasCustomerSelectableChoices(svc);
        const isAvailable = isService ? normalize(svc.status) === "active" : Number(svc.quantity || 0) > 0;
        const unavailableClass = isAvailable ? "" : " addon-service-row--unavailable";
        const nameClass = isAvailable ? "addon-service-row__name" : "addon-service-row__name addon-service-row__name--unavailable";
        const displayedPrice = Number(selectedAddon?.price ?? svc.price ?? 0);
        const priceLabel = displayedPrice > 0 ? formatPesoText(displayedPrice) : "Price on request";
        const typeLabel = svc.price_unit || "per service";
        html += requiresConfiguration ? `
          <article class="addon-service-row addon-service-row--configurable${unavailableClass}">
            <div>
              <div class="${nameClass}">${escHtml(svc.service_name || svc.item_name || svc.name || "")}${isAvailable ? "" : '<span class="addon-service-row__unavailable-badge">Unavailable</span>'}</div>
              <div class="addon-service-row__price">${escHtml(priceLabel)} ${escHtml(typeLabel)}</div>
              ${selectedAddon ? renderStructuredCartSummary(selectedAddon) : `<div class="addon-service-row__desc">Complete the service choices before adding it.</div>`}
            </div>
            <div class="addon-service-row__actions">
              ${selectedAddon ? `<button type="button" class="btn btn-outline btn-sm js-edit-checkout-addon" data-service-id="${Number(svc.id)}">Edit</button><button type="button" class="party-summary-link-btn danger js-remove-checkout-addon" data-addon-key="${escHtml(addonKey)}">Remove</button>` : `<button type="button" class="btn btn-outline btn-sm js-configure-checkout-addon" data-service-id="${Number(svc.id)}" ${isAvailable ? "" : "disabled"}>Configure &amp; Add</button>`}
            </div>
          </article>` : `
          <label class="addon-service-row${unavailableClass}">
            <input
              type="checkbox"
              class="cco-addon-check"
              data-id="${escHtml(String(svc.id))}"
              data-name="${escHtml(svc.item_name || svc.name || "")}"
              data-price="${escHtml(String(svc.price || 0))}"
              data-type="${escHtml(svc.item_type || "event_addon")}" 
              data-category="${escHtml(svc.category || "")}" 
              data-description="${escHtml(svc.description || "")}" 
              data-min-pax="${escHtml(String(svc.min_pax || 0))}"
              data-max-pax="${escHtml(String(svc.max_pax || 0))}"
              data-addon-key="${escHtml(addonKey)}"
              ${isAvailable ? "" : "disabled"}
              data-csp-change="updateSelectedAddons"
            >
            <div>
              <div class="${nameClass}">
                ${escHtml(svc.service_name || svc.item_name || svc.name || "")}
                ${isAvailable ? "" : '<span class="addon-service-row__unavailable-badge">Unavailable</span>'}
              </div>
              <div class="addon-service-row__price">${escHtml(priceLabel)} ${escHtml(typeLabel)}</div>
              ${
                (() => {
                  const parsed = parseCateringDescription(svc.description || "");
                  return parsed.publicDescription ? `<div class="addon-service-row__desc">${escHtml(parsed.publicDescription)}</div>` : "";
                })()
              }
              ${isCateringCatalogItem(svc) ? renderCateringDetails(svc) : ""}
            </div>
          </label>`;
      }
    }

    panel.innerHTML = html;

    const selectedKeys = new Set(getSelectedCheckoutAddons().map(getCheckoutAddonKey));
    panel.querySelectorAll(".cco-addon-check").forEach(cb => {
      cb.checked = selectedKeys.has(cb.dataset.addonKey);
    });
  } catch (err) {
    console.error("loadEventAddonPanel error:", err);
    panel.innerHTML = `<p class="addon-list__empty">Could not load add-on services. You may proceed without them.</p>`;
  }
}


function updateSelectedAddons() {
  const checkboxes = [...document.querySelectorAll(".cco-addon-check")];
  const existing = new Map(getSelectedCheckoutAddons().map(item => [getCheckoutAddonKey(item), item]));
  const checkboxKeys = new Set(checkboxes.map(cb => cb.dataset.addonKey));
  checkboxKeys.forEach(key => existing.delete(key));
  checkboxes.filter(cb => cb.checked).forEach(cb => existing.set(cb.dataset.addonKey, {
    inventory_id: Number(cb.dataset.id),
    service_id: (cb.dataset.type === "service" || cb.dataset.type === "event_service") ? Number(cb.dataset.id) : null,
    qty: 1,
    item_name: cb.dataset.name,
    price: Number(cb.dataset.price || 0),
    item_type: cb.dataset.type === "service" ? "event_service" : cb.dataset.type || "event_addon",
    category: cb.dataset.category || "",
    description: cb.dataset.description || "",
    min_pax: Number(cb.dataset.minPax || 0) || null,
    max_pax: Number(cb.dataset.maxPax || 0) || null,
    host_selection: null
  }));
  markCheckoutAttemptForReview();
  markPendingCheckoutSelectionModified();
  setSelectedCheckoutAddons([...existing.values()]);
  renderCustomerCheckout();
}

function getCheckoutAddonKey(item = {}) {
  const type = String(item.item_type || item.type || "").toLowerCase();
  const isPhysicalInventory = ["for_sale", "for_rent", "event_addon"].includes(type);
  const isService = type === "service" || type === "event_service" || (!isPhysicalInventory && isServiceCatalogItem(item));
  const id = isService
    ? positiveCartInteger(item.service_id) || positiveCartInteger(item.id) || positiveCartInteger(item.inventory_id)
    : positiveCartInteger(item.inventory_id) || positiveCartInteger(item.id);
  return id ? `${isService ? "service" : "inventory"}:${id}` : "";
}

function getActiveCheckoutAddonExclusionKeys() {
  const keys = new Set();
  const composition = getCheckoutComposition(getActiveCheckoutCart());
  composition.serviceItems.forEach(item => keys.add(`service:${getCheckoutServiceId(item)}`));
  composition.eventAddonItems.forEach(item => keys.add(`inventory:${positiveCartInteger(item.inventory_id)}`));
  const directPackage = getActiveDirectPackageBooking();
  (directPackage?.rawServices || directPackage?.includedServices || []).forEach(item => {
    const id = positiveCartInteger(item.service_id) || positiveCartInteger(item.id);
    if (id) keys.add(`service:${id}`);
  });
  (directPackage?.rawItems || directPackage?.includedItems || []).forEach(item => {
    const id = positiveCartInteger(item.inventory_id) || positiveCartInteger(item.id);
    if (id) keys.add(`inventory:${id}`);
  });
  keys.delete("service:0");
  keys.delete("inventory:0");
  return keys;
}

function getSelectedCheckoutAddons() {
  try {
    return JSON.parse(sessionStorage.getItem("checkout_event_addons") || "[]")
      .map(item => {
        const itemType = item.item_type === "service" ? "event_service" : String(item.item_type || "").toLowerCase();
        if (itemType === "event_service") {
          return {
            ...item,
            item_type: itemType,
            service_id: positiveCartInteger(item.service_id) || positiveCartInteger(item.inventory_id),
            qty: 1
          };
        }
        return {
          ...item,
          item_type: itemType,
          inventory_id: positiveCartInteger(item.inventory_id),
          qty: positiveCartInteger(item.qty, 1)
        };
      })
      .filter(item => item.item_type === "event_service"
        ? positiveCartInteger(item.service_id)
        : positiveCartInteger(item.inventory_id));
  } catch {
    return [];
  }
}

function getCheckoutAddonsTotal(addons = getSelectedCheckoutAddons()) {
  return addons.reduce((sum, item) => {
    return sum + (Number(item.price || 0) * Math.max(1, Number(item.qty || 1)));
  }, 0);
}

function setSelectedCheckoutAddons(addons = []) {
  const excludedKeys = getActiveCheckoutAddonExclusionKeys();
  const unique = new Map();
  (addons || []).forEach(item => {
    const key = getCheckoutAddonKey(item);
    if (key && !excludedKeys.has(key) && !unique.has(key)) unique.set(key, item);
  });
  sessionStorage.setItem(
    "checkout_event_addons",
    JSON.stringify(
      [...unique.values()]
        .map(item => {
          const itemType = item.item_type === "service" ? "event_service" : String(item.item_type || "").toLowerCase();
          return {
            ...item,
            item_type: itemType,
            service_id: itemType === "event_service"
              ? positiveCartInteger(item.service_id) || positiveCartInteger(item.inventory_id)
              : item.service_id,
            inventory_id: itemType === "event_service"
              ? item.inventory_id
              : positiveCartInteger(item.inventory_id),
            qty: itemType === "event_service" ? 1 : positiveCartInteger(item.qty, 1)
          };
        })
        .filter(item => item.item_type === "event_service"
          ? positiveCartInteger(item.service_id)
          : positiveCartInteger(item.inventory_id))
    )
  );
}

function removeCheckoutAddon(addonId) {
  const key = String(addonId || "").includes(":") ? String(addonId) : `inventory:${Number(addonId || 0)}`;
  const current = getSelectedCheckoutAddons();
  current.filter(item => getCheckoutAddonKey(item) === key).forEach(item => {
    customizationReferenceFiles.delete(String(item.id || ""));
  });
  const next = current.filter(item => getCheckoutAddonKey(item) !== key);
  markCheckoutAttemptForReview();
  markPendingCheckoutSelectionModified();
  setSelectedCheckoutAddons(next);
  const checkbox = Array.from(document.querySelectorAll(".cco-addon-check"))
    .find(input => input.dataset.addonKey === key);
  if (checkbox) checkbox.checked = false;
  renderCustomerCheckout();
}

function changeCheckoutAddonQty(addonId, delta) {
  const id = Number(addonId || 0);
  const next = getSelectedCheckoutAddons().map(item => {
    if (Number(item.inventory_id) !== id) return item;
    return {
      ...item,
      qty: Math.max(1, Number(item.qty || 1) + Number(delta || 0))
    };
  });
  markCheckoutAttemptForReview();
  markPendingCheckoutSelectionModified();
  setSelectedCheckoutAddons(next);
  renderCustomerCheckout();
}

function hasPackageEditableConfiguration(packageItem = {}) {
  const packageId = positiveCartInteger(packageItem.package_id);
  const packageAddons = Array.isArray(packageItem.selectedAddons)
    ? packageItem.selectedAddons
    : getSelectedCheckoutAddons().filter(addon => Number(addon.source_package_id || 0) === packageId);
  const hasSavedConfiguration = Boolean(
    Object.keys(packageItem.selected_variants || {}).length
    || (Array.isArray(packageItem.selected_dishes) && packageItem.selected_dishes.length)
    || Object.keys(packageItem.service_options || {}).length
    || (Array.isArray(packageItem.structured_services) && packageItem.structured_services.length)
    || (Array.isArray(packageItem.reference_images) && packageItem.reference_images.length)
  );
  return Boolean(
    (Array.isArray(packageItem.requiredOptions) && packageItem.requiredOptions.length)
    || packageAddons.some(addon => Number(addon.source_package_id || 0) === packageId)
    || (Array.isArray(packageItem.rawItems) && packageItem.rawItems.some(entry =>
      entry.requires_variant_selection || entry.requires_reference_image || Number(entry.is_customizable || 0) === 1
    ))
    || (Array.isArray(packageItem.rawServices) && packageItem.rawServices.some(entry =>
      entry.requires_reference_image
      || entry.requires_catering_dish_selection
      || entry.requires_serving_style_selection
      || entry.requires_coverage_type_selection
      || entry.requires_duration_selection
      || entry.requires_deliverable_selection
      || Number(entry.is_customizable || 0) === 1
      || (Array.isArray(entry.option_groups) && entry.option_groups.length)
    ))
    || hasSavedConfiguration
  );
}

function hasCustomerEditableCartOptions(item = {}) {
  if (item.type === "package" || positiveCartInteger(item.package_id)) {
    return hasPackageEditableConfiguration(item);
  }
  const hasSelectedOptions = Array.isArray(item.selected_options)
    ? item.selected_options.length > 0
    : Boolean(item.selected_options);
  const hasCustomerOptions = Array.isArray(item.customer_options)
    ? item.customer_options.length > 0
    : Boolean(item.customer_options);
  const structuredSelection = item.host_selection && typeof item.host_selection === "object"
    ? item.host_selection
    : null;
  const structuredCategory = normalizeServiceCategoryName(structuredSelection?.category || "");
  const hasStructuredSelection = Boolean(structuredSelection && (
    (Array.isArray(structuredSelection.groups) && structuredSelection.groups.some(group => (group.selected_options || []).length))
    || structuredSelection.custom_preference
    || structuredSelection.customer_notes
    || structuredSelection.special_hosting_requests
    || structuredSelection.special_performance_requests
    || structuredSelection.special_sound_requests
    || structuredSelection.special_lighting_requests
    || (Array.isArray(structuredSelection.reference_images) && structuredSelection.reference_images.length)
    || (Array.isArray(structuredSelection.dish_groups) && structuredSelection.dish_groups.length)
    || structuredSelection.coverage_type_id
    || (Array.isArray(structuredSelection.optional_deliverables) && structuredSelection.optional_deliverables.length)
    || ["Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator"].includes(structuredCategory)
  ));
  return Boolean(
    Number(item.is_customizable || 0) === 1
    || item.customization_request
    || item.variant_id
    || item.selected_color
    || item.selected_size
    || item.selected_variant
    || hasSelectedOptions
    || hasCustomerOptions
    || item.requires_reference_image
    || item.requires_variant_selection
    || item.requires_catering_dish_selection
    || item.requires_serving_style_selection
    || item.requires_coverage_type_selection
    || item.requires_duration_selection
    || item.requires_deliverable_selection
    || item.selected_serving_style
    || (Array.isArray(item.selected_dishes) && item.selected_dishes.length)
    || hasStructuredSelection
  );
}

function getCartEditActionLabel(item = {}) {
  if (item.type === "package") return "Edit Package";
  if (isCateringCatalogItem(item)) return "Edit Catering";
  if (String(item.item_type || "").toLowerCase() === "event_service" || item.type === "service") return "Edit Service";
  return "Edit Item";
}

function renderCheckoutSummaryActions(item = {}) {
  if (item.ai_checkout_draft) return "";
  const id = escHtml(String(item.id || ""));
  const isEventService = String(item.item_type || "").toLowerCase() === "event_service" || item.type === "service";
  const canEditQty = item.type !== "package" && !isEventService;
  const hasOptions = hasCustomerEditableCartOptions(item);

  return `
    <div class="party-summary-actions">
      ${canEditQty ? `
        <div class="party-summary-qty" aria-label="Edit quantity">
          <button type="button" data-csp-click="changeQty" data-csp-arg-0="${id}" data-csp-arg-0-kind="string" data-csp-arg-1="-1" data-csp-arg-1-kind="number" aria-label="Decrease quantity"><span class="material-symbols-rounded">remove</span></button>
          <span>${Number(item.qty || 0)}</span>
          <button type="button" data-csp-click="changeQty" data-csp-arg-0="${id}" data-csp-arg-0-kind="string" data-csp-arg-1="1" data-csp-arg-1-kind="number" aria-label="Increase quantity"><span class="material-symbols-rounded">add</span></button>
        </div>
      ` : ""}
      ${hasOptions ? `<button type="button" class="party-summary-link-btn js-summary-edit-item" data-cart-id="${id}">${getCartEditActionLabel(item)}</button>` : ""}
      <button type="button" class="party-summary-link-btn danger" data-csp-click="removeFromCart" data-csp-arg-0="${id}" data-csp-arg-0-kind="string">Remove</button>
    </div>
  `;
}

function renderAiCheckoutDraftEditCard() {
  if (!window.aiCheckoutDraft?.review) return "";
  return `<div class="ai-checkout-edit-card"><span class="material-symbols-rounded">inventory_2</span><div><strong>Custom Package Summary</strong><p>Your custom package was prepared from the selections you made in the Package Builder. Its components are shown in the order summary.</p></div></div>`;
}

function renderStructuredCartSummary(item = {}) {
  const service = item.host_selection;
  if (!service) return "";
  const category = normalizeServiceCategoryName(service.category || "");
  const parts = [];
  if (category === "Catering") {
    const dishGroups = (service.dish_groups || []).filter(group => Array.isArray(group.dishes) && group.dishes.length);
    if (service.serving_style_name) parts.push(service.serving_style_name);
    dishGroups.forEach(group => {
      const count = group.dishes.length;
      const label = String(group.category_name || "dish").replace(/s$/i, "");
      parts.push(`${count} ${label}${count === 1 ? "" : "s"}`);
    });
  }
  else if (category === "Photography & Video") {
    const included = service.included_deliverables || [];
    const optional = service.optional_deliverables || [];
    if (service.coverage_name) parts.push(service.coverage_name);
    if (getServiceDurationSummary(service)) parts.push(getServiceDurationSummary(service));
    if (included.length) parts.push(`${included.length} included deliverable${included.length === 1 ? "" : "s"}`);
    if (optional.length) parts.push(`${optional.length} optional deliverable${optional.length === 1 ? "" : "s"}`);
  }
  else {
    const durationSummary = getServiceDurationSummary(service);
    if (durationSummary) parts.push(durationSummary);
    (service.groups || [])
      .filter(group => !["supported event types", "special program requests"].includes(normalize(group.group_name)))
      .forEach(group => {
        const names = (group.selected_options || []).map(option => option.option_name).filter(Boolean);
        if (names.length) parts.push(names.join(", "));
      });
  }
  return parts.length
    ? `<div class="checkout-structured-service-summary">${parts.map(part => `<small>${escHtml(part)}</small>`).join('<span class="checkout-structured-service-separator" aria-hidden="true">&middot;</span>')}</div>`
    : "";
}

function renderCheckoutSummaryItem(item = {}) {
  const itemTotal = Number(item.price || 0) * Number(item.qty || 0);
  const priceUnit = String(item.price_unit || "").toLowerCase();
  const billingLabel = item.billing_unit_label || (priceUnit === "per pack" ? (Number(item.qty) === 1 ? "pack" : "packs") : priceUnit === "per set" ? (Number(item.qty) === 1 ? "set" : "sets") : priceUnit === "per rental" ? (Number(item.qty) === 1 ? "rental" : "rentals") : (Number(item.qty) === 1 ? "item" : "items"));
  const coverageDetail = priceUnit === "per pack" && item.pieces_per_pack
    ? `${Number(item.pieces_per_pack)} pieces per pack; covers ${Number(item.coverage_quantity || item.requested_quantity || 0)} for the requested ${Number(item.requested_quantity || 0)}`
    : item.capacity_based && item.capacity_per_set
      ? `${Number(item.capacity_per_set)} guests per set; covers up to ${Number(item.coverage_quantity || 0)} guests`
      : "";

  return `
    <div class="party-summary-item">
      <div class="party-summary-thumb">
        ${
          item.image
            ? `<img src="${escHtml(item.image)}" alt="${escHtml(item.name)}">`
            : `
              <div class="party-summary-thumb-fallback">
                <span class="material-symbols-rounded">
                  ${item.type === "package" ? "inventory_2" : "category"}
                </span>
              </div>
            `
        }
      </div>

      <div class="party-summary-info">
        <strong>${escHtml(item.name)}</strong>
        <small>
          ${getCheckoutItemLabel(item)} - ${Number(item.qty || 0)} ${escHtml(billingLabel)}
          ${item.selected_color ? ` - Color: ${escHtml(item.selected_color)}` : ""}
          ${item.selected_size ? ` - Size: ${escHtml(item.selected_size)}` : ""}
        </small>
        <small>Unit price: ${formatPesoHtml(Number(item.price || 0))}${priceUnit ? ` ${escHtml(priceUnit)}` : ""} - Subtotal: ${formatPesoHtml(itemTotal)}</small>
        ${coverageDetail ? `<small>${escHtml(coverageDetail)}</small>` : ""}
        ${isCateringCatalogItem(item) ? renderCateringDetails(item) : ""}
        ${renderStructuredCartSummary(item)}
        ${renderCustomizationDraftSummary(item)}
        ${renderCheckoutPackageBreakdown(item)}
        ${renderCheckoutSummaryActions(item)}
      </div>

      <div class="party-summary-price">
        ${formatPesoHtml(itemTotal)}
      </div>
    </div>
  `;
}

function collectCustomizationRequestsForCheckout(items = [], files = []) {
  const requests = [];
  for (const item of items) {
    const draft = item?.customization_request;
    if (!draft) continue;
    const message = String(draft.message || "").trim().slice(0, 1000);
    const file = customizationReferenceFiles.get(String(item.id || "")) || null;
    const hasTrustedReference = String(draft.trusted_reference_image || "").startsWith("/uploads/");
    if (!message && draft.reference_name && !file && !hasTrustedReference) {
      return {
        ok: false,
        message: `Reattach the Customization Request image for ${item.name || "this item"} before checkout.`
      };
    }
    if (!message && !file && !hasTrustedReference) continue;
    const request = {
      inventory_id: positiveCartInteger(item.inventory_id) || null,
      service_id: positiveCartInteger(item.service_id) || null,
      variant_id: positiveCartInteger(item.variant_id) || null,
      message
    };
    if (file) {
      request.reference_image_index = files.length;
      files.push(file);
    }
    requests.push(request);
  }
  return { ok: true, requests, files };
}

function renderCheckoutCustomizationRequests(items = []) {
  const requests = items.filter(item => {
    const draft = item?.customization_request;
    return draft && (String(draft.message || "").trim() || draft.reference_name);
  });
  if (!requests.length) return "";
  return `<section class="party-summary-section checkout-customization-requests"><div class="party-summary-section-head"><h4>Customization Requests</h4><span>${requests.length} ${requests.length === 1 ? "request" : "requests"}</span></div>${requests.map(item => `<article class="checkout-customization-request"><div><strong>${escHtml(item.name || item.item_name || "Selected item")}</strong>${item.customization_request.message ? `<p>${escHtml(item.customization_request.message)}</p>` : ""}${item.customization_request.reference_name ? `<small><span class="material-symbols-rounded">image</span>${escHtml(item.customization_request.reference_name)}</small>` : ""}<em>Sent to staff only after confirmation</em></div><button type="button" class="party-summary-link-btn ${item.package_customization_key ? "js-edit-package-customization" : "js-summary-edit-item"}" ${item.package_customization_key ? `data-package-customization-key="${escHtml(item.package_customization_key)}"` : `data-cart-id="${escHtml(String(item.id || ""))}"`}>Edit</button></article>`).join("")}</section>`;
}

function getPackageCustomizationReviewItems() {
  const pkg = getActiveDirectPackageBooking();
  if (!pkg) return [];
  const drafts = getPackageCustomizationDrafts();
  return [
    ...(pkg.includedItems || pkg.rawItems || []),
    ...(pkg.includedServices || pkg.rawServices || [])
  ].filter(item => Number(item.is_customizable || 0) === 1).map(item => {
    const key = packageCustomizationDraftKey(pkg.package_id, item);
    const draft = drafts[key] || {};
    return {
      id: key,
      name: packageLineName(item),
      package_customization_key: key,
      customization_request: {
        message: draft.message || "",
        reference_name: customizationReferenceFiles.get(key)?.name || draft.reference_name || ""
      }
    };
  });
}

function renderCheckoutAddonSummary(addons = []) {
  return `
    <section class="party-summary-section js-checkout-addon-summary">
      <div class="party-summary-section-head">
        <h4>Selected Event Add-ons</h4>
        <span>${addons.length ? `${addons.length} selected` : "Optional"}</span>
      </div>
      ${
        addons.length
          ? addons.map(addon => {
              const qty = Math.max(1, Number(addon.qty || 1));
              const subtotal = Number(addon.price || 0) * qty;
              const addonKey = escHtml(getCheckoutAddonKey(addon));
              const isServiceAddon = String(addon.item_type || "").toLowerCase() === "event_service";
              return `
                <div class="party-summary-item party-summary-addon-item">
                  <div class="party-summary-thumb">
                    <div class="party-summary-thumb-fallback">
                      <span class="material-symbols-rounded">design_services</span>
                    </div>
                  </div>
                  <div class="party-summary-info">
                    <strong>${escHtml(addon.item_name || "Event add-on")}</strong>
                    <small>${escHtml(addon.category || "Event Add-on")} - Quantity: ${qty} - Unit: ${formatPesoHtml(Number(addon.price || 0))}</small>
                    ${isCateringCatalogItem(addon) ? renderCateringDetails(addon) : ""}
                    ${isServiceAddon ? renderStructuredCartSummary(addon) : ""}
                    <div class="party-summary-actions">
                      ${isServiceAddon ? `<button type="button" class="party-summary-link-btn js-edit-checkout-addon" data-service-id="${positiveCartInteger(addon.service_id)}">Edit Service</button>` : `<div class="party-summary-qty" aria-label="Edit add-on quantity"><button type="button" data-csp-click="changeCheckoutAddonQty" data-csp-arg-0="${positiveCartInteger(addon.inventory_id)}" data-csp-arg-0-kind="string" data-csp-arg-1="-1" data-csp-arg-1-kind="number" aria-label="Decrease add-on quantity"><span class="material-symbols-rounded">remove</span></button><span>${qty}</span><button type="button" data-csp-click="changeCheckoutAddonQty" data-csp-arg-0="${positiveCartInteger(addon.inventory_id)}" data-csp-arg-0-kind="string" data-csp-arg-1="1" data-csp-arg-1-kind="number" aria-label="Increase add-on quantity"><span class="material-symbols-rounded">add</span></button></div>`}
                      <button type="button" class="party-summary-link-btn danger" data-csp-click="removeCheckoutAddon" data-csp-arg-0="${addonKey}" data-csp-arg-0-kind="string">Remove</button>
                    </div>
                  </div>
                  <div class="party-summary-price">
                    ${formatPesoHtml(subtotal)}
                  </div>
                </div>
              `;
            }).join("")
          : `
            <div class="party-summary-empty-row">
              <span class="material-symbols-rounded">add_circle</span>
              <div>
                <strong>No event add-ons selected.</strong>
                <small>You can choose optional add-ons before payment.</small>
              </div>
            </div>
          `
      }
    </section>
  `;
}

function renderCheckoutSummarySection(title, subtitle, rowsHtml) {
  return `
    <section class="party-summary-section">
      <div class="party-summary-section-head">
        <h4>${escHtml(title)}</h4>
        ${subtitle ? `<span>${escHtml(subtitle)}</span>` : ""}
      </div>
      ${rowsHtml || `
        <div class="party-summary-empty-row">
          <span class="material-symbols-rounded">info</span>
          <div><strong>No selections yet.</strong><small>Add items before continuing.</small></div>
        </div>
      `}
    </section>
  `;
}

function getSelectedCateringServicesForValidation(cart = DB.cart(), addons = getSelectedCheckoutAddons()) {
  const cartServices = (cart || []).filter(item => isCateringCatalogItem(item));
  return [...cartServices, ...addons.filter(item => isCateringCatalogItem(item))];
}

function validateCateringGuestCount(guestCount, services = getSelectedCateringServicesForValidation()) {
  services = services.map(getCurrentCheckoutService).filter(service => {
    const legacy = parseCateringDescription(service.description || "").details;
    return isCateringCatalogItem(service)
      && (Number(service.min_pax ?? legacy.minimum_pax ?? 0) > 0 || Number(service.max_pax ?? legacy.maximum_pax ?? 0) > 0);
  });
  const count = Number(guestCount || 0);
  if (!services.length) return { ok: true };

  if (!count || count <= 0) {
    return {
      ok: false,
      message: "Enter the Catering guest count."
    };
  }

  for (const service of services) {
    const legacy = parseCateringDescription(service.description || "").details;
    const min = Number(service.min_pax ?? legacy.minimum_pax ?? 0);
    const max = Number(service.max_pax ?? legacy.maximum_pax ?? 0);

    if ((min && count < min) || (max && count > max)) {
      const range = min && max ? `${min}\u2013${max}` : min ? `at least ${min}` : `up to ${max}`;
      return {
        ok: false,
        message: `This Catering service supports ${range} guests.`
      };
    }
  }

  return { ok: true };
}

function getBookingCartSubtotal(cart = DB.cart()) {
  return cart.reduce((sum, item) => {
    return sum + (Number(item.price || 0) * Number(item.qty || 0));
  }, 0);
}

const checkoutWizardState = {
  mode: "booking",
  currentStep: 1,
  highestCompletedStep: 0,
  paymentPlan: "50_percent",
  termsAccepted: false,
  isSubmitting: false,
  attemptKey: getOrCreateCheckoutAttemptKey(),
  attemptNeedsReset: false,
  retryDisabledUntil: 0,
  compositionSignature: "",
  eventType: "",
  lastEventTypeError: "",
  shopFulfillment: null
};

function markCheckoutAttemptForReview() {
  checkoutWizardState.attemptNeedsReset = true;
}

function refreshCheckoutAttemptForCurrentSelection() {
  const pending = getPendingCustomerCheckout();
  if (pending?.checkout_attempt_key) {
    checkoutWizardState.attemptKey = pending.checkout_attempt_key;
    return;
  }
  const currentItems = resolveActiveCheckoutSelection().items;
  const currentSignature = getCheckoutAttemptCompositionSignature(currentItems);
  if (!checkoutWizardState.attemptNeedsReset && currentSignature === checkoutWizardState.compositionSignature) {
    return;
  }
  checkoutWizardState.attemptKey = getOrCreateCheckoutAttemptKey({ renew: true });
  checkoutWizardState.attemptNeedsReset = false;
  checkoutWizardState.compositionSignature = currentSignature;
  rememberCheckoutAttemptContext(checkoutWizardState.attemptKey, checkoutWizardState.mode, currentSignature);
}

function resetCheckoutWizard(mode = getCheckoutMode()) {
  checkoutWizardState.mode = ["booking", "sale", "combined"].includes(mode) ? mode : "booking";
  checkoutWizardState.currentStep = 1;
  checkoutWizardState.highestCompletedStep = 0;
  checkoutWizardState.paymentPlan = "50_percent";
  checkoutWizardState.termsAccepted = false;
  checkoutWizardState.isSubmitting = false;
  checkoutWizardState.attemptNeedsReset = false;
  checkoutWizardState.retryDisabledUntil = 0;
  checkoutWizardState.lastEventTypeError = "";
  checkoutWizardState.shopFulfillment = createCheckoutShopFulfillmentState(checkoutWizardState.mode);
  const pending = getPendingCustomerCheckout();
  const activeItems = resolveActiveCheckoutSelection().items;
  const pendingMatches = pending?.checkout_attempt_key
    && pending.mode === checkoutWizardState.mode
    && (!pending.checkout_selection_source || pending.checkout_selection_source === resolveActiveCheckoutSelection().source)
    && Number(pending.customer_id || 0) === Number(getLoggedInCustomer()?.id || 0)
    && pending.cart_signature === getCheckoutLineSignature(activeItems);
  const compositionSignature = getCheckoutAttemptCompositionSignature(activeItems);
  const savedContextMatches = sessionStorage.getItem(ACTIVE_CHECKOUT_ATTEMPT_MODE_KEY) === checkoutWizardState.mode
    && sessionStorage.getItem(ACTIVE_CHECKOUT_ATTEMPT_SIGNATURE_KEY) === compositionSignature
    && Number(sessionStorage.getItem(ACTIVE_CHECKOUT_ATTEMPT_CUSTOMER_KEY) || 0) === Number(getLoggedInCustomer()?.id || 0);
  checkoutWizardState.attemptKey = pendingMatches
    ? pending.checkout_attempt_key
    : getOrCreateCheckoutAttemptKey({ renew: !savedContextMatches });
  checkoutWizardState.compositionSignature = compositionSignature;
  rememberCheckoutAttemptContext(checkoutWizardState.attemptKey, checkoutWizardState.mode, compositionSignature);
}

function normalizeBookingPaymentPlan(value) {
  return value === "full" ? "full" : "50_percent";
}

function getSelectedBookingPaymentPlan() {
  return normalizeBookingPaymentPlan(checkoutWizardState.paymentPlan);
}

function setSelectedBookingPaymentPlan(value) {
  const normalized = normalizeBookingPaymentPlan(value);
  checkoutWizardState.paymentPlan = normalized;
  document.querySelectorAll('input[name="checkout-booking-payment-plan"]').forEach(input => {
    input.checked = input.value === normalized;
  });
  return normalized;
}

function renderBookingPaymentPlanOptions(idPrefix = "cco-payment-option", { combined = false } = {}) {
  const selected = getSelectedBookingPaymentPlan();
  const options = [
    {
      value: "50_percent",
      label: "50% Downpayment",
      description: combined
        ? "Pay 50% of the combined total now. Settle the remaining 50% before the event."
        : "Pay half of the booking total now to reserve your date, items, and services. Settle the remaining balance before the event.",
      recommended: true
    },
    {
      value: "full",
      label: "Pay in Full",
      description: combined
        ? "Pay the complete combined total now with no remaining balance."
        : "Pay the complete booking total now with no remaining booking balance.",
      recommended: false
    }
  ];
  return `
    <fieldset class="checkout-required-choice-group">
      <legend class="form-label">Payment Plan <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></legend>
      <div class="rental-payment-options" role="radiogroup" aria-label="Booking payment plan">
      ${options.map(option => `
        <label class="rental-payment-option">
          <input type="radio" name="checkout-booking-payment-plan" id="${idPrefix}-${option.value}" value="${option.value}" ${selected === option.value ? "checked" : ""}>
          <span class="rental-payment-choice">
            <span class="rental-payment-indicator material-symbols-rounded">check</span>
            <span>
              <span class="rental-payment-option-title">
                <strong>${option.label}</strong>
                ${option.recommended ? '<span class="payment-plan-recommended">Recommended</span>' : ""}
              </span>
              <small>${option.description}</small>
            </span>
          </span>
        </label>
      `).join("")}
      </div>
    </fieldset>
  `;
}

function getBookingPaymentAgreementText({ combined = false, shopOnly = false } = {}) {
  if (shopOnly) return "I understand that all selected shop items are paid in full during checkout.";
  const plan = getSelectedBookingPaymentPlan();
  if (combined) {
    return plan === "full"
      ? "I understand that the complete combined checkout total is being paid in full now."
      : "I understand that I am paying 50% of this combined checkout now and that the remaining balance must be settled before the event.";
  }
  return plan === "full"
    ? "I understand that I am paying the complete booking amount now and will have no remaining booking balance after successful payment."
    : "I understand that I am paying 50% now and that the remaining booking balance must be settled before the event.";
}

function renderCheckoutPaymentTerms({ combined = false, shopOnly = false, includeRefundPolicy = true } = {}) {
  let terms;
  if (shopOnly) {
    terms = [
      ["Full Payment", "All selected shop items require full payment during checkout."],
      ["Payment Confirmation", "The order is confirmed after PayMongo reports a successful payment."],
      ["Fulfillment Details", "Pickup or delivery details must be reviewed before continuing."],
      ...(includeRefundPolicy ? [["Refund Policy", PartyShopPaymentPolicy.refundText]] : []),
      ["Secure Payment", "Payment is completed securely through PayMongo."]
    ];
  } else if (getSelectedBookingPaymentPlan() === "full") {
    terms = [
      [combined ? "Full Combined Payment" : "Full Booking Payment", combined ? "The complete combined checkout total is paid during checkout." : "The complete booking total is paid during checkout."],
      [combined ? "Booking & Order Confirmation" : "Booking Confirmation", combined ? "The booking and shop items order are confirmed after PayMongo reports a successful payment." : "The booking is confirmed after PayMongo reports a successful payment."],
      ["No Remaining Balance", combined ? "No additional combined payment is required after successful full payment." : "No additional booking payment is required after successful full payment."],
      ...(combined ? [["Fulfillment Details", "Pickup or delivery details for selected shop items must be reviewed before continuing."]] : []),
      ...(includeRefundPolicy ? [["Cancellation & Refund Policy", PartyShopPaymentPolicy.refundText]] : []),
      ["Secure Payment", "Payment is completed securely through PayMongo."]
    ];
  } else {
    terms = [
      ["Reservation Payment", combined ? "A 50% downpayment of the combined checkout total is required now." : "A 50% downpayment of the booking total is required to reserve the selected date, items, and services."],
      [combined ? "Booking & Order Confirmation" : "Booking Confirmation", combined ? "The booking and shop items order are confirmed after PayMongo reports a successful payment." : "The booking is confirmed after PayMongo reports a successful payment."],
      ["Remaining Balance", combined ? "The remaining 50% combined balance must be settled before the event begins." : "The remaining 50% booking balance must be settled before the event begins."],
      ...(combined ? [["Fulfillment Details", "Pickup or delivery details for selected shop items must be reviewed before continuing."]] : []),
      ...(includeRefundPolicy ? [["Cancellation & Refund Policy", PartyShopPaymentPolicy.refundText]] : []),
      ["Secure Payment", "Payment is completed securely through PayMongo."]
    ];
  }
  return `
    ${combined ? '<p class="payment-terms-note">The selected payment plan applies to the full combined total, including Booking and Shop Items.</p>' : ""}
    <ol class="payment-terms-list">
      ${terms.map(([title, description]) => `<li><strong>${title}</strong><span>${description}</span></li>`).join("")}
    </ol>
  `;
}

function renderCheckoutTermsAgreement({ combined = false, shopOnly = false } = {}) {
  const mode = shopOnly ? "sale" : combined ? "combined" : "booking";
  return `
    <section class="checkout-terms-panel" aria-labelledby="cco-payment-terms-title">
      <div class="checkout-section-title"><span class="material-symbols-rounded">contract</span><h4 id="cco-payment-terms-title">${shopOnly ? "Order and Payment Terms" : "Booking, Payment, and Cancellation Terms"}</h4></div>
      <div id="cco-payment-terms">${renderCheckoutPaymentTerms({ combined, shopOnly })}</div>
    </section>
`;
}

function getCheckoutAgreementCopy(mode = checkoutWizardState.mode) {
  if (mode === "sale") return "I have reviewed and agree to the order, fulfillment, and payment terms shown above.";
  if (mode === "combined") return "I have reviewed and agree to the booking, shop-item, fulfillment, payment, and cancellation terms shown above.";
  return "I have reviewed and agree to the booking, payment, and cancellation terms shown above.";
}

function renderCheckoutProgress(mode) {
  const steps = mode === "sale"
    ? ["Review Cart", "Fulfillment", "Review & Pay"]
    : mode === "combined"
      ? ["Review", "Event & Fulfillment", "Payment", "Review & Pay"]
      : ["Review", "Event Details", "Payment", "Review & Pay"];
  return `
    <nav class="checkout-progress customer-inner-scroll" aria-label="Checkout progress">
      <ol class="checkout-progress-list">
        ${steps.map((step, index) => `
          <li data-checkout-step="${index + 1}">
            <button type="button" class="checkout-progress-button js-checkout-step" data-step="${index + 1}" disabled>
            <span class="checkout-progress-number" aria-hidden="true">
              <span class="checkout-progress-number-value">${index + 1}</span>
              <span class="checkout-progress-check material-symbols-rounded">check</span>
            </span>
            <span class="checkout-progress-title">${step}</span>
            </button>
          </li>
        `).join("")}
      </ol>
    </nav>
  `;
}

function updateCheckoutProgressState() {
  const page = document.querySelector(".party-checkout-page");
  if (!page) return;
  const activeStep = checkoutWizardState.currentStep;

  page.querySelectorAll("[data-checkout-step]").forEach(step => {
    const stepNumber = Number(step.dataset.checkoutStep);
    const isActive = stepNumber === activeStep;
    const isComplete = stepNumber <= checkoutWizardState.highestCompletedStep && !isActive;
    step.classList.toggle("is-complete", isComplete);
    step.classList.toggle("is-active", isActive);
    if (isActive) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
    const button = step.querySelector(".js-checkout-step");
    if (button) button.disabled = stepNumber > checkoutWizardState.highestCompletedStep || isActive;
  });

  page.querySelectorAll("[data-checkout-section]").forEach(section => {
    const sectionStep = Number(section.dataset.checkoutSection);
    section.hidden = sectionStep !== activeStep;
    section.classList.toggle("is-active", sectionStep === activeStep);
  });
  page.querySelector(`[data-checkout-section="${activeStep}"]`)?.focus({ preventScroll: true });
}

function emptyCheckoutPackageConfiguration() {
  return {
    selectedVariants: {},
    selectedDishes: [],
    referenceImages: [],
    serviceOptions: {},
    structuredServices: [],
    structuredFiles: [],
    bookingCustomizationRequests: [],
    salesCustomizationRequests: [],
    additionalTotal: 0,
    missing: []
  };
}

function syncCustomerCheckoutPaymentState() {
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);
  const combined = composition.mode === "combined";
  const shopOnly = composition.mode === "sale";
  const paymentPlan = shopOnly ? "full" : getSelectedBookingPaymentPlan();
  syncCheckoutCateringGuestField();

  const agreeTerms = checkoutWizardState.termsAccepted === true;
  const bookingSubtotal = getBookingCartSubtotal(composition.bookingItems);
  const salesSubtotal = getBookingCartSubtotal(composition.saleItems);
  const addonsTotal = getCheckoutAddonsTotal(getSelectedCheckoutAddons());
  const packageAdditionalTotal = getActiveDirectPackageBooking()
    ? Number(collectCheckoutPackageConfiguration().additionalTotal || 0)
    : 0;
  const { bookingRequiredNow, requiredPaymentNow, remainingBookingBalance } = getCheckoutPaymentBreakdown({
    bookingSubtotal,
    salesSubtotal,
    additionalCharges: addonsTotal + packageAdditionalTotal,
    paymentPlan
  });

  checkoutWizardState.termsAccepted = agreeTerms;
  const termsCopy = document.getElementById("cco-agree-terms-copy");
  if (termsCopy) termsCopy.textContent = getCheckoutAgreementCopy(composition.mode);
  const terms = document.getElementById("cco-payment-terms");
  if (terms) terms.innerHTML = renderCheckoutPaymentTerms({ combined, shopOnly });
  const balanceNote = document.getElementById("cco-balance-note-copy");
  if (balanceNote) {
    balanceNote.textContent = shopOnly
      ? "Shop items are paid in full and have no remaining balance."
      : paymentPlan === "full"
        ? combined
          ? "The Booking and Shop Items are paid in full after PayMongo confirms payment."
          : "The booking has no remaining balance after PayMongo confirms full payment."
        : combined
          ? "The remaining balance applies to the full combined checkout."
          : "The remaining booking balance must be settled before the event.";
  }

  const bookingPaymentEl = document.getElementById("cco-booking-payment-now");
  const paymentRowLabel = document.getElementById("cco-payment-plan-row-label");
  const requiredEl = document.getElementById("cco-required-payment");
  const balanceEl = document.getElementById("cco-remaining-balance");
  const totalEl = document.getElementById("cco-total");
  const planSubtotalEl = document.getElementById("cco-plan-booking-subtotal");
  const planPaymentLabel = document.getElementById("cco-plan-payment-label");
  const planPaymentEl = document.getElementById("cco-plan-payment-now");
  const planAmountDueEl = document.getElementById("cco-plan-amount-due");
  const planBalanceEl = document.getElementById("cco-plan-remaining-balance");
  const trustedBookingDisplayTotal = bookingSubtotal + addonsTotal + packageAdditionalTotal;
  if (bookingPaymentEl) bookingPaymentEl.textContent = formatPesoText(combined ? requiredPaymentNow : bookingRequiredNow);
  if (paymentRowLabel) paymentRowLabel.textContent = paymentPlan === "full" ? (combined ? "Full Combined Payment" : "Full Booking Payment") : "50% Downpayment";
  if (requiredEl) requiredEl.textContent = formatPesoText(requiredPaymentNow);
  if (balanceEl) balanceEl.textContent = formatPesoText(remainingBookingBalance);
  if (totalEl) totalEl.textContent = formatPesoText(requiredPaymentNow);
  if (planSubtotalEl) planSubtotalEl.textContent = formatPesoText(trustedBookingDisplayTotal);
  if (planPaymentLabel) planPaymentLabel.textContent = paymentPlan === "full" ? (combined ? "Full Combined Payment" : "Full Booking Payment") : "50% Downpayment";
  if (planPaymentEl) planPaymentEl.textContent = formatPesoText(combined ? requiredPaymentNow : bookingRequiredNow);
  if (planAmountDueEl) planAmountDueEl.textContent = formatPesoText(requiredPaymentNow);
  if (planBalanceEl) planBalanceEl.textContent = formatPesoText(remainingBookingBalance);

  const startDate = dateOnly(document.getElementById("cco-date")?.value);
  const endDate = dateOnly(document.getElementById("cco-end-date")?.value);
  const dateRangeEl = document.getElementById("cco-summary-date-range");
  const returnEl = document.getElementById("cco-summary-return");
  if (dateRangeEl) {
    dateRangeEl.textContent = startDate && endDate
      ? startDate === endDate ? formatCustomerDate(startDate) : `${formatCustomerDate(startDate)} to ${formatCustomerDate(endDate)}`
      : "Select rental dates";
  }
  if (returnEl) {
    if (endDate) {
      const returnDate = CustomerUiUtils.parseLocalDate(endDate);
      returnDate.setDate(returnDate.getDate() + 1);
      returnEl.textContent = `Expected return: next morning, ${returnDate.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}.`;
    } else {
      returnEl.textContent = "Expected return schedule appears after dates are selected.";
    }
  }

  renderCheckoutFinalReview();
}

function updateCustomerCheckoutSummaryTotals() {
  renderCustomerCheckout();
}



function collectCheckoutPackageConfiguration() {
  const selectedVariants = {};
  const selectedDishes = [];
  const referenceImages = [];
  const serviceOptions = {};
  const structuredServices = [];
  const structuredFiles = [];
  const bookingCustomizationRequests = [];
  const salesCustomizationRequests = [];
  const missing = [];

  document.querySelectorAll(".js-package-variant-choice").forEach(input => {
    const value = input.value.trim();
    const itemName = input.dataset.itemName || "Package item";
    if (input.dataset.required === "1" && !value) missing.push(`Choose a variant for ${itemName}.`);
    if (value) {
      selectedVariants[input.dataset.inventoryId || itemName] = {
        package_id: Number(input.dataset.packageId || 0),
        package_item_id: Number(input.dataset.packageItemId || 0) || null,
        inventory_id: Number(input.dataset.inventoryId || 0),
        item_name: itemName,
        variant_id: Number(value)
      };
    }
  });

  document.querySelectorAll(".js-package-reference-image").forEach(input => {
    const file = input.files?.[0] || null;
    const itemName = input.dataset.itemName || "Reference image";
    if (input.dataset.required === "1" && !file) missing.push(`Upload a reference image for ${itemName}.`);
    if (file) {
      referenceImages.push({
        package_id: Number(input.dataset.packageId || 0),
        package_item_id: Number(input.dataset.packageItemId || 0) || null,
        inventory_id: Number(input.dataset.inventoryId || 0) || null,
        item_name: itemName,
        reference_image_index: structuredFiles.length,
        file_name: file.name,
        file_type: file.type || "",
        file_size: file.size || 0
      });
      structuredFiles.push(file);
    }
  });

  document.querySelectorAll("[data-package-catering-service]").forEach(group => {
    const packageId = Number(group.dataset.packageId || 0);
    const serviceId = Number(group.dataset.serviceId || 0);
    const serviceName = group.dataset.serviceName || "Catering";
    const required = Number(group.dataset.requiredCount || 0);
    const checkedDishes = Array.from(group.querySelectorAll(".js-package-catering-dish:checked"));
    const requiresDishes = group.dataset.requiresDishes === "1";
    const requiresStyle = group.dataset.requiresStyle === "1";
    if (requiresDishes) {
      const counter = group.querySelector("[data-catering-dish-counter]");
      if (counter) counter.textContent = `Selected ${checkedDishes.length} of ${required}`;
      if (checkedDishes.length !== required) missing.push(`${serviceName} requires exactly ${required} dish${required === 1 ? "" : "es"}.`);
      selectedDishes.push({
        package_id: packageId,
        service_id: serviceId,
        service_name: serviceName,
        dishes_required: required,
        dishes: checkedDishes.map(input => ({ dish_id: Number(input.value) }))
      });
    }
    if (requiresStyle) {
      const style = group.querySelector(".js-package-serving-style:checked");
      if (!style) {
        missing.push(`Choose a serving style for ${serviceName}.`);
      } else {
        serviceOptions[`${packageId}:${serviceId}`] = {
          package_id: packageId,
          service_id: serviceId,
          service_name: serviceName,
          serving_style_id: Number(style.value)
        };
      }
    }
  });

  document.querySelectorAll(".js-package-structured-service").forEach(section => {
    const packageId = Number(section.dataset.packageId || 0);
    const serviceId = Number(section.dataset.serviceId || 0);
    const serviceName = section.dataset.serviceName || "Package service";
    const category = normalizeServiceCategoryName(section.dataset.serviceCategory || "");
    const duration = Number(section.querySelector("[data-package-service-duration]")?.value || 0);
    const entry = { package_id: packageId, service_id: serviceId, service_name: serviceName, category, duration_hours: duration, groups: [] };

    if (category === "Photography & Video") {
      const coverageGroup = section.querySelector("[data-package-photo-coverage]");
      const coverage = coverageGroup?.querySelector("input:checked");
      if (coverageGroup && !coverage) missing.push(`Choose a coverage type for ${serviceName}.`);
      entry.coverage_type_id = Number(coverage?.value || 0) || null;
      const deliverables = section.querySelector("[data-package-photo-deliverables]");
      const selected = Array.from(deliverables?.querySelectorAll("input:checked") || []).map(input => Number(input.value));
      const required = Number(deliverables?.dataset.requiredCount || 0);
      if (deliverables && selected.length !== required) missing.push(`${serviceName} requires exactly ${required} deliverable${required === 1 ? "" : "s"}.`);
      entry.deliverable_ids = selected;
    } else {
      section.querySelectorAll("[data-package-option-group]").forEach(group => {
        const selected = Array.from(group.querySelectorAll("input:checked"));
        if (group.dataset.required === "1" && group.dataset.single === "1" && selected.length !== 1) missing.push(`Choose one ${group.dataset.groupName || "option"} for ${serviceName}.`);
        else if (group.dataset.required === "1" && !selected.length) missing.push(`Choose ${group.dataset.groupName || "an option"} for ${serviceName}.`);
        entry.groups.push({ group_id: Number(group.dataset.groupId), group_name: group.dataset.groupName || "Options", selected_options: selected.map(input => ({ option_id: Number(input.value) })) });
      });
      const notes = section.querySelector("[data-package-service-notes]")?.value.trim() || "";
      if (category === "Host / Emcee") entry.special_hosting_requests = notes;
      if (category === "Clown / Magician") entry.special_performance_requests = notes;
      if (category === "Sound Operator") entry.special_sound_requests = notes;
      if (category === "Light Operator") entry.special_lighting_requests = notes;
      const file = section.querySelector("[data-package-service-reference]")?.files?.[0] || null;
      const fileError = hostReferenceFileError(file);
      if (fileError) missing.push(`${serviceName}: ${fileError}`);
      if (file && !fileError) {
        entry.reference_image_index = structuredFiles.length;
        structuredFiles.push(file);
      }
    }
    structuredServices.push(entry);
  });

  document.querySelectorAll("[data-package-customization]").forEach(section => {
    const key = String(section.dataset.packageCustomization || "");
    const message = String(section.querySelector("[data-package-customization-message]")?.value || "").trim().slice(0, 1000);
    const input = section.querySelector("[data-package-customization-reference]");
    const newFile = input?.files?.[0] || null;
    const fileError = hostReferenceFileError(newFile);
    if (fileError) missing.push(`${section.dataset.itemName || "Package item"}: ${fileError}`);
    if (newFile && !fileError) customizationReferenceFiles.set(key, newFile);
    const file = customizationReferenceFiles.get(key) || null;
    const stored = getPackageCustomizationDrafts()[key] || {};
    const referenceName = file?.name || String(stored.reference_name || "");
    savePackageCustomizationDraft(key, { message, reference_name: referenceName });
    if (!message && referenceName && !file) {
      missing.push(`Reattach the Customization Request image for ${section.dataset.itemName || "this package item"}.`);
      return;
    }
    if (!message && !file) return;
    const request = {
      inventory_id: positiveCartInteger(section.dataset.inventoryId) || null,
      service_id: positiveCartInteger(section.dataset.serviceId) || null,
      variant_id: positiveCartInteger(
        selectedVariants[section.dataset.inventoryId]?.variant_id
        || section.dataset.variantId
      ) || null,
      message
    };
    if (file) {
      request.reference_image_index = structuredFiles.length;
      structuredFiles.push(file);
    }
    const itemType = String(section.dataset.itemType || "").toLowerCase();
    (itemType === "for_sale" ? salesCustomizationRequests : bookingCustomizationRequests).push(request);
  });

  serviceOptions.package_notes = Array.from(document.querySelectorAll(".js-package-variant-choice"))
    .map(input => input.value.trim())
    .filter(Boolean);

  const additionalTotal = Array.from(document.querySelectorAll("#checkout-package-config [data-addon-price]:checked"))
    .reduce((sum, input) => sum + Number(input.dataset.addonPrice || 0), 0);
  return { selectedVariants, selectedDishes, referenceImages, serviceOptions, structuredServices, structuredFiles, bookingCustomizationRequests, salesCustomizationRequests, additionalTotal, missing };
}

function validateCheckoutPackageConfiguration() {
  const config = collectCheckoutPackageConfiguration();
  if (config.missing.length) {
    showCustomAlert(config.missing.join("\n"), "Configure Package");
    return { ok: false, config };
  }
  return { ok: true, config };
}

function remapPackageCustomizationRequestsForSubmission(requests = [], sourceFiles = [], targetFiles = []) {
  return requests.map(request => {
    const trustedEntry = { ...request };
    const sourceIndex = Number(request.reference_image_index);
    const file = Number.isInteger(sourceIndex) ? sourceFiles[sourceIndex] : null;
    if (file) {
      trustedEntry.reference_image_index = targetFiles.length;
      targetFiles.push(file);
    } else {
      delete trustedEntry.reference_image_index;
    }
    return trustedEntry;
  });
}

function getCheckoutItemLabel(item) {
  if (item.type === "package") return "Package";

  const itemType = String(item.item_type || "").toLowerCase();

  if (itemType === "for_rent") return "For Rent";
  if (itemType === "event_addon") return "Event Add-on";
  return "For Sale";
}

function renderCheckoutPackageBreakdown(item = {}) {
  if (item.type !== "package") return "";

  const includedItems = Array.isArray(item.includedItems) ? item.includedItems : (Array.isArray(item.rawItems) ? item.rawItems : []);
  const includedRentals = includedItems.filter(row => String(row.item_type || "for_rent").toLowerCase() !== "for_sale");
  const includedProducts = includedItems.filter(row => String(row.item_type || "").toLowerCase() === "for_sale");
  const includedServices = Array.isArray(item.includedServices) ? item.includedServices : (Array.isArray(item.rawServices) ? item.rawServices : []);
  const selectedAddons = getSelectedCheckoutAddons().filter(addon => !addon.source_package_id || Number(addon.source_package_id) === Number(item.package_id));
  const requiredOptions = Array.isArray(item.requiredOptions) ? item.requiredOptions : [];

  const list = (title, rows, emptyText, mapper) => `
    <div class="checkout-package-breakdown-block">
      <strong>${escHtml(title)}</strong>
      ${rows.length
        ? `<ul>${rows.map(mapper).join("")}</ul>`
        : `<small>${escHtml(emptyText)}</small>`}
    </div>
  `;

  return `
    <div class="checkout-package-breakdown">
      ${list("Included Rentals", includedRentals, "No rental items included.", row => `<li>${escHtml(packageLineName(row))} x${Number(row.qty_needed || row.qty || 1)}</li>`)}
      ${list("Included Products", includedProducts, "No shop products included.", row => `<li>${escHtml(packageLineName(row))} x${Number(row.qty_needed || row.qty || 1)}</li>`)}
      ${list("Included Services", includedServices, "No included services listed.", row => `<li>${escHtml(packageLineName(row))}${row.unit ? ` - ${escHtml(row.unit)}` : ""}</li>`)}
      ${list("Selected Add-ons", selectedAddons, "No optional add-ons selected.", row => `<li>${escHtml(row.item_name || "Event add-on")} x${Math.max(1, Number(row.qty || 1))} - ${formatPesoHtml(Number(row.price || 0) * Math.max(1, Number(row.qty || 1)))}</li>`)}
      ${requiredOptions.length ? list("Customer Options Required", requiredOptions, "", row => `<li>${escHtml(packageLineName(row))}</li>`) : ""}
    </div>
  `;
}

function renderPackageStructuredServiceConfiguration(pkg, service) {
  const packageId = Number(pkg.package_id || 0);
  const serviceId = Number(service.service_id || 0);
  const category = normalizeServiceCategoryName(service.category || "");
  const isPhoto = category === "Photography & Video";
  const isHost = category === "Host / Emcee";
  const isClown = category === "Clown / Magician";
  const isOperator = category === "Sound Operator" || category === "Light Operator";
  if (!isPhoto && !isHost && !isClown && !isOperator) return "";

  const operatorConfig = isOperator ? operatorCustomerConfig(service) : null;
  const operatorDetails = operatorConfig ? (parseServiceCustomerOptionsSchema(service)[operatorConfig.key] || {}) : {};
  const duration = CustomerUiUtils.getCanonicalDuration({
    minimum: service.min_allowed_hours ?? service.min_coverage_hours,
    maximum: service.max_allowed_hours ?? service.max_coverage_hours,
    configured: service.default_included_hours ?? operatorDetails.duration
  });
  const durationLabel = getServiceDurationLabel(service);
  const groups = (Array.isArray(service.option_groups) ? service.option_groups : []).filter(group => !["supported event types", "special program requests"].includes(normalize(group.group_name)));
  const optionGroups = isHost ? groups.map(group => {
    const name = String(group.group_name || "Options");
    const key = normalize(name);
    const single = key === "hosting styles" || key === "languages" || group.selection_mode === "single";
    const required = key === "hosting styles" || key === "languages" || Boolean(group.is_required);
    const options = (Array.isArray(group.options) ? group.options : []).filter(option => String(option.option_name || "").trim());
    if (!options.length) return "";
    return `<fieldset class="checkout-package-option-group" data-package-option-group data-group-id="${Number(group.id)}" data-group-name="${escHtml(name)}" data-required="${required ? "1" : "0"}" data-single="${single ? "1" : "0"}"><legend>${escHtml(key === "hosting styles" ? "Preferred Hosting Style" : key === "languages" ? "Preferred Language" : name)}${required ? '<span class="required-marker" aria-hidden="true">*</span>' : ""}</legend><div class="checkout-serving-style-grid">${options.map(option => `<label class="checkout-serving-style-card"><input type="${single ? "radio" : "checkbox"}" name="pkg-option-${packageId}-${serviceId}-${Number(group.id)}" value="${Number(option.id)}" data-addon-price="${option.is_optional_addon && !option.is_included ? Number(option.addon_price || 0) : 0}"><span>${escHtml(option.option_name)}${option.is_optional_addon && Number(option.addon_price || 0) > 0 ? ` <small>+${formatPesoHtml(option.addon_price)}</small>` : ""}</span></label>`).join("")}</div></fieldset>`;
  }).join("") : "";
  const coverage = isPhoto && service.requires_coverage_type_selection ? `<fieldset class="checkout-package-option-group" data-package-photo-coverage><legend>Coverage Type<span class="required-marker" aria-hidden="true">*</span></legend><div class="checkout-serving-style-grid">${(service.allowed_coverage_types || []).map(option => `<label class="checkout-serving-style-card"><input type="radio" name="pkg-coverage-${packageId}-${serviceId}" value="${Number(option.id)}"><span>${escHtml(option.coverage_name || "Coverage")}</span></label>`).join("")}</div></fieldset>` : "";
  const deliverables = isPhoto && service.requires_deliverable_selection ? `<fieldset class="checkout-package-option-group" data-package-photo-deliverables data-required-count="${Number(service.deliverables_required || 0)}"><legend>Deliverables <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span> <small>Select ${Number(service.deliverables_required || 0)}</small></legend><div class="checkout-serving-style-grid">${(service.allowed_deliverables || []).map(option => `<label class="checkout-serving-style-card"><input type="checkbox" value="${Number(option.id)}" data-addon-price="${option.is_optional_addon ? Number(option.addon_price_override || 0) : 0}"><span>${escHtml(option.deliverable_name || "Deliverable")}${option.is_optional_addon && Number(option.addon_price_override || 0) > 0 ? ` <small>+${formatPesoHtml(option.addon_price_override)}</small>` : ""}</span></label>`).join("")}</div></fieldset>` : "";
  const notesLabel = isHost ? "Message to the Host" : isClown ? "Message to the Performers" : "Optional Service Notes";
  const optionalNotes = !isPhoto ? `<label class="form-group"><span class="form-label">${notesLabel} <small>Optional</small></span><textarea class="form-input party-input" rows="3" maxlength="1000" data-package-service-notes placeholder="Share any event-specific preparation details."></textarea></label><label class="custom-item-upload"><span class="material-symbols-rounded">upload_file</span><span class="custom-item-upload-copy"><strong>Choose Optional Image</strong><small>Upload a reference only when it helps explain your request.</small></span><input type="file" accept="image/*" data-package-service-reference hidden></label>` : "";
  const durationField = duration > 0
    ? `<div class="form-group checkout-duration-field"><span class="form-label">${escHtml(durationLabel.charAt(0).toUpperCase() + durationLabel.slice(1))}</span><strong>${escHtml(formatServiceDurationValue(duration))}</strong><input type="hidden" value="${duration}" data-package-service-duration></div>`
    : `<input type="hidden" value="" data-package-service-duration>`;

  return `<section class="checkout-catering-config js-package-structured-service" data-package-id="${packageId}" data-service-id="${serviceId}" data-service-name="${escHtml(packageLineName(service))}" data-service-category="${escHtml(category)}"><div class="checkout-catering-head"><strong>${escHtml(packageLineName(service))}</strong><small>${escHtml(category)}</small></div>${durationField}${coverage}${deliverables}${optionGroups}${optionalNotes}</section>`;
}

function renderCheckoutPackageConfiguration(cart = DB.cart()) {
  const packageItems = (cart || []).filter(item => item.type === "package");
  if (!packageItems.length) return "";

  const rows = packageItems.flatMap(pkg => {
    const includedItems = [
      ...(Array.isArray(pkg.includedItems) ? pkg.includedItems : []),
      ...getSelectedCheckoutAddons().filter(addon =>
        Number(addon.source_package_id || 0) === Number(pkg.package_id || 0) &&
        Number(addon.package_item_id || 0) > 0
      )
    ];
    const includedServices = Array.isArray(pkg.includedServices) ? pkg.includedServices : [];

    const variantRows = includedItems
      .filter(item => item.requires_variant_selection || Number(item.variant_count || 0) > 0)
      .map(item => {
        const variants = (getInventoryCatalogItem(item.inventory_id)?.variants || [])
          .filter(variant => normalize(variant.status) === "available" && Number(variant.quantity || 0) > 0);
        return `
        <div class="form-group">
          <label class="form-label" for="pkg-variant-${Number(pkg.package_id)}-${Number(item.inventory_id)}">${escHtml(packageLineName(item))} Variant${item.requires_variant_selection ? ' <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>' : ""}</label>
          <select
            class="form-input party-input js-package-variant-choice"
            id="pkg-variant-${Number(pkg.package_id)}-${Number(item.inventory_id)}"
            data-package-id="${Number(pkg.package_id)}"
            data-package-item-id="${Number(item.package_item_id || 0)}"
            data-inventory-id="${Number(item.inventory_id)}"
            data-item-name="${escHtml(packageLineName(item))}"
            data-required="${item.requires_variant_selection ? "1" : "0"}"
          ><option value="">Choose ${escHtml(item.variant_type || "variant")}</option>${variants.map(variant => `<option value="${Number(variant.id)}">${escHtml([variant.color, variant.size].filter(Boolean).join(" / ") || `Variant ${variant.id}`)}</option>`).join("")}</select>
        </div>
      `;
      });

    const referenceRows = [...includedItems, ...includedServices]
      .filter(item => item.requires_reference_image && (!item.service_id || (!isHostCatalogItem(item) && !isClownMagicianCatalogItem(item) && !isOperatorCatalogItem(item))))
      .map((item, index) => `
        <div class="form-group">
          <label class="form-label" for="pkg-ref-${Number(pkg.package_id)}-${index}">${escHtml(item.reference_image_label || `${packageLineName(item)} reference image`)} <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></label>
          <input
            type="file"
            class="form-input party-input js-package-reference-image"
            id="pkg-ref-${Number(pkg.package_id)}-${index}"
            accept="image/*"
            data-package-id="${Number(pkg.package_id)}"
            data-package-item-id="${Number(item.package_item_id || 0)}"
            data-inventory-id="${Number(item.inventory_id || 0)}"
            data-item-name="${escHtml(packageLineName(item))}"
            data-required="1"
          >
          <small class="checkout-date-help">${escHtml(item.reference_image_help_text || "Upload a clear peg or design reference.")}</small>
        </div>
      `);

    const dishRows = includedServices
      .filter(item => item.requires_catering_dish_selection || item.requires_serving_style_selection)
      .map(item => {
        const required = Number(item.dishes_required || 0);
        const packageId = Number(pkg.package_id);
        const serviceId = Number(item.service_id || item.inventory_id || 0);
        const groupId = `pkg-catering-${packageId}-${serviceId}`;
        const dishes = Array.isArray(item.dishes) ? item.dishes.filter(dish => String(dish.status || "available") === "available") : [];
        const styles = Array.isArray(item.serving_styles) ? item.serving_styles.filter(style => String(style.status || "active") === "active") : [];
        return `
          <div class="checkout-catering-config" id="${groupId}" data-package-catering-service data-package-id="${packageId}" data-service-id="${serviceId}" data-service-name="${escHtml(packageLineName(item))}" data-required-count="${required}" data-requires-dishes="${item.requires_catering_dish_selection ? "1" : "0"}" data-requires-style="${item.requires_serving_style_selection ? "1" : "0"}">
            <div class="checkout-catering-head">
              <strong>${escHtml(packageLineName(item))}</strong>
              ${item.requires_catering_dish_selection ? `<small data-catering-dish-counter>Selected 0 of ${required}</small>` : ""}
            </div>
            ${item.requires_serving_style_selection ? `
              <div class="checkout-choice-group-label">Serving Style <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></div>
              <div class="checkout-serving-style-grid" role="radiogroup" aria-label="${escHtml(packageLineName(item))} serving style">
                ${styles.map(style => `
                  <label class="checkout-serving-style-card">
                    <input type="radio" class="js-package-serving-style" name="serving-style-${packageId}-${serviceId}" value="${Number(style.id)}">
                    <span>${escHtml(style.style_name || "Serving style")}</span>
                  </label>
                `).join("")}
              </div>
            ` : ""}
            ${item.requires_catering_dish_selection ? `
              <div class="checkout-choice-group-label">Dishes <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></div>
              <div class="checkout-dish-grid">
                ${dishes.map(dish => `
                  <label class="checkout-dish-card">
                    <input type="checkbox" class="js-package-catering-dish" value="${Number(dish.id)}" data-max="${required}">
                    <span class="checkout-dish-thumb">${dish.image ? `<img src="${escHtml(dish.image)}" alt="" loading="lazy">` : `<span class="material-symbols-rounded">restaurant</span>`}</span>
                    <span class="checkout-dish-copy">
                      <strong>${escHtml(dish.dish_name || "Dish")}</strong>
                      <small>${escHtml(dish.dish_category || "Menu dish")}</small>
                      ${dish.description ? `<em>${escHtml(dish.description)}</em>` : ""}
                    </span>
                  </label>
                `).join("")}
              </div>
            ` : ""}
          </div>
        `;
      });

    const structuredServiceRows = includedServices
      .map(service => renderPackageStructuredServiceConfiguration(pkg, service))
      .filter(Boolean);

    const customizationDrafts = getPackageCustomizationDrafts();
    const customizationRows = [...includedItems, ...includedServices]
      .filter(item => Number(item.is_customizable || 0) === 1)
      .map(item => {
        const key = packageCustomizationDraftKey(pkg.package_id, item);
        const draft = customizationDrafts[key] || {};
        const referenceName = customizationReferenceFiles.get(key)?.name || draft.reference_name || "";
        return `<section class="custom-item-request-box package-customization-draft" data-package-customization="${escHtml(key)}" data-package-id="${Number(pkg.package_id)}" data-inventory-id="${Number(item.inventory_id || 0)}" data-service-id="${Number(item.service_id || 0)}" data-item-type="${escHtml(String(item.item_type || (item.service_id ? "event_service" : "for_rent")))}" data-item-name="${escHtml(packageLineName(item))}"><div class="custom-item-request-head"><span class="material-symbols-rounded">design_services</span><div><strong>${escHtml(packageLineName(item))} — Customization Request</strong><span class="optional-field-badge">Optional</span><p>Your customization request will be sent to staff after your booking or order is confirmed.</p></div></div><textarea class="form-input party-input" rows="3" maxlength="1000" data-package-customization-message placeholder="Describe your preferred theme, colors, name, or event details.">${escHtml(draft.message || "")}</textarea><label class="custom-item-upload"><span class="material-symbols-rounded">upload_file</span><span class="custom-item-upload-copy"><strong>${referenceName ? "Replace reference image" : "Attach reference image"}</strong><small>JPEG, PNG, WebP, or GIF up to 5 MB; optional</small></span><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-package-customization-reference hidden></label>${referenceName ? `<small class="checkout-date-help" data-package-customization-file-name>${escHtml(referenceName)}</small>` : '<small class="checkout-date-help" data-package-customization-file-name></small>'}</section>`;
      });

    return [...variantRows, ...referenceRows, ...dishRows, ...structuredServiceRows, ...customizationRows];
  });

  if (!rows.length) return "";

  return `
    <div class="checkout-package-config" id="checkout-package-config">
      <div class="party-card-heading">
        <span class="party-heading-icon material-symbols-rounded">tune</span>
        <div>
          <h3>Configure Package</h3>
          <p>Complete required package choices before payment.</p>
        </div>
      </div>
      <div class="party-form-grid">
        ${rows.join("")}
      </div>
    </div>
  `;
}

function createCheckoutShopFulfillmentState(mode = "sale") {
  const linkedToEvent = mode === "combined";
  return {
    mode,
    linkedToEvent,
    method: linkedToEvent ? "delivery" : "pickup",
    date: "",
    time: "",
    address: "",
    contactPhone: "",
    contactPhoneTouched: false,
    notes: "",
    customTime: false,
    addressTouched: false,
    eventDate: "",
    eventTime: "",
    eventAddress: ""
  };
}

function getCheckoutShopFulfillmentState() {
  if (!checkoutWizardState.shopFulfillment || checkoutWizardState.shopFulfillment.mode !== checkoutWizardState.mode) checkoutWizardState.shopFulfillment = createCheckoutShopFulfillmentState(checkoutWizardState.mode);
  return checkoutWizardState.shopFulfillment;
}

function formatCheckoutFulfillmentDate(value = "") {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return "Choose a date";
  const localDate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return localDate.toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" });
}

function renderCheckoutDateControl(id, value = "", {
  required = false,
  minDate = "",
  maxDate = ""
} = {}) {
  return `<div class="checkout-date-control"><input type="date" class="checkout-date-native" id="${escHtml(id)}" value="${escHtml(value)}" ${required ? "required" : ""} ${minDate ? `min="${escHtml(minDate)}"` : ""} ${maxDate ? `max="${escHtml(maxDate)}"` : ""}
  tabindex="-1"
  ><button type="button" class="checkout-date-trigger js-checkout-date-trigger" id="${escHtml(id)}-trigger" data-date-input="${escHtml(id)}" aria-haspopup="dialog" aria-expanded="false" aria-required="${required}"><span class="material-symbols-rounded" aria-hidden="true">calendar_month</span><span data-date-display>${escHtml(formatCheckoutFulfillmentDate(value))}</span><span class="material-symbols-rounded checkout-date-chevron" aria-hidden="true">expand_more</span></button></div>`;
}

const checkoutDatePopoverState = { inputId: "", month: null, trigger: null };

function isEventScheduleDateInput(input) {
  return ["cco-date", "cco-end-date", "cpb-event-date", "cpb-event-end-date"].includes(input?.id);
}

function getCheckoutDateConstraints(input) {
  const timing = window.BusinessAvailability?.timing();
  const eventDate = isEventScheduleDateInput(input);
  let minDate = eventDate && timing ? timing.date : input?.min || "";
  const startId = input?.id === "cco-end-date" ? "cco-date" : input?.id === "cpb-event-end-date" ? "cpb-event-date" : "";
  const startDate = startId ? document.getElementById(startId)?.value : "";
  if (startDate && startDate > minDate) minDate = startDate;
  return { minDate, maxDate: input?.max || "", disabledDates: eventDate ? window.BusinessAvailability?.disabledDates() || [] : [] };
}

async function loadCheckoutCalendarMonth(month) {
  const start = CustomerUiUtils.toLocalDateValue(month.getFullYear(), month.getMonth(), 1);
  const end = CustomerUiUtils.toLocalDateValue(month.getFullYear(), month.getMonth(), new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate());
  await window.BusinessAvailability.load(start, end, { force: true });
}

const SALE_PICKUP_CUTOFF_TIME = "19:00";

function isStandaloneShopItemsCheckoutContext() {
  if (typeof window !== "undefined" && (window.aiCheckoutDraft?.id || window.aiCheckoutDraft?.review)) {
    return false;
  }
  if (typeof getCheckoutComposition === "function") {
    const composition = getCheckoutComposition() || {};
    if (composition.hasBookingItems || !composition.hasSaleItems) return false;
    return composition.mode === "sale";
  }
  if (typeof checkoutWizardState === "object" && checkoutWizardState && checkoutWizardState.mode) {
    return checkoutWizardState.mode === "sale";
  }
  return true;
}

function getManilaNoticeCutoff(noticeMinutes = 240) {
  if (noticeMinutes === 240) {
    const ba = window.BusinessAvailability?.timing?.();
    if (ba?.date && ba?.time) return ba;
  }
  const target = new Date(Date.now() + noticeMinutes * 60000);
  const ph = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(target);
  const get = type => ph.find(part => part.type === type)?.value || "";
  const nowPh = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const getNow = type => nowPh.find(part => part.type === type)?.value || "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
    today: `${getNow("year")}-${getNow("month")}-${getNow("day")}`
  };
}

function validateSalePickupScheduleClient(dateValue, timeValue) {
  const cleanDate = String(dateValue || "").trim();
  const cleanTime = CustomerUiUtils.normalizeTimeValue(timeValue || "");
  if (!cleanDate) return { ok: false, message: "Select a pickup date." };
  if (!cleanTime) return { ok: false, message: "Select a pickup time." };
  if (cleanTime > SALE_PICKUP_CUTOFF_TIME) {
    return {
      ok: false,
      message: "Store pickup for shop orders is available until 7:00 PM (Philippine time). Please choose a pickup time on or before 7:00 PM."
    };
  }
  const min = getManilaNoticeCutoff(240);
  if (cleanDate < min.date || (cleanDate === min.date && cleanTime < min.time)) {
    return {
      ok: false,
      message: "Shop store pickup must be scheduled at least 4 hours in advance and no later than 7:00 PM."
    };
  }
  return { ok: true, message: "" };
}

function eventTimeAllowed(inputId, value) {
  if (inputId === "sale-pickup-time") {
    const method = document.getElementById("sale-fulfillment")?.value || getCheckoutShopFulfillmentState().method || "pickup";
    if (method !== "pickup") return true;
    if (!isStandaloneShopItemsCheckoutContext()) return true;
    const cleanTime = CustomerUiUtils.normalizeTimeValue(value || "");
    if (!cleanTime || cleanTime > SALE_PICKUP_CUTOFF_TIME) return false;
    const pickupDate = document.getElementById("sale-pickup-date")?.value || "";
    if (pickupDate) {
      const min = getManilaNoticeCutoff(240);
      if (pickupDate < min.date || (pickupDate === min.date && cleanTime < min.time)) return false;
    }
    return true;
  }
  const dateId = inputId === "cco-start-time" ? "cco-date" : inputId === "cpb-event-start-time" ? "cpb-event-date" : "";
  if (!dateId) return true;
  return window.BusinessAvailability?.validate(document.getElementById(dateId)?.value, value).ok === true;
}

function updateEventTimeMinimums() {
  const timing = window.BusinessAvailability?.timing();
  for (const [dateId, timeId] of [["cco-date", "cco-start-time"], ["cpb-event-date", "cpb-event-start-time"]]) {
    const date = document.getElementById(dateId);
    const custom = document.getElementById(`${timeId}-custom`);
    if (date && timing) date.min = timing.date;
    if (custom) {
      custom.min = date?.value === timing?.date ? timing.time : "00:00";
      custom.setCustomValidity(custom.value && !eventTimeAllowed(timeId, custom.value) ? "Choose an available schedule at least 4 hours from now." : "");
    }
  }
}

async function refreshOpenEventAvailability() {
  if (document.hidden) return;
  const date = document.getElementById("cco-date") || document.getElementById("cpb-event-date");
  if (!date) return;
  try {
    const selected = date.value || window.BusinessAvailability?.timing()?.today || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    const end = document.getElementById(date.id === "cco-date" ? "cco-end-date" : "cpb-event-end-date")?.value || selected;
    await window.BusinessAvailability.load(selected, end < selected ? selected : end, { force: true });
    updateEventTimeMinimums();
    if (date.id === "cco-date" && date.value) await checkCustomerCheckoutAvailability();
    if (date.id === "cpb-event-date" && date.value) window.validateCustomPackageSchedule?.({ focus: false });
    if (checkoutDatePopoverState.inputId) {
      await loadCheckoutCalendarMonth(checkoutDatePopoverState.month);
      renderCheckoutDatePopover();
    }
  } catch (error) {
    const message = document.getElementById("cco-avail-msg");
    if (message) { message.hidden = false; message.dataset.available = "0"; message.textContent = error.message; syncCustomerCheckoutPaymentState(); }
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("partyshop:availability-invalidated", () => { refreshOpenEventAvailability(); });
  document.addEventListener("change", event => {
    if (isEventScheduleDateInput(event.target)) refreshOpenEventAvailability();
    if (/^(cco-start-time|cpb-event-start-time)-custom$/.test(event.target?.id || "")) updateEventTimeMinimums();
  });
  window.setInterval(refreshOpenEventAvailability, 30000);
}

function positionCustomerPopover(popover, trigger, estimatedWidth = 360, estimatedHeight = 420) {
  if (!popover || !trigger) return;
  const rect = trigger.getBoundingClientRect();
  const width = Math.min(estimatedWidth, window.innerWidth - 24);
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
  const below = window.innerHeight - rect.bottom;
  const top = below >= Math.min(estimatedHeight, window.innerHeight - 24)
    ? rect.bottom + 8
    : Math.max(12, rect.top - Math.min(estimatedHeight, window.innerHeight - 24) - 8);
  popover.style.setProperty("--customer-popover-left", `${left}px`);
  popover.style.setProperty("--customer-popover-top", `${top}px`);
}

function refreshCheckoutDateControl(inputOrId) {
  const input = typeof inputOrId === "string" ? document.getElementById(inputOrId) : inputOrId;
  if (!input) return;
  const trigger = document.querySelector(`.js-checkout-date-trigger[data-date-input="${CSS.escape(input.id)}"]`);
  if (!trigger) return;
  const display = trigger.querySelector("[data-date-display]"); if (display) display.textContent = formatCheckoutFulfillmentDate(input.value);
  trigger.disabled = input.disabled || input.readOnly;
  trigger.setAttribute("aria-disabled", String(trigger.disabled));
}

function renderCheckoutDatePopover() {
  const input = document.getElementById(checkoutDatePopoverState.inputId); if (!input) return closeCheckoutDatePopover();
  const selected = CustomerUiUtils.parseLocalDateParts(input.value);
  const monthDate = checkoutDatePopoverState.month || new Date(selected?.year || new Date().getFullYear(), selected?.month ?? new Date().getMonth(), 1);
  checkoutDatePopoverState.month = monthDate;
  const year = monthDate.getFullYear(); const month = monthDate.getMonth();
  const constraints = getCheckoutDateConstraints(input);
  const today = typeof getTodayLocalDateString === "function" ? getTodayLocalDateString() : CustomerUiUtils.toLocalDateValue(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  const days = PartyCalendar.monthDays(year, month).map(cell => {
    if (!cell) return '<span class="checkout-calendar-blank"></span>';
    const { value, day } = cell;
    const disabled = CustomerUiUtils.isDateUnavailable(value, constraints);
    return `<button type="button" class="checkout-calendar-day ${value === input.value ? "is-selected" : ""} ${value === today ? "is-today" : ""}" data-date-value="${value}" ${disabled ? "disabled" : ""} aria-disabled="${disabled}" aria-label="${escHtml(formatCheckoutFulfillmentDate(value))}" aria-pressed="${value === input.value}">${day}</button>`;
  });
  let layer = document.getElementById("checkout-date-popover-layer");
  if (!layer) { layer = document.createElement("div"); layer.id = "checkout-date-popover-layer"; layer.className = "checkout-calendar-layer"; document.body.appendChild(layer); }
  const todayDisabled = CustomerUiUtils.isDateUnavailable(today, constraints);
  layer.innerHTML = `<section class="checkout-calendar-popover" role="dialog" aria-label="Choose a date"><header><button type="button" class="js-checkout-calendar-prev" aria-label="Previous month"><span class="material-symbols-rounded">chevron_left</span></button><strong>${monthDate.toLocaleDateString("en-PH", { month: "long", year: "numeric" })}</strong><button type="button" class="js-checkout-calendar-next" aria-label="Next month"><span class="material-symbols-rounded">chevron_right</span></button></header><div class="checkout-calendar-weekdays" aria-hidden="true">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(day => `<span>${day}</span>`).join("")}</div><div class="checkout-calendar-grid">${days.join("")}</div>
<footer>${input.required ? "<span></span>" : '<button type="button" class="js-checkout-calendar-clear">Clear</button>'}<button type="button" class="js-checkout-calendar-today" ${todayDisabled ? 'disabled aria-disabled="true"' : ""}>Today</button></footer></section>`;
  layer.hidden = false;
  positionCustomerPopover(layer.querySelector(".checkout-calendar-popover"), checkoutDatePopoverState.trigger);
  layer.querySelector(".is-selected:not(:disabled), .is-today:not(:disabled), .checkout-calendar-day:not(:disabled)")?.focus();
}

async function openCheckoutDatePopover(inputId) {
  let input =
    document.getElementById(inputId);

  if (
    !input ||
    input.disabled ||
    input.readOnly
  ) {
    return;
  }

  closeCustomerTimePopover({
    restoreFocus: false
  });

  const selected =
    CustomerUiUtils.parseLocalDateParts(
      input.value
    );
  checkoutDatePopoverState.inputId = inputId;
  checkoutDatePopoverState.trigger = document.querySelector(`.js-checkout-date-trigger[data-date-input="${CSS.escape(inputId)}"]`);
  checkoutDatePopoverState.trigger?.setAttribute("aria-expanded", "true");
  checkoutDatePopoverState.month = selected ? new Date(selected.year, selected.month, 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  if (isEventScheduleDateInput(input)) {
    try { await loadCheckoutCalendarMonth(checkoutDatePopoverState.month); updateEventTimeMinimums(); }
    catch (error) { closeCheckoutDatePopover(); showCustomAlert(error.message, "Schedule Availability"); return; }
  }
  renderCheckoutDatePopover();
}

function closeCheckoutDatePopover({ restoreFocus = true } = {}) {
  const trigger = checkoutDatePopoverState.trigger;
  document.getElementById("checkout-date-popover-layer")?.remove();
  trigger?.setAttribute("aria-expanded", "false");
  checkoutDatePopoverState.inputId = ""; checkoutDatePopoverState.month = null; checkoutDatePopoverState.trigger = null;
  if (restoreFocus) trigger?.focus();
}

function selectCheckoutDatePopoverValue(value) {
  const input = document.getElementById(checkoutDatePopoverState.inputId); if (!input) return;
  if (value && CustomerUiUtils.isDateUnavailable(value, getCheckoutDateConstraints(input))) return;
  if (!value && input.required) return;
  input.value = value; refreshCheckoutDateControl(input);
  input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true }));
  if (input.id === "cpb-event-date") window.markCustomPackagePlanStale?.();
  closeCheckoutDatePopover();
}

async function changeCheckoutDatePopoverMonth(offset) {
  const current = checkoutDatePopoverState.month; if (!current) return;
  const next = new Date(current.getFullYear(), current.getMonth() + offset, 1);
  if (isEventScheduleDateInput(document.getElementById(checkoutDatePopoverState.inputId))) {
    try { await loadCheckoutCalendarMonth(next); } catch (error) { showCustomAlert(error.message, "Schedule Availability"); return; }
  }
  checkoutDatePopoverState.month = next;
  renderCheckoutDatePopover();
}

function formatCheckoutFulfillmentTime(value = "") {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ""));
  if (!match) return "Choose a time";
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
}

function renderCustomerTimeControl({ inputId, slotId, customId, value = "", required = true }) {
  const normalized = CustomerUiUtils.normalizeTimeValue(value);
  const standard = /^(?:[01]\d|2[0-3]):(?:00|30)$/.test(normalized);
  const custom = Boolean(normalized && !standard);
  return `<div class="customer-time-control"><input type="hidden" id="${escHtml(inputId)}" value="${escHtml(normalized)}"><input type="hidden" id="${escHtml(slotId)}" value="${custom ? "custom" : escHtml(normalized)}"><button type="button" class="customer-time-trigger js-customer-time-trigger" id="${escHtml(inputId)}-trigger" data-time-input="${escHtml(inputId)}" data-time-slot="${escHtml(slotId)}" data-time-custom="${escHtml(customId)}" aria-haspopup="listbox" aria-expanded="false" aria-required="${required}"><span class="material-symbols-rounded" aria-hidden="true">schedule</span><span data-time-display>${escHtml(formatCheckoutFulfillmentTime(normalized))}</span><span class="material-symbols-rounded customer-time-chevron" aria-hidden="true">expand_more</span></button></div><div class="sale-custom-time-wrap" ${custom ? "" : "hidden"}><label class="form-label" for="${escHtml(customId)}">Custom time</label><input type="time" class="form-input party-input customer-custom-time" id="${escHtml(customId)}" value="${escHtml(custom ? normalized : "")}"></div>`;
}

function renderCheckoutEventTimeControl(value = "") {
  return renderCustomerTimeControl({ inputId: "cco-start-time", slotId: "cco-start-time-slot", customId: "cco-start-time-custom", value });
}

function renderCheckoutEventEndTimeControl(value = "") {
  return renderCustomerTimeControl({ inputId: "cco-end-time", slotId: "cco-end-time-slot", customId: "cco-end-time-custom", value });
}

function getSelectedRentalReturnMethod() {
  return document.querySelector('input[name="rental-return-method"]:checked')?.value || "";
}

function setCheckoutEventTimeControlValue(inputId, value = "") {
  const normalized = CustomerUiUtils.normalizeTimeValue(value);
  const hidden = document.getElementById(inputId);
  const slot = document.getElementById(`${inputId}-slot`);
  const custom = document.getElementById(`${inputId}-custom`);
  const standard = /^([01]\d|2[0-3]):(?:00|30)$/.test(normalized);
  if (hidden) hidden.value = normalized;
  if (slot) slot.value = standard ? normalized : normalized ? "custom" : "";
  if (custom) {
    custom.value = normalized && !standard ? normalized : "";
    if (custom.closest(".sale-custom-time-wrap")) custom.closest(".sale-custom-time-wrap").hidden = standard || !normalized;
  }
  refreshCustomerTimeControl(inputId);
}

function syncCheckoutDerivedEventEnd() {
  const durationHours = getCheckoutDurationPreviewHours();
  const hasIncludedDuration = durationHours > 0;
  const endDate = document.getElementById("cco-end-date");
  const endTime = document.getElementById("cco-end-time");
  const endDateTrigger = document.getElementById("cco-end-date-trigger");
  const endTimeTrigger = document.getElementById("cco-end-time-trigger");
  const endTimeSlot = document.getElementById("cco-end-time-slot");
  const endTimeCustom = document.getElementById("cco-end-time-custom");
  const help = document.getElementById("cco-event-end-help");
  if (!endDate || !endTime) return false;

  if (getActiveAiCheckoutDraftReview()) {
    endDate.readOnly = true;
    if (endDateTrigger) endDateTrigger.disabled = true;
    if (endTimeTrigger) endTimeTrigger.disabled = true;
    if (endTimeSlot) endTimeSlot.disabled = true;
    if (endTimeCustom) endTimeCustom.disabled = true;
    if (help) help.textContent = "Preserved from your Custom Package Builder schedule.";
    refreshCheckoutDateControl(endDate);
    refreshCustomerTimeControl("cco-end-time");
    return hasIncludedDuration;
  }

  endDate.readOnly = false;
  delete endTime.dataset.durationMinimum;
  if (endDateTrigger) endDateTrigger.disabled = false;
  if (endTimeTrigger) endTimeTrigger.disabled = false;
  if (endTimeSlot) endTimeSlot.disabled = false;
  if (endTimeCustom) endTimeCustom.disabled = false;

  if (hasIncludedDuration) {
    if (help) help.textContent = "Choose your expected event end time. Additional time beyond a service's included duration may incur overtime charges.";
  } else if (help) {
    help.textContent = getCheckoutComposition(getActiveCheckoutCart()).hasRentals
      ? "Choose the actual event end. Rental recovery is scheduled separately."
      : "Select the expected end date and time of the event.";
  }

  refreshCheckoutDateControl(endDate);
  refreshCustomerTimeControl("cco-end-time");
  return hasIncludedDuration;
}

function renderRentalReturnMethodControl() {
  return `<fieldset class="form-group party-form-full rental-return-method" id="rental-return-options"><legend class="form-label is-required">Rental Return Option</legend><div class="rental-return-options" role="radiogroup" aria-label="Rental return option">
    <label class="rental-return-option"><input type="radio" name="rental-return-method" value="customer_return"><span class="rental-return-choice"><span class="material-symbols-rounded" aria-hidden="true">storefront</span><span><strong>Return to Store</strong><small>Return by next day at 9:00 AM</small></span></span></label>
    <label class="rental-return-option"><input type="radio" name="rental-return-method" value="staff_pickup"><span class="rental-return-choice"><span class="material-symbols-rounded" aria-hidden="true">local_shipping</span><span><strong>Staff Pickup</strong><small>Pickup next day from 8:30 AM–9:00 AM<br>Pickup location: Event Venue</small></span></span></label>
  </div></fieldset>`;
}

function syncCheckoutDynamicRentalControls() {
  const host = document.getElementById("checkout-rental-return-control");
  if (!host) return;
  const hasRentals = getCheckoutComposition(getActiveCheckoutCart()).hasRentals;
  const selectedMethod = getSelectedRentalReturnMethod();
  if (hasRentals && !host.querySelector("#rental-return-options")) host.innerHTML = renderRentalReturnMethodControl();
  if (!hasRentals) host.replaceChildren();
  if (selectedMethod) {
    const selected = host.querySelector(`input[name="rental-return-method"][value="${CSS.escape(selectedMethod)}"]`);
    if (selected) selected.checked = true;
  }
}

const customerTimePopoverState = { inputId: "", slotId: "", customId: "", trigger: null };

function refreshCustomerTimeControl(inputId) {
  const input = document.getElementById(inputId); const trigger = document.querySelector(`.js-customer-time-trigger[data-time-input="${CSS.escape(inputId)}"]`);
  if (!input || !trigger) return;
  const display = trigger.querySelector("[data-time-display]"); if (display) display.textContent = formatCheckoutFulfillmentTime(input.value);
}

async function openCustomerTimePopover(trigger) {
  if (!trigger) return;
  if (["cco-start-time", "cpb-event-start-time"].includes(trigger.dataset.timeInput)) await refreshOpenEventAvailability();
  closeCheckoutDatePopover({ restoreFocus: false });
  closeCustomerTimePopover({ restoreFocus: false });
  Object.assign(customerTimePopoverState, { inputId: trigger.dataset.timeInput || "", slotId: trigger.dataset.timeSlot || "", customId: trigger.dataset.timeCustom || "", trigger });
  trigger.setAttribute("aria-expanded", "true");
  const input = document.getElementById(customerTimePopoverState.inputId); const selected = CustomerUiUtils.normalizeTimeValue(input?.value || "");
  let layer = document.getElementById("customer-time-popover-layer");
  if (!layer) { layer = document.createElement("div"); layer.id = "customer-time-popover-layer"; layer.className = "customer-time-layer"; document.body.appendChild(layer); }
  const options = CustomerUiUtils.getHalfHourTimeOptions().map(value => `<button type="button" class="customer-time-option ${value === selected ? "is-selected" : ""}" role="option" aria-selected="${value === selected}" data-time-value="${value}" ${eventTimeAllowed(customerTimePopoverState.inputId, value) ? "" : 'disabled aria-disabled="true"'}>${escHtml(formatCheckoutFulfillmentTime(value))}</button>`).join("");
  const customSelected = Boolean(selected && !/:(?:00|30)$/.test(selected));
  layer.innerHTML = `<div class="customer-time-popover" role="listbox" aria-label="Choose a time">${options}<button type="button" class="customer-time-option customer-time-custom-option ${customSelected ? "is-selected" : ""}" role="option" aria-selected="${customSelected}" data-time-value="custom">Custom time\u2026</button></div>`;
  const popover = layer.querySelector(".customer-time-popover"); positionCustomerPopover(popover, trigger, 280, 250);
  const now = new Date(); const relevantMinutes = Math.min(23 * 60 + 30, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30);
  const relevant = `${String(Math.floor(relevantMinutes / 60)).padStart(2, "0")}:${String(relevantMinutes % 60).padStart(2, "0")}`;
  const focusOption = popover.querySelector(".is-selected") || popover.querySelector(`[data-time-value="${relevant}"]`) || popover.querySelector(".customer-time-option");
  focusOption?.focus({ preventScroll: true }); focusOption?.scrollIntoView({ block: "center" });
}

function closeCustomerTimePopover({ restoreFocus = true } = {}) {
  const trigger = customerTimePopoverState.trigger;
  document.getElementById("customer-time-popover-layer")?.remove();
  trigger?.setAttribute("aria-expanded", "false");
  Object.assign(customerTimePopoverState, { inputId: "", slotId: "", customId: "", trigger: null });
  if (restoreFocus) trigger?.focus();
}

function selectCustomerTimeValue(value) {
  const { inputId, slotId, customId } = customerTimePopoverState;
  const input = document.getElementById(inputId); const slot = document.getElementById(slotId); const custom = document.getElementById(customId);
  if (!input || !slot) return;
  if (value === "custom") {
    slot.value = "custom"; custom?.closest(".sale-custom-time-wrap")?.removeAttribute("hidden");
    closeCustomerTimePopover({ restoreFocus: false }); slot.dispatchEvent(new Event("change", { bubbles: true })); custom?.focus(); return;
  }
  const normalized = CustomerUiUtils.normalizeTimeValue(value); if (!normalized || !eventTimeAllowed(inputId, normalized)) return;
  input.value = normalized; slot.value = normalized; if (custom) { custom.value = ""; custom.closest(".sale-custom-time-wrap").hidden = true; }
  refreshCustomerTimeControl(inputId);
  const trigger = document.getElementById(`${inputId}-trigger`); if (trigger && typeof clearCheckoutFieldError === "function") clearCheckoutFieldError(trigger);
  slot.dispatchEvent(new Event("change", { bubbles: true })); input.dispatchEvent(new Event("input", { bubbles: true }));
  closeCustomerTimePopover();
}

function captureCheckoutEventTimeInput(input) {
  if (!input || !["cco-start-time-slot", "cco-start-time-custom", "cco-end-time-slot", "cco-end-time-custom"].includes(input.id)) return false;
  const prefix = input.id.startsWith("cco-end-time") ? "cco-end-time" : "cco-start-time";
  const hidden = document.getElementById(prefix); const slot = document.getElementById(`${prefix}-slot`); const custom = document.getElementById(`${prefix}-custom`);
  const usesCustom = slot?.value === "custom";
  if (custom?.closest(".sale-custom-time-wrap")) custom.closest(".sale-custom-time-wrap").hidden = !usesCustom;
  if (hidden) hidden.value = usesCustom ? CustomerUiUtils.normalizeTimeValue(custom?.value || "") : CustomerUiUtils.normalizeTimeValue(slot?.value || "");
  refreshCustomerTimeControl(prefix);
  if (prefix === "cco-start-time") {
    syncCheckoutDerivedEventEnd();
    syncCombinedShopFulfillmentFromEvent();
  }
  return true;
}

const checkoutVenueLevels = Object.freeze({
  province: { input: "cco-venue-province", code: "cco-venue-province-code", list: "cco-venue-province-list" },
  city: { input: "cco-venue-city", code: "cco-venue-city-code", list: "cco-venue-city-list", parent: "province" },
  barangay: { input: "cco-venue-barangay", code: "cco-venue-barangay-code", list: "cco-venue-barangay-list", parent: "city" }
});
let checkoutVenueSearchTimer = null;

function formatCheckoutBarangay(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return /^(?:barangay|brgy\.?)\b/i.test(text)
    ? text
    : `Barangay ${text}`;
}

function getCheckoutStructuredVenueValues() {
  const value = id => document.getElementById(id)?.value.trim() || "";
  const venue = {
    venue_name: value("cco-venue-name"),
    venue_house_unit: value("cco-venue-house-unit"),
    venue_street: value("cco-venue-street"),
    venue_barangay: value("cco-venue-barangay"),
    venue_barangay_code: value("cco-venue-barangay-code"),
    venue_city: value("cco-venue-city"),
    venue_city_code: value("cco-venue-city-code"),
    venue_province: value("cco-venue-province"),
    venue_province_code: value("cco-venue-province-code")
  };
  venue.venue_address = [
    venue.venue_name,
    venue.venue_house_unit,
    venue.venue_street,
    formatCheckoutBarangay(venue.venue_barangay),
    venue.venue_city,
    venue.venue_province
  ].filter(Boolean).join(", ");
  return venue;
}

function getCheckoutVenueDisplay() {
  return getCheckoutStructuredVenueValues().venue_address;
}

function validateCheckoutStructuredVenue() {
  const venue = getCheckoutStructuredVenueValues();
  for (const [field, fieldId, message] of [
    ["venue_street", "cco-venue-street", "Enter the Street / Subdivision / Purok."],
    ["venue_province_code", "cco-venue-province", "Select a Province from the official PSGC choices."],
    ["venue_city_code", "cco-venue-city", "Select a City / Municipality from the official PSGC choices."],
    ["venue_barangay_code", "cco-venue-barangay", "Select a Barangay from the official PSGC choices."]
  ]) {
    if (!venue[field]) return { ok: false, message, fieldId };
  }
  return { ok: true, venue };
}

function setCheckoutVenueDirectoryStatus(message = "", unavailable = false) {
  const status = document.getElementById("cco-venue-directory-status");
  if (!status) return;
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle("is-unavailable", unavailable);
}

function closeCheckoutVenueLists(exceptLevel = "") {
  Object.entries(checkoutVenueLevels).forEach(([level, config]) => {
    if (level === exceptLevel) return;
    const input = document.getElementById(config.input);
    const list = document.getElementById(config.list);
    if (input) input.setAttribute("aria-expanded", "false");
    if (list) list.hidden = true;
  });
}

function clearCheckoutVenueLevel(level) {
  const config = checkoutVenueLevels[level];
  if (!config) return;
  const input = document.getElementById(config.input);
  const code = document.getElementById(config.code);
  if (input) input.value = "";
  if (code) code.value = "";
}

function resetCheckoutVenueDescendants(level) {
  if (level === "province") {
    clearCheckoutVenueLevel("city");
    clearCheckoutVenueLevel("barangay");
  } else if (level === "city") {
    clearCheckoutVenueLevel("barangay");
  }
  const provinceCode = document.getElementById("cco-venue-province-code")?.value || "";
  const cityCode = document.getElementById("cco-venue-city-code")?.value || "";
  const city = document.getElementById("cco-venue-city");
  const barangay = document.getElementById("cco-venue-barangay");
  if (city) city.disabled = !provinceCode;
  if (barangay) barangay.disabled = !cityCode;
}

async function loadCheckoutVenueOptions(level, query = "") {
  const config = checkoutVenueLevels[level];
  const input = document.getElementById(config?.input);
  const list = document.getElementById(config?.list);
  if (!config || !input || !list || input.disabled) return;
  const parentCode = config.parent ? document.getElementById(checkoutVenueLevels[config.parent].code)?.value || "" : "";
  if (config.parent && !parentCode) return;
  const params = new URLSearchParams({ level, q: query });
  if (parentCode) params.set("parent_code", parentCode);
  input.setAttribute("aria-busy", "true");
  try {
    const response = await fetch(`/api/locations/psgc?${params}`, { credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "Location directory unavailable.");
    const options = Array.isArray(data.options) ? data.options : [];
    list.innerHTML = options.length
      ? options.map(option => `<button type="button" class="checkout-venue-option" role="option" data-venue-level="${level}" data-code="${escHtml(option.code)}" data-name="${escHtml(option.name)}">${escHtml(option.name)}</button>`).join("")
      : '<p class="checkout-venue-empty">No matching official locations.</p>';
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    setCheckoutVenueDirectoryStatus("Official PSGC location choices loaded.");
    closeCheckoutVenueLists(level);
  } catch (error) {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    setCheckoutVenueDirectoryStatus(error.message || "The official PSGC location directory is unavailable.", true);
  } finally {
    input.removeAttribute("aria-busy");
  }
}

function captureCheckoutVenueInput(input) {
  const level = Object.keys(checkoutVenueLevels).find(key => checkoutVenueLevels[key].input === input?.id);
  if (!level) return false;
  document.getElementById(checkoutVenueLevels[level].code).value = "";
  resetCheckoutVenueDescendants(level);
  clearTimeout(checkoutVenueSearchTimer);
  checkoutVenueSearchTimer = setTimeout(() => loadCheckoutVenueOptions(level, input.value.trim()), 180);
  syncCombinedShopFulfillmentFromEvent();
  return true;
}

function applyCheckoutVenueOption(option) {
  const level = option?.dataset.venueLevel;
  const config = checkoutVenueLevels[level];
  if (!config) return;
  document.getElementById(config.input).value = option.dataset.name || "";
  document.getElementById(config.code).value = option.dataset.code || "";
  resetCheckoutVenueDescendants(level);
  closeCheckoutVenueLists();
  clearCheckoutFieldError?.(document.getElementById(config.input));
  markCheckoutAttemptForReview?.();
  syncCombinedShopFulfillmentFromEvent();
}

document.addEventListener("focusin", event => {
  const level = Object.keys(checkoutVenueLevels).find(key => checkoutVenueLevels[key].input === event.target?.id);
  if (level) loadCheckoutVenueOptions(level, event.target.value.trim());
});
document.addEventListener("click", event => {
  const option = event.target.closest?.(".checkout-venue-option");
  if (option) return applyCheckoutVenueOption(option);
  if (!event.target.closest?.(".checkout-venue-combobox")) closeCheckoutVenueLists();
});
document.addEventListener("keydown", event => {
  const inputLevel = Object.keys(checkoutVenueLevels).find(key => checkoutVenueLevels[key].input === event.target?.id);
  if (!inputLevel) return;
  const list = document.getElementById(checkoutVenueLevels[inputLevel].list);
  const options = Array.from(list?.querySelectorAll(".checkout-venue-option") || []);
  if (event.key === "Escape") return closeCheckoutVenueLists();
  if (event.key === "ArrowDown" && options.length) { event.preventDefault(); options[0].focus(); }
});
document.addEventListener("keydown", event => {
  const option = event.target.closest?.(".checkout-venue-option");
  if (!option) return;
  const options = Array.from(option.parentElement.querySelectorAll(".checkout-venue-option"));
  const index = options.indexOf(option);
  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); applyCheckoutVenueOption(option); }
  if (event.key === "ArrowDown" && options[index + 1]) { event.preventDefault(); options[index + 1].focus(); }
  if (event.key === "ArrowUp") { event.preventDefault(); (options[index - 1] || document.getElementById(checkoutVenueLevels[option.dataset.venueLevel].input))?.focus(); }
  if (event.key === "Escape") closeCheckoutVenueLists();
});

function isCombinedShopFulfillmentLinked() {
  return checkoutWizardState.mode === "combined" && getCheckoutShopFulfillmentState().linkedToEvent;
}

function restoreCombinedCheckoutEventSnapshot() {
  if (checkoutWizardState.mode !== "combined") return;
  const state = getCheckoutShopFulfillmentState();
  const fields = [
    ["cco-date", state.eventDate],
    ["cco-start-time", state.eventTime]
  ];
  fields.forEach(([id, value]) => {
    const input = document.getElementById(id);
    if (input && !input.value && value) input.value = value;
  });
}

function syncCombinedShopFulfillmentFromEvent() {
  const state = getCheckoutShopFulfillmentState();
  if (checkoutWizardState.mode !== "combined") return state;
  const eventDate = document.getElementById("cco-date")?.value || "";
  const eventTime = document.getElementById("cco-start-time")?.value || "";
  const eventAddress = getCheckoutVenueDisplay();
  state.eventDate = eventDate;
  state.eventTime = eventTime;
  state.eventAddress = eventAddress;
  if (state.linkedToEvent) {
    state.method = "delivery";
    state.date = eventDate;
    state.time = eventTime;
    state.customTime = Boolean(eventTime && !/^([01]\d|2[0-3]):(?:00|30)$/.test(eventTime));
    state.address = eventAddress;
    state.addressTouched = false;
  }
  applyCheckoutShopFulfillmentState();
  return state;
}

function applyCheckoutShopFulfillmentState() {
  const state = getCheckoutShopFulfillmentState();
  const linked = isCombinedShopFulfillmentLinked();
  const method = linked ? "delivery" : state.method === "delivery" ? "delivery" : "pickup";
  state.method = method;

  const fulfillmentInput = document.getElementById("sale-fulfillment");
  const dateInput = document.getElementById("sale-pickup-date");
  const timeInput = document.getElementById("sale-pickup-time");
  const timeSlot = document.getElementById("sale-pickup-time-slot");
  const customTime = document.getElementById("sale-pickup-time-custom");
  const addressInput = document.getElementById("sale-address");
  const addressGroup = document.getElementById("sale-address-group");
  const addressHint = document.getElementById("sale-address-hint");
  const addressLabel = document.querySelector('label[for="sale-address"]');
  const dateLabel = document.querySelector('label[for="sale-pickup-date-trigger"]');
  const timeLabel = document.querySelector('label[for="sale-pickup-time-trigger"]');
  const timeHint = document.getElementById("sale-time-hint");

  const independentFields = document.getElementById("sale-independent-fulfillment");
  const linkedSummary = document.getElementById("sale-linked-fulfillment-summary");
  const linkedToggle = document.getElementById("sale-link-event-fulfillment");
  const dateDisplay = document.getElementById("sale-fulfillment-date-display");
  const linkedDate = document.getElementById("sale-linked-fulfillment-date");
  const linkedAddress = document.getElementById("sale-linked-fulfillment-address");

  if (!fulfillmentInput || !addressInput) return;
  fulfillmentInput.value = method;
  if (dateInput) dateInput.value = state.date;
  if (dateInput) refreshCheckoutDateControl(dateInput);
  if (timeInput) timeInput.value = state.time;
  if (linkedToggle) linkedToggle.checked = linked;
  if (independentFields) independentFields.hidden = linked;
  if (linkedSummary) linkedSummary.hidden = !linked;
  document.querySelectorAll('input[name="sale-fulfillment-method"]').forEach(input => { input.checked = input.value === method; });

  const usesStandardSlot = /^([01]\d|2[0-3]):(?:00|30)$/.test(state.time);
  const usesCustomTime = state.customTime || Boolean(state.time && !usesStandardSlot);
  if (timeSlot) timeSlot.value = usesCustomTime ? "custom" : state.time || "";
  if (customTime) {
    customTime.value = usesCustomTime ? state.time : "";
    customTime.closest(".sale-custom-time-wrap").hidden = timeSlot?.value !== "custom";
  }
  refreshCustomerTimeControl("sale-pickup-time");
  if (dateDisplay) dateDisplay.textContent = formatCheckoutFulfillmentDate(state.date);
  if (linkedDate) linkedDate.textContent = `${formatCheckoutFulfillmentDate(state.date)} · ${formatCheckoutFulfillmentTime(state.time)}`;
  if (linkedAddress) linkedAddress.textContent = state.address || "Add the event venue or address";

  const phoneInput = document.getElementById("sale-contact-phone");
  const notesInput = document.getElementById("sale-notes");
  if (!state.contactPhone && phoneInput?.value.trim()) state.contactPhone = phoneInput.value.trim();
  if (phoneInput && document.activeElement !== phoneInput) phoneInput.value = state.contactPhone;
  if (notesInput && document.activeElement !== notesInput) notesInput.value = state.notes;

  if (method === "delivery") {
    if (customTime) {
      customTime.removeAttribute("max");
      customTime.setCustomValidity("");
    }
    addressInput.disabled = false;
    addressInput.required = true;
    addressInput.setAttribute("aria-required", "true");
    addressInput.placeholder = "Enter delivery address";

    addressInput.value = state.address;

    addressGroup?.classList.remove("is-disabled");
    addressGroup?.classList.add("is-enabled");
    addressLabel?.classList.add("is-required");

    if (addressHint) {
      addressHint.textContent = "Enter the address where the purchased item will be delivered.";
    }

    if (dateLabel) {
      dateLabel.textContent = "Delivery Date";
    }

    if (timeLabel) {
      timeLabel.textContent = "Delivery Time";
    }

    if (timeHint) {
      timeHint.textContent = "Select the preferred delivery time.";
    }
    if (customTime) {
      customTime.removeAttribute("max");
      customTime.setCustomValidity("");
    }

    window.syncCustomerRequiredFields?.(document.getElementById("sale-fulfillment-panel") || document);
    return;
  }

  state.address = "";
  addressInput.value = "";
  addressInput.disabled = true;
  addressInput.required = false;
  addressInput.removeAttribute("aria-required");
  addressInput.placeholder = "Not required for pickup";

  addressGroup?.classList.remove("is-enabled");
  addressGroup?.classList.add("is-disabled");
  addressLabel?.classList.remove("is-required");

  if (addressHint) {
    addressHint.textContent = "Delivery address is disabled because Pickup is selected.";
  }

  if (dateLabel) {
    dateLabel.textContent = "Pickup Date";
  }

  if (timeLabel) {
    timeLabel.textContent = "Pickup Time";
  }

  const enforceStandalonePickupCutoff = isStandaloneShopItemsCheckoutContext();
  const pickupCheck = enforceStandalonePickupCutoff && state.time
    ? validateSalePickupScheduleClient(state.date || getManilaNoticeCutoff(240).date, state.time)
    : { ok: true, message: "" };
  const minWindow = getManilaNoticeCutoff(240);
  const todayHasNoPickupSlots = enforceStandalonePickupCutoff
    && state.date === minWindow.today
    && (minWindow.date > minWindow.today || minWindow.time > SALE_PICKUP_CUTOFF_TIME);
  if (customTime) {
    if (enforceStandalonePickupCutoff) {
      customTime.max = SALE_PICKUP_CUTOFF_TIME;
    } else {
      customTime.removeAttribute("max");
    }
    customTime.setCustomValidity(!pickupCheck.ok ? pickupCheck.message : "");
  }
  if (timeHint) {
    if (!enforceStandalonePickupCutoff) {
      timeHint.textContent = "Select your store pickup time for this checkout.";
    } else if (!pickupCheck.ok) {
      timeHint.textContent = pickupCheck.message;
    } else if (todayHasNoPickupSlots) {
      timeHint.textContent = "Same-day pickup has passed today's cutoff (minimum 4 hours notice, latest 7:00 PM Philippine time). Please select a later date.";
    } else {
      timeHint.textContent = "Store pickup is available until 7:00 PM (Philippine time), at least 4 hours in advance.";
    }
  }
  window.syncCustomerRequiredFields?.(document.getElementById("sale-fulfillment-panel") || document);
}

function updateSaleFulfillmentFields() {
  const state = getCheckoutShopFulfillmentState();
  if (isCombinedShopFulfillmentLinked()) return syncCombinedShopFulfillmentFromEvent();
  const selectedMethod = document.querySelector('input[name="sale-fulfillment-method"]:checked')?.value;
  if (["pickup", "delivery"].includes(selectedMethod)) state.method = selectedMethod;
  if (state.method === "delivery" && !state.address && !state.addressTouched) {
    state.address = getLoggedInCustomer()?.address || "";
  }
  applyCheckoutShopFulfillmentState();
}

function setCombinedShopFulfillmentLinked(linked) {
  const state = getCheckoutShopFulfillmentState();
  if (checkoutWizardState.mode !== "combined") return;
  state.linkedToEvent = Boolean(linked);
  if (state.linkedToEvent) syncCombinedShopFulfillmentFromEvent();
  else applyCheckoutShopFulfillmentState();
  markCheckoutAttemptForReview();
  syncCustomerCheckoutPaymentState();
}

function captureCheckoutShopFulfillmentInput(input) {
  const state = getCheckoutShopFulfillmentState();
  if (!input) return;
  if (["cco-date", "cco-start-time"].includes(input.id) || input.id?.startsWith("cco-venue-")) {
    syncCombinedShopFulfillmentFromEvent();
    return;
  }
  let handled = false;
  if (input.id === "sale-pickup-date") {
    state.date = input.value;
    handled = true;
  }
  if (input.id === "sale-pickup-time-slot") {
    state.customTime = input.value === "custom";
    if (!state.customTime) state.time = input.value;
    handled = true;
  }
  if (input.id === "sale-pickup-time-custom") {
    state.customTime = true;
    state.time = CustomerUiUtils.normalizeTimeValue(input.value);
    handled = true;
  }
  if (input.id === "sale-contact-phone") {
    state.contactPhone = input.value.trim();
    state.contactPhoneTouched = true;
    handled = true;
  }
  if (input.id === "cco-phone" && !state.contactPhoneTouched) {
    state.contactPhone = input.value.trim();
    const salePhoneInput = document.getElementById("sale-contact-phone");
    if (salePhoneInput && document.activeElement !== salePhoneInput) salePhoneInput.value = state.contactPhone;
  }
  if (input.id === "sale-address") {
    state.address = input.value;
    state.addressTouched = true;
    handled = true;
  }
  if (input.id === "sale-notes") {
    state.notes = input.value;
    handled = true;
  }
  if (handled) applyCheckoutShopFulfillmentState();
}

function useEventDateForShopFulfillment() {
  const state = getCheckoutShopFulfillmentState();
  state.date = document.getElementById("cco-date")?.value || state.eventDate || "";
  applyCheckoutShopFulfillmentState();
  markCheckoutAttemptForReview();
}

function getCheckoutShopFulfillmentValues() {
  if (isCombinedShopFulfillmentLinked()) syncCombinedShopFulfillmentFromEvent();
  const state = getCheckoutShopFulfillmentState();
  return {
    linkedToEvent: isCombinedShopFulfillmentLinked(),
    method: state.method,
    date: state.date,
    time: state.time,
    contactPhone: state.contactPhone || document.getElementById("sale-contact-phone")?.value.trim() || "",
    address: state.method === "delivery" ? state.address.trim() : "",
    notes: (state.notes || document.getElementById("sale-notes")?.value || "").trim()
  };
}

function validateLinkedCombinedShopFulfillment() {
  if (!isCombinedShopFulfillmentLinked()) return { ok: true };
  const values = getCheckoutShopFulfillmentValues();
  const eventDate = document.getElementById("cco-date")?.value || "";
  const eventTime = document.getElementById("cco-start-time")?.value || "";
  const eventAddress = getCheckoutVenueDisplay();
  const ok = values.method === "delivery" && values.date === eventDate && values.time === eventTime && values.address === eventAddress;
  return { ok, message: ok ? "" : "Shop fulfillment could not be synchronized with the current event details. Review the event date, time, and venue." };
}

function getCheckoutShopFulfillmentTimeFieldId() {
  return document.getElementById("sale-pickup-time-slot")?.value === "custom" ? "sale-pickup-time-custom" : "sale-pickup-time-trigger";
}

async function getCheckoutAuthenticatedCustomer() {
  if (authenticatedCustomer?.id && customerProtectedRequestsEnabled) {
    return authenticatedCustomer;
  }
  if (customerUnauthorizedHandled) return null;
  try {
    const response = await fetch("/api/auth/me", { credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.authenticated && data.user?.role === "customer") {
      return setAuthenticatedCustomer(data.user);
    }
    if (handleCustomerUnauthorizedResponse(response)) return null;
  } catch (error) {
    console.error("Checkout session profile load failed:", error);
  }
  return null;
}

async function renderCustomerCheckout() {
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);
  if (composition.hasBookingItems) setSelectedCheckoutAddons(getSelectedCheckoutAddons());
  const itemsEl = document.getElementById("cco-items");
  const totalEl = document.getElementById("cco-total");
  const mode = getCheckoutMode();
  const isSale = composition.mode === "sale";
  const isCombined = composition.mode === "combined";
  const hasRental = composition.hasRentals;
  const rentalOnly = isRentalOnlyCart(cart);
  const bookingSummaryTitle = isCombined ? "Checkout Summary" : rentalOnly ? "Rental Summary" : isSale ? "Order Summary" : "Booking Summary";

  const loggedInUser = await getCheckoutAuthenticatedCustomer();

  if (!itemsEl || !totalEl) return;
  restoreCheckoutFormDraft();
  if (isCombined) restoreCombinedCheckoutEventSnapshot();
  if (composition.hasBookingItems) {
    await refreshCheckoutCurrentServiceData();
    syncCheckoutEventTypeOptions({ notifyInvalid: true });
    applyTrustedAiCheckoutDraftToForm();
    syncCheckoutCateringGuestField();
  }

  const nameInput = document.getElementById("cco-name");
  const emailInput = document.getElementById("cco-email");
  const phoneInput = document.getElementById("cco-phone");
  const salePickupDateInput = document.getElementById("sale-pickup-date");
  const saleContactPhoneInput = document.getElementById("sale-contact-phone");
 

  if (nameInput) nameInput.value = loggedInUser?.full_name || "";
  if (emailInput) emailInput.value = loggedInUser?.email || "";
  if (phoneInput) phoneInput.value = loggedInUser?.phone || "";
  if (composition.hasSaleItems) {
    const fulfillmentState = getCheckoutShopFulfillmentState();
    if (!fulfillmentState.contactPhoneTouched) fulfillmentState.contactPhone = loggedInUser?.phone || "";
    if (saleContactPhoneInput) saleContactPhoneInput.value = fulfillmentState.contactPhone;
  }
  const profileNotice = document.getElementById("cco-profile-notice");
  if (profileNotice) profileNotice.hidden = Boolean(loggedInUser?.full_name && loggedInUser?.email);
  if (salePickupDateInput && typeof getTodayLocalDateString === "function") {
    salePickupDateInput.min = getTodayLocalDateString();
  }
  document.querySelectorAll(".checkout-date-native").forEach(refreshCheckoutDateControl);

  updateSaleFulfillmentFields();

  if (composition.hasBookingItems) {
    setupCustomerCheckoutDateField();
    syncCheckoutDateRange();
    applyTrustedAiCheckoutDraftToForm();
    syncCheckoutDynamicRentalControls();
    syncCheckoutDerivedEventEnd();

    setTimeout(loadEventAddonPanel, 80);
  }

  if (!cart.length) {
    itemsEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <span class="material-symbols-rounded">event_available</span>
        </div>
        <h3>No checkout selection yet</h3>
        <p class="customer-section-copy">Add shop items, rental items, or a booking selection before continuing.</p>
        <button type="button" class="btn btn-outline btn-sm js-customer-back-products">
          Browse Options
        </button>
      </div>
    `;
    totalEl.textContent = formatPesoText(0);
    window.syncCustomerRequiredFields?.(document.querySelector(".party-checkout-page") || document);
    return;
  }

  const bookingSubtotal = getBookingCartSubtotal(composition.bookingItems);
  const salesSubtotal = getBookingCartSubtotal(composition.saleItems);
  const selectedAddons = composition.hasBookingItems ? getSelectedCheckoutAddons() : [];
  const addonsTotal = composition.hasBookingItems ? getCheckoutAddonsTotal(selectedAddons) : 0;
  const packageConfig = getActiveDirectPackageBooking()
    ? collectCheckoutPackageConfiguration()
    : emptyCheckoutPackageConfiguration();
  const packageAdditionalTotal = Number(packageConfig.additionalTotal || 0);
  const additionalCharges = addonsTotal + packageAdditionalTotal;

  let bookingPaymentNow = 0;
  let requiredNow = salesSubtotal;
  let remainingBalance = 0;
  let totalOrderValue = salesSubtotal;

  if (composition.hasBookingItems) {
    ({
      bookingRequiredNow: bookingPaymentNow,
      requiredPaymentNow: requiredNow,
      remainingBookingBalance: remainingBalance,
      totalOrderValue
    } = getCheckoutPaymentBreakdown({
      bookingSubtotal,
      salesSubtotal,
      additionalCharges,
      paymentPlan: composition.hasBookingItems ? getSelectedBookingPaymentPlan() : "full"
    }));
  }

  const summarySections = [
    composition.hasBookingItems
      ? renderCheckoutSummarySection("Booking Items", `${composition.bookingLineCount} ${composition.bookingLineCount === 1 ? "item" : "items"}`, composition.bookingItems.map(renderCheckoutSummaryItem).join(""))
      : "",
    composition.hasBookingItems ? renderCheckoutAddonSummary(selectedAddons) : "",
    composition.hasRentals
      ? renderCheckoutSummarySection("Rental Schedule", "", `<div class="party-summary-empty-row"><span class="material-symbols-rounded">date_range</span><div><strong id="cco-summary-date-range">Select rental dates</strong><small id="cco-summary-return">Expected return schedule appears after dates are selected.</small></div></div>`)
      : "",
    composition.hasSaleItems
      ? renderCheckoutSummarySection("Shop Items", `${composition.saleLineCount} ${composition.saleLineCount === 1 ? "item" : "items"}`, composition.saleItems.map(renderCheckoutSummaryItem).join(""))
      : "",
    composition.hasSaleItems
      ? renderCheckoutSummarySection("Shop Fulfillment", "", `<div class="party-summary-empty-row"><span class="material-symbols-rounded">local_shipping</span><div><strong>Pickup or delivery</strong><small>Complete the fulfillment fields before payment.</small></div></div>`)
      : "",
    renderCheckoutCustomizationRequests([...composition.bookingItems, ...composition.saleItems, ...selectedAddons, ...getPackageCustomizationReviewItems()])
  ].filter(Boolean);

  itemsEl.innerHTML = `
    <div class="party-summary-list">
      ${summarySections.join("")}
    </div>

    <div class="party-payment-breakdown">
      ${composition.hasBookingItems ? `<div>
        <span>Booking Subtotal</span>
        <strong>${formatPesoHtml(bookingSubtotal)}</strong>
      </div>` : ""}

      ${composition.hasSaleItems ? `<div>
        <span>${isCombined ? "Shop Items Subtotal" : "Shop Items Total"}</span>
        <strong>${formatPesoHtml(salesSubtotal)}</strong>
      </div>` : ""}

      ${composition.hasBookingItems ? `<div>
        <span>Additional Charges</span>
        <strong>${formatPesoHtml(additionalCharges)}</strong>
      </div>` : ""}

      <div>
        <span>Total Order Value</span>
        <strong>${formatPesoHtml(totalOrderValue)}</strong>
      </div>

      <div>
        <span ${composition.hasBookingItems ? `id="cco-payment-plan-row-label"` : ""}>${isSale ? "Full Payment" : getSelectedBookingPaymentPlan() === "full" ? (isCombined ? "Full Combined Payment" : "Full Booking Payment") : "50% Downpayment"}</span>
        <strong ${composition.hasBookingItems ? `id="cco-booking-payment-now"` : ""}>${composition.hasBookingItems ? formatPesoHtml(isCombined ? requiredNow : bookingPaymentNow) : formatPesoHtml(salesSubtotal)}</strong>
      </div>

      <div class="is-highlight">
        <span>${isSale ? "Total to Pay" : "Amount Due Now"}</span>
        <strong id="cco-required-payment">${formatPesoHtml(requiredNow)}</strong>
      </div>

      ${
        isSale
          ? `<div><span>Remaining Balance</span><strong>No Remaining Balance</strong></div>`
          : `
            <div>
              <span>${isCombined ? "Remaining Balance" : "Remaining Booking Balance"}</span>
              <strong id="cco-remaining-balance">${formatPesoHtml(remainingBalance)}</strong>
            </div>
          `
      }
    </div>
  `;

  totalEl.textContent = formatPesoText(requiredNow);
  if (composition.hasBookingItems) { applyTrustedAiCheckoutDraftToForm(); await refreshOpenEventAvailability(); }
  if (isCombined) syncCombinedShopFulfillmentFromEvent();
  else if (composition.hasSaleItems) updateSaleFulfillmentFields();
  restoreCheckoutFormDraft({ finish: true });
  syncCustomerCheckoutPaymentState();
  updateCheckoutProgressState();
  window.syncCustomerRequiredFields?.(document.querySelector(".party-checkout-page") || document);
  if (composition.hasBookingItems && !rentalOnly && typeof queueCustomerFlexibleAvailabilityPreview === "function") {
    queueCustomerFlexibleAvailabilityPreview();
  }
}

function showCheckoutValidationError(message, fieldId) {
  const field = document.getElementById(fieldId);
  if (!field) return false;
  clearCheckoutFieldError(field);
  field.setAttribute("aria-invalid", "true");
  const error = document.createElement("small");
  error.className = "checkout-field-error";
  error.id = `${fieldId}-error`;
  error.textContent = message;
  field.setAttribute("aria-describedby", error.id);
  (field.closest(".form-group, .rental-checkout-agreement") || field.parentElement)?.appendChild(error);
  const timePrefix = ["cco-start-time", "cco-end-time"].includes(fieldId) ? fieldId : "";
  const visibleField = document.querySelector(`.js-checkout-date-trigger[data-date-input="${CSS.escape(fieldId)}"]`) || (timePrefix
    ? (document.getElementById(`${timePrefix}-slot`)?.value === "custom" ? document.getElementById(`${timePrefix}-custom`) : document.getElementById(`${timePrefix}-trigger`))
    : fieldId === "rental-return-options" ? field.querySelector('input[name="rental-return-method"]') : field);
  visibleField?.setAttribute("aria-invalid", "true");
  visibleField?.focus({ preventScroll: true });
  visibleField?.scrollIntoView({ behavior: "smooth", block: "center" });
  return false;
}

function clearCheckoutFieldError(field) {
  if (!field) return;
  const describedBy = field.getAttribute("aria-describedby");
  if (describedBy?.endsWith("-error")) document.getElementById(describedBy)?.remove();
  field.removeAttribute("aria-invalid");
  field.removeAttribute("aria-describedby");
  document.querySelector(`.js-checkout-date-trigger[data-date-input="${CSS.escape(field.id || "")}"]`)?.removeAttribute("aria-invalid");
  if (["cco-start-time", "cco-end-time"].includes(field.id)) {
    document.getElementById(`${field.id}-slot`)?.removeAttribute("aria-invalid");
    document.getElementById(`${field.id}-custom`)?.removeAttribute("aria-invalid");
    document.getElementById(`${field.id}-trigger`)?.removeAttribute("aria-invalid");
  }
}

function clearCheckoutValidationErrors() {
  document.querySelectorAll(".party-checkout-page .checkout-field-error").forEach(error => error.remove());
  document.querySelectorAll('.party-checkout-page [aria-invalid="true"]').forEach(field => {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
  });
}

const GENERAL_CHECKOUT_EVENT_TYPES = Object.freeze([
  "Birthday",
  "Wedding",
  "Debut",
  "Christening / Baptism",
  "Corporate",
  "Graduation",
  "Anniversary",
  "Kids Party",
  "Others"
]);

let checkoutCurrentServicesById = new Map();
let checkoutCurrentPackagesById = new Map();
let checkoutServiceDataRefreshPromise = null;
let checkoutServiceDataLoaded = false;
let checkoutEventTypeResolution = {
  options: [...GENERAL_CHECKOUT_EVENT_TYPES],
  restricted: false,
  error: "",
  editServiceId: null
};

function normalizeCheckoutEventTypeKey(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/\b(party|event)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const CHECKOUT_EVENT_TYPE_COMPATIBILITY_ALIASES =
  Object.freeze({
    birthday: "birthday",
    wedding: "wedding",
    debut: "debut",

    baptism: "baptism",
    christening: "baptism",
    "baptism christening": "baptism",
    "christening baptism": "baptism",

    corporate: "corporate",
    graduation: "graduation",
    anniversary: "anniversary",

    kids: "kids",

    other: "others",
    others: "others"
  });

function getCheckoutEventTypeCompatibilityKey(
  value = ""
) {
  const normalized =
    normalizeCheckoutEventTypeKey(value);

  return (
    CHECKOUT_EVENT_TYPE_COMPATIBILITY_ALIASES[
      normalized
    ] ||
    normalized
  );
}

function getCheckoutServiceId(item = {}) {
  return positiveCartInteger(item.service_id) || (
    ["event_service", "service"].includes(String(item.item_type || item.type || "").toLowerCase())
      ? positiveCartInteger(item.id || item.inventory_id)
      : null
  );
}

function getCurrentCheckoutService(item = {}) {
  return checkoutCurrentServicesById.get(getCheckoutServiceId(item)) || item;
}

function checkoutAppliesToAllEvents(record = {}) {
  if (record.applies_to_all_events === true || record.applies_to_all_events === 1) return true;
  return ["1", "true", "yes", "on"].includes(String(record.applies_to_all_events || "").trim().toLowerCase());
}

function getCheckoutAuthoritativeEventTypes(record = {}) {
  return Array.isArray(record.event_types)
    ? [...new Set(record.event_types.map(value => String(value || "").trim()).filter(Boolean))]
    : [];
}

function getCheckoutPackageId(item = {}) {
  return positiveCartInteger(item.package_id) || (
    String(item.type || item.item_type || "").toLowerCase() === "package"
      ? positiveCartInteger(item.id)
      : null
  );
}

function getCheckoutSelectedServiceSources() {
  if (getActiveDirectPackageBooking()) {
    const includedServices = getActiveDirectPackageBooking().includedServices || [];
    const selectedServiceAddons = getSelectedCheckoutAddons()
      .filter(addon => String(addon.item_type || "").toLowerCase() === "event_service");
    return [...new Map([...includedServices, ...selectedServiceAddons].map(service => {
      const serviceId = getCheckoutServiceId(service);
      return [serviceId || `fallback:${normalize(service.service_name || service.item_name)}`, service];
    })).values()];
  }
  const composition = getCheckoutComposition(getActiveCheckoutCart());
  const selectedServices = [
    ...composition.serviceItems,
    ...getSelectedCheckoutAddons().filter(addon => String(addon.item_type || "").toLowerCase() === "event_service")
  ];
  return [...new Map(selectedServices.map(service => {
    const serviceId = getCheckoutServiceId(service);
    return [serviceId || `fallback:${normalize(service.service_name || service.item_name)}`, service];
  })).values()];
}

function getCheckoutEventAvailabilityCandidates() {
  const services = getCheckoutSelectedServiceSources().map(source => {
    const id = getCheckoutServiceId(source);
    return { kind: "Service", id, source, current: id ? checkoutCurrentServicesById.get(id) || null : null };
  });
  const packages = getActiveCheckoutCart()
    .filter(item => String(item.type || item.item_type || "").toLowerCase() === "package")
    .map(source => {
      const id = getCheckoutPackageId(source);
      return { kind: "Package", id, source, current: id ? checkoutCurrentPackagesById.get(id) || null : null };
    });
  return [...services, ...packages];
}

function getCheckoutEventCompatibilityMessage(eventType = "") {
  const selectedKey = getCheckoutEventTypeCompatibilityKey(eventType);
  const incompatible = getCheckoutEventAvailabilityCandidates().find(candidate => {
    if (!candidate.current || checkoutAppliesToAllEvents(candidate.current)) return false;
    const supported = getCheckoutAuthoritativeEventTypes(candidate.current).map(getCheckoutEventTypeCompatibilityKey);
    return selectedKey && !supported.includes(selectedKey);
  });
  if (!incompatible) return "The selected booking components do not support this event type together. Review the restricted selections.";
  const name = incompatible.current.service_name || incompatible.current.name || incompatible.source.service_name || incompatible.source.item_name || incompatible.kind;
  return `${name} is not currently available for ${eventType || "this event type"}. Choose an event type supported by every selected component.`;
}

function resolveCheckoutSupportedEventTypes() {
  const candidates = getCheckoutEventAvailabilityCandidates();
  if (!checkoutServiceDataLoaded && candidates.length) {
    return {
      options: [],
      restricted: true,
      error: "Unable to load current event availability. Please try again.",
      editServiceId: candidates.find(candidate => candidate.kind === "Service")?.id || null
    };
  }
  const unavailable = candidates.find(candidate => !candidate.id || !candidate.current);
  if (unavailable) {
    return {
      options: [],
      restricted: true,
      error: `This ${unavailable.kind.toLowerCase()} is currently unavailable. Update your selection.`,
      editServiceId: unavailable.kind === "Service" ? unavailable.id : null
    };
  }
  const restrictedComponents = [];

  for (const candidate of candidates) {
    if (checkoutAppliesToAllEvents(candidate.current)) continue;
    const options = getCheckoutAuthoritativeEventTypes(candidate.current);
    if (!options.length) {
      const name = candidate.current.service_name || candidate.current.name || candidate.source.service_name || candidate.source.item_name || `This ${candidate.kind.toLowerCase()}`;
      return {
        options: [],
        restricted: true,
        error: `${name} has no event availability configured. Update the ${candidate.kind.toLowerCase()} before checkout.`,
        editServiceId: candidate.kind === "Service" ? candidate.id : null
      };
    }
    restrictedComponents.push({ candidate, options });
  }

  if (!restrictedComponents.length) {
    return {
      options: [...GENERAL_CHECKOUT_EVENT_TYPES],
      restricted: false,
      error: "",
      editServiceId: null
    };
  }

  let common = new Map(restrictedComponents[0].options.map(
  label => [
    getCheckoutEventTypeCompatibilityKey(label),
    label
  ]
)
  );
  for (const restricted of restrictedComponents.slice(1)) {
    const supportedKeys = new Set(
  restricted.options.map(
    getCheckoutEventTypeCompatibilityKey
  )
);
    common = new Map([...common].filter(([key]) => supportedKeys.has(key)));
  }
  const options = [...common.values()];
  return options.length
    ? {
        options,
        restricted: true,
        error: "",
        editServiceId: restrictedComponents[0].candidate.kind === "Service" ? restrictedComponents[0].candidate.id : null
      }
    : {
        options: [],
        restricted: true,
        error: "The selected booking components do not share a supported event type. Update your selections.",
        editServiceId: restrictedComponents[0].candidate.kind === "Service" ? restrictedComponents[0].candidate.id : null
      };
}

function reviewStoredServiceConfiguration(item = {}, current = null) {
  const selection = item.host_selection && typeof item.host_selection === "object" ? item.host_selection : null;
  if (!current || !selection) return { valid: false, reason: "This service is no longer available. Reconfigure it before checkout." };
  const category = normalizeServiceCategoryName(current.category || "");
  if (normalizeServiceCategoryName(selection.category || category) !== category) {
    return { valid: false, reason: "This service configuration changed. Review the current choices before checkout." };
  }
  if (Number(current.requires_reference_image || 0) === 1 && !hostReferenceFiles.has(getCheckoutServiceId(item))) {
    return { valid: false, reason: `Upload the required reference image for ${current.service_name || current.item_name || "this service"}.` };
  }

  if (category !== "Catering" && selection.duration_hours != null) {
    const duration = Number(selection.duration_hours);
    const minDuration = Number(current.min_coverage_hours || 0);
    const maxDuration = Number(current.max_coverage_hours || minDuration);
    if (!Number.isFinite(duration) || duration <= 0 || (minDuration > 0 && duration < minDuration) || (maxDuration > 0 && duration > maxDuration)) {
      return { valid: false, reason: "The selected service duration is no longer available." };
    }
  }

  let addonTotal = 0;
  if (category === "Catering") {
    const { styles, rules, dishes } = getCateringBookingData(current);
    const styleId = positiveCartInteger(selection.serving_style_id);
    if (styles.length && !styles.some(style => Number(style.id) === styleId)) {
      return { valid: false, reason: "The selected serving style is no longer available." };
    }
    if (!styles.length && styleId) return { valid: false, reason: "The selected serving style is no longer available." };
    const savedGroups = new Map((selection.dish_groups || []).map(group => [normalize(group.category_name), group]));
    const selectedDishIds = new Set();
    for (const rule of rules) {
      const categoryKey = normalize(rule.category_name || "Other");
      const ids = (savedGroups.get(categoryKey)?.dishes || []).map(dish => positiveCartInteger(dish.dish_id)).filter(Boolean);
      const minimum = Math.max(0, Number(rule.min_choices || 0));
      const maximum = Math.max(minimum, Number(rule.max_choices ?? minimum));
      const requiredMinimum = Number(rule.is_required || 0) === 1 ? Math.max(1, minimum) : ids.length ? minimum : 0;
      const allowedIds = new Set(dishes.filter(dish => normalize(dish.dish_category || "Other") === categoryKey).map(dish => Number(dish.id)));
      if (new Set(ids).size !== ids.length || ids.some(id => selectedDishIds.has(id) || !allowedIds.has(id)) || ids.length < requiredMinimum || (maximum > 0 && ids.length > maximum)) {
        return { valid: false, reason: `${rule.category_name || "A Catering menu group"} needs review.` };
      }
      ids.forEach(id => selectedDishIds.add(id));
      savedGroups.delete(categoryKey);
    }
    if (savedGroups.size) return { valid: false, reason: "One or more Catering menu choices are no longer available." };
  } else if (category === "Photography & Video") {
    const { coverageTypes, deliverables } = getPhotographyBookingData(current);
    const coverageId = positiveCartInteger(selection.coverage_type_id);
    if (coverageTypes.length && !coverageTypes.some(coverage => Number(coverage.id) === coverageId)) {
      return { valid: false, reason: "The selected coverage type is no longer available." };
    }
    const duration = Number(selection.duration_hours);
    const minHours = Number(current.min_coverage_hours || 0);
    const maxHours = Number(current.max_coverage_hours || minHours);
    if (!Number.isInteger(duration) || duration <= 0 || (minHours > 0 && duration < minHours) || (maxHours > 0 && duration > maxHours)) {
      return { valid: false, reason: "The selected coverage duration is no longer available." };
    }
    const includedIds = deliverables.filter(row => Number(row.is_included || 0) === 1).map(row => Number(row.id)).sort((a, b) => a - b);
    const savedIncludedIds = (selection.included_deliverables || []).map(row => Number(row.deliverable_id)).filter(Boolean).sort((a, b) => a - b);
    if (includedIds.join(",") !== savedIncludedIds.join(",")) {
      return { valid: false, reason: "The included deliverables changed. Review this service before checkout." };
    }
    const optionalById = new Map(deliverables.filter(row => Number(row.is_optional_addon || 0) === 1 && Number(row.is_included || 0) !== 1).map(row => [Number(row.id), row]));
    const optionalIds = (selection.optional_deliverables || []).map(row => positiveCartInteger(row.deliverable_id)).filter(Boolean);
    if (new Set(optionalIds).size !== optionalIds.length || optionalIds.some(id => !optionalById.has(id))) {
      return { valid: false, reason: "One or more optional deliverables are no longer available." };
    }
    addonTotal = optionalIds.reduce((sum, id) => sum + Math.max(0, Number(optionalById.get(id).addon_price || 0)), 0);
  } else {
    const activeGroups = ["Host / Emcee", "Others"].includes(category)
      ? (current.option_groups || []).filter(group => normalize(group.status) === "active" && !["supported event types", "special program requests"].includes(normalize(group.group_name)))
      : [];
    if (category === "Host / Emcee" && ["hosting styles", "languages"].some(requiredName => !activeGroups.some(group => normalize(group.group_name) === requiredName && (group.options || []).some(option => normalize(option.status) === "active")))) {
      return { valid: false, reason: "The available Host / Emcee choices changed. Review this service before checkout." };
    }
    const savedGroups = new Map((selection.groups || []).map(group => [Number(group.group_id), group]));
    for (const group of activeGroups) {
      const optionById = new Map((group.options || []).filter(option => normalize(option.status) === "active").map(option => [Number(option.id), option]));
      const ids = (savedGroups.get(Number(group.id))?.selected_options || []).map(option => positiveCartInteger(option.option_id)).filter(Boolean);
      const minimum = Number(group.is_required || 0) === 1 ? Math.max(1, Number(group.min_selections || 1)) : 0;
      const maximum = group.max_selections == null ? null : Number(group.max_selections);
      if (new Set(ids).size !== ids.length || ids.some(id => !optionById.has(id)) || ids.length < minimum || (maximum != null && ids.length > maximum) || (group.selection_mode === "single" && ids.length > 1)) {
        return { valid: false, reason: `${group.group_name || "A service option"} needs review.` };
      }
      addonTotal += ids.reduce((sum, id) => {
        const option = optionById.get(id);
        return sum + (Number(option.is_optional_addon || 0) === 1 && Number(option.is_included || 0) !== 1 ? Math.max(0, Number(option.addon_price || 0)) : 0);
      }, 0);
      savedGroups.delete(Number(group.id));
    }
    if (savedGroups.size) return { valid: false, reason: "One or more selected service options are no longer available." };
  }

  const trustedLinePrice = Number(current.price || 0) + addonTotal;
  if (Math.abs(Number(item.price || 0) - trustedLinePrice) > 0.001) {
    return { valid: false, reason: "The service price or add-on pricing changed. Review it before checkout." };
  }
  return { valid: true, reason: "" };
}

function applyServiceConfigurationReview(item = {}) {
  const serviceId = getCheckoutServiceId(item);
  if (!serviceId) return item;
  const review = reviewStoredServiceConfiguration(item, checkoutCurrentServicesById.get(serviceId));
  const updated = { ...item, service_review_required: !review.valid, service_review_message: review.reason };
  if (review.valid) {
    delete updated.service_review_required;
    delete updated.service_review_message;
  }
  return updated;
}

function reconcileCheckoutServicesWithCurrentData() {
  const cart = DB.cart();
  const currentCart = cart.map(applyServiceConfigurationReview);
  DB.set("cart", currentCart);

  const addons = getSelectedCheckoutAddons();
  setSelectedCheckoutAddons(addons.map(applyServiceConfigurationReview));
}

async function refreshCheckoutCurrentServiceData({ force = false } = {}) {
  if (force) checkoutServiceDataRefreshPromise = null;
  if (checkoutServiceDataRefreshPromise) return checkoutServiceDataRefreshPromise;
  checkoutServiceDataRefreshPromise = (async () => {
    try {
      const packageIds = [...new Set(getActiveCheckoutCart()
        .filter(item => String(item.type || item.item_type || "").toLowerCase() === "package")
        .map(getCheckoutPackageId)
        .filter(Boolean))];
      const [serviceResponse, packageResponses] = await Promise.all([
        fetch("/api/services", { credentials: "same-origin" }),
        Promise.all(packageIds.map(id => fetch(`/api/packages/${encodeURIComponent(id)}`, { credentials: "same-origin" })))
      ]);
      const serviceData = await serviceResponse.json().catch(() => ({}));
      const packageData = await Promise.all(packageResponses.map(async response => ({
        response,
        data: await response.json().catch(() => ({}))
      })));
      if (!serviceResponse.ok || !Array.isArray(serviceData)) throw new Error(serviceData.message || "Unable to load current services.");
      const failedPackage = packageData.find(entry => !entry.response.ok || !entry.data || typeof entry.data !== "object");
      if (failedPackage) throw new Error(failedPackage.data?.message || "Unable to load the current Package.");
      const activeServices = serviceData
        .filter(service => normalize(service.status) === "active")
        .map(normalizeServiceCatalogItem);
      checkoutCurrentServicesById = new Map(activeServices.map(service => [Number(service.id), service]));
      checkoutCurrentPackagesById = new Map(packageData
        .map(entry => entry.data)
        .filter(pkg => normalize(pkg.status) === "active")
        .map(pkg => [Number(pkg.id || pkg.package_id), pkg]));
      customerServicesCache = activeServices;
      checkoutServiceDataLoaded = true;
      reconcileCheckoutServicesWithCurrentData();
      return true;
    } catch (error) {
      checkoutServiceDataLoaded = false;
      checkoutCurrentPackagesById = new Map();
      console.error("Checkout service refresh failed:", error);
      return false;
    }
  })();
  return checkoutServiceDataRefreshPromise;
}

function syncCheckoutEventTypeOptions({ notifyInvalid = false } = {}) {
  const select = document.getElementById("cco-event-type");
  if (!select) return;
  const previousValue = checkoutWizardState.eventType || select.value;
  checkoutEventTypeResolution = resolveCheckoutSupportedEventTypes();
  select.innerHTML = `<option value="">Select event type</option>${checkoutEventTypeResolution.options
    .map(label => `<option value="${escHtml(label)}">${escHtml(label)}</option>`)
    .join("")}`;
  const currentLabel =
    checkoutEventTypeResolution.options.find(
      label =>
        getCheckoutEventTypeCompatibilityKey(label) ===
        getCheckoutEventTypeCompatibilityKey(previousValue)
    );
  select.value = currentLabel || "";
  select.disabled = Boolean(checkoutEventTypeResolution.error);
  checkoutWizardState.eventType = select.value;

  const help = document.getElementById("cco-event-type-help");
  if (help) {
    help.textContent = checkoutEventTypeResolution.error
      || (checkoutEventTypeResolution.restricted
        ? "Only event types currently supported by every selected service are shown."
        : "Choose the event type for this booking.");
  }
  const notice = document.getElementById("cco-event-type-notice");
  if (notice) {
    notice.hidden = !checkoutEventTypeResolution.error;
    notice.querySelector("p").textContent = checkoutEventTypeResolution.error;
    const editButton = notice.querySelector(".js-checkout-edit-restricted-service");
    if (editButton) {
      editButton.hidden = !checkoutEventTypeResolution.editServiceId;
      editButton.dataset.serviceId = checkoutEventTypeResolution.editServiceId || "";
    }
  }
  if (checkoutEventTypeResolution.error) {
    if (notifyInvalid && checkoutWizardState.lastEventTypeError !== checkoutEventTypeResolution.error) {
      if (checkoutWizardState.currentStep > 2) goToCheckoutWizardStep(2);
      showCustomAlert(checkoutEventTypeResolution.error, "Check Event Type");
    }
    checkoutWizardState.lastEventTypeError = checkoutEventTypeResolution.error;
    return;
  }
  checkoutWizardState.lastEventTypeError = "";
  if (previousValue && !currentLabel && !checkoutEventTypeResolution.error) {
    const message = getCheckoutEventCompatibilityMessage(previousValue);
    if (help) help.textContent = message;
    if (notifyInvalid) {
      if (checkoutWizardState.currentStep > 2) goToCheckoutWizardStep(2);
      showCustomAlert(message, "Check Event Type");
    }
  }
}

function validateCheckoutSupportedEventTypeSelection(value = "") {
  const resolution = resolveCheckoutSupportedEventTypes();
  checkoutEventTypeResolution = resolution;
  if (resolution.error) return { ok: false, message: resolution.error };
  const selectedKey =
  getCheckoutEventTypeCompatibilityKey(value);
  if (!selectedKey) return { ok: false, message: "Select an event type." };
  if (resolution.restricted && !resolution.options.some(
  option =>
    getCheckoutEventTypeCompatibilityKey(option) ===
    selectedKey
)) {
    return {
      ok: false,
      message: getCheckoutEventCompatibilityMessage(value)
    };
  }
  return { ok: true, message: "" };
}

function checkoutRequiresCateringGuestCount() {
  if (activeAiCheckoutDraftHasCatering()) return true;
  const packageSelection = getActiveDirectPackageBooking()
    || getActiveCheckoutCart().find(item => item.type === "package");
  if (packageSelection) {
    const services = packageSelection.includedServices || packageSelection.rawServices || [];
    return services.some(service => normalizeServiceCategoryName(service.category || "") === "Catering");
  }
  return getSelectedCateringServicesForValidation(
    getActiveCheckoutCart(),
    getSelectedCheckoutAddons()
  ).length > 0;
}

function getTrustedCheckoutCateringPax() {
  if (activeAiCheckoutDraftHasCatering()) return getTrustedAiCheckoutCateringPax();
  const packageSelection = getActiveDirectPackageBooking()
    || getActiveCheckoutCart().find(item => item.type === "package");
  if (packageSelection && checkoutRequiresCateringGuestCount()) {
    const pax = Number(packageSelection.max_pax || packageSelection.min_pax || 0);
    if (Number.isInteger(pax) && pax > 0) return pax;
  }
  const values = getSelectedCateringServicesForValidation(
    getActiveCheckoutCart(),
    getSelectedCheckoutAddons()
  ).map(service => Number(
    service.host_selection?.catering_pax ??
    service.configuration?.catering_pax ??
    service.catering_pax
  )).filter(value => Number.isInteger(value) && value > 0);
  return values.length ? Math.max(...values) : null;
}

function syncCheckoutCateringGuestField() {
  const group = document.getElementById("cco-catering-guests-group");
  if (!group) return;
  const hasCatering = checkoutRequiresCateringGuestCount();
  const trustedPax = getTrustedCheckoutCateringPax();
  group.hidden = !hasCatering;
  group.replaceChildren();
  if (!hasCatering) return;
  const label = document.createElement("span");
  label.className = "form-label";
  label.textContent = "Catering";
  const value = document.createElement("strong");
  value.textContent = trustedPax ? `${trustedPax} guests` : "Pax unavailable";
  const help = document.createElement("small");
  help.textContent = activeAiCheckoutDraftHasCatering()
    ? "Set from your Custom Package Builder configuration."
    : "Set from the selected Catering configuration.";
  group.append(label, value, help);
}

function validateCheckoutCateringGuests() {
  if (!checkoutRequiresCateringGuestCount()) {
    const guestCount = Number(getActiveAiCheckoutDraftReview()?.guest_count || 0);
    return { ok: true, value: Number.isInteger(guestCount) && guestCount > 0 ? guestCount : null };
  }
  const value = getTrustedCheckoutCateringPax();
  syncCheckoutCateringGuestField();
  if (!value) return { ok: false, value: null, message: "Catering pax is missing from the selected configuration. Review the Catering selection before checkout." };
  const cateringValidation = validateCateringGuestCount(
    value,
    getSelectedCateringServicesForValidation(getActiveCheckoutCart(), getSelectedCheckoutAddons())
  );
  return cateringValidation.ok
    ? { ok: true, value }
    : { ok: false, value: null, message: cateringValidation.message };
}

function getCheckoutWizardFinalStep() {
  return checkoutWizardState.mode === "sale" ? 3 : 4;
}

function validateCheckoutReviewStep() {
  const cart = getActiveCheckoutCart();
  if (!cart.length) {
    showToast("error", "Your checkout selection is empty.");
    return false;
  }
  const serviceNeedingReview = [...cart, ...getSelectedCheckoutAddons()].find(item => item.service_review_required);
  if (serviceNeedingReview) {
    showCustomAlert(serviceNeedingReview.service_review_message || "A configured service needs review before checkout.", "Service Needs Review");
    return false;
  }
  for (const [fieldId, message] of [["cco-name", "Complete your full name in Profile."], ["cco-email", "Complete your email address in Profile."], ["cco-phone", "Enter your main phone number."]]) {
    if (!document.getElementById(fieldId)?.value.trim()) return showCheckoutValidationError(message, fieldId);
  }
  const mainPhone = document.getElementById("cco-phone")?.value || "";
  const mainPhoneError = getCustomerProfilePhoneValidationMessage(mainPhone);
  if (mainPhoneError) return showCheckoutValidationError(mainPhoneError, "cco-phone");
  const alternatePhone = document.getElementById("cco-alternate-contact-phone")?.value || "";
  if (alternatePhone.trim()) {
    const alternatePhoneError = getCustomerProfilePhoneValidationMessage(alternatePhone);
    if (alternatePhoneError) return showCheckoutValidationError(alternatePhoneError, "cco-alternate-contact-phone");
  }
  if (getActiveDirectPackageBooking()) {
    const packageValidation = validateCheckoutPackageConfiguration();
    if (!packageValidation.ok) return false;
  }
  return true;
}

function validateCheckoutDetailsStep() {
  const composition = getCheckoutComposition(getActiveCheckoutCart());
  if (composition.hasBookingItems) {
    const startDate = dateOnly(document.getElementById("cco-date")?.value);
    const endDate = dateOnly(document.getElementById("cco-end-date")?.value) || startDate;
    if (!startDate) return showCheckoutValidationError("Select the event start date.", "cco-date");
    if (isPastBookingDate(startDate)) return showCheckoutValidationError("Choose today or a future date.", "cco-date");
    if (!document.getElementById("cco-end-date")?.value) return showCheckoutValidationError("Select the event end date.", "cco-end-date");
    if (endDate < startDate) return showCheckoutValidationError("End date cannot be earlier than start date.", "cco-end-date");
    const startTime = document.getElementById("cco-start-time")?.value || "";
    if (!startTime) return showCheckoutValidationError("Select the event start time.", "cco-start-time");
    const timeCheck = validateEventStartTime(startDate, startTime);
    if (!timeCheck.ok) return showCheckoutValidationError(timeCheck.message, "cco-start-time");
    const endTime = document.getElementById("cco-end-time")?.value || "";
    const scheduleCheck = CustomerUiUtils.validateEventDateTimeRange({
      startDate,
      startTime,
      endDate,
      endTime
    });
    if (!scheduleCheck.ok) return showCheckoutValidationError(scheduleCheck.message, "cco-end-time");
    if (composition.hasRentals && !getSelectedRentalReturnMethod()) {
      return showCheckoutValidationError("Choose Return to Store or Staff Pickup.", "rental-return-options");
    }
    const eventTypeValidation = validateCheckoutSupportedEventTypeSelection(document.getElementById("cco-event-type")?.value);
    if (!eventTypeValidation.ok) {
      showCheckoutValidationError(eventTypeValidation.message, "cco-event-type");
      showCustomAlert(eventTypeValidation.message, "Check Event Type");
      return false;
    }
    const venueValidation = validateCheckoutStructuredVenue();
    if (!venueValidation.ok) return showCheckoutValidationError(venueValidation.message, venueValidation.fieldId);
    const cateringGuestsValidation = validateCheckoutCateringGuests();
    if (!cateringGuestsValidation.ok) {
      showCheckoutValidationError(cateringGuestsValidation.message, "cco-catering-guests-group");
      showCustomAlert(cateringGuestsValidation.message, "Check Catering Pax");
      return false;
    }
    if (composition.hasRentals && document.getElementById("cco-avail-msg")?.dataset.available !== "1") return showCheckoutValidationError("Choose an available rental date range.", "cco-date");
  }
  if (composition.hasSaleItems) {
    const linkedValidation = validateLinkedCombinedShopFulfillment();
    if (!linkedValidation.ok) return showCheckoutValidationError(linkedValidation.message, "cco-date");
    const fulfillment = getCheckoutShopFulfillmentValues();
    if (!fulfillment.date) return showCheckoutValidationError(`Select a ${fulfillment.method} date.`, "sale-pickup-date");
    if (!fulfillment.time) return showCheckoutValidationError(`Select a ${fulfillment.method} time.`, getCheckoutShopFulfillmentTimeFieldId());
    if (fulfillment.method === "pickup" && isStandaloneShopItemsCheckoutContext()) {
      const pickupValidation = validateSalePickupScheduleClient(fulfillment.date, fulfillment.time);
      if (!pickupValidation.ok) {
        return showCheckoutValidationError(pickupValidation.message, getCheckoutShopFulfillmentTimeFieldId());
      }
    }
    if (!fulfillment.contactPhone) return showCheckoutValidationError("Enter a contact phone number.", "sale-contact-phone");
    const contactPhoneError = getCustomerProfilePhoneValidationMessage(fulfillment.contactPhone);
    if (contactPhoneError) return showCheckoutValidationError(contactPhoneError, "sale-contact-phone");
    if (fulfillment.method === "delivery" && !fulfillment.address) return showCheckoutValidationError("Enter the delivery address.", "sale-address");
  }
  return true;
}

function validateCheckoutPaymentStep() {
  if (!["50_percent", "full"].includes(getSelectedBookingPaymentPlan())) return false;
  return true;
}

function validateCheckoutWizardStep(step = checkoutWizardState.currentStep) {
  clearCheckoutValidationErrors();
  if (step === 1) return validateCheckoutReviewStep();
  if (step === 2) return validateCheckoutDetailsStep();
  if (step === 3 && checkoutWizardState.mode !== "sale") return validateCheckoutPaymentStep();
  if (step === 3 && checkoutWizardState.mode === "sale") {
  }
  return true;
}


function resolveCheckoutServerReviewTarget(data = {}) {
  const code = String(data.code || "");
  const text = `${data.field || ""} ${data.message || ""}`.toLowerCase();
  const finalStep = getCheckoutWizardFinalStep();
  if (code === "CHECKOUT_ATTEMPT_MISMATCH") return { step: 1, fieldId: "", kind: "selection" };
  if (/four.hour|4.hour|closed|closure|schedule|time|date|availab|pickup|7:00\s*pm/.test(text)) {
    const isShopPickup = /pickup|shop/i.test(text);
    const fieldId = isShopPickup
      ? (/time|7:00\s*pm/.test(text) && !/date/.test(text) ? getCheckoutShopFulfillmentTimeFieldId() : "sale-pickup-date")
      : (/time/.test(text) && !/date/.test(text) ? "cco-start-time" : "cco-date");
    return { step: 2, fieldId, kind: "schedule" };
  }
  if (/venue|barangay|street|city|province|location/.test(text)) return { step: 2, fieldId: "cco-venue-street", kind: "venue" };
  if (/event type/.test(text)) return { step: 2, fieldId: "cco-event-type", kind: "event_type" };
  if (code === "CHECKOUT_TOTAL_CHANGED" || /price|pricing|total|amount/.test(text)) return { step: finalStep, fieldId: "", kind: "pricing" };
  return { step: 1, fieldId: "", kind: "selection" };
}

function routeCheckoutToServerReview(data = {}, fallbackMessage = "") {
  const target = resolveCheckoutServerReviewTarget(data);
  checkoutWizardState.attemptNeedsReset = true;
  checkoutWizardState.highestCompletedStep = Math.max(checkoutWizardState.highestCompletedStep, checkoutWizardState.currentStep, target.step - 1);
  goToCheckoutWizardStep(target.step);
  const message = data.message || fallbackMessage || "Please review your checkout.";
  if (target.fieldId) {

    window.setTimeout?.(() => showCheckoutValidationError(message, target.fieldId), 0);
  }
  return target;
}

function goToCheckoutWizardStep(step) {
  const nextStep = Math.max(1, Math.min(getCheckoutWizardFinalStep(), Number(step) || 1));
  if (nextStep > checkoutWizardState.highestCompletedStep + 1) return;
  checkoutWizardState.currentStep = nextStep;
  updateCheckoutProgressState();
  renderCheckoutFinalReview();
  document.querySelector(".party-checkout-header")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

let checkoutProfilePhoneSavePromise = null;

async function saveCheckoutMainPhoneIfChanged() {
  if (checkoutProfilePhoneSavePromise) return checkoutProfilePhoneSavePromise;
  const customer = await getCheckoutAuthenticatedCustomer();
  if (!customer?.id) return false;
  const input = document.getElementById("cco-phone");
  const phone = String(input?.value || "").trim();
  const currentPhone = String(customer.phone || "").trim();
  if (phone === currentPhone) return true;

  const button = document.querySelector('[data-checkout-section="1"] .js-checkout-continue');
  if (button) button.disabled = true;
  checkoutProfilePhoneSavePromise = (async () => {
    try {
      const response = await fetch("/api/profile/me/phone", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (handleCustomerUnauthorizedResponse(response)) return false;
        showCheckoutValidationError(data.message || "Unable to update your phone number right now.", "cco-phone");
        return false;
      }
      setAuthenticatedCustomer(data.user);
      if (input) input.value = data.user?.phone || phone;
      updateCustomerHeaderUI();
      return true;
    } catch (error) {
      console.error("Checkout phone update failed:", error);
      showCheckoutValidationError("Unable to update your phone number right now.", "cco-phone");
      return false;
    } finally {
      checkoutProfilePhoneSavePromise = null;
      if (button && document.contains(button)) button.disabled = false;
    }
  })();
  return checkoutProfilePhoneSavePromise;
}

async function continueCheckoutWizard() {
  const currentStep = checkoutWizardState.currentStep;
  if (!validateCheckoutWizardStep(currentStep)) return;
  if (currentStep === 1) {
    if (!await saveCheckoutMainPhoneIfChanged()) return;
    refreshCheckoutAttemptForCurrentSelection();
  }
  checkoutWizardState.highestCompletedStep = Math.max(checkoutWizardState.highestCompletedStep, currentStep);
  goToCheckoutWizardStep(currentStep + 1);
}

function renderCheckoutFinalReview() {
  const target = document.getElementById("cco-final-review");
  if (!target) return;
  const composition = getCheckoutComposition(getActiveCheckoutCart());
  const bookingSubtotal = getBookingCartSubtotal(composition.bookingItems);
  const shopSubtotal = getBookingCartSubtotal(composition.saleItems);
  const additionalCharges = composition.hasBookingItems ? getCheckoutAddonsTotal(getSelectedCheckoutAddons()) + Number(getActiveDirectPackageBooking() ? collectCheckoutPackageConfiguration().additionalTotal || 0 : 0) : 0;
  const payment = getCheckoutPaymentBreakdown({ bookingSubtotal, salesSubtotal: shopSubtotal, additionalCharges, paymentPlan: composition.hasBookingItems ? getSelectedBookingPaymentPlan() : "full" });
  const reviewItemList = items => items.map(item => {
    const qty = Math.max(1, Number(item.qty || 1));
    const summary = renderStructuredCartSummary(item);
    const unit = String(item.billing_unit_label || "").trim();
    return `<li><span><b>${escHtml(item.name || item.item_name || "Selected item")}</b>${item.category ? `<small>${escHtml(normalizeServiceCategoryName(item.category))}</small>` : ""}${unit ? `<small>${qty} ${escHtml(unit)}</small>` : ""}${summary}</span><strong>${formatPesoHtml(Number(item.price || 0) * qty)}</strong></li>`;
  }).join("");
  const reviewSection = (title, items) => items.length ? `<div class="checkout-final-item-group"><h5>${escHtml(title)}</h5><ul>${reviewItemList(items)}</ul></div>` : "";
  const eventDate = document.getElementById("cco-date")?.value || "Not provided";
  const eventEndDate = document.getElementById("cco-end-date")?.value || eventDate;
  const eventStartTime = document.getElementById("cco-start-time")?.value || "";
  const eventEndTime = document.getElementById("cco-end-time")?.value || "";
  const eventType = document.getElementById("cco-event-type")?.value || "Not provided";
  const generalGuestCount = window.aiCheckoutDraft?.review?.guest_count;
  const fulfillment = getCheckoutShopFulfillmentValues();
  const fulfillmentMethod = fulfillment.method;
  const primaryKeys = getActiveCheckoutAddonExclusionKeys();
  const selectedAddons = composition.hasBookingItems
    ? getSelectedCheckoutAddons().filter(item => !primaryKeys.has(getCheckoutAddonKey(item)))
    : [];
  const packages = composition.bookingItems.filter(item => item.type === "package");
  const configurationLabels = [...document.querySelectorAll("#checkout-package-config input:checked, #checkout-package-config select")].map(field => {
    const label = field.closest("label, fieldset")?.querySelector(".form-label, legend, span")?.textContent?.trim() || "Selected option";
    const value = field.type === "checkbox" || field.type === "radio" ? field.closest("label")?.textContent?.trim() : field.selectedOptions?.[0]?.textContent?.trim();
    return `${label}: ${value || field.value}`;
  }).filter(Boolean);
  target.innerHTML = `
    <section><h4>Customer</h4><p>${escHtml(document.getElementById("cco-name")?.value || "Incomplete profile")}<br>${escHtml(document.getElementById("cco-email")?.value || "")}<br>${escHtml(document.getElementById("cco-phone")?.value || "")}</p></section>
    ${composition.hasBookingItems ? `<section><h4>Booking</h4>${reviewSection("Packages", packages)}${reviewSection("Services", composition.serviceItems)}${reviewSection("Rentals", composition.rentalItems)}${reviewSection("Event Add-ons", [...composition.eventAddonItems, ...selectedAddons])}<p><strong>Event type:</strong> ${escHtml(eventType)}<br><strong>Schedule:</strong> ${escHtml(eventDate)} ${escHtml(formatCheckoutFulfillmentTime(eventStartTime))} to ${escHtml(eventEndDate)} ${escHtml(formatCheckoutFulfillmentTime(eventEndTime))}${composition.hasRentals ? `<br><strong>Rental return:</strong> ${getSelectedRentalReturnMethod() === "staff_pickup" ? "Staff Pickup next day, 8:30 AM–9:00 AM at Event Venue" : getSelectedRentalReturnMethod() === "customer_return" ? "Return to Store by next day at 9:00 AM" : "Not selected"}` : ""}${generalGuestCount ? `<br><strong>General Guest Count:</strong> ${escHtml(generalGuestCount)}` : ""}${checkoutRequiresCateringGuestCount() ? `<br><strong>Catering Pax:</strong> ${escHtml(getTrustedCheckoutCateringPax() || "Not provided")}` : ""}<br><strong>Venue:</strong> ${escHtml(getCheckoutVenueDisplay() || "Not provided")}${document.getElementById("cco-alternate-contact-phone")?.value.trim() ? `<br><strong>Alternate Contact Number:</strong> ${escHtml(document.getElementById("cco-alternate-contact-phone").value.trim())}` : ""}</p>${configurationLabels.length ? `<p><strong>Selected configuration:</strong><br>${configurationLabels.map(escHtml).join("<br>")}</p>` : ""}</section>` : ""}
    ${composition.hasSaleItems ? `<section><h4>Shop Items</h4>${reviewSection("Shop Items", composition.saleItems)}<p><strong>Fulfillment:</strong> ${escHtml(fulfillmentMethod === "delivery" ? "Delivery" : "Pickup")} on ${escHtml(formatCheckoutFulfillmentDate(fulfillment.date))} at ${escHtml(formatCheckoutFulfillmentTime(fulfillment.time))}<br><strong>Contact:</strong> ${escHtml(fulfillment.contactPhone || "Not provided")}${fulfillmentMethod === "delivery" ? `<br><strong>Address:</strong> ${escHtml(fulfillment.address || "Not provided")}` : ""}</p></section>` : ""}
    <section class="checkout-final-payment"><h4>Payment</h4>${composition.hasBookingItems ? `<p><span>Plan</span><strong>${getSelectedBookingPaymentPlan() === "full" ? "Pay in Full" : "50% Downpayment"}</strong></p><p><span>Booking Subtotal</span><strong>${formatPesoHtml(bookingSubtotal + additionalCharges)}</strong></p>` : ""}${composition.hasSaleItems ? `<p><span>Shop Subtotal</span><strong>${formatPesoHtml(shopSubtotal)}</strong></p>` : ""}<p class="is-highlight"><span>Amount Due Now</span><strong>${formatPesoHtml(payment.requiredPaymentNow)}</strong></p>${composition.hasBookingItems ? `<p><span>${composition.mode === "combined" ? "Remaining Balance" : "Remaining Booking Balance"}</span><strong>${formatPesoHtml(payment.remainingBookingBalance)}</strong></p>` : ""}</section>`;
  document.getElementById("cco-total").textContent = formatPesoText(payment.requiredPaymentNow);
  const shopTotal = document.getElementById("cco-plan-shop-total");
  if (shopTotal) shopTotal.textContent = formatPesoText(shopSubtotal);
}

function renderCheckoutShopFulfillment({ combined = false } = {}) {
  const state = getCheckoutShopFulfillmentState();
  const linked = combined && state.linkedToEvent;
  const method = linked ? "delivery" : state.method;
  const standardTime = !state.customTime && /^([01]\d|2[0-3]):(?:00|30)$/.test(state.time) ? state.time : "";
  const customTimeSelected = state.customTime || Boolean(state.time && !standardTime);
  return `<div class="checkout-fulfillment-block" data-shop-fulfillment-mode="${combined ? "combined" : "sale"}">
    <div class="party-card-heading checkout-fulfillment-heading"><span class="party-heading-icon material-symbols-rounded">local_shipping</span><div><h3>Shop Fulfillment</h3><p>${combined ? "Shop items can arrive with your event or use separate fulfillment details." : "Choose pickup or delivery and provide the required contact details."}</p></div></div>
    <input type="hidden" id="sale-fulfillment" value="${escHtml(method)}">
    ${combined ? `<label class="sale-event-link-toggle"><input type="checkbox" id="sale-link-event-fulfillment" ${linked ? "checked" : ""}><span class="sale-event-link-check material-symbols-rounded">check</span><span><strong>Use the same fulfillment details as the event</strong><small>Delivery will follow the event date, start time, and venue.</small></span></label>
    <section class="sale-linked-fulfillment-summary" id="sale-linked-fulfillment-summary" aria-live="polite" ${linked ? "" : "hidden"}><div class="sale-linked-status"><span class="material-symbols-rounded">check_circle</span><span><strong>Delivered with your event</strong><small>Using event fulfillment details</small></span></div><div class="sale-linked-details"><strong>Delivery</strong><span id="sale-linked-fulfillment-date">${escHtml(formatCheckoutFulfillmentDate(state.date))} · ${escHtml(formatCheckoutFulfillmentTime(state.time))}</span><span id="sale-linked-fulfillment-address">${escHtml(state.address || "Add the event venue or address")}</span></div><button type="button" class="btn btn-outline btn-sm js-change-shop-fulfillment">Use separate shop fulfillment</button></section>` : ""}
    <div class="sale-independent-fulfillment" id="sale-independent-fulfillment" ${linked ? "hidden" : ""}>
      <fieldset class="form-group party-form-full sale-fulfillment-method"><legend class="form-label is-required">Fulfillment Method</legend><div class="sale-fulfillment-options" role="radiogroup" aria-label="Shop fulfillment method">
        <label class="sale-fulfillment-option"><input type="radio" name="sale-fulfillment-method" value="pickup" ${method === "pickup" ? "checked" : ""}><span class="sale-fulfillment-choice"><span class="material-symbols-rounded">storefront</span><span><strong>Store Pickup</strong><small>Collect your order from the shop.</small></span></span></label>
        <label class="sale-fulfillment-option"><input type="radio" name="sale-fulfillment-method" value="delivery" ${method === "delivery" ? "checked" : ""}><span class="sale-fulfillment-choice"><span class="material-symbols-rounded">local_shipping</span><span><strong>Delivery</strong><small>Send the order to your selected address.</small></span></span></label>
      </div></fieldset>
      <div class="party-form-grid sale-fulfillment-grid">
        <div class="form-group checkout-date-group"><label class="form-label is-required" for="sale-pickup-date-trigger">${method === "delivery" ? "Delivery" : "Pickup"} Date</label>${renderCheckoutDateControl("sale-pickup-date", state.date, { required: true })}${combined ? '<button type="button" class="sale-use-event-date js-use-event-date">Use Event Date</button>' : ""}</div>
        <div class="form-group"><label class="form-label is-required" for="sale-pickup-time-trigger">${method === "delivery" ? "Delivery" : "Pickup"} Time</label>${renderCustomerTimeControl({ inputId: "sale-pickup-time", slotId: "sale-pickup-time-slot", customId: "sale-pickup-time-custom", value: customTimeSelected ? state.time : standardTime })}<small class="sale-address-hint" id="sale-time-hint">Select the preferred ${method === "delivery" ? "delivery" : "pickup"} time.</small></div>
        <div class="form-group"><label class="form-label is-required" for="sale-contact-phone">Contact Phone</label><input type="tel" class="form-input party-input" id="sale-contact-phone" autocomplete="tel" value="${escHtml(state.contactPhone)}"></div>
        <div class="form-group sale-address-group" id="sale-address-group"><label class="form-label ${method === "delivery" ? "is-required" : ""}" for="sale-address">Delivery Address</label><input type="text" class="form-input party-input" id="sale-address" value="${escHtml(state.address)}" placeholder="${method === "delivery" ? "Enter delivery address" : "Not required for pickup"}" ${method === "delivery" ? "" : "disabled"}><small class="sale-address-hint" id="sale-address-hint">${method === "delivery" ? "Enter the address where the purchased item will be delivered." : "Delivery address is disabled because Pickup is selected."}</small></div>
      </div>
    </div>
    <div class="form-group party-notes-field sale-fulfillment-notes"><label class="form-label" for="sale-notes">${combined ? "Shop Item Instructions (Optional)" : "Order Notes"}</label><textarea class="form-input party-input" id="sale-notes" rows="3" placeholder="${combined ? "Delivery/setup instructions for the shop items." : "Additional instructions for pickup or delivery."}">${escHtml(state.notes)}</textarea></div>
  </div>`;
}

function custCheckout() {
  checkoutCurrentServicesById = new Map();
  checkoutCurrentPackagesById = new Map();
  checkoutServiceDataRefreshPromise = null;
  checkoutServiceDataLoaded = false;
  const cart = getActiveCheckoutCart();
  const composition = getCheckoutComposition(cart);
  const mode = getActiveDirectPackageBooking() ? "booking" : (cart.length ? composition.mode : getCheckoutMode());
  setCheckoutMode(mode);
  checkoutWizardState.mode = mode;
  if (!checkoutWizardState.shopFulfillment) checkoutWizardState.shopFulfillment = createCheckoutShopFulfillmentState(mode);
  const isSale = mode === "sale";
  const isCombined = mode === "combined";
  const hasRental = composition.hasRentals;
  const rentalOnly = isRentalOnlyCart(cart);
  const durationHours = getCheckoutDurationPreviewHours(cart);
  const hasIncludedDuration = durationHours > 0;
  const finalStep = isSale ? 3 : 4;
  const directPackage = getActiveDirectPackageBooking();
  const packageItem = cart.find(item => item.type === "package" || Number(item.package_id || 0));
  const minPax = Number(packageItem?.min_pax || directPackage?.min_pax || 0);
  const maxPax = Number(packageItem?.max_pax || directPackage?.max_pax || 0);
  const packageCapacity = minPax || maxPax
    ? `Good for ${minPax && maxPax ? `${minPax}\u2013${maxPax}` : minPax || maxPax} guests`
    : "Confirmed with your selected package";
  const backLabel = isCombined ? "Back to Cart" : isSale ? "Back to Shop Items" : hasRental ? "Back to Rentals" : "Back to Packages";
  const nextLabel = isSale ? "Continue to Fulfillment" : "Continue to Event Details";
  const paymentCard = !isSale ? `
    <section class="checkout-wizard-panel" data-checkout-section="3" tabindex="-1" hidden>
      <div class="party-card-heading"><span class="party-heading-icon material-symbols-rounded">payments</span><div><h3>Payment</h3><p>${isCombined ? "Choose a 50% downpayment or pay the full combined total." : "Choose a 50% downpayment or pay the booking in full."}</p></div></div>
      ${renderBookingPaymentPlanOptions("cco-payment-option", { combined: isCombined })}
      <div class="checkout-plan-breakdown" aria-live="polite">
        <div><span>Booking Subtotal</span><strong id="cco-plan-booking-subtotal">&#8369;0</strong></div>
        <div><span id="cco-plan-payment-label">50% Downpayment</span><strong id="cco-plan-payment-now">&#8369;0</strong></div>
        ${isCombined ? '<div><span>Shop Items Total</span><strong id="cco-plan-shop-total">&#8369;0</strong></div>' : ""}
        <div class="is-highlight"><span>Amount Due Now</span><strong id="cco-plan-amount-due">&#8369;0</strong></div>
        <div><span>${isCombined ? "Remaining Balance" : "Remaining Booking Balance"}</span><strong id="cco-plan-remaining-balance">&#8369;0</strong></div>
      </div>
      ${renderCheckoutTermsAgreement({ combined: isCombined })}
      <div class="checkout-payment-security"><span class="material-symbols-rounded">verified_user</span><span>Payment secured</span></div>
      <div class="checkout-step-actions"><button type="button" class="btn btn-outline js-checkout-back">Back</button><button type="button" class="btn btn-primary js-checkout-continue">Continue to Review &amp; Pay</button></div>
    </section>` : "";
  return `
    <div class="party-checkout-page">
      <div class="party-checkout-header">
        <div class="party-checkout-header-top">
          <button type="button" class="party-back-btn js-customer-back-products"><span class="material-symbols-rounded">arrow_back</span>${backLabel}</button>
          <span class="checkout-mode-pill">${isCombined ? "Checkout Payment" : isSale ? "Order Payment" : rentalOnly ? "Rental Payment" : "Booking Payment"}</span>
        </div>
        <div class="party-checkout-title-wrap">
          <h1>${isCombined ? "Combined Checkout" : isSale ? "Shop Checkout" : "Booking Checkout"}</h1>
          <p>Complete each step to review your details before secure payment.</p>
        </div>
        ${renderCheckoutProgress(mode)}
      </div>
      <div class="checkout-wizard-shell">
        <section class="checkout-wizard-panel" data-checkout-section="1" tabindex="-1">
          <div class="party-card-heading"><span class="party-heading-icon material-symbols-rounded">shopping_bag</span><div><h3>${isSale ? "Review Cart" : "Review"}</h3><p>Confirm your selections and account information before continuing.</p></div></div>
          <div id="cco-items" class="party-summary-items"></div>
          ${renderAiCheckoutDraftEditCard()}
          ${composition.hasBookingItems && !rentalOnly ? renderCheckoutPackageConfiguration(cart) : ""}
          ${directPackage ? `<div class="checkout-capacity-card"><span class="material-symbols-rounded">groups</span><div><strong>Package Capacity: ${packageCapacity}</strong></div></div>` : ""}
          <div class="checkout-account-block">
            <div class="party-card-heading"><span class="party-heading-icon material-symbols-rounded">person</span><div><h3>Account Information</h3><p>These details come from your authenticated customer profile.</p></div></div>
            <div class="party-form-grid"><div class="form-group"><label class="form-label is-required" for="cco-name">Full Name</label><input type="text" class="form-input party-input" id="cco-name" readonly></div><div class="form-group"><label class="form-label is-required" for="cco-email">Email</label><input type="email" class="form-input party-input" id="cco-email" readonly></div><div class="form-group"><label class="form-label is-required" for="cco-phone">Phone</label><input type="tel" class="form-input party-input" id="cco-phone" inputmode="tel" autocomplete="tel" maxlength="24" required data-csp-input="sanitizeCustomerPhone" data-csp-arg-0="" data-csp-arg-0-kind="element"></div>${composition.hasBookingItems ? `<div class="form-group"><label class="form-label" for="cco-alternate-contact-phone">Alternate Contact Number (Optional)</label><input type="tel" class="form-input party-input" id="cco-alternate-contact-phone" inputmode="tel" autocomplete="tel" maxlength="24" data-csp-input="sanitizeCustomerPhone" data-csp-arg-0="" data-csp-arg-0-kind="element"><small class="field-help">Another number PartyShop may call regarding this booking.</small></div>` : ""}</div>
            <div id="cco-profile-notice" class="checkout-inline-notice" hidden><span class="material-symbols-rounded">info</span><p>Complete your name and email in your profile before continuing.</p><button type="button" class="btn btn-outline btn-sm js-checkout-edit-profile">Edit Profile</button></div>
          </div>
          <div class="checkout-step-actions"><button type="button" class="btn btn-outline js-customer-back-products">${backLabel}</button><button type="button" class="btn btn-primary js-checkout-continue">${nextLabel}</button></div>
        </section>

        <section class="checkout-wizard-panel" data-checkout-section="2" tabindex="-1" hidden>
          ${composition.hasBookingItems ? `<div class="party-card-heading"><span class="party-heading-icon material-symbols-rounded">event</span><div><h3>${isCombined ? "Event & Fulfillment" : "Event Details"}</h3><p>Provide the schedule and event information needed for this booking.</p></div></div><div class="party-form-grid event-details-grid">
                    <div class="form-group checkout-date-group">
                      <label class="form-label is-required" for="cco-date-trigger">Start Date</label>
                      ${renderCheckoutDateControl(
                        "cco-date",
                        "",
                        {
                          required: true
                        }
                      )}
                      <div id="cco-avail-msg" class="checkout-availability-message"></div>
                    </div>

                    <div class="form-group checkout-date-group">
                      <label class="form-label checkout-end-date-label is-required" for="cco-end-date-trigger">
                        End Date
                      </label>
                      ${renderCheckoutDateControl(
                      "cco-end-date",
                      "",
                      {
                        required: true
                      }
                    )}
                      <small class="checkout-date-help">
                        ${hasRental ? "Use the same date for a one-day event. Change it for a multi-day rental." : hasIncludedDuration ? checkoutIncludedDurationHelp(cart) : "Choose your expected event end date."}
                      </small>
                    </div>

                  <div class="form-group">
                    <label class="form-label is-required" for="cco-start-time-trigger">Event Start Time</label><small class="checkout-date-help">Bookings require at least 4 hours of advance notice (Philippine time).</small>
                    ${renderCheckoutEventTimeControl(getCheckoutShopFulfillmentState().eventTime || "")}
                    <small class="checkout-date-help">
                      Select the expected start time of the event.
                    </small>
                  </div>

                    <div class="form-group">
                      <label class="form-label is-required" for="cco-end-time-trigger">Event End Time</label>
                      ${renderCheckoutEventEndTimeControl("")}
                      <small class="checkout-date-help" id="cco-event-end-help">
                        Choose your expected event end time. Additional time beyond a service's included duration may incur overtime charges.
                      </small>
                    </div>

                    ${!rentalOnly ? `<div id="cco-schedule-preview" class="checkout-availability-preview party-form-full" data-status="idle" role="status" aria-live="polite">
                      <strong>Service Availability</strong>
                      <span>Choose your event start and end time to check availability.</span>
                    </div>` : ""}

                    <div class="form-group">
                      <label class="form-label is-required" for="cco-event-type">Event Type</label>
                      <select class="form-input party-input" id="cco-event-type">
                        <option value="">Select event type</option>
                      </select>
                      <small id="cco-event-type-help">Loading supported event types...</small>
                      <div class="checkout-inline-notice" id="cco-event-type-notice" hidden>
                        <span class="material-symbols-rounded">info</span>
                        <p></p>
                        <button type="button" class="btn btn-outline btn-sm js-checkout-edit-restricted-service">Edit Service</button>
                      </div>
                    </div>

                    <div id="checkout-rental-return-control" class="party-form-full">
                    ${hasRental ? `<fieldset class="form-group party-form-full rental-return-method" id="rental-return-options"><legend class="form-label is-required">Rental Return Option</legend><div class="rental-return-options" role="radiogroup" aria-label="Rental return option">
                      <label class="rental-return-option"><input type="radio" name="rental-return-method" value="customer_return"><span class="rental-return-choice"><span class="material-symbols-rounded" aria-hidden="true">storefront</span><span><strong>Return to Store</strong><small>Return by next day at 9:00 AM</small></span></span></label>
                      <label class="rental-return-option"><input type="radio" name="rental-return-method" value="staff_pickup"><span class="rental-return-choice"><span class="material-symbols-rounded" aria-hidden="true">local_shipping</span><span><strong>Staff Pickup</strong><small>Pickup next day from 8:30 AM–9:00 AM<br>Pickup location: Event Venue</small></span></span></label>
                    </div></fieldset>` : ""}
                    </div>

                    <section class="checkout-venue-card party-form-full" aria-labelledby="cco-venue-heading">
                      <div class="checkout-venue-card__heading"><span class="material-symbols-rounded" aria-hidden="true">location_on</span><div><h4 id="cco-venue-heading">Event Venue</h4><p>Choose the official location, then add the exact street details.</p></div></div>
                      <div class="checkout-venue-grid">
                        <div class="form-group"><label class="form-label" for="cco-venue-name">Venue Name <small>(optional)</small></label><input class="form-input party-input" id="cco-venue-name" maxlength="160" autocomplete="organization" placeholder="e.g. Garden Pavilion"></div>
                        <div class="form-group"><label class="form-label" for="cco-venue-house-unit">House / Unit No. <small>(optional)</small></label><input class="form-input party-input" id="cco-venue-house-unit" maxlength="120" autocomplete="address-line1" placeholder="House, unit, building"></div>
                        <div class="form-group party-form-full"><label class="form-label is-required" for="cco-venue-street">Street / Subdivision / Purok</label><input class="form-input party-input" id="cco-venue-street" maxlength="180" autocomplete="address-line2" required aria-required="true" placeholder="Street, subdivision, sitio, or purok"></div>
                        ${[["province", "Province"], ["city", "City / Municipality"], ["barangay", "Barangay"]].map(([level, label]) => `<div class="form-group checkout-venue-combobox"><label class="form-label is-required" for="cco-venue-${level}">${label}</label><input class="form-input party-input" id="cco-venue-${level}" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="cco-venue-${level}-list" autocomplete="off" required aria-required="true" placeholder="Search ${label.toLowerCase()}" ${level === "province" ? "" : "disabled"}><input type="hidden" id="cco-venue-${level}-code"><div class="checkout-venue-list" id="cco-venue-${level}-list" role="listbox" hidden></div></div>`).join("")}
                      </div>
                      <p class="checkout-venue-directory-status" id="cco-venue-directory-status" role="status" hidden></p>
                    </section>
                    <div class="form-group party-form-full checkout-catering-guests" id="cco-catering-guests-group" hidden></div>
                  </div><div class="form-group party-notes-field party-form-full"><label class="form-label" for="cco-notes">Special Notes</label><textarea class="form-input party-input" id="cco-notes" rows="4" placeholder="Theme, setup time, color preferences, extra requests, etc."></textarea></div>
                  <div class="form-group" id="cco-addon-panel">
                    <div class="addon-panel__header">
                      <span class="material-symbols-rounded addon-panel__header-icon">add_circle</span>
                      <strong class="addon-panel__title">Event Add-ons (Optional)</strong>
                    </div>
                    <p class="addon-panel__desc">
                      Add Catering, Photography &amp; Video, Host / Emcee, party props, or other event extras. These are automatically reserved after successful payment.
                    </p>
                    <div id="cco-addon-list">
                      <p class="addon-list__empty">Loading available services…</p>
                    </div>
                  </div>` : ""}
          ${composition.hasSaleItems ? renderCheckoutShopFulfillment({ combined: isCombined }) : ""}
          <div class="checkout-step-actions"><button type="button" class="btn btn-outline js-checkout-back">Back</button><button type="button" class="btn btn-primary js-checkout-continue">${isSale ? "Continue to Review & Pay" : "Continue to Payment"}</button></div>
        </section>

        ${paymentCard}

        <section class="checkout-wizard-panel checkout-final-panel" data-checkout-section="${finalStep}" tabindex="-1" hidden>
          <div class="party-summary-top"><div><span class="party-summary-kicker">Review &amp; Pay</span><h3>Final Checkout Review</h3></div><span class="party-summary-badge"><span class="material-symbols-rounded">shield</span>Secured</span></div>
          <div id="cco-final-review" class="checkout-final-review"></div>
          ${isSale ? renderCheckoutTermsAgreement({ shopOnly: true }) : ""}
          <div class="party-total-box"><span>Amount Due Now</span><strong id="cco-total">&#8369;0</strong></div>
          <div class="checkout-payment-security"><span class="material-symbols-rounded">verified_user</span><span>Payment secured</span></div>
          <div class="checkout-step-actions"><button type="button" class="btn btn-outline js-checkout-back">Back</button><button type="button" class="btn btn-primary party-place-booking-btn js-place-customer-booking"><span class="material-symbols-rounded">lock</span><span class="checkout-submit-label">Continue to Payment</span></button></div>
        </section>
      </div>
    </div>
  `;
}
