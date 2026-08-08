// Operational inventory, rental, and shop-item management
// Classic script: consumes the shared appState and central operational helpers.

const RENTAL_ASSET_CATEGORIES = [
  "Furniture",
  "Tables & Chairs",
  "Linens & Tableware",
  "Tents & Canopies",
  "Backdrops & Decorations",
  "Lighting Equipment",
  "Sound Equipment",
  "Party Equipment",
];

const SHOP_PRODUCT_CATEGORIES = [
  "Balloons",
  "Decorations",
  "Party Favors & Souvenirs",
  "Invitations & Stationery",
  "Candles & Cake Accessories",
  "Tableware & Disposables",
  "Personalized Items",
  "Party Accessories",
];

let inventoryImagePreviewObjectUrl = "";

function revokeInventoryImagePreviewObjectUrl() {
  if (!inventoryImagePreviewObjectUrl) return;
  URL.revokeObjectURL(inventoryImagePreviewObjectUrl);
  inventoryImagePreviewObjectUrl = "";
}

function createInventoryImagePreviewObjectUrl(file) {
  revokeInventoryImagePreviewObjectUrl();
  inventoryImagePreviewObjectUrl = URL.createObjectURL(file);
  return inventoryImagePreviewObjectUrl;
}

function openInventoryView(id) {
  const item = findById(appState.data.inventory, id);
  if (!item) return showToast("Inventory item not found.", "error");
  const isShop = isShopItem(item);
  const priceUnit = firstValue(item, ["price_unit"], "per item");
  const piecesPerPack = firstValue(item, ["pieces_per_pack"], null);
  const setContents = firstValue(item, ["set_contents"], null);
  const setComponents = asArray(firstValue(item, ["set_components"], []));
  const isCompositeSet = !isShop && normalize(priceUnit) === "per set" && setComponents.length > 0;
  const capacityPerSet = Number(firstValue(item, ["capacity_per_set"], 0));
  const rows = [
    ["Item Name", esc(firstValue(item, ["item_name", "name"], ""))],
    ["Category", esc(firstValue(item, ["category"], "—"))],
    ["Description", esc(firstValue(item, ["description"], "—"))],
    ["Quantity / Stock", esc(formatCount(firstValue(item, ["quantity"], 0)))],
    ["Stock Status", badge(stockStatus(item))],
    ["Price", formatPeso(firstValue(item, ["price"], 0))],
    ["Price Unit", esc(priceUnit)],
    ...(normalize(priceUnit) === "per pack"
      ? [["Pieces per Pack", piecesPerPack == null ? "—" : `${formatCount(piecesPerPack)} pieces`]]
      : []),
    ...(normalize(priceUnit) === "per set"
      ? (isCompositeSet
        ? [
            ["Guest Capacity per Set", Number.isFinite(capacityPerSet) && capacityPerSet > 0 ? `${formatCount(capacityPerSet)} guests` : "Not pax-based"],
            ["Calculated Available Sets", formatCount(firstValue(item, ["calculated_set_quantity"], 0))]
          ]
        : [["Set Includes", setContents == null ? "—" : esc(setContents)]])
      : []),
    ["Base Item Type", isShop ? "Shop Item" : "Rental Item"],
    ["Available as Event Add-on", boolLabel(firstValue(item, ["is_event_addon"], 0))],
    ["AI Builder Enabled", boolLabel(firstValue(item, ["ai_builder_enabled"], 0))],
    ["Visible to Customers", boolLabel(firstValue(item, ["is_visible"], 1))],
    ["Customizable", boolLabel(firstValue(item, ["is_customizable"], false))],
    ["Status", badge(firstValue(item, ["status"], "active"))],
    ["Created", esc(formatDate(firstValue(item, ["created_at"], "")))]
  ];
  const variants = asArray(firstValue(item, ["variants"], []));
  const variantHtml = variants.length
    ? `<div class="management-list">${variants.map(v => `<div><strong>${esc([v.color, v.size].filter(Boolean).join(" / ") || "Variant")}</strong><small>Qty: ${formatCount(v.quantity)} | ${esc(v.status || "available")}</small></div>`).join("")}</div>`
    : `<p class="muted-text">No variants added.</p>`;
  const componentHtml = isCompositeSet
    ? `<section class="management-form-section"><h4>Components</h4><div class="management-list">${setComponents.map(component => `<div><strong>${esc(firstValue(component, ["component_item_name"], "Rental asset"))}</strong><small>Quantity per set: ${formatCount(firstValue(component, ["quantity_per_set"], 0))}</small></div>`).join("")}</div></section>`
    : "";
  openManagementModal(isShop ? "Shop Product Details" : "Rental Asset Details", isShop ? "Review sale product stock, pricing, and variants." : "Review rental/event-use asset quantity, pricing, and availability.", `${imagePreview(firstValue(item, ["image"], ""))}${detailGrid(rows)}${componentHtml}<section class="management-form-section"><h4>Variants</h4>${variantHtml}</section>`);
}

function inventoryCategoryOptions(categories, selected = "") {
  return categories
    .map(category => `<option value="${esc(category)}"${category === selected ? " selected" : ""}>${esc(category)}</option>`)
    .join("");
}

