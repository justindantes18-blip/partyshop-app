const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildCurrentAiBuilderRequirementAvailability
} = require("../src/services/ai/package-builder/ai-package-builder-availability");

const queryModulePath = require.resolve("../src/database/query");
const coreModulePath = require.resolve("../src/services/ai/package-builder/ai-package-builder-core");

function request(requirement) {
  return {
    eventType: "Birthday",
    eventDate: "2099-08-29",
    eventEndDate: "2099-08-29",
    eventStartTime: "15:30",
    eventEndTime: "19:30",
    guestCount: 50,
    useBasePackage: false,
    physicalRequirements: [requirement]
  };
}

function compatibility(key, eligibleIds = [], packageIds = []) {
  return new Map([[
    key,
    {
      eligibleIds: new Set(eligibleIds),
      packageCoverage: new Map(packageIds.map(id => [id, 1]))
    }
  ]]);
}

function dependencies(status = "CLEAR", rentalAvailable = true) {
  const calls = [];
  return {
    calls,
    serviceTeamReservations: {
      async checkRequiredTeamsReadOnly(values) {
        calls.push({ type: "service", values });
        return { overall_status: status };
      }
    },
    async previewCustomerFlexibleAvailability(values) {
      calls.push({ type: "rental", values });
      return {
        status: rentalAvailable ? "CLEAR" : "CONFLICT",
        rental_items: { available: rentalAvailable }
      };
    }
  };
}

test("current Builder service preview uses the authoritative read-only Service Team schedule", async () => {
  const requirement = { key: "photography_video", kind: "service", label: "Photography & Video", quantity: 1 };
  const deps = dependencies("CLEAR");
  const resultMetadata = {};
  const result = await buildCurrentAiBuilderRequirementAvailability({
    request: request(requirement),
    candidates: { services: [{ id: 44 }], rentals: [], basePackages: [] },
    initialAvailability: { photography_video: { available: true } },
    compatibility: compatibility("photography_video", [44]),
    resultMetadata,
    ...deps
  });
  assert.equal(result.photography_video.available, true);
  assert.equal(result.photography_video.verified, true);
  assert.equal(deps.calls[0].values.candidate.event_start_time, "15:30:00");
  assert.equal(deps.calls[0].values.candidate.event_end_time, "19:30:00");
  assert.deepEqual(deps.calls[0].values.services, [{ service_id: 44 }]);
  assert.deepEqual([...resultMetadata.availableServiceIds], [44]);
});

test("current Builder service preview marks a genuine Service Team conflict unavailable", async () => {
  const requirement = { key: "host_emcee", kind: "service", label: "Host / Emcee", quantity: 1 };
  const result = await buildCurrentAiBuilderRequirementAvailability({
    request: request(requirement),
    candidates: { services: [{ id: 51 }], rentals: [], basePackages: [] },
    initialAvailability: { host_emcee: { available: true } },
    compatibility: compatibility("host_emcee", [51]),
    ...dependencies("CONFLICT")
  });
  assert.equal(result.host_emcee.available, false);
  assert.equal(result.host_emcee.verified, true);
  assert.match(result.host_emcee.reason, /selected schedule/i);
});

test("current Builder preview records one technical Service result as unverified", async () => {
  const requirement = { key: "catering", kind: "service", label: "Catering", quantity: 1 };
  const result = await buildCurrentAiBuilderRequirementAvailability({
    request: request(requirement),
    candidates: { services: [{ id: 60 }], rentals: [], basePackages: [] },
    initialAvailability: { catering: { available: true } },
    compatibility: compatibility("catering", [60]),
    ...dependencies("UNABLE_TO_VERIFY")
  });

  assert.deepEqual(result.catering, {
    available: null,
    verified: false,
    reason: "Availability could not be confirmed right now."
  });
});

test("current Builder rental preview reuses the shared customer rental availability check", async () => {
  const requirement = { key: "chairs", kind: "rental", label: "Chairs", quantity: 50 };
  const deps = dependencies("CLEAR", false);
  const result = await buildCurrentAiBuilderRequirementAvailability({
    request: request(requirement),
    candidates: { services: [], rentals: [{ id: 70 }], basePackages: [] },
    initialAvailability: { chairs: { available: true } },
    compatibility: compatibility("chairs", [70]),
    ...deps
  });
  assert.equal(result.chairs.available, false);
  assert.equal(result.chairs.verified, true);
  assert.equal(deps.calls[0].type, "rental");
  assert.deepEqual(deps.calls[0].values.bookingItems, [{
    inventory_id: 70,
    qty: 50,
    item_type: "for_rent"
  }]);
});

