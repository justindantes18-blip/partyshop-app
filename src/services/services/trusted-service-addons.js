const {
  dbQuery
} = require("../../database/query");

function createTrustedServiceAddonValidator({
  validateStructuredServiceSelections,
  normalizeServiceCategory
}) {
  return async function validateTrustedServiceAddons(
    items = [],
    {
      configurations = [],
      eventType = "",
      guestCount = null,
      uploadedReferences = [],
      trustedCateringPax = null,
      previewMode = false
    } = {}
  ) {
    const submitted = (
      Array.isArray(items)
        ? items
        : []
    ).filter(
      (item) =>
        String(
          item.item_type || ""
        ).toLowerCase() ===
        "event_service"
    );

    if (!submitted.length) {
      return {
        items: [],
        total: 0
      };
    }

    const normalized =
      submitted.map((item) => ({
        service_id: Number(
          item.service_id ||
          item.inventory_id ||
          0
        ),

        qty: Number(
          item.qty || 0
        )
      }));

    if (
      normalized.some(
        (item) =>
          !Number.isInteger(
            item.service_id
          ) ||
          item.service_id <= 0 ||
          !Number.isInteger(
            item.qty
          ) ||
          item.qty <= 0
      )
    ) {
      throw Object.assign(
        new Error(
          "One or more service add-ons are invalid."
        ),
        {
          statusCode: 400
        }
      );
    }

    const duplicateServiceIds =
      normalized.map(
        (item) =>
          item.service_id
      );

    if (
      new Set(
        duplicateServiceIds
      ).size !==
      duplicateServiceIds.length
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

    const ids = [
      ...new Set(
        normalized.map(
          (item) =>
            item.service_id
        )
      )
    ];

    const rows = ids.length
      ? await dbQuery(
          `SELECT
             id,
             service_name,
             category,
             price,
             price_unit,
             status,
             min_pax,
             max_pax,
             customer_options_schema
           FROM services
           WHERE id IN (?)`,
          [ids]
        )
      : [];

    const byId = new Map(
      rows.map((row) => [
        Number(row.id),
        row
      ])
    );

    normalized.forEach(
      (item) => {
        const service =
          byId.get(
            item.service_id
          );

        if (
          !service ||
          String(
            service.status || ""
          ).toLowerCase() !==
            "active"
        ) {
          throw Object.assign(
            new Error(
              "One or more selected services are unavailable."
            ),
            {
              statusCode: 400
            }
          );
        }
      }
    );

    const configurationIds = (
      Array.isArray(
        configurations
      )
        ? configurations
        : []
    ).map(
      (row) =>
        Number(
          row?.service_id || 0
        )
    );

    if (
      new Set(
        configurationIds
      ).size !==
        configurationIds.length ||

      ids.some(
        (id) =>
          !configurationIds.includes(
            id
          )
      ) ||

      configurationIds.some(
        (id) =>
          !ids.includes(id)
      )
    ) {
      throw Object.assign(
        new Error(
          "Complete the required configuration for each selected service add-on."
        ),
        {
          statusCode: 400
        }
      );
    }

    const validated =
      await validateStructuredServiceSelections(
        configurations,
        uploadedReferences,
        eventType,
        null,
        guestCount,
        null,
        trustedCateringPax,
        { previewMode }
      );

    const trustedById =
      new Map(
        validated.services.map(
          (service) => [
            Number(
              service.service_id
            ),
            service
          ]
        )
      );

    const trusted =
      normalized.map(
        (item) => {
          const service =
            byId.get(
              item.service_id
            );

          const configuration =
            trustedById.get(
              item.service_id
            );

          if (!configuration) {
            throw Object.assign(
              new Error(
                "A selected service add-on configuration is invalid."
              ),
              {
                statusCode: 400
              }
            );
          }

          if (item.qty !== 1) {
            throw Object.assign(
              new Error(
                "Service add-ons must use a quantity of one."
              ),
              {
                statusCode: 400
              }
            );
          }

          return {
            ...configuration,

            service_id:
              Number(service.id),

            service_name:
              service.service_name,

            category:
              normalizeServiceCategory(
                service.category
              ),

            price_unit:
              service.price_unit ||
              "per service",

            min_pax:
              Number(
                service.min_pax || 0
              ) || null,

            max_pax:
              Number(
                service.max_pax || 0
              ) || null,

            qty: 1,

            price:
              Number(
                service.price || 0
              ) +
              Number(
                configuration
                  .additional_charge ||
                0
              )
          };
        }
      );

    return {
      items: trusted,
      total: validated.total
    };
  };
}

module.exports = {
  createTrustedServiceAddonValidator
};
