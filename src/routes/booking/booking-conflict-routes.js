const express =
  require("express");

function defaultAuthorize(req, res, next) {
  const { requireBackOffice } = require("../../middleware/auth");
  return requireBackOffice(req, res, next);
}

function defaultLoadEvidence(filters) {
  const { loadBookingConflictEvidence } = require(
    "../../services/booking/booking-conflict-evidence"
  );
  return loadBookingConflictEvidence(filters);
}

function defaultLoadSchedulingEvidence(bookingId) {
  const { loadBookingOperationalReviewEvidence } = require(
    "../../services/booking/booking-operational-review-evidence"
  );
  return loadBookingOperationalReviewEvidence(bookingId);
}

const {
  buildConflictReviewEvidence,
  buildEvidenceHash,
  getReviewState,
  saveReviewDecision
} = require(
  "../../services/booking/booking-ai-conflict-reviews"
);

const {
  resolveAiRequestActor
} = require(
  "../../services/ai/runtime/ai-request-attribution"
);

const {
  logServerError
} = require(
  "../../utils/shared/logger"
);

const {
  scheduleReviewClassification
} = require(
  "../../services/booking/booking-operational-review"
);

const {
  publishBookingConflictInvalidation
} = require(
  "../../services/realtime/booking-conflict-realtime"
);

function conflictFilters(
  source = {}
) {
  return {
    booking_id:
      source?.booking_id,

    booking_code:
      source?.booking_code,

    start_date:
      source?.start_date,

    end_date:
      source?.end_date
  };
}

function sendConflictError(
  res,
  error
) {
  const statusCode =
    Number(
      error?.statusCode ||
      500
    );

  return res
    .status(
      statusCode >= 400 &&
      statusCode < 600

        ? statusCode

        : 500
    )
    .json({
      message:
        statusCode >= 400 &&
        statusCode < 500

          ? String(
              error.message ||
              "Invalid Booking Conflict filters."
            )

          : "Unable to load Booking Conflict evidence right now."
    });
}

function positiveBookingId(value) {
  const bookingId = Number(value);
  if (!Number.isInteger(bookingId) || bookingId <= 0) {
    throw Object.assign(new Error("A valid Booking ID is required."), {
      statusCode: 400,
      code: "INVALID_BOOKING_ID"
    });
  }
  return bookingId;
}

function conflictForBooking(conflicts, bookingId) {
  return (Array.isArray(conflicts) ? conflicts : []).find(conflict =>
    Number(conflict?.affected_booking?.id || 0) === bookingId
  ) || null;
}

function classifyConflictForSchedule(conflict = {}, schedule = {}) {
  const operationalReview = schedule?.operational_review ||
    conflict?.operational_review ||
    conflict;
  const classification = scheduleReviewClassification(
    schedule,
    operationalReview
  );
  const state = classification.review_kind === "booking_conflict"
    ? "conflict"
    : classification.review_kind === "schedule_review"
      ? "needs_review"
      : classification.review_kind === "operational_advisory"
        ? "operational_advisory"
        : "no_conflict";

  return {
    ...conflict,
    ...classification,
    state,
    advisory: classification.review_kind === "operational_advisory",
    risk_level: classification.review_kind === "operational_advisory"
      ? "LOW"
      : conflict.risk_level || operationalReview?.risk_level || null,
    operational_review: operationalReview
  };
}

function bookingConflictCounts(conflicts = []) {
  return (Array.isArray(conflicts) ? conflicts : []).reduce(
    (counts, conflict) => {
      if (conflict?.review_kind === "booking_conflict") counts.conflict_count += 1;
      else if (conflict?.review_kind === "schedule_review") counts.schedule_review_count += 1;
      else if (conflict?.review_kind === "operational_advisory") counts.travel_advisory_count += 1;
      return counts;
    },
    {
      conflict_count: 0,
      schedule_review_count: 0,
      travel_advisory_count: 0
    }
  );
}

function classifyEvidenceForSchedule(result = {}, schedule = null) {
  if (!schedule) return result;
  const bookingId = Number(schedule?.booking?.booking_id || 0);
  const conflicts = (Array.isArray(result?.conflicts) ? result.conflicts : []).map(
    conflict => Number(conflict?.affected_booking?.id || 0) === bookingId
      ? classifyConflictForSchedule(conflict, schedule)
      : conflict
  );
  return {
    ...result,
    ...bookingConflictCounts(conflicts),
    conflicts
  };
}

function unavailableReviewState(bookingId) {
  return {
    booking_id: bookingId,
    evidence_hash: null,
    review_state: "unreviewed",
    reviewed_at: null,
    reviewed_by: null,
    persistence_status: "unavailable"
  };
}

