function validateSubmittedBookingSelectionIdentity({
  structuredServices = [],
  serviceAddons = [],
  physicalAddons = [],
  primaryServiceIds = []
} = {}) {
  const structuredIds =
    structuredServices.map(
      (item) =>
        Number(
          item?.service_id || 0
        )
    );

  const addonIds =
    serviceAddons.map(
      (item) =>
        Number(
          item?.service_id ||
          item?.inventory_id ||
          0
        )
    );

  const primaryIds = (
    Array.isArray(
      primaryServiceIds
    )
      ? primaryServiceIds
      : []
  ).map(Number);

  const physicalIds =
    physicalAddons.map(
      (item) =>
        Number(
          item?.inventory_id || 0
        )
    );

  const isInvalidId =
    (id) =>
      !Number.isInteger(id) ||
      id <= 0;

  if (
    structuredIds.some(
      isInvalidId
    ) ||
    new Set(
      structuredIds
    ).size !==
      structuredIds.length
  ) {
    throw Object.assign(
      new Error(
        "One or more service selections are invalid or duplicated."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (
    addonIds.some(
      isInvalidId
    ) ||
    new Set(addonIds).size !==
      addonIds.length
  ) {
    throw Object.assign(
      new Error(
        "A service add-on was selected more than once."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (
    physicalIds.some(
      isInvalidId
    ) ||
    new Set(
      physicalIds
    ).size !==
      physicalIds.length
  ) {
    throw Object.assign(
      new Error(
        "A physical event add-on was selected more than once."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (
    primaryIds.some(
      isInvalidId
    ) ||
    new Set(
      primaryIds
    ).size !==
      primaryIds.length
  ) {
    throw Object.assign(
      new Error(
        "One or more primary service selections are invalid or duplicated."
      ),
      {
        statusCode: 400
      }
    );
  }

  const structuredSet =
    new Set(structuredIds);

  const addonSet =
    new Set(addonIds);

  const primarySet =
    new Set(primaryIds);

  if (
    primaryIds.some(
      (id) =>
        addonSet.has(id)
    )
  ) {
    throw Object.assign(
      new Error(
        "A service cannot be selected as both a primary service and an event add-on."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (
    [
      ...primaryIds,
      ...addonIds
    ].some(
      (id) =>
        !structuredSet.has(id)
    )
  ) {
    throw Object.assign(
      new Error(
        "Complete the required configuration for every selected service."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (
    structuredIds.some(
      (id) =>
        !primarySet.has(id) &&
        !addonSet.has(id)
    )
  ) {
    throw Object.assign(
      new Error(
        "Identify each selected service as a primary service or an event add-on."
      ),
      {
        statusCode: 400
      }
    );
  }

  return {
    primaryServices:
      structuredServices.filter(
        (item) =>
          primaryIds.includes(
            Number(
              item.service_id
            )
          )
      ),

    addonConfigurations:
      structuredServices.filter(
        (item) =>
          addonSet.has(
            Number(
              item.service_id
            )
          )
      )
  };
}

module.exports = {
  validateSubmittedBookingSelectionIdentity
};