// Operational package management
// Classic script: consumes the shared appState and central operational helpers.

const packageImageObjectUrls = new Map();
const packageImageThumbnailTasks = new Map();
const PACKAGE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const PACKAGE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const PACKAGE_IMAGE_MAX_FILES = 10;
const PACKAGE_IMAGE_THUMBNAIL_SIZE = 160;

let packageImagePreviewRenderVersion = 0;
let packageImagePickerScrollTop = 0;

function packageEventTypes(pkg = {}) {
  return asArray(firstValue(pkg, ["event_types"], [])).map(value => String(value || "").trim()).filter(Boolean);
}

function packageAppliesToAllEvents(pkg = {}) {
  return isEnabledFlag(firstValue(pkg, ["applies_to_all_events"], 0));
}

function packageEventTypeSummary(pkg = {}, visibleLimit = 3) {
  if (packageAppliesToAllEvents(pkg)) return "All Events";
  const eventTypes = packageEventTypes(pkg);
  if (!eventTypes.length) return "No suitable events";
  const shown = eventTypes.slice(0, visibleLimit);
  return `${shown.join(", ")}${eventTypes.length > shown.length ? ` +${eventTypes.length - shown.length}` : ""}`;
}

function selectedPackageEventTypes() {
  return $all('#pkgEventTypeOptions input[name="event_types"]:checked').map(input => input.value);
}

function setPackageEventTypesError(message = "") {
  const error = $("#pkgEventTypesError");
  if (!error) return;
  error.textContent = message;
  error.hidden = !message;
}

function syncPackageEventTypeControls({ clearRestricted = false } = {}) {
  const allEvents = Boolean($("#pkgAllEventTypes")?.checked);
  $all('#pkgEventTypeOptions input[name="event_types"]').forEach(input => {
    if (allEvents && clearRestricted) input.checked = false;
    input.disabled = allEvents;
  });
  $("#pkgEventTypeOptions")?.setAttribute("aria-disabled", allEvents ? "true" : "false");
  $("#pkgEventTypesRequiredMarker")?.toggleAttribute("hidden", allEvents);
  setPackageEventTypesError("");
}

function packageItemName(item) {
  return firstValue(item, ["item_name", "name", "inventory_name", "service_name"], "Unnamed item");
}

function packageItemId(item) {
  return firstValue(item, ["id", "inventory_id", "service_id"], "");
}

function packageOptionMarkup(items, selectedId = "") {
  const options = items.map((item) => {
    const id = String(packageItemId(item));
    const name = packageItemName(item);
    const category = displayCategory(firstValue(item, ["category", "cat", "service_category"], ""));
    const status = firstValue(item, ["status"], "active");
    const selected = id && id === String(selectedId) ? " selected" : "";
    return `<option value="${esc(id)}"${selected}>${esc(name)}${category ? ` - ${esc(category)}` : ""}${status ? ` (${esc(status)})` : ""}</option>`;
  }).join("");
  return `<option value="">Select one</option>${options}`;
}

function packageImageFileSignature(file) {
  return [
    String(file?.name || ""),
    Number(file?.size || 0),
    Number(file?.lastModified || 0),
    String(file?.type || "")
  ].join(":");
}

function validatePackageImageSelection(files = []) {
  const selectedSignatures = new Set(appState.packageImageFiles.map(packageImageFileSignature));
  const acceptedFiles = [];
  let hasUnsupportedType = false;
  let hasOversizedFile = false;
  let exceedsMaximum = false;
  let hasDuplicate = false;

  files.forEach((file) => {
    if (!PACKAGE_IMAGE_TYPES.has(String(file.type || "").toLowerCase())) {
      hasUnsupportedType = true;
      return;
    }
    if (Number(file.size || 0) > PACKAGE_IMAGE_MAX_BYTES) {
      hasOversizedFile = true;
      return;
    }

    const signature = packageImageFileSignature(file);
    if (selectedSignatures.has(signature)) {
      hasDuplicate = true;
      return;
    }
    if (appState.packageImageFiles.length + acceptedFiles.length >= PACKAGE_IMAGE_MAX_FILES) {
      exceedsMaximum = true;
      return;
    }

    selectedSignatures.add(signature);
    acceptedFiles.push(file);
  });

  const validationMessages = [];
  if (hasUnsupportedType) {
    validationMessages.push("Unsupported files were skipped. Use JPEG, PNG, WebP, or GIF images.");
  }
  if (hasOversizedFile) validationMessages.push("Images larger than 5 MB were skipped.");
  if (exceedsMaximum) validationMessages.push("You can select up to 10 new package images.");
  if (hasDuplicate) validationMessages.push("Images already selected were skipped.");

  return { acceptedFiles, validationMessages };
}

function syncPackageImagePickerState() {
  const selectedCount = appState.packageImageFiles.length;
  const pickerButton = document.getElementById("pkgImagePickerButton");
  const pickerLabel = document.getElementById("pkgImagePickerLabel");

  if (pickerLabel) {
    pickerLabel.textContent = selectedCount >= PACKAGE_IMAGE_MAX_FILES
      ? "Maximum images selected"
      : selectedCount > 0
        ? "Add more images"
        : "Add package images";
  }
  if (pickerButton) pickerButton.disabled = selectedCount >= PACKAGE_IMAGE_MAX_FILES;
}

function restorePackageImagePickerPosition() {
  requestAnimationFrame(() => {
    const modal = document.getElementById("packageModal");
    const panel = modal?.querySelector(".package-modal-panel");
    const form = document.getElementById("packageForm");
    const pickerButton = document.getElementById("pkgImagePickerButton");

    if (modal) {
      modal.scrollTop = 0;
      modal.scrollLeft = 0;
    }
    if (panel) {
      panel.scrollTop = 0;
      panel.scrollLeft = 0;
    }
    if (form) {
      const maxScrollTop = Math.max(0, form.scrollHeight - form.clientHeight);
      form.scrollTop = Math.min(packageImagePickerScrollTop, maxScrollTop);
    }

    pickerButton?.focus({ preventScroll: true });
  });
}

function packageImagePath(image) {
  return firstValue(image, ["image_path", "image", "url"], "");
}

function clearPackageImageObjectUrls(files = null) {
  const targets = files ? new Set(files) : null;
  Array.from(packageImageObjectUrls.entries()).forEach(([file, url]) => {
    if (!targets || targets.has(file)) {
      URL.revokeObjectURL(url);
      packageImageObjectUrls.delete(file);
    }
  });
}

async function createPackageImageThumbnailBlob(file) {
  if (typeof createImageBitmap !== "function") {
    throw new Error("Image thumbnail decoding is unavailable.");
  }

  const bitmap = await createImageBitmap(file);
  try {
    const sourceWidth = Number(bitmap.width || 0);
    const sourceHeight = Number(bitmap.height || 0);
    if (!sourceWidth || !sourceHeight) throw new Error("The selected image has invalid dimensions.");

    const scale = Math.min(
      1,
      PACKAGE_IMAGE_THUMBNAIL_SIZE / sourceWidth,
      PACKAGE_IMAGE_THUMBNAIL_SIZE / sourceHeight
    );
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("The image thumbnail canvas is unavailable.");
    context.drawImage(bitmap, 0, 0, width, height);

    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error("The image thumbnail could not be created.")),
        "image/webp",
        0.82
      );
    });
  } finally {
    bitmap.close();
  }
}

