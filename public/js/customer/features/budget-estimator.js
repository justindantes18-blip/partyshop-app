function getCheckedValues(selector) {
  return [...document.querySelectorAll(selector)]
    .filter(input => input.checked)
    .map(input => String(input.value || "").trim())
    .filter(Boolean);
}

function toggleOtherFieldFromCheckbox(checkbox) {
  if (!checkbox) return;
  const otherId = checkbox.dataset.otherInput || "";
  const otherInput = document.getElementById(otherId);
  const wrap = document.getElementById(`${otherId}-wrap`) || otherInput?.closest(".ai-other-service-field, .ai-other-item-field");
  if (wrap) wrap.classList.toggle("is-hidden", !checkbox.checked);
  if (otherInput && !checkbox.checked) otherInput.value = "";
}

function getNeededServices(prefix = "be") {
  return getCheckedValues(`[data-needed-service][data-prefix="${prefix}"]`);
}

function getEstimatorSuggestedQuantity(card) {
  const prefix = card?.querySelector("[data-estimator-need]")?.dataset.prefix || "be";
  const key = card?.querySelector("[data-estimator-need]")?.dataset.key || "";
  const guests = Math.max(1, Number(document.getElementById(`${prefix}-guest-count`)?.value || 1));
  const catering = Number(document.getElementById(`${prefix}-catering-pax`)?.value || 0);
  if (["chairs", "souvenirs", "invitations", "party_favors", "personalized_items"].includes(key)) return guests;
  if (key === "tables") return Math.max(1, Math.ceil(guests / 8));
  if (key === "tableware") return Math.max(1, document.getElementById(`${prefix}-service-catering`)?.checked && catering > 0 ? catering : guests);
  return 1;
}

function syncEstimatorNeedCard(card, restoreAuto = false) {
  const checkbox = card?.querySelector("[data-estimator-need]"); const quantity = card?.querySelector("[data-estimator-quantity]"); const suggested = card?.querySelector("[data-estimator-suggested]");
  if (!checkbox) return;
  card.classList.toggle("is-selected", checkbox.checked);
  if (!quantity) return;
  quantity.disabled = !checkbox.checked; quantity.tabIndex = checkbox.checked ? 0 : -1;
  if (restoreAuto) quantity.dataset.quantityMode = "auto";
  if (!quantity.dataset.quantityMode) quantity.dataset.quantityMode = "auto";
  if (checkbox.checked && quantity.dataset.quantityMode === "auto") quantity.value = String(getEstimatorSuggestedQuantity(card));
  if (suggested) suggested.hidden = !checkbox.checked || quantity.dataset.quantityMode === "auto";
}

function applyEstimatorQuantitySuggestions(prefix) {
  document.querySelectorAll(`[data-estimator-need][data-prefix="${prefix}"]`).forEach(input => syncEstimatorNeedCard(input.closest("[data-estimator-card]")));
}

function syncBudgetEstimatorServiceCards(prefix = "be") {
  document.querySelectorAll(`[data-needed-service][data-prefix="${prefix}"]`).forEach(input => {
    input.closest("[data-estimator-service-card]")?.classList.toggle("is-selected", input.checked);
  });
}

function collectEstimatorPhysicalNeeds(prefix, kind) {
  const result = [];
  for (const input of document.querySelectorAll(`[data-estimator-need][data-prefix="${prefix}"][data-kind="${kind}"]:checked`)) {
    const card = input.closest("[data-estimator-card]"); const quantityInput = card?.querySelector("[data-estimator-quantity]"); const quantity = input.dataset.key === "decorations" ? 1 : Number(quantityInput?.value);
    const error = card?.querySelector("[data-estimator-quantity-error]");
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) { if (error) { error.textContent = "Enter a whole quantity from 1 to 10,000."; error.hidden = false; } quantityInput?.focus(); throw new Error("Invalid estimator quantity."); }
    if (error) { error.hidden = true; error.textContent = ""; }
    result.push({ key: input.dataset.key, label: input.dataset.label, quantity });
  }
  return result;
}

function syncBudgetEstimatorCateringPax(prefix = "be") {
  const selected = Boolean(document.getElementById(`${prefix}-service-catering`)?.checked);
  const wrap = document.getElementById(`${prefix}-catering-pax-wrap`);
  const input = document.getElementById(`${prefix}-catering-pax`);
  wrap?.classList.toggle("is-hidden", !selected);
  if (input) { input.disabled = !selected; input.required = selected; input.tabIndex = selected ? 0 : -1; input.setAttribute("aria-required", String(selected)); if (!selected) input.value = ""; }
  syncBudgetEstimatorServiceCards(prefix);
}

