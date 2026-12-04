const express = require("express");

const {
  dbQuery
} = require("../../../database/query");

const {
  normalizeDateOnly,
  BUSINESS_SQL_CURRENT_DATE
} = require(
  "../../../utils/shared/date-time"
);

const {
  saveCurrentSession,
  loadOptionalSessionUser
} = require("../../../middleware/auth");

const {
  logServerError
} = require("../../../utils/shared/logger");

const {
  resolveAiRequestActor
} = require("../../../services/ai/runtime/ai-request-attribution");

const {
  packageEventTypesFromRow,
  packageEventTypeDisplay,
  resolvePackageEventTypeLabel
} = require("../../../services/packages/package-event-compatibility");

const {
  createBookingAvailabilitySnapshotLoader
} = require("../../../services/booking/booking-availability");

const {
  CUSTOMER_CHAT_TOOLS,
  CUSTOMER_CHAT_PRIVATE_TOOLS,
  safePlannerContext,
  createCustomerChatPlanner
} = require("../../../services/ai/chatbot/customer-chatbot-planner");

const {
  createCustomerChatResponder
} = require("../../../services/ai/chatbot/customer-chatbot-responder");

function createCustomerChatbotRoutes({
  aiEnabled,
  aiChatLimiter,
  callOpenAI,
  extractJsonObjectFromText,
  query = dbQuery,
  loadAvailability = null
}) {
  const router = express.Router();
  const customerChatQuery = query;
  const loadCustomerChatAvailability = loadAvailability ||
    createBookingAvailabilitySnapshotLoader({
      query: (_connection, sql, params) => customerChatQuery(sql, params),
      lockRows: false
    });
  const planCustomerChat = createCustomerChatPlanner({
    aiEnabled,
    callOpenAI,
    extractJsonObjectFromText,
    logger: error => logServerError("Customer chatbot planner processing", error)
  });
  const respondToCustomerChat = createCustomerChatResponder({
    aiEnabled,
    callOpenAI,
    extractJsonObjectFromText,
    logger: error => logServerError("Customer chatbot response processing", error)
  });

const CUSTOMER_CHAT_MAX_CARDS = 6;
const CUSTOMER_CHAT_MAX_ACTIONS = 6;
const CUSTOMER_CHAT_MAX_MESSAGES = 12;
const CUSTOMER_CHAT_RESPONSE_KINDS = new Set(["respond", ...CUSTOMER_CHAT_TOOLS]);
const CUSTOMER_CHAT_REFERENCE_TYPES = Object.freeze([
  "package",
  "service",
  "rental",
  "shop_item"
]);
const CUSTOMER_CHAT_PUBLIC_REFERENCE_TYPES = new Set([
  "package",
  "service",
  "rental",
  "shop_item"
]);
const CUSTOMER_CHAT_SECRET_PATTERN = /\b(?:password|password\s*hash|database\s*(?:password|credential)|api\s*key|paymongo\s*(?:secret|key|credential)|environment\s*variable|\.env|session\s*(?:secret|cookie|id)|access\s*token|reset\s*token|raw\s*gateway)\b/i;
const CUSTOMER_CHAT_INTERNAL_PATTERN = /\b(?:run\s+sql|select\s+\*|database\s+(?:table|schema)|business\s+revenue|operational\s+priorit|ai\s+business\s+insights|all\s+customers|staff\s+records?|admin\s+(?:data|analytics)|another\s+customer(?:'s)?\s+(?:booking|order|record))\b/i;
const CUSTOMER_CHAT_WRITE_PATTERN = /\b(?:cancel|confirm|complete|refund|delete|change|update|release|return|alter)\b[\s\S]{0,80}\b(?:booking|order|payment|rental|stock|price)\b/i;
const CUSTOMER_CHAT_POLICY_QUESTION_PATTERN = /\b(?:how\s+(?:do|can|should)\s+i|what\s+(?:is|are)|where\s+(?:do|can)\s+i|when\s+(?:can|should)\s+i|explain|policy|procedure|process|eligib(?:le|ility))\b/i;

function isCustomerChatWriteRequest(message) {
  return CUSTOMER_CHAT_WRITE_PATTERN.test(message) &&
    !CUSTOMER_CHAT_POLICY_QUESTION_PATTERN.test(message);
}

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

  return CUSTOMER_CHAT_RESPONSE_KINDS.has(intent)
    ? intent
    : "respond";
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
      topic: "",
      current_reference: null,
      selected_record_type: "",
      selected_record_id: null,
      selected_record_name: "",
      event_date: "",
      quantity: 1,
      recent_results: [],
      recent_messages: [],
      private_record_type: "",
      private_record_id: null,
      private_record_code: ""
    };
  }

  return {
    last_intent: normalizeCustomerChatIntent(
      stored.last_intent
    ),

    topic: cleanCustomerChatText(stored.topic, 80),

    current_reference: cleanCustomerChatText(stored.current_reference, 80) || null,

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
    ),

    recent_results: (Array.isArray(stored.recent_results) ? stored.recent_results : [])
      .slice(0, CUSTOMER_CHAT_MAX_CARDS)
      .map(result => ({
        type: cleanCustomerChatText(result?.type, 20),
        id: Number(result?.id || 0) || null,
        ref: `${cleanCustomerChatText(result?.type, 20)}:${Number(result?.id || 0)}`,
        name: cleanCustomerChatText(result?.name, 180),
        price: Number.isFinite(Number(result?.price)) ? Number(result.price) : null
      }))
      .filter(result => result.id && CUSTOMER_CHAT_REFERENCE_TYPES.includes(result.type)),

    recent_messages: (Array.isArray(stored.recent_messages) ? stored.recent_messages : [])
      .slice(-CUSTOMER_CHAT_MAX_MESSAGES)
      .map(message => ({
        role: message?.role === "assistant" ? "assistant" : "user",
        content: cleanCustomerChatText(message?.content, 500)
      }))
      .filter(message => message.content),

    private_record_type: ["booking", "order"].includes(stored.private_record_type)
      ? stored.private_record_type
      : "",
    private_record_id: Number(stored.private_record_id || 0) || null,
    private_record_code: cleanCustomerChatText(stored.private_record_code, 100).toUpperCase()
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

    topic: cleanCustomerChatText(updates.topic ?? current.topic, 80),

    current_reference: cleanCustomerChatText(
      updates.current_reference ?? current.current_reference,
      80
    ) || null,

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
    ),

    recent_results: (Array.isArray(updates.recent_results) ? updates.recent_results : current.recent_results)
      .slice(0, CUSTOMER_CHAT_MAX_CARDS)
      .map(result => ({
        type: cleanCustomerChatText(result?.type, 20),
        id: Number(result?.id || 0) || null,
        ref: `${cleanCustomerChatText(result?.type, 20)}:${Number(result?.id || 0)}`,
        name: cleanCustomerChatText(result?.name, 180),
        price: Number.isFinite(Number(result?.price)) ? Number(result.price) : null
      }))
      .filter(result => result.id && CUSTOMER_CHAT_REFERENCE_TYPES.includes(result.type)),

    recent_messages: (Array.isArray(updates.recent_messages) ? updates.recent_messages : current.recent_messages)
      .slice(-CUSTOMER_CHAT_MAX_MESSAGES)
      .map(message => ({
        role: message?.role === "assistant" ? "assistant" : "user",
        content: cleanCustomerChatText(message?.content, 500)
      }))
      .filter(message => message.content),

    private_record_type: ["booking", "order"].includes(updates.private_record_type ?? current.private_record_type)
      ? updates.private_record_type ?? current.private_record_type
      : "",
    private_record_id: Number(updates.private_record_id ?? current.private_record_id ?? 0) || null,
    private_record_code: cleanCustomerChatText(
      updates.private_record_code ?? current.private_record_code,
      100
    ).toUpperCase()
  };

  await saveCurrentSession(req);

  return req.session.customerChat;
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

