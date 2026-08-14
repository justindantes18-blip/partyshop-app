const express = require("express");

const {
  dbQuery
} = require("../../../database/query");

const {
  normalizeDateOnly
} = require("../../../utils/shared/date-time");

const {
  safeJsonParse
} = require("../../../utils/shared/json");

const {
  saveCurrentSession,
  loadOptionalSessionUser
} = require("../../../middleware/auth");

const {
  logServerError
} = require("../../../utils/shared/logger");

const {
  AI_FEATURE_KEYS,
  resolveAiRequestActor
} = require("../../../services/ai/runtime/ai-request-attribution");

const {
  packageEventTypesFromRow,
  packageEventTypeDisplay,
  resolvePackageEventTypeLabel
} = require("../../../services/packages/package-event-compatibility");

function createCustomerChatbotRoutes({
  aiEnabled,
  aiChatLimiter,
  callOpenAI,
  extractJsonObjectFromText
}) {
  const router = express.Router();

  const CUSTOMER_CHAT_INTENTS = new Set([
  "faq",
  "payment_help",
  "package_search",
  "package_details",
  "service_search",
  "rental_search",
  "shop_item_search",
  "rental_availability",
  "budget_estimator",
  "custom_package_builder",
  "my_bookings",
  "my_orders",
  "my_balance",
  "my_receipts",
  "status_help",
  "compare_options",
  "fallback"
]);

const CUSTOMER_CHAT_MAX_CARDS = 6;
const CUSTOMER_CHAT_MAX_ACTIONS = 6;

function cleanCustomerChatText(
  value = "",
  maxLength = 500
) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanCustomerChatReply(
  value = "",
  maxLength = 4000
) {
  return String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim()
    .slice(0, maxLength);
}

function normalizeCustomerChatIntent(value = "") {
  const intent = String(value || "")
    .trim()
    .toLowerCase();

  return CUSTOMER_CHAT_INTENTS.has(intent)
    ? intent
    : "fallback";
}

function customerChatMoney(value) {
  return `₱${Number(value || 0).toLocaleString(
    "en-PH",
    {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }
  )}`;
}

function getCustomerChatMemory(req) {
  const stored = req.session?.customerChat;

  if (
    !stored ||
    typeof stored !== "object" ||
    Array.isArray(stored)
  ) {
    return {
      last_intent: "",
      selected_record_type: "",
      selected_record_id: null,
      selected_record_name: "",
      event_date: "",
      quantity: 1
    };
  }

  return {
    last_intent: normalizeCustomerChatIntent(
      stored.last_intent
    ),

    selected_record_type: cleanCustomerChatText(
      stored.selected_record_type,
      40
    ),

    selected_record_id:
      Number(stored.selected_record_id || 0) ||
      null,

    selected_record_name: cleanCustomerChatText(
      stored.selected_record_name,
      180
    ),

    event_date:
      normalizeDateOnly(stored.event_date) || "",

    quantity: Math.min(
      10000,
      Math.max(
        1,
        Number(stored.quantity || 1)
      )
    )
  };
}

async function saveCustomerChatMemory(
  req,
  updates = {}
) {
  const current = getCustomerChatMemory(req);

  req.session.customerChat = {
    ...current,
    ...updates,

    last_intent: normalizeCustomerChatIntent(
      updates.last_intent ??
        current.last_intent
    ),

    selected_record_type: cleanCustomerChatText(
      updates.selected_record_type ??
        current.selected_record_type,
      40
    ),

    selected_record_id:
      Number(
        updates.selected_record_id ??
          current.selected_record_id ??
          0
      ) || null,

    selected_record_name: cleanCustomerChatText(
      updates.selected_record_name ??
        current.selected_record_name,
      180
    ),

    event_date:
      normalizeDateOnly(
        updates.event_date ??
          current.event_date
      ) || "",

    quantity: Math.min(
      10000,
      Math.max(
        1,
        Number(
          updates.quantity ??
            current.quantity ??
            1
        )
      )
    )
  };

  await saveCurrentSession(req);

  return req.session.customerChat;
}

function extractCustomerChatDate(message = "") {
  const match = String(message || "").match(
    /\b\d{4}-\d{2}-\d{2}\b/
  );

  return normalizeDateOnly(match?.[0]) || "";
}

function extractCustomerChatQuantity(
  message = ""
) {
  const text = String(message || "");

  const match =
    text.match(
      /\b(\d{1,5})\s*(?:pcs?|pieces?|chairs?|tables?|units?|items?)\b/i
    ) ||
    text.match(
      /\b(?:qty|quantity)\s*(?:of|:)?\s*(\d{1,5})\b/i
    );

  return match
    ? Math.min(
        10000,
        Math.max(
          1,
          Number(match[1]) || 1
        )
      )
    : 1;
}

function extractCustomerChatRecordCode(
  message = ""
) {
  const match = String(message || "").match(
    /\b(?:BK|SO|RCPT)-[A-Z0-9-]+\b/i
  );

  return cleanCustomerChatText(
    match?.[0] || "",
    100
  ).toUpperCase();
}

function cleanCustomerChatSearchTerm(
  message = ""
) {
  return String(message || "")
    .toLowerCase()

    .replace(
      /\b(?:show|find|search|browse|give|tell|check|please|available|availability|do you have|what is|what are|what's|about|for me|are|is|on|the|package|packages|service|services|rental|rentals|shop item|shop items|product|products)\b/g,
      " "
    )

    .replace(
      /\b\d{4}-\d{2}-\d{2}\b/g,
      " "
    )

    .replace(
      /\b\d{1,5}\s*(?=(?:pcs?|pieces?|chairs?|tables?|units?|items?)\b)/g,
      ""
    )

    .replace(
      /\b\d{1,5}\s*(?:pax|guests?)\b/g,
      " "
    )

    .replace(
      /[^\p{L}\p{N}\s&/-]/gu,
      " "
    )

    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function classifyCustomerChatByRules(
  message = ""
) {
  const text = String(message || "")
    .toLowerCase();

  let intent = "fallback";

  if (
    /\bmy\s+(?:next\s+|latest\s+)?bookings?\b/.test(
      text
    )
  ) {
    intent = "my_bookings";
  } else if (
    /\bmy\s+(?:latest\s+)?orders?\b/.test(
      text
    )
  ) {
    intent = "my_orders";
  } else if (
    text.includes("my balance") ||
    text.includes("remaining balance") ||
    text.includes(
      "how much do i still owe"
    )
  ) {
    intent = "my_balance";
  } else if (
    text.includes("my receipt") ||
    text.includes("find my receipt") ||
    text.includes("latest receipt")
  ) {
    intent = "my_receipts";
  } else if (
    text.includes("budget estimator") ||
    text.includes("what budget should") ||
    text.includes("how much budget") ||
    text.includes(
      "budget should i prepare"
    )
  ) {
    intent = "budget_estimator";
  } else if (
    text.includes(
      "custom package builder"
    ) ||
    text.includes(
      "build a custom package"
    ) ||
    text.includes(
      "build using my budget"
    ) ||
    text.includes("make a package using")
  ) {
    intent = "custom_package_builder";
  } else if (
    text.includes("payment") ||
    text.includes("downpayment") ||
    text.includes("paymongo") ||
    text.includes("50%") ||
    text.includes("full payment")
  ) {
    intent = "payment_help";
  } else if (
    text.includes("what is included") ||
    text.includes("what's included") ||
    text.includes("package inclusions") ||
    text.includes("included in")
  ) {
    intent = "package_details";
  } else if (
    text.includes("compare") ||
    text.includes("difference between")
  ) {
    intent = "compare_options";
  } else if (
    text.includes("available on") ||
    text.includes("available for") ||
    text.includes("rental availability")
  ) {
    intent = "rental_availability";
  } else if (
    text.includes("rent") ||
    text.includes("chair") ||
    text.includes("table") ||
    text.includes("tent") ||
    text.includes("backdrop") ||
    text.includes("sound equipment") ||
    text.includes(
      "lighting equipment"
    )
  ) {
    intent = "rental_search";
  } else if (
    text.includes("souvenir") ||
    text.includes("balloon") ||
    text.includes("invitation") ||
    text.includes("party favor") ||
    text.includes("tableware") ||
    text.includes("shop item")
  ) {
    intent = "shop_item_search";
  } else if (
    text.includes("catering") ||
    text.includes("photography") ||
    text.includes("video") ||
    text.includes("emcee") ||
    text.includes("host") ||
    text.includes("clown") ||
    text.includes("magician") ||
    text.includes("sound operator") ||
    text.includes("light operator")
  ) {
    intent = "service_search";
  } else if (
    text.includes("package")
  ) {
    intent = "package_search";
  } else if (
    text.includes("status means") ||
    text.includes(
      "what does confirmed mean"
    ) ||
    text.includes(
      "what does pending mean"
    ) ||
    text.includes(
      "what does completed mean"
    )
  ) {
    intent = "status_help";
  } else if (
    text.includes("how to book") ||
    text.includes("where are you") ||
    text.includes("location") ||
    text.includes("contact") ||
    text.includes("how does checkout") ||
    text.includes("customize")
  ) {
    intent = "faq";
  }

  return {
    intent,

    query:
      cleanCustomerChatSearchTerm(
        message
      ),

    package_name: "",

    event_date:
      extractCustomerChatDate(message),

    quantity:
      extractCustomerChatQuantity(
        message
      ),

    record_code:
      extractCustomerChatRecordCode(
        message
      ),

    compare_names: []
  };
}

function validateCustomerChatClassification(
  value,
  fallback
) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  return {
    intent: normalizeCustomerChatIntent(
      value.intent
    ),

    query: cleanCustomerChatText(
      value.query || fallback.query,
      180
    ),

    package_name: cleanCustomerChatText(
      value.package_name,
      180
    ),

    event_date:
      normalizeDateOnly(value.event_date) ||
      fallback.event_date ||
      "",

    quantity: Math.min(
      10000,
      Math.max(
        1,
        Number(
          value.quantity ||
            fallback.quantity ||
            1
        )
      )
    ),

    record_code: cleanCustomerChatText(
      value.record_code ||
        fallback.record_code,
      100
    ).toUpperCase(),

    compare_names: Array.isArray(
      value.compare_names
    )
      ? value.compare_names
          .map(name =>
            cleanCustomerChatText(
              name,
              180
            )
          )
          .filter(Boolean)
          .slice(0, 3)
      : []
  };
}

async function classifyCustomerChat(
  message,
  memory,
  isLoggedIn,
  actor
) {
  const fallback =
    classifyCustomerChatByRules(message);

  /*
   * Clear and recognizable customer questions
   * do not need an OpenAI request.
   */
  if (fallback.intent !== "fallback") {
    return {
      ...fallback,
      ai_used: false
    };
  }

  if (
    !aiEnabled ||
    !process.env.OPENAI_API_KEY
  ) {
    return {
      ...fallback,
      ai_used: false
    };
  }

  const prompt = `
You classify customer questions for Yus Party Shop.

Return JSON only.

Allowed intents:
${[...CUSTOMER_CHAT_INTENTS].join("\n")}

Rules:
- "What budget should I prepare?" means budget_estimator.
- "Build something using my budget" means custom_package_builder.
- Questions about the customer's own booking, order, balance, or receipt use the matching my_ intent.
- Do not claim the customer is logged in.
- Extract an ISO event date only when present.
- Extract only information present in the customer's message.
- Never invent database IDs.

Required JSON:
{
  "intent": "fallback",
  "query": "",
  "package_name": "",
  "event_date": "",
  "quantity": 1,
  "record_code": "",
  "compare_names": []
}

Logged in as customer: ${
    isLoggedIn ? "yes" : "no"
}

Current limited context:
${JSON.stringify(memory)}

Customer message:
${message}
`;

  const firstRaw = await callOpenAI(
    prompt,
    {
      feature: AI_FEATURE_KEYS.CUSTOMER_CHATBOT_INTENT_CLASSIFICATION,
      actor,
      temperature: 0,
      max_output_tokens: 320
    }
  );

  let parsed = firstRaw
    ? safeJsonParse(
        extractJsonObjectFromText(
          firstRaw
        ),
        null
      )
    : null;

  let validated =
    validateCustomerChatClassification(
      parsed,
      fallback
    );

  /*
   * One controlled repair attempt for invalid
   * structured AI output.
   */
  if (!validated && firstRaw) {
    const repairRaw = await callOpenAI(
      `
Repair the following output into valid JSON.

Use exactly this schema:

{
  "intent": "fallback",
  "query": "",
  "package_name": "",
  "event_date": "",
  "quantity": 1,
  "record_code": "",
  "compare_names": []
}

Use only one of these intents:

${[...CUSTOMER_CHAT_INTENTS].join(
  "\n"
)}

Invalid output:

${firstRaw}

Return JSON only.
`,
      {
        feature: AI_FEATURE_KEYS.CUSTOMER_CHATBOT_INTENT_REPAIR,
        actor,
        temperature: 0,
        max_output_tokens: 220
      }
    );

    parsed = repairRaw
      ? safeJsonParse(
          extractJsonObjectFromText(
            repairRaw
          ),
          null
        )
      : null;

    validated =
      validateCustomerChatClassification(
        parsed,
        fallback
      );
  }

  return validated
    ? {
        ...validated,
        ai_used: true
      }
    : {
        ...fallback,
        ai_used: false
      };
}

// ============================================================
// CUSTOMER AI PARTY ASSISTANT — PART 2
// Safe response builders and trusted public catalogue queries.
// ============================================================

function createCustomerChatAction(
  type,
  label,
  extra = {}
) {
  const action = {
    type: cleanCustomerChatText(type, 60),
    label: cleanCustomerChatText(label, 100)
  };

  if (extra.target) {
    action.target = cleanCustomerChatText(
      extra.target,
      60
    );
  }

  const recordId = Number(extra.record_id || 0);

  if (
    Number.isInteger(recordId) &&
    recordId > 0
  ) {
    action.record_id = recordId;
  }

  if (extra.record_type) {
    action.record_type = cleanCustomerChatText(
      extra.record_type,
      40
    );
  }

  return action;
}

function createCustomerChatCard({
  type,
  id,
  title,
  subtitle = "",
  price = null,
  status = "",
  meta = []
} = {}) {
  const numericPrice = Number(price);

  return {
    type: cleanCustomerChatText(type, 40),

    id: Number(id || 0) || null,

    title: cleanCustomerChatText(
      title,
      180
    ),

    subtitle: cleanCustomerChatText(
      subtitle,
      700
    ),

    price:
      price === null ||
      price === undefined ||
      !Number.isFinite(numericPrice)
        ? null
        : numericPrice,

    status: cleanCustomerChatText(
      status,
      100
    ),

    meta: Array.isArray(meta)
      ? meta
          .map(value =>
            cleanCustomerChatText(
              value,
              220
            )
          )
          .filter(Boolean)
          .slice(0, 6)
      : []
  };
}

function sendCustomerChatResponse(
  res,
  {
    reply,
    intent,
    requiresLogin = false,
    cards = [],
    actions = [],
    context = {},
    aiUsed = false
  } = {}
) {
  return res.json({
    reply: cleanCustomerChatReply(reply),

    intent:
      normalizeCustomerChatIntent(intent),

    requires_login:
      Boolean(requiresLogin),

    cards: Array.isArray(cards)
      ? cards.slice(
          0,
          CUSTOMER_CHAT_MAX_CARDS
        )
      : [],

    actions: Array.isArray(actions)
      ? actions.slice(
          0,
          CUSTOMER_CHAT_MAX_ACTIONS
        )
      : [],

    context: {
      selected_record_type:
        cleanCustomerChatText(
          context.selected_record_type,
          40
        ),

      selected_record_id:
        Number(
          context.selected_record_id || 0
        ) || null
    },

    ai_used: Boolean(aiUsed)
  });
}

async function loadCustomerChatShopSettings() {
  const rows = await dbQuery(
    `SELECT
       shop_name,
       contact_email,
       phone,
       address
     FROM shop_settings
     ORDER BY id ASC
     LIMIT 1`
  );

  return rows[0] || {};
}

async function answerCustomerChatFaq(
  message = ""
) {
  const text = String(message || "")
    .toLowerCase();

  if (
    text.includes("payment") ||
    text.includes("downpayment") ||
    text.includes("paymongo") ||
    text.includes("50%") ||
    text.includes("full payment")
  ) {
    return [
      "Payments continue through PayMongo.",

      "Customers may choose Full Payment or 50% Downpayment when those options are available for the transaction.",

      "A payment is considered successful only after PartyShop receives and records the trusted payment confirmation."
    ].join("\n\n");
  }

  if (
    text.includes("how to book") ||
    text.includes("booking process") ||
    text.includes("how does checkout")
  ) {
    return [
      "Browse a Package, Service, Rental, or Shop Item and review its details.",

      "Complete any required event, menu, variant, quantity, delivery, or reference selections.",

      "Then continue through Review, Event Details or Delivery, and Payment."
    ].join("\n\n");
  }

  if (
    text.includes("custom package") ||
    text.includes("personalized package") ||
    text.includes("customize")
  ) {
    return "Use the Custom Package Builder when you already have a target budget and want Requested and Best-Fit Plans. You must log in before continuing a generated plan toward configuration and checkout.";
  }

  const settings =
    await loadCustomerChatShopSettings();

  if (
    text.includes("where") ||
    text.includes("location") ||
    text.includes("address")
  ) {
    return settings.address
      ? `${
          settings.shop_name ||
          "Yus Party Shop"
        } is located at ${settings.address}.`
      : "The shop address is not currently available. Please use the Contact information shown on the site.";
  }

  if (
    text.includes("contact") ||
    text.includes("phone") ||
    text.includes("email")
  ) {
    const contactDetails = [
      settings.phone
        ? `Phone: ${settings.phone}`
        : "",

      settings.contact_email
        ? `Email: ${settings.contact_email}`
        : ""
    ].filter(Boolean);

    return contactDetails.length
      ? contactDetails.join("\n")
      : "The shop contact details are not currently available.";
  }

  return "I can help you find Packages, Services, Rentals, and Shop Items, explain payment and checkout, or guide you to the Budget Estimator and Custom Package Builder.";
}

async function searchCustomerChatPackages(
  searchTerm = ""
) {
  const term = cleanCustomerChatText(
    searchTerm,
    180
  );

  const like =
    `%${term.toLowerCase()}%`;

  const isEventTypeSearch = Boolean(
    resolvePackageEventTypeLabel(
      term.replace(/\bpackages?\b/gi, " ")
    )
  );

  const rows = await dbQuery(
    `SELECT
       p.id,
       p.name,
       p.description,
       p.price,
       p.event_type,
       p.applies_to_all_events,
       package_events.event_types_text,
       p.min_pax,
       p.max_pax,
       p.is_customizable,
       p.image,
       p.status
     FROM packages p
     LEFT JOIN (
       SELECT
         package_id,
         GROUP_CONCAT(event_type ORDER BY event_type SEPARATOR '|||') AS event_types_text
       FROM package_event_types
       GROUP BY package_id
     ) package_events
       ON package_events.package_id = p.id
     WHERE LOWER(
       COALESCE(p.status, '')
     ) = 'active'
       AND (
         ? = ''
         OR LOWER(
           COALESCE(p.name, '')
         ) LIKE ?
         OR LOWER(
           COALESCE(p.description, '')
         ) LIKE ?
         OR LOWER(
           COALESCE(package_events.event_types_text, '')
         ) LIKE ?
         OR (? = 1 AND p.applies_to_all_events = 1)
       )
     ORDER BY
       p.price ASC,
       p.id DESC
     LIMIT ?`,
    [
      term,
      like,
      like,
      like,
      isEventTypeSearch ? 1 : 0,
      CUSTOMER_CHAT_MAX_CARDS
    ]
  );

  return (rows || []).map(row => ({
    ...row,
    applies_to_all_events:
      Number(row.applies_to_all_events || 0) === 1,
    event_types: packageEventTypesFromRow(row)
  }));
}

async function searchCustomerChatServices(
  searchTerm = ""
) {
  const term = cleanCustomerChatText(
    searchTerm,
    180
  );

  const like =
    `%${term.toLowerCase()}%`;

  return dbQuery(
    `SELECT
       id,
       service_name,
       category,
       description,
       price,
       price_unit,
       min_pax,
       max_pax,
       is_customizable,
       image,
       status
     FROM services
     WHERE LOWER(
       COALESCE(status, '')
     ) = 'active'
       AND (
         ? = ''
         OR LOWER(
           COALESCE(service_name, '')
         ) LIKE ?
         OR LOWER(
           COALESCE(category, '')
         ) LIKE ?
         OR LOWER(
           COALESCE(description, '')
         ) LIKE ?
       )
     ORDER BY
       price ASC,
       id DESC
     LIMIT ?`,
    [
      term,
      like,
      like,
      like,
      CUSTOMER_CHAT_MAX_CARDS
    ]
  );
}

async function searchCustomerChatInventory(
  searchTerm = "",
  itemTypes = []
) {
  const allowedTypes = [
    ...new Set(
      (
        Array.isArray(itemTypes)
          ? itemTypes
          : []
      )
        .map(value =>
          String(value || "")
            .trim()
            .toLowerCase()
        )
        .filter(value =>
          [
            "for_rent",
            "for_sale",
            "event_addon"
          ].includes(value)
        )
    )
  ];

  if (!allowedTypes.length) {
    return [];
  }

  const term = cleanCustomerChatText(
    searchTerm,
    180
  );

  const like =
    `%${term.toLowerCase()}%`;

  return dbQuery(
    `SELECT
       id,
       item_name,
       category,
       description,
       quantity,
       price,
       price_unit,
       pieces_per_pack,
       set_contents,
       capacity_per_set,
       item_type,
       is_customizable,
       customization_note,
       image,
       status
     FROM inventory
     WHERE COALESCE(is_visible, 1) = 1

       AND LOWER(
         COALESCE(status, '')
       ) NOT IN (
         'inactive',
         'deleted',
         'archived'
       )

       AND LOWER(
         COALESCE(item_type, '')
       ) IN (?)

       AND (
         ? = ''

         OR LOWER(
           COALESCE(item_name, '')
         ) LIKE ?

         OR LOWER(
           COALESCE(category, '')
         ) LIKE ?

         OR LOWER(
           COALESCE(description, '')
         ) LIKE ?
       )

     ORDER BY
       CASE
         WHEN LOWER(
           COALESCE(status, '')
         ) = 'out'
           OR COALESCE(quantity, 0) <= 0
         THEN 1
         ELSE 0
       END ASC,

       price ASC,
       id DESC

     LIMIT ?`,
    [
      allowedTypes,
      term,
      like,
      like,
      like,
      CUSTOMER_CHAT_MAX_CARDS
    ]
  );
}

async function loadCustomerChatPackageDetails({
  packageId = null,
  packageName = ""
} = {}) {
  const cleanId =
    Number(packageId || 0);

  const cleanName =
    cleanCustomerChatText(
      packageName,
      180
    );

  let packages = [];

  if (
    Number.isInteger(cleanId) &&
    cleanId > 0
  ) {
    packages = await dbQuery(
      `SELECT
         p.id,
         p.name,
         p.description,
         p.price,
         p.event_type,
         p.applies_to_all_events,
         package_events.event_types_text,
         p.min_pax,
         p.max_pax,
         p.is_customizable,
         p.image,
         p.status
       FROM packages p
       LEFT JOIN (
         SELECT
           package_id,
           GROUP_CONCAT(event_type ORDER BY event_type SEPARATOR '|||') AS event_types_text
         FROM package_event_types
         GROUP BY package_id
       ) package_events
         ON package_events.package_id = p.id
       WHERE p.id = ?
         AND LOWER(
           COALESCE(p.status, '')
         ) = 'active'
       LIMIT 1`,
      [cleanId]
    );
  } else if (cleanName) {
    packages = await dbQuery(
      `SELECT
         p.id,
         p.name,
         p.description,
         p.price,
         p.event_type,
         p.applies_to_all_events,
         package_events.event_types_text,
         p.min_pax,
         p.max_pax,
         p.is_customizable,
         p.image,
         p.status
       FROM packages p
       LEFT JOIN (
         SELECT
           package_id,
           GROUP_CONCAT(event_type ORDER BY event_type SEPARATOR '|||') AS event_types_text
         FROM package_event_types
         GROUP BY package_id
       ) package_events
         ON package_events.package_id = p.id
       WHERE LOWER(
         COALESCE(p.status, '')
       ) = 'active'

         AND (
           LOWER(
             COALESCE(p.name, '')
           ) = LOWER(?)

           OR LOWER(
             COALESCE(p.name, '')
           ) LIKE LOWER(?)
         )

       ORDER BY
         CASE
           WHEN LOWER(
             COALESCE(p.name, '')
           ) = LOWER(?)
           THEN 0
           ELSE 1
         END,

         p.id DESC

       LIMIT 1`,
      [
        cleanName,
        `%${cleanName}%`,
        cleanName
      ]
    );
  }

  if (!packages.length) {
    return null;
  }

  const packageRow = {
    ...packages[0],
    applies_to_all_events:
      Number(packages[0].applies_to_all_events || 0) === 1,
    event_types: packageEventTypesFromRow(packages[0])
  };

  const [
    serviceRows,
    itemRows
  ] = await Promise.all([
    dbQuery(
      `SELECT
         ps.id AS package_service_id,
         ps.service_id,

         COALESCE(
           NULLIF(s.service_name, ''),
           ps.service_name
         ) AS service_name,

         COALESCE(
           s.category,
           ''
         ) AS category,

         ps.qty,
         ps.unit,
         ps.is_included

       FROM package_services ps

       LEFT JOIN services s
         ON s.id = ps.service_id

       WHERE ps.package_id = ?

       ORDER BY ps.id ASC`,
      [packageRow.id]
    ),

    dbQuery(
      `SELECT
         pi.id AS package_item_id,
         pi.inventory_id,
         i.item_name,
         i.category,
         i.item_type,
         pi.qty_needed,
         pi.is_included,
         pi.is_priced_addon

       FROM package_items pi

       LEFT JOIN inventory i
         ON i.id = pi.inventory_id

       WHERE pi.package_id = ?

       ORDER BY pi.id ASC`,
      [packageRow.id]
    )
  ]);

  const services = (
    serviceRows || []
  ).map(row => ({
    ...row,

    qty: Number(
      row.qty || 0
    ),

    is_included:
      Number(
        row.is_included || 0
      ) === 1
  }));

  const items = (
    itemRows || []
  ).map(row => ({
    ...row,

    qty_needed: Number(
      row.qty_needed || 0
    ),

    is_included:
      Number(
        row.is_included || 0
      ) === 1,

    is_priced_addon:
      Number(
        row.is_priced_addon || 0
      ) === 1
  }));

  return {
    ...packageRow,

    included_services:
      services.filter(
        service =>
          service.is_included
      ),

    optional_services:
      services.filter(
        service =>
          !service.is_included
      ),

    included_items:
      items.filter(
        item =>
          item.is_included &&
          !item.is_priced_addon
      ),

    priced_addons:
      items.filter(
        item =>
          item.is_priced_addon
      ),

    optional_items:
      items.filter(
        item =>
          !item.is_included &&
          !item.is_priced_addon
      )
  };
}

// ============================================================
// CUSTOMER AI PARTY ASSISTANT — PART 3
// Customer-owned records, balances, receipts, statuses,
// and estimated Rental availability.
// ============================================================

const CUSTOMER_CHAT_BOOKING_STATUS_HELP =
  Object.freeze({
    awaiting_payment:
      "The booking was prepared, but its required payment has not been completed yet.",

    pending:
      "The booking is recorded and is waiting for the next confirmation or preparation step.",

    confirmed:
      "The required payment has been recorded and the booking is confirmed.",

    preparing:
      "PartyShop staff are preparing the booking requirements.",

    released:
      "The applicable Rental items have been released for the event.",

    completed:
      "The booking and its required event process have been completed.",

    cancelled:
      "The booking was cancelled and is no longer active.",

    canceled:
      "The booking was cancelled and is no longer active."
  });

const CUSTOMER_CHAT_PAYMENT_STATUS_HELP =
  Object.freeze({
    unpaid:
      "No successful payment has been recorded for this transaction.",

    awaiting_payment:
      "The payment process has not been completed yet.",

    pending:
      "The payment is waiting for trusted confirmation.",

    partial:
      "A partial payment has been recorded, but a remaining balance still exists.",

    partially_paid:
      "A partial payment has been recorded, but a remaining balance still exists.",

    paid:
      "The trusted payment record shows that the required amount has been paid.",

    failed:
      "The payment was not completed successfully.",

    cancelled:
      "The payment or transaction was cancelled.",

    canceled:
      "The payment or transaction was cancelled.",

    refunded:
      "The trusted transaction record shows that the payment was refunded."
  });

function explainCustomerChatStatus({
  status = "",
  paymentStatus = ""
} = {}) {
  const normalizedStatus =
    String(status || "")
      .trim()
      .toLowerCase();

  const normalizedPaymentStatus =
    String(paymentStatus || "")
      .trim()
      .toLowerCase();

  const statusExplanation =
    CUSTOMER_CHAT_BOOKING_STATUS_HELP[
      normalizedStatus
    ] || "";

  const paymentExplanation =
    CUSTOMER_CHAT_PAYMENT_STATUS_HELP[
      normalizedPaymentStatus
    ] || "";

  if (
    statusExplanation &&
    paymentExplanation
  ) {
    return [
      `Status: ${statusExplanation}`,
      `Payment: ${paymentExplanation}`
    ].join("\n");
  }

  if (statusExplanation) {
    return statusExplanation;
  }

  if (paymentExplanation) {
    return paymentExplanation;
  }

  return "The status is shown from the latest trusted PartyShop record. Open the related booking or order for complete details.";
}

function normalizeCustomerChatLimit(
  value,
  fallback = 5
) {
  const number = Number(value);

  if (
    !Number.isInteger(number) ||
    number < 1
  ) {
    return fallback;
  }

  return Math.min(
    CUSTOMER_CHAT_MAX_CARDS,
    number
  );
}

async function loadCustomerChatBookings({
  customerId,
  recordCode = "",
  limit = 5
} = {}) {
  const cleanCustomerId =
    Number(customerId || 0);

  if (
    !Number.isInteger(cleanCustomerId) ||
    cleanCustomerId <= 0
  ) {
    return [];
  }

  const cleanCode =
    cleanCustomerChatText(
      recordCode,
      100
    ).toUpperCase();

  const safeLimit =
    normalizeCustomerChatLimit(
      limit,
      5
    );

  const rows = await dbQuery(
    `SELECT
       b.id,
       b.booking_code,
       b.customer_id,
       b.event_type,

       DATE_FORMAT(
         b.event_date,
         '%Y-%m-%d'
       ) AS event_date,

       TIME_FORMAT(
         b.event_start_time,
         '%H:%i'
       ) AS event_start_time,

       DATE_FORMAT(
         COALESCE(
           b.event_end_date,
           b.event_date
         ),
         '%Y-%m-%d'
       ) AS event_end_date,

       b.guest_count,
       b.package_id,
       b.package_name,
       b.subtotal,
       b.amount,
       b.required_payment,
       b.amount_paid,
       b.paid_amount,
       b.balance,
       b.payment_option,
       b.payment_status,
       b.status,

       COALESCE(
         b.cancellation_status,
         'none'
       ) AS cancellation_status,

       DATE_FORMAT(
         b.created_at,
         '%Y-%m-%d %H:%i:%s'
       ) AS created_at

     FROM bookings b

     WHERE b.customer_id = ?

       AND LOWER(
         COALESCE(b.status, '')
       ) <> 'awaiting_payment'

       AND (
         ? = ''
         OR UPPER(
           COALESCE(
             b.booking_code,
             ''
           )
         ) = ?
       )

     ORDER BY
       CASE
         WHEN b.event_date >= CURDATE()
           AND LOWER(
             COALESCE(b.status, '')
           ) NOT IN (
             'cancelled',
             'canceled',
             'completed'
           )
         THEN 0
         ELSE 1
       END ASC,

       CASE
         WHEN b.event_date >= CURDATE()
         THEN b.event_date
         ELSE NULL
       END ASC,

       b.event_date DESC,
       b.id DESC

     LIMIT ?`,
    [
      cleanCustomerId,
      cleanCode,
      cleanCode,
      safeLimit
    ]
  );

  return (rows || []).map(row => {
    const subtotal = Number(
      row.subtotal ||
      row.amount ||
      0
    );

    const amountPaid = Number(
      row.amount_paid ||
      row.paid_amount ||
      0
    );

    const storedBalance =
      Number(row.balance);

    return {
      ...row,

      guest_count:
        Number(row.guest_count || 0),

      subtotal,

      amount:
        Number(
          row.amount ||
          row.subtotal ||
          0
        ),

      required_payment:
        Number(
          row.required_payment || 0
        ),

      amount_paid: amountPaid,

      paid_amount:
        Number(
          row.paid_amount ||
          row.amount_paid ||
          0
        ),

      balance:
        Number.isFinite(storedBalance)
          ? Math.max(
              0,
              storedBalance
            )
          : Math.max(
              0,
              subtotal - amountPaid
            ),

      status_explanation:
        explainCustomerChatStatus({
          status: row.status,
          paymentStatus:
            row.payment_status
        })
    };
  });
}

async function loadCustomerChatOrders({
  customerId,
  recordCode = "",
  limit = 5
} = {}) {
  const cleanCustomerId =
    Number(customerId || 0);

  if (
    !Number.isInteger(cleanCustomerId) ||
    cleanCustomerId <= 0
  ) {
    return [];
  }

  const cleanCode =
    cleanCustomerChatText(
      recordCode,
      100
    ).toUpperCase();

  const safeLimit =
    normalizeCustomerChatLimit(
      limit,
      5
    );

  const rows = await dbQuery(
    `SELECT
       so.id,
       so.order_code,
       so.customer_id,
       so.fulfillment_method,
       so.delivery_address,

       DATE_FORMAT(
         so.pickup_date,
         '%Y-%m-%d'
       ) AS pickup_date,

       TIME_FORMAT(
         so.pickup_time,
         '%H:%i'
       ) AS pickup_time,

       so.total_amount,
       so.amount_paid,
       so.payment_status,
       so.status,
       so.receipt_code,

       DATE_FORMAT(
         so.created_at,
         '%Y-%m-%d %H:%i:%s'
       ) AS created_at,

       DATE_FORMAT(
         so.paid_at,
         '%Y-%m-%d %H:%i:%s'
       ) AS paid_at,

       COALESCE(
         item_summary.item_count,
         0
       ) AS item_count,

       COALESCE(
         item_summary.items_text,
         ''
       ) AS items_text

     FROM sales_orders so

     LEFT JOIN (
       SELECT
         order_id,
         COUNT(*) AS item_count,

         GROUP_CONCAT(
           CONCAT(
             item_name,
             CASE
               WHEN
                 COALESCE(
                   selected_color,
                   ''
                 ) <> ''
                 OR
                 COALESCE(
                   selected_size,
                   ''
                 ) <> ''
               THEN CONCAT(
                 ' (',
                 COALESCE(
                   selected_color,
                   ''
                 ),
                 CASE
                   WHEN
                     COALESCE(
                       selected_color,
                       ''
                     ) <> ''
                     AND
                     COALESCE(
                       selected_size,
                       ''
                     ) <> ''
                   THEN ' / '
                   ELSE ''
                 END,
                 COALESCE(
                   selected_size,
                   ''
                 ),
                 ')'
               )
               ELSE ''
             END,
             ' x',
             qty
           )
           SEPARATOR ', '
         ) AS items_text

       FROM sales_order_items
       GROUP BY order_id
     ) item_summary
       ON item_summary.order_id = so.id

     WHERE so.customer_id = ?

       AND LOWER(
         COALESCE(so.status, '')
       ) <> 'awaiting_payment'

       AND (
         ? = ''

         OR UPPER(
           COALESCE(
             so.order_code,
             ''
           )
         ) = ?

         OR UPPER(
           COALESCE(
             so.receipt_code,
             ''
           )
         ) = ?
       )

     ORDER BY
       so.id DESC

     LIMIT ?`,
    [
      cleanCustomerId,
      cleanCode,
      cleanCode,
      cleanCode,
      safeLimit
    ]
  );

  return (rows || []).map(row => {
    const totalAmount =
      Number(row.total_amount || 0);

    const amountPaid =
      Number(row.amount_paid || 0);

    return {
      ...row,

      total_amount: totalAmount,

      amount_paid: amountPaid,

      balance: Math.max(
        0,
        totalAmount - amountPaid
      ),

      item_count:
        Number(row.item_count || 0),

      status_explanation:
        explainCustomerChatStatus({
          status: row.status,
          paymentStatus:
            row.payment_status
        })
    };
  });
}

async function loadCustomerChatBalanceSummary(
  customerId
) {
  const cleanCustomerId =
    Number(customerId || 0);

  if (
    !Number.isInteger(cleanCustomerId) ||
    cleanCustomerId <= 0
  ) {
    return {
      booking_balance: 0,
      order_balance: 0,
      combined_balance: 0,
      open_booking_count: 0,
      open_order_count: 0
    };
  }

  const [
    bookingRows,
    orderRows
  ] = await Promise.all([
    dbQuery(
      `SELECT
         COALESCE(
           SUM(
             GREATEST(
               COALESCE(
                 balance,
                 COALESCE(
                   subtotal,
                   amount,
                   0
                 ) -
                 COALESCE(
                   amount_paid,
                   paid_amount,
                   0
                 )
               ),
               0
             )
           ),
           0
         ) AS total_balance,

         SUM(
           CASE
             WHEN GREATEST(
               COALESCE(
                 balance,
                 COALESCE(
                   subtotal,
                   amount,
                   0
                 ) -
                 COALESCE(
                   amount_paid,
                   paid_amount,
                   0
                 )
               ),
               0
             ) > 0
             THEN 1
             ELSE 0
           END
         ) AS open_count

       FROM bookings

       WHERE customer_id = ?

         AND LOWER(
           COALESCE(status, '')
         ) NOT IN (
           'awaiting_payment',
           'cancelled',
           'canceled'
         )`,
      [cleanCustomerId]
    ),

    dbQuery(
      `SELECT
         COALESCE(
           SUM(
             GREATEST(
               COALESCE(
                 total_amount,
                 0
               ) -
               COALESCE(
                 amount_paid,
                 0
               ),
               0
             )
           ),
           0
         ) AS total_balance,

         SUM(
           CASE
             WHEN GREATEST(
               COALESCE(
                 total_amount,
                 0
               ) -
               COALESCE(
                 amount_paid,
                 0
               ),
               0
             ) > 0
             THEN 1
             ELSE 0
           END
         ) AS open_count

       FROM sales_orders

       WHERE customer_id = ?

         AND LOWER(
           COALESCE(status, '')
         ) NOT IN (
           'awaiting_payment',
           'cancelled',
           'canceled'
         )`,
      [cleanCustomerId]
    )
  ]);

  const bookingBalance = Number(
    bookingRows[0]?.total_balance || 0
  );

  const orderBalance = Number(
    orderRows[0]?.total_balance || 0
  );

  return {
    booking_balance:
      Math.max(0, bookingBalance),

    order_balance:
      Math.max(0, orderBalance),

    combined_balance:
      Math.max(
        0,
        bookingBalance + orderBalance
      ),

    open_booking_count:
      Number(
        bookingRows[0]?.open_count || 0
      ),

    open_order_count:
      Number(
        orderRows[0]?.open_count || 0
      )
  };
}

async function loadCustomerChatReceipts({
  customerId,
  recordCode = "",
  limit = 6
} = {}) {
  const cleanCustomerId =
    Number(customerId || 0);

  if (
    !Number.isInteger(cleanCustomerId) ||
    cleanCustomerId <= 0
  ) {
    return {
      booking_receipts: [],
      order_receipts: []
    };
  }

  const cleanCode =
    cleanCustomerChatText(
      recordCode,
      100
    ).toUpperCase();

  const safeLimit =
    normalizeCustomerChatLimit(
      limit,
      6
    );

  const [
    bookingReceiptRows,
    orderReceiptRows
  ] = await Promise.all([
    dbQuery(
      `SELECT
         transaction_id,
         receipt_no,
         booking_id,
         booking_code,
         customer_id,
         event_type,

         DATE_FORMAT(
           event_date,
           '%Y-%m-%d'
         ) AS event_date,

         package_name,
         payment_type,
         total_amount,
         amount_paid,
         balance_after,
         payment_method,
         payment_status,

         DATE_FORMAT(
           paid_at,
           '%Y-%m-%d %H:%i:%s'
         ) AS paid_at

       FROM v_customer_receipts

       WHERE customer_id = ?

         AND (
           ? = ''

           OR UPPER(
             COALESCE(
               booking_code,
               ''
             )
           ) = ?

           OR UPPER(
             COALESCE(
               receipt_no,
               ''
             )
           ) = ?
         )

       ORDER BY
         transaction_id DESC

       LIMIT ?`,
      [
        cleanCustomerId,
        cleanCode,
        cleanCode,
        cleanCode,
        safeLimit
      ]
    ),

    dbQuery(
      `SELECT
         id AS order_id,
         order_code,
         customer_id,
         fulfillment_method,
         total_amount,
         amount_paid,
         payment_status,
         status,
         receipt_code,

         DATE_FORMAT(
           paid_at,
           '%Y-%m-%d %H:%i:%s'
         ) AS paid_at

       FROM sales_orders

       WHERE customer_id = ?

         AND COALESCE(
           receipt_code,
           ''
         ) <> ''

         AND LOWER(
           COALESCE(status, '')
         ) <> 'awaiting_payment'

         AND (
           ? = ''

           OR UPPER(
             COALESCE(
               order_code,
               ''
             )
           ) = ?

           OR UPPER(
             COALESCE(
               receipt_code,
               ''
             )
           ) = ?
         )

       ORDER BY
         id DESC

       LIMIT ?`,
      [
        cleanCustomerId,
        cleanCode,
        cleanCode,
        cleanCode,
        safeLimit
      ]
    )
  ]);

  return {
    booking_receipts:
      (bookingReceiptRows || []).map(
        receipt => ({
          ...receipt,

          total_amount: Number(
            receipt.total_amount || 0
          ),

          amount_paid: Number(
            receipt.amount_paid || 0
          ),

          balance_after: Number(
            receipt.balance_after || 0
          )
        })
      ),

    order_receipts:
      (orderReceiptRows || []).map(
        receipt => ({
          ...receipt,

          total_amount: Number(
            receipt.total_amount || 0
          ),

          amount_paid: Number(
            receipt.amount_paid || 0
          ),

          balance: Math.max(
            0,
            Number(
              receipt.total_amount || 0
            ) -
            Number(
              receipt.amount_paid || 0
            )
          )
        })
      )
  };
}

async function getCustomerChatRentalAvailability({
  inventoryId,
  eventDate,
  eventEndDate = "",
  requestedQuantity = 1
} = {}) {
  const cleanInventoryId =
    Number(inventoryId || 0);

  const startDate =
    normalizeDateOnly(eventDate);

  const endDate =
    normalizeDateOnly(eventEndDate) ||
    startDate;

  const parsedRequestedQuantity =
    Number(requestedQuantity);

  const quantity =
    Number.isFinite(parsedRequestedQuantity)
      ? Math.min(
          10000,
          Math.max(
            1,
            Math.floor(parsedRequestedQuantity)
          )
        )
      : 1;

  if (
    !Number.isInteger(cleanInventoryId) ||
    cleanInventoryId <= 0
  ) {
    throw Object.assign(
      new Error(
        "A valid Rental item is required."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (!startDate || !endDate) {
    throw Object.assign(
      new Error(
        "A valid event date is required."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (endDate < startDate) {
    throw Object.assign(
      new Error(
        "The event end date cannot be earlier than the event date."
      ),
      {
        statusCode: 400
      }
    );
  }

  const inventoryRows = await dbQuery(
    `SELECT
       id,
       item_name,
       category,
       description,
       quantity,

       COALESCE(
         damaged_quantity,
         0
       ) AS damaged_quantity,

       COALESCE(
         lost_quantity,
         0
       ) AS lost_quantity,

       price,
       price_unit,
       item_type,
       status,
       is_visible

     FROM inventory

     WHERE id = ?

       AND COALESCE(
         is_visible,
         1
       ) = 1

       AND LOWER(
         COALESCE(item_type, '')
       ) IN (
         'for_rent',
         'event_addon'
       )

       AND LOWER(
         COALESCE(status, '')
       ) NOT IN (
         'inactive',
         'deleted',
         'archived',
         'out',
         'unavailable'
       )

     LIMIT 1`,
    [cleanInventoryId]
  );

  if (!inventoryRows.length) {
    throw Object.assign(
      new Error(
        "The selected Rental is not currently available to customers."
      ),
      {
        statusCode: 404
      }
    );
  }

  const rental =
    inventoryRows[0];

  const reservedRows = await dbQuery(
    `SELECT
       COALESCE(
         SUM(
           GREATEST(
             0,
             COALESCE(bi.qty, 0)
             - COALESCE(
                 bi.qty_returned,
                 0
               )
             - COALESCE(
                 bi.qty_damaged,
                 0
               )
             - COALESCE(
                 bi.qty_lost,
                 0
               )
           )
         ),
         0
       ) AS reserved_quantity

     FROM booking_items bi

     INNER JOIN bookings b
       ON b.id = bi.booking_id

     WHERE bi.inventory_id = ?

       AND LOWER(
         COALESCE(b.status, '')
       ) NOT IN (
         'awaiting_payment',
         'cancelled',
         'canceled',
         'completed'
       )

       AND DATE(b.event_date) <= ?

       AND DATE(
         COALESCE(
           b.event_end_date,
           b.event_date
         )
       ) >= ?`,
    [
      cleanInventoryId,
      endDate,
      startDate
    ]
  );

  const totalQuantity = Math.max(
    0,
    Number(rental.quantity || 0)
  );

  const damagedQuantity = Math.max(
    0,
    Number(
      rental.damaged_quantity || 0
    )
  );

  const lostQuantity = Math.max(
    0,
    Number(
      rental.lost_quantity || 0
    )
  );

  const unavailableQuantity = Math.min(
    totalQuantity,
    damagedQuantity +
      lostQuantity
  );

  const reservedQuantity = Math.max(
    0,
    Number(
      reservedRows[0]
        ?.reserved_quantity || 0
    )
  );

  const availableQuantity = Math.max(
    0,
    totalQuantity -
      unavailableQuantity -
      reservedQuantity
  );

  return {
    rental: {
      ...rental,

      quantity:
        totalQuantity,

      damaged_quantity:
        damagedQuantity,

      lost_quantity:
        lostQuantity,

      price:
        Number(rental.price || 0)
    },

    event_date:
      startDate,

    event_end_date:
      endDate,

    requested_quantity:
      quantity,

    total_quantity:
      totalQuantity,

    reserved_quantity:
      reservedQuantity,

    damaged_quantity:
      damagedQuantity,

    lost_quantity:
      lostQuantity,

    unavailable_quantity:
      unavailableQuantity,

    available_quantity:
      availableQuantity,

    is_available:
      availableQuantity >= quantity,

    availability_label:
      availableQuantity >= quantity
        ? "Estimated available"
        : availableQuantity > 0
          ? "Limited estimated availability"
          : "No estimated availability",

    notice:
      "This is an estimated availability result. Final availability is checked again during booking and checkout."
  };
}

// ============================================================
// CUSTOMER AI PARTY ASSISTANT — PART 4
// Intent routing and read-only API endpoints.
// ============================================================

function getAuthenticatedCustomerForChat(req) {
  const user = req.authUser;

  return String(user?.role || "")
    .trim()
    .toLowerCase() === "customer"
    ? user
    : null;
}

function customerChatHasExplicitQuantity(
  message = ""
) {
  return (
    /\b\d{1,5}\s*(?:pcs?|pieces?|chairs?|tables?|units?|items?)\b/i.test(
      message
    ) ||
    /\b(?:qty|quantity)\s*(?:of|:)?\s*\d{1,5}\b/i.test(
      message
    )
  );
}

function cleanCustomerChatPackageLookup(
  value = ""
) {
  return cleanCustomerChatText(
    value,
    180
  )
    .replace(
      /\b(?:what|which|is|are|was|were|included|includes|inclusion|inclusions|inside|under|in|of|for|please|tell|show|details|detail)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function packageChatCards(rows = []) {
  return rows.map(pkg =>
    createCustomerChatCard({
      type: "package",
      id: pkg.id,
      title: pkg.name,
      subtitle: pkg.description,
      price: pkg.price,
      status: "Active",

      meta: [
        packageEventTypeDisplay(pkg),

        pkg.min_pax || pkg.max_pax
          ? `${Number(
              pkg.min_pax || 0
            )}–${Number(
              pkg.max_pax || 0
            )} pax`
          : "",

        Number(
          pkg.is_customizable || 0
        ) === 1
          ? "Customizable"
          : ""
      ]
    })
  );
}

function serviceChatCards(rows = []) {
  return rows.map(service =>
    createCustomerChatCard({
      type: "service",
      id: service.id,
      title: service.service_name,
      subtitle: service.description,
      price: service.price,
      status: "Active",

      meta: [
        service.category || "",
        service.price_unit || "",

        service.min_pax ||
        service.max_pax
          ? `${Number(
              service.min_pax || 0
            )}–${Number(
              service.max_pax || 0
            )} pax`
          : ""
      ]
    })
  );
}

function inventoryChatCards(
  rows = [],
  isRental = false
) {
  return rows.map(item =>
    createCustomerChatCard({
      type: isRental
        ? "rental"
        : "shop_item",

      id: item.id,
      title: item.item_name,
      subtitle: item.description,
      price: item.price,

      status:
        Number(item.quantity || 0) > 0
          ? "Available for review"
          : "Currently unavailable",

      meta: [
        item.category || "",
        item.price_unit || "",

        isRental
          ? "Final availability depends on the event date"
          : `${Number(
              item.quantity || 0
            )} currently listed`
      ]
    })
  );
}

function bookingChatCards(rows = []) {
  return rows.map(booking =>
    createCustomerChatCard({
      type: "booking",
      id: booking.id,

      title:
        booking.package_name ||
        booking.event_type ||
        "Event Booking",

      subtitle:
        booking.booking_code,

      status:
        booking.status,

      meta: [
        booking.event_date || "",

        `Payment: ${
          booking.payment_status ||
          "unpaid"
        }`,

        `Balance: ${customerChatMoney(
          booking.balance
        )}`
      ]
    })
  );
}

function orderChatCards(rows = []) {
  return rows.map(order =>
    createCustomerChatCard({
      type: "order",
      id: order.id,
      title: order.order_code,

      subtitle:
        order.items_text ||
        order.fulfillment_method ||
        "Shop Item order",

      price:
        order.total_amount,

      status:
        order.status,

      meta: [
        `Payment: ${
          order.payment_status ||
          "unpaid"
        }`,

        `Paid: ${customerChatMoney(
          order.amount_paid
        )}`,

        `Balance: ${customerChatMoney(
          order.balance
        )}`
      ]
    })
  );
}

function explainCustomerChatStatusQuestion(
  message = ""
) {
  const text = String(message || "")
    .trim()
    .toLowerCase();

  const bookingStatus = Object.keys(
    CUSTOMER_CHAT_BOOKING_STATUS_HELP
  ).find(status =>
    text.includes(
      status.replaceAll("_", " ")
    )
  );

  if (bookingStatus) {
    return explainCustomerChatStatus({
      status: bookingStatus
    });
  }

  const paymentStatus = Object.keys(
    CUSTOMER_CHAT_PAYMENT_STATUS_HELP
  ).find(status =>
    text.includes(
      status.replaceAll("_", " ")
    )
  );

  if (paymentStatus) {
    return explainCustomerChatStatus({
      paymentStatus
    });
  }

  return "Tell me the exact booking or payment status shown on your record, such as pending, confirmed, partial, paid, completed, or cancelled.";
}

function sendCustomerChatLoginRequired(
  res,
  {
    intent,
    context,
    aiUsed = false
  } = {}
) {
  return sendCustomerChatResponse(
    res,
    {
      intent,
      requiresLogin: true,

      reply:
        "Please log in to view your own bookings, orders, balances, or receipts.",

      actions: [
        createCustomerChatAction(
          "login",
          "Log In"
        )
      ],

      context,
      aiUsed
    }
  );
}

router.post(
  "/chatbot/query",

  aiChatLimiter,
  loadOptionalSessionUser,

  async (req, res) => {
    try {
      /*
       * The following browser fields are
       * intentionally ignored:
       *
       * req.body.userId
       * req.body.customerName
       * req.body.sessionId
       *
       * Customer identity comes only from
       * the validated server session.
       */

      const message =
        cleanCustomerChatText(
          req.body?.message,
          1200
        );

      if (!message) {
        return res.status(400).json({
          message:
            "Enter a message for the assistant."
        });
      }

      const customer =
        getAuthenticatedCustomerForChat(
          req
        );

      const customerId =
        Number(customer?.id || 0) ||
        null;

      const memory =
        getCustomerChatMemory(req);

      const actor =
        resolveAiRequestActor(req);

      const extraction =
        await classifyCustomerChat(
          message,
          memory,
          Boolean(customerId),
          actor
        );

      const intent =
        normalizeCustomerChatIntent(
          extraction.intent
        );

      const eventDate =
        extraction.event_date ||
        memory.event_date ||
        "";

      const quantity =
        customerChatHasExplicitQuantity(
          message
        )
          ? extraction.quantity
          : memory.quantity || 1;

      let context =
        await saveCustomerChatMemory(
          req,
          {
            last_intent: intent,
            event_date: eventDate,
            quantity
          }
        );

      const searchTerm =
        cleanCustomerChatText(
          extraction.query,
          180
        );

      const recordCode =
        cleanCustomerChatText(
          extraction.record_code,
          100
        ).toUpperCase();

      const aiUsed =
        extraction.ai_used;

      if (intent === "faq") {
        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply:
              await answerCustomerChatFaq(
                message
              ),

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "payment_help"
      ) {
        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: [
              "Payments continue through PayMongo.",

              "PartyShop supports Full Payment and 50% Downpayment when available for the transaction.",

              "A payment is treated as successful only after the trusted PartyShop payment record confirms it."
            ].join("\n\n"),

            actions: customerId
              ? [
                  createCustomerChatAction(
                    "navigate",
                    "Open My Bookings",
                    {
                      target:
                        "bookings"
                    }
                  )
                ]
              : [
                  createCustomerChatAction(
                    "login",
                    "Log In"
                  )
                ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent ===
        "budget_estimator"
      ) {
        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply:
              "Use the Budget Estimator to estimate how much budget you may need before choosing a Package or building a custom plan.",

            actions: [
              createCustomerChatAction(
                "open_budget_estimator",
                "Open Budget Estimator"
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent ===
        "custom_package_builder"
      ) {
        return sendCustomerChatResponse(
          res,
          {
            intent,

            requiresLogin:
              !customerId,

            reply: customerId
              ? "Use the Custom Package Builder when you already have a target budget and want Requested and Best-Fit Plans that can continue to configuration and checkout."
              : "Please log in to use the checkout-ready Custom Package Builder.",

            actions: customerId
              ? [
                  createCustomerChatAction(
                    "open_custom_package_builder",
                    "Open Custom Package Builder"
                  )
                ]
              : [
                  createCustomerChatAction(
                    "login",
                    "Log In"
                  )
                ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "package_search"
      ) {
        const rows =
          await searchCustomerChatPackages(
            searchTerm
          );

        const cards =
          packageChatCards(rows);

        if (rows.length === 1) {
          context =
            await saveCustomerChatMemory(
              req,
              {
                selected_record_type:
                  "package",

                selected_record_id:
                  rows[0].id,

                selected_record_name:
                  rows[0].name
              }
            );
        }

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: cards.length
              ? `I found ${cards.length} active Package option(s).`
              : "I could not find a matching active Package.",

            cards,

            actions: [
              createCustomerChatAction(
                "navigate",
                "View Packages",
                {
                  target:
                    "packages"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent ===
        "package_details"
      ) {
        const lookupName =
          cleanCustomerChatPackageLookup(
            extraction.package_name ||
              searchTerm
          );

        const useRememberedPackage =
          !lookupName &&
          memory.selected_record_type ===
            "package";

        const details =
          await loadCustomerChatPackageDetails(
            {
              packageId:
                useRememberedPackage
                  ? memory.selected_record_id
                  : null,

              packageName:
                lookupName ||
                (
                  useRememberedPackage
                    ? memory.selected_record_name
                    : ""
                )
            }
          );

        if (!details) {
          return sendCustomerChatResponse(
            res,
            {
              intent,

              reply:
                "Please provide the Package name so I can check its current inclusions.",

              actions: [
                createCustomerChatAction(
                  "navigate",
                  "Browse Packages",
                  {
                    target:
                      "packages"
                  }
                )
              ],

              context,
              aiUsed
            }
          );
        }

        const includedServices =
          details.included_services.map(
            row =>
              `${row.service_name}${
                Number(row.qty || 0) > 1
                  ? ` ×${Number(
                      row.qty
                    )}`
                  : ""
              }`
          );

        const includedItems =
          details.included_items.map(
            row =>
              `${row.item_name} ×${Number(
                row.qty_needed || 1
              )}`
          );

        const pricedAddons =
          details.priced_addons.map(
            row =>
              `${row.item_name} ×${Number(
                row.qty_needed || 1
              )}`
          );

        const optionalItems =
          details.optional_items.map(
            row => row.item_name
          );

        context =
          await saveCustomerChatMemory(
            req,
            {
              selected_record_type:
                "package",

              selected_record_id:
                details.id,

              selected_record_name:
                details.name
            }
          );

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: [
              `${details.name} costs ${customerChatMoney(
                details.price
              )}.`,

              includedServices.length
                ? `Included Services:\n• ${includedServices.join(
                    "\n• "
                  )}`
                : "",

              includedItems.length
                ? `Included Rentals or Shop Items:\n• ${includedItems.join(
                    "\n• "
                  )}`
                : "",

              pricedAddons.length
                ? `Additional-charge items:\n• ${pricedAddons.join(
                    "\n• "
                  )}`
                : "",

              optionalItems.length
                ? `Optional items:\n• ${optionalItems.join(
                    "\n• "
                  )}`
                : ""
            ]
              .filter(Boolean)
              .join("\n\n"),

            cards: [
              createCustomerChatCard({
                type: "package",
                id: details.id,
                title: details.name,

                subtitle:
                  details.description,

                price:
                  details.price,

                status:
                  "Active",

                meta: [
                  details.event_type ||
                    "",

                  Number(
                    details.is_customizable ||
                      0
                  ) === 1
                    ? "Customizable"
                    : ""
                ]
              })
            ],

            actions: [
              createCustomerChatAction(
                "navigate",
                "View Packages",
                {
                  target:
                    "packages"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "service_search"
      ) {
        const rows =
          await searchCustomerChatServices(
            searchTerm
          );

        const cards =
          serviceChatCards(rows);

        if (rows.length === 1) {
          context =
            await saveCustomerChatMemory(
              req,
              {
                selected_record_type:
                  "service",

                selected_record_id:
                  rows[0].id,

                selected_record_name:
                  rows[0]
                    .service_name
              }
            );
        }

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: cards.length
              ? `I found ${cards.length} matching active Service option(s).`
              : "I could not find a matching active Service.",

            cards,

            actions: [
              createCustomerChatAction(
                "navigate",
                "View Services",
                {
                  target:
                    "services"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "rental_search" ||
        intent ===
          "shop_item_search"
      ) {
        const isRental =
          intent === "rental_search";

        const rows =
          await searchCustomerChatInventory(
            searchTerm,

            isRental
              ? [
                  "for_rent",
                  "event_addon"
                ]
              : ["for_sale"]
          );

        const cards =
          inventoryChatCards(
            rows,
            isRental
          );

        if (rows.length === 1) {
          context =
            await saveCustomerChatMemory(
              req,
              {
                selected_record_type:
                  isRental
                    ? "rental"
                    : "shop_item",

                selected_record_id:
                  rows[0].id,

                selected_record_name:
                  rows[0].item_name
              }
            );
        }

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: cards.length
              ? `I found ${cards.length} matching ${
                  isRental
                    ? "Rental"
                    : "Shop Item"
                } option(s).`
              : `I could not find a matching ${
                  isRental
                    ? "Rental"
                    : "Shop Item"
                }.`,

            cards,

            actions: [
              createCustomerChatAction(
                "navigate",

                isRental
                  ? "View Rentals"
                  : "View Shop Items",

                {
                  target:
                    isRental
                      ? "rentals"
                      : "products"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent ===
        "rental_availability"
      ) {
        if (!eventDate) {
          return sendCustomerChatResponse(
            res,
            {
              intent,

              reply:
                "Please include the event date in YYYY-MM-DD format, the Rental name, and the quantity you need.",

              context,
              aiUsed
            }
          );
        }

        let inventoryId = null;

        if (
          !searchTerm &&
          memory.selected_record_type ===
            "rental" &&
          memory.selected_record_id
        ) {
          inventoryId =
            memory.selected_record_id;
        } else {
          const rows =
            await searchCustomerChatInventory(
              searchTerm,

              [
                "for_rent",
                "event_addon"
              ]
            );

          inventoryId =
            Number(
              rows[0]?.id || 0
            ) || null;
        }

        if (!inventoryId) {
          return sendCustomerChatResponse(
            res,
            {
              intent,

              reply:
                "I could not find a matching visible Rental.",

              actions: [
                createCustomerChatAction(
                  "navigate",
                  "Browse Rentals",
                  {
                    target:
                      "rentals"
                  }
                )
              ],

              context,
              aiUsed
            }
          );
        }

        const availability =
          await getCustomerChatRentalAvailability(
            {
              inventoryId,
              eventDate,

              requestedQuantity:
                quantity
            }
          );

        const rental =
          availability.rental;

        context =
          await saveCustomerChatMemory(
            req,
            {
              selected_record_type:
                "rental",

              selected_record_id:
                rental.id,

              selected_record_name:
                rental.item_name,

              event_date:
                availability.event_date,

              quantity:
                availability.requested_quantity
            }
          );

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply:
              availability.is_available
                ? `${rental.item_name} has an estimated ${availability.available_quantity} unit(s) available on ${availability.event_date}. The requested quantity of ${availability.requested_quantity} appears available.\n\n${availability.notice}`
                : `${rental.item_name} has an estimated ${availability.available_quantity} unit(s) available on ${availability.event_date}, below the requested quantity of ${availability.requested_quantity}.\n\n${availability.notice}`,

            cards: [
              createCustomerChatCard({
                type: "rental",
                id: rental.id,

                title:
                  rental.item_name,

                subtitle:
                  rental.description,

                price:
                  rental.price,

                status:
                  availability.availability_label,

                meta: [
                  `Requested: ${availability.requested_quantity}`,

                  `Estimated available: ${availability.available_quantity}`,

                  `Event date: ${availability.event_date}`
                ]
              })
            ],

            actions: [
              createCustomerChatAction(
                "navigate",
                "View Rentals",
                {
                  target:
                    "rentals"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "my_bookings"
      ) {
        if (!customerId) {
          return sendCustomerChatLoginRequired(
            res,
            {
              intent,
              context,
              aiUsed
            }
          );
        }

        const rows =
          await loadCustomerChatBookings(
            {
              customerId,
              recordCode,
              limit: 5
            }
          );

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: rows.length
              ? `I found ${rows.length} booking record(s) belonging to your account.`
              : "I could not find a matching booking belonging to your account.",

            cards:
              bookingChatCards(rows),

            actions: [
              createCustomerChatAction(
                "navigate",
                "Open My Bookings",
                {
                  target:
                    "bookings"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "my_orders"
      ) {
        if (!customerId) {
          return sendCustomerChatLoginRequired(
            res,
            {
              intent,
              context,
              aiUsed
            }
          );
        }

        const rows =
          await loadCustomerChatOrders(
            {
              customerId,
              recordCode,
              limit: 5
            }
          );

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: rows.length
              ? `I found ${rows.length} order record(s) belonging to your account.`
              : "I could not find a matching order belonging to your account.",

            cards:
              orderChatCards(rows),

            actions: [
              createCustomerChatAction(
                "navigate",
                "Open My Orders",
                {
                  target:
                    "orders"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "my_balance"
      ) {
        if (!customerId) {
          return sendCustomerChatLoginRequired(
            res,
            {
              intent,
              context,
              aiUsed
            }
          );
        }

        const summary =
          await loadCustomerChatBalanceSummary(
            customerId
          );

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: [
              `Booking balance: ${customerChatMoney(
                summary.booking_balance
              )}`,

              `Shop Item order balance: ${customerChatMoney(
                summary.order_balance
              )}`,

              `Combined remaining balance: ${customerChatMoney(
                summary.combined_balance
              )}`
            ].join("\n"),

            actions: [
              createCustomerChatAction(
                "navigate",
                "Open My Bookings",
                {
                  target:
                    "bookings"
                }
              ),

              createCustomerChatAction(
                "navigate",
                "Open My Orders",
                {
                  target:
                    "orders"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "my_receipts"
      ) {
        if (!customerId) {
          return sendCustomerChatLoginRequired(
            res,
            {
              intent,
              context,
              aiUsed
            }
          );
        }

        const receipts =
          await loadCustomerChatReceipts(
            {
              customerId,
              recordCode,
              limit: 6
            }
          );

        const cards = [
          ...receipts.booking_receipts.map(
            receipt =>
              createCustomerChatCard({
                type:
                  "booking_receipt",

                id:
                  receipt.booking_id,

                title:
                  receipt.receipt_no ||
                  receipt.booking_code,

                subtitle:
                  receipt.package_name ||
                  receipt.event_type ||
                  "Booking receipt",

                price:
                  receipt.total_amount,

                status:
                  receipt.payment_status,

                meta: [
                  receipt.event_date ||
                    "",

                  `Paid: ${customerChatMoney(
                    receipt.amount_paid
                  )}`,

                  `Balance after: ${customerChatMoney(
                    receipt.balance_after
                  )}`
                ]
              })
          ),

          ...receipts.order_receipts.map(
            receipt =>
              createCustomerChatCard({
                type:
                  "order_receipt",

                id:
                  receipt.order_id,

                title:
                  receipt.receipt_code ||
                  receipt.order_code,

                subtitle:
                  receipt.order_code,

                price:
                  receipt.total_amount,

                status:
                  receipt.payment_status ||
                  receipt.status,

                meta: [
                  receipt.paid_at ||
                    "",

                  `Paid: ${customerChatMoney(
                    receipt.amount_paid
                  )}`,

                  `Balance: ${customerChatMoney(
                    receipt.balance
                  )}`
                ]
              })
          )
        ].slice(
          0,
          CUSTOMER_CHAT_MAX_CARDS
        );

        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply: cards.length
              ? "Your booking receipts are available from My Bookings, while Shop Item receipts are available from My Orders."
              : "I could not find a receipt record belonging to your account.",

            cards,

            actions: [
              createCustomerChatAction(
                "navigate",
                "Booking Receipts",
                {
                  target:
                    "bookings"
                }
              ),

              createCustomerChatAction(
                "navigate",
                "Order Receipts",
                {
                  target:
                    "orders"
                }
              )
            ],

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "status_help"
      ) {
        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply:
              explainCustomerChatStatusQuestion(
                message
              ),

            context,
            aiUsed
          }
        );
      }

      if (
        intent === "compare_options"
      ) {
        return sendCustomerChatResponse(
          res,
          {
            intent,

            reply:
              "Please provide the exact names of two Packages, Services, Rentals, or Shop Items. I will compare only trusted current details such as price, capacity, and inclusions.",

            context,
            aiUsed
          }
        );
      }

      let fallbackReply =
        "I can help you find Packages, Services, Rentals, and Shop Items, explain payment options, or guide you to the Budget Estimator and Custom Package Builder.";

      if (
        aiEnabled &&
        process.env.OPENAI_API_KEY
      ) {
        const generated =
          await callOpenAI(
            `You are Yus Party Shop's customer assistant. Reply briefly. Do not invent records, prices, stock, availability, payment status, policies, or actions. Explain only that you can help with public catalogue search, payment guidance, Budget Estimator guidance, Custom Package Builder guidance, and the logged-in customer's own bookings, orders, balances, and receipts.

Customer message:
${message}`,
            {
              feature: AI_FEATURE_KEYS.CUSTOMER_CHATBOT_RESPONSE,
              actor,
              temperature: 0.2,
              max_output_tokens: 180
            }
          );

        if (generated) {
          fallbackReply = generated;
        }
      }

      return sendCustomerChatResponse(
        res,
        {
          intent: "fallback",
          reply: fallbackReply,
          context,
          aiUsed
        }
      );
    } catch (error) {
      logServerError(
        "serve customer chatbot",
        error
      );

      const statusCode =
        Number(error?.statusCode);

      if (
        Number.isInteger(statusCode) &&
        statusCode >= 400 &&
        statusCode < 500
      ) {
        return res
          .status(statusCode)
          .json({
            message:
              cleanCustomerChatReply(
                error.message,
                500
              ) ||
              "Unable to complete that request."
          });
      }

      return res.status(500).json({
        message:
          "The assistant is temporarily unavailable."
      });
    }
  }
);  

router.post(
  "/chatbot/reset",

  loadOptionalSessionUser,

  async (req, res) => {
    try {
      if (req.session) {
        delete req.session.customerChat;

        await saveCurrentSession(req);
      }

      return res.json({
        success: true
      });
    } catch (error) {
      logServerError(
        "reset customer chatbot",
        error
      );

      return res.status(500).json({
        message:
          "Unable to reset the assistant right now."
      });
    }
  }
);

  return router;
}

module.exports = {
  createCustomerChatbotRoutes
};
