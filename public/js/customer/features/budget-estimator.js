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
  const checkbox = card?.querySelector("[data-estimator-need]");
  const quantity = card?.querySelector("[data-estimator-quantity]");
  const suggested = card?.querySelector("[data-estimator-suggested]");
  if (!checkbox) return;
  card.classList.toggle("is-selected", checkbox.checked);
  if (!quantity) return;
  quantity.disabled = !checkbox.checked;
  quantity.tabIndex = checkbox.checked ? 0 : -1;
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
    const card = input.closest("[data-estimator-card]");
    const quantityInput = card?.querySelector("[data-estimator-quantity]");
    const quantity = input.dataset.key === "decorations" ? 1 : Number(quantityInput?.value);
    const error = card?.querySelector("[data-estimator-quantity-error]");
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
      if (error) { error.textContent = "Enter a whole quantity from 1 to 10,000."; error.hidden = false; }
      quantityInput?.focus();
      throw new Error("Invalid estimator quantity.");
    }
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
  if (input) {
    input.disabled = !selected;
    input.required = selected;
    input.tabIndex = selected ? 0 : -1;
    input.setAttribute("aria-required", String(selected));
    if (!selected) input.value = "";
  }
  syncBudgetEstimatorServiceCards(prefix);
}

const BUDGET_ESTIMATOR_STYLES = Object.freeze([
  ["Simple", "Simple & Practical", "Clean, practical, and budget-conscious."],
  ["Elegant", "Elegant & Refined", "Polished choices with a refined event look."],
  ["Fun", "Fun & Playful", "Lively choices for energetic celebrations."],
  ["Colorful", "Bright & Colorful", "Cheerful color and festive visual details."],
  ["Luxury", "Luxury & Premium", "Premium-looking choices when the plan allows."],
  ["", "Let the estimator suggest", "No fixed style; use the event details as the guide."]
]);

window.budgetEstimatorLastResults =
  window.budgetEstimatorLastResults ||
  {};

window.budgetEstimatorLastResultMeta =
  window.budgetEstimatorLastResultMeta ||
  {};

window.budgetEstimatorRecentCache =
  window.budgetEstimatorRecentCache
    instanceof Map
    ? window.budgetEstimatorRecentCache
    : new Map();

const BUDGET_ESTIMATOR_CACHE_MS =
  60 * 1000;

function budgetEstimatorRequestKey(
  payload = {}
) {
  const normalized = {
    event_type:
      String(
        payload.event_type || ""
      ),

    event_date:
      String(
        payload.event_date || ""
      ),

    guest_count:
      Number(
        payload.guest_count || 0
      ),

    catering_pax:
      payload.catering_pax == null
        ? null
        : Number(
            payload.catering_pax
          ),

    target_budget:
      payload.target_budget == null
        ? null
        : Number(
            payload.target_budget
          ),

    style_preference:
      String(
        payload
          .style_preference || ""
      ),

    needed_services:
      [
        ...(
          payload
            .needed_services ||
          []
        )
      ]
        .map(String)
        .sort(),

    needed_rentals:
      [
        ...(
          payload
            .needed_rentals ||
          []
        )
      ]
        .map(
          item => ({
            key:
              String(
                item.key || ""
              ),

            quantity:
              Number(
                item.quantity || 0
              )
          })
        )
        .sort(
          (a, b) =>
            a.key.localeCompare(
              b.key
            )
        ),

    needed_shop_items:
      [
        ...(
          payload
            .needed_shop_items ||
          []
        )
      ]
        .map(
          item => ({
            key:
              String(
                item.key || ""
              ),

            quantity:
              Number(
                item.quantity || 0
              )
          })
        )
        .sort(
          (a, b) =>
            a.key.localeCompare(
              b.key
            )
        ),

    optional_notes:
      String(
        payload
          .optional_notes || ""
      )
  };

  return JSON.stringify(
    normalized
  );
}

function budgetEstimatorCheckedTimeLabel(
  timestamp
) {
  if (!timestamp) return "";

  return new Date(
    timestamp
  ).toLocaleTimeString(
    [],
    {
      hour: "numeric",
      minute: "2-digit"
    }
  );
}

function budgetEstimatorPrefixFromElement(
  element
) {
  if (!element?.closest) {
    return "";
  }

  if (
    element.closest(
      "#customer-budget-estimator"
    )
  ) {
    return "cbe";
  }

  if (
    element.closest(
      "#guest-budget-estimator"
    )
  ) {
    return "be";
  }

  return "";
}

function markBudgetEstimatorResultFresh(
  prefix,
  requestKey,
  checkedAt = Date.now(),
  {
    cached = false
  } = {}
) {
  window
    .budgetEstimatorLastResultMeta[
      prefix
    ] = {
      requestKey,
      checkedAt,
      cached,
      stale: false
    };
}