function inventorySetComponentCandidates(parentId = "") {
  return appState.data.inventory.filter(item => {
    const id = Number(firstValue(item, ["id", "item_id"], 0));
    const status = normalize(firstValue(item, ["status"], "available"));
    const hasUsableStock = Number.isFinite(availableQty(item)) && availableQty(item) >= 0;
    return id > 0
      && id !== Number(parentId || 0)
      && normalize(firstValue(item, ["item_type"], "")) === "for_rent"
      && !["inactive", "deleted", "archived"].includes(status)
      && normalize(firstValue(item, ["price_unit"], "")) !== "per set"
      && asArray(firstValue(item, ["set_components"], [])).length === 0
      && hasUsableStock;
  });
}

function renderInventorySetComponentRow(component = {}, parentId = "") {
  const selectedId = Number(firstValue(component, ["component_inventory_id", "id"], 0));
  const savedName = firstValue(component, ["component_item_name", "item_name"], "Unavailable rental asset");
  const candidates = inventorySetComponentCandidates(parentId);
  const selectedExists = candidates.some(item => Number(firstValue(item, ["id", "item_id"], 0)) === selectedId);
  const unavailableOption = selectedId && !selectedExists
    ? `<option value="${selectedId}" selected>${esc(savedName)} (Unavailable)</option>`
    : "";
  const options = candidates.map(item => {
    const id = Number(firstValue(item, ["id", "item_id"], 0));
    const name = firstValue(item, ["item_name", "name"], "Rental asset");
    return `<option value="${id}"${id === selectedId ? " selected" : ""}>${esc(name)} — ${formatCount(availableQty(item))} available</option>`;
  }).join("");

  return `<article class="inventory-set-component-row" data-inventory-set-component-row>
    <label>Component Rental Asset*<select data-set-component-id required><option value="">Select a rental asset</option>${unavailableOption}${options}</select></label>
    <label>Quantity per Set*<input type="number" data-set-component-quantity min="1" max="100000" step="1" inputmode="numeric" required value="${esc(firstValue(component, ["quantity_per_set"], 1))}"></label>
    <div class="inventory-component-preview" data-set-component-preview>Choose a component to view availability.</div>
    <button type="button" class="row-action danger" data-remove-set-component><span class="material-symbols-rounded" aria-hidden="true">delete</span>Remove</button>
  </article>`;
}

function refreshInventorySetComponentAvailability(formRoot = document.getElementById("inventoryForm")) {
  const rows = $all("[data-inventory-set-component-row]", formRoot);
  const selectedIds = rows.map(row => Number(row.querySelector("[data-set-component-id]")?.value || 0)).filter(Boolean);
  const duplicateIds = new Set(selectedIds.filter((id, index) => selectedIds.indexOf(id) !== index));
  const candidateMap = new Map(inventorySetComponentCandidates(formRoot?.dataset?.inventoryId).map(item => [Number(firstValue(item, ["id", "item_id"], 0)), item]));
  const supportedSetCounts = [];

  rows.forEach(row => {
    const select = row.querySelector("[data-set-component-id]");
    const quantityInput = row.querySelector("[data-set-component-quantity]");
    const preview = row.querySelector("[data-set-component-preview]");
    const selectedId = Number(select?.value || 0);
    const quantityPerSet = Number(quantityInput?.value || 0);
    row.classList.toggle("is-duplicate", duplicateIds.has(selectedId));

    Array.from(select?.options || []).forEach(option => {
      const optionId = Number(option.value || 0);
      option.disabled = optionId > 0 && optionId !== selectedId && selectedIds.includes(optionId);
    });

    const item = candidateMap.get(selectedId);
    if (!item || !Number.isInteger(quantityPerSet) || quantityPerSet < 1) {
      if (preview) preview.textContent = selectedId ? "Enter a valid quantity per set." : "Choose a component to view availability.";
      return;
    }

    const available = Math.max(0, Math.floor(availableQty(item)));
    const supports = Math.floor(available / quantityPerSet);
    supportedSetCounts.push(supports);
    if (preview) preview.textContent = `Available stock: ${formatCount(available)} · Required per set: ${formatCount(quantityPerSet)} · Supports: ${formatCount(supports)} sets`;
  });

  const calculated = rows.length >= 2
    && supportedSetCounts.length === rows.length
    && duplicateIds.size === 0
      ? Math.min(...supportedSetCounts)
      : 0;
  const quantityInput = formRoot?.elements?.quantity;
  const output = formRoot?.querySelector("[data-calculated-set-availability]");
  if (quantityInput) quantityInput.value = String(calculated);
  if (output) output.textContent = `${formatCount(calculated)} complete sets`;
  return { rows, selectedIds, duplicateIds, calculated };
}

function addInventorySetComponentRow(formRoot = document.getElementById("inventoryForm"), component = {}) {
  const container = formRoot?.querySelector("[data-inventory-set-components]");
  if (!container) return;
  container.insertAdjacentHTML("beforeend", renderInventorySetComponentRow(component, formRoot.dataset.inventoryId));
  sanitizeWholeNumberInput(container.lastElementChild?.querySelector("[data-set-component-quantity]"), 100000, 6);
  refreshInventorySetComponentAvailability(formRoot);
}

