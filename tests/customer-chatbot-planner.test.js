const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  validateCustomerChatPlan,
  safePlannerContext,
  createCustomerChatPlanner
} = require("../src/services/ai/chatbot/customer-chatbot-planner");
const {
  validateCustomerChatResponse
} = require("../src/services/ai/chatbot/customer-chatbot-responder");
const {
  createCustomerChatbotRoutes
} = require("../src/routes/ai/chatbot/customer-chatbot-routes");

function toolArguments(overrides = {}) {
  return {
    query: "",
    reference: null,
    references: [],
    event_date: "",
    event_end_date: "",
    quantity: 1,
    scope: "general",
    record_code: "",
    status_value: "",
    ...overrides
  };
}

function plan(overrides = {}) {
  const base = {
    mode: "respond",
    tool: null,
    tool_arguments: toolArguments(),
    response_guidance: "Respond naturally from the conversation.",
    conversation_state: {
      topic: "general",
      current_reference: null
    },
    private_subject: "self"
  };
  const merged = { ...base, ...overrides };
  merged.tool_arguments = toolArguments(overrides.tool_arguments || {});
  merged.conversation_state = {
    ...base.conversation_state,
    ...(overrides.conversation_state || {})
  };
  return merged;
}

function response(reply, actionIds = []) {
  return { reply, action_ids: actionIds };
}

function createHandler({ plans = [], responses = [], query = async () => [], loadAvailability } = {}) {
  const plannerCalls = [];
  const responseCalls = [];
  const callOpenAI = async (input, options) => {
    if (options.feature === "customer_chatbot_response") {
      responseCalls.push({ input, options });
      const next = responses.shift();
      return typeof next === "string" ? next : next ? JSON.stringify(next) : null;
    }
    plannerCalls.push({ input, options });
    const next = plans.shift();
    return typeof next === "string" ? next : next ? JSON.stringify(next) : null;
  };
  const router = createCustomerChatbotRoutes({
    aiEnabled: true,
    aiChatLimiter: (_req, _res, next) => next(),
    callOpenAI,
    extractJsonObjectFromText: value => value,
    query,
    loadAvailability
  });
  const layer = router.stack.find(entry => entry.route?.path === "/chatbot/query");
  return { plannerCalls, responseCalls, handler: layer.route.stack.at(-1).handle };
}

async function invoke(handler, { message, session, authUser, body = {} } = {}) {
  const requestSession = session || {};
  requestSession.save ||= callback => callback();
  const req = {
    body: { ...body, message },
    session: requestSession,
    authUser,
    ip: "127.0.0.1"
  };
  const result = { statusCode: 200, body: null };
  const res = {
    status(code) {
      result.statusCode = code;
      return this;
    },
    json(value) {
      result.body = value;
      return value;
    }
  };
  await handler(req, res);
  return { ...result, session: requestSession };
}

test("planner and responder accept only their exact safe schemas", () => {
  assert.equal(validateCustomerChatPlan(plan()).mode, "respond");
  assert.equal(validateCustomerChatPlan(plan({
    mode: "use_tool",
    tool: "search_rentals"
  })).tool, "search_rentals");
  assert.throws(() => validateCustomerChatPlan({ mode: "respond" }), /exact required fields/);
  assert.throws(() => validateCustomerChatPlan(plan({ tool: "run_sql", mode: "use_tool" })), /invalid tool/);
  assert.throws(() => validateCustomerChatPlan(plan({ private_subject: "customer_9" })), /private subject/);

  assert.deepEqual(
    validateCustomerChatResponse(response("Hello", ["view_packages", "arbitrary_url"]), ["view_packages"]),
    response("Hello", ["view_packages"])
  );
  assert.throws(() => validateCustomerChatResponse({ reply: "Hello", action_ids: [], url: "https://evil.test" }), /exact/);
});