function markBudgetEstimatorResultStale(
  prefix
) {
  const meta =
    window
      .budgetEstimatorLastResultMeta[
        prefix
      ];

  const resultBox =
    document.getElementById(
      `${prefix}-budget-estimator-result`
    ) ||
    document.getElementById(
      "budget-estimator-result"
    );

  if (
    !meta ||
    meta.stale ||
    !window
      .budgetEstimatorLastResults[
        prefix
      ] ||
    !resultBox
  ) {
    return;
  }

  meta.stale = true;

  const card =
    resultBox.querySelector(
      ".budget-estimator-result-card"
    );

  if (!card) return;

  card.classList.add(
    "is-stale"
  );

  if (
    !card.querySelector(
      "[data-budget-estimator-stale-notice]"
    )
  ) {
    const notice =
      document.createElement(
        "div"
      );

    notice.className =
      "budget-estimator-stale-notice";

    notice.dataset
      .budgetEstimatorStaleNotice =
      "1";

    notice.innerHTML = `
      <span
        class="material-symbols-rounded"
        aria-hidden="true"
      >
        sync_problem
      </span>

      <div>
        <strong>
          Your event details changed.
        </strong>

        <p>
          Recalculate this estimate to use current pricing and availability.
        </p>
      </div>

      <button
        type="button"
        class="btn btn-outline btn-sm"
        data-csp-click="runBudgetEstimator" data-csp-arg-0="${escHtml(prefix)}" data-csp-arg-0-kind="string"
      >
        Recalculate Estimate
      </button>
    `;

    card.prepend(
      notice
    );
  }

  card
    .querySelectorAll(
      "[data-budget-open-builder]"
    )
    .forEach(
      button => {
        button.disabled =
          true;
      }
    );
}

function syncBudgetEstimatorStyleCards(prefix = "be") {
  const select = document.getElementById(`${prefix}-style`);
  document.querySelectorAll(`[data-budget-style-prefix="${prefix}"] input[type="radio"]`).forEach(input => {
    input.checked = input.value === String(select?.value || "");
  });
}

function initializeBudgetEstimatorDate(prefix) {
  const input =
    document.getElementById(
      `${prefix}-event-date`
    );

  if (
    !input ||
    input.classList.contains(
      "checkout-date-native"
    ) ||
    typeof renderCheckoutDateControl !==
      "function"
  ) {
    return;
  }

  const inputId = input.id;

  const holder =
    document.createElement("div");

  holder.innerHTML =
    renderCheckoutDateControl(
      inputId,
      input.value,
      {
        required: true,
        minDate:
          getTodayLocalDateString(),
        blockBookedDates: true
      }
    );

  input.replaceWith(
    holder.firstElementChild
  );

  const label =
    document.querySelector(
      `label[for="${prefix}-event-date"]`
    );

  if (label) {
    label.htmlFor =
      `${prefix}-event-date-trigger`;
  }

  window
    .syncUnavailableEventDateControl?.(
      inputId
    );
}

function initializeBudgetEstimatorStyle(prefix) {
  const select = document.getElementById(`${prefix}-style`);
  if (!select || select.dataset.styleCardsReady === "1") return;
  select.dataset.styleCardsReady = "1";
  select.classList.add("sr-only", "budget-estimator-style-native");
  const fieldset = document.createElement("fieldset");
  fieldset.className = "budget-estimator-style-selector";
  fieldset.dataset.budgetStylePrefix = prefix;
  fieldset.innerHTML = `<legend class="sr-only">Event Look and Style preference</legend><div class="budget-estimator-style-grid">${BUDGET_ESTIMATOR_STYLES.map(([value, title, description]) => `<label class="budget-estimator-style-card"><input type="radio" name="${prefix}-style-choice" value="${escHtml(value)}"><span><strong>${escHtml(title)}</strong><small>${escHtml(description)}</small></span></label>`).join("")}</div>`;
  select.insertAdjacentElement("afterend", fieldset);
  syncBudgetEstimatorStyleCards(prefix);
}

window.initializeBudgetEstimatorUX = function (prefix = "be") {
  const shell = document.getElementById(prefix === "cbe" ? "customer-budget-estimator" : "guest-budget-estimator");
  if (!shell) return;
  const budget = document.getElementById(`${prefix}-budget-goal`);
  if (budget) {
    budget.required = false;
    budget.removeAttribute("aria-required");
    document.querySelector(`label[for="${prefix}-budget-goal"]`)?.classList.remove("is-required");
  }
  initializeBudgetEstimatorDate(prefix);
  initializeBudgetEstimatorStyle(prefix);
  syncBudgetEstimatorCateringPax(prefix);
  applyEstimatorQuantitySuggestions(prefix);
  if (typeof syncCustomerRequiredFields === "function") syncCustomerRequiredFields(shell);
};