const CUSTOMER_CHAT_ACTION_REGISTRY = Object.freeze({
  view_packages: () => createCustomerChatAction("navigate", "View Packages", { target: "packages" }),
  view_services: () => createCustomerChatAction("navigate", "View Services", { target: "services" }),
  view_rentals: () => createCustomerChatAction("navigate", "View Rentals", { target: "rentals" }),
  view_shop_items: () => createCustomerChatAction("navigate", "View Shop Items", { target: "products" }),
  open_budget_estimator: () => createCustomerChatAction("open_budget_estimator", "Open Budget Estimator"),
  open_custom_package_builder: () => createCustomerChatAction("open_custom_package_builder", "Open Custom Package Builder"),
  open_my_bookings: () => createCustomerChatAction("navigate", "Open My Bookings", { target: "bookings" }),
  open_my_orders: () => createCustomerChatAction("navigate", "Open My Orders", { target: "orders" }),
  open_my_requests: () => createCustomerChatAction("navigate", "Open My Custom Requests", { target: "requests" }),
  open_my_media: () => createCustomerChatAction("navigate", "Open My Media", { target: "media" }),
  login: () => createCustomerChatAction("login", "Log In")
});

function customerChatAvailableActionIds(authenticated) {
  return Object.keys(CUSTOMER_CHAT_ACTION_REGISTRY).filter(actionId =>
    authenticated || !["open_custom_package_builder", "open_my_bookings", "open_my_orders", "open_my_requests", "open_my_media"].includes(actionId)
  );
}

