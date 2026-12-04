const {
  isPhotographyService
} = require(
  "../../utils/shared/service-category"
);

const {
  transactionQuery
} = require(
  "../../database/query"
);

const {
  parseJsonArrayField
} = require(
  "../../utils/shared/json-array"
);

function cleanPhotographyPayload(
  body = {}
) {
  let details =
    body.photography_details ||
    {};

  if (
    typeof details === "string"
  ) {
    details =
      JSON.parse(
        details || "{}"
      );
  }

  const fields = [
    "min_coverage_hours",
    "max_coverage_hours",
    "photographer_count",
    "videographer_count",
    "edited_photos_min",
    "edited_photos_max",
    "highlight_video_minutes_min",
    "highlight_video_minutes_max",
    "turnaround_days_min",
    "turnaround_days_max"
  ];

  const numeric =
    Object.fromEntries(
      fields.map(
        field => [
          field,

          details[field] === "" ||
          details[field] ===
            undefined ||
          details[field] ===
            null
            ? null
            : Number(
                details[field]
              )
        ]
      )
    );

  return {
    ...numeric,

    overtime_rate:
      details.overtime_rate === "" ||
      details.overtime_rate ===
        undefined ||
      details.overtime_rate ===
        null
        ? null
        : Number(
            details.overtime_rate
          ),

    location_limit:
      String(
        details.location_limit || ""
      )
        .trim()
        .slice(
          0,
          255
        ) || null,

    transportation_policy:
      String(
        details.transportation_policy ||
        ""
      ).trim() || null
  };
}

function validatePhotographyPayload(
  category,
  status,
  details,
  coverageTypes,
  deliverables
) {
  if (
    !isPhotographyService(
      category
    )
  ) {
    return null;
  }

  const ranges = [
    [
      "coverage hours",
      details.min_coverage_hours,
      details.max_coverage_hours
    ],
    [
      "edited photos",
      details.edited_photos_min,
      details.edited_photos_max
    ],
    [
      "highlight video duration",
      details.highlight_video_minutes_min,
      details.highlight_video_minutes_max
    ],
    [
      "turnaround",
      details.turnaround_days_min,
      details.turnaround_days_max
    ]
  ];

  for (
    const [
      label,
      min,
      max
    ] of ranges
  ) {
    const minimum =
      [
        "coverage hours",
        "highlight video duration",
        "turnaround"
      ].includes(label)
        ? 1
        : 0;

    if (
      [min, max].some(
        value =>
          value !== null &&
          (
            !Number.isInteger(value) ||
            value < minimum
          )
      )
    ) {
      return (
        `${label} values must be whole numbers of at least ${minimum}.`
      );
    }

    if (
      min !== null &&
      max !== null &&
      min > max
    ) {
      return (
        `Minimum ${label} cannot exceed maximum ${label}.`
      );
    }
  }

  for (
    const field
    of [
      "photographer_count",
      "videographer_count"
    ]
  ) {
    if (
      details[field] !== null &&
      (
        !Number.isInteger(
          details[field]
        ) ||
        details[field] < 0
      )
    ) {
      return (
        "Team counts must be non-negative whole numbers."
      );
    }
  }

  if (
    details.overtime_rate !==
      null &&
    (
      !Number.isFinite(
        details.overtime_rate
      ) ||
      details.overtime_rate < 0
    )
  ) {
    return (
      "Overtime rate cannot be negative."
    );
  }

  const validCoverageTypes =
    coverageTypes.filter(
      row =>
        String(
          row.coverage_name || ""
        ).trim()
    );

  const validDeliverables =
    deliverables.filter(
      row =>
        String(
          row.deliverable_name || ""
        ).trim()
    );

  const seenCoverage =
    new Set();

  for (
    const row
    of validCoverageTypes
  ) {
    const key =
      row.coverage_name
        .toLowerCase();

    if (
      seenCoverage.has(key)
    ) {
      return (
        "Coverage type names must be unique."
      );
    }

    seenCoverage.add(key);
  }

  const seenDeliverables =
    new Set();

  for (
    const row
    of validDeliverables
  ) {
    const key =
      row.deliverable_name
        .toLowerCase();

    if (
      seenDeliverables.has(key)
    ) {
      return (
        "Deliverable names must be unique."
      );
    }

    seenDeliverables.add(key);

    if (
      row.default_quantity !==
        null &&
      (
        !Number.isFinite(
          row.default_quantity
        ) ||
        row.default_quantity < 0
      )
    ) {
      return (
        "Deliverable quantity cannot be negative."
      );
    }

    if (
      row.addon_price !== null &&
      (
        !Number.isFinite(
          row.addon_price
        ) ||
        row.addon_price < 0
      )
    ) {
      return (
        "Deliverable add-on price cannot be negative."
      );
    }

    if (
      row.is_optional_addon &&
      row.addon_price === null
    ) {
      return (
        "Optional deliverables need an add-on price."
      );
    }
  }

  if (
    String(status)
      .toLowerCase() ===
      "active" &&
    !validCoverageTypes.some(
      row =>
        row.status === "active"
    )
  ) {
    return (
      "Add at least one named active coverage type."
    );
  }

  if (
    String(status)
      .toLowerCase() ===
      "active" &&
    !validDeliverables.some(
      row =>
        row.status === "active"
    )
  ) {
    return (
      "Add at least one named active deliverable under the Deliverables section."
    );
  }

  return null;
}

