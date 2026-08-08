// =======================================================
// CUSTOM PACKAGE BUILDER FRONTEND FIX
// Put this inside index.html <script>, NOT inside custBudget()
// =======================================================

window.customPackageBuilderCurrent = window.customPackageBuilderCurrent || null;
window.customPackageBuilderPlanId = window.customPackageBuilderPlanId || null;
window.customPackageBuilderPlanVersion = window.customPackageBuilderPlanVersion || null;
window.customPackageBuilderActivePlan = window.customPackageBuilderActivePlan || "requested";
window.customPackageBuilderPlanStale = false;

window.customPackageBuilderState = window.customPackageBuilderState || {
  customerRequest: "",
  eventType: "",
  eventDate: "",
  guestCount: null,
  cateringPax: null,
  budget: 0
};

window.syncCustomPackageRequirementCard = function (checkbox) {
  if (!checkbox?.matches("[data-cpb-requirement]")) return;
  const container = checkbox.closest("[data-cpb-card], .cpb-planning-preference");
  container?.classList.toggle("is-selected", checkbox.checked);
  container?.querySelectorAll("[data-cpb-priority], [data-cpb-quantity]").forEach(control => {
    control.disabled = !checkbox.checked;
    control.tabIndex = checkbox.checked ? 0 : -1;
  });
  if (checkbox.dataset.key === "catering" && checkbox.dataset.kind === "service") {
    const wrap = document.getElementById("cpb-catering-pax-wrap");
    const input = document.getElementById("cpb-catering-pax");
    wrap?.classList.toggle("is-hidden", !checkbox.checked);
    if (input) {
      input.disabled = !checkbox.checked;
      input.required = checkbox.checked;
      input.setAttribute("aria-required", String(checkbox.checked));
    }
    if (!checkbox.checked) {
      const error = document.getElementById("cpb-catering-pax-error");
      if (error) { error.hidden = true; error.textContent = ""; }
    }
  }
  document.querySelectorAll("[data-cpb-group]").forEach(group => {
    const count = group.querySelectorAll(`[data-cpb-requirement][data-kind="${group.dataset.cpbGroup}"]:checked`).length;
    const output = group.querySelector("[data-cpb-selected-count]");
    if (output) output.textContent = `${count} selected`;
  });
  window.applyCustomPackageQuantitySuggestions?.();
};

function cpbAttendanceValue(id) {
  const value = String(document.getElementById(id)?.value || "").trim();
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 10000 ? Number(value) : null;
}

function cpbSuggestedQuantity(checkbox) {
  const key = checkbox?.dataset.key || "";
  const general = cpbAttendanceValue("cpb-guest-count");
  const cateringActive = Boolean(document.querySelector('[data-cpb-requirement][data-kind="service"][data-key="catering"]:checked'));
  const catering = cateringActive ? cpbAttendanceValue("cpb-catering-pax") : null;
  const fallback = general || catering;
  if (!fallback && key !== "tableware") return null;
  if (["chairs", "invitations", "souvenirs", "party_favors", "personalized_items"].includes(key)) return fallback;
  if (key === "tables") return Math.ceil(fallback / 8);
  if (key === "tableware") return cateringActive ? catering : general;
  return null;
}

window.applyCustomPackageQuantitySuggestions = function ({ force = false } = {}) {
  document.querySelectorAll("[data-cpb-requirement]:checked").forEach(checkbox => {
    const quantity = checkbox.closest("[data-cpb-card]")?.querySelector("[data-cpb-quantity]");
    if (!quantity) return;
    const suggestion = cpbSuggestedQuantity(checkbox);
    let action = quantity.closest("label")?.querySelector("[data-cpb-use-suggested]");
    if (suggestion == null) {
      action?.remove();
      quantity.dataset.quantityMode ||= "auto";
      return;
    }
    if (!action) {
      action = document.createElement("button");
      action.type = "button";
      action.dataset.cpbUseSuggested = "1";
      action.className = "cpb-use-suggested";
      action.textContent = "Use suggested quantity";
      quantity.closest("label")?.append(action);
    }
    action.dataset.suggestedQuantity = String(suggestion);
    action.hidden = quantity.dataset.quantityMode !== "manual";
    if (force || quantity.dataset.quantityMode !== "manual") {
      quantity.value = String(suggestion);
      quantity.dataset.quantityMode = "auto";
      action.hidden = true;
    }
  });
};

window.markCustomPackagePlanStale = function () {
  if (!window.customPackageBuilderCurrent || window.customPackageBuilderPlanStale) return;
  window.customPackageBuilderPlanStale = true;
  const button = document.getElementById("cpb-configure-plan-btn");
  if (button) button.disabled = true;
  const notice = document.getElementById("cpb-stale-plan-message");
  if (notice) notice.hidden = false;
};

window.getCustomPackageBuilderRequirements = function () {
  return Array.from(document.querySelectorAll("[data-cpb-requirement]:checked")).map(checkbox => {
    const container = checkbox.closest("[data-cpb-card], .cpb-planning-preference");
    const quantityInput = container?.querySelector("[data-cpb-quantity]");
    const quantity = quantityInput ? Number(quantityInput.value) : 1;
    return {
      key: checkbox.dataset.key,
      kind: checkbox.dataset.kind,
      label: checkbox.value,
      priority: container?.querySelector("[data-cpb-priority]")?.value || "preferred",
      quantity
    };
  });
};

