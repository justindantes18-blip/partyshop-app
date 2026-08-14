function handleGuestSearch(q){if(q.length>0){showSection('guest','products');filterGuestProducts(q);}}

function parseInventoryOptions(value) {
  return String(value || "")
    .split(",")
    .map(v => v.trim())
    .filter(Boolean);
}

function getInventoryTypeLabel(type) {
  const itemType = String(type || "for_sale").toLowerCase();

  if (itemType === "for_rent") return "For Rent";
  if (itemType === "event_addon") return "Event Add-on";
  return "For Sale";
}

function getInventoryTypeClass(type) {
  const itemType = String(type || "for_sale").toLowerCase();

  if (itemType === "for_rent") return "for-rent";
  if (itemType === "event_addon") return "event-addon";
  return "for-sale";
}

const SERVICE_CATEGORY_KEYWORDS = [
  "catering",
  "photography",
  "host",
  "emcee",
  "clown",
  "magician",
  "mascot",
  "sound operator",
  "lights operator",
  "styling"
];

function isServiceCatalogItem(item = {}) {
  const category = String(item.category || "").toLowerCase();
  const itemType = String(item.item_type || "").toLowerCase();

  return (
    itemType === "service" ||
    itemType === "event_service" ||
    itemType === "event_addon" ||
    SERVICE_CATEGORY_KEYWORDS.some(keyword =>
      category.includes(keyword)
    )
  );
}

function isShopCatalogItem(item = {}) {
  return String(item.item_type || "for_sale").toLowerCase() === "for_sale";
}

function isRentalCatalogItem(item = {}) {
  return String(item.item_type || "").toLowerCase() === "for_rent";
}

function isPhysicalCatalogItem(item = {}) {
  return isShopCatalogItem(item);
}

function isCateringCatalogItem(item = {}) {
  return normalizeServiceCategoryName(item.category || item.host_selection?.category || "") === "Catering";
}

function isPhotographyCatalogItem(item = {}) {
  return normalizeServiceCategoryName(item.category || "") === "Photography & Video";
}

function normalizeServiceCatalogItem(service = {}) {
  return {
    ...service,
    id: Number(service.id || service.service_id || 0),
    service_name: service.service_name || service.name || "Event Service",
    name: service.service_name || service.name || "Event Service",
    item_name: service.service_name || service.name || "Event Service",
    price: Number(service.price || 0),
    price_unit: service.price_unit || "per service",
    serving_styles: Array.isArray(service.serving_styles) ? service.serving_styles : [],
    dishes: Array.isArray(service.dishes) ? service.dishes : [],
    coverage_types: Array.isArray(service.coverage_types) ? service.coverage_types : [],
    deliverables: Array.isArray(service.deliverables) ? service.deliverables : [],
    option_groups: Array.isArray(service.option_groups) ? service.option_groups.map(group => ({ ...group, options: Array.isArray(group.options) ? group.options : [] })) : [],
    item_type: "event_service"
  };
}

const CATERING_DETAILS_START = "[CATERING_DETAILS]";
const CATERING_DETAILS_END = "[/CATERING_DETAILS]";

function parseCateringDescription(description = "") {
  const raw = String(description || "");
  const start = raw.indexOf(CATERING_DETAILS_START);
  const end = raw.indexOf(CATERING_DETAILS_END);

  if (start === -1 || end === -1 || end <= start) {
    return { publicDescription: raw.trim(), details: {} };
  }

  const publicDescription = (raw.slice(0, start) + raw.slice(end + CATERING_DETAILS_END.length)).trim();
  const jsonText = raw.slice(start + CATERING_DETAILS_START.length, end).trim();

  try {
    return { publicDescription, details: JSON.parse(jsonText) || {} };
  } catch {
    return { publicDescription, details: {} };
  }
}

function formatServiceDetailCount(value, singular, plural = `${singular}s`) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value || "");
  return `${number} ${number === 1 ? singular : plural}`;
}

function renderServiceDetailCard(icon, label, value, { wide = false, html = false } = {}) {
  if (value == null || value === "") return "";
  return `<div class="service-detail-card${wide ? " service-detail-card--wide" : ""}"><span class="material-symbols-rounded service-detail-card-icon" aria-hidden="true">${escHtml(icon)}</span><div><strong>${escHtml(label)}</strong>${html ? value : `<span>${escHtml(value)}</span>`}</div></div>`;
}

function decorateServiceDetailRows(rows = [], icons = {}) {
  return rows.map(row => {
    if (row.includes("service-detail-card-icon")) return row;
    const label = row.match(/<strong>([^<]+)<\/strong>/)?.[1] || "";
    const icon = icons[label] || "info";
    const wide = /detail-block/.test(row) ? " service-detail-card--wide" : "";
    const withClass = /^<div class=/.test(row)
      ? row.replace(/^<div class="([^"]*)">/, `<div class="$1 service-detail-card${wide}">`)
      : row.replace(/^<div>/, `<div class="service-detail-card${wide}">`);
    return withClass.replace(/<strong>([^<]+)<\/strong>/, `<span class="material-symbols-rounded service-detail-card-icon" aria-hidden="true">${escHtml(icon)}</span><strong>$1</strong>`);
  });
}

function getAvailableCateringDishes(service = {}) {
  const legacy = parseCateringDescription(service.description || "").details || {};
  return Array.isArray(service.dishes) && service.dishes.length
    ? service.dishes.filter(dish => normalize(dish.status) === "available")
    : String(legacy.menu_inclusions || "").split(/\r?\n|,/).map(dish_name => ({ dish_name: dish_name.trim(), status: "available" })).filter(dish => dish.dish_name);
}

function parseCustomerCateringInclusions(value = "") {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value || "{}") : value || {};
    if (Number(parsed.version) !== 1 || !Array.isArray(parsed.staff) || !Array.isArray(parsed.materials)) return { staff: [], materials: [] };
    const clean = entries => entries.filter(item => item && String(item.label || "").trim()).map(item => ({ key: String(item.key || ""), label: String(item.label || "").trim(), quantity: Number(item.quantity || 0), unit: String(item.unit || "").trim() }));
    return { staff: clean(parsed.staff), materials: clean(parsed.materials) };
  } catch {
    return { staff: [], materials: [] };
  }
}

function renderCustomerCateringInclusionList(entries = []) {
  return `<div class="service-catering-inclusion-list">${entries.map(item => {
    const isNone = item.key === "no_staff" || item.key === "no_materials";
    const quantity = isNone ? "" : `${Math.max(1, Number(item.quantity || 1))} `;
    const unit = item.unit && item.unit !== "pieces" ? ` · ${item.unit}` : "";
    return `<span><span class="material-symbols-rounded" aria-hidden="true">check_circle</span>${escHtml(`${quantity}${item.label}${unit}`)}</span>`;
  }).join("")}</div>`;
}

function renderCateringDetails(service = {}) {
  const legacy = parseCateringDescription(service.description || "").details || {};
  const styles = Array.isArray(service.serving_styles) && service.serving_styles.length
    ? service.serving_styles.filter(style => normalize(style.status) === "active")
    : String(legacy.serving_style || "").split(",").map(style_name => ({ style_name: style_name.trim(), status: "active" })).filter(style => style.style_name);
  const dishes = getAvailableCateringDishes(service);
  const minPax = service.min_pax ?? legacy.minimum_pax;
  const maxPax = service.max_pax ?? legacy.maximum_pax;
  const dishesIncluded = service.dishes_included ?? legacy.dishes_included;
  const inclusions = parseCustomerCateringInclusions(service.included_staff_materials || "");
  const availableDishCount = dishes.length;

  if (dishesIncluded && Number(dishesIncluded) > availableDishCount && Array.isArray(service.dishes)) {
    console.warn("Catering service dish count mismatch", service.id, dishesIncluded, availableDishCount);
  }

  const rows = [
    minPax || maxPax ? renderServiceDetailCard("groups", "Pax Range", `${minPax || "0"} - ${maxPax || "No maximum"}`) : "",
    dishesIncluded ? renderServiceDetailCard("restaurant_menu", "Dishes Included", formatServiceDetailCount(dishesIncluded, "dish", "dishes")) : "",
    styles.length ? renderServiceDetailCard("room_service", "Available Serving Styles", `<div class="service-catering-chips">${styles.map(style => `<span class="service-catering-chip">${escHtml(style.style_name || style.name || "Serving style")}</span>`).join("")}</div>`, { wide: true, html: true }) : "",
    inclusions.staff.length ? renderServiceDetailCard("groups", "Included Staff", renderCustomerCateringInclusionList(inclusions.staff), { wide: true, html: true }) : "",
    inclusions.materials.length ? renderServiceDetailCard("inventory_2", "Included Materials", renderCustomerCateringInclusionList(inclusions.materials), { wide: true, html: true }) : ""
  ].filter(Boolean);

  return rows.length ? `<div class="service-catering-details">${rows.join("")}</div>` : "";
}

function renderCateringMenuPreview(service = {}) {
  const dishes = getAvailableCateringDishes(service);
  if (!dishes.length) return "";
  const imageDishes = dishes.filter(dish => String(dish.image || "").trim());
  return `<section class="service-menu-preview"><div class="service-menu-preview-head"><div><h3>Menu Preview</h3><p>View the dishes available for this Catering service.</p></div><div class="service-menu-preview-actions" hidden><button type="button" class="icon-button js-service-menu-prev" aria-label="Previous dishes"><span class="material-symbols-rounded">chevron_left</span></button><button type="button" class="icon-button js-service-menu-next" aria-label="Next dishes"><span class="material-symbols-rounded">chevron_right</span></button></div></div><div class="service-menu-preview-track customer-inner-scroll" data-service-menu-track>${dishes.map(dish => { const imageIndex = imageDishes.indexOf(dish); return `<article class="service-menu-card">${dish.image ? `<button type="button" class="service-menu-card-image js-open-dish-image-preview" data-dish-image-index="${imageIndex}" aria-label="Preview ${escHtml(dish.dish_name || "dish")}"><img src="${escHtml(dish.image)}" alt="${escHtml(dish.dish_name || "Dish")}" loading="lazy"></button>` : `<div class="service-menu-card-image service-menu-card-placeholder"><span class="material-symbols-rounded">restaurant</span></div>`}<div class="service-menu-card-copy"><strong>${escHtml(dish.dish_name || "Dish")}</strong>${dish.dish_category ? `<small>${escHtml(dish.dish_category)}</small>` : ""}${dish.description ? `<p>${escHtml(dish.description)}</p>` : ""}</div></article>`; }).join("")}</div></section>`;
}

function renderPhotographyDetails(service = {}) {
  const activeCoverage = (service.coverage_types || []).filter(item => normalize(item.status || "active") === "active");
  const activeDeliverables = (service.deliverables || []).filter(item => normalize(item.status || "active") === "active");
  const range = (min, max, suffix = "") => min != null || max != null ? `${min ?? "0"}${max != null ? `-${max}` : "+"}${suffix}` : "";
  const rows = [
    range(service.min_coverage_hours, service.max_coverage_hours, " hours") ? `<div><strong>Coverage</strong><span>${escHtml(range(service.min_coverage_hours, service.max_coverage_hours, " hours"))}</span></div>` : "",
    service.photographer_count != null || service.videographer_count != null ? `<div><strong>Team</strong><span>${escHtml(service.photographer_count || 0)} photographers · ${escHtml(service.videographer_count || 0)} videographers</span></div>` : "",
    range(service.edited_photos_min, service.edited_photos_max, " photos") ? `<div><strong>Edited Photos</strong><span>${escHtml(range(service.edited_photos_min, service.edited_photos_max, " photos"))}</span></div>` : "",
    range(service.highlight_video_minutes_min, service.highlight_video_minutes_max, " minutes") ? `<div><strong>Highlight Video</strong><span>${escHtml(range(service.highlight_video_minutes_min, service.highlight_video_minutes_max, " minutes"))}</span></div>` : "",
    range(service.turnaround_days_min, service.turnaround_days_max, " days") ? `<div><strong>Turnaround</strong><span>${escHtml(range(service.turnaround_days_min, service.turnaround_days_max, " days"))}</span></div>` : "",
    service.overtime_rate != null ? `<div><strong>Overtime</strong><span>${formatPesoHtml(service.overtime_rate)} / hour</span></div>` : "",
    service.location_limit ? `<div><strong>Location</strong><span>${escHtml(service.location_limit)}</span></div>` : "",
    service.transportation_policy ? `<div class="service-photography-detail-block"><strong>Transportation</strong><span>${escHtml(service.transportation_policy)}</span></div>` : "",
    activeCoverage.length ? `<div class="service-photography-detail-block"><strong>Coverage Types</strong><div class="service-photography-chips">${activeCoverage.map(item => `<span>${escHtml(item.coverage_name)}</span>`).join("")}</div></div>` : "",
    activeDeliverables.length ? `<div class="service-photography-detail-block"><strong>Deliverables</strong><div class="service-photography-deliverables">${activeDeliverables.map(item => `<span>${escHtml(item.deliverable_name)}${item.is_optional_addon ? ` · add-on ${formatPesoHtml(item.addon_price || 0)}` : ""}</span>`).join("")}</div></div>` : ""
  ].filter(Boolean);
  const detailRows = decorateServiceDetailRows(rows, { Coverage: "schedule", Team: "groups", "Edited Photos": "photo_library", "Highlight Video": "movie", Turnaround: "event_available", Overtime: "payments", Location: "location_on", Transportation: "local_shipping", "Coverage Types": "schedule", Deliverables: "inventory_2" });
  return detailRows.length ? `<div class="service-photography-details">${detailRows.join("")}</div>` : "";
}

function isHostCatalogItem(item = {}) {
  return normalizeServiceCategoryName(item.category || item.service_name || item.item_name) === "Host / Emcee";
}

function isClownMagicianCatalogItem(item = {}) {
  return normalizeServiceCategoryName(item.category || item.service_name || item.item_name) === "Clown / Magician";
}

function isSoundOperatorCatalogItem(item = {}) {
  return normalizeServiceCategoryName(item.category || item.service_name || item.item_name) === "Sound Operator";
}

function isLightOperatorCatalogItem(item = {}) {
  return normalizeServiceCategoryName(item.category || item.service_name || item.item_name) === "Light Operator";
}

function isOperatorCatalogItem(item = {}) {
  return isSoundOperatorCatalogItem(item) || isLightOperatorCatalogItem(item);
}

function operatorCustomerConfig(item = {}) {
  if (isSoundOperatorCatalogItem(item)) return {
    category: "Sound Operator", key: "sound_operator", icon: "graphic_eq", requestKey: "special_sound_requests", requestLabel: "Sound Operator Request", notesTitle: "Sound Notes and Venue Reference",
    notesDescription: "Optionally share technical instructions or upload an image of the venue, stage, or sound setup area.", messageLabel: "Message to the Sound Operator", messagePlaceholder: "Share the venue size, program requirements, microphone needs, preferred speaker placement, or other sound instructions.", imageLabel: "Optional Venue or Setup Image"
  };
  if (isLightOperatorCatalogItem(item)) return {
    category: "Light Operator", key: "light_operator", icon: "light_mode", requestKey: "special_lighting_requests", requestLabel: "Light Operator Request", notesTitle: "Lighting Notes and Venue Reference",
    notesDescription: "Optionally share lighting instructions or upload an image of the venue, stage, or preferred lighting setup.", messageLabel: "Message to the Light Operator", messagePlaceholder: "Share the venue setup, preferred lighting mood, stage arrangement, important program moments, or other lighting instructions.", imageLabel: "Optional Venue or Lighting Reference"
  };
  return null;
}

function parseServiceCustomerOptionsSchema(service = {}) {
  const raw = service.customer_options_schema;
  if (raw && typeof raw === "object") return raw;
  try { return raw ? JSON.parse(raw) : {}; } catch (error) { console.error("Invalid service customer options:", error); return {}; }
}

function renderHostDetails(service = {}) {
  const groups = (service.option_groups || []).filter(group => normalize(group.status) === "active" && !["special program requests", "supported event types"].includes(normalize(group.group_name))).map(group => ({ ...group, options: (group.options || []).filter(option => normalize(option.status) === "active") })).filter(group => group.options.length);
  const range = service.min_coverage_hours != null || service.max_coverage_hours != null ? `${service.min_coverage_hours ?? "0"}-${service.max_coverage_hours ?? "0"} hours` : "";
  const options = groups.map(group => `<div class="service-host-detail-block service-detail-card service-detail-card--wide"><span class="material-symbols-rounded service-detail-card-icon" aria-hidden="true">tune</span><strong>${escHtml(group.group_name)}</strong><div class="service-host-chips">${group.options.map(option => `<span>${escHtml(option.option_name)}${option.is_optional_addon ? ` + ${formatPesoHtml(option.addon_price || 0)}` : ""}</span>`).join("")}</div></div>`).join("");
  const rows = [range ? `<div><strong>Hosting Duration</strong><span>${escHtml(range)}</span></div>` : "", service.personnel_count != null ? `<div><strong>Hosts</strong><span>${escHtml(service.personnel_count)}</span></div>` : "", service.max_audience != null ? `<div><strong>Maximum Audience</strong><span>Up to ${escHtml(service.max_audience)} guests</span></div>` : "", service.program_assistance_included ? `<div><strong>Program Assistance</strong><span>Included</span></div>` : "", service.sound_system_required ? `<div><strong>Sound System</strong><span>Required</span></div>` : "", service.overtime_rate != null ? `<div><strong>Overtime Rate</strong><span>${formatPesoHtml(service.overtime_rate)} / hour</span></div>` : "", service.location_limit ? `<div><strong>Location Limit</strong><span>${escHtml(service.location_limit)}</span></div>` : "", service.transportation_policy ? `<div><strong>Transportation</strong><span>${escHtml(service.transportation_policy)}</span></div>` : "", service.venue_requirements ? `<div><strong>Venue Requirements</strong><span>${escHtml(service.venue_requirements)}</span></div>` : "", service.equipment_notes ? `<div><strong>Equipment Notes</strong><span>${escHtml(service.equipment_notes)}</span></div>` : "", service.requires_reference_image ? `<div class="service-host-detail-block"><strong>${escHtml(service.reference_image_label || "Reference upload")}</strong><span>${escHtml(service.reference_image_help_text || "Please upload a helpful hosting reference.")}</span></div>` : "", options].filter(Boolean);
  const detailRows = decorateServiceDetailRows(rows, { "Hosting Duration": "schedule", Hosts: "groups", "Maximum Audience": "groups", "Program Assistance": "fact_check", "Sound System": "speaker", "Overtime Rate": "payments", "Location Limit": "location_on", Transportation: "local_shipping", "Venue Requirements": "domain", "Equipment Notes": "inventory_2" });
  return detailRows.length ? `<div class="service-host-details"><div class="service-host-detail-grid">${detailRows.join("")}</div></div>` : "";
}

function updateHostPriceSummary(service = {}) {
  const summary = document.querySelector("[data-host-price-summary]");
  if (!summary) return;
  const isClown = isClownMagicianCatalogItem(service);
  const operatorConfig = operatorCustomerConfig(service);
  const isDirectStructuredService = isClown || Boolean(operatorConfig);
  const addonTotal = isDirectStructuredService ? 0 : [...document.querySelectorAll("[data-host-option-id]:checked")].reduce((sum, input) => {
    const option = (service.option_groups || []).flatMap(group => group.options || []).find(row => Number(row.id) === Number(input.dataset.hostOptionId));
    return sum + (option?.is_optional_addon && !option?.is_included ? Number(option.addon_price || 0) : 0);
  }, 0);
  summary.innerHTML = isDirectStructuredService
    ? `<span>Base service <strong>${formatPesoHtml(service.price || 0)}</strong></span><b>Service subtotal <strong>${formatPesoHtml(service.price || 0)}</strong></b>`
    : `<span>Base service <strong>${formatPesoHtml(service.price || 0)}</strong></span><span>Selected add-ons <strong>${formatPesoHtml(addonTotal)}</strong></span><b>Host subtotal <strong>${formatPesoHtml(Number(service.price || 0) + addonTotal)}</strong></b>`;
  const requestSummary = document.querySelector("[data-host-request-summary]");
  const request = document.querySelector("[data-host-notes]")?.value || "";
  if (requestSummary) {
    requestSummary.hidden = !request.trim();
    requestSummary.innerHTML = request.trim() ? `<strong>${isClown ? "Clown / Magician Request" : operatorConfig?.requestLabel || "Special Hosting Requests"}</strong><p>${escHtml(request)}</p>` : "";
  }
}

function enhanceHostSpecialRequestField() {
  const notes = document.querySelector("[data-host-notes]");
  if (!notes || notes.dataset.specialRequestReady === "1") return;
  notes.dataset.specialRequestReady = "1";
  notes.addEventListener("input", () => updateHostPriceSummary(productDetailState.item || {}));
  updateHostPriceSummary(productDetailState.item || {});
}

function hostReferenceFileError(file) {
  if (!file) return "";
  if (!file.type || !file.type.startsWith("image/")) return "Please choose an image file.";
  if (file.size > 5 * 1024 * 1024) return "The selected image must be 5 MB or smaller.";
  return "";
}

function previewHostReference(input) {
  const preview = document.querySelector("[data-host-reference-preview]");
  const chooseLabel = document.querySelector("[data-host-reference-choose-label]");
  const actions = document.querySelector("[data-host-reference-actions]");
  const file = input?.files?.[0];
  if (!preview) return;
  if (!file) {
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
    preview.textContent = "No reference image selected.";
    preview.hidden = preview.dataset.emptyHidden === "true";
    if (chooseLabel) chooseLabel.textContent = chooseLabel.dataset.emptyLabel || "Choose Image";
    if (actions) actions.hidden = true;
    return;
  }
  const validationError = hostReferenceFileError(file);
  if (validationError) {
    input.value = "";
    showToast("error", validationError);
    previewHostReference(input);
    return;
  }
  productDetailState.referenceCleared = false;
  if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
  const url = URL.createObjectURL(file);
  preview.innerHTML = `<img src="${escHtml(url)}" alt="${escHtml(file.name)}"><span>${escHtml(file.name)}</span>`;
  preview.dataset.objectUrl = url;
  preview.hidden = false;
  if (chooseLabel) chooseLabel.textContent = "Replace Image";
  if (actions) actions.hidden = false;
}

