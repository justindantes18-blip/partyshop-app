const VIDEO_PROJECT_PURPOSES = Object.freeze([
  "customer_event",
  "advertisement",
  "other"
]);

const VIDEO_PROJECT_EDITABLE_FIELDS = Object.freeze([
  "project_name",
  "purpose",
  "booking_id"
]);

function validateVideoProjectId(value, label = "Video Studio project ID") {
  const id = ["number", "string"].includes(typeof value)
    ? Number(value)
    : NaN;

  if (
    !["number", "string"].includes(typeof value) ||
    !/^[0-9]+$/.test(String(value)) ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    id > 2147483647
  ) {
    throw Object.assign(new Error(`A valid ${label} is required.`), {
      statusCode: 400
    });
  }

  return id;
}

function validateVideoProjectMetadata(input, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw Object.assign(new Error("Project information is required."), {
      statusCode: 400
    });
  }

  const metadata = {};

  // Read only the allowlist; creator, workflow and asset fields are never copied.
  for (const field of VIDEO_PROJECT_EDITABLE_FIELDS) {
    if (partial && !Object.hasOwn(input, field)) continue;

    const value = input[field];
    if (field === "project_name") {
      if (
        typeof value !== "string" ||
        !value.trim() ||
        value.trim().length > 255 ||
        /[\u0000-\u001f\u007f]/.test(value)
      ) {
        throw Object.assign(new Error(
          "Project name must contain 1 to 255 characters without control characters."
        ), { statusCode: 400 });
      }
      metadata.project_name = value.trim();
    } else if (field === "purpose") {
      const purpose = value === undefined && !partial
        ? "other"
        : typeof value === "string" ? value.trim() : "";

      if (!VIDEO_PROJECT_PURPOSES.includes(purpose)) {
        throw Object.assign(new Error(
          "Purpose must be customer_event, advertisement, or other."
        ), { statusCode: 400 });
      }
      metadata.purpose = purpose;
    } else if (field === "booking_id") {
      metadata.booking_id = value === null || (value === undefined && !partial)
        ? null
        : validateVideoProjectId(value, "Booking ID");
    }
  }

  if (!Object.keys(metadata).length) {
    throw Object.assign(new Error(
      "Supply at least one editable project field."
    ), { statusCode: 400 });
  }

  return metadata;
}

module.exports = {
  VIDEO_PROJECT_EDITABLE_FIELDS,
  VIDEO_PROJECT_PURPOSES,
  validateVideoProjectId,
  validateVideoProjectMetadata
};
