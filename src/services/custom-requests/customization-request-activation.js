const {
  transactionQuery
} = require("../../database/query");

const {
  REALTIME_EVENTS
} = require("../realtime/realtime-events");

const {
  queueCustomRequestRealtimeEventAfterCommit
} = require("../realtime/custom-request-realtime");

const MAX_REQUESTS_PER_CHECKOUT = 60;
const MAX_MESSAGE_LENGTH = 1000;

function parseCustomizationRequests(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) {
      throw new Error("Customization Request data must be a list.");
    }
    return parsed;
  } catch (_error) {
    throw Object.assign(new Error("Customization Request data is invalid."), { statusCode: 400 });
  }
}

function cleanCustomizationRequests(value) {
  const requests = parseCustomizationRequests(value);
  if (requests.length > MAX_REQUESTS_PER_CHECKOUT) {
    throw Object.assign(new Error("Too many customization requests were submitted."), { statusCode: 400 });
  }

  return requests.map((request, index) => {
    const inventoryId = Number(request?.inventory_id || 0);
    const serviceId = Number(request?.service_id || 0);
    const variantId = Number(request?.variant_id || 0) || null;
    const message = String(request?.message || "").trim().slice(0, MAX_MESSAGE_LENGTH);
    const referenceIndexText = String(request?.reference_image_index ?? "").trim();
    const referenceImageIndex = /^\d+$/.test(referenceIndexText)
      ? Number(referenceIndexText)
      : null;

    if ((!inventoryId && !serviceId) || (inventoryId && serviceId)) {
      throw Object.assign(new Error("Each customization request must target exactly one item or service."), { statusCode: 400 });
    }
    if (referenceImageIndex !== null && referenceImageIndex < 0) {
      throw Object.assign(new Error("A customization reference image is invalid."), { statusCode: 400 });
    }

    return {
      inventoryId: inventoryId || null,
      serviceId: serviceId || null,
      variantId,
      message,
      referenceImageIndex,
      trustedReferenceImage: String(request?._trusted_reference_image || "").startsWith("/uploads/")
        ? String(request._trusted_reference_image)
        : null,
      lineKey: `${inventoryId ? `inventory:${inventoryId}` : `service:${serviceId}`}:variant:${variantId || 0}:line:${index}`
    };
  }).filter(request => request.message || request.referenceImageIndex !== null || request.trustedReferenceImage);
}

async function loadTrustedDraftTarget(connection, {
  customerId,
  bookingId = null,
  salesOrderId = null,
  inventoryId = null,
  serviceId = null,
  variantId = null
}) {
  if (bookingId && inventoryId) {
    const rows = await transactionQuery(connection,
      `SELECT b.customer_id, bi.inventory_id, SUM(bi.qty) AS quantity,
              i.item_name, COALESCE(i.is_customizable, 0) AS is_customizable
       FROM bookings b
       INNER JOIN booking_items bi ON bi.booking_id = b.id
       INNER JOIN inventory i ON i.id = bi.inventory_id
       WHERE b.id = ? AND b.customer_id = ? AND bi.inventory_id = ?
       GROUP BY b.customer_id, bi.inventory_id, i.item_name, i.is_customizable
       LIMIT 1`,
      [bookingId, customerId, inventoryId]
    );
    if (!rows.length || Number(rows[0].is_customizable || 0) !== 1) return null;
    if (variantId) {
      const variants = await transactionQuery(connection,
        "SELECT id FROM inventory_variants WHERE id = ? AND inventory_id = ? LIMIT 1",
        [variantId, inventoryId]
      );
      if (!variants.length) return null;
    }
    return rows[0];
  }

  if (bookingId && serviceId) {
    const rows = await transactionQuery(connection,
      `SELECT b.customer_id, bs.service_id, 1 AS quantity,
              s.service_name AS item_name, COALESCE(s.is_customizable, 0) AS is_customizable
       FROM bookings b
       INNER JOIN booking_service_selections bs ON bs.booking_id = b.id
       INNER JOIN services s ON s.id = bs.service_id
       WHERE b.id = ? AND b.customer_id = ? AND bs.service_id = ?
       LIMIT 1`,
      [bookingId, customerId, serviceId]
    );
    return rows.length && Number(rows[0].is_customizable || 0) === 1 ? rows[0] : null;
  }

  if (salesOrderId && inventoryId) {
    const rows = await transactionQuery(connection,
      `SELECT so.customer_id, soi.inventory_id, SUM(soi.qty) AS quantity,
              i.item_name, COALESCE(i.is_customizable, 0) AS is_customizable
       FROM sales_orders so
       INNER JOIN sales_order_items soi ON soi.order_id = so.id
       INNER JOIN inventory i ON i.id = soi.inventory_id
       WHERE so.id = ? AND so.customer_id = ? AND soi.inventory_id = ?
         AND (? IS NULL OR soi.variant_id = ?)
       GROUP BY so.customer_id, soi.inventory_id, i.item_name, i.is_customizable
       LIMIT 1`,
      [salesOrderId, customerId, inventoryId, variantId, variantId]
    );
    return rows.length && Number(rows[0].is_customizable || 0) === 1 ? rows[0] : null;
  }

  return null;
}