function getPackageImageThumbnailBlob(file) {
  const existingTask = packageImageThumbnailTasks.get(file);
  if (existingTask) return existingTask;

  const task = createPackageImageThumbnailBlob(file);
  packageImageThumbnailTasks.set(file, task);
  task.then(
    () => {
      if (packageImageThumbnailTasks.get(file) === task) packageImageThumbnailTasks.delete(file);
    },
    () => {
      if (packageImageThumbnailTasks.get(file) === task) packageImageThumbnailTasks.delete(file);
    }
  );
  return task;
}

async function hydratePackageImageThumbnail(file, index, renderVersion) {
  try {
    const thumbnailBlob = await getPackageImageThumbnailBlob(file);
    if (
      renderVersion !== packageImagePreviewRenderVersion
      || appState.packageImageFiles[index] !== file
      || !$("#packageModal")?.classList.contains("is-open")
    ) {
      return;
    }

    const thumbnailUrl = URL.createObjectURL(thumbnailBlob);
    if (
      renderVersion !== packageImagePreviewRenderVersion
      || appState.packageImageFiles[index] !== file
    ) {
      URL.revokeObjectURL(thumbnailUrl);
      return;
    }

    const previousUrl = packageImageObjectUrls.get(file);
    if (previousUrl && previousUrl !== thumbnailUrl) URL.revokeObjectURL(previousUrl);
    packageImageObjectUrls.set(file, thumbnailUrl);

    const thumbnail = document.querySelector(
      `#pkgImagePreview [data-package-thumbnail-index="${index}"]`
    );
    if (!thumbnail || appState.packageImageFiles[index] !== file) {
      clearPackageImageObjectUrls([file]);
      return;
    }

    const image = document.createElement("img");
    image.src = thumbnailUrl;
    image.alt = "";
    thumbnail.replaceChildren(image);
    thumbnail.classList.remove("is-placeholder");
  } catch (error) {
    if (DEBUG) console.warn("Package image thumbnail generation failed:", error);
  }
}

function packageVariantTypeOptions(selected = "") {
  const current = normalize(selected || "color_size");
  return [
    ["color_size", "Color / Size"],
    ["color", "Color only"],
    ["size", "Size only"],
    ["design", "Design / Theme"],
    ["custom", "Custom choice"]
  ].map(([value, label]) => `<option value="${value}"${current === value ? " selected" : ""}>${label}</option>`).join("");
}

function addPackageInventoryRow(row = {}) {
  const box = $("#pkgInventoryRows");
  if (!box) return;
  const itemId = firstValue(row, ["inventory_id", "id"], "");
  const qty = Number(firstValue(row, ["qty", "qty_needed", "quantity"], 1)) || 1;
  const requiresVariant = truthyPackageFlag(row, ["requires_variant_selection", "requires_variant"]);
  const requiresReference = truthyPackageFlag(row, ["requires_reference_image", "requires_reference"]);
  const referenceLabel = firstValue(row, ["reference_image_label"], "Reference image");
  const referenceHelp = firstValue(row, ["reference_image_help_text"], "");
  const el = document.createElement("div");
  el.className = "package-combo-row";
  el.innerHTML = `
    <label>Inventory Item<select class="pkg-inventory-select" required>${packageOptionMarkup(appState.data.inventory, itemId)}</select></label>
    <label>Quantity<input type="number" class="pkg-inventory-qty" min="1" step="1" value="${esc(qty)}" required></label>
    <span class="included-chip">Included</span>
    <button type="button" class="row-action danger" data-remove-package-row><span class="material-symbols-rounded">close</span>Remove</button>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-item-requires-variant" ${requiresVariant ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses variant</span></label>
    <label>Variant Type<select class="pkg-item-variant-type">${packageVariantTypeOptions(firstValue(row, ["variant_type"], ""))}</select></label>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-item-requires-reference" ${requiresReference ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Reference image required</span></label>
    <label class="wide">Reference Label<input type="text" class="pkg-item-reference-label" value="${esc(referenceLabel)}" placeholder="Reference image"></label>
    <label class="wide">Customer Help Text<textarea class="pkg-item-reference-help" rows="2" placeholder="Tell customers what image to upload.">${esc(referenceHelp)}</textarea></label>
  `;
  box.appendChild(el);
  syncAdminRequiredFields(el);
}

function serviceByPackageRow(row) {
  const id = $(".pkg-service-select", row)?.value || "";
  return appState.data.services.find((entry) => String(packageItemId(entry)) === String(id));
}

function renderPackagePhotographyConfig(row, saved = {}) {
  const service = serviceByPackageRow(row);
  const box = $(".pkg-service-photography-config", row);
  if (!box) return;
  if (!service || !isPhotographyService(service)) { box.innerHTML = ""; box.hidden = true; return; }
  const coverage = asArray(firstValue(service, ["coverage_types"], [])).filter(item => firstValue(item, ["status"], "active") === "active");
  const deliverables = asArray(firstValue(service, ["deliverables"], [])).filter(item => firstValue(item, ["status"], "active") === "active");
  const allowedCoverage = new Set(asArray(firstValue(saved, ["allowed_coverage_type_ids"], [])).map(String));
  const allowedDeliverables = new Set(asArray(firstValue(saved, ["allowed_deliverables"], [])).map(item => String(item.id || item.deliverable_id)));
  box.hidden = false;
  box.innerHTML = `<div class="package-photography-config"><div class="section-title-row"><h5>Photography & Video Configuration</h5></div>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-photo-requires-coverage" ${truthyPackageFlag(saved, ["requires_coverage_type_selection"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses coverage type</span></label>
    <div class="package-allowed-grid">${coverage.map(item => `<label class="package-allowed-card"><input type="checkbox" class="pkg-photo-coverage" value="${esc(firstValue(item,["id"],""))}" ${allowedCoverage.size ? allowedCoverage.has(String(firstValue(item,["id"],""))) ? "checked" : "" : "checked"}><span><strong>${esc(firstValue(item,["coverage_name"],"Coverage"))}</strong></span></label>`).join("") || `<p class="muted-text">No active coverage types.</p>`}</div>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-photo-requires-duration" ${truthyPackageFlag(saved, ["requires_duration_selection"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses duration</span></label>
    <div class="management-form-grid"><label>Minimum Allowed Hours<input type="number" class="pkg-photo-min-hours" min="0" value="${esc(firstValue(saved,["min_allowed_hours"], firstValue(service,["min_coverage_hours"],"")))}"></label><label>Maximum Allowed Hours<input type="number" class="pkg-photo-max-hours" min="0" value="${esc(firstValue(saved,["max_allowed_hours"], firstValue(service,["max_coverage_hours"],"")))}"></label><label>Default Included Hours<input type="number" class="pkg-photo-default-hours" min="0" value="${esc(firstValue(saved,["default_included_hours"], firstValue(service,["min_coverage_hours"],"")))}"></label></div>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-photo-requires-deliverables" ${truthyPackageFlag(saved, ["requires_deliverable_selection"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses deliverables</span></label>
    <label>Required Deliverables<input type="number" class="pkg-photo-deliverables-required" min="0" value="${esc(firstValue(saved,["deliverables_required"],""))}"></label>
    <div class="package-allowed-grid">${deliverables.map(item => { const id=String(firstValue(item,["id"],"")); const savedItem=asArray(firstValue(saved,["allowed_deliverables"],[])).find(entry=>String(entry.id||entry.deliverable_id)===id)||{}; return `<label class="package-allowed-card"><input type="checkbox" class="pkg-photo-deliverable" value="${esc(id)}" ${allowedDeliverables.size ? allowedDeliverables.has(id) ? "checked" : "" : "checked"}><span><strong>${esc(firstValue(item,["deliverable_name"],"Deliverable"))}</strong><small>${firstValue(savedItem,["is_optional_addon"],firstValue(item,["is_optional_addon"],false)) ? "Optional add-on" : "Included"}</small></span><input type="number" class="pkg-photo-addon-override" data-deliverable-id="${esc(id)}" min="0" placeholder="Add-on price" value="${esc(firstValue(savedItem,["addon_price_override"],""))}"></label>`; }).join("") || `<p class="muted-text">No active deliverables.</p>`}</div>
  </div>`;
}

