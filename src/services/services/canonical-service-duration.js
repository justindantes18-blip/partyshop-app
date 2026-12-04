function positiveDuration(value) {
  const duration = Number(value);
  return Number.isFinite(duration) && duration > 0 ? duration : null;
}

function resolveCanonicalServiceDuration({
  service = {},
  packageService = null,
  configuredDuration = null,
  isCatering = false
} = {}) {
  if (isCatering) return null;

  const candidates = packageService
    ? [
        packageService.max_allowed_hours,
        service.max_coverage_hours,
        packageService.default_included_hours,
        configuredDuration,
        packageService.min_allowed_hours,
        service.min_coverage_hours
      ]
    : [
        service.max_coverage_hours,
        configuredDuration,
        service.min_coverage_hours
      ];

  for (const candidate of candidates) {
    const duration = positiveDuration(candidate);
    if (duration != null) return duration;
  }

  return null;
}

module.exports = {
  positiveDuration,
  resolveCanonicalServiceDuration
};