function cleanPhotographyChildren(
  body = {}
) {
  const coverageTypes =
    parseJsonArrayField(
      body.coverage_types,
      "Coverage types"
    )
      .map(
        (row, index) => ({
          id:
            Number(row.id) ||
            null,

          coverage_name:
            String(
              row.coverage_name ||
              ""
            )
              .trim()
              .slice(0, 150),

          coverage_code:
            String(
              row.coverage_code ||
              ""
            )
              .trim()
              .slice(0, 120) ||
            null,

          description:
            String(
              row.description ||
              ""
            ).trim(),

          status:
            String(
              row.status ||
              "active"
            ) === "inactive"
              ? "inactive"
              : "active",

          sort_order:
            Number.isInteger(
              Number(
                row.sort_order
              )
            )
              ? Number(
                  row.sort_order
                )
              : index
        })
      )
      .filter(
        row =>
          row.coverage_name
      );

  const deliverables =
    parseJsonArrayField(
      body.deliverables,
      "Deliverables"
    )
      .map(
        (row, index) => ({
          id:
            Number(row.id) ||
            null,

          deliverable_name:
            String(
              row.deliverable_name ||
              ""
            )
              .trim()
              .slice(0, 180),

          description:
            String(
              row.description ||
              ""
            ).trim(),

          default_quantity:
            row.default_quantity ===
              "" ||
            row.default_quantity ===
              undefined ||
            row.default_quantity ===
              null
              ? null
              : Number(
                  row.default_quantity
                ),

          unit:
            String(
              row.unit || ""
            )
              .trim()
              .slice(0, 80) ||
            null,

          is_included:
            row.is_included ===
              false ||
            String(
              row.is_included
            ) === "0"
              ? 0
              : 1,

          is_optional_addon:
            row.is_optional_addon ===
              true ||
            String(
              row.is_optional_addon
            ) === "1"
              ? 1
              : 0,

          addon_price:
            row.addon_price ===
              "" ||
            row.addon_price ===
              undefined ||
            row.addon_price ===
              null
              ? null
              : Number(
                  row.addon_price
                ),

          status:
            String(
              row.status ||
              "active"
            ) === "inactive"
              ? "inactive"
              : "active",

          sort_order:
            Number.isInteger(
              Number(
                row.sort_order
              )
            )
              ? Number(
                  row.sort_order
                )
              : index
        })
      )
      .filter(
        row =>
          row.deliverable_name
      );

  return {
    coverageTypes,
    deliverables
  };
}

