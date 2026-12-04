const {
  parseJsonArrayField
} = require(
  "../../utils/shared/json-array"
);

const {
  transactionQuery
} = require(
  "../../database/query"
);

const {
  isHostService,
  isKidsEntertainmentService,
  isSoundOperatorService,
  isOperatorService,
   isGenericStructuredService
} = require(
  "../../utils/shared/service-category"
);

function cleanStructuredOptionGroups(
  value
) {
  return parseJsonArrayField(
    value,
    "Option groups"
  )
    .map(
      (group, groupIndex) => ({
        id:
          Number(group.id) || null,

        group_name:
          String(
            group.group_name || ""
          )
            .trim()
            .slice(0, 150),

        group_code:
          String(
            group.group_code || ""
          )
            .trim()
            .slice(0, 120) || null,

        description:
          String(
            group.description || ""
          ).trim(),

        selection_mode:
          [
            "single",
            "multiple",
            "display_only"
          ].includes(
            group.selection_mode
          )
            ? group.selection_mode
            : "multiple",

        is_required:
          group.is_required === true ||
          String(
            group.is_required
          ) === "1"
            ? 1
            : 0,

        min_selections:
          group.min_selections === "" ||
          group.min_selections == null
            ? null
            : Number(
                group.min_selections
              ),

        max_selections:
          group.max_selections === "" ||
          group.max_selections == null
            ? null
            : Number(
                group.max_selections
              ),

        status:
          String(
            group.status || "active"
          ) === "inactive"
            ? "inactive"
            : "active",

        sort_order:
          Number.isInteger(
            Number(
              group.sort_order
            )
          )
            ? Number(
                group.sort_order
              )
            : groupIndex,

        options:
          parseJsonArrayField(
            group.options,
            "Group options"
          )
            .map(
              (
                option,
                optionIndex
              ) => ({
                id:
                  Number(
                    option.id
                  ) || null,

                option_name:
                  String(
                    option.option_name ||
                    ""
                  )
                    .trim()
                    .slice(
                      0,
                      180
                    ),

                option_code:
                  String(
                    option.option_code ||
                    ""
                  )
                    .trim()
                    .slice(
                      0,
                      120
                    ) || null,

                description:
                  String(
                    option.description ||
                    ""
                  ).trim(),

                default_quantity:
                  option.default_quantity ===
                    "" ||
                  option.default_quantity ==
                    null
                    ? null
                    : Number(
                        option.default_quantity
                      ),

                unit:
                  String(
                    option.unit || ""
                  )
                    .trim()
                    .slice(
                      0,
                      80
                    ) || null,

                is_default:
                  option.is_default ===
                    true ||
                  String(
                    option.is_default
                  ) === "1"
                    ? 1
                    : 0,

                is_included:
                  option.is_included ===
                    false ||
                  String(
                    option.is_included
                  ) === "0"
                    ? 0
                    : 1,

                is_optional_addon:
                  option.is_optional_addon ===
                    true ||
                  String(
                    option.is_optional_addon
                  ) === "1"
                    ? 1
                    : 0,

                addon_price:
                  option.addon_price ===
                    "" ||
                  option.addon_price ==
                    null
                    ? null
                    : Number(
                        option.addon_price
                      ),

                status:
                  String(
                    option.status ||
                    "active"
                  ) === "inactive"
                    ? "inactive"
                    : "active",

                sort_order:
                  Number.isInteger(
                    Number(
                      option.sort_order
                    )
                  )
                    ? Number(
                        option.sort_order
                      )
                    : optionIndex
              })
            )
            .filter(
              option =>
                option.option_name
            )
      })
    )
    .filter(
      group =>
        group.group_name
    );
}

function cleanServiceStructuredOptionGroups(
  value,
  category
) {
  if (
    isKidsEntertainmentService(
      category
    ) ||
    isOperatorService(
      category
    )
  ) {
    return [];
  }

  return cleanStructuredOptionGroups(
    value
  );
}

