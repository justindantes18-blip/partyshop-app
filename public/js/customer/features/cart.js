function makeCartVariantKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function addRentalFromCatalog(rentalId) {
  const item = getInventoryCatalogItem(rentalId);
  if (!item || !isCustomerVisibleRental(item)) return showToast("error", "This rental is currently unavailable.");
  if (requestGuestCatalogueLogin({ section: "rentals", itemId: rentalId, action: "add this rental item" })) return;
  const variants = getProductDetailVariants(item);
  if (variants.length || Number(item.is_customizable || 0) === 1) return openProductDetailModal(rentalId);
  const stock = getRentalInventoryQuantity(item);
  if (stock <= 0) return showToast("error", "This rental is currently unavailable.");
  await addToCart({ id: `inv-${Number(item.id)}`, inventory_id: Number(item.id), variant_id: null, name: item.item_name || item.name || "Rental Item", base_name: item.item_name || item.name || "Rental Item", price: Number(item.price || 0), qty: 1, stock_limit: stock, type: "inventory", image: item.image || "", price_unit: item.price_unit || "per rental", item_type: "for_rent", selected_color: "", selected_size: "", description: item.description || "", category: item.category || "" });
  openCartPanel();
}

function getSelectedProductOptions(cardEl, item) {
  const sizeOptions = parseInventoryOptions(item.size_options);
  const colorOptions = parseInventoryOptions(item.color_options);

  const selectedSize = cardEl?.querySelector(".js-product-size")?.value || "";
  const selectedColor = cardEl?.querySelector(".js-product-color")?.value || "";

  if (sizeOptions.length && !selectedSize) {
    showToast("error", "Please select a size first.");
    return null;
  }

  if (colorOptions.length && !selectedColor) {
    showToast("error", "Please select a color first.");
    return null;
  }

  return {
    selectedSize,
    selectedColor
  };
}

function buildInventoryCartItem(item, options = {}) {
  const selectedSize = options.selectedSize || "";
  const selectedColor = options.selectedColor || "";

  const variantParts = [
    selectedSize ? `Size: ${selectedSize}` : "",
    selectedColor ? `Color: ${selectedColor}` : ""
  ].filter(Boolean);

  const displayName = variantParts.length
    ? `${item.item_name} (${variantParts.join(", ")})`
    : item.item_name;

  const variantKey = [
    makeCartVariantKey(selectedSize),
    makeCartVariantKey(selectedColor)
  ].filter(Boolean).join("-");

  return {
    id: variantKey ? `inv-${item.id}-${variantKey}` : `inv-${item.id}`,
    inventory_id: item.id,
    name: displayName,
    base_name: item.item_name,
    price: Number(item.price || 0),
    qty: 1,
    type: "inventory",
    image: item.image || "",
    price_unit: item.price_unit || "per rental",
    item_type: item.item_type || "for_sale",
    selected_size: selectedSize,
    selected_color: selectedColor,
    description: item.description || ""
  };
}

function addGuestInventoryToCart(id) {
  openProductDetailModal(id);
}

function addInventoryItemToCart(id) {
  openProductDetailModal(id);
}

function positiveCartInteger(value, fallback = 0) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function cartIdentifierFromValue(value, prefixes = []) {
  const direct = positiveCartInteger(value);
  if (direct) return direct;
  const text = String(value || "");
  for (const prefix of prefixes) {
    if (text.startsWith(prefix)) return positiveCartInteger(text.slice(prefix.length));
  }
  return 0;
}

function normalizeCustomerCartLine(item = {}) {
  const normalized = { ...item };
  const rawItemType = String(item.item_type || "").trim().toLowerCase();
  const rawType = String(item.type || "").trim().toLowerCase();
  const packageId = positiveCartInteger(item.package_id) || cartIdentifierFromValue(item.id, ["pkg-"]);
  const serviceId = positiveCartInteger(item.service_id) || cartIdentifierFromValue(item.id, ["svc-", "service-"]);
  const inventoryId = positiveCartInteger(item.inventory_id) || cartIdentifierFromValue(item.id, ["inv-"]);

  if (packageId || rawType === "package") {
    normalized.type = "package";
    normalized.package_id = packageId || positiveCartInteger(item.id);
    normalized.qty = 1;
    return normalized;
  }

  if (rawItemType === "event_service" || rawType === "service" || serviceId) {
    normalized.type = "service";
    normalized.item_type = "event_service";
    normalized.service_id = serviceId || positiveCartInteger(item.id);
    normalized.qty = 1;
    normalized.host_selection = normalizeServiceDurationSelection(item.host_selection, normalized);
    if (isCateringCatalogItem(normalized)) delete normalized.duration_hours;
    return normalized;
  }

  if (["for_rent", "for_sale", "event_addon"].includes(rawItemType) && inventoryId) {
    normalized.type = "inventory";
    normalized.item_type = rawItemType;
    normalized.inventory_id = inventoryId;
    normalized.qty = positiveCartInteger(item.qty, 1);
  }

  return normalized;
}

function normalizeCustomerCart(cart = []) {
  return Array.isArray(cart) ? cart.map(normalizeCustomerCartLine) : [];
}

function isCartCountedItem(item = {}) {
  const itemType = String(item.item_type || "").toLowerCase();
  return itemType === "for_sale" || itemType === "for_rent" || itemType === "event_addon" || itemType === "event_service" || item.type === "service";
}

function getCartDisplayItems(cart = DB.cart()) {
  return (cart || []).filter(isCartCountedItem);
}

function getCartBadgeCount(cart = DB.cart()) {
  return getCartDisplayItems(cart).reduce((sum, item) => sum + Number(item.qty || 0), 0);
}