async function stageCustomizationRequestDraftsInTransaction(connection, {
  customerId,
  bookingId = null,
  salesOrderId = null,
  requests = [],
  uploadedReferences = [],
  allowTrustedReferencePaths = false
} = {}) {
  const cleanRequests = cleanCustomizationRequests(requests);
  if (!cleanRequests.length) return [];
  if ((!bookingId && !salesOrderId) || (bookingId && salesOrderId)) {
    throw new Error("A customization draft requires exactly one transaction target.");
  }

  const staged = [];
  for (const request of cleanRequests) {
    const trusted = await loadTrustedDraftTarget(connection, {
      customerId,
      bookingId,
      salesOrderId,
      inventoryId: request.inventoryId,
      serviceId: request.serviceId,
      variantId: request.variantId
    });
    if (!trusted) {
      throw Object.assign(new Error("A customization target is unavailable or is not customizable."), { statusCode: 409 });
    }

    const reference = (allowTrustedReferencePaths ? request.trustedReferenceImage : null) || (
      request.referenceImageIndex === null
        ? null
        : String(uploadedReferences[request.referenceImageIndex]?.path || "")
    );
    if (request.referenceImageIndex !== null && !reference.startsWith("/uploads/")) {
      throw Object.assign(new Error("A customization reference image could not be verified."), { statusCode: 400 });
    }
    if (!request.message && !reference) continue;

    await transactionQuery(connection,
      `INSERT INTO customization_request_drafts
       (customer_id, booking_id, sales_order_id, inventory_id, service_id, variant_id,
        line_key, item_name, quantity, message, reference_image)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         item_name = VALUES(item_name), quantity = VALUES(quantity),
         message = VALUES(message), reference_image = VALUES(reference_image)`,
      [
        customerId,
        bookingId,
        salesOrderId,
        request.inventoryId,
        request.serviceId,
        request.variantId,
        request.lineKey,
        trusted.item_name,
        Math.max(1, Number(trusted.quantity || 1)),
        request.message || null,
        reference || null
      ]
    );
    staged.push({ ...request, itemName: trusted.item_name, referenceImage: reference || null });
  }
  return staged;
}