function renderPackageCateringConfig(row, saved = {}) {
  const service = serviceByPackageRow(row);
  const box = $(".pkg-service-catering-config", row);
  if (!box) return;
  if (!service || normalizeAdminServiceCategory(firstValue(service, ["category"], "")) !== "Catering") {
    box.innerHTML = "";
    box.hidden = true;
    return;
  }
  const dishes = asArray(firstValue(service, ["dishes"], []));
  const styles = asArray(firstValue(service, ["serving_styles"], []));
  const requiresDishes = truthyPackageFlag(saved, ["requires_catering_dish_selection", "requires_dish_selection"]);
  const requiresStyle = truthyPackageFlag(saved, ["requires_serving_style_selection"]);
  const selectedDishIds = new Set(asArray(firstValue(saved, ["allowed_dish_ids"], [])).map(String));
  const savedDishes = new Map(asArray(firstValue(saved, ["allowed_dishes"], [])).map(item => [String(item.dish_id || item.id), item]));
  const selectedStyleIds = new Set(asArray(firstValue(saved, ["allowed_serving_style_ids"], [])).map(String));
  const ruleMode = firstValue(saved, ["dish_rule_mode"], "inherit") === "override" ? "override" : "inherit";
  const packageRules = asArray(firstValue(saved, ["package_dish_category_rules"], []));
  const serviceRules = asArray(firstValue(service, ["dish_category_rules"], []));
  box.hidden = false;
  box.innerHTML = `
    <div class="package-catering-config">
      <div class="section-title-row"><h5>Catering Configuration</h5></div>
      <label>Catering Menu Rules<select class="pkg-dish-rule-mode"><option value="inherit"${ruleMode === "inherit" ? " selected" : ""}>Use Service Rules</option><option value="override"${ruleMode === "override" ? " selected" : ""}>Use Package-Specific Rules</option></select></label>
      <div class="pkg-catering-inherited-rules"${ruleMode === "inherit" ? "" : " hidden"}><p class="field-help">This package uses the Catering service's active menu category rules.</p>${serviceRules.filter(rule => firstValue(rule, ["status"], "active") === "active").map(rule => `<span class="included-chip">${esc(firstValue(rule, ["category_name"], "Category"))}: ${Number(firstValue(rule, ["min_choices"], 0))}-${Number(firstValue(rule, ["max_choices"], 1))}</span>`).join("") || `<p class="muted-text">No active service rules are configured.</p>`}</div>
      <div class="pkg-catering-override-rules"${ruleMode === "override" ? "" : " hidden"}>
        <div class="service-inline-actions"><button type="button" class="row-action" data-copy-service-dish-rules>Copy Service Rules</button><button type="button" class="row-action" data-add-package-dish-rule><span class="material-symbols-rounded">add</span>Add Rule</button></div>
        <div class="pkg-dish-rule-list">${packageRules.map((rule, index) => renderPackageDishRule(rule, index, serviceRules)).join("") || `<p class="muted-text" data-package-rule-empty>No package-specific menu rules.</p>`}</div>
      </div>
      <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-service-requires-dishes" ${requiresDishes ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses dishes</span></label>
      <label>Dishes Required<input type="number" class="pkg-service-dishes-required" min="0" step="1" value="${esc(firstValue(saved, ["dishes_required"], ""))}" placeholder="0"></label>
      <button type="button" class="row-action" data-select-all-package-dishes>Select All Available Dishes</button>
      <div class="package-option-count" data-package-dish-count>0 selected</div>
      <div class="package-allowed-grid">
        ${dishes.map(dish => {
          const available = firstValue(dish, ["status"], "available") === "available";
          const dishId = String(firstValue(dish, ["id"], ""));
          const savedDish = savedDishes.get(dishId);
          const checked = selectedDishIds.size ? selectedDishIds.has(dishId) : (savedDish ? truthyPackageFlag(savedDish, ["is_available"]) : available);
          return `
            <div class="package-allowed-card ${available ? "" : "is-disabled"}">
              <label class="package-allowed-choice">
                <input type="checkbox" class="pkg-service-allowed-dish" value="${esc(dishId)}" ${checked && available ? "checked" : ""} ${available ? "" : "disabled"}>
                <span class="package-allowed-thumb">${firstValue(dish, ["image"], "") ? `<img src="${esc(firstValue(dish, ["image"], ""))}" alt="">` : `<span class="material-symbols-rounded">restaurant</span>`}</span>
                <span><strong>${esc(firstValue(dish, ["dish_name"], "Dish"))}</strong><small>${esc(firstValue(dish, ["dish_category"], "Uncategorized"))} ${available ? "" : "Unavailable"}</small></span>
              </label>
              <span class="package-dish-price">Additional Price<input type="number" class="pkg-service-dish-price" min="0" step="0.01" value="${esc(firstValue(savedDish || dish, ["additional_price"], 0))}"></span>
            </div>
          `;
        }).join("") || `<p class="muted-text">No dishes available for this service.</p>`}
      </div>
      <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-service-requires-serving-style" ${requiresStyle ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customer chooses serving style</span></label>
      <button type="button" class="row-action" data-select-all-package-styles>Select All Styles</button>
      <div class="package-allowed-grid">
        ${styles.map(style => {
          const active = firstValue(style, ["status"], "active") === "active";
          const checked = selectedStyleIds.size ? selectedStyleIds.has(String(firstValue(style, ["id"], ""))) : active;
          return `
            <label class="package-allowed-card ${active ? "" : "is-disabled"}">
              <input type="checkbox" class="pkg-service-allowed-style" value="${esc(firstValue(style, ["id"], ""))}" ${checked && active ? "checked" : ""} ${active ? "" : "disabled"}>
              <span><strong>${esc(firstValue(style, ["style_name"], "Style"))}</strong><small>${active ? "Active" : "Inactive"}</small></span>
            </label>
          `;
        }).join("") || `<p class="muted-text">No serving styles available for this service.</p>`}
      </div>
    </div>
  `;
  updatePackageDishCount(row);
}

