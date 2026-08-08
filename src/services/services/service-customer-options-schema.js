const {
  normalizeServiceCategory,
  isKidsEntertainmentService,
  isSoundOperatorService,
  isLightOperatorService,
  isOperatorService
} = require(
  "../../utils/shared/service-category"
);

const OPERATOR_SCHEMA_CHOICES = Object.freeze({
  sound_scope: [
    "Sound Operator Only",
    "Sound System Setup and Operation",
    "Full Sound Equipment and Operator",
    "custom"
  ],

  light_scope: [
    "Light Operator Only",
    "Lighting Setup and Operation",
    "Lighting Programming and Operation",
    "Full Lighting Equipment and Operator",
    "custom"
  ],

  transportation_policy: [
    "",
    "Transportation Included",
    "Transportation Included Within Service Area",
    "Additional Transportation Fee May Apply",
    "Customer Provides Transportation",
    "Pickup and Drop-off Required",
    "Depends on Event Location",
    "custom"
  ],

  power_requirement: [
    "Standard 220V Outlet",
    "Dedicated Electrical Outlet Required",
    "Multiple 220V Outlets Required",
    "Separate Electrical Circuit Recommended",
    "Generator or Backup Power Recommended",
    "Venue Power Assessment Required",
    "Customer / Venue Must Provide Power",
    "custom"
  ],

  minimum_setup_space: [
    "Small Control Area",
    "2 × 2 Meter Setup Area",
    "3 × 3 Meter Setup Area",
    "Dedicated Control Booth or Table",
    "Stage-Side Setup Area",
    "Venue Assessment Required",
    "Depends on Equipment Setup",
    "custom"
  ],

  venue_requirements: [
    "Reliable Electrical Supply",
    "Early Venue Access",
    "Dedicated Setup Area",
    "Weather Protection for Outdoor Events",
    "Venue Permission Required",
    "Stage or Control Table Required",
    "Clear Cable Path Required",
    "Equipment Loading Access Required",
    "Venue Technical Contact Required",
    "No Special Venue Requirement",
    "custom"
  ],

  shared_limitations: [
    "Venue Noise Restrictions",
    "Limited Electrical Capacity",
    "Outdoor Weather Limitations",
    "Limited Setup Access",
    "Limited Setup Time",
    "Equipment Coverage Limit",
    "Venue Size Limitation",
    "No Known Technical Limitation",
    "custom"
  ],

  sound_limitations: [
    "Microphone Range Limitation",
    "Speaker Coverage Limitation",
    "Sound Volume Restriction"
  ],

  light_limitations: [
    "Ceiling Height Limitation",
    "Rigging Restriction",
    "Lighting Mounting Restriction",
    "Venue Lighting Restriction"
  ],

  rigging_requirement: [
    "",
    "No Rigging Required",
    "Floor Stands Only",
    "Existing Venue Truss Required",
    "Ceiling Mounting Points Required",
    "Stage Truss Required",
    "Venue Approval Required",
    "Professional Rigger Required",
    "Depends on Lighting Setup",
    "custom"
  ],

  speaker_setup: [
    "Basic Front Speaker Setup",
    "Front Speakers with Subwoofer",
    "Front Speakers with Stage Monitors",
    "Full Venue Coverage Setup",
    "Stage and Audience Coverage",
    "Outdoor Speaker Setup",
    "Depends on Venue",
    "custom"
  ],

  console_details: [
    "Basic DMX Controller",
    "Digital Lighting Console",
    "Software-Based Lighting Controller",
    "Venue Console Will Be Used",
    "Depends on Equipment",
    "custom"
  ],

  stage_lighting_setup: [
    "Basic Stage Wash",
    "Front Stage Lighting",
    "Stage Wash with Backlights",
    "Stage and Audience Lighting",
    "Program Cue Lighting",
    "Full Stage Lighting Setup",
    "Depends on Venue",
    "custom"
  ]
});