test("Builder preview never consults Dashboard calendar labels", async () => {
  const requirement = { key: "photography_video", kind: "service", label: "Photography & Video", quantity: 1 };
  const deps = dependencies("CLEAR");
  const result = await buildCurrentAiBuilderRequirementAvailability({
    request: request(requirement),
    candidates: { services: [{ id: 44 }], rentals: [], basePackages: [] },
    initialAvailability: { photography_video: { available: true } },
    compatibility: compatibility("photography_video", [44]),
    ...deps
  });
  assert.equal(result.photography_video.available, true);
  assert.equal(deps.calls.some(call => JSON.stringify(call).includes("Bookings scheduled")), false);
});

test("technical Service uncertainty does not erase verified Service or Rental results", async () => {
  const requirements = [
    { key: "catering", kind: "service", label: "Catering", quantity: 1 },
    { key: "photography_video", kind: "service", label: "Photography & Video", quantity: 1 },
    { key: "chairs", kind: "rental", label: "Chairs", quantity: 50 }
  ];
  const resultMetadata = {};
  const result = await buildCurrentAiBuilderRequirementAvailability({
    request: {
      ...request(requirements[0]),
      physicalRequirements: requirements
    },
    candidates: {
      services: [{ id: 10 }, { id: 20 }],
      rentals: [{ id: 30 }],
      basePackages: []
    },
    initialAvailability: Object.fromEntries(requirements.map(item => [item.key, { available: true }])),
    compatibility: new Map([
      ["catering", { eligibleIds: new Set([10]), packageCoverage: new Map() }],
      ["photography_video", { eligibleIds: new Set([20]), packageCoverage: new Map() }],
      ["chairs", { eligibleIds: new Set([30]), packageCoverage: new Map() }]
    ]),
    resultMetadata,
    serviceTeamReservations: {
      async checkRequiredTeamsReadOnly({ services }) {
        return { overall_status: Number(services[0].service_id) === 10 ? "UNABLE_TO_VERIFY" : "CLEAR" };
      }
    },
    async previewCustomerFlexibleAvailability() {
      return { status: "CLEAR", rental_items: { available: true } };
    }
  });

  assert.equal(result.catering.verified, false);
  assert.equal(result.catering.available, null);
  assert.deepEqual(result.photography_video, { available: true, verified: true });
  assert.deepEqual(result.chairs, { available: true, verified: true });
  assert.deepEqual([...resultMetadata.unverifiedServiceIds], [10]);
  assert.deepEqual([...resultMetadata.availableServiceIds], [20]);
  assert.deepEqual([...resultMetadata.availableRentalIds], [30]);
});

test("confirmed Rental conflicts and technical Rental failures remain candidate-specific", async () => {
  const requirements = [
    { key: "chairs", kind: "rental", label: "Chairs", quantity: 50 },
    { key: "tables", kind: "rental", label: "Tables", quantity: 5 },
    { key: "photography_video", kind: "service", label: "Photography & Video", quantity: 1 }
  ];
  const run = rentalStatusById => buildCurrentAiBuilderRequirementAvailability({
    request: {
      ...request(requirements[0]),
      physicalRequirements: requirements
    },
    candidates: {
      services: [{ id: 20 }],
      rentals: [{ id: 30 }, { id: 40 }],
      basePackages: []
    },
    initialAvailability: Object.fromEntries(requirements.map(item => [item.key, { available: true }])),
    compatibility: new Map([
      ["chairs", { eligibleIds: new Set([30]), packageCoverage: new Map() }],
      ["tables", { eligibleIds: new Set([40]), packageCoverage: new Map() }],
      ["photography_video", { eligibleIds: new Set([20]), packageCoverage: new Map() }]
    ]),
    serviceTeamReservations: {
      async checkRequiredTeamsReadOnly() {
        return { overall_status: "CLEAR" };
      }
    },
    async previewCustomerFlexibleAvailability({ bookingItems }) {
      return rentalStatusById.get(Number(bookingItems[0].inventory_id));
    }
  });

  const conflict = await run(new Map([
    [30, { status: "CONFLICT", rental_items: { available: false } }],
    [40, { status: "CLEAR", rental_items: { available: true } }]
  ]));
  assert.equal(conflict.chairs.available, false);
  assert.equal(conflict.chairs.verified, true);
  assert.deepEqual(conflict.tables, { available: true, verified: true });

  const technical = await run(new Map([
    [30, { status: "SYSTEM_UNAVAILABLE", rental_items: { available: false } }],
    [40, { status: "CLEAR", rental_items: { available: true } }]
  ]));
  assert.equal(technical.chairs.available, null);
  assert.equal(technical.chairs.verified, false);
  assert.deepEqual(technical.tables, { available: true, verified: true });
  assert.deepEqual(technical.photography_video, { available: true, verified: true });
});