function clearBudgetEstimator(prefix = "be") {
  [`${prefix}-event-type`, `${prefix}-event-type-other`, `${prefix}-event-date`, `${prefix}-guest-count`, `${prefix}-budget-goal`, `${prefix}-style`, `${prefix}-catering-pax`, `${prefix}-notes`].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  toggleOtherEventInput(prefix);

  ["catering", "photography", "host", "entertainment", "sound", "light"].map(key => `${prefix}-service-${key}`).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.checked = false;
    toggleOtherFieldFromCheckbox(el);
  });
  syncBudgetEstimatorCateringPax(prefix);
  document.querySelectorAll(`[data-estimator-need][data-prefix="${prefix}"]`).forEach(input => { input.checked = false; const card = input.closest("[data-estimator-card]"); const quantity = card?.querySelector("[data-estimator-quantity]"); if (quantity) { quantity.value = "1"; quantity.dataset.quantityMode = "auto"; } syncEstimatorNeedCard(card, true); });

  const resultBox = document.getElementById(`${prefix}-budget-estimator-result`) ||
                    document.getElementById("budget-estimator-result");

  if (resultBox) resultBox.innerHTML = prefix === "cbe" ? renderCustomerAiEmptyState("budget") : "";
}

async function runBudgetEstimator(prefix = "be") {
  const eventType = getEventTypeWithOther(prefix);
  const guestCount = Number(document.getElementById(`${prefix}-guest-count`)?.value || 0);
  const eventDate = document.getElementById(`${prefix}-event-date`)?.value || "";
  const budgetGoal = Number(document.getElementById(`${prefix}-budget-goal`)?.value || 0);
  const stylePreference = document.getElementById(`${prefix}-style`)?.value || "";
  const neededServices = getNeededServices(prefix);
  const optionalNotes = document.getElementById(`${prefix}-notes`)?.value.trim() || "";
  const cateringSelected = neededServices.includes("Catering");
  const cateringPax = cateringSelected ? Number(document.getElementById(`${prefix}-catering-pax`)?.value || 0) : null;
  let neededRentals; let neededShopItems;
  try { neededRentals = collectEstimatorPhysicalNeeds(prefix, "rental"); neededShopItems = collectEstimatorPhysicalNeeds(prefix, "shop_item"); }
  catch { return; }

  const resultBox = document.getElementById(`${prefix}-budget-estimator-result`) ||
                    document.getElementById("budget-estimator-result");
                    

  if (!resultBox) return;

  const selectedEventType = document.getElementById(`${prefix}-event-type`)?.value || "";
  if (!selectedEventType) { showCustomAlert("Please select an event type.", "Missing Event Type"); return; }
  if (!eventType) { showCustomAlert("Please specify the event type.", "Missing Event Type"); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || eventDate < getTodayLocalDateString()) { showCustomAlert("Select today or a future Event Date.", "Invalid Event Date"); return; }
  if (!Number.isInteger(guestCount) || guestCount <= 0) { showCustomAlert("Guest Count must be a whole number from 1 to 100.", "Invalid Guest Count"); return; }
  if (guestCount >= 101) { showCustomAlert("We only cater events with up to 100 guests. Please contact Yus Party Shop directly for larger events.", "Guest Limit Reached"); return; }
  if (cateringSelected && (!Number.isInteger(cateringPax) || cateringPax < 1 || cateringPax > 100)) { showCustomAlert("Catering Pax must be a whole number from 1 to 100.", "Invalid Catering Pax"); return; }
  if (!Number.isFinite(budgetGoal) || budgetGoal < 1 || budgetGoal > 10000000 || !/^\d+(?:\.\d{1,2})?$/.test(String(document.getElementById(`${prefix}-budget-goal`)?.value || ""))) { showCustomAlert("Target Budget must be from ₱1 to ₱10,000,000 with no more than two decimal places.", "Invalid Target Budget"); return; }
  if (optionalNotes.length > 1000) { showCustomAlert("Optional Notes must be 1,000 characters or fewer.", "Notes Too Long"); return; }
  setCustomerAiActionBusy(`${prefix}-estimate-btn`, true, "Preparing estimate…");
  resultBox.innerHTML = `
    <div class="budget-result-card">
      <div class="budget-result-title">Analyzing your event...</div>
      <div class="budget-result-sub">Current eligible Packages, Services, and items are being reviewed.</div>
    </div>
  `;

  try {
    const response = await fetch("/api/budget-estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event_type: eventType,
        event_date: eventDate,
        guest_count: guestCount,
        catering_pax: cateringPax,
        target_budget: budgetGoal,
        style_preference: stylePreference,
        needed_services: neededServices,
        needed_rentals: neededRentals,
        needed_shop_items: neededShopItems,
        optional_notes: optionalNotes
      })
    });

    const data = await response.json();

    if (!response.ok) {
      resultBox.innerHTML = `<div class="field-error" role="alert">${escHtml(data.message || data.error || "Failed to estimate budget.")}</div>`;
      resultBox.focus();
      return;
    }

    const pkg = data.recommended_package || null;
    const reasoning = Array.isArray(data.reasoning) ? data.reasoning : [];
    const tips = Array.isArray(data.reduction_tips) ? data.reduction_tips : [];
    const additions = ["services", "rentals", "shop_items"].flatMap(group => (data.additions?.[group] || []).map(item => ({ ...item, group })));
    const selected = additions.map(item => item.name);
    const missing = [...(Array.isArray(data.missing_needs) ? data.missing_needs : []), ...(Array.isArray(data.unpriced_factors) ? data.unpriced_factors : [])];
    const alts = Array.isArray(data.alternatives) ? data.alternatives : [];
    const covered = Array.isArray(pkg?.covered_needs) ? pkg.covered_needs : [];
    const statusLabel = data.budget_status?.label || "Estimate ready";
    const statusMsg = data.budget_status?.message || "";
    const additionGroups = [["services", "Services"], ["rentals", "Rentals"], ["shop_items", "Shop Items"]].map(([key, label]) => { const items = data.additions?.[key] || []; return items.length ? `<section class="estimator-result-group"><h4>${label}</h4><ul class="budget-reason-list">${items.map(item => `<li><strong>${escHtml(item.name)}</strong>${key === "services" ? "" : `<br>Requested: ${Number(item.requested_quantity || item.quantity || 1)}<br>Included in Package: ${Number(item.package_covered_quantity || 0)}<br>Additional: ${Number(item.additional_quantity || item.quantity || 0)}`}<br>Unit Price: ${formatPesoHtml(Number(item.unit_price || 0))}<br>Subtotal: ${formatPesoHtml(Number(item.subtotal || 0))}</li>`).join("")}</ul></section>` : ""; }).join("");

    const packagesAction = prefix === "cbe"
      ? `<button class="btn btn-outline" onclick="custNav('packages')">View Packages</button><button class="btn btn-primary" onclick="openBuilderFromBudgetEstimator('cbe')">Open Custom Package Builder</button>`
      : `<button class="btn btn-outline" onclick="showSection('guest','packages')">View Packages</button><button class="btn btn-outline" onclick="switchView('auth','login')">Log In</button><button class="btn btn-primary" onclick="switchView('auth','register')">Create Account</button>`;

    resultBox.innerHTML = `
      <div class="budget-result-card">
        <div class="budget-result-title">Estimated Total</div>
        <div class="budget-result-price">${formatPesoHtml(Number(data.estimated_total || 0))}</div>

        <div class="budget-result-sub" style="margin-bottom:10px;">
          Target Budget: <strong>${formatPesoHtml(Number(data.target_budget || 0))}</strong><br>
          Difference: <strong>${formatPesoHtml(Math.abs(Number(data.difference || 0)))} ${Number(data.difference || 0) > 0 ? "above target" : "remaining"}</strong><br>
          Recommended: <strong>${pkg ? escHtml(pkg.name) : "No eligible starting Package selected"}</strong><br>
          Based on: <strong>${guestCount} guests</strong>${cateringSelected ? `, <strong>${cateringPax} Catering pax</strong>` : ""}${stylePreference ? `, <strong>${escHtml(stylePreference)}</strong> style` : ""}
        </div>

        <div class="budget-pill-wrap">
          <span class="budget-pill">${escHtml(statusLabel)}</span>
          ${selected.map(item => `<span class="budget-pill">${escHtml(item)}</span>`).join("")}
        </div>

        ${statusMsg ? `<div style="margin-top:10px;font-size:13px;color:var(--text-muted);">${escHtml(statusMsg)}</div>` : ""}

        ${additionGroups ? `<div style="margin-top:16px;"><strong>Estimated Additions</strong>${additionGroups}</div>` : ""}

        ${covered.length ? `<div style="margin-top:14px;"><strong>Covered by the Starting Package:</strong><ul class="budget-reason-list">${covered.map(item => `<li>${escHtml(item)}</li>`).join("")}</ul></div>` : ""}

        ${reasoning.length ? `
          <div style="margin-top:16px;">
            <strong>AI Reasoning:</strong>
            <ul class="budget-reason-list">
              ${reasoning.map(r => `<li>${escHtml(r)}</li>`).join("")}
            </ul>
          </div>` : ""}

        ${missing.length ? `
          <div style="margin-top:14px;">
            <strong>Unavailable items:</strong>
            <ul class="budget-reason-list">
              ${missing.map(m => `<li>${escHtml(m)}</li>`).join("")}
            </ul>
          </div>` : ""}

        ${tips.length ? `
          <div style="margin-top:14px;">
            <strong>Ways to lower your estimate:</strong>
            <ul class="budget-reason-list">
              ${tips.map(t => `<li>${escHtml(t)}</li>`).join("")}
            </ul>
          </div>` : ""}

        ${alts.length ? `
          <div style="margin-top:14px;">
            <strong>Other packages to consider:</strong>
            <ul class="budget-reason-list">
              ${alts.map(a => `<li>${escHtml(a.name)} — Package ${formatPesoHtml(Number(a.price || 0))}; estimated total ${formatPesoHtml(Number(a.estimated_total || 0))}</li>`).join("")}
            </ul>
          </div>` : ""}

        <div style="margin-top:16px;font-size:12px;color:var(--text-muted);">${escHtml(data.disclaimer || "")}</div>

        <div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap;">
          ${packagesAction}
        </div>
      </div>`;
    resultBox.focus();
  } catch (error) {
    console.error("Budget estimator error:", error);
    resultBox.innerHTML = `<div class="field-error" role="alert">Unable to connect to the server.</div>`;
    resultBox.focus();
  } finally {
    setCustomerAiActionBusy(`${prefix}-estimate-btn`, false);
  }
}

