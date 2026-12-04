


const serviceDishObjectUrls = new Map();


function renderServiceEventAvailability(service = null) {
  const isNew = !service;
  const appliesToAll = isNew || isEnabledFlag(firstValue(service, ["applies_to_all_events"], 0));
  const selected = new Set(Array.isArray(service?.event_types) ? service.event_types : []);
  return `<section class="management-form-section service-form-section service-event-availability" data-service-event-availability>
    ${renderServiceSectionHeading("event_available", "Event Availability", "Choose the event types for which customers may book this Service.")}
    <label class="host-switch-card service-all-events-card">
      <input type="checkbox" name="applies_to_all_events" value="1" ${appliesToAll ? "checked" : ""} data-service-all-events>
      <span class="switch-control" aria-hidden="true"></span>
      <span class="host-switch-copy"><strong>Available for all event types</strong><small>Use this when the Service can be booked for every supported event type.</small></span>
    </label>
    <div class="service-event-type-heading">Service Event Types <span class="required-marker" aria-hidden="true" data-service-event-required-marker${appliesToAll ? " hidden" : ""}>*</span><span class="sr-only"> required when availability is restricted</span></div>
    <div class="service-event-type-grid" data-service-event-grid>
      ${ADMIN_EVENT_TYPE_OPTIONS.map(eventType => `<label class="service-choice-card service-event-type-card">
        <input type="checkbox" name="service_event_type" value="${esc(eventType)}" ${selected.has(eventType) ? "checked" : ""}>
        <span class="service-event-type-copy"><strong>${esc(eventType)}</strong><small>Click to toggle</small></span>
        <span class="service-choice-status" aria-hidden="true"><span class="material-symbols-rounded">check</span>Available</span>
      </label>`).join("")}
    </div>
    <p class="management-form-error service-event-type-error" data-service-event-error hidden>Select at least one event type or make this Service available for all events.</p>
  </section>`;
}

function syncServiceEventAvailability(form = $("#serviceForm")) {
  const section = form?.querySelector("[data-service-event-availability]");
  const allEvents = section?.querySelector("[data-service-all-events]");
  const specificInputs = [...(section?.querySelectorAll('[name="service_event_type"]') || [])];
  const disabled = Boolean(allEvents?.checked);
  section?.querySelector("[data-service-event-grid]")?.classList.toggle("is-disabled", disabled);
  section?.querySelector("[data-service-event-required-marker]")?.toggleAttribute("hidden", disabled);
  specificInputs.forEach(input => { input.disabled = disabled; });
  section?.querySelector("[data-service-event-error]")?.toggleAttribute("hidden", true);
}

function revokeServiceImageObjectUrl() {
  if (!appState.serviceImageObjectUrl) return;
  URL.revokeObjectURL(appState.serviceImageObjectUrl);
  appState.serviceImageObjectUrl = "";
}

function renderServiceImageSelection(src = "", file = null) {
  const preview = src ? `<div class="management-image-preview"><img src="${esc(src)}" alt=""></div>` : `<p class="muted-text">No image selected.</p>`;
  const details = file ? `<strong>${esc(file.name)}</strong><small>${formatUploadFileSize(file.size)}</small>` : "";
  return { preview, details };
}

function openServiceView(id) {
  const service = findById(appState.data.services, id);
  if (!service) return showToast("Service not found.", "error");
  const category = displayCategory(firstValue(service, ["category"], "Others"));
  const rows = [
    ["Service Name", esc(firstValue(service, ["service_name", "name"], ""))],
    ["Category", esc(category)],
    ["Description", esc(firstValue(service, ["description"], "—"))],
    ["Price / Rate", `${formatPeso(firstValue(service, ["price"], 0))} ${esc(firstValue(service, ["price_unit"], ""))}`],
    ["Status", badge(firstValue(service, ["status"], "active"))],
    ["Event Availability", isEnabledFlag(firstValue(service, ["applies_to_all_events"], 0)) ? "All event types" : esc((Array.isArray(service.event_types) ? service.event_types : []).join(", ") || "No event types configured")],
    ["Customizable", boolLabel(firstValue(service, ["is_customizable"], false))],
    ["Created", esc(formatDate(firstValue(service, ["created_at"], "")))],
    ["Updated", esc(formatDate(firstValue(service, ["updated_at"], "")))]
  ];
  if (normalizeAdminServiceCategory(category) === "Catering") {
    const styles = servingStylesForService(service).filter(style => firstValue(style, ["status"], "active") === "active").map(style => firstValue(style, ["style_name", "name"], "")).filter(Boolean);
    const dishes = dishesForService(service).map(dish => firstValue(dish, ["dish_name", "name"], "")).filter(Boolean);
    const inclusions = parseCateringInclusions(firstValue(service, ["included_staff_materials"], ""));
    const inclusionText = entries => entries.map(item => item.key === "no_staff" || item.key === "no_materials" ? item.label : `${Number(item.quantity || 1)} ${item.label}${item.unit ? ` (${item.unit})` : ""}`).join(", ") || "—";
    rows.push(
      ["Minimum Pax", esc(firstValue(service, ["min_pax"], "—"))],
      ["Maximum Pax", esc(firstValue(service, ["max_pax"], "—"))],
      ["Dishes Included", esc(firstValue(service, ["dishes_included"], "—"))],
      ["Available Serving Styles", esc(styles.join(", ") || firstValue(service, ["serving_style"], "—"))],
      ["Menu Dishes", esc(dishes.join(", ") || firstValue(service, ["menu_inclusions"], "—"))],
      ["Included Staff", esc(inclusionText(inclusions.staff))],
      ["Included Materials", esc(inclusionText(inclusions.materials))],
      ...(inclusions.legacyNote ? [["Legacy Inclusion Note", esc(inclusions.legacyNote)]] : [])
    );
  }
  openManagementModal("Service Details", "Review event service information.", `${imagePreview(firstValue(service, ["image"], ""))}${detailGrid(rows)}`);
}

function serviceCategoryOptions(selected = "") {
  const canonicalSelected = normalizeAdminServiceCategory(selected);
  return ["Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator", "Others"]
    .map(value => `<option value="${esc(value)}"${value === canonicalSelected ? " selected" : ""}>${esc(value)}</option>`).join("");
}

function normalizeAdminServiceCategory(value = "") {
  const raw = typeof value === "object" ? firstValue(value, ["category"], "") : value;
  const key = String(raw || "").trim().toLowerCase().replace(/[&/]+/g, " and ").replace(/\s+/g, " ");
  if (!key) return "";
  if (key === "catering") return "Catering";
  if (["photography", "videography", "photography and video", "photo and video", "photo video"].includes(key)) return "Photography & Video";
  if (["host", "emcee", "host emcee", "host and emcee"].includes(key)) return "Host / Emcee";
  if (["clown", "magician", "mascot", "magic", "clown magician", "clown and magician"].includes(key)) return "Clown / Magician";
  if (["sound", "sound operator", "sounds operator", "audio operator"].includes(key)) return "Sound Operator";
  if (["light", "light operator", "lights operator", "lighting operator"].includes(key)) return "Light Operator";
  if (["styling", "decoration", "styling and decoration", "styling decoration"].includes(key)) return "Others";
  return "Others";
}

function isPhotographyService(serviceOrCategory = "") {
  const category = typeof serviceOrCategory === "object" ? firstValue(serviceOrCategory, ["category"], "") : serviceOrCategory;
  return normalizeAdminServiceCategory(category) === "Photography & Video";
}

function truthyPackageFlag(row, keys) {
  return keys.some((key) => {
    const value = firstValue(row, [key], "");
    return value === true || value === 1 || String(value).toLowerCase() === "true" || String(value) === "1";
  });
}

function isHostService(serviceOrCategory = "") {
  return normalizeAdminServiceCategory(serviceOrCategory) === "Host / Emcee";
}

const DEFAULT_SERVING_STYLES = ["Buffet", "Packed Meals", "Plated Service", "Food Trays"];
const DISH_CATEGORY_OPTIONS = ["Appetizer", "Main Dish", "Side Dish", "Dessert", "Beverage", "Other"];
const CATERING_STAFF_OPTIONS = [
  ["catering_coordinator", "Catering Coordinator"], ["head_server", "Head Server"],
  ["food_server", "Food Server / Waiter"], ["buffet_attendant", "Buffet Attendant"],
  ["setup_crew", "Setup Crew"], ["cleanup_crew", "Cleanup Crew"],
  ["cook_chef", "Cook / Chef"], ["beverage_attendant", "Beverage Attendant"],
  ["bartender", "Bartender"], ["no_staff", "No Staff Included"], ["custom", "Custom Staff Role"]
];
const CATERING_MATERIAL_OPTIONS = [
  ["buffet_tables", "Buffet Tables"], ["chafing_dishes", "Chafing Dishes"],
  ["food_trays", "Food Trays"], ["serving_utensils", "Serving Utensils"],
  ["plates", "Plates"], ["cutlery", "Cutlery"], ["drinking_glasses_cups", "Drinking Glasses / Cups"],
  ["table_linens", "Table Linens"], ["beverage_dispensers", "Beverage Dispensers"],
  ["food_warmers", "Food Warmers"], ["waste_bins", "Waste Bins"],
  ["no_materials", "No Materials Included"], ["custom", "Custom Material"]
];
const CATERING_MATERIAL_UNITS = ["pieces", "sets", "tables", "trays", "units", "per event"];

function parseCateringInclusions(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return { version: 1, staff: [], materials: [], legacyNote: "" };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && Number(parsed.version) === 1 && Array.isArray(parsed.staff) && Array.isArray(parsed.materials)) {
      return { version: 1, staff: parsed.staff, materials: parsed.materials, legacyNote: "" };
    }
  } catch {}
  return { version: 1, staff: [], materials: [], legacyNote: raw };
}

function renderCateringInclusionCard(type, option, saved = null) {
  const [key, label] = option;
  const noneKey = type === "staff" ? "no_staff" : "no_materials";
  const checked = Boolean(saved);
  const custom = key === "custom";
  const quantity = Number(saved?.quantity || 1);
  const unit = String(saved?.unit || "pieces");
  const customUnit = unit && !CATERING_MATERIAL_UNITS.includes(unit) ? unit : "";
  return `<article class="catering-inclusion-card service-choice-card" data-catering-inclusion-card data-inclusion-type="${type}" data-inclusion-key="${key}"><label class="catering-inclusion-toggle"><input type="checkbox" class="catering-inclusion-check" ${checked ? "checked" : ""}><span><strong>${esc(label)}</strong><small>${key === noneKey ? "Select this when the service does not include any." : "Included in this Catering service"}</small></span><span class="service-choice-status" aria-hidden="true"><span class="material-symbols-rounded">check</span>Included</span></label>${key !== noneKey ? `<div class="catering-inclusion-details"${checked ? "" : " hidden"}>${custom ? `<label>${type === "staff" ? "Custom Staff Role" : "Custom Material Name"}<input type="text" class="catering-inclusion-custom-name" value="${esc(saved?.label && saved.label !== label ? saved.label : "")}"${checked ? " required" : ""}></label>` : ""}<label>Quantity<input type="number" class="catering-inclusion-quantity" min="1" step="1" value="${quantity}"></label>${type === "materials" ? `<label>Unit<select class="catering-inclusion-unit">${CATERING_MATERIAL_UNITS.map(value => `<option value="${value}"${unit === value ? " selected" : ""}>${value}</option>`).join("")}<option value="custom"${customUnit ? " selected" : ""}>Custom Unit</option></select></label><label class="catering-custom-unit"${customUnit ? "" : " hidden"}>Custom Unit<input type="text" class="catering-inclusion-custom-unit" value="${esc(customUnit)}"${checked && customUnit ? " required" : ""}></label>` : ""}</div>` : ""}</article>`;
}

function renderCateringInclusions(service = {}) {
  const parsed = parseCateringInclusions(firstValue(service, ["included_staff_materials"], ""));
  const staffByKey = new Map(parsed.staff.map(item => [String(item.key || ""), item]));
  const materialsByKey = new Map(parsed.materials.map(item => [String(item.key || ""), item]));
  return `<div class="catering-inclusions-editor" data-catering-inclusions>${parsed.legacyNote ? `<div class="catering-legacy-note" role="status"><span class="material-symbols-rounded">info</span><div><strong>Legacy Inclusion Note</strong><p>${esc(parsed.legacyNote)}</p><small>Choose structured staff and material inclusions to replace this note.</small></div><input type="hidden" data-catering-legacy-note value="${esc(parsed.legacyNote)}"></div>` : ""}<section class="catering-inclusion-section">${renderServiceSectionHeading("groups", "Included Staff", "Select every staff role included and enter its quantity.", "", "h6")}<div class="catering-inclusion-grid">${CATERING_STAFF_OPTIONS.map(option => renderCateringInclusionCard("staff", option, staffByKey.get(option[0]))).join("")}</div></section><section class="catering-inclusion-section">${renderServiceSectionHeading("inventory_2", "Included Materials", "Select every supplied material, quantity, and unit.", "", "h6")}<div class="catering-inclusion-grid">${CATERING_MATERIAL_OPTIONS.map(option => renderCateringInclusionCard("materials", option, materialsByKey.get(option[0]))).join("")}</div></section></div>`;
}

function collectCateringInclusions(formRoot = $("#serviceForm")) {
  const result = { version: 1, staff: [], materials: [] };
  for (const card of $all("[data-catering-inclusion-card]", formRoot)) {
    const checked = $(".catering-inclusion-check", card)?.checked;
    if (!checked) continue;
    const type = card.dataset.inclusionType;
    const key = card.dataset.inclusionKey;
    const noneKey = type === "staff" ? "no_staff" : "no_materials";
    const configuredLabel = (type === "staff" ? CATERING_STAFF_OPTIONS : CATERING_MATERIAL_OPTIONS).find(option => option[0] === key)?.[1] || "Inclusion";
    if (key === noneKey) {
      result[type].push({ key, label: configuredLabel });
      continue;
    }
    const quantity = Number($(".catering-inclusion-quantity", card)?.value);
    if (!Number.isInteger(quantity) || quantity < 1) return { error: `Enter a whole-number quantity of at least 1 for ${configuredLabel}.` };
    const customName = $(".catering-inclusion-custom-name", card)?.value.trim() || "";
    if (key === "custom" && !customName) return { error: `Enter the custom ${type === "staff" ? "staff role" : "material name"}.` };
    const entry = { key, label: customName || configuredLabel, quantity };
    if (type === "materials") {
      const unitChoice = $(".catering-inclusion-unit", card)?.value || "pieces";
      const customUnit = $(".catering-inclusion-custom-unit", card)?.value.trim() || "";
      if (unitChoice === "custom" && !customUnit) return { error: `Enter the custom unit for ${entry.label}.` };
      entry.unit = unitChoice === "custom" ? customUnit : unitChoice;
    }
    result[type].push(entry);
  }
  const legacyNote = $("[data-catering-legacy-note]", formRoot)?.value.trim() || "";
  if (!result.staff.length && !result.materials.length && legacyNote) return { legacyNote };
  return { value: JSON.stringify(result) };
}

function syncCateringInclusionCard(card) {
  if (!card) return;
  const checked = $(".catering-inclusion-check", card)?.checked || false;
  const details = $(".catering-inclusion-details", card);
  details?.toggleAttribute("hidden", !checked);
  $all(".catering-inclusion-custom-name, .catering-inclusion-custom-unit", card).forEach(input => {
    const customUnit = input.classList.contains("catering-inclusion-custom-unit");
    const customUnitSelected = $(".catering-inclusion-unit", card)?.value === "custom";
    input.required = checked && (!customUnit || customUnitSelected);
  });
  const customUnitField = $(".catering-custom-unit", card);
  customUnitField?.toggleAttribute("hidden", !checked || $(".catering-inclusion-unit", card)?.value !== "custom");
}

function applyCateringInclusionExclusion(input) {
  const card = input?.closest("[data-catering-inclusion-card]");
  const editor = card?.closest("[data-catering-inclusions]");
  if (!card || !editor || !input.checked) return;
  const type = card.dataset.inclusionType;
  const noneKey = type === "staff" ? "no_staff" : "no_materials";
  const cards = $all(`[data-catering-inclusion-card][data-inclusion-type="${type}"]`, editor);
  cards.forEach(otherCard => {
    if (otherCard === card) return;
    const shouldClear = card.dataset.inclusionKey === noneKey || otherCard.dataset.inclusionKey === noneKey;
    if (!shouldClear) return;
    const otherInput = $(".catering-inclusion-check", otherCard);
    if (otherInput) otherInput.checked = false;
    syncCateringInclusionCard(otherCard);
  });
}

function clearServiceDishObjectUrls() {
  serviceDishObjectUrls.forEach(url => URL.revokeObjectURL(url));
  serviceDishObjectUrls.clear();
}

function serviceDishPreviewUrl(input) {
  const file = input?.files?.[0];
  if (!file) return input?.dataset.existingImage || "";
  if (!serviceDishObjectUrls.has(input)) {
    serviceDishObjectUrls.set(input, URL.createObjectURL(file));
  }
  return serviceDishObjectUrls.get(input);
}

function servingStylesForService(service = {}) {
  const saved = asArray(firstValue(service, ["serving_styles"], []));
  if (saved.length) return saved.map((style, index) => ({
    id: firstValue(style, ["id"], ""),
    style_name: firstValue(style, ["style_name", "name"], ""),
    status: firstValue(style, ["status"], "active"),
    sort_order: firstValue(style, ["sort_order"], index)
  })).filter(style => style.style_name);
  const legacy = firstValue(service, ["serving_style"], "");
  return legacy ? [{ style_name: legacy, status: "active", sort_order: 0 }] : [];
}

function dishesForService(service = {}) {
  const saved = asArray(firstValue(service, ["dishes"], []));
  if (saved.length) return saved;
  return String(firstValue(service, ["menu_inclusions"], ""))
    .split(/\r?\n|,/)
    .map((name, index) => ({ dish_name: name.trim(), status: "available", sort_order: index }))
    .filter(dish => dish.dish_name);
}

function dishCategoryRulesForService(service = {}) {
  const saved = asArray(firstValue(service, ["dish_category_rules"], []));
  if (saved.length) return saved;
  const inferred = [...new Set(dishesForService(service).map(dish => firstValue(dish, ["dish_category", "category"], "")).filter(Boolean))];
  return inferred.map((categoryName, index) => ({ category_name: categoryName, min_choices: 0, max_choices: 1, is_required: 0, status: "active", sort_order: index }));
}

function dishCategoryOptions(selected = "", rules = []) {
  const names = [...new Set(asArray(rules).map(rule => firstValue(rule, ["category_name", "name"], "")).filter(Boolean))];
  if (selected && !names.includes(selected)) names.push(selected);
  return `<option value="">Select category</option>${names.map(value => `<option value="${esc(value)}"${value === selected ? " selected" : ""}>${esc(value)}</option>`).join("")}`;
}

function getDishCategoryRuleName(card) {
  const choice = $(".dish-category-rule-choice", card)?.value || "";
  return choice === "custom"
    ? $(".dish-category-rule-custom-name", card)?.value.trim() || ""
    : choice;
}

function syncDishCategoryRuleChoice(card, focusCustom = false) {
  if (!card) return;
  const custom = $(".dish-category-rule-choice", card)?.value === "custom";
  const field = $(".dish-category-custom-field", card);
  const input = $(".dish-category-rule-custom-name", card);
  field?.toggleAttribute("hidden", !custom);
  if (input) {
    input.required = custom;
    input.setAttribute("aria-required", String(custom));
  }
  if (custom) {
    syncAdminRequiredFields(field || card);
    if (focusCustom) input?.focus();
  } else {
    field?.querySelectorAll(".required-marker, .required-mark, .sr-only").forEach(marker => marker.remove());
  }
}

function nextAvailablePosition(selector, root = $("#serviceForm"), exclude = null) {
  const positions = $all(selector, root)
    .filter(input => !exclude || !exclude.contains(input))
    .map(input => Number(input.value))
    .filter(Number.isInteger);
  return positions.length ? Math.max(...positions) + 1 : 0;
}

function nextDishPosition(categoryName, root = $("#serviceForm"), exclude = null) {
  const positions = $all("[data-dish-card]", root)
    .filter(card => card !== exclude && normalize($(".service-dish-category", card)?.value) === normalize(categoryName))
    .map(card => Number($(".service-dish-sort", card)?.value))
    .filter(Number.isInteger);
  return positions.length ? Math.max(...positions) + 1 : 0;
}

function renderDishCategoryRule(rule = {}, index = 0) {
  const name = firstValue(rule, ["category_name", "name"], "");
  const presetName = DISH_CATEGORY_OPTIONS.find(option => normalize(option) === normalize(name)) || "";
  const preset = Boolean(presetName);
  const choice = preset ? presetName : name ? "custom" : "";
  return `<article class="catering-category-rule service-record-card" data-dish-category-rule>
    <input type="hidden" class="dish-category-rule-id" value="${esc(firstValue(rule, ["id"], ""))}">
    <div class="catering-category-rule-fields">
      <label class="wide">Category Name<select class="dish-category-rule-choice" required>${dishCategoryOptions(presetName, DISH_CATEGORY_OPTIONS.map(category_name => ({ category_name })))}<option value="custom"${choice === "custom" ? " selected" : ""}>Custom</option></select></label>
      <label class="wide dish-category-custom-field"${choice === "custom" ? "" : " hidden"}>Custom Category Name<input type="text" class="dish-category-rule-custom-name" maxlength="100" value="${esc(preset ? "" : name)}" placeholder="Example: Soup"${choice === "custom" ? " required aria-required=\"true\"" : ""}></label>
      <label>Minimum Selection<input type="number" class="dish-category-rule-min" min="0" step="1" required value="${esc(firstValue(rule, ["min_choices"], 0))}"></label>
      <label>Maximum Selection<input type="number" class="dish-category-rule-max" min="1" step="1" required value="${esc(firstValue(rule, ["max_choices"], 1))}"></label>
      <label>Status<select class="dish-category-rule-status"><option value="active"${firstValue(rule, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(rule, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select></label>
      <label title="Controls the order shown to customers. Lower numbers appear first.">Category Position<input type="number" class="dish-category-rule-sort" min="0" step="1" value="${esc(firstValue(rule, ["sort_order"], index))}"></label>
      <label class="switch-field"><input type="checkbox" class="dish-category-rule-required" ${truthyPackageFlag(rule, ["is_required"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customers Must Choose</span></label>
    </div>
    <button type="button" class="row-action danger" data-remove-dish-category-rule><span class="material-symbols-rounded">delete</span>Remove</button>
  </article>`;
}