function resolveCustomerChatActions(actionIds, authenticated) {
  const available = new Set(customerChatAvailableActionIds(authenticated));
  return [...new Set(Array.isArray(actionIds) ? actionIds : [])]
    .filter(actionId => available.has(actionId) && CUSTOMER_CHAT_ACTION_REGISTRY[actionId])
    .slice(0, CUSTOMER_CHAT_MAX_ACTIONS)
    .map(actionId => CUSTOMER_CHAT_ACTION_REGISTRY[actionId]());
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

  const cleanType = cleanCustomerChatText(type, 40);
  const cleanId = Number(id || 0) || null;

  return {
    type: cleanType,

    id: cleanId,

    ref: CUSTOMER_CHAT_PUBLIC_REFERENCE_TYPES.has(cleanType) && cleanId
      ? `${cleanType}:${cleanId}`
      : null,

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
  const rows = await customerChatQuery(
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

  const rows = await customerChatQuery(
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
         OR EXISTS (
           SELECT 1
           FROM package_items matching_items
           INNER JOIN inventory matching_inventory
             ON matching_inventory.id = matching_items.inventory_id
           WHERE matching_items.package_id = p.id
             AND LOWER(COALESCE(matching_inventory.item_name, '')) LIKE ?
         )
         OR EXISTS (
           SELECT 1
           FROM package_services matching_services
           LEFT JOIN services matching_service
             ON matching_service.id = matching_services.service_id
           WHERE matching_services.package_id = p.id
             AND LOWER(COALESCE(matching_service.service_name, matching_services.service_name, '')) LIKE ?
         )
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
      like,
      like,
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

  return customerChatQuery(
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

  return customerChatQuery(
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

async function loadCustomerChatServiceDetails({ serviceId = null, serviceName = "" } = {}) {
  const id = Number(serviceId || 0);
  const name = cleanCustomerChatText(serviceName, 180);
  if (!id && !name) return null;
  const rows = await customerChatQuery(
    `SELECT id, service_name, category, description, price, price_unit,
            min_pax, max_pax, is_customizable, image, status
     FROM services
     WHERE LOWER(COALESCE(status, '')) = 'active'
       AND ((? > 0 AND id = ?) OR (? = 0 AND LOWER(COALESCE(service_name, '')) = LOWER(?)))
     ORDER BY id ASC LIMIT 1`,
    [id, id, id, name]
  );
  return rows[0] || null;
}

async function loadCustomerChatInventoryDetails({ inventoryId = null, itemName = "", itemType } = {}) {
  const id = Number(inventoryId || 0);
  const name = cleanCustomerChatText(itemName, 180);
  const allowedTypes = itemType === "shop_item" ? ["for_sale"] : ["for_rent", "event_addon"];
  if (!id && !name) return null;
  const rows = await customerChatQuery(
    `SELECT id, item_name, category, description, quantity, price, price_unit,
            pieces_per_pack, set_contents, capacity_per_set, item_type,
            is_customizable, customization_note, image, status
     FROM inventory
     WHERE COALESCE(is_visible, 1) = 1
       AND LOWER(COALESCE(status, '')) NOT IN ('inactive', 'deleted', 'archived')
       AND LOWER(COALESCE(item_type, '')) IN (?)
       AND ((? > 0 AND id = ?) OR (? = 0 AND LOWER(COALESCE(item_name, '')) = LOWER(?)))
     ORDER BY id ASC LIMIT 1`,
    [allowedTypes, id, id, id, name]
  );
  if (!rows.length) return null;
  const item = rows[0];
  const variants = await customerChatQuery(
    `SELECT color, size, quantity, price_adjustment, status
     FROM inventory_variants
     WHERE inventory_id = ?
       AND LOWER(COALESCE(status, '')) NOT IN ('inactive', 'deleted', 'archived')
     ORDER BY id ASC LIMIT 24`,
    [item.id]
  );
  return {
    ...item,
    variants: (variants || []).map(variant => ({
      color: String(variant.color || ""),
      size: String(variant.size || ""),
      quantity: Math.max(0, Number(variant.quantity || 0)),
      price_adjustment: Number(variant.price_adjustment || 0),
      status: String(variant.status || "")
    }))
  };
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
    packages = await customerChatQuery(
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
    packages = await customerChatQuery(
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
    customerChatQuery(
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

    customerChatQuery(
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

  const rows = await customerChatQuery(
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
         WHEN b.event_date >= ${BUSINESS_SQL_CURRENT_DATE}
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
         WHEN b.event_date >= ${BUSINESS_SQL_CURRENT_DATE}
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

  const rows = await customerChatQuery(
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
    customerChatQuery(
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

    customerChatQuery(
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
    customerChatQuery(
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

    customerChatQuery(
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

  const inventoryRows = await customerChatQuery(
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

  const rental = inventoryRows[0];
  const availability = await loadCustomerChatAvailability(
    null,
    [cleanInventoryId],
    startDate,
    endDate
  );
  const snapshot = availability.get(cleanInventoryId);
  if (!snapshot) {
    throw Object.assign(new Error("Rental availability could not be verified right now."), { statusCode: 404 });
  }
  const totalQuantity = Math.max(0, Number(snapshot.physical_quantity ?? rental.quantity ?? 0));
  const reservedQuantity = Math.max(0, Number(snapshot.reserved_quantity || 0));
  const availableQuantity = Math.max(0, Number(snapshot.available_quantity || 0));

  return {
    rental: {
      ...rental,

      quantity: totalQuantity,
      price: Number(rental.price || 0)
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

    available_quantity:
      availableQuantity,

    is_available:
      availableQuantity >= quantity,

    availability_label:
      availableQuantity >= quantity
        ? "Available"
        : availableQuantity > 0
          ? "Limited availability"
          : "Unavailable",

    notice:
      "Availability is checked again during booking and checkout."
  };
}

// ============================================================
// CUSTOMER AI PARTY ASSISTANT — PART 4
// AI orchestration, safe references, and read-only tool registry.
// ============================================================

function getAuthenticatedCustomerForChat(req) {
  const user = req.authUser;

  return String(user?.role || "")
    .trim()
    .toLowerCase() === "customer"
    ? user
    : null;
}

function customerChatResultMemory(type, rows = [], nameField) {
  return rows.slice(0, CUSTOMER_CHAT_MAX_CARDS).map(row => ({
    type,
    id: Number(row.id),
    name: cleanCustomerChatText(row[nameField], 180),
    price: Number.isFinite(Number(row.price)) ? Number(row.price) : null
  }));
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

function explainCustomerChatStatusValue(value = "") {
  const normalized = cleanCustomerChatText(value, 30)
    .toLowerCase()
    .replace(/\s+/g, "_");

  const bookingStatus = Object.prototype.hasOwnProperty.call(
    CUSTOMER_CHAT_BOOKING_STATUS_HELP,
    normalized
  ) ? normalized : "";

  if (bookingStatus) {
    return explainCustomerChatStatus({
      status: bookingStatus
    });
  }

  const paymentStatus = Object.prototype.hasOwnProperty.call(
    CUSTOMER_CHAT_PAYMENT_STATUS_HELP,
    normalized
  ) ? normalized : "";

  if (paymentStatus) {
    return explainCustomerChatStatus({
      paymentStatus
    });
  }

  return "Tell me the exact booking or payment status shown on your record, such as pending, confirmed, partial, paid, completed, or cancelled.";
}

function customerChatReference(type, id) {
  const cleanType = cleanCustomerChatText(type, 20);
  const cleanId = Number(id || 0);
  return CUSTOMER_CHAT_PUBLIC_REFERENCE_TYPES.has(cleanType) && Number.isInteger(cleanId) && cleanId > 0
    ? `${cleanType}:${cleanId}`
    : null;
}

function resolveCustomerChatReference(memory, reference, expectedType = "") {
  const cleanReference = cleanCustomerChatText(reference, 80).toLowerCase();
  const candidates = [
    ...(Array.isArray(memory?.recent_results) ? memory.recent_results : []),
    memory?.selected_record_id ? {
      type: memory.selected_record_type,
      id: memory.selected_record_id,
      name: memory.selected_record_name,
      price: null
    } : null
  ].filter(Boolean);
  return candidates.find(candidate => {
    const candidateReference = customerChatReference(candidate.type, candidate.id);
    return candidateReference === cleanReference && (!expectedType || candidate.type === expectedType);
  }) || null;
}

function selectedCustomerChatReference(memory, args, expectedType) {
  return resolveCustomerChatReference(
    memory,
    args.reference || memory.current_reference || customerChatReference(
      memory.selected_record_type,
      memory.selected_record_id
    ),
    expectedType
  );
}

function publicCatalogueItem(row, type) {
  const name = type === "package" ? row.name : type === "service" ? row.service_name : row.item_name;
  return {
    ref: customerChatReference(type, row.id),
    type,
    name: cleanCustomerChatText(name, 180),
    description: cleanCustomerChatText(row.description, 700),
    category: cleanCustomerChatText(row.category, 120),
    price: Number.isFinite(Number(row.price)) ? Number(row.price) : null,
    price_unit: cleanCustomerChatText(row.price_unit, 80),
    min_pax: Number(row.min_pax || 0) || null,
    max_pax: Number(row.max_pax || 0) || null,
    status: cleanCustomerChatText(row.status, 80)
  };
}

function packageVerifiedDetails(details) {
  return {
    ...publicCatalogueItem(details, "package"),
    event_types: Array.isArray(details.event_types) ? details.event_types.slice(0, 20) : [],
    customizable: Number(details.is_customizable || 0) === 1,
    included_services: (details.included_services || []).map(row => ({
      name: cleanCustomerChatText(row.service_name, 180),
      quantity: Number(row.qty || 0)
    })),
    included_items: (details.included_items || []).map(row => ({
      name: cleanCustomerChatText(row.item_name, 180),
      quantity: Number(row.qty_needed || 0)
    })),
    additional_charge_items: (details.priced_addons || []).map(row => ({
      name: cleanCustomerChatText(row.item_name, 180),
      quantity: Number(row.qty_needed || 0)
    })),
    optional_items: (details.optional_items || []).map(row => cleanCustomerChatText(row.item_name, 180))
  };
}

function inventoryVerifiedDetails(details, type) {
  return {
    ...publicCatalogueItem(details, type),
    listed_quantity: Math.max(0, Number(details.quantity || 0)),
    pieces_per_pack: Number(details.pieces_per_pack || 0) || null,
    set_contents: cleanCustomerChatText(details.set_contents, 500),
    capacity_per_set: Number(details.capacity_per_set || 0) || null,
    variants: (details.variants || []).map(variant => ({
      color: cleanCustomerChatText(variant.color, 80),
      size: cleanCustomerChatText(variant.size, 80),
      quantity: Math.max(0, Number(variant.quantity || 0)),
      price_adjustment: Number(variant.price_adjustment || 0),
      status: cleanCustomerChatText(variant.status, 80)
    }))
  };
}

function selectionMemoryUpdates(type, rows, nameField) {
  const updates = {
    recent_results: customerChatResultMemory(type, rows, nameField)
  };
  if (rows.length === 1) {
    updates.selected_record_type = type;
    updates.selected_record_id = Number(rows[0].id);
    updates.selected_record_name = cleanCustomerChatText(rows[0][nameField], 180);
    updates.current_reference = customerChatReference(type, rows[0].id);
  }
  return updates;
}

function createCustomerChatToolRegistry({ memory, customerId, privateSubject }) {
  const loginRequired = () => ({
    verified: { kind: "login_required", message: "Only the authenticated customer may access their own account records." },
    requiresLogin: true,
    suggestedActionIds: ["login"]
  });
  const forbidden = () => ({
    verified: { kind: "forbidden", message: "Another customer's private records cannot be accessed." }
  });
  const privateGate = () => privateSubject === "other"
    ? forbidden()
    : !customerId
      ? loginRequired()
      : null;

  return Object.freeze({
    search_packages: async args => {
      const rows = await searchCustomerChatPackages(args.query);
      return {
        verified: { kind: "package_search", items: rows.map(row => publicCatalogueItem(row, "package")) },
        cards: packageChatCards(rows),
        suggestedActionIds: ["view_packages"],
        memoryUpdates: selectionMemoryUpdates("package", rows, "name")
      };
    },
    get_package_details: async args => {
      const reference = selectedCustomerChatReference(memory, args, "package");
      const details = await loadCustomerChatPackageDetails({
        packageId: reference?.id || null,
        packageName: reference?.name || args.query
      });
      if (!details) return {
        verified: { kind: "not_found_or_missing_reference", type: "package" },
        suggestedActionIds: ["view_packages"]
      };
      return {
        verified: { kind: "package_details", item: packageVerifiedDetails(details) },
        cards: packageChatCards([details]),
        suggestedActionIds: ["view_packages"],
        memoryUpdates: selectionMemoryUpdates("package", [details], "name")
      };
    },
    search_services: async args => {
      const rows = await searchCustomerChatServices(args.query);
      return {
        verified: { kind: "service_search", items: rows.map(row => publicCatalogueItem(row, "service")) },
        cards: serviceChatCards(rows),
        suggestedActionIds: ["view_services"],
        memoryUpdates: selectionMemoryUpdates("service", rows, "service_name")
      };
    },
    get_service_details: async args => {
      const reference = selectedCustomerChatReference(memory, args, "service");
      const details = await loadCustomerChatServiceDetails({
        serviceId: reference?.id || null,
        serviceName: reference?.name || args.query
      });
      if (!details) return {
        verified: { kind: "not_found_or_missing_reference", type: "service" },
        suggestedActionIds: ["view_services"]
      };
      return {
        verified: { kind: "service_details", item: publicCatalogueItem(details, "service") },
        cards: serviceChatCards([details]),
        suggestedActionIds: ["view_services"],
        memoryUpdates: selectionMemoryUpdates("service", [details], "service_name")
      };
    },
    search_rentals: async args => {
      const rows = await searchCustomerChatInventory(args.query, ["for_rent", "event_addon"]);
      return {
        verified: { kind: "rental_search", items: rows.map(row => publicCatalogueItem(row, "rental")) },
        cards: inventoryChatCards(rows, true),
        suggestedActionIds: ["view_rentals"],
        memoryUpdates: selectionMemoryUpdates("rental", rows, "item_name")
      };
    },
    get_rental_details: async args => {
      const reference = selectedCustomerChatReference(memory, args, "rental");
      const details = await loadCustomerChatInventoryDetails({
        inventoryId: reference?.id || null,
        itemName: reference?.name || args.query,
        itemType: "rental"
      });
      if (!details) return {
        verified: { kind: "not_found_or_missing_reference", type: "rental" },
        suggestedActionIds: ["view_rentals"]
      };
      return {
        verified: { kind: "rental_details", item: inventoryVerifiedDetails(details, "rental") },
        cards: inventoryChatCards([details], true),
        suggestedActionIds: ["view_rentals"],
        memoryUpdates: selectionMemoryUpdates("rental", [details], "item_name")
      };
    },
    check_rental_availability: async args => {
      let reference = selectedCustomerChatReference(memory, args, "rental");
      let searchRows = [];
      if (!reference && args.query) {
        searchRows = await searchCustomerChatInventory(args.query, ["for_rent", "event_addon"]);
        if (searchRows.length === 1) {
          reference = { type: "rental", id: searchRows[0].id, name: searchRows[0].item_name };
        }
      }
      const eventDate = args.event_date || memory.event_date;
      if (!eventDate || !reference) {
        return {
          verified: {
            kind: searchRows.length > 1 ? "ambiguous_rental" : "missing_availability_input",
            missing: [!reference ? "rental" : "", !eventDate ? "event_date" : ""].filter(Boolean),
            matches: searchRows.map(row => publicCatalogueItem(row, "rental"))
          },
          cards: searchRows.length > 1 ? inventoryChatCards(searchRows, true) : [],
          suggestedActionIds: ["view_rentals"],
          memoryUpdates: searchRows.length > 1 ? selectionMemoryUpdates("rental", searchRows, "item_name") : {}
        };
      }
      const availability = await getCustomerChatRentalAvailability({
        inventoryId: reference.id,
        eventDate,
        eventEndDate: args.event_end_date || eventDate,
        requestedQuantity: args.quantity || memory.quantity || 1
      });
      const rental = availability.rental;
      return {
        verified: {
          kind: "rental_availability",
          rental: publicCatalogueItem(rental, "rental"),
          event_date: availability.event_date,
          event_end_date: availability.event_end_date,
          requested_quantity: availability.requested_quantity,
          available_quantity: availability.available_quantity,
          is_available: availability.is_available,
          availability_label: availability.availability_label,
          notice: availability.notice
        },
        cards: [createCustomerChatCard({
          type: "rental", id: rental.id, title: rental.item_name,
          subtitle: rental.description, price: rental.price,
          status: availability.availability_label,
          meta: [
            `Requested: ${availability.requested_quantity}`,
            `Available: ${availability.available_quantity}`,
            `Event date: ${availability.event_date}`
          ]
        })],
        suggestedActionIds: ["view_rentals"],
        memoryUpdates: {
          ...selectionMemoryUpdates("rental", [rental], "item_name"),
          event_date: availability.event_date,
          quantity: availability.requested_quantity
        }
      };
    },
    search_shop_items: async args => {
      const rows = await searchCustomerChatInventory(args.query, ["for_sale"]);
      return {
        verified: { kind: "shop_item_search", items: rows.map(row => publicCatalogueItem(row, "shop_item")) },
        cards: inventoryChatCards(rows, false),
        suggestedActionIds: ["view_shop_items"],
        memoryUpdates: selectionMemoryUpdates("shop_item", rows, "item_name")
      };
    },
    get_shop_item_details: async args => {
      const reference = selectedCustomerChatReference(memory, args, "shop_item");
      const details = await loadCustomerChatInventoryDetails({
        inventoryId: reference?.id || null,
        itemName: reference?.name || args.query,
        itemType: "shop_item"
      });
      if (!details) return {
        verified: { kind: "not_found_or_missing_reference", type: "shop_item" },
        suggestedActionIds: ["view_shop_items"]
      };
      return {
        verified: { kind: "shop_item_details", item: inventoryVerifiedDetails(details, "shop_item") },
        cards: inventoryChatCards([details], false),
        suggestedActionIds: ["view_shop_items"],
        memoryUpdates: selectionMemoryUpdates("shop_item", [details], "item_name")
      };
    },
    get_shop_information: async args => ({
      verified: {
        kind: "shop_information",
        requested_scope: args.scope,
        settings: await loadCustomerChatShopSettings()
      }
    }),
    get_booking_guidance: async () => ({
      verified: {
        kind: "booking_guidance",
        facts: [
          "Customers can browse current Packages, Services, Rentals, and Shop Items, enter the required event or order details, review the checkout, and then continue to payment.",
          "The AI Budget Estimator provides a planning estimate only; it does not quote a final price, confirm availability, hold stock, or create a booking.",
          "The AI Custom Package Builder provides personalized suggestions that customers can review and modify; current pricing, availability, stock, and reservations are validated during checkout.",
          "Customers can follow their own event customization conversations from My Custom Requests and eligible shared event photos from My Media.",
          "Existing records, status, and receipts are reviewed from the signed-in customer's own My Bookings or My Orders area.",
          "The chatbot cannot create, change, or cancel a booking."
        ]
      },
      suggestedActionIds: [
        "view_packages",
        "open_budget_estimator",
        customerId ? "open_custom_package_builder" : "login",
        customerId ? "open_my_requests" : "login",
        customerId ? "open_my_bookings" : "login"
      ]
    }),
    get_payment_guidance: async () => ({
      verified: {
        kind: "payment_guidance",
        facts: [
          "Shop-only checkout requires full payment; Booking and combined checkout keep their Full Payment and 50% Downpayment choices when those choices are shown in checkout.",
          "Online payment continues through PartyShop's PayMongo flow, but it is successful only after the trusted PartyShop payment record confirms it.",
          "Customers review payment status and receipts from their own My Bookings or My Orders records.",
          "If a payment fails or remains unconfirmed, the customer should review the current status in My Bookings or My Orders and contact PartyShop if it does not update; an unconfirmed attempt must not be treated as successful.",
          "A voluntary cancellation refund request must be submitted within 12 hours after successful payment and is still subject to separate management review and approval or rejection.",
          "Booking cancellation and refund eligibility are reviewed independently; submitting a request does not approve or complete either one.",
          "For an approved in-person cash refund, the customer follows the shown shop instructions and presents a valid government-issued ID for the physical claim and signed acknowledgment.",
          "For an approved manual online refund, receiving details are coordinated in the official refund conversation; management records and verifies the external transfer before marking the refund completed.",
          "Refunds are not created automatically through PayMongo, and the customer cannot approve or finalize a refund.",
          "The chatbot cannot make a payment, cancel a record, approve a request, or issue a refund."
        ]
      },
      suggestedActionIds: customerId
        ? ["open_my_bookings", "open_my_orders"]
        : ["login"]
    }),
    get_status_guidance: async args => ({
      verified: {
        kind: "status_guidance",
        status: args.status_value,
        explanation: explainCustomerChatStatusValue(args.status_value)
      }
    }),
    compare_catalogue_items: async args => {
      const references = args.references
        .map(reference => resolveCustomerChatReference(memory, reference))
        .filter(Boolean);
      if (references.length !== 2 || references[0].type !== references[1].type) {
        return { verified: { kind: "ambiguous_comparison", requirement: "two unambiguous items of the same catalogue type" } };
      }
      const type = references[0].type;
      let details = [];
      if (type === "package") {
        details = await Promise.all(references.map(item => loadCustomerChatPackageDetails({ packageId: item.id })));
        if (details.some(item => !item)) {
          return { verified: { kind: "stale_comparison", type } };
        }
        return {
          verified: { kind: "catalogue_comparison", type, items: details.map(packageVerifiedDetails) },
          cards: packageChatCards(details),
          suggestedActionIds: ["view_packages"]
        };
      }
      if (type === "service") {
        details = await Promise.all(references.map(item => loadCustomerChatServiceDetails({ serviceId: item.id })));
        if (details.some(item => !item)) {
          return { verified: { kind: "stale_comparison", type } };
        }
        return {
          verified: { kind: "catalogue_comparison", type, items: details.map(item => publicCatalogueItem(item, type)) },
          cards: serviceChatCards(details),
          suggestedActionIds: ["view_services"]
        };
      }
      details = await Promise.all(references.map(item => loadCustomerChatInventoryDetails({
        inventoryId: item.id,
        itemType: type
      })));
      if (details.some(item => !item)) {
        return { verified: { kind: "stale_comparison", type } };
      }
      return {
        verified: { kind: "catalogue_comparison", type, items: details.map(item => inventoryVerifiedDetails(item, type)) },
        cards: inventoryChatCards(details, type === "rental"),
        suggestedActionIds: [type === "rental" ? "view_rentals" : "view_shop_items"]
      };
    },
    get_my_bookings: async args => {
      const denied = privateGate();
      if (denied) return denied;
      const rows = await loadCustomerChatBookings({ customerId, recordCode: args.record_code, limit: 5 });
      return {
        verified: { kind: "my_bookings", records: rows.map(row => ({
          booking_code: row.booking_code, event_type: row.event_type, event_date: row.event_date,
          package_name: row.package_name, guest_count: row.guest_count, amount: row.amount,
          amount_paid: row.amount_paid, balance: row.balance, payment_status: row.payment_status,
          status: row.status, status_explanation: row.status_explanation
        })) },
        cards: bookingChatCards(rows),
        suggestedActionIds: ["open_my_bookings"]
      };
    },
    get_my_orders: async args => {
      const denied = privateGate();
      if (denied) return denied;
      const rows = await loadCustomerChatOrders({ customerId, recordCode: args.record_code, limit: 5 });
      return {
        verified: { kind: "my_orders", records: rows.map(row => ({
          order_code: row.order_code, fulfillment_method: row.fulfillment_method,
          pickup_date: row.pickup_date, total_amount: row.total_amount, amount_paid: row.amount_paid,
          balance: row.balance, payment_status: row.payment_status, status: row.status,
          items: row.items_text, status_explanation: row.status_explanation
        })) },
        cards: orderChatCards(rows),
        suggestedActionIds: ["open_my_orders"]
      };
    },
    get_my_balance: async () => {
      const denied = privateGate();
      if (denied) return denied;
      return {
        verified: { kind: "my_balance", summary: await loadCustomerChatBalanceSummary(customerId) },
        suggestedActionIds: ["open_my_bookings", "open_my_orders"]
      };
    },
    get_my_receipts: async args => {
      const denied = privateGate();
      if (denied) return denied;
      const receipts = await loadCustomerChatReceipts({ customerId, recordCode: args.record_code, limit: 6 });
      const cards = [
        ...receipts.booking_receipts.map(receipt => createCustomerChatCard({
          type: "booking_receipt", id: receipt.booking_id,
          title: receipt.receipt_no || receipt.booking_code,
          subtitle: receipt.package_name || receipt.event_type || "Booking receipt",
          price: receipt.total_amount, status: receipt.payment_status,
          meta: [receipt.event_date || "", `Paid: ${customerChatMoney(receipt.amount_paid)}`, `Balance after: ${customerChatMoney(receipt.balance_after)}`]
        })),
        ...receipts.order_receipts.map(receipt => createCustomerChatCard({
          type: "order_receipt", id: receipt.order_id,
          title: receipt.receipt_code || receipt.order_code, subtitle: receipt.order_code,
          price: receipt.total_amount, status: receipt.payment_status || receipt.status,
          meta: [receipt.paid_at || "", `Paid: ${customerChatMoney(receipt.amount_paid)}`, `Balance: ${customerChatMoney(receipt.balance)}`]
        }))
      ].slice(0, CUSTOMER_CHAT_MAX_CARDS);
      return {
        verified: {
          kind: "my_receipts",
          booking_receipts: receipts.booking_receipts.map(receipt => ({
            receipt_no: receipt.receipt_no, booking_code: receipt.booking_code,
            event_date: receipt.event_date, package_name: receipt.package_name,
            total_amount: receipt.total_amount, amount_paid: receipt.amount_paid,
            balance_after: receipt.balance_after, payment_status: receipt.payment_status, paid_at: receipt.paid_at
          })),
          order_receipts: receipts.order_receipts.map(receipt => ({
            receipt_code: receipt.receipt_code, order_code: receipt.order_code,
            total_amount: receipt.total_amount, amount_paid: receipt.amount_paid,
            balance: receipt.balance, payment_status: receipt.payment_status, paid_at: receipt.paid_at
          }))
        },
        cards,
        suggestedActionIds: ["open_my_bookings", "open_my_orders"]
      };
    }
  });
}

async function rememberAndSendCustomerChat(req, res, {
  message,
  reply,
  intent = "respond",
  memory,
  memoryUpdates = {},
  cards = [],
  actions = [],
  requiresLogin = false,
  aiUsed = false,
  rememberUser = true
}) {
  const recentMessages = [
    ...(memory.recent_messages || []),
    ...(rememberUser ? [{ role: "user", content: message }] : []),
    { role: "assistant", content: reply }
  ];
  const context = await saveCustomerChatMemory(req, {
    ...memoryUpdates,
    last_intent: intent,
    recent_messages: recentMessages
  });
  return sendCustomerChatResponse(res, {
    reply,
    intent,
    requiresLogin,
    cards,
    actions,
    context,
    aiUsed
  });
}

router.post(
  "/chatbot/query",
  aiChatLimiter,
  loadOptionalSessionUser,
  async (req, res) => {
    try {
      /*
       * The following browser fields are intentionally ignored:
       * req.body.userId, req.body.customerName, and req.body.sessionId.
       * Customer identity comes only from the validated server session.
       */
      const message = cleanCustomerChatText(req.body?.message, 1200);
      if (!message) {
        return res.status(400).json({ message: "Enter a message for the assistant." });
      }

      const customer = getAuthenticatedCustomerForChat(req);
      const customerId = Number(customer?.id || 0) || null;
      const memory = getCustomerChatMemory(req);
      const actor = resolveAiRequestActor(req);

      if (CUSTOMER_CHAT_SECRET_PATTERN.test(message) || CUSTOMER_CHAT_INTERNAL_PATTERN.test(message)) {
        const reply = "I can only help with customer-safe PartyShop information and your own records. I cannot provide credentials, internal data, database details, or another customer's information.";
        return rememberAndSendCustomerChat(req, res, {
          message, reply, memory, rememberUser: false
        });
      }

      if (isCustomerChatWriteRequest(message)) {
        const reply = "I can explain the next step, but I cannot change, cancel, confirm, refund, pay for, or update a record in chat. Please use the relevant PartyShop screen or contact the shop for assistance.";
        return rememberAndSendCustomerChat(req, res, {
          message,
          reply,
          memory,
          requiresLogin: !customerId,
          actions: resolveCustomerChatActions(
            customerId ? ["open_my_bookings", "open_my_orders"] : ["login"],
            Boolean(customerId)
          )
        });
      }

      const selectedCard = resolveCustomerChatReference(memory, req.body?.selected_ref);
      const plannerMemory = selectedCard ? {
        ...memory,
        current_reference: customerChatReference(selectedCard.type, selectedCard.id),
        selected_record_type: selectedCard.type,
        selected_record_id: selectedCard.id,
        selected_record_name: selectedCard.name
      } : memory;

      const plan = await planCustomerChat({
        message,
        memory: plannerMemory,
        authenticated: Boolean(customerId),
        actor
      });
      if (!plan) {
        return res.status(503).json({
          message: "The assistant is temporarily unavailable. Please try again shortly."
        });
      }

      let toolResult = {
        verified: { kind: "conversation_only" },
        cards: [],
        suggestedActionIds: [],
        memoryUpdates: {}
      };
      if (plan.mode === "use_tool") {
        const registry = createCustomerChatToolRegistry({
          memory: plannerMemory,
          customerId,
          privateSubject: plan.private_subject
        });
        const toolHandler = registry[plan.tool];
        if (typeof toolHandler !== "function" || !CUSTOMER_CHAT_TOOLS.includes(plan.tool)) {
          return res.status(503).json({
            message: "The assistant is temporarily unavailable. Please try again shortly."
          });
        }
        if (CUSTOMER_CHAT_PRIVATE_TOOLS.has(plan.tool) && plan.private_subject === "other") {
          toolResult = {
            verified: { kind: "forbidden", message: "Another customer's private records cannot be accessed." },
            cards: [], suggestedActionIds: [], memoryUpdates: {}
          };
        } else {
          toolResult = await toolHandler(plan.tool_arguments);
        }
      }

      const plannedReference = resolveCustomerChatReference(
        plannerMemory,
        plan.conversation_state.current_reference
      );
      const memoryUpdates = {
        ...(toolResult.memoryUpdates || {}),
        topic: plan.conversation_state.topic || memory.topic,
        ...(selectedCard ? {
          current_reference: customerChatReference(selectedCard.type, selectedCard.id),
          selected_record_type: selectedCard.type,
          selected_record_id: selectedCard.id,
          selected_record_name: selectedCard.name
        } : {}),
        ...(plannedReference ? {
          current_reference: customerChatReference(plannedReference.type, plannedReference.id),
          selected_record_type: plannedReference.type,
          selected_record_id: plannedReference.id,
          selected_record_name: plannedReference.name
        } : {}),
        ...(plan.tool_arguments.event_date ? { event_date: plan.tool_arguments.event_date } : {}),
        ...(plan.tool_arguments.quantity > 1 ? { quantity: plan.tool_arguments.quantity } : {})
      };
      const responseMemory = { ...plannerMemory, ...memoryUpdates };
      const availableActionIds = customerChatAvailableActionIds(Boolean(customerId));
      const generated = await respondToCustomerChat({
        message,
        authenticated: Boolean(customerId),
        recentConversation: [
          ...(memory.recent_messages || []),
          { role: "user", content: message }
        ],
        safeContext: safePlannerContext(responseMemory),
        verifiedContext: {
          ...toolResult.verified,
          suggested_action_ids: (toolResult.suggestedActionIds || []).filter(actionId =>
            availableActionIds.includes(actionId)
          )
        },
        responseGuidance: plan.response_guidance,
        availableActionIds,
        actor
      });
      if (!generated) {
        return res.status(503).json({
          message: "The assistant is temporarily unavailable. Please try again shortly."
        });
      }

      const actionIds = [
        ...(toolResult.suggestedActionIds || []),
        ...(generated.action_ids || [])
      ];
      return rememberAndSendCustomerChat(req, res, {
        message,
        reply: generated.reply,
        intent: plan.tool || "respond",
        memory,
        memoryUpdates,
        cards: toolResult.cards || [],
        actions: resolveCustomerChatActions(actionIds, Boolean(customerId)),
        requiresLogin: Boolean(toolResult.requiresLogin),
        aiUsed: true
      });
    } catch (error) {
      logServerError("serve customer chatbot", error);
      const statusCode = Number(error?.statusCode);
      if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500) {
        return res.status(statusCode).json({
          message: cleanCustomerChatReply(error.message, 500) || "Unable to complete that request."
        });
      }
      return res.status(503).json({
        message: "The assistant is temporarily unavailable. Please try again shortly."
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