document.addEventListener("change", event => {
  const checkbox = event.target.closest("[data-cpb-requirement]");
  if (checkbox) window.syncCustomPackageRequirementCard(checkbox);
  if (event.isTrusted && event.target.matches("[data-cpb-requirement], [data-cpb-priority], [data-cpb-quantity], #cpb-event-type, #cpb-event-type-other, #cpb-event-date, #cpb-guest-count, #cpb-catering-pax, #cpb-budget, #cpb-style, #cpb-customer-request, #cpb-use-base-package")) window.markCustomPackagePlanStale();
});

document.addEventListener("input", event => {
  if (!event.target.matches("[data-cpb-quantity], #cpb-event-type-other, #cpb-event-date, #cpb-guest-count, #cpb-catering-pax, #cpb-budget, #cpb-customer-request")) return;
  if (event.target.matches("[data-cpb-quantity]")) {
    event.target.dataset.quantityMode = "manual";
    const action = event.target.closest("label")?.querySelector("[data-cpb-use-suggested]");
    if (action) action.hidden = false;
  }
  if (event.target.matches("#cpb-guest-count, #cpb-catering-pax")) window.applyCustomPackageQuantitySuggestions();
  if (event.isTrusted) window.markCustomPackagePlanStale();
});

document.addEventListener("click", event => {
  const suggested = event.target.closest("[data-cpb-use-suggested]");
  if (suggested) {
    const quantity = suggested.closest("label")?.querySelector("[data-cpb-quantity]");
    if (quantity) { quantity.dataset.quantityMode = "auto"; quantity.value = suggested.dataset.suggestedQuantity || "1"; suggested.hidden = true; }
    window.markCustomPackagePlanStale();
    return;
  }
  const card = event.target.closest("[data-cpb-card]");
  if (!card || event.target.closest("input, select, option, button, textarea, label, .cpb-requirement-controls, [data-cpb-priority], [data-cpb-quantity], .cpb-conditional-field")) return;
  card.querySelector("[data-cpb-requirement]")?.click();
});

document.addEventListener("blur", event => {
  const input = event.target.closest?.("[data-cpb-quantity]");
  if (!input) return;
  const number = Number(input.value);
  input.value = Number.isInteger(number) ? String(Math.min(10000, Math.max(1, number))) : "1";
}, true);

function setCpbInlineError(element, message) {
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
}

function validateCustomPackageStructuredInputs() {
  let firstInvalid = null;
  document.querySelectorAll("[data-cpb-quantity-error]").forEach(error => setCpbInlineError(error, ""));
  document.querySelectorAll("[data-cpb-requirement]:checked").forEach(checkbox => {
    const card = checkbox.closest("[data-cpb-card]");
    const quantity = card?.querySelector("[data-cpb-quantity]");
    if (quantity && (!/^\d+$/.test(quantity.value.trim()) || Number(quantity.value) < 1 || Number(quantity.value) > 10000)) {
      setCpbInlineError(card.querySelector("[data-cpb-quantity-error]"), "Qty must be a whole number from 1 to 10,000.");
      firstInvalid ||= quantity;
    }
  });
  firstInvalid?.focus();
  return !firstInvalid;
}