function renderDishCategoryRuleManager(service = {}) {
  const rules = dishCategoryRulesForService(service);
  return `<div class="catering-category-manager">
    <div class="catering-category-presets" aria-label="Suggested menu categories">${DISH_CATEGORY_OPTIONS.map(name => `<button type="button" class="row-action" data-add-dish-category-preset="${esc(name)}">${esc(name)}</button>`).join("")}</div>
    <div id="dishCategoryRuleList" class="catering-category-rule-list">${rules.length ? rules.map(renderDishCategoryRule).join("") : `<div class="service-empty-state" data-category-rule-empty><span class="material-symbols-rounded">category</span><strong>No menu categories configured</strong><p>Add menu categories before creating dishes.</p></div>`}</div>
  </div>`;
}

function collectDishCategoryRules(root = $("#serviceForm")) {
  return $all("[data-dish-category-rule]", root).map((card, index) => ({
    id: $(".dish-category-rule-id", card)?.value || undefined,
    category_name: getDishCategoryRuleName(card),
    min_choices: Number($(".dish-category-rule-min", card)?.value),
    max_choices: Number($(".dish-category-rule-max", card)?.value),
    is_required: $(".dish-category-rule-required", card)?.checked ? 1 : 0,
    status: $(".dish-category-rule-status", card)?.value || "active",
    sort_order: Number($(".dish-category-rule-sort", card)?.value || index)
  }));
}

function refreshDishCategoryOptions(root = $("#serviceForm")) {
  if (!root) return;
  const rules = collectDishCategoryRules(root);
  $all(".service-dish-category", root).forEach(select => {
    const selected = select.value;
    select.innerHTML = dishCategoryOptions(selected, rules);
    select.value = selected;
    const card = select.closest("[data-dish-card]");
    const warning = $(".service-dish-category-warning", card);
    const matchingRule = rules.find(rule => normalize(rule.category_name) === normalize(selected));
    const message = selected && !matchingRule
      ? `This dish references the removed category "${selected}". Choose an active category before saving.`
      : selected && matchingRule.status === "inactive"
        ? `The category "${selected}" is inactive. Reassign this dish or mark the dish Inactive.`
        : "";
    if (warning) {
      warning.textContent = message;
      warning.hidden = !message;
    }
  });
  const empty = $("[data-category-rule-empty]", root);
  const list = $("#dishCategoryRuleList", root);
  if (rules.length) empty?.remove();
  else if (list && !empty) list.innerHTML = `<div class="service-empty-state" data-category-rule-empty><span class="material-symbols-rounded">category</span><strong>No menu categories configured</strong><p>Add menu categories before creating dishes.</p></div>`;
}

function renderServiceSectionHeading(icon, title, description = "", action = "", level = "h4") {
  return `<div class="service-section-heading"><div class="service-section-copy"><${level}><span class="material-symbols-rounded service-section-icon" aria-hidden="true">${esc(icon)}</span>${esc(title)}</${level}>${description ? `<p>${esc(description)}</p>` : ""}</div>${action ? `<div class="service-inline-actions">${action}</div>` : ""}</div>`;
}