async function activateConfirmedCustomizationRequestsInTransaction(connection, {
  bookingId = null,
  salesOrderId = null
} = {}) {
  if ((!bookingId && !salesOrderId) || (bookingId && salesOrderId)) return [];

  const transactionRows = bookingId
    ? await transactionQuery(connection,
        `SELECT id, booking_code AS transaction_code, customer_id, customer_name,
                status, event_type, event_date
         FROM bookings WHERE id = ? LIMIT 1 FOR UPDATE`,
        [bookingId]
      )
    : await transactionQuery(connection,
        `SELECT id, order_code AS transaction_code, customer_id, customer_name,
                status, payment_status, NULL AS event_type, NULL AS event_date
         FROM sales_orders WHERE id = ? LIMIT 1 FOR UPDATE`,
        [salesOrderId]
      );
  if (!transactionRows.length) return [];

  const transaction = transactionRows[0];
  const confirmed = bookingId
    ? ["confirmed", "completed"].includes(String(transaction.status || "").toLowerCase())
    : String(transaction.payment_status || "").toLowerCase() === "paid";
  if (!confirmed) return [];

  const drafts = await transactionQuery(connection,
    `SELECT * FROM customization_request_drafts
     WHERE ${bookingId ? "booking_id" : "sales_order_id"} = ?
       AND custom_request_id IS NULL
     ORDER BY id ASC
     FOR UPDATE`,
    [bookingId || salesOrderId]
  );

  const activated = [];
  for (const draft of drafts) {
    const trusted = await loadTrustedDraftTarget(connection, {
      customerId: transaction.customer_id,
      bookingId,
      salesOrderId,
      inventoryId: Number(draft.inventory_id || 0) || null,
      serviceId: Number(draft.service_id || 0) || null,
      variantId: Number(draft.variant_id || 0) || null
    });
    if (!trusted) continue;

    const initialMessage = String(draft.message || "").trim() || "Reference image attached for customization.";
    const result = await transactionQuery(connection,
      `INSERT INTO custom_item_requests
       (customer_id, customer_name, inventory_id, service_id, item_name, message,
        reference_image, status, request_type, booking_id, sales_order_id,
        customization_draft_id, event_date, event_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'Customization Request', ?, ?, ?, ?, ?)`,
      [
        transaction.customer_id,
        transaction.customer_name,
        draft.inventory_id || null,
        draft.service_id || null,
        trusted.item_name,
        initialMessage,
        draft.reference_image || null,
        bookingId,
        salesOrderId,
        draft.id,
        transaction.event_date || null,
        transaction.event_type || null
      ]
    );
    const requestId = Number(result.insertId || 0);
    if (!requestId) throw new Error("The confirmed customization request could not be activated.");

    await transactionQuery(connection,
      `INSERT INTO custom_request_messages
       (request_id, sender_role, sender_id, sender_name, message, image)
       VALUES (?, 'customer', ?, ?, ?, ?)`,
      [requestId, transaction.customer_id, transaction.customer_name, initialMessage, draft.reference_image || null]
    );
    await transactionQuery(connection,
      "UPDATE customization_request_drafts SET custom_request_id = ?, activated_at = NOW() WHERE id = ? AND custom_request_id IS NULL",
      [requestId, draft.id]
    );

    queueCustomRequestRealtimeEventAfterCommit(connection, {
      eventName: REALTIME_EVENTS.CUSTOM_REQUEST_CREATED,
      requestId,
      customerId: transaction.customer_id
    });
    activated.push({ requestId, draftId: Number(draft.id) });
  }

  if (bookingId) {
    const serviceRows = await transactionQuery(connection,
      `SELECT bs.service_id, bs.selection_json, s.service_name, s.category
       FROM booking_service_selections bs
       INNER JOIN services s ON s.id = bs.service_id
       WHERE bs.booking_id = ?
       ORDER BY bs.id ASC
       FOR UPDATE`,
      [bookingId]
    );
    for (const row of serviceRows) {
      let selection = {};
      try {
        selection = typeof row.selection_json === "string"
          ? JSON.parse(row.selection_json || "{}")
          : row.selection_json || {};
      } catch (_error) {
        continue;
      }
      const category = String(selection.category || row.category || "").trim();
      const normalized = category.toLowerCase();
      const requestType = normalized.includes("clown") || normalized.includes("magician")
        ? "Clown / Magician Request"
        : normalized.includes("sound")
          ? "Sound Operator Request"
          : normalized.includes("light")
            ? "Light Operator Request"
            : normalized.includes("host") || normalized.includes("emcee")
              ? "Host / Emcee Request"
              : null;
      if (!requestType) continue;
      const message = String(
        selection.special_hosting_requests
        || selection.special_performance_requests
        || selection.special_sound_requests
        || selection.special_lighting_requests
        || ""
      ).trim().slice(0, MAX_MESSAGE_LENGTH);
      const reference = String((selection.reference_images || []).find(image => String(image?.path || "").startsWith("/uploads/"))?.path || "");
      if (!message && !reference) continue;

      const existing = await transactionQuery(connection,
        "SELECT id FROM custom_item_requests WHERE booking_id = ? AND service_id = ? AND request_type = ? LIMIT 1 FOR UPDATE",
        [bookingId, Number(row.service_id), requestType]
      );
      if (existing.length) continue;
      const initialMessage = message || "Reference image attached for this service request.";
      const result = await transactionQuery(connection,
        `INSERT INTO custom_item_requests
         (customer_id, customer_name, inventory_id, service_id, item_name, message,
          reference_image, status, request_type, booking_id, event_date, event_type)
         VALUES (?, ?, NULL, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
        [
          transaction.customer_id,
          transaction.customer_name,
          Number(row.service_id),
          row.service_name,
          initialMessage,
          reference || null,
          requestType,
          bookingId,
          transaction.event_date || null,
          transaction.event_type || null
        ]
      );
      const requestId = Number(result.insertId || 0);
      if (!requestId) throw new Error("The confirmed service request could not be activated.");
      await transactionQuery(connection,
        `INSERT INTO custom_request_messages
         (request_id, sender_role, sender_id, sender_name, message, image)
         VALUES (?, 'customer', ?, ?, ?, ?)`,
        [requestId, transaction.customer_id, transaction.customer_name, initialMessage, reference || null]
      );
      queueCustomRequestRealtimeEventAfterCommit(connection, {
        eventName: REALTIME_EVENTS.CUSTOM_REQUEST_CREATED,
        requestId,
        customerId: transaction.customer_id
      });
      activated.push({ requestId, serviceId: Number(row.service_id), structured: true });
    }
  }
  return activated;
}

async function declineCustomizationRequestsForCancelledTransactionInTransaction(connection, {
  bookingId = null,
  salesOrderId = null
} = {}) {
  if ((!bookingId && !salesOrderId) || (bookingId && salesOrderId)) return [];
  const rows = await transactionQuery(connection,
    `SELECT id, customer_id
     FROM custom_item_requests
     WHERE ${bookingId ? "booking_id" : "sales_order_id"} = ?
       AND status <> 'declined'
     ORDER BY id ASC
     FOR UPDATE`,
    [bookingId || salesOrderId]
  );
  if (!rows.length) return [];

  await transactionQuery(connection,
    `UPDATE custom_item_requests
     SET status = 'declined', reviewed_at = COALESCE(reviewed_at, NOW())
     WHERE ${bookingId ? "booking_id" : "sales_order_id"} = ?
       AND status <> 'declined'`,
    [bookingId || salesOrderId]
  );
  for (const row of rows) {
    queueCustomRequestRealtimeEventAfterCommit(connection, {
      eventName: REALTIME_EVENTS.CUSTOM_REQUEST_UPDATED,
      requestId: Number(row.id),
      customerId: Number(row.customer_id)
    });
  }
  return rows.map(row => Number(row.id));
}

module.exports = {
  parseCustomizationRequests,
  cleanCustomizationRequests,
  stageCustomizationRequestDraftsInTransaction,
  activateConfirmedCustomizationRequestsInTransaction,
  declineCustomizationRequestsForCancelledTransactionInTransaction
};