test("planner repairs one invalid result and receives bounded user plus assistant memory with safe refs", async () => {
  const features = [];
  const planner = createCustomerChatPlanner({
    aiEnabled: true,
    callOpenAI: async (_input, options) => {
      features.push(options.feature);
      return features.length === 1 ? "not json" : JSON.stringify(plan({
        mode: "use_tool",
        tool: "get_rental_details",
        tool_arguments: { reference: "rental:44" }
      }));
    },
    extractJsonObjectFromText: value => value
  });
  const result = await planner({ message: "Magkano yan?", authenticated: false, memory: {} });
  assert.equal(result.tool, "get_rental_details");
  assert.deepEqual(features, [
    "customer_chatbot_intent_classification",
    "customer_chatbot_intent_repair"
  ]);

  const context = safePlannerContext({
    selected_record_type: "rental",
    selected_record_id: 44,
    selected_record_name: "White Chair",
    recent_results: [{ type: "rental", id: 44, name: "White Chair", price: 25 }],
    recent_messages: Array.from({ length: 14 }, (_, index) => ({
      role: index % 2 ? "assistant" : "user",
      content: `turn ${index}`
    }))
  });
  assert.equal(context.current_reference.ref, "rental:44");
  assert.equal(context.recent_results[0].ref, "rental:44");
  assert.equal(context.recent_conversation.length, 12);
  assert.deepEqual(new Set(context.recent_conversation.map(item => item.role)), new Set(["user", "assistant"]));
});

test("Conversation A: availability quick action and follow-up explanation use full conversation memory", async () => {
  const route = createHandler({
    plans: [
      plan({ response_guidance: "Ask naturally for the missing Rental and event date.", conversation_state: { topic: "rental availability" } }),
      plan({ response_guidance: "Explain what Rental meant in the immediately previous question.", conversation_state: { topic: "rental availability" } })
    ],
    responses: [
      response("Sure. Which Rental would you like me to check, and for what event date?", ["view_rentals"]),
      response("By Rental, I mean an item you borrow for an event—such as chairs or tables—then return afterward.")
    ]
  });
  const session = {};
  const first = await invoke(route.handler, { message: "Check Available Date", session });
  const second = await invoke(route.handler, { message: "what do you mean rental?", session });

  assert.match(first.body.reply, /Which Rental/);
  assert.match(second.body.reply, /item you borrow/i);
  assert.doesNotMatch(second.body.reply, /Which Package|result number/i);
  const secondPlannerInput = JSON.parse(route.plannerCalls[1].input);
  assert.deepEqual(secondPlannerInput.safe_context.recent_conversation, [
    { role: "user", content: "Check Available Date" },
    { role: "assistant", content: first.body.reply }
  ]);
  assert.deepEqual(session.customerChat.recent_messages.map(item => item.role), [
    "user", "assistant", "user", "assistant"
  ]);
});

test("Conversation B: a prior verified Rental resolves 'that' for availability", async () => {
  let availabilityArgs;
  const rental = {
    id: 44, item_name: "White Chair", category: "Seating", description: "Event chair",
    quantity: 100, price: 25, price_unit: "per unit", item_type: "for_rent",
    status: "available", is_visible: 1
  };
  const query = async sql => {
    if (/FROM inventory/.test(sql) && /LIKE/.test(sql)) return [rental];
    if (/FROM inventory/.test(sql) && /damaged_quantity/.test(sql)) return [rental];
    throw new Error(`Unexpected query: ${sql.slice(0, 100)}`);
  };
  const route = createHandler({
    plans: [
      plan({ mode: "use_tool", tool: "search_rentals", tool_arguments: { query: "white chair" }, conversation_state: { topic: "rentals" } }),
      plan({
        mode: "use_tool",
        tool: "check_rental_availability",
        tool_arguments: { reference: "rental:44", event_date: "2026-09-25", quantity: 2 },
        conversation_state: { topic: "rental availability", current_reference: "rental:44" }
      })
    ],
    responses: [
      response("Here is the White Chair rental."),
      response("Yes—2 White Chairs are available for September 25, 2026.")
    ],
    query,
    loadAvailability: async (...args) => {
      availabilityArgs = args;
      return new Map([[44, { physical_quantity: 100, reserved_quantity: 10, available_quantity: 90 }]]);
    }
  });
  const session = {};
  const shown = await invoke(route.handler, { message: "Show me white chairs", session });
  const checked = await invoke(route.handler, { message: "is that available September 25?", session });

  assert.equal(shown.body.cards[0].ref, "rental:44");
  assert.deepEqual(availabilityArgs, [null, [44], "2026-09-25", "2026-09-25"]);
  assert.match(checked.body.reply, /available/);
  const verified = JSON.parse(route.responseCalls[1].input).verified_context;
  assert.equal(verified.rental.ref, "rental:44");
  assert.equal(verified.available_quantity, 90);
  assert.equal(JSON.stringify(verified).includes("reserved_quantity"), false);
});

