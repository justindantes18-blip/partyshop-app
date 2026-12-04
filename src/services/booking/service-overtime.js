const {
  normalizeDateOnly,
  normalizeTimeOnly,
  validateEventDateTimeRange
} = require("../../utils/shared/date-time");

function eventDurationMinutes({
  eventDate,
  eventStartTime,
  eventEndDate,
  eventEndTime
} = {}) {
  const startDate = normalizeDateOnly(eventDate);
  const startTime = normalizeTimeOnly(eventStartTime);
  const endDate = normalizeDateOnly(eventEndDate) || startDate;
  const endTime = normalizeTimeOnly(eventEndTime);
  const validationError = validateEventDateTimeRange(
    startDate,
    startTime,
    endDate,
    endTime
  );
  if (validationError) {
    throw Object.assign(new Error(validationError), { statusCode: 400 });
  }

  const start = Date.parse(`${startDate}T${startTime}:00Z`);
  const end = Date.parse(`${endDate}T${endTime}:00Z`);
  const minutes = (end - start) / 60000;
  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw Object.assign(
      new Error("Event end date and time must be later than the event start date and time."),
      { statusCode: 400 }
    );
  }
  return minutes;
}

function calculateTrustedServiceOvertime(service = {}, actualEventDurationMinutes = 0) {
  const includedDurationHours = Number(service.duration_hours || 0);
  const overtimeRate = Math.max(0, Number(service.trusted_overtime_rate || 0));
  const actualMinutes = Number(actualEventDurationMinutes || 0);
  const overtimeMinutes = Number.isFinite(includedDurationHours) && includedDurationHours > 0
    ? Math.max(0, actualMinutes - includedDurationHours * 60)
    : 0;
  const overtimeHours = Math.ceil(overtimeMinutes / 60);
  const overtimeCharge = Number((overtimeHours * overtimeRate).toFixed(2));

  return Object.freeze({
    actual_event_duration_minutes: actualMinutes,
    included_service_duration_hours: includedDurationHours > 0
      ? Number(includedDurationHours.toFixed(2))
      : null,
    overtime_hours: overtimeHours,
    overtime_rate: Number(overtimeRate.toFixed(2)),
    overtime_charge: overtimeCharge
  });
}

function applyTrustedServiceOvertime(services = [], schedule = {}) {
  const actualMinutes = eventDurationMinutes(schedule);
  return (Array.isArray(services) ? services : []).map(service => {
    const overtime = calculateTrustedServiceOvertime(service, actualMinutes);
    const optionAndConfigurationCharge = Math.max(0, Number(service.additional_charge || 0));
    const additionalCharge = Number((optionAndConfigurationCharge + overtime.overtime_charge).toFixed(2));
    const basePrice = Math.max(0, Number(service.trusted_price_metadata?.base_price || 0));
    const packageIncluded = service.source_type === "package_included";
    return {
      ...service,
      additional_charge: additionalCharge,
      option_and_configuration_charge: Number(optionAndConfigurationCharge.toFixed(2)),
      ...overtime,
      overtime,
      trusted_price_metadata: {
        ...(service.trusted_price_metadata || {}),
        base_price: basePrice,
        additional_charge: additionalCharge,
        overtime_charge: overtime.overtime_charge,
        package_included: packageIncluded,
        pricing_engine_total: Number((
          (packageIncluded ? 0 : basePrice) + additionalCharge
        ).toFixed(2))
      }
    };
  });
}

function trustedServicePricingTotal(services = []) {
  return Number((Array.isArray(services) ? services : []).reduce(
    (total, service) => total + Math.max(0, Number(
      service?.trusted_price_metadata?.pricing_engine_total || 0
    )),
    0
  ).toFixed(2));
}

module.exports = {
  eventDurationMinutes,
  calculateTrustedServiceOvertime,
  applyTrustedServiceOvertime,
  trustedServicePricingTotal
};