async function syncServicePhotographyChildren(
  connection,
  serviceId,
  payload
) {
  const existingCoverage =
    await transactionQuery(
      connection,
      "SELECT * FROM service_coverage_types WHERE service_id = ? ORDER BY id ASC FOR UPDATE",
      [serviceId]
    );

  const coverageIds =
    new Set();

  for (
    const row
    of payload.coverageTypes
  ) {
    if (row.id) {
      const current =
        existingCoverage.find(
          item =>
            Number(item.id) ===
            row.id
        );

      if (!current) {
        throw Object.assign(
          new Error(
            "One or more coverage types do not belong to this service."
          ),
          {
            statusCode: 400
          }
        );
      }

      coverageIds.add(
        row.id
      );

      await transactionQuery(
        connection,
        "UPDATE service_coverage_types SET coverage_name = ?, coverage_code = ?, description = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?",
        [
          row.coverage_name,
          row.coverage_code,
          row.description ||
            null,
          row.status,
          row.sort_order,
          row.id,
          serviceId
        ]
      );
    } else {
      const result =
        await transactionQuery(
          connection,
          "INSERT INTO service_coverage_types (service_id, coverage_name, coverage_code, description, status, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
          [
            serviceId,
            row.coverage_name,
            row.coverage_code,
            row.description ||
              null,
            row.status,
            row.sort_order
          ]
        );

      coverageIds.add(
        Number(
          result.insertId
        )
      );
    }
  }

  for (
    const row
    of existingCoverage
  ) {
    if (
      !coverageIds.has(
        Number(row.id)
      )
    ) {
      await transactionQuery(
        connection,
        "DELETE FROM package_service_coverage_types WHERE service_id = ? AND coverage_type_id = ?",
        [
          serviceId,
          row.id
        ]
      );

      await transactionQuery(
        connection,
        "DELETE FROM service_coverage_types WHERE id = ? AND service_id = ?",
        [
          row.id,
          serviceId
        ]
      );
    }
  }

  const existingDeliverables =
    await transactionQuery(
      connection,
      "SELECT * FROM service_deliverables WHERE service_id = ? ORDER BY id ASC FOR UPDATE",
      [serviceId]
    );

  const deliverableIds =
    new Set();

  for (
    const row
    of payload.deliverables
  ) {
    if (row.id) {
      const current =
        existingDeliverables.find(
          item =>
            Number(item.id) ===
            row.id
        );

      if (!current) {
        throw Object.assign(
          new Error(
            "One or more deliverables do not belong to this service."
          ),
          {
            statusCode: 400
          }
        );
      }

      deliverableIds.add(
        row.id
      );

      await transactionQuery(
        connection,
        "UPDATE service_deliverables SET deliverable_name = ?, description = ?, default_quantity = ?, unit = ?, is_included = ?, is_optional_addon = ?, addon_price = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?",
        [
          row.deliverable_name,
          row.description ||
            null,
          row.default_quantity,
          row.unit,
          row.is_included,
          row.is_optional_addon,
          row.addon_price,
          row.status,
          row.sort_order,
          row.id,
          serviceId
        ]
      );
    } else {
      const result =
        await transactionQuery(
          connection,
          "INSERT INTO service_deliverables (service_id, deliverable_name, description, default_quantity, unit, is_included, is_optional_addon, addon_price, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [
            serviceId,
            row.deliverable_name,
            row.description ||
              null,
            row.default_quantity,
            row.unit,
            row.is_included,
            row.is_optional_addon,
            row.addon_price,
            row.status,
            row.sort_order
          ]
        );

      deliverableIds.add(
        Number(
          result.insertId
        )
      );
    }
  }

  for (
    const row
    of existingDeliverables
  ) {
    if (
      !deliverableIds.has(
        Number(row.id)
      )
    ) {
      await transactionQuery(
        connection,
        "DELETE FROM package_service_deliverables WHERE service_id = ? AND deliverable_id = ?",
        [
          serviceId,
          row.id
        ]
      );

      await transactionQuery(
        connection,
        "DELETE FROM service_deliverables WHERE id = ? AND service_id = ?",
        [
          row.id,
          serviceId
        ]
      );
    }
  }
}

module.exports = {
  cleanPhotographyPayload,
  validatePhotographyPayload,
  cleanPhotographyChildren,
  syncServicePhotographyChildren
};