window.openBuilderFromBudgetEstimator = function (prefix = "cbe") {
  const services = getNeededServices(prefix);
  switchCustomerAiTab("builder");
  const copy = (from, to) => { const source = document.getElementById(`${prefix}-${from}`); const target = document.getElementById(to); if (source && target) target.value = source.value; };
  copy("event-type", "cpb-event-type"); copy("event-type-other", "cpb-event-type-other"); copy("event-date", "cpb-event-date"); copy("guest-count", "cpb-guest-count"); copy("catering-pax", "cpb-catering-pax"); copy("budget-goal", "cpb-budget"); copy("style", "cpb-style"); copy("notes", "cpb-customer-request");
  const compatible = new Map([["Catering", "catering"], ["Photography & Video", "photography"], ["Host / Emcee", "host_emcee"], ["Clown / Magician", "clown_magician"]]);
  document.querySelectorAll("[data-cpb-requirement][data-kind='service']").forEach(input => { input.checked = services.includes(input.value) || services.some(name => compatible.get(name) === input.dataset.key); window.syncCustomPackageRequirementCard?.(input); });
  for (const kind of ["rental", "shop_item"]) {
    const selected = collectEstimatorPhysicalNeeds(prefix, kind);
    document.querySelectorAll(`[data-cpb-requirement][data-kind="${kind}"]`).forEach(input => {
      const need = selected.find(item => item.key === input.dataset.key); input.checked = Boolean(need); window.syncCustomPackageRequirementCard?.(input);
      const quantity = input.closest("[data-cpb-card]")?.querySelector("[data-cpb-quantity]"); if (need && quantity) { quantity.value = String(input.dataset.key === "decorations" ? 1 : need.quantity); quantity.dataset.quantityMode = "manual"; }
    });
  }
  toggleOtherEventInput("cpb");
  if (services.some(name => ["Sound Operator", "Light Operator"].includes(name))) showCustomAlert("Sound Operator and Light Operator are planning-only estimator choices and were not copied into the checkout-enabled Custom Package Builder.", "Builder Prefill Notice");
  document.getElementById("customer-package-builder")?.scrollIntoView({ behavior: "smooth", block: "start" });
};