function syncInventoryCustomCategory(formRoot = document.getElementById("inventoryForm"), focusCustom = false) {
  const categoryChoice = formRoot?.elements?.category_choice;
  const categoryCustom = formRoot?.elements?.category_custom;
  const customWrap = formRoot?.querySelector("[data-inventory-custom-category-wrap]");
  if (!categoryChoice || !categoryCustom || !customWrap) return;

  const customSelected = categoryChoice.value === "__custom__";
  customWrap.hidden = !customSelected;
  categoryCustom.required = customSelected;
  if (customSelected && focusCustom) categoryCustom.focus();
}

function syncInventoryUnitDetails(formRoot = document.getElementById("inventoryForm")) {
  const priceUnit = formRoot?.elements?.price_unit;
  const piecesPerPack = formRoot?.elements?.pieces_per_pack;
  const setContents = formRoot?.elements?.set_contents;
  const packWrap = formRoot?.querySelector("[data-inventory-pack-size-wrap]");
  const setWrap = formRoot?.querySelector("[data-inventory-set-contents-wrap]");
  const compositeSection = formRoot?.querySelector("[data-inventory-composite-set-section]");
  const componentsContainer = formRoot?.querySelector("[data-inventory-set-components]");
  const capacityPerSet = formRoot?.elements?.capacity_per_set;
  const quantityNote = formRoot?.querySelector("[data-inventory-unit-quantity-note]");
  const quantityLabel = formRoot?.querySelector("[data-inventory-quantity-label]");
  const quantityInput = formRoot?.elements?.quantity;
  if (!priceUnit || !piecesPerPack || !setContents || !packWrap || !setWrap || !compositeSection) return;

  const normalizedUnit = normalize(priceUnit.value);
  const isRental = normalize(formRoot.elements?.item_type?.value) === "for_rent";
  const usesPacks = normalizedUnit === "per pack";
  const usesSets = normalizedUnit === "per set";
  const usesCompositeSet = isRental && usesSets;
  packWrap.hidden = !usesPacks;
  setWrap.hidden = !usesSets || isRental;
  compositeSection.hidden = !usesCompositeSet;
  piecesPerPack.required = usesPacks;
  setContents.required = usesSets && !isRental;
  if (!usesPacks) piecesPerPack.value = "";
  if (!usesSets || isRental) setContents.value = "";

  if (usesCompositeSet) {
    if (componentsContainer && !componentsContainer.children.length) {
      addInventorySetComponentRow(formRoot);
      addInventorySetComponentRow(formRoot);
    }
    if (quantityInput) {
      quantityInput.readOnly = true;
      quantityInput.setAttribute("aria-readonly", "true");
    }
    if (quantityLabel) quantityLabel.textContent = "Available Sets";
    refreshInventorySetComponentAvailability(formRoot);
  } else {
    if (componentsContainer) componentsContainer.innerHTML = "";
    if (capacityPerSet) capacityPerSet.value = "";
    if (quantityInput) {
      quantityInput.readOnly = false;
      quantityInput.removeAttribute("aria-readonly");
    }
    if (quantityLabel) quantityLabel.textContent = "Quantity";
  }

  if (quantityNote) {
    quantityNote.textContent = usesPacks
      ? "Quantity means the number of complete packs currently in stock."
      : usesCompositeSet
        ? "Calculated automatically from the available stock of the selected components."
        : usesSets
        ? "Quantity means the number of complete sets currently in stock."
        : "Quantity unit guidance";
    quantityNote.classList.toggle("is-visible", usesPacks || usesSets);
    quantityNote.setAttribute("aria-hidden", usesPacks || usesSets ? "false" : "true");
  }
}

