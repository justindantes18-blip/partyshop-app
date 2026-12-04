

const BOOKING_CONFLICT_LABELS = Object.freeze({
  preparation_timing_conflict: "Preparation Timing Conflict",
  travel_setup_timing_conflict: "Travel / Setup Timing Conflict",
  operational_turnaround_conflict: "Time Between Bookings Conflict",
  compound_booking_conflict: "Compound Booking Conflict",
  needs_review: "Needs Review",
  ai_operational_risk: "AI Operational Risk"
});

const BOOKING_CONFLICT_DESCRIPTIONS = Object.freeze({
  preparation_timing_conflict:
    "The previous Booking clears after preparation for this Booking must already begin.",

  travel_setup_timing_conflict:
    "The previous Booking clears too late to complete the verified travel and on-site setup before this event.",

  operational_turnaround_conflict:
    "The available operating window is shorter than the configured time between bookings.",

  compound_booking_conflict:
    "More than one verified operational timing constraint overlaps this Booking.",

  needs_review:
    "Preparation and setup timing could not be verified."
});

function formatBookingConflictLabel(value) {
  const key =
    normalize(value);

  if (
    BOOKING_CONFLICT_LABELS[key]
  ) {
    return BOOKING_CONFLICT_LABELS[key];
  }

  const readable =
    key
      .replaceAll("_", " ")
      .replace(
        /\b\w/g,
        character =>
          character.toUpperCase()
      );

  return (
    readable ||
    "Booking Conflict"
  );
}

function bookingConflictStateMeta(
  conflict = {}
) {
  const reviewKind = normalize(conflict.review_kind);
  if (reviewKind === "operational_advisory") {
    return {
      key: "advisory",
      label: "Operational Advisory",
      icon: "info"
    };
  }
  if (reviewKind === "schedule_review") {
    return {
      key: "needs_review",
      label: String(conflict.schedule_status || "").toUpperCase() === "PREPARATION_REQUIRED"
        ? "Preparation Required"
        : "Needs Review",
      icon: "schedule"
    };
  }
  const state =
    normalize(
      conflict.state ||
      (
        conflict.needs_review
          ? "needs_review"
          : conflict.conflict_detected
            ? "conflict"
            : ""
      )
    );

  const isHardConflict = state === "conflict" && conflict.advisory !== true;

  if (isHardConflict) {
    return {
      key:
        "conflict",

      label:
        "Conflict Detected",

      icon:
        "warning"
    };
  }

  return {
    key:
      "needs_review",

    label:
      conflict.advisory === true || state === "operational_risk"
        ? "AI Conflict Review"
        : "Needs Review",

    icon:
      "schedule"
  };
}

function renderBookingConflictState(
  conflict = {}
) {
  const meta =
    bookingConflictStateMeta(
      conflict
    );

  return `
    <span class="booking-conflict-state-badge is-${meta.key}">
      <span
        class="material-symbols-rounded"
        aria-hidden="true"
      >${meta.icon}</span>
      ${esc(meta.label)}
    </span>
  `;
}

function findBookingConflictByBookingId(
  bookingId
) {
  const exactId =
    String(
      bookingId || ""
    );

  return (
    asArray(
      appState.data.bookingConflicts
    ).find(
      conflict =>
        String(
          conflict
            ?.affected_booking
            ?.id ||
          ""
        ) === exactId
    ) ||
    null
  );
}

function bookingConflictPanelSummary(
  conflict = {}
) {
  const tightTransition = asArray(
    conflict?.operational_review?.transitions || conflict?.transitions
  ).find(item => item?.tight_transition === true);
  if (normalize(conflict.advisory_type) === "tight_transition" || tightTransition) {
    const gap = tightTransition?.available_gap_minutes ?? conflict.transition_gap_minutes;
    return `Tight Transition${gap == null ? "" : ` - ${formatBookingConflictMinutes(gap)}`}`;
  }
  if (
    normalize(
      conflict.state
    ) === "needs_review" &&
    conflict.review_reason
  ) {
    return String(
      conflict.review_reason
    );
  }

  const primaryType =
    normalize(
      conflict.conflict_type ||
      conflict.primary_type
    );

  if (
    BOOKING_CONFLICT_DESCRIPTIONS[
      primaryType
    ]
  ) {
    return (
      BOOKING_CONFLICT_DESCRIPTIONS[
        primaryType
      ]
    );
  }

  const factors =
    asArray(
      conflict.contributing_factors
    ).map(
      normalize
    );

  const known =
    factors.find(
      type =>
        BOOKING_CONFLICT_DESCRIPTIONS[
          type
        ]
    );

  return (
    BOOKING_CONFLICT_DESCRIPTIONS[
      known
    ] ||
    BOOKING_CONFLICT_DESCRIPTIONS
      .needs_review
  );
}

function formatBookingConflictMinutes(
  value
) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return "-";
  }

  const minutes =
    Number(value);

  if (
    !Number.isFinite(
      minutes
    ) ||
    minutes < 0
  ) {
    return "-";
  }

  if (
    minutes < 60
  ) {
    return (
      `${formatCount(
        Math.round(
          minutes
        )
      )} min`
    );
  }

  const hours =
    Math.floor(
      minutes / 60
    );

  const remaining =
    Math.round(
      minutes % 60
    );

  return remaining
    ? `${formatCount(hours)} hr ${formatCount(remaining)} min`
    : `${formatCount(hours)} hr`;
}

function bookingConflictDateTimeParts(
  value
) {
  const raw =
    String(
      value || ""
    ).trim();

  if (!raw) {
    return null;
  }

  const match =
    raw.match(
      /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?/
    );

  if (!match) {
    return null;
  }

  return {
    date:
      match[1],

    time:
      match[2]
  };
}

function formatBookingConflictDateTime(
  value
) {
  const parts =
    bookingConflictDateTimeParts(
      value
    );

  if (!parts) {
    return "-";
  }

  return (
    `${formatDate(
      parts.date
    )} - ${
      formatTime(
        parts.time
      ) ||
      parts.time
    }`
  );
}

function bookingConflictFindingLabel(conflict = {}) {
  const reviewKind = normalize(conflict.review_kind);
  if (reviewKind === "operational_advisory") {
    const tightTransition = normalize(conflict.advisory_type) === "tight_transition" ||
      asArray(conflict?.operational_review?.transitions || conflict?.transitions)
        .some(item => item?.tight_transition === true);
    return tightTransition ? "Tight Transition" : "Travel Info Unavailable";
  }
  if (
    reviewKind === "schedule_review" &&
    String(conflict.schedule_status || "").toUpperCase() === "PREPARATION_REQUIRED"
  ) {
    return "Preparation Required";
  }
  return formatBookingConflictLabel(
    conflict.conflict_type ||
    conflict.primary_type ||
    conflict.state
  );
}

function bookingConflictRiskLabel(conflict = {}) {
  if (normalize(conflict.review_kind) === "operational_advisory") {
    return "INFORMATIONAL";
  }
  const risk = String(
    conflict.risk_level || conflict.ai_analysis?.risk_level || "LOW"
  ).trim().toUpperCase();
  return ["LOW", "MODERATE", "HIGH", "CRITICAL"].includes(risk)
    ? risk
    : "LOW";
}

const SERVICE_TEAM_SCHEDULING_STATUS = Object.freeze({
  CLEAR: {
    key: "clear",
    label: "Clear",
    icon: "check_circle"
  },
  PREPARATION_REQUIRED: {
    key: "preparation",
    label: "Preparation Required",
    icon: "inventory_2"
  },
  CONFLICT: {
    key: "conflict",
    label: "Conflict",
    icon: "warning"
  },
  UNABLE_TO_VERIFY: {
    key: "review",
    label: "Needs Review",
    icon: "help"
  },
  SYSTEM_UNAVAILABLE: {
    key: "unavailable",
    label: "System Unavailable",
    icon: "cloud_off"
  }
});

const bookingConflictAiReviewCache = new Map();
const bookingConflictReviewStateCache = new Map();
const bookingOperationalTravelInitializationRequests = new Map();

function visibleBookingConflicts(conflicts = appState.data.bookingConflicts) {
  return asArray(conflicts).filter(conflict => {
    const reviewKind = normalize(conflict?.review_kind);
    if (reviewKind === "no_issue") return false;
    if (reviewKind === "operational_advisory") return true;
    return normalize(conflict?.review?.review_state) !== "reviewed";
  });
}