function cleanStructuredDetails(
  value,
  category = ""
) {
  if (
    !value &&
    !isKidsEntertainmentService(
      category
    ) &&
    !isOperatorService(
      category
    )
  ) {
    return {};
  }

  const details =
    !value
      ? {}
      : typeof value === "string"
        ? JSON.parse(value)
        : value;

  const cleaned = {
    min_coverage_hours:
      details.min_coverage_hours ==
        null
        ? null
        : Number(
            details.min_coverage_hours
          ),

    max_coverage_hours:
      details.max_coverage_hours ==
        null
        ? null
        : Number(
            details.max_coverage_hours
          ),

    personnel_count:
      details.personnel_count ==
        null
        ? null
        : Number(
            details.personnel_count
          ),

    max_audience:
      details.max_audience ==
        null
        ? null
        : Number(
            details.max_audience
          ),

    program_assistance_included:
      details.program_assistance_included
        ? 1
        : 0,

    sound_system_required:
      details.sound_system_required
        ? 1
        : 0,

    overtime_rate:
      details.overtime_rate ==
        null
        ? null
        : Number(
            details.overtime_rate
          ),

    location_limit:
      String(
        details.location_limit || ""
      ).trim(),

    transportation_policy:
      String(
        details.transportation_policy ||
        ""
      ).trim(),

    venue_requirements:
      String(
        details.venue_requirements || ""
      ).trim(),

    equipment_notes:
      String(
        details.equipment_notes || ""
      ).trim(),

    requires_reference_image:
      details.requires_reference_image
        ? 1
        : 0,

    reference_image_label:
      String(
        details.reference_image_label ||
        ""
      ).trim(),

    reference_image_help_text:
      String(
        details.reference_image_help_text ||
        ""
      ).trim()
  };

  if (
    isHostService(
      category
    )
  ) {
    cleaned.requires_reference_image =
      0;

    cleaned.reference_image_label =
      "Optional Program Flow or Event Reference";

    cleaned.reference_image_help_text =
      "Upload an optional program flow image or event reference when it helps the Host / Emcee prepare.";
  }

  if (
    isKidsEntertainmentService(
      category
    )
  ) {
    cleaned.requires_reference_image =
      0;

    cleaned.reference_image_label =
      "Optional Theme or Costume Image";

    cleaned.reference_image_help_text =
      "Upload an image only when you have a costume, character, color theme, or show inspiration. You may also continue without an image.";
  }

  if (
    isOperatorService(
      category
    )
  ) {
    cleaned.requires_reference_image =
      0;

    cleaned.reference_image_label =
      isSoundOperatorService(
        category
      )
        ? "Optional Venue or Setup Image"
        : "Optional Venue or Lighting Reference";

    cleaned.reference_image_help_text =
      isSoundOperatorService(
        category
      )
        ? "Optionally upload an image of the venue, stage, or sound setup area."
        : "Optionally upload an image of the venue, stage, or preferred lighting setup.";
  }

  return cleaned;
}

