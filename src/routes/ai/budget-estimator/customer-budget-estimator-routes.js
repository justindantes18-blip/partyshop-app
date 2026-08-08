const express = require("express");
const db = require("../../../../db");

const {
  dbQuery
} = require("../../../database/query");

const {
  logServerError
} = require("../../../utils/shared/logger");

const {
  normalizeServiceCategory
} = require("../../../utils/shared/service-category");

function createCustomerBudgetEstimatorRoutes({
  aiEnabled,
  debug,
  aiBudgetEstimateLimiter,
  callOpenAI,
  extractJsonObjectFromText,
  isPlainObject,
  cleanAiBuilderText,
  validateAiBuilderEventDate,
  loadAiBuilderCandidates,
  aiBuilderCandidatePayload,
  aiBuilderTextMatches,
  safeParseAiJson
}) {
  const router = express.Router();

  async function estimateExtraItemsCost({
  selectedItems = []
} = {}) {
const inventoryRows = await dbQuery(
      `SELECT id, item_name, COALESCE(price,0) AS price, COALESCE(quantity,0) AS quantity
     FROM inventory
     ORDER BY item_name ASC`
  );

  const packageRows = await dbQuery(
    `SELECT name FROM packages`
  );

  const normalizeText = (value = "") =>
    String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const packageNames = new Set(
    (Array.isArray(packageRows) ? packageRows : []).map(row => normalizeText(row.name))
  );

  const breakdown = [];
  const missingNeeds = [];
  const selectedNeeds = [];
  let total = 0;

  for (const picked of selectedItems) {
    const originalName = String(picked.name || "").trim();
    const wantedNormalized = normalizeText(originalName);
    const qtyNeeded = Math.max(0, Number(picked.quantity || 0));

    if (!wantedNormalized || qtyNeeded <= 0) continue;

    // Skip package names so they are not treated as inventory items
    if (packageNames.has(wantedNormalized)) {
      continue;
    }

    const match = inventoryRows.find(row => {
      const itemNormalized = normalizeText(row.item_name);
      return itemNormalized === wantedNormalized;
    });

    if (!match) {
      missingNeeds.push(`${originalName} not found in inventory`);
      continue;
    }

    const availableQty = Math.max(0, Number(match.quantity || 0));
    const unitPrice = Math.max(0, Number(match.price || 0));
    const qtyUsed = Math.min(qtyNeeded, availableQty);
    const cost = qtyUsed * unitPrice;

    if (qtyUsed <= 0) {
      missingNeeds.push(`${originalName} is currently unavailable`);
      continue;
    }

    total += cost;
    selectedNeeds.push(originalName);

    breakdown.push({
      itemName: match.item_name,
      qtyNeeded,
      qtyUsed,
      availableQty,
      unitPrice,
      cost
    });

    if (availableQty < qtyNeeded) {
      missingNeeds.push(
        `${originalName} only has ${availableQty} available out of ${qtyNeeded} needed`
      );
    }
  }

  return { total, breakdown, selectedNeeds, missingNeeds };
}



function clampNumber(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

async function runBudgetEstimateWithAI({
  eventType,
  guestCount,
  budgetGoal,
  stylePreference,
  needs,
  packages,
  inventoryRows,
  bookings
}) {
const packageSummary = (packages || []).slice(0, 8).map(pkg => ({
      id: pkg.id,
    name: pkg.name,
    description: pkg.description || "",
    price: Number(pkg.price || 0)
  }));

const inventorySummary = (inventoryRows || []).slice(0, 25).map(i => ({
      id: i.id,
    item_name: i.item_name,
    quantity: Number(i.quantity || 0),
    price: Number(i.price || 0)
  }));

const historicalSummary = (bookings || []).slice(0, 15).map(b => ({
      event_type: b.event_type,
    package_name: b.package_name,
    amount: Number(b.amount || 0)
  }));

  const needsList = Object.entries(needs)
    .filter(([, v]) => v)
    .map(([k]) => k.replace("needs", ""))
    .join(", ") || "none";

  if (!aiEnabled) {
    const fallbackPackage = [...(packages || [])]
      .sort((a, b) => Number(a.price || 0) - Number(b.price || 0))[0] || null;
    const estimatedBudget = Number(fallbackPackage?.price || budgetGoal || 0);

    return {
      mock: true,
      recommendedPackageId: fallbackPackage?.id || null,
      estimatedBudget,
      budgetRange: {
        low: estimatedBudget,
        mid: estimatedBudget,
        high: estimatedBudget
      },
      budgetStatus: {
        level: "within",
        label: "AI disabled",
        message: "AI is disabled for development."
      },
      selectedItems: [],
      selectedNeeds: needsList === "none" ? [] : needsList.split(", "),
      missingNeeds: [],
      reductionTips: [],
      reasoning: ["AI is temporarily disabled while the website is being fixed."]
    };
  }

  const prompt = `You are a party planning budget estimator for Yus Party Shop in the Philippines.
All prices are in Philippine Peso (₱). Do NOT invent prices — only use the inventory and package data given.

Given the customer's event details, available packages, inventory prices, and historical bookings, return a single JSON budget estimate.

Customer Event:
- Event type: ${eventType}
- Guest count: ${guestCount}
- Style: ${stylePreference}
- Needs: ${needsList}

Available Packages:
${JSON.stringify(packageSummary)}

Inventory:
${JSON.stringify(inventorySummary)}

Historical Bookings (reference only):
${JSON.stringify(historicalSummary)}

Instructions:
1. Pick the single best package ID from the list based only on event type, guest count, style preference, selected items needed, package suitability, and actual prices. Do not use the target budget when choosing the recommendation.
2. Infer realistic quantities using the customer's event type, guest count, selected needs, package contents, available inventory, and historical bookings.
3. Do not use fixed quantity formulas unless strongly supported by the data.
4. Set budgetRange as a realistic range around the estimate, not a fixed answer. Round all values to whole numbers.
5. Do not base the estimatedBudget on the target budget. Estimate it using the package price, guest count, style preference, selected needs, and realistic item quantities.
6. Return selectedItems only as actual inventory items, never package names.
7. If a package is recommended, keep it only in recommendedPackageId and do not repeat the package name inside selectedItems.
8. For large guest counts such as 100 guests, do not return quantity 1 for chairs or tables unless clearly justified by the package contents and inventory data.
9. selectedNeeds should list included item labels. missingNeeds should only list items that are truly unavailable or insufficient in inventory.
10. Only return reductionTips if the estimate exceeds the target budget.
11. Do not decide the final budget status in reasoning. Use reasoning only to explain the package choice, price drivers, and selected items.

Return ONLY this JSON, no markdown, no explanation:
{
  "recommendedPackageId": <number or null>,
  "estimatedBudget": <number>,
  "budgetRange": { "low": <number>, "mid": <number>, "high": <number> },
  "budgetStatus": { "level": "within|slightly_above|far_above", "label": "<short label>", "message": "<one sentence>" },
  "selectedItems": [
    {
      "name": "<item name>",
      "quantity": <number>,
      "unitPrice": <number>,
      "subtotal": <number>
    }
  ],
  "selectedNeeds": ["<item label>"],
  "missingNeeds": ["<item label>"],
  "reductionTips": ["<tip>"],
  "reasoning": ["<sentence 1>", "<sentence 2>"]
}`;

  const raw = await callOpenAI(prompt, {
  temperature: 0,
  num_predict: 2000,   // Increased from 500 to handle full budget JSON output
  timeout: 120000      // Increased from 30s to 2 minutes for large prompts
});

    if (debug) console.log("BUDGET AI RAW STRING:", JSON.stringify(raw));

    let parsed = null;

    try {
      const jsonText = extractJsonObjectFromText(raw || "");
      parsed = JSON.parse(jsonText);
    } catch (err) {
      logServerError("parse budget AI response", err);
      return null;
    }

    if (debug) console.log("BUDGET AI PARSED:", parsed);

    return parsed;
}

function aiBuilderRequirementKey(category) {
  return ({ "Catering": "catering", "Photography & Video": "photography", "Host / Emcee": "host_emcee", "Clown / Magician": "clown_magician", "Sound Operator": "sound_operator", "Light Operator": "light_operator" })[normalizeServiceCategory(category)] || "service";
}

async function handleTrustedBudgetEstimate(req, res) {
  try {
    if (!aiEnabled) return res.status(503).json({ message: "The AI Budget Estimator is temporarily unavailable." });
    const body = isPlainObject(req.body) ? req.body : {};
    const eventType = cleanAiBuilderText(body.event_type, 100);
    const eventDate = validateAiBuilderEventDate(body.event_date);
    const guestCount = Number(body.guest_count);
    const cateringPax = body.catering_pax == null || body.catering_pax === "" ? null : Number(body.catering_pax);
    const budgetText = typeof body.target_budget === "number" ? String(body.target_budget) : String(body.target_budget || "").trim();
    const targetBudget = Number(budgetText);
    const stylePreference = cleanAiBuilderText(body.style_preference || "", 100);
    const optionalNotes = cleanAiBuilderText(body.optional_notes || "", 1000);
    const allowedCategories = new Set(["Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator"]);
    const rentalDefinitions = new Map(Object.entries({ chairs: "Chairs", tables: "Tables", tents: "Tents", backdrops: "Backdrops", sound_equipment: "Sound Equipment", lighting_equipment: "Lighting Equipment", photo_booth_props: "Photo Booth Props" }));
    const shopDefinitions = new Map(Object.entries({ balloons: "Balloons", decorations: "Decorations", souvenirs: "Souvenirs", party_favors: "Party Favors", invitations: "Invitations", tableware: "Tableware", personalized_items: "Personalized Items" }));
    const neededServices = Array.isArray(body.needed_services) ? body.needed_services.map(value => normalizeServiceCategory(cleanAiBuilderText(value, 100))) : [];
    const normalizePhysicalNeeds = (value, definitions, kind) => {
      if (!Array.isArray(value) || value.length > 20) throw Object.assign(new Error(`Invalid ${kind} requirements.`), { statusCode: 400 });
      const seen = new Set();
      return value.map(entry => {
        if (!isPlainObject(entry) || Object.keys(entry).some(key => !["key", "label", "quantity"].includes(key))) throw Object.assign(new Error(`Invalid ${kind} requirement.`), { statusCode: 400 });
        const key = cleanAiBuilderText(entry.key, 80).toLowerCase(); const label = cleanAiBuilderText(entry.label, 120); const quantity = Number(entry.quantity);
        if (!definitions.has(key) || definitions.get(key) !== label || seen.has(key) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000 || key === "decorations" && quantity !== 1) throw Object.assign(new Error(`Invalid or duplicate ${kind} requirement.`), { statusCode: 400 });
        seen.add(key); return { key, kind, label, priority: "preferred", quantity };
      });
    };
    const rentalRequirements = normalizePhysicalNeeds(body.needed_rentals || [], rentalDefinitions, "rental");
    const shopRequirements = normalizePhysicalNeeds(body.needed_shop_items || [], shopDefinitions, "shop item");
    if (!eventType) throw Object.assign(new Error("Event type is required."), { statusCode: 400 });
    if (String(body.event_type || "").trim().length > 100) throw Object.assign(new Error("Event type must be 100 characters or fewer."), { statusCode: 400 });
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 100) throw Object.assign(new Error("Guest count must be a whole number from 1 to 100."), { statusCode: 400 });
    if (!/^\d+(?:\.\d{1,2})?$/.test(budgetText) || !Number.isFinite(targetBudget) || targetBudget < 1 || targetBudget > 10000000) throw Object.assign(new Error("Target Budget must be from ₱1 to ₱10,000,000 with no more than two decimal places."), { statusCode: 400 });
    if (String(body.style_preference || "").trim().length > 100) throw Object.assign(new Error("Style Preference must be 100 characters or fewer."), { statusCode: 400 });
    if (String(body.optional_notes || "").trim().length > 1000) throw Object.assign(new Error("Optional Notes must be 1,000 characters or fewer."), { statusCode: 400 });
    if (neededServices.length > 6 || new Set(neededServices).size !== neededServices.length || neededServices.some(value => !allowedCategories.has(value))) throw Object.assign(new Error("One or more selected Services are invalid."), { statusCode: 400 });
    const cateringSelected = neededServices.includes("Catering");
    if (cateringSelected && (!Number.isInteger(cateringPax) || cateringPax < 1 || cateringPax > 100)) throw Object.assign(new Error("Catering Pax must be a whole number from 1 to 100."), { statusCode: 400 });
    if (!cateringSelected && cateringPax !== null) throw Object.assign(new Error("Catering Pax is only accepted when Catering is selected."), { statusCode: 400 });

    const requirements = [...neededServices.map(category => ({ key: aiBuilderRequirementKey(category), kind: "service", label: category, priority: "preferred", quantity: 1 })), ...rentalRequirements, ...shopRequirements];
    const candidates = await loadAiBuilderCandidates({ eventType, eventDate, guestCount, cateringPax, requirements, useBasePackage: true, includeOperatorServices: true });
    if (neededServices.some(category => ["Sound Operator", "Light Operator"].includes(category))) {
      const extraRows = await dbQuery("SELECT id, service_name, category, price, price_unit, min_pax, max_pax FROM services WHERE status = 'active' AND ai_builder_enabled = 1 AND category IN (?) ORDER BY id", [neededServices.filter(category => ["Sound Operator", "Light Operator"].includes(category))]);
      for (const row of extraRows) {
        const pax = guestCount;
        if (Number(row.min_pax || 0) > pax || (Number(row.max_pax || 0) > 0 && Number(row.max_pax) < pax)) continue;
        candidates.services.push({ id: Number(row.id), name: row.service_name, category: normalizeServiceCategory(row.category), price: Number(row.price || 0), price_unit: row.price_unit || "per service" });
      }
    }
    candidates.services = candidates.services.filter(service => neededServices.includes(normalizeServiceCategory(service.category)));
    const payload = aiBuilderCandidatePayload(candidates);
    const promptInput = { event_type: eventType, event_date: eventDate, guest_count: guestCount, catering_pax: cateringSelected ? cateringPax : null, target_budget: targetBudget, style_preference: stylePreference, needed_services: neededServices, optional_notes: optionalNotes };
    const prompt = `Select a useful planning estimate from only these trusted candidates. Every Inventory selection must trace to one submitted physical requirement_key and match its kind and label. Return JSON only. Do not return prices or totals. Input: ${JSON.stringify({ ...promptInput, needed_rentals: rentalRequirements, needed_shop_items: shopRequirements })} Candidates: ${JSON.stringify(payload)} Schema: {"recommended_package_id":number|null,"selected_service_ids":number[],"selected_inventory":[{"inventory_id":number,"requirement_key":string,"quantity":number}],"alternative_package_ids":number[],"reasoning":string[],"reduction_tips":string[],"missing_needs":string[]}`;
    const validate = value => {
      if (!isPlainObject(value)) throw new Error("Response must be a JSON object.");
      const packageMap = new Map(candidates.basePackages.map(row => [row.id, row]));
      const serviceMap = new Map(candidates.services.map(row => [row.id, row]));
      const inventoryMap = new Map([...candidates.rentals, ...candidates.shopItems].map(row => [row.id, row]));
      const physicalRequirementMap = new Map([...rentalRequirements, ...shopRequirements].map(row => [row.key, row]));
      const packageId = value.recommended_package_id == null ? null : Number(value.recommended_package_id);
      const serviceIds = Array.isArray(value.selected_service_ids) ? value.selected_service_ids.map(Number) : [];
      const inventory = Array.isArray(value.selected_inventory) ? value.selected_inventory : [];
      const alternativeIds = Array.isArray(value.alternative_package_ids) ? value.alternative_package_ids.map(Number).slice(0, 3) : [];
      if (packageId !== null && !packageMap.has(packageId)) throw new Error("Unknown Package ID.");
      if (new Set(serviceIds).size !== serviceIds.length || serviceIds.some(id => !serviceMap.has(id))) throw new Error("Unknown or duplicate Service ID.");
      if (new Set(alternativeIds).size !== alternativeIds.length || alternativeIds.some(id => !packageMap.has(id) || id === packageId)) throw new Error("Unknown or duplicate alternative Package ID.");
      const packageCoverage = new Map();
      for (const requirement of physicalRequirementMap.values()) { const component = (packageId ? packageMap.get(packageId)?.included_components || [] : []).find(item => item.kind === requirement.kind && aiBuilderTextMatches(item.text, requirement)); packageCoverage.set(requirement.key, Math.min(requirement.quantity, Math.max(0, Number(component?.included_quantity || 0)))); }
      const seenInventory = new Set(); const seenRequirements = new Set();
      const selectedInventory = inventory.map(entry => { const id = Number(entry?.inventory_id); const key = cleanAiBuilderText(entry?.requirement_key, 80).toLowerCase(); const quantity = Number(entry?.quantity); const candidate = inventoryMap.get(id); const requirement = physicalRequirementMap.get(key); const candidateKind = candidate?.type === "for_sale" ? "shop_item" : "rental"; const remaining = requirement ? Math.max(0, requirement.quantity - Number(packageCoverage.get(key) || 0)) : 0; if (!candidate || !requirement || candidateKind !== requirement.kind || !aiBuilderTextMatches(`${candidate.name} ${candidate.category}`, requirement) || seenInventory.has(id) || seenRequirements.has(key) || !Number.isInteger(quantity) || quantity < 1 || quantity > remaining || quantity > Number(candidate.available_quantity || 0)) throw new Error("Unknown, unrelated, duplicate, or unavailable Inventory selection."); seenInventory.add(id); seenRequirements.add(key); return { candidate, requirement, quantity, packageCoveredQuantity: Number(packageCoverage.get(key) || 0) }; });
      return { package: packageId ? packageMap.get(packageId) : null, services: serviceIds.map(id => serviceMap.get(id)), inventory: selectedInventory, packageCoverage, alternatives: alternativeIds.map(id => packageMap.get(id)), reasoning: (Array.isArray(value.reasoning) ? value.reasoning : []).map(text => cleanAiBuilderText(text, 300)).filter(Boolean).slice(0, 6), reductionTips: (Array.isArray(value.reduction_tips) ? value.reduction_tips : []).map(text => cleanAiBuilderText(text, 300)).filter(Boolean).slice(0, 6), missingNeeds: (Array.isArray(value.missing_needs) ? value.missing_needs : []).map(text => cleanAiBuilderText(text, 200)).filter(Boolean).slice(0, 10) };
    };
    let selection; let firstProblem = "";
    try { selection = validate(safeParseAiJson(await callOpenAI(prompt, { temperature: 0, num_predict: 1400, timeout: 60000 }))); }
    catch (error) { firstProblem = cleanAiBuilderText(error.message, 300); }
    if (!selection) {
      try { selection = validate(safeParseAiJson(await callOpenAI(`${prompt}\nYour previous response was invalid: ${firstProblem}. Repair it once. Return corrected JSON only.`, { temperature: 0, num_predict: 1400, timeout: 60000 }))); }
      catch (error) { if (/timeout|network|provider|fetch|api/i.test(String(error.message || ""))) throw Object.assign(new Error("The AI Budget Estimator is temporarily unavailable."), { statusCode: 503 }); throw Object.assign(new Error("The AI Budget Estimator could not produce a valid estimate. Please try again."), { statusCode: 422 }); }
    }
    const includedServiceIds = new Set(selection.package?.included_service_ids || []);
    const services = selection.services.filter(row => !includedServiceIds.has(row.id)).map(row => ({ id: row.id, name: row.name, quantity: 1, unit_price: Number(row.price), subtotal: Number(row.price) }));
    const inventory = selection.inventory.map(row => ({ id: row.candidate.id, requirement_key: row.requirement.key, name: row.candidate.name, type: row.candidate.type, requested_quantity: row.requirement.quantity, package_covered_quantity: row.packageCoveredQuantity, additional_quantity: row.quantity, quantity: row.quantity, unit_price: Number(row.candidate.price), subtotal: Number(row.candidate.price) * row.quantity }));
    const physicalMissing = [...rentalRequirements, ...shopRequirements].flatMap(requirement => { const covered = Number(selection.packageCoverage.get(requirement.key) || 0); const selected = inventory.find(item => item.requirement_key === requirement.key); const supplied = covered + Number(selected?.additional_quantity || 0); return supplied < requirement.quantity ? [`${requirement.label}: ${supplied} of ${requirement.quantity} can currently be estimated.`] : []; });
    const packageTotal = Number(selection.package?.price || 0); const additionsTotal = [...services, ...inventory].reduce((sum, row) => sum + row.subtotal, 0); const estimatedTotal = Number((packageTotal + additionsTotal).toFixed(2));
    const difference = Number((estimatedTotal - targetBudget).toFixed(2)); const percent = targetBudget ? Number((Math.abs(difference) / targetBudget * 100).toFixed(1)) : 0;
    const budgetStatus = difference > 0 ? { level: "above", label: `${formatPesoServer(difference)} above target`, message: `The estimate is ${percent}% above your target, but remains useful as a planning reference.` } : { level: "within", label: `${formatPesoServer(Math.abs(difference))} remaining`, message: "The current estimate is within your Target Budget." };
    const alternativeResults = selection.alternatives.map(row => {
      const alternativeServices = new Set(row.included_service_ids || []); const alternativeInventory = new Set(row.included_inventory_ids || []);
      const alternativeAdditions = services.filter(item => !alternativeServices.has(item.id)).reduce((sum, item) => sum + item.subtotal, 0) + inventory.filter(item => !alternativeInventory.has(item.id)).reduce((sum, item) => sum + item.subtotal, 0);
      const total = Number((Number(row.price || 0) + alternativeAdditions).toFixed(2));
      return { id: row.id, name: row.name, price: Number(row.price), estimated_total: total, difference: Number((total - targetBudget).toFixed(2)) };
    });
    const coveredNeeds = requirements.filter(requirement => requirement.kind === "service" ? (selection.package?.included_components || []).some(component => component.kind === "service" && aiBuilderTextMatches(component.text, requirement)) : Number(selection.packageCoverage.get(requirement.key) || 0) >= requirement.quantity).map(requirement => requirement.label);
    return res.json({ estimated_total: estimatedTotal, target_budget: targetBudget, difference, difference_percent: percent, budget_status: budgetStatus, recommended_package: selection.package ? { id: selection.package.id, name: selection.package.name, description: selection.package.description, price: Number(selection.package.price), reason: selection.reasoning[0] || "Selected from current eligible Packages.", covered_needs: coveredNeeds } : null, additions: { services, rentals: inventory.filter(row => row.type !== "for_sale"), shop_items: inventory.filter(row => row.type === "for_sale") }, missing_needs: [...selection.missingNeeds, ...physicalMissing], unpriced_factors: ["Delivery location", "Final event-time availability", ...(optionalNotes ? ["Custom requests mentioned in Optional Notes"] : [])], alternatives: alternativeResults, reasoning: selection.reasoning, reduction_tips: difference > 0 ? selection.reductionTips : [], disclaimer: "This is a planning estimate, not a final quotation. Final prices and availability require confirmation." });
  } catch (error) {
    const status = [400, 422, 429, 503].includes(Number(error.statusCode)) ? Number(error.statusCode) : 500;
    if (status === 500) logServerError("generate trusted budget estimate", error);
    return res.status(status).json({ message: status === 500 ? "Unable to prepare the budget estimate right now." : error.message });
  }
}

function formatPesoServer(value) { return `₱${Number(value || 0).toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`; }

router.post(
  "/budget-estimate",
  aiBudgetEstimateLimiter,
  async (req, res) => {
  return handleTrustedBudgetEstimate(req, res);
  const {
    eventType,
    guestCount,
    budgetGoal,
    stylePreference,
    needsTables,
    needsChairs,
    needsDecorations,
    needsLights
  } = req.body || {};

  const cleanEventType = String(eventType || "").trim();
  const cleanStylePreference = String(stylePreference || "simple").trim();
  const cleanGuestCount = Number(guestCount);
  const cleanBudgetGoal = Number(budgetGoal);

  if (!cleanEventType) {
    return res.status(400).json({ message: "Event type is required." });
  }

  if (cleanEventType.length > 100) {
    return res.status(400).json({
      message: "Event type must be 100 characters or fewer."
    });
  }

  if (cleanStylePreference.length > 100) {
    return res.status(400).json({
      message: "Style preference must be 100 characters or fewer."
    });
  }

  if (
    !Number.isFinite(cleanGuestCount)
    || !Number.isInteger(cleanGuestCount)
    || cleanGuestCount < 1
  ) {
    return res.status(400).json({
      message: "Guest count must be a whole number from 1 to 100."
    });
  }

  if (cleanGuestCount > 100) {
    return res.status(400).json({
      message: "We only cater events with up to 100 guests. Please contact Yus Party Shop directly for larger events."
    });
  }

  if (
    !Number.isFinite(cleanBudgetGoal)
    || cleanBudgetGoal < 0
    || cleanBudgetGoal > 10000000
  ) {
    return res.status(400).json({
      message: "Budget goal must be a number from 0 to 10000000."
    });
  }

  const needs = {
    needsTables: Boolean(needsTables),
    needsChairs: Boolean(needsChairs),
    needsDecorations: Boolean(needsDecorations),
    needsLights: Boolean(needsLights)
  };

  db.query(
    `SELECT id, name, description, image, price FROM packages ORDER BY price ASC`,
    (pkgErr, packages) => {
      if (pkgErr) {
        return res.status(500).json({
          message: "Unable to prepare the budget estimate right now."
        });
      }

      const packageList = Array.isArray(packages) ? packages : [];

      if (!packageList.length) {
        return res.json({
          recommendedPackage: null,
          alternatives: [],
          estimatedBudget: 0,
          budgetRange: { low: 0, mid: 0, high: 0 },
          selectedNeeds: [],
          missingNeeds: [],
          budgetStatus: { level: "no_match", label: "No package available", message: "No active packages are currently available." },
          reductionTips: [],
          reasoning: ["No active packages available."],
          disclaimer: "Estimated prices are for planning only."
        });
      }

      db.query(
        `SELECT id, item_name, quantity, price
          FROM inventory
          WHERE COALESCE(quantity, 0) > 0
          ORDER BY item_name ASC
          LIMIT 40`,
        (invErr, inventoryRows) => {
          if (invErr) {
            return res.status(500).json({
              message: "Unable to prepare the budget estimate right now."
            });
          }

          db.query(
            `
              SELECT 
                event_type,
                package_name,
                ROUND(AVG(amount), 0) AS amount,
                COUNT(*) AS booking_count
              FROM bookings
              WHERE amount IS NOT NULL
                AND status <> 'awaiting_payment'
                AND event_type = ?
              GROUP BY event_type, package_name
              ORDER BY booking_count DESC, amount DESC
              LIMIT 15
              `,
            [cleanEventType],
                async (bookErr, bookings) => {

              try {
              const aiResult = await runBudgetEstimateWithAI({
                eventType: cleanEventType,
                guestCount: cleanGuestCount,
                budgetGoal: cleanBudgetGoal,
                stylePreference: cleanStylePreference,
                needs,
                packages: packageList,
                inventoryRows,
                bookings
              });

              if (!aiResult) {
                return res.status(500).json({
                  message: "AI estimator did not return a result. Please try again."
                });
              }

                  const recommendedId = Number(aiResult.recommendedPackageId);
                  const best = packageList.find(p => Number(p.id) === recommendedId) || null;

                  const alternatives = packageList
                    .filter(p => Number(p.id) !== Number(best?.id))
                    .slice(0, 3)
                    .map(a => ({
                      id: a.id,
                      name: a.name,
                      price: Number(a.price || 0)
                    }));

                  const packagePrice = Number(best?.price || 0);
                  const aiEstimatedBudget = Number(aiResult.estimatedBudget || 0);

                  const selectedItems = Array.isArray(aiResult.selectedItems) ? aiResult.selectedItems : [];
                  const stockCheck = await estimateExtraItemsCost({ selectedItems });

                  const aiExtrasTotal = Array.isArray(stockCheck.breakdown)
                    ? stockCheck.breakdown.reduce((sum, item) => sum + Number(item.cost || 0), 0)
                    : 0;

                  // AI-first total
                  let computedTotal = aiEstimatedBudget;

                  // fallback only if AI output is invalid or unrealistically low
                  if (!computedTotal || computedTotal < packagePrice) {
                    computedTotal = Math.max(
                      Math.round(packagePrice + aiExtrasTotal),
                      packagePrice
                    );
                  }

                  const estimatedBudget = computedTotal;
                  const low = Math.round(estimatedBudget * 0.95);
                  const mid = estimatedBudget;
                  const high = Math.round(estimatedBudget * 1.10);

                  const selectedNeeds = Array.isArray(aiResult.selectedNeeds) ? aiResult.selectedNeeds : [];
                  const missingNeeds = Array.isArray(aiResult.missingNeeds) ? aiResult.missingNeeds : [];

              if (computedTotal < packagePrice) {
                computedTotal = packagePrice;
              }

            

                const budgetStatus = (() => {
                  if (cleanBudgetGoal <= 0) {
                    return {
                      level: "no_target",
                      label: "Estimate ready",
                      message: "Here is your estimated price range based on your event details."
                    };
                  }

                  if (mid <= cleanBudgetGoal) {
                    return {
                      level: "within",
                      label: "within budget",
                      message: `Your estimated budget of ₱${mid.toLocaleString()} is within your target budget of ₱${cleanBudgetGoal.toLocaleString()}.`
                    };
                  }

                  const overPercent = Math.round(((mid - cleanBudgetGoal) / cleanBudgetGoal) * 100);

                  if (overPercent <= 20) {
                    return {
                      level: "slightly_above",
                      label: "slightly above",
                      message: `Your estimated budget is about ${overPercent}% above your target budget.`
                    };
                  }

                  return {
                    level: "far_above",
                    label: "above budget",
                    message: `Your estimated budget is above your target budget mainly due to the package cost, guest count, and selected event needs.`
                  };
                })();

             const shouldShowReductionTips = cleanBudgetGoal > 0 && mid > cleanBudgetGoal; 

                const reductionTips = shouldShowReductionTips
                  ? (Array.isArray(aiResult.reductionTips) ? aiResult.reductionTips : [])
                  : [];

                 const reasoning = [
                     `The recommended package was selected based on the ${cleanEventType} event type, ${cleanGuestCount} guests, and the ${cleanStylePreference} style preference.`,
                        'The estimated total was generated through the AI recommendation and reviewed against the selected package and item costs for a more realistic result.',
                        `The estimated range of ₱${low.toLocaleString()}–₱${high.toLocaleString()} gives you a helpful budget guide for planning this event`
                      ];
                    if (cleanBudgetGoal > 0 && low > cleanBudgetGoal) {
                      reasoning.push(
                        `This estimate is above the target budget because of the package cost, guest count, and selected items.`
                      );
                    }
                return res.json({
                recommendedPackage: best ? {
                  id: best.id,
                  name: best.name,
                  description: best.description || "",
                  image: best.image || "",
                  price: Number(best.price || 0)
                } : null,
                alternatives,
                estimatedBudget: estimatedBudget,
                budgetRange: { low, mid, high },
                budgetStatus,
                selectedItems: Array.isArray(stockCheck.breakdown)
                  ? stockCheck.breakdown.map(item => ({
                      name: item.itemName,
                      quantity: item.qtyUsed,
                      unitPrice: item.unitPrice,
                      subtotal: item.cost,
                      availableQty: item.availableQty
                    }))
                  : [],
                selectedNeeds: Array.isArray(stockCheck.selectedNeeds) ? stockCheck.selectedNeeds : [],
                missingNeeds: Array.isArray(stockCheck.missingNeeds) ? stockCheck.missingNeeds : [],
                reductionTips,
                reasoning,
                disclaimer: "Estimated prices are for planning only. Final quotation depends on stock availability, event date, and delivery location."
              });

              } catch (err) {
                logServerError("generate budget estimate", err);
                return res.status(500).json({ message: "Failed to generate budget estimate. Please try again." });
              }
            }
          );
        }
      );
    }
  );
});

  return router;
}

module.exports = {
  createCustomerBudgetEstimatorRoutes
};
