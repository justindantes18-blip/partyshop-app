const {
  normalizeDateOnly,
  normalizeTimeOnly,
  validateEventDateTimeRange
} = require("../../utils/shared/date-time");

function trustedDurationHours(services = []) {
  return (Array.isArray(services) ? services : []).reduce((longest, service) => {
    const duration = Number(service?.duration_hours);
    return Number.isFinite(duration) && duration > longest ? duration : longest;
  }, 0);
}

function resolveTrustedBookingEventSchedule({
  eventDate,
  eventStartTime,
  submittedEventEndDate,
  submittedEventEndTime,
  trustedStructuredServices = [],
  trustedServiceAddons = []
} = {}) {
  if (submittedEventEndDate && !normalizeDateOnly(submittedEventEndDate)) throw Object.assign(new Error("Choose a valid event end date."), { statusCode: 400 });
  const startDate = normalizeDateOnly(eventDate);
  const startTime = normalizeTimeOnly(eventStartTime);
  const durationHours = trustedDurationHours([
    ...(Array.isArray(trustedStructuredServices) ? trustedStructuredServices : []),
    ...(Array.isArray(trustedServiceAddons) ? trustedServiceAddons : [])
  ]);
  let eventEndDate = normalizeDateOnly(submittedEventEndDate) || startDate;
  let eventEndTime = normalizeTimeOnly(submittedEventEndTime);

  const validationError = validateEventDateTimeRange(
    startDate,
    startTime,
    eventEndDate,
    eventEndTime
  );
  if (validationError) {
    throw Object.assign(new Error(validationError), { statusCode: 400 });
  }

  return {
    eventDate: startDate,
    eventStartTime: startTime,
    eventEndDate,
    eventEndTime,
    durationControlled: false,
    durationHours: durationHours || null,
    minimumEventEndDate: null,
    minimumEventEndTime: null
  };
}

module.exports = {
  trustedDurationHours,
  resolveTrustedBookingEventSchedule
};