function validateStructuredOptionGroups(
  category,
  status,
  groups,
  details = {}
) {
  if (
    !isGenericStructuredService(
      category
    )
  ) {
    return null;
  }

  if (
    isHostService(
      category
    )
  ) {
    const numericFields = [
      "min_coverage_hours",
      "max_coverage_hours",
      "personnel_count",
      "max_audience",
      "overtime_rate"
    ];

    for (
      const field
      of numericFields
    ) {
      if (
        details[field] != null &&
        (
          !Number.isFinite(
            Number(
              details[field]
            )
          ) ||
          Number(
            details[field]
          ) < 0
        )
      ) {
        return (
          "Host numeric fields must be non-negative."
        );
      }
    }

    if (
      details.personnel_count !=
        null &&
      Number(
        details.personnel_count
      ) < 1
    ) {
      return (
        "Number of hosts must be at least 1 when provided."
      );
    }

    if (
      details.min_coverage_hours !=
        null &&
      details.max_coverage_hours !=
        null &&
      Number(
        details.min_coverage_hours
      ) >
        Number(
          details.max_coverage_hours
        )
    ) {
      return (
        "Minimum hosting hours cannot exceed maximum hosting hours."
      );
    }
  }

  if (
    isKidsEntertainmentService(
      category
    )
  ) {
    for (
      const field
      of [
        "min_coverage_hours",
        "max_coverage_hours",
        "personnel_count",
        "overtime_rate"
      ]
    ) {
      if (
        details[field] != null &&
        (
          !Number.isFinite(
            Number(
              details[field]
            )
          ) ||
          Number(
            details[field]
          ) < 0
        )
      ) {
        return (
          "Performance numeric fields must be non-negative."
        );
      }
    }

    if (
      details.min_coverage_hours !=
        null &&
      Number(
        details.min_coverage_hours
      ) <= 0
    ) {
      return (
        "Base performance duration must be greater than 0."
      );
    }

    if (
      details.personnel_count !=
        null &&
      (
        !Number.isInteger(
          Number(
            details.personnel_count
          )
        ) ||
        Number(
          details.personnel_count
        ) < 1
      )
    ) {
      return (
        "Performers included must be at least 1 when provided."
      );
    }
  }

  if (
    isOperatorService(
      category
    )
  ) {
    for (
      const field
      of [
        "min_coverage_hours",
        "max_coverage_hours",
        "personnel_count",
        "overtime_rate"
      ]
    ) {
      if (
        details[field] != null &&
        (
          !Number.isFinite(
            Number(
              details[field]
            )
          ) ||
          Number(
            details[field]
          ) < 0
        )
      ) {
        return (
          "Operator numeric fields must be non-negative."
        );
      }
    }

    if (
      details.min_coverage_hours ==
        null ||
      Number(
        details.min_coverage_hours
      ) <= 0
    ) {
      return (
        "Enter a valid Base Service Duration."
      );
    }

    if (
      !Number.isInteger(
        Number(
          details.personnel_count
        )
      ) ||
      Number(
        details.personnel_count
      ) < 1
    ) {
      return (
        "Operators Included must be at least 1."
      );
    }
  }

  const groupNames =
    new Set();

  const groupCodes =
    new Set();

  let hostingStyles =
    null;

  let languages =
    null;

  for (
    const group
    of groups
  ) {
    const groupKey =
      group.group_name
        .toLowerCase();

    if (
      groupNames.has(
        groupKey
      )
    ) {
      return (
        "Option group names must be unique."
      );
    }

    groupNames.add(
      groupKey
    );

    if (
      group.group_code
    ) {
      const codeKey =
        group.group_code
          .toLowerCase();

      if (
        groupCodes.has(
          codeKey
        )
      ) {
        return (
          "Option group codes must be unique."
        );
      }

      groupCodes.add(
        codeKey
      );
    }

    if (
      group.min_selections !=
        null &&
      (
        !Number.isInteger(
          group.min_selections
        ) ||
        group.min_selections < 0
      )
    ) {
      return (
        "Minimum selections must be a non-negative whole number."
      );
    }

    if (
      group.max_selections !=
        null &&
      (
        !Number.isInteger(
          group.max_selections
        ) ||
        group.max_selections < 0
      )
    ) {
      return (
        "Maximum selections must be a non-negative whole number."
      );
    }

    if (
      group.min_selections !=
        null &&
      group.max_selections !=
        null &&
      group.min_selections >
        group.max_selections
    ) {
      return (
        "Minimum selections cannot exceed maximum selections."
      );
    }

    if (
      group.selection_mode ===
        "single" &&
      group.min_selections > 1
    ) {
      return (
        "Single-selection groups cannot require more than one option."
      );
    }

    const optionNames =
      new Set();

    let activeDefaults =
      0;

    for (
      const option
      of group.options
    ) {
      const key =
        option.option_name
          .toLowerCase();

      if (
        optionNames.has(
          key
        )
      ) {
        return (
          "Option names must be unique within each group."
        );
      }

      optionNames.add(
        key
      );

      if (
        option.default_quantity !=
          null &&
        (
          !Number.isFinite(
            option.default_quantity
          ) ||
          option.default_quantity <
            0
        )
      ) {
        return (
          "Option quantities cannot be negative."
        );
      }

      if (
        option.addon_price !=
          null &&
        (
          !Number.isFinite(
            option.addon_price
          ) ||
          option.addon_price < 0
        )
      ) {
        return (
          "Option add-on prices cannot be negative."
        );
      }

      if (
        option.is_optional_addon &&
        option.addon_price == null
      ) {
        return (
          "Optional add-ons require a price."
        );
      }

      if (
        option.is_optional_addon &&
        option.is_included &&
        option.addon_price > 0
      ) {
        return (
          "Paid optional add-ons cannot also be included."
        );
      }

      if (
        option.status ===
          "active" &&
        option.is_default
      ) {
        activeDefaults += 1;
      }
    }

    if (
      group.selection_mode ===
        "single" &&
      activeDefaults > 1
    ) {
      return (
        "Single-selection groups may have only one active default option."
      );
    }

    const activeOptionCount =
      group.options.filter(
        option =>
          option.status ===
          "active"
      ).length;

    if (
      group.max_selections !=
        null &&
      group.max_selections >
        activeOptionCount
    ) {
      return (
        "Maximum selections cannot exceed active option count."
      );
    }

    if (
      group.selection_mode ===
        "single" &&
      group.max_selections !=
        null &&
      group.max_selections > 1
    ) {
      return (
        "Single-selection groups cannot allow more than one option."
      );
    }

    if (
      String(status)
        .toLowerCase() ===
        "active" &&
      group.is_required &&
      group.status ===
        "active" &&
      !group.options.some(
        option =>
          option.status ===
          "active"
      )
    ) {
      return (
        "Required option groups need at least one active option."
      );
    }

    if (
      isHostService(category) &&
      group.status ===
        "active" &&
      groupKey ===
        "hosting styles"
    ) {
      hostingStyles =
        group;
    }

    if (
      isHostService(category) &&
      group.status ===
        "active" &&
      groupKey ===
        "languages"
    ) {
      languages =
        group;
    }
  }

  if (
    isHostService(category) &&
    String(status)
      .toLowerCase() ===
      "active"
  ) {
    if (
      !hostingStyles
    ) {
      return (
        "An active Hosting Styles group is required for Host / Emcee services."
      );
    }

    if (
      !hostingStyles.is_required ||
      hostingStyles.selection_mode !==
        "single" ||
      hostingStyles.min_selections !==
        1 ||
      hostingStyles.max_selections !==
        1 ||
      !hostingStyles.options.some(
        option =>
          option.status ===
            "active" &&
          String(
            option.option_name ||
            ""
          ).trim()
      )
    ) {
      return (
        "Hosting Styles must have at least one active available style."
      );
    }

    if (
      !languages ||
      !languages.is_required ||
      languages.selection_mode !==
        "single" ||
      languages.min_selections !==
        1 ||
      languages.max_selections !==
        1 ||
      !languages.options.some(
        option =>
          option.status ===
            "active" &&
          String(
            option.option_name ||
            ""
          ).trim()
      )
    ) {
      return (
        "Languages must have at least one active available language."
      );
    }
  }

  return null;
}