function applyCustomizationDraftToCartLine(line = {}, catalogItem = {}) {
  if (Number(catalogItem.is_customizable || 0) !== 1) {
    delete line.customization_request;
    customizationReferenceFiles.delete(String(line.id || ""));
    if (productDetailState.cartItem?.id) {
      customizationReferenceFiles.delete(String(productDetailState.cartItem.id));
    }
    return { ok: true, line };
  }

  const input = document.getElementById("custom-item-image");
  const newFile = input?.files?.[0] || null;
  const fileError = hostReferenceFileError(newFile);
  if (fileError) {
    showServiceConfigurationError(fileError, input?.closest(".custom-item-request-box"));
    return { ok: false, line };
  }

  const lineKey = String(line.id || getCustomizationDraftLineKey(catalogItem));
  const previousLineKey = String(productDetailState.cartItem?.id || "");
  const previous = productDetailState.cartItem?.customization_request || {};
  const message = String(document.getElementById("custom-item-message")?.value || "").trim().slice(0, 1000);
  if (newFile) customizationReferenceFiles.set(lineKey, newFile);
  else if (previousLineKey && previousLineKey !== lineKey && customizationReferenceFiles.has(previousLineKey)) {
    customizationReferenceFiles.set(lineKey, customizationReferenceFiles.get(previousLineKey));
    customizationReferenceFiles.delete(previousLineKey);
  }
  else if (productDetailState.customizationReferenceCleared) customizationReferenceFiles.delete(lineKey);
  const liveFile = customizationReferenceFiles.get(lineKey);
  const referenceName = liveFile?.name || (!productDetailState.customizationReferenceCleared ? previous.reference_name : "") || "";

  if (!message && !referenceName) {
    delete line.customization_request;
    customizationReferenceFiles.delete(lineKey);
    return { ok: true, line };
  }

  line.customization_request = {
    message,
    reference_name: referenceName,
    has_reference: Boolean(referenceName)
  };
  return { ok: true, line };
}

function renderCustomizationDraftSummary(item = {}) {
  const draft = item.customization_request;
  if (!draft || (!String(draft.message || "").trim() && !draft.reference_name)) return "";
  return `<div class="customization-draft-summary"><strong>Customization Request</strong>${draft.message ? `<span>${escHtml(draft.message)}</span>` : ""}${draft.reference_name ? `<small><span class="material-symbols-rounded">image</span>${escHtml(draft.reference_name)}</small>` : ""}<em>Sent to staff after confirmation</em></div>`;
}

async function addConfiguredStandaloneService(service, structured, additionalCharge = 0, compatibility = {}) {
  const referenceFile = compatibility.referenceFile || null;
  if (referenceFile) hostReferenceFiles.set(Number(service.id), referenceFile);
  else if (productDetailState.referenceCleared) hostReferenceFiles.delete(Number(service.id));
  const configuredLine = {
    id: `service-${service.id}`,
    name: service.item_name,
    base_name: service.item_name,
    price: Number(service.price || 0) + Number(additionalCharge || 0),
    qty: 1,
    stock_limit: 1,
    type: "service",
    item_type: "event_service",
    service_id: Number(service.id),
    is_customizable: Number(service.is_customizable || 0),
    category: structured.category,
    host_selection: structured,
    selected_catering_dishes: compatibility.selected_catering_dishes || [],
    service_options: compatibility.service_options || {},
    image: service.image || "",
    price_unit: service.price_unit || "per service",
    description: service.description || ""
  };
  const customization = applyCustomizationDraftToCartLine(configuredLine, service);
  if (!customization.ok) return;
  if (productDetailState.selectionTarget === "checkout-addon") {
    const key = `service:${Number(service.id)}`;
    const selected = getSelectedCheckoutAddons().filter(item => getCheckoutAddonKey(item) !== key);
    selected.push({ ...configuredLine, inventory_id: Number(service.id) });
    markCheckoutAttemptForReview();
    if (typeof markPendingCheckoutSelectionModified === "function") markPendingCheckoutSelectionModified();
    setSelectedCheckoutAddons(selected);
    closeProductDetailModal();
    await renderCustomerCheckout();
    return;
  }
  await addToCart(configuredLine);
  closeProductDetailModal();
  await openCartPanel();
}