function renderServingStyleManager(service = {}) {
  const savedStyles = servingStylesForService(service);
  const selected = new Set(savedStyles.filter(style => style.status !== "inactive").map(style => normalize(style.style_name)));
  const savedByName = new Map(savedStyles.map(style => [normalize(style.style_name), style]));
  const customStyles = savedStyles.filter(style => !DEFAULT_SERVING_STYLES.some(name => normalize(name) === normalize(style.style_name)));
  return `
    <div class="catering-style-manager">
      <div class="catering-style-manager-head">
        <div class="catering-style-manager-title"><span class="catering-style-count" data-serving-style-count>${selected.size} enabled</span></div>
        <p class="field-help">Select the serving options customers may choose during package booking.</p>
      </div>
      <div class="catering-style-grid service-choice-grid">
        ${DEFAULT_SERVING_STYLES.map((style, index) => `
          <label class="catering-style-chip service-choice-card">
            <input type="checkbox" class="service-serving-style" value="${esc(style)}" data-id="${esc(firstValue(savedByName.get(normalize(style)), ["id"], ""))}" ${selected.has(normalize(style)) ? "checked" : ""}>
            <span class="catering-style-name">${esc(style)}</span><span class="service-choice-status" aria-hidden="true"><span class="material-symbols-rounded">check</span>Enabled</span>
            <span class="catering-style-order">Order<input type="number" class="service-serving-style-sort" min="0" step="1" value="${Number(firstValue(savedByName.get(normalize(style)), ["sort_order"], index))}"></span>
          </label>
        `).join("")}
      </div>
      <div id="customServingStyles" class="catering-custom-style-list">
        ${customStyles.map((style, index) => `
          <span class="catering-style-custom-chip" data-custom-style>
            <input type="hidden" class="service-custom-serving-style" value="${esc(style.style_name)}" data-id="${esc(firstValue(style, ["id"], ""))}" data-status="${esc(firstValue(style, ["status"], "active"))}" data-sort-order="${Number(style.sort_order || index + 10)}">
            <span class="catering-custom-indicator">Custom</span><span class="catering-style-name">${esc(style.style_name)}</span>
            <select class="service-custom-serving-style-status" aria-label="${esc(style.style_name)} status"><option value="active"${firstValue(style, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(style, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select>
            <input type="number" class="service-custom-serving-style-sort" min="0" step="1" aria-label="${esc(style.style_name)} position" value="${Number(firstValue(style, ["sort_order"], index + 10))}">
            <button type="button" class="icon-button" data-remove-custom-style aria-label="Remove ${esc(style.style_name)}"><span class="material-symbols-rounded">close</span></button>
          </span>
        `).join("")}
      </div>
      <div class="catering-custom-style-add">
        <input type="text" id="customServingStyleInput" aria-label="Custom serving style" placeholder="Add custom style">
        <button type="button" class="row-action" id="addCustomServingStyle"><span class="material-symbols-rounded">add</span>Add Style</button>
      </div>
    </div>
  `;
}

function updateServingStyleCount(formRoot = $("#serviceForm")) {
  if (!formRoot) return;
  const predefinedCount = $all(".service-serving-style", formRoot)
    .filter(input => input.checked && !input.disabled).length;
  const customCount = $all(".service-custom-serving-style", formRoot)
    .filter(input => !input.disabled && normalize(input.dataset.status || "active") !== "inactive").length;
  const count = $("[data-serving-style-count]", formRoot);
  if (count) count.textContent = `${predefinedCount + customCount} enabled`;
}

const PHOTOGRAPHY_COVERAGE_SUGGESTIONS = ["Photography Only", "Videography Only", "Photo and Video", "Same-Day Edit", "Prenup / Pre-event Shoot", "Drone Coverage", "Photobooth"];
const PHOTOGRAPHY_DELIVERABLE_UNIT_OPTIONS = ["photos", "videos", "minutes", "files", "copies", "album", "gallery", "clips"];
const PHOTOGRAPHY_DELIVERABLE_TEMPLATES = {
  "edited-photos": { deliverable_name: "Edited Photos", default_quantity: 100, unit: "photos" },
  "highlight-video": { deliverable_name: "Highlight Video", default_quantity: 5, unit: "minutes" },
  "full-event-video": { deliverable_name: "Full Event Video", default_quantity: 1, unit: "videos" },
  "online-gallery": { deliverable_name: "Online Gallery", default_quantity: 1, unit: "gallery" }
};

function renderPhotographyDeliverableEmptyState() {
  return `<div class="photography-deliverables-empty service-empty-state" data-photography-deliverables-empty><span class="material-symbols-rounded" aria-hidden="true">collections_bookmark</span><strong>No deliverables added</strong><p>Add at least one deliverable, such as Edited Photos or Highlight Video, before saving an active photography service.</p><div class="photography-deliverable-quick-actions service-inline-actions"><button type="button" class="row-action" data-add-photo-deliverable>Add Deliverable</button><button type="button" class="row-action" data-add-photo-deliverable-template="edited-photos">Quick-add Edited Photos</button><button type="button" class="row-action" data-add-photo-deliverable-template="highlight-video">Quick-add Highlight Video</button><button type="button" class="row-action" data-add-photo-deliverable-template="full-event-video">Quick-add Full Event Video</button><button type="button" class="row-action" data-add-photo-deliverable-template="online-gallery">Quick-add Online Gallery</button></div></div>`;
}

function refreshPhotographyDeliverableEmptyState() {
  const list = $("#photographyDeliverableList");
  if (!list) return;
  const hasCards = Boolean(list.querySelector("[data-photography-deliverable]"));
  const empty = list.querySelector("[data-photography-deliverables-empty]");
  if (hasCards && empty) empty.remove();
  if (!hasCards && !empty) list.innerHTML = renderPhotographyDeliverableEmptyState();
}

function addPhotographyDeliverableCard(template = {}) {
  const list = $("#photographyDeliverableList");
  if (!list) return;
  list.querySelector("[data-photography-deliverables-empty]")?.remove();
  list.insertAdjacentHTML("beforeend", renderPhotographyDeliverable({ ...template, status: "active", is_included: 1, is_optional_addon: 0 }));
  const card = list.lastElementChild;
  syncAdminRequiredFields(card || list);
  document.querySelector("[data-photography-deliverables-section]")?.classList.remove("has-validation-error");
  $(".photo-deliverable-name", card)?.focus();
}

function focusPhotographyDeliverablesError() {
  const section = document.querySelector("[data-photography-deliverables-section]");
  if (!section) return;
  section.classList.add("has-validation-error");
  section.scrollIntoView({ behavior: "smooth", block: "nearest" });
  const emptyName = $all("[data-photography-deliverable] .photo-deliverable-name", section).find(input => !input.value.trim());
  const addButton = $("#addPhotographyDeliverable", section) || $("[data-add-photo-deliverable]", section);
  (emptyName || addButton)?.focus();
}

function clearPhotographyDeliverablesError() {
  const section = document.querySelector("[data-photography-deliverables-section]");
  if (!section) return;
  const hasActiveDeliverable = $all("[data-photography-deliverable]", section).some(row =>
    $(".photo-deliverable-status", row)?.value === "active" && $(".photo-deliverable-name", row)?.value.trim()
  );
  if (hasActiveDeliverable) section.classList.remove("has-validation-error");
}

function photographyUnitValue(value = "") {
  const normalized = normalize(value);
  return PHOTOGRAPHY_DELIVERABLE_UNIT_OPTIONS.includes(normalized) ? normalized : (value ? "other" : "");
}

function renderPhotographyUnitField(value = "") {
  const selected = photographyUnitValue(value);
  return `<select class="photo-deliverable-unit-choice"><option value="">Select unit</option>${PHOTOGRAPHY_DELIVERABLE_UNIT_OPTIONS.map(unit => `<option value="${unit}"${selected === unit ? " selected" : ""}>${unit}</option>`).join("")}<option value="other"${selected === "other" ? " selected" : ""}>Other</option></select><input class="photo-deliverable-unit-custom" value="${esc(selected === "other" ? value : "")}" placeholder="Enter unit"${selected === "other" ? "" : " hidden"}>`;
}

function renderPhotographyManager(service = {}) {
  const coverage = asArray(firstValue(service, ["coverage_types"], []));
  const deliverables = asArray(firstValue(service, ["deliverables"], []));
  const addCoverage = `<button type="button" class="row-action" id="addPhotographyCoverage"><span class="material-symbols-rounded">add</span>Add Coverage</button>`;
  const addDeliverable = `<button type="button" class="row-action" id="addPhotographyDeliverable"><span class="material-symbols-rounded">add</span>Add Deliverable</button>`;
  return `<section class="service-form-subsection">${renderServiceSectionHeading("photo_camera", "Coverage Types", "Choose the photography and video coverage customers can book.", addCoverage, "h5")}<div class="photography-coverage-suggestions service-inline-actions">${PHOTOGRAPHY_COVERAGE_SUGGESTIONS.map(name=>`<button type="button" class="row-action" data-add-photo-suggestion="${esc(name)}">${esc(name)}</button>`).join("")}</div><div id="photographyCoverageList" class="photography-coverage-list">${coverage.map(renderPhotographyCoverage).join("")}</div></section><section class="service-form-subsection photography-deliverables-section" data-photography-deliverables-section>${renderServiceSectionHeading("collections_bookmark", "Deliverables", "List the files, photos, videos, albums, or outputs the customer will receive.", addDeliverable, "h5")}<p class="field-help photography-deliverable-note">An active Photography & Video service needs at least one active deliverable. Coverage Types do not count as deliverables.</p><div id="photographyDeliverableList" class="photography-deliverable-list">${deliverables.length ? deliverables.map(renderPhotographyDeliverable).join("") : renderPhotographyDeliverableEmptyState()}</div></section>`;
}

function photographyCoverageCode(value = "") {
  return String(value || "").trim().toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

function renderPhotographyCoverage(row = {}) {
  const name = firstValue(row, ["coverage_name"], "");
  const code = firstValue(row, ["coverage_code"], "");
  return `<div class="photography-coverage-row coverage-entry service-record-card" data-photography-coverage><input type="hidden" class="photo-coverage-id" value="${esc(firstValue(row,["id"],""))}"><div class="coverage-entry-fields"><div class="coverage-field-group"><label><span class="field-label-text">Coverage Name<span class="required-marker" aria-hidden="true">*</span></span><span class="sr-only"> required</span></label><input class="photo-coverage-name" value="${esc(name)}" required aria-required="true"></div><div class="coverage-field-group"><label><span class="field-label-text">Internal Code</span></label><input class="photo-coverage-code" value="${esc(code || photographyCoverageCode(name))}" data-manual-code="${code ? "1" : "0"}" placeholder="wedding-full-day"><small class="field-help">Used internally to identify this option, such as wedding-full-day.</small></div></div><div class="coverage-entry-actions service-inline-actions"><div class="coverage-status-field"><label><span class="field-label-text">Status</span></label><select class="photo-coverage-status"><option value="active"${firstValue(row,["status"],"active")==="active"?" selected":""}>Active</option><option value="inactive"${firstValue(row,["status"],"")==="inactive"?" selected":""}>Inactive</option></select></div><button type="button" class="row-action danger remove-coverage-btn" data-remove-photo-coverage aria-label="Remove coverage ${esc(name || "Coverage")}"><span class="material-symbols-rounded">close</span>Remove</button></div></div>`;
}

function renderPhotographyDeliverable(row = {}) {
  const isAddon = Boolean(firstValue(row, ["is_optional_addon"], false));
  return `<article class="photography-deliverable-card service-record-card" data-photography-deliverable><input type="hidden" class="photo-deliverable-id" value="${esc(firstValue(row,["id"],""))}"><div class="photography-deliverable-header"><label><span class="field-label-text">Deliverable Name<span class="required-marker" aria-hidden="true">*</span></span><span class="sr-only"> required</span><input class="photo-deliverable-name" value="${esc(firstValue(row,["deliverable_name"],""))}" required aria-required="true"></label><label><span class="field-label-text">Status</span><select class="photo-deliverable-status"><option value="active"${firstValue(row,["status"],"active")==="active"?" selected":""}>Active</option><option value="inactive"${firstValue(row,["status"],"")==="inactive"?" selected":""}>Inactive</option></select></label><button type="button" class="row-action danger remove-deliverable-btn" data-remove-photo-deliverable aria-label="Remove deliverable ${esc(firstValue(row,["deliverable_name"],"deliverable"))}"><span class="material-symbols-rounded">delete</span>Remove</button></div><div class="photography-deliverable-details"><label><span class="field-label-text">Default Quantity</span><input type="number" class="photo-deliverable-quantity" min="0" placeholder="Example: 150" value="${esc(firstValue(row,["default_quantity"],""))}"></label><label><span class="field-label-text">Unit</span>${renderPhotographyUnitField(firstValue(row,["unit"],""))}</label></div><label class="photography-deliverable-description"><span class="field-label-text">Description</span><textarea class="photo-deliverable-description-input" rows="2" placeholder="Describe the files or output the customer receives.">${esc(firstValue(row,["description"],""))}</textarea></label><div class="photography-deliverable-options service-choice-grid"><label class="switch-field"><input type="checkbox" class="photo-deliverable-included" ${firstValue(row,["is_included"],true) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Included in base price</span></label><label class="switch-field"><input type="checkbox" class="photo-deliverable-addon" ${isAddon ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Available as optional add-on</span></label></div><label class="photo-deliverable-addon-price-field"${isAddon ? "" : " hidden"}><span class="field-label-text">Add-on Price</span><span class="input-with-unit currency-input"><span>₱</span><input type="number" class="photo-deliverable-addon-price" min="0" step="0.01" value="${esc(firstValue(row,["addon_price"],""))}"${isAddon ? " required aria-required=\"true\"" : ""}><span>PHP</span></span></label></article>`;
}

function hostCodeFromName(value = "") {
  return String(value || "").trim().toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

function hostRequiredLabel(text) {
  return `<span class="field-label-text">${esc(text)}<span class="required-marker" aria-hidden="true">*</span></span><span class="sr-only"> required</span>`;
}

function renderHostOptionGroup(group = {}) {
  const name = firstValue(group, ["group_name"], "");
  const displayName = firstValue(group, ["host_display_name"], name);
  const key = normalize(name);
  const isAddon = key === "optional add-ons";
  const options = asArray(firstValue(group, ["options"], []));
  const presets = hostOptionPresets[key] || [];
  const icon = { "hosting styles": "record_voice_over", languages: "translate", "optional add-ons": "add_circle" }[key] || "tune";
  const description = { "hosting styles": "Select all hosting styles this Host / Emcee can offer. The customer will choose one during booking.", languages: "Enable the languages this Host / Emcee can use. The customer will choose one during booking.", "optional add-ons": "Add optional hosting upgrades customers may select." }[key] || "";
  const required = key === "hosting styles" || key === "languages";
  const mode = isAddon ? "multiple" : "single";
  return `<article class="structured-option-group host-fixed-option-group${key === "hosting styles" ? " host-hosting-styles-group" : ""}" data-structured-group data-group-id="${esc(firstValue(group, ["id"], ""))}"><div class="section-title-row"><h5><span class="material-symbols-rounded">${icon}</span>${esc(displayName)}${required ? '<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>' : ""}</h5></div><p class="host-section-description">${esc(description)}</p><input type="hidden" class="structured-group-name" value="${esc(name)}"><input type="hidden" class="structured-group-code" value="${esc(firstValue(group, ["group_code"], hostCodeFromName(name)))}"><input type="hidden" class="structured-group-mode" value="${mode}"><input type="hidden" class="structured-group-required" value="${required ? 1 : 0}"><input type="hidden" class="structured-group-min" value="${required ? 1 : ""}"><input type="hidden" class="structured-group-max" value="${required ? 1 : ""}"><input type="hidden" class="structured-group-status" value="active"><div class="host-option-preset-chips" data-host-option-preset-group="${esc(key)}" aria-label="Predefined choices">${presets.map(value => `<button type="button" class="host-preset-chip" data-host-option-preset-value="${esc(value)}">${esc(value)}</button>`).join("")}</div><div class="structured-options-list">${options.map(option => renderHostSimpleOption(option, name)).join("")}</div><button type="button" class="row-action host-add-option-button" data-add-structured-option><span class="material-symbols-rounded">add</span>${isAddon ? "Add Optional Add-on" : "Add Option"}</button></article>`;
}

const HOST_ADDON_UNIT_OPTIONS = [
  { value: "per event", label: "per event" },
  { value: "per hour", label: "per hour" },
  { value: "per additional host", label: "per additional host" },
  { value: "per session", label: "per session" },
  { value: "fixed rate", label: "fixed rate" },
];

function hostAddonUnitState(value = "") {
  const raw = String(value || "").trim();
  const option = HOST_ADDON_UNIT_OPTIONS.find(item => hostComparableValue(item.value) === hostComparableValue(raw));
  return option ? { choice: option.value, customValue: "" } : { choice: raw ? "custom" : "", customValue: raw };
}

function renderHostAddonOption(option = {}) {
  const name = firstValue(option, ["option_name"], "");
  const savedCode = firstValue(option, ["option_code"], "");
  const unitState = hostAddonUnitState(firstValue(option, ["unit"], ""));
  return `<div class="structured-option-row host-simple-option-row host-addon-option-row${firstValue(option, ["status"], "active") === "inactive" ? " is-inactive" : ""}" data-structured-option data-option-id="${esc(firstValue(option, ["id"], ""))}"><div class="structured-option-fields host-addon-option-fields"><label class="host-addon-name-field">${hostRequiredLabel("Add-on Name")}<input class="structured-option-name" value="${esc(name)}" required></label><label class="host-addon-status-field"><span class="field-label-text">Status</span><select class="structured-option-status"><option value="active"${firstValue(option, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(option, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select></label><label class="wide"><span class="field-label-text">Description</span><input class="structured-option-description" value="${esc(firstValue(option, ["description"], ""))}"></label><label><span class="field-label-text">Additional Price</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" class="structured-option-price" min="0" step="0.01" value="${esc(firstValue(option, ["addon_price"], ""))}"></span></label><label><span class="field-label-text">Pricing Unit</span><select class="structured-option-unit-choice" data-host-addon-unit-choice><option value="">Select a unit</option>${HOST_ADDON_UNIT_OPTIONS.map(item => `<option value="${esc(item.value)}"${unitState.choice === item.value ? " selected" : ""}>${esc(item.label)}</option>`).join("")}<option value="custom"${unitState.choice === "custom" ? " selected" : ""}>Custom</option></select><input class="structured-option-unit" type="hidden" value="${esc(unitState.customValue || unitState.choice)}"><input class="structured-option-unit-custom" value="${esc(unitState.customValue)}" placeholder="Enter a pricing unit"${unitState.choice === "custom" ? "" : " hidden"}></label><input type="hidden" class="structured-option-quantity" value="${esc(firstValue(option, ["default_quantity"], ""))}"><input type="hidden" class="structured-option-default" value="${firstValue(option, ["is_default"], false) ? "1" : "0"}"><input type="hidden" class="structured-option-included" value="${firstValue(option, ["is_included"], false) ? "1" : "0"}"><input type="hidden" class="structured-option-addon" value="1"><input type="hidden" class="structured-option-code" value="${esc(savedCode || hostCodeFromName(name))}" data-manual-code="${savedCode ? "1" : "0"}"></div><div class="row-actions structured-option-actions"><button type="button" class="row-action danger" data-remove-structured-option aria-label="Remove option">Remove</button></div></div>`;
}

function renderHostSimpleOption(option = {}, groupName = "") {
  const name = firstValue(option, ["option_name"], "");
  const savedCode = firstValue(option, ["option_code"], "");
  const key = normalize(groupName);
  if (key === "optional add-ons") return renderHostAddonOption(option);
  const label = key === "languages" ? "Language Name" : "Hosting Style";
  return `<div class="structured-option-row host-simple-option-row${firstValue(option, ["status"], "active") === "inactive" ? " is-inactive" : ""}" data-structured-option data-option-id="${esc(firstValue(option, ["id"], ""))}"><div class="structured-option-fields host-simple-option-fields"><label>${hostRequiredLabel(label)}<input class="structured-option-name" value="${esc(name)}" required></label><input type="hidden" class="structured-option-description" value="${esc(firstValue(option, ["description"], ""))}"><input type="hidden" class="structured-option-quantity" value="${esc(firstValue(option, ["default_quantity"], ""))}"><input type="hidden" class="structured-option-unit" value="${esc(firstValue(option, ["unit"], ""))}"><input type="hidden" class="structured-option-default" value="${firstValue(option, ["is_default"], false) ? "1" : "0"}"><input type="hidden" class="structured-option-included" value="${firstValue(option, ["is_included"], true) ? "1" : "0"}"><input type="hidden" class="structured-option-addon" value="0"><input type="hidden" class="structured-option-price" value="${esc(firstValue(option, ["addon_price"], ""))}"><input type="hidden" class="structured-option-code" value="${esc(savedCode || hostCodeFromName(name))}" data-manual-code="${savedCode ? "1" : "0"}"><label>Status<select class="structured-option-status"><option value="active"${firstValue(option, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(option, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select></label></div><div class="row-actions structured-option-actions"><button type="button" class="row-action danger" data-remove-structured-option aria-label="Remove option">Remove</button></div></div>`;
}
function isHostSimpleOptionGroup(groupName = "") {
  return ["hosting styles", "languages", "optional add-ons"].includes(normalize(groupName));
}
function renderHostOptionManager(service = {}) {
  const savedGroups = asArray(firstValue(service, ["option_groups"], [])).filter(group => !["special program requests", "supported event types"].includes(normalize(firstValue(group, ["group_name"], ""))));
  const groupDefinitions = [
    ["Available Hosting Styles", "hosting styles", "hosting-styles"],
    ["Available Languages", "languages", "languages"],
    ["Optional Add-ons", "optional add-ons", "optional-addons"]
  ];
  const groups = groupDefinitions.map(([displayName, key, code]) => {
    const saved = savedGroups.find(group => { const savedName = normalize(firstValue(group, ["group_name"], "")); return savedName === key || (key === "hosting styles" && savedName === "available hosting styles") || (key === "languages" && savedName === "available languages"); });
    return { ...(saved || {}), host_display_name: displayName, group_name: key === "hosting styles" ? "Hosting Styles" : key === "languages" ? "Languages" : "Optional Add-ons", group_code: firstValue(saved || {}, ["group_code"], code), selection_mode: key === "optional add-ons" ? "multiple" : "single", is_required: ["hosting styles", "languages"].includes(key) ? 1 : 0, min_selections: ["hosting styles", "languages"].includes(key) ? 1 : null, max_selections: ["hosting styles", "languages"].includes(key) ? 1 : null, status: "active", options: asArray(firstValue(saved || {}, ["options"], [])) };
  });
  return `<div class="management-form-subsection host-option-manager"><div class="section-title-row"><h5>Host / Emcee Customer Choices</h5></div><p class="field-help">Configure available hosting styles, languages, and optional add-ons. Event compatibility is controlled only by Event Availability above.</p><div id="hostOptionGroupList" class="structured-option-groups">${groups.map(renderHostOptionGroup).join("")}</div></div>`;
}

const hostOptionPresets = {
  "hosting styles": [
    "Formal",
    "Professional / Corporate",
    "Energetic / Masigla",
    "Interactive",
    "Kids-Friendly",
    "Casual / Relaxed",
    "Custom Style"
  ],

  languages: [
    "Filipino / Tagalog",
    "English",
    "Taglish",
    "Bilingual: English and Filipino",
    "Cebuano",
    "Ilocano",
    "Custom Language"
  ],

  "optional add-ons": [
    "Additional Host",
    "Extended Hosting Hours",
    "Custom Script Preparation",
    "Program Rehearsal",
    "Games and Activity Materials",
    "On-site Program Coordination"
  ]
};

function hostPresetKey(value = "") {
  return normalize(value).replace(/\s+/g, " ");
}

function syncHostOptionPresetChips(formRoot = $("#serviceForm")) {
  if (!formRoot) return;
  $all("[data-structured-group]", formRoot).forEach(group => {
    const name = hostPresetKey($(".structured-group-name", group)?.value);
    const presets = hostOptionPresets[name];
    const sectionTitle = group.querySelector(".section-title-row h5");
    const groupIcons = { "hosting styles": "record_voice_over", languages: "translate", "optional add-ons": "add_circle" };
    if (sectionTitle && groupIcons[name]) { const heading = { "hosting styles": "Available Hosting Styles", languages: "Available Languages", "optional add-ons": "Optional Add-ons" }[name] || $(".structured-group-name", group)?.value || name; sectionTitle.innerHTML = `<span class="material-symbols-rounded">${groupIcons[name]}</span>${esc(heading)}${["hosting styles", "languages"].includes(name) ? '<span class="required-marker" aria-hidden="true">*</span>' : ""}`; }
    group.querySelector(".host-option-preset-chips")?.remove();
    if (presets) {
      const title = group.querySelector(".section-title-row");
      title?.insertAdjacentHTML("afterend", `<div class="host-option-preset-chips" data-host-option-preset-group="${esc(name)}" aria-label="Predefined choices">${presets.map(value => `<button type="button" class="host-preset-chip" data-host-option-preset-value="${esc(value)}">${esc(value)}</button>`).join("")}</div>`);
    }
    const list = $(".structured-options-list", group);
    const options = $all("[data-structured-option]", group);
    list?.querySelector("[data-host-group-empty]")?.remove();
    if (!options.length && presets) {
      const empty = {
        "hosting styles": ["No hosting styles selected", "Choose a predefined style above or add a custom hosting style."],
        languages: ["No languages added", "Choose the languages available for this Host / Emcee service."],
        "optional add-ons": ["No optional add-ons added", "Add paid or free hosting upgrades customers may select."],
      }[name];
      if (empty) list?.insertAdjacentHTML("afterbegin", `<div class="host-group-empty" data-host-group-empty><strong>${esc(empty[0])}</strong><span>${esc(empty[1])}</span><button type="button" class="row-action" data-add-structured-option><span class="material-symbols-rounded">add</span>Add Option</button></div>`);
    }
    const existing = new Set(options.map(option => hostPresetKey($(".structured-option-name", option)?.value)));
    group.querySelectorAll("[data-host-option-preset-value]").forEach(button => {
      const added = existing.has(hostPresetKey(button.dataset.hostOptionPresetValue));
      button.classList.toggle("is-selected", added);
      button.disabled = added;
    });
  });
}

function collectStructuredOptionGroups(formRoot = $("#serviceForm")) {
  if (!formRoot) return [];
  const checkboxOrValue = element => element?.type === "checkbox" ? (element.checked ? 1 : 0) : (element?.value === "1" ? 1 : 0);
  const unitValue = option => {
    const choice = $(".structured-option-unit-choice", option)?.value || "";
    if (choice === "custom") return $(".structured-option-unit-custom", option)?.value.trim() || "";
    return choice || $(".structured-option-unit", option)?.value.trim() || "";
  };
  return $all("[data-structured-group]", formRoot).map((group, groupIndex) => {
    const name = $(".structured-group-name", group)?.value.trim() || "";
    const key = normalize(name);
    const required = ["hosting styles", "languages"].includes(key);
    return {
      id: Number(group.dataset.groupId) || undefined,
      group_name: name,
      group_code: $(".structured-group-code", group)?.value.trim() || hostCodeFromName(name),
      description: $(".structured-group-description", group)?.value.trim() || "",
      selection_mode: required ? "single" : "multiple",
      is_required: required ? 1 : 0,
      min_selections: required ? 1 : null,
      max_selections: required ? 1 : null,
      status: "active",
      sort_order: groupIndex,
      options: $all("[data-structured-option]", group).map((option, optionIndex) => ({
        id: Number(option.dataset.optionId) || undefined,
        option_name: $(".structured-option-name", option)?.value.trim() || "",
        option_code: $(".structured-option-code", option)?.value.trim() || hostCodeFromName($(".structured-option-name", option)?.value || ""),
        description: $(".structured-option-description", option)?.value.trim() || "",
        default_quantity: $(".structured-option-quantity", option)?.value === "" ? null : Number($(".structured-option-quantity", option)?.value),
        unit: unitValue(option),
        is_default: checkboxOrValue($(".structured-option-default", option)),
        is_included: checkboxOrValue($(".structured-option-included", option)),
        is_optional_addon: (checkboxOrValue($(".structured-option-addon", option)) || key === "optional add-ons") ? 1 : 0,
        addon_price: $(".structured-option-price", option)?.value === "" ? null : Number($(".structured-option-price", option)?.value),
        status: $(".structured-option-status", option)?.value || "active",
        sort_order: optionIndex,
      })),
    };
  });
}

function enhanceHostOptionEditor(formRoot = $("#serviceForm")) {
  syncHostOptionPresetChips(formRoot);
}


function validateHostServiceForm(groups, details, status) {
  const numbers = ["min_coverage_hours", "max_coverage_hours", "personnel_count", "max_audience", "overtime_rate"];
  if (numbers.some(field => details[field] != null && (!Number.isFinite(details[field]) || details[field] < 0))) return "Host numeric fields must be non-negative.";
  if (details.personnel_count != null && details.personnel_count < 1) return "Number of hosts must be at least 1 when provided.";
  if (details.min_coverage_hours != null && details.max_coverage_hours != null && details.min_coverage_hours > details.max_coverage_hours) return "Minimum hosting hours cannot exceed maximum hosting hours.";
  const names = new Set(); const codes = new Set(); let styles; let languages;
  for (const group of groups) {
    const name = normalize(group.group_name); const code = normalize(group.group_code);
    if (!name || names.has(name)) return "Option group names must be unique."; names.add(name);
    if (code && codes.has(code)) return "Option group codes must be unique."; if (code) codes.add(code);
    const active = group.options.filter(option => option.status === "active" && normalize(option.option_name));
    if (group.is_required && group.status === "active" && !active.length) return "Required option groups need at least one active option.";
    if (group.min_selections != null && group.max_selections != null && group.min_selections > group.max_selections) return "Minimum selections cannot exceed maximum selections.";
    if (group.max_selections != null && group.max_selections > active.length) return "Maximum selections cannot exceed active option count.";
    if (group.selection_mode === "single" && group.max_selections != null && group.max_selections > 1) return "Single-selection groups cannot allow more than one option.";
    if (active.filter(option => option.is_default).length > 1 && group.selection_mode === "single") return "Single-selection groups may have only one active default option.";
    const optionNames = new Set();
    for (const option of group.options) { const optionName = normalize(option.option_name); if (!optionName) continue; if (optionNames.has(optionName)) return "Option names must be unique within each group."; optionNames.add(optionName); if (option.default_quantity != null && option.default_quantity < 0) return "Option quantities cannot be negative."; if (option.is_optional_addon && (option.addon_price == null || option.addon_price < 0)) return "Optional add-ons require a non-negative price."; if (option.is_optional_addon && option.is_included && option.addon_price > 0) return "Paid optional add-ons cannot also be included."; }
    if (group.status === "active" && name === "hosting styles") styles = group;
    if (group.status === "active" && name === "languages") languages = group;
  }
  if (normalize(status) === "active") {
    if (!styles || !styles.is_required || styles.selection_mode !== "single" || styles.min_selections !== 1 || styles.max_selections !== 1 || !styles.options.some(option => option.status === "active" && normalize(option.option_name))) return "Add at least one active Hosting Style and keep it as a required single selection.";
    if (!languages || !languages.is_required || languages.selection_mode !== "single" || languages.min_selections !== 1 || languages.max_selections !== 1 || !languages.options.some(option => option.status === "active" && normalize(option.option_name))) return "Add at least one active Language and keep it as a required single selection.";
  }
  return "";
}

const CLOWN_DETAIL_OPTIONS = Object.freeze({
  base_duration_hours: [{ value: "0.5", label: "30 minutes" }, { value: "0.75", label: "45 minutes" }, { value: "1", label: "1 hour" }, { value: "1.5", label: "1.5 hours" }, { value: "2", label: "2 hours" }],
  performers_included: [1, 2, 3, 4, 5].map(value => ({ value: String(value), label: `${value} performer${value === 1 ? "" : "s"}` })),
  main_performer_type: ["Clown", "Magician", "Clown and Magician", "Custom Performer Type"].map(value => ({ value, label: value })),
  recommended_audience: ["Toddlers: 2–4 years old", "Kids: 5–8 years old", "Pre-teens: 9–12 years old", "Mixed Children’s Ages", "Family / All Ages", "Custom Audience"].map(value => ({ value, label: value })),
  minimum_performance_space: ["Small area: approximately 3 × 3 meters", "Medium area: approximately 4 × 4 meters", "Large area: approximately 5 × 5 meters", "Depends on performance", "Custom Space Requirement"].map(value => ({ value, label: value })),
  sound_microphone_requirement: ["No sound system required", "Venue provides microphone", "Venue provides sound system", "Performer provides microphone", "Depends on venue", "Custom Sound Requirement"].map(value => ({ value, label: value })),
  venue_suitability: ["Indoor", "Outdoor", "Indoor or Outdoor", "Depends on Venue", "Custom Requirement"].map(value => ({ value, label: value })),
  transportation_policy: ["Transportation included", "Additional fee outside service area", "Customer provides transportation", "Depends on event location", "Not applicable", "Custom Transportation Policy"].map(value => ({ value, label: value })),
});

function isClownMagicianService(serviceOrCategory = "") {
  return normalizeAdminServiceCategory(typeof serviceOrCategory === "object" ? firstValue(serviceOrCategory, ["category"], "") : serviceOrCategory) === "Clown / Magician";
}

function clownServiceSchema(service = {}) {
  const raw = firstValue(service, ["customer_options_schema"], "");
  if (raw && typeof raw === "object") return raw;
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

function clownChoiceState(value, options = []) {
  const raw = String(value ?? "").trim();
  if (!raw) return { choice: "", customValue: "" };
  const match = options.find(option => normalize(option.value) === normalize(raw) || normalize(option.label) === normalize(raw));
  return match ? { choice: match.value, customValue: "" } : { choice: "custom", customValue: raw };
}

function renderClownChoiceField(name, label, value, { type = "text", unit = "", placeholder = "Enter a custom value." } = {}) {
  const options = CLOWN_DETAIL_OPTIONS[name] || [];
  const customOption = options.find(option => normalize(option.value).startsWith("custom"));
  const presetOptions = options.filter(option => option !== customOption);
  const state = clownChoiceState(value, presetOptions);
  return `<label class="host-choice-field clown-choice-field"><span class="field-label-text">${esc(label)}</span><select name="clown_${esc(name)}_choice" data-clown-choice="${esc(name)}"><option value="">Select an option</option>${presetOptions.map(option => `<option value="${esc(option.value)}"${state.choice === option.value ? " selected" : ""}>${esc(option.label)}</option>`).join("")}<option value="custom"${state.choice === "custom" ? " selected" : ""}>${esc(customOption?.label || "Custom")}</option></select><span class="host-custom-number" data-clown-custom="${esc(name)}"${state.choice === "custom" ? "" : " hidden"}><span class="input-with-unit"><input type="${type}" name="clown_${esc(name)}_custom" value="${esc(state.customValue)}" placeholder="${esc(placeholder)}"${type === "number" ? " min=\"0\" step=\"0.25\"" : ""}${state.choice === "custom" ? " required aria-required=\"true\"" : ""}>${unit ? `<span>${esc(unit)}</span>` : ""}</span></span></label>`;
}

function renderClownEventAvailability() {
  return `<section class="service-form-subsection clown-event-availability">${renderServiceSectionHeading("event", "Event Availability", "This event restriction is fixed for every Clown / Magician service.", "", "h5")}<div class="host-switch-card clown-event-info-card"><span class="material-symbols-rounded" aria-hidden="true">cake</span><span class="host-switch-copy"><strong>Kids’ Birthday Events Only</strong><small>This service is intended for children’s birthday parties and kid-focused birthday celebrations.</small></span></div></section>`;
}

function renderStructuredOptionForGroup(groupName, option = {}) {
  const key = normalize(groupName);
  if (key === "optional add-ons") return renderHostAddonOption(option);
  return renderHostSimpleOption(option, groupName);
}

function renderClownDetailsForm(service = {}) {
  const schema = clownServiceSchema(service);
  const details = schema.performance_details || schema.details || {};
  const duration = details.base_duration_hours ?? firstValue(service, ["min_coverage_hours"], "");
  const performers = details.performers_included ?? firstValue(service, ["personnel_count"], "");
  return `<fieldset class="management-form-section service-category-panel clown-fields service-category-fieldset" data-service-category-section data-service-category="Clown / Magician" data-clown-schema="${esc(JSON.stringify(schema))}" hidden disabled>${renderServiceSectionHeading("theater_comedy", "Clown / Magician Details", "Configure the performance setup and optional customer preparation notes.")}<section class="service-form-subsection">${renderServiceSectionHeading("theater_comedy", "Performance Details", "Set the included performance, audience, venue, equipment, and travel details.", "", "h5")}<div class="management-form-grid host-detail-grid clown-detail-grid">${renderClownChoiceField("base_duration_hours", "Performance Duration", duration, { type: "number", unit: "hours", placeholder: "Example: 1.5" })}${renderClownChoiceField("performers_included", "Performers Included", performers, { type: "number", unit: "people", placeholder: "Example: 2" })}${renderClownChoiceField("main_performer_type", "Main Performer Type", details.main_performer_type || "", { placeholder: "Describe the performer type." })}${renderClownChoiceField("recommended_audience", "Recommended Audience", details.recommended_audience || "", { placeholder: "Describe the recommended audience." })}${renderClownChoiceField("minimum_performance_space", "Minimum Performance Space", details.minimum_performance_space ?? firstValue(service, ["location_limit"], ""), { placeholder: "Describe the minimum performance area." })}${renderClownChoiceField("sound_microphone_requirement", "Sound / Microphone Requirement", details.sound_microphone_requirement ?? firstValue(service, ["equipment_notes"], ""), { placeholder: "Describe the sound or microphone requirement." })}${renderClownChoiceField("venue_suitability", "Venue Suitability", details.venue_suitability ?? firstValue(service, ["venue_requirements"], ""), { placeholder: "Describe the venue requirement." })}${renderClownChoiceField("transportation_policy", "Transportation Policy", details.transportation_policy ?? firstValue(service, ["transportation_policy"], ""), { placeholder: "Describe the transportation policy." })}<label><span class="field-label-text">Out-of-Area Charge</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" name="clown_out_of_area_charge" min="0" step="0.01" value="${esc(details.out_of_area_charge ?? "")}"></span></label><label><span class="field-label-text">Overtime Rate</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" name="clown_overtime_rate" min="0" step="0.01" value="${esc(details.overtime_rate ?? firstValue(service, ["overtime_rate"], ""))}"><span>per hour</span></span></label></div></section><section class="service-form-subsection clown-reference-settings">${renderServiceSectionHeading("upload_file", "Customer Notes and Reference", "The customer preparation information for this category is always optional.", "", "h5")}<div class="host-switch-card clown-reference-info-card"><span class="material-symbols-rounded" aria-hidden="true">upload_file</span><span class="host-switch-copy"><strong>Optional customer preparation details</strong><small>Customers may optionally send performance instructions, an inspiration image, both, or neither.</small></span></div></section></fieldset>`;
}

function clownFormValue(formData, name) {
  const choice = String(formData.get(`clown_${name}_choice`) || "");
  return (choice === "custom" ? String(formData.get(`clown_${name}_custom`) || "") : choice).trim();
}

function collectClownServiceConfiguration(form, formData) {
  let existingSchema = {};
  try { existingSchema = JSON.parse($(".clown-fields", form)?.dataset.clownSchema || "{}"); } catch { existingSchema = {}; }
  const baseDurationText = clownFormValue(formData, "base_duration_hours");
  const performersText = clownFormValue(formData, "performers_included");
  const performanceDetails = { base_duration_hours: baseDurationText === "" ? null : Number(baseDurationText), performers_included: performersText === "" ? null : Number(performersText), main_performer_type: clownFormValue(formData, "main_performer_type"), recommended_audience: clownFormValue(formData, "recommended_audience"), minimum_performance_space: clownFormValue(formData, "minimum_performance_space"), sound_microphone_requirement: clownFormValue(formData, "sound_microphone_requirement"), venue_suitability: clownFormValue(formData, "venue_suitability"), transportation_policy: clownFormValue(formData, "transportation_policy"), out_of_area_charge: formData.get("clown_out_of_area_charge") === "" ? null : Number(formData.get("clown_out_of_area_charge")), overtime_rate: formData.get("clown_overtime_rate") === "" ? null : Number(formData.get("clown_overtime_rate")) };
  const structuredDetails = { min_coverage_hours: performanceDetails.base_duration_hours, max_coverage_hours: performanceDetails.base_duration_hours, personnel_count: performanceDetails.performers_included, max_audience: null, program_assistance_included: 0, sound_system_required: 0, overtime_rate: performanceDetails.overtime_rate, location_limit: performanceDetails.minimum_performance_space, transportation_policy: performanceDetails.transportation_policy, venue_requirements: performanceDetails.venue_suitability, equipment_notes: performanceDetails.sound_microphone_requirement, requires_reference_image: 0, reference_image_label: "Optional Theme or Costume Image", reference_image_help_text: "Upload an image only when you have a costume, character, color theme, or show inspiration. You may also continue without an image." };
  return { schema: { ...existingSchema, version: 1, category: "Clown / Magician", supported_event_types: ["Birthday"], performance_choices: [], optional_addons: [], performance_details: performanceDetails }, structuredDetails, groups: [] };
}

function validateClownServiceForm(configuration) {
  const details = configuration.schema.performance_details;
  const numericValues = [details.base_duration_hours, details.performers_included, details.out_of_area_charge, details.overtime_rate].filter(value => value != null);
  if (numericValues.some(value => !Number.isFinite(value) || value < 0)) return "Performance duration, performer count, and charges must be non-negative.";
  if (details.base_duration_hours != null && details.base_duration_hours <= 0) return "Performance Duration must be greater than 0.";
  if (details.performers_included != null && (!Number.isInteger(details.performers_included) || details.performers_included < 1)) return "Performers Included must be at least 1.";
  return "";
}

const OPERATOR_CATEGORY_CONFIG = Object.freeze({
  "Sound Operator": {
    key: "sound_operator",
    prefix: "sound_operator",
    className: "sound-operator-fields",
    icon: "graphic_eq",
    scopeOptions: ["Sound Operator Only", "Sound System Setup and Operation", "Full Sound Equipment and Operator", "Custom Scope"],
    capabilities: [
      ["sound_system_included", "Sound System Included", "Speakers, cables, and the core sound system are included with the service."],
      ["mixer_included", "Mixer / Audio Console Included", "An audio mixer or console is supplied for managing the event sound."],
      ["microphones_included", "Microphones Included", "Wired or wireless microphones are supplied as part of the service."],
      ["speaker_setup_included", "Speaker Setup Included", "The operator will position and configure the speaker coverage for the venue."]
    ],
    eventDescription: "Sound operator services may be used for any event that requires managed audio and program sound support.",
    referenceTitle: "Customer Notes and Venue Reference",
    referenceDescription: "Customers may optionally send sound instructions, a venue or setup image, both, or neither."
  },
  "Light Operator": {
    key: "light_operator",
    prefix: "light_operator",
    className: "light-operator-fields",
    icon: "light_mode",
    scopeOptions: ["Light Operator Only", "Lighting Setup and Operation", "Lighting Programming and Operation", "Full Lighting Equipment and Operator", "Custom Scope"],
    capabilities: [
      ["lighting_equipment_included", "Lighting Equipment Included", "Lighting fixtures, stands, cables, and related equipment are included."],
      ["lighting_console_included", "Lighting Console Included", "A lighting console or controller is supplied for operating the setup."],
      ["setup_programming_included", "Setup and Programming Included", "The operator will prepare lighting scenes, cues, and program changes."],
      ["stage_lighting_included", "Stage Lighting Included", "Dedicated lighting for the stage or main program area is included."]
    ],
    eventDescription: "Light operator services may be used for any event that requires managed venue, stage, or program lighting.",
    referenceTitle: "Customer Notes and Venue Reference",
    referenceDescription: "Customers may optionally send lighting instructions, a venue or setup image, both, or neither."
  }
});

function operatorCategoryConfig(category = "") {
  return OPERATOR_CATEGORY_CONFIG[normalizeAdminServiceCategory(category)] || null;
}

function operatorServiceSchema(service = {}) {
  const raw = firstValue(service, ["customer_options_schema"], "");
  if (raw && typeof raw === "object") return raw;
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

const OPERATOR_SHARED_CHOICES = Object.freeze({
  transportation_policy: ["Transportation Included", "Transportation Included Within Service Area", "Additional Transportation Fee May Apply", "Customer Provides Transportation", "Pickup and Drop-off Required", "Depends on Event Location", "Custom Transportation Policy"],
  power_requirement: ["Standard 220V Outlet", "Dedicated Electrical Outlet Required", "Multiple 220V Outlets Required", "Separate Electrical Circuit Recommended", "Generator or Backup Power Recommended", "Venue Power Assessment Required", "Customer / Venue Must Provide Power", "Custom Power Requirement"],
  minimum_setup_space: ["Small Control Area", "2 × 2 Meter Setup Area", "3 × 3 Meter Setup Area", "Dedicated Control Booth or Table", "Stage-Side Setup Area", "Venue Assessment Required", "Depends on Equipment Setup", "Custom Setup Space"],
  venue_requirements: ["Reliable Electrical Supply", "Early Venue Access", "Dedicated Setup Area", "Weather Protection for Outdoor Events", "Venue Permission Required", "Stage or Control Table Required", "Clear Cable Path Required", "Equipment Loading Access Required", "Venue Technical Contact Required", "No Special Venue Requirement", "Custom Venue Requirement"],
  technical_limitations: ["Venue Noise Restrictions", "Limited Electrical Capacity", "Outdoor Weather Limitations", "Limited Setup Access", "Limited Setup Time", "Equipment Coverage Limit", "Venue Size Limitation", "No Known Technical Limitation", "Custom Technical Limitation"],
  rigging_requirement: ["No Rigging Required", "Floor Stands Only", "Existing Venue Truss Required", "Ceiling Mounting Points Required", "Stage Truss Required", "Venue Approval Required", "Professional Rigger Required", "Depends on Lighting Setup", "Custom Rigging Requirement"],
  speaker_setup: ["Basic Front Speaker Setup", "Front Speakers with Subwoofer", "Front Speakers with Stage Monitors", "Full Venue Coverage Setup", "Stage and Audience Coverage", "Outdoor Speaker Setup", "Depends on Venue", "Custom Speaker Setup"],
  console_details: ["Basic DMX Controller", "Digital Lighting Console", "Software-Based Lighting Controller", "Venue Console Will Be Used", "Depends on Equipment", "Custom Lighting Console"],
  stage_lighting_setup: ["Basic Stage Wash", "Front Stage Lighting", "Stage Wash with Backlights", "Stage and Audience Lighting", "Program Cue Lighting", "Full Stage Lighting Setup", "Depends on Venue", "Custom Stage Lighting Setup"]
});

const OPERATOR_LEGACY_ALIASES = Object.freeze({
  transportation_policy: { "included within the city": "Transportation Included Within Service Area", "included within service area": "Transportation Included Within Service Area", "additional fee": "Additional Transportation Fee May Apply", "depends on location": "Depends on Event Location" },
  power_requirement: { "venue must provide power": "Customer / Venue Must Provide Power", "standard outlet": "Standard 220V Outlet", "dedicated outlet": "Dedicated Electrical Outlet Required" },
  minimum_setup_space: { "depends on venue": "Depends on Equipment Setup", "venue assessment": "Venue Assessment Required" },
  speaker_setup: { "depends on venue": "Depends on Venue" },
  console_details: { "depends on equipment": "Depends on Equipment" },
  stage_lighting_setup: { "depends on venue": "Depends on Venue" },
  rigging_requirement: { "depends on setup": "Depends on Lighting Setup" }
});

function operatorCustomChoice(options = []) {
  return options.find(option => normalize(option).startsWith("custom")) || "";
}

function operatorChoiceState(value, customValue, options, fieldName) {
  const raw = String(value ?? "").trim();
  const customOption = operatorCustomChoice(options);
  if (!raw) return { choice: "", customValue: String(customValue || "") };
  if (normalize(raw) === "custom" || normalize(raw) === normalize(customOption)) return { choice: "custom", customValue: String(customValue || "") };
  const exact = options.find(option => normalize(option) === normalize(raw));
  if (exact && exact !== customOption) return { choice: exact, customValue: String(customValue || "") };
  const alias = OPERATOR_LEGACY_ALIASES[fieldName]?.[normalize(raw)];
  if (alias) return { choice: alias, customValue: String(customValue || "") };
  return { choice: "custom", customValue: String(customValue || raw) };
}

function operatorMultiChoiceState(value, customValue, options, noValue) {
  const rawValues = Array.isArray(value) ? value : String(value || "").split(/\r?\n|,|;/).map(entry => entry.trim()).filter(Boolean);
  const customOption = operatorCustomChoice(options);
  const selected = [];
  const unknown = [];
  rawValues.forEach(raw => {
    const exact = options.find(option => normalize(option) === normalize(raw));
    if (exact && exact !== customOption) selected.push(exact);
    else if (normalize(raw) === "custom" || exact === customOption) selected.push("custom");
    else unknown.push(raw);
  });
  if (unknown.length) selected.push("custom");
  const unique = [...new Set(selected)];
  return { selected: unique.includes(noValue) ? [noValue] : unique, customValue: String(customValue || unknown.join("; ")) };
}

function operatorRequiredLabel(label, required = false) {
  return `<span class="field-label-text" data-operator-label>${esc(label)}${required ? '<span class="required-mark" aria-hidden="true">*</span>' : ""}</span>`;
}

function renderOperatorChoiceField({ prefix, name, label, value = "", customValue = "", options = [], required = false, customLabel = "Custom value", customMultiline = false, customRequired = false } = {}) {
  const state = operatorChoiceState(value, customValue, options, name);
  const customVisible = state.choice === "custom";
  const predefined = options.filter(option => option !== operatorCustomChoice(options));
  const customControl = customMultiline ? `<textarea name="${prefix}_custom_${name}" rows="3" placeholder="Enter a custom value.">${esc(state.customValue)}</textarea>` : `<input name="${prefix}_custom_${name}" value="${esc(state.customValue)}" placeholder="Enter a custom value.">`;
  return `<div class="operator-field-group" data-operator-choice-field="${name}" data-operator-required="${required ? "true" : "false"}" data-custom-required="${customRequired ? "true" : "false"}"><label>${operatorRequiredLabel(label, required)}<select name="${prefix}_${name}" data-operator-choice="${name}"${required ? ' required aria-required="true"' : ""}><option value="">Select an option</option>${predefined.map(option => `<option value="${esc(option)}"${state.choice === option ? " selected" : ""}>${esc(option)}</option>`).join("")}<option value="custom"${customVisible ? " selected" : ""}>Custom</option></select></label><div class="operator-custom-field" data-operator-custom-field="${name}"${customVisible ? "" : " hidden"}><label>${operatorRequiredLabel(customLabel, customVisible && customRequired)}${customControl}</label></div></div>`;
}

function renderOperatorMultiField({ prefix, name, label, value = [], customValue = "", options = [], noValue, customLabel, customRequired = false } = {}) {
  const state = operatorMultiChoiceState(value, customValue, options, noValue);
  const customVisible = state.selected.includes("custom");
  return `<div class="operator-multi-field wide" data-operator-multi-field="${name}" data-operator-exclusive-value="${esc(noValue)}" data-custom-required="${customRequired ? "true" : "false"}"><span class="field-label-text">${esc(label)}</span><div class="operator-multi-grid">${options.map(option => { const isCustom = option === operatorCustomChoice(options); const storedValue = isCustom ? "custom" : option; return `<label class="host-switch-card operator-multi-card"><input type="checkbox" name="${prefix}_${name}" value="${esc(storedValue)}" data-operator-multi="${name}"${state.selected.includes(storedValue) ? " checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="host-switch-copy"><strong>${esc(option)}</strong></span></label>`; }).join("")}</div><div class="operator-custom-field" data-operator-custom-field="${name}"${customVisible ? "" : " hidden"}><label>${operatorRequiredLabel(customLabel, customVisible && customRequired)}<textarea name="${prefix}_custom_${name}" rows="3" placeholder="Describe the custom requirement."${customVisible && customRequired ? ' required aria-required="true"' : ""}>${esc(state.customValue)}</textarea></label></div></div>`;
}

function renderOperatorCapability(prefix, capability, values = {}) {
  const [name, title, description] = capability;
  return `<label class="host-switch-card operator-capability-card"><input type="checkbox" name="${prefix}_${name}" data-operator-capability="${name}"${values[name] ? " checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="host-switch-copy"><strong>${esc(title)}</strong><small>${esc(description)}</small></span></label>`;
}

function renderOperatorDetailsForm(service = {}, category = "") {
  const config = operatorCategoryConfig(category);
  if (!config) return "";
  const schema = operatorServiceSchema(service);
  const values = schema[config.key] && typeof schema[config.key] === "object" ? schema[config.key] : {};
  const duration = values.duration ?? firstValue(service, ["min_coverage_hours"], "");
  const operators = values.operators_included ?? firstValue(service, ["personnel_count"], 1);
  const overtimeRate = values.overtime_rate ?? firstValue(service, ["overtime_rate"], "");
  const transportation = values.transportation_policy ?? firstValue(service, ["transportation_policy"], "");
  const capabilities = values.capabilities && typeof values.capabilities === "object" ? values.capabilities : {};
  const field = name => `${config.prefix}_${name}`;
  const dependent = (capability, content) => `<div class="management-form-grid operator-dependent-fields" data-operator-dependent="${capability}"${capabilities[capability] ? "" : " hidden"}>${content}</div>`;
  const requiredTextarea = (name, label, value, placeholder) => `<label class="wide">${operatorRequiredLabel(label, capabilities[name === "equipment_details" && config.key === "sound_operator" ? "sound_system_included" : "lighting_equipment_included"])}<textarea name="${field(name)}" rows="3" placeholder="${esc(placeholder)}" data-operator-conditional-control>${esc(value || "")}</textarea></label>`;
  const technicalOptions = config.key === "sound_operator"
    ? [...OPERATOR_SHARED_CHOICES.technical_limitations.slice(0, -2), "Microphone Range Limitation", "Speaker Coverage Limitation", "Sound Volume Restriction", ...OPERATOR_SHARED_CHOICES.technical_limitations.slice(-2)]
    : [...OPERATOR_SHARED_CHOICES.technical_limitations.slice(0, -2), "Ceiling Height Limitation", "Rigging Restriction", "Lighting Mounting Restriction", "Venue Lighting Restriction", ...OPERATOR_SHARED_CHOICES.technical_limitations.slice(-2)];
  const soundFields = config.key === "sound_operator" ? `${dependent("sound_system_included", requiredTextarea("equipment_details", "Included Sound Equipment", values.equipment_details, "List speakers, subwoofers, stands, cables, and other included sound equipment."))}${dependent("microphones_included", `<div class="wide operator-microphone-group" data-operator-microphone-group>${operatorRequiredLabel("Microphone Quantities", capabilities.microphones_included)}<div class="management-form-grid"><label><span class="field-label-text">Number of Wired Microphones</span><input type="number" name="${field("wired_microphones")}" data-operator-microphone-count min="0" step="1" value="${esc(values.wired_microphones ?? 0)}"></label><label><span class="field-label-text">Number of Wireless Microphones</span><input type="number" name="${field("wireless_microphones")}" data-operator-microphone-count min="0" step="1" value="${esc(values.wireless_microphones ?? 0)}"></label></div></div>`)}${dependent("speaker_setup_included", renderOperatorChoiceField({ prefix: config.prefix, name: "speaker_setup", label: "Speaker Setup Type", value: values.speaker_setup, customValue: values.custom_speaker_setup, options: OPERATOR_SHARED_CHOICES.speaker_setup, required: true, customLabel: "Custom Speaker Setup Description", customMultiline: true, customRequired: true }))}` : "";
  const lightFields = config.key === "light_operator" ? `${dependent("lighting_equipment_included", requiredTextarea("equipment_details", "Included Lighting Equipment", values.equipment_details, "List PAR lights, moving heads, spotlights, LED bars, stage wash, stands, and cables."))}${dependent("lighting_console_included", renderOperatorChoiceField({ prefix: config.prefix, name: "console_details", label: "Lighting Console Type", value: values.console_details, customValue: values.custom_console_details, options: OPERATOR_SHARED_CHOICES.console_details, required: true, customLabel: "Custom Lighting Console / Controller Details", customMultiline: true, customRequired: true }))}${dependent("stage_lighting_included", renderOperatorChoiceField({ prefix: config.prefix, name: "stage_lighting_setup", label: "Stage Lighting Setup", value: values.stage_lighting_setup, customValue: values.custom_stage_lighting_setup, options: OPERATOR_SHARED_CHOICES.stage_lighting_setup, required: true, customLabel: "Custom Stage Lighting Setup Description", customMultiline: true, customRequired: true }))}` : "";
  const riggingField = config.key === "light_operator" ? renderOperatorChoiceField({ prefix: config.prefix, name: "rigging_requirement", label: "Rigging or Mounting Requirement", value: values.rigging_requirement, customValue: values.custom_rigging_requirement, options: OPERATOR_SHARED_CHOICES.rigging_requirement, customLabel: "Custom Rigging or Mounting Requirement", customMultiline: true, customRequired: true }) : "";
  return `<fieldset class="management-form-section service-category-panel operator-fields ${config.className} service-category-fieldset" data-service-category-section data-service-category="${esc(category)}" data-operator-category="${esc(config.key)}" hidden disabled>${renderServiceSectionHeading(config.icon, `${category} Details`, "Configure the operator service, included capabilities, venue requirements, and optional customer preparation notes.")}<section class="service-form-subsection">${renderServiceSectionHeading("badge", "Operator Details", "Set the included duration, operator count, service scope, travel policy, and rates.", "", "h5")}<div class="management-form-grid host-detail-grid operator-detail-grid"><label>${operatorRequiredLabel("Service Duration", true)}<span class="input-with-unit"><input type="number" name="${field("duration")}" min="0.25" step="0.25" value="${esc(duration)}" placeholder="Example: 4" required aria-required="true"><span>hours</span></span></label><label>${operatorRequiredLabel(`${category === "Sound Operator" ? "Sound" : "Light"} Operators Included`, true)}<span class="input-with-unit"><input type="number" name="${field("operators_included")}" min="1" step="1" value="${esc(operators)}" placeholder="Example: 1" required aria-required="true"><span>people</span></span></label>${renderOperatorChoiceField({ prefix: config.prefix, name: "service_scope", label: "Service Scope", value: values.service_scope, customValue: values.custom_scope, options: config.scopeOptions, required: true, customLabel: "Custom Service Scope", customRequired: true })}${renderOperatorChoiceField({ prefix: config.prefix, name: "transportation_policy", label: "Transportation Policy", value: transportation, customValue: values.custom_transportation_policy, options: OPERATOR_SHARED_CHOICES.transportation_policy, customLabel: "Custom Transportation Policy", customMultiline: true, customRequired: true })}<label><span class="field-label-text">Out-of-Area Charge</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" name="${field("out_of_area_charge")}" min="0" step="0.01" value="${esc(values.out_of_area_charge ?? "")}"></span></label><label><span class="field-label-text">Overtime Rate</span><span class="input-with-unit currency-input"><span>PHP</span><input type="number" name="${field("overtime_rate")}" min="0" step="0.01" value="${esc(overtimeRate)}"><span>per hour</span></span></label></div></section><section class="service-form-subsection">${renderServiceSectionHeading(config.icon, "Equipment and Venue Requirements", `Configure the ${category === "Sound Operator" ? "sound" : "lighting"} capabilities included and document the venue's technical requirements.`, "", "h5")}<div class="host-switch-grid operator-capability-grid">${config.capabilities.map(capability => renderOperatorCapability(config.prefix, capability, capabilities)).join("")}</div>${soundFields}${lightFields}<div class="management-form-grid operator-venue-grid">${renderOperatorChoiceField({ prefix: config.prefix, name: "power_requirement", label: "Power Requirement", value: values.power_requirement, customValue: values.custom_power_requirement, options: OPERATOR_SHARED_CHOICES.power_requirement, required: true, customLabel: "Custom Power Requirement", customMultiline: true, customRequired: true })}${renderOperatorChoiceField({ prefix: config.prefix, name: "minimum_setup_space", label: "Minimum Setup Space", value: values.minimum_setup_space, customValue: values.custom_minimum_setup_space, options: OPERATOR_SHARED_CHOICES.minimum_setup_space, required: true, customLabel: "Custom Minimum Setup Space", customMultiline: true, customRequired: true })}${riggingField}${renderOperatorMultiField({ prefix: config.prefix, name: "venue_requirements", label: "Customer / Venue Requirements", value: values.venue_requirements, customValue: values.custom_venue_requirement, options: OPERATOR_SHARED_CHOICES.venue_requirements, noValue: "No Special Venue Requirement", customLabel: "Custom Customer / Venue Requirement", customRequired: true })}${renderOperatorMultiField({ prefix: config.prefix, name: "technical_limitations", label: "Technical Limitations", value: values.technical_limitations, customValue: values.custom_technical_limitation, options: technicalOptions, noValue: "No Known Technical Limitation", customLabel: "Custom Technical Limitation", customRequired: true })}</div></section><section class="service-form-subsection operator-event-availability">${renderServiceSectionHeading("event_available", "Event Availability", "This operator service uses the Event Type already selected for the booking.", "", "h5")}<div class="host-switch-card operator-info-card"><span class="material-symbols-rounded" aria-hidden="true">event_available</span><span class="host-switch-copy"><strong>Available for All Event Types</strong><small>${esc(config.eventDescription)}</small></span></div></section><section class="service-form-subsection operator-reference-settings">${renderServiceSectionHeading("upload_file", config.referenceTitle, "The customer notes and venue reference for this category are always optional.", "", "h5")}<div class="host-switch-card operator-info-card"><span class="material-symbols-rounded" aria-hidden="true">upload_file</span><span class="host-switch-copy"><strong>Optional customer preparation details</strong><small>${esc(config.referenceDescription)}</small></span></div></section></fieldset>`;
}

function collectOperatorServiceConfiguration(form, formData, category) {
  const config = operatorCategoryConfig(category);
  if (!config) return null;
  const value = name => String(formData.get(`${config.prefix}_${name}`) || "").trim();
  const custom = name => String(formData.get(`${config.prefix}_custom_${name}`) || "").trim();
  const number = name => value(name) === "" ? null : Number(value(name));
  const multi = name => [...new Set(formData.getAll(`${config.prefix}_${name}`).map(entry => String(entry).trim()).filter(Boolean))];
  const resolved = name => value(name) === "custom" ? custom(name) : value(name);
  const capabilities = Object.fromEntries(config.capabilities.map(([name]) => [name, Boolean(form.elements[`${config.prefix}_${name}`]?.checked)]));
  const details = {
    duration: number("duration"), operators_included: number("operators_included"), service_scope: value("service_scope"), custom_scope: custom("service_scope"), capabilities,
    equipment_details: value("equipment_details"), wired_microphones: number("wired_microphones") ?? 0, wireless_microphones: number("wireless_microphones") ?? 0,
    speaker_setup: value("speaker_setup"), custom_speaker_setup: custom("speaker_setup"), console_details: value("console_details"), custom_console_details: custom("console_details"), stage_lighting_setup: value("stage_lighting_setup"), custom_stage_lighting_setup: custom("stage_lighting_setup"),
    power_requirement: value("power_requirement"), custom_power_requirement: custom("power_requirement"), minimum_setup_space: value("minimum_setup_space"), custom_minimum_setup_space: custom("minimum_setup_space"), rigging_requirement: value("rigging_requirement"), custom_rigging_requirement: custom("rigging_requirement"),
    venue_requirements: multi("venue_requirements"), custom_venue_requirement: custom("venue_requirements"), technical_limitations: multi("technical_limitations"), custom_technical_limitation: custom("technical_limitations"), transportation_policy: value("transportation_policy"), custom_transportation_policy: custom("transportation_policy"), out_of_area_charge: number("out_of_area_charge"), overtime_rate: number("overtime_rate")
  };
  const resolvedMulti = (name, customName) => [...details[name].filter(entry => entry !== "custom"), details[name].includes("custom") ? details[customName] : ""].filter(Boolean).join("; ");
  const structuredDetails = { min_coverage_hours: details.duration, max_coverage_hours: details.duration, personnel_count: details.operators_included, max_audience: null, program_assistance_included: 0, sound_system_required: 0, overtime_rate: details.overtime_rate, location_limit: resolved("minimum_setup_space"), transportation_policy: resolved("transportation_policy"), venue_requirements: resolvedMulti("venue_requirements", "custom_venue_requirement"), equipment_notes: details.equipment_details, requires_reference_image: 0, reference_image_label: category === "Sound Operator" ? "Optional Venue or Setup Image" : "Optional Venue or Lighting Reference", reference_image_help_text: category === "Sound Operator" ? "Optionally upload an image of the venue, stage, or sound setup area." : "Optionally upload an image of the venue, stage, or preferred lighting setup." };
  return { schema: { version: 1, category, [config.key]: details }, structuredDetails, groups: [] };
}

function validateOperatorServiceForm(configuration, category, form) {
  const config = operatorCategoryConfig(category);
  const details = configuration?.schema?.[config?.key];
  const invalid = (message, name, custom = false) => ({ message, field: name ? form?.elements[`${config.prefix}_${custom ? "custom_" : ""}${name}`] : null });
  if (!config || !details) return invalid("Operator configuration is unavailable.");
  const numeric = [details.duration, details.operators_included, details.wired_microphones, details.wireless_microphones, details.out_of_area_charge, details.overtime_rate].filter(value => value != null);
  if (numeric.some(value => !Number.isFinite(value) || value < 0)) return invalid("Operator duration, quantities, and charges must be non-negative.", "duration");
  if (details.duration == null || details.duration <= 0) return invalid("Enter a valid Service Duration.", "duration");
  if (!Number.isInteger(details.operators_included) || details.operators_included < 1) return invalid(`${category === "Sound Operator" ? "Sound" : "Light"} Operators Included must be at least 1.`, "operators_included");
  if (!details.service_scope) return invalid("Select a service scope.", "service_scope");
  if (details.service_scope === "custom" && !details.custom_scope) return invalid("Enter the custom service scope.", "service_scope", true);
  if (details.transportation_policy === "custom" && !details.custom_transportation_policy) return invalid("Enter the custom transportation policy.", "transportation_policy", true);
  if (!details.power_requirement) return invalid("Select a power requirement.", "power_requirement");
  if (details.power_requirement === "custom" && !details.custom_power_requirement) return invalid("Enter the custom power requirement.", "power_requirement", true);
  if (!details.minimum_setup_space) return invalid("Select the minimum setup space.", "minimum_setup_space");
  if (details.minimum_setup_space === "custom" && !details.custom_minimum_setup_space) return invalid("Enter the custom minimum setup space.", "minimum_setup_space", true);
  if (details.rigging_requirement === "custom" && !details.custom_rigging_requirement) return invalid("Enter the custom rigging or mounting requirement.", "rigging_requirement", true);
  if (details.venue_requirements.includes("custom") && !details.custom_venue_requirement) return invalid("Enter the custom customer or venue requirement.", "venue_requirements", true);
  if (details.technical_limitations.includes("custom") && !details.custom_technical_limitation) return invalid("Enter the custom technical limitation.", "technical_limitations", true);
  if (![details.wired_microphones, details.wireless_microphones].every(value => Number.isInteger(value) && value >= 0)) return invalid("Microphone quantities must be non-negative whole numbers.", "wired_microphones");
  if (details.capabilities.sound_system_included && !details.equipment_details) return invalid("Describe the included sound equipment.", "equipment_details");
  if (details.capabilities.microphones_included && details.wired_microphones + details.wireless_microphones <= 0) return invalid("Enter at least one wired or wireless microphone.", "wired_microphones");
  if (details.capabilities.speaker_setup_included && !details.speaker_setup) return invalid("Select the speaker setup type.", "speaker_setup");
  if (details.capabilities.speaker_setup_included && details.speaker_setup === "custom" && !details.custom_speaker_setup) return invalid("Describe the custom speaker setup.", "speaker_setup", true);
  if (details.capabilities.lighting_equipment_included && !details.equipment_details) return invalid("Describe the included lighting equipment.", "equipment_details");
  if (details.capabilities.lighting_console_included && !details.console_details) return invalid("Select the lighting console type.", "console_details");
  if (details.capabilities.lighting_console_included && details.console_details === "custom" && !details.custom_console_details) return invalid("Describe the custom lighting console.", "console_details", true);
  if (details.capabilities.stage_lighting_included && !details.stage_lighting_setup) return invalid("Select the stage lighting setup.", "stage_lighting_setup");
  if (details.capabilities.stage_lighting_included && details.stage_lighting_setup === "custom" && !details.custom_stage_lighting_setup) return invalid("Describe the custom stage lighting setup.", "stage_lighting_setup", true);
  return null;
}

function setOperatorControlRequired(control, required) {
  if (!control) return;
  control.required = required;
  if (required) control.setAttribute("aria-required", "true");
  else control.removeAttribute("aria-required");
  const label = control.closest("label")?.querySelector("[data-operator-label]");
  if (!label) return;
  label.querySelectorAll(".required-mark").forEach(marker => marker.remove());
  if (required) label.insertAdjacentHTML("beforeend", '<span class="required-mark" aria-hidden="true">*</span>');
}

function syncOperatorFormState(panel) {
  if (!panel || panel.disabled) return;
  $all("[data-operator-dependent]", panel).forEach(section => {
    const capability = panel.querySelector(`[data-operator-capability="${CSS.escape(section.dataset.operatorDependent)}"]`);
    const active = Boolean(capability?.checked);
    section.hidden = !active;
    $all("[data-operator-conditional-control]", section).forEach(control => setOperatorControlRequired(control, active));
  });
  $all("[data-operator-choice-field]", panel).forEach(field => {
    const select = $("[data-operator-choice]", field);
    const dependent = field.closest("[data-operator-dependent]");
    const fieldActive = !dependent || !dependent.hidden;
    setOperatorControlRequired(select, fieldActive && field.dataset.operatorRequired === "true");
    const customField = $(`[data-operator-custom-field="${CSS.escape(field.dataset.operatorChoiceField)}"]`, field);
    const customActive = fieldActive && select?.value === "custom";
    customField?.toggleAttribute("hidden", !customActive);
    setOperatorControlRequired(customField?.querySelector("input, textarea"), customActive && field.dataset.customRequired === "true");
  });
  $all("[data-operator-multi-field]", panel).forEach(field => {
    const customSelected = Boolean($("[data-operator-multi][value=\"custom\"]", field)?.checked);
    const customField = $("[data-operator-custom-field]", field);
    customField?.toggleAttribute("hidden", !customSelected);
    setOperatorControlRequired(customField?.querySelector("input, textarea"), customSelected && field.dataset.customRequired === "true");
  });
  const microphoneGroup = $("[data-operator-microphone-group]", panel);
  if (microphoneGroup) {
    const active = !microphoneGroup.closest("[data-operator-dependent]")?.hidden;
    const label = $("[data-operator-label]", microphoneGroup);
    label?.querySelectorAll(".required-mark").forEach(marker => marker.remove());
    if (active) label?.insertAdjacentHTML("beforeend", '<span class="required-mark" aria-hidden="true">*</span>');
    $all("[data-operator-microphone-count]", microphoneGroup).forEach(input => active ? input.setAttribute("aria-required", "true") : input.removeAttribute("aria-required"));
  }
}

function applyOperatorMultiSelectionRules(input) {
  const field = input?.closest("[data-operator-multi-field]");
  if (!field || !input.checked) return;
  const exclusiveValue = field.dataset.operatorExclusiveValue;
  const inputs = $all("[data-operator-multi]", field);
  if (input.value === exclusiveValue) inputs.forEach(candidate => { if (candidate !== input) candidate.checked = false; });
  else inputs.forEach(candidate => { if (candidate.value === exclusiveValue) candidate.checked = false; });
}

function renderDishCard(dish = {}, index = 0) {
  const image = firstValue(dish, ["image", "existing_image"], "");
  const savedId = firstValue(dish, ["id"], "");
  return `
    <article class="service-dish-card service-record-card" data-dish-card data-new-dish="${savedId ? "0" : "1"}">
      <input type="hidden" class="service-dish-id" value="${esc(savedId)}">
      <input type="hidden" class="service-dish-existing-image" value="${esc(image)}">
      <input type="hidden" class="service-dish-remove-image" value="0">
      <div class="service-dish-image">
        <div class="service-dish-preview">${image ? `<img src="${esc(image)}" alt="">` : `<span class="material-symbols-rounded">restaurant</span>`}</div>
        <label class="row-action">
          <span class="material-symbols-rounded">add_photo_alternate</span>Image
          <input type="file" class="service-dish-image-input" accept="image/*" hidden>
        </label>
        <button type="button" class="row-action danger" data-remove-dish-image${image ? "" : " hidden"}>Remove Image</button>
      </div>
      <div class="service-dish-fields">
        <label>Dish Name<input type="text" class="service-dish-name" required value="${esc(firstValue(dish, ["dish_name", "name"], ""))}"></label>
        <label>Category<select class="service-dish-category" required>${dishCategoryOptions(firstValue(dish, ["dish_category", "category"], ""))}</select><small class="service-dish-category-warning" role="status" hidden></small></label>
        <label>Status<select class="service-dish-status">${["available", "unavailable"].map(value => `<option value="${value}"${firstValue(dish, ["status"], "available") === value ? " selected" : ""}>${value === "available" ? "Active" : "Inactive"}</option>`).join("")}</select></label>
        <label title="Controls the order shown to customers. Lower numbers appear first.">Dish Position<input type="number" class="service-dish-sort" min="0" step="1" value="${esc(firstValue(dish, ["sort_order"], index))}"></label>
        <label class="wide">Description<textarea class="service-dish-description" rows="3" placeholder="Optional notes, ingredients, or serving information.">${esc(firstValue(dish, ["description"], ""))}</textarea></label>
      </div>
      <button type="button" class="row-action danger" data-remove-dish-card><span class="material-symbols-rounded">delete</span>Remove Dish</button>
    </article>
  `;
}

function addServiceDishCard(dish = {}) {
  const list = $("#serviceDishList");
  if (!list) return;
  const activeCategories = collectDishCategoryRules().filter(rule => rule.status === "active" && rule.category_name);
  const categoryName = dish.dish_category || (activeCategories.length === 1 ? activeCategories[0].category_name : "");
  const nextPosition = dish.sort_order ?? nextDishPosition(categoryName, $("#serviceForm"));
  list.querySelector("[data-dish-empty]")?.remove();
  list.insertAdjacentHTML("beforeend", renderDishCard({ ...dish, dish_category: categoryName, sort_order: nextPosition }, list.children.length));
  refreshDishCategoryOptions($("#serviceForm"));
}

function collectServiceServingStyles() {
  const styles = [];
  $all(".service-serving-style").forEach((input) => {
    if (input.checked || input.dataset.id) styles.push({ id: input.dataset.id || undefined, style_name: input.value, status: input.checked ? "active" : "inactive", sort_order: Number($(".service-serving-style-sort", input.closest(".catering-style-chip"))?.value || styles.length) });
  });
  $all(".service-custom-serving-style").forEach((input) => {
    const name = input.value.trim();
    if (name) styles.push({ id: input.dataset.id || undefined, style_name: name, status: $(".service-custom-serving-style-status", input.closest("[data-custom-style]"))?.value || input.dataset.status || "active", sort_order: Number($(".service-custom-serving-style-sort", input.closest("[data-custom-style]"))?.value || input.dataset.sortOrder || styles.length) });
  });
  const seen = new Set();
  return styles.filter(style => {
    const key = normalize(style.style_name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function collectServiceDishRows(formData) {
  let imageIndex = 0;
  return $all("[data-dish-card]", $("#serviceForm") || document).map((card, index) => {
    const imageInput = $(".service-dish-image-input", card);
    const file = imageInput?.files?.[0] || null;
    const dish = {
      id: $(".service-dish-id", card)?.value || undefined,
      dish_name: $(".service-dish-name", card)?.value.trim() || "",
      dish_category: $(".service-dish-category", card)?.value || "",
      description: $(".service-dish-description", card)?.value.trim() || "",
      status: $(".service-dish-status", card)?.value || "available",
      sort_order: Number($(".service-dish-sort", card)?.value || index),
      existing_image: $(".service-dish-existing-image", card)?.value || "",
      remove_image: $(".service-dish-remove-image", card)?.value === "1"
    };
    if (file) {
      dish.new_image_index = imageIndex;
      formData.append("dish_images", file);
      imageIndex += 1;
    }
    return dish;
  });
}

function refreshDishImagePreview(card) {
  const input = $(".service-dish-image-input", card);
  const preview = $(".service-dish-preview", card);
  if (!preview) return;
  const url = serviceDishPreviewUrl(input);
  preview.innerHTML = url ? `<img src="${esc(url)}" alt="">` : `<span class="material-symbols-rounded">restaurant</span>`;
}

function photographyChoice(value, options = []) {
  if (value === null || value === undefined || String(value).trim() === "") return "";
  const normalized = normalize(value);
  return options.some(option => normalize(option.value) === normalized) ? String(value) : "custom";
}

function renderPhotographyChoice({ name, label, value = "", options = [], customType = "text", customPlaceholder = "", unit = "" } = {}) {
  const choice = photographyChoice(value, options);
  const customValue = choice === "custom" ? value : "";
  return `<label><span class="field-label">${esc(label)}</span><select name="${esc(name)}_choice" data-photo-choice="${esc(name)}"><option value="">Select an option</option>${options.map(option => `<option value="${esc(option.value)}"${choice === String(option.value) ? " selected" : ""}>${esc(option.label)}</option>`).join("")}<option value="custom"${choice === "custom" ? " selected" : ""}>Custom</option></select><span class="photo-custom-field" data-photo-custom-field="${esc(name)}"${choice === "custom" ? "" : " hidden"}><input type="${customType}" name="${esc(name)}_custom" data-photo-custom-input="${esc(name)}" value="${esc(customValue)}" placeholder="${esc(customPlaceholder)}"${customType === "number" ? " min=\"1\"" : ""}${choice === "custom" ? " required aria-required=\"true\"" : ""}>${unit ? `<span class="input-unit">${esc(unit)}</span>` : ""}</span></label>`;
}

function renderPhotographyDetailsForm(service = {}) {
  const details = service || {};
  const select = (name, label, value, options, customType = "text", customPlaceholder = "") => renderPhotographyChoice({ name, label, value, options, customType, customPlaceholder });
  const photographerOptions = [{ value: "1", label: "1 photographer" }, { value: "2", label: "2 photographers" }, { value: "3", label: "3 photographers" }, { value: "4", label: "4 or more" }];
  const videographerOptions = [{ value: "0", label: "No videographer" }, { value: "1", label: "1 videographer" }, { value: "2", label: "2 videographers" }, { value: "3", label: "3 or more" }];
  const minuteOptions = [1, 3, 5, 10, 15].map(value => ({ value: String(value), label: `${value} minute${value === 1 ? "" : "s"}` }));
  const dayOptions = [3, 7, 14, 21, 30].map(value => ({ value: String(value), label: `${value} days` }));
  const locationOptions = ["Same venue only", "Within the city", "Within the province", "No fixed location limit", "Depends on event location"].map(value => ({ value, label: value }));
  const transportationOptions = ["Transportation included", "Additional fee outside service area", "Customer provides transportation", "Fee depends on event location", "Not applicable"].map(value => ({ value, label: value }));
  const numberField = (name, label, value, placeholder, unit, min = 1) => `<label><span class="field-label">${esc(label)}</span><span class="input-with-unit"><input type="number" name="${esc(name)}" min="${min}" placeholder="${esc(placeholder)}" value="${esc(value ?? "")}"><span>${esc(unit)}</span></span></label>`;
  return `<fieldset class="management-form-section service-category-panel photography-fields service-category-fieldset" data-service-category-section data-service-category="Photography & Video" hidden disabled>
    ${renderServiceSectionHeading("photo_camera", "Photography & Video Details", "Add the team, deliverables, timing, and policy details customers need to compare this service.")}
    <div class="photography-detail-groups">
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">schedule</span>Coverage Duration</legend><div class="photography-detail-grid service-field-grid">${numberField("canonical_duration_hours", "Coverage Duration", details.max_coverage_hours ?? details.min_coverage_hours, "Example: 8", "hours")}<input type="hidden" name="legacy_min_coverage_hours" value="${esc(details.min_coverage_hours ?? "")}"></div></fieldset>
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">groups</span>Photography and Video Team</legend><div class="photography-detail-grid service-field-grid">${select("photographer_count", "Photographers", details.photographer_count, photographerOptions, "number", "Example: 5")} ${select("videographer_count", "Videographers", details.videographer_count, videographerOptions, "number", "Example: 4")}</div></fieldset>
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">collections_bookmark</span>Photo and Video Deliverables</legend><div class="photography-detail-grid service-field-grid">${numberField("edited_photos_min", "Minimum Edited Photos", details.edited_photos_min, "Example: 100", "photos")} ${numberField("edited_photos_max", "Maximum Edited Photos", details.edited_photos_max, "Example: 300", "photos")} ${select("highlight_video_minutes_min", "Minimum Highlight Minutes", details.highlight_video_minutes_min, minuteOptions, "number", "Example: 20")} ${select("highlight_video_minutes_max", "Maximum Highlight Minutes", details.highlight_video_minutes_max, minuteOptions, "number", "Example: 20")}</div></fieldset>
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">event_available</span>Delivery Time</legend><div class="photography-detail-grid service-field-grid">${select("turnaround_days_min", "Minimum Delivery Days", details.turnaround_days_min, dayOptions, "number", "Example: 45")} ${select("turnaround_days_max", "Maximum Delivery Days", details.turnaround_days_max, dayOptions, "number", "Example: 45")}</div></fieldset>
      <fieldset class="photography-detail-group service-form-subsection"><legend><span class="material-symbols-rounded" aria-hidden="true">payments</span>Additional Charges and Location Policies</legend><div class="photography-detail-grid service-field-grid"><label><span class="field-label">Overtime Rate</span><span class="input-with-unit currency-input"><span>₱</span><input type="number" name="overtime_rate" min="0" step="0.01" placeholder="Example: 1500" value="${esc(details.overtime_rate ?? "")}"><span>per hour</span></span></label>${select("location_limit", "Location Limit", details.location_limit, locationOptions, "text", "Example: Within Batangas City")}${select("transportation_policy", "Transportation Policy", details.transportation_policy, transportationOptions, "text", "Example: Additional fee applies outside Batangas City")}</div></fieldset>
    </div>
    ${renderPhotographyManager(details)}
  </fieldset>`;
}

const HOST_FIELD_CONFIG = Object.freeze({
  min_coverage_hours: { label: "Minimum Hosting Duration", unit: "hours", min: 0, options: [1, 2, 3, 4, 5, 6, 8, 10, 12].map(value => ({ value: String(value), label: `${value} hour${value === 1 ? "" : "s"}` })) },
  max_coverage_hours: { label: "Maximum Hosting Duration", unit: "hours", min: 0, options: [1, 2, 3, 4, 5, 6, 8, 10, 12].map(value => ({ value: String(value), label: `${value} hour${value === 1 ? "" : "s"}` })) },
  personnel_count: { label: "Number of Hosts Included", unit: "people", min: 1, options: [1, 2, 3, 4, 5].map(value => ({ value: String(value), label: `${value} host${value === 1 ? "" : "s"}` })) },
  max_audience: { label: "Maximum Audience Capacity", unit: "guests", min: 0, options: [{ value: "50", label: "Up to 50 guests" }, { value: "100", label: "Up to 100 guests" }, { value: "150", label: "Up to 150 guests" }, { value: "200", label: "Up to 200 guests" }, { value: "300", label: "Up to 300 guests" }, { value: "500", label: "Up to 500 guests" }, { value: "501", label: "More than 500 guests" }] },
  venue_requirements: {
    label: "Venue Setup",
    customLabel: "Custom venue setup",
    customPlaceholder: "Describe the venue setup.",
    options: [
      { value: "no_special_setup", label: "No special setup required", aliases: ["no special setup"] },
      { value: "stage_program_area", label: "Stage / program area", aliases: ["stage or program area"] },
      { value: "podium_or_host_table", label: "Podium / host table", aliases: ["podium or host table required", "podium or host table"] },
      { value: "private_preparation_area", label: "Private preparation area" },
      { value: "depends_on_event", label: "Depends on event" },
    ],
  },
  equipment_notes: {
    label: "Microphone and Sound Arrangement",
    customLabel: "Custom sound arrangement",
    customPlaceholder: "Describe the microphone or sound arrangement.",
    options: [
      { value: "host_brings_microphone", label: "Host brings microphone" },
      { value: "venue_provides_microphone", label: "Venue provides microphone" },
      { value: "venue_provides_sound_system", label: "Venue provides sound system" },
      { value: "sound_system_included", label: "Sound system included" },
      { value: "depends_on_event", label: "Depends on event" },
    ],
  },
  equipment_notes_materials: {
    label: "Hosting Materials",
    customLabel: "Custom hosting materials",
    customPlaceholder: "Describe the hosting materials.",
    options: [
      { value: "cue_cards_included", label: "Cue cards included" },
      { value: "games_materials_included", label: "Games materials included" },
      { value: "customer_provides_program_materials", label: "Customer provides program materials" },
      { value: "no_special_materials", label: "No special materials" },
      { value: "depends_on_event", label: "Depends on event" },
    ],
  },
  location_limit: {
    label: "Service Area",
    customLabel: "Custom service area",
    customPlaceholder: "Describe the service area.",
    options: [
      { value: "same_venue_only", label: "Same venue only" },
      { value: "within_city", label: "Within the city" },
      { value: "within_province", label: "Within the province" },
      { value: "depends_on_event_location", label: "Depends on event location", aliases: ["depends on location", "depends on the event location"] },
      { value: "no_fixed_limit", label: "No fixed limit", aliases: ["no fixed location limit"] },
    ],
  },
  transportation_policy: {
    label: "Transportation Arrangement",
    customLabel: "Custom arrangement",
    customPlaceholder: "Describe the transportation arrangement.",
    options: [
      { value: "transportation_included", label: "Included in the service price", aliases: ["transportation included", "transportation included in the service price"] },
      { value: "additional_transportation_fee", label: "Additional transportation fee may apply", aliases: ["additional fee outside service area", "additional transportation fee"] },
      { value: "customer_provides_transportation", label: "Customer provides transportation" },
      { value: "host_handles_transportation", label: "Host handles own transportation" },
      { value: "depends_on_location", label: "Depends on the event location", aliases: ["depends on event location", "depends on location"] },
      { value: "not_applicable", label: "Not applicable" },
    ],
  },
});

function hostComparableValue(value) {
  return normalize(value).replace(/[;/,]+/g, " ").replace(/\bor\b/g, " ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function hostChoiceState(value, config) {
  const raw = String(value ?? "").trim();
  if (!raw) return { choice: "", customValue: "" };
  const comparable = hostComparableValue(raw);
  const option = config.options.find(item => [item.label, item.value, ...(item.aliases || [])].some(alias => hostComparableValue(alias) === comparable));
  return option ? { choice: option.value, customValue: "" } : { choice: "custom", customValue: raw };
}

function hostPolicyValue(formData, name) {
  const choice = String(formData.get(`host_${name}_choice`) || "");
  if (choice === "custom") return String(formData.get(`host_${name}_custom`) || "").trim();
  return choice.trim();
}

function renderHostNumericChoice(name, configOrLabel, valueOrOptions, optionsOrUnit, unitOrHelper, helperOrMin) {
  const config = typeof configOrLabel === "object" ? configOrLabel : HOST_FIELD_CONFIG[name] || { label: configOrLabel, unit: unitOrHelper || "", min: Number(helperOrMin) || 0, options: (optionsOrUnit || []).map(option => ({ value: String(option.value), label: option.label })) };
  const value = typeof configOrLabel === "object" ? valueOrOptions : valueOrOptions;
  const state = hostChoiceState(value, config);
  return `<label class="host-choice-field"><span class="field-label-text">${esc(config.label)}</span><select name="host_${esc(name)}_choice" data-host-numeric-choice="${esc(name)}"><option value="">Select an option</option>${config.options.map(option => `<option value="${esc(option.value)}"${state.choice === option.value ? " selected" : ""}>${esc(option.label)}</option>`).join("")}<option value="custom"${state.choice === "custom" ? " selected" : ""}>Custom</option></select><span class="host-custom-number" data-host-numeric-custom="${esc(name)}"${state.choice === "custom" ? "" : " hidden"}><span class="input-with-unit"><input type="number" name="host_${esc(name)}_custom" min="${config.min}" step="1" value="${esc(state.customValue)}"${state.choice === "custom" ? " required aria-required=\"true\"" : ""}><span>${esc(config.unit)}</span></span></span></label>`;
}

function hostNumericValue(formData, name) {
  const choice = String(formData.get(`host_${name}_choice`) || "");
  const value = choice === "custom" ? formData.get(`host_${name}_custom`) : choice;
  return value === "" || value == null ? null : Number(value);
}

function parseHostEquipmentNotes(value) {
  const result = { sound: "", materials: "" };
  const raw = String(value || "").trim();
  if (!raw) return result;
  const parts = raw.split(/\r?\n|;/).map(part => part.trim()).filter(Boolean);
  parts.forEach(part => {
    const soundMatch = part.match(/^sound\s*:\s*(.*)$/i);
    const materialsMatch = part.match(/^materials?\s*:\s*(.*)$/i);
    if (soundMatch) result.sound = soundMatch[1].trim();
    else if (materialsMatch) result.materials = materialsMatch[1].trim();
    else if (!result.sound && hostChoiceState(part, HOST_FIELD_CONFIG.equipment_notes).choice !== "custom") result.sound = part;
    else if (!result.materials && hostChoiceState(part, HOST_FIELD_CONFIG.equipment_notes_materials).choice !== "custom") result.materials = part;
    else if (!result.sound) result.sound = part;
    else if (!result.materials) result.materials = part;
  });
  return result;
}

function renderHostTextChoiceSingle(name, config, value) {
  const state = hostChoiceState(value, config);
  return `<label class="host-choice-field"><span class="field-label-text">${esc(config.label)}</span><select name="host_${esc(name)}_choice" data-host-policy-choice="${esc(name)}"><option value="">Select an option</option>${config.options.map(option => `<option value="${esc(option.value)}"${state.choice === option.value ? " selected" : ""}>${esc(option.label)}</option>`).join("")}<option value="custom"${state.choice === "custom" ? " selected" : ""}>Custom</option></select><span class="host-policy-custom" data-host-policy-custom="${esc(name)}"${state.choice === "custom" ? "" : " hidden"}><textarea name="host_${esc(name)}_custom" rows="2" placeholder="${esc(config.customPlaceholder)}"${state.choice === "custom" ? " required aria-required=\"true\"" : ""}>${esc(state.customValue)}</textarea></span></label>`;
}

function renderHostTextChoice(name, configOrLabel, valueOrOptions, optionsOrHelper, helperOrCustomLabel) {
  const config = typeof configOrLabel === "object" ? configOrLabel : HOST_FIELD_CONFIG[name] || { label: configOrLabel, customLabel: helperOrCustomLabel || "Custom value", customPlaceholder: `Describe the ${String(configOrLabel || "value").toLowerCase()}.`, options: (valueOrOptions || []).map(option => ({ value: String(option), label: String(option) })) };
  const value = valueOrOptions;
  if (name !== "equipment_notes") return renderHostTextChoiceSingle(name, config, value);
  const equipment = parseHostEquipmentNotes(value);
  return `${renderHostTextChoiceSingle("equipment_notes", HOST_FIELD_CONFIG.equipment_notes, equipment.sound)}${renderHostTextChoiceSingle("equipment_notes_materials", HOST_FIELD_CONFIG.equipment_notes_materials, equipment.materials)}`;
}

function renderHostDetailsForm(service = {}) {
  const durationOptions = HOST_FIELD_CONFIG.min_coverage_hours.options;
  const hostOptions = HOST_FIELD_CONFIG.personnel_count.options;
  const audienceOptions = HOST_FIELD_CONFIG.max_audience.options;
  const locationOptions = HOST_FIELD_CONFIG.location_limit.options;
  const transportationOptions = HOST_FIELD_CONFIG.transportation_policy.options;
  const venueOptions = HOST_FIELD_CONFIG.venue_requirements.options;
  const equipmentOptions = HOST_FIELD_CONFIG.equipment_notes.options;
  return `<fieldset class="management-form-section host-fields service-category-fieldset" data-service-category-section data-service-category="Host / Emcee" hidden disabled><h4>Host / Emcee Details</h4><fieldset class="host-detail-group"><legend>Hosting Duration</legend><div class="management-form-grid host-detail-grid">${renderHostNumericChoice("canonical_duration_hours", "Hosting Duration", firstValue(service, ["max_coverage_hours", "min_coverage_hours"], ""), durationOptions, "hours", "Duration used for customer bookings.")}<input type="hidden" name="legacy_min_coverage_hours" value="${esc(firstValue(service, ["min_coverage_hours"], ""))}"></div></fieldset><fieldset class="host-detail-group"><legend>Host and Audience Capacity</legend><div class="management-form-grid host-detail-grid">${renderHostNumericChoice("personnel_count", "Number of Hosts Included", firstValue(service, ["personnel_count"], ""), hostOptions, "people", "How many hosts are included in the base service price.", 1)} ${renderHostNumericChoice("max_audience", "Maximum Audience Capacity", firstValue(service, ["max_audience"], ""), audienceOptions, "guests", "Largest number of guests this host service can accommodate.")}</div></fieldset><fieldset class="host-detail-group"><legend>Program Support</legend><div class="host-switch-grid"><label class="host-switch-card"><input type="checkbox" name="host_program_assistance_included" ${Number(firstValue(service, ["program_assistance_included"], 0)) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="host-switch-copy"><strong>Program Flow Assistance</strong><small>The host will help organize program order, transitions, and event cues.</small></span></label><label class="host-switch-card"><input type="checkbox" name="host_sound_system_required" ${Number(firstValue(service, ["sound_system_required"], 0)) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="host-switch-copy"><strong>Sound System Required</strong><small>The venue or customer must prepare a suitable microphone and sound system.</small></span></label></div></fieldset><fieldset class="host-detail-group"><legend>Fees and Logistics</legend><div class="management-form-grid host-detail-grid"><label class="host-choice-field"><span class="field-label-text">Overtime Fee</span><small class="field-help">Additional fee charged for every hour beyond the booked duration.</small><span class="input-with-unit currency-input"><span>₱</span><input type="number" name="host_overtime_rate" min="0" step="0.01" placeholder="Example: 1500" value="${esc(firstValue(service, ["overtime_rate"], ""))}"><span>per hour</span></span></label>${renderHostTextChoice("location_limit", "Service Area", firstValue(service, ["location_limit"], ""), locationOptions, "Farthest location where this host service is normally available.", "Custom service area", "input")}${renderHostTextChoice("transportation_policy", "Transportation Arrangement", firstValue(service, ["transportation_policy"], ""), transportationOptions, "Indicates who handles or pays for the host's transportation.", "Custom arrangement")}${renderHostTextChoice("venue_requirements", "Venue Requirements", firstValue(service, ["venue_requirements"], ""), venueOptions, "Venue setup needed by the host, such as a stage, podium, or preparation area.", "Custom requirements")}${renderHostTextChoice("equipment_notes", "Equipment Provided or Required", firstValue(service, ["equipment_notes"], ""), equipmentOptions, "Microphones, speakers, cue cards, or other hosting materials.", "Custom equipment notes")}</div></fieldset><fieldset class="host-detail-group host-customer-options"><legend>Customer Options</legend>${renderHostOptionManager(service || {})}<div class="host-suggestion-actions"><span class="field-help">Add the choices customers can select while booking this Host / Emcee service.</span><button type="button" class="row-action" data-host-suggestion="hosting-styles">Hosting Styles</button><button type="button" class="row-action" data-host-suggestion="languages">Languages</button><button type="button" class="row-action" data-host-suggestion="program-services">Program Services</button><button type="button" class="row-action" data-host-suggestion="optional-addons">Optional Add-ons</button></div></fieldset><fieldset class="host-detail-group host-reference-settings"><legend>Optional Program Notes and Reference</legend><div class="clown-reference-info-card operator-info-card"><span class="material-symbols-rounded">upload_file</span><div><strong>Optional Program Notes and Reference</strong><small>Customers may optionally send hosting instructions, a program flow image, both, or neither.</small></div></div><input type="hidden" name="host_reference_image_label" value="Optional Program Flow or Event Reference"><input type="hidden" name="host_reference_image_help_text" value="Upload an optional program flow image or event reference when it helps the Host / Emcee prepare."></fieldset></fieldset>`;
}

function serviceImageCopy(category = "") {
  if (isHostService(category)) return {
    title: "Host / Emcee Service Image",
    helper: "Upload the photo customers will see on the Host / Emcee service card and details page.",
    chooseLabel: "Choose service photo",
    replaceLabel: "Replace photo",
    removeLabel: "Remove Photo",
    uploadHelp: "Upload a clear photo for this service.",
  };
  if (isClownMagicianService(category)) return {
    title: "Clown / Magician Service Image",
    helper: "Upload the photo customers will see on the Clown / Magician service card and details page.",
    chooseLabel: "Choose service photo",
    replaceLabel: "Replace photo",
    removeLabel: "Remove Photo",
    uploadHelp: "Upload a clear performance photo for this service.",
  };
  const operatorConfig = operatorCategoryConfig(category);
  if (operatorConfig) return {
    title: `${normalizeAdminServiceCategory(category)} Service Image`,
    helper: `Upload the image customers will see on the ${normalizeAdminServiceCategory(category)} service card and details page.`,
    chooseLabel: "Choose service image",
    replaceLabel: "Replace service image",
    removeLabel: "Remove Image",
    uploadHelp: "Upload a clear image of the operator service or equipment setup.",
  };
  return {
    title: "Service Image",
    helper: "Upload the image customers will see on the service card and details page.",
    chooseLabel: "Choose service image",
    replaceLabel: "Replace service image",
    removeLabel: "Remove Image",
    uploadHelp: "Upload an image for this service.",
  };
}

function renderServiceImageSection(service = {}, category = "") {
  const copy = serviceImageCopy(category);
  const existingImage = firstValue(service, ["image"], "");
  return `<section class="management-form-section service-form-section service-image-section" data-service-image-section data-existing-image="${esc(existingImage)}"><div class="service-section-heading"><div class="service-section-copy"><h4><span class="material-symbols-rounded service-section-icon" aria-hidden="true">add_photo_alternate</span><span data-service-image-title>${esc(copy.title)}</span></h4><p data-service-image-help>${esc(copy.helper)}</p></div></div><div class="management-image-upload"><label class="management-upload-box" id="serviceImageUploadLabel" for="serviceImageInput"><span class="material-symbols-rounded">add_photo_alternate</span><strong>${esc(copy.chooseLabel)}</strong><small>${esc(copy.uploadHelp)}</small></label><input id="serviceImageInput" class="management-file-input" type="file" name="image" accept="image/*" aria-label="Choose service image"><div id="serviceImagePreview" class="service-image-preview">${imagePreview(existingImage)}</div><div id="serviceImageDetails" class="management-file-details" hidden></div><button type="button" class="row-action danger" id="serviceRemoveImage" hidden>${esc(copy.removeLabel)}</button></div></section>`;
}

function renderServiceTimingOptions(selectedValue) {
  const selected = String(selectedValue ?? "").trim();
  const options = [{ value: "", label: "Not set" }];
  for (let minutes = 30; minutes <= 480; minutes += 30) {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    const label = hours === 0
      ? "30 mins"
      : `${hours} hr${hours === 1 ? "" : "s"}${remainingMinutes ? " 30 mins" : ""}`;
    options.push({ value: String(minutes), label });
  }
  return options.map(option =>
    `<option value="${option.value}"${selected === option.value ? " selected" : ""}>${option.label}</option>`
  ).join("");
}

function renderServiceSchedulingConfiguration(service = {}) {
  const teams = Array.isArray(appState.data.serviceTeams)
    ? appState.data.serviceTeams
    : [];
  const activeTeams = teams.filter(team => Number(team.is_active) === 1);
  const selectedTeamId = Number(
    firstValue(service, ["service_team_id"], service.service_team?.service_team_id || 0)
  );
  const canEditScheduling = ["owner", "admin"].includes(
    normalize(appState.adminUser?.role)
  );
  const teamOptions = activeTeams.map(team =>
    `<option value="${esc(team.id)}"${Number(team.id) === selectedTeamId ? " selected" : ""}>${esc(team.team_name)}</option>`
  ).join("");

  return `<section class="management-form-section service-form-section" data-service-scheduling-configuration>
    ${renderServiceSectionHeading("calendar_clock", "Service Scheduling", "Set the team and time needed to prepare for this service.")}
    <div class="management-form-grid service-field-grid">
      <label><span class="field-label-text">Service Team</span><select name="service_team_id"${canEditScheduling ? "" : " disabled aria-disabled=\"true\""}><option value="">Not set</option>${teamOptions}</select><small>Choose the team responsible for this service.</small></label>
      <label><span class="field-label-text">Preparation Time</span><select name="preparation_minutes"${canEditScheduling ? "" : " disabled aria-disabled=\"true\""}>${renderServiceTimingOptions(firstValue(service, ["preparation_minutes"], ""))}</select><small>How long the team needs to prepare before leaving for the event.</small></label>
      <label><span class="field-label-text">Setup Time</span><select name="setup_minutes"${canEditScheduling ? "" : " disabled aria-disabled=\"true\""}>${renderServiceTimingOptions(firstValue(service, ["setup_minutes"], ""))}</select><small>How long the team needs to set up at the venue before the event starts.</small></label>
    </div>
    <p class="field-help">Set the Service Team, Preparation Time, and Setup Time to enable schedule checking.${canEditScheduling ? "" : " This scheduling setup is view only for Staff."}</p>
  </section>`;
}

function openServiceForm(service = null) {
  const isEdit = Boolean(service);
  revokeServiceImageObjectUrl();
  appState.serviceImageFile = null;
  appState.serviceRemoveImage = false;
  const category = firstValue(service, ["category"], "");
  const body = `
    <form id="serviceForm" class="management-form">
      <div id="serviceFormError" class="management-form-error" hidden></div>
      <section class="management-form-section service-form-section">
        ${renderServiceSectionHeading("info", "Basic Service Information", "Set the service name, category, pricing, availability, and customer-facing description.")}
        <div class="management-form-grid service-field-grid">
          <label>Service Name<input name="service_name" required value="${esc(firstValue(service, ["service_name", "name"], ""))}"></label>
          <label>Service Category<select name="category" id="serviceCategoryInput" required><option value="">Select category</option>${serviceCategoryOptions(category)}</select></label>
          <label class="wide service-description-field">Description<textarea name="description" rows="3" placeholder="Describe what is included, how the service works, and any important customer information.">${esc(firstValue(service, ["description"], ""))}</textarea><small>This description is visible to customers.</small></label>
          <label>Base Price / Rate<input type="text" id="servicePrice" name="price" inputmode="decimal" maxlength="9" required value="${esc(firstValue(service, ["price"], ""))}"></label>
          <label>Price Unit<select name="price_unit" required>${["per event", "per hour", "per pax", "per service", "per package", "per session", "fixed rate"].map(v => `<option value="${v}"${firstValue(service, ["price_unit"], "per event") === v ? " selected" : ""}>${v}</option>`).join("")}</select></label>
          <label>Status<select name="status" required>${["active", "inactive", "archived"].map(v => `<option value="${v}"${firstValue(service, ["status"], "active") === v ? " selected" : ""}>${v}</option>`).join("")}</select></label>
          <label class="switch-field"><input type="checkbox" name="is_customizable" ${String(firstValue(service, ["is_customizable"], "0")) === "1" || firstValue(service, ["is_customizable"], false) === true ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customizable</span></label>
          <label class="switch-field"><input type="checkbox" name="ai_builder_enabled" ${isEnabledFlag(firstValue(service, ["ai_builder_enabled"], 0)) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Show in AI Recommendations</span></label>
        </div>
      </section>
      ${renderServiceSchedulingConfiguration(service || {})}
      ${renderServiceEventAvailability(service)}
      ${renderPhotographyDetailsForm(service || {})}
      <fieldset class="management-form-section service-category-panel catering-fields service-category-fieldset" data-service-category-section data-service-category="Catering" hidden disabled>
        ${renderServiceSectionHeading("room_service", "Catering Details", "Configure guest capacity, inclusions, serving styles, and menu dishes.")}
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("groups", "Guest Capacity", "Set the guest capacity and optional total number of included dishes.", "", "h5")}
          <div class="management-form-grid service-field-grid catering-capacity-grid">
          <label>Minimum Pax<input type="text" id="serviceMinPax" name="min_pax" inputmode="numeric" maxlength="3" value="${esc(firstValue(service, ["min_pax"], ""))}"></label>
          <label>Maximum Pax<input type="text" id="serviceMaxPax" name="max_pax" inputmode="numeric" maxlength="3" value="${esc(firstValue(service, ["max_pax"], ""))}"></label>
          <label><span class="field-label-text">Total Dishes Included <span class="field-optional">Optional</span></span><input type="text" id="serviceDishes" name="dishes_included" inputmode="numeric" maxlength="3" value="${esc(firstValue(service, ["dishes_included"], ""))}"></label>
          </div>
        </section>
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("inventory_2", "Service Inclusions", "Choose the staff and materials included with this Catering service.", "", "h5")}
          ${renderCateringInclusions(service || {})}
          <div class="management-form-grid service-field-grid catering-legacy-fields">
          <input type="hidden" name="serving_style" value="${esc(firstValue(service, ["serving_style"], ""))}">
          <input type="hidden" name="menu_inclusions" value="${esc(firstValue(service, ["menu_inclusions"], ""))}">
          </div>
        </section>
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("restaurant_menu", "Available Serving Styles", "Enable the serving styles customers may choose during package booking.", "", "h5")}
          ${renderServingStyleManager(service || {})}
        </section>
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("category", "Menu Categories and Choice Rules", "Create menu groups and set how many dishes customers may choose from each.", `<button type="button" class="row-action" id="addDishCategoryRule"><span class="material-symbols-rounded">add</span>Add Category</button>`, "h5")}
          ${renderDishCategoryRuleManager(service || {})}
        </section>
        <section class="service-form-subsection">
          ${renderServiceSectionHeading("restaurant", "Dishes", "Add dishes and assign each one to a configured menu category.", `<button type="button" class="row-action" id="addServiceDish"><span class="material-symbols-rounded">add</span>Add Dish</button>`, "h5")}
          <div id="serviceDishList" class="service-dish-list">
            ${dishesForService(service || {}).length ? dishesForService(service || {}).map(renderDishCard).join("") : `<div class="service-empty-state" data-dish-empty><span class="material-symbols-rounded">restaurant</span><strong>No Catering dishes have been added yet.</strong></div>`}
          </div>
        </section>
      </fieldset>
      ${renderHostDetailsForm(service || {})}
      ${renderClownDetailsForm(service || {})}
      ${renderOperatorDetailsForm(service || {}, "Sound Operator")}
      ${renderOperatorDetailsForm(service || {}, "Light Operator")}
      ${renderServiceImageSection(service || {}, category)}
    </form>`;
  const serviceId = firstValue(service, ["id", "service_id"], "");
  const footer = `
    <div class="modal-footer-left">${isEdit ? `<button type="button" class="btn-primary danger" id="serviceDeleteModalBtn">Delete Service</button>` : ""}</div>
    <div class="modal-footer-actions">
      <button type="button" class="btn-ghost" id="managementModalCancel">Cancel</button>
      <button type="submit" form="serviceForm" class="btn-primary" id="serviceSaveBtn"><span class="material-symbols-rounded">save</span>${isEdit ? "Save Changes" : "Save Service"}</button>
    </div>`;
  openManagementModal(isEdit ? "Edit Service" : "Add Service", "Manage event services, rates, inclusions, and availability.", body, footer);
  const serviceForm = $("#serviceForm");
  const serviceCategoryInput = $("#serviceCategoryInput");
  syncServiceCategorySections(serviceForm);
  syncServiceImageSection(serviceForm);
  syncServiceEventAvailability(serviceForm);
  serviceCategoryInput?.addEventListener("change", () => {
    syncServiceCategorySections(serviceForm);
    syncServiceImageSection(serviceForm);
  });
  updateServingStyleCount(serviceForm);
  refreshDishCategoryOptions(serviceForm);
  sanitizeMoneyInput(document.getElementById("servicePrice"));
  sanitizeWholeNumberInput(document.getElementById("serviceMinPax"), 120, 3);
  sanitizeWholeNumberInput(document.getElementById("serviceMaxPax"), 120, 3);
  sanitizeNonNegativeWholeNumberInput(document.getElementById("serviceDishes"), 999, 3);
  const hostForm = $("#serviceForm > .host-fields");
  if (hostForm) {
    ["program_assistance_included", "sound_system_required"].forEach(field => { const input = hostForm.querySelector(`[name="host_${field}"]`); if (input) input.checked = Boolean(Number(firstValue(service, [field], 0))); });
    enhanceHostOptionEditor($("#serviceForm"));
  }
  $("#serviceForm")?.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    const choice = event.target.closest(".service-choice-card input[type=\"checkbox\"], .service-choice-card input[type=\"radio\"], .host-switch-card input[type=\"checkbox\"], .host-switch-card input[type=\"radio\"]");
    if (!choice) return;
    event.preventDefault();
    choice.click();
  });
  $("#serviceForm")?.addEventListener("click", event => {
    const group = event.target.closest("[data-structured-group]");
    if (event.target.closest("[data-remove-structured-option]")) { event.target.closest("[data-structured-option]")?.remove(); syncHostOptionPresetChips($("#serviceForm")); }
    if (event.target.closest("[data-add-structured-option]")) { $(".structured-options-list", group)?.querySelector("[data-host-group-empty]")?.remove(); const groupName = $(".structured-group-name", group)?.value || ""; $(".structured-options-list", group)?.insertAdjacentHTML("beforeend", renderStructuredOptionForGroup(groupName)); enhanceHostOptionEditor($("#serviceForm")); }
    const option = event.target.closest("[data-structured-option]");
    const optionPreset = event.target.closest("[data-host-option-preset-value]");
    if (optionPreset && group) {
      const list = $(".structured-options-list", group);
      const value = optionPreset.dataset.hostOptionPresetValue;
      const exists = $all(".structured-option-name", group).some(input => hostPresetKey(input.value) === hostPresetKey(value));
      if (!exists) {
        const groupName = hostPresetKey($(".structured-group-name", group)?.value);
        list?.querySelector("[data-host-group-empty]")?.remove();
        list?.insertAdjacentHTML("beforeend", renderStructuredOptionForGroup(groupName, { option_name: value, status: "active" }));
        enhanceHostOptionEditor($("#serviceForm"));
      }
      return;
    }
    const policyPreset = event.target.closest("[data-host-preset-field]");
    if (policyPreset) {
      const select = policyPreset.closest("label")?.querySelector(`[data-host-policy-choice="${CSS.escape(policyPreset.dataset.hostPresetField)}"]`);
      if (select) { select.value = policyPreset.dataset.hostPresetValue; select.dispatchEvent(new Event("change", { bubbles: true })); }
      return;
    }
  });
  $("#serviceForm")?.addEventListener("input", event => {
    const nameInput = event.target.closest(".photo-coverage-name");
    const codeInput = event.target.closest(".photo-coverage-code");
    const hostGroupName = event.target.closest(".structured-group-name");
    const hostGroupCode = event.target.closest(".structured-group-code");
    const hostOptionName = event.target.closest(".structured-option-name");
    const hostOptionCode = event.target.closest(".structured-option-code");
    if (codeInput) codeInput.dataset.manualCode = "1";
    if (hostGroupCode || hostOptionCode) event.target.dataset.manualCode = "1";
    if (nameInput) {
      const code = nameInput.closest("[data-photography-coverage]")?.querySelector(".photo-coverage-code");
      if (code && code.dataset.manualCode !== "1") code.value = photographyCoverageCode(nameInput.value);
    }
    if (hostGroupName) {
      const code = hostGroupName.closest("[data-structured-group]")?.querySelector(".structured-group-code");
      if (code && code.dataset.manualCode !== "1") code.value = hostCodeFromName(hostGroupName.value);
    }
    if (hostOptionName) {
      const code = hostOptionName.closest("[data-structured-option]")?.querySelector(".structured-option-code");
      if (code && code.dataset.manualCode !== "1") code.value = hostCodeFromName(hostOptionName.value);
    }
    if (hostGroupName || hostOptionName) syncHostOptionPresetChips();
    if (event.target.closest("[data-photography-deliverable]")) clearPhotographyDeliverablesError();
    if (event.target.closest(".dish-category-rule-custom-name")) refreshDishCategoryOptions(event.currentTarget);
  });
  $("#serviceForm")?.addEventListener("change", event => {
    if (event.target.matches("[data-service-all-events], [name=\"service_event_type\"]")) {
      syncServiceEventAvailability(event.currentTarget);
      return;
    }
    const cateringInclusion = event.target.closest(".catering-inclusion-check");
    if (cateringInclusion) {
      applyCateringInclusionExclusion(cateringInclusion);
      syncCateringInclusionCard(cateringInclusion.closest("[data-catering-inclusion-card]"));
      return;
    }
    const cateringUnit = event.target.closest(".catering-inclusion-unit");
    if (cateringUnit) {
      syncCateringInclusionCard(cateringUnit.closest("[data-catering-inclusion-card]"));
      return;
    }
    const operatorChoice = event.target.closest("[data-operator-choice]");
    const operatorCapability = event.target.closest("[data-operator-capability]");
    const operatorMulti = event.target.closest("[data-operator-multi]");
    if (operatorChoice || operatorCapability || operatorMulti) {
      if (operatorMulti) applyOperatorMultiSelectionRules(operatorMulti);
      const panel = event.target.closest("[data-operator-category]");
      syncOperatorFormState(panel);
      if (operatorChoice?.value === "custom") $(`[data-operator-custom-field="${CSS.escape(operatorChoice.dataset.operatorChoice)}"] input, [data-operator-custom-field="${CSS.escape(operatorChoice.dataset.operatorChoice)}"] textarea`, panel)?.focus();
      if (operatorMulti?.checked && operatorMulti.value === "custom") operatorMulti.closest("[data-operator-multi-field]")?.querySelector("[data-operator-custom-field] input, [data-operator-custom-field] textarea")?.focus();
      return;
    }
    const clownChoice = event.target.closest("[data-clown-choice]");
    if (clownChoice) {
      const customField = $(`[data-clown-custom="${CSS.escape(clownChoice.dataset.clownChoice)}"]`, event.currentTarget);
      const active = clownChoice.value === "custom";
      customField?.toggleAttribute("hidden", !active);
      const customInput = customField?.querySelector("input, textarea");
      if (customInput) {
        customInput.required = active;
        customInput.setAttribute("aria-required", String(active));
      }
      if (active) customInput?.focus();
      return;
    }
    const numericChoice = event.target.closest("[data-host-numeric-choice]");
    if (numericChoice) {
      const customField = document.querySelector(`[data-host-numeric-custom="${CSS.escape(numericChoice.dataset.hostNumericChoice)}"]`);
      const active = numericChoice.value === "custom";
      customField?.toggleAttribute("hidden", !active);
      const customInput = customField?.querySelector("input, textarea");
      if (customInput) {
        customInput.required = active;
        customInput.setAttribute("aria-required", String(active));
      }
      if (active) customInput?.focus();
      return;
    }
    const policyChoice = event.target.closest("[data-host-policy-choice]");
    if (policyChoice) {
      const customField = document.querySelector(`[data-host-policy-custom="${CSS.escape(policyChoice.dataset.hostPolicyChoice)}"]`);
      const active = policyChoice.value === "custom";
      customField?.toggleAttribute("hidden", !active);
      const customInput = customField?.querySelector("input, textarea");
      if (customInput) {
        customInput.required = active;
        customInput.setAttribute("aria-required", String(active));
      }
      if (active) customInput?.focus();
      return;
    }
    const addonUnitChoice = event.target.closest("[data-host-addon-unit-choice]");
    if (addonUnitChoice) {
      const row = addonUnitChoice.closest("[data-structured-option]");
      const customInput = $(".structured-option-unit-custom", row);
      const hiddenUnit = $(".structured-option-unit", row);
      const active = addonUnitChoice.value === "custom";
      customInput?.toggleAttribute("hidden", !active);
      if (hiddenUnit) hiddenUnit.value = active ? customInput?.value.trim() || "" : addonUnitChoice.value;
      if (active) customInput?.focus();
      return;
    }
    const addonToggle = event.target.closest(".photo-deliverable-addon");
    if (addonToggle) {
      const card = addonToggle.closest("[data-photography-deliverable]");
      const priceField = $(".photo-deliverable-addon-price-field", card);
      const priceInput = $(".photo-deliverable-addon-price", card);
      priceField?.toggleAttribute("hidden", !addonToggle.checked);
      if (priceInput) {
        priceInput.required = addonToggle.checked;
        priceInput.setAttribute("aria-required", String(addonToggle.checked));
        if (!addonToggle.checked) priceInput.value = "";
      }
      if (addonToggle.checked) syncAdminRequiredFields(priceField || card);
      else priceField?.querySelectorAll(".required-marker, .sr-only").forEach(marker => marker.remove());
      return;
    }
    const unitChoice = event.target.closest(".photo-deliverable-unit-choice");
    if (unitChoice) {
      const customInput = unitChoice.closest("label")?.querySelector(".photo-deliverable-unit-custom");
      const isOther = unitChoice.value === "other";
      customInput?.toggleAttribute("hidden", !isOther);
      if (!isOther && customInput) customInput.value = "";
      if (isOther) customInput?.focus();
      return;
    }
    const choice = event.target.closest("[data-photo-choice]");
    if (!choice) return;
    const customField = document.querySelector(`[data-photo-custom-field="${CSS.escape(choice.dataset.photoChoice)}"]`);
    if (!customField) return;
    const active = choice.value === "custom";
    customField.hidden = !active;
    const input = customField.querySelector("input");
    const fieldLabel = customField.closest("label")?.querySelector(".field-label-text, .field-label");
    fieldLabel?.classList.add("field-label-text");
    fieldLabel?.querySelectorAll(".required-marker, .required-mark, .sr-only").forEach(marker => marker.remove());
    if (input) {
      input.required = active;
      input.setAttribute("aria-required", String(active));
      if (!active) input.value = "";
    }
    if (active && fieldLabel) fieldLabel.insertAdjacentHTML("beforeend", `<span class="required-marker" aria-hidden="true">*</span><span class="sr-only"> required</span>`);
  });
  $("#addPhotographyCoverage")?.addEventListener("click", () => $("#photographyCoverageList")?.insertAdjacentHTML("beforeend", renderPhotographyCoverage()));
  $("#addPhotographyDeliverable")?.addEventListener("click", () => addPhotographyDeliverableCard());
  $("#serviceForm")?.addEventListener("click", event => {
    const coverageRemove = event.target.closest("[data-remove-photo-coverage]");
    if (coverageRemove) coverageRemove.closest("[data-photography-coverage]")?.remove();
    const deliverableRemove = event.target.closest("[data-remove-photo-deliverable]");
    if (deliverableRemove) {
      deliverableRemove.closest("[data-photography-deliverable]")?.remove();
      refreshPhotographyDeliverableEmptyState();
    }
    const addDeliverable = event.target.closest("[data-add-photo-deliverable]");
    if (addDeliverable) addPhotographyDeliverableCard();
    const templateButton = event.target.closest("[data-add-photo-deliverable-template]");
    if (templateButton) addPhotographyDeliverableCard(PHOTOGRAPHY_DELIVERABLE_TEMPLATES[templateButton.dataset.addPhotoDeliverableTemplate] || {});
    const suggestion = event.target.closest("[data-add-photo-suggestion]");
    if (suggestion) $("#photographyCoverageList")?.insertAdjacentHTML("beforeend", renderPhotographyCoverage({ coverage_name: suggestion.dataset.addPhotoSuggestion }));
  });
  $("#serviceImageInput")?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    const modalBody = document.getElementById("managementModalBody");
    const previousScrollTop = modalBody?.scrollTop || 0;
    if (file && (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024)) {
      event.target.value = "";
      appState.serviceImageFile = null;
      revokeServiceImageObjectUrl();
      const existingImage = appState.serviceRemoveImage ? "" : firstValue(service, ["image"], "");
      $("#serviceImagePreview").innerHTML = imagePreview(existingImage);
      $("#serviceImageDetails").innerHTML = "";
      $("#serviceImageDetails").hidden = true;
      syncServiceImageSection($("#serviceForm"));
      const currentCategory = $("#serviceCategoryInput")?.value || "";
      showToast(file.type.startsWith("image/") ? `${isHostService(currentCategory) ? "Service photo" : "Service image"} must be 5 MB or smaller.` : "Please choose an image file.", "error");
      return;
    }
    appState.serviceRemoveImage = false;
    appState.serviceImageFile = file || null;
    revokeServiceImageObjectUrl();
    if (file) appState.serviceImageObjectUrl = URL.createObjectURL(file);
    const selection = renderServiceImageSelection(appState.serviceImageObjectUrl || firstValue(service, ["image"], ""), file);
    $("#serviceImagePreview").innerHTML = selection.preview;
    $("#serviceImageDetails").innerHTML = selection.details;
    $("#serviceImageDetails").hidden = !file;
    syncServiceImageSection($("#serviceForm"));
    requestAnimationFrame(() => {
      if (modalBody) modalBody.scrollTop = previousScrollTop;
    });
  });
  $("#serviceRemoveImage")?.addEventListener("click", () => {
    appState.serviceRemoveImage = true;
    appState.serviceImageFile = null;
    revokeServiceImageObjectUrl();
    const input = $("#serviceImageInput");
    if (input) input.value = "";
    $("#serviceImagePreview").innerHTML = imagePreview("");
    $("#serviceImageDetails").innerHTML = "";
    $("#serviceImageDetails").hidden = true;
    syncServiceImageSection($("#serviceForm"));
  });
  const addCustomServingStyle = () => {
    const input = $("#customServingStyleInput");
    const name = input?.value.trim() || "";
    if (!name) return;
    const existing = collectServiceServingStyles().some(style => normalize(style.style_name) === normalize(name));
    if (existing) return showToast("Serving style already exists.", "error");
    $("#customServingStyles")?.insertAdjacentHTML("beforeend", `
      <span class="catering-style-custom-chip" data-custom-style>
        <input type="hidden" class="service-custom-serving-style" value="${esc(name)}" data-status="active" data-sort-order="${collectServiceServingStyles().length + 10}">
        <span class="catering-custom-indicator">Custom</span><span class="catering-style-name">${esc(name)}</span>
        <select class="service-custom-serving-style-status" aria-label="${esc(name)} status"><option value="active">Active</option><option value="inactive">Inactive</option></select>
        <input type="number" class="service-custom-serving-style-sort" min="0" step="1" aria-label="${esc(name)} position" value="${collectServiceServingStyles().length + 10}">
        <button type="button" class="icon-button" data-remove-custom-style aria-label="Remove ${esc(name)}"><span class="material-symbols-rounded">close</span></button>
      </span>
    `);
    input.value = "";
    updateServingStyleCount($("#serviceForm"));
  };
  $("#addCustomServingStyle")?.addEventListener("click", addCustomServingStyle);
  $("#customServingStyleInput")?.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addCustomServingStyle();
  });
  $("#serviceForm")?.addEventListener("change", event => {
    const customStatus = event.target.closest(".service-custom-serving-style-status");
    if (customStatus) {
      const hidden = $(".service-custom-serving-style", customStatus.closest("[data-custom-style]"));
      if (hidden) hidden.dataset.status = customStatus.value;
    }
    if (!event.target.matches(".service-serving-style, .service-custom-serving-style-status")) return;
    updateServingStyleCount(event.currentTarget);
  });
  $("#addServiceDish")?.addEventListener("click", () => addServiceDishCard({ status: "available" }));
  const addDishCategoryRule = (categoryName = "") => {
    const list = $("#dishCategoryRuleList");
    if (!list) return;
    const duplicate = collectDishCategoryRules().some(rule => normalize(rule.category_name) === normalize(categoryName));
    if (categoryName && duplicate) return showToast("That menu category already exists.", "error");
    list.querySelector("[data-category-rule-empty]")?.remove();
    const position = nextAvailablePosition(".dish-category-rule-sort", $("#serviceForm"));
    list.insertAdjacentHTML("beforeend", renderDishCategoryRule({ category_name: categoryName, min_choices: 0, max_choices: 1, status: "active", sort_order: position }, position));
    refreshDishCategoryOptions($("#serviceForm"));
    syncAdminRequiredFields(list.lastElementChild || list);
  };
  $("#addDishCategoryRule")?.addEventListener("click", () => addDishCategoryRule());
  $("#serviceForm")?.addEventListener("click", event => {
    const categoryPreset = event.target.closest("[data-add-dish-category-preset]");
    if (categoryPreset) addDishCategoryRule(categoryPreset.dataset.addDishCategoryPreset || "");
    const removeCategory = event.target.closest("[data-remove-dish-category-rule]");
    if (removeCategory) {
      const card = removeCategory.closest("[data-dish-category-rule]");
      const categoryName = getDishCategoryRuleName(card);
      const hasDishes = $all(".service-dish-category", event.currentTarget).some(select => normalize(select.value) === normalize(categoryName));
      if (hasDishes) return showToast("Reassign or deactivate dishes in this category before removing it.", "error");
      card?.remove();
      refreshDishCategoryOptions(event.currentTarget);
    }
    const removeStyle = event.target.closest("[data-remove-custom-style]");
    if (removeStyle) {
      removeStyle.closest("[data-custom-style]")?.remove();
      updateServingStyleCount(event.currentTarget);
    }
    const removeDish = event.target.closest("[data-remove-dish-card]");
    if (removeDish) {
      const card = removeDish.closest("[data-dish-card]");
      const input = $(".service-dish-image-input", card);
      if (input && serviceDishObjectUrls.has(input)) {
        URL.revokeObjectURL(serviceDishObjectUrls.get(input));
        serviceDishObjectUrls.delete(input);
      }
      card?.remove();
      const list = $("#serviceDishList");
      if (list && !list.querySelector("[data-dish-card]")) list.innerHTML = `<div class="service-empty-state" data-dish-empty><span class="material-symbols-rounded">restaurant</span><strong>No Catering dishes have been added yet.</strong></div>`;
    }
    const removeDishImage = event.target.closest("[data-remove-dish-image]");
    if (removeDishImage) {
      const card = removeDishImage.closest("[data-dish-card]");
      const input = $(".service-dish-image-input", card);
      if (input) {
        if (serviceDishObjectUrls.has(input)) URL.revokeObjectURL(serviceDishObjectUrls.get(input));
        serviceDishObjectUrls.delete(input);
        input.value = "";
      }
      const existing = $(".service-dish-existing-image", card);
      const remove = $(".service-dish-remove-image", card);
      if (existing) existing.value = "";
      if (remove) remove.value = "1";
      removeDishImage.hidden = true;
      refreshDishImagePreview(card);
    }
  });
  $("#serviceForm")?.addEventListener("change", event => {
    const input = event.target.closest(".service-dish-image-input");
    if (input) {
      const card = input.closest("[data-dish-card]");
      const remove = $(".service-dish-remove-image", card);
      if (remove) remove.value = "0";
      if (serviceDishObjectUrls.has(input)) URL.revokeObjectURL(serviceDishObjectUrls.get(input));
      serviceDishObjectUrls.delete(input);
      refreshDishImagePreview(card);
      const removeButton = $("[data-remove-dish-image]", card);
      if (removeButton) removeButton.hidden = !input.files?.length;
      return;
    }
    const categoryStatus = event.target.closest(".dish-category-rule-status");
    if (categoryStatus) {
      refreshDishCategoryOptions(event.currentTarget);
      if (categoryStatus.value === "inactive") {
        const categoryName = getDishCategoryRuleName(categoryStatus.closest("[data-dish-category-rule]"));
        if ($all(".service-dish-category", event.currentTarget).some(select => normalize(select.value) === normalize(categoryName))) showToast("Dishes in this inactive category must be reassigned or marked Inactive before saving.", "warning");
      }
      return;
    }
    const categoryChoice = event.target.closest(".dish-category-rule-choice");
    if (categoryChoice) {
      syncDishCategoryRuleChoice(categoryChoice.closest("[data-dish-category-rule]"), categoryChoice.value === "custom");
      refreshDishCategoryOptions(event.currentTarget);
      return;
    }
    const dishCategory = event.target.closest(".service-dish-category");
    if (dishCategory) {
      const card = dishCategory.closest("[data-dish-card]");
      if (card?.dataset.newDish === "1" && dishCategory.value) {
        const position = $(".service-dish-sort", card);
        if (position) position.value = String(nextDishPosition(dishCategory.value, event.currentTarget, card));
      }
      refreshDishCategoryOptions(event.currentTarget);
    }
  });
  $("#serviceDeleteModalBtn")?.addEventListener("click", () => confirmDeleteServiceFromModal(serviceId));
  $("#serviceForm")?.addEventListener("submit", event => saveService(event, serviceId));
}

function syncServiceImageSection(form) {
  if (!form) return;
  const section = $("[data-service-image-section]", form);
  if (!section) return;
  const category = form.elements.category?.value || "";
  const copy = serviceImageCopy(category);
  const hasImage = Boolean(appState.serviceImageFile) || (Boolean(section.dataset.existingImage) && !appState.serviceRemoveImage);
  const title = $("[data-service-image-title]", section);
  const helper = $("[data-service-image-help]", section);
  const uploadTitle = $("#serviceImageUploadLabel strong", section);
  const uploadHelp = $("#serviceImageUploadLabel small", section);
  const removeButton = $("#serviceRemoveImage", section);
  if (title) title.textContent = copy.title;
  if (helper) helper.textContent = copy.helper;
  if (uploadTitle) uploadTitle.textContent = hasImage ? copy.replaceLabel : copy.chooseLabel;
  if (uploadHelp) uploadHelp.textContent = copy.uploadHelp;
  if (removeButton) {
    removeButton.textContent = copy.removeLabel;
    removeButton.hidden = !hasImage;
  }
}

function syncServiceCategorySections(form = $("#serviceForm")) {
  if (!form) return;
  const category = normalizeAdminServiceCategory(form.elements.category?.value || "");
  let activeFieldset = null;
  $all("[data-service-category-section]", form).forEach(fieldset => {
    const active = Boolean(category) && fieldset.dataset.serviceCategory === category;
    fieldset.hidden = !active;
    fieldset.disabled = !active;
    fieldset.setAttribute("aria-hidden", String(!active));
    if (active) activeFieldset = fieldset;
  });
  if (activeFieldset?.matches("[data-operator-category]")) syncOperatorFormState(activeFieldset);
}

function collectPhotographyServicePayload() {
  const form = $("#serviceForm");
  const field = name => form?.elements[name]?.value === "" ? null : Number(form?.elements[name]?.value);
  const choiceField = (name, numeric = true) => {
    const choice = form?.elements[`${name}_choice`]?.value || "";
    const value = choice === "custom" ? form?.elements[`${name}_custom`]?.value || "" : choice;
    if (value === "") return null;
    return numeric ? Number(value) : String(value).trim();
  };
  const coverageTypes = $all("[data-photography-coverage]").map((row, index) => ({ id: Number($(".photo-coverage-id", row)?.value) || undefined, coverage_name: $(".photo-coverage-name", row)?.value.trim() || "", coverage_code: $(".photo-coverage-code", row)?.value.trim() || "", description: "", status: $(".photo-coverage-status", row)?.value || "active", sort_order: index }));
  const deliverables = $all("[data-photography-deliverable]").map((row, index) => {
    const quantityValue = $(".photo-deliverable-quantity", row)?.value.trim() || "";
    const addonPriceValue = $(".photo-deliverable-addon-price", row)?.value.trim() || "";
    return { id: Number($(".photo-deliverable-id", row)?.value) || undefined, deliverable_name: $(".photo-deliverable-name", row)?.value.trim() || "", description: $(".photo-deliverable-description-input", row)?.value.trim() || "", default_quantity: quantityValue === "" ? null : Number(quantityValue), unit: $(".photo-deliverable-unit-choice", row)?.value === "other" ? $(".photo-deliverable-unit-custom", row)?.value.trim() || "" : $(".photo-deliverable-unit-choice", row)?.value || "", is_included: $(".photo-deliverable-included", row)?.checked ? 1 : 0, is_optional_addon: $(".photo-deliverable-addon", row)?.checked ? 1 : 0, addon_price: addonPriceValue === "" ? null : Number(addonPriceValue), status: $(".photo-deliverable-status", row)?.value || "active", sort_order: index };
  });
  const duration = field("canonical_duration_hours");
  const legacyMinimum = field("legacy_min_coverage_hours");
  return { min_coverage_hours: duration == null ? null : legacyMinimum == null ? duration : Math.min(legacyMinimum, duration), max_coverage_hours: duration, photographer_count: choiceField("photographer_count"), videographer_count: choiceField("videographer_count"), edited_photos_min: field("edited_photos_min"), edited_photos_max: field("edited_photos_max"), highlight_video_minutes_min: choiceField("highlight_video_minutes_min"), highlight_video_minutes_max: choiceField("highlight_video_minutes_max"), turnaround_days_min: choiceField("turnaround_days_min"), turnaround_days_max: choiceField("turnaround_days_max"), overtime_rate: field("overtime_rate"), location_limit: choiceField("location_limit", false) || "", transportation_policy: choiceField("transportation_policy", false) || "", coverageTypes, deliverables };
}

function confirmDeleteServiceFromModal(id) {
  if (!id) return;

  openConfirmModal({
    title: "Delete Service",
    message: "Are you sure you want to delete this service? This action cannot be undone.",
    actionText: "Delete Service",
    onConfirm: async () => {
      try {
        $("#confirmModalAction").textContent = "Deleting…";
        const service = findById(appState.data.services, id);
        const url = service && firstValue(service, ["source"], "") === "inventory"
          ? `/api/inventory/${encodeURIComponent(id)}`
          : `/api/services/${encodeURIComponent(id)}`;
        await fetchJson(url, { method: "DELETE" });
        closeConfirmModal();
        closeManagementModal();
        await loadInventoryAndServices();
        await loadDashboard();
        showToast("Service deleted successfully.", "success");
      } catch (error) {
        closeConfirmModal();
        showToast(error.message || "Unable to delete the service.", "error");
      }
    }
  });
}

async function saveService(event, id = "") {
  event.preventDefault();
  const form = event.target;
  if (form.dataset.saving === "1") return;
  syncServiceCategorySections(form);
  const errorBox = $("#serviceFormError");
  const saveButton = $("#serviceSaveBtn");
  const originalSaveHtml = saveButton?.innerHTML || "";
  const showFormError = (message) => {
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.hidden = false;
  };
  if (errorBox) {
    errorBox.textContent = "";
    errorBox.hidden = true;
  }
  const data = new FormData(form);
  data.set("is_customizable", form.elements.is_customizable?.checked ? "1" : "0");
  data.set("ai_builder_enabled", form.elements.ai_builder_enabled?.checked ? "1" : "0");
  const canEditScheduling = ["owner", "admin"].includes(
    normalize(appState.adminUser?.role)
  );
  if (canEditScheduling) {
    const preparationText = String(data.get("preparation_minutes") || "").trim();
    const setupText = String(data.get("setup_minutes") || "").trim();
    if (Boolean(preparationText) !== Boolean(setupText)) {
      const message = "Preparation and setup time must both be configured or both left blank.";
      showFormError(message);
      showToast(message, "error");
      form.querySelector("[data-service-scheduling-configuration]")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    data.set("service_team_id", String(form.elements.service_team_id?.value || ""));
  } else {
    data.delete("service_team_id");
    data.delete("preparation_minutes");
    data.delete("setup_minutes");
  }
  const allEvents = Boolean(form.querySelector("[data-service-all-events]")?.checked);
  const eventTypes = [...form.querySelectorAll('[name="service_event_type"]:checked')].map(input => input.value);
  data.set("applies_to_all_events", allEvents ? "1" : "0");
  data.set("event_types", JSON.stringify(allEvents ? [] : eventTypes));
  if (!allEvents && !eventTypes.length) {
    const message = "Select at least one event type or make this Service available for all events.";
    const inlineError = form.querySelector("[data-service-event-error]");
    if (inlineError) { inlineError.textContent = message; inlineError.hidden = false; }
    showFormError(message);
    form.querySelector("[data-service-event-availability]")?.scrollIntoView({ behavior: "smooth", block: "center" });
    showToast(message, "error");
    return;
  }
  if (appState.serviceRemoveImage) data.set("remove_image", "1");
  const isCatering = normalizeAdminServiceCategory(data.get("category")) === "Catering";
  const priceText = String(data.get("price") || "").trim();
  const minText = String(data.get("min_pax") || "").trim();
  const maxText = String(data.get("max_pax") || "").trim();
  const dishesText = String(data.get("dishes_included") || "").trim();
  const min = Number(data.get("min_pax") || 0);
  const max = Number(data.get("max_pax") || 0);
  const dishes = Number(data.get("dishes_included") || 0);
  const price = Number(data.get("price") || 0);
  const isPhotography = isPhotographyService(data.get("category"));
  const isHost = isHostService(data.get("category"));
  const isClown = isClownMagicianService(data.get("category"));
  const operatorConfig = operatorCategoryConfig(data.get("category"));
  if (isHost) {
    const hostSoundArrangement = hostPolicyValue(data, "equipment_notes");
    const hostMaterials = hostPolicyValue(data, "equipment_notes_materials");
    const hostEquipmentNotes = [hostSoundArrangement ? `Sound: ${hostSoundArrangement}` : "", hostMaterials ? `Materials: ${hostMaterials}` : ""].filter(Boolean).join("\n");
    const canonicalDuration = hostNumericValue(data, "canonical_duration_hours");
    const legacyMinimum = data.get("legacy_min_coverage_hours") === "" ? null : Number(data.get("legacy_min_coverage_hours"));
    const hostDetails = { min_coverage_hours: canonicalDuration == null ? null : Number.isFinite(legacyMinimum) ? Math.min(legacyMinimum, canonicalDuration) : canonicalDuration, max_coverage_hours: canonicalDuration, personnel_count: hostNumericValue(data, "personnel_count"), max_audience: hostNumericValue(data, "max_audience"), program_assistance_included: form.elements.host_program_assistance_included?.checked ? 1 : 0, sound_system_required: form.elements.host_sound_system_required?.checked ? 1 : 0, overtime_rate: data.get("host_overtime_rate") === "" ? null : Number(data.get("host_overtime_rate")), location_limit: hostPolicyValue(data, "location_limit"), transportation_policy: hostPolicyValue(data, "transportation_policy"), venue_requirements: hostPolicyValue(data, "venue_requirements"), equipment_notes: hostEquipmentNotes, requires_reference_image: 0, reference_image_label: data.get("host_reference_image_label") || "Optional Program Flow or Event Reference", reference_image_help_text: data.get("host_reference_image_help_text") || "Upload an optional program flow image or event reference when it helps the Host / Emcee prepare." };
    const groups = collectStructuredOptionGroups($(".host-fields", form));
    const hostValidationError = validateHostServiceForm(groups, hostDetails, data.get("status"));
    if (hostValidationError) {
      const hostingStylesGroup = $all("[data-structured-group]").find(group => normalize($(".structured-group-name", group)?.value) === "hosting styles");
      const hasActiveHostingStyle = [...(hostingStylesGroup?.querySelectorAll("[data-structured-option]") || [])].some(option => $(".structured-option-status", option)?.value === "active" && $(".structured-option-name", option)?.value.trim());
      const missingHostingStyle = hostValidationError === "Hosting Styles must have at least one active available style." && !hasActiveHostingStyle;
      const message = missingHostingStyle ? "Choose at least one active Hosting Style." : hostValidationError;
      showFormError(message);
      const inlineHostError = hostingStylesGroup?.querySelector("[data-host-group-validation-error]");
      if (inlineHostError) { inlineHostError.textContent = message; inlineHostError.hidden = !missingHostingStyle; }
      hostingStylesGroup?.classList.toggle("has-validation-error", missingHostingStyle);
      if (missingHostingStyle) { hostingStylesGroup?.scrollIntoView({ behavior: "smooth", block: "center" }); hostingStylesGroup?.querySelector("[data-host-option-preset-value], [data-add-structured-option]")?.focus(); }
      else errorBox?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast(message, "error");
      return;
    }
    $all("[data-structured-group]", $(".host-fields", form)).forEach(group => { group.classList.remove("has-validation-error"); group.querySelector("[data-host-group-validation-error]")?.toggleAttribute("hidden", true); });
    data.set("structured_details", JSON.stringify(hostDetails)); data.set("option_groups", JSON.stringify(groups));
    data.set("customer_options_schema", JSON.stringify({}));
  } else if (isClown) {
    const configuration = collectClownServiceConfiguration(form, data);
    const clownValidationError = validateClownServiceForm(configuration);
    if (clownValidationError) {
      showFormError(clownValidationError);
      errorBox?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast(clownValidationError, "error");
      return;
    }
    data.set("structured_details", JSON.stringify(configuration.structuredDetails));
    data.set("option_groups", JSON.stringify(configuration.groups));
    data.set("customer_options_schema", JSON.stringify(configuration.schema));
  } else if (operatorConfig) {
    const category = normalizeAdminServiceCategory(data.get("category"));
    const configuration = collectOperatorServiceConfiguration(form, data, category);
    const operatorValidation = validateOperatorServiceForm(configuration, category, form);
    if (operatorValidation) {
      showFormError(operatorValidation.message);
      operatorValidation.field?.scrollIntoView({ behavior: "smooth", block: "center" });
      operatorValidation.field?.focus();
      if (!operatorValidation.field) errorBox?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast(operatorValidation.message, "error");
      return;
    }
    data.set("structured_details", JSON.stringify(configuration.structuredDetails));
    data.set("option_groups", JSON.stringify(configuration.groups));
    data.set("customer_options_schema", JSON.stringify(configuration.schema));
  } else {
    data.set("structured_details", JSON.stringify({}));
    data.set("option_groups", JSON.stringify([]));
    data.set("customer_options_schema", JSON.stringify({}));
  }
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(priceText)) return showToast("Base price must use numbers only, with up to 2 decimal places.", "error");
  if (price <= 0 || price > 999999) return showToast("Base price must be between 1 and 999,999 only.", "error");
  if (minText && !/^\d+$/.test(minText)) return showToast("Minimum pax must be a whole number only.", "error");
  if (maxText && !/^\d+$/.test(maxText)) return showToast("Maximum pax must be a whole number only.", "error");
  if (dishesText && !/^\d+$/.test(dishesText)) return showToast("Number of dishes must be a whole number only.", "error");
  if (min && (min < 1 || min > 120)) return showToast("Minimum pax must be between 1 and 120 only.", "error");
  if (max && (max < 1 || max > 120)) return showToast("Maximum pax must be between 1 and 120 only.", "error");
  if (min && max && min > max) return showToast("Minimum pax should not be greater than maximum pax.", "error");
  if (dishes < 0) return showToast("Number of dishes should not be negative.", "error");
  if (isPhotography) {
    const photo = collectPhotographyServicePayload();
    const namedDeliverables = photo.deliverables.filter(row => row.deliverable_name);
    const hasBlankActiveDeliverable = photo.deliverables.some(row => row.status === "active" && !row.deliverable_name);
    const ranges = [["coverage hours", photo.min_coverage_hours, photo.max_coverage_hours], ["edited photos", photo.edited_photos_min, photo.edited_photos_max], ["highlight video duration", photo.highlight_video_minutes_min, photo.highlight_video_minutes_max], ["delivery time", photo.turnaround_days_min, photo.turnaround_days_max]];
    const belowMinimum = [["coverage hours", photo.min_coverage_hours, photo.max_coverage_hours], ["highlight video duration", photo.highlight_video_minutes_min, photo.highlight_video_minutes_max], ["delivery time", photo.turnaround_days_min, photo.turnaround_days_max]].some(([, minValue, maxValue]) => [minValue, maxValue].some(value => value !== null && value < 1));
    const invalidRange = ranges.find(([label, minValue, maxValue]) => minValue !== null && maxValue !== null && minValue > maxValue);
    const namedCoverageTypes = photo.coverageTypes.filter(row => row.coverage_name);
    const duplicateCoverage = new Set(namedCoverageTypes.map(row => normalize(row.coverage_name))).size !== namedCoverageTypes.length;
    const duplicateDeliverable = new Set(namedDeliverables.map(row => normalize(row.deliverable_name))).size !== namedDeliverables.length;
    const hasActiveDeliverable = namedDeliverables.some(row => row.status === "active");
    const invalidAddonPrice = namedDeliverables.some(row => row.is_optional_addon && (row.addon_price === null || !Number.isFinite(row.addon_price) || row.addon_price < 0));
    const message = belowMinimum ? "Coverage, highlight duration, and delivery-time values must be at least 1." : invalidRange ? `Minimum ${invalidRange[0]} cannot exceed maximum.` : duplicateCoverage ? "Coverage type names must be unique." : duplicateDeliverable ? "Deliverable names must be unique." : photo.coverageTypes.filter(row => row.status === "active" && row.coverage_name).length === 0 ? "Add at least one named active coverage type." : hasBlankActiveDeliverable || !hasActiveDeliverable ? "Add at least one named active deliverable under the Deliverables section." : invalidAddonPrice ? "Optional deliverables need a non-negative add-on price." : "";
    if (message) { showFormError(message); if (hasBlankActiveDeliverable || !hasActiveDeliverable || invalidAddonPrice) focusPhotographyDeliverablesError(); else errorBox?.scrollIntoView({ behavior: "smooth", block: "nearest" }); showToast(message, "error"); return; }
    photo.deliverables = namedDeliverables;
    clearPhotographyDeliverablesError();
    data.set("photography_details", JSON.stringify(photo));
    data.set("coverage_types", JSON.stringify(photo.coverageTypes));
    data.set("deliverables", JSON.stringify(photo.deliverables));
  } else {
    data.set("photography_details", JSON.stringify({}));
    data.set("coverage_types", JSON.stringify([]));
    data.set("deliverables", JSON.stringify([]));
  }
  if (isCatering) {
    const inclusions = collectCateringInclusions(form);
    if (inclusions.error) return showToast(inclusions.error, "error");
    data.set("included_staff_materials", inclusions.value || inclusions.legacyNote || JSON.stringify({ version: 1, staff: [], materials: [] }));
    const servingStyles = collectServiceServingStyles();
    const categoryRules = collectDishCategoryRules(form);
    const dishRows = collectServiceDishRows(data);
    const availableDishCount = dishRows.filter(dish => dish.status === "available").length;
    const dishNames = dishRows.map(dish => `${normalize(dish.dish_category)}\u0000${normalize(dish.dish_name)}`).filter(Boolean);
    const categoryNames = categoryRules.map(rule => normalize(rule.category_name)).filter(Boolean);
    const configuredCategories = new Set(categoryNames);
    const activeCategories = new Set(categoryRules.filter(rule => rule.status === "active").map(rule => normalize(rule.category_name)));
    if (!servingStyles.some(style => style.status === "active")) return showToast("Add at least one active serving style.", "error");
    if (!categoryRules.length) return showToast("Add at least one menu category.", "error");
    if (categoryRules.some(rule => !rule.category_name)) return showToast("Every menu category must have a name.", "error");
    if (new Set(categoryNames).size !== categoryNames.length) return showToast("Menu category names must be unique.", "error");
    if (categoryRules.some(rule => !Number.isInteger(rule.min_choices) || rule.min_choices < 0 || !Number.isInteger(rule.max_choices) || rule.max_choices < 1 || rule.max_choices < rule.min_choices)) return showToast("Each menu category needs valid minimum and maximum choice limits.", "error");
    if (categoryRules.some(rule => !Number.isInteger(rule.sort_order) || rule.sort_order < 0)) return showToast("Category positions must be non-negative whole numbers.", "error");
    if (categoryRules.some(rule => rule.is_required && rule.min_choices < 1)) return showToast("Required menu categories need at least one minimum choice.", "error");
    if (!availableDishCount) return showToast("Add at least one available dish.", "error");
    if (dishRows.some(dish => !dish.dish_name)) return showToast("Every dish must have a name.", "error");
    if (dishRows.some(dish => !Number.isInteger(dish.sort_order) || dish.sort_order < 0)) return showToast("Dish positions must be non-negative whole numbers.", "error");
    if (dishRows.some(dish => !configuredCategories.has(normalize(dish.dish_category)))) return showToast("Every dish must use a configured menu category.", "error");
    if (dishRows.some(dish => dish.status === "available" && !activeCategories.has(normalize(dish.dish_category)))) return showToast("Available dishes must belong to an active menu category.", "error");
    if (new Set(dishNames).size !== dishNames.length) return showToast("Dish names must be unique within each menu category.", "error");
    data.set("serving_styles", JSON.stringify(servingStyles));
    data.set("dish_category_rules", JSON.stringify(categoryRules));
    data.set("dishes", JSON.stringify(dishRows));
    data.set("serving_style", servingStyles[0]?.style_name || "");
    data.set("menu_inclusions", dishRows.map(dish => dish.dish_name).filter(Boolean).join("\n"));
  } else {
    data.set("serving_styles", JSON.stringify([]));
    data.set("dish_category_rules", JSON.stringify([]));
    data.set("dishes", JSON.stringify([]));
  }
  try {
    form.dataset.saving = "1";
    if (saveButton) {
      saveButton.disabled = true;
      saveButton.textContent = "Saving...";
    }
    const existing = id ? findById(appState.data.services, id) : null;
    let url = id ? `/api/services/${encodeURIComponent(id)}` : API.services;
    if (existing && firstValue(existing, ["source"], "") === "inventory") {
      data.set("item_name", data.get("service_name"));
      data.set("item_type", "service");
      data.set("quantity", firstValue(existing, ["quantity"], 1));
      url = `/api/inventory/${encodeURIComponent(id)}`;
    }
    const response = await apiFetch(url, {
      method: id ? "PUT" : "POST",
      credentials: "same-origin",
      headers: { "Accept": "application/json" },
      body: data
    });
    const contentType = response.headers.get("content-type") || "";
    const result = contentType.includes("application/json")
      ? await response.json()
      : { message: await response.text() };

    if (!response.ok) {
      throw new Error(result.message || result.error || "Unable to save service.");
    }

    showToast(id ? "Service updated successfully." : "Service added successfully.", "success");
    appState.serviceRemoveImage = false;
    clearServiceDishObjectUrls();
    closeManagementModal();
    try {
      await loadInventoryAndServices();
    } catch (refreshError) {
      showToast("Service was saved, but the services list could not be refreshed.", "error");
    }
  } catch (error) {
    const message = error.message || "Unable to save service.";
    showFormError(message);
    showToast(message, "error");
  } finally {
    delete form.dataset.saving;
    if (saveButton) {
      saveButton.disabled = false;
      saveButton.innerHTML = originalSaveHtml;
    }
  }
}

function renderServices() {
  const services = appState.data.services;
  populateSelect("serviceCategoryFilter", services.map((s) => displayCategory(firstValue(s, ["category", "cat", "service_category"]))), "All Categories");
  populateSelect("serviceStatusFilter", services.map((s) => firstValue(s, ["status"])), "All Statuses");
  populateSelect("servicePricingFilter", services.map((s) => firstValue(s, ["price_unit", "pricing_type", "unit"])), "All Pricing");

  setText("serviceTotal", formatCount(services.length));
  setText("serviceActive", formatCount(services.filter((s) => normalize(firstValue(s, ["status"], "active")) === "active").length));
  setText("serviceCustomizable", formatCount(services.filter(isCustomizable).length));
  const most = mostCommon(appState.data.requests.flatMap((r) => String(firstValue(r, ["requested_items", "requested_services", "item_name"], "")).split(/,|\n/).map((x) => x.trim()).filter(Boolean)));
  setText("serviceMostRequested", most?.label || "—");
  setText("serviceMostRequestedSub", most ? `Requested ${most.count} times from custom requests` : "No request data yet");

  const categoryFilter = $("#serviceCategoryFilter")?.value || "";
  const statusFilter = $("#serviceStatusFilter")?.value || "";
  const priceFilter = $("#servicePricingFilter")?.value || "";
  const customFilter = $("#serviceCustomFilter")?.value || "";
  const query = $("#serviceSearch")?.value || "";
  const filtered = services.filter((s) => {
    const custom = isCustomizable(s);
    if (!filterValueMatches(displayCategory(firstValue(s, ["category", "cat", "service_category"])), categoryFilter)) return false;
    if (!filterValueMatches(firstValue(s, ["status"]), statusFilter)) return false;
    if (!filterValueMatches(firstValue(s, ["price_unit", "pricing_type", "unit"]), priceFilter)) return false;
    if (customFilter === "yes" && !custom) return false;
    if (customFilter === "no" && custom) return false;
    return textMatches({ ...s, normalized_category: displayCategory(firstValue(s, ["category", "cat", "service_category"])) }, query, ["name", "item_name", "service_name", "category", "service_category", "normalized_category", "description", "price_unit", "status", "inclusions", "details", "menu_inclusions", "included_staff_materials"]);
  });

  const body = $("#servicesBody");
  if (!body) return;
  const serviceEmptyState = appState.loadErrors[API.services] && appState.loadErrors[API.inventory]
    ? "error"
    : services.length
      ? "filtered"
      : "empty";
  body.innerHTML = filtered.length ? filtered.map((s) => {
    const name = firstValue(s, ["service_name", "item_name", "name"], "Service");
    const price = Number(firstValue(s, ["price", "rate", "amount"], 0));
    const unit = firstValue(s, ["price_unit", "pricing_type", "unit"], "per event");
    const details = firstValue(s, ["inclusions", "details", "description", "menu_inclusions"], "—");
    return `<tr>
      <td><div class="item-cell">${imageThumb(s)}<div><strong>${esc(name)}</strong><small>${esc(firstValue(s, ["short_description", "subtitle"], ""))}</small></div></div></td>
      <td>${esc(displayCategory(firstValue(s, ["category", "cat", "service_category"], "Others")))}</td>
      <td>${formatPeso(price)} ${esc(unit)}</td>
      <td>${esc(details)}</td>
      <td>${boolLabel(firstValue(s, ["is_customizable", "customizable"], false))}</td>
      <td>${badge(firstValue(s, ["status"], "active"))}</td>
      <td><div class="row-actions"><button class="row-action" type="button" data-service-view="${esc(firstValue(s, ["id", "service_id"], ""))}">View</button><button class="row-action" type="button" data-service-edit="${esc(firstValue(s, ["id", "service_id"], ""))}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(7, "services", serviceEmptyState);
}

function mostCommon(items) {
  const map = new Map();
  items.forEach((item) => map.set(item, (map.get(item) || 0) + 1));
  const sorted = Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  return sorted.length ? { label: sorted[0][0], count: sorted[0][1] } : null;
}