function clearBudgetEstimator(prefix = "be") {
  [`${prefix}-event-type`, `${prefix}-event-type-other`, `${prefix}-event-date`, `${prefix}-guest-count`, `${prefix}-budget-goal`, `${prefix}-style`, `${prefix}-catering-pax`, `${prefix}-notes`].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
    setBudgetEstimatorFieldError(id);
  });
  toggleOtherEventInput(prefix);
  ["catering", "photography", "host", "entertainment", "sound", "light"].map(key => `${prefix}-service-${key}`).forEach(id => {
    const el = document.getElementById(id);
    if (el) el.checked = false;
    toggleOtherFieldFromCheckbox(el);
  });
  syncBudgetEstimatorCateringPax(prefix);
  document.querySelectorAll(`[data-estimator-need][data-prefix="${prefix}"]`).forEach(input => {
    input.checked = false;
    const card = input.closest("[data-estimator-card]");
    const quantity = card?.querySelector("[data-estimator-quantity]");
    if (quantity) { quantity.value = "1"; quantity.dataset.quantityMode = "auto"; }
    syncEstimatorNeedCard(card, true);
  });
 const resultBox =
  document.getElementById(
    `${prefix}-budget-estimator-result`
  ) ||
  document.getElementById(
    "budget-estimator-result"
  );

if (resultBox) {
  resultBox.innerHTML =
    prefix === "cbe"
      ? renderCustomerAiEmptyState(
          "budget"
        )
      : "";
}

window
  .refreshCheckoutDateControl
  ?.(`${prefix}-event-date`);

syncBudgetEstimatorStyleCards(
  prefix
);

delete window
  .budgetEstimatorLastResults[
    prefix
  ];

delete window
  .budgetEstimatorLastResultMeta[
    prefix
  ];
}



function getBudgetEstimatorFieldTarget(id) {
  return document.getElementById(`${id}-trigger`) || document.getElementById(id);
}

function setBudgetEstimatorFieldError(id, message = "") {
  const input = document.getElementById(id);
  const target = getBudgetEstimatorFieldTarget(id);
  if (!input || !target) return;
  let error = document.getElementById(`${id}-error`);
  if (!error) {
    error = document.createElement("small");
    error.id = `${id}-error`;
    error.className = "budget-estimator-inline-error";
    error.setAttribute("role", "alert");
    (target.closest(".checkout-date-control") || target).insertAdjacentElement("afterend", error);
  }
  error.textContent = message;
  error.hidden = !message;
  target.classList.toggle("has-error", Boolean(message));
  if (message) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
}