async function addSelectedProductToCart() {
  const item = productDetailState.item;
  const variant = getSelectedProductVariant();

  if (!item) return;

  if (!getLoggedInCustomer()) {
    if (isServiceCatalogItem(item) && requestGuestCatalogueLogin({ section: "services", itemId: item.id, action: "book this service" })) return;
    if (isRentalCatalogItem(item) && requestGuestCatalogueLogin({ section: "rentals", itemId: item.id, action: "add this rental item" })) return;
    if (isShopCatalogItem(item) && requestGuestCatalogueLogin({ section: "products", itemId: item.id, action: "add this shop item to your cart" })) return;
  }

  if (isCateringCatalogItem(item)) {
    const result = collectCateringServiceConfiguration(item);
    if (!result.ok) { showServiceConfigurationError(result.message, result.target); return; }
    await addConfiguredStandaloneService(item, result.structured, result.additionalCharge, {
      referenceFile: result.referenceFile,
      selected_catering_dishes: [{ service_id: Number(item.id), service_name: item.service_name || item.item_name, dish_groups: result.structured.dish_groups }],
      service_options: { [`service:${Number(item.id)}`]: { serving_style_id: result.structured.serving_style_id, serving_style_name: result.structured.serving_style_name } }
    });
    return;
  }

  if (isPhotographyCatalogItem(item)) {
    const result = collectPhotographyServiceConfiguration(item);
    if (!result.ok) { showServiceConfigurationError(result.message, result.target); return; }
    await addConfiguredStandaloneService(item, result.structured, result.additionalCharge, { referenceFile: result.referenceFile });
    return;
  }

  const genericConfiguration = collectGenericServiceConfiguration(item);
  if (genericConfiguration) {
    if (!genericConfiguration.ok) { showServiceConfigurationError(genericConfiguration.message, genericConfiguration.target); return; }
    await addConfiguredStandaloneService(item, genericConfiguration.structured, genericConfiguration.additionalCharge, { referenceFile: genericConfiguration.referenceFile });
    return;
  }

  if (isHostCatalogItem(item) || isClownMagicianCatalogItem(item) || isOperatorCatalogItem(item)) {
    const operatorConfig = operatorCustomerConfig(item);
    if (operatorConfig) {
      const details = resolveOperatorDisplayDetails(operatorServiceDetails(item), operatorConfig);
      const duration = Number(details.duration || item.min_coverage_hours || 0);
      if (!Number.isFinite(duration) || duration <= 0) { showToast("error", "This operator service has an invalid configured duration."); return; }
      const referenceFile = document.querySelector("[data-host-reference]")?.files?.[0] || null;
      const referenceError = hostReferenceFileError(referenceFile);
      if (referenceError) { showServiceConfigurationError(referenceError, document.querySelector("[data-host-reference]")?.closest(".host-reference-upload")); return; }
      if (referenceFile) hostReferenceFiles.set(Number(item.id), referenceFile);
      else if (productDetailState.referenceCleared) hostReferenceFiles.delete(Number(item.id));
      const specialRequest = (document.querySelector("[data-host-notes]")?.value || "").slice(0, 1000).trim();
      const structured = { service_id: Number(item.id), service_name: item.service_name || item.item_name, category: operatorConfig.category, duration_hours: duration, groups: [], service_details: { ...details, operators_included: details.operators_included ?? item.personnel_count ?? null }, special_hosting_requests: "", special_performance_requests: "", special_sound_requests: operatorConfig.key === "sound_operator" ? specialRequest : "", special_lighting_requests: operatorConfig.key === "light_operator" ? specialRequest : "", custom_preference: "", customer_notes: specialRequest, reference_images: getServiceReferenceImagesForCart(referenceFile), additional_charge: 0 };
      await addConfiguredStandaloneService(item, structured, 0, { referenceFile });
      return;
    }
    const isClown = isClownMagicianCatalogItem(item);
    const groups = {};
    document.querySelectorAll("[data-host-group-id][data-host-option-id]:checked").forEach(input => { const groupId = Number(input.dataset.hostGroupId); groups[groupId] = groups[groupId] || []; if (!groups[groupId].includes(Number(input.dataset.hostOptionId))) groups[groupId].push(Number(input.dataset.hostOptionId)); });
    const duration = Number(document.querySelector("[data-host-duration]")?.value || 0);
    const canonicalDuration = CustomerUiUtils.getCanonicalDuration({ minimum: item.min_coverage_hours, maximum: item.max_coverage_hours });
    const activeGroups = isClown ? [] : (item.option_groups || []).filter(group => normalize(group.status) === "active" && !["special program requests", "supported event types"].includes(normalize(group.group_name))).map(group => ({ ...group, options: (group.options || []).filter(option => normalize(option.status) === "active" && String(option.option_name || "").trim()) })).filter(group => group.options.length);
    const invalidRequiredGroup = activeGroups.find(group => {
      const selectedCount = (groups[group.id] || []).filter(optionId => group.options.some(option => Number(option.id) === Number(optionId))).length;
      const minSelections = group.is_required ? Math.max(1, Number(group.min_selections || 1)) : Math.max(0, Number(group.min_selections || 0));
      const maxSelections = group.max_selections == null ? null : Number(group.max_selections);
      return (group.is_required && selectedCount < minSelections) || (maxSelections != null && selectedCount > maxSelections) || (group.selection_mode === "single" && selectedCount > 1);
    });
    const invalidRequired = Boolean(invalidRequiredGroup);
    const hostingStyles = activeGroups.find(group => normalize(group.group_name) === "hosting styles");
    const hostingStyleSelection = hostingStyles ? (groups[hostingStyles.id] || []).filter(optionId => hostingStyles.options.some(option => Number(option.id) === Number(optionId))) : [];
    const invalidHostingStyle = !isClown && (!hostingStyles || hostingStyleSelection.length !== 1);
    const languages = activeGroups.find(group => normalize(group.group_name) === "languages");
    const languageSelection = languages ? (groups[languages.id] || []).filter(optionId => languages.options.some(option => Number(option.id) === Number(optionId))) : [];
    const invalidLanguage = !isClown && (!languages || languageSelection.length !== 1);
    const referenceFile = document.querySelector("[data-host-reference]")?.files?.[0] || null;
    const invalidDuration = !Number.isFinite(canonicalDuration) || canonicalDuration <= 0 || duration !== canonicalDuration;
    if (invalidDuration || invalidRequired || invalidHostingStyle || invalidLanguage) {
      const message = invalidHostingStyle
        ? "Choose one Hosting Style."
        : invalidLanguage
          ? "Choose one preferred language."
          : invalidRequired
            ? "Choose all required Host options."
            : `Choose a valid ${isClown ? "performance" : "hosting"} duration.`;
      const invalidGroup = invalidHostingStyle ? hostingStyles : invalidLanguage ? languages : invalidRequiredGroup;
      const target = invalidGroup
        ? document.querySelector(`[data-host-group-id="${Number(invalidGroup.id)}"]`)?.closest("fieldset")
        : invalidDuration
          ? document.querySelector("[data-host-duration]")?.closest(".host-booking-details")
          : document.querySelector(".product-detail-host-groups");
      showServiceConfigurationError(message, target);
      return;
    }
    const referenceError = hostReferenceFileError(referenceFile);
    if (referenceError) { showServiceConfigurationError(referenceError, document.querySelector("[data-host-reference]")?.closest(".host-reference-upload")); return; }
    if (referenceFile) hostReferenceFiles.set(Number(item.id), referenceFile);
    else if (productDetailState.referenceCleared) hostReferenceFiles.delete(Number(item.id));
    const selectedGroups = isClown ? [] : activeGroups.map(group => ({ group_id: Number(group.id), group_name: group.group_name, selection_mode: group.selection_mode, selected_options: (groups[group.id] || []).map(optionId => { const option = (group.options || []).find(row => Number(row.id) === optionId); return option ? { option_id: Number(option.id), option_name: option.option_name, is_included: Boolean(option.is_included), is_optional_addon: Boolean(option.is_optional_addon), price: option.is_optional_addon && !option.is_included ? Number(option.addon_price || 0) : 0 } : null; }).filter(Boolean) }));
    const additionalCharge = isClown ? 0 : selectedGroups.flatMap(group => group.selected_options).reduce((sum, option) => sum + Number(option.price || 0), 0);
    const customChoice = isClown ? "" : document.querySelector(".host-custom-choice-field:not([hidden]) [data-host-custom-choice-input]")?.value.trim() || "";
    const specialRequest = (document.querySelector("[data-host-notes]")?.value || "").slice(0, 1000).trim();
    const customerNotes = [specialRequest, customChoice ? `Custom preference: ${customChoice}` : ""].filter(Boolean).join("\n");
    const category = isClown ? "Clown / Magician" : "Host / Emcee";
    const structured = { service_id: Number(item.id), service_name: item.service_name || item.item_name, category, duration_hours: duration, groups: selectedGroups, service_details: { personnel_count: item.personnel_count ?? null, max_audience: item.max_audience ?? null }, special_hosting_requests: isClown ? "" : specialRequest, special_performance_requests: isClown ? specialRequest : "", custom_preference: customChoice, customer_notes: customerNotes, reference_images: getServiceReferenceImagesForCart(referenceFile), additional_charge: additionalCharge };
    await addConfiguredStandaloneService(item, structured, additionalCharge, { referenceFile });
    return;
  }

  if (isServiceCatalogItem(item)) {
    const category = normalizeServiceCategoryName(item.category || item.item_name || "Others");
    const configuredDuration = Number(CustomerUiUtils.getCanonicalDuration({ minimum: item.min_coverage_hours, maximum: item.max_coverage_hours }) || 0);
    const hasDurationConfiguration = category !== "Catering" && configuredDuration > 0;
    const structured = { service_id: Number(item.id), service_name: item.service_name || item.item_name, category, ...(hasDurationConfiguration ? { duration_hours: configuredDuration } : {}), groups: [], service_details: hasDurationConfiguration ? { duration: configuredDuration } : {}, customer_notes: "", reference_images: [], additional_charge: 0 };
    const serviceLine = { id: `service-${item.id}`, name: item.item_name, base_name: item.item_name, price: Number(item.price || 0), qty: 1, stock_limit: 1, type: "service", item_type: "event_service", service_id: Number(item.id), is_customizable: Number(item.is_customizable || 0), category, host_selection: structured, image: item.image || "", price_unit: item.price_unit || "per service", description: item.description || "" };
    if (!applyCustomizationDraftToCartLine(serviceLine, item).ok) return;
    await addToCart(serviceLine);
    closeProductDetailModal();
    openCartPanel();
    return;
  }

  const variants = getProductDetailVariants(item);

  if (variants.length && !variant) {
    showToast("error", "Please select an available option.");
    return;
  }

  const stock = getProductDetailStock(item, variant);

  if (stock <= 0) {
    showToast("error", "This option is out of stock.");
    return;
  }

  const requestedQty = syncProductDetailQtyFromInput();

  if (requestedQty > stock) {
    showToast("error", "Quantity exceeds available stock.");
    return;
  }

  const color = variant?.color || "";
  const size = variant?.size || "";
  const variantLabel = [color, size].filter(Boolean).join(" / ");
  const price = getProductDetailPrice(item, variant);
  const image = getProductDetailImage(item, variant);

  const inventoryLine = {
    id: variant ? `inv-${item.id}-var-${variant.id}` : `inv-${item.id}`,
    inventory_id: item.id,
    is_customizable: Number(item.is_customizable || 0),
    variant_id: variant?.id || null,
    name: variantLabel
      ? `${item.item_name} (${variantLabel})`
      : item.item_name,
    base_name: item.item_name,
    price,
    qty: requestedQty,
    stock_limit: stock,
    type: "inventory",
    image,
    price_unit: item.price_unit || "per rental",
    item_type: item.item_type || "for_sale",
    selected_color: color,
    selected_size: size,
    description: item.description || "",
    category: item.category || ""
  };
  if (!applyCustomizationDraftToCartLine(inventoryLine, item).ok) return;
  await addToCart(inventoryLine);

  closeProductDetailModal();
  openCartPanel();
  if (!getLoggedInCustomer()) {
    showToast("info", "Log in when you are ready to checkout.");
  }
}