function bookingConflictUiCounts(conflicts = []) {
  return asArray(conflicts).reduce((counts, conflict) => {
    const kind = normalize(conflict?.review_kind);
    if (kind === "booking_conflict") counts.conflicts += 1;
    else if (kind === "schedule_review") counts.scheduleReviews += 1;
    else if (kind === "operational_advisory") counts.travelAdvisories += 1;
    return counts;
  }, { conflicts: 0, scheduleReviews: 0, travelAdvisories: 0 });
}

function bookingConflictCountLabel(conflicts = []) {
  const counts = bookingConflictUiCounts(conflicts);
  return [
    counts.conflicts ? `${formatCount(counts.conflicts)} ${counts.conflicts === 1 ? "conflict" : "conflicts"}` : "",
    counts.scheduleReviews ? `${formatCount(counts.scheduleReviews)} schedule ${counts.scheduleReviews === 1 ? "review" : "reviews"}` : "",
    counts.travelAdvisories ? `${formatCount(counts.travelAdvisories)} operational ${counts.travelAdvisories === 1 ? "advisory" : "advisories"}` : ""
  ].filter(Boolean).join(" - ");
}

function serviceTeamSchedulingStatusMeta(value) {
  return SERVICE_TEAM_SCHEDULING_STATUS[
    String(value || "").trim().toUpperCase()
  ] || SERVICE_TEAM_SCHEDULING_STATUS.UNABLE_TO_VERIFY;
}

function renderServiceTeamSchedulingBadge(value) {
  const meta = serviceTeamSchedulingStatusMeta(value);
  return `
    <span class="service-team-schedule-badge is-${meta.key}">
      <span class="material-symbols-rounded" aria-hidden="true">${meta.icon}</span>
      ${esc(meta.label)}
    </span>
  `;
}

function serviceTeamSchedulingBookingLabel(booking = null) {
  if (!booking) return "None on assigned lane";
  return booking.booking_code ||
    (booking.booking_id ? `Booking ${booking.booking_id}` : "Booking");
}

function renderServiceTeamSchedulingTransition(label, transition = null) {
  if (!transition) {
    return `
      <article class="service-team-schedule-transition is-empty">
        <strong>${esc(label)}</strong>
        <p>No adjacent booking is assigned to this anonymous team lane.</p>
      </article>
    `;
  }

  const timeline = transition.timeline || {};

  return `
    <article class="service-team-schedule-transition">
      <div class="service-team-schedule-transition__head">
        <strong>${esc(label)}</strong>
        ${renderServiceTeamSchedulingBadge(transition.status)}
      </div>
      ${
        detailList([
          [
            "Previous Event End",
            formatBookingConflictDateTime(timeline.previous_event_end_at)
          ],
          [
            "Actual Gap",
            formatBookingConflictMinutes(timeline.actual_gap_minutes)
          ],
          [
            "Required Gap",
            formatBookingConflictMinutes(timeline.minimum_buffer_minutes)
          ],
          [
            "Earliest Allowed Start",
            formatBookingConflictDateTime(timeline.next_earliest_start_at)
          ],
          [
            "Event Start",
            formatBookingConflictDateTime(timeline.next_event_start_at)
          ],
          [
            "Result",
            serviceTeamSchedulingStatusMeta(transition.status).label
          ]
        ])
      }
      ${transition.reason ? `<p>${esc(transition.reason)}</p>` : ""}
    </article>
  `;
}

function renderServiceTeamSchedulingTeam(team = {}) {
  const lane = Number(team.assigned_lane || 0);
  const capacity = Number(team.available_team_count || 0);
  const previous = serviceTeamSchedulingBookingLabel(team.previous_booking);
  const next = serviceTeamSchedulingBookingLabel(team.next_booking);

  return `
    <article class="service-team-schedule-team is-${serviceTeamSchedulingStatusMeta(team.status).key}">
      <div class="service-team-schedule-team__head">
        <div>
          <strong>${esc(team.team_name || "Service Team")}</strong>
          <small>${esc(team.team_code || "Unconfigured team")}</small>
        </div>
        ${renderServiceTeamSchedulingBadge(team.status)}
      </div>

      ${
        detailList([
          ["Available Teams", capacity > 0 ? formatCount(capacity) : "Not configured"],
          ["Teams Needed", "1 team commitment"],
          ["Team Slot", lane > 0 ? `${formatCount(lane)} of ${formatCount(capacity)}` : "Not verified"],
          ["Previous Booking", previous],
          ["Next Booking", next],
          ["Time Between Service Bookings", formatBookingConflictMinutes(team.minimum_buffer_minutes)]
        ])
      }

      <div class="service-team-schedule-transitions">
        ${renderServiceTeamSchedulingTransition("Previous Booking to This Booking", team.previous_transition)}
        ${renderServiceTeamSchedulingTransition("This Booking to Next Booking", team.next_transition)}
      </div>
    </article>
  `;
}

function renderServiceTeamSchedulingChecklist(items = []) {
  const facts = asArray(items);
  if (!facts.length) {
    return `<p class="muted-text">No service or rental preparation details were found.</p>`;
  }

  const renderItems = groupItems => `
    <ul class="service-team-schedule-checklist">
      ${asArray(groupItems).map(item => `
        <li>
          <span class="material-symbols-rounded" aria-hidden="true">${item.type === "rental" ? "inventory" : "checklist"}</span>
          <div>
            <strong>${esc(item.service_name || item.item_name || "Preparation item")}</strong>
            <p>${esc(item.instruction || "Review the booking details.")}</p>
            ${item.type === "rental" ? `<small>Quantity: ${esc(formatCount(item.quantity || 0))} - Rental availability not evaluated</small>` : `<small>Preparation: ${esc(formatBookingConflictMinutes(item.preparation_minutes))} - Setup: ${esc(formatBookingConflictMinutes(item.setup_minutes))}</small>`}
          </div>
        </li>
      `).join("")}
    </ul>
  `;

  if (facts.some(item => item?.type === "preparation_group")) {
    return facts.map(group => `
      <section class="service-team-schedule-checklist-group">
        <h6>${esc(group.title || "Preparation")}</h6>
        <p class="muted-text">${esc(group.team_name || "Service Team")}${group.latest_departure_at ? ` - Leave by ${esc(formatBookingConflictDateTime(group.latest_departure_at))}` : ""}</p>
        ${asArray(group.items).length
          ? renderItems(group.items)
          : `<p class="muted-text">No additional preparation items were recorded for this transition.</p>`}
      </section>
    `).join("");
  }

  return renderItems(facts);
}

function renderServiceTeamSchedule(schedule = null) {
  if (!schedule) return "";

  const teams = asArray(schedule.teams);
  const recommendations = asArray(schedule.recommendations);
  const bookingId = Number(schedule.booking?.booking_id || 0);
  const providerReview = schedule.provider_payment_review || null;

  return `
    <section
      class="booking-modal-section wide service-team-schedule"
      data-service-team-schedule
      tabindex="-1"
    >
      <div class="service-team-schedule__head">
        <div>
          <span class="booking-conflict-eyebrow">Schedule Details</span>
          <h4 class="booking-modal-title">Service Team Schedule</h4>
          <p>Authoritative team capacity, event interval, and Time Between Service Bookings checked during checkout.</p>
        </div>
        <div>
          ${renderServiceTeamSchedulingBadge(schedule.overall_status)}
          ${bookingId > 0 ? `
            <button
              type="button"
              class="btn-secondary small"
              data-analyze-booking-conflict-ai="${esc(bookingId)}"
            >
              Analyze with AI
            </button>
          ` : ""}
        </div>
      </div>

      ${schedule.reason ? `<p class="booking-conflict-review-note">${esc(schedule.reason.replaceAll("_", " "))}</p>` : ""}

      ${providerReview ? `
        <div class="booking-conflict-review-note" role="status">
          <strong>${providerReview.status === "provider_manual_review" ? "PayMongo checkout requires Owner/Admin review." : "PayMongo checkout reconciliation is needed."}</strong>
          <p>Booking #${esc(bookingId)} - checkout attempt #${esc(providerReview.checkout_attempt_id)} - first attempted ${esc(formatBookingConflictDateTime(providerReview.first_attempted_at))}</p>
          <p>Review the checkout attempt and PayMongo record before taking action.</p>
          <p>Affected teams: ${asArray(providerReview.affected_service_teams).map(team => esc(team.team_name || team.team_code)).join(", ") || "No team snapshot available"}. Capacity remains protected; there is no force-release action.</p>
        </div>
      ` : ""}

      <div class="service-team-schedule-grid">
        ${teams.map(renderServiceTeamSchedulingTeam).join("") || `<p class="muted-text">No verifiable service-team commitment was found for this booking.</p>`}
      </div>

      ${asArray(schedule.preparation_checklist).length ? `<div class="service-team-schedule__section">
        <h5>Operational Preparation Notes</h5>
        ${renderServiceTeamSchedulingChecklist(schedule.preparation_checklist)}
      </div>` : ""}

      <div class="service-team-schedule__section">
        <h5>Recommendations</h5>
        <ul class="service-team-schedule-recommendations">
          ${recommendations.map(item => `<li>${esc(item)}</li>`).join("")}
        </ul>
      </div>

      <div class="service-team-schedule__section">
        ${renderBookingConflictAiAnalysis({ ai_analysis: schedule.ai_analysis })}
      </div>

      <p class="service-team-schedule__notice">
        Rental availability remains an independent checkout gate and is not evaluated in this Service Team panel.
      </p>
    </section>
  `;
}