function clearHostReference() {
  const input = document.querySelector("[data-host-reference]");
  const preview = document.querySelector("[data-host-reference-preview]");
  if (input) input.value = "";
  if (preview?.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
  if (preview) delete preview.dataset.objectUrl;
  hostReferenceFiles.delete(Number(productDetailState.item?.id || 0));
  productDetailState.referenceCleared = true;
  previewHostReference(input);
}

function renderHostBookingGroup(group, selection) {
  const groupKey = normalize(group.group_name);
  const isHostingStyle = groupKey === "hosting styles";
  const isLanguage = groupKey === "languages";
  const inputType = isHostingStyle || isLanguage ? "radio" : group.selection_mode === "single" ? "radio" : "checkbox";
  const heading = isHostingStyle ? "Preferred Hosting Style" : isLanguage ? "Preferred Language" : group.group_name;
  const description = isHostingStyle ? "Choose how you want the Host / Emcee to conduct your event." : isLanguage ? "Choose one preferred language for your event." : group.description;
  const required = isHostingStyle || isLanguage || Number(group.is_required || 0) === 1;
  return `<fieldset class="product-detail-option-block${isHostingStyle ? " host-preferred-style-group" : ""}"><legend>${escHtml(heading)}${required ? ` <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>` : ""}</legend>${description ? `<p>${escHtml(description)}</p>` : ""}${group.options.map(option => { const selected = selection.groups[group.id]?.includes(Number(option.id)); const customChoice = isHostingStyle && normalize(option.option_name) === "custom style" || isLanguage && normalize(option.option_name) === "custom language"; return `<label class="product-detail-host-option"><input type="${inputType}" name="host-group-${Number(group.id)}" value="${Number(option.id)}" data-host-group-id="${Number(group.id)}" data-host-option-id="${Number(option.id)}" data-csp-change="syncHostChoice" data-csp-arg-0="" data-csp-arg-0-kind="element" ${selected ? "checked" : ""}><span>${escHtml(option.option_name)}</span>${option.is_optional_addon && !option.is_included ? `<strong>${formatPesoHtml(option.addon_price || 0)}</strong>` : isHostingStyle || isLanguage ? "" : `<small class="host-included-badge">Included</small>`}</label>${customChoice ? `<div class="host-custom-choice-field" data-host-custom-choice-field="${Number(option.id)}"${selected ? "" : " hidden"}><label><span>${isHostingStyle ? "Describe Your Preferred Hosting Style" : "Describe Your Preferred Language"} <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></span><textarea data-host-custom-choice-input placeholder="${isHostingStyle ? "Describe the hosting approach you prefer." : "Describe the language you prefer."}"${selected ? " required" : ""}></textarea></label></div>` : ""}`; }).join("")}</fieldset>`;
}

function toggleHostCustomChoice(input) {
  const block = input?.closest("fieldset");
  block?.querySelectorAll("[data-host-custom-choice-field]").forEach(field => {
    const active = field.dataset.hostCustomChoiceField === input.dataset.hostOptionId && input.checked;
    field.hidden = !active;
    const textarea = field.querySelector("[data-host-custom-choice-input]");
    if (textarea) textarea.required = active;
    if (active) textarea?.focus();
  });
}

function renderHostBookingConfiguration(service = {}) {
  const groups = (Array.isArray(service.option_groups) ? service.option_groups : []).filter(group => { if (!group || typeof group !== "object") { console.error("Invalid Host / Emcee option group:", group); return false; } return normalize(group.status) === "active" && !["special program requests", "supported event types"].includes(normalize(group.group_name)); }).map(group => ({ ...group, options: (Array.isArray(group.options) ? group.options : []).filter(option => { if (!option || typeof option !== "object") { console.error("Invalid Host / Emcee option:", { groupId: group.id, option }); return false; } return normalize(option.status) === "active"; }) })).filter(group => group.options.length);
  const durationRange = CustomerUiUtils.getDurationRange({
    minimum: service.min_coverage_hours,
    maximum: service.max_coverage_hours
  });
  const minHours = durationRange.minimum || 1;
  const maxHours = durationRange.maximum;
  const selection = productDetailState.hostSelection || { groups: {}, duration_hours: "", notes: "" };
  return `<section class="product-detail-host-config"><div class="product-detail-section-head"><div><strong>Configure this Host / Emcee service</strong><p>Choose your preferred hosting style, language, and any additional customer options before continuing.</p></div></div><div class="product-detail-host-groups">${groups.map(group => renderHostBookingGroup(group, selection)).join("")}<div class="host-booking-details service-duration-field"><h4>Booking Details</h4><label><span class="field-label-text">Requested Hosting Duration <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></span><span class="input-with-unit"><input type="number" min="${minHours}"${maxHours != null ? ` max="${maxHours}"` : ""} step="1" value="${escHtml(selection.duration_hours || minHours)}" data-host-duration><span>hours</span></span>${durationRange.text ? `<small class="service-duration-range">${escHtml(durationRange.text)}</small>` : ""}</label></div><section class="host-booking-details host-program-reference-section"><div class="clown-reference-heading"><div><h4>Program Notes and Reference</h4><p>Optionally share hosting instructions or upload a program flow image to help the Host / Emcee prepare.</p></div><span class="optional-field-badge">Optional</span></div><label><span class="field-label-text">Message to the Host</span><textarea rows="4" data-host-notes maxlength="1000" placeholder="Tell us about your program flow, important announcements, games, names to mention, preferred approach, or other instructions for the host.">${escHtml(selection.notes || "")}</textarea></label><div class="host-reference-upload clown-optional-reference"><div class="clown-upload-label"><strong>Optional Program Flow or Event Reference</strong><span>Optional</span></div><label class="custom-item-upload"><span class="material-symbols-rounded">upload_file</span><span class="custom-item-upload-copy"><strong data-host-reference-choose-label data-empty-label="Choose Optional Image">Choose Optional Image</strong><small>Upload an image only when it helps explain the program flow or event reference. You may continue without an image.</small></span><input type="file" accept="image/*" data-host-reference data-csp-change="previewHostReference" data-csp-arg-0="" data-csp-arg-0-kind="element" hidden></label><div class="host-reference-preview" data-host-reference-preview data-empty-hidden="true" hidden>No reference image selected.</div><div class="clown-reference-actions" data-host-reference-actions hidden><button type="button" class="row-action danger" data-csp-click="clearHostReference">Remove Image</button></div></div><div class="host-booking-request-summary" data-host-request-summary hidden></div></section><div class="host-price-summary" data-host-price-summary><span>Base service <strong>${formatPesoHtml(service.price || 0)}</strong></span><span>Selected add-ons <strong>${formatPesoHtml(0)}</strong></span><b>Host subtotal <strong>${formatPesoHtml(service.price || 0)}</strong></b></div></div></section>`;
}

function renderClownDetails(service = {}) {
  const details = parseServiceCustomerOptionsSchema(service).performance_details || {};
  const rows = [
    details.base_duration_hours ? `<div><strong>Base Performance Duration</strong><span>${escHtml(formatServiceDetailCount(details.base_duration_hours, "hour"))}</span></div>` : "",
    details.performers_included ? `<div><strong>Performers Included</strong><span>${escHtml(details.performers_included)}</span></div>` : "",
    details.main_performer_type ? `<div><strong>Main Performer</strong><span>${escHtml(details.main_performer_type)}</span></div>` : "",
    details.recommended_audience ? `<div><strong>Recommended Audience</strong><span>${escHtml(details.recommended_audience)}</span></div>` : "",
    details.minimum_performance_space ? `<div><strong>Performance Space</strong><span>${escHtml(details.minimum_performance_space)}</span></div>` : "",
    details.sound_microphone_requirement ? `<div><strong>Sound / Microphone</strong><span>${escHtml(details.sound_microphone_requirement)}</span></div>` : "",
    details.venue_suitability ? `<div><strong>Venue Suitability</strong><span>${escHtml(details.venue_suitability)}</span></div>` : "",
    details.transportation_policy ? `<div><strong>Transportation</strong><span>${escHtml(details.transportation_policy)}</span></div>` : "",
    details.out_of_area_charge != null ? `<div><strong>Out-of-Area Charge</strong><span>${formatPesoHtml(details.out_of_area_charge)}</span></div>` : "",
    details.overtime_rate != null ? `<div><strong>Overtime Rate</strong><span>${formatPesoHtml(details.overtime_rate)} per hour</span></div>` : "",
    `<div class="service-host-detail-block clown-event-availability"><strong>Event Availability</strong><span><b>Kids’ Birthday Events Only</b><small>This service is intended for children’s birthday parties and kid-focused birthday celebrations.</small></span></div>`
  ].filter(Boolean);
  const detailRows = decorateServiceDetailRows(rows, { "Base Performance Duration": "schedule", "Performers Included": "groups", "Main Performer": "theater_comedy", "Recommended Audience": "groups", "Performance Space": "square_foot", "Sound / Microphone": "mic", "Venue Suitability": "domain", Transportation: "local_shipping", "Out-of-Area Charge": "payments", "Overtime Rate": "payments", "Event Availability": "event_available" });
  return detailRows.length ? `<div class="service-host-details service-clown-details"><div class="service-host-detail-grid">${detailRows.join("")}</div></div>` : "";
}

function renderClownBookingConfiguration(service = {}) {
  try {
    const duration = Number(service.min_coverage_hours || parseServiceCustomerOptionsSchema(service).performance_details?.base_duration_hours || 1);
    const selection = productDetailState.hostSelection || { groups: {}, duration_hours: "", notes: "" };
    return `<section class="product-detail-host-config product-detail-clown-config"><div class="product-detail-section-head"><div><strong>Book this Clown / Magician service</strong><p>Review the performance details and share any event-specific requests before continuing.</p></div></div><div class="product-detail-host-groups"><div class="host-booking-details"><h4>Performance Details</h4><label>Base Performance Duration<input type="text" value="${escHtml(formatServiceDurationValue(duration))}" readonly><input type="hidden" value="${escHtml(duration)}" data-host-duration></label></div><section class="host-booking-details clown-performance-reference-section"><div class="clown-reference-heading"><div><h4>Performance Notes and Reference</h4><p>Optionally share instructions or upload an image to help the performers prepare for the celebration.</p></div><span class="optional-field-badge">Optional</span></div><label><span class="field-label-text">Message to the Performers</span><textarea rows="4" data-host-notes maxlength="1000" placeholder="Share the celebrant's age, party theme, preferred costume, favorite colors, interaction requests, or other instructions.">${escHtml(selection.notes || "")}</textarea></label><div class="host-reference-upload clown-optional-reference"><div class="clown-upload-label"><strong>Optional Theme or Costume Image</strong><span>Optional</span></div><label class="custom-item-upload"><span class="material-symbols-rounded">upload_file</span><span class="custom-item-upload-copy"><strong data-host-reference-choose-label data-empty-label="Choose Optional Image">Choose Optional Image</strong><small>Upload an image only when you have a costume, character, color theme, or show inspiration. You may also continue without an image.</small></span><input type="file" accept="image/*" data-host-reference data-csp-change="previewHostReference" data-csp-arg-0="" data-csp-arg-0-kind="element" hidden></label><div class="host-reference-preview" data-host-reference-preview data-empty-hidden="true" hidden>No reference image selected.</div><div class="clown-reference-actions" data-host-reference-actions hidden><button type="button" class="row-action danger" data-csp-click="clearHostReference">Remove Image</button></div></div><div class="host-booking-request-summary" data-host-request-summary hidden></div></section><div class="host-price-summary" data-host-price-summary><span>Base service <strong>${formatPesoHtml(service.price || 0)}</strong></span><b>Service subtotal <strong>${formatPesoHtml(service.price || 0)}</strong></b></div></div></section>`;
  } catch (error) {
    console.error("Unable to render Clown / Magician options:", error);
    return '<div class="product-detail-option-error">Unable to load the service options. Please try again.</div>';
  }
}

function operatorServiceDetails(service = {}) {
  const config = operatorCustomerConfig(service);
  const schema = parseServiceCustomerOptionsSchema(service);
  return config && schema[config.key] && typeof schema[config.key] === "object" ? schema[config.key] : {};
}

function resolveOperatorChoice(details = {}, fieldName = "", customFieldName = "") {
  const selected = String(details[fieldName] || "").trim();
  if (!selected) return "";
  return ["custom", "custom scope"].includes(normalize(selected)) ? String(details[customFieldName] || "").trim() : selected;
}

function resolveOperatorMultiChoices(details = {}, fieldName = "", customFieldName = "") {
  const source = Array.isArray(details[fieldName]) ? details[fieldName] : String(details[fieldName] || "").split(/\r?\n|,|;/);
  const customValue = String(details[customFieldName] || "").trim();
  return [...new Set(source.map(value => normalize(value) === "custom" ? customValue : String(value || "").trim()).filter(Boolean))];
}

function resolveOperatorDisplayDetails(details = {}, config = {}) {
  const capabilities = details.capabilities && typeof details.capabilities === "object" ? details.capabilities : {};
  const isSound = config.key === "sound_operator";
  const equipmentEnabled = isSound ? capabilities.sound_system_included : capabilities.lighting_equipment_included;
  return {
    duration: details.duration,
    operators_included: details.operators_included,
    setup_time: String(details.setup_time || "").trim(),
    capabilities,
    service_scope: resolveOperatorChoice(details, "service_scope", "custom_scope"),
    transportation_policy: resolveOperatorChoice(details, "transportation_policy", "custom_transportation_policy"),
    power_requirement: resolveOperatorChoice(details, "power_requirement", "custom_power_requirement"),
    minimum_setup_space: resolveOperatorChoice(details, "minimum_setup_space", "custom_minimum_setup_space"),
    rigging_requirement: resolveOperatorChoice(details, "rigging_requirement", "custom_rigging_requirement"),
    speaker_setup: isSound && capabilities.speaker_setup_included ? resolveOperatorChoice(details, "speaker_setup", "custom_speaker_setup") : "",
    console_details: !isSound && capabilities.lighting_console_included ? resolveOperatorChoice(details, "console_details", "custom_console_details") : "",
    stage_lighting_setup: !isSound && capabilities.stage_lighting_included ? resolveOperatorChoice(details, "stage_lighting_setup", "custom_stage_lighting_setup") : "",
    equipment_details: equipmentEnabled ? String(details.equipment_details || "").trim() : "",
    wired_microphones: isSound && capabilities.microphones_included ? Number(details.wired_microphones || 0) : 0,
    wireless_microphones: isSound && capabilities.microphones_included ? Number(details.wireless_microphones || 0) : 0,
    venue_requirements: resolveOperatorMultiChoices(details, "venue_requirements", "custom_venue_requirement"),
    technical_limitations: resolveOperatorMultiChoices(details, "technical_limitations", "custom_technical_limitation"),
    out_of_area_charge: details.out_of_area_charge,
    overtime_rate: details.overtime_rate
  };
}

function renderOperatorValueChips(values = []) {
  return values.length ? `<div class="service-host-chips">${values.map(value => `<span>${escHtml(value)}</span>`).join("")}</div>` : "";
}

function operatorSummaryEntries(details = {}, config = {}) {
  const resolved = resolveOperatorDisplayDetails(details, config);
  return [
    ["Service scope", resolved.service_scope],
    ["Included equipment", resolved.equipment_details],
    ["Microphones", resolved.wired_microphones || resolved.wireless_microphones ? `${resolved.wired_microphones} wired, ${resolved.wireless_microphones} wireless` : ""],
    ["Speaker setup", resolved.speaker_setup],
    ["Console / controller", resolved.console_details],
    ["Stage lighting", resolved.stage_lighting_setup],
    ["Power requirement", resolved.power_requirement],
    ["Setup space", resolved.minimum_setup_space],
    ["Rigging / mounting", resolved.rigging_requirement],
    ["Venue requirements", resolved.venue_requirements.join("; ")],
    ["Technical limitations", resolved.technical_limitations.join("; ")],
    ["Transportation", resolved.transportation_policy]
  ].filter(([, value]) => value);
}

function renderOperatorDetails(service = {}) {
  const config = operatorCustomerConfig(service);
  if (!config) return "";
  const details = resolveOperatorDisplayDetails(operatorServiceDetails(service), config);
  const capabilities = details.capabilities && typeof details.capabilities === "object" ? details.capabilities : {};
  const capabilityLabels = config.key === "sound_operator" ? {
    sound_system_included: "Sound System Included", mixer_included: "Mixer / Audio Console Included", microphones_included: "Microphones Included", speaker_setup_included: "Speaker Setup Included"
  } : {
    lighting_equipment_included: "Lighting Equipment Included", lighting_console_included: "Lighting Console Included", setup_programming_included: "Setup and Programming Included", stage_lighting_included: "Stage Lighting Included"
  };
  const enabledCapabilities = Object.entries(capabilityLabels).filter(([key]) => capabilities[key]).map(([, label]) => label);
  const rows = [
    details.duration != null ? `<div><strong>Base Duration</strong><span>${escHtml(formatServiceDetailCount(details.duration, "hour"))}</span></div>` : "",
    details.operators_included != null ? `<div><strong>Operators Included</strong><span>${escHtml(details.operators_included)}</span></div>` : "",
    details.service_scope ? `<div><strong>Service Scope</strong><span>${escHtml(details.service_scope)}</span></div>` : "",
    details.setup_time ? `<div><strong>Setup Time</strong><span>${escHtml(details.setup_time)}</span></div>` : "",
    enabledCapabilities.length ? `<div class="service-host-detail-block"><strong>Included Capabilities</strong><div class="service-host-chips">${enabledCapabilities.map(label => `<span>${escHtml(label)}</span>`).join("")}</div></div>` : "",
    details.equipment_details ? `<div class="service-host-detail-block"><strong>${config.key === "sound_operator" ? "Included Sound Equipment" : "Included Lighting Equipment"}</strong><span>${escHtml(details.equipment_details)}</span></div>` : "",
    details.wired_microphones || details.wireless_microphones ? `<div><strong>Microphones</strong><span>${escHtml(details.wired_microphones || 0)} wired, ${escHtml(details.wireless_microphones || 0)} wireless</span></div>` : "",
    details.speaker_setup ? `<div class="service-host-detail-block"><strong>Speaker Setup</strong><span>${escHtml(details.speaker_setup)}</span></div>` : "",
    details.console_details ? `<div class="service-host-detail-block"><strong>Console / Controller</strong><span>${escHtml(details.console_details)}</span></div>` : "",
    details.stage_lighting_setup ? `<div class="service-host-detail-block"><strong>Stage Lighting</strong><span>${escHtml(details.stage_lighting_setup)}</span></div>` : "",
    details.power_requirement ? `<div><strong>Power Requirement</strong><span>${escHtml(details.power_requirement)}</span></div>` : "",
    details.minimum_setup_space ? `<div><strong>Setup Space</strong><span>${escHtml(details.minimum_setup_space)}</span></div>` : "",
    details.rigging_requirement ? `<div class="service-host-detail-block"><strong>Rigging / Mounting</strong><span>${escHtml(details.rigging_requirement)}</span></div>` : "",
    details.venue_requirements.length ? `<div class="service-host-detail-block"><strong>Customer / Venue Requirements</strong>${renderOperatorValueChips(details.venue_requirements)}</div>` : "",
    details.technical_limitations.length ? `<div class="service-host-detail-block"><strong>Technical Limitations</strong>${renderOperatorValueChips(details.technical_limitations)}</div>` : "",
    details.transportation_policy ? `<div><strong>Transportation</strong><span>${escHtml(details.transportation_policy)}</span></div>` : "",
    details.out_of_area_charge != null ? `<div><strong>Out-of-Area Charge</strong><span>${formatPesoHtml(details.out_of_area_charge)}</span></div>` : "",
    details.overtime_rate != null ? `<div><strong>Overtime Rate</strong><span>${formatPesoHtml(details.overtime_rate)} per hour</span></div>` : "",
    `<div class="service-host-detail-block operator-event-availability"><strong>Event Availability</strong><span><b>Available for All Event Types</b><small>${config.category === "Sound Operator" ? "Sound operator services may be used for any event that requires managed audio and program sound support." : "Light operator services may be used for any event that requires managed venue, stage, or program lighting."}</small></span></div>`
  ].filter(Boolean);
  const detailRows = decorateServiceDetailRows(rows, { "Base Duration": "schedule", "Operators Included": "groups", "Service Scope": "fact_check", "Setup Time": "schedule", "Included Capabilities": "checklist", "Included Sound Equipment": "speaker", "Included Lighting Equipment": "light_mode", Microphones: "mic", "Speaker Setup": "speaker", "Console / Controller": "tune", "Stage Lighting": "light_mode", "Power Requirement": "power", "Setup Space": "square_foot", "Rigging / Mounting": "construction", "Customer / Venue Requirements": "domain", "Technical Limitations": "warning", Transportation: "local_shipping", "Out-of-Area Charge": "payments", "Overtime Rate": "payments", "Event Availability": "event_available" });
  return `<div class="service-host-details service-operator-details"><div class="service-host-detail-grid">${detailRows.join("")}</div></div>`;
}

function renderOperatorBookingConfiguration(service = {}) {
  const config = operatorCustomerConfig(service);
  if (!config) return "";
  const details = resolveOperatorDisplayDetails(operatorServiceDetails(service), config);
  const duration = Number(details.duration || service.min_coverage_hours || 1);
  const selection = productDetailState.hostSelection || { notes: "" };
  return `<section class="product-detail-host-config product-detail-operator-config"><div class="product-detail-section-head"><div><strong>Book this ${config.category} service</strong><p>Review the configured operator service and optionally share venue-specific preparation details.</p></div></div><div class="product-detail-host-groups">${details.service_scope ? `<section class="host-booking-details"><h4>Configured Service</h4><label><span class="field-label-text">Service Scope</span><input value="${escHtml(details.service_scope)}" readonly></label></section>` : ""}<section class="host-booking-details operator-notes-reference-section"><input type="hidden" value="${escHtml(duration)}" data-host-duration><div class="clown-reference-heading"><div><h4>${config.notesTitle}</h4><p>${config.notesDescription}</p></div><span class="optional-field-badge">Optional</span></div><label><span class="field-label-text">${config.messageLabel}</span><textarea rows="4" data-host-notes maxlength="1000" placeholder="${config.messagePlaceholder}">${escHtml(selection.notes || "")}</textarea></label><div class="host-reference-upload clown-optional-reference"><div class="clown-upload-label"><strong>${config.imageLabel}</strong><span>Optional</span></div><label class="custom-item-upload"><span class="material-symbols-rounded">upload_file</span><span class="custom-item-upload-copy"><strong data-host-reference-choose-label data-empty-label="Choose Optional Image">Choose Optional Image</strong><small>Upload an image only when it helps explain the venue, stage, equipment area, or preferred setup. You may continue without an image.</small></span><input type="file" accept="image/*" data-host-reference data-csp-change="previewHostReference" data-csp-arg-0="" data-csp-arg-0-kind="element" hidden></label><div class="host-reference-preview" data-host-reference-preview data-empty-hidden="true" hidden>No reference image selected.</div><div class="clown-reference-actions" data-host-reference-actions hidden><button type="button" class="row-action danger" data-csp-click="clearHostReference">Remove Image</button></div></div><div class="host-booking-request-summary" data-host-request-summary hidden></div></section><div class="host-price-summary" data-host-price-summary><span>Base service <strong>${formatPesoHtml(service.price || 0)}</strong></span><b>Service subtotal <strong>${formatPesoHtml(service.price || 0)}</strong></b></div></div></section>`;
}

function renderProductOptionSelect(kind, itemId, options) {
  if (!options.length) return "";

  const label = kind === "size" ? "Size" : "Color";

  return `
    <div class="product-option-field">
      <label for="prod-${kind}-${itemId}">${label}</label>
      <select
        id="prod-${kind}-${itemId}"
        class="js-product-${kind}"
        data-option-kind="${kind}">
        <option value="" selected disabled>Select ${label.toLowerCase()}</option>
        ${options.map(option => `
          <option value="${escHtml(option)}">${escHtml(option)}</option>
        `).join("")}
      </select>
    </div>
  `;
}

// -- PRODUCT/PACKAGE RENDERING -------------------------------
function productCard(p, showAdd = true){
  const id = Number(p.id);
  const itemType = String(p.item_type || (isServiceCatalogItem(p) ? "service" : "for_sale")).toLowerCase();
  const isServiceItem = isServiceCatalogItem(p);
  const isActiveService = isServiceItem && normalize(p.status) === "active";
  const name = p.service_name || p.item_name || p.name || "Unnamed Item";
  const category = p.category || "Party Item";
  const parsedDescription = parseCateringDescription(p.description || p.desc || "");
  const desc = parsedDescription.publicDescription || category || "Party item";
  const price = Number(p.price || 0);
  const qty = isServiceItem ? (isActiveService ? 1 : 0) : Number(p.quantity ?? p.avail ?? 0);
  const priceUnit = p.price_unit || (itemType === "for_rent" ? "per rental" : isServiceItem ? "per service" : "each");
  const serviceIcon = typeof getServiceCategoryIcon === "function" ? getServiceCategoryIcon(category || name) : "design_services";

  let stockLabel = isServiceItem ? "Available" : String(itemType).toLowerCase() === "for_rent" ? "Available" : "In Stock";
  let stockClass = "in-stock";

  if (isServiceItem) {
    stockLabel = isActiveService ? "Available" : "Unavailable";
    stockClass = isActiveService ? "in-stock" : "out-stock";
  } else if (qty <= 0) {
    stockLabel = "Out of Stock";
    stockClass = "out-stock";
  } else if (qty <= 5) {
    stockLabel = "Low Stock";
    stockClass = "low-stock";
  }

  const imageHtml = p.image
    ? `<img src="${escHtml(p.image)}" alt="${escHtml(name)}" class="product-photo">`
    : isServiceItem
      ? `
        <div class="product-placeholder product-placeholder--service">
          <span class="material-symbols-rounded product-placeholder-icon">${escHtml(serviceIcon)}</span>
          <div class="product-placeholder-text">${escHtml(normalizeServiceCategoryName(category || name))}</div>
        </div>
      `
      : `
        <div class="product-placeholder">
          <span class="material-symbols-rounded product-placeholder-icon">inventory_2</span>
          <div class="product-placeholder-text">Item Preview</div>
        </div>
      `;

  return `
    <div
      class="product-card refined-card js-open-product-detail"
      data-inventory-card
      data-inventory-id="${id}">
      <div class="product-img refined-product-img">
        ${imageHtml}
        <span class="availability-pill ${qty > 0 ? "availability-pill--available" : "availability-pill--unavailable"}">
          <span class="material-symbols-rounded">${qty > 0 ? "check_circle" : "block"}</span>
          ${stockLabel}
        </span>
      </div>

      <div class="product-info refined-product-info">
        <span class="product-type-badge ${getInventoryTypeClass(itemType)}">
          ${getInventoryTypeLabel(itemType)}
        </span>

        <div class="product-category">${escHtml(category)}</div>
        <div class="product-name refined-product-name">${escHtml(name)}</div>
        <div class="product-desc refined-product-desc">${escHtml(desc)}</div>

        ${isCateringCatalogItem(p) ? `<div class="product-service-preview">${p.min_pax || p.max_pax ? `<span>${escHtml(p.min_pax || "0")} - ${escHtml(p.max_pax || "No maximum")} pax</span>` : ""}${p.dishes_included ? `<span>${escHtml(p.dishes_included)} dishes included</span>` : ""}<span>${Array.isArray(p.serving_styles) ? p.serving_styles.filter(style => normalize(style.status) === "active").length : 0} serving styles</span></div>` : ""}

        <div class="product-bottom">
          <div class="product-pricing">
          <div class="product-price">${formatPesoHtml(price)}</div>
            <div class="product-unit">${escHtml(priceUnit)}</div>
          </div>

          ${isServiceItem ? "" : `<div class="product-qty">Available: ${qty}</div>`}
        </div>

        ${showAdd ? `
          <button
            type="button"
            class="btn btn-primary btn-sm w-full guest-add-btn js-view-product-detail"
            data-inventory-id="${id}"
            ${qty <= 0 ? "disabled" : ""}>
            ${qty <= 0 ? "Unavailable" : "View Details"}
          </button>
        ` : ""}
      </div>
    </div>
  `;
}

function isCustomerVisibleRental(item = {}) {
  if (!isRentalCatalogItem(item)) return false;
  return !["inactive", "deleted", "archived"].includes(normalize(item.status));
}

function getRentalInventoryQuantity(item = {}) {
  const variants = getProductDetailVariants(item);
  if (variants.length) {
    return Math.floor(variants.reduce((total, variant) => total + Math.max(0, Number(variant.quantity || 0)), 0));
  }
  const value = item.available_quantity ?? item.quantity ?? item.qty ?? 0;
  const quantity = Number(value);
  if (Number.isFinite(quantity) && quantity > 0) return Math.floor(quantity);
  return 0;
}

function getRentalCategoryIcon(category = "") {
  const value = normalize(category);
  if (value.includes("chair") || value.includes("seat")) return "event_seat";
  if (value.includes("table") || value.includes("furniture")) return "table_restaurant";
  if (value.includes("light")) return "light_mode";
  if (value.includes("sound") || value.includes("audio")) return "speaker";
  if (value.includes("decor") || value.includes("style")) return "celebration";
  if (value.includes("tent") || value.includes("outdoor")) return "festival";
  return "inventory_2";
}

function customerRentalCard(item = {}, { guest = false } = {}) {
  const id = Number(item.id || 0);
  const name = item.item_name || item.name || "Rental Item";
  const category = String(item.category || "Event Rental").trim() || "Event Rental";
  const description = String(item.description || "").trim() || "A rentable event asset for your celebration.";
  const quantity = getRentalInventoryQuantity(item);
  const variants = getProductDetailVariants(item);
  const inventoryLabel = quantity <= 0 ? "Currently unavailable" : quantity <= 5 ? "Limited inventory" : `${quantity} units in inventory`;
  const inventoryMeta = quantity <= 0 ? "Currently unavailable" : `${quantity} unit${quantity === 1 ? "" : "s"} in inventory`;
  const inventoryClass = quantity <= 0 ? "availability-pill--unavailable" : quantity <= 5 ? "availability-pill--limited" : "availability-pill--available";
  const image = item.image || variants.find(variant => String(variant.image || "").trim())?.image || "";
  return `<article class="customer-rental-card js-open-product-detail" data-inventory-card data-rental-id="${id}" data-inventory-id="${id}">
    <div class="customer-rental-image">${image ? `<img src="${escHtml(image)}" alt="${escHtml(name)}" loading="lazy">` : `<div class="customer-rental-placeholder"><span class="material-symbols-rounded">${getRentalCategoryIcon(category)}</span><strong>${escHtml(category)}</strong></div>`}<span class="availability-pill ${inventoryClass}"><span class="material-symbols-rounded">${quantity > 0 ? "inventory_2" : "block"}</span>${escHtml(inventoryLabel)}</span></div>
    <div class="customer-rental-content"><div class="catalog-pill-row"><span class="catalog-tag-pill catalog-tag-pill--type">For Rent</span><span class="catalog-tag-pill">${escHtml(category)}</span></div><h3>${escHtml(name)}</h3><p>${escHtml(description)}</p>
      <div class="customer-rental-meta"><span><span class="material-symbols-rounded">payments</span>${formatPesoHtml(Number(item.price || 0))} ${escHtml(item.price_unit || "per rental")}</span><span><span class="material-symbols-rounded">inventory_2</span>${escHtml(inventoryMeta)}</span>${variants.length ? `<span><span class="material-symbols-rounded">style</span>${variants.length} variant${variants.length === 1 ? "" : "s"}</span>` : ""}</div>
      <div class="customer-rental-actions"><button type="button" class="btn btn-outline btn-sm js-view-rental-detail" data-inventory-id="${id}">View Details</button><button type="button" class="btn btn-primary btn-sm js-add-rental-card" data-inventory-id="${id}" data-guest-rental="${guest ? "1" : "0"}" ${quantity <= 0 ? "disabled" : ""}><span class="material-symbols-rounded">add_shopping_cart</span>${quantity <= 0 ? "Currently Unavailable" : "Add to Rental Cart"}</button></div>
    </div>
  </article>`;
}

function packageCard(p, showAdd = true){
  const id = Number(p.id);
  const name = p.name || "Unnamed Package";
  const desc = p.desc || "Custom event package";
  const price = Number(p.price || 0);
  const availability = getCustomerPackageAvailability(p);
  const items = Array.isArray(p.items) ? p.items.slice(0, 4) : [];

  const image = p.image || p.package_image || "";
  const video = p.video || p.package_video || "";
  const eventType = inferPackageEventType(p);
  const guestRange = inferPackageGuestRange(p);

  const stockLabel = availability.label === "Limited" ? "Limited Slots" : availability.label;

  let mediaHtml = `
    <div class="package-media-placeholder">
      <span class="material-symbols-rounded">redeem</span>
      <div class="package-media-text">Package Preview</div>
    </div>
  `;

  if (video) {
    mediaHtml = `
      <video class="package-media-el" muted playsinline preload="metadata">
        <source src="${escHtml(video)}" type="video/mp4">
      </video>
    `;
  } else if (image) {
    mediaHtml = `
      <img src="${escHtml(image)}" alt="${escHtml(name)}" class="package-media-el">
    `;
  }

  return `
    <div class="package-card refined-package-card">
      <div class="package-media">
        ${mediaHtml}
        <span class="availability-pill ${availability.isBookable ? "availability-pill--available" : "availability-pill--unavailable"}" title="${escHtml(availability.message)}">
          <span class="material-symbols-rounded">${availability.isBookable ? "check_circle" : "block"}</span>
          ${stockLabel}
        </span>
      </div>

      <div class="package-head">
        <div>
          <div class="catalog-pill-row"><span class="package-tag">Package</span><span class="package-tag">${escHtml(eventType)}</span></div>
          <div class="pkg-name refined-pkg-name">${escHtml(name)}</div>
        </div>
      </div>

      <div class="pkg-price refined-pkg-price">${formatPesoHtml(price)}</div>
      <div class="package-desc">${escHtml(desc)}</div>

      <div class="customer-package-mini-meta">
        <span><span class="material-symbols-rounded">groups</span>${escHtml(guestRange)}</span>
        <span><span class="material-symbols-rounded">checklist</span>${items.length || 'Included'} inclusions</span>
      </div>

      <ul class="pkg-items refined-pkg-items">
        ${items.length
          ? items.map(i => `<li>${escHtml(i)}</li>`).join("")
          : `<li>Custom decorations and rental inclusions</li>`}
      </ul>

      <div class="package-footer package-footer--dual">
        ${showAdd ? `
          <button type="button" class="btn btn-outline btn-sm refined-btn js-customer-package-detail" data-package-id="${id}">
            View Details
          </button>
          <button
            type="button"
            class="btn btn-primary btn-sm refined-btn js-book-package-now"
            data-package-id="${id}"
            ${availability.isBookable ? "" : "disabled"}>
            ${availability.isBookable ? "Book Now" : "Unavailable"}
          </button>
        ` : ``}
      </div>
    </div>
  `;
}

let guestInventoryCache = [];
let guestPackagesCache = [];
let guestServicesCache = [];
let guestCatalogLoadPromise = null;
let guestCatalogLoaded = false;

async function loadGuestCatalog() {
  if (guestCatalogLoaded) {
    return {
      inventory: guestInventoryCache,
      services: guestServicesCache,
      packages: guestPackagesCache
    };
  }
  if (guestCatalogLoadPromise) return guestCatalogLoadPromise;

  guestCatalogLoadPromise = (async () => {
    let catalogLoaded = false;
    try {
      const [invRes, svcRes, pkgRes] = await Promise.all([
        fetch("/api/inventory"),
        fetch("/api/services"),
        fetch("/api/packages")
      ]);

      const invData = await invRes.json();
      const svcData = await svcRes.json();
      const pkgData = await pkgRes.json();

      if (!svcRes.ok) {
        showCustomAlert(svcData.message || svcData.error || "Unable to load services from the server.", "Error");
        return null;
      }

      if (!invRes.ok) {
        renderRentalLoadError("all-rentals-grid");
        showCustomAlert("We could not load the rental catalog. Please refresh and try again.", "Unable to Load Rentals");
        return null;
      }

      if (!pkgRes.ok) {
        showCustomAlert(pkgData.message || pkgData.error || "Failed to load packages.", "Error");
        return null;
      }

      const nextInventory = (Array.isArray(invData) ? invData : []).filter(item => isRentalCatalogItem(item)
        ? isCustomerVisibleRental(item)
        : String(item.status || "").toLowerCase() !== "out" && Number(item.quantity || 0) > 0);

      const nextServices = (Array.isArray(svcData) ? svcData : [])
        .filter(service => String(service.status || "").trim().toLowerCase() === "active")
        .map(normalizeServiceCatalogItem);

      const nextPackages = Array.isArray(pkgData) ? pkgData : [];
      guestInventoryCache = nextInventory;
      guestServicesCache = nextServices;
      guestPackagesCache = nextPackages;
      catalogLoaded = true;

      populateGuestProductCategories();
      populateGuestRentalCategories();
      populateGuestServiceCategories();
      renderHomeProducts();
      renderGuestProducts();
      renderGuestRentals();
      renderGuestServices();
      renderGuestPackages();
      guestCatalogLoaded = true;

      return {
        inventory: guestInventoryCache,
        services: guestServicesCache,
        packages: guestPackagesCache
      };
    } catch (error) {
      console.error(catalogLoaded ? "Customer service rendering failed:" : "Guest catalog load error:", error);
      renderRentalLoadError("all-rentals-grid");
      showCustomAlert(catalogLoaded ? "Services were loaded, but the page could not display them." : "We could not load the rental catalog. Please refresh and try again.", "Error");
      return null;
    }
  })();

  try {
    return await guestCatalogLoadPromise;
  } finally {
    guestCatalogLoadPromise = null;
  }
}

function populateGuestProductCategories() {
  const sel = document.getElementById("prod-cat-filter");
  if (!sel) return;

  const currentValue = sel.value || "";
  const categories = [...new Set(
    guestInventoryCache
      .filter(isPhysicalCatalogItem)
      .map(item => String(item.category || "").trim())
      .filter(Boolean)
  )].sort((a, b) => a.localeCompare(b));

  sel.innerHTML = `
    <option value="">All Categories</option>
    ${categories.map(cat => `<option value="${escHtml(cat)}">${escHtml(cat)}</option>`).join("")}
  `;

  sel.value = currentValue;
}

function getFilteredRentals(items = [], { query = "", category = "", sort = "recommended" } = {}) {
  const search = normalize(query);
  const selectedCategory = normalize(category);
  const filtered = (Array.isArray(items) ? items : []).filter(isCustomerVisibleRental).filter(item => {
    const variants = Array.isArray(item.variants) ? item.variants : [];
    const searchable = [item.item_name, item.name, item.description, item.category, ...variants.flatMap(variant => [variant.color, variant.size])].map(normalize).join(" ");
    return (!search || searchable.includes(search)) && (!selectedCategory || normalize(item.category) === selectedCategory);
  });
  return filtered.sort((a, b) => {
    if (sort === "name") return String(a.item_name || a.name || "").localeCompare(String(b.item_name || b.name || ""));
    if (sort === "price-low") return Number(a.price || 0) - Number(b.price || 0);
    if (sort === "price-high") return Number(b.price || 0) - Number(a.price || 0);
    if (sort === "available") return getRentalInventoryQuantity(b) - getRentalInventoryQuantity(a) || String(a.item_name || "").localeCompare(String(b.item_name || ""));
    const availabilityDifference = Number(getRentalInventoryQuantity(b) > 0) - Number(getRentalInventoryQuantity(a) > 0);
    return availabilityDifference || Number(b.is_featured || 0) - Number(a.is_featured || 0) || String(a.item_name || "").localeCompare(String(b.item_name || ""));
  });
}

function populateRentalCatalogControls(items = [], scope = "customer") {
  const customerScope = scope === "customer";
  const select = document.getElementById(customerScope ? "cust-rental-cat" : "rental-cat-filter");
  const chips = document.getElementById(customerScope ? "customer-rental-category-chips" : "guest-rental-category-chips");
  const currentValue = select?.value || "";
  const categories = [...new Set((items || []).filter(isCustomerVisibleRental).map(item => String(item.category || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (select) {
    select.innerHTML = `<option value="">All Rental Categories</option>${categories.map(value => `<option value="${escHtml(value)}">${escHtml(value)}</option>`).join("")}`;
    select.value = categories.some(value => value === currentValue) ? currentValue : "";
  }
  if (chips) chips.innerHTML = [`<button type="button" class="rental-category-chip${select?.value ? "" : " is-active"}" data-rental-category="" data-rental-scope="${scope}">All Rentals</button>`, ...categories.map(value => `<button type="button" class="rental-category-chip${select?.value === value ? " is-active" : ""}" data-rental-category="${escHtml(value)}" data-rental-scope="${scope}">${escHtml(value)}</button>`)].join("");
}

function setRentalCategory(scope, category = "") {
  const select = document.getElementById(scope === "customer" ? "cust-rental-cat" : "rental-cat-filter");
  if (select) select.value = category;
  applyRentalFilters(scope);
}

function applyRentalFilters(scope = "customer") {
  const customerScope = scope === "customer";
  const query = document.getElementById(customerScope ? "cust-rental-search" : "rental-search")?.value || "";
  const category = document.getElementById(customerScope ? "cust-rental-cat" : "rental-cat-filter")?.value || "";
  const sort = document.getElementById(customerScope ? "cust-rental-sort" : "rental-sort")?.value || "recommended";
  const items = customerScope ? customerRentalsCache : guestInventoryCache;
  const filtered = getFilteredRentals(items, { query, category, sort });
  document.querySelectorAll(`[data-rental-scope="${scope}"]`).forEach(chip => chip.classList.toggle("is-active", chip.dataset.rentalCategory === category));
  if (customerScope) renderCustomerRentals(filtered);
  else renderGuestRentals(filtered);
}

function renderRentalLoadError(gridId) {
  const grid = document.getElementById(gridId);
  if (grid) grid.innerHTML = `<div class="empty-state rental-error-state"><div class="empty-icon"><span class="material-symbols-rounded">cloud_off</span></div><h3>Unable to load rentals</h3><p>We could not load the rental catalog. Please refresh and try again.</p></div>`;
}

function populateGuestRentalCategories() {
  populateRentalCatalogControls(guestInventoryCache, "guest");
}

function populateGuestServiceCategories() {
  const sel = document.getElementById("service-cat-filter");
  if (!sel) return;

  const currentValue = sel.value || "";
  const categories = [...new Set(
    guestServicesCache
      .map(item => String(item.category || "").trim())
      .filter(Boolean)
  )].sort((a, b) => a.localeCompare(b));

  sel.innerHTML = `
    <option value="">All Services</option>
    ${categories.map(cat => `<option value="${escHtml(cat)}">${escHtml(cat)}</option>`).join("")}
  `;

  sel.value = currentValue;
}

function renderHomeProducts() {
  const hp = document.getElementById("home-products");
  if (hp) {
    const physicalItems = guestInventoryCache.filter(isShopCatalogItem);
    hp.innerHTML = physicalItems.length
      ? physicalItems.slice(0, 4).map(p => productCard(p, true)).join("")
      : `<div class="empty-state catalog-grid-empty"><div class="empty-icon"><span class="material-symbols-rounded">shopping_bag</span></div><h3>No shop items available</h3></div>`;
  }

  const hpkg = document.getElementById("home-packages-preview");
  if (hpkg) {
    hpkg.innerHTML = guestPackagesCache.length
      ? guestPackagesCache.slice(0, 3).map(p => packageCard(p, true)).join("")
      : `<div class="empty-state catalog-grid-empty"><div class="empty-icon"><span class="material-symbols-rounded">redeem</span></div><h3>No packages available</h3></div>`;
  }
}

function renderGuestProducts(filter = "", cat = "") {
  const q = String(filter || "").trim().toLowerCase();
  const selectedCat = String(cat || "").trim().toLowerCase();

  const data = (guestInventoryCache || [])
    .filter(isShopCatalogItem)
    .filter(item => {
      const name = String(item.item_name || "").toLowerCase();
      const desc = String(item.description || "").toLowerCase();
      const itemCat = String(item.category || "").toLowerCase();

      const matchQ = !q || name.includes(q) || desc.includes(q) || itemCat.includes(q);
      const matchCat = !selectedCat || itemCat === selectedCat;

      return matchQ && matchCat;
    })
    .sort((a, b) => {
      const aQty = Number(a.quantity ?? a.qty ?? 0);
      const bQty = Number(b.quantity ?? b.qty ?? 0);

      if (aQty === 0 && bQty > 0) return 1;
      if (bQty === 0 && aQty > 0) return -1;

      return String(a.item_name || "").localeCompare(String(b.item_name || ""));
    });

  const el = document.getElementById("all-products-grid");
  if (!el) return;
  const count = document.getElementById("guest-products-count");
  if (count) count.textContent = `${data.length} ${data.length === 1 ? "item" : "items"}`;

  if (!data.length) {
    el.innerHTML = `
      <div class="empty-state guest-empty-state catalog-grid-empty">
        <div class="empty-icon"><span class="material-symbols-rounded">search_off</span></div>
        <h3>No shop items found</h3>
        <p>Try changing your search or choosing a different category.</p>
      </div>
    `;
    return;
  }

  el.innerHTML = data.map(p => productCard(p, true)).join("");
}

function filterGuestProducts(q) {
  const cat = document.getElementById("prod-cat-filter")?.value || "";
  renderGuestProducts(q, cat);
}

function renderGuestRentals(items = null) {
  const data = Array.isArray(items) ? items : getFilteredRentals(guestInventoryCache, {
    query: document.getElementById("rental-search")?.value || "",
    category: document.getElementById("rental-cat-filter")?.value || "",
    sort: document.getElementById("rental-sort")?.value || "recommended"
  });
  const el = document.getElementById("all-rentals-grid");
  if (!el) return;
  const count = document.getElementById("guest-rentals-count");
  if (count) count.textContent = `${data.length} ${data.length === 1 ? "rental" : "rentals"}`;

  if (!data.length) {
    el.innerHTML = `
      <div class="empty-state guest-empty-state rental-empty-state">
        <div class="empty-icon"><span class="material-symbols-rounded">event_seat</span></div>
        <h3>No rentals found</h3>
        <p>Try another search or category.</p>
      </div>
    `;
    return;
  }

  el.innerHTML = data.map(item => customerRentalCard(item, { guest: true })).join("");
}

function filterGuestRentals() { applyRentalFilters("guest"); }

function renderGuestServices(filter = "", cat = "") {
  const q = String(filter || "").trim().toLowerCase();
  const selectedCat = String(cat || "").trim().toLowerCase();

  const data = (guestServicesCache || [])
    .filter(item => {
      const name = String(item.item_name || "").toLowerCase();
      const desc = String(item.description || "").toLowerCase();
      const itemCat = String(item.category || "").toLowerCase();

      const matchQ = !q || name.includes(q) || desc.includes(q) || itemCat.includes(q);
      const matchCat = !selectedCat || itemCat === selectedCat;

      return matchQ && matchCat;
    })
    .sort((a, b) => String(a.item_name || "").localeCompare(String(b.item_name || "")));

  const el = document.getElementById("all-services-grid");
  if (!el) return;
  const count = document.getElementById("guest-services-count");
  if (count) count.textContent = `${data.length} ${data.length === 1 ? "service" : "services"}`;

  if (!data.length) {
    el.innerHTML = `
      <div class="empty-state guest-empty-state catalog-grid-empty">
        <div class="empty-icon">
          <span class="material-symbols-rounded">design_services</span>
        </div>
        <h3>No services found</h3>
        <p>Try changing your search or choosing a different category.</p>
      </div>
    `;
    return;
  }

  el.innerHTML = data.map(service => guestServiceCard(service)).join("");
}

function filterGuestServices(q) {
  const cat = document.getElementById("service-cat-filter")?.value || "";
  renderGuestServices(q, cat);
}

function renderGuestPackages() {
  const el = document.getElementById("all-packages-grid");
  if (!el) return;

  const q = String(document.getElementById("guest-pkg-search")?.value || "").trim().toLowerCase();
  const eventType = String(document.getElementById("guest-pkg-event-type")?.value || "").trim().toLowerCase();
  const priceRange = String(document.getElementById("guest-pkg-price-range")?.value || "");
  const guestCountRange = String(document.getElementById("guest-pkg-guest-count")?.value || "");
  const sort = String(document.getElementById("guest-pkg-sort")?.value || "name");

  let minPrice = 0;
  let maxPrice = Number.MAX_SAFE_INTEGER;
  if (priceRange) {
    const parts = priceRange.split("-").map(Number);
    minPrice = Number(parts[0] || 0);
    maxPrice = Number(parts[1] || Number.MAX_SAFE_INTEGER);
  }

  let minGuests = 0;
  let maxGuests = Number.MAX_SAFE_INTEGER;
  if (guestCountRange) {
    const guestParts = guestCountRange.split("-").map(Number);
    minGuests = Number(guestParts[0] || 0);
    maxGuests = Number(guestParts[1] || Number.MAX_SAFE_INTEGER);
  }

  let data = (guestPackagesCache || [])
    .filter(pkg => {
      const name = String(pkg.name || pkg.package_name || "").toLowerCase();
      const desc = String(pkg.desc || pkg.description || "").toLowerCase();
      const label = inferPackageEventType(pkg).toLowerCase();
      const suitableEvents = getPackageSuitableEventTypes(pkg).join(" ").toLowerCase();
      const price = Number(pkg.price || 0);
      const packageGuestRange = inferPackageGuestRange(pkg).match(/\d+/g)?.map(Number) || [];
      const packageMinGuests = packageGuestRange[0] || 0;
      const packageMaxGuests = packageGuestRange[1] || packageGuestRange[0] || Number.MAX_SAFE_INTEGER;
      const matchesText = !q || name.includes(q) || desc.includes(q) || label.includes(q) || suitableEvents.includes(q);
      const matchesType = packageSupportsCatalogEvent(pkg, eventType);
      const matchesPrice = price >= minPrice && price <= maxPrice;
      const matchesGuests = !guestCountRange || (packageMaxGuests >= minGuests && packageMinGuests <= maxGuests);
      return matchesText && matchesType && matchesPrice && matchesGuests;
    })
    .sort((a, b) => {
      if (sort === "price-low") return Number(a.price || 0) - Number(b.price || 0);
      if (sort === "price-high") return Number(b.price || 0) - Number(a.price || 0);
      const aQty = Number(a.quantity ?? a.qty ?? a.avail ?? 0);
      const bQty = Number(b.quantity ?? b.qty ?? b.avail ?? 0);
      if (aQty === 0 && bQty > 0) return 1;
      if (bQty === 0 && aQty > 0) return -1;
      return String(a.package_name || a.name || "").localeCompare(String(b.package_name || b.name || ""));
    });

  const count = document.getElementById("guest-packages-count");
  if (count) count.textContent = `${data.length} ${data.length === 1 ? "package" : "packages"}`;

  if (!data.length) {
    el.innerHTML = `
      <div class="empty-state guest-empty-state catalog-grid-empty">
        <div class="empty-icon"><span class="material-symbols-rounded">redeem</span></div>
        <h3>No packages found</h3>
        <p>Try changing your search, event type, or price range.</p>
      </div>
    `;
    return;
  }

  el.innerHTML = data.map(p => packageCard(p, true)).join("");
}

function filterGuestPackages() {
  renderGuestPackages();
}

function guestGlobalSearch(query = "") {
  const q = String(query || "").trim();
  if (!q) return;

  showSection("guest", "packages");
  setTimeout(() => {
    const packageSearch = document.getElementById("pkg-search") || document.getElementById("prod-search");
    if (packageSearch) {
      packageSearch.value = q;
      if (typeof filterGuestPackages === "function") filterGuestPackages(q);
      if (typeof filterGuestProducts === "function") filterGuestProducts(q);
    }
  }, 80);
}

function customerGlobalSearch(query = "") {
  const q = String(query || "").trim();
  if (!q) return;

  custNav("packages");
  setTimeout(() => {
    const packageSearch = document.getElementById("cust-pkg-search");
    if (packageSearch) {
      packageSearch.value = q;
      if (typeof filterCustomerPackages === "function") {
        filterCustomerPackages(q);
      }
      return;
    }

    const serviceSearch = document.getElementById("cust-service-search");
    if (serviceSearch) {
      serviceSearch.value = q;
      filterCustServices(q);
    }
  }, 80);
}

function custGlobalSearch(q){
  if(q.length>1){custNav('products');setTimeout(()=>{filterCustProd(q);},50);}
}

function custProducts(){
  return `<div class="page-header customer-products-header customer-modern-page-head customer-catalog-page-head">
    <div>
      <span class="customer-catalog-eyebrow"><span class="material-symbols-rounded">shopping_bag</span>Shop catalogue</span>
      <h1>Shop Items</h1>
      <p>Browse party items available for purchase.</p>
    </div>
  </div>

  <div class="customer-products-toolbar">
    <div class="search-wrap customer-products-search customer-floating-field customer-floating-search">
      <span class="search-icon material-symbols-rounded">search</span>
      <input
        id="cust-prod-search"
        class="form-input"
        type="search"
        placeholder=" "
        data-csp-input="filterCustProd" data-csp-arg-0="" data-csp-arg-0-kind="value"
      >
      <label for="cust-prod-search">Search shop items</label>
    </div>

    <div class="customer-products-filter-wrap customer-control-field">
      <span class="customer-filter-icon material-symbols-rounded">tune</span>
      <label for="cust-prod-cat">Category</label>
      <select
        id="cust-prod-cat"
        class="form-input customer-products-select"
        data-csp-change="filterCustProd" data-csp-arg-0="cust-prod-search" data-csp-arg-0-kind="source-value"
      >
        <option value="">All Shop Categories</option>
      </select>
    </div>
    <div class="customer-products-filter-wrap customer-control-field">
      <span class="customer-filter-icon material-symbols-rounded">sort</span>
      <label for="cust-prod-sort">Sort by</label>
      <select id="cust-prod-sort" class="form-input customer-products-select" data-csp-change="filterCustProd" data-csp-arg-0="cust-prod-search" data-csp-arg-0-kind="source-value">
        <option value="name">Name: A to Z</option>
        <option value="price-low">Price: Low to High</option>
        <option value="price-high">Price: High to Low</option>
      </select>
    </div>
  </div>

  <div class="customer-catalog-result-bar"><span id="cust-products-count">0 items</span></div>
  <div id="cust-products-grid" class="product-grid customer-products-grid"></div>`;
}

let customerInventoryCache = [];
let customerServicesCache = [];

async function loadCustomerProducts() {
  try {
    const response = await fetch("/api/inventory");
    const data = await response.json();

    if (!response.ok) {
      showCustomAlert(data.message || data.error || "Failed to load products.", "Error");
      return;
    }

    customerInventoryCache = (Array.isArray(data) ? data : [])
      .filter(item => String(item.status || "").toLowerCase() !== "out")
      .filter(item => Number(item.quantity || 0) > 0)
      .filter(isShopCatalogItem);

    populateCustomerProductCategories(customerInventoryCache);
    renderCustomerProducts(customerInventoryCache);
  } catch (error) {
    console.error("Customer products load error:", error);
    showCustomAlert("Unable to load products from the server.", "Error");
  }
}

function populateCustomerProductCategories(items) {
  const catSelect = document.getElementById("cust-prod-cat");
  if (!catSelect) return;

  const currentValue = catSelect.value || "";
  const categories = [...new Set(
    items.map(item => String(item.category || "").trim()).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b));

  catSelect.innerHTML = `
    <option value="">All Categories</option>
    ${categories.map(cat => `<option value="${escHtml(cat)}">${escHtml(cat)}</option>`).join("")}
  `;

  catSelect.value = currentValue;
}

function filterCustProd(query = "") {
  const q = String(query || "").trim().toLowerCase();
  const selectedCat = (document.getElementById("cust-prod-cat")?.value || "").trim().toLowerCase();

  const sort = document.getElementById("cust-prod-sort")?.value || "name";
  const filtered = customerInventoryCache.filter(item => {
    const name = String(item.item_name || "").toLowerCase();
    const desc = String(item.description || "").toLowerCase();
    const cat = String(item.category || "").toLowerCase();

    const matchesQuery = !q || name.includes(q) || desc.includes(q) || cat.includes(q);
    const matchesCat = !selectedCat || cat === selectedCat;

    return matchesQuery && matchesCat;
  }).sort((a, b) => sort === "price-low"
    ? Number(a.price || 0) - Number(b.price || 0)
    : sort === "price-high"
      ? Number(b.price || 0) - Number(a.price || 0)
      : String(a.item_name || "").localeCompare(String(b.item_name || "")));

  renderCustomerProducts(filtered);
}

function renderCustomerProducts(items) {
  const grid = document.getElementById("cust-products-grid");
  if (!grid) return;
  const count = document.getElementById("cust-products-count");
  if (count) count.textContent = `${items.length} ${items.length === 1 ? "item" : "items"}`;

  if (!items.length) {
    grid.innerHTML = `
  <div class="empty-state catalog-grid-empty">
    <div class="empty-icon">
      <span class="material-symbols-rounded">search_off</span>
    </div>
    <h3>No shop items found</h3>
    <p class="text-muted">Try another search or category.</p>
  </div>
`;
    return;
  }

  grid.innerHTML = items.map(item => customerProductCard(item)).join("");
}

function customerProductCard(item) {
  return productCard(item, true);
}

function custRentals(){
  return `<div class="page-header customer-products-header rental-catalog-header customer-modern-page-head customer-catalog-page-head">
    <div>
      <span class="lp-section-kicker customer-catalog-eyebrow"><span class="material-symbols-rounded">event_seat</span>Rental Catalog</span>
      <h1>Find the right event assets for your celebration</h1>
      <p>Browse chairs, tables, decorations, equipment, and other rentable items for your event.</p>
    </div>
    <div class="rental-availability-note"><span class="material-symbols-rounded">event_available</span><p>Date-specific availability is confirmed during rental checkout after you select your event dates.</p></div>
  </div>

  <div class="customer-products-toolbar rental-catalog-toolbar">
    <div class="search-wrap customer-products-search customer-floating-field customer-floating-search">
      <span class="search-icon material-symbols-rounded">search</span>
      <input
        id="cust-rental-search"
        class="form-input"
        type="search"
        placeholder=" "
        data-csp-input="filterCustRentals" data-csp-arg-0="" data-csp-arg-0-kind="value"
      >
      <label for="cust-rental-search">Search rentals</label>
    </div>

    <div class="customer-products-filter-wrap customer-control-field">
      <span class="customer-filter-icon material-symbols-rounded">tune</span>
      <label for="cust-rental-cat">Category</label>
      <select
        id="cust-rental-cat"
        class="form-input customer-products-select"
        data-csp-change="filterCustRentals" data-csp-arg-0="cust-rental-search" data-csp-arg-0-kind="source-value"
      >
        <option value="">All Rental Categories</option>
      </select>
    </div>
    <div class="customer-products-filter-wrap customer-control-field">
      <span class="customer-filter-icon material-symbols-rounded">sort</span>
      <label for="cust-rental-sort">Sort by</label>
      <select id="cust-rental-sort" class="form-input customer-products-select" data-csp-change="applyRentalFilters" data-csp-arg-0="customer" data-csp-arg-0-kind="string" aria-label="Sort rentals">
        <option value="recommended">Recommended</option>
        <option value="name">Name: A to Z</option>
        <option value="price-low">Price: Low to High</option>
        <option value="price-high">Price: High to Low</option>
        <option value="available">Most Available</option>
      </select>
    </div>
  </div>

  <div class="rental-category-chips customer-inner-scroll" id="customer-rental-category-chips" aria-label="Rental categories"></div>

  <div class="customer-catalog-result-bar"><span id="cust-rentals-count">0 rentals</span></div>
  <div id="cust-rentals-grid" class="product-grid customer-products-grid customer-rentals-grid"></div>`;
}

let customerRentalsCache = [];

async function loadCustomerRentals() {
  try {
    const response = await fetch("/api/inventory");
    const data = await response.json();

    if (!response.ok) {
      renderRentalLoadError("cust-rentals-grid");
      showCustomAlert("We could not load the rental catalog. Please refresh and try again.", "Unable to Load Rentals");
      return;
    }

    customerRentalsCache = (Array.isArray(data) ? data : []).filter(isCustomerVisibleRental);

    populateCustomerRentalCategories(customerRentalsCache);
    applyRentalFilters("customer");
  } catch (error) {
    console.error("Customer rentals load error:", error);
    renderRentalLoadError("cust-rentals-grid");
    showCustomAlert("We could not load the rental catalog. Please refresh and try again.", "Unable to Load Rentals");
  }
}

function populateCustomerRentalCategories(items) {
  populateRentalCatalogControls(items, "customer");
}

function filterCustRentals() { applyRentalFilters("customer"); }

function renderCustomerRentals(items) {
  const grid = document.getElementById("cust-rentals-grid");
  if (!grid) return;
  const count = document.getElementById("cust-rentals-count");
  if (count) count.textContent = `${items.length} ${items.length === 1 ? "rental" : "rentals"}`;

  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state rental-empty-state">
        <div class="empty-icon">
          <span class="material-symbols-rounded">event_seat</span>
        </div>
        <h3>No rentals found</h3>
        <p class="text-muted">Try another search or category.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = items.map(item => customerRentalCard(item)).join("");
}

function custServices(){
  return `<div class="customer-services-page">
    <div class="page-header customer-products-header customer-services-header customer-modern-page-head customer-services-catalog-head customer-catalog-page-head">
      <div>
        <span class="lp-section-kicker customer-catalog-eyebrow"><span class="material-symbols-rounded">room_service</span>Service catalog</span>
        <h1>Choose the support your event needs</h1>
        <p>Browse professional event support such as Catering, Photography &amp; Video, Host / Emcee, Clown / Magician, Sound Operator, Light Operator, and other services.</p>
      </div>
    </div>

    <div class="customer-products-toolbar customer-service-toolbar">
      <div class="search-wrap customer-products-search customer-floating-field customer-floating-search">
        <span class="search-icon material-symbols-rounded">search</span>
        <input
          id="cust-service-search"
          class="form-input"
          type="search"
          placeholder=" "
          data-csp-input="filterCustServices" data-csp-arg-0="" data-csp-arg-0-kind="value">
        <label for="cust-service-search">Search services</label>
      </div>

      <div class="customer-products-filter-wrap customer-control-field">
        <span class="customer-filter-icon material-symbols-rounded">tune</span>
        <label for="cust-service-cat">Category</label>
        <select
          id="cust-service-cat"
          class="form-input customer-products-select"
          data-csp-change="filterCustServices" data-csp-arg-0="cust-service-search" data-csp-arg-0-kind="source-value">
          <option value="">All Services</option>
        </select>
      </div>
      <div class="customer-products-filter-wrap customer-control-field">
        <span class="customer-filter-icon material-symbols-rounded">sort</span>
        <label for="cust-service-sort">Sort by</label>
        <select id="cust-service-sort" class="form-input customer-products-select" data-csp-change="filterCustServices" data-csp-arg-0="cust-service-search" data-csp-arg-0-kind="source-value">
          <option value="name">Name: A to Z</option>
          <option value="price-low">Price: Low to High</option>
          <option value="price-high">Price: High to Low</option>
        </select>
      </div>
    </div>

    <div id="customer-service-category-chips" class="customer-service-categories customer-inner-scroll"></div>

    <div class="customer-catalog-result-bar"><span id="cust-services-count">0 services</span></div>
    <div id="cust-services-grid" class="product-grid customer-services-grid"></div>

  </div>`;
}


const CUSTOMER_SERVICE_CATEGORIES = [
  "All Services",
  "Catering",
  "Photography & Video",
  "Host / Emcee",
  "Clown / Magician",
  "Sound Operator",
  "Light Operator",
  "Others"
];

function normalizeServiceCategoryName(value = "") {
  const text = String(value || "").trim().toLowerCase().replace(/[&/]+/g, " and ").replace(/\s+/g, " ");
  if (!text) return "Others";
  if (text.includes("cater")) return "Catering";
  if (text.includes("photo") || text.includes("video")) return "Photography & Video";
  if (text.includes("host") || text.includes("emcee")) return "Host / Emcee";
  if (text.includes("clown") || text.includes("magician") || text.includes("mascot") || text.includes("magic")) return "Clown / Magician";
  if (text.includes("sound") || text.includes("audio operator")) return "Sound Operator";
  if (text.includes("light") || text.includes("lighting operator")) return "Light Operator";
  if (text.includes("style") || text.includes("decor")) return "Others";
  return "Others";
}

function getServiceDurationLabel(serviceOrCartItem = {}) {
  const category = normalizeServiceCategoryName(
    serviceOrCartItem.category
    || serviceOrCartItem.host_selection?.category
    || serviceOrCartItem.service_category
    || ""
  );
  if (category === "Catering") return "";
  if (category === "Host / Emcee") return "Hosting duration";
  if (category === "Photography & Video") return "Coverage duration";
  if (category === "Clown / Magician") return "Performance duration";
  if (category === "Others") {
    const details = serviceOrCartItem.service_details || serviceOrCartItem.host_selection?.service_details || {};
    const configured = [
      serviceOrCartItem.min_coverage_hours,
      serviceOrCartItem.max_coverage_hours,
      serviceOrCartItem.configured_duration_hours,
      details.duration
    ].some(value => Number.isFinite(Number(value)) && Number(value) > 0) || Boolean(serviceOrCartItem.requires_duration_selection);
    return configured ? "Service duration" : "";
  }
  return "Service duration";
}

function normalizeServiceDurationSelection(selection, serviceOrCartItem = {}) {
  if (!selection || typeof selection !== "object") return selection || null;
  const category = normalizeServiceCategoryName(
    serviceOrCartItem.category
    || selection.category
    || serviceOrCartItem.host_selection?.category
    || ""
  );
  if (category !== "Catering") return selection;
  const normalized = { ...selection, category: "Catering" };
  delete normalized.duration_hours;
  delete normalized.configured_duration_hours;
  if (normalized.service_details && typeof normalized.service_details === "object") {
    normalized.service_details = { ...normalized.service_details };
    delete normalized.service_details.duration;
    delete normalized.service_details.duration_hours;
  }
  return normalized;
}

function formatServiceDurationValue(value) {
  const duration = Number(value);
  if (!Number.isFinite(duration) || duration <= 0) return "";
  return `${duration} ${duration === 1 ? "hour" : "hours"}`;
}

function getServiceDurationSummary(serviceOrCartItem = {}) {
  const label = getServiceDurationLabel(serviceOrCartItem);
  if (!label) return "";
  const value = serviceOrCartItem.duration_hours ?? serviceOrCartItem.host_selection?.duration_hours;
  const formatted = formatServiceDurationValue(value);
  return formatted ? `${label}: ${formatted}` : "";
}

function getServiceCategoryIcon(value = "") {
  const cat = normalizeServiceCategoryName(value);
  const icons = {
    "Catering": "room_service",
    "Photography & Video": "photo_camera",
    "Host / Emcee": "mic_external_on",
    "Clown / Magician": "theater_comedy",
    "Sound Operator": "graphic_eq",
    "Light Operator": "light_mode",
    "Others": "more_horiz"
  };
  return icons[cat] || "design_services";
}

function setCustomerServiceCategory(category = "") {
  const select = document.getElementById("cust-service-cat");
  if (select) select.value = category === "All Services" ? "" : category;
  filterCustServices(document.getElementById("cust-service-search")?.value || "");
}

function showServicesWorkInfo() {
  showCustomAlert(
    "Services are professional event support options such as Catering, Photography & Video, Host / Emcee, Clown / Magician, Sound Operator, Light Operator, and Others.",
    "How Services Work"
  );
}

function requestCustomServiceFromCustomer() {
  showCustomAlert(
    "Open the AI Helper or use the custom request flow to describe the service you need. Staff can review your request and respond through messages.",
    "Custom Service Request"
  );
}

async function loadCustomerServices() {
  try {
    const response = await fetch("/api/services");
    const data = await response.json();

    if (!response.ok) {
      showCustomAlert(
        data.message || data.error || "Failed to load services.",
        "Error"
      );
      return;
    }

    customerServicesCache = (Array.isArray(data) ? data : [])
      .filter(service => normalize(service.status) === "active")
      .map(normalizeServiceCatalogItem);

    try {
      populateCustomerServiceCategories(customerServicesCache);
      renderCustomerServices(customerServicesCache);
    } catch (renderError) {
      console.error("Customer service rendering failed:", renderError);
      showCustomAlert("Services were loaded, but the page could not display them.", "Error");
    }
  } catch (error) {
    console.error("Customer services load error:", error);
    showCustomAlert("Unable to load services from the server.", "Error");
  }
}

function populateCustomerServiceCategories(items) {
  const catSelect = document.getElementById("cust-service-cat");
  const chipWrap = document.getElementById("customer-service-category-chips");
  if (!catSelect && !chipWrap) return;

  const currentValue = catSelect?.value || "";
  const available = new Set(
    (items || []).map(item => normalizeServiceCategoryName(`${item.category || ''} ${item.item_name || ''}`))
  );

  const categories = CUSTOMER_SERVICE_CATEGORIES.filter(cat => cat === "All Services" || available.has(cat));
  const finalCategories = categories.length > 1 ? categories : CUSTOMER_SERVICE_CATEGORIES;

  if (catSelect) {
    catSelect.innerHTML = finalCategories.map(cat => {
      const value = cat === "All Services" ? "" : cat;
      return `<option value="${escHtml(value)}">${escHtml(cat)}</option>`;
    }).join("");
    catSelect.value = currentValue;
  }

  if (chipWrap) {
    const selected = currentValue || "All Services";
    chipWrap.innerHTML = finalCategories.map(cat => `
      <button type="button" class="customer-service-chip ${selected === cat || (!currentValue && cat === 'All Services') ? 'is-active' : ''}" data-csp-click="setCustomerServiceCategory" data-csp-arg-0="${escHtml(cat)}" data-csp-arg-0-kind="string">
        <span class="material-symbols-rounded">${cat === 'All Services' ? 'apps' : getServiceCategoryIcon(cat)}</span>
        ${escHtml(cat)}
      </button>
    `).join("");
  }
}

function filterCustServices(query = "") {
  const q = String(query || "").trim().toLowerCase();
  const selectedCat = (document.getElementById("cust-service-cat")?.value || "").trim();

  const sort = document.getElementById("cust-service-sort")?.value || "name";
  const filtered = customerServicesCache.filter(item => {
    const normalizedCat = normalizeServiceCategoryName(`${item.category || ''} ${item.item_name || ''}`);
    const haystack = [item.item_name, item.name, item.description, item.desc, item.category, normalizedCat].join(" ").toLowerCase();

    const matchesQuery = !q || haystack.includes(q);
    const matchesCat = !selectedCat || normalizedCat === selectedCat;

    return matchesQuery && matchesCat;
  }).sort((a, b) => sort === "price-low"
    ? Number(a.price || 0) - Number(b.price || 0)
    : sort === "price-high"
      ? Number(b.price || 0) - Number(a.price || 0)
      : String(a.item_name || a.name || "").localeCompare(String(b.item_name || b.name || "")));

  populateCustomerServiceCategories(customerServicesCache);
  renderCustomerServices(filtered);
}

function renderCustomerServices(items) {
  const grid = document.getElementById("cust-services-grid");
  if (!grid) return;
  const count = document.getElementById("cust-services-count");
  if (count) count.textContent = `${items.length} ${items.length === 1 ? "service" : "services"}`;

  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state customer-service-empty full-grid-empty">
        <div class="empty-icon">
          <span class="material-symbols-rounded">design_services</span>
        </div>
        <h3>No services found</h3>
        <p class="text-muted">Try another search or category.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = items.map(item => customerServiceCard(item)).join("");
}

function guestServiceCard(item = {}) {
  return customerServiceCard(item, { guest: true });
}

function customerServiceCard(item = {}, { guest = false } = {}) {
  const id = Number(item.id);
  const name = item.service_name || item.item_name || item.name || "Event Service";
  const category = normalizeServiceCategoryName(`${item.category || ''} ${name}`);
  const parsedDescription = parseCateringDescription(item.description || item.desc || "");
  const descriptionFallbacks = {
    "Catering": "Food and catering support prepared for your event and guests.",
    "Photography & Video": "Professional photo and video coverage for your event.",
    "Host / Emcee": "Professional hosting and program support for your celebration.",
    "Clown / Magician": "Interactive children’s entertainment for birthday celebrations.",
    "Sound Operator": "Professional audio operation and technical sound support.",
    "Light Operator": "Professional lighting operation for your venue and program.",
    "Others": "Additional professional support for your event."
  };
  const desc = String(parsedDescription.publicDescription || "").trim() || descriptionFallbacks[category] || descriptionFallbacks.Others;
  const price = Number(item.price || 0);
  const image = item.image || "";
  const isAvailable = normalize(item.status) === "active";
  const isCustomizable = Number(item.is_customizable || 0) === 1;
  const positiveNumber = value => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
  };
  const countLabel = (value, singular, plural = `${singular}s`) => {
    const count = positiveNumber(value);
    return count == null ? "" : `${count} ${count === 1 ? singular : plural}`;
  };
  const rangeLabel = (minimum, maximum, singular, plural = `${singular}s`) => {
    const min = positiveNumber(minimum);
    const max = positiveNumber(maximum);
    if (min == null && max == null) return "";
    if (min != null && max != null && min !== max) return `${min}\u2013${max} ${plural}`;
    const value = min ?? max;
    return `${value} ${value === 1 ? singular : plural}`;
  };
  const metaItem = (icon, text) => text ? { icon, text } : null;
  const photographySummaryParts = isPhotographyCatalogItem(item) ? [
    metaItem("schedule", rangeLabel(item.min_coverage_hours, item.max_coverage_hours, "hour")),
    metaItem("photo_camera", countLabel(item.photographer_count, "photographer")),
    metaItem("videocam", countLabel(item.videographer_count, "videographer"))
  ].filter(Boolean) : [];
  const hostCount = countLabel(item.personnel_count, "host");
  const audienceCount = positiveNumber(item.max_audience);
  const hostSummaryParts = isHostCatalogItem(item) ? [
    metaItem("schedule", rangeLabel(item.min_coverage_hours, item.max_coverage_hours, "hour")),
    metaItem("mic_external_on", hostCount),
    metaItem("groups", audienceCount == null ? "" : `Up to ${audienceCount} ${audienceCount === 1 ? "guest" : "guests"}`)
  ].filter(Boolean) : [];
  const clownDetails = isClownMagicianCatalogItem(item) ? (parseServiceCustomerOptionsSchema(item).performance_details || {}) : {};
  const clownSummaryParts = isClownMagicianCatalogItem(item) ? [
    metaItem("schedule", countLabel(clownDetails.base_duration_hours, "hour")),
    metaItem("groups", countLabel(clownDetails.performers_included, "performer")),
    metaItem("theater_comedy", String(clownDetails.main_performer_type || "").trim())
  ].filter(Boolean) : [];
  const operatorConfig = operatorCustomerConfig(item);
  const operatorDetails = operatorConfig ? resolveOperatorDisplayDetails(operatorServiceDetails(item), operatorConfig) : {};
  const operatorSummaryParts = isOperatorCatalogItem(item) ? [
    metaItem("schedule", countLabel(operatorDetails.duration, "hour")),
    metaItem("engineering", countLabel(operatorDetails.operators_included, "operator")),
    metaItem(operatorConfig?.icon || "tune", String(operatorDetails.service_scope || "").trim())
  ].filter(Boolean) : [];
  const servingStyleCount = Array.isArray(item.serving_styles) ? item.serving_styles.filter(style => normalize(style.status) === "active").length : 0;
  const cateringSummaryParts = isCateringCatalogItem(item) ? [
    metaItem("restaurant", countLabel(item.dishes_included, "dish", "dishes")),
    metaItem("room_service", countLabel(servingStyleCount, "serving style", "serving styles")),
    metaItem("groups", rangeLabel(item.min_pax, item.max_pax, "guest"))
  ].filter(Boolean) : [];
  const categorySummaryParts = [
    ...cateringSummaryParts,
    ...photographySummaryParts,
    ...hostSummaryParts,
    ...clownSummaryParts,
    ...operatorSummaryParts
  ];

  return `
    <article class="customer-service-card" data-service-card data-service-id="${id}">
      <div class="customer-service-image">
        ${image ? `<img src="${escHtml(image)}" alt="${escHtml(name)}">` : `<div class="customer-service-placeholder"><span class="material-symbols-rounded">${getServiceCategoryIcon(category)}</span><strong>No service image yet</strong></div>`}
        <span class="availability-pill ${isAvailable ? "availability-pill--available" : "availability-pill--neutral"}">
          <span class="material-symbols-rounded">${isAvailable ? "check_circle" : "block"}</span>
          ${isAvailable ? "Available" : "Unavailable"}
        </span>
      </div>
      <div class="customer-service-content">
        <div class="catalog-pill-row">
          <span class="catalog-tag-pill catalog-tag-pill--type">Event Service</span>
          <span class="catalog-tag-pill">${escHtml(category)}</span>
          ${isCustomizable ? `<span class="catalog-tag-pill catalog-tag-pill--customizable"><span class="material-symbols-rounded">tune</span>Customizable</span>` : ""}
        </div>
        <h3>${escHtml(name)}</h3>
        <p>${escHtml(desc)}</p>
        <div class="customer-service-meta">
          <span><span class="material-symbols-rounded">payments</span>From ${formatPesoHtml(price)}</span>
          <span><span class="material-symbols-rounded">event_available</span>${escHtml(item.price_unit || "per service")}</span>
          ${categorySummaryParts.map(part => `<span><span class="material-symbols-rounded">${escHtml(part.icon)}</span>${escHtml(part.text)}</span>`).join("")}
        </div>
        <div class="customer-service-footer">
          <button type="button" class="btn btn-outline btn-sm js-view-service-detail" data-service-id="${id}" data-catalogue-scope="${guest ? "guest" : "customer"}">View Details</button>
          <button type="button" class="btn btn-primary btn-sm js-book-service" data-service-id="${id}" data-catalogue-scope="${guest ? "guest" : "customer"}" ${isAvailable ? "" : "disabled"}><span class="material-symbols-rounded">arrow_forward</span>Book Service</button>
        </div>
      </div>
    </article>
  `;
}

const productDetailState = {
  item: null,
  cartItem: null,
  referenceCleared: false,
  selectedVariantId: null,
  qty: 1,
  galleryIndex: 0,
  serviceStage: "overview",
  catalogueScope: "inventory",
  selectionTarget: "cart",
  hostSelection: { groups: {}, duration_hours: "", notes: "" }
};
const serviceImageViewerState = { images: [], index: 0 };
const hostReferenceFiles = new Map();

const packageDetailState = {
  packageId: null,
  galleryIndex: 0
};

function getInventoryCatalogItem(id) {
  const allItems = [
    ...(Array.isArray(customerInventoryCache) ? customerInventoryCache : []),
    ...(Array.isArray(customerRentalsCache) ? customerRentalsCache : []),
    ...(Array.isArray(guestInventoryCache) ? guestInventoryCache : [])
  ];

  return allItems.find(item => Number(item.id) === Number(id)) || null;
}

function getServiceCatalogItem(id, scope = "customer") {
  const sources = scope === "guest"
    ? [guestServicesCache]
    : [customerServicesCache, guestServicesCache];
  return sources
    .flatMap(source => Array.isArray(source) ? source : [])
    .find(service => Number(service.id) === Number(id)) || null;
}

function openServiceDetailModal(id, { stage = "overview", scope = "customer", cartItem = null, selectionTarget = "cart" } = {}) {
  const service = getServiceCatalogItem(id, scope);
  if (!service) {
    showToast("error", "Service details are unavailable right now.");
    return;
  }
  openProductDetailModal(id, {
    item: service,
    serviceStage: stage,
    catalogueScope: scope,
    cartItem,
    selectionTarget
  });
}

function getProductDetailVariants(item) {
  const variants = Array.isArray(item?.variants) ? item.variants : [];
  return isRentalCatalogItem(item)
    ? variants.filter(variant => !["inactive", "deleted", "archived"].includes(normalize(variant.status)))
    : variants;
}

function getSelectedProductVariant() {
  const item = productDetailState.item;
  const variants = getProductDetailVariants(item);

  if (!variants.length) return null;

  const selected = variants.find(v => Number(v.id) === Number(productDetailState.selectedVariantId));
  if (selected) return selected;
  return isRentalCatalogItem(item)
    ? variants.find(variant => Number(variant.quantity || 0) > 0) || variants[0]
    : variants[0];
}

function getProductDetailImage(item, variant) {
  return variant?.image || item?.image || "";
}

function getProductDetailGalleryImages(item, selectedVariant = null) {
  const images = [
    selectedVariant?.image,
    item?.image,
    ...getProductDetailVariants(item).map(variant => variant.image)
  ].map(src => String(src || "").trim()).filter(Boolean);
  return [...new Set(images)];
}

function getCustomerServiceGalleryItems(service = {}) {
  const category = normalizeServiceCategoryName(service.category || service.item_name || "Others");
  const candidates = [service.image, ...(Array.isArray(service.images) ? service.images : [])]
    .map(image => typeof image === "string" ? { src: image } : image && typeof image === "object" ? { src: image.image || image.url || image.src, title: image.title || "", meta: image.description || "" } : null)
    .filter(image => String(image?.src || "").trim())
    .map(image => ({ src: String(image.src).trim(), title: image.title || service.item_name || service.service_name || category, meta: image.meta || category }));
  return candidates.filter((image, index) => candidates.findIndex(candidate => candidate.src === image.src) === index);
}

function getCustomerServiceMediaIcon(service = {}) {
  return ({ Catering: "restaurant", "Photography & Video": "photo_camera", "Host / Emcee": "mic_external_on", "Clown / Magician": "theater_comedy", "Sound Operator": "graphic_eq", "Light Operator": "light_mode", Others: "design_services" })[normalizeServiceCategoryName(service.category || service.item_name || "Others")] || "design_services";
}

function renderCustomerServiceMedia(service = {}) {
  const images = getCustomerServiceGalleryItems(service);
  const index = Math.min(Math.max(Number(productDetailState.galleryIndex || 0), 0), Math.max(images.length - 1, 0));
  const active = images[index];
  const category = normalizeServiceCategoryName(service.category || service.item_name || "Others");
  if (!active) return `<div class="product-detail-media-main service-media-main"><div class="product-detail-placeholder"><span class="material-symbols-rounded">${getCustomerServiceMediaIcon(service)}</span><strong>${escHtml(category)}</strong><small>No service image available</small></div></div>`;
  return `<div class="service-media-gallery"><div class="product-detail-media-main service-media-main"><button type="button" class="service-media-preview-button js-open-service-image-preview" data-image-index="${index}" aria-label="Enlarge ${escHtml(service.item_name || service.service_name || "service image")}"><img src="${escHtml(active.src)}" alt="${escHtml(service.item_name || service.service_name || "Service")}" class="product-detail-main-img"></button>${images.length > 1 ? `<button type="button" class="product-detail-gallery-nav product-detail-gallery-nav--prev js-product-gallery-prev" aria-label="Previous image"><span class="material-symbols-rounded">chevron_left</span></button><span class="service-media-counter">${index + 1} / ${images.length}</span><button type="button" class="product-detail-gallery-nav product-detail-gallery-nav--next js-product-gallery-next" aria-label="Next image"><span class="material-symbols-rounded">chevron_right</span></button>` : ""}</div>${images.length > 1 ? `<div class="product-detail-thumbs customer-inner-scroll">${images.map((image, imageIndex) => `<button type="button" class="product-detail-thumb js-product-gallery-dot${imageIndex === index ? " is-active" : ""}" data-image-index="${imageIndex}" aria-label="Show image ${imageIndex + 1}"><img src="${escHtml(image.src)}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}</div>`;
}

function renderServiceImageViewer() {
  const viewer = document.getElementById("service-image-viewer");
  const images = serviceImageViewerState.images;
  if (!viewer || !images.length) return;
  serviceImageViewerState.index = (Number(serviceImageViewerState.index || 0) + images.length) % images.length;
  const active = images[serviceImageViewerState.index];
  document.getElementById("service-image-viewer-image").src = active.src;
  document.getElementById("service-image-viewer-image").alt = active.title || "Image preview";
  document.getElementById("service-image-viewer-title").textContent = active.title || "";
  document.getElementById("service-image-viewer-meta").textContent = active.meta || "";
  document.getElementById("service-image-viewer-count").textContent = images.length > 1 ? `${serviceImageViewerState.index + 1} / ${images.length}` : "";
  viewer.querySelectorAll(".service-image-viewer-nav").forEach(button => button.hidden = images.length < 2);
}

function openServiceImageViewer(images = [], index = 0) {
  serviceImageViewerState.images = images.filter(image => String(image?.src || "").trim());
  if (!serviceImageViewerState.images.length) return;
  serviceImageViewerState.index = Number(index || 0);
  const viewer = document.getElementById("service-image-viewer");
  renderServiceImageViewer();
  activateCustomerDialog(viewer, viewer?.querySelector(".service-image-viewer-close"));
}

function closeServiceImageViewer() {
  const viewer = document.getElementById("service-image-viewer");
  deactivateCustomerDialog(viewer);
  serviceImageViewerState.images = [];
  serviceImageViewerState.index = 0;
  if (!document.getElementById("product-detail-modal")?.classList.contains("open")) document.body.classList.remove("modal-open");
}

function moveServiceImageViewer(delta) {
  if (serviceImageViewerState.images.length < 2) return;
  serviceImageViewerState.index += Number(delta || 0);
  renderServiceImageViewer();
}

function getProductDetailGalleryIndex(images = []) {
  const index = Number(productDetailState.galleryIndex || 0);
  return Math.min(Math.max(index, 0), Math.max(images.length - 1, 0));
}

function moveProductDetailGallery(deltaOrIndex = 0, isAbsolute = false) {
  const item = productDetailState.item;
  if (!item) return;
  const images = isServiceCatalogItem(item) ? getCustomerServiceGalleryItems(item).map(image => image.src) : getProductDetailGalleryImages(item, getSelectedProductVariant());
  if (!images.length) return;
  productDetailState.galleryIndex = isAbsolute
    ? Number(deltaOrIndex || 0)
    : (getProductDetailGalleryIndex(images) + Number(deltaOrIndex || 0) + images.length) % images.length;
  renderProductDetailModal();
}

function getProductDetailPrice(item, variant) {
  return Number(item?.price || 0) + Number(variant?.price_adjustment || 0);
}

function getProductDetailStock(item, variant) {
  if (isServiceCatalogItem(item)) return normalize(item.status) === "active" ? 1 : 0;
  if (variant) return Number(variant.quantity || 0);
  return Number(item?.quantity || 0);
}

function getUniqueVariantValues(item, key) {
  return [...new Set(
    getProductDetailVariants(item)
      .map(v => String(v?.[key] || "").trim())
      .filter(Boolean)
  )];
}

function normalizeVariantOption(value) {
  return String(value || "").trim().toLowerCase();
}

function hasAvailableVariantCombination(variants, color, size) {
  return variants.some(variant => {
    const sameColor = normalizeVariantOption(variant.color) === normalizeVariantOption(color);
    const sameSize = normalizeVariantOption(variant.size) === normalizeVariantOption(size);
    const hasStock = Number(variant.quantity || 0) > 0;

    return sameColor && sameSize && hasStock;
  });
}

function getStoredServiceModalSelection(item = null) {
  const stored = item?.host_selection;
  if (!stored) return { groups: {}, duration_hours: "", notes: "" };
  const groups = {};
  (stored.groups || []).forEach(group => {
    groups[Number(group.group_id)] = (group.selected_options || []).map(option => Number(option.option_id)).filter(Boolean);
  });
  const serviceId = Number(item?.service_id || productDetailState.item?.id || 0);
  const requiresLiveReference = Number(productDetailState.item?.requires_reference_image || 0) === 1;
  const storedReferences = Array.isArray(stored.reference_images) ? stored.reference_images : [];
  return {
    ...stored,
    groups,
    duration_hours: stored.duration_hours || "",
    notes: stored.special_performance_requests || stored.special_sound_requests || stored.special_lighting_requests || stored.special_hosting_requests || stored.customer_notes || "",
    customer_notes: stored.customer_notes || "",
    custom_preference: stored.custom_preference || "",
    reference_images: requiresLiveReference && !hostReferenceFiles.has(serviceId) ? [] : storedReferences
  };
}

function getServiceReferenceImagesForCart(referenceFile = null) {
  if (referenceFile) return [{ name: referenceFile.name }];
  if (productDetailState.referenceCleared) return [];
  const serviceId = Number(productDetailState.item?.id || productDetailState.cartItem?.service_id || 0);
  const liveFile = hostReferenceFiles.get(serviceId);
  if (liveFile) return [{ name: liveFile.name }];
  if (Number(productDetailState.item?.requires_reference_image || 0) === 1) return [];
  const stored = productDetailState.cartItem?.host_selection?.reference_images;
  return Array.isArray(stored) ? stored : [];
}

function openProductDetailModal(id, options = {}) {
  const requestedStage = typeof options === "string" ? options : options.serviceStage || "overview";
  const cartItem = typeof options === "object" ? options.cartItem || null : null;
  const item = typeof options === "object" && options.item
    ? options.item
    : getInventoryCatalogItem(id);

  if (!item) {
    showToast("error", "Item not found.");
    return;
  }

  const variants = getProductDetailVariants(item);
  const firstAvailableVariant =
    variants.find(v => Number(v.quantity || 0) > 0) ||
    variants[0] ||
    null;

  productDetailState.item = item;
  productDetailState.selectedVariantId = firstAvailableVariant?.id || null;
  productDetailState.qty = 1;
  productDetailState.galleryIndex = 0;
  productDetailState.serviceStage = requestedStage === "booking" && isServiceCatalogItem(item) ? "booking" : "overview";
  productDetailState.catalogueScope = typeof options === "object" && options.catalogueScope
    ? options.catalogueScope
    : "inventory";
  productDetailState.selectionTarget = typeof options === "object" && options.selectionTarget === "checkout-addon"
    ? "checkout-addon"
    : "cart";
  const storedCartItem = cartItem || (productDetailState.serviceStage === "booking"
    ? DB.cart().find(entry => String(entry.item_type || "").toLowerCase() === "event_service" && Number(entry.service_id || 0) === Number(item.id || 0))
    : null);
  productDetailState.cartItem = storedCartItem;
  productDetailState.referenceCleared = false;
  productDetailState.hostSelection = getStoredServiceModalSelection(storedCartItem);

  renderProductDetailModal();

  const modal = document.getElementById("product-detail-modal");
  if (modal) {
    modal.classList.toggle("service-detail-modal", isServiceCatalogItem(item));
    activateCustomerDialog(modal, modal.querySelector(".product-detail-close"));
  }
  syncTransactionalChatbotVisibility();
}

function closeProductDetailModal() {
  closeServiceImageViewer();
  const modal = document.getElementById("product-detail-modal");
  if (modal) {
    deactivateCustomerDialog(modal);
    modal.classList.remove("service-detail-modal");
  }

  productDetailState.item = null;
  productDetailState.cartItem = null;
  productDetailState.referenceCleared = false;
  productDetailState.selectedVariantId = null;
  productDetailState.qty = 1;
  productDetailState.galleryIndex = 0;
  productDetailState.serviceStage = "overview";
  productDetailState.catalogueScope = "inventory";
  productDetailState.selectionTarget = "cart";
  syncTransactionalChatbotVisibility();
}

function renderCustomerServiceCategoryDetails(service = {}) {
  if (isCateringCatalogItem(service)) return renderCateringDetails(service);
  if (isPhotographyCatalogItem(service)) return renderPhotographyDetails(service);
  if (isHostCatalogItem(service)) return renderHostDetails(service);
  if (isClownMagicianCatalogItem(service)) return renderClownDetails(service);
  if (isOperatorCatalogItem(service)) return renderOperatorDetails(service);
  return "";
}

function getActiveServiceChildren(service = {}, activeKey, fallbackKey, activeStatus) {
  const source = Array.isArray(service[activeKey]) ? service[activeKey] : Array.isArray(service[fallbackKey]) ? service[fallbackKey] : [];
  const serviceId = Number(service.id || service.service_id || 0);
  return source.filter(row => {
    if (!row || typeof row !== "object" || !Number(row.id)) return false;
    if (Number(row.service_id || serviceId) !== serviceId) return false;
    return normalize(row.status || activeStatus) === activeStatus;
  });
}

function getCateringBookingData(service = {}) {
  const styles = getActiveServiceChildren(service, "active_serving_styles", "serving_styles", "active");
  const rules = getActiveServiceChildren(service, "active_dish_category_rules", "dish_category_rules", "active");
  const dishes = getActiveServiceChildren(service, "active_dishes", "dishes", "available");
  return { styles, rules, dishes };
}

function getPhotographyBookingData(service = {}) {
  return {
    coverageTypes: getActiveServiceChildren(service, "active_coverage_types", "coverage_types", "active"),
    deliverables: getActiveServiceChildren(service, "active_deliverables", "deliverables", "active")
  };
}

function getGenericServiceBookingGroups(service = {}) {
  if (normalizeServiceCategoryName(service.category || "") !== "Others") return [];
  return (Array.isArray(service.option_groups) ? service.option_groups : [])
    .filter(group => normalize(group?.status) === "active" && !["supported event types", "special program requests"].includes(normalize(group.group_name)))
    .map(group => ({ ...group, options: (Array.isArray(group.options) ? group.options : []).filter(option => normalize(option?.status) === "active" && Number(option.id)) }))
    .filter(group => Number(group.id) && group.options.length);
}

function serviceChoiceInstruction(rule = {}) {
  const min = Math.max(0, Number(rule.min_choices || 0));
  const max = Math.max(min, Number(rule.max_choices ?? min));
  if (Number(rule.is_required || 0) !== 1) return max > 0 ? `Optional - choose up to ${max}` : "Optional";
  if (min === max) return `Choose exactly ${min}`;
  return `Choose ${min}-${max}`;
}

function renderStructuredServiceNotes(service = {}, selection = {}, labels = {}) {
  const existingReference = (selection.reference_images || []).find(file => file?.name || file?.path) || null;
  const requiresReference = Number(service.requires_reference_image || 0) === 1;
  const hasCustomization = Number(service.is_customizable || 0) === 1;
  const referenceName = existingReference?.name || String(existingReference?.path || "").split("/").pop() || "";
  return `<section class="host-booking-details structured-service-notes"><div class="clown-reference-heading"><div><h4>${escHtml(labels.title || "Preferences and Reference")}</h4><p>${escHtml(labels.description || "Optionally share preferences or a reference image for staff.")}</p></div>${requiresReference ? `<span class="service-required-badge">Required image</span>` : `<span class="optional-field-badge">Optional</span>`}</div><label><span class="field-label-text">${escHtml(labels.notesLabel || "Customer Notes")}</span><textarea rows="4" data-host-notes maxlength="1000" placeholder="${escHtml(labels.notesPlaceholder || "Share any helpful instructions for this service.")}">${escHtml(selection.customer_notes || selection.notes || "")}</textarea></label>${hasCustomization ? `<label><span class="field-label-text">Custom Preference</span><textarea rows="3" data-service-custom-preference maxlength="500" placeholder="Describe your preferred style, theme, or customization.">${escHtml(selection.custom_preference || "")}</textarea></label>` : ""}<div class="host-reference-upload"><div class="clown-upload-label"><strong>${escHtml(labels.imageLabel || "Reference Image")}${requiresReference ? `<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>` : ""}</strong><span>${requiresReference ? "Required" : "Optional"}</span></div><label class="custom-item-upload"><span class="material-symbols-rounded">upload_file</span><span class="custom-item-upload-copy"><strong data-host-reference-choose-label data-empty-label="Choose ${requiresReference ? "Image" : "Optional Image"}">${existingReference ? "Replace Image" : `Choose ${requiresReference ? "Image" : "Optional Image"}`}</strong><small>${escHtml(labels.imageHelp || "PNG or JPG, up to 5 MB.")}</small></span><input type="file" accept="image/*" data-host-reference data-csp-change="previewHostReference" data-csp-arg-0="" data-csp-arg-0-kind="element" hidden></label><div class="host-reference-preview" data-host-reference-preview data-empty-hidden="true"${existingReference ? "" : " hidden"}>${existingReference ? `<span>${escHtml(referenceName)}</span>` : "No reference image selected."}</div><div class="clown-reference-actions" data-host-reference-actions${existingReference ? "" : " hidden"}><button type="button" class="row-action danger" data-csp-click="clearHostReference">Remove Image</button></div></div></section>`;
}

function renderCateringBookingConfiguration(service = {}) {
  const { styles, rules, dishes } = getCateringBookingData(service);
  const selection = productDetailState.hostSelection || {};
  const selectedDishIds = new Set((selection.dish_groups || []).flatMap(group => group.dishes || []).map(dish => Number(dish.dish_id)).filter(Boolean));
  const selectedStyleId = Number(selection.serving_style_id || 0);
  const inclusions = parseCustomerCateringInclusions(service.included_staff_materials || "");
  const minPax = Number(service.min_pax || 0);
  const maxPax = Number(service.max_pax || 0);
  const paxSummary = minPax && maxPax ? `Suitable for ${minPax}-${maxPax} guests.` : minPax ? `Suitable for ${minPax} or more guests.` : maxPax ? `Suitable for up to ${maxPax} guests.` : "Guest count will be confirmed during checkout.";
  const styleMarkup = styles.length ? `<fieldset class="service-config-group" data-service-config-group><legend>Serving Style<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></legend><p>Choose one serving arrangement for your event.</p><div class="checkout-serving-style-grid">${styles.map(style => `<label class="checkout-serving-style-card"><input type="radio" name="catering-serving-style" value="${Number(style.id)}" data-catering-serving-style-id="${Number(style.id)}" data-csp-change="syncCateringServiceBookingSelections"${Number(style.id) === selectedStyleId ? " checked" : ""}><span class="checkout-dish-copy"><strong>${escHtml(style.style_name || style.serving_style_name || "Serving style")}</strong>${style.description ? `<small>${escHtml(style.description)}</small>` : ""}</span></label>`).join("")}</div></fieldset>` : "";
  const dishGroups = rules.map(rule => {
    const categoryName = String(rule.category_name || "Other").trim();
    const available = dishes.filter(dish => normalize(dish.dish_category || "Other") === normalize(categoryName));
    const minimum = Math.max(0, Number(rule.min_choices || 0));
    const maximum = Math.max(minimum, Number(rule.max_choices ?? minimum));
    const isRequired = Number(rule.is_required || 0) === 1;
    return `<fieldset class="service-config-group service-catering-choice-group" data-catering-dish-group data-category-name="${escHtml(categoryName)}" data-min-choices="${minimum}" data-max-choices="${maximum}" data-required="${isRequired ? "1" : "0"}"><legend>${escHtml(categoryName)}${isRequired ? `<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>` : ""}</legend><p>${escHtml(serviceChoiceInstruction(rule))}</p>${available.length ? `<div class="checkout-dish-grid">${available.map(dish => `<label class="checkout-dish-card"><input type="checkbox" value="${Number(dish.id)}" data-catering-dish-id="${Number(dish.id)}" data-csp-change="syncCateringServiceBookingSelections"${selectedDishIds.has(Number(dish.id)) ? " checked" : ""}><span class="checkout-dish-thumb">${dish.image ? `<img src="${escHtml(dish.image)}" alt="">` : `<span class="material-symbols-rounded">restaurant</span>`}</span><span class="checkout-dish-copy"><strong>${escHtml(dish.dish_name || "Dish")}</strong>${dish.description ? `<small>${escHtml(dish.description)}</small>` : ""}</span></label>`).join("")}</div>` : `<div class="service-config-empty">No available dishes in this category.</div>`}</fieldset>`;
  }).join("");
  const inclusionMarkup = inclusions.staff.length || inclusions.materials.length ? `<section class="service-config-readonly"><h4>Included Staff and Materials</h4>${inclusions.staff.length ? `<div><strong>Staff</strong>${renderCustomerCateringInclusionList(inclusions.staff)}</div>` : ""}${inclusions.materials.length ? `<div><strong>Materials</strong>${renderCustomerCateringInclusionList(inclusions.materials)}</div>` : ""}</section>` : "";
  return `<section class="product-detail-host-config service-category-config service-catering-config"><div class="product-detail-section-head"><div><strong>Configure this Catering service</strong><p>Select a serving style and menu choices. Guest count is collected during checkout.</p></div></div><div class="service-config-range"><span class="material-symbols-rounded">groups</span><strong>${escHtml(paxSummary)}</strong></div>${styleMarkup}${dishGroups}${inclusionMarkup}${renderStructuredServiceNotes(service, selection, { title: "Catering Preferences and Reference", description: "Share optional menu, presentation, or event instructions for staff.", notesLabel: "Catering Notes", notesPlaceholder: "Share dietary notes, serving instructions, or other event details.", imageLabel: service.reference_image_label || "Menu or Theme Reference", imageHelp: service.reference_image_help_text || "Upload a helpful menu, setup, or theme image when needed." })}<div class="host-price-summary" data-service-config-price-summary><span>Base service <strong>${formatPesoHtml(service.price || 0)}</strong></span><span>Selected add-ons <strong>${formatPesoHtml(0)}</strong></span><b>Estimated subtotal <strong>${formatPesoHtml(service.price || 0)}</strong></b></div></section>`;
}

function renderPhotographyBookingConfiguration(service = {}) {
  const { coverageTypes, deliverables } = getPhotographyBookingData(service);
  const selection = productDetailState.hostSelection || {};
  const selectedCoverageId = Number(selection.coverage_type_id || 0);
  const selectedOptionalIds = new Set((selection.optional_deliverables || []).map(row => Number(row.deliverable_id)).filter(Boolean));
  const included = deliverables.filter(row => Boolean(Number(row.is_included || 0)));
  const optional = deliverables.filter(row => Boolean(Number(row.is_optional_addon || 0)) && !Boolean(Number(row.is_included || 0)));
  const durationRange = CustomerUiUtils.getDurationRange({
    minimum: service.min_coverage_hours,
    maximum: service.max_coverage_hours
  });
  const minHours = durationRange.minimum || 1;
  const maxHours = durationRange.maximum;
  const savedDuration = Number(selection.duration_hours || minHours || 0);
  const wholeHourChoices = Number.isInteger(minHours) && Number.isInteger(maxHours) && minHours > 0 && maxHours >= minHours && maxHours - minHours <= 24;
  const durationControl = wholeHourChoices ? `<select data-photography-duration>${Array.from({ length: maxHours - minHours + 1 }, (_, index) => minHours + index).map(hours => `<option value="${hours}"${hours === savedDuration ? " selected" : ""}>${hours} hour${hours === 1 ? "" : "s"}</option>`).join("")}</select>` : `<input type="number" data-photography-duration min="${minHours}"${maxHours != null ? ` max="${maxHours}"` : ""} step="1" value="${savedDuration || minHours}">`;
  const coverageMarkup = coverageTypes.length ? `<fieldset class="service-config-group" data-service-config-group><legend>Coverage Type<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></legend><p>Choose one coverage option.</p><div class="service-photography-choice-grid">${coverageTypes.map(coverage => `<label class="product-detail-host-option"><input type="radio" name="photography-coverage" value="${Number(coverage.id)}" data-photography-coverage-id="${Number(coverage.id)}"${Number(coverage.id) === selectedCoverageId ? " checked" : ""}><span><strong>${escHtml(coverage.coverage_name || "Coverage")}</strong>${coverage.description ? `<small>${escHtml(coverage.description)}</small>` : ""}</span></label>`).join("")}</div></fieldset>` : "";
  const includedMarkup = included.length ? `<section class="service-config-readonly"><h4>Included Deliverables</h4><div class="service-deliverable-list">${included.map(row => `<div><span class="material-symbols-rounded">check_circle</span><span><strong>${escHtml(row.deliverable_name || "Deliverable")}</strong>${row.description ? `<small>${escHtml(row.description)}</small>` : ""}</span>${Number(row.default_quantity || 0) > 0 ? `<em>${escHtml(`${row.default_quantity} ${row.unit || "item"}${Number(row.default_quantity) === 1 ? "" : "s"}`)}</em>` : ""}</div>`).join("")}</div></section>` : "";
  const optionalMarkup = optional.length ? `<fieldset class="service-config-group"><legend>Optional Deliverables</legend><p>Select any paid add-ons you want included.</p><div class="service-deliverable-list service-deliverable-options">${optional.map(row => `<label><input type="checkbox" value="${Number(row.id)}" data-photography-deliverable-id="${Number(row.id)}" data-csp-change="syncPhotographyServiceBookingSelections"${selectedOptionalIds.has(Number(row.id)) ? " checked" : ""}><span><strong>${escHtml(row.deliverable_name || "Deliverable")}</strong>${row.description ? `<small>${escHtml(row.description)}</small>` : ""}</span><em>+ ${formatPesoHtml(row.addon_price || 0)}</em></label>`).join("")}</div></fieldset>` : "";
  return `<section class="product-detail-host-config service-category-config service-photography-config"><div class="product-detail-section-head"><div><strong>Configure this Photography &amp; Video service</strong><p>Choose your coverage, duration, and optional deliverables before continuing.</p></div></div>${coverageMarkup}<div class="host-booking-details service-duration-field"><label><span class="field-label-text">Coverage Duration <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></span>${durationControl}${durationRange.text ? `<small class="service-duration-range">${escHtml(durationRange.text)}</small>` : ""}</label></div>${includedMarkup}${optionalMarkup}${renderStructuredServiceNotes(service, selection, { title: "Coverage Preferences and Reference", description: "Share optional shot preferences or an event reference for the media team.", notesLabel: "Photography and Video Notes", notesPlaceholder: "Share important moments, shot preferences, names, or other coverage instructions.", imageLabel: service.reference_image_label || "Event Reference Image", imageHelp: service.reference_image_help_text || "Upload a helpful shot list, mood, or event reference when needed." })}<div class="host-price-summary" data-service-config-price-summary><span>Base service <strong>${formatPesoHtml(service.price || 0)}</strong></span><span>Selected add-ons <strong>${formatPesoHtml(0)}</strong></span><b>Estimated subtotal <strong>${formatPesoHtml(service.price || 0)}</strong></b></div></section>`;
}

function renderGenericServiceBookingConfiguration(service = {}) {
  const groups = getGenericServiceBookingGroups(service);
  const selection = productDetailState.hostSelection || { groups: {} };
  if (!groups.length) {
    const category = normalizeServiceCategoryName(service.category || service.item_name || "Service");
    return `<section class="service-booking-ready"><span class="material-symbols-rounded" aria-hidden="true">event_available</span><div><strong>Ready to add</strong><p>No additional ${escHtml(category)} options are required. Event details will be collected during checkout.</p></div></section>`;
  }
  const groupMarkup = groups.map(group => {
    const inputType = group.selection_mode === "single" ? "radio" : "checkbox";
    const required = Number(group.is_required || 0) === 1;
    return `<fieldset class="service-config-group" data-generic-service-group data-group-id="${Number(group.id)}" data-min-selections="${Math.max(0, Number(group.min_selections || 0))}" data-max-selections="${group.max_selections == null ? "" : Math.max(0, Number(group.max_selections))}" data-required="${required ? "1" : "0"}"><legend>${escHtml(group.group_name || "Options")}${required ? `<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>` : ""}</legend>${group.description ? `<p>${escHtml(group.description)}</p>` : ""}<div class="service-photography-choice-grid">${group.options.map(option => `<label class="product-detail-host-option"><input type="${inputType}" name="generic-service-group-${Number(group.id)}" value="${Number(option.id)}" data-generic-service-option-id="${Number(option.id)}" data-csp-change="syncGenericServiceBookingSelections"${selection.groups?.[Number(group.id)]?.includes(Number(option.id)) ? " checked" : ""}><span>${escHtml(option.option_name || "Option")}</span>${Number(option.is_optional_addon || 0) === 1 && Number(option.is_included || 0) !== 1 ? `<strong>+ ${formatPesoHtml(option.addon_price || 0)}</strong>` : ""}</label>`).join("")}</div></fieldset>`;
  }).join("");
  return `<section class="product-detail-host-config service-category-config"><div class="product-detail-section-head"><div><strong>Configure this service</strong><p>Complete the available customer choices before adding this service.</p></div></div>${groupMarkup}${renderStructuredServiceNotes(service, selection)}<div class="host-price-summary" data-service-config-price-summary><span>Base service <strong>${formatPesoHtml(service.price || 0)}</strong></span><span>Selected add-ons <strong>${formatPesoHtml(0)}</strong></span><b>Estimated subtotal <strong>${formatPesoHtml(service.price || 0)}</strong></b></div></section>`;
}

function serviceHasCustomerSelectableChoices(service = {}) {
  if (Number(service.requires_reference_image || 0) === 1) return true;
  if (isHostCatalogItem(service) || isClownMagicianCatalogItem(service) || isOperatorCatalogItem(service)) return true;
  if (isCateringCatalogItem(service)) {
    const data = getCateringBookingData(service);
    return data.styles.length > 0 || data.rules.some(rule => data.dishes.some(dish => normalize(dish.dish_category || "Other") === normalize(rule.category_name || "Other")));
  }
  if (isPhotographyCatalogItem(service)) {
    const data = getPhotographyBookingData(service);
    return data.coverageTypes.length > 0 || data.deliverables.some(row => Number(row.is_optional_addon || 0) === 1) || Number(service.max_coverage_hours || 0) > Number(service.min_coverage_hours || 0);
  }
  if (getGenericServiceBookingGroups(service).length) return true;
  return false;
}

function updateStructuredServicePriceSummary(addonTotal = 0) {
  const service = productDetailState.item || {};
  const summary = document.querySelector("[data-service-config-price-summary]");
  if (!summary) return;
  const basePrice = Number(service.price || 0);
  summary.innerHTML = `<span>Base service <strong>${formatPesoHtml(basePrice)}</strong></span><span>Selected add-ons <strong>${formatPesoHtml(addonTotal)}</strong></span><b>Estimated subtotal <strong>${formatPesoHtml(basePrice + addonTotal)}</strong></b>`;
}

function syncCateringServiceBookingSelections() {
  document.querySelectorAll("[data-catering-dish-group]").forEach(group => {
    const inputs = [...group.querySelectorAll("[data-catering-dish-id]")];
    const selected = inputs.filter(input => input.checked);
    const maximum = Math.max(0, Number(group.dataset.maxChoices || 0));
    const limitReached = maximum > 0 && selected.length >= maximum;
    inputs.forEach(input => {
      const disabled = limitReached && !input.checked;
      input.disabled = disabled;
      input.closest(".checkout-dish-card")?.classList.toggle("is-disabled", disabled);
    });
  });
  updateStructuredServicePriceSummary(0);
}

function syncPhotographyServiceBookingSelections() {
  const service = productDetailState.item || {};
  const { deliverables } = getPhotographyBookingData(service);
  const addonTotal = [...document.querySelectorAll("[data-photography-deliverable-id]:checked")].reduce((sum, input) => {
    const deliverable = deliverables.find(row => Number(row.id) === Number(input.dataset.photographyDeliverableId));
    return sum + Math.max(0, Number(deliverable?.addon_price || 0));
  }, 0);
  updateStructuredServicePriceSummary(addonTotal);
}

function syncGenericServiceBookingSelections() {
  const groups = getGenericServiceBookingGroups(productDetailState.item || {});
  let addonTotal = 0;
  groups.forEach(group => {
    const groupElement = document.querySelector(`[data-generic-service-group][data-group-id="${Number(group.id)}"]`);
    const inputs = [...(groupElement?.querySelectorAll("[data-generic-service-option-id]") || [])];
    const selected = inputs.filter(input => input.checked);
    const maximum = group.max_selections == null ? 0 : Math.max(0, Number(group.max_selections));
    const limitReached = maximum > 0 && selected.length >= maximum;
    inputs.forEach(input => { input.disabled = limitReached && !input.checked; });
    selected.forEach(input => {
      const option = group.options.find(row => Number(row.id) === Number(input.value));
      if (Number(option?.is_optional_addon || 0) === 1 && Number(option?.is_included || 0) !== 1) addonTotal += Math.max(0, Number(option.addon_price || 0));
    });
  });
  updateStructuredServicePriceSummary(addonTotal);
}

function renderCustomerServiceBookingFields(service = {}) {
  if (isCateringCatalogItem(service)) return renderCateringBookingConfiguration(service);
  if (isPhotographyCatalogItem(service)) return renderPhotographyBookingConfiguration(service);
  if (isHostCatalogItem(service)) return renderHostBookingConfiguration(service);
  if (isClownMagicianCatalogItem(service)) return renderClownBookingConfiguration(service);
  if (isOperatorCatalogItem(service)) return renderOperatorBookingConfiguration(service);
  return renderGenericServiceBookingConfiguration(service);
}

function renderCustomerServiceCompactSummary(service = {}, price = 0) {
  const category = normalizeServiceCategoryName(service.category || service.item_name || "Others");
  const description = parseCateringDescription(service.description || "").publicDescription;
  const thumbnail = getCustomerServiceGalleryItems(service)[0];
  return `<aside class="service-booking-summary"><div class="service-booking-summary-media">${thumbnail ? `<img src="${escHtml(thumbnail.src)}" alt="${escHtml(service.item_name || service.service_name || "Service")}">` : `<span class="material-symbols-rounded">${getCustomerServiceMediaIcon(service)}</span>`}</div><div class="service-booking-summary-copy"><span class="catalog-tag-pill">${escHtml(category)}</span><h3>${escHtml(service.item_name || service.service_name || "Service")}</h3>${description ? `<p>${escHtml(description)}</p>` : ""}<div class="service-booking-summary-price"><span>Price</span><strong>${formatPesoHtml(price)}</strong><small>${escHtml(service.price_unit || "per service")}</small></div></div></aside>`;
}

function renderCustomerServiceCustomization(service = {}) {
  if (Number(service.is_customizable || 0) !== 1 || isOperatorCatalogItem(service) || isCateringCatalogItem(service) || isPhotographyCatalogItem(service)) return "";
  return `<div class="custom-item-request-box"><div class="custom-item-request-head"><span class="material-symbols-rounded">design_services</span><div><strong>Customization Request</strong><p>Send your preferred design, description, or reference image to staff.</p></div></div><textarea id="custom-item-message" class="custom-item-textarea form-input" rows="4" placeholder="Describe your preferred theme, colors, name, or event details."></textarea><label class="custom-item-upload"><span class="material-symbols-rounded">upload_file</span><span class="custom-item-upload-copy"><strong>Attach reference image</strong><small>PNG or JPG, optional</small></span><input type="file" id="custom-item-image" accept="image/*" hidden></label><button type="button" class="btn btn-outline w-full js-send-custom-item-request"><span class="material-symbols-rounded">send</span>Send Request to Staff</button></div>`;
}

function syncCateringMenuPreviewControls() {
  const track = document.querySelector("[data-service-menu-track]");
  const actions = track?.closest(".service-menu-preview")?.querySelector(".service-menu-preview-actions");
  if (!track || !actions) return;
  actions.hidden = track.scrollWidth <= track.clientWidth + 2;
}

function renderCustomerServiceModal(root, service, { price, stock, categoryLabel, description } = {}) {
  const stage = productDetailState.serviceStage === "booking" ? "booking" : "overview";
  const isGuestPreview = productDetailState.catalogueScope === "guest" && !getLoggedInCustomer();
  const isEditingService = Boolean(productDetailState.cartItem);
  const isCheckoutAddon = productDetailState.selectionTarget === "checkout-addon";
  const bookingActionLabel = isCheckoutAddon
    ? isEditingService ? "Save Add-on Changes" : "Add Configured Add-on"
    : isEditingService ? "Save Service Changes" : serviceHasCustomerSelectableChoices(service) ? "Add Configured Service" : "Add Service";
  const availabilityLabel = stock > 0 ? "Available" : "Unavailable";
  const overview = `<div class="service-overview-layout"><section class="product-detail-media-column">${renderCustomerServiceMedia(service)}<div class="product-detail-price-box"><span>Price</span><div class="product-detail-price">${formatPesoHtml(price)}</div><small>${escHtml(service.price_unit || "per service")}</small></div></section><section class="product-detail-info"><div class="product-detail-pill-row"><span class="catalog-tag-pill">${escHtml(categoryLabel)}</span></div>${description ? `<p class="product-detail-desc">${escHtml(description)}</p>` : ""}${renderCustomerServiceCategoryDetails(service)}</section></div>${isCateringCatalogItem(service) ? renderCateringMenuPreview(service) : ""}`;
  const booking = `<div class="service-booking-layout">${renderCustomerServiceCompactSummary(service, price)}<section class="service-booking-fields">${renderCustomerServiceBookingFields(service)}${renderCustomerServiceCustomization(service)}</section></div>`;
  root.innerHTML = `<div class="product-detail-shell service-detail-shell" data-service-stage="${stage}"><div class="product-detail-head"><div><span class="product-detail-eyebrow">${stage === "overview" ? "Service Details" : "Service Booking"}</span><h2 id="product-detail-title">${escHtml(service.item_name || service.service_name || "Service")}</h2><span class="availability-pill ${stock > 0 ? "availability-pill--available" : "availability-pill--unavailable"}"><span class="material-symbols-rounded">${stock > 0 ? "check_circle" : "block"}</span>${availabilityLabel}</span></div><button type="button" class="product-detail-close js-close-product-detail" aria-label="Close details"><span class="material-symbols-rounded">close</span></button></div><div class="product-detail-body service-detail-body customer-inner-scroll">${stage === "overview" ? overview : booking}</div><div class="product-detail-actions"><button type="button" class="btn btn-outline js-close-product-detail">${isGuestPreview ? "Close" : "Cancel"}</button><button type="button" class="btn btn-primary ${stage === "overview" ? "js-open-service-booking" : "js-add-selected-product-to-cart"}" ${stock <= 0 ? "disabled" : ""}><span class="material-symbols-rounded">${stock > 0 ? stage === "booking" && isEditingService ? "save" : stage === "booking" ? "add_shopping_cart" : "arrow_forward" : "block"}</span>${stock > 0 ? isGuestPreview ? "Book Service" : stage === "overview" ? "Continue to Booking" : bookingActionLabel : "Unavailable"}</button></div></div>`;
  if (stage === "overview") requestAnimationFrame(syncCateringMenuPreviewControls);
  if (stage === "booking" && (isHostCatalogItem(service) || isClownMagicianCatalogItem(service) || isOperatorCatalogItem(service) || isCateringCatalogItem(service) || isPhotographyCatalogItem(service))) enhanceHostSpecialRequestField();
  if (stage === "booking" && isCateringCatalogItem(service)) requestAnimationFrame(syncCateringServiceBookingSelections);
  if (stage === "booking" && isPhotographyCatalogItem(service)) requestAnimationFrame(syncPhotographyServiceBookingSelections);
  if (stage === "booking" && getGenericServiceBookingGroups(service).length) requestAnimationFrame(syncGenericServiceBookingSelections);
}

function renderProductDetailModal() {
  const root = document.getElementById("product-detail-content");
  const item = productDetailState.item;

  if (!root || !item) return;

  const variants = getProductDetailVariants(item);
  const selectedVariant = getSelectedProductVariant();
  const galleryImages = getProductDetailGalleryImages(item, selectedVariant);
  const galleryIndex = getProductDetailGalleryIndex(galleryImages);
  const image = galleryImages[galleryIndex] || getProductDetailImage(item, selectedVariant);
  const price = getProductDetailPrice(item, selectedVariant);
  const stock = getProductDetailStock(item, selectedVariant);
  const parsedDescription = parseCateringDescription(item.description || "");
  const isServiceItem = isServiceCatalogItem(item);
  const isRentalItem = isRentalCatalogItem(item);
  const isSaleItem = isShopCatalogItem(item);
  const allowCustomization = Number(item.is_customizable || 0) === 1 && !isOperatorCatalogItem(item) && !isRentalItem;
  const categoryLabel = isServiceItem
    ? normalizeServiceCategoryName(`${item.category || ""} ${item.item_name || ""}`)
    : (item.category || "Party Item");
  const availabilityLabel = isRentalItem
    ? stock <= 0 ? "Currently unavailable" : stock <= 5 ? "Limited inventory" : `${stock} unit${stock === 1 ? "" : "s"} in inventory`
    : stock > 0 ? (isServiceItem ? `${stock} slot${stock === 1 ? "" : "s"} available` : `${stock} available`) : "Unavailable";
  if (isServiceItem) {
    renderCustomerServiceModal(root, item, { price, stock, categoryLabel, description: parsedDescription.publicDescription || categoryLabel });
    return;
  }
  const addonCandidates = isRentalItem ? [] : [
    ...(Array.isArray(customerInventoryCache) ? customerInventoryCache : []),
    ...(Array.isArray(guestInventoryCache) ? guestInventoryCache : [])
  ]
    .filter(candidate => String(candidate.item_type || "").toLowerCase() === "event_addon")
    .filter(candidate => Number(candidate.quantity || candidate.available_stock || 0) > 0)
    .filter(candidate => Number(candidate.id) !== Number(item.id))
    .slice(0, 4);

  if (productDetailState.qty > stock) {
    productDetailState.qty = Math.max(1, stock);
  }

  const colors = getUniqueVariantValues(item, "color");
  const sizes = getUniqueVariantValues(item, "size");

  const selectedColor = selectedVariant?.color || "";
  const selectedSize = selectedVariant?.size || "";
  const isColorDisabled = (color) => {
    if (isRentalItem) {
      return !variants.some(variant => normalizeVariantOption(variant.color) === normalizeVariantOption(color) && Number(variant.quantity || 0) > 0);
    }
    if (!selectedSize) return false;
    return !hasAvailableVariantCombination(variants, color, selectedSize);
  };

  const isSizeDisabled = (size) => {
    if (isRentalItem) {
      return !variants.some(variant => normalizeVariantOption(variant.size) === normalizeVariantOption(size) && Number(variant.quantity || 0) > 0);
    }
    if (!selectedColor) return false;
    return !hasAvailableVariantCombination(variants, selectedColor, size);
  };

  root.innerHTML = `
    <div class="product-detail-shell ${isRentalItem ? "rental-detail-shell" : ""}">
      <div class="product-detail-head">
        <div>
          <span class="product-detail-eyebrow">${isServiceItem ? "Service Details" : isRentalItem ? "Rental Details" : "Shop Item Details"}</span>
          <h2 id="product-detail-title">${escHtml(item.item_name || "Unnamed Item")}</h2>
          ${isRentalItem ? `<span class="availability-pill ${stock > 0 ? stock <= 5 ? "availability-pill--limited" : "availability-pill--available" : "availability-pill--unavailable"}"><span class="material-symbols-rounded">${stock > 0 ? "inventory_2" : "block"}</span>${escHtml(availabilityLabel)}</span>` : ""}
        </div>
        <button type="button" class="product-detail-close js-close-product-detail" aria-label="Close details">
          <span class="material-symbols-rounded">close</span>
        </button>
      </div>

      <div class="product-detail-body customer-inner-scroll">
        <section class="product-detail-media-column">
          <div class="product-detail-media-main">
          ${
            image
              ? `
                <img src="${escHtml(image)}" alt="${escHtml(item.item_name || "Item")}" class="product-detail-main-img">
                ${galleryImages.length > 1 ? `
                  <button type="button" class="product-detail-gallery-nav product-detail-gallery-nav--prev js-product-gallery-prev" aria-label="Previous image"><span class="material-symbols-rounded">chevron_left</span></button>
                  <button type="button" class="product-detail-gallery-nav product-detail-gallery-nav--next js-product-gallery-next" aria-label="Next image"><span class="material-symbols-rounded">chevron_right</span></button>
                ` : ""}
              `
              : `
                <div class="product-detail-placeholder">
                  <span class="material-symbols-rounded">${isServiceItem ? getServiceCategoryIcon(categoryLabel) : isRentalItem ? getRentalCategoryIcon(categoryLabel) : "image"}</span>
                  <strong>${isServiceItem || isRentalItem ? escHtml(categoryLabel) : "No Image Available"}</strong>
                </div>
              `
          }

          ${galleryImages.length > 1 ? `<div class="product-detail-gallery-counter">${galleryIndex + 1} / ${galleryImages.length}</div>` : ""}
          </div>

          ${
            galleryImages.length > 1
            ? `
              <div class="product-detail-thumbs product-detail-gallery-dots customer-inner-scroll">
                ${galleryImages.map((src, imageIndex) => `
                  <button
                    type="button"
                    class="product-detail-thumb js-product-gallery-dot ${imageIndex === galleryIndex ? "is-active" : ""}"
                    data-image-index="${imageIndex}"
                    aria-label="Show image ${imageIndex + 1}">
                    <img src="${escHtml(src)}" alt="${escHtml(item.item_name || "Item")} image ${imageIndex + 1}">
                  </button>
                `).join("")}
              </div>
            `
            : ""
          }

          <div class="product-detail-price-box">
            <span>Price</span>
            <div class="product-detail-price">${formatPesoHtml(price)}</div>
            <small>${escHtml(item.price_unit || (isServiceItem ? "per service" : isRentalItem ? "per rental" : "each"))}</small>
          </div>
          ${isRentalItem ? `<div class="rental-inventory-note"><span class="material-symbols-rounded">date_range</span><p>Final availability will be checked using your selected rental dates before payment.</p></div>` : ""}
        </section>

        <section class="product-detail-info">
          <div class="product-detail-pill-row">
            <span class="catalog-tag-pill">${escHtml(categoryLabel)}</span>
            ${!isRentalItem ? `<span class="availability-pill ${stock > 0 ? "availability-pill--available" : "availability-pill--unavailable"}">
              <span class="material-symbols-rounded">${stock > 0 ? "check_circle" : "block"}</span>
              ${escHtml(availabilityLabel)}
            </span>` : ""}
            ${allowCustomization ? `<span class="catalog-tag-pill catalog-tag-pill--customizable"><span class="material-symbols-rounded">tune</span>Customizable</span>` : ""}
          </div>

          <p class="product-detail-desc">
            ${escHtml(parsedDescription.publicDescription || categoryLabel || "Party item")}
          </p>

          ${
          colors.length
            ? `
              <div class="product-detail-option-block">
                <span class="product-detail-option-label">Variant <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></span>
                <div class="product-detail-options">
                 ${colors.map(color => {
                const disabled = isColorDisabled(color);

                return `
                  <button
                    type="button"
                    class="product-option-btn js-product-option-color ${color === selectedColor ? "is-active" : ""} ${disabled ? "is-disabled" : ""}"
                    data-color="${escHtml(color)}"
                    ${disabled ? "disabled title='Not available with selected size'" : ""}>
                    ${escHtml(color)}
                  </button>
                `;
              }).join("")}
                </div>
              </div>
            `
            : ""
          }

          ${
          sizes.length
            ? `
              <div class="product-detail-option-block">
                <span class="product-detail-option-label">Size <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></span>
                <div class="product-detail-options">
                  ${sizes.map(size => {
                  const disabled = isSizeDisabled(size);

                  return `
                    <button
                      type="button"
                      class="product-option-btn js-product-option-size ${size === selectedSize ? "is-active" : ""} ${disabled ? "is-disabled" : ""}"
                      data-size="${escHtml(size)}"
                      ${disabled ? "disabled title='Not available with selected color'" : ""}>
                      ${escHtml(size)}
                    </button>
                  `;
                }).join("")}
                </div>
              </div>
            `
            : ""
          }

          <div class="product-detail-qty-row">
            <div>
              <strong>${isServiceItem ? "Slots" : "Quantity"} <span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span></strong>
              <span>${isServiceItem ? "Choose the number of service slots." : isRentalItem ? "Choose quantity for this rental reservation." : "Choose quantity for this order."}</span>
            </div>

            <div class="product-detail-qty-control" aria-label="${isServiceItem ? "Slots" : "Quantity"} selector">
              <button type="button" class="js-product-detail-qty-minus" aria-label="Decrease quantity">
                <span class="material-symbols-rounded">remove</span>
              </button>

              <input
                type="number"
                class="product-detail-qty-input js-product-detail-qty-input"
                min="1"
                max="${stock}"
                step="1"
                value="${productDetailState.qty}"
                inputmode="numeric"
                ${stock <= 0 ? "disabled" : ""}
              >

              <button type="button" class="js-product-detail-qty-plus" aria-label="Increase quantity">
                <span class="material-symbols-rounded">add</span>
              </button>
            </div>

            <span class="product-detail-stock">
              ${escHtml(isRentalItem && stock > 0 ? `${stock} unit${stock === 1 ? "" : "s"} available` : availabilityLabel)}
            </span>
          </div>

          ${!isRentalItem ? `<div class="product-detail-addon-box">
            <div class="product-detail-section-head">
              <div>
                <strong>Available add-ons</strong>
                <p>Add event setup options to support your booking.</p>
              </div>
            </div>
            <div class="product-detail-addon-list">
              ${addonCandidates.length
                ? addonCandidates.map(addon => `
                  <label class="product-detail-addon-item">
                    <input type="checkbox" data-detail-addon-id="${Number(addon.id)}">
                    <span class="product-detail-addon-main">
                      <strong>${escHtml(addon.item_name || addon.name || "Add-on")}</strong>
                      <small>${escHtml(addon.category || "Add-on")} · ${Number(addon.quantity || 0)} available</small>
                    </span>
                    <span class="product-detail-addon-price">${formatPesoHtml(Number(addon.price || 0))}</span>
                  </label>
                `).join("")
                : `
                  <div class="product-detail-empty">
                    <span class="material-symbols-rounded">add_circle</span>
                    <strong>No add-ons listed yet</strong>
                    <p>Staff can still review special item requests after you send a customization note.</p>
                  </div>
                `}
            </div>
          </div>` : ""}

          ${isRentalItem ? `<section class="rental-process-panel"><div class="product-detail-section-head"><div><strong>Rental Process</strong><p>Your event dates stay in Rental Checkout.</p></div></div><ol><li>Choose the rental and quantity</li><li>Add it to Rental Cart</li><li>Select the event date range during checkout</li><li>Availability is verified before booking</li><li>Return is normally scheduled for the next morning after the event end date</li></ol></section>` : ""}

          ${
            allowCustomization
              ? `
                <div class="custom-item-request-box">
                  <div class="custom-item-request-head">
                    <span class="material-symbols-rounded">design_services</span>
                    <div>
                      <strong>Customization Request</strong>
                      <p>Send your preferred design, description, or reference image to staff.</p>
                    </div>
                  </div>

                  <textarea
                    id="custom-item-message"
                    class="custom-item-textarea form-input"
                    rows="4"
                    placeholder="Describe your preferred theme, colors, name, or event details."
                  ></textarea>

                  <label class="custom-item-upload">
                    <span class="material-symbols-rounded">upload_file</span>
                    <span class="custom-item-upload-copy">
                      <strong>Attach reference image</strong>
                      <small>PNG or JPG, optional</small>
                    </span>
                    <input type="file" id="custom-item-image" accept="image/*" hidden>
                  </label>

                  <button type="button" class="btn btn-outline w-full js-send-custom-item-request">
                    <span class="material-symbols-rounded">send</span>
                    Send Request to Staff
                  </button>
                </div>
              `
              : ""
          }
        </section>
      </div>

      <div class="product-detail-actions">
        <button type="button" class="btn btn-outline js-close-product-detail">
          Cancel
        </button>
          <button
            type="button"
            class="btn btn-primary js-add-selected-product-to-cart"
            ${stock <= 0 ? "disabled" : ""}>
            <span class="material-symbols-rounded">${isSaleItem ? "shopping_bag" : "event_available"}</span>
            ${stock <= 0 ? "Unavailable" : isSaleItem ? "Add to Cart" : isRentalItem ? "Add to Rental Cart" : "Continue to Booking"}
          </button>
      </div>
    </div>
  `;
  if (isHostCatalogItem(item) || isClownMagicianCatalogItem(item) || isOperatorCatalogItem(item)) enhanceHostSpecialRequestField();
}

function selectProductVariantByFields({ color = null, size = null }) {
  const item = productDetailState.item;
  if (!item) return;

  const variants = getProductDetailVariants(item);
  const current = getSelectedProductVariant();

  const nextColor = color !== null ? color : current?.color || "";
  const nextSize = size !== null ? size : current?.size || "";

  let match;
  if (isRentalCatalogItem(item)) {
    const requestedValue = color !== null ? color : size;
    const field = color !== null ? "color" : "size";
    const compatible = variants.filter(variant =>
      normalizeVariantOption(variant[field]) === normalizeVariantOption(requestedValue) &&
      Number(variant.quantity || 0) > 0
    );
    match = compatible.find(variant =>
      color !== null
        ? normalizeVariantOption(variant.size) === normalizeVariantOption(nextSize)
        : normalizeVariantOption(variant.color) === normalizeVariantOption(nextColor)
    ) || compatible[0];
  } else {
    match = variants.find(variant =>
      normalizeVariantOption(variant.color) === normalizeVariantOption(nextColor) &&
      normalizeVariantOption(variant.size) === normalizeVariantOption(nextSize) &&
      Number(variant.quantity || 0) > 0
    );
  }

  if (!match) {
    showToast("error", "That color and size combination is not available.");
    return;
  }

  productDetailState.selectedVariantId = match.id;
  productDetailState.qty = 1;
  productDetailState.galleryIndex = 0;
  renderProductDetailModal();
}

function normalizeProductDetailQty(value, stock) {
  const qty = parseInt(value, 10);

  if (Number.isNaN(qty) || qty < 1) {
    return 1;
  }

  if (Number.isFinite(stock) && qty > stock) {
    return stock;
  }

  return qty;
}

function setProductDetailQty(value, rerender = true) {
  const item = productDetailState.item;
  const variant = getSelectedProductVariant();

  if (!item) return;

  const stock = getProductDetailStock(item, variant);
  const qty = normalizeProductDetailQty(value, stock);

  productDetailState.qty = qty;

  if (rerender) {
    renderProductDetailModal();
  }
}

function syncProductDetailQtyFromInput() {
  const item = productDetailState.item;
  const variant = getSelectedProductVariant();
  const input = document.querySelector(".js-product-detail-qty-input");

  if (!item || !input) {
    return productDetailState.qty || 1;
  }

  const stock = getProductDetailStock(item, variant);
  const qty = normalizeProductDetailQty(input.value, stock);

  productDetailState.qty = qty;
  input.value = qty;

  return qty;
}

function changeProductDetailQty(delta) {
  const item = productDetailState.item;
  const stock = item ? getProductDetailStock(item, getSelectedProductVariant()) : 0;
  const requested = Number(productDetailState.qty || 1) + Number(delta || 0);
  if (item && isRentalCatalogItem(item) && Number(delta) > 0 && requested > stock) {
    showToast("warning", "Maximum inventory reached.");
    return;
  }
  setProductDetailQty(requested);
}

function showServiceConfigurationError(message, target = null) {
  const root = document.querySelector(".service-booking-fields");
  root?.querySelectorAll(".service-config-error").forEach(element => element.remove());
  root?.querySelectorAll(".is-invalid, [aria-invalid='true']").forEach(element => {
    element.classList.remove("is-invalid");
    element.removeAttribute("aria-invalid");
    if (element.dataset.serviceErrorDescription) {
      const describedBy = (element.getAttribute("aria-describedby") || "")
        .split(/\s+/)
        .filter(id => id && id !== element.dataset.serviceErrorDescription);
      if (describedBy.length) element.setAttribute("aria-describedby", describedBy.join(" "));
      else element.removeAttribute("aria-describedby");
      delete element.dataset.serviceErrorDescription;
    }
  });
  const focusTarget = target?.matches?.("input, select, textarea, button") ? target : target?.querySelector?.("input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)") || target;
  target?.classList?.add("is-invalid");
  target?.setAttribute?.("aria-invalid", "true");
  focusTarget?.setAttribute?.("aria-invalid", "true");
  if (target && focusTarget) {
    const errorId = `service-config-error-${Date.now()}`;
    const error = document.createElement("p");
    error.id = errorId;
    error.className = "service-config-error";
    error.setAttribute("role", "alert");
    error.textContent = message;
    target.appendChild(error);
    const describedBy = new Set((focusTarget.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
    describedBy.add(errorId);
    focusTarget.setAttribute("aria-describedby", [...describedBy].join(" "));
    focusTarget.dataset.serviceErrorDescription = errorId;
  }
  target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  window.setTimeout(() => focusTarget?.focus?.({ preventScroll: true }), 180);
  showToast("error", message);
}

function collectStructuredServiceNotes(service = {}) {
  const referenceInput = document.querySelector("[data-host-reference]");
  const referenceFile = referenceInput?.files?.[0] || null;
  const referenceError = hostReferenceFileError(referenceFile);
  if (referenceError) return { ok: false, message: referenceError, target: referenceInput?.closest(".host-reference-upload") };
  const storedReferences = getServiceReferenceImagesForCart(referenceFile);
  if (Number(service.requires_reference_image || 0) === 1 && !referenceFile && !storedReferences.length) {
    return { ok: false, message: "Add the required reference image.", target: referenceInput?.closest(".host-reference-upload") };
  }
  return {
    ok: true,
    referenceFile,
    reference_images: storedReferences,
    customer_notes: (document.querySelector("[data-host-notes]")?.value || "").slice(0, 1000).trim(),
    custom_preference: (document.querySelector("[data-service-custom-preference]")?.value || "").slice(0, 500).trim()
  };
}

function collectCateringServiceConfiguration(service = {}) {
  const { styles, rules, dishes } = getCateringBookingData(service);
  const selectedStyleId = Number(document.querySelector("[data-catering-serving-style-id]:checked")?.value || 0);
  const selectedStyle = styles.find(style => Number(style.id) === selectedStyleId) || null;
  if (styles.length && !selectedStyle) {
    return { ok: false, message: "Choose one Catering serving style.", target: document.querySelector("[data-catering-serving-style-id]")?.closest("[data-service-config-group]") };
  }

  const dishGroups = [];
  for (const rule of rules) {
    const categoryName = String(rule.category_name || "Other").trim();
    const groupElement = [...document.querySelectorAll("[data-catering-dish-group]")].find(group => normalize(group.dataset.categoryName || "Other") === normalize(categoryName));
    const selectedIds = [...(groupElement?.querySelectorAll("[data-catering-dish-id]:checked") || [])].map(input => Number(input.value)).filter(Boolean);
    const uniqueIds = [...new Set(selectedIds)];
    const available = dishes.filter(dish => normalize(dish.dish_category || "Other") === normalize(categoryName));
    const selected = uniqueIds.map(id => available.find(dish => Number(dish.id) === id)).filter(Boolean);
    const minimum = Math.max(0, Number(rule.min_choices || 0));
    const maximum = Math.max(minimum, Number(rule.max_choices ?? minimum));
    const isRequired = Number(rule.is_required || 0) === 1;
    const requiredMinimum = isRequired ? Math.max(1, minimum) : uniqueIds.length ? minimum : 0;
    if (selected.length !== uniqueIds.length) return { ok: false, message: `One or more ${categoryName} choices are unavailable.`, target: groupElement };
    if (selected.length < requiredMinimum) return { ok: false, message: isRequired ? `Choose at least ${requiredMinimum} ${categoryName} option${requiredMinimum === 1 ? "" : "s"}.` : `Choose at least ${minimum} ${categoryName} options or leave this group empty.`, target: groupElement };
    if (maximum > 0 && selected.length > maximum) return { ok: false, message: `Choose no more than ${maximum} ${categoryName} option${maximum === 1 ? "" : "s"}.`, target: groupElement };
    dishGroups.push({
      category_name: categoryName,
      min_choices: minimum,
      max_choices: maximum,
      dishes: selected.map(dish => ({ dish_id: Number(dish.id), dish_name: dish.dish_name, dish_category: dish.dish_category || categoryName }))
    });
  }

  const notes = collectStructuredServiceNotes(service);
  if (!notes.ok) return notes;
  return {
    ok: true,
    referenceFile: notes.referenceFile,
    additionalCharge: 0,
    structured: {
      service_id: Number(service.id),
      service_name: service.service_name || service.item_name,
      category: "Catering",
      serving_style_id: selectedStyle ? Number(selectedStyle.id) : null,
      serving_style_name: selectedStyle?.style_name || selectedStyle?.serving_style_name || "",
      dish_groups: dishGroups,
      groups: [],
      customer_notes: notes.customer_notes,
      custom_preference: notes.custom_preference,
      reference_images: notes.reference_images,
      additional_charge: 0
    }
  };
}

function collectPhotographyServiceConfiguration(service = {}) {
  const { coverageTypes, deliverables } = getPhotographyBookingData(service);
  const coverageId = Number(document.querySelector("[data-photography-coverage-id]:checked")?.value || 0);
  const coverage = coverageTypes.find(row => Number(row.id) === coverageId) || null;
  if (coverageTypes.length && !coverage) {
    return { ok: false, message: "Choose one Photography & Video coverage type.", target: document.querySelector("[data-photography-coverage-id]")?.closest("[data-service-config-group]") };
  }
  const durationInput = document.querySelector("[data-photography-duration]");
  const duration = Number(durationInput?.value || 0);
  const minHours = Number(service.min_coverage_hours || 0);
  const maxHours = Number(service.max_coverage_hours || minHours);
  if (!Number.isInteger(duration) || duration <= 0 || minHours > 0 && duration < minHours || maxHours > 0 && duration > maxHours) {
    return { ok: false, message: `Choose a coverage duration between ${minHours || 1} and ${maxHours || minHours || 1} hours.`, target: durationInput?.closest(".service-duration-field") };
  }
  const optionalIds = [...document.querySelectorAll("[data-photography-deliverable-id]:checked")].map(input => Number(input.value)).filter(Boolean);
  if (new Set(optionalIds).size !== optionalIds.length) return { ok: false, message: "Remove duplicate Photography & Video deliverables.", target: document.querySelector(".service-deliverable-options") };
  const optional = optionalIds.map(id => deliverables.find(row => Number(row.id) === id && Number(row.is_optional_addon || 0) === 1 && Number(row.is_included || 0) !== 1)).filter(Boolean);
  if (optional.length !== optionalIds.length) return { ok: false, message: "One or more Photography & Video deliverables are unavailable.", target: document.querySelector(".service-deliverable-options") };
  const included = deliverables.filter(row => Number(row.is_included || 0) === 1);
  const additionalCharge = optional.reduce((sum, row) => sum + Math.max(0, Number(row.addon_price || 0)), 0);
  const notes = collectStructuredServiceNotes(service);
  if (!notes.ok) return notes;
  return {
    ok: true,
    referenceFile: notes.referenceFile,
    additionalCharge,
    structured: {
      service_id: Number(service.id),
      service_name: service.service_name || service.item_name,
      category: "Photography & Video",
      coverage_type_id: coverage ? Number(coverage.id) : null,
      coverage_name: coverage?.coverage_name || "",
      coverage_code: coverage?.coverage_code || "",
      duration_hours: duration,
      included_deliverables: included.map(row => ({ deliverable_id: Number(row.id), deliverable_name: row.deliverable_name, quantity: Number(row.default_quantity || 0) || null, unit: row.unit || "" })),
      optional_deliverables: optional.map(row => ({ deliverable_id: Number(row.id), deliverable_name: row.deliverable_name })),
      deliverable_ids: optional.map(row => Number(row.id)),
      groups: [],
      customer_notes: notes.customer_notes,
      custom_preference: notes.custom_preference,
      reference_images: notes.reference_images,
      additional_charge: additionalCharge
    }
  };
}

function collectGenericServiceConfiguration(service = {}) {
  const groups = getGenericServiceBookingGroups(service);
  if (!groups.length) return null;
  const selectedGroups = [];
  let additionalCharge = 0;
  for (const group of groups) {
    const groupElement = document.querySelector(`[data-generic-service-group][data-group-id="${Number(group.id)}"]`);
    const selectedIds = [...(groupElement?.querySelectorAll("[data-generic-service-option-id]:checked") || [])].map(input => Number(input.value)).filter(Boolean);
    const uniqueIds = [...new Set(selectedIds)];
    const selected = uniqueIds.map(id => group.options.find(option => Number(option.id) === id)).filter(Boolean);
    const minimum = Number(group.is_required || 0) === 1 ? Math.max(1, Number(group.min_selections || 1)) : Math.max(0, Number(group.min_selections || 0));
    const maximum = group.max_selections == null ? null : Math.max(0, Number(group.max_selections));
    if (selected.length !== uniqueIds.length) return { ok: false, message: `One or more ${group.group_name || "service"} options are unavailable.`, target: groupElement };
    if (Number(group.is_required || 0) === 1 && selected.length < minimum) return { ok: false, message: `Select the required ${group.group_name || "service"} option.`, target: groupElement };
    if (maximum != null && selected.length > maximum || group.selection_mode === "single" && selected.length > 1) return { ok: false, message: `${group.group_name || "This group"} has too many selections.`, target: groupElement };
    const options = selected.map(option => {
      const price = Number(option.is_optional_addon || 0) === 1 && Number(option.is_included || 0) !== 1 ? Math.max(0, Number(option.addon_price || 0)) : 0;
      additionalCharge += price;
      return { option_id: Number(option.id), option_name: option.option_name, is_included: Boolean(Number(option.is_included || 0)), is_optional_addon: Boolean(Number(option.is_optional_addon || 0)), price };
    });
    selectedGroups.push({ group_id: Number(group.id), group_name: group.group_name, selection_mode: group.selection_mode, selected_options: options });
  }
  const notes = collectStructuredServiceNotes(service);
  if (!notes.ok) return notes;
  return { ok: true, referenceFile: notes.referenceFile, additionalCharge, structured: { service_id: Number(service.id), service_name: service.service_name || service.item_name, category: "Others", groups: selectedGroups, customer_notes: notes.customer_notes, custom_preference: notes.custom_preference, reference_images: notes.reference_images, additional_charge: additionalCharge } };
}

async function sendCustomItemRequest() {
  const customer = getLoggedInCustomer();

  if (!customer) {
    showToast("info", "Please log in first to message the staff.");
    sessionStorage.setItem("redirect_after_login", "products");
    switchView("auth", "login");
    return;
  }

  const item = productDetailState.item;
  if (!item) {
    showToast("error", "No item selected.");
    return;
  }

  const messageEl = document.getElementById("custom-item-message");
  const imageEl = document.getElementById("custom-item-image");

  const message = messageEl?.value.trim() || "";
  const imageFile = imageEl?.files?.[0] || null;

  if (!message) {
    showToast("error", "Please enter your customization details.");
    messageEl?.focus();
    return;
  }

  if (imageFile && !imageFile.type.startsWith("image/")) {
    showToast("error", "Please upload an image file only.");
    return;
  }

  const formData = new FormData();
  formData.append("inventory_id", item.id);
  formData.append("message", message);

  if (imageFile) {
    formData.append("reference_image", imageFile);
  }

  try {
    const res = await fetch("/api/custom-item-requests", {
      method: "POST",
      body: formData
    });

    const data = await res.json();

    if (!res.ok) {
      showToast("error", data.message || data.error || "Failed to send request.");
      return;
    }

    showToast("success", "Customization request sent to staff.");

    if (messageEl) messageEl.value = "";
    if (imageEl) imageEl.value = "";
  } catch (error) {
    console.error("Custom item request error:", error);
    showToast("error", "Unable to connect to the server.");
  }
}

function custPackages(){
  return `<div class="customer-packages-page">
    <div class="page-header customer-packages-header customer-modern-page-head customer-catalog-page-head">
      <div>
        <span class="customer-catalog-eyebrow"><span class="material-symbols-rounded">redeem</span>Curated event options</span>
        <h1>Packages</h1>
        <p>Find the best event package for your celebration, then view slideshow previews and inclusions before booking.</p>
      </div>
    </div>

    <div class="customer-package-controls">
      <div class="search-wrap customer-package-search customer-floating-field customer-floating-search">
        <span class="search-icon material-symbols-rounded">search</span>
        <input
          id="cust-pkg-search"
          class="form-input"
          type="search"
          placeholder=" "
          data-csp-input="filterCustomerPackages" data-csp-arg-0="" data-csp-arg-0-kind="value">
        <label for="cust-pkg-search">Search packages</label>
      </div>

      <div class="customer-control-field customer-package-filter-field">
        <span class="customer-filter-icon material-symbols-rounded">celebration</span>
        <label for="cust-pkg-event-type">Event type</label>
        <select id="cust-pkg-event-type" class="form-input" data-csp-change="filterCustomerPackages" data-csp-arg-0="cust-pkg-search" data-csp-arg-0-kind="source-value">
          <option value="">All event types</option>
          <option value="birthday">Birthday</option>
          <option value="wedding">Wedding</option>
          <option value="debut">Debut</option>
          <option value="corporate">Corporate</option>
          <option value="baptism">Baptism</option>
          <option value="kids">Kids Party</option>
          <option value="graduation">Graduation</option>
          <option value="anniversary">Anniversary</option>
          <option value="others">Others</option>
        </select>
      </div>

      <div class="customer-control-field customer-package-filter-field">
        <span class="customer-filter-icon material-symbols-rounded">payments</span>
        <label for="cust-pkg-price-range">Price range</label>
        <select id="cust-pkg-price-range" class="form-input" data-csp-change="filterCustomerPackages" data-csp-arg-0="cust-pkg-search" data-csp-arg-0-kind="source-value">
          <option value="">Any price</option>
          <option value="0-15000">Below &#8369;15,000</option>
          <option value="15000-50000">&#8369;15,000 - &#8369;50,000</option>
          <option value="50000-100000">&#8369;50,000 - &#8369;100,000</option>
          <option value="100000-9999999">&#8369;100,000+</option>
        </select>
      </div>

      <div class="customer-control-field customer-package-filter-field">
        <span class="customer-filter-icon material-symbols-rounded">groups</span>
        <label for="cust-pkg-guest-count">Guest count</label>
        <select id="cust-pkg-guest-count" class="form-input" data-csp-change="filterCustomerPackages" data-csp-arg-0="cust-pkg-search" data-csp-arg-0-kind="source-value">
          <option value="">Any group size</option>
          <option value="50">Up to 50 guests</option>
          <option value="100">Up to 100 guests</option>
          <option value="200">Up to 200 guests</option>
        </select>
      </div>

      <div class="customer-control-field customer-package-filter-field">
        <span class="customer-filter-icon material-symbols-rounded">sort</span>
        <label for="cust-pkg-sort">Sort by</label>
        <select id="cust-pkg-sort" class="form-input" data-csp-change="filterCustomerPackages" data-csp-arg-0="cust-pkg-search" data-csp-arg-0-kind="source-value">
          <option value="popular">Popular</option>
          <option value="name">Name</option>
          <option value="price-low">Price: low to high</option>
          <option value="price-high">Price: high to low</option>
        </select>
      </div>
    </div>

    <div class="customer-catalog-result-bar"><span id="cust-packages-count">0 packages</span></div>
    <div id="cust-packages-grid" class="customer-packages-grid"></div>
  </div>`;
}

let customerPackagesCache = [];

async function loadCustomerPackages() {
  try {
    const response = await fetch("/api/packages");
    const data = await response.json();

    if (!response.ok) {
      showCustomAlert(data.message || data.error || "Failed to load packages.", "Error");
      return;
    }

    customerPackagesCache = Array.isArray(data) ? data : [];
    filterCustomerPackages(document.getElementById("cust-pkg-search")?.value || "");
  } catch (error) {
    console.error("Customer packages load error:", error);
    showCustomAlert("Unable to load packages from the server.", "Error");
  }
}

function getPackageEventText(pkg = {}) {
  return [pkg.name, pkg.package_name, pkg.desc, pkg.description].join(" ").toLowerCase();
}

function getPackageSuitableEventTypes(pkg = {}) {
  return Array.isArray(pkg.event_types) ? pkg.event_types.map(value => String(value || "").trim()).filter(Boolean) : [];
}

function packageSupportsAllEventTypes(pkg = {}) {
  return pkg.applies_to_all_events === true || Number(pkg.applies_to_all_events || 0) === 1;
}

function normalizeCatalogEventTypeKey(value = "") {
  const normalized = String(value || "").trim().toLowerCase().replace(/&/g, "and").replace(/\b(party|event)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  if (["baptism", "christening", "christening baptism", "baptism christening"].includes(normalized)) return "baptism";
  if (["other", "others"].includes(normalized)) return "others";
  return normalized;
}

function packageSupportsCatalogEvent(pkg = {}, eventType = "") {
  if (!eventType || packageSupportsAllEventTypes(pkg)) return true;
  const requested = normalizeCatalogEventTypeKey(eventType);
  return getPackageSuitableEventTypes(pkg).some(value => normalizeCatalogEventTypeKey(value) === requested);
}

function inferPackageEventType(pkg = {}) {
  if (packageSupportsAllEventTypes(pkg)) return "All Events";
  const suitableEvents = getPackageSuitableEventTypes(pkg);
  if (suitableEvents.length) return `${suitableEvents.slice(0, 2).join(", ")}${suitableEvents.length > 2 ? ` +${suitableEvents.length - 2}` : ""}`;
  return "No suitable events";
}

function inferPackageGuestRange(pkg = {}) {
  const text = getPackageEventText(pkg);
  const match = text.match(/(\d+)\s*(?:-|to|–)\s*(\d+)\s*guest/i) || text.match(/up to\s*(\d+)\s*guest/i);
  if (match) {
    if (match.length >= 3) return `${match[1]} - ${match[2]} Guests`;
    return `Up to ${match[1]} Guests`;
  }
  return "Flexible guests";
}

function getPackageFreeInclusionCount(pkg = {}) {
  const text = getPackageEventText(pkg);
  const freeMatches = text.match(/free|included|inclusion/g);
  return freeMatches ? Math.min(freeMatches.length, 9) : 0;
}

function filterCustomerPackages(query = "") {
  const q = String(query || "").trim().toLowerCase();
  const sort = document.getElementById("cust-pkg-sort")?.value || "popular";
  const eventType = document.getElementById("cust-pkg-event-type")?.value || "";
  const priceRange = document.getElementById("cust-pkg-price-range")?.value || "";
  const guestCount = Number(document.getElementById("cust-pkg-guest-count")?.value || 0);

  let minPrice = 0;
  let maxPrice = Number.MAX_SAFE_INTEGER;
  if (priceRange) {
    const parts = priceRange.split("-").map(Number);
    minPrice = Number(parts[0] || 0);
    maxPrice = Number(parts[1] || Number.MAX_SAFE_INTEGER);
  }

  let filtered = customerPackagesCache.filter(pkg => {
    const eventLabel = inferPackageEventType(pkg).toLowerCase();
    const haystack = [
      pkg.name,
      pkg.package_name,
      pkg.description,
      pkg.desc,
      eventLabel,
      ...getPackageSuitableEventTypes(pkg),
      ...(Array.isArray(pkg.items) ? pkg.items : [])
    ].join(" ").toLowerCase();

    const price = Number(pkg.price || 0);
    const matchesQuery = !q || haystack.includes(q);
    const matchesEvent = packageSupportsCatalogEvent(pkg, eventType);
    const matchesPrice = price >= minPrice && price <= maxPrice;
    const matchesGuests = !guestCount || haystack.includes(String(guestCount)) || inferPackageGuestRange(pkg).toLowerCase().includes(String(guestCount)) || inferPackageGuestRange(pkg) === "Flexible guests";

    return matchesQuery && matchesEvent && matchesPrice && matchesGuests;
  });

  if (sort === "price-low") {
    filtered = filtered.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
  } else if (sort === "price-high") {
    filtered = filtered.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
  } else if (sort === "name") {
    filtered = filtered.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  } else {
    filtered = filtered.sort((a, b) => Number(b.avail || 0) - Number(a.avail || 0));
  }

  renderCustomerPackages(filtered);
}

function renderCustomerPackages(items) {
  const grid = document.getElementById("cust-packages-grid");
  if (!grid) return;
  const count = document.getElementById("cust-packages-count");
  if (count) count.textContent = `${items.length} ${items.length === 1 ? "package" : "packages"}`;

  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state customer-package-empty customer-package-empty--wide full-grid-empty">
        <div class="empty-icon"><span class="material-symbols-rounded">redeem</span></div>
        <h3>No packages available</h3>
        <p class="customer-section-copy">Try another search, event type, or price range.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = items.map(pkg => customerPackageCatalogCard(pkg)).join("");
}

function getPackageInventoryLines(pkg = {}) {
  const rawItems = Array.isArray(pkg.rawItems) ? pkg.rawItems : [];
  return rawItems.filter(item => Number(item.inventory_id || 0) > 0 && !Number(item.service_id || 0));
}

function getPackageRentalLines(pkg = {}) {
  return getPackageInventoryLines(pkg).filter(item => String(item.item_type || "for_rent").toLowerCase() !== "for_sale");
}

function getPackageProductLines(pkg = {}) {
  return getPackageInventoryLines(pkg).filter(item => String(item.item_type || "").toLowerCase() === "for_sale");
}

function getPackageServiceLines(pkg = {}) {
  const rawServices = Array.isArray(pkg.rawServices) ? pkg.rawServices : [];
  return rawServices.filter(item => Number(item.service_id || 0) > 0 && !Number(item.inventory_id || 0));
}

function isCustomerPackageBookable(pkg = {}) {
  if (Object.prototype.hasOwnProperty.call(pkg, "is_bookable")) return Boolean(pkg.is_bookable);
  return Number(pkg.avail || 0) > 0;
}

function getCustomerPackageAvailability(pkg = {}) {
  const isBookable = isCustomerPackageBookable(pkg);
  const hasPhysicalItems = Boolean(pkg.has_physical_items);
  const availableCount = pkg.available_count == null ? null : Number(pkg.available_count);
  const message = String(pkg.availability_message || "").trim();
  let label = isBookable ? "Available" : "Unavailable";
  if (isBookable && hasPhysicalItems && Number.isFinite(availableCount) && availableCount <= 3) label = "Limited";
  return {
    isBookable,
    availableCount,
    label,
    message: message || (isBookable ? "Available for booking" : "This package is currently unavailable")
  };
}

function packageLineName(item = {}) {
  return item.item_name || item.name || item.service_name || "Included";
}

function renderPackagePreviewText(items = [], emptyText = "Available on request", max = 3) {
  const names = items.map(packageLineName).filter(Boolean);
  if (!names.length) return escHtml(emptyText);
  const visible = names.slice(0, max).join(", ");
  const more = names.length > max ? ` +${names.length - max} more` : "";
  return escHtml(`${visible}${more}`);
}

function getPackageAddonCandidates(pkg = {}) {
  const inventory = [
    ...(Array.isArray(customerInventoryCache) ? customerInventoryCache : []),
    ...(Array.isArray(guestInventoryCache) ? guestInventoryCache : [])
  ];
  return inventory
    .filter(item => String(item.item_type || "").toLowerCase() === "event_addon"
      || (String(item.item_type || "").toLowerCase() === "event_service" && Number(item.service_id || item.id || 0) > 0))
    .filter(item => Number(item.quantity || item.available_stock || item.stock || 0) > 0)
    .slice(0, 8);
}

function getPackageRequiredOptionLines(pkg = {}) {
  return [
    ...getPackageInventoryLines(pkg).filter(item => item.requires_variant_selection || item.requires_reference_image),
    ...getPackageServiceLines(pkg).filter(item => (item.requires_reference_image && !isHostCatalogItem(item) && !isClownMagicianCatalogItem(item) && !isOperatorCatalogItem(item)) || item.requires_catering_dish_selection || Number(item.dishes_required || item.dishes_included || 0) > 0)
  ];
}

function customerPackageCatalogCard(pkg = {}) {
  const id = Number(pkg.id);
  const name = pkg.name || "Unnamed Package";
  const desc = pkg.desc || pkg.description || "Complete event package";
  const price = Number(pkg.price || 0);
  const availability = getCustomerPackageAvailability(pkg);
  const image = pkg.image || pkg.package_image || "";
  const inventoryLines = getPackageInventoryLines(pkg);
  const rentalLines = getPackageRentalLines(pkg);
  const productLines = getPackageProductLines(pkg);
  const serviceLines = getPackageServiceLines(pkg);
  const addonCount = getPackageAddonCandidates(pkg).length;
  const freeCount = getPackageFreeInclusionCount(pkg);
  const eventType = inferPackageEventType(pkg);
  const guestRange = inferPackageGuestRange(pkg);
  const statusLabel = availability.label;

  return `
    <article class="customer-package-card">
      <div class="customer-package-image">
        ${image ? `<img src="${escHtml(image)}" alt="${escHtml(name)}">` : `<div class="customer-package-placeholder"><span class="material-symbols-rounded">image</span><strong>No package image yet</strong></div>`}
        <span class="availability-pill ${availability.isBookable ? "availability-pill--available" : "availability-pill--unavailable"}" title="${escHtml(availability.message)}">
          <span class="material-symbols-rounded">${availability.isBookable ? "check_circle" : "block"}</span>
          ${statusLabel}
        </span>
      </div>
      <div class="customer-package-content">
        <div class="customer-package-title-row">
          <h3>${escHtml(name)}</h3>
          <span class="catalog-tag-pill catalog-tag-pill--customizable">${escHtml(eventType)}</span>
        </div>
        <div class="customer-package-price">${formatPesoHtml(price)}</div>
        <p>${escHtml(desc)}</p>
        <div class="customer-package-meta-grid">
          <span><span class="material-symbols-rounded">groups</span>${escHtml(guestRange)}</span>
          <span><span class="material-symbols-rounded">checklist</span>Included: ${renderPackagePreviewText(inventoryLines, "Items included")}</span>
          <span><span class="material-symbols-rounded">room_service</span>Services: ${renderPackagePreviewText(serviceLines, "Available during booking", 2)}</span>
          <span><span class="material-symbols-rounded">add_circle</span>Add-ons: ${addonCount ? `${addonCount} optional available` : "None listed"}</span>
          <span><span class="material-symbols-rounded">card_giftcard</span>${freeCount ? `${freeCount} free/in-package` : "Inclusions included"}</span>
        </div>
        <div class="customer-package-actions">
          <button type="button" class="btn btn-outline btn-sm js-customer-package-detail" data-package-id="${id}">View Details</button>
          <button type="button" class="btn btn-primary btn-sm js-book-package-now" data-package-id="${id}" ${availability.isBookable ? '' : 'disabled'}>Book Now</button>
        </div>
      </div>
    </article>
  `;
}

function getPackageByAnyCache(id) {
  const allPackages = [
    ...(Array.isArray(customerPackagesCache) ? customerPackagesCache : []),
    ...(Array.isArray(guestPackagesCache) ? guestPackagesCache : [])
  ];
  return allPackages.find(pkg => Number(pkg.id) === Number(id)) || null;
}

function getPackageGalleryImages(pkg = {}) {
  const rawItems = Array.isArray(pkg.rawItems) ? pkg.rawItems : [];
  const candidates = [
    pkg.image,
    pkg.package_image,
    pkg.image_url,
    pkg.photo,
    pkg.cover_image,
    pkg.thumbnail,
    pkg.gallery_images,
    pkg.package_gallery,
    pkg.slideshow,
    pkg.media,
    ...(Array.isArray(pkg.images) ? pkg.images : []),
    ...(Array.isArray(pkg.gallery) ? pkg.gallery : []),
    ...rawItems.map(item => item.image || item.item_image || item.image_url || item.photo || item.thumbnail)
  ];

  const parsedValues = candidates.flatMap(value => {
    if (!value) return [];
    if (Array.isArray(value)) return value;

    const text = String(value || "").trim();
    if (!text) return [];

    if ((text.startsWith("[") && text.endsWith("]")) || (text.startsWith("{") && text.endsWith("}"))) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && typeof parsed === "object") {
          return [parsed.url, parsed.image, parsed.src, parsed.path].filter(Boolean);
        }
      } catch (error) {}
    }

    return text.split(/[,|]/);
  });

  return [...new Set(
    parsedValues
      .map(value => String(value || "").trim())
      .filter(Boolean)
  )];
}

function renderPackageGallery(pkg = {}) {
  const images = getPackageGalleryImages(pkg);
  const count = images.length;
  const index = Math.min(Math.max(Number(packageDetailState.galleryIndex || 0), 0), Math.max(count - 1, 0));
  packageDetailState.galleryIndex = index;

  if (!count) {
    return `
      <div class="customer-package-gallery customer-package-gallery--empty">
        <div class="customer-package-detail-media customer-package-detail-placeholder">
          <span class="material-symbols-rounded">image</span>
          <strong>No package image yet</strong>
          <small>Add more package photos in the admin package setup to activate the slideshow.</small>
        </div>
      </div>
    `;
  }

  return `
    <div class="customer-package-gallery customer-package-gallery--slideshow">
      <div class="customer-package-detail-media">
        <img src="${escHtml(images[index])}" alt="${escHtml(pkg.name || 'Package preview')}" class="customer-package-slide-img">
        <div class="customer-package-slide-gradient"></div>
        <div class="customer-package-slide-caption">
          <span>Package Preview</span>
          <strong>${escHtml(pkg.name || 'Event Package')}</strong>
          <small>${count > 1 ? `Slide ${index + 1} of ${count}` : 'Main package image'}</small>
        </div>
        ${count > 1 ? `
          <button type="button" class="customer-package-slide-nav customer-package-slide-nav--prev js-package-gallery-prev" aria-label="Previous package image">
            <span class="material-symbols-rounded">chevron_left</span>
          </button>
          <button type="button" class="customer-package-slide-nav customer-package-slide-nav--next js-package-gallery-next" aria-label="Next package image">
            <span class="material-symbols-rounded">chevron_right</span>
          </button>
        ` : ""}
      </div>
      <div class="customer-package-gallery-controls">
        <div class="customer-package-thumbs customer-inner-scroll ${count <= 1 ? 'customer-package-thumbs--single' : ''}">
          ${images.map((image, imageIndex) => `
            <button type="button" class="customer-package-thumb js-package-gallery-thumb ${imageIndex === index ? "is-active" : ""}" data-image-index="${imageIndex}" aria-label="Show image ${imageIndex + 1}">
              <img src="${escHtml(image)}" alt="${escHtml(pkg.name || 'Package thumbnail')}">
            </button>
          `).join("")}
        </div>
        ${count > 1 ? `<span class="customer-package-image-count">${index + 1} / ${count}</span>` : `<span class="customer-package-image-count">Preview</span>`}
      </div>
    </div>
  `;
}

function updatePackageGallery(deltaOrIndex = 0, isAbsolute = false) {
  const pkg = getPackageByAnyCache(packageDetailState.packageId);
  if (!pkg) return;

  const count = getPackageGalleryImages(pkg).length;
  if (!count) return;

  packageDetailState.galleryIndex = isAbsolute
    ? Number(deltaOrIndex || 0)
    : (Number(packageDetailState.galleryIndex || 0) + Number(deltaOrIndex || 0) + count) % count;

  openCustomerPackageDetail(packageDetailState.packageId, { keepGalleryIndex: true });
}

function ensureCustomerPackageDetailModal() {
  let modal = document.getElementById("customer-package-detail-modal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "customer-package-detail-modal";
  modal.className = "modal-overlay customer-package-detail-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-hidden", "true");
  modal.setAttribute("aria-label", "Package details");
  modal.innerHTML = `<div class="customer-package-detail-panel customer-inner-scroll" id="customer-package-detail-panel" tabindex="-1"></div>`;
  document.body.appendChild(modal);
  modal.addEventListener("click", event => {
    if (event.target === modal) closeCustomerPackageDetail();
  });
  return modal;
}

function openCustomerPackageDetail(id, options = {}) {
  const pkg = getPackageByAnyCache(id);
  if (!pkg) {
    showToast("error", "Package not found.");
    return;
  }

  packageDetailState.packageId = Number(id);
  if (!options.keepGalleryIndex) packageDetailState.galleryIndex = 0;

  const modal = ensureCustomerPackageDetailModal();
  const panel = document.getElementById("customer-package-detail-panel");
  const inventoryLines = getPackageInventoryLines(pkg);
  const rentalLines = getPackageRentalLines(pkg);
  const productLines = getPackageProductLines(pkg);
  const serviceLines = getPackageServiceLines(pkg);
  const fallbackItems = Array.isArray(pkg.items) ? pkg.items : [];
  const eventType = inferPackageEventType(pkg);
  const guestRange = inferPackageGuestRange(pkg);
  const price = Number(pkg.price || 0);
  const freeCount = getPackageFreeInclusionCount(pkg);
  const availability = getCustomerPackageAvailability(pkg);
  const addonCandidates = getPackageAddonCandidates(pkg);
  const isGuestPackagePreview = !getLoggedInCustomer();
  const selectedAddonIds = new Set(getSelectedCheckoutAddons().map(item => String(item.inventory_id)));
  const optionLines = getPackageRequiredOptionLines(pkg);

  const renderList = (items, emptyText, mapper = item => item) => items.length
    ? items.map(item => `<li>${mapper(item)}</li>`).join("")
    : `<li>${escHtml(emptyText)}</li>`;

  panel.innerHTML = `
    <div class="customer-package-detail-hero">
      ${renderPackageGallery(pkg)}

      <div class="customer-package-detail-summary">
        <span class="product-detail-eyebrow">Package Details</span>
        <div class="customer-package-detail-topline">
          <span class="customer-package-badge">${escHtml(eventType)}</span>
          <span class="customer-package-status-pill ${availability.isBookable ? '' : 'is-unavailable'}" title="${escHtml(availability.message)}">${escHtml(availability.isBookable ? availability.message : availability.label)}</span>
        </div>

        <h2>${escHtml(pkg.name || 'Package')}</h2>
        <p>${escHtml(pkg.desc || pkg.description || 'Complete event package with selected items and services for your celebration.')}</p>

        <div class="customer-package-price customer-package-detail-price">${formatPesoHtml(price)}</div>

        <div class="customer-package-detail-stats">
          <span><strong>${escHtml(guestRange)}</strong><small>Guest range</small></span>
          <span><strong>${inventoryLines.length || fallbackItems.length || 'Included'}</strong><small>Included items</small></span>
          <span><strong>${serviceLines.length || 'Optional'}</strong><small>Services</small></span>
          <span><strong>${freeCount || 'Marked'}</strong><small>Free inclusions</small></span>
        </div>
      </div>

      <button type="button" class="customer-package-detail-close" data-csp-click="closeCustomerPackageDetail" aria-label="Close package details">
        <span class="material-symbols-rounded">close</span>
      </button>
    </div>

    <div class="customer-package-detail-body">
      <section>
        <span class="material-symbols-rounded">description</span>
        <h3>Package Overview</h3>
        <p>${escHtml(pkg.desc || pkg.description || 'This package includes selected event needs and can be combined with available services or add-ons during booking.')}</p>
      </section>
      <section>
        <span class="material-symbols-rounded">checklist</span>
        <h3>Included Rentals</h3>
        <ul>${rentalLines.length
          ? rentalLines.map(it => `<li>${escHtml(it.qty_needed || 1)} ${escHtml(it.item_name || it.name || 'Included rental')}</li>`).join('')
          : renderList(fallbackItems, 'Package item inclusions are available upon review.', item => escHtml(item))}</ul>
      </section>
      <section>
        <span class="material-symbols-rounded">shopping_bag</span>
        <h3>Included Products</h3>
        <ul>${renderList(productLines, 'No shop products are included in this package.', it => `${escHtml(it.qty_needed || 1)} ${escHtml(it.item_name || it.name || 'Included product')}`)}</ul>
      </section>
      <section>
        <span class="material-symbols-rounded">design_services</span>
        <h3>Included Services</h3>
        <ul>${renderList(serviceLines, 'Services can be selected as add-ons during booking.', it => escHtml(packageLineName(it)))}</ul>
      </section>
      <section>
        <span class="material-symbols-rounded">card_giftcard</span>
        <h3>Free/In-package Inclusions</h3>
        <ul><li>Items or services marked as included by the admin are already covered in the package price.</li></ul>
      </section>
      <section class="customer-package-detail-wide">
        <span class="material-symbols-rounded">tune</span>
        <h3>Customer Options</h3>
        ${optionLines.length
          ? `<ul>${optionLines.map(item => `<li>${escHtml(packageLineName(item))}${item.requires_variant_selection ? " - variant required" : ""}${item.requires_reference_image ? " - reference image required" : ""}${item.requires_catering_dish_selection || Number(item.dishes_required || item.dishes_included || 0) > 0 ? " - dish selection required" : ""}</li>`).join("")}</ul>`
          : `<p>There are no required custom options for this package yet.</p>`}
      </section>
      <section class="customer-package-detail-wide">
        <span class="material-symbols-rounded">add_circle</span>
        <h3>Available Add-ons</h3>
        <div class="package-addon-grid">
          ${addonCandidates.length
            ? addonCandidates.map(addon => `
              <label class="package-addon-card">
                <input type="checkbox" class="js-package-detail-addon" data-package-addon-id="${Number(addon.id)}" data-csp-change="syncPackageDetailAddons" ${selectedAddonIds.has(String(addon.id)) ? "checked" : ""} ${isGuestPackagePreview ? "disabled" : ""}>
                <span>
                  <strong>${escHtml(addon.item_name || addon.name || "Add-on")}</strong>
                  <small>${escHtml(addon.category || "Event add-on")} · ${Number(addon.quantity || 0)} available</small>
                </span>
                <em>${formatPesoHtml(Number(addon.price || 0))}</em>
              </label>
            `).join("")
            : `
              <div class="product-detail-empty">
                <span class="material-symbols-rounded">add_circle</span>
                <strong>No add-ons listed yet</strong>
                <p>Staff can review special add-on needs after you submit your booking details.</p>
              </div>
            `}
        </div>
      </section>
    </div>

    <div class="customer-package-detail-actions">
      <button type="button" class="btn btn-outline" data-csp-click="closeCustomerPackageDetail">
        Close Preview
      </button>
      <button type="button" class="btn btn-primary js-book-package-now" data-package-id="${Number(pkg.id)}" ${availability.isBookable ? '' : 'disabled'}>
        <span class="material-symbols-rounded">event_available</span>
        ${availability.isBookable ? 'Book This Package' : 'Unavailable'}
      </button>
    </div>
  `;

  activateCustomerDialog(modal, modal.querySelector(".customer-package-detail-close"));
}

function closeCustomerPackageDetail() {
  deactivateCustomerDialog(document.getElementById("customer-package-detail-modal"));
}

function syncPackageDetailAddons() {
  const pkg = getPackageByAnyCache(packageDetailState.packageId);
  if (!pkg) return;

  const addonMap = new Map(getSelectedCheckoutAddons().map(item => [getCheckoutAddonKey(item), item]));
  const candidates = new Map(getPackageAddonCandidates(pkg).map(item => [String(item.id), item]));

  document.querySelectorAll(".js-package-detail-addon").forEach(input => {
    const id = String(input.dataset.packageAddonId || "");
    if (!id) return;
    if (!input.checked) {
      addonMap.delete(`inventory:${id}`);
      return;
    }

    const source = candidates.get(id);
    if (!source) return;
    addonMap.set(`inventory:${id}`, {
      inventory_id: Number(source.id),
      qty: 1,
      item_name: source.item_name || source.name || "Event add-on",
      price: Number(source.price || 0),
      item_type: source.item_type || "event_addon",
      category: source.category || "",
      description: source.description || "",
      source_package_id: Number(pkg.id)
    });
  });

  setSelectedCheckoutAddons(Array.from(addonMap.values()));
  updateCustomerCheckoutSummaryTotals();
}