test("planning metadata retains unverified candidates and excludes confirmed conflicts", async () => {
  const requirement = { key: "host_emcee", kind: "service", label: "Host / Emcee", quantity: 1 };
  const resultMetadata = {};
  const result = await buildCurrentAiBuilderRequirementAvailability({
    request: request(requirement),
    candidates: {
      services: [{ id: 10 }, { id: 20 }, { id: 30 }],
      rentals: [],
      basePackages: []
    },
    initialAvailability: { host_emcee: { available: true } },
    compatibility: compatibility("host_emcee", [10, 20, 30]),
    resultMetadata,
    serviceTeamReservations: {
      async checkRequiredTeamsReadOnly({ services }) {
        const status = new Map([
          [10, "UNABLE_TO_VERIFY"],
          [20, "CONFLICT"],
          [30, "CLEAR"]
        ]).get(Number(services[0].service_id));
        return { overall_status: status };
      }
    },
    async previewCustomerFlexibleAvailability() {
      return { status: "CLEAR", rental_items: { available: true } };
    }
  });

  assert.deepEqual(result.host_emcee, { available: true, verified: true });
  assert.deepEqual([...resultMetadata.unverifiedServiceIds], [10]);
  assert.deepEqual([...resultMetadata.availableServiceIds], [30]);
  assert.equal(resultMetadata.availableServiceIds.has(20), false);
  assert.equal(resultMetadata.unverifiedServiceIds.has(20), false);
});

test("Builder candidate loading uses peak daily reservations and damaged/lost deductions", async () => {
  const queryModule = require(queryModulePath);
  const originalDbQuery = queryModule.dbQuery;
  let stock = {
    id: 70,
    item_name: "Chairs",
    category: "Furniture",
    item_type: "for_rent",
    description: "Event chairs",
    quantity: 100,
    damaged_quantity: 0,
    lost_quantity: 0,
    price: 25,
    price_unit: "per item",
    status: "available"
  };
  let reservations = [
    { inventory_id: 70, booking_id: 1, booking_code: "BK-1", booking_status: "confirmed", qty: 50, event_date: "2099-09-10", event_end_date: "2099-09-10" },
    { inventory_id: 70, booking_id: 2, booking_code: "BK-2", booking_status: "confirmed", qty: 50, event_date: "2099-09-11", event_end_date: "2099-09-11" }
  ];

  queryModule.dbQuery = async sql => {
    if (/FROM inventory\s+WHERE id IN/i.test(sql)) return [stock];
    if (/FROM booking_items bi/i.test(sql)) return reservations;
    if (/FROM inventory WHERE ai_builder_enabled/i.test(sql)) return [stock];
    return [];
  };
  delete require.cache[coreModulePath];

  try {
    const { createAiPackageBuilderCore } = require(coreModulePath);
    const core = createAiPackageBuilderCore({
      aiEnabled: false,
      callOpenAI: async () => "{}",
      extractJsonObjectFromText: value => value,
      normalizeCheckoutEventTypeKey: value => String(value || "").toLowerCase(),
      saveCurrentSession: async () => {}
    });
    const load = () => core.loadAiBuilderCandidates({
      eventType: "Birthday",
      eventDate: "2099-09-10",
      eventEndDate: "2099-09-11",
      guestCount: 50,
      cateringPax: null,
      requirements: [{ key: "chairs", kind: "rental", label: "Chairs", quantity: 50, priority: "must_have" }],
      useBasePackage: false,
      packageBuilderMode: true
    });

    const multiDay = await load();
    assert.equal(multiDay.rentals[0].available_quantity, 50);

    stock = { ...stock, damaged_quantity: 8, lost_quantity: 2 };
    reservations = [];
    const damagedAndLost = await load();
    assert.equal(damagedAndLost.rentals[0].available_quantity, 90);
  } finally {
    queryModule.dbQuery = originalDbQuery;
    delete require.cache[coreModulePath];
  }
});