async function addPackageToCart(id) {
  if (Number(packageDetailState.packageId || 0) === Number(id)) syncPackageDetailAddons();
  const pkg = getPackageByAnyCache(id);
  if (!pkg) {
    showToast("error", "Package not found.");
    return;
  }

  if (!isCustomerPackageBookable(pkg)) {
    showToast("error", "This package is currently unavailable.");
    return;
  }

  setDirectPackageBooking(pkg);
  setSelectedCheckoutAddons(getSelectedCheckoutAddons().filter(addon => Number(addon.source_package_id || 0) === Number(id)));
  setCheckoutSelectionSource("direct_package");
  setCheckoutMode("booking");
  return getDirectPackageBooking();
}

const preparePackageBooking = addPackageToCart;

let cartStockState = {
  inventory: new Map(),
  packages: new Map()
};

async function refreshCartStockState() {
  try {
    const [invRes, pkgRes] = await Promise.all([
      fetch("/api/inventory"),
      fetch("/api/packages")
    ]);

    const invData = await invRes.json();
    const pkgData = await pkgRes.json();

    if (!invRes.ok || !pkgRes.ok) {
      throw new Error("Failed to refresh stock state");
    }

    cartStockState.inventory = new Map(
      (Array.isArray(invData) ? invData : []).map(item => [
        Number(item.id),
        {
          qty: Number(item.quantity || 0),
          name: item.item_name || "Item"
        }
      ])
    );

    cartStockState.packages = new Map(
      (Array.isArray(pkgData) ? pkgData : []).map(pkg => [
        Number(pkg.id),
        {
          qty: pkg.available_count == null && isCustomerPackageBookable(pkg)
            ? Number.MAX_SAFE_INTEGER
            : Number(pkg.available_count ?? pkg.avail ?? 0),
          name: pkg.name || "Package"
        }
      ])
    );
  } catch (error) {
    console.error("refreshCartStockState error:", error);
  }
}

function getCartItemType(item) {
  if (item.type) return item.type;
  if (item.inventory_id || String(item.id || "").startsWith("inv-")) return "inventory";
  if (item.package_id || String(item.id || "").startsWith("pkg-")) return "package";
  return "unknown";
}