function cleanCustomerOptionsSchema(
  value,
  category
) {
  if (
    !isKidsEntertainmentService(category) &&
    !isOperatorService(category)
  ) {
    return null;
  }

  if (isOperatorService(category)) {
    const normalizedCategory =
      normalizeServiceCategory(category);

    const key =
      isSoundOperatorService(category)
        ? "sound_operator"
        : "light_operator";

    const parsed =
      !value
        ? {}
        : typeof value === "string"
          ? JSON.parse(value)
          : value;

    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      throw new Error(
        "Customer options schema must be a JSON object."
      );
    }

    const source =
      parsed[key] &&
      typeof parsed[key] === "object" &&
      !Array.isArray(parsed[key])
        ? parsed[key]
        : {};

    const text = (
      field,
      max = 2000
    ) =>
      String(source[field] || "")
        .trim()
        .slice(0, max);

    const numberOrNull =
      field =>
        source[field] === "" ||
        source[field] == null
          ? null
          : Number(source[field]);

    const allowedScopes =
      isSoundOperatorService(category)
        ? OPERATOR_SCHEMA_CHOICES.sound_scope
        : OPERATOR_SCHEMA_CHOICES.light_scope;

    const cleanChoice = (
      field,
      allowed,
      required = false
    ) => {
      const selected =
        text(field, 160);

      if (
        required &&
        !selected
      ) {
        throw new Error(
          `Select a ${field.replaceAll("_", " ")}.`
        );
      }

      if (
        selected &&
        !allowed.includes(selected)
      ) {
        throw new Error(
          `Select a valid ${field.replaceAll("_", " ")}.`
        );
      }

      return selected;
    };

    const cleanMulti = (
      field,
      allowed,
      exclusiveValue
    ) => {
      const submitted =
        Array.isArray(source[field])
          ? source[field]
          : String(source[field] || "")
              .split(/\r?\n|,|;/);

      const values = [
        ...new Set(
          submitted
            .map(
              entry =>
                String(entry).trim()
            )
            .filter(Boolean)
        )
      ];

      if (
        values.some(
          entry =>
            !allowed.includes(entry)
        )
      ) {
        throw new Error(
          `Select valid ${field.replaceAll("_", " ")}.`
        );
      }

      if (
        values.includes(exclusiveValue) &&
        values.length > 1
      ) {
        throw new Error(
          `${exclusiveValue} cannot be combined with other selections.`
        );
      }

      return values;
    };

    const capabilities =
      source.capabilities &&
      typeof source.capabilities === "object" &&
      !Array.isArray(source.capabilities)
        ? source.capabilities
        : {};

    const capabilityNames =
      isSoundOperatorService(category)
        ? [
            "sound_system_included",
            "mixer_included",
            "microphones_included",
            "speaker_setup_included"
          ]
        : [
            "lighting_equipment_included",
            "lighting_console_included",
            "setup_programming_included",
            "stage_lighting_included"
          ];

    const technicalChoices = [
      ...OPERATOR_SCHEMA_CHOICES.shared_limitations,
      ...(
        isSoundOperatorService(category)
          ? OPERATOR_SCHEMA_CHOICES.sound_limitations
          : OPERATOR_SCHEMA_CHOICES.light_limitations
      )
    ];

    const cleaned = {
      duration:
        numberOrNull("duration"),

      operators_included:
        numberOrNull(
          "operators_included"
        ),

      service_scope:
        cleanChoice(
          "service_scope",
          allowedScopes,
          true
        ),

      custom_scope:
        text(
          "custom_scope",
          500
        ),

      setup_time:
        text(
          "setup_time",
          500
        ),

      capabilities:
        Object.fromEntries(
          capabilityNames.map(
            name => [
              name,
              capabilities[name] === true ||
              String(
                capabilities[name]
              ) === "1"
            ]
          )
        ),

      equipment_details:
        text("equipment_details"),

      wired_microphones:
        numberOrNull(
          "wired_microphones"
        ) ?? 0,

      wireless_microphones:
        numberOrNull(
          "wireless_microphones"
        ) ?? 0,

      speaker_setup:
        cleanChoice(
          "speaker_setup",
          OPERATOR_SCHEMA_CHOICES
            .speaker_setup
        ),

      custom_speaker_setup:
        text(
          "custom_speaker_setup"
        ),

      console_details:
        cleanChoice(
          "console_details",
          OPERATOR_SCHEMA_CHOICES
            .console_details
        ),

      custom_console_details:
        text(
          "custom_console_details"
        ),

      stage_lighting_setup:
        cleanChoice(
          "stage_lighting_setup",
          OPERATOR_SCHEMA_CHOICES
            .stage_lighting_setup
        ),

      custom_stage_lighting_setup:
        text(
          "custom_stage_lighting_setup"
        ),

      power_requirement:
        cleanChoice(
          "power_requirement",
          OPERATOR_SCHEMA_CHOICES
            .power_requirement,
          true
        ),

      custom_power_requirement:
        text(
          "custom_power_requirement"
        ),

      minimum_setup_space:
        cleanChoice(
          "minimum_setup_space",
          OPERATOR_SCHEMA_CHOICES
            .minimum_setup_space,
          true
        ),

      custom_minimum_setup_space:
        text(
          "custom_minimum_setup_space"
        ),

      rigging_requirement:
        cleanChoice(
          "rigging_requirement",
          OPERATOR_SCHEMA_CHOICES
            .rigging_requirement
        ),

      custom_rigging_requirement:
        text(
          "custom_rigging_requirement"
        ),

      venue_requirements:
        cleanMulti(
          "venue_requirements",
          OPERATOR_SCHEMA_CHOICES
            .venue_requirements,
          "No Special Venue Requirement"
        ),

      custom_venue_requirement:
        text(
          "custom_venue_requirement"
        ),

      technical_limitations:
        cleanMulti(
          "technical_limitations",
          technicalChoices,
          "No Known Technical Limitation"
        ),

      custom_technical_limitation:
        text(
          "custom_technical_limitation"
        ),

      transportation_policy:
        cleanChoice(
          "transportation_policy",
          OPERATOR_SCHEMA_CHOICES
            .transportation_policy
        ),

      custom_transportation_policy:
        text(
          "custom_transportation_policy"
        ),

      out_of_area_charge:
        numberOrNull(
          "out_of_area_charge"
        ),

      overtime_rate:
        numberOrNull(
          "overtime_rate"
        )
    };

    const numeric = [
      cleaned.duration,
      cleaned.operators_included,
      cleaned.wired_microphones,
      cleaned.wireless_microphones,
      cleaned.out_of_area_charge,
      cleaned.overtime_rate
    ].filter(
      entry =>
        entry != null
    );

    if (
      numeric.some(
        entry =>
          !Number.isFinite(entry) ||
          entry < 0
      )
    ) {
      throw new Error(
        "Operator configuration contains an invalid numeric value."
      );
    }

    if (
      cleaned.duration == null ||
      cleaned.duration <= 0
    ) {
      throw new Error(
        "Enter a valid Base Service Duration."
      );
    }

    if (
      !Number.isInteger(
        cleaned.operators_included
      ) ||
      cleaned.operators_included < 1
    ) {
      throw new Error(
        "Operators Included must be at least 1."
      );
    }

    if (
      ![
        cleaned.wired_microphones,
        cleaned.wireless_microphones
      ].every(
        entry =>
          Number.isInteger(entry) &&
          entry >= 0
      )
    ) {
      throw new Error(
        "Microphone quantities must be non-negative whole numbers."
      );
    }

    if (
      cleaned.service_scope ===
        "custom" &&
      !cleaned.custom_scope
    ) {
      throw new Error(
        "Enter the custom service scope."
      );
    }

    if (!cleaned.setup_time) {
      throw new Error(
        "Enter the setup time before the event."
      );
    }

    if (
      cleaned.transportation_policy ===
        "custom" &&
      !cleaned.custom_transportation_policy
    ) {
      throw new Error(
        "Enter the custom transportation policy."
      );
    }

    if (
      cleaned.power_requirement ===
        "custom" &&
      !cleaned.custom_power_requirement
    ) {
      throw new Error(
        "Enter the custom power requirement."
      );
    }

    if (
      cleaned.minimum_setup_space ===
        "custom" &&
      !cleaned.custom_minimum_setup_space
    ) {
      throw new Error(
        "Enter the custom minimum setup space."
      );
    }

    if (
      isLightOperatorService(category) &&
      cleaned.rigging_requirement ===
        "custom" &&
      !cleaned.custom_rigging_requirement
    ) {
      throw new Error(
        "Enter the custom rigging or mounting requirement."
      );
    }

    if (
      cleaned.venue_requirements
        .includes("custom") &&
      !cleaned.custom_venue_requirement
    ) {
      throw new Error(
        "Enter the custom customer or venue requirement."
      );
    }

    if (
      cleaned.technical_limitations
        .includes("custom") &&
      !cleaned.custom_technical_limitation
    ) {
      throw new Error(
        "Enter the custom technical limitation."
      );
    }

    if (
      cleaned.capabilities
        .sound_system_included &&
      !cleaned.equipment_details
    ) {
      throw new Error(
        "Describe the included sound equipment."
      );
    }

    if (
      cleaned.capabilities
        .microphones_included &&
      cleaned.wired_microphones +
        cleaned.wireless_microphones <=
        0
    ) {
      throw new Error(
        "Enter at least one wired or wireless microphone."
      );
    }

    if (
      cleaned.capabilities
        .speaker_setup_included &&
      !cleaned.speaker_setup
    ) {
      throw new Error(
        "Select the speaker setup type."
      );
    }

    if (
      cleaned.capabilities
        .speaker_setup_included &&
      cleaned.speaker_setup ===
        "custom" &&
      !cleaned.custom_speaker_setup
    ) {
      throw new Error(
        "Describe the custom speaker setup."
      );
    }

    if (
      cleaned.capabilities
        .lighting_equipment_included &&
      !cleaned.equipment_details
    ) {
      throw new Error(
        "Describe the included lighting equipment."
      );
    }

    if (
      cleaned.capabilities
        .lighting_console_included &&
      !cleaned.console_details
    ) {
      throw new Error(
        "Select the lighting console type."
      );
    }

    if (
      cleaned.capabilities
        .lighting_console_included &&
      cleaned.console_details ===
        "custom" &&
      !cleaned.custom_console_details
    ) {
      throw new Error(
        "Describe the custom lighting console."
      );
    }

    if (
      cleaned.capabilities
        .stage_lighting_included &&
      !cleaned.stage_lighting_setup
    ) {
      throw new Error(
        "Select the stage lighting setup."
      );
    }

    if (
      cleaned.capabilities
        .stage_lighting_included &&
      cleaned.stage_lighting_setup ===
        "custom" &&
      !cleaned.custom_stage_lighting_setup
    ) {
      throw new Error(
        "Describe the custom stage lighting setup."
      );
    }

    return JSON.stringify({
      version: 1,
      category:
        normalizedCategory,

      [key]:
        cleaned
    });
  }

  if (!value) {
    return JSON.stringify({
      version: 1,
      category:
        "Clown / Magician",

      supported_event_types: [
        "Birthday"
      ],

      performance_choices: [],
      optional_addons: [],
      performance_details: {}
    });
  }

  const parsed =
    typeof value === "string"
      ? JSON.parse(value)
      : value;

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    throw new Error(
      "Customer options schema must be a JSON object."
    );
  }

  const preserved =
    JSON.parse(
      JSON.stringify(parsed)
    );

  delete preserved.__proto__;
  delete preserved.constructor;
  delete preserved.prototype;
  delete preserved.version;
  delete preserved.category;
  delete preserved.supported_event_types;
  delete preserved.performance_choices;
  delete preserved.optional_addons;
  delete preserved.performance_details;

  const details =
    parsed.performance_details &&
    typeof parsed.performance_details ===
      "object"
      ? parsed.performance_details
      : {};

  const numberOrNull =
    field =>
      details[field] === "" ||
      details[field] == null
        ? null
        : Number(details[field]);

  const text =
    field =>
      String(
        details[field] || ""
      )
        .trim()
        .slice(0, 1000);

  const cleanedDetails = {
    base_duration_hours:
      numberOrNull(
        "base_duration_hours"
      ),

    performers_included:
      numberOrNull(
        "performers_included"
      ),

    main_performer_type:
      text(
        "main_performer_type"
      ),

    recommended_audience:
      text(
        "recommended_audience"
      ),

    minimum_performance_space:
      text(
        "minimum_performance_space"
      ),

    sound_microphone_requirement:
      text(
        "sound_microphone_requirement"
      ),

    venue_suitability:
      text(
        "venue_suitability"
      ),

    transportation_policy:
      text(
        "transportation_policy"
      ),

    out_of_area_charge:
      numberOrNull(
        "out_of_area_charge"
      ),

    overtime_rate:
      numberOrNull(
        "overtime_rate"
      )
  };

  if (
    [
      cleanedDetails
        .base_duration_hours,

      cleanedDetails
        .performers_included,

      cleanedDetails
        .out_of_area_charge,

      cleanedDetails
        .overtime_rate
    ].some(
      number =>
        number != null &&
        (
          !Number.isFinite(number) ||
          number < 0
        )
    )
  ) {
    throw new Error(
      "Performance details contain an invalid numeric value."
    );
  }

  return JSON.stringify({
    ...preserved,

    version: 1,

    category:
      "Clown / Magician",

    supported_event_types: [
      "Birthday"
    ],

    performance_choices: [],
    optional_addons: [],

    performance_details:
      cleanedDetails
  });
}

module.exports = {
  cleanCustomerOptionsSchema
};