function renderPackageDishRule(rule = {}, index = 0, serviceRules = []) {
  return `<article class="package-dish-rule service-record-card" data-package-dish-rule>
    <label>Category<select class="pkg-dish-rule-name">${dishCategoryOptions(firstValue(rule, ["category_name"], ""), serviceRules)}</select></label>
    <label>Minimum Selection<input type="number" class="pkg-dish-rule-min" min="0" step="1" value="${esc(firstValue(rule, ["min_choices"], 0))}"></label>
    <label>Maximum Selection<input type="number" class="pkg-dish-rule-max" min="1" step="1" value="${esc(firstValue(rule, ["max_choices"], 1))}"></label>
    <label>Status<select class="pkg-dish-rule-status"><option value="active"${firstValue(rule, ["status"], "active") === "active" ? " selected" : ""}>Active</option><option value="inactive"${firstValue(rule, ["status"], "active") === "inactive" ? " selected" : ""}>Inactive</option></select></label>
    <label title="Controls the order shown to customers. Lower numbers appear first.">Category Position<input type="number" class="pkg-dish-rule-sort" min="0" step="1" value="${esc(firstValue(rule, ["sort_order"], index))}"></label>
    <label class="switch-field"><input type="checkbox" class="pkg-dish-rule-required" ${truthyPackageFlag(rule, ["is_required"]) ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customers Must Choose</span></label>
    <button type="button" class="row-action danger" data-remove-package-dish-rule>Remove</button>
  </article>`;
}

function syncPackageDishRuleMode(row) {
  const override = $(".pkg-dish-rule-mode", row)?.value === "override";
  $(".pkg-catering-inherited-rules", row)?.toggleAttribute("hidden", override);
  $(".pkg-catering-override-rules", row)?.toggleAttribute("hidden", !override);
}

function updatePackageDishCount(row) {
  const count = $all(".pkg-service-allowed-dish:checked", row).length;
  const target = $("[data-package-dish-count]", row);
  if (target) target.textContent = `${count} selected`;
}

function addPackageServiceRow(row = {}) {
  const box = $("#pkgServiceRows");
  if (!box) return;
  const serviceId = firstValue(row, ["service_id", "id"], "");
  const qty = Number(firstValue(row, ["qty", "quantity"], 1)) || 1;
  const unit = firstValue(row, ["unit"], "");
  const requiresReference = truthyPackageFlag(row, ["requires_reference_image", "requires_reference"]);
  const referenceLabel = firstValue(row, ["reference_image_label"], "Reference image");
  const referenceHelp = firstValue(row, ["reference_image_help_text"], "");
  const optionsSchema = firstValue(row, ["customer_options_schema"], "");
  const el = document.createElement("div");
  el.className = "package-combo-row service-row";
  el.dataset.packageServiceId = firstValue(row, ["package_service_id"], "");
  el.dataset.originalServiceId = serviceId;
  el.innerHTML = `
    <label>Service<select class="pkg-service-select" required>${packageOptionMarkup(appState.data.services, serviceId)}</select></label>
    <label>Quantity / Unit<input type="text" class="pkg-service-qty" value="${esc(unit || qty)}" placeholder="1 event" required></label>
    <span class="included-chip">Included</span>
    <button type="button" class="row-action danger" data-remove-package-row><span class="material-symbols-rounded">close</span>Remove</button>
    <label class="switch-field package-option-toggle"><input type="checkbox" class="pkg-service-requires-reference" ${requiresReference ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Reference image required</span></label>
    <label class="wide">Reference Label<input type="text" class="pkg-service-reference-label" value="${esc(referenceLabel)}" placeholder="Reference image"></label>
    <label class="wide">Customer Options / Instructions<textarea class="pkg-service-options" rows="2" placeholder="Example: setup color, backdrop notes, preferred dish list.">${esc(optionsSchema || referenceHelp)}</textarea></label>
    <div class="pkg-service-catering-config wide" hidden></div>
    <div class="pkg-service-photography-config wide" hidden></div>
  `;
  box.appendChild(el);
  renderPackageCateringConfig(el, row);
  renderPackagePhotographyConfig(el, row);
  syncAdminRequiredFields(el);
}

function resetPackageForm() {
  $("#packageForm")?.reset();
  syncPackageEventTypeControls();
  clearPackageImageObjectUrls();
  appState.packageImageFiles = [];
  appState.packageExistingImages = [];
  appState.editingPackageId = "";
  const imageInput = $("#pkgImages");
  if (imageInput) imageInput.value = "";
  const title = $("#packageModalTitle");
  if (title) title.textContent = "Add Package";
  const save = $("#pkgSaveBtn");
  if (save) save.innerHTML = `<span class="material-symbols-rounded">save</span>Save Package`;
  const deleteButton = $("#pkgDeleteBtn");
  if (deleteButton) deleteButton.hidden = true;
  const inventoryRows = $("#pkgInventoryRows");
  const serviceRows = $("#pkgServiceRows");
  if (inventoryRows) inventoryRows.innerHTML = "";
  if (serviceRows) serviceRows.innerHTML = "";
  addPackageInventoryRow();
  addPackageServiceRow();
  renderPackageImagePreview();
}

function setPackageModalMode(mode = "add") {
  const title = $("#packageModalTitle");
  const save = $("#pkgSaveBtn");
  const deleteButton = $("#pkgDeleteBtn");
  if (title) title.textContent = mode === "edit" ? "Edit Package" : "Add Package";
  if (save) save.innerHTML = `<span class="material-symbols-rounded">save</span>${mode === "edit" ? "Save Changes" : "Save Package"}`;
  if (deleteButton) deleteButton.hidden = mode !== "edit";
}

function openPackageModal(pkg = null) {
  resetPackageForm();
  if (pkg) {
    appState.editingPackageId = String(firstValue(pkg, ["id", "package_id"], ""));
    appState.packageExistingImages = asArray(firstValue(pkg, ["images", "gallery"], []));
    setPackageModalMode("edit");
    $("#pkgName").value = firstValue(pkg, ["name", "package_name"], "");
    const allEvents = packageAppliesToAllEvents(pkg);
    const selectedEventTypes = new Set(packageEventTypes(pkg));
    $("#pkgAllEventTypes").checked = allEvents;
    $all('#pkgEventTypeOptions input[name="event_types"]').forEach(input => { input.checked = !allEvents && selectedEventTypes.has(input.value); });
    syncPackageEventTypeControls();
    $("#pkgDescription").value = firstValue(pkg, ["description", "desc"], "");
    $("#pkgBasePrice").value = firstValue(pkg, ["price"], "");
    $("#pkgMinPax").value = firstValue(pkg, ["min_pax"], "");
    $("#pkgMaxPax").value = firstValue(pkg, ["max_pax"], "");
    $("#pkgStatus").value = firstValue(pkg, ["status"], "active");
    $("#pkgCustomizable").checked = firstValue(pkg, ["is_customizable", "customizable"], false) === true || String(firstValue(pkg, ["is_customizable", "customizable"], "0")) === "1";
    const packageAiBuilderInput = $("#pkgAiBuilderEnabled");
    if (packageAiBuilderInput) {
      packageAiBuilderInput.checked = isEnabledFlag(
        firstValue(pkg, ["ai_builder_enabled"], 0)
      );
    }
    const inventoryRows = $("#pkgInventoryRows");
    const serviceRows = $("#pkgServiceRows");
    if (inventoryRows) inventoryRows.innerHTML = "";
    if (serviceRows) serviceRows.innerHTML = "";
    const rawItems = asArray(firstValue(pkg, ["rawItems", "items"], []));
    const rawServices = asArray(firstValue(pkg, ["rawServices", "services"], []));
    (rawItems.length ? rawItems : [{}]).forEach(row => addPackageInventoryRow(row));
    (rawServices.length ? rawServices : [{}]).forEach(row => addPackageServiceRow(row));
    renderPackageImagePreview();
  }
  const modal = $("#packageModal");
  modal?.classList.add("is-open");
  modal?.setAttribute("aria-hidden", "false");
  $("#packageForm")?.scrollTo({ top: 0, left: 0 });
  syncAdminModalScrollLock();
  $("#pkgName")?.focus();
}