function openInventoryForm(item = null, mode = "rental") {
  revokeInventoryImagePreviewObjectUrl();
  const isEdit = Boolean(item);
  const isShop = mode === "shop" || normalize(firstValue(item, ["item_type"], "")) === "for_sale";
  const baseItemType = isShop ? "for_sale" : "for_rent";
  const baseItemLabel = isShop ? "Shop Item" : "Rental Item";
  const baseItemDescription = isShop
    ? "This item is purchased and is not returned."
    : "This item is reserved for an event and returned afterward.";
  const eventAddonEnabled = isEnabledFlag(firstValue(item, ["is_event_addon"], 0));
  const aiBuilderEnabled = isEnabledFlag(firstValue(item, ["ai_builder_enabled"], 0));
  const customerVisible = isEnabledFlag(firstValue(item, ["is_visible"], 1), true);
  const categories = isShop ? SHOP_PRODUCT_CATEGORIES : RENTAL_ASSET_CATEGORIES;
  const savedCategory = String(firstValue(item, ["category"], "") || "").trim();
  const matchedCategory = categories.find(category => normalize(category) === normalize(savedCategory)) || "";
  const categoryChoice = matchedCategory || (savedCategory ? "__custom__" : "");
  const customCategory = categoryChoice === "__custom__" ? savedCategory : "";
  const savedPriceUnit = firstValue(item, ["price_unit"], "per item");
  const usesPacks = normalize(savedPriceUnit) === "per pack";
  const usesSets = normalize(savedPriceUnit) === "per set";
  const usesCompositeSet = !isShop && usesSets;
  const savedSetContents = usesSets && isShop ? firstValue(item, ["set_contents"], "") : "";
  const itemId = firstValue(item, ["id", "item_id"], "");
  const savedSetComponents = asArray(firstValue(item, ["set_components"], []));
  const initialSetComponents = usesCompositeSet
    ? (savedSetComponents.length ? savedSetComponents : [{}, {}])
    : [];
  appState.inventoryRemoveImage = false;
  const body = `
    <form id="inventoryForm" class="management-form" data-inventory-id="${esc(itemId)}">
      <section class="management-form-section"><h4>${isEdit ? "Edit" : "Add"} ${isShop ? "Shop Item" : "Rental Asset"}</h4>
        <div class="inventory-top-grid">
          <label class="inventory-name-field">${isShop ? "Product Name" : "Asset Name"}<input name="item_name" required value="${esc(firstValue(item, ["item_name", "name"], ""))}"></label>
          <div class="inventory-category-column"><label class="inventory-category-field">Category<select name="category_choice" required><option value=""${categoryChoice ? "" : " selected"}>Select a category</option>${inventoryCategoryOptions(categories, matchedCategory)}<option value="__custom__"${categoryChoice === "__custom__" ? " selected" : ""}>Custom</option></select></label><div class="inventory-custom-category-row" data-inventory-custom-category-wrap${categoryChoice === "__custom__" ? "" : " hidden"}><label>Custom Category*<input name="category_custom" maxlength="100" value="${esc(customCategory)}"></label></div></div>
        </div>
        <label class="inventory-description-field">Description<textarea name="description" rows="3">${esc(firstValue(item, ["description"], ""))}</textarea></label>
        <div class="inventory-pricing-grid">
          <div class="inventory-quantity-field"><label><span data-inventory-quantity-label>${usesCompositeSet ? "Available Sets" : "Quantity"}</span><input type="text" id="inventoryQuantity" name="quantity" inputmode="numeric" maxlength="6" required value="${esc(firstValue(item, ["calculated_set_quantity", "quantity"], ""))}"${usesCompositeSet ? " readonly aria-readonly=\"true\"" : ""}></label><small class="inventory-unit-quantity-note${usesPacks || usesSets ? " is-visible" : ""}" data-inventory-unit-quantity-note aria-hidden="${usesPacks || usesSets ? "false" : "true"}">${usesPacks ? "Quantity means the number of complete packs currently in stock." : usesCompositeSet ? "Calculated automatically from the available stock of the selected components." : usesSets ? "Quantity means the number of complete sets currently in stock." : "Quantity unit guidance"}</small></div>
          <label>Price<input type="text" id="inventoryPrice" name="price" inputmode="decimal" maxlength="9" required value="${esc(firstValue(item, ["price"], ""))}"></label>
          <div class="inventory-price-unit-stack"><label>Price Unit<select name="price_unit">${["per item", "per piece", "per set", "per rental", "per event", "per hour", "per pack", "per box"].map(v => `<option value="${v}"${normalize(savedPriceUnit) === v ? " selected" : ""}>${v}</option>`).join("")}</select></label><label class="inventory-nested-field" data-inventory-pack-size-wrap${usesPacks ? "" : " hidden"}>Pieces per Pack*<input type="number" name="pieces_per_pack" min="1" max="100000" step="1" inputmode="numeric" placeholder="Example: 12" value="${usesPacks ? esc(firstValue(item, ["pieces_per_pack"], "")) : ""}"><small>Enter the number of individual pieces contained in one pack.</small></label><label class="inventory-nested-field" data-inventory-set-contents-wrap${usesSets && isShop ? "" : " hidden"}>Set Includes*<input type="text" name="set_contents" maxlength="255" placeholder="Example: 1 table + 4 chairs" value="${esc(savedSetContents)}"><small>Describe everything included in one complete set.</small></label></div>
        </div>
        <section class="inventory-composite-set-section" data-inventory-composite-set-section${usesCompositeSet ? "" : " hidden"}>
          <div class="inventory-composite-heading"><div><h5>Set Components and Capacity</h5><p>Build one complete rental set from separate Rental Asset stock records.</p></div><button type="button" class="row-action" data-add-set-component><span class="material-symbols-rounded" aria-hidden="true">add</span>Add Component</button></div>
          <label class="inventory-capacity-field">Guest Capacity per Set (Optional)<input type="number" name="capacity_per_set" min="1" max="100000" step="1" inputmode="numeric" placeholder="Example: 4" value="${usesCompositeSet ? esc(firstValue(item, ["capacity_per_set"], "")) : ""}"><small>Enter the number of guests one complete set can accommodate. Leave this blank for decoration, equipment, souvenir, or other sets that are not based on guest capacity.</small></label>
          <div class="inventory-set-components" data-inventory-set-components>${initialSetComponents.map(component => renderInventorySetComponentRow(component, itemId)).join("")}</div>
          <div class="inventory-calculated-sets"><span>Calculated Available Sets</span><strong data-calculated-set-availability>${formatCount(firstValue(item, ["calculated_set_quantity"], 0))} complete sets</strong></div>
          <p class="inventory-composite-stock-note"><span class="material-symbols-rounded" aria-hidden="true">info</span>Component stock remains separate. This preview does not reserve or mutate inventory.</p>
        </section>
        <div class="management-form-grid inventory-classification-grid">
          <input type="hidden" name="item_type" value="${baseItemType}">
          <div class="inventory-classification-field"><span>Base Item Type</span><strong><span class="material-symbols-rounded" aria-hidden="true">${isShop ? "shopping_bag" : "event_seat"}</span>${baseItemLabel}</strong><small>${baseItemDescription}</small></div>
          <p class="inventory-stock-status-note"><span class="material-symbols-rounded" aria-hidden="true">inventory_2</span>Stock status is calculated automatically from the available quantity.</p>
          <label class="switch-field"><input type="checkbox" name="is_customizable" ${String(firstValue(item, ["is_customizable"], "0")) === "1" || firstValue(item, ["is_customizable"], false) === true ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="switch-label">Customizable</span></label>
        </div>
      </section>
      <section class="management-form-section inventory-availability-section"><h4>Availability and Recommendations</h4><p class="form-help">Control where this item can appear without changing whether it is rented or sold.</p>
        <div class="inventory-setting-list">
          <label class="switch-field inventory-setting-row"><input type="checkbox" name="is_event_addon" ${eventAddonEnabled ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="inventory-switch-copy"><span class="switch-label">Available as an event add-on</span><small>Allow this rental or shop item to be included in event packages and booking add-ons.</small></span></label>
          <label class="switch-field inventory-setting-row"><input type="checkbox" name="ai_builder_enabled" ${aiBuilderEnabled ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="inventory-switch-copy"><span class="switch-label">Allow AI Builder recommendation</span><small>Allow the Custom Package Builder to recommend this item when it matches the customer's preferences.</small></span></label>
          <label class="switch-field inventory-setting-row"><input type="checkbox" name="is_visible" ${customerVisible ? "checked" : ""}><span class="switch-control" aria-hidden="true"></span><span class="inventory-switch-copy"><span class="switch-label">Visible to customers</span><small>Show this item in the appropriate customer catalogue.</small></span></label>
        </div>
      </section>
      <section class="management-form-section"><h4>${isShop ? "Product Image" : "Asset Image"}</h4>
        <label class="management-upload-box" for="inventoryImageInput"><span class="material-symbols-rounded">add_photo_alternate</span><strong>Choose ${isShop ? "product" : "asset"} image</strong><small>Upload an image for this ${isShop ? "shop product" : "rental asset"}.</small></label>
        <input id="inventoryImageInput" class="management-file-input" type="file" name="image" accept="image/*">
        <div id="inventoryImagePreview">${imagePreview(firstValue(item, ["image"], ""))}</div>
        <button type="button" class="row-action danger" id="inventoryRemoveImage">Remove Image</button>
      </section>
    </form>`;
  const footer = `
    <div class="modal-footer-left">${isEdit ? `<button type="button" class="btn-primary danger" id="inventoryDeleteModalBtn">Delete Item</button>` : ""}</div>
    <div class="modal-footer-actions">
      <button type="button" class="btn-ghost" id="managementModalCancel">Cancel</button>
      <button type="submit" form="inventoryForm" class="btn-primary"><span class="material-symbols-rounded">save</span>${isEdit ? "Save Changes" : "Save Item"}</button>
    </div>`;
  openManagementModal(isEdit ? `Edit ${isShop ? "Shop Product" : "Rental Asset"}` : `Add ${isShop ? "Shop Product" : "Rental Asset"}`, isShop ? "Manage sale products, variants, pricing, and stock." : "Add an item used for rental or event setup only.", body, footer);
  sanitizeNonNegativeWholeNumberInput(document.getElementById("inventoryQuantity"), 999999, 6);
  sanitizeMoneyInput(document.getElementById("inventoryPrice"));
  const inventoryForm = document.getElementById("inventoryForm");
  sanitizeWholeNumberInput(inventoryForm?.elements?.pieces_per_pack, 100000, 6);
  sanitizeWholeNumberInput(inventoryForm?.elements?.capacity_per_set, 100000, 6);
  $all("[data-set-component-quantity]", inventoryForm).forEach(input => sanitizeWholeNumberInput(input, 100000, 6));
  inventoryForm?.elements?.category_choice?.addEventListener("change", () => syncInventoryCustomCategory(inventoryForm, true));
  inventoryForm?.elements?.price_unit?.addEventListener("change", () => {
    syncInventoryUnitDetails(inventoryForm);
  });
  inventoryForm?.addEventListener("click", event => {
    if (event.target.closest("[data-add-set-component]")) addInventorySetComponentRow(inventoryForm);
    const removeButton = event.target.closest("[data-remove-set-component]");
    if (removeButton) {
      removeButton.closest("[data-inventory-set-component-row]")?.remove();
      refreshInventorySetComponentAvailability(inventoryForm);
    }
  });
  inventoryForm?.addEventListener("input", event => {
    if (event.target.matches("[data-set-component-quantity]")) refreshInventorySetComponentAvailability(inventoryForm);
  });
  inventoryForm?.addEventListener("change", event => {
    if (event.target.matches("[data-set-component-id]")) refreshInventorySetComponentAvailability(inventoryForm);
  });
  syncInventoryCustomCategory(inventoryForm);
  syncInventoryUnitDetails(inventoryForm);
  $("#inventoryImageInput")?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    appState.inventoryRemoveImage = false;
    if (!file) revokeInventoryImagePreviewObjectUrl();
    const previewSource = file ? createInventoryImagePreviewObjectUrl(file) : firstValue(item, ["image"], "");
    $("#inventoryImagePreview").innerHTML = imagePreview(previewSource);
  });
  $("#inventoryRemoveImage")?.addEventListener("click", () => {
    appState.inventoryRemoveImage = true;
    revokeInventoryImagePreviewObjectUrl();
    const input = $("#inventoryImageInput");
    if (input) input.value = "";
    $("#inventoryImagePreview").innerHTML = imagePreview("");
  });
  $("#inventoryDeleteModalBtn")?.addEventListener("click", () => confirmDeleteInventoryFromModal(itemId));
  $("#inventoryForm")?.addEventListener("submit", event => saveInventory(event, itemId));
}

