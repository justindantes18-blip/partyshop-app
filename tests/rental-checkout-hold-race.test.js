const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  checkoutSessionDisposition,
  createRentalCheckoutHoldService
} = require("../src/services/booking/rental-checkout-holds");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

function session(status, paymentStatus = "") {
  return {
    id: "cs_test",
    attributes: {
      status,
      payments: paymentStatus
        ? [{ attributes: { status: paymentStatus } }]
        : []
    }
  };
}

function candidate(overrides = {}) {
  return {
    attempt_id: 7,
    booking_id: 13,
    checkout_group_id: null,
    attempt_status: "awaiting_payment",
    updated_at: "2026-08-13 10:00:00",
    paymongo_checkout_id: "cs_test",
    ...overrides
  };
}

function harness({
  candidates = [candidate()],
  retrieveSession = async () => session("active"),
  expireSession = async () => session("expired"),
  reconcilePaid = async () => {}
} = {}) {
  let active = true;
  let releasedEventDates = 0;
  let releasedServiceTeams = 0;
  const calls = [];
  const errors = [];
  const service = createRentalCheckoutHoldService({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/^\s*SELECT/i.test(sql)) return active ? candidates : [];
      return { affectedRows: 0 };
    },
    withTransaction: async work => work({}),
    queryInTransaction: async (_connection, sql, params) => {
      calls.push({ sql, params });
      if (/^\s*SELECT/i.test(sql)) {
        if (!active) return [];
        const current = candidates[0];
        return [{
          id: current.attempt_id,
          booking_id: current.booking_id,
          checkout_group_id: current.checkout_group_id,
          paymongo_checkout_id: current.paymongo_checkout_id
        }];
      }
      if (/UPDATE checkout_attempts/i.test(sql) && active) {
        active = false;
        return { affectedRows: 1 };
      }
      return { affectedRows: 0 };
    },
    releaseEventDates: async () => {
      releasedEventDates += 1;
    },
    releaseServiceTeams: async () => {
      releasedServiceTeams += 1;
    },
    retrieveSession,
    releaseProducts: async () => {},
    expireSession,
    reconcilePaid,
    logError: (operation, error) => errors.push({ operation, error }),
    logPaid: () => {}
  });

  return {
    service,
    calls,
    errors,
    isActive: () => active,
    releasedEventDates: () => releasedEventDates,
    releasedServiceTeams: () => releasedServiceTeams
  };
}

test("checkout session state uses paid payment evidence before management status", () => {
  assert.equal(checkoutSessionDisposition(session("active", "paid")), "paid");
  assert.equal(checkoutSessionDisposition(session("expired")), "expired");
  assert.equal(checkoutSessionDisposition(session("active")), "active");
  assert.equal(checkoutSessionDisposition(session("mystery")), "unknown");
});

test("stale active session is expired externally before its attempt is released", async () => {
  const order = [];
  const { service, isActive, releasedEventDates } = harness({
    retrieveSession: async () => {
      order.push("retrieve");
      return session("active");
    },
    expireSession: async () => {
      order.push("expire");
      return session("expired");
    }
  });
  const originalMark = service.findStaleCandidates;
  assert.equal(typeof originalMark, "function");
  const result = await service.expireStaleRentalCheckoutHolds();
  order.push(isActive() ? "held" : "released");

  assert.deepEqual(order, ["retrieve", "expire", "released"]);
  assert.equal(result.released, 1);
  assert.equal(releasedEventDates(), 1);
});

test("already-expired session releases the stale internal attempt idempotently", async () => {
  let expireCalls = 0;
  const { service } = harness({
    retrieveSession: async () => session("expired"),
    expireSession: async () => {
      expireCalls += 1;
      return session("expired");
    }
  });
  const first = await service.expireStaleRentalCheckoutHolds();
  const second = await service.expireStaleRentalCheckoutHolds();

  assert.equal(first.released, 1);
  assert.equal(second.released, 0);
  assert.equal(expireCalls, 0);
});

test("two concurrent cleanup requests can release the same attempt only once", async () => {
  let active = true;
  const sharedCandidate = candidate();
  const service = createRentalCheckoutHoldService({
    query: async () => [sharedCandidate],
    withTransaction: async work => work({}),
    queryInTransaction: async (_connection, sql) => {
      if (/^\s*SELECT/i.test(sql)) {
        return active
          ? [{
              id: sharedCandidate.attempt_id,
              booking_id: sharedCandidate.booking_id,
              checkout_group_id: null,
              paymongo_checkout_id: sharedCandidate.paymongo_checkout_id
            }]
          : [];
      }
      if (/UPDATE checkout_attempts/i.test(sql) && active) {
        active = false;
        return { affectedRows: 1 };
      }
      return { affectedRows: 0 };
    },
    releaseEventDates: async () => {},
    releaseServiceTeams: async () => {},
    releaseProducts: async () => {},
    retrieveSession: async () => session("expired"),
    expireSession: async () => session("expired"),
    logError: () => {},
    logPaid: () => {}
  });

  const results = await Promise.all([
    service.expireStaleRentalCheckoutHolds(),
    service.expireStaleRentalCheckoutHolds()
  ]);

  assert.equal(results.reduce((sum, result) => sum + result.released, 0), 1);
});