function closePackageModal() {
  const modal = $("#packageModal");
  modal?.classList.remove("is-open");
  modal?.setAttribute("aria-hidden", "true");
  packageImagePreviewRenderVersion += 1;
  clearPackageImageObjectUrls();
  syncAdminModalScrollLock();
}

function renderPackageImagePreview() {
  syncPackageImagePickerState();
  const box = $("#pkgImagePreview");
  if (!box) return;
  const renderVersion = ++packageImagePreviewRenderVersion;
  const selectedFiles = new Set(appState.packageImageFiles);
  const removedFiles = Array.from(packageImageObjectUrls.keys())
    .filter((file) => !selectedFiles.has(file));
  if (removedFiles.length) clearPackageImageObjectUrls(removedFiles);

  if (!appState.packageImageFiles.length && !appState.packageExistingImages.length) {
    box.innerHTML = `<p class="muted-text">No package images selected.</p>`;
    return;
  }
  const existing = appState.packageExistingImages.map((img, index) => {
    const src = packageImagePath(img);
    const name = src.split("/").pop() || "Saved package image";
    return `
      <article class="package-attachment-row">
        <span class="package-attachment-thumb"><img src="${esc(src)}" alt=""></span>
        <div class="package-attachment-copy">
          <strong>${esc(name)}</strong>
          <small>Saved image</small>
        </div>
        <span class="package-image-role">${index === 0 ? "Cover image" : "Gallery image"}</span>
        <button type="button" class="row-action danger icon-only" data-remove-existing-package-image="${index}" aria-label="Remove saved image"><span class="material-symbols-rounded">close</span></button>
      </article>
    `;
  });
  const selected = appState.packageImageFiles.map((file, index) => {
    const thumbnailUrl = packageImageObjectUrls.get(file);
    const finalIndex = appState.packageExistingImages.length + index;
    return `
      <article class="package-attachment-row">
        <span class="package-attachment-thumb${thumbnailUrl ? "" : " is-placeholder"}" data-package-thumbnail-index="${index}">
          ${thumbnailUrl
            ? `<img src="${esc(thumbnailUrl)}" alt="">`
            : `<span class="material-symbols-rounded" aria-hidden="true">image</span>`}
        </span>
        <div class="package-attachment-copy">
          <strong>${esc(file.name)}</strong>
          <small>${esc(formatFileSize(file.size))}</small>
        </div>
        <span class="package-image-role">${finalIndex === 0 ? "Cover image" : "Gallery image"}</span>
        <button type="button" class="row-action danger icon-only" data-remove-package-image="${index}" aria-label="Remove selected image"><span class="material-symbols-rounded">close</span></button>
      </article>
    `;
  });
  box.innerHTML = [...existing, ...selected].join("");

  appState.packageImageFiles.forEach((file, index) => {
    if (!packageImageObjectUrls.has(file)) {
      void hydratePackageImageThumbnail(file, index, renderVersion);
    }
  });
}

function collectInventoryPackageRows() {
  return $all(".package-combo-row", $("#pkgInventoryRows") || document).map((row) => {
    const inventoryId = $(".pkg-inventory-select", row)?.value || "";
    const qty = Number($(".pkg-inventory-qty", row)?.value || 0);
    const item = appState.data.inventory.find((entry) => String(packageItemId(entry)) === String(inventoryId));
    return {
      inventory_id: Number(inventoryId),
      qty_needed: qty,
      item_name: item ? packageItemName(item) : "",
      is_included: true,
      requires_variant_selection: $(".pkg-item-requires-variant", row)?.checked ? 1 : 0,
      variant_type: $(".pkg-item-variant-type", row)?.value || "",
      requires_reference_image: $(".pkg-item-requires-reference", row)?.checked ? 1 : 0,
      reference_image_label: $(".pkg-item-reference-label", row)?.value.trim() || "",
      reference_image_help_text: $(".pkg-item-reference-help", row)?.value.trim() || "",
    };
  }).filter((row) => row.inventory_id && row.qty_needed > 0);
}

function collectServicePackageRows() {
  return $all(".package-combo-row", $("#pkgServiceRows") || document).map((row) => {
    const serviceId = $(".pkg-service-select", row)?.value || "";
    const rawQty = $(".pkg-service-qty", row)?.value || "1";
    const qty = Number.parseFloat(rawQty) || 1;
    const service = appState.data.services.find((entry) => String(packageItemId(entry)) === String(serviceId));
    const allowedDishIds = $all(".pkg-service-allowed-dish:checked", row).map(input => Number(input.value)).filter(Boolean);
    const allowedDishes = $all(".pkg-service-allowed-dish", row).map(input => ({
      dish_id: Number(input.value),
      is_available: input.checked ? 1 : 0,
      additional_price: Number($(".pkg-service-dish-price", input.closest(".package-allowed-card"))?.value || 0)
    })).filter(item => item.dish_id);
    const dishCategoryRules = $all("[data-package-dish-rule]", row).map((rule, index) => ({
      category_name: $(".pkg-dish-rule-name", rule)?.value || "",
      min_choices: Number($(".pkg-dish-rule-min", rule)?.value),
      max_choices: Number($(".pkg-dish-rule-max", rule)?.value),
      is_required: $(".pkg-dish-rule-required", rule)?.checked ? 1 : 0,
      status: $(".pkg-dish-rule-status", rule)?.value || "active",
      sort_order: Number($(".pkg-dish-rule-sort", rule)?.value || index)
    }));
    const allowedStyleIds = $all(".pkg-service-allowed-style:checked", row).map(input => Number(input.value)).filter(Boolean);
    const allowedCoverageIds = $all(".pkg-photo-coverage:checked", row).map(input => Number(input.value)).filter(Boolean);
    const allowedDeliverables = $all(".pkg-photo-deliverable:checked", row).map(input => ({ id: Number(input.value), is_included: true, is_optional_addon: false, addon_price_override: Number($(".pkg-photo-addon-override[data-deliverable-id='" + input.value + "']", row)?.value || 0) || null })).filter(item => item.id);
    return {
      package_service_id: Number(row.dataset.packageServiceId || 0) || undefined,
      service_id: Number(serviceId),
      qty,
      unit: rawQty,
      service_name: service ? packageItemName(service) : "",
      is_included: true,
      requires_reference_image: $(".pkg-service-requires-reference", row)?.checked ? 1 : 0,
      reference_image_label: $(".pkg-service-reference-label", row)?.value.trim() || "",
      reference_image_help_text: $(".pkg-service-options", row)?.value.trim() || "",
      requires_catering_dish_selection: $(".pkg-service-requires-dishes", row)?.checked ? 1 : 0,
      requires_serving_style_selection: $(".pkg-service-requires-serving-style", row)?.checked ? 1 : 0,
      dishes_required: Number($(".pkg-service-dishes-required", row)?.value || 0) || null,
      dish_rule_mode: $(".pkg-dish-rule-mode", row)?.value || "inherit",
      dish_category_rules: dishCategoryRules,
      allowed_dishes: allowedDishes,
      allowed_dish_ids: allowedDishIds,
      allowed_serving_style_ids: allowedStyleIds,
      customer_options_schema: $(".pkg-service-options", row)?.value.trim() || "",
      requires_coverage_type_selection: $(".pkg-photo-requires-coverage", row)?.checked ? 1 : 0,
      allowed_coverage_type_ids: allowedCoverageIds,
      requires_duration_selection: $(".pkg-photo-requires-duration", row)?.checked ? 1 : 0,
      min_allowed_hours: Number($(".pkg-photo-min-hours", row)?.value || 0) || null,
      max_allowed_hours: Number($(".pkg-photo-max-hours", row)?.value || 0) || null,
      default_included_hours: Number($(".pkg-photo-default-hours", row)?.value || 0) || null,
      requires_deliverable_selection: $(".pkg-photo-requires-deliverables", row)?.checked ? 1 : 0,
      deliverables_required: Number($(".pkg-photo-deliverables-required", row)?.value || 0) || null,
      allowed_deliverables: allowedDeliverables,
    };
  }).filter((row) => row.service_id);
}