function confirmDeleteInventoryFromModal(id) {
  if (!id) return;

  openConfirmModal({
    title: "Delete Inventory Item",
    message: "Are you sure you want to delete this inventory item? This action cannot be undone.",
    actionText: "Delete Item",
    onConfirm: async () => {
      try {
        await fetchJson(`/api/inventory/${encodeURIComponent(id)}`, { method: "DELETE" });
        showToast("Inventory item deleted successfully.", "success");
        closeConfirmModal();
        closeManagementModal();
        await loadInventoryAndServices();
      } catch (error) {
        closeConfirmModal();
        showToast(error.message || "Unable to delete inventory item. It may be connected to existing records.", "error");
      }
    }
  });
}

async function saveInventory(event, id = "") {
  event.preventDefault();
  const form = event.target;
  const data = new FormData(form);
  const categoryChoice = String(form.elements.category_choice?.value || "").trim();
  const categoryCustom = String(form.elements.category_custom?.value || "").trim();
  const finalCategory = categoryChoice === "__custom__" ? categoryCustom : categoryChoice;
  if (!finalCategory) return showToast("Select or enter a category.", "error");
  if (finalCategory.length > 100) return showToast("Category must not exceed 100 characters.", "error");
  data.set("category", finalCategory);
  data.delete("category_choice");
  data.delete("category_custom");

  const isShopForm = appState.currentPage === "shop-items";
  data.set("item_type", isShopForm ? "for_sale" : "for_rent");
  data.set("management_context", isShopForm ? "shop_products" : "rental_assets");
  const priceUnit = String(form.elements.price_unit?.value || "").trim().toLowerCase();
  const isCompositeRentalSet = !isShopForm && priceUnit === "per set";
  const piecesPerPack = String(form.elements.pieces_per_pack?.value || "").trim();
  const setContents = String(form.elements.set_contents?.value || "").trim();
  if (priceUnit === "per pack") {
    if (!/^\d+$/.test(piecesPerPack) || Number(piecesPerPack) < 1 || Number(piecesPerPack) > 100000) {
      return showToast("Enter how many pieces are included in each pack.", "error");
    }
    data.set("pieces_per_pack", String(Number(piecesPerPack)));
    data.set("set_contents", "");
  } else if (priceUnit === "per set" && isShopForm) {
    if (!setContents) return showToast("Describe what is included in one complete set.", "error");
    if (setContents.length > 255) return showToast("Set Includes must not exceed 255 characters.", "error");
    data.set("pieces_per_pack", "");
    data.set("set_contents", setContents);
  } else {
    data.set("pieces_per_pack", "");
    data.set("set_contents", "");
  }

  if (isCompositeRentalSet) {
    const capacityText = String(form.elements.capacity_per_set?.value || "").trim();
    if (capacityText && (!/^\d+$/.test(capacityText) || Number(capacityText) < 1 || Number(capacityText) > 100000)) {
      return showToast("Guest Capacity per Set must be a positive whole number.", "error");
    }

    const availability = refreshInventorySetComponentAvailability(form);
    if (availability.rows.length < 2) {
      return showToast("Add at least two rental components to create a complete set.", "error");
    }
    if (availability.duplicateIds.size) {
      return showToast("Each component can only be added once. Increase its Quantity per Set instead.", "error");
    }

    const candidates = new Set(inventorySetComponentCandidates(id).map(item => Number(firstValue(item, ["id", "item_id"], 0))));
    const components = availability.rows.map(row => ({
      component_inventory_id: Number(row.querySelector("[data-set-component-id]")?.value || 0),
      quantity_per_set: Number(row.querySelector("[data-set-component-quantity]")?.value || 0)
    }));
    const invalidRow = availability.rows.find((row, index) => {
      const component = components[index];
      const invalid = !Number.isInteger(component.component_inventory_id)
        || component.component_inventory_id <= 0
        || component.component_inventory_id === Number(id || 0)
        || !candidates.has(component.component_inventory_id)
        || !Number.isInteger(component.quantity_per_set)
        || component.quantity_per_set < 1
        || component.quantity_per_set > 100000;
      row.classList.toggle("is-invalid", invalid);
      return invalid;
    });
    if (invalidRow) return showToast("Select a valid Rental Asset and quantity for every set component.", "error");

    data.set("capacity_per_set", capacityText ? String(Number(capacityText)) : "");
    data.set("set_components_json", JSON.stringify(components));
    data.set("quantity", String(availability.calculated));
  } else {
    data.set("capacity_per_set", "");
    data.set("set_components_json", "");
  }
  data.set("is_customizable", form.elements.is_customizable?.checked ? "1" : "0");
  data.set("is_event_addon", form.elements.is_event_addon?.checked ? "1" : "0");
  data.set("is_visible", form.elements.is_visible?.checked ? "1" : "0");
  data.set("ai_builder_enabled", form.elements.ai_builder_enabled?.checked ? "1" : "0");
  if (appState.inventoryRemoveImage) data.set("remove_image", "1");
  const quantityText = String(data.get("quantity") || "").trim();
  const priceText = String(data.get("price") || "").trim();
  if (!/^\d+$/.test(quantityText)) return showToast("Quantity must be a whole number only.", "error");
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(priceText)) return showToast("Price must use numbers only, with up to 2 decimal places.", "error");
  if (Number(data.get("quantity") || 0) < 0) return showToast("Quantity cannot be negative.", "error");
  const price = Number(data.get("price") || 0);
  if (price < 0 || price > 999999) return showToast("Price must be between 0 and 999,999 only.", "error");
  try {
    await fetchJson(id ? `/api/inventory/${encodeURIComponent(id)}` : API.inventory, { method: id ? "PUT" : "POST", body: data });
    showToast(id ? "Inventory record updated successfully." : "Inventory record added successfully.", "success");
    appState.inventoryRemoveImage = false;
    closeManagementModal();
    await loadInventoryAndServices();
  } catch (error) {
    showToast(error.message || "Unable to save inventory item.", "error");
  }
}