function renderBookingConflictPanelContent(
  state =
    appState.bookingConflictState,

  conflicts =
    appState.data.bookingConflicts
) {
  if (
    state === "loading" ||
    state === "idle"
  ) {
    return `
      <p class="booking-conflict-state">
        Loading operational schedule review...
      </p>
    `;
  }

  if (
    state === "error"
  ) {
    return `
      <p
        class="booking-conflict-state is-error"
        role="status"
      >
        Unable to load operational schedule review.
      </p>
    `;
  }

  const activeConflicts =
    asArray(
      conflicts
    );

  if (
    !activeConflicts.length
  ) {
    return `
      <p class="booking-conflict-state is-clear">
        No scheduling conflicts or review items currently require attention.
      </p>
    `;
  }

  return `
    <div class="booking-conflict-table-wrap">
      <table class="booking-conflict-table">
        <caption class="sr-only">
          Current operational schedule items requiring attention
        </caption>

        <thead>
          <tr>
            <th scope="col">State</th>
            <th scope="col">Booking</th>
            <th scope="col">Operational Finding</th>
            <th scope="col">Affected Resource</th>
            <th scope="col">Risk</th>
            <th scope="col">Action</th>
          </tr>
        </thead>

        <tbody>
          ${
            activeConflicts
              .map(
                conflict => {
                  const affectedBooking =
                    conflict
                      ?.affected_booking ||
                    {};

                  const bookingLabel =
                    affectedBooking
                      .booking_code ||
                    `Booking ${
                      affectedBooking.id ||
                      ""
                    }`;

                  const stateMeta =
                    bookingConflictStateMeta(
                      conflict
                    );

                  const timing =
                    stateMeta.key ===
                      "conflict" &&
                    Number.isFinite(
                      Number(
                        conflict
                          .shortfall_minutes
                      )
                    )

                      ? `${
                          formatBookingConflictMinutes(
                            conflict
                              .shortfall_minutes
                          )
                        } short`

                      : bookingConflictPanelSummary(
                          conflict
                        );

                  const affectedResources = asArray(conflict.affected_resources)
                    .map(value => String(value || "").replaceAll("_", " "))
                    .filter(Boolean);

                  return `
                    <tr
                      class="booking-conflict-row is-${stateMeta.key}"
                    >
                      <td
                        class="booking-conflict-row__state"
                        data-label="State"
                      >
                        ${
                          renderBookingConflictState(
                            conflict
                          )
                        }
                      </td>

                      <td
                        class="booking-conflict-row__booking"
                        data-label="Booking"
                      >
                        <strong>
                          ${esc(bookingLabel)}
                        </strong>
                      </td>
                      <td
                        class="booking-conflict-row__type"
                        data-label="Finding"
                      >
                        ${
                          esc(
                            bookingConflictFindingLabel(conflict)
                          )
                        }
                      </td>

                      <td
                        class="booking-conflict-row__details"
                        data-label="Affected Resource"
                      >
                        <p>
                          ${esc(affectedResources.join(", ") || "Service Team")}
                        </p>
                      </td>

                      <td
                        class="booking-conflict-row__risk"
                        data-label="Risk"
                      >
                        <span class="booking-conflict-severity is-${esc(bookingConflictRiskLabel(conflict).toLowerCase())}">
                          ${esc(bookingConflictRiskLabel(conflict))}
                        </span>
                        <small
                          class="booking-conflict-row__timing"
                          data-mobile-label="Detail"
                        >${esc(timing)}</small>
                      </td>

                      <td
                        class="booking-conflict-row__action"
                        data-label="Action"
                      >
                        <button
                          type="button"
                          class="row-action booking-conflict-review"
                          data-review-booking-conflict="${
                            esc(
                              affectedBooking.id ||
                              ""
                            )
                          }"
                          aria-label="${stateMeta.key === "advisory" ? "View" : "Review"} ${esc(bookingLabel)}"
                        >
                          ${stateMeta.key === "advisory" ? "View" : "Review"}
                        </button>
                      </td>
                    </tr>
                  `;
                }
              )
              .join("")
          }
        </tbody>
      </table>
    </div>
  `;
}

function renderBookingConflictPanel() {
  const panel =
    $("#bookingConflictPanel");

  const list =
    $("#bookingConflictList");

  const count =
    $("#bookingConflictCount");

  if (
    !panel ||
    !list ||
    !count
  ) {
    return;
  }

  const conflicts =
    visibleBookingConflicts(
      appState.data.bookingConflicts
    );

  panel.dataset.state =
    appState.bookingConflictState;

  list.setAttribute(
    "aria-busy",
    String(
      [
        "idle",
        "loading"
      ].includes(
        appState.bookingConflictState
      )
    )
  );

  list.innerHTML =
    renderBookingConflictPanelContent(
      appState.bookingConflictState,
      conflicts
    );

  count.textContent =
    appState.bookingConflictState ===
      "ready" &&
    conflicts.length

      ? bookingConflictCountLabel(conflicts)

      : "";
}

let bookingConflictRequestSequence = 0;
let bookingConflictInvalidationVersion = 0;

function invalidateBookingConflictEvidence() {
  bookingConflictInvalidationVersion += 1;
  bookingConflictAiReviewCache.clear();
  bookingConflictReviewStateCache.clear();
  globalThis.BackofficeRealtimeInvalidation?.mark("bookingConflicts");
}

async function loadBookingConflicts() {
  const requestSequence = ++bookingConflictRequestSequence;
  const invalidationVersion = bookingConflictInvalidationVersion;
  globalThis.BackofficeRealtimeInvalidation?.mark("bookingConflicts");
  appState.bookingConflictState =
    "loading";

  renderBookingConflictPanel();

  try {
    const response =
      await fetchJson(
        API.bookingConflicts
      );

    if (
      requestSequence !== bookingConflictRequestSequence ||
      invalidationVersion !== bookingConflictInvalidationVersion
    ) {
      return appState.data.bookingConflicts;
    }

    appState.data.bookingConflicts =
      asArray(
        response?.conflicts
      );

    for (const conflict of appState.data.bookingConflicts) {
      const bookingId = String(conflict?.affected_booking?.id || "");
      if (bookingId && conflict?.review) {
        bookingConflictReviewStateCache.set(bookingId, conflict.review);
      }
    }

    appState.bookingConflictState =
      "ready";
    globalThis.BackofficeRealtimeInvalidation?.clear("bookingConflicts");
  } catch (
    error
  ) {
    if (
      requestSequence === bookingConflictRequestSequence &&
      invalidationVersion === bookingConflictInvalidationVersion
    ) {
      appState.bookingConflictState = "error";
    }

    if (DEBUG) {
      console.warn(
        "Booking conflicts unavailable:",
        error.message
      );
    }
  }

  renderBookingConflictPanel();

  if (
    typeof renderBookings ===
    "function"
  ) {
    renderBookings();
  }

  return (
    appState.data.bookingConflicts
  );
}