window.buildCustomPackageFromAI = async function () {
  const selectedEventType = document.getElementById("cpb-event-type")?.value || "";
  const eventType = getEventTypeWithOther("cpb");
  const eventDate = document.getElementById("cpb-event-date")?.value || "";
  const guestCountInput = document.getElementById("cpb-guest-count");
  const guestCountText = guestCountInput?.value.trim() || "";
  const guestCount = guestCountText ? Number(guestCountText) : null;
  const budgetInput = document.getElementById("cpb-budget");
  const budgetText = budgetInput?.value.trim() || "";
  const budget = budgetText ? Number(budgetText) : null;
  const stylePreference = document.getElementById("cpb-style")?.value || "";
  const optionalNotes = document.getElementById("cpb-customer-request")?.value.trim() || "";
  const resultBox = document.getElementById("cpb-result");
  const requirements = window.getCustomPackageBuilderRequirements();
  const physicalRequirements = requirements.filter(requirement => ["service", "rental", "shop_item"].includes(requirement.kind));
  const guestError = document.getElementById("cpb-guest-count-error");
  const cateringSelected = requirements.some(requirement => requirement.kind === "service" && requirement.key === "catering");
  const cateringPaxInput = document.getElementById("cpb-catering-pax");
  const cateringPaxText = cateringSelected ? cateringPaxInput?.value.trim() || "" : "";
  const cateringPax = cateringPaxText ? Number(cateringPaxText) : null;
  const cateringPaxError = document.getElementById("cpb-catering-pax-error");
  const planningError = document.getElementById("cpb-planning-input-error");
  const budgetError = document.getElementById("cpb-budget-error");

  if (guestError) {
    guestError.hidden = true;
    guestError.textContent = "";
  }
  setCpbInlineError(cateringPaxError, "");
  setCpbInlineError(planningError, "");
  setCpbInlineError(budgetError, "");
  if (guestCount !== null && (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 10000)) {
    if (guestError) {
      guestError.textContent = "Guest Count must be a whole number from 1 to 10,000.";
      guestError.hidden = false;
    }
    guestCountInput?.focus();
    return;
  }
  if (!budgetText) {
    setCpbInlineError(budgetError, "Enter your target budget.");
    budgetInput?.focus();
    return;
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(budgetText) || !Number.isFinite(budget) || budget < 1 || budget > 10000000) {
    setCpbInlineError(budgetError, "Target Budget must be from ₱1 to ₱10,000,000.");
    budgetInput?.focus();
    return;
  }
  if (!selectedEventType || !eventType || !eventDate) {
    showCustomAlert(
      "Please complete the event type, event date, and target budget.",
      "Missing Fields"
    );
    return;
  }
  if (!physicalRequirements.length && !/[\p{L}\p{N}]/u.test(optionalNotes)) {
    setCpbInlineError(planningError, "Select at least one Service, Rental, or Shop Item, or describe what you need.");
    (document.querySelector('[data-cpb-requirement][data-kind="service"]') || document.getElementById("cpb-customer-request"))?.focus();
    return;
  }
  if (!validateCustomPackageStructuredInputs()) return;
  if (cateringSelected && !cateringPaxText) {
    setCpbInlineError(cateringPaxError, "Enter how many pax the Catering service should serve.");
    cateringPaxInput?.focus();
    return;
  }
  if (cateringSelected && (!/^\d+$/.test(cateringPaxText) || !Number.isInteger(cateringPax) || cateringPax < 1 || cateringPax > 10000)) {
    setCpbInlineError(cateringPaxError, "Catering Pax must be a whole number from 1 to 10,000.");
    cateringPaxInput?.focus();
    return;
  }

  setCustomerAiActionBusy("cpb-generate-btn", true, "Generating...");

  window.customPackageBuilderState = {
    customerRequest: optionalNotes,
    eventType,
    eventDate,
    guestCount,
    cateringPax,
    budget,
    stylePreference,
    requirements
  };

  window.customPackageBuilderCurrent = null;

  if (resultBox) {
    resultBox.innerHTML = `
      <div class="custom-builder-loading">
        <div class="custom-builder-loading-icon">
          <span class="material-symbols-rounded">auto_awesome</span>
        </div>
        <div>
          <strong>Building your custom package...</strong>
          <p>The AI is checking available packages and add-ons.</p>
        </div>
      </div>
    `;
  }

  try {
    const response = await fetch("/api/ai/package-builder", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        customer_request: optionalNotes,
        event_type: eventType,
        event_date: eventDate,
        guest_count: guestCount,
        catering_pax: cateringSelected ? cateringPax : null,
        budget: budget,
        style_preference: stylePreference,
        allow_base_package: document.getElementById("cpb-use-base-package")?.checked !== false,
        requirements
      })
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
      if (resultBox) resultBox.innerHTML = "";
      showCustomAlert(result.message || "Failed to build custom package.", "Error");
      return;
    }

    window.customPackageBuilderCurrent = result.data;
    window.customPackageBuilderPlanId = result.data?.plan_id || null;
    window.customPackageBuilderPlanVersion = Number(result.data?.plan_version) || null;
    window.customPackageBuilderActivePlan = "requested";
    window.customPackageBuilderPlanStale = false;
    window.renderCustomPackageBuilderResult(result.data, false);

  } catch (error) {
    console.error("Custom package builder error:", error);

    if (resultBox) resultBox.innerHTML = "";
    showCustomAlert("Unable to connect to the custom package builder.", "Error");
  } finally {
    setCustomerAiActionBusy("cpb-generate-btn", false);
  }
};

window.selectCustomPackagePlanTab = function (tab) {
  if (!window.customPackageBuilderCurrent) return;
  if (tab === "best_fit" && !window.customPackageBuilderCurrent.best_fit_plan) return;
  window.customPackageBuilderActivePlan = tab === "best_fit" ? "best_fit" : "requested";
  window.renderCustomPackageBuilderResult(window.customPackageBuilderCurrent);
  requestAnimationFrame(() => document.getElementById(`cpb-${window.customPackageBuilderActivePlan}-tab`)?.focus());
};

window.handleCustomPackagePlanTabKeydown = function (event) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const bestFitAvailable = Boolean(window.customPackageBuilderCurrent?.best_fit_plan);
  const next = event.key === "Home"
    ? "requested"
    : event.key === "End"
      ? (bestFitAvailable ? "best_fit" : "requested")
      : window.customPackageBuilderActivePlan === "requested" && bestFitAvailable ? "best_fit" : "requested";
  window.selectCustomPackagePlanTab(next);
};