async function savePackage(event) {
  event.preventDefault();
  const name = $("#pkgName")?.value.trim() || "";
  const appliesToAllEvents = Boolean($("#pkgAllEventTypes")?.checked);
  const eventTypes = selectedPackageEventTypes();
  const description = $("#pkgDescription")?.value.trim() || "";
  const priceText = $("#pkgBasePrice")?.value.trim() || "";
  const minPaxText = $("#pkgMinPax")?.value.trim() || "";
  const maxPaxText = $("#pkgMaxPax")?.value.trim() || "";
  const price = Number(priceText || 0);
  const minPax = Number(minPaxText || 0);
  const maxPax = Number(maxPaxText || 0);
  const status = $("#pkgStatus")?.value || "active";
  const inventoryItems = collectInventoryPackageRows();
  const services = collectServicePackageRows();

  if (!name || !price || !minPax || !maxPax) {
    showToast("Please complete package name, base price, and pax range.", "error");
    return;
  }
  if (!appliesToAllEvents && !eventTypes.length) {
    const message = "Select at least one suitable event type or choose Suitable for all event types.";
    setPackageEventTypesError(message);
    $("#pkgEventTypeOptions")?.scrollIntoView({ behavior: "smooth", block: "center" });
    showToast(message, "error");
    return;
  }
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(priceText)) {
    showToast("Base price must use numbers only, with up to 2 decimal places.", "error");
    return;
  }
  if (price <= 0 || price > 999999) {
    showToast("Base price must be between 1 and 999,999 only.", "error");
    return;
  }
  if (!/^\d+$/.test(minPaxText) || !/^\d+$/.test(maxPaxText) || !Number.isInteger(minPax) || !Number.isInteger(maxPax)) {
    showToast("Minimum pax and maximum pax must be whole numbers only.", "error");
    return;
  }
  if (minPax < 1 || maxPax < 1 || minPax > 120 || maxPax > 120) {
    showToast("Minimum pax and maximum pax must be between 1 and 120 only.", "error");
    return;
  }
  if (minPax > maxPax) {
    showToast("Minimum pax cannot be greater than maximum pax.", "error");
    return;
  }
  if (!inventoryItems.length && !services.length) {
    showToast("Add at least one included inventory item or included service.", "error");
    return;
  }
  for (const svc of services) {
    const service = appState.data.services.find((entry) => String(packageItemId(entry)) === String(svc.service_id));
    if (!service || normalizeAdminServiceCategory(firstValue(service, ["category"], "")) !== "Catering") continue;
    if (svc.allowed_dishes.some(dish => !Number.isFinite(dish.additional_price) || dish.additional_price < 0)) {
      showToast(`${svc.service_name || "Catering"} dish prices must be zero or greater.`, "error");
      return;
    }
    if (svc.dish_rule_mode === "override") {
      const names = svc.dish_category_rules.map(rule => normalize(rule.category_name)).filter(Boolean);
      if (!svc.dish_category_rules.length) {
        showToast(`${svc.service_name || "Catering"} needs at least one package-specific menu rule.`, "error");
        return;
      }
      if (!svc.dish_category_rules.some(rule => rule.status === "active")) {
        showToast(`${svc.service_name || "Catering"} needs at least one active package-specific menu rule.`, "error");
        return;
      }
      if (names.length !== svc.dish_category_rules.length || new Set(names).size !== names.length || svc.dish_category_rules.some(rule => !Number.isInteger(rule.min_choices) || rule.min_choices < 0 || !Number.isInteger(rule.max_choices) || rule.max_choices < 1 || rule.max_choices < rule.min_choices || !Number.isInteger(rule.sort_order) || rule.sort_order < 0 || (rule.is_required && rule.min_choices < 1))) {
        showToast(`${svc.service_name || "Catering"} has invalid or duplicate package menu rules.`, "error");
        return;
      }
    }
    if (svc.requires_catering_dish_selection) {
      if (!svc.dishes_required || svc.dishes_required < 1) {
        showToast(`${svc.service_name || "Catering"} needs a dishes required count.`, "error");
        return;
      }
      if (svc.allowed_dish_ids.length < svc.dishes_required) {
        showToast(`Select at least ${svc.dishes_required} allowed dishes for ${svc.service_name || "Catering"}.`, "error");
        return;
      }
    }
    if (svc.requires_serving_style_selection && !svc.allowed_serving_style_ids.length) {
      showToast(`Select at least one serving style for ${svc.service_name || "Catering"}.`, "error");
      return;
    }
  }

  const formData = new FormData();
  formData.append("name", name);
  formData.append("applies_to_all_events", appliesToAllEvents ? "1" : "0");
  formData.append("event_types", JSON.stringify(eventTypes));
  formData.append("description", description);
  formData.append("price", String(price));
  formData.append("min_pax", String(minPax));
  formData.append("max_pax", String(maxPax));
  formData.append("status", status);
  formData.append("is_customizable", $("#pkgCustomizable")?.checked ? "1" : "0");
  formData.append("ai_builder_enabled", $("#pkgAiBuilderEnabled")?.checked ? "1" : "0");
  formData.append("items", JSON.stringify(inventoryItems));
  formData.append("services", JSON.stringify(services));
  appState.packageImageFiles.forEach((file, index) => {
    formData.append(index === 0 ? "image" : "images", file);
  });
  if (appState.editingPackageId) {
    const existingImages = appState.packageExistingImages.map(packageImagePath).filter(Boolean);
    formData.append("existing_images", JSON.stringify(existingImages));
    if (!existingImages.length && !appState.packageImageFiles.length) formData.append("remove_image", "1");
  }

  const button = $("#pkgSaveBtn");
  if (button) button.disabled = true;
  try {
    const isEdit = Boolean(appState.editingPackageId);
    const url = isEdit ? `/api/packages/${encodeURIComponent(appState.editingPackageId)}` : API.packages;
    await fetchJson(url, { method: isEdit ? "PUT" : "POST", body: formData });
    showToast(isEdit ? "Package updated successfully." : "Package added successfully.", "success");
    closePackageModal();
    resetFilters("package");
    await loadPackages();
  } catch (error) {
    showToast(error.message || "Unable to save package.", "error");
  } finally {
    if (button) button.disabled = false;
  }
}