function bookingConflictRowMeta(
  booking
) {
  const id =
    firstValue(
      booking,
      [
        "id",
        "booking_id"
      ],
      ""
    );

  const conflict =
    findBookingConflictByBookingId(
      id
    );

  if (!conflict) {
    return {
      className:
        "",

      badge:
        ""
    };
  }

  const meta =
    bookingConflictStateMeta(
      conflict
    );

  return {
    className:
      ` has-booking-conflict is-${meta.key}`,

    badge:
      `
        <span
          class="booking-conflict-inline-badge is-${meta.key}"
        >
          <span
            class="booking-conflict-inline-dot"
            aria-hidden="true"
          ></span>

          ${
            esc(
              meta.key ===
                "conflict"
                ? "Conflict"
                : "AI Conflict Review"
            )
          }
        </span>
      `
  };
}

function renderBookingConflictBanner(
  conflict = null
) {
  if (!conflict) {
    return "";
  }

  const meta =
    bookingConflictStateMeta(
      conflict
    );

  const type =
    formatBookingConflictLabel(
      conflict.conflict_type ||
      conflict.primary_type ||
      conflict.state
    );

  const detail =
    meta.key ===
      "conflict" &&
    Number.isFinite(
      Number(
        conflict.shortfall_minutes
      )
    )

      ? `${type} - ${
          formatBookingConflictMinutes(
            conflict.shortfall_minutes
          )
        } short`

      : conflict.review_reason ||
        type;

  return `
    <aside
      class="booking-conflict-banner wide is-${meta.key}"
      data-booking-conflict-banner
    >
      <div>
        <span
          class="material-symbols-rounded"
          aria-hidden="true"
        >${meta.icon}</span>

        <div>
          <strong>
            ${esc(meta.label)}
          </strong>

          <small>
            ${esc(detail)}
          </small>
        </div>
      </div>

      <div>
        ${
          renderBookingConflictState(
            conflict
          )
        }

        <button
          type="button"
          class="btn-secondary small"
          data-view-booking-conflict
        >
          ${
            meta.key === "conflict"
              ? "View Conflict"
              : "Review Details"
          }
        </button>
      </div>
    </aside>
  `;
}

function renderBookingConflictTimeline(
  conflict = {}
) {
  const timeline =
    conflict.timeline ||
    {};

  const inbound =
    conflict.routes
      ?.previous_venue_to_partyshop ||
    {};

  const outbound =
    conflict.routes
      ?.partyshop_to_target_venue ||
    {};

  const affected =
    conflict.affected_booking ||
    {};

  const previous =
    conflict.previous_booking ||
    {};

  const points = [
    {
      title:
        "Previous Event Ends",

      value:
        timeline
          .previous_event_end_at,

      detail:
        previous.booking_code
          ? `${previous.booking_code} event end`
          : "Previous operational Booking event end"
    },

    {
      title:
        "PartyShop Operationally Clear",

      value:
        timeline
          .previous_operational_clear_at,

      detail:
        inbound.status ===
          "verified"

      ? `Includes ${
          formatBookingConflictMinutes(
            inbound.travel_minutes
          )
        } operational travel allowance back to PartyShop`

          : "Return travel requires review"
    },

    {
      title:
        "Preparation Must Begin",

      value:
        timeline
          .required_operational_start_at,

      detail:
        conflict
          .driving_service
          ?.service_name

          ? `${
              conflict
                .driving_service
                .service_name
            } is the earliest Service requirement`

          : "Earliest verified Service requirement"
    },

    {
      title:
        "Depart PartyShop",

      value:
        timeline
          .required_departure_at,

      detail:
        outbound.status ===
          "verified"

      ? `Allows ${
          formatBookingConflictMinutes(
            outbound.travel_minutes
          )
        } operational travel allowance and on-site setup`

          : "Outbound travel requires review"
    },

    {
      title:
        "Target Event Starts",

      value:
        timeline
          .target_event_start_at,

      detail:
        affected.booking_code
          ? `${affected.booking_code} event start`
          : "Affected Booking event start"
    }
  ].filter(
    point =>
      point.value
  );

  if (
    !points.length
  ) {
    return `
      <p class="muted-text">
        The complete operational timeline is not yet available.
      </p>
    `;
  }

  return `
    <ol class="booking-conflict-timeline">
      ${
        points
          .map(
            point => `
              <li>
                <span
                  class="booking-conflict-timeline__marker"
                  aria-hidden="true"
                ></span>

                <div>
                  <strong>
                    ${esc(point.title)}
                  </strong>

                  <time>
                    ${
                      esc(
                        formatBookingConflictDateTime(
                          point.value
                        )
                      )
                    }
                  </time>

                  <small>
                    ${esc(point.detail)}
                  </small>
                </div>
              </li>
            `
          )
          .join("")
      }
    </ol>
  `;
}

function renderBookingConflictServiceRequirements(
  conflict = {}
) {
  const services =
    asArray(
      conflict.service_requirements
    );

  if (
    !services.length
  ) {
    return `
      <p class="muted-text">
        No current Service timing estimates were available.
      </p>
    `;
  }

  return `
    <div class="booking-conflict-services">
      ${
        services
          .map(
            service => {
              const confidence =
                normalize(
                  service.confidence
                ) ||
                "unavailable";

              const confidenceLabel =
                confidence ===
                  "unavailable"

                  ? "Unavailable"

                  : `${
                      confidence
                        .charAt(0)
                        .toUpperCase()
                    }${
                      confidence
                        .slice(1)
                    }`;

              return `
                <article
                  class="booking-conflict-service ${
                    confidence ===
                      "low"
                      ? "is-review"
                      : ""
                  }"
                >
                  <div
                    class="booking-conflict-service__head"
                  >
                    <div>
                      <strong>
                        ${
                          esc(
                            service.service_name ||
                            "Service"
                          )
                        }
                      </strong>

                      <small>
                        ${
                          esc(
                            service.category ||
                            "Service"
                          )
                        }
                      </small>
                    </div>

                    <span
                      class="booking-conflict-confidence is-${esc(confidence)}"
                    >
                      ${esc(confidenceLabel)}
                    </span>
                  </div>

                  ${
                    detailList([
                      [
                        "AI Preparation Estimate",
                        formatBookingConflictMinutes(
                          service
                            .preparation_minutes
                        )
                      ],

                      [
                        "AI On-Site Setup Estimate",
                        formatBookingConflictMinutes(
                          service
                            .setup_minutes
                        )
                      ],

                      [
                        "Required Operational Start",
                        formatBookingConflictDateTime(
                          service
                            .required_operational_start_at
                        )
                      ],

                      [
                        "Required Departure",
                        formatBookingConflictDateTime(
                          service
                            .required_departure_at
                        )
                      ]
                    ])
                  }

                  ${
                    service.timing_reason
                      ? `
                        <p>
                          ${
                            esc(
                              service
                                .timing_reason
                            )
                          }
                        </p>
                      `
                      : ""
                  }

                  ${
                    service.review_reason
                      ? `
                        <p
                          class="booking-conflict-review-note"
                        >
                          ${
                            esc(
                              service
                                .review_reason
                            )
                          }
                        </p>
                      `
                      : ""
                  }
                </article>
              `;
            }
          )
          .join("")
      }
    </div>
  `;
}

function bookingConflictRouteReviewMessage(
  route = {},
  label = "",
  conflict = {}
) {
  const reason =
    normalize(
      route?.reason
    );

  if (
    reason ===
    "verified_venue_coordinates_unavailable"
  ) {
    const isPrevious =
      label ===
      "Previous Venue to Party Shop";

    if (isPrevious) {
      const previousCode =
        conflict
          ?.previous_booking
          ?.booking_code ||
        "";

      return previousCode
        ? `Previous booking ${previousCode} has no verified Barangay, City/Municipality, and Province location. Travel back to PartyShop cannot be calculated.`
        : "The previous booking has no verified Barangay, City/Municipality, and Province location. Travel back to PartyShop cannot be calculated.";
    }

    return "This booking has no verified Barangay, City/Municipality, and Province location. Travel from PartyShop cannot be calculated.";
  }

  if (
    reason ===
    "routing_service_unavailable"
  ) {
    return "Road routing is temporarily unavailable.";
  }

  if (
    reason ===
    "booking_routing_schema_unavailable"
  ) {
    return "Location routing information is currently unavailable.";
  }

  return (
    "Verified travel information is not available yet."
  );
}