async function syncServiceOptionGroups(
  connection,
  serviceId,
  groups,
  details = {}
) {
  await transactionQuery(
    connection,
    "UPDATE services SET min_coverage_hours = ?, max_coverage_hours = ?, personnel_count = ?, max_audience = ?, program_assistance_included = ?, sound_system_required = ?, overtime_rate = ?, location_limit = ?, transportation_policy = ?, venue_requirements = ?, equipment_notes = ?, requires_reference_image = ?, reference_image_label = ?, reference_image_help_text = ? WHERE id = ?",
    [
      details.min_coverage_hours ??
        null,

      details.max_coverage_hours ??
        null,

      details.personnel_count ??
        null,

      details.max_audience ??
        null,

      details.program_assistance_included
        ? 1
        : 0,

      details.sound_system_required
        ? 1
        : 0,

      details.overtime_rate ??
        null,

      details.location_limit ||
        null,

      details.transportation_policy ||
        null,

      details.venue_requirements ||
        null,

      details.equipment_notes ||
        null,

      details.requires_reference_image
        ? 1
        : 0,

      details.reference_image_label ||
        null,

      details.reference_image_help_text ||
        null,

      serviceId
    ]
  );

  const existingGroups =
    await transactionQuery(
      connection,
      "SELECT * FROM service_option_groups WHERE service_id = ? ORDER BY id ASC FOR UPDATE",
      [serviceId]
    );

  const editableGroups = (
    Array.isArray(groups)
      ? groups
      : []
  ).filter(
    group =>
      ![
        "special program requests",
        "supported event types"
      ].includes(
        String(
          group.group_name || ""
        )
          .trim()
          .toLowerCase()
      )
  );

  const submittedGroups =
    new Set();

  for (
    const group
    of editableGroups
  ) {
    let groupId =
      group.id;

    if (groupId) {
      if (
        !existingGroups.some(
          row =>
            Number(row.id) ===
            groupId
        )
      ) {
        throw Object.assign(
          new Error(
            "One or more option groups do not belong to this service."
          ),
          {
            statusCode: 400
          }
        );
      }

      await transactionQuery(
        connection,
        "UPDATE service_option_groups SET group_name = ?, group_code = ?, description = ?, selection_mode = ?, is_required = ?, min_selections = ?, max_selections = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?",
        [
          group.group_name,
          group.group_code,
          group.description ||
            null,
          group.selection_mode,
          group.is_required,
          group.min_selections,
          group.max_selections,
          group.status,
          group.sort_order,
          groupId,
          serviceId
        ]
      );
    } else {
      const result =
        await transactionQuery(
          connection,
          "INSERT INTO service_option_groups (service_id, group_name, group_code, description, selection_mode, is_required, min_selections, max_selections, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [
            serviceId,
            group.group_name,
            group.group_code,
            group.description ||
              null,
            group.selection_mode,
            group.is_required,
            group.min_selections,
            group.max_selections,
            group.status,
            group.sort_order
          ]
        );

      groupId =
        Number(
          result.insertId
        );
    }

    submittedGroups.add(
      Number(groupId)
    );

    const existingOptions =
      await transactionQuery(
        connection,
        "SELECT * FROM service_options WHERE service_id = ? AND group_id = ? ORDER BY id ASC FOR UPDATE",
        [
          serviceId,
          groupId
        ]
      );

    const submittedOptions =
      new Set();

    for (
      const option
      of group.options
    ) {
      let optionId =
        option.id;

      if (optionId) {
        if (
          !existingOptions.some(
            row =>
              Number(row.id) ===
              optionId
          )
        ) {
          throw Object.assign(
            new Error(
              "One or more options do not belong to this service or group."
            ),
            {
              statusCode: 400
            }
          );
        }

        await transactionQuery(
          connection,
          "UPDATE service_options SET option_name = ?, option_code = ?, description = ?, default_quantity = ?, unit = ?, is_default = ?, is_included = ?, is_optional_addon = ?, addon_price = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ? AND group_id = ?",
          [
            option.option_name,
            option.option_code,
            option.description ||
              null,
            option.default_quantity,
            option.unit,
            option.is_default,
            option.is_included,
            option.is_optional_addon,
            option.addon_price,
            option.status,
            option.sort_order,
            optionId,
            serviceId,
            groupId
          ]
        );
      } else {
        const result =
          await transactionQuery(
            connection,
            "INSERT INTO service_options (service_id, group_id, option_name, option_code, description, default_quantity, unit, is_default, is_included, is_optional_addon, addon_price, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
              serviceId,
              groupId,
              option.option_name,
              option.option_code,
              option.description ||
                null,
              option.default_quantity,
              option.unit,
              option.is_default,
              option.is_included,
              option.is_optional_addon,
              option.addon_price,
              option.status,
              option.sort_order
            ]
          );

        optionId =
          Number(
            result.insertId
          );
      }

      submittedOptions.add(
        Number(optionId)
      );
    }

    for (
      const option
      of existingOptions
    ) {
      if (
        !submittedOptions.has(
          Number(
            option.id
          )
        )
      ) {
        await transactionQuery(
          connection,
          "DELETE FROM service_options WHERE id = ? AND service_id = ?",
          [
            option.id,
            serviceId
          ]
        );
      }
    }
  }

  for (
    const group
    of existingGroups
  ) {
    if (
      !submittedGroups.has(
        Number(
          group.id
        )
      ) &&
      ![
        "special program requests",
        "supported event types"
      ].includes(
        String(
          group.group_name || ""
        )
          .trim()
          .toLowerCase()
      )
    ) {
      await transactionQuery(
        connection,
        "DELETE FROM service_options WHERE group_id = ? AND service_id = ?",
        [
          group.id,
          serviceId
        ]
      );

      await transactionQuery(
        connection,
        "DELETE FROM service_option_groups WHERE id = ? AND service_id = ?",
        [
          group.id,
          serviceId
        ]
      );
    }
  }
}

module.exports = {
  cleanStructuredOptionGroups,
  cleanServiceStructuredOptionGroups,
  cleanStructuredDetails,
  validateStructuredOptionGroups,
  syncServiceOptionGroups

};