function getCartItemSourceId(item) {
  if (item.inventory_id) return Number(item.inventory_id);
  if (item.package_id) return Number(item.package_id);

  const rawId = String(item.id || "");
  if (rawId.startsWith("inv-")) return Number(rawId.replace("inv-", ""));
  if (rawId.startsWith("pkg-")) return Number(rawId.replace("pkg-", ""));

  return Number(item.id);
}

function getCartItemLimit(item) {
  if (Number.isFinite(Number(item.stock_limit))) {
    return Number(item.stock_limit);
  }

  const type = getCartItemType(item);
  const sourceId = getCartItemSourceId(item);

  if (type === "inventory") {
    return cartStockState.inventory.get(sourceId)?.qty ?? 0;
  }

  if (type === "package") {
    return cartStockState.packages.get(sourceId)?.qty ?? 0;
  }

  return Infinity;
}

function getCartItemStockLabel(item) {
  const type = getCartItemType(item);
  const sourceId = getCartItemSourceId(item);

  if (type === "inventory") {
    return cartStockState.inventory.get(sourceId)?.name || item.name || "Item";
  }

  if (type === "package") {
    return cartStockState.packages.get(sourceId)?.name || item.name || "Package";
  }

  return item.name || "Item";
}

function getCustomerCartLabels(cart = DB.cart()) {
  const composition = getCheckoutComposition(cart);
  const shopCount = composition.saleItems.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  const rentalCount = composition.rentalItems.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  const serviceCount = composition.serviceItems.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  const shopLineCount = composition.saleLineCount;
  const rentalLineCount = composition.rentalItems.length;
  const serviceLineCount = composition.serviceItems.length;
  const lineCounts = { shopLineCount, rentalLineCount, serviceLineCount, bookingLineCount: composition.bookingLineCount };

  if (shopCount && (rentalCount || serviceCount)) {
    return { title: "Cart", emptyTitle: "Your Cart is empty", emptyCopy: "Add shop items or booking items before continuing.", checkout: "Continue to Checkout", shopCount, rentalCount, serviceCount, ...lineCounts };
  }
  if (serviceCount && rentalCount) return { title: "Booking Selection", emptyTitle: "No booking selections yet", emptyCopy: "Add services or rentals before continuing.", checkout: "Continue to Checkout", shopCount, rentalCount, serviceCount, ...lineCounts };
  if (serviceCount) return { title: "Service Booking", emptyTitle: "No services selected", emptyCopy: "Add a service before continuing.", checkout: "Continue to Checkout", shopCount, rentalCount, serviceCount, ...lineCounts };

  if (shopCount) {
    return {
      title: "Shopping Cart",
      emptyTitle: "Your Shopping Cart is empty",
      emptyCopy: "Add shop items before continuing to your order.",
      checkout: "Continue to Checkout",
      shopCount,
      rentalCount,
      serviceCount,
      ...lineCounts
    };
  }

  if (rentalCount) {
    return {
      title: "Rental Cart",
      emptyTitle: "Your Rental Cart is empty",
      emptyCopy: "Add rental assets before continuing to rental booking.",
      checkout: "Continue to Checkout",
      shopCount,
      rentalCount,
      serviceCount,
      ...lineCounts
    };
  }

  return {
    title: "Cart",
    emptyTitle: "Your Cart is empty",
    emptyCopy: "Add shop items or rentals to continue.",
    checkout: "Continue to Checkout",
    shopCount,
    rentalCount,
    serviceCount,
    ...lineCounts
  };
}

async function addToCart(item) {
  if (item?.type === "package" || item?.package_id || String(item?.id || "").startsWith("pkg-")) {
    showToast("error", "Packages are booked directly and cannot be added to cart.");
    return;
  }

  const itemType = String(item?.item_type || "").toLowerCase();
  const isService = itemType === "event_service" || item?.type === "service";
  if (!["for_sale", "for_rent"].includes(itemType) && !isService) {
    showToast("error", "Only services, shop items, and rentals can be added to cart.");
    return;
  }

  if (!isService) await refreshCartStockState();
  if (isService) item = normalizeCustomerCartLine(item);

  const cart = DB.cart();
  let existing = isService
    ? cart.find(c => String(c.item_type || "").toLowerCase() === "event_service" && Number(c.service_id || 0) === Number(item.service_id || 0))
    : cart.find(c => c.id == item.id);
  if (!existing && productDetailState.cartItem) {
    const editedLine = cart.find(c => String(c.id || "") === String(productDetailState.cartItem.id || ""));
    const sameCatalogTarget = editedLine && (
      isService
        ? Number(editedLine.service_id || 0) === Number(item.service_id || 0)
        : Number(editedLine.inventory_id || 0) === Number(item.inventory_id || 0)
    );
    if (sameCatalogTarget) existing = editedLine;
  }

  const requestedQty = Math.max(1, parseInt(item.qty || 1, 10));
  const currentQty = existing ? Number(existing.qty || 0) : 0;
  const editingExistingLine = Boolean(
    existing &&
    productDetailState.cartItem &&
    String(productDetailState.cartItem.id || "") === String(existing.id || "")
  );
  const nextQty = isService ? 1 : editingExistingLine ? requestedQty : currentQty + requestedQty;

  const limit = isService ? 1 : getCartItemLimit(item);

  if (Number.isFinite(limit) && nextQty > limit) {
    showToast("error", `Only ${limit} available for ${item.name}.`);
    return;
  }

  if (existing) {
    existing.qty = isService ? 1 : nextQty;
    existing.id = item.id || existing.id;
    existing.name = item.name || existing.name;
    existing.base_name = item.base_name || existing.base_name;
    existing.price = Number(item.price ?? existing.price ?? 0);
    existing.image = item.image || existing.image || "";
    existing.inventory_id = item.inventory_id || existing.inventory_id;
    existing.variant_id = item.variant_id || existing.variant_id || null;
    existing.package_id = item.package_id || existing.package_id;
    existing.type = item.type || existing.type;
    existing.item_type = item.item_type || existing.item_type;
    existing.selected_color = item.selected_color || existing.selected_color || "";
    existing.selected_size = item.selected_size || existing.selected_size || "";
    existing.stock_limit = Number.isFinite(Number(item.stock_limit))
      ? Number(item.stock_limit)
      : existing.stock_limit;
    existing.rawItems = item.rawItems || existing.rawItems || [];
    existing.host_selection = item.host_selection || existing.host_selection || null;
    existing.selected_catering_dishes = Array.isArray(item.selected_catering_dishes) ? item.selected_catering_dishes : existing.selected_catering_dishes || [];
    existing.service_options = item.service_options && typeof item.service_options === "object" ? item.service_options : existing.service_options || {};
    existing.service_id = item.service_id || existing.service_id || null;
    existing.is_customizable = Number(item.is_customizable ?? existing.is_customizable ?? 0);
    existing.customization_request = item.customization_request || null;
    if (isService) {
      existing.type = "service";
      existing.item_type = "event_service";
      existing.qty = 1;
    }
  } else {
    cart.push({
      ...item,
      type: isService ? "service" : item.type,
      item_type: isService ? "event_service" : item.item_type,
      service_id: isService
        ? positiveCartInteger(item.service_id) || cartIdentifierFromValue(item.id, ["svc-", "service-"])
        : item.service_id,
      qty: isService ? 1 : requestedQty
    });
  }

  markCheckoutAttemptForReview();
  if (typeof markPendingCheckoutSelectionModified === "function") markPendingCheckoutSelectionModified();
  DB.set("cart", cart);
  clearDirectCheckoutSelection();
  setCheckoutSelectionSource("cart");
  setSelectedCheckoutAddons(getSelectedCheckoutAddons());
  setCheckoutMode(getCheckoutComposition(getCartDisplayItems(cart)).mode);
  await updateCartUI({ stockAlreadyRefreshed: !isService });
  if (document.getElementById("cco-items")) renderCustomerCheckout();
  showToast("success", isService && existing ? "Service selection updated." : "Item added to cart.");
}