function renderBookingConflictTravel(
  conflict = {}
) {
  const cards = [
    [
      "Previous Venue to Party Shop",
      conflict.routes
        ?.previous_venue_to_partyshop
    ],

    [
      "Party Shop to Target Venue",
      conflict.routes
        ?.partyshop_to_target_venue
    ]
  ];

  return `
    <div class="booking-conflict-travel">
      ${
        cards
          .map(
            (
              [
                label,
                route
              ]
            ) => {
              const verified =
                normalize(
                  route?.status
                ) ===
                "verified";

              return `
                <article
                  class="booking-conflict-travel__card ${
                    verified
                      ? "is-verified"
                      : "is-review"
                  }"
                >
                  <div>
                    <strong>
                      ${esc(label)}
                    </strong>

                    <span>
                      ${
                        esc(
                          verified
                            ? "Verified Route"
                            : "Needs Review"
                        )
                      }
                    </span>
                  </div>

                  ${
                    verified

                      ? detailList([
                          [
                            "Road Distance",

                            Number.isFinite(
                              Number(
                                route
                                  .distance_km
                              )
                            )

                              ? `${
                                  Number(
                                    route
                                      .distance_km
                                  )
                                } km`

                              : "-"
                          ],

                            [
                              "Operational Travel Time",

                              formatBookingConflictMinutes(
                                route
                                  .travel_minutes
                              )
                            ],


                          [
                            "Routing Profile",

                            route.profile ||
                            "driving-car"
                          ]
                        ])

                      : `
                        <p>
                          ${
                        esc(
                          bookingConflictRouteReviewMessage(
                            route,
                            label,
                            conflict
                          )
                        )
                          }
                        </p>
                      `
                  }
                </article>
              `;
            }
          )
          .join("")
      }
    </div>
  `;
}

function renderBookingConflictTimingResult(
  conflict = {}
) {
  const meta =
    bookingConflictStateMeta(
      conflict
    );

  const timeline =
    conflict.timeline ||
    {};

  const rows = [
    [
      "Previous PartyShop Clear Time",

      formatBookingConflictDateTime(
        timeline
          .previous_operational_clear_at
      )
    ],

    [
      "Required Operational Start",

      formatBookingConflictDateTime(
        timeline
          .required_operational_start_at
      )
    ],

    [
      "Required Departure",

      formatBookingConflictDateTime(
        timeline
          .required_departure_at
      )
    ],

    [
      "Target Event Start",

      formatBookingConflictDateTime(
        timeline
          .target_event_start_at
      )
    ]
  ];

  if (
    meta.key ===
    "conflict"
  ) {
    rows.push([
      "Scheduling Shortfall",

      formatBookingConflictMinutes(
        conflict
          .shortfall_minutes
      )
    ]);
  } else if (
    conflict
      .available_margin_minutes !==
      null &&
    conflict
      .available_margin_minutes !==
      undefined &&
    Number.isFinite(
      Number(
        conflict
          .available_margin_minutes
      )
    )
  ) {
    rows.push([
      "Available Margin",

      formatBookingConflictMinutes(
        conflict
          .available_margin_minutes
      )
    ]);
  }

  return `
    <div
      class="booking-conflict-result is-${meta.key}"
    >
      <div
        class="booking-conflict-result__head"
      >
        ${
          renderBookingConflictState(
            conflict
          )
        }

        <strong>
          ${
            esc(
              formatBookingConflictLabel(
                conflict
                  .conflict_type ||
                conflict
                  .primary_type ||
                conflict.state
              )
            )
          }
        </strong>
      </div>

      ${
        detailList(
          rows
        )
      }

      ${
        conflict.review_reason
          ? `
            <p
              class="booking-conflict-review-note"
            >
              ${
                esc(
                  conflict
                    .review_reason
                )
              }
            </p>
          `
          : ""
      }
    </div>
  `;
}

function renderBookingConflictAiAnalysis(
  conflict = {}
) {
  const analysis =
    conflict.ai_analysis ||
    {};

  const status =
    normalize(
      analysis.status
    ) ||
    "not_requested";

  if (
    status !==
    "completed"
  ) {
    const fallback =
      status ===
        "not_requested"

        ? "AI assessment has not been requested. The schedule details remain available."

        : status ===
          "disabled"

          ? "AI assessment is disabled. The schedule details remain available."

          : "AI assessment is currently unavailable. The schedule details remain available.";

    return `
      <div class="booking-conflict-ai">
        <h5>
          AI Assessment
        </h5>

        <p
          class="booking-conflict-ai__fallback"
        >
          ${esc(fallback)}
        </p>
      </div>
    `;
  }

  const actions =
    asArray(
      analysis.recommended_actions
    )
      .slice()
      .sort(
        (
          left,
          right
        ) =>
          Number(
            left?.priority ||
            0
          ) -
          Number(
            right?.priority ||
            0
          )
      );

  const uncertainty =
    asArray(
      analysis.uncertainty_notes
    );

  return `
    <div class="booking-conflict-ai">
      <h5>
        AI Assessment
      </h5>

      <h6>
        Summary
      </h6>

      <p>
        ${esc(analysis.summary || "")}
      </p>

      <h6>
        Operational Impact
      </h6>

      <p>
        ${
          esc(
            analysis.operational_impact ||
            ""
          )
        }
      </p>

      <h6>
        Recommended Review
      </h6>

      ${
        actions.length

          ? `
            <ol>
              ${
                actions
                  .map(
                    action => `
                      <li>
                        <strong>
                          ${
                            esc(
                              action?.action ||
                              ""
                            )
                          }
                        </strong>

                        ${
                          action?.reason
                            ? `
                              <span>
                                ${
                                  esc(
                                    action.reason
                                  )
                                }
                              </span>
                            `
                            : ""
                        }
                      </li>
                    `
                  )
                  .join("")
              }
            </ol>
          `

          : `
            <p class="muted-text">
              No additional review actions were provided.
            </p>
          `
      }

      ${
        uncertainty.length

          ? `
            <div
              class="booking-conflict-uncertainty"
            >
              <h6>
                Uncertainty
              </h6>

              <ul>
                ${
                  uncertainty
                    .map(
                      note => `
                        <li>
                          ${esc(note)}
                        </li>
                      `
                    )
                    .join("")
                }
              </ul>
            </div>
          `

          : ""
      }
    </div>
  `;
}

function renderOperationalReviewActions(review = {}, analysis = {}) {
  const actions = asArray(
    analysis.status === "completed" && analysis.recommended_actions?.length
      ? analysis.recommended_actions
      : review.recommended_actions
  ).slice().sort((left, right) => Number(left.priority || 0) - Number(right.priority || 0));

  if (!actions.length) {
    return `<p class="muted-text">Operational AI recommendations are temporarily unavailable.</p>`;
  }

  const [best, ...alternatives] = actions;
  const actionTitle = item => item?.title || item?.action || "Review the transition";
  return `
    <div class="booking-conflict-best-action">
      <span>Best Immediate Action</span>
      <strong>${esc(actionTitle(best))}</strong>
      <p>${esc(best?.reason || "Review this action with the assigned team.")}</p>
    </div>
    <h6>Alternative Actions</h6>
    <ol class="booking-conflict-action-list">
      ${alternatives.map(item => `<li><strong>${esc(actionTitle(item))}</strong><span>${esc(item?.reason || "")}</span></li>`).join("")}
    </ol>
  `;
}

function renderOperationalReviewPlan(review = {}, analysis = {}) {
  const source = asArray(
    analysis.status === "completed" && analysis.time_efficiency_plan?.length
      ? analysis.time_efficiency_plan
      : review.time_efficiency_plan
  );
  const labels = {
    before_previous_booking_ends: "Before Previous Booking Ends",
    transition: "Transition",
    arrival_setup: "Arrival / Setup"
  };
  return `<div class="booking-conflict-plan">${source.map(stage => `
    <article>
      <strong>${esc(stage.label || labels[stage.stage] || stage.stage || "Plan")}</strong>
      <ul>${asArray(stage.actions).map(action => `<li>${esc(action)}</li>`).join("")}</ul>
    </article>
  `).join("") || `<p class="muted-text">No time-efficiency plan is available.</p>`}</div>`;
}

