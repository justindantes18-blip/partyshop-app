function normalizeServiceCategory(
  value = ""
) {
  const valueKey =
    String(value || "")
      .trim()
      .toLowerCase()
      .replace(
        /[&/]+/g,
        " and "
      )
      .replace(
        /\s+/g,
        " "
      );

  if (
    ["catering"].includes(
      valueKey
    )
  ) {
    return "Catering";
  }

  if (
    [
      "photography",
      "videography",
      "photography and video",
      "photo and video",
      "photo video"
    ].includes(valueKey)
  ) {
    return "Photography & Video";
  }

  if (
    [
      "host",
      "emcee",
      "host emcee",
      "host and emcee"
    ].includes(valueKey)
  ) {
    return "Host / Emcee";
  }

  if (
    [
      "clown",
      "magician",
      "mascot",
      "magic",
      "clown magician",
      "clown and magician"
    ].includes(valueKey)
  ) {
    return "Clown / Magician";
  }

  if (
    [
      "sound",
      "sound operator",
      "sounds operator",
      "audio operator"
    ].includes(valueKey)
  ) {
    return "Sound Operator";
  }

  if (
    [
      "light",
      "light operator",
      "lights operator",
      "lighting operator"
    ].includes(valueKey)
  ) {
    return "Light Operator";
  }

  if (
    [
      "styling",
      "decoration",
      "styling and decoration",
      "styling decoration"
    ].includes(valueKey)
  ) {
    return "Others";
  }

  return "Others";
}

function isPhotographyService(
  serviceOrCategory = ""
) {
  const category =
    typeof serviceOrCategory === "object"
      ? serviceOrCategory.category
      : serviceOrCategory;

  return (
    normalizeServiceCategory(
      category
    ) === "Photography & Video"
  );
}

function isCateringCategory(
  value = ""
) {
  return (
    normalizeServiceCategory(
      value
    ) === "Catering"
  );
}

function isHostService(
  value = ""
) {
  return (
    normalizeServiceCategory(
      typeof value === "object"
        ? value.category
        : value
    ) === "Host / Emcee"
  );
}

function isKidsEntertainmentService(
  value = ""
) {
  return (
    normalizeServiceCategory(
      typeof value === "object"
        ? value.category
        : value
    ) === "Clown / Magician"
  );
}

function isSoundOperatorService(
  value = ""
) {
  return (
    normalizeServiceCategory(
      typeof value === "object"
        ? value.category
        : value
    ) === "Sound Operator"
  );
}

function isLightOperatorService(
  value = ""
) {
  return (
    normalizeServiceCategory(
      typeof value === "object"
        ? value.category
        : value
    ) === "Light Operator"
  );
}

function isOperatorService(
  value = ""
) {
  return (
    isSoundOperatorService(value) ||
    isLightOperatorService(value)
  );
}

function isGenericStructuredService(
  value = ""
) {
  return (
    isHostService(value) ||
    isKidsEntertainmentService(value) ||
    isOperatorService(value)
  );
}

module.exports = {
  normalizeServiceCategory,
  isPhotographyService,
  isCateringCategory,
  isHostService,
  isKidsEntertainmentService,
  isSoundOperatorService,
  isLightOperatorService,
  isOperatorService,
  isGenericStructuredService
};