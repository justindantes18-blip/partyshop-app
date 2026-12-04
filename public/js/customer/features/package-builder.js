




window.customPackageBuilderCurrent = window.customPackageBuilderCurrent || null;
window.customPackageBuilderPlanId = window.customPackageBuilderPlanId || null;
window.customPackageBuilderPlanVersion = window.customPackageBuilderPlanVersion || null;
window.customPackageBuilderPlanStale = false;

const CPB_REQUIREMENT_HELP = Object.freeze({
  catering: "Meals for your guests",
  photography_video: "Event photo and video coverage",
  host_emcee: "Guidance for the event program",
  clown_magician: "Family-friendly entertainment",
  chairs: "Seating for your guests",
  tables: "Dining and service tables",
  tents: "Covered outdoor event setup",
  backdrops: "Event backdrop setup",
  speakers: "Sound equipment for the event",
  lights: "Event lighting equipment",
  photo_booth_props: "Photo booth accessories",
  balloons: "Balloons for your event style",
  decorations: "Decor accents and styling",
  souvenirs: "Keepsakes for your guests",
  party_favors: "Small guest giveaway items",
  invitations: "Invitations for your guests",
  tableware: "Plates, cups, and utensils",
  personalized_items: "Custom printed event items"
});

const CPB_STYLE_LABELS = Object.freeze({
  Simple: "Simple & Practical",
  Elegant: "Elegant & Refined",
  Fun: "Fun & Playful",
  Colorful: "Bright & Colorful",
  Luxury: "Luxury & Premium"
});

window.getCustomPackageBuilderStylePreference = function () {
  return document.querySelector('[name="cpb-style-preference"]:checked')?.value || "";
};

window.setCustomPackageBuilderStylePreference = function (value = "") {
  const canonical = Object.prototype.hasOwnProperty.call(CPB_STYLE_LABELS, value) ? value : "";
  document.querySelectorAll('[name="cpb-style-preference"]').forEach(radio => {
    radio.checked = radio.value === canonical;
  });
  return canonical;
};

window.customPackageBuilderAvailabilityState =
  window.customPackageBuilderAvailabilityState || {};

window.customPackageBuilderAvailabilityState.timer ??= null;
window.customPackageBuilderAvailabilityState.controller ??= null;
window.customPackageBuilderAvailabilityState.sequence ??= 0;
window.customPackageBuilderAvailabilityState.promise ??= null;
window.customPackageBuilderAvailabilityState.requestKey ??= "";
window.customPackageBuilderAvailabilityState.lastCheckedAt ??= 0;

window.customPackageBuilderAvailabilityState.cache =
  window.customPackageBuilderAvailabilityState.cache
    instanceof Map
    ? window.customPackageBuilderAvailabilityState.cache
    : new Map();

const CPB_AVAILABILITY_CACHE_MS =
  30 * 1000;

function customPackageAvailabilityTimeLabel(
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

function setCustomPackageAvailabilityMessage(
  text,
  checkedAt = 0
) {
  const message =
    document.getElementById(
      "cpb-availability-message"
    );

  if (!message) return;

  const time =
    customPackageAvailabilityTimeLabel(
      checkedAt
    );

  message.textContent =
    time
      ? `${text} Checked at ${time}.`
      : text;
}

function customPackageAvailabilityPayload() {
  return {
    event_type:
      getEventTypeWithOther("cpb"),

    event_date:
      String(
        document
          .getElementById(
            "cpb-event-date"
          )
          ?.value || ""
      ).trim(),

    event_end_date:
      String(
        document.getElementById("cpb-event-end-date")?.value || ""
      ).trim(),

    event_start_time:
      CustomerUiUtils.normalizeTimeValue(
        document.getElementById("cpb-event-start-time")?.value || ""
      ),

    event_end_time:
      CustomerUiUtils.normalizeTimeValue(
        document.getElementById("cpb-event-end-time")?.value || ""
      ),

    guest_count:
      cpbAttendanceValue(
        "cpb-guest-count"
      ),

    catering_pax:
      cpbAttendanceValue(
        "cpb-catering-pax"
      ),

    use_base_package:
      document.getElementById(
        "cpb-use-base-package"
      )?.checked !== false
  };
}

function customPackageAvailabilityCacheKey(
  payload
) {
  return JSON.stringify([
    String(
      payload.event_type || ""
    ),

    String(
      payload.event_date || ""
    ),

    String(payload.event_end_date || ""),
    String(payload.event_start_time || ""),
    String(payload.event_end_time || ""),

    payload.guest_count ?? null,
    payload.catering_pax ?? null,

    payload.use_base_package === true
  ]);
}

function setCustomPackageRequirementAvailability(checkbox, status = null) {
  if (!checkbox || checkbox.dataset.kind === "preference") return null;
  const card = checkbox.closest("[data-cpb-card]");
  const badge = card?.querySelector("[data-cpb-availability-badge]");
  const help = card?.querySelector("[data-cpb-requirement-help]");
  const wasSelected = checkbox.checked;
  const previousState = checkbox.dataset.cpbAvailabilityState || "unconfirmed";
  if (status === null) {
    card?.classList.remove("is-checking", "is-unavailable");
    checkbox.disabled = false;
    checkbox.removeAttribute("aria-disabled");
    checkbox.dataset.cpbAvailabilityState = "unconfirmed";
    delete checkbox.dataset.cpbAvailabilityReason;
    if (badge) { badge.hidden = true; badge.textContent = ""; }
    if (help) help.textContent = CPB_REQUIREMENT_HELP[checkbox.dataset.key] || "Eligible Builder option";
  } else if (status === "checking") {
    card?.classList.add("is-checking");
    if (badge) { badge.hidden = false; badge.textContent = "Checking..."; }
 } else if (
  status === "unknown" ||
  status?.verified === false ||
  status?.available === null
 ) {
  card?.classList.remove(
    "is-checking"
  );


  if (
    status === "unknown" &&
    previousState ===
    "unavailable"
  ) {
    checkbox.checked = false;
    checkbox.disabled = true;

    checkbox.setAttribute(
      "aria-disabled",
      "true"
    );

    card?.classList.add(
      "is-unavailable"
    );

    if (badge) {
      badge.hidden = false;
      badge.textContent =
        "Unavailable";
    }

    if (help) {
      help.textContent =
        checkbox.dataset
          .cpbAvailabilityReason ||
        "Not available for the selected event details.";
    }
  } else {

    checkbox.disabled = false;

    checkbox.removeAttribute(
      "aria-disabled"
    );

    const unknownReason =
      status?.reason ||
      "Availability could not be confirmed right now.";

    checkbox.dataset
      .cpbAvailabilityState =
      "unknown";

    checkbox.dataset
      .cpbAvailabilityReason =
      unknownReason;

    card?.classList.remove(
      "is-unavailable"
    );

    if (badge) {
      badge.hidden = false;

      badge.textContent =
        "Availability not confirmed";
    }

    if (help) {
      help.textContent =
        `${unknownReason} Availability will be checked again when you build.`;
    }
  }
}

  else if (status.available === false) {
    card?.classList.remove("is-checking");
    checkbox.checked = false;
    checkbox.disabled = true;
    checkbox.setAttribute("aria-disabled", "true");
    checkbox.dataset.cpbAvailabilityState = "unavailable";
    checkbox.dataset.cpbAvailabilityReason = status.reason || "Not available for the selected event details.";
    card?.classList.add("is-unavailable");
    if (badge) { badge.hidden = false; badge.textContent = "Unavailable"; }
    if (help) help.textContent = checkbox.dataset.cpbAvailabilityReason;
  } else {
    card?.classList.remove("is-checking", "is-unavailable");
    checkbox.disabled = false;
    checkbox.removeAttribute("aria-disabled");
    checkbox.dataset.cpbAvailabilityState = "available";
    delete checkbox.dataset.cpbAvailabilityReason;
    if (badge) { badge.hidden = true; badge.textContent = ""; }
    if (help) help.textContent = CPB_REQUIREMENT_HELP[checkbox.dataset.key] || "Eligible Builder option";
  }
  window.syncCustomPackageRequirementCard?.(checkbox);
  return wasSelected && !checkbox.checked ? checkbox.value : null;
}

window.initializeCustomPackageBuilderUX = function () {
  const shell = document.getElementById("customer-package-builder");
  if (!shell || shell.dataset.cpbUxReady === "1") return;
  shell.dataset.cpbUxReady = "1";
  const eventDate = document.getElementById("cpb-event-date");
  const eventEndDate = document.getElementById("cpb-event-end-date");
  const minimumDate = typeof getTodayLocalDateString === "function"
    ? getTodayLocalDateString()
    : "";
  [eventDate, eventEndDate].filter(Boolean).forEach(input => {
    input.min = minimumDate;
    if (typeof refreshCheckoutDateControl === "function") {
      refreshCheckoutDateControl(input);
    }
  });
  if (eventEndDate) eventEndDate.min = eventDate?.value || minimumDate;
  refreshCustomerTimeControl?.("cpb-event-start-time");
  refreshCustomerTimeControl?.("cpb-event-end-time");
  shell.querySelectorAll("[data-cpb-card] [data-cpb-requirement]").forEach(checkbox => {
    const label = checkbox.closest("[data-cpb-card]")?.querySelector(":scope > label");
    const title = label?.querySelector(".customer-ai-option-label");
    if (!label || !title || label.querySelector(".cpb-requirement-copy")) return;
    const copy = document.createElement("span");
    copy.className = "cpb-requirement-copy";
    const titleRow = document.createElement("span");
    titleRow.className = "cpb-requirement-title-row";
    const badge = document.createElement("small");
    badge.dataset.cpbAvailabilityBadge = "1";
    badge.className = "cpb-availability-badge";
    badge.hidden = true;
    title.replaceWith(copy);
    titleRow.append(title, badge);
    const help = document.createElement("small");
    help.dataset.cpbRequirementHelp = "1";
    help.textContent = CPB_REQUIREMENT_HELP[checkbox.dataset.key] || "Eligible Builder option";
    copy.append(titleRow, help);
  });
  shell.querySelectorAll("[data-cpb-group]").forEach(group => {
    const heading = group.querySelector(":scope > .customer-ai-section-heading");
    if (!heading || heading.querySelector("[data-cpb-select-available]")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cpb-select-available";
    button.dataset.cpbSelectAvailable = "1";
    button.textContent = "Select all available";
    heading.append(button);
  });
const baseSection =
  document
    .getElementById(
      "cpb-use-base-package"
    )
    ?.closest(
      ".customer-ai-guided-section"
    );

if (
  baseSection &&
  !document.getElementById(
    "cpb-availability-message"
  )
) {
  const row =
    document.createElement("div");

  row.className =
    "cpb-availability-status-row";

  const message =
    document.createElement("p");

  message.id =
    "cpb-availability-message";

  message.className =
    "cpb-availability-message";

  message.setAttribute(
    "aria-live",
    "polite"
  );

  const refresh =
    document.createElement(
      "button"
    );

  refresh.type = "button";

  refresh.className =
    "cpb-availability-refresh";

  refresh.textContent =
    "Refresh options";

  refresh.addEventListener(
    "click",
    () => {
      window
        .refreshCustomPackageRequirementAvailability
        ?.({
          force: true
        });
    }
  );

  row.append(
    message,
    refresh
  );

  baseSection.append(row);
}
  window.scheduleCustomPackageRequirementAvailability(0);
};

window.scheduleCustomPackageRequirementAvailability = function (delay = 350) {
  const state = window.customPackageBuilderAvailabilityState;
  clearTimeout(state.timer);
  state.timer = setTimeout(() => window.refreshCustomPackageRequirementAvailability(), delay);
};

window.invalidateCustomPackageRequirementAvailability = function ({
  message = "Event details changed. Check availability again for the current schedule."
} = {}) {
  const state = window.customPackageBuilderAvailabilityState;
  clearTimeout(state.timer);
  state.timer = null;
  state.controller?.abort();
  state.controller = null;
  state.promise = null;
  state.requestKey = "";
  state.lastCheckedAt = 0;
  state.sequence += 1;
  state.cache.clear();

  document.querySelectorAll(
    '[data-cpb-requirement][data-kind]:not([data-kind="preference"])'
  ).forEach(checkbox => setCustomPackageRequirementAvailability(checkbox, null));
  setCustomPackageAvailabilityMessage(message);
};

window.refreshCustomPackageRequirementAvailability =
async function ({
  force = false
} = {}) {
  const shell =
    document.getElementById(
      "customer-package-builder"
    );

  if (!shell) {
    return {
      success: false,
      confirmed: false,
      reason:
        "Builder unavailable"
    };
  }

  const payload =
    customPackageAvailabilityPayload();

  const eventDate = payload.event_date;
  const schedule = validateCustomPackageSchedule({ focus: false, showError: false });

  const checkboxes = [
    ...shell.querySelectorAll(
      '[data-cpb-requirement][data-kind]:not([data-kind="preference"])'
    )
  ];

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) ||
    !schedule.ok
  ) {
    checkboxes.forEach(
      checkbox =>
        setCustomPackageRequirementAvailability(
          checkbox,
          null
        )
    );

    setCustomPackageAvailabilityMessage(
      "Complete the event schedule to review Builder options."
    );

    return {
      success: false,
      confirmed: false,
      reason:
        "Event details are incomplete"
    };
  }

  const state =
    window
      .customPackageBuilderAvailabilityState;

  const requestKey =
    customPackageAvailabilityCacheKey(
      payload
    );

  const now =
    Date.now();


  for (
    const [key, entry]
    of state.cache.entries()
  ) {
    if (
      !entry ||
      now -
        Number(
          entry.checkedAt || 0
        ) >
        CPB_AVAILABILITY_CACHE_MS
    ) {
      state.cache.delete(key);
    }
  }

  const cached =
    state.cache.get(
      requestKey
    );


  if (
    !force &&
    cached &&
    now - cached.checkedAt <=
      CPB_AVAILABILITY_CACHE_MS
  ) {
    const removed =
      checkboxes
        .map(
          checkbox =>
            setCustomPackageRequirementAvailability(
              checkbox,
              cached.requirements?.[
                checkbox.dataset.key
              ] || {
                available: null,
                verified: false,
                reason: "Availability could not be confirmed right now."
              }
            )
        )
        .filter(Boolean);

    state.lastCheckedAt =
      cached.checkedAt;

    setCustomPackageAvailabilityMessage(
      removed.length
        ? `${removed.join(", ")} ${removed.length === 1 ? "was" : "were"} removed because ${removed.length === 1 ? "it is" : "they are"} not available for the selected event details.`
        : "Builder options are up to date. The completed Custom Package will use the shared booking availability check.",
      cached.checkedAt
    );

    return {
      success: true,
      confirmed: true,
      cached: true,
      checkedAt:
        cached.checkedAt,
      requirements:
        cached.requirements || {}
    };
  }


  if (
    state.promise &&
    state.requestKey ===
      requestKey
  ) {
    if (!force) {
      return state.promise;
    }

    state.controller?.abort();
  } else if (
    state.requestKey !==
      requestKey
  ) {
    state.controller?.abort();
  }

  clearTimeout(
    state.timer
  );

  state.controller =
    new AbortController();

  state.requestKey =
    requestKey;

  const sequence =
    ++state.sequence;

  checkboxes.forEach(
    checkbox =>
      setCustomPackageRequirementAvailability(
        checkbox,
        "checking"
      )
  );

  setCustomPackageAvailabilityMessage(
    "Checking current Builder options..."
  );

  const request =
    (async () => {
      try {
        const response =
          await fetch(
            "/api/ai/package-builder/requirement-availability",
            {
              method: "POST",

              headers: {
                "Content-Type":
                  "application/json"
              },

              signal:
                state
                  .controller
                  .signal,

              body:
                JSON.stringify(
                  payload
                )
            }
          );

        const result =
          await response
            .json()
            .catch(
              () => ({})
            );

        if (
          sequence !==
          state.sequence
        ) {
          return {
            success: false,
            confirmed: false,
            reason:
              "Superseded availability request"
          };
        }

        if (
          !response.ok ||
          !result.success
        ) {
          throw new Error(
            result.message ||
            "Availability unavailable"
          );
        }

        const checkedAt =
          Date.now();

        const requirements =
          result.requirements || {};

        state.cache.set(
          requestKey,
          {
            requirements,
            checkedAt
          }
        );

        state.lastCheckedAt =
          checkedAt;

        const removed =
          checkboxes
            .map(
              checkbox =>
                setCustomPackageRequirementAvailability(
                  checkbox,
                  requirements[
                    checkbox
                      .dataset
                      .key
                  ] || {
                    available: null,
                    verified: false,
                    reason: "Availability could not be confirmed right now."
                  }
                )
            )
            .filter(
              Boolean
            );

        setCustomPackageAvailabilityMessage(
          removed.length
            ? `${removed.join(", ")} ${removed.length === 1 ? "was" : "were"} removed because ${removed.length === 1 ? "it is" : "they are"} not available for the selected event details.`
            : "Builder options are up to date. The completed Custom Package will use the shared booking availability check.",
          checkedAt
        );

        return {
          success: true,
          confirmed: true,
          cached: false,
          checkedAt,
          requirements
        };
      } catch (error) {
        if (
          error?.name ===
          "AbortError"
        ) {
          return {
            success: false,
            confirmed: false,
            reason:
              "Availability request was replaced"
          };
        }

        if (
          sequence !==
          state.sequence
        ) {
          return {
            success: false,
            confirmed: false,
            reason:
              "Superseded availability request"
          };
        }

        checkboxes.forEach(
          checkbox =>
            setCustomPackageRequirementAvailability(
              checkbox,
              "unknown"
            )
        );

        setCustomPackageAvailabilityMessage(
          error?.message ||
          "Builder options could not be refreshed. The completed Custom Package will still use the shared booking availability check."
        );

        return {
          success: false,
          confirmed: false,
          reason:
            error?.message ||
            "Builder options could not be refreshed"
        };
      } finally {
        if (
          sequence ===
          state.sequence
        ) {
          state.promise =
            null;
        }
      }
    })();

  state.promise =
    request;

  return request;
};