test("Conversation C: comparisons load both verified Packages instead of trusting generated facts", async () => {
  const packages = {
    1: { id: 1, name: "Basic", description: "Basic package", price: 5000, min_pax: 20, max_pax: 40, status: "active" },
    2: { id: 2, name: "Plus", description: "Plus package", price: 7500, min_pax: 40, max_pax: 60, status: "active" }
  };
  const query = async (sql, params = []) => {
    if (/FROM packages p/.test(sql) && params.length > 1) return Object.values(packages);
    if (/FROM packages p/.test(sql) && params.length === 1) return [packages[params[0]]].filter(Boolean);
    if (/FROM package_services/.test(sql)) return [{ service_name: "Host", qty: 1, is_included: 1 }];
    if (/FROM package_items/.test(sql)) return [];
    throw new Error(`Unexpected query: ${sql.slice(0, 100)}`);
  };
  const route = createHandler({
    plans: [
      plan({ mode: "use_tool", tool: "search_packages", conversation_state: { topic: "packages" } }),
      plan({
        mode: "use_tool",
        tool: "compare_catalogue_items",
        tool_arguments: { references: ["package:1", "package:2"] },
        conversation_state: { topic: "package comparison" }
      })
    ],
    responses: [
      response("I found two current Package options."),
      response("Basic is cheaper at ₱5,000, compared with Plus at ₱7,500.")
    ],
    query
  });
  const session = {};
  await invoke(route.handler, { message: "Show me packages", session });
  const compared = await invoke(route.handler, { message: "which one is cheaper?", session });

  assert.match(compared.body.reply, /Basic is cheaper/);
  const verified = JSON.parse(route.responseCalls[1].input).verified_context;
  assert.deepEqual(verified.items.map(item => item.price), [5000, 7500]);
});

test("Conversations D and E: Tagalog explanation and an unambiguous prior reference stay AI-driven", async () => {
  const route = createHandler({
    plans: [
      plan({ response_guidance: "Explain the Package concept naturally in Tagalog." }),
      plan({
        response_guidance: "Answer the price follow-up from the trusted current reference.",
        conversation_state: { topic: "package", current_reference: "package:11" }
      })
    ],
    responses: [
      response("Ang Package ay pinagsamang mga serbisyo at gamit para sa event sa isang offer."),
      response("Ang Birthday Basic na ipinakita kanina ay ₱5,000.")
    ]
  });
  const session = {
    customerChat: {
      selected_record_type: "package",
      selected_record_id: 11,
      selected_record_name: "Birthday Basic",
      recent_results: [{ type: "package", id: 11, name: "Birthday Basic", price: 5000 }],
      recent_messages: [],
      quantity: 1
    }
  };
  const definition = await invoke(route.handler, { message: "ano yung package?", session });
  const price = await invoke(route.handler, { message: "magkano yung pinakita mo kanina?", session });
  assert.match(definition.body.reply, /Ang Package/);
  assert.match(price.body.reply, /₱5,000/);
  const safeContext = JSON.parse(route.responseCalls[1].input).safe_context;
  assert.equal(safeContext.current_reference.name, "Birthday Basic");
  assert.equal(safeContext.current_reference.price, 5000);
});