async function changeQty(id, delta) {
  let cart = DB.cart();
  const item = cart.find(c => c.id == id);
  if (!item) return;
  if (String(item.item_type || "").toLowerCase() === "event_service" || item.type === "service") return;

  await refreshCartStockState();

  const newQty = Number(item.qty || 0) + Number(delta || 0);
  const limit = getCartItemLimit(item);

  if (delta > 0 && Number.isFinite(limit) && newQty > limit) {
    showToast("error", `Only ${limit} available for ${getCartItemStockLabel(item)}.`);
    return;
  }

  item.qty = newQty;

  if (item.qty <= 0) {
    cart = cart.filter(c => c.id != id);
  }

  markCheckoutAttemptForReview();
  if (typeof markPendingCheckoutSelectionModified === "function") markPendingCheckoutSelectionModified();
  DB.set("cart", cart);
  clearDirectCheckoutSelection();
  setCheckoutSelectionSource("cart");
  await updateCartUI({ stockAlreadyRefreshed: true });
  if (document.getElementById("cco-items")) renderCustomerCheckout();
}

async function setCartQty(id, value) {
  let cart = DB.cart();
  const item = cart.find(c => c.id == id);

  if (!item) return;
  if (String(item.item_type || "").toLowerCase() === "event_service" || item.type === "service") return;

  await refreshCartStockState();

  const limit = getCartItemLimit(item);
  let qty = parseInt(value, 10);

  if (Number.isNaN(qty) || qty < 1) {
    qty = 1;
  }

  if (Number.isFinite(limit) && qty > limit) {
    qty = limit;
    showToast("error", `Only ${limit} available for ${getCartItemStockLabel(item)}.`);
  }

  item.qty = qty;

  markCheckoutAttemptForReview();
  if (typeof markPendingCheckoutSelectionModified === "function") markPendingCheckoutSelectionModified();
  DB.set("cart", cart);
  clearDirectCheckoutSelection();
  setCheckoutSelectionSource("cart");
  await updateCartUI({ stockAlreadyRefreshed: true });
  if (document.getElementById("cco-items")) renderCustomerCheckout();
}

function removeFromCart(id) {
  const selectedItem = DB.cart().find(item => String(item.id) === String(id));
  showConfirm({
    
    title: 'Remove Item',
    msg: 'Remove this selection?',
    btnLabel: 'Remove',
    btnClass: 'btn-danger',
    onConfirm: async () => {
      markCheckoutAttemptForReview();
      if (typeof markPendingCheckoutSelectionModified === "function") markPendingCheckoutSelectionModified();
      DB.set('cart', DB.cart().filter(c => c.id != id));
      if (selectedItem?.service_id) hostReferenceFiles.delete(Number(selectedItem.service_id));
      customizationReferenceFiles.delete(String(selectedItem?.id || id));
      clearDirectCheckoutSelection();
      setCheckoutSelectionSource("cart");
      await updateCartUI();
      if (document.getElementById("cco-items")) renderCustomerCheckout();
    }
  });
}

function clearCustomerCart() {
  if (!DB.cart().length) return;

  showConfirm({
    title: 'Clear Cart',
    msg: 'Remove all items from your cart?',
    btnLabel: 'Clear Cart',
    btnClass: 'btn-danger',
    onConfirm: async () => {
      markCheckoutAttemptForReview();
      if (typeof markPendingCheckoutSelectionModified === "function") markPendingCheckoutSelectionModified();
      DB.set('cart', []);
      clearDirectCheckoutSelection();
      setCheckoutSelectionSource("cart");
      hostReferenceFiles.clear();
      customizationReferenceFiles.clear();
      setSelectedCheckoutAddons([]);
      await updateCartUI();
      if (document.getElementById("cco-items")) renderCustomerCheckout();
    }
  });
}

async function validateCartBeforeCheckout(showMessage = true, { refreshStock = true } = {}) {
  if (refreshStock) await refreshCartStockState();

  const cart = getCartDisplayItems(DB.cart());
  const serviceNeedingReview = cart.find(item => item.service_review_required);
  if (serviceNeedingReview) {
    if (showMessage) showCustomAlert(serviceNeedingReview.service_review_message || "A configured service needs review before checkout.", "Service Needs Review");
    return false;
  }
  const invalidItems = [];

  for (const item of cart) {
    const limit = getCartItemLimit(item);
    if (Number.isFinite(limit) && Number(item.qty || 0) > limit) {
      invalidItems.push({
        name: getCartItemStockLabel(item),
        qty: Number(item.qty || 0),
        limit
      });
    }
  }

  if (invalidItems.length) {
    if (showMessage) {
      const first = invalidItems[0];
      showCustomAlert(
        `${first.name} only has ${first.limit} available, but your selection has ${first.qty}. Please reduce the quantity first.`,
        "Stock Limit"
      );
    }
    return false;
  }

  return true;
}