window.customPackageBuilderState = window.customPackageBuilderState || {
  customerRequest: "",
  eventType: "",
  eventDate: "",
  eventEndDate: "",
  eventStartTime: "",
  eventEndTime: "",
  guestCount: null,
  cateringPax: null,
  budget: 0
};

window.syncCustomPackageRequirementCard = function (checkbox) {
  if (!checkbox?.matches("[data-cpb-requirement]")) return;
  const container = checkbox.closest("[data-cpb-card], .cpb-planning-preference");
  container?.classList.toggle("is-selected", checkbox.checked);
  container?.querySelectorAll("[data-cpb-priority], [data-cpb-quantity]").forEach(control => {
    control.disabled = !checkbox.checked || checkbox.disabled;
    control.tabIndex = checkbox.checked && !checkbox.disabled ? 0 : -1;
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
  document.querySelectorAll("#cpb-configure-plan-btn, #cpb-modify-btn, [data-cpb-quick-action]").forEach(button => { button.disabled = true; });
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

function syncCustomPackageBuilderTimeInput(input) {
  const match = /^cpb-event-(start|end)-time-(slot|custom)$/.exec(input?.id || "");
  if (!match) return false;
  const prefix = `cpb-event-${match[1]}-time`;
  const hidden = document.getElementById(prefix);
  const slot = document.getElementById(`${prefix}-slot`);
  const custom = document.getElementById(`${prefix}-custom`);
  const value = slot?.value === "custom" ? custom?.value : slot?.value;
  if (hidden) hidden.value = CustomerUiUtils.normalizeTimeValue(value || "");
  refreshCustomerTimeControl?.(prefix);
  return true;
}

function validateCustomPackageSchedule({ focus = true, showError = true } = {}) {
  const startDateInput = document.getElementById("cpb-event-date");
  const endDateInput = document.getElementById("cpb-event-end-date");
  const startTimeInput = document.getElementById("cpb-event-start-time");
  const endTimeInput = document.getElementById("cpb-event-end-time");
  const error = document.getElementById("cpb-schedule-error");
  const schedule = {
    eventDate: String(startDateInput?.value || "").trim(),
    eventEndDate: String(endDateInput?.value || "").trim(),
    eventStartTime: CustomerUiUtils.normalizeTimeValue(startTimeInput?.value || ""),
    eventEndTime: CustomerUiUtils.normalizeTimeValue(endTimeInput?.value || "")
  };
  let message = "";
  let target = null;

  if (!schedule.eventDate) {
    message = "Choose a Start Date.";
    target = document.getElementById("cpb-event-date-trigger") || startDateInput;
  } else if (!schedule.eventEndDate) {
    message = "Choose an End Date.";
    target = document.getElementById("cpb-event-end-date-trigger") || endDateInput;
  } else if (typeof isPastBookingDate === "function" && isPastBookingDate(schedule.eventDate)) {
    message = "Past Start Dates are not allowed.";
    target = document.getElementById("cpb-event-date-trigger") || startDateInput;
  } else if (schedule.eventEndDate < schedule.eventDate) {
    message = "End Date cannot be earlier than Start Date.";
    target = document.getElementById("cpb-event-end-date-trigger") || endDateInput;
  } else if (!schedule.eventStartTime) {
    message = "Choose an Event Start Time.";
    target = document.getElementById("cpb-event-start-time-trigger") || startTimeInput;
  } else if (!schedule.eventEndTime) {
    message = "Choose an Event End Time.";
    target = document.getElementById("cpb-event-end-time-trigger") || endTimeInput;
  } else {
    const rangeCheck = CustomerUiUtils.validateEventDateTimeRange({
      startDate: schedule.eventDate,
      startTime: schedule.eventStartTime,
      endDate: schedule.eventEndDate,
      endTime: schedule.eventEndTime
    });
    if (!rangeCheck.ok) {
      message = rangeCheck.message;
      target = document.getElementById("cpb-event-end-time-trigger") || endTimeInput;
    }
  }

  if (!message) {
    const availability = window.BusinessAvailability?.validate(schedule.eventDate, schedule.eventStartTime, schedule.eventEndDate);
    if (availability && !availability.ok) { message = availability.message; target = startTimeInput; }
  }
  if (showError) setCpbInlineError(error, message);
  if (message && focus) target?.focus?.();
  return { ok: !message, message, ...schedule };
}

window.validateCustomPackageSchedule = validateCustomPackageSchedule;

document.addEventListener("change", event => {
  syncCustomPackageBuilderTimeInput(event.target);
  if (event.target.id === "cpb-event-date") {
    const endDate = document.getElementById("cpb-event-end-date");
    if (endDate) {
      endDate.min = event.target.value || getTodayLocalDateString?.() || "";
      if (!endDate.value) endDate.value = event.target.value || "";
      refreshCheckoutDateControl?.(endDate);
    }
  }
  const checkbox = event.target.closest("[data-cpb-requirement]");
  if (checkbox) window.syncCustomPackageRequirementCard(checkbox);
  const affectsAvailability = event.target.matches("#cpb-event-type, #cpb-event-type-other, #cpb-event-date, #cpb-event-end-date, #cpb-event-start-time-slot, #cpb-event-start-time-custom, #cpb-event-end-time-slot, #cpb-event-end-time-custom, #cpb-guest-count, #cpb-catering-pax, #cpb-use-base-package") || checkbox?.dataset.key === "catering";
  if (affectsAvailability) {
    window.invalidateCustomPackageRequirementAvailability();
    window.scheduleCustomPackageRequirementAvailability(event.target.matches("#cpb-catering-pax") ? 350 : 80);
  }
  if (event.isTrusted && event.target.matches("[data-cpb-requirement], [data-cpb-priority], [data-cpb-quantity], [data-cpb-style], #cpb-event-type, #cpb-event-type-other, #cpb-event-date, #cpb-event-end-date, #cpb-event-start-time-slot, #cpb-event-start-time-custom, #cpb-event-end-time-slot, #cpb-event-end-time-custom, #cpb-guest-count, #cpb-catering-pax, #cpb-budget, #cpb-customer-request, #cpb-use-base-package")) window.markCustomPackagePlanStale();
});

document.addEventListener("input", event => {
  syncCustomPackageBuilderTimeInput(event.target);
  if (!event.target.matches("[data-cpb-quantity], #cpb-event-type-other, #cpb-event-date, #cpb-event-end-date, #cpb-event-start-time-custom, #cpb-event-end-time-custom, #cpb-guest-count, #cpb-catering-pax, #cpb-budget, #cpb-customer-request")) return;
  if (event.target.matches("[data-cpb-quantity]")) {
    event.target.dataset.quantityMode = "manual";
    const action = event.target.closest("label")?.querySelector("[data-cpb-use-suggested]");
    if (action) action.hidden = false;
  }
  if (event.target.matches("#cpb-guest-count, #cpb-catering-pax")) window.applyCustomPackageQuantitySuggestions();
  if (event.target.matches("#cpb-guest-count, #cpb-catering-pax, #cpb-event-type-other, #cpb-event-start-time-custom, #cpb-event-end-time-custom")) {
    window.invalidateCustomPackageRequirementAvailability();
    window.scheduleCustomPackageRequirementAvailability(500);
  }
  if (event.isTrusted) window.markCustomPackagePlanStale();
});

document.addEventListener("click", event => {
  const selectAvailable = event.target.closest("[data-cpb-select-available]");
  if (selectAvailable) {
    const group = selectAvailable.closest("[data-cpb-group]");
    group?.querySelectorAll("[data-cpb-requirement]:not(:disabled)").forEach(checkbox => {
      checkbox.checked = true;
      window.syncCustomPackageRequirementCard(checkbox);
    });
    window.markCustomPackagePlanStale();
    return;
  }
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
  if (event.target.matches?.("#cpb-guest-count, #cpb-catering-pax")) window.scheduleCustomPackageRequirementAvailability(0);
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
  const schedule = validateCustomPackageSchedule();
  const eventDate = schedule.eventDate;
  const guestCountInput = document.getElementById("cpb-guest-count");
  const guestCountText = guestCountInput?.value.trim() || "";
  const guestCount = guestCountText ? Number(guestCountText) : null;
  const budgetInput = document.getElementById("cpb-budget");
  const budgetText = budgetInput?.value.trim() || "";
  const budget = budgetText ? Number(budgetText) : null;
  const stylePreference = window.getCustomPackageBuilderStylePreference();
  const optionalNotes = document.getElementById("cpb-customer-request")?.value.trim() || "";
  const resultBox = document.getElementById("cpb-result");
  let requirements = window.getCustomPackageBuilderRequirements();
  let physicalRequirements = requirements.filter(requirement => ["service", "rental", "shop_item"].includes(requirement.kind));
  const guestError = document.getElementById("cpb-guest-count-error");
  let cateringSelected = requirements.some(requirement => requirement.kind === "service" && requirement.key === "catering");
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
  if (!schedule.ok) return;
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
  if (!selectedEventType || !eventType) {
    showCustomAlert(
      "Please complete the event type and target budget.",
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

  setCustomerAiActionBusy("cpb-generate-btn", true, "Checking availability...");

  const availability = await window.refreshCustomPackageRequirementAvailability({
    force: true
  });
  if (!availability?.success || !availability?.confirmed) {
    setCustomerAiActionBusy("cpb-generate-btn", false);
    showCustomAlert(
      "Availability could not be checked. Please try again.",
      "Availability Check"
    );
    return;
  }



  requirements = window.getCustomPackageBuilderRequirements().filter(requirement => {
    if (!["service", "rental", "shop_item"].includes(requirement.kind)) return true;
    const status = availability.requirements?.[requirement.key];
    return status?.verified !== true || status.available === true;
  });
  physicalRequirements = requirements.filter(requirement => ["service", "rental", "shop_item"].includes(requirement.kind));
  cateringSelected = requirements.some(requirement => requirement.kind === "service" && requirement.key === "catering");
  if (!physicalRequirements.length && !/[\p{L}\p{N}]/u.test(optionalNotes)) {
    setCustomerAiActionBusy("cpb-generate-btn", false);
    setCpbInlineError(planningError, "No selected option is available for the current schedule. Choose another option or adjust the schedule.");
    return;
  }

  setCustomerAiActionBusy("cpb-generate-btn", true, "Generating...");

  window.customPackageBuilderState = {
    customerRequest: optionalNotes,
    eventType,
    eventDate,
    eventEndDate: schedule.eventEndDate,
    eventStartTime: schedule.eventStartTime,
    eventEndTime: schedule.eventEndTime,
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
          <p>The Custom Package Builder is checking current packages and add-ons.</p>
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
        event_end_date: schedule.eventEndDate,
        event_start_time: schedule.eventStartTime,
        event_end_time: schedule.eventEndTime,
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

window.modifyCustomPackageFromAI = async function (quickAction = "") {
  if (window.customPackageBuilderPlanStale) return showCustomAlert("Your original planning details changed. Build the package again before applying an update.", "Build Package Again");
  const input = document.getElementById("cpb-modification-request");
  const button = quickAction
    ? document.querySelector(`[data-cpb-quick-action="${CSS.escape(quickAction)}"]`)
    : document.getElementById("cpb-modify-btn");
  const text = input?.value.trim() || "";
  const allowedQuickActions = new Set(["make_cheaper", "prioritize_food", "reduce_extras"]);
  if (quickAction && !allowedQuickActions.has(quickAction)) return;
  if (!window.customPackageBuilderPlanId || !window.customPackageBuilderPlanVersion || (!quickAction && !/[\p{L}\p{N}]/u.test(text))) return showCustomAlert("Describe how you want the package adjusted.", "Adjust Your Package");
  if (!quickAction && text.length > 800) return showCustomAlert("Package updates must be 800 characters or fewer.", "Adjust Your Package");
  if (button) { button.dataset.defaultLabel = button.textContent; button.disabled = true; button.textContent = quickAction ? "Updating..." : "Updating Package..."; }
  try {
    const response = await fetch("/api/ai/package-builder/modify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan_id: window.customPackageBuilderPlanId, plan_version: window.customPackageBuilderPlanVersion, ...(quickAction ? { quick_action: quickAction } : { modification_request: text }) }) });
    const result = await response.json();
    if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to update the package.", result.requires_regeneration ? "Build Again" : "Update Failed");
    window.customPackageBuilderCurrent = result.data;
    window.customPackageBuilderPlanId = result.data.plan_id;
    window.customPackageBuilderPlanVersion = Number(result.data.plan_version);
    window.customPackageBuilderPlanStale = false;
    window.renderCustomPackageBuilderResult(result.data);
    const updatedInput = document.getElementById("cpb-modification-request"); if (updatedInput) updatedInput.value = "";
    if (result.data.modification_summary) showCustomAlert(result.data.modification_summary, "Package Updated");
  } catch { showCustomAlert("Unable to update the package right now. Your current package was preserved.", "Update Failed"); }
  finally {
    if (button?.isConnected) { button.disabled = false; button.textContent = button.dataset.defaultLabel || "Update My Package"; }
  }
};

window.runCustomPackageQuickAction = function (quickAction) {
  return window.modifyCustomPackageFromAI(quickAction);
};

window.renderCustomPackageBuilderResult = function (data) {
  const box = document.getElementById("cpb-result"); if (!box) return;
  const plan = data?.recommended_plan;
  if (!plan) { box.innerHTML = renderCustomerAiEmptyState("builder"); return; }
  const details = data.event_details || {}; const budget = data.budget_summary || {};
  const planExpired = !data.expires_at || !Number.isFinite(Date.parse(data.expires_at)) || Date.parse(data.expires_at) <= Date.now();
  const priorityLabel = priority => ({ must_have: "Essential", preferred: "Important", optional: "Nice to have" }[priority] || "Important");
  const statusMap = {
    within_budget: { label: "Within Budget", message: "This package fits your target budget." },
    adjusted_within_budget: { label: "Adjusted Within Budget", message: "I made practical changes to keep this package within your target budget." },
    essentials_over_budget: { label: "Essentials Over Budget", message: "Your essential requirements exceed your target budget." },
    over_budget: { label: "Over Budget", message: "This is the lowest available result for the requested change, but it exceeds your target budget." },
    recommendation_unavailable: { label: "Needs Review", message: "A reliable within-budget adjustment could not be established. Review the package or change your selections." }
  };
  const status = statusMap[data.recommendation_status] || statusMap.recommendation_unavailable;
  const compactPlannerSummary = value => {
    const text = String(value || "").trim();
    if (!text) return "This package focuses on your selected priorities and suitable available choices.";
    const sentences = text.match(/[^.!?]+[.!?]?/g) || [text];
    return sentences.slice(0, 3).join(" ").trim().slice(0, 500);
  };
  const itemMarkup = item => {
    const coverage = (item.trusted_coverage || []).map(entry => `<p class="cpb-coverage-note">${escHtml(entry.explanation || "")}</p>`).join("");
    const unit = String(item.price_unit || "per item").toLowerCase();
    const billing = Number(item.billing_quantity || item.quantity || 1);
    const requested = Number(item.requested_quantity || item.quantity || 1);
    const supplied = Number(item.coverage_quantity || requested);
    const unitLine = `${billing} ${escHtml(item.billing_unit_label || (billing === 1 ? "item" : "items"))} &middot; ${formatPesoText(Number(item.unit_price || 0))} ${escHtml(unit)}`;
    const detailLine = unit === "per pack" && Number(item.pieces_per_pack || 0) > 0
      ? `<p class="cpb-coverage-note">${Number(item.pieces_per_pack)} pieces per pack. Covers ${supplied} for the requested ${requested}.</p>`
      : unit === "per set" && item.capacity_based && Number(item.capacity_per_set || 0) > 0
        ? `<p class="cpb-coverage-note">${Number(item.capacity_per_set)} guests per set. Covers up to ${supplied} guests.</p>`
        : "";
    return `<article class="custom-builder-addon-item"><div class="cpb-item-head"><strong>${escHtml(item.name || "Selected item")}</strong><strong class="cpb-item-subtotal">${formatPesoText(Number(item.subtotal || 0))}</strong></div><div class="cpb-item-badges"><span class="cpb-priority-badge" data-priority="${escHtml(item.priority || "preferred")}">${escHtml(priorityLabel(item.priority))}</span>${item.configuration_required ? '<span class="cpb-options-badge">Options available</span>' : ""}</div><p class="cpb-item-quantity">${unitLine}</p>${detailLine}${coverage}<p class="cpb-item-reason"><span>Why selected:</span> ${escHtml(item.planner_reason || item.reason || "Suitable for this event.")}</p></article>`;
  };
  const renderItems = (items, label) => {
    if (!Array.isArray(items) || !items.length) return `<div class="custom-builder-empty"><p>No ${escHtml(label.toLowerCase())} selected.</p></div>`;
    const visible = items.slice(0, 3).map(itemMarkup).join("");
    if (items.length <= 3) return `<div class="cpb-item-list">${visible}</div>`;
    const remaining = items.slice(3).map(itemMarkup).join("");
    return `<div class="cpb-item-list">${visible}<details class="cpb-more-items"><summary><span class="cpb-show-label">Show all ${items.length} items</span><span class="cpb-hide-label">Hide extra items</span></summary><div>${remaining}</div></details></div>`;
  };
  const adjustments = Array.isArray(data.adjustments) ? data.adjustments : [];
  const unavailableRequirements = Array.isArray(plan.requirement_coverage?.unmet) ? plan.requirement_coverage.unmet : [];
  const unavailableHtml = unavailableRequirements.map(item => `<div><div><strong>${escHtml(item.label || "Selected requirement")}</strong><span>No eligible option is currently available for your event date.</span></div></div>`).join("");
  const adjustmentText = item => {
    if (item.type === "package_changed") return `${item.from?.name || "Previous package"} → ${item.to?.name || "Standalone selections"}`;
    if (item.type === "substituted") return `${item.from?.name || "Previous option"} → ${item.to?.name || "Better-fit option"}`;
    if (["optional_removed", "preferred_removed", "became_unmet"].includes(item.type)) return `Removed ${Number(item.quantity_before || 0) || "from the package"}`;
    if (item.type === "quantity_reduced") return `Reduced from ${Number(item.quantity_before || 0)} to ${Number(item.quantity_after || 0)}`;
    return "Adjusted to better match the budget";
  };
  const adjustmentsHtml = adjustments.map(item => `<div><div><strong>${escHtml(item.requirement_label || "Package")}</strong><span>${escHtml(adjustmentText(item))}</span></div>${item.trusted_savings ? `<strong class="cpb-adjustment-saving">Saved ${formatPesoText(Number(item.trusted_savings))}</strong>` : ""}</div>`).join("");
  const essentialRows = [plan.base_package, ...(plan.services || []), ...(plan.rentals || []), ...(plan.shop_items || [])].filter(item => item?.priority === "must_have");
  const essentialExplanation = data.recommendation_status === "essentials_over_budget" ? essentialRows.map(item => `<div><div><strong>${escHtml(item.name || "Essential selection")}</strong><span>Kept because it was marked Essential.</span></div><strong class="cpb-adjustment-saving">${formatPesoText(Number(item.subtotal || 0))}</strong></div>`).join("") : "";
  const styleLabel = CPB_STYLE_LABELS[details.style_preference] || "";
  window.setCustomPackageBuilderStylePreference(details.style_preference || "");
  const scheduleLabel = details.event_date && details.event_end_date && details.event_start_time && details.event_end_time
    ? `${formatCustomerDate(details.event_date)} ${formatCheckoutFulfillmentTime(details.event_start_time)} - ${formatCustomerDate(details.event_end_date)} ${formatCheckoutFulfillmentTime(details.event_end_time)}`
    : "";
  const eventLine = [details.event_type, details.guest_count ? `${Number(details.guest_count)} Guests` : "", scheduleLabel, styleLabel].filter(Boolean).map(escHtml).join(" &middot; ");
  const differenceLabel = Number(budget.amount_over_budget || 0) > 0 ? `${formatPesoText(Number(budget.amount_over_budget))} additional budget needed` : `${formatPesoText(Number(budget.remaining_budget || 0))} remaining`;
  const targetBudget = Number(budget.target_budget || 0);
  const packageTotal = Number(budget.custom_package_total || plan.total || 0);
  const budgetPercent = targetBudget > 0 ? Math.max(0, Math.round((packageTotal / targetBudget) * 100)) : 0;
  const budgetBarWidth = Math.min(100, budgetPercent);
  const sumSubtotal = items => (items || []).reduce((total, item) => total + Number(item?.subtotal || 0), 0);
  const categorySummary = [
    ["Base Package", plan.base_package ? Number(plan.base_package.subtotal || 0) : null],
    ["Services", sumSubtotal(plan.services)],
    ["Rentals", sumSubtotal(plan.rentals)],
    ["Shop Items", sumSubtotal(plan.shop_items)]
  ];
  const relevantInclusions = (plan.base_package?.requirement_contributions || []).map((entry, index) => ({ quantity: Number(entry.quantity || 0), label: plan.base_package.requirements_satisfied?.[index] || "Included need" })).filter(entry => entry.quantity > 0);
  const packageIncludesHtml = relevantInclusions.length ? `<p class="cpb-base-includes"><span>Includes relevant to your request:</span> ${relevantInclusions.map(entry => `${Number(entry.quantity)} ${escHtml(entry.label)}`).join(" &middot; ")}</p>` : "";
  const mayConfigure = data.recommendation_status !== "recommendation_unavailable";
  const overBudget = Number(budget.amount_over_budget || 0) > 0;
  const decisionDisabled = data.plan_id && data.plan_version && !window.customPackageBuilderPlanStale && !planExpired && mayConfigure ? "" : "disabled";
  const decisionActions = overBudget && mayConfigure
    ? data.recommendation_status === "essentials_over_budget"
      ? `<button class="btn btn-outline" type="button" data-csp-click="focusElement" data-csp-arg-0="cpb-modification-request" data-csp-arg-0-kind="string" ${decisionDisabled}>Review / Adjust</button><button class="btn btn-primary" id="cpb-configure-plan-btn" type="button" data-csp-click="configureSelectedCustomPackagePlan" ${decisionDisabled}>Continue with ${formatPesoText(packageTotal)}</button>`
      : `<button class="btn btn-outline" type="button" data-csp-click="runCustomPackageQuickAction" data-csp-arg-0="make_cheaper" data-csp-arg-0-kind="string" ${decisionDisabled}>Try to Fit ${formatPesoText(targetBudget)}</button><button class="btn btn-primary" id="cpb-configure-plan-btn" type="button" data-csp-click="configureSelectedCustomPackagePlan" ${decisionDisabled}>Continue with ${formatPesoText(packageTotal)}</button>`
    : `<button class="btn btn-primary" id="cpb-configure-plan-btn" type="button" data-csp-click="configureSelectedCustomPackagePlan" ${data.plan_id && data.plan_version && !window.customPackageBuilderPlanStale && !planExpired && mayConfigure ? "" : "disabled"}>Configure This Package</button>`;
  box.innerHTML = `<article class="custom-builder-output"><header class="cpb-result-hero" data-status="${escHtml(data.recommendation_status || "recommendation_unavailable")}"><div class="cpb-result-heading"><span class="custom-builder-kicker">Custom Package Builder</span><h2>Your Custom Package</h2><p>${eventLine}</p></div><div class="cpb-result-total"><strong>${formatPesoText(packageTotal)}</strong><small>of ${formatPesoText(targetBudget)} target</small><div class="cpb-result-status"><b>${escHtml(status.label)}</b><span>${differenceLabel}</span></div></div><div class="cpb-budget-progress"><div class="cpb-budget-progress-track" role="progressbar" aria-label="${budgetPercent}% of target budget used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, budgetPercent)}"><span></span></div><small>${budgetPercent}% of target budget used</small></div><p class="cpb-status-message">${escHtml(status.message)}</p></header>
  <section class="cpb-planner-summary"><h3>Why I built it this way</h3><p>${escHtml(compactPlannerSummary(data.planner_summary || plan.planner_summary))}</p></section>
  <section class="cpb-category-summary" aria-label="Package cost breakdown">${categorySummary.map(([label, total]) => `<div><span>${escHtml(label)}</span><strong>${total == null ? "—" : formatPesoText(total)}</strong></div>`).join("")}</section>
  <section class="custom-builder-section"><h3>Base Package / Set</h3>${plan.base_package ? `<article class="custom-builder-base-card"><div class="cpb-base-head"><strong>${escHtml(plan.base_package.name || "Base Package")}</strong><strong>${formatPesoText(Number(plan.base_package.subtotal || 0))}</strong></div><p>${escHtml(plan.base_package.planner_reason || "A practical starting package for your selected needs.")}</p>${packageIncludesHtml}</article>` : '<article class="custom-builder-base-card cpb-standalone-base"><strong>Standalone Custom Package</strong><p>No base Package was needed because the selected standalone options provided a better fit for your needs and budget.</p></article>'}</section>
  <section class="custom-builder-section"><h3>Services</h3>${renderItems(plan.services, "Services")}</section><section class="custom-builder-section"><h3>Rentals</h3>${renderItems(plan.rentals, "Rentals")}</section><section class="custom-builder-section"><h3>Shop Items</h3>${renderItems(plan.shop_items, "Shop Items")}</section>
  ${unavailableHtml ? `<section class="custom-builder-section"><h3>Currently unavailable</h3><div class="cpb-adjustments">${unavailableHtml}</div></section>` : ""}
  ${(adjustmentsHtml || essentialExplanation) ? `<section class="custom-builder-section"><h3>${data.recommendation_status === "essentials_over_budget" ? "Why the package is over budget" : data.recommendation_status === "over_budget" ? "How I reduced the package" : "How I kept it within budget"}</h3><div class="cpb-adjustments">${data.recommendation_status === "essentials_over_budget" ? essentialExplanation : adjustmentsHtml}</div></section>` : ""}
  <section class="custom-builder-section"><h3>Budget</h3><dl class="cpb-budget-list"><div><dt>Target Budget</dt><dd>${formatPesoText(targetBudget)}</dd></div><div><dt>Custom Package</dt><dd>${formatPesoText(packageTotal)}</dd></div><div><dt>${Number(budget.amount_over_budget || 0) > 0 ? "Additional Budget Needed" : "Remaining"}</dt><dd>${formatPesoText(Number(budget.amount_over_budget || budget.remaining_budget || 0))}</dd></div></dl>${data.recommendation_status === "essentials_over_budget" ? '<p class="cpb-budget-message">Consider increasing the budget, changing an Essential requirement, reducing guest-related quantities where appropriate, or selecting a cheaper eligible option.</p>' : ""}</section>
  <div class="custom-builder-modify-box"><div><h3>Adjust Your Package</h3><p>Ask the Custom Package Builder to revise the overall recommendation. Use a quick action or describe what you want to prioritize, reduce, upgrade, or replace.</p></div><p id="cpb-stale-plan-message" class="cpb-budget-message" ${window.customPackageBuilderPlanStale ? "" : "hidden"}>Your planning details changed. Build the package again before continuing.</p>${planExpired ? '<p class="cpb-budget-message">This package has expired. Build it again before continuing.</p>' : ""}<textarea id="cpb-modification-request" class="form-input" maxlength="800" rows="2" placeholder="Mas importante ang catering at photography; bawasan ang extras."></textarea><div class="cpb-quick-actions" aria-label="Package adjustment actions"><button type="button" data-cpb-quick-action="make_cheaper" data-csp-click="runCustomPackageQuickAction" data-csp-arg-0="make_cheaper" data-csp-arg-0-kind="string">Make it cheaper</button><button type="button" data-cpb-quick-action="prioritize_food" data-csp-click="runCustomPackageQuickAction" data-csp-arg-0="prioritize_food" data-csp-arg-0-kind="string">Prioritize food</button><button type="button" data-cpb-quick-action="reduce_extras" data-csp-click="runCustomPackageQuickAction" data-csp-arg-0="reduce_extras" data-csp-arg-0-kind="string">Reduce extras</button></div><div class="custom-builder-actions"><button class="btn btn-outline" id="cpb-modify-btn" type="button" data-csp-click="modifyCustomPackageFromAI" ${data.plan_id && data.plan_version && !planExpired ? "" : "disabled"}>Update My Package</button>${decisionActions}</div></div><div id="cpb-configuration-workspace"></div></article>`;
  const budgetProgressBar = box.querySelector(".cpb-budget-progress-track > span");
  if (budgetProgressBar) budgetProgressBar.style.width = `${budgetBarWidth}%`;
};

function customPackageConfigurationProgressData(
  configuration = {}
) {
  const completion =
    configuration
      .completion_status || {};

  const total =
    Math.max(
      0,
      Number(
        completion
          .required_total || 0
      )
    );

  const completed =
    Math.max(
      0,
      Math.min(
        total,
        Number(
          completion
            .completed_total || 0
        )
      )
    );

  const percent =
    total > 0
      ? Math.round(
          completed /
          total *
          100
        )
      : 100;

  const componentNames =
    new Map(
      (
        configuration
          .components || []
      ).map(
        component => [
          String(
            component.key || ""
          ),

          String(
            component.name ||
            component.key ||
            "Component"
          )
        ]
      )
    );

  const missing =
    (
      completion
        .missing_components ||
      []
    ).map(
      key => ({
        key:
          String(key),

        name:
          componentNames.get(
            String(key)
          ) ||
          String(key)
      })
    );

  return {
    total,
    completed,
    percent,
    missing
  };
}

function renderCustomPackageConfigurationProgress(
  configuration = {}
) {
  const progress =
    customPackageConfigurationProgressData(
      configuration
    );

  const missing =
    progress.missing.length
      ? `
        <ul id="cpb-missing-components">
          ${
            progress.missing
              .map(
                item =>
                  `<li>${escHtml(item.name)} — required selections needed</li>`
              )
              .join("")
          }
        </ul>
      `
      : `
        <ul id="cpb-missing-components"></ul>
      `;

  return `
    <div
      class="cpb-configuration-progress"
      id="cpb-configuration-progress"
    >
      <div
        class="cpb-configuration-progress-head"
      >
        <span>
          Configuration progress
        </span>

        <strong
          id="cpb-configuration-progress-count"
        >
          ${progress.completed}
          of
          ${progress.total}
          complete
        </strong>
      </div>

      <div
        class="cpb-configuration-progress-track"
        role="progressbar"
        aria-label="Custom Package configuration progress"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow="${progress.percent}"
      >
        <span
          id="cpb-configuration-progress-bar"
        ></span>
      </div>

      ${missing}

      <small>
        Progress updates when you save the configuration.
      </small>
    </div>
  `;
}

window.updateCustomPackageConfigurationProgress =
function (
  configuration =
    window
      .customPackageBuilderConfiguration ||
    {}
) {
  const progress =
    customPackageConfigurationProgressData(
      configuration
    );

  const count =
    document.getElementById(
      "cpb-configuration-progress-count"
    );

  const bar =
    document.getElementById(
      "cpb-configuration-progress-bar"
    );

  const track =
    document.querySelector(
      "#cpb-configuration-progress .cpb-configuration-progress-track"
    );

  const missingList =
    document.getElementById(
      "cpb-missing-components"
    );

  const status =
    document.getElementById(
      "cpb-configuration-status"
    );

  if (count) {
    count.textContent =
      `${progress.completed} of ${progress.total} complete`;
  }

  if (bar) {
    bar.style.width =
      `${progress.percent}%`;
  }

  if (track) {
    track.setAttribute(
      "aria-valuenow",
      String(
        progress.percent
      )
    );
  }

  if (missingList) {
    missingList.innerHTML =
      progress.missing
        .map(
          item =>
            `<li>${escHtml(item.name)} — required selections needed</li>`
        )
        .join("");
  }

  if (status) {
    status.textContent =
      configuration
        .completion_status
        ?.is_complete
        ? "Configuration complete"
        : "Complete the remaining required selections.";
  }
};

window.configureSelectedCustomPackagePlan = async function () {
  if (window.customPackageBuilderPlanStale) return showCustomAlert("Your planning details changed. Build the package again before continuing.", "Build Package Again");
  const button = document.getElementById("cpb-configure-plan-btn");
  if (!window.customPackageBuilderPlanId || !window.customPackageBuilderPlanVersion || !button) return;
  button.dataset.defaultLabel = button.textContent; button.disabled = true; button.textContent = "Loading Configuration...";
  try {
    const response = await fetch("/api/ai/package-builder/configure", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan_id: window.customPackageBuilderPlanId, plan_version: window.customPackageBuilderPlanVersion, plan_type: "recommended" }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to load package configuration.", response.status === 410 ? "Package Expired" : "Configuration Unavailable");
    window.customPackageBuilderConfiguration = result.data;
    window.renderCustomPackageConfigurationWorkspace = function (configuration, { scroll = true } = {}) {
    const result = { data: configuration };
    const workspace = document.getElementById("cpb-configuration-workspace");
    if (!workspace) return;
    const componentSection = component => {
      const kind = String(component.kind || "");
      const itemType = String(component.configuration?.item_type || "").toLowerCase();
      if (kind.includes("service")) return "Services";
      if (kind === "shop_item" || itemType === "for_sale") return "Shop Items";
      if (kind === "rental" || kind.includes("package_item")) return "Rentals";
      return "Package";
    };
    const hasEditableQuantity = component => !component.included && component.configuration?.quantity_fixed !== true && ["rental", "shop_item", "package_item_addon"].includes(component.kind) && !/decorations/i.test(component.name);
    const renderConfiguration = component => {
      const config = component.configuration || {};
      const requiredMarker = required => required ? `<span class="required-marker${component.optional ? " cpb-required-marker--conditional" : ""}" aria-hidden="true">*</span><span class="sr-only${component.optional ? " cpb-required-marker--conditional" : ""}"> required</span>` : "";
      const optionalControl = component.optional ? `<label class="cpb-config-optional"><input type="checkbox" data-config-selected><span>Add this optional component <small>${formatPesoHtml(Number(component.unit_price || 0))}</small></span></label>` : "";
      const quantityControl = hasEditableQuantity(component) ? `<label class="cpb-compact-control"><span>Quantity ${requiredMarker(true)}</span><input type="number" min="1" max="10000" step="1" data-config-quantity value="${Number(component.quantity || 1)}"></label>` : "";
      const billingQuantity = Number(config.billing_quantity || component.quantity || 1);
      const normalizedUnit = String(config.price_unit || "").toLowerCase();
      const billingUnitLabel = config.billing_unit_label || (normalizedUnit === "per pack" ? (billingQuantity === 1 ? "pack" : "packs") : normalizedUnit === "per set" ? (billingQuantity === 1 ? "set" : "sets") : normalizedUnit === "per rental" ? (billingQuantity === 1 ? "rental" : "rentals") : (billingQuantity === 1 ? "item" : "items"));
      const packageUnitCoverage = normalizedUnit === "per pack" && config.pieces_per_pack ? billingQuantity * Number(config.pieces_per_pack) : normalizedUnit === "per set" && config.capacity_per_set ? billingQuantity * Number(config.capacity_per_set) : billingQuantity;
      const trustedUnitSummary = config.quantity_fixed ? config.requested_quantity
        ? `<div class="cpb-catering-pax-info"><span>Requested coverage</span><strong>${Number(config.requested_quantity)}</strong><small>${billingQuantity} ${escHtml(billingUnitLabel)} &middot; covers ${Number(config.coverage_quantity || config.requested_quantity)}${config.pieces_per_pack ? ` &middot; ${Number(config.pieces_per_pack)} pieces per pack` : ""}${config.capacity_based && config.capacity_per_set ? ` &middot; ${Number(config.capacity_per_set)} guests per set` : ""}</small></div>`
        : `<div class="cpb-catering-pax-info"><span>Included quantity</span><strong>${billingQuantity} ${escHtml(billingUnitLabel)}</strong><small>${config.pieces_per_pack ? `${Number(config.pieces_per_pack)} pieces per pack &middot; ${packageUnitCoverage} pieces included` : config.capacity_per_set ? `${Number(config.capacity_per_set)} guests per set &middot; up to ${packageUnitCoverage} guests covered` : escHtml(config.price_unit || "Package quantity")}</small></div>`
        : "";
      const styles = (config.serving_styles || []).map(row => `<option value="${Number(row.id)}">${escHtml(row.style_name || "Serving style")}</option>`).join("");
      const dishGroups = (config.dish_category_rules || []).map(rule => {
        const dishes = (config.dishes || []).filter(dish => String(dish.dish_category || "Other").toLowerCase() === String(rule.category_name || "Other").toLowerCase());
        const min = Math.max(Boolean(Number(rule.is_required)) ? 1 : 0, Number(rule.min_choices || 0));
        const max = Math.max(min, Number(rule.max_choices || min));
        const label = String(rule.category_name || "Menu");
        const instruction = CustomerUiUtils.getChoiceInstruction(min, max);
        return `<fieldset class="cpb-config-fieldset" data-config-choice-group data-choice-label="${escHtml(label)}" data-choice-min="${min}" data-choice-max="${max}" tabindex="-1"><legend><span>${escHtml(label)} ${requiredMarker(min > 0)}</span><small>${escHtml(instruction)}</small></legend><span class="cpb-choice-count" data-choice-count>${max ? `Selected 0 of ${max}` : "0 selected"}</span><div class="cpb-choice-grid">${dishes.map(dish => `<label class="cpb-choice-option"><input type="checkbox" data-config-choice-option data-config-dish-id="${Number(dish.id)}"><span>${escHtml(dish.dish_name || "Dish")}</span></label>`).join("")}</div><small class="cpb-inline-error cpb-choice-error" data-config-choice-error hidden></small></fieldset>`;
      }).join("");
      const groups = (config.option_groups || []).filter(group => String(group.group_name || "").toLowerCase() !== "supported event types").map(group => {
        const label = String(group.group_name || "Options");
        const minimum = Math.max(Number(group.is_required) ? 1 : 0, Number(group.min_selections ?? group.min_choices ?? 0));
        const configuredMax = group.selection_mode === "single" ? 1 : Number(group.max_selections ?? group.max_choices ?? 0);
        const maximum = configuredMax > 0 ? Math.max(minimum, configuredMax) : 0;
        const instruction = CustomerUiUtils.getChoiceInstruction(minimum, maximum);
        return `<fieldset class="cpb-config-fieldset" data-config-choice-group data-choice-label="${escHtml(label)}" data-choice-min="${minimum}" data-choice-max="${maximum}" tabindex="-1"><legend><span>${escHtml(label)} ${requiredMarker(minimum > 0)}</span><small>${escHtml(instruction)}</small></legend><span class="cpb-choice-count" data-choice-count>${maximum ? `Selected 0 of ${maximum}` : "0 selected"}</span><div class="cpb-choice-grid">${(group.options || []).map(option => `<label class="cpb-choice-option"><input type="${group.selection_mode === "single" ? "radio" : "checkbox"}" data-config-choice-option name="cpb-config-group-${Number(group.id)}" value="${Number(option.id)}"><span>${escHtml(option.option_name || "Option")}${Number(option.addon_price || 0) ? ` <small>+${formatPesoHtml(Number(option.addon_price))}</small>` : ""}</span></label>`).join("")}</div><small class="cpb-inline-error cpb-choice-error" data-config-choice-error hidden></small></fieldset>`;
      }).join("");
      const variants = (config.variants || []).map(row => `<option value="${Number(row.id)}">${escHtml(row.variant_name || "Variant")}</option>`).join("");
      const coverage = (config.coverage_types || []).map(row => `<option value="${Number(row.id ?? row.coverage_type_id)}">${escHtml(row.coverage_name || "Coverage")}</option>`).join("");
      const deliverables = (config.deliverables || []).map(row => {
        const automaticIncluded = !config.requires_deliverable_selection && Boolean(Number(row.is_included) || row.is_included === true);
        return `<label class="cpb-choice-option"><input type="checkbox" data-config-deliverable-id="${Number(row.id)}" ${automaticIncluded ? "checked disabled" : ""}><span>${escHtml(row.deliverable_name || "Deliverable")}${automaticIncluded ? "<small>Included</small>" : ""}</span></label>`;
      }).join("");
      const durationRange = CustomerUiUtils.getDurationRange({ minimum: config.min_duration, maximum: config.max_duration });
      const canonicalDuration = CustomerUiUtils.getCanonicalDuration({ minimum: config.min_duration, maximum: config.max_duration });
      const durationLabel = getServiceDurationLabel({ category: config.category }) || "Service Duration";
      const reference = config.requires_reference_image ? `<label class="cpb-config-control"><span>${escHtml(config.reference_image_label || "Reference image")} ${requiredMarker(true)}</span><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-config-reference-file></label>` : "";
      const customization = config.customization_available === true ? `<label class="cpb-config-control cpb-customization-control"><span>Customization request <small>(optional)</small></span><textarea data-config-message maxlength="500" rows="2" placeholder="Theme, colors, style, or setup preference..."></textarea></label>` : "";
      const body = `${optionalControl}${quantityControl}${trustedUnitSummary}${config.catering_pax ? `<div class="cpb-catering-pax-info"><span>Catering Pax</span><strong>${Number(config.catering_pax)} guests</strong></div>` : ""}${styles ? `<label class="cpb-config-control"><span>Serving Style ${requiredMarker(config.requires_serving_style_selection)}</span><select data-config-serving-style><option value="">Choose serving style</option>${styles}</select></label>` : ""}${coverage ? `<label class="cpb-config-control"><span>Coverage ${requiredMarker(config.requires_coverage_type_selection)}</span><select data-config-coverage><option value="">Choose coverage</option>${coverage}</select></label>` : ""}${deliverables ? `<fieldset class="cpb-config-fieldset"><legend><span>Deliverables ${requiredMarker(config.requires_deliverable_selection)}</span></legend><div class="cpb-choice-grid">${deliverables}</div></fieldset>` : ""}${config.requires_duration_selection ? `<div class="cpb-catering-pax-info service-duration-field"><span>${escHtml(durationLabel.charAt(0).toUpperCase() + durationLabel.slice(1))}</span><strong>${escHtml(canonicalDuration)} hours</strong><input type="hidden" data-config-duration value="${escHtml(canonicalDuration)}"></div>` : ""}${variants ? `<label class="cpb-config-control"><span>Variant ${requiredMarker(config.requires_variant_selection)}</span><select data-config-variant><option value="">Choose variant</option>${variants}</select></label>` : ""}${reference}${dishGroups}${groups}${customization}`;
      return body ? `<div class="cpb-component-config">${body}</div>` : "";
    };
    const visibleComponents = result.data.components || [];
    const componentCard = component => {
      const editableQuantity = hasEditableQuantity(component);
      const compositionActions = component.composition_editable === true
        ? `<div class="cpb-composition-actions"><button type="button" class="cpb-subtle-action" data-csp-click="openCustomPackageComponentAlternatives" data-csp-arg-0="${escHtml(component.key)}" data-csp-arg-0-kind="string">${component.kind === "package" ? "Change Base Package" : "Change Option"}</button>${component.kind === "package" ? "" : `<button type="button" class="cpb-subtle-action danger" data-csp-click="removeCustomPackageComponent" data-csp-arg-0="${escHtml(component.key)}" data-csp-arg-0-kind="string">Remove</button>`}</div>`
        : `<span class="cpb-included-lock"><span class="material-symbols-rounded">lock</span>${component.included ? "Included in Package" : "Managed by Base Package"}</span>`;
      const priority = component.priority === "required" || component.priority === "must_have" ? `<span class="cpb-priority-badge">Priority</span>` : "";
      return `<article class="cpb-config-component${component.optional ? " is-optional-component" : " is-config-active"}" data-component-key="${escHtml(component.key)}" tabindex="-1"><header class="cpb-config-component-head"><div><strong>${escHtml(component.name)}</strong><small>${escHtml(componentSection(component).replace(/s$/, ""))}${component.included ? " &bull; Included" : ""}</small></div><div class="cpb-component-meta">${priority}${editableQuantity ? "" : `<span class="cpb-quantity-badge">Qty ${Number(component.quantity || 1)}</span>`}</div></header>${renderConfiguration(component)}${compositionActions}<small class="cpb-inline-error" data-config-error hidden></small></article>`;
    };
    const groupedComponents = ["Package", "Services", "Rentals", "Shop Items"].map(section => {
      const rows = visibleComponents.filter(component => componentSection(component) === section);
      const heading = section === "Package" ? "Base Package" : section;
      return rows.length ? `<section class="cpb-config-group"><h3>${heading}</h3><div class="cpb-config-component-list">${rows.map(componentCard).join("")}</div></section>` : "";
    }).join("");
    const complete = result.data.completion_status?.is_complete === true;
    workspace.innerHTML = `<section class="custom-builder-section cpb-configuration-panel"><div class="custom-builder-output-head"><div><span class="custom-builder-kicker">Package Configuration</span><h2>Configure Your Custom Package</h2><p>Customize the exact options for the overall recommendation you accepted. Change Option and Remove update one component at a time.</p></div><div class="custom-builder-total-box"><span>Package Total</span><strong id="cpb-ai-plan-total">${formatPesoText(Number(result.data.trusted_total || 0))}</strong></div></div><div class="custom-builder-summary-grid"><div><span>Your Total</span><strong id="cpb-configured-total">${formatPesoText(Number(result.data.configured_total ?? result.data.trusted_total ?? 0))}</strong></div><div><span>Change from Package Price</span><strong id="cpb-configured-difference">${formatPesoText(Number(result.data.difference_from_ai_plan || 0))}</strong></div></div>${renderCustomPackageConfigurationProgress(result.data)}

    <p
      id="cpb-configuration-status"
      class="cpb-budget-message"
    >
      ${
        complete
          ? "Configuration complete"
          : "Complete the remaining required selections."
      }
    </p>

    ${groupedComponents}<div class="custom-builder-reminder"><span class="material-symbols-rounded">verified_user</span><p>Your selections will be validated and repriced by the server before checkout.</p></div><div class="custom-builder-actions"><button type="button" class="btn btn-outline" data-csp-click="saveCustomPackageConfiguration">Save Configuration</button><button type="button" class="btn btn-primary" id="cpb-prepare-checkout-btn" data-csp-click="prepareCustomPackageCheckout" ${complete ? "" : "disabled"}>Continue to Checkout Review</button></div></section><div id="cpb-composition-modal-root"></div>`;
    window.updateCustomPackageConfigurationProgress?.(result.data);
    Object.entries(result.data.saved_components || {}).forEach(([key, saved]) => {
      const card = workspace.querySelector(`[data-component-key="${CSS.escape(key)}"]`); if (!card) return;
      const setValue = (selector, value) => { const input = card.querySelector(selector); if (input && value != null) input.value = value; };
      const selected = card.querySelector("[data-config-selected]"); if (selected) selected.checked = saved.selected === true;
      setValue("[data-config-quantity]", saved.quantity); setValue("[data-config-serving-style]", saved.servingStyleId); setValue("[data-config-coverage]", saved.coverageTypeId); setValue("[data-config-duration]", saved.durationHours); setValue("[data-config-variant]", saved.variantId); setValue("[data-config-message]", saved.customizationMessage || "");
      [["data-config-dish-id", saved.dishIds], ["data-config-deliverable-id", saved.deliverableIds]].forEach(([attribute, ids]) => (ids || []).forEach(id => { const input = card.querySelector(`[${attribute}="${Number(id)}"]`); if (input) input.checked = true; }));
      (saved.optionIds || []).forEach(id => { const input = card.querySelector(`.cpb-config-fieldset input[value="${Number(id)}"]`); if (input) input.checked = true; });
    });
    workspace.querySelectorAll("[data-component-key]").forEach(window.syncCustomPackageConfigurationRequiredState);
    workspace.querySelectorAll("[data-config-choice-group]").forEach(window.syncCustomPackageChoiceGroup);
    if (scroll) workspace.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.renderCustomPackageConfigurationWorkspace(result.data);
  } catch { showCustomAlert("Unable to connect to the package configuration service.", "Configuration Unavailable"); }
  finally { const current = document.getElementById("cpb-configure-plan-btn"); if (current) { current.disabled = window.customPackageBuilderPlanStale; current.textContent = current.dataset.defaultLabel || "Configure This Package"; } }
};

window.syncCustomPackageConfigurationRequiredState = function (card) {
  if (!card?.matches?.("[data-component-key]")) return;
  const optionalToggle = card.querySelector("[data-config-selected]");
  card.classList.toggle("is-config-active", !optionalToggle || optionalToggle.checked);
};

window.syncCustomPackageChoiceGroup = function (fieldset) {
  if (!fieldset?.matches?.("[data-config-choice-group]")) return null;
  const inputs = Array.from(fieldset.querySelectorAll("[data-config-choice-option]"));
  const selectedCount = inputs.filter(input => input.checked).length;
  const state = CustomerUiUtils.getChoiceGroupState({ selectedCount, minimum: fieldset.dataset.choiceMin, maximum: fieldset.dataset.choiceMax, label: fieldset.dataset.choiceLabel || "option" });
  const isCheckboxGroup = inputs.some(input => input.type === "checkbox");
  inputs.forEach(input => {
    if (input.dataset.choiceLimitDisabled === "1") { input.disabled = false; delete input.dataset.choiceLimitDisabled; }
    if (isCheckboxGroup && state.atMaximum && !input.checked && !input.disabled) { input.disabled = true; input.dataset.choiceLimitDisabled = "1"; }
  });
  const count = fieldset.querySelector("[data-choice-count]");
  if (count) count.textContent = state.maximum ? `Selected ${state.selectedCount} of ${state.maximum}` : `${state.selectedCount} selected`;
  const error = fieldset.querySelector("[data-config-choice-error]");
  if (error && !state.error) { error.hidden = true; error.textContent = ""; }
  fieldset.classList.toggle("is-at-choice-limit", state.atMaximum);
  return state;
};

window.validateCustomPackageChoiceGroups = function () {
  let firstInvalid = null;
  document.querySelectorAll("#cpb-configuration-workspace [data-config-choice-group]").forEach(fieldset => {
    const optionalToggle = fieldset.closest("[data-component-key]")?.querySelector("[data-config-selected]");
    const state = window.syncCustomPackageChoiceGroup(fieldset);
    const error = fieldset.querySelector("[data-config-choice-error]");
    if (optionalToggle && !optionalToggle.checked) { if (error) { error.hidden = true; error.textContent = ""; } return; }
    if (state?.error && error) {
      error.textContent = state.error; error.hidden = false; fieldset.classList.add("has-choice-error");
      firstInvalid ||= fieldset;
    } else fieldset.classList.remove("has-choice-error");
  });
  return !firstInvalid;
};

window.collectCustomPackageConfigurationIssues = function () {
  const current = window.customPackageBuilderConfiguration;
  const issues = [];
  const addIssue = (message, target, inlineError = null) => {
    if (!message || issues.some(issue => issue.message === message && issue.target === target)) return;
    if (inlineError) { inlineError.textContent = message; inlineError.hidden = false; }
    issues.push({ message, target });
  };

  for (const component of current?.components || []) {
    const card = document.querySelector(`#cpb-configuration-workspace [data-component-key="${CSS.escape(component.key)}"]`);
    if (!card || component.optional && !card.querySelector("[data-config-selected]")?.checked) continue;
    const config = component.configuration || {};
    const componentName = String(component.name || "This component");
    const cardError = card.querySelector("[data-config-error]");

    if (config.requires_serving_style_selection && !card.querySelector("[data-config-serving-style]")?.value) {
      const label = String(config.category || "").toLowerCase() === "catering" ? "Catering" : componentName;
      addIssue(`Choose a ${label} serving style.`, card.querySelector("[data-config-serving-style]") || card, cardError);
    }
    if (config.requires_coverage_type_selection && !card.querySelector("[data-config-coverage]")?.value) {
      addIssue(`Choose coverage for ${componentName}.`, card.querySelector("[data-config-coverage]") || card, cardError);
    }
    if (config.requires_variant_selection && !card.querySelector("[data-config-variant]")?.value) {
      addIssue(`Choose a variant for ${componentName}.`, card.querySelector("[data-config-variant]") || card, cardError);
    }
    if (config.requires_duration_selection) {
      const durationInput = card.querySelector("[data-config-duration]");
      const duration = Number(durationInput?.value);
      if (!Number.isFinite(duration) || duration < Number(config.min_duration || 1) || config.max_duration != null && duration > Number(config.max_duration)) {
        addIssue(`Choose a valid duration for ${componentName}.`, durationInput || card, cardError);
      }
    }
    if (config.requires_reference_image) {
      const hasNewReference = Boolean(card.querySelector("[data-config-reference-file]")?.files?.[0]);
      const saved = current.saved_components?.[component.key] || {};
      const hasSavedReference = String(saved.referencePath || saved.reference_path || "").startsWith("/uploads/");
      if (!hasNewReference && !hasSavedReference) addIssue(`Add a reference image for ${componentName}.`, card.querySelector("[data-config-reference-file]") || card, cardError);
    }
    if (config.requires_deliverable_selection) {
      const selected = card.querySelectorAll("[data-config-deliverable-id]:checked").length;
      const required = Number(config.deliverables_required || 0);
      if (selected !== required) addIssue(`Choose ${required} deliverable${required === 1 ? "" : "s"} for ${componentName}.`, card, cardError);
    }
  }

  document.querySelectorAll("#cpb-configuration-workspace [data-config-choice-group]").forEach(fieldset => {
    const optionalToggle = fieldset.closest("[data-component-key]")?.querySelector("[data-config-selected]");
    if (optionalToggle && !optionalToggle.checked) return;
    const state = window.syncCustomPackageChoiceGroup(fieldset);
    const error = fieldset.querySelector("[data-config-choice-error]");
    if (state?.error) {
      fieldset.classList.add("has-choice-error");
      addIssue(state.error, fieldset, error);
    } else fieldset.classList.remove("has-choice-error");
  });
  return issues;
};

window.showCustomPackageConfigurationIssues = function (issues) {
  if (!issues?.length) return;
  const first = issues[0].target;
  const items = issues.map(issue => `<li>${escHtml(issue.message)}</li>`).join("");
  showCustomAlert(`<p>Please complete the required options before saving.</p><ul class="cpb-save-error-summary">${items}</ul>`, "Complete Your Package", true, "", () => {
    first?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    if (first?.focus) first.focus({ preventScroll: true });
  });
};

document.addEventListener("change", event => {
  const group = event.target.closest?.("[data-config-choice-group]");
  if (group && event.target.matches("[data-config-choice-option]")) window.syncCustomPackageChoiceGroup(group);
  if (event.target.matches?.("[data-config-selected]")) window.syncCustomPackageConfigurationRequiredState(event.target.closest("[data-component-key]"));
});

window.collectCustomPackageConfiguration = function () {
  const components = {};
  document.querySelectorAll("#cpb-configuration-workspace [data-component-key]").forEach(card => {
    components[card.dataset.componentKey] = { selected: card.querySelector("[data-config-selected]")?.checked ?? undefined, quantity: card.querySelector("[data-config-quantity]")?.value || undefined, serving_style_id: card.querySelector("[data-config-serving-style]")?.value || null, coverage_type_id: card.querySelector("[data-config-coverage]")?.value || null, duration_hours: card.querySelector("[data-config-duration]")?.value || null, variant_id: card.querySelector("[data-config-variant]")?.value || null, dish_ids: Array.from(card.querySelectorAll("[data-config-dish-id]:checked"), input => Number(input.dataset.configDishId)), deliverable_ids: Array.from(card.querySelectorAll("[data-config-deliverable-id]:checked:not(:disabled)"), input => Number(input.dataset.configDeliverableId)), option_ids: Array.from(card.querySelectorAll(".cpb-config-fieldset input[value]:checked:not([data-config-deliverable-id])"), input => Number(input.value)), customization_message: card.querySelector("[data-config-message]")?.value || "" };
  });
  return components;
};

window.saveCustomPackageConfiguration = async function ({ silent = false } = {}) {
  const current = window.customPackageBuilderConfiguration; if (!current) return;
  document.querySelectorAll("[data-config-error]").forEach(error => { error.hidden = true; error.textContent = ""; });
  const issues = window.collectCustomPackageConfigurationIssues();
  if (issues.length) { if (!silent) window.showCustomPackageConfigurationIssues(issues); return false; }
  const payload = { configuration_id: current.configuration_id, configuration_version: current.configuration_version, components: window.collectCustomPackageConfiguration() };
  const form = new FormData(); form.append("payload", JSON.stringify(payload));
  const referenceKeys = [];
  document.querySelectorAll("#cpb-configuration-workspace [data-component-key]").forEach(card => { const file = card.querySelector("[data-config-reference-file]")?.files?.[0]; if (file) { referenceKeys.push(card.dataset.componentKey); form.append("configuration_references", file, file.name); } });
  form.append("reference_components", JSON.stringify(referenceKeys));
  let response;
  try { response = await fetch("/api/ai/package-builder/configuration", { method: "POST", body: form }); }
  catch { if (!silent) showCustomAlert("Unable to connect to the package configuration service.", "Configuration Error"); return false; }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) { if (!silent) showCustomAlert(result.message || "Unable to save configuration.", "Configuration Error"); return false; }
  current.configuration_version = result.data.configuration_version; current.completion_status = result.data.completion_status; current.saved_components = result.data.saved_components || window.collectCustomPackageConfiguration();
window
  .updateCustomPackageConfigurationProgress
  ?.(current);
  const configuredTotal = document.getElementById("cpb-configured-total"); if (configuredTotal) configuredTotal.innerHTML = formatPesoHtml(Number(result.data.configured_total || 0));
  const difference = document.getElementById("cpb-configured-difference"); if (difference) difference.innerHTML = formatPesoHtml(Number(result.data.difference_from_ai_plan || 0));
  const prepare = document.getElementById("cpb-prepare-checkout-btn"); if (prepare) prepare.disabled = !result.data.completion_status.is_complete;
  const firstMissing = result.data.completion_status.missing_components?.[0]; if (firstMissing) { const card = document.querySelector(`[data-component-key="${CSS.escape(firstMissing)}"]`); const error = card?.querySelector("[data-config-error]"); if (error) { error.textContent = "Complete the required selections for this component."; error.hidden = false; } card?.focus(); card?.scrollIntoView({ behavior: "smooth", block: "center" }); }
  return true;
};

window.closeCustomPackageCompositionModal = function () {
  const root = document.getElementById("cpb-composition-modal-root");
  if (root) root.innerHTML = "";
};

window.applyCustomPackageCompositionChange = async function ({ componentKey, action, candidateId = null }) {
  const current = window.customPackageBuilderConfiguration;
  if (!current) return;
  let response;
  try { response = await fetch("/api/ai/package-builder/configuration-composition", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ configuration_id: current.configuration_id, configuration_version: current.configuration_version, component_key: componentKey, action, ...(candidateId == null ? {} : { candidate_id: Number(candidateId) }) }) }); }
  catch { return showCustomAlert("Unable to connect to the package configuration service.", "Package Update"); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to update this Custom Package component.", "Package Update");
  window.closeCustomPackageCompositionModal();
  window.customPackageBuilderConfiguration = result.data;
  window.customPackageBuilderPlanId = result.data.plan_id;
  window.customPackageBuilderPlanVersion = result.data.plan_version;
  window.aiCheckoutDraft = null;
  window.renderCustomPackageConfigurationWorkspace?.(result.data, { scroll: false });
  if (typeof showToast === "function") showToast("success", result.message || "Custom Package updated.");
};

window.openCustomPackageComponentAlternatives = async function (componentKey) {
  const current = window.customPackageBuilderConfiguration;
  if (!current) return;
  let response;
  try { response = await fetch("/api/ai/package-builder/configuration-alternatives", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ configuration_id: current.configuration_id, configuration_version: current.configuration_version, component_key: componentKey }) }); }
  catch { return showCustomAlert("Unable to connect to the package configuration service.", "Alternatives Unavailable"); }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to load eligible alternatives.", "Alternatives Unavailable");
  const { component, alternatives = [] } = result.data;
  const root = document.getElementById("cpb-composition-modal-root"); if (!root) return;
  const options = alternatives.map(candidate => {
    const candidateTotal = Number(candidate.subtotal ?? Number(candidate.price || 0) * Number(component.quantity || 1));
    const difference = candidateTotal - Number(component.current_total || 0);
    return `<label class="cpb-alternative-option ${candidate.current ? "is-current" : ""}"><input type="radio" name="cpb-alternative" value="${Number(candidate.id)}" ${candidate.current ? "checked" : ""}><span><strong>${escHtml(candidate.name)}</strong><small>${escHtml(candidate.description || candidate.price_unit || "Eligible alternative")}</small></span><span class="cpb-alternative-price">${formatPesoHtml(candidateTotal)}<small>${difference === 0 ? "No change" : `${difference > 0 ? "+" : ""}${formatPesoText(difference)}`}</small></span></label>`;
  }).join("");
  root.innerHTML = `<div class="cpb-modal-backdrop" role="presentation" data-csp-click="closeCustomPackageCompositionModal" data-csp-self-only="true"><section class="cpb-composition-modal" role="dialog" aria-modal="true" aria-labelledby="cpb-alternative-title"><header><div><span class="custom-builder-kicker">Available Alternatives</span><h3 id="cpb-alternative-title">Change ${escHtml(component.name)}</h3></div><button type="button" class="cpb-modal-close" data-csp-click="closeCustomPackageCompositionModal" aria-label="Close"><span class="material-symbols-rounded">close</span></button></header><p>Only active, compatible options that still satisfy this requirement are shown.</p><div class="cpb-alternative-list">${options || '<p class="cpb-empty-alternatives">No other eligible option is currently available.</p>'}</div><footer><button type="button" class="btn btn-outline" data-csp-click="closeCustomPackageCompositionModal">Cancel</button><button type="button" class="btn btn-primary" ${alternatives.length ? "" : "disabled"} data-csp-click="submitCustomPackageAlternative" data-csp-arg-0="${escHtml(component.key)}" data-csp-arg-0-kind="string" data-csp-arg-1="${component.kind === "package" ? "change_base" : "swap"}" data-csp-arg-1-kind="string">Apply Change</button></footer></section></div>`;
  root.querySelector("input[name=cpb-alternative]")?.focus();
};

window.submitCustomPackageAlternative = function (componentKey, action) {
  const candidate = document.querySelector('#cpb-composition-modal-root input[name="cpb-alternative"]:checked');
  if (candidate) window.applyCustomPackageCompositionChange({ componentKey, action, candidateId: candidate.value });
};

window.removeCustomPackageComponent = async function (componentKey) {
  const current = window.customPackageBuilderConfiguration;
  if (!current) return;
  const component = (current.components || []).find(row => row.key === componentKey); if (!component) return;
  const root = document.getElementById("cpb-composition-modal-root"); if (!root) return;
  const essential = ["required", "must_have"].includes(String(component.priority || "").toLowerCase());
  const priorityWarning = essential ? `<div class="cpb-priority-warning"><span class="material-symbols-rounded">warning</span><p>${escHtml(component.name)} was marked Essential when you built this package. Removing it changes your original priorities.</p></div>` : "";
  root.innerHTML = `<div class="cpb-modal-backdrop" role="presentation"><section class="cpb-composition-modal cpb-confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="cpb-remove-title"><header><div><span class="custom-builder-kicker">Remove Component</span><h3 id="cpb-remove-title">Remove ${escHtml(component.name)}?</h3></div></header>${priorityWarning}<p>This removes the standalone component and its traced requirement from this Custom Package. Package-included items remain protected.</p><footer><button type="button" class="btn btn-outline" data-csp-click="closeCustomPackageCompositionModal">Cancel</button><button type="button" class="btn btn-danger" data-csp-click="applyCustomPackageCompositionChange" data-csp-arg-0="${escHtml(componentKey)}" data-csp-arg-0-kind="string" data-csp-arg-1="remove" data-csp-arg-1-kind="string">${essential ? "Remove Anyway" : "Remove"}</button></footer></section></div>`;
};

window.prepareCustomPackageCheckout = async function () {
  const current = window.customPackageBuilderConfiguration; if (!current?.completion_status?.is_complete) return;
  if (!validateCustomPackageSchedule().ok) return;
  const response = await fetch("/api/ai/package-builder/prepare-checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ configuration_id: current.configuration_id, configuration_version: current.configuration_version }) });
  const result = await response.json().catch(() => ({})); if (!response.ok || !result.success) return showCustomAlert(result.message || "Unable to prepare checkout.", "Checkout Review");
  window.aiCheckoutDraft = { id: result.data.checkout_draft_id, version: result.data.checkout_draft_version, review: result.data.review };
  const composition = getCheckoutComposition(getActiveCheckoutCart()); setCheckoutMode(composition.mode); resetCheckoutWizard(composition.mode); switchView("customer", "checkout"); updateCustomerHeaderUI();
  await (window.customerCheckoutRenderPromise || renderCustomerCheckout());
};

window.clearCustomPackageBuilder = function () {
  const availabilityState =
  window
    .customPackageBuilderAvailabilityState;

if (availabilityState) {
  clearTimeout(
    availabilityState.timer
  );

  availabilityState
    .controller
    ?.abort();

  availabilityState.controller =
    null;

  availabilityState.promise =
    null;

  availabilityState.requestKey =
    "";

  availabilityState.lastCheckedAt =
    0;

  availabilityState.cache?.clear();

  availabilityState.sequence =
    Number(
      availabilityState.sequence || 0
    ) + 1;
}
  [
    "cpb-event-type",
    "cpb-event-type-other",
    "cpb-event-date",
    "cpb-event-end-date",
    "cpb-event-start-time",
    "cpb-event-start-time-slot",
    "cpb-event-start-time-custom",
    "cpb-event-end-time",
    "cpb-event-end-time-slot",
    "cpb-event-end-time-custom",
    "cpb-guest-count",
    "cpb-catering-pax",
    "cpb-budget",
    "cpb-customer-request"
  ].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  if (typeof refreshCheckoutDateControl === "function") {
    refreshCheckoutDateControl("cpb-event-date");
    refreshCheckoutDateControl("cpb-event-end-date");
  }
  refreshCustomerTimeControl?.("cpb-event-start-time");
  refreshCustomerTimeControl?.("cpb-event-end-time");
  window.setCustomPackageBuilderStylePreference("");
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
  ["cpb-catering-pax-error", "cpb-planning-input-error", "cpb-budget-error", "cpb-schedule-error"].forEach(id => setCpbInlineError(document.getElementById(id), ""));
  document.querySelectorAll("[data-cpb-quantity-error]").forEach(error => setCpbInlineError(error, ""));
  document.getElementById("cpb-catering-pax-wrap")?.classList.add("is-hidden");
  const cateringPaxInput = document.getElementById("cpb-catering-pax");
  if (cateringPaxInput) { cateringPaxInput.disabled = true; cateringPaxInput.required = false; cateringPaxInput.setAttribute("aria-required", "false"); }

  const resultBox = document.getElementById("cpb-result");
  if (resultBox) resultBox.innerHTML = renderCustomerAiEmptyState("builder");

  window.customPackageBuilderCurrent = null;
  window.customPackageBuilderPlanId = null;
  window.customPackageBuilderPlanVersion = null;
  window.customPackageBuilderPlanStale = false;
  window.customPackageBuilderConfiguration = null;
  window.aiCheckoutDraft = null;

  window.customPackageBuilderState = {
    customerRequest: "",
    eventType: "",
    eventDate: "",
    eventEndDate: "",
    eventStartTime: "",
    eventEndTime: "",
    guestCount: null,
    cateringPax: null,
    budget: 0,
    stylePreference: "",
    requirements: []
  };
};