test("PayMongo lookup or expiration ambiguity fails closed", async () => {
  const { service, errors, isActive, releasedEventDates } = harness({
    retrieveSession: async () => {
      throw new Error("network unavailable");
    }
  });
  const result = await service.expireStaleRentalCheckoutHolds();

  assert.equal(result.released, 0);
  assert.equal(result.held, 1);
  assert.equal(isActive(), true);
  assert.equal(releasedEventDates(), 0);
  assert.equal(errors.length, 1);
});

test("stale prepared rental attempt with no external session is safely released", async () => {
  let providerCalls = 0;
  const { service, calls } = harness({
    candidates: [candidate({
      attempt_status: "prepared",
      paymongo_checkout_id: null
    })],
    retrieveSession: async () => {
      providerCalls += 1;
      return session("active");
    }
  });
  const result = await service.expireStaleRentalCheckoutHolds();

  assert.equal(result.released, 1);
  assert.equal(providerCalls, 0);
  const transactionalSql = calls.map(call => call.sql).join("\n");
  assert.match(transactionalSql, /paymongo_checkout_id = NULL/);
  assert.match(transactionalSql, /checkout_url = NULL/);
  assert.match(transactionalSql, /response_json = JSON_OBJECT/);
  assert.match(transactionalSql, /payment_acknowledgment/);
  assert.match(transactionalSql, /balance_payment_acknowledgment/);
});

test("paid session discovered by cleanup is finalized and remains reserved", async () => {
  const { service, isActive, releasedEventDates } = harness({
    retrieveSession: async () => session("active", "paid")
  });
  const result = await service.expireStaleRentalCheckoutHolds();

  assert.equal(result.paid, 1);
  assert.equal(result.released, 0);
  assert.equal(isActive(), true);
  assert.equal(releasedEventDates(), 0);
});

test("payment winning during expiration remains held", async () => {
  let retrieves = 0;
  const { service, isActive } = harness({
    retrieveSession: async () => {
      retrieves += 1;
      return retrieves === 1
        ? session("active")
        : session("active", "paid");
    },
    expireSession: async () => {
      throw Object.assign(new Error("session has paid payment"), {
        response: { status: 400 }
      });
    }
  });
  const result = await service.expireStaleRentalCheckoutHolds();

  assert.equal(result.paid, 1);
  assert.equal(result.released, 0);
  assert.equal(isActive(), true);
});

test("ongoing payment ambiguity during expiration remains held", async () => {
  const { service, isActive } = harness({
    retrieveSession: async () => session("active"),
    expireSession: async () => {
      throw Object.assign(new Error("ongoing payment"), {
        response: { status: 400 }
      });
    }
  });
  const result = await service.expireStaleRentalCheckoutHolds();

  assert.equal(result.released, 0);
  assert.equal(result.held, 1);
  assert.equal(isActive(), true);
});

test("expiration winning the race makes the old provider session unpayable before release", async () => {
  let providerStatus = "active";
  const { service, isActive } = harness({
    retrieveSession: async () => session(providerStatus),
    expireSession: async () => {
      providerStatus = "expired";
      return session(providerStatus);
    }
  });

  const result = await service.expireStaleRentalCheckoutHolds();
  const oldCheckoutCanAcceptPayment = providerStatus === "active";

  assert.equal(result.released, 1);
  assert.equal(isActive(), false);
  assert.equal(oldCheckoutCanAcceptPayment, false);
});

test("an expired checkout resume notice is consumed exactly once", async () => {
  let noticePending = true;
  const service = createRentalCheckoutHoldService({
    query: async sql => {
      if (/^\s*SELECT/i.test(sql)) {
        return noticePending ? [{ id: 7 }] : [];
      }
      if (noticePending) {
        noticePending = false;
        return { affectedRows: 1 };
      }
      return { affectedRows: 0 };
    },
    logError: () => {},
    logPaid: () => {}
  });

  assert.equal(await service.consumeExpiredRentalCheckoutNotice({
    customerId: 3,
    attemptKey: "attempt-1"
  }), true);
  assert.equal(await service.consumeExpiredRentalCheckoutNotice({
    customerId: 3,
    attemptKey: "attempt-1"
  }), false);
});