function renderInventory() {
  const inventory = appState.data.inventory.filter(isRentalAsset);
  populateSelect("inventoryCategoryFilter", inventory.map((i) => firstValue(i, ["category", "cat"])), "All Categories");
  populateSelect("inventoryStockFilter", inventory.map((i) => stockStatus(i)), "All Statuses");
  populateSelect("inventoryTypeFilter", inventory.map((i) => itemType(i)), "All Types");

  setText("inventoryTotal", formatCount(inventory.length));
  setText("inventoryLowStock", formatCount(inventory.filter((i) => stockStatus(i) === "Low Stock").length));
  setText("inventoryAvailable", formatCount(inventory.reduce((sum, i) => sum + availableQty(i), 0)));
  setText("inventoryReserved", formatCount(inventory.reduce((sum, i) => sum + reservedQty(i), 0)));
  setText("inventoryDamagedLost", formatCount(inventory.reduce((sum, i) => sum + damagedLostQty(i), 0)));

  const categoryFilter = $("#inventoryCategoryFilter")?.value || "";
  const stockFilter = $("#inventoryStockFilter")?.value || "";
  const typeFilter = $("#inventoryTypeFilter")?.value || "";
  const query = $("#inventorySearch")?.value || "";
  const filtered = inventory.filter((i) => {
    if (!filterValueMatches(firstValue(i, ["category", "cat"]), categoryFilter)) return false;
    if (!filterValueMatches(stockStatus(i), stockFilter)) return false;
    if (!filterValueMatches(itemType(i), typeFilter)) return false;
    return textMatches(i, query, ["name", "item_name", "category", "description", "price_unit", "status", "set_contents", "set_components", "components"]);
  });

  const body = $("#inventoryBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((i) => {
    const name = firstValue(i, ["item_name", "name"], "Item");
    const qty = Number(firstValue(i, ["quantity", "qty", "stock"], 0));
    return `<tr>
      <td><div class="item-cell">${imageThumb(i)}<div><strong>${esc(name)}</strong><small>${esc(firstValue(i, ["description", "sku"], ""))}</small></div></div></td>
      <td>${esc(firstValue(i, ["category", "cat"], "—"))}</td>
      <td>${formatCount(totalQty(i))}</td>
      <td>${formatCount(reservedQty(i))}</td>
      <td>${formatCount(availableQty(i))}</td>
      <td>${formatCount(damagedLostQty(i))}</td>
      <td>${esc(firstValue(i, ["price_unit", "unit"], "per item"))}</td>
      <td>${badge(firstValue(i, ["status"], stockStatus(i)))}</td>
      <td><div class="row-actions"><button class="row-action" type="button" data-inventory-view="${esc(firstValue(i, ["id", "item_id"], ""))}">View</button><button class="row-action" type="button" data-inventory-edit="${esc(firstValue(i, ["id", "item_id"], ""))}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(9, "rental assets", inventory.length ? "filtered" : "empty");
}

function renderShopItems() {
  const items = appState.data.inventory.filter(isShopItem);
  populateSelect("shopCategoryFilter", items.map((i) => firstValue(i, ["category", "cat"])), "All Categories");
  populateSelect("shopStockFilter", items.map((i) => stockStatus(i)), "All Statuses");

  setText("shopTotal", formatCount(items.length));
  setText("shopInStock", formatCount(items.filter((i) => stockStatus(i) === "In Stock").length));
  setText("shopLowStock", formatCount(items.filter((i) => stockStatus(i) === "Low Stock").length));
  setText("shopOutStock", formatCount(items.filter((i) => stockStatus(i) === "Out of Stock").length));

  const categoryFilter = $("#shopCategoryFilter")?.value || "";
  const stockFilter = $("#shopStockFilter")?.value || "";
  const customFilter = $("#shopCustomFilter")?.value || "";
  const query = $("#shopSearch")?.value || "";
  const filtered = items.filter((i) => {
    const custom = isCustomizable(i);
    if (!filterValueMatches(firstValue(i, ["category", "cat"]), categoryFilter)) return false;
    if (!filterValueMatches(stockStatus(i), stockFilter)) return false;
    if (customFilter === "yes" && !custom) return false;
    if (customFilter === "no" && custom) return false;
    return textMatches(i, query, ["name", "item_name", "category", "description", "price_unit", "status", "size_options", "color_options", "variants"]);
  });

  const body = $("#shopItemsBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((item) => {
    const id = firstValue(item, ["id", "item_id"], "");
    const variants = asArray(firstValue(item, ["variants"], []));
    const variantText = variants.length
      ? variants.slice(0, 3).map(v => [v.color, v.size].filter(Boolean).join(" / ") || "Variant").join(", ")
      : "—";
    return `<tr>
      <td><div class="item-cell">${imageThumb(item)}<div><strong>${esc(firstValue(item, ["item_name", "name"], "Product"))}</strong><small>${esc(firstValue(item, ["description", "sku"], ""))}</small></div></div></td>
      <td>${esc(firstValue(item, ["category", "cat"], "—"))}</td>
      <td>${formatCount(totalQty(item))} ${badge(stockStatus(item))}</td>
      <td>${esc(variantText)}${variants.length > 3 ? ` <small>+${formatCount(variants.length - 3)} more</small>` : ""}</td>
      <td>${formatPeso(firstValue(item, ["price", "rate", "amount"], 0))}</td>
      <td>${esc(firstValue(item, ["price_unit", "unit"], "per item"))}</td>
      <td>${boolLabel(isCustomizable(item))}</td>
      <td>${badge(firstValue(item, ["status"], stockStatus(item)))}</td>
      <td><div class="row-actions"><button class="row-action" type="button" data-inventory-view="${esc(id)}">View</button><button class="row-action" type="button" data-inventory-edit="${esc(id)}">Edit</button></div></td>
    </tr>`;
  }).join("") : emptyRow(9, "products", items.length ? "filtered" : "empty");
}

function inventoryItemTypeRaw(item) {
  return normalize(firstValue(item, ["item_type", "type"], ""));
}

function isRentalAsset(item) {
  return ["for_rent", "event_addon"].includes(inventoryItemTypeRaw(item));
}

function isShopItem(item) {
  return inventoryItemTypeRaw(item) === "for_sale";
}

function totalQty(item) {
  return Number(firstValue(item, ["base_quantity", "total_quantity", "total_qty", "quantity", "qty", "stock"], 0));
}

function reservedQty(item) {
  return Number(firstValue(item, ["reserved_quantity", "reserved_qty", "qty_reserved"], 0));
}

function damagedLostQty(item) {
  return Number(firstValue(item, ["damaged_lost_qty", "damaged_lost_quantity"], Number(firstValue(item, ["qty_damaged"], 0)) + Number(firstValue(item, ["qty_lost"], 0))));
}

function availableQty(item) {
  const explicit = firstValue(item, ["available_quantity", "available_qty"], null);
  if (explicit !== null) return Number(explicit || 0);
  return Math.max(0, totalQty(item) - reservedQty(item) - damagedLostQty(item));
}

function stockStatus(item) {
  const raw = normalize(firstValue(item, ["stock_status", "availability", "status"], ""));
  if (raw.includes("low")) return "Low Stock";
  if (raw.includes("out")) return "Out of Stock";
  const qty = Number(firstValue(item, ["quantity", "qty", "stock"], 0));
  const threshold = Number(firstValue(item, ["low_stock_threshold", "threshold"], 10));
  if (qty <= 0) return "Out of Stock";
  if (qty <= threshold) return "Low Stock";
  return "In Stock";
}

function itemType(item) {
  const raw = normalize(firstValue(item, ["item_type", "type"], ""));
  if (raw === "for_rent" || raw === "rent") return "For Rent";
  if (raw === "for_sale" || raw === "sale") return "For Sale";
  if (raw === "event_addon" || raw === "addon") return "Event Add-on";
  return firstValue(item, ["item_type", "type"], "Item");
}