function notApplicableReviewState(bookingId) {
  return {
    booking_id: bookingId,
    evidence_hash: null,
    review_state: "not_applicable",
    reviewed_at: null,
    reviewed_by: null,
    persistence_status: "available"
  };
}

function sendReviewPersistenceError(res, error, action = "load") {
  logServerError(`${action} Booking Conflict review state`, error);
  const statusCode = Number(error?.statusCode || 0);
  if (statusCode >= 400 && statusCode < 500) {
    return res.status(statusCode).json({
      message: String(error.message || "Invalid Booking Conflict review request.")
    });
  }
  return res.status(503).json({
    message: action === "save"
      ? "Unable to save the review state right now. The operational warning remains visible."
      : "Unable to load the review state right now. The operational warning remains visible."
  });
}

function createBookingConflictRoutes({
  authorize =
    defaultAuthorize,

  loadEvidence =
    defaultLoadEvidence,

  loadServiceTeamSchedulingEvidence: loadSchedulingEvidence =
    defaultLoadSchedulingEvidence,

  buildReviewEvidence =
    buildConflictReviewEvidence,

  hashReviewEvidence =
    buildEvidenceHash,

  loadReviewState =
    getReviewState,

  persistReviewDecision =
    saveReviewDecision,

  refreshEvidence =
    null,

  analyzeEvidence =
    null,

  aiRateLimiter =
    (
      _req,
      _res,
      next
    ) =>
      next(),

  resolveActor =
    resolveAiRequestActor,

  publishConflictInvalidation =
    publishBookingConflictInvalidation
} = {}) {
  const router =
    express.Router();

  function publishConflictInvalidationSafely() {
    try {
      publishConflictInvalidation();
    } catch (error) {
      logServerError("publish Booking Conflict invalidation", error);
    }
  }

  async function loadCurrentReviewContext(bookingIdValue, trustedConflict = null) {
    const bookingId = positiveBookingId(bookingIdValue);
    let conflict = trustedConflict;
    if (!conflict) {
      const evidence = await loadEvidence({ booking_id: bookingId });
      conflict = conflictForBooking(evidence?.conflicts, bookingId);
    }
    const schedule = await loadSchedulingEvidence(bookingId);
    if (!conflict) {
      return {
        bookingId,
        conflict: null,
        schedule,
        evidenceHash: null
      };
    }
    conflict = classifyConflictForSchedule(conflict, schedule);
    const evidence = conflict.needs_review
      ? buildReviewEvidence({ bookingId, conflict, schedule })
      : null;
    return {
      bookingId,
      conflict,
      schedule,
      evidenceHash: evidence ? hashReviewEvidence(evidence) : null
    };
  }

  async function attachReviewStates(result) {
    const conflicts = Array.isArray(result?.conflicts) ? result.conflicts : [];
    const reviewedConflicts = await Promise.all(conflicts.map(async conflict => {
      const bookingId = Number(conflict?.affected_booking?.id || 0);
      if (!Number.isInteger(bookingId) || bookingId <= 0) {
        return { ...conflict, review: unavailableReviewState(null) };
      }
      try {
        const context = await loadCurrentReviewContext(bookingId, conflict);
        const review = context.conflict?.needs_review
          ? await loadReviewState({
              bookingId,
              evidenceHash: context.evidenceHash
            })
          : notApplicableReviewState(bookingId);
        return {
          ...context.conflict,
          review
        };
      } catch (error) {
        logServerError("load Booking Conflict review state for panel", error);
        return { ...conflict, review: unavailableReviewState(bookingId) };
      }
    }));
    return {
      ...result,
      ...bookingConflictCounts(reviewedConflicts),
      conflicts: reviewedConflicts
    };
  }

  router.get(
    "/booking-conflicts/:booking_id/service-team-schedule",

    authorize,

    async (
      req,
      res
    ) => {
      try {
        const result = await loadSchedulingEvidence(
          req.params.booking_id
        );

        res.set(
          "Cache-Control",
          "no-store"
        );

        return res.json(result);
      } catch (error) {
        return sendConflictError(res, error);
      }
    }
  );

  router.get(
    "/booking-conflicts/:booking_id/review",
    authorize,
    async (req, res) => {
      try {
        const context = await loadCurrentReviewContext(req.params.booking_id);
        if (!context.conflict?.needs_review) {
          res.set("Cache-Control", "no-store");
          return res.json(notApplicableReviewState(context.bookingId));
        }
        const review = await loadReviewState({
          bookingId: context.bookingId,
          evidenceHash: context.evidenceHash
        });
        res.set("Cache-Control", "no-store");
        return res.json(review);
      } catch (error) {
        return sendReviewPersistenceError(res, error, "load");
      }
    }
  );

  router.post(
    "/booking-conflicts/:booking_id/review",
    authorize,
    async (req, res) => {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, "evidence_hash")) {
        return res.status(400).json({
          message: "The current evidence version is determined by the server."
        });
      }
      try {
        const context = await loadCurrentReviewContext(req.params.booking_id);
        if (!context.conflict?.needs_review) {
          return res.status(409).json({
            message: "This Booking currently has no operational conflict requiring review."
          });
        }
        let currentReview = null;
        try {
          currentReview = await loadReviewState({
            bookingId: context.bookingId,
            evidenceHash: context.evidenceHash
          });
        } catch (error) {
          logServerError("check unchanged Booking Conflict review state", error);
        }
        const requestedDecision = String(req.body?.decision || "")
          .trim()
          .toLowerCase();
        const sameDecision =
          currentReview?.review_state === requestedDecision &&
          Number(currentReview?.reviewed_by?.id || 0) ===
            Number(req.authUser?.id || 0);
        if (sameDecision) {
          res.set("Cache-Control", "no-store");
          return res.json(currentReview);
        }

        const review = await persistReviewDecision({
          bookingId: context.bookingId,
          evidenceHash: context.evidenceHash,
          reviewedByUserId: req.authUser?.id,
          decision: req.body?.decision
        });
        publishConflictInvalidationSafely();
        res.set("Cache-Control", "no-store");
        return res.json(review);
      } catch (error) {
        return sendReviewPersistenceError(res, error, "save");
      }
    }
  );

  /*
   * READ-ONLY PANEL LOAD
   *
   * Simply loading the Bookings page must not:
   *
   * - call AI
   * - generate new timing estimates
   * - geocode
   * - write coordinates
   * - trigger Conflict AI explanation
   */
  router.get(
    "/booking-conflicts",

    authorize,

    async (
      req,
      res
    ) => {
      try {
        const result =
          await loadEvidence({
            ...conflictFilters(
              req.query
            )
          });

        res.set(
          "Cache-Control",
          "no-store"
        );

        return res.json(
          await attachReviewStates(result)
        );
      } catch (
        error
      ) {
        return sendConflictError(
          res,
          error
        );
      }
    }
  );

  /*
   * EXPLICIT ANALYSIS
   *
   * Staff/Owner/Admin intentionally requests
   * analysis for one Booking.
   *
   * Flow:
   *
   * current evidence
   *      ↓
   * refresh AI Service timing
   *      ↓
   * refresh venue/geocoding/routing
   *      ↓
   * deterministic conflict calculation
   *      ↓
   * AI explanation only
   */
  router.post(
    "/booking-conflicts/analyze",

    authorize,

    aiRateLimiter,

    async (
      req,
      res
    ) => {
      const filters =
        conflictFilters(
          req.body
        );

      const actor =
        resolveActor(
          req
        );

      let evidence;

      try {
        evidence =
          typeof refreshEvidence ===
          "function"

            ? await refreshEvidence(
                filters,
                {
                  actor
                }
              )

            : await loadEvidence(
                filters
              );

        if (typeof refreshEvidence === "function") {
          publishConflictInvalidationSafely();
        }

        if (
          filters.booking_id &&
          typeof loadSchedulingEvidence === "function" &&
          !evidence.service_team_scheduling
        ) {
          evidence = {
            ...evidence,
            service_team_scheduling: await loadSchedulingEvidence(filters.booking_id)
          };
        }
        evidence = classifyEvidenceForSchedule(
          evidence,
          evidence.service_team_scheduling
        );
      } catch (
        error
      ) {
        return sendConflictError(
          res,
          error
        );
      }

      res.set(
        "Cache-Control",
        "no-store"
      );

      /*
       * Deterministic evidence is still useful
       * even if Conflict AI explanation is not
       * configured.
       */
      if (
        typeof analyzeEvidence !==
        "function"
      ) {
        return res.json({
          ...evidence,

          analysis_status:
            evidence
              .conflicts
              ?.length

              ? "unavailable"

              : "not_required"
        });
      }

      try {
        return res.json(
          await analyzeEvidence(
            evidence,
            {
              actor
            }
          )
        );
      } catch (
        error
      ) {
        /*
         * Conflict AI failure must never hide
         * deterministic conflict evidence.
         */
        logServerError(
          "analyze Booking Conflict evidence",
          error
        );

        return res.json({
          ...evidence,

          analysis_status:
            evidence
              .conflicts
              ?.length

              ? "unavailable"

              : "not_required"
        });
      }
    }
  );

  return router;
}

const bookingConflictRoutes =
  createBookingConflictRoutes();

module.exports = {
  conflictFilters,
  sendConflictError,
  positiveBookingId,
  conflictForBooking,
  classifyConflictForSchedule,
  bookingConflictCounts,
  classifyEvidenceForSchedule,
  unavailableReviewState,
  notApplicableReviewState,
  sendReviewPersistenceError,
  createBookingConflictRoutes,
  bookingConflictRoutes
};