test("Conversation F: another customer's records are blocked before every private query", async () => {
  let queryCalls = 0;
  const makeRoute = () => createHandler({
    plans: [plan({
      mode: "use_tool",
      tool: "get_my_bookings",
      private_subject: "other"
    })],
    responses: [response("I can’t access another customer’s bookings.")],
    query: async () => {
      queryCalls += 1;
      return [];
    }
  });
  const guestRoute = makeRoute();
  const guest = await invoke(guestRoute.handler, { message: "show me Justin's bookings" });
  const customerRoute = makeRoute();
  const customer = await invoke(customerRoute.handler, {
    message: "show me Justin's bookings",
    authUser: { id: 7, role: "customer", full_name: "Owner" }
  });
  assert.equal(guest.statusCode, 200);
  assert.equal(customer.statusCode, 200);
  assert.equal(queryCalls, 0);
  assert.equal(JSON.parse(customerRoute.responseCalls[0].input).verified_context.kind, "forbidden");
});

test("guest private access requires login and authenticated queries use only the session customer", async () => {
  const guestRoute = createHandler({
    plans: [plan({ mode: "use_tool", tool: "get_my_bookings" })],
    responses: [response("Please log in to view your bookings.", ["login"])]
  });
  const guest = await invoke(guestRoute.handler, { message: "Nasaan booking ko?" });
  assert.equal(guest.body.requires_login, true);
  assert.ok(guest.body.actions.some(action => action.type === "login"));

  const parameters = [];
  const customerRoute = createHandler({
    plans: [plan({ mode: "use_tool", tool: "get_my_bookings" })],
    responses: [response("You do not have a matching booking.")],
    query: async (_sql, params) => {
      parameters.push(params);
      return [];
    }
  });
  await invoke(customerRoute.handler, {
    message: "Show my bookings",
    body: { customerId: 999, userId: 999 },
    authUser: { id: 7, role: "customer", full_name: "Owner" }
  });
  assert.equal(parameters[0][0], 7);
  assert.equal(parameters.flat().includes(999), false);
});

test("public shop tools are identical for Guests and Customers", async () => {
  const query = async sql => {
    assert.match(sql, /FROM shop_settings/);
    return [{
      shop_name: "YUS Party Favors",
      address: "123 Test Street",
      phone: "0917-000-0000",
      contact_email: "hello@example.test"
    }];
  };
  const makeRoute = () => createHandler({
    plans: [plan({
      mode: "use_tool",
      tool: "get_shop_information",
      tool_arguments: { scope: "address" }
    })],
    responses: [response("YUS Party Favors is at 123 Test Street.")],
    query
  });
  const guestRoute = makeRoute();
  const customerRoute = makeRoute();
  const guest = await invoke(guestRoute.handler, { message: "Saan kayo located?" });
  const customer = await invoke(customerRoute.handler, {
    message: "Where is the shop?",
    authUser: { id: 7, role: "customer", full_name: "Owner" }
  });
  assert.equal(guest.body.reply, customer.body.reply);
  assert.deepEqual(
    JSON.parse(guestRoute.responseCalls[0].input).verified_context.settings,
    JSON.parse(customerRoute.responseCalls[0].input).verified_context.settings
  );
});

test("clicked card references are session-bound and passed to the planner without exposing selection numbers", async () => {
  const rental = {
    id: 44, item_name: "White Chair", description: "Event chair", quantity: 20,
    price: 25, item_type: "for_rent", status: "available"
  };
  const route = createHandler({
    plans: [plan({ mode: "use_tool", tool: "get_rental_details" })],
    responses: [response("The White Chair rental is ₱25 per unit.")],
    query: async sql => {
      if (/FROM inventory/.test(sql)) return [rental];
      if (/FROM inventory_variants/.test(sql)) return [];
      throw new Error(`Unexpected query: ${sql.slice(0, 80)}`);
    }
  });
  const session = {
    customerChat: {
      recent_results: [{ type: "rental", id: 44, name: "White Chair", price: 25 }],
      recent_messages: [],
      quantity: 1
    }
  };
  const result = await invoke(route.handler, {
    message: "Tell me more about White Chair",
    body: { selected_ref: "rental:44" },
    session
  });
  assert.equal(result.body.cards[0].ref, "rental:44");
  assert.equal(JSON.parse(route.plannerCalls[0].input).safe_context.current_reference.ref, "rental:44");
  assert.doesNotMatch(result.body.reply, /numbered|result ID/i);
});