function renderOperationalChecklist(review = {}, analysis = {}) {
  const groups = asArray(
    analysis.status === "completed" && analysis.checklist?.length
      ? analysis.checklist
      : review.checklist
  );
  return `<div class="booking-conflict-checklist">${groups.map(group => `
    <article>
      <strong>${esc(group.category || "Checklist")}</strong>
      <ul>${asArray(group.items).map(item => `<li>${esc(item)}</li>`).join("")}</ul>
    </article>
  `).join("") || `<p class="muted-text">No operational checklist is available.</p>`}</div>`;
}

function renderRelatedBookingReferences(review = {}) {
  const references = asArray(review.related_booking_references);
  if (!references.length) {
    return `<p class="muted-text">No previous, next, or overlapping Booking shares an assigned Service Team lane.</p>`;
  }
  return `<div class="booking-conflict-related-list">${references.map(reference => {
    const location = reference.administrative_location || {};
    const services = asArray(reference.relevant_services).map(item => item.service_name).filter(Boolean);
    const items = asArray(reference.relevant_items).map(item => item.item_name).filter(Boolean);
    return `<article class="booking-conflict-related-card">
      <div><span>Related Booking Reference</span><strong>${esc(reference.booking_code || `Booking ${reference.booking_id || ""}`)}</strong></div>
      ${detailList([
        ["Relation", reference.relation_label || reference.relation || "Shared team"],
        ["Shared Resource", reference.team_name || reference.team_code || "Service Team"],
        ["Schedule", `${formatBookingConflictDateTime(reference.event_start_at)} to ${formatBookingConflictDateTime(reference.event_end_at)}`],
        ["Relevant Service", services.join(", ") || "Service details unavailable"],
        ["Relevant Items", items.join(", ") || "None recorded"],
        ["Location", [location.barangay, location.city, location.province].filter(Boolean).join(", ") || "Administrative location unavailable"],
        ["Transition Gap", formatBookingConflictMinutes(reference.transition_gap_minutes)]
      ])}
    </article>`;
  }).join("")}</div>`;
}

function renderOperationalEvidence(review = {}) {
  const transitions = asArray(review.transitions);
  if (!transitions.length) return `<p class="muted-text">No shared-team transition evidence was found.</p>`;
  return `<div class="booking-conflict-evidence-list">${transitions.map(item => `
    <article>
      <div class="booking-conflict-evidence-list__head">
        <strong>${esc(item.team_name || item.team_code || "Service Team")}</strong>
        <span class="booking-conflict-severity is-${esc(String(item.travel_status === "unavailable" && item.normal_booking_result === "CLEAR" ? "informational" : item.risk_level || "low").toLowerCase())}">${esc(item.travel_status === "unavailable" && item.normal_booking_result === "CLEAR" ? "INFORMATIONAL" : item.risk_level || "LOW")}</span>
      </div>
      <h6>Normal Booking Result</h6>
      ${detailList([
        ["Booking System Result", item.normal_booking_result || review.normal_booking_result || "Unable to verify"],
        ["Configured Time Between Service Bookings", formatBookingConflictMinutes(item.configured_booking_gap_minutes)],
        ["Transition Gap", formatBookingConflictMinutes(item.available_gap_minutes)],
        ["Operational Advisory", item.tight_transition ? `TIGHT TRANSITION - ${formatBookingConflictMinutes(item.available_gap_minutes)}` : "None"]
      ])}
      <h6>Operational Evidence</h6>
      ${detailList([
        ["Preparation", formatBookingConflictMinutes(item.preparation_minutes)],
        ["Setup", formatBookingConflictMinutes(item.setup_minutes)],
        ["Previous Venue to Party Shop", formatBookingConflictRoute(item.inbound_route)],
        ["Party Shop to Next Venue", formatBookingConflictRoute(item.outbound_route)],
        ["Total Road Travel", item.travel_status === "available" ? formatBookingConflictMinutes(item.estimated_travel_minutes) : "Travel assessment unavailable"],
        ["Total Road Distance", formatBookingConflictDistance(item)],
        ["Estimated Operational Requirement", formatBookingConflictMinutes(item.estimated_operational_requirement_minutes)],
        ["Estimated Margin", item.estimated_margin_minutes == null ? "-" : `${item.estimated_margin_minutes < 0 ? "-" : ""}${formatBookingConflictMinutes(Math.abs(item.estimated_margin_minutes))}`]
      ])}
      ${item.advisory_reason ? `<p class="muted-text">${esc(item.advisory_reason)}</p>` : ""}
    </article>
  `).join("")}</div>`;
}

function formatBookingConflictDistance(transition = {}) {
  if (transition.travel_status !== "available") return "Travel assessment unavailable";
  const distances = [
    transition?.inbound_route?.distance_meters,
    transition?.outbound_route?.distance_meters
  ];
  if (distances.some(value =>
    value === null ||
    value === undefined ||
    String(value).trim() === "" ||
    !Number.isFinite(Number(value)) ||
    Number(value) < 0
  )) {
    return "Distance unavailable";
  }
  const kilometers = distances.reduce((total, value) => total + Number(value), 0) / 1000;
  return `${Math.round(kilometers * 10) / 10} km`;
}

function formatBookingConflictRoute(route = {}) {
  if (route?.travel_status !== "available") return "Travel assessment unavailable";
  const distance = Number(route.distance_meters);
  const distanceLabel = Number.isFinite(distance) && distance >= 0
    ? `${Math.round((distance / 1000) * 10) / 10} km`
    : "Distance unavailable";
  return `${formatBookingConflictMinutes(route.estimated_travel_minutes)} / ${distanceLabel}`;
}

function bookingConflictReviewMetadata(reviewState = {}) {
  const state = normalize(reviewState.review_state) || "unreviewed";
  if (reviewState.persistence_status === "unavailable") {
    return "Review status is temporarily unavailable. The operational warning remains visible.";
  }
  if (state === "not_applicable") {
    return "No current operational conflict requires review.";
  }
  if (state === "reviewed" || state === "keep_flagged") {
    const actor = reviewState.reviewed_by?.name || "Staff";
    const timestamp = reviewState.reviewed_at
      ? formatDateTime(reviewState.reviewed_at, "")
      : "";
    return state === "reviewed"
      ? `Reviewed by ${actor}${timestamp ? ` - Reviewed ${timestamp}` : ""}`
      : `Kept Flagged by ${actor}${timestamp ? ` - Updated ${timestamp}` : ""}`;
  }
  return "Not yet reviewed for the current evidence version. Review decisions do not change Booking state.";
}