async function updateCartUI({ stockAlreadyRefreshed = false } = {}) {
  let rawCart = DB.cart();
  const hasConfiguredService = rawCart.some(item => getCheckoutServiceId(item));
  if (hasConfiguredService) {
    await refreshCheckoutCurrentServiceData({ force: true });
    rawCart = DB.cart();
  }
  const cart = getCartDisplayItems(rawCart);
  const composition = getCheckoutComposition(cart);
  const labels = getCustomerCartLabels(cart);
  const count = getCartBadgeCount(rawCart);
  const sub = cart.reduce((a, c) => a + c.price * c.qty, 0);

  ['cart-badge','cart-badge-c'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = count ? String(count) : "";
      el.classList.toggle('has-items', count > 0);
    }
  });
  document.querySelectorAll('.cart-btn').forEach(btn => {
    btn.classList.toggle('has-items', count > 0);
  });
  syncCartTriggerState(document.getElementById('cart-sidebar')?.classList.contains('open'));

  const ch = document.getElementById('cart-count-h');
  if (ch) {
    if (labels.shopLineCount && labels.bookingLineCount) {
      ch.textContent = `(${labels.bookingLineCount} booking ${labels.bookingLineCount === 1 ? "item" : "items"} / ${labels.shopLineCount} shop ${labels.shopLineCount === 1 ? "item" : "items"})`;
    } else {
      const lineCount = labels.shopLineCount + labels.bookingLineCount;
      ch.textContent = lineCount ? `(${lineCount} ${lineCount === 1 ? "item" : "items"})` : "";
    }
  }
  const authenticatedCart = document.getElementById("view-customer")?.classList.contains("active") || Boolean(getLoggedInCustomer());
  document.getElementById('cart-title-label')?.replaceChildren(document.createTextNode(authenticatedCart ? "Cart" : labels.title));
  document.getElementById('cart-checkout-label')?.replaceChildren(document.createTextNode(authenticatedCart ? "Continue to Checkout" : labels.checkout));

  const list = document.getElementById('cart-items-list');
  const footer = document.getElementById('cart-footer');
  if (!list) return;

  if (!cart.length) {
    list.innerHTML = `
      <div class="empty-state cart-empty-state">
       <div class="empty-icon">
         <span class="material-symbols-rounded">shopping_cart</span>
       </div>
        <h3>${authenticatedCart ? 'Your cart is empty' : escHtml(labels.emptyTitle)}</h3>
        <p>${authenticatedCart ? 'Add shop items or rentals to continue.' : escHtml(labels.emptyCopy)}</p>
        ${authenticatedCart ? `
          <div class="cart-empty-actions">
            <button type="button" class="btn btn-primary js-empty-cart-products">Browse Shop Items</button>
            <button type="button" class="btn btn-outline js-empty-cart-rentals">Browse Rentals</button>
          </div>
        ` : ''}
      </div>
    `;
    if (footer) footer.hidden = true;
    return;
  }

  const renderCartItem = (c) => {
    const isEventService = String(c.item_type || "").toLowerCase() === "event_service" || c.type === "service";
    const limit = getCartItemLimit(c);
    const atMax = !isEventService && Number.isFinite(limit) && c.qty >= limit;
    const stockText = !isEventService && Number.isFinite(limit) ? `Available: ${limit}` : '';
    const unitPrice = Number(c.price || 0);
    const qty = Number(c.qty || 0);
    const subtotal = unitPrice * qty;
    const itemType = String(c.item_type || "").toLowerCase();
    const typeLabel = itemType === "for_rent"
        ? "For Rent"
        : itemType === "event_addon"
          ? "Event Add-on"
        : itemType === "event_service" || c.type === "service"
          ? "Service"
          : "For Sale";
    const hasEditableOptions = hasCustomerEditableCartOptions(c);
    const variant = [c.selected_color, c.selected_size, c.variant_name]
      .map(value => String(value || "").trim())
      .filter(Boolean)
      .filter((value, index, values) => values.indexOf(value) === index)
      .join(" / ");

    return `
      <div class="cart-item${c.service_review_required ? " needs-review" : ""}">
        <div class="cart-item-media">
          ${
            c.image
              ? `<img src="${escHtml(c.image)}" alt="${escHtml(c.name)}" class="cart-item-img">`
              : `<div class="cart-item-emoji"><span class="material-symbols-rounded">category</span></div>`
          }
        </div>
        <div class="cart-item-main">
          <div class="cart-item-topline">
            <div class="cart-item-name">${escHtml(c.name)}</div>
            <span class="cart-item-type">${typeLabel}</span>
          </div>
          ${variant ? `<div class="cart-item-meta">${escHtml(variant)}</div>` : ""}
          ${isEventService && c.category ? `<div class="cart-item-meta">${escHtml(normalizeServiceCategoryName(c.category))}</div>` : ""}
          <div class="cart-item-meta">${isEventService ? "Configured for this booking" : stockText ? escHtml(stockText) : escHtml(c.price_unit || "")}</div>
          ${isEventService ? renderStructuredCartSummary(c) : ""}
          ${renderCustomizationDraftSummary(c)}
          ${c.service_review_required ? `<div class="cart-service-review" role="status"><span class="material-symbols-rounded" aria-hidden="true">rate_review</span><span><strong>Needs review.</strong> ${escHtml(c.service_review_message || "Reconfigure this service before checkout.")}</span></div>` : ""}
          ${atMax ? `<div class="cart-item-stock-limit">Maximum stock reached</div>` : ``}
        </div>
        <div class="cart-item-price">
          <span>Unit ${formatPesoHtml(unitPrice)}</span>
          ${isEventService ? "" : `<span>Quantity ${qty}</span>`}
          <strong>${formatPesoHtml(subtotal)}</strong>
        </div>
        <div class="cart-item-actions">
          ${isEventService ? "" : `<div class="qty-ctrl">
          <button type="button" class="qty-btn" data-csp-click="changeQty" data-csp-arg-0="${c.id}" data-csp-arg-0-kind="string" data-csp-arg-1="-1" data-csp-arg-1-kind="number" aria-label="Decrease quantity"><span class="material-symbols-rounded">remove</span></button>

          <input
            type="number"
            class="qty-val cart-qty-input js-cart-qty-input"
            min="1"
            max="${Number.isFinite(getCartItemLimit(c)) ? getCartItemLimit(c) : ""}"
            value="${c.qty}"
            data-cart-id="${escHtml(c.id)}"
            aria-label="Quantity for ${escHtml(c.name)}"
          >

          <button type="button" class="qty-btn" data-csp-click="changeQty" data-csp-arg-0="${c.id}" data-csp-arg-0-kind="string" data-csp-arg-1="1" data-csp-arg-1-kind="number" aria-label="Increase quantity"><span class="material-symbols-rounded">add</span></button>
        </div>`}
          ${hasEditableOptions ? `<button type="button" class="cart-edit js-summary-edit-item" data-cart-id="${escHtml(c.id)}">${getCartEditActionLabel(c)}</button>` : ""}
          <button type="button" class="cart-remove" data-csp-click="removeFromCart" data-csp-arg-0="${c.id}" data-csp-arg-0-kind="string" aria-label="Remove ${escHtml(c.name)} from cart">
            <span class="material-symbols-rounded">close</span>
          </button>
        </div>
      </div>
    `;
  };

  const standaloneServices = composition.serviceItems;
  const eventAddons = composition.eventAddonItems;
  const bookingGroups = [
    composition.rentalItems.length ? `<div class="cart-item-subgroup"><h5>Rentals</h5>${composition.rentalItems.map(renderCartItem).join("")}</div>` : "",
    standaloneServices.length ? `<div class="cart-item-subgroup"><h5>Services</h5>${standaloneServices.map(renderCartItem).join("")}</div>` : "",
    eventAddons.length ? `<div class="cart-item-subgroup"><h5>Event Add-ons</h5>${eventAddons.map(renderCartItem).join("")}</div>` : ""
  ].filter(Boolean).join("");
  const cartSections = [
    bookingGroups ? `<section class="cart-item-group"><h4>Booking Items</h4>${bookingGroups}</section>` : "",
    composition.saleItems.length ? `<section class="cart-item-group"><h4>Shop Items</h4>${composition.saleItems.map(renderCartItem).join("")}</section>` : ""
  ].filter(Boolean);

  list.innerHTML = cartSections.join('');

  if (footer) {
    footer.hidden = false;
    const s = document.getElementById('cart-subtotal');
    if (s) s.textContent = formatPesoText(sub);
    const bookingSubtotal = getBookingCartSubtotal(composition.bookingItems);
    const shopSubtotal = getBookingCartSubtotal(composition.saleItems);
    const bookingRow = document.getElementById("cart-booking-subtotal-row");
    const shopRow = document.getElementById("cart-shop-subtotal-row");
    if (bookingRow) bookingRow.hidden = !authenticatedCart || !composition.hasBookingItems;
    if (shopRow) shopRow.hidden = !authenticatedCart || !composition.hasSaleItems;
    document.getElementById("cart-booking-subtotal")?.replaceChildren(document.createTextNode(formatPesoText(bookingSubtotal)));
    document.getElementById("cart-shop-subtotal")?.replaceChildren(document.createTextNode(formatPesoText(shopSubtotal)));

    const proceedBtn = document.getElementById('cart-checkout-btn');
    const mixedCheckout = document.getElementById("cart-mixed-checkout");
    const isMixed = composition.mode === "combined";
    const rentalOnly = composition.hasRentals && composition.bookingLineCount === composition.rentalItems.length && !composition.hasSaleItems;
    const totalLabel = footer.querySelector(".cart-total-label");
    const clearLabel = footer.querySelector(".cart-clear-btn span:last-child");
    if (totalLabel) totalLabel.textContent = rentalOnly ? "Estimated Rental Total" : "Estimated Total";
    if (clearLabel) clearLabel.textContent = rentalOnly ? "Clear Rental Cart" : "Clear Cart";
    if (mixedCheckout) mixedCheckout.hidden = !isMixed;
    if (proceedBtn) {
      const isValid = await validateCartBeforeCheckout(false, { refreshStock: !stockAlreadyRefreshed });
      proceedBtn.hidden = false;
      proceedBtn.disabled = !isValid;
    }
  }
}