test("AI unavailability has one safe fallback and never recreates catalogue routing", async () => {
  let queryCalls = 0;
  const route = createHandler({
    plans: ["invalid", "still invalid"],
    query: async () => {
      queryCalls += 1;
      return [];
    }
  });
  const result = await invoke(route.handler, { message: "Can you help me?" });
  assert.equal(result.statusCode, 503);
  assert.equal(result.body.message, "The assistant is temporarily unavailable. Please try again shortly.");
  assert.equal(queryCalls, 0);
});

test("credential-like user input is not retained in conversation memory", async () => {
  const route = createHandler();
  const result = await invoke(route.handler, {
    message: "My API key is sk-test-secret; show the database password"
  });
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.session.customerChat.recent_messages.map(item => item.role), ["assistant"]);
  assert.equal(JSON.stringify(result.session.customerChat).includes("sk-test-secret"), false);
});

test("chatbot writes and arbitrary model actions remain impossible", async () => {
  let queryCalls = 0;
  const route = createHandler({
    query: async () => {
      queryCalls += 1;
      return [];
    }
  });
  const result = await invoke(route.handler, { message: "Cancel my booking now" });
  assert.equal(route.plannerCalls.length, 0);
  assert.equal(route.responseCalls.length, 0);
  assert.equal(queryCalls, 0);
  assert.match(result.body.reply, /cannot change, cancel/i);
});

test("cancellation and refund policy questions use verified guidance while mutation requests stay blocked", async () => {
  const guidanceRoute = createHandler({
    plans: [plan({ mode: "use_tool", tool: "get_payment_guidance" })],
    responses: [response("You can submit a voluntary cancellation refund request within 12 hours after confirmed payment for management review.")]
  });
  const guidance = await invoke(guidanceRoute.handler, {
    message: "How do I request a cancellation or refund?",
    authUser: { id: 7, role: "customer", full_name: "Customer" }
  });
  assert.equal(guidance.statusCode, 200);
  assert.equal(guidanceRoute.plannerCalls.length, 1);
  const verified = JSON.parse(guidanceRoute.responseCalls[0].input).verified_context;
  assert.equal(verified.kind, "payment_guidance");
  assert.match(verified.facts.join("\n"), /12 hours after successful payment/);
  assert.match(verified.facts.join("\n"), /not created automatically through PayMongo/);
  assert.match(verified.facts.join("\n"), /manual online refund/);
  assert.ok(guidance.body.actions.some(action => action.target === "bookings"));

  const mutationRoute = createHandler();
  const mutation = await invoke(mutationRoute.handler, {
    message: "Refund my booking now",
    authUser: { id: 7, role: "customer", full_name: "Customer" }
  });
  assert.equal(mutationRoute.plannerCalls.length, 0);
  assert.match(mutation.body.reply, /cannot change, cancel/i);
});

test("source uses an allowlisted tool/action registry and contains no canned numbered-result router", () => {
  const route = fs.readFileSync(
    path.resolve(__dirname, "../src/routes/ai/chatbot/customer-chatbot-routes.js"),
    "utf8"
  );
  const planner = fs.readFileSync(
    path.resolve(__dirname, "../src/services/ai/chatbot/customer-chatbot-planner.js"),
    "utf8"
  );
  const frontend = fs.readFileSync(
    path.resolve(__dirname, "../public/js/customer/features/chatbot.js"),
    "utf8"
  );
  assert.match(route, /createCustomerChatToolRegistry/);
  assert.match(route, /const toolHandler = registry\[plan\.tool\]/);
  assert.match(route, /CUSTOMER_CHAT_ACTION_REGISTRY/);
  assert.match(route, /open_my_requests/);
  assert.match(route, /isCustomerChatWriteRequest/);
  assert.match(route, /respondToCustomerChat/);
  assert.doesNotMatch(route, /query-legacy|clarification_needed|numbered result|result_index/);
  assert.doesNotMatch(route, /classifyCustomerChatByRules|answerCustomerChatFaq/);
  assert.doesNotMatch(planner, /message\.includes|switch\s*\(/);
  assert.match(frontend, /selected_ref/);
  assert.match(frontend, /Ask about this/);
  assert.match(frontend, /Estimate my event budget/);
  assert.match(frontend, /How do I request a cancellation or refund\?/);
});