function confirmDeletePackageFromModal() {
  const packageId = appState.editingPackageId;
  if (!packageId) return;

  openConfirmModal({
    title: "Delete Package",
    message: "Are you sure you want to delete this package? This action cannot be undone.",
    actionText: "Delete Package",
    onConfirm: async () => {
      try {
        await fetchJson(`/api/packages/${encodeURIComponent(packageId)}`, { method: "DELETE" });
        showToast("Package deleted successfully.", "success");
        closeConfirmModal();
        closePackageModal();
        resetFilters("package");
        await loadPackages();
      } catch (error) {
        closeConfirmModal();
        showToast(error.message || "Unable to delete package. It may be connected to existing records.", "error");
      }
    }
  });
}

function setupPackageNumberLimits() {
  sanitizeMoneyInput(document.getElementById("pkgBasePrice"));
  sanitizeWholeNumberInput(document.getElementById("pkgMinPax"), 120, 3);
  sanitizeWholeNumberInput(document.getElementById("pkgMaxPax"), 120, 3);
}

function setupPackageForm() {
  setupPackageNumberLimits();
  const packageImagePickerButton = document.getElementById("pkgImagePickerButton");
  const packageImageInput = document.getElementById("pkgImages");

  $("#addPackageBtn")?.addEventListener("click", openPackageModal);
  $("#packageModalClose")?.addEventListener("click", closePackageModal);
  $("#packageModalCancel")?.addEventListener("click", closePackageModal);
  $("#pkgDeleteBtn")?.addEventListener("click", confirmDeletePackageFromModal);
  $("#pkgAddInventoryRow")?.addEventListener("click", () => addPackageInventoryRow());
  $("#pkgAddServiceRow")?.addEventListener("click", () => addPackageServiceRow());
  $("#pkgAllEventTypes")?.addEventListener("change", () => syncPackageEventTypeControls({ clearRestricted: true }));
  $all('#pkgEventTypeOptions input[name="event_types"]').forEach(input => input.addEventListener("change", () => setPackageEventTypesError("")));
  $("#packageForm")?.addEventListener("submit", savePackage);
  $("#packageModal")?.addEventListener("click", (event) => {
    if (event.target.id === "packageModal") closePackageModal();
  });
  document.addEventListener("click", (event) => {
    const removeRow = event.target.closest("[data-remove-package-row]");
    if (removeRow) removeRow.closest(".package-combo-row")?.remove();
    const selectAllDishes = event.target.closest("[data-select-all-package-dishes]");
    if (selectAllDishes) {
      const row = selectAllDishes.closest(".package-combo-row");
      $all(".pkg-service-allowed-dish:not(:disabled)", row).forEach(input => { input.checked = true; });
      updatePackageDishCount(row);
    }
    const selectAllStyles = event.target.closest("[data-select-all-package-styles]");
    if (selectAllStyles) {
      const row = selectAllStyles.closest(".package-combo-row");
      $all(".pkg-service-allowed-style:not(:disabled)", row).forEach(input => { input.checked = true; });
    }
    const addPackageRule = event.target.closest("[data-add-package-dish-rule]");
    const copyPackageRules = event.target.closest("[data-copy-service-dish-rules]");
    if (addPackageRule || copyPackageRules) {
      const row = event.target.closest(".package-combo-row");
      const list = $(".pkg-dish-rule-list", row);
      const serviceRules = dishCategoryRulesForService(serviceByPackageRow(row) || {});
      if (list) {
        list.querySelector("[data-package-rule-empty]")?.remove();
        if (copyPackageRules) list.innerHTML = serviceRules.map((rule, index) => renderPackageDishRule(rule, index, serviceRules)).join("");
        else {
          const position = nextAvailablePosition(".pkg-dish-rule-sort", row);
          list.insertAdjacentHTML("beforeend", renderPackageDishRule({ sort_order: position }, position, serviceRules));
        }
      }
    }
    const removePackageRule = event.target.closest("[data-remove-package-dish-rule]");
    if (removePackageRule) {
      const list = removePackageRule.closest(".pkg-dish-rule-list");
      removePackageRule.closest("[data-package-dish-rule]")?.remove();
      if (list && !list.querySelector("[data-package-dish-rule]")) list.innerHTML = `<p class="muted-text" data-package-rule-empty>No package-specific menu rules.</p>`;
    }
    const removeImage = event.target.closest("[data-remove-package-image]");
    if (removeImage) {
      const [removed] = appState.packageImageFiles.splice(Number(removeImage.dataset.removePackageImage), 1);
      if (removed) clearPackageImageObjectUrls([removed]);
      const input = document.getElementById("pkgImages");
      if (input) input.value = "";
      renderPackageImagePreview();
    }
    const removeExistingImage = event.target.closest("[data-remove-existing-package-image]");
    if (removeExistingImage) {
      appState.packageExistingImages.splice(Number(removeExistingImage.dataset.removeExistingPackageImage), 1);
      renderPackageImagePreview();
    }
  });
  document.addEventListener("change", (event) => {
    const serviceSelect = event.target.closest(".pkg-service-select");
    if (serviceSelect) {
      const row = serviceSelect.closest(".package-combo-row");
      if (String(serviceSelect.value) !== String(row.dataset.originalServiceId || "")) row.dataset.packageServiceId = "";
      renderPackageCateringConfig(row, {});
      renderPackagePhotographyConfig(row, {});
    }
    const dishInput = event.target.closest(".pkg-service-allowed-dish");
    if (dishInput) updatePackageDishCount(dishInput.closest(".package-combo-row"));
    const ruleMode = event.target.closest(".pkg-dish-rule-mode");
    if (ruleMode) syncPackageDishRuleMode(ruleMode.closest(".package-combo-row"));
  });
  packageImagePickerButton?.addEventListener("click", () => {
    packageImagePickerScrollTop = document.getElementById("packageForm")?.scrollTop || 0;
    if (appState.packageImageFiles.length >= PACKAGE_IMAGE_MAX_FILES) {
      showToast("You can select up to 10 new package images.", "warning");
      return;
    }
    packageImageInput?.click();
  });

  packageImageInput?.addEventListener("change", () => {
    const files = Array.from(packageImageInput.files || []);
    const { acceptedFiles, validationMessages } = validatePackageImageSelection(files);

    if (acceptedFiles.length) appState.packageImageFiles.push(...acceptedFiles);
    renderPackageImagePreview();

    if (validationMessages.length) showToast(validationMessages.join(" "), "error");

    packageImageInput.value = "";
    packageImageInput.blur();
    restorePackageImagePickerPosition();
  });

  packageImageInput?.addEventListener("cancel", () => {
    packageImageInput.blur();
    restorePackageImagePickerPosition();
  });
}