function validateBudgetEstimatorFields(prefix, values) {
  const issues = [];
  const add = (id, message) => { setBudgetEstimatorFieldError(id, message); issues.push({ id, message }); };
  [`${prefix}-event-type`, `${prefix}-event-type-other`, `${prefix}-event-date`, `${prefix}-guest-count`, `${prefix}-budget-goal`, `${prefix}-catering-pax`, `${prefix}-notes`].forEach(id => setBudgetEstimatorFieldError(id));
  if (!values.selectedEventType) add(`${prefix}-event-type`, "Choose an event type.");
  else if (!values.eventType) add(`${prefix}-event-type-other`, "Specify the event type.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.eventDate) || values.eventDate < getTodayLocalDateString()) add(`${prefix}-event-date`, "Choose today or a future Event Date.");
  if (!Number.isInteger(values.guestCount) || values.guestCount < 1 || values.guestCount > 100) add(`${prefix}-guest-count`, "Enter a whole Guest Count from 1 to 100.");
  if (values.cateringSelected && (!Number.isInteger(values.cateringPax) || values.cateringPax < 1 || values.cateringPax > 100)) add(`${prefix}-catering-pax`, "Enter Catering Pax from 1 to 100.");
  if (values.budgetText && (!/^\d+(?:\.\d{1,2})?$/.test(values.budgetText) || !Number.isFinite(values.budgetGoal) || values.budgetGoal < 1 || values.budgetGoal > 10000000)) add(`${prefix}-budget-goal`, "Enter a Target Budget from ₱1 to ₱10,000,000.");
  if (values.optionalNotes.length > 1000) add(`${prefix}-notes`, "Keep Optional Notes to 1,000 characters or fewer.");
  return issues;
}

function showBudgetEstimatorValidationSummary(issues) {
  if (!issues.length) return;
  showCustomAlert(issues.map(issue => `• ${issue.message}`).join("\n"), "Complete Your Estimate", false, "", () => {
    const target = getBudgetEstimatorFieldTarget(issues[0].id);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.focus({ preventScroll: true });
  });
}

function renderBudgetEstimatorTransferSummary({
  copied = 0,
  skipped = []
} = {}) {
  const shell =
    document.getElementById(
      "customer-package-builder"
    );

  if (!shell) return;

  let box =
    document.getElementById(
      "cpb-estimator-transfer-summary"
    );

  if (!box) {
    box =
      document.createElement(
        "section"
      );

    box.id =
      "cpb-estimator-transfer-summary";

    box.className =
      "cpb-estimator-transfer-summary";

    shell
      .querySelector(
        ".custom-builder-intro"
      )
      ?.insertAdjacentElement(
        "afterend",
        box
      );
  }

  box.innerHTML = `
    <div>
      <span
        class="material-symbols-rounded"
        aria-hidden="true"
      >
        move_down
      </span>

      <div>
        <strong>
          Imported from your Budget Estimate
        </strong>

        <p>
          ${Number(copied)}
          selection${Number(copied) === 1 ? "" : "s"}
          copied
          ${
            skipped.length
              ? ` · ${skipped.length} need${skipped.length === 1 ? "s" : ""} review`
              : ""
          }.
        </p>
      </div>
    </div>

    ${
      skipped.length
        ? `
          <ul>
            ${
              skipped
                .map(
                  item =>
                    `<li>${escHtml(item)}</li>`
                )
                .join("")
            }
          </ul>
        `
        : ""
    }
  `;
}

function renderBudgetEstimatorError(prefix, resultBox, options = {}) {
  const title = options.title || "Estimate Unavailable";
  const message = options.message || "We couldn't create the estimate right now. Your event details were kept, so you can try again.";
  resultBox.innerHTML = `<div class="budget-estimator-error-state" role="alert"><span class="material-symbols-rounded" aria-hidden="true">cloud_off</span><div><strong>${escHtml(title)}</strong><p>${escHtml(message)}</p></div><button type="button" class="btn btn-primary" data-csp-click="runBudgetEstimator" data-csp-arg-0="${escHtml(prefix)}" data-csp-arg-0-kind="string">Try Again</button></div>`;
  resultBox.focus();
}

function renderBudgetEstimatorSelectionItem(item) {
  const billingQuantity = Number(item.billing_quantity ?? item.quantity ?? 1);
  const billingUnit = escHtml(String(item.billing_unit_label || (billingQuantity === 1 ? "item" : "items")));
  const requestedQuantity = Number(item.requested_quantity || billingQuantity);
  const coverageQuantity = Number(item.coverage_quantity || requestedQuantity);
  const metadata = [
    `${billingQuantity} ${billingUnit}`,
    `${formatPesoHtml(Number(item.unit_price || 0))} ${escHtml(item.price_unit || "per item")}`
  ];
  if (item.price_unit === "per pack" && Number(item.pieces_per_pack) > 0) {
    metadata.push(`${Number(item.pieces_per_pack)} pieces per pack`);
    metadata.push(requestedQuantity > 1 ? `Covers ${coverageQuantity} for the requested ${requestedQuantity}` : `Covers ${coverageQuantity} pieces`);
  } else if (item.capacity_based && Number(item.capacity_per_set) > 0) {
    metadata.push(`${Number(item.capacity_per_set)} guests per set`);
    metadata.push(`Covers up to ${coverageQuantity} guests`);
  }
  return `<li class="budget-estimator-selection-item"><div class="budget-estimator-selection-heading"><strong>${escHtml(item.name || "Selected option")}</strong><b>${formatPesoHtml(Number(item.subtotal || 0))}</b></div><div class="budget-estimator-selection-meta">${metadata.map(line => `<span>${line}</span>`).join("")}</div></li>`;
}

function getTrustedBudgetEstimatorTransferRequirements(result) {
  return (Array.isArray(result?.requirement_results) ? result.requirement_results : [])
    .filter(item => item && typeof item === "object")
    .map(item => ({
      key: String(item.key || "").trim(),
      kind: String(item.kind || "").trim(),
      label: String(item.label || "Selected need").trim(),
      requestedQuantity: Number(item.requested_quantity || 1),
      status: String(item.status || "").trim(),
      reason: String(item.reason || "").trim()
    }))
    .filter(item => item.key && item.kind && Number.isInteger(item.requestedQuantity) && item.requestedQuantity > 0);
}

window.getTrustedBudgetEstimatorTransferRequirements = getTrustedBudgetEstimatorTransferRequirements;

function planBudgetEstimatorBuilderTransfer(requirementResults, builderRequirements, availabilityConfirmed) {
  const keyMap = new Map([["photography", "photography_video"], ["sound_equipment", "speakers"], ["lighting_equipment", "lights"]]);
  const transfers = [];
  const skipped = [];
  for (const requirement of requirementResults) {
    if (requirement.status !== "estimated") {
      skipped.push(`${requirement.label} — ${requirement.reason || "This selection could not be transferred."}`);
      continue;
    }
    const builderKey = keyMap.get(requirement.key) || requirement.key;
    const input = builderRequirements.find(candidate => candidate.dataset.kind === requirement.kind && candidate.dataset.key === builderKey);
    if (!input) {
      skipped.push(`${requirement.label} — This planning option is not available in the checkout-enabled Builder.`);
      continue;
    }
    if (!availabilityConfirmed || input.dataset.cpbAvailabilityState !== "available" || input.disabled) {
      const reason = input.closest("[data-cpb-card]")?.querySelector("[data-cpb-requirement-help]")?.textContent || "Availability could not be confirmed.";
      skipped.push(`${requirement.label} — ${reason}`);
      continue;
    }
    transfers.push({ requirement, input });
  }
  return { transfers, skipped };
}

window.planBudgetEstimatorBuilderTransfer = planBudgetEstimatorBuilderTransfer;

function renderBudgetEstimatorResult(
  prefix,
  data
) {
  const pkg =
    data.recommended_package ||
    null;

  const reasoning =
    Array.isArray(
      data.reasoning
    )
      ? data.reasoning
      : [];

  const tips =
    Array.isArray(
      data.reduction_tips
    ) &&
    Number(
      data.difference
    ) > 0
      ? data.reduction_tips
      : [];

  const unresolved =
    Array.isArray(
      data.unresolved_needs
    )
      ? data.unresolved_needs
      : [];

  const unpriced =
    Array.isArray(
      data.unpriced_factors
    )
      ? data.unpriced_factors
      : [];

  const additionGroups =
    [
      ["services", "Services"],
      ["rentals", "Rentals"],
      ["shop_items", "Shop Items"]
    ]
      .map(
        ([key, label]) => ({
          key,
          label,

          items:
            Array.isArray(
              data.additions?.[
                key
              ]
            )
              ? data.additions[
                  key
                ]
              : []
        })
      )
      .filter(
        group =>
          group.items.length
      );

  const breakdown =
    Array.isArray(
      data.cost_breakdown
    )
      ? data.cost_breakdown
      : [];

  const range =
    data.estimated_range || {};

  const low =
    Number(
      range.low ??
      data.estimated_total ??
      0
    );

  const high =
    Number(
      range.high ??
      data.estimated_total ??
      0
    );

  const target =
    data.target_budget == null
      ? null
      : Number(
          data.target_budget
        );

  const targetBlock =
    target == null
      ? ""
      : `
        <div>
          <span>Target</span>
          <strong>
            ${formatPesoHtml(target)}
          </strong>
        </div>
      `;

  /*
   * Trusted estimate coverage.
   */
  const requirements =
    getTrustedBudgetEstimatorTransferRequirements(
      data
    );

  const estimatedRequirements =
    requirements.filter(
      item =>
        item.status ===
        "estimated"
    );

  const followUpRequirements =
    requirements.filter(
      item =>
        item.status !==
        "estimated"
    );

  const coverageHtml =
    requirements.length
      ? `
        <section
          class="budget-estimator-result-section budget-estimator-coverage"
        >
          <div
            class="budget-estimator-coverage-head"
          >
            <div>
              <h3>
                Estimate coverage
              </h3>

              <p>
                <strong>
                  ${estimatedRequirements.length}
                  of
                  ${requirements.length}
                </strong>
                selected needs estimated
              </p>
            </div>

            <span>
              ${
                Math.round(
                  estimatedRequirements
                    .length /
                  requirements.length *
                  100
                )
              }%
            </span>
          </div>

          <ul>
            ${
              estimatedRequirements
                .map(
                  item => `
                    <li class="is-estimated">
                      <span
                        class="material-symbols-rounded"
                        aria-hidden="true"
                      >
                        check_circle
                      </span>

                      <span>
                        ${escHtml(item.label)}
                      </span>
                    </li>
                  `
                )
                .join("")
            }

            ${
              followUpRequirements
                .map(
                  item => `
                    <li class="needs-review">
                      <span
                        class="material-symbols-rounded"
                        aria-hidden="true"
                      >
                        error
                      </span>

                      <span>
                        <strong>
                          ${escHtml(item.label)}
                        </strong>

                        <small>
                          ${
                            escHtml(
                              item.reason ||
                              "Needs follow-up."
                            )
                          }
                        </small>
                      </span>
                    </li>
                  `
                )
                .join("")
            }
          </ul>
        </section>
      `
      : "";

  const meta =
    window
      .budgetEstimatorLastResultMeta[
        prefix
      ] || {};

  const checkedTime =
    budgetEstimatorCheckedTimeLabel(
      meta.checkedAt
    );

  const freshnessHtml =
    checkedTime
      ? `
        <div
          class="budget-estimator-freshness"
        >
          <span
            class="material-symbols-rounded"
            aria-hidden="true"
          >
            schedule
          </span>

          <span>
            ${
              meta.cached
                ? "Recent matching estimate reused"
                : "Catalog and availability checked"
            }
            at
            ${escHtml(checkedTime)}
          </span>

          <button
            type="button"
            data-csp-click="runBudgetEstimator" data-csp-arg-0="${escHtml(prefix)}" data-csp-arg-0-kind="string"
          >
            Recalculate
          </button>
        </div>
      `
      : "";

  const actions =
    prefix === "cbe"
      ? `
        <button
          class="btn btn-primary"
          data-budget-open-builder
          type="button"
          data-csp-click="openBuilderFromBudgetEstimator" data-csp-arg-0="cbe" data-csp-arg-0-kind="string"
        >
          Use This Estimate in Custom Package Builder
        </button>
      `
      : `
        <div
          class="budget-estimator-guest-cta"
        >
          <div>
            <strong>
              Want a Custom Package?
            </strong>

            <p>
              Log in or create an account to use the Custom Package Builder and configure a package based on your estimate.
            </p>
          </div>

          <div>
            <button
              class="btn btn-outline"
              type="button"
              data-csp-click="switchView" data-csp-arg-0="auth" data-csp-arg-0-kind="string" data-csp-arg-1="login" data-csp-arg-1-kind="string"
            >
              Log In
            </button>

            <button
              class="btn btn-primary"
              type="button"
              data-csp-click="switchView" data-csp-arg-0="auth" data-csp-arg-0-kind="string" data-csp-arg-1="register" data-csp-arg-1-kind="string"
            >
              Sign Up
            </button>
          </div>
        </div>
      `;

  return `
    <article
      class="budget-estimator-result-card"
    >
      <header
        class="budget-estimator-result-hero"
      >
        <span>
          Estimated Budget Range
        </span>

        <strong>
          ${formatPesoHtml(low)}
          <small>–</small>
          ${formatPesoHtml(high)}
        </strong>

        <p>
          Recommended planning amount
          <b>
            ${
              formatPesoHtml(
                Number(
                  data
                    .recommended_planning_amount ??
                  data
                    .estimated_total ??
                  0
                )
              )
            }
          </b>
        </p>
      </header>

      ${freshnessHtml}

      <div
        class="budget-estimator-result-facts"
      >
        ${targetBlock}

        <div>
          <span>Status</span>

          <strong>
            ${
              escHtml(
                data
                  .budget_status
                  ?.label ||
                "Estimate ready"
              )
            }
          </strong>

          <small>
            ${
              escHtml(
                data
                  .budget_status
                  ?.message ||
                ""
              )
            }
          </small>
        </div>
      </div>

      ${coverageHtml}

      ${
        breakdown.length
          ? `
            <section
              class="budget-estimator-result-section"
            >
              <h3>
                Estimated cost breakdown
              </h3>

              <dl
                class="budget-estimator-breakdown"
              >
                ${
                  breakdown
                    .map(
                      row => `
                        <div>
                          <dt>
                            ${escHtml(row.label)}
                          </dt>

                          <dd>
                            ${
                              formatPesoHtml(
                                Number(
                                  row.amount || 0
                                )
                              )
                            }
                          </dd>
                        </div>
                      `
                    )
                    .join("")
                }

                <div class="is-total">
                  <dt>
                    Estimated Total
                  </dt>

                  <dd>
                    ${
                      formatPesoHtml(
                        Number(
                          data
                            .estimated_total ||
                          0
                        )
                      )
                    }
                  </dd>
                </div>
              </dl>
            </section>
          `
          : ""
      }

      ${
        pkg
          ? `
            <section
              class="budget-estimator-result-section budget-estimator-package"
            >
              <span>
                Suggested starting package
              </span>

              <div>
                <strong>
                  ${escHtml(pkg.name)}
                </strong>

                <b>
                  ${
                    formatPesoHtml(
                      Number(
                        pkg.price || 0
                      )
                    )
                  }
                </b>
              </div>

              <p>
                <b>Why it helps:</b>
                ${
                  escHtml(
                    pkg.reason ||
                    "Covers some of your selected event needs."
                  )
                }
              </p>

              <small>
                This package is not reserved.
              </small>
            </section>
          `
          : ""
      }

      ${
        additionGroups.length
          ? `
            <section
              class="budget-estimator-result-section budget-estimator-selections"
            >
              <h3>
                Estimated selections
              </h3>

              ${
                additionGroups
                  .map(
                    group => `
                      <div
                        class="budget-estimator-selection-group"
                      >
                        <h4>
                          ${escHtml(group.label)}
                        </h4>

                        <ul>
                          ${
                            group.items
                              .map(
                                renderBudgetEstimatorSelectionItem
                              )
                              .join("")
                          }
                        </ul>
                      </div>
                    `
                  )
                  .join("")
              }
            </section>
          `
          : ""
      }

      ${
        reasoning.length
          ? `
            <section
              class="budget-estimator-result-section"
            >
              <h3>
                What affects this estimate
              </h3>

              <ul>
                ${
                  reasoning
                    .map(
                      item =>
                        `<li>${escHtml(item)}</li>`
                    )
                    .join("")
                }
              </ul>
            </section>
          `
          : ""
      }

      ${
        tips.length
          ? `
            <section
              class="budget-estimator-result-section"
            >
              <h3>
                Ways to lower the estimate
              </h3>

              <ul>
                ${
                  tips
                    .map(
                      item =>
                        `<li>${escHtml(item)}</li>`
                    )
                    .join("")
                }
              </ul>
            </section>
          `
          : ""
      }

      ${
        unresolved.length
          ? `
            <section
              class="budget-estimator-result-section budget-estimator-unpriced"
            >
              <h3>
                Selected needs requiring follow-up
              </h3>

              ${
                unresolved
                  .map(
                    item => `
                      <div>
                        <strong>
                          ${
                            escHtml(
                              item.label ||
                              "Selected need"
                            )
                          }
                        </strong>

                        <small>
                          ${
                            escHtml(
                              item.message ||
                              "Current catalog information is unavailable."
                            )
                          }
                        </small>
                      </div>
                    `
                  )
                  .join("")
              }
            </section>
          `
          : ""
      }

      ${
        unpriced.length
          ? `
            <section
              class="budget-estimator-result-section budget-estimator-unpriced"
            >
              <h3>
                Planning notes
              </h3>

              ${
                unpriced
                  .map(
                    item => `
                      <div>
                        <strong>
                          ${escHtml(item)}
                        </strong>

                        <small>
                          Final details are confirmed during booking.
                        </small>
                      </div>
                    `
                  )
                  .join("")
              }
            </section>
          `
          : ""
      }

      <footer>
        <p>
          ${
            escHtml(
              data.disclaimer ||
              "This is a planning estimate based on current catalog information. Final price and availability are confirmed when you build or book your package."
            )
          }
        </p>

        ${actions}
      </footer>
    </article>
  `;
}

async function runBudgetEstimator(prefix = "be") {
  window.initializeBudgetEstimatorUX?.(prefix);
  const dateAvailability =
  await window
    .syncUnavailableEventDateControl?.(
      `${prefix}-event-date`,
      {
        force: true,
        clearSelected: true
      }
    );

if (
  dateAvailability
    ?.selectedUnavailable
) {
  setBudgetEstimatorFieldError(
    `${prefix}-event-date`,
    "That Event Date is already booked. Choose another date."
  );

  showCustomAlert(
    "That Event Date has already been booked. Please choose another available date.",
    "Date Unavailable"
  );

  return;
}
  const eventType = getEventTypeWithOther(prefix);
  const guestCount = Number(document.getElementById(`${prefix}-guest-count`)?.value || 0);
  const eventDate = document.getElementById(`${prefix}-event-date`)?.value || "";
  const budgetText = String(document.getElementById(`${prefix}-budget-goal`)?.value || "").trim();
  const budgetGoal = budgetText ? Number(budgetText) : null;
  const stylePreference = document.getElementById(`${prefix}-style`)?.value || "";
  const neededServices = getNeededServices(prefix);
  const optionalNotes = document.getElementById(`${prefix}-notes`)?.value.trim() || "";
  const cateringSelected = neededServices.includes("Catering");
  const cateringPax = cateringSelected ? Number(document.getElementById(`${prefix}-catering-pax`)?.value || 0) : null;
  const resultBox = document.getElementById(`${prefix}-budget-estimator-result`) || document.getElementById("budget-estimator-result");
  if (!resultBox) return;

  const selectedEventType = document.getElementById(`${prefix}-event-type`)?.value || "";
  const issues = validateBudgetEstimatorFields(prefix, { selectedEventType, eventType, guestCount, eventDate, budgetText, budgetGoal, optionalNotes, cateringSelected, cateringPax });
  if (issues.length) { showBudgetEstimatorValidationSummary(issues); return; }
  let neededRentals;
  let neededShopItems;
  try {
    neededRentals = collectEstimatorPhysicalNeeds(prefix, "rental");
    neededShopItems = collectEstimatorPhysicalNeeds(prefix, "shop_item");
  } catch {
    showCustomAlert("Review the quantity on each selected need before estimating.", "Complete Your Estimate");
    return;
  }

  const requestPayload = {
  event_type:
    eventType,

  event_date:
    eventDate,

  guest_count:
    guestCount,

  catering_pax:
    cateringPax,

  target_budget:
    budgetGoal,

  style_preference:
    stylePreference,

  needed_services:
    neededServices,

  needed_rentals:
    neededRentals,

  needed_shop_items:
    neededShopItems,

  optional_notes:
    optionalNotes
};

const requestKey =
  budgetEstimatorRequestKey(
    requestPayload
  );

const now =
  Date.now();

/*
 * Clear expired estimates.
 */
for (
  const [key, entry]
  of window
    .budgetEstimatorRecentCache
    .entries()
) {
  if (
    !entry ||
    now >
      Number(
        entry.expiresAt || 0
      )
  ) {
    window
      .budgetEstimatorRecentCache
      .delete(key);
  }
}

const cached =
  window
    .budgetEstimatorRecentCache
    .get(requestKey);

if (
  cached &&
  now <=
    cached.expiresAt
) {
  const data =
    cached.data;

  window
    .budgetEstimatorLastResults[
      prefix
    ] = data;

  markBudgetEstimatorResultFresh(
    prefix,
    requestKey,
    cached.checkedAt,
    {
      cached: true
    }
  );

  resultBox.innerHTML =
    renderBudgetEstimatorResult(
      prefix,
      data
    );

  resultBox.focus();

  return;
}

  setCustomerAiActionBusy(`${prefix}-estimate-btn`, true, "Preparing estimate…");
  resultBox.innerHTML = `<div class="budget-estimator-loading" role="status"><span class="material-symbols-rounded" aria-hidden="true">progress_activity</span><div><strong>Creating your estimate…</strong><p>Reviewing current eligible Packages, Services, Rentals, and Shop Items.</p></div></div>`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 95000);
  try {
    const response = await fetch("/api/budget-estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      signal: controller.signal,
body:
  JSON.stringify(
    requestPayload
  )
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const statusError = response.status === 400
        ? { title: "Check Event Details", message: String(data.message || "Review the event details, then try the estimate again.").trim() }
        : response.status === 429
          ? { title: "Please Wait a Moment", message: "Too many estimate requests. Please wait a moment and try again." }
          : response.status === 422
            ? { title: "Estimate Unavailable", message: "We couldn't create a trusted estimate from the current options. Your details were kept, so you can try again." }
            : {};
      renderBudgetEstimatorError(prefix, resultBox, statusError);
      return;
    }
const checkedAt =
  Date.now();

window
  .budgetEstimatorRecentCache
  .set(
    requestKey,
    {
      data,
      checkedAt,
      expiresAt:
        checkedAt +
        BUDGET_ESTIMATOR_CACHE_MS
    }
  );

window
  .budgetEstimatorLastResults[
    prefix
  ] = data;

markBudgetEstimatorResultFresh(
  prefix,
  requestKey,
  checkedAt
);

resultBox.innerHTML =
  renderBudgetEstimatorResult(
    prefix,
    data
  );

resultBox.focus();
  } catch (error) {
    renderBudgetEstimatorError(prefix, resultBox, error?.name === "AbortError"
      ? { title: "Estimate Timed Out", message: "The estimate took too long. Your event details are kept, so you can try again." }
      : {});
  } finally {
    clearTimeout(timeoutId);
    setCustomerAiActionBusy(`${prefix}-estimate-btn`, false);
  }
}