window.modifyCustomPackageFromAI = async function () {
  const input = document.getElementById("cpb-modification-request");
  const button = document.getElementById("cpb-modify-btn");
  const text = input?.value.trim() || "";
  if (!window.customPackageBuilderPlanId || !window.customPackageBuilderPlanVersion || !/[\p{L}\p{N}]/u.test(text)) return showCustomAlert("Describe how you want the plans updated.", "Update Plans");
  if (text.length > 800) return showCustomAlert("Plan updates must be 800 characters or fewer.", "Update Plans");
  if (button) { button.disabled = true; button.textContent = "Updating Plans..."; }
  try {
    const response = await fetch("/api/ai/package-builder/modify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan_id: window.customPackageBuilderPlanId, plan_version: window.customPackageBuilderPlanVersion, modification_request: text }) });
    const result = await response.json();
    if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to update the plans.", result.requires_regeneration ? "Generate Again" : "Update Failed");
    window.customPackageBuilderCurrent = result.data;
    window.customPackageBuilderPlanId = result.data.plan_id;
    window.customPackageBuilderPlanVersion = Number(result.data.plan_version);
    window.customPackageBuilderPlanStale = false;
    window.renderCustomPackageBuilderResult(result.data);
    const updatedInput = document.getElementById("cpb-modification-request"); if (updatedInput) updatedInput.value = "";
    if (result.data.modification_summary) showCustomAlert(result.data.modification_summary, "Plans Updated");
  } catch { showCustomAlert("Unable to connect to the AI planner. Your current plans were preserved.", "Update Failed"); }
  finally { const current = document.getElementById("cpb-modify-btn"); if (current) { current.disabled = false; current.textContent = "Update Plans"; } }
};

window.renderCustomPackageBuilderResult = function (data) {
  const box = document.getElementById("cpb-result"); if (!box) return;
  const requested = data?.requested_plan; const bestFit = data?.best_fit_plan;
  const active = window.customPackageBuilderActivePlan === "best_fit" && bestFit ? "best_fit" : "requested";
  const plan = active === "best_fit" ? bestFit : requested;
  if (!plan) { box.innerHTML = renderCustomerAiEmptyState("builder"); return; }
  const details = data.event_details || {}; const comparison = data.budget_comparison || {};
  const planExpired = !data.expires_at || !Number.isFinite(Date.parse(data.expires_at)) || Date.parse(data.expires_at) <= Date.now();
  const renderItems = (items, label) => Array.isArray(items) && items.length ? items.map(item => `<div class="custom-builder-addon-item"><div><strong>${escHtml(item.name || "Selected record")}</strong><p>${escHtml(item.reason || "")}</p><small>${escHtml(item.category || label)} • Qty ${Number(item.quantity || 1)} • ${escHtml(String(item.priority || "preferred").replaceAll("_", " "))}${item.requirements_satisfied?.length ? ` • Satisfies: ${item.requirements_satisfied.map(value => escHtml(value)).join(", ")}` : ""}${item.configuration_required ? " • Configuration required" : ""}</small></div><div class="custom-builder-addon-price"><span>${Number(item.quantity || 1)} × ${formatPesoHtml(Number(item.unit_price || 0))}</span><strong>${formatPesoHtml(Number(item.subtotal || 0))}</strong></div></div>`).join("") : `<div class="custom-builder-empty"><p>No ${escHtml(label.toLowerCase())} selected.</p></div>`;
  const coverage = plan.requirement_coverage || { covered: [], partial: [], unmet: [] };
  const coverageHtml = [...(coverage.covered || []).map(item => `<p><strong>Covered — ${escHtml(item.label)}</strong>: ${Number(item.fulfilled_quantity)} of ${Number(item.requested_quantity)}</p>`), ...(coverage.partial || []).map(item => `<p><strong>Partially fulfilled — ${escHtml(item.label)}</strong>: ${Number(item.fulfilled_quantity)} of ${Number(item.requested_quantity)}</p>`), ...(coverage.unmet || []).map(item => `<p><strong>Unmet — ${escHtml(item.label)}</strong>: ${escHtml(item.reason || "Unavailable")}</p>`)].join("") || "<p>No structured physical requirements.</p>";
  const groupNames = { substituted: "Substitutions", package_changed: "Substitutions", quantity_reduced: "Quantity Reductions", optional_removed: "Removed Optional Needs", preferred_removed: "Removed Optional Needs", became_unmet: "Unmet Requirements", unchanged_due_to_must_have: "Preserved Must-have Needs" };
  const adjustments = Array.isArray(data.adjustments) ? data.adjustments : [];
  const adjustmentsHtml = [...new Set(adjustments.map(item => groupNames[item.type]).filter(Boolean))].map(name => `<div class="cpb-adjustment-group"><h4>${name}</h4>${adjustments.filter(item => groupNames[item.type] === name).map(item => `<div><strong>${escHtml(item.requirement_label)}</strong><p>${item.from ? escHtml(item.from.name) : "None"} → ${item.to ? escHtml(item.to.name) : "Removed"}; Qty ${Number(item.quantity_before || 0)} → ${Number(item.quantity_after || 0)}${item.trusted_savings ? `; Savings ${formatPesoHtml(Number(item.trusted_savings))}` : ""}</p><small>${escHtml(item.reason || "")}</small></div>`).join("")}</div>`).join("");
  const budgetMessage = data.best_fit_status === "requested_plan_already_fits" ? "Your Requested Plan already fits the Target Budget. No budget adjustment was needed." : data.best_fit_status === "best_effort_over_budget" ? `Best available fit is still ${formatPesoHtml(Number(comparison.best_fit_shortage || 0))} over the Target Budget because the Must-have requirements were preserved.` : data.best_fit_status === "unavailable" ? "The Requested Plan was created, but the AI could not generate a valid Best-Fit Plan. Please try updating the plan." : "";
  box.innerHTML = `<article class="custom-builder-output"><div class="custom-builder-output-head"><div><span class="custom-builder-kicker">AI Custom Plan</span><h2>Requested Plan and Best-Fit Plan</h2><p>OpenAI selected eligible records; displayed pricing is trusted server data.</p></div><div class="custom-builder-total-box"><span>Target Budget</span><strong>${formatPesoHtml(Number(data.target_budget || 0))}</strong></div></div>
  <section class="custom-builder-section"><h3>Event Details</h3><div class="custom-builder-summary-grid"><div><span>Event Type</span><strong>${escHtml(details.event_type || "")}</strong></div><div><span>Event Date</span><strong>${escHtml(details.event_date || "")}</strong></div>${details.guest_count ? `<div><span>Guest Count</span><strong>${Number(details.guest_count)}</strong></div>` : ""}${details.catering_pax ? `<div><span>Catering Pax</span><strong>${Number(details.catering_pax)}</strong></div>` : ""}${details.style_preference ? `<div><span>Style Preference</span><strong>${escHtml(details.style_preference)}</strong></div>` : ""}<div><span>Target Budget</span><strong>${formatPesoHtml(Number(data.target_budget || 0))}</strong></div></div></section>
  <div class="cpb-plan-tabs" role="tablist" aria-label="AI plan choices"><button id="cpb-requested-tab" type="button" role="tab" class="${active === "requested" ? "is-active" : ""}" aria-selected="${active === "requested"}" aria-controls="cpb-plan-description" tabindex="${active === "requested" ? "0" : "-1"}" onclick="selectCustomPackagePlanTab('requested')" onkeydown="handleCustomPackagePlanTabKeydown(event)">Requested Plan</button><button id="cpb-best_fit-tab" type="button" role="tab" class="${active === "best_fit" ? "is-active" : ""}" aria-selected="${active === "best_fit"}" aria-controls="cpb-plan-description" tabindex="${active === "best_fit" ? "0" : "-1"}" ${bestFit ? "" : "disabled"} onclick="selectCustomPackagePlanTab('best_fit')" onkeydown="handleCustomPackagePlanTabKeydown(event)">Best-Fit Plan</button></div><p id="cpb-plan-description" class="cpb-plan-description" role="tabpanel" aria-labelledby="cpb-${active}-tab" tabindex="0">${active === "requested" ? "Shows the combination that best matches your selected requirements before budget adjustments." : "Adjusts Preferred and Optional needs where possible to work closer to your required Target Budget."}</p>
  <section class="custom-builder-section"><h3>Base Package or Set</h3><div class="custom-builder-base-card"><div><strong>${escHtml(plan.base_package?.name || "No base Package selected")}</strong><p>${escHtml(plan.base_package?.reason || "This plan uses standalone eligible records.")}</p>${plan.base_package ? `<small>Package • Qty 1 • ${escHtml(String(plan.base_package.priority || "preferred").replaceAll("_", " "))}${plan.base_package.requirements_satisfied?.length ? ` • Satisfies: ${plan.base_package.requirements_satisfied.map(value => escHtml(value)).join(", ")}` : ""}</small>` : ""}</div><span>${formatPesoHtml(Number(plan.base_package?.subtotal || 0))}</span></div></section><section class="custom-builder-section"><h3>Services</h3>${renderItems(plan.services, "Services")}</section><section class="custom-builder-section"><h3>Rentals</h3>${renderItems(plan.rentals, "Rentals")}</section><section class="custom-builder-section"><h3>Shop Items</h3>${renderItems(plan.shop_items, "Shop Items")}</section><section class="custom-builder-section"><h3>Requirement Coverage</h3><div class="custom-builder-note-box">${coverageHtml}</div></section>
  <section class="custom-builder-section"><h3>Budget Summary</h3><div class="custom-builder-summary-grid"><div><span>Plan Total</span><strong>${formatPesoHtml(Number(plan.total || 0))}</strong></div><div><span>Shortage</span><strong>${formatPesoHtml(Number(plan.shortage || 0))}</strong></div><div><span>Status</span><strong>${escHtml(String(plan.budget_status || "").replaceAll("_", " "))}</strong></div></div></section><section class="custom-builder-section"><h3>Budget Comparison</h3><div class="custom-builder-summary-grid"><div><span>Target Budget</span><strong>${formatPesoHtml(Number(comparison.target_budget || 0))}</strong></div><div><span>Requested Plan Total</span><strong>${formatPesoHtml(Number(comparison.requested_total || 0))}</strong></div><div><span>Requested Shortage</span><strong>${formatPesoHtml(Number(comparison.requested_shortage || 0))}</strong></div><div><span>Best-Fit Total</span><strong>${bestFit ? formatPesoHtml(Number(comparison.best_fit_total || 0)) : "Unavailable"}</strong></div><div><span>Best-Fit Shortage</span><strong>${bestFit ? formatPesoHtml(Number(comparison.best_fit_shortage || 0)) : "Unavailable"}</strong></div><div><span>Savings</span><strong>${formatPesoHtml(Number(comparison.savings_from_requested || 0))}</strong></div></div>${budgetMessage ? `<p class="cpb-budget-message">${escHtml(budgetMessage)}</p>` : ""}</section>${adjustmentsHtml ? `<section class="custom-builder-section"><h3>Adjustments</h3><div class="cpb-adjustments">${adjustmentsHtml}</div></section>` : ""}
  <div class="custom-builder-modify-box"><div class="custom-builder-reminder"><span class="material-symbols-rounded">info</span><p>Configure the selected trusted plan before checkout. Availability and pricing are checked again by the server.</p></div><p id="cpb-stale-plan-message" class="cpb-budget-message" ${window.customPackageBuilderPlanStale ? "" : "hidden"}>Your planning details changed. Generate the plans again before continuing.</p>${planExpired ? '<p class="cpb-budget-message">This plan has expired. Generate the plans again before continuing.</p>' : ""}<textarea id="cpb-modification-request" class="form-input" maxlength="800" rows="3" placeholder="Example: Use a simpler backdrop, keep 50 chairs, and remove optional souvenirs."></textarea><div class="custom-builder-actions"><button class="btn btn-outline" id="cpb-modify-btn" type="button" onclick="modifyCustomPackageFromAI()" ${data.plan_id && data.plan_version && !planExpired ? "" : "disabled"}>Update Plans</button><button class="btn btn-primary" id="cpb-configure-plan-btn" type="button" onclick="configureSelectedCustomPackagePlan()" ${data.plan_id && data.plan_version && !window.customPackageBuilderPlanStale && !planExpired ? "" : "disabled"}>Configure Selected Plan</button></div></div><div id="cpb-configuration-workspace"></div></article>`;
};

window.configureSelectedCustomPackagePlan = async function () {
  if (window.customPackageBuilderPlanStale) return showCustomAlert("Your planning details changed. Generate the plans again before continuing.", "Generate Plans Again");
  const button = document.getElementById("cpb-configure-plan-btn");
  if (!window.customPackageBuilderPlanId || !window.customPackageBuilderPlanVersion || !button) return;
  button.disabled = true; button.textContent = "Loading Configuration...";
  try {
    const response = await fetch("/api/ai/package-builder/configure", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan_id: window.customPackageBuilderPlanId, plan_version: window.customPackageBuilderPlanVersion, plan_type: window.customPackageBuilderActivePlan === "best_fit" ? "best_fit" : "requested" }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to load plan configuration.", response.status === 410 ? "Plan Expired" : "Configuration Unavailable");
    window.customPackageBuilderConfiguration = result.data;
    const workspace = document.getElementById("cpb-configuration-workspace");
    if (!workspace) return;
    const renderConfiguration = component => {
      const config = component.configuration || {};
      const optionalControl = component.optional ? `<label class="cpb-config-optional"><input type="checkbox" data-config-selected> Add this optional Package component for ${formatPesoHtml(Number(component.unit_price || 0))}</label>` : "";
      const quantityControl = ["rental", "shop_item"].includes(component.kind) && !/decorations/i.test(component.name) ? `<label class="form-label">Quantity<input type="number" min="1" max="10000" step="1" class="form-input" data-config-quantity value="${Number(component.quantity || 1)}"></label>` : "";
      const styles = (config.serving_styles || []).map(row => `<option value="${Number(row.id)}">${escHtml(row.style_name || "Serving style")}</option>`).join("");
      const dishGroups = (config.dish_category_rules || []).map(rule => { const dishes = (config.dishes || []).filter(dish => String(dish.dish_category || "Other").toLowerCase() === String(rule.category_name || "Other").toLowerCase()); return `<fieldset class="cpb-config-fieldset"><legend>${escHtml(rule.category_name || "Menu")} (${Number(rule.min_choices || 0)}&ndash;${Number(rule.max_choices || 0)})</legend>${dishes.map(dish => `<label><input type="checkbox" data-config-dish-id="${Number(dish.id)}"> ${escHtml(dish.dish_name || "Dish")}</label>`).join("")}</fieldset>`; }).join("");
      const groups = (config.option_groups || []).filter(group => String(group.group_name || "").toLowerCase() !== "supported event types").map(group => `<fieldset class="cpb-config-fieldset"><legend>${escHtml(group.group_name || "Options")}</legend>${(group.options || []).map(option => `<label><input type="${group.selection_mode === "single" ? "radio" : "checkbox"}" name="cpb-config-group-${Number(group.id)}" value="${Number(option.id)}"> ${escHtml(option.option_name || "Option")}${Number(option.addon_price || 0) ? ` (+${formatPesoHtml(Number(option.addon_price))})` : ""}</label>`).join("")}</fieldset>`).join("");
      const variants = (config.variants || []).map(row => `<option value="${Number(row.id)}">${escHtml(row.variant_name || "Variant")}</option>`).join("");
      const coverage = (config.coverage_types || []).map(row => `<option value="${Number(row.id ?? row.coverage_type_id)}">${escHtml(row.coverage_name || "Coverage")}</option>`).join("");
      const deliverables = (config.deliverables || []).map(row => { const automaticIncluded = !config.requires_deliverable_selection && Boolean(row.is_included); return `<label><input type="checkbox" data-config-deliverable-id="${Number(row.id)}" ${automaticIncluded ? "checked disabled" : ""}> ${escHtml(row.deliverable_name || "Deliverable")}${automaticIncluded ? " (included)" : ""}</label>`; }).join("");
      const reference = config.requires_reference_image ? `<label class="form-label">${escHtml(config.reference_image_label || "Reference image")}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" class="form-input" data-config-reference-file></label>` : "";
      if (!optionalControl && !quantityControl && !component.configuration_required && !styles && !dishGroups && !groups && !variants) return "";
      return `<div class="cpb-component-config">${optionalControl}${quantityControl}${config.catering_pax ? `<p><strong>Catering Pax:</strong> ${Number(config.catering_pax)} (fixed from planning)</p>` : ""}${styles ? `<label class="form-label">Serving Style<select class="form-input" data-config-serving-style><option value="">Choose serving style</option>${styles}</select></label>` : ""}${coverage ? `<label class="form-label">Coverage Type<select class="form-input" data-config-coverage><option value="">Choose coverage</option>${coverage}</select></label>` : ""}${deliverables ? `<fieldset class="cpb-config-fieldset"><legend>Deliverables</legend>${deliverables}</fieldset>` : ""}${config.requires_duration_selection ? `<label class="form-label">Duration (hours)<input type="number" min="1" max="24" step="1" class="form-input" data-config-duration></label>` : ""}${variants ? `<label class="form-label">Variant<select class="form-input" data-config-variant><option value="">Choose variant</option>${variants}</select></label>` : ""}${reference}${dishGroups}${groups}<label class="form-label">Customization notes<textarea class="form-input" data-config-message maxlength="500" rows="2"></textarea></label></div>`;
    };
    workspace.innerHTML = `<section class="custom-builder-section cpb-configuration-panel"><div class="custom-builder-output-head"><div><span class="custom-builder-kicker">Plan Configuration</span><h2>Configure ${result.data.plan_type === "best_fit" ? "Best-Fit" : "Requested"} Plan</h2><p>Only server-trusted records and options are shown.</p></div><div class="custom-builder-total-box"><span>AI Plan Total</span><strong id="cpb-ai-plan-total">${formatPesoHtml(Number(result.data.trusted_total || 0))}</strong></div></div><div class="custom-builder-summary-grid"><div><span>Configured Total</span><strong id="cpb-configured-total">${formatPesoHtml(Number(result.data.trusted_total || 0))}</strong></div><div><span>Difference from AI Plan</span><strong id="cpb-configured-difference">${formatPesoHtml(0)}</strong></div></div><p id="cpb-configuration-status" class="cpb-budget-message">Needs Selection</p><ul id="cpb-missing-components"></ul>${(result.data.components || []).map(component => `<article class="cpb-config-component" data-component-key="${escHtml(component.key)}" tabindex="-1"><div><strong>${escHtml(component.name)}</strong><small>${escHtml(component.kind.replaceAll("_", " "))} &bull; Qty ${Number(component.quantity || 1)}${component.included ? " &bull; Included" : ""}</small></div>${renderConfiguration(component)}<small class="cpb-inline-error" data-config-error hidden></small></article>`).join("")}<div class="custom-builder-reminder"><span class="material-symbols-rounded">verified_user</span><p>Your selections will be validated and repriced by the server before checkout.</p></div><div class="custom-builder-actions"><button type="button" class="btn btn-outline" onclick="saveCustomPackageConfiguration()">Save Configuration</button><button type="button" class="btn btn-primary" id="cpb-prepare-checkout-btn" onclick="prepareCustomPackageCheckout()" disabled>Continue to Checkout Review</button></div></section>`;
    workspace.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch { showCustomAlert("Unable to connect to the plan configuration service.", "Configuration Unavailable"); }
  finally { const current = document.getElementById("cpb-configure-plan-btn"); if (current) { current.disabled = window.customPackageBuilderPlanStale; current.textContent = "Configure Selected Plan"; } }
};

window.collectCustomPackageConfiguration = function () {
  const components = {};
  document.querySelectorAll("#cpb-configuration-workspace [data-component-key]").forEach(card => {
    components[card.dataset.componentKey] = { selected: card.querySelector("[data-config-selected]")?.checked ?? undefined, quantity: card.querySelector("[data-config-quantity]")?.value || undefined, serving_style_id: card.querySelector("[data-config-serving-style]")?.value || null, coverage_type_id: card.querySelector("[data-config-coverage]")?.value || null, duration_hours: card.querySelector("[data-config-duration]")?.value || null, variant_id: card.querySelector("[data-config-variant]")?.value || null, dish_ids: Array.from(card.querySelectorAll("[data-config-dish-id]:checked"), input => Number(input.dataset.configDishId)), deliverable_ids: Array.from(card.querySelectorAll("[data-config-deliverable-id]:checked:not(:disabled)"), input => Number(input.dataset.configDeliverableId)), option_ids: Array.from(card.querySelectorAll(".cpb-config-fieldset input[value]:checked:not([data-config-deliverable-id])"), input => Number(input.value)), customization_message: card.querySelector("[data-config-message]")?.value || "" };
  });
  return components;
};

window.saveCustomPackageConfiguration = async function () {
  const current = window.customPackageBuilderConfiguration; if (!current) return;
  document.querySelectorAll("[data-config-error]").forEach(error => { error.hidden = true; error.textContent = ""; });
  const payload = { configuration_id: current.configuration_id, configuration_version: current.configuration_version, components: window.collectCustomPackageConfiguration() };
  const form = new FormData(); form.append("payload", JSON.stringify(payload));
  const referenceKeys = [];
  document.querySelectorAll("#cpb-configuration-workspace [data-component-key]").forEach(card => { const file = card.querySelector("[data-config-reference-file]")?.files?.[0]; if (file) { referenceKeys.push(card.dataset.componentKey); form.append("configuration_references", file, file.name); } });
  form.append("reference_components", JSON.stringify(referenceKeys));
  const response = await fetch("/api/ai/package-builder/configuration", { method: "POST", body: form });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to save configuration.", "Configuration Error");
  current.configuration_version = result.data.configuration_version; current.completion_status = result.data.completion_status;
  const status = document.getElementById("cpb-configuration-status"); if (status) status.textContent = result.data.completion_status.is_complete ? "Complete" : "Needs Selection";
  const configuredTotal = document.getElementById("cpb-configured-total"); if (configuredTotal) configuredTotal.innerHTML = formatPesoHtml(Number(result.data.configured_total || 0));
  const difference = document.getElementById("cpb-configured-difference"); if (difference) difference.innerHTML = formatPesoHtml(Number(result.data.difference_from_ai_plan || 0));
  const missingList = document.getElementById("cpb-missing-components"); if (missingList) missingList.innerHTML = (result.data.completion_status.missing_components || []).map(key => `<li>${escHtml(key)}</li>`).join("");
  const prepare = document.getElementById("cpb-prepare-checkout-btn"); if (prepare) prepare.disabled = !result.data.completion_status.is_complete;
  const firstMissing = result.data.completion_status.missing_components?.[0]; if (firstMissing) { const card = document.querySelector(`[data-component-key="${CSS.escape(firstMissing)}"]`); const error = card?.querySelector("[data-config-error]"); if (error) { error.textContent = "Complete the required selections for this component."; error.hidden = false; } card?.focus(); card?.scrollIntoView({ behavior: "smooth", block: "center" }); }
};

window.prepareCustomPackageCheckout = async function () {
  const current = window.customPackageBuilderConfiguration; if (!current?.completion_status?.is_complete) return;
  const response = await fetch("/api/ai/package-builder/prepare-checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ configuration_id: current.configuration_id, configuration_version: current.configuration_version }) });
  const result = await response.json().catch(() => ({})); if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to prepare checkout.", "Checkout Review");
  window.aiCheckoutDraft = { id: result.data.checkout_draft_id, version: result.data.checkout_draft_version, review: result.data.review };
  const composition = getCheckoutComposition(getActiveCheckoutCart()); setCheckoutMode(composition.mode); resetCheckoutWizard(composition.mode); switchView("customer", "checkout"); updateCustomerHeaderUI();
  setTimeout(() => {
    const review = window.aiCheckoutDraft?.review || {};
    const date = document.getElementById("cco-date"); if (date) { date.value = review.event_date || ""; date.readOnly = true; date.dispatchEvent(new Event("change", { bubbles: true })); }
    const eventType = document.getElementById("cco-event-type"); if (eventType && review.event_type) { if (!Array.from(eventType.options).some(option => option.value === review.event_type)) eventType.add(new Option(review.event_type, review.event_type)); eventType.value = review.event_type; eventType.disabled = true; }
    const catering = document.getElementById("cco-catering-guests"); if (catering && review.catering_pax) { catering.value = String(review.catering_pax); catering.readOnly = true; catering.setAttribute("aria-readonly", "true"); document.getElementById("cco-catering-guests-group")?.removeAttribute("hidden"); }
  }, 250);
};

window.clearCustomPackageBuilder = function () {
  [
    "cpb-event-type",
    "cpb-event-type-other",
    "cpb-event-date",
    "cpb-guest-count",
    "cpb-catering-pax",
    "cpb-budget",
    "cpb-style",
    "cpb-customer-request"
  ].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  toggleOtherEventInput("cpb");

  document.querySelectorAll("[data-cpb-requirement]").forEach(checkbox => {
    checkbox.checked = false;
    const container = checkbox.closest("[data-cpb-card], .cpb-planning-preference");
    const priority = container?.querySelector("[data-cpb-priority]");
    const quantity = container?.querySelector("[data-cpb-quantity]");
    if (priority) priority.value = "preferred";
    if (quantity) quantity.value = "1";
    if (quantity) { quantity.dataset.quantityMode = "auto"; quantity.closest("label")?.querySelector("[data-cpb-use-suggested]")?.remove(); }
    window.syncCustomPackageRequirementCard(checkbox);
  });
  const basePackageChoice = document.getElementById("cpb-use-base-package");
  if (basePackageChoice) basePackageChoice.checked = true;
  const guestError = document.getElementById("cpb-guest-count-error");
  if (guestError) { guestError.hidden = true; guestError.textContent = ""; }
  ["cpb-catering-pax-error", "cpb-planning-input-error", "cpb-budget-error"].forEach(id => setCpbInlineError(document.getElementById(id), ""));
  document.querySelectorAll("[data-cpb-quantity-error]").forEach(error => setCpbInlineError(error, ""));
  document.getElementById("cpb-catering-pax-wrap")?.classList.add("is-hidden");
  const cateringPaxInput = document.getElementById("cpb-catering-pax");
  if (cateringPaxInput) { cateringPaxInput.disabled = true; cateringPaxInput.required = false; cateringPaxInput.setAttribute("aria-required", "false"); }

  const resultBox = document.getElementById("cpb-result");
  if (resultBox) resultBox.innerHTML = renderCustomerAiEmptyState("builder");

  window.customPackageBuilderCurrent = null;
  window.customPackageBuilderPlanId = null;
  window.customPackageBuilderPlanVersion = null;
  window.customPackageBuilderActivePlan = "requested";
  window.customPackageBuilderPlanStale = false;
  window.customPackageBuilderConfiguration = null;
  window.aiCheckoutDraft = null;

  window.customPackageBuilderState = {
    customerRequest: "",
    eventType: "",
    eventDate: "",
    guestCount: null,
    cateringPax: null,
    budget: 0,
    stylePreference: "",
    requirements: []
  };
};