test("candidate and compare-update SQL enforce the shared 15-minute policy for every booking type", async () => {
  const { service, calls } = harness();
  await service.expireStaleRentalCheckoutHolds({
    customerId: 3,
    attemptKey: "attempt-1",
    inventoryIds: [9],
    startDate: "2026-08-20",
    endDate: "2026-08-21"
  });

  assert.match(calls[0].sql, /ca\.updated_at <= DATE_SUB\(NOW\(\), INTERVAL 15 MINUTE\)/);
  assert.doesNotMatch(calls[0].sql, /INNER JOIN inventory/);
  assert.match(calls[0].sql, /EXISTS \(SELECT 1 FROM booking_items filtered_bi/);
  assert.match(calls[1].sql, /ca\.id = \?/);
  assert.match(calls[1].sql, /ca\.booking_id = \?/);
  assert.match(calls[1].sql, /ca\.updated_at <= DATE_SUB\(NOW\(\), INTERVAL 15 MINUTE\)/);
});

test("availability counts every active attempt until explicit cleanup changes its status", async () => {
  const { createBookingAvailabilitySnapshotLoader } = require("../src/services/booking/booking-availability");
  let reservationSql;
  const load = createBookingAvailabilitySnapshotLoader({ query: async (_connection, sql) => {
    if (/FROM inventory\s/.test(sql)) return [{ id: 9, quantity: 10, item_type: "for_rent" }];
    reservationSql = sql;
    return [{ inventory_id: 9, qty: 4, event_date: "2026-08-20", event_end_date: "2026-08-20" }];
  } });
  const result = await load({}, [9], "2026-08-20", "2026-08-20");
  assert.equal(result.get(9).available_quantity, 6);
  const statuses = [...reservationSql.matchAll(/'([a-z_]+)'/g)].map(match => match[1]);
  for (const status of ["prepared", "processing", "awaiting_payment", "provider_ambiguous", "provider_manual_review", "paid"]) assert.ok(statuses.includes(status), status);
  assert.doesNotMatch(reservationSql, /ca\.updated_at|DATE_SUB/);
});

test("PayMongo integration uses server-authenticated V1 retrieve and expire endpoints", () => {
  const paymongo = read("src/services/checkout/paymongo-checkout.js");
  assert.match(paymongo, /axios\.get\([\s\S]*checkout_sessions\/\$\{encodeURIComponent\(id\)\}/);
  assert.match(paymongo, /axios\.post\([\s\S]*checkout_sessions\/\$\{encodeURIComponent\(id\)\}\/expire/);
  assert.match(paymongo, /authorization:[\s\S]*getPayMongoAuthHeader/);
});

test("availability, prepare, resume, and final validation invoke centralized cleanup", () => {
  const serviceName = /expireStaleRentalCheckoutHolds/;
  for (const file of [
    "src/routes/checkout/checkout-availability-routes.js",
    "src/routes/booking/booking-create-routes.js",
    "src/routes/checkout/combined-checkout-prepare-routes.js",
    "src/routes/booking/booking-paymongo-checkout-routes.js"
  ]) {
    assert.match(read(file), serviceName);
  }
});

test("definitive expiration uses one short transaction for attempt failure and event-date release", () => {
  const cleanup = read("src/services/booking/rental-checkout-holds.js");
  assert.match(
    cleanup,
    /return withTransaction\(async connection => \{[\s\S]*FOR UPDATE[\s\S]*UPDATE checkout_attempts[\s\S]*releaseEventDates\(connection/
  );
  assert.match(cleanup, /lockedSessionId !== sessionId/);
  assert.doesNotMatch(
    cleanup.slice(
      cleanup.indexOf("return withTransaction(async connection"),
      cleanup.indexOf("async function expireStaleRentalCheckoutHolds")
    ),
    /retrieveSession\(|expireSession\(/
  );
});

test("rental hold patch contains no schema mutation", () => {
  const changed = [
    "src/services/checkout/paymongo-checkout.js",
    "src/services/booking/rental-checkout-holds.js",
    "src/services/booking/booking-availability.js",
    "src/routes/checkout/checkout-availability-routes.js",
    "src/routes/booking/booking-create-routes.js",
    "src/routes/checkout/combined-checkout-prepare-routes.js",
    "src/routes/booking/booking-paymongo-checkout-routes.js"
  ].map(read).join("\n");

  assert.doesNotMatch(changed, /ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE/i);
});