document.addEventListener("change", event => {
  const style = event.target.closest?.("[data-budget-style-prefix] input[type='radio']");
  if (!style) return;
  const prefix = style.closest("[data-budget-style-prefix]")?.dataset.budgetStylePrefix || "be";
  const select = document.getElementById(`${prefix}-style`);
  if (select) { select.value = style.value; select.dispatchEvent(new Event("change", { bubbles: false })); }
});

document.addEventListener(
  "change",
  event => {
    if (!event.isTrusted) {
      return;
    }

    const prefix =
      budgetEstimatorPrefixFromElement(
        event.target
      );

    if (prefix) {
      markBudgetEstimatorResultStale(
        prefix
      );
    }
  }
);

document.addEventListener(
  "input",
  event => {
    if (!event.isTrusted) {
      return;
    }

    const prefix =
      budgetEstimatorPrefixFromElement(
        event.target
      );

    if (prefix) {
      markBudgetEstimatorResultStale(
        prefix
      );
    }
  }
);

document.addEventListener("DOMContentLoaded", () => window.initializeBudgetEstimatorUX?.("be"));

window.openBuilderFromBudgetEstimator = async function (prefix = "cbe") {
  const estimatorResult =
  window
    .budgetEstimatorLastResults[
      prefix
    ];

const meta =
  window
    .budgetEstimatorLastResultMeta[
      prefix
    ];

const requirementResults =
  getTrustedBudgetEstimatorTransferRequirements(
    estimatorResult
  );

if (
  !estimatorResult ||
  !Array.isArray(
    estimatorResult
      .requirement_results
  )
) {
  return showCustomAlert(
    "Create a current trusted estimate before opening the Custom Package Builder.",
    "Estimate Required"
  );
}

  if (meta?.stale) {
    return showCustomAlert(
      "Your event details changed after this estimate was created. Recalculate the estimate before sending it to the Custom Package Builder.",
      "Recalculate Estimate"
    );
  }

  switchCustomerAiTab("builder");
  const copy = (from, to) => {
    const source = document.getElementById(`${prefix}-${from}`);
    const target = document.getElementById(to);
    if (source && target) target.value = source.value;
  };
  copy("event-type", "cpb-event-type");
  copy("event-type-other", "cpb-event-type-other");
  copy("event-date", "cpb-event-date");
  copy("guest-count", "cpb-guest-count");
  copy("catering-pax", "cpb-catering-pax");
  copy("budget-goal", "cpb-budget");
  const builderBudget = document.getElementById("cpb-budget");
  if (builderBudget && !builderBudget.value) builderBudget.value = String(estimatorResult?.recommended_planning_amount || "");
  copy("notes", "cpb-customer-request");
  window.setCustomPackageBuilderStylePreference?.(document.getElementById(`${prefix}-style`)?.value || "");
  window.refreshCheckoutDateControl?.("cpb-event-date");
  toggleOtherEventInput("cpb");
  window.initializeCustomPackageBuilderUX?.();
  const builderRequirements = [...document.querySelectorAll("[data-cpb-requirement][data-kind]:not([data-kind='preference'])")];
  builderRequirements.forEach(input => { input.checked = false; window.syncCustomPackageRequirementCard?.(input); });
  clearTimeout(window.customPackageBuilderAvailabilityState?.timer);
  const availability =
    await window
      .refreshCustomPackageRequirementAvailability
      ?.({
        force: true
      });
  const transferPlan = planBudgetEstimatorBuilderTransfer(requirementResults, builderRequirements, Boolean(availability?.confirmed));
  const skipped = [...transferPlan.skipped];
  for (const { requirement, input } of transferPlan.transfers) {
    input.checked = true;
    const quantity = input.closest("[data-cpb-card]")?.querySelector("[data-cpb-quantity]");
    if (quantity) { quantity.value = String(input.dataset.key === "decorations" ? 1 : requirement.requestedQuantity); quantity.dataset.quantityMode = "manual"; }
    window.syncCustomPackageRequirementCard?.(input);
  }
  if (!availability?.confirmed) skipped.unshift("Availability could not be confirmed, so estimate selections were not copied automatically.");
  renderBudgetEstimatorTransferSummary({
  copied:
    transferPlan.transfers.length,

  skipped
});
  document.getElementById("customer-package-builder")?.scrollIntoView({ behavior: "smooth", block: "start" });
};