function renderAiBookingConflictReview(booking = {}, receiptData = null, conflict = null, schedule = null, persistentReview = null) {
  const review = schedule?.operational_review || conflict?.operational_review || conflict || {};
  const analysis = schedule?.ai_analysis || conflict?.ai_analysis || {};
  const scheduleStatus = String(schedule?.overall_status || conflict?.schedule_status || review.normal_booking_result || "UNABLE_TO_VERIFY").toUpperCase();
  const hasTightTransition = asArray(review.transitions).some(item => item?.tight_transition === true);
  const reviewKind = normalize(conflict?.review_kind || review.review_kind) || (
    scheduleStatus === "CONFLICT"
      ? "booking_conflict"
      : scheduleStatus === "PREPARATION_REQUIRED"
        ? "schedule_review"
        : scheduleStatus === "CLEAR" && (hasTightTransition || asArray(review.transitions).some(item => item.travel_status === "unavailable"))
          ? "operational_advisory"
          : "schedule_review"
  );
  const isAdvisory = reviewKind === "operational_advisory";
  const isConflict = reviewKind === "booking_conflict";
  const modalLabel = isConflict
    ? "AI Booking Conflict Review"
    : isAdvisory
      ? "Operational Advisory"
      : "Operational Schedule Review";
  const heading = isConflict
    ? `${String(analysis.risk_level || review.risk_level || "HIGH").toUpperCase()} Operational Risk`
    : isAdvisory
      ? hasTightTransition
        ? "Tight Transition"
        : "Travel Advisory"
      : scheduleStatus === "PREPARATION_REQUIRED"
        ? "Preparation Required"
        : "Schedule Needs Review";
  const risk = isAdvisory
    ? "INFORMATIONAL"
    : String(analysis.risk_level || review.risk_level || "LOW").toUpperCase();
  const teams = asArray(review.booking_under_review?.required_service_teams || schedule?.teams);
  const serviceNames = [...new Set(asArray(schedule?.teams).flatMap(team => asArray(team.service_requirements).map(item => item.service_name)).filter(Boolean))];
  const receiptItems = asArray(receiptData?.items || receiptData?.booking_items || receiptData?.receipt?.items || receiptData?.data?.items);
  const itemNames = [...new Set(receiptItems.map(item => item.item_name || item.name).filter(Boolean))];
  const location = review.booking_under_review?.administrative_location || {
    barangay: booking.venue_barangay,
    city: booking.venue_city,
    province: booking.venue_province
  };
  const bookingCode = getBookingCode(booking);
  const reviewBookingId = String(booking.id || review.booking_under_review?.booking_id || "");
  const reviewState = persistentReview || conflict?.review ||
    bookingConflictReviewStateCache.get(reviewBookingId) || {};
  const decision = normalize(reviewState.review_state) || "unreviewed";

  return `<div class="booking-modal-grid booking-conflict-review-layout" data-booking-conflict-analysis tabindex="-1">
    <section class="booking-modal-section wide booking-conflict-review-hero">
      <div>
        <span class="booking-conflict-eyebrow">${esc(modalLabel)}</span>
        <h4 class="booking-modal-title">${esc(heading)}</h4>
        <p>${esc(analysis.summary || review.primary_issue || "Review the shared-team transition and prepare the next Booking early.")}</p>
      </div>
      <span class="booking-conflict-severity is-${esc(risk.toLowerCase())}">${esc(risk)}</span>
    </section>

    <section class="booking-modal-section wide">
      <h5>1. ${isConflict ? "Conflict Summary" : isAdvisory ? "Advisory Summary" : "Schedule Summary"}</h5>
      ${detailList([
        ["Normal Booking Result", review.normal_booking_result || schedule?.overall_status || "Unable to verify"],
        ["Affected Resource", asArray(review.affected_resources).join(", ") || teams.map(team => team.team_code).filter(Boolean).join(", ") || "Service Team"],
        ["Travel Evidence", asArray(review.transitions).some(item => item.travel_status === "unavailable") ? "Travel assessment unavailable" : "Available"],
        ["Main Reason", analysis.primary_issue || review.primary_issue || "Operational review recommended"]
      ])}
      <p class="booking-conflict-review-note">This review is advisory. It cannot reject checkout, change the Booking, override capacity, or replace the normal Booking system.</p>
    </section>

    <section class="booking-modal-section wide">
      <h5>2. Booking Under Review</h5>
      ${detailList([
        ["Booking Code", bookingCode],
        ["Customer", getBookingCustomer(booking)],
        ["Event Type", firstValue(booking, ["event_type", "type"], "Not recorded")],
        ["Event Schedule", `${formatDate(firstValue(booking, ["event_date", "date"]))} - ${formatTime(firstValue(booking, ["event_start_time", "start_time", "time"], "")) || "-"} to ${formatTime(firstValue(booking, ["event_end_time"], "")) || "-"}`],
        ["Package / Services", serviceNames.join(", ") || "Service details unavailable"],
        ["Relevant Rentals / Items", itemNames.join(", ") || "None recorded"],
        ["Required Service Teams", teams.map(team => team.team_name || team.team_code).filter(Boolean).join(", ") || "Not configured"],
        ["Administrative Location", [location.barangay, location.city, location.province].filter(Boolean).join(", ") || "Not provided"]
      ])}
    </section>

    <section class="booking-modal-section wide"><h5>3. Related Booking References</h5>${renderRelatedBookingReferences(review)}</section>
    <section class="booking-modal-section wide"><h5>4. ${isConflict ? "Conflict Evidence" : "Operational Evidence"}</h5>${renderOperationalEvidence(review)}</section>
    <section class="booking-modal-section wide"><h5>5. Recommended Actions</h5>${renderOperationalReviewActions(review, analysis)}</section>
    <section class="booking-modal-section wide"><h5>6. Suggested Time-Efficiency Plan</h5>${renderOperationalReviewPlan(review, analysis)}</section>
    <section class="booking-modal-section wide"><h5>7. Operational Checklist</h5>${renderOperationalChecklist(review, analysis)}</section>
    <section class="booking-modal-section wide"><h5>8. Risk Assessment</h5>${renderBookingConflictAiAnalysis({ ai_analysis: analysis })}</section>

    <section class="booking-modal-section wide booking-conflict-review-actions">
      <p class="muted-text">${esc(bookingConflictReviewMetadata(reviewState))}</p>
      <button type="button" class="btn-secondary" data-open-full-booking-details="${esc(reviewBookingId)}">Open Full Booking Details</button>
      <button type="button" class="btn-secondary" data-mark-booking-conflict-reviewed="${esc(reviewBookingId)}">${decision === "reviewed" ? "Reviewed - Risk Remains" : "Mark as Reviewed"}</button>
      <button type="button" class="btn-ghost" data-keep-booking-conflict-flagged="${esc(reviewBookingId)}">${decision === "keep_flagged" ? "Kept Flagged" : "Keep Flagged"}</button>
      <button type="button" class="btn-primary" data-analyze-booking-conflict-ai="${esc(reviewBookingId)}">Analyze with AI</button>
    </section>
  </div>`;
}

function renderBookingConflictDetails(
  conflict = null
) {
  if (!conflict) {
    return "";
  }

  const meta =
    bookingConflictStateMeta(
      conflict
    );

  const affected =
    conflict.affected_booking ||
    {};

  const previous =
    conflict.previous_booking ||
    {};

  const verification =
    normalize(
      conflict.confidence
    ) ===
      "verified" &&
    !conflict.needs_review

      ? "Verified"

      : "Additional review required";

  return `
    <section
      class="booking-modal-section wide booking-conflict-details is-${meta.key}"
      data-booking-conflict-analysis
      tabindex="-1"
    >
      <div
        class="booking-conflict-details__head"
      >
        <div>
          <span
            class="booking-conflict-eyebrow"
          >
            Operational scheduling review
          </span>

          <h4
            class="booking-modal-title"
          >
            Operational Schedule Review
          </h4>

          <p>
            Preparation, travel, setup, and event timing evidence for this Booking.
          </p>
        </div>

        ${
          renderBookingConflictState(
            conflict
          )
        }
      </div>

      <div
        class="booking-conflict-details__section"
      >
        <h5>
          Review Overview
        </h5>

        ${
          detailList([
            [
              "State",
              meta.label
            ],
            [
              meta.key === "conflict"
                ? "Conflict Type"
                : "Finding",

              formatBookingConflictLabel(
                conflict.conflict_type ||
                conflict.primary_type ||
                conflict.state
              )
            ],

            [
              "Affected Booking",
              affected
                .booking_code ||
              `Booking ${
                affected.id ||
                ""
              }`
            ],

            [
              "Previous Operational Booking",
              previous
                .booking_code ||
              "None"
            ],

            [
              "Driving Service",
              conflict
                .driving_service
                ?.service_name ||
              "Not verified"
            ],

            [
              "Confidence / Verification",
              verification
            ]
          ])
        }

        ${
          conflict.review_reason
            ? `
              <p
                class="booking-conflict-review-note"
              >
                ${
                  esc(
                    conflict
                      .review_reason
                  )
                }
              </p>
            `
            : ""
        }
      </div>

      <div
        class="booking-conflict-details__section"
      >
        <h5>
          Operational Timeline
        </h5>

        ${
          renderBookingConflictTimeline(
            conflict
          )
        }
      </div>

      <div
        class="booking-conflict-details__section"
      >
        <h5>
          Service Prep Requirements
        </h5>

        ${
          renderBookingConflictServiceRequirements(
            conflict
          )
        }
      </div>

      <div
        class="booking-conflict-details__section"
      >
        <h5>
          Travel
        </h5>

        ${
          renderBookingConflictTravel(
            conflict
          )
        }
      </div>

      <div
        class="booking-conflict-details__section"
      >
        <h5>
          Timing Result
        </h5>

        ${
          renderBookingConflictTimingResult(
            conflict
          )
        }
      </div>

      <div
        class="booking-conflict-details__section"
      >
        ${
          renderBookingConflictAiAnalysis(
            conflict
          )
        }
      </div>
    </section>
  `;
}