async function toggleCart() {
  const cart = document.getElementById("cart-sidebar");
  if (cart?.classList.contains("open")) {
    closeCartPanel();
    return;
  }
  await openCartPanel();
}

function getCartTotal() {
  return (getCartDisplayItems(DB.cart()) || []).reduce((sum, item) => {
    return sum + (Number(item.price || 0) * Number(item.qty || 0));
  }, 0);
}

function syncCartTriggerState(isOpen) {
  document.querySelectorAll('.cart-btn[aria-controls="cart-sidebar"]').forEach(button => {
    button.setAttribute('aria-expanded', String(Boolean(isOpen)));
    button.setAttribute('aria-label', isOpen ? 'Close cart' : 'Open cart');
  });
}

async function openCartPanel() {
  const cart = document.getElementById("cart-sidebar");
  document.getElementById("cart-overlay")?.classList.add("open");
  activateCustomerDialog(cart, cart?.querySelector(".cart-close-btn"));
  syncCartTriggerState(true);
  syncTransactionalChatbotVisibility();
  await refreshCartStockState();
  await updateCartUI({ stockAlreadyRefreshed: true });
}

function closeCartPanel() {
  deactivateCustomerDialog(document.getElementById("cart-sidebar"));
  document.getElementById("cart-overlay")?.classList.remove("open");
  syncCartTriggerState(false);
  syncTransactionalChatbotVisibility();
}