async function openPackageView(id) {
  try {
    const pkg = await fetchJson(`/api/packages/${encodeURIComponent(id)}`);
    const imageRows = asArray(firstValue(pkg, ["images", "gallery"], []));
    const rawItems = asArray(firstValue(pkg, ["items", "rawItems"], []));
    const rawServices = asArray(firstValue(pkg, ["services", "rawServices"], []));
    const imageHtml = imageRows.length
      ? `<div class="management-image-grid">${imageRows.map(img => imagePreview(firstValue(img, ["image_path", "image"], ""))).join("")}</div>`
      : `<p class="muted-text">No package images uploaded.</p>`;
    const itemHtml = rawItems.length
      ? `<div class="management-list">${rawItems.map(item => `<div><strong>${esc(firstValue(item, ["item_name"], "Inventory item"))}</strong><small>${esc(firstValue(item, ["category"], "Uncategorized"))} | Quantity: ${formatCount(firstValue(item, ["qty_needed"], 0))} | Included</small></div>`).join("")}</div>`
      : `<p class="muted-text">No included inventory items added.</p>`;
    const serviceHtml = rawServices.length
      ? `<div class="management-list">${rawServices.map(svc => `<div><strong>${esc(firstValue(svc, ["service_name"], "Service"))}</strong><small>${esc(firstValue(svc, ["category"], "Uncategorized"))} | Quantity / Unit: ${esc(firstValue(svc, ["unit", "qty"], "1"))} | Included</small></div>`).join("")}</div>`
      : `<p class="muted-text">No included services added.</p>`;
    const rows = [
      ["Package Name", esc(firstValue(pkg, ["name"], ""))],
      ["Suitable Event Types", esc(packageEventTypeSummary(pkg, 9))],
      ["Description", esc(firstValue(pkg, ["description"], "—"))],
      ["Base Price", formatPeso(firstValue(pkg, ["price"], 0))],
      ["Minimum Pax", esc(firstValue(pkg, ["min_pax"], "—"))],
      ["Maximum Pax", esc(firstValue(pkg, ["max_pax"], "—"))],
      ["Guest Range", esc(packageGuestRange(pkg))],
      ["Status", badge(firstValue(pkg, ["status"], "active"))],
      ["Customizable", boolLabel(firstValue(pkg, ["is_customizable"], false))]
    ];
    openManagementModal("Package Details", "Review package details, inclusions, and images.", `${detailGrid(rows)}<section class="management-form-section"><h4>Package Images</h4>${imageHtml}</section><section class="management-form-section"><h4>Included Inventory Items</h4>${itemHtml}</section><section class="management-form-section"><h4>Included Services</h4>${serviceHtml}</section>`);
  } catch (error) {
    showToast(error.message || "Unable to load package details.", "error");
  }
}

async function openPackageEdit(id) {
  try {
    const pkg = await fetchJson(`/api/packages/${encodeURIComponent(id)}`);
    openPackageModal({
      ...pkg,
      rawItems: asArray(firstValue(pkg, ["items", "rawItems"], [])),
      rawServices: asArray(firstValue(pkg, ["services", "rawServices"], [])),
      images: asArray(firstValue(pkg, ["images", "gallery"], []))
    });
  } catch (error) {
    showToast(error.message || "Unable to load package for editing.", "error");
  }
}

async function loadPackages() {
  const data = await fetchFirstAvailable([API.packages], []);

  const packages =
    Array.isArray(data) ? data :
    Array.isArray(data?.packages) ? data.packages :
    Array.isArray(data?.data) ? data.data :
    Array.isArray(data?.rows) ? data.rows :
    Array.isArray(data?.results) ? data.results :
    [];

  appState.data.packages = packages;
  renderPackages();
  return appState.data.packages;
}

function getPackageName(pkg) {
  return firstValue(pkg, ["package_name", "name", "title"], "Package");
}

function packageGuestRange(pkg) {
  const min = firstValue(pkg, ["min_pax", "minimum_pax", "min_guests"], "");
  const max = firstValue(pkg, ["max_pax", "maximum_pax", "max_guests"], "");
  if (min && max) return `${formatCount(min)}-${formatCount(max)} pax`;
  return firstValue(pkg, ["guest_range", "pax_range", "capacity"], "No guest limit");
}

function packageInclusionSummary(pkg) {
  const inventory = asArray(firstValue(pkg, ["rawItems", "package_items", "included_inventory"], []));
  const services = asArray(firstValue(pkg, ["rawServices", "package_services", "included_services"], []));
  const inventoryPreview = inventory.slice(0, 2).map((item) => firstValue(item, ["item_name", "name"], "")).filter(Boolean);
  const servicePreview = services.slice(0, 2).map((service) => firstValue(service, ["service_name", "name"], "")).filter(Boolean);
  const parts = [];
  if (inventory.length) parts.push(`${formatCount(inventory.length)} item${inventory.length === 1 ? "" : "s"}`);
  if (services.length) parts.push(`${formatCount(services.length)} service${services.length === 1 ? "" : "s"}`);
  const preview = [...inventoryPreview, ...servicePreview].slice(0, 3);
  if (!parts.length && !preview.length) return `<span class="muted-text">No inclusions added.</span>`;
  return `<div class="package-inclusion-cell"><strong>${esc(parts.join(" / ") || "Included")}</strong>${preview.length ? `<small>${esc(preview.join(", "))}</small>` : ""}</div>`;
}

function renderPackages() {
  const packages = appState.data.packages;
  populateSelect(
  "packageEventFilter",
  ADMIN_EVENT_TYPE_OPTIONS,
  "All Event Types"
);
  populateSelect("packageStatusFilter", packages.map((p) => firstValue(p, ["status"])), "All Statuses");
  populateSelect("packageGuestFilter", packages.map(packageGuestRange), "All Guest Ranges");

  const eventFilter = $("#packageEventFilter")?.value || "";
  const statusFilter = $("#packageStatusFilter")?.value || "";
  const guestFilter = $("#packageGuestFilter")?.value || "";
  const query = $("#packageSearch")?.value || "";
  const filtered = packages.filter((p) => {
    if (eventFilter && !packageAppliesToAllEvents(p) && !packageEventTypes(p).some(eventType => filterValueMatches(eventType, eventFilter))) return false;
    if (!filterValueMatches(firstValue(p, ["status"]), statusFilter)) return false;
    if (!filterValueMatches(packageGuestRange(p), guestFilter)) return false;
    return textMatches({ ...p, suitable_event_types: packageEventTypes(p).join(" ") }, query, ["package_name", "name", "suitable_event_types", "description", "status", "rawItems", "items", "rawServices", "services"]);
  });

  const body = $("#packagesBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((p) => {
    const price = Number(firstValue(p, ["price", "package_price", "amount", "subtotal"], 0));
    const packageId = firstValue(p, ["id", "package_id"], "");
    return `<tr>
      <td><div class="item-cell">${imageThumb(p)}<div><strong>${esc(getPackageName(p))}</strong><small>${esc(firstValue(p, ["description", "short_description"], ""))}</small></div></div></td>
      <td>${esc(packageEventTypeSummary(p))}</td>
      <td>${esc(packageGuestRange(p))}</td>
      <td>${formatPeso(price)}<br><small>Base price</small></td>
      <td>${packageInclusionSummary(p)}</td>
      <td>${boolLabel(firstValue(p, ["is_customizable", "customizable"], false))}</td>
      <td>${badge(firstValue(p, ["status"], "active"))}</td>
      <td><div class="row-actions"><button class="row-action" type="button" data-package-id="${esc(packageId)}">View</button><button class="row-action" type="button" data-package-edit="${esc(packageId)}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(8, "packages", packages.length ? "filtered" : "empty");
}