function updateBookingConflictCache(
  bookingId,
  conflict
) {
  const exactId =
    String(
      bookingId || ""
    );

  const current =
    asArray(
      appState.data.bookingConflicts
    );

  const index =
    current.findIndex(
      entry =>
        String(
          entry
            ?.affected_booking
            ?.id ||
          ""
        ) === exactId
    );

  if (!conflict) {
    if (
      index >= 0
    ) {
      current.splice(
        index,
        1
      );
    }
  } else if (
    index >= 0
  ) {
    current[index] = {
      ...conflict,
      review: conflict.review || current[index]?.review || null
    };
  } else {
    current.push(
      conflict
    );
  }

  appState.data.bookingConflicts =
    current;

  renderBookingConflictPanel();

  if (
    typeof renderBookings ===
    "function"
  ) {
    renderBookings();
  }
}

async function loadBookingConflictAnalysis(
  bookingId,
  trustedConflict,
  {
    initializeTravel = false
  } = {}
) {
  const id = String(bookingId || "");
  const [scheduleResult, reviewResult] = await Promise.allSettled([
    fetchJson(API.bookingServiceTeamSchedule(bookingId)),
    fetchJson(API.bookingConflictReview(bookingId))
  ]);
  const cached = bookingConflictAiReviewCache.get(id) || null;
  let serviceTeamSchedule;
  if (scheduleResult.status === "fulfilled") {
    let freshSchedule = scheduleResult.value;
    if (initializeTravel) {
      try {
        freshSchedule = await initializeBookingOperationalTravel(freshSchedule);
        if (cached?.serviceTeamSchedule && freshSchedule?.operational_review) {
          cached.serviceTeamSchedule = {
            ...cached.serviceTeamSchedule,
            operational_review: freshSchedule.operational_review
          };
        }
      } catch (error) {
        if (DEBUG) console.warn("Operational travel initialization unavailable:", error.message);
      }
    }
    serviceTeamSchedule = mergeBookingConflictAdvisoryEvidence(
      freshSchedule,
      cached?.serviceTeamSchedule
    );
  } else {
    if (DEBUG) {
      console.warn(
        "Service Team schedule unavailable:",
        scheduleResult.reason?.message
      );
    }
    serviceTeamSchedule = {
      authoritative: true,
      overall_status: "SYSTEM_UNAVAILABLE",
      reason: "service_team_schedule_request_unavailable",
      teams: [],
      preparation_checklist: [],
      recommendations: [
        "Retry when the scheduling service is available."
      ]
    };
  }

  const persistentReview = reviewResult.status === "fulfilled"
    ? reviewResult.value
    : {
        ...(trustedConflict?.review || bookingConflictReviewStateCache.get(id) || {}),
        review_state: "unreviewed",
        persistence_status: "unavailable"
      };
  bookingConflictReviewStateCache.set(id, persistentReview);
  return {
    conflict: cached?.conflict || trustedConflict || null,
    serviceTeamSchedule,
    persistentReview
  };
}

function bookingIdsNeedingOperationalTravelInitialization(schedule = {}) {
  const ids = new Set();
  for (const transition of asArray(schedule?.operational_review?.transitions)) {
    if (transition?.inbound_route?.reason === "verified_venue_coordinates_unavailable") {
      const id = Number(transition.inbound_booking_id || 0);
      if (Number.isInteger(id) && id > 0) ids.add(id);
    }
    if (transition?.outbound_route?.reason === "verified_venue_coordinates_unavailable") {
      const id = Number(transition.outbound_booking_id || 0);
      if (Number.isInteger(id) && id > 0) ids.add(id);
    }
  }
  return [...ids].sort((left, right) => left - right);
}

async function initializeBookingOperationalTravel(schedule = {}) {
  const bookingId = Number(schedule?.booking?.booking_id || 0);
  const venueBookingIds = bookingIdsNeedingOperationalTravelInitialization(schedule);
  if (!Number.isInteger(bookingId) || bookingId <= 0 || !venueBookingIds.length) {
    return schedule;
  }
  const requestKey = `${bookingId}:${venueBookingIds.join(",")}`;
  const existing = bookingOperationalTravelInitializationRequests.get(requestKey);
  if (existing) return existing;

  const request = (async () => {
    await Promise.allSettled(venueBookingIds.map(id =>
      fetchJson(API.bookingVenueRoutingAnalyze(id), { method: "POST" })
    ));
    return fetchJson(API.bookingServiceTeamSchedule(bookingId));
  })().finally(() => {
    if (bookingOperationalTravelInitializationRequests.get(requestKey) === request) {
      bookingOperationalTravelInitializationRequests.delete(requestKey);
    }
  });

  bookingOperationalTravelInitializationRequests.set(requestKey, request);
  return request;
}

function mergeBookingConflictAdvisoryEvidence(
  freshDeterministicSchedule,
  cachedAnalyzedSchedule
) {
  if (!cachedAnalyzedSchedule) return freshDeterministicSchedule;
  return {
    ...freshDeterministicSchedule,
    operational_review:
      cachedAnalyzedSchedule.operational_review ||
      freshDeterministicSchedule?.operational_review,
    ai_analysis:
      cachedAnalyzedSchedule.ai_analysis ||
      freshDeterministicSchedule?.ai_analysis ||
      null
  };
}

async function saveBookingConflictReviewDecision(bookingId, decision) {
  const normalizedBookingId = Number(bookingId || 0);
  if (!Number.isInteger(normalizedBookingId) || normalizedBookingId <= 0) {
    throw new Error("A valid Booking is required for review.");
  }
  const review = await fetchJson(API.bookingConflictReview(normalizedBookingId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision })
  });
  const id = String(normalizedBookingId);
  bookingConflictReviewStateCache.set(id, review);
  const conflict = findBookingConflictByBookingId(normalizedBookingId);
  if (conflict) {
    conflict.review = review;
  }
  if (
    requestSequence !== bookingConflictRequestSequence ||
    invalidationVersion !== bookingConflictInvalidationVersion
  ) {
    return appState.data.bookingConflicts;
  }

  renderBookingConflictPanel();
  if (typeof renderBookings === "function") renderBookings();
  return review;
}

async function requestBookingConflictAiAnalysis(bookingId) {
  const normalizedBookingId = Number(bookingId || 0);
  if (!Number.isInteger(normalizedBookingId) || normalizedBookingId <= 0) {
    throw new Error("A valid Booking is required for AI analysis.");
  }

  const deterministicSchedule = await fetchJson(
    API.bookingServiceTeamSchedule(normalizedBookingId)
  );

  let response;
  try {
    response = await fetchJson(API.bookingConflictAnalyze, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ booking_id: normalizedBookingId })
    });
  } catch (error) {
    const unavailable = {
      conflict: findBookingConflictByBookingId(normalizedBookingId),
      serviceTeamSchedule: {
        ...deterministicSchedule,
        ai_analysis: { status: "unavailable" }
      }
    };
    bookingConflictAiReviewCache.set(String(normalizedBookingId), unavailable);
    throw Object.assign(error, { deterministicReview: unavailable });
  }

  const analyzedConflict = asArray(response?.conflicts).find(conflict =>
    Number(conflict?.affected_booking?.id || 0) === normalizedBookingId
  ) || findBookingConflictByBookingId(normalizedBookingId);
  const analyzedSchedule = response?.service_team_scheduling
    ? response.service_team_scheduling
    : {
        ...deterministicSchedule,
        ai_analysis: {
          status: response?.analysis_status === "disabled"
            ? "disabled"
            : "unavailable"
        }
      };
  const review = {
    conflict: analyzedConflict || null,
    serviceTeamSchedule: analyzedSchedule
  };
  bookingConflictAiReviewCache.set(String(normalizedBookingId), review);
  if (analyzedConflict) updateBookingConflictCache(normalizedBookingId, analyzedConflict);
  return review;
}

function focusBookingConflictAnalysis() {
  const section =
    $(
      "[data-service-team-schedule], [data-booking-conflict-analysis]"
    );

  if (!section) {
    return;
  }

  section.scrollIntoView({
    block:
      "start",

    behavior:
      "smooth"
  });

  section.focus({
    preventScroll:
      true
  });
}
