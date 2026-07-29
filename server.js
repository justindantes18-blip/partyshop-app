require("dotenv").config();

const AI_ENABLED = process.env.AI_ENABLED === "true";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const DEBUG = process.env.NODE_ENV !== "production";
const PACKAGE_DIAGNOSTICS = process.env.PACKAGE_DIAGNOSTICS === "true";

if (DEBUG) {
  console.log("RUNNING THIS SERVER FILE");
  console.log("AI_ENABLED:", AI_ENABLED);
  console.log("OPENAI_MODEL:", OPENAI_MODEL);
}
const express = require("express");
const path = require("path");
const cors = require("cors");
const bcrypt = require("bcrypt");
const session = require("express-session");
const MySQLStoreFactory = require("express-mysql-session");
const crypto = require("crypto");
const db = require("./db");
const nodemailer = require("nodemailer");
const fs = require("fs");
const multer = require("multer");
const axios = require("axios");
const OpenAI = require("openai");



const app = express();

const MySQLStore = MySQLStoreFactory(session);

const SESSION_COOKIE_NAME = "partyshop.sid";
const SESSION_MAX_AGE = 8 * 60 * 60 * 1000; // 8 hours

if (!process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET is missing from .env");
}

const sessionStore = new MySQLStore({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "partyshop_db",

  clearExpired: true,
  checkExpirationInterval: 15 * 60 * 1000,
  expiration: SESSION_MAX_AGE,
  createDatabaseTable: true,

  schema: {
    tableName: "user_sessions",
    columnNames: {
      session_id: "session_id",
      expires: "expires",
      data: "data"
    }
  }
});

sessionStore
  .onReady()
  .then(() => {
    console.log("MySQL session store is ready.");
  })
  .catch((error) => {
    console.error("MySQL session store failed:", error);
  });

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

//const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
//const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3.2";



function logAdminActivity({
  admin_id = null,
  admin_name = "Admin",
  action_type,
  module,
  target_id = null, 
  target_name = "",
  details = ""
}) {
  db.query(
    `INSERT INTO admin_activity_logs
     (admin_id, admin_name, action_type, module, target_id, target_name, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [admin_id, admin_name, action_type, module, target_id, target_name, details],
    (err) => {
      if (err) console.error("Admin activity log error:", err);
    }
  );
}

function getPayMongoAuthHeader() {
  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  return "Basic " + Buffer.from(secretKey + ":").toString("base64");
}

function timingSafeHexEqual(expectedHex, receivedHex) {
  const expected = String(expectedHex || "").trim().toLowerCase();
  const received = String(receivedHex || "").trim().toLowerCase();

  if (
    !/^[a-f0-9]+$/.test(expected) ||
    !/^[a-f0-9]+$/.test(received)
  ) {
    return false;
  }

  const expectedBuffer = Buffer.from(expected, "hex");
  const receivedBuffer = Buffer.from(received, "hex");

  if (expectedBuffer.length !== receivedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(
    expectedBuffer,
    receivedBuffer
  );
}

function verifyPayMongoWebhookSignature(req) {
  const webhookSecret = String(
    process.env.PAYMONGO_WEBHOOK_SECRET || ""
  ).trim();

  const signatureHeader = String(
    req.get("Paymongo-Signature") || ""
  ).trim();

  if (
    !webhookSecret ||
    !signatureHeader ||
    !Buffer.isBuffer(req.rawBody)
  ) {
    return false;
  }

  const signatureParts = {};

  for (const part of signatureHeader.split(",")) {
    const separatorIndex = part.indexOf("=");

    if (separatorIndex === -1) {
      continue;
    }

    const key = part
      .slice(0, separatorIndex)
      .trim();

    const value = part
      .slice(separatorIndex + 1)
      .trim();

    signatureParts[key] = value;
  }

  const timestamp = String(
    signatureParts.t || ""
  ).trim();

  const testSignature = String(
    signatureParts.te || ""
  ).trim();

  const liveSignature = String(
    signatureParts.li || ""
  ).trim();

  if (
    !timestamp ||
    (!testSignature && !liveSignature)
  ) {
    return false;
  }

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.`, "utf8"),
    req.rawBody
  ]);

  const expectedSignature = crypto
    .createHmac("sha256", webhookSecret)
    .update(signedPayload)
    .digest("hex");

  return (
    timingSafeHexEqual(
      expectedSignature,
      testSignature
    ) ||
    timingSafeHexEqual(
      expectedSignature,
      liveSignature
    )
  );
}

function getPayMongoWebhookEventKey({
  event,
  eventType,
  paymentId,
  checkoutSessionId,
  rawBody
} = {}) {
  const eventId = String(event?.id || "").trim();
  if (eventId) return `event:${eventId}`;

  const normalizedEventType = String(eventType || "").trim();
  const normalizedPaymentId = String(paymentId || "").trim();
  if (normalizedEventType && normalizedPaymentId) {
    return `payment:${normalizedEventType}:${normalizedPaymentId}`;
  }

  const normalizedCheckoutSessionId = String(checkoutSessionId || "").trim();
  if (normalizedEventType && normalizedCheckoutSessionId) {
    return `checkout:${normalizedEventType}:${normalizedCheckoutSessionId}`;
  }

  if (Buffer.isBuffer(rawBody) || typeof rawBody === "string") {
    const hash = crypto.createHash("sha256").update(rawBody).digest("hex");
    return `body:${hash}`;
  }

  return null;
}

async function claimPayMongoWebhookEvent({
  eventKey,
  eventType,
  paymentId = null,
  checkoutSessionId = null
}) {
  await paymongoWebhookStorageReady;
  if (paymongoWebhookStorageError) throw paymongoWebhookStorageError;
  try {
    await dbQuery(
      `INSERT INTO paymongo_webhook_events
       (event_key, event_type, payment_id, checkout_session_id, status)
       VALUES (?, ?, ?, ?, 'processing')`,
      [eventKey, eventType, paymentId, checkoutSessionId]
    );
    return { claimed: true, state: "new" };
  } catch (error) {
    if (error?.code !== "ER_DUP_ENTRY") throw error;

    const rows = await dbQuery(
      `SELECT status
       FROM paymongo_webhook_events
       WHERE event_key = ?
       LIMIT 1`,
      [eventKey]
    );
    if (!rows.length) throw new Error("Duplicate webhook event claim could not be found.");

    const status = String(rows[0].status || "").trim().toLowerCase();
    if (status === "processed") return { claimed: false, state: "processed" };
    if (status === "processing") return { claimed: false, state: "processing" };
    throw new Error("Webhook event has an unsupported processing status.");
  }
}

async function markPayMongoWebhookProcessed(eventKey) {
  const result = await dbQuery(
    `UPDATE paymongo_webhook_events
     SET status = 'processed', processed_at = NOW()
     WHERE event_key = ? AND status = 'processing'`,
    [eventKey]
  );
  if (Number(result?.affectedRows || 0) !== 1) {
    throw new Error("Webhook event could not be marked as processed.");
  }
}

async function releasePayMongoWebhookEvent(eventKey) {
  await dbQuery(
    `DELETE FROM paymongo_webhook_events
     WHERE event_key = ? AND status = 'processing'`,
    [eventKey]
  );
}

const uploadsDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

app.use("/uploads", express.static(uploadsDir));

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "");
    const safeBase = path
      .basename(file.originalname || "image", ext)
      .replace(/[^a-zA-Z0-9_-]/g, "_");
    cb(null, `${Date.now()}-${safeBase}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      return cb(new Error("Only image files are allowed"));
    }
    cb(null, true);
  }
});

function safeDeleteUploadFile(filePath) {
  const cleanPath = String(filePath || "").trim();
  if (!cleanPath || !cleanPath.startsWith("/uploads/")) return;

  const filename = path.basename(cleanPath);
  const absolutePath = path.resolve(uploadsDir, filename);
  if (!absolutePath.startsWith(path.resolve(uploadsDir))) return;

  fs.unlink(absolutePath, (err) => {
    if (err && err.code !== "ENOENT") {
      console.error("Upload cleanup failed:", err.message);
    }
  });
}

function serviceRequestUploadPaths(req) {
  return [
    ...((req.files?.image || []).map(file => `/uploads/${file.filename}`)),
    ...((req.files?.dish_images || []).map(file => `/uploads/${file.filename}`))
  ];
}

function packageRequestUploadPaths(req) {
  return [
    ...((req.files?.image || []).map(file => `/uploads/${file.filename}`)),
    ...((req.files?.images || []).map(file => `/uploads/${file.filename}`))
  ];
}

function bookingRequestUploadPaths(req) {
  return (req.files?.host_reference_images || []).map(file => `/uploads/${file.filename}`);
}

const bookingUpload = upload.fields([{ name: "host_reference_images", maxCount: 10 }]);

function handleBookingUpload(req, res, next) {
  bookingUpload(req, res, error => {
    if (!error) return next();

    bookingRequestUploadPaths(req).forEach(safeDeleteUploadFile);
    let message = "Unable to upload the reference image. Please try again.";
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") message = "The selected image is too large. Choose an image up to 5 MB.";
      else if (error.code === "LIMIT_UNEXPECTED_FILE") message = "The selected upload field is not supported.";
      else message = "The selected image could not be uploaded. Please check the file and try again.";
    } else if (error.message === "Only image files are allowed") {
      message = "Only image files are allowed.";
    }

    if (DEBUG) console.error("Booking upload failed:", error.code || error.message);
    return res.status(400).json({ message });
  });
}

function runPackageSetupQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.query(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

async function ensurePackageEnhancements() {
  await verifyRequiredSchemaStructures({
    packages: ["id", "name", "price", "status", "event_type", "min_pax", "max_pax", "is_customizable", "is_featured"],
    package_services: [
      "id", "package_id", "service_id", "is_included", "requires_reference_image",
      "requires_catering_dish_selection", "requires_serving_style_selection",
      "dishes_required", "customer_options_schema", "dish_rule_mode"
    ],
    package_items: [
      "id", "package_id", "inventory_id", "qty_needed", "is_included",
      "is_priced_addon", "requires_variant_selection", "variant_type",
      "requires_reference_image"
    ],
    package_images: ["id", "package_id", "image_path", "is_cover", "sort_order"],
    package_service_dishes: ["id", "package_service_id", "dish_id", "is_available", "additional_price"]
  }, "Package");
}

let packageEnhancementsError = null;
const packageEnhancementsReady = ensurePackageEnhancements().catch((err) => {
  console.error("Package schema verification failed:", err.message);
  packageEnhancementsError = err;
});

async function ensureServicesTable() {
  await verifyRequiredSchemaStructures({
    services: [
      "id", "service_name", "category", "price", "status", "min_pax",
      "max_pax", "dishes_included", "customer_options_schema"
    ]
  }, "Services");
}

let servicesTableError = null;
const servicesTableReady = ensureServicesTable().catch((err) => {
  console.error("Services schema verification failed:", err.message);
  servicesTableError = err;
});

async function ensureCateringEnhancements() {
  await packageEnhancementsReady;
  await servicesTableReady;
  if (packageEnhancementsError) throw packageEnhancementsError;
  if (servicesTableError) throw servicesTableError;

  await verifyRequiredSchemaStructures({
    service_serving_styles: ["id", "service_id", "style_name", "status"],
    service_dishes: ["id", "service_id", "dish_name", "dish_category", "status"],
    service_dish_category_rules: ["id", "service_id", "category_name", "min_choices", "max_choices", "is_required", "status", "sort_order"],
    package_service_dish_category_rules: ["id", "package_service_id", "category_name", "min_choices", "max_choices", "is_required", "status", "sort_order"],
    package_service_serving_styles: ["package_id", "service_id", "serving_style_id"]
  }, "Catering");
}

function dbQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.query(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
  });
}

function transactionQuery(connection, sql, params = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
  });
}

async function withDbTransaction(work) {
  const connection = await new Promise((resolve, reject) => db.getConnection((error, conn) => error ? reject(error) : resolve(conn)));
  try {
    await new Promise((resolve, reject) => connection.beginTransaction(error => error ? reject(error) : resolve()));
    const result = await work(connection);
    await new Promise((resolve, reject) => connection.commit(error => error ? reject(error) : resolve()));
    return result;
  } catch (error) {
    await new Promise(resolve => connection.rollback(() => resolve()));
    throw error;
  } finally {
    connection.release();
  }
}

function normalizeServiceCategory(value = "") {
  const valueKey = String(value || "").trim().toLowerCase().replace(/[&/]+/g, " and ").replace(/\s+/g, " ");
  if (["catering"].includes(valueKey)) return "Catering";
  if (["photography", "videography", "photography and video", "photo and video", "photo video"].includes(valueKey)) return "Photography & Video";
  if (["host", "emcee", "host emcee", "host and emcee"].includes(valueKey)) return "Host / Emcee";
  if (["clown", "magician", "mascot", "magic", "clown magician", "clown and magician"].includes(valueKey)) return "Clown / Magician";
  if (["sound", "sound operator", "sounds operator", "audio operator"].includes(valueKey)) return "Sound Operator";
  if (["light", "light operator", "lights operator", "lighting operator"].includes(valueKey)) return "Light Operator";
  if (["styling", "decoration", "styling and decoration", "styling decoration"].includes(valueKey)) return "Others";
  return "Others";
}

function isPhotographyService(serviceOrCategory = "") {
  const category = typeof serviceOrCategory === "object" ? serviceOrCategory.category : serviceOrCategory;
  return normalizeServiceCategory(category) === "Photography & Video";
}

function isCateringCategory(value = "") {
  return normalizeServiceCategory(value) === "Catering";
}

function isHostService(value = "") { return normalizeServiceCategory(typeof value === "object" ? value.category : value) === "Host / Emcee"; }
function isKidsEntertainmentService(value = "") { return normalizeServiceCategory(typeof value === "object" ? value.category : value) === "Clown / Magician"; }
function isSoundOperatorService(value = "") { return normalizeServiceCategory(typeof value === "object" ? value.category : value) === "Sound Operator"; }
function isLightOperatorService(value = "") { return normalizeServiceCategory(typeof value === "object" ? value.category : value) === "Light Operator"; }
function isOperatorService(value = "") { return isSoundOperatorService(value) || isLightOperatorService(value); }
function isGenericStructuredService(value = "") { return isHostService(value) || isKidsEntertainmentService(value) || isOperatorService(value); }

const OPERATOR_SCHEMA_CHOICES = Object.freeze({
  sound_scope: ["Sound Operator Only", "Sound System Setup and Operation", "Full Sound Equipment and Operator", "custom"],
  light_scope: ["Light Operator Only", "Lighting Setup and Operation", "Lighting Programming and Operation", "Full Lighting Equipment and Operator", "custom"],
  transportation_policy: ["", "Transportation Included", "Transportation Included Within Service Area", "Additional Transportation Fee May Apply", "Customer Provides Transportation", "Pickup and Drop-off Required", "Depends on Event Location", "custom"],
  power_requirement: ["Standard 220V Outlet", "Dedicated Electrical Outlet Required", "Multiple 220V Outlets Required", "Separate Electrical Circuit Recommended", "Generator or Backup Power Recommended", "Venue Power Assessment Required", "Customer / Venue Must Provide Power", "custom"],
  minimum_setup_space: ["Small Control Area", "2 × 2 Meter Setup Area", "3 × 3 Meter Setup Area", "Dedicated Control Booth or Table", "Stage-Side Setup Area", "Venue Assessment Required", "Depends on Equipment Setup", "custom"],
  venue_requirements: ["Reliable Electrical Supply", "Early Venue Access", "Dedicated Setup Area", "Weather Protection for Outdoor Events", "Venue Permission Required", "Stage or Control Table Required", "Clear Cable Path Required", "Equipment Loading Access Required", "Venue Technical Contact Required", "No Special Venue Requirement", "custom"],
  shared_limitations: ["Venue Noise Restrictions", "Limited Electrical Capacity", "Outdoor Weather Limitations", "Limited Setup Access", "Limited Setup Time", "Equipment Coverage Limit", "Venue Size Limitation", "No Known Technical Limitation", "custom"],
  sound_limitations: ["Microphone Range Limitation", "Speaker Coverage Limitation", "Sound Volume Restriction"],
  light_limitations: ["Ceiling Height Limitation", "Rigging Restriction", "Lighting Mounting Restriction", "Venue Lighting Restriction"],
  rigging_requirement: ["", "No Rigging Required", "Floor Stands Only", "Existing Venue Truss Required", "Ceiling Mounting Points Required", "Stage Truss Required", "Venue Approval Required", "Professional Rigger Required", "Depends on Lighting Setup", "custom"],
  speaker_setup: ["Basic Front Speaker Setup", "Front Speakers with Subwoofer", "Front Speakers with Stage Monitors", "Full Venue Coverage Setup", "Stage and Audience Coverage", "Outdoor Speaker Setup", "Depends on Venue", "custom"],
  console_details: ["Basic DMX Controller", "Digital Lighting Console", "Software-Based Lighting Controller", "Venue Console Will Be Used", "Depends on Equipment", "custom"],
  stage_lighting_setup: ["Basic Stage Wash", "Front Stage Lighting", "Stage Wash with Backlights", "Stage and Audience Lighting", "Program Cue Lighting", "Full Stage Lighting Setup", "Depends on Venue", "custom"]
});

function cleanCustomerOptionsSchema(value, category) {
  if (!isKidsEntertainmentService(category) && !isOperatorService(category)) return null;
  if (isOperatorService(category)) {
    const normalizedCategory = normalizeServiceCategory(category);
    const key = isSoundOperatorService(category) ? "sound_operator" : "light_operator";
    const parsed = !value ? {} : typeof value === "string" ? JSON.parse(value) : value;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Customer options schema must be a JSON object.");
    const source = parsed[key] && typeof parsed[key] === "object" && !Array.isArray(parsed[key]) ? parsed[key] : {};
    const text = (field, max = 2000) => String(source[field] || "").trim().slice(0, max);
    const numberOrNull = field => source[field] === "" || source[field] == null ? null : Number(source[field]);
    const allowedScopes = isSoundOperatorService(category) ? OPERATOR_SCHEMA_CHOICES.sound_scope : OPERATOR_SCHEMA_CHOICES.light_scope;
    const cleanChoice = (field, allowed, required = false) => {
      const selected = text(field, 160);
      if (required && !selected) throw new Error(`Select a ${field.replaceAll("_", " ")}.`);
      if (selected && !allowed.includes(selected)) throw new Error(`Select a valid ${field.replaceAll("_", " ")}.`);
      return selected;
    };
    const cleanMulti = (field, allowed, exclusiveValue) => {
      const submitted = Array.isArray(source[field]) ? source[field] : String(source[field] || "").split(/\r?\n|,|;/);
      const values = [...new Set(submitted.map(entry => String(entry).trim()).filter(Boolean))];
      if (values.some(entry => !allowed.includes(entry))) throw new Error(`Select valid ${field.replaceAll("_", " ")}.`);
      if (values.includes(exclusiveValue) && values.length > 1) throw new Error(`${exclusiveValue} cannot be combined with other selections.`);
      return values;
    };
    const capabilities = source.capabilities && typeof source.capabilities === "object" && !Array.isArray(source.capabilities) ? source.capabilities : {};
    const capabilityNames = isSoundOperatorService(category)
      ? ["sound_system_included", "mixer_included", "microphones_included", "speaker_setup_included"]
      : ["lighting_equipment_included", "lighting_console_included", "setup_programming_included", "stage_lighting_included"];
    const technicalChoices = [...OPERATOR_SCHEMA_CHOICES.shared_limitations, ...(isSoundOperatorService(category) ? OPERATOR_SCHEMA_CHOICES.sound_limitations : OPERATOR_SCHEMA_CHOICES.light_limitations)];
    const cleaned = {
      duration: numberOrNull("duration"), operators_included: numberOrNull("operators_included"), service_scope: cleanChoice("service_scope", allowedScopes, true), custom_scope: text("custom_scope", 500), setup_time: text("setup_time", 500),
      capabilities: Object.fromEntries(capabilityNames.map(name => [name, capabilities[name] === true || String(capabilities[name]) === "1"])), equipment_details: text("equipment_details"), wired_microphones: numberOrNull("wired_microphones") ?? 0, wireless_microphones: numberOrNull("wireless_microphones") ?? 0,
      speaker_setup: cleanChoice("speaker_setup", OPERATOR_SCHEMA_CHOICES.speaker_setup), custom_speaker_setup: text("custom_speaker_setup"),
      console_details: cleanChoice("console_details", OPERATOR_SCHEMA_CHOICES.console_details), custom_console_details: text("custom_console_details"),
      stage_lighting_setup: cleanChoice("stage_lighting_setup", OPERATOR_SCHEMA_CHOICES.stage_lighting_setup), custom_stage_lighting_setup: text("custom_stage_lighting_setup"),
      power_requirement: cleanChoice("power_requirement", OPERATOR_SCHEMA_CHOICES.power_requirement, true), custom_power_requirement: text("custom_power_requirement"),
      minimum_setup_space: cleanChoice("minimum_setup_space", OPERATOR_SCHEMA_CHOICES.minimum_setup_space, true), custom_minimum_setup_space: text("custom_minimum_setup_space"),
      rigging_requirement: cleanChoice("rigging_requirement", OPERATOR_SCHEMA_CHOICES.rigging_requirement), custom_rigging_requirement: text("custom_rigging_requirement"),
      venue_requirements: cleanMulti("venue_requirements", OPERATOR_SCHEMA_CHOICES.venue_requirements, "No Special Venue Requirement"), custom_venue_requirement: text("custom_venue_requirement"),
      technical_limitations: cleanMulti("technical_limitations", technicalChoices, "No Known Technical Limitation"), custom_technical_limitation: text("custom_technical_limitation"),
      transportation_policy: cleanChoice("transportation_policy", OPERATOR_SCHEMA_CHOICES.transportation_policy), custom_transportation_policy: text("custom_transportation_policy"), out_of_area_charge: numberOrNull("out_of_area_charge"), overtime_rate: numberOrNull("overtime_rate")
    };
    const numeric = [cleaned.duration, cleaned.operators_included, cleaned.wired_microphones, cleaned.wireless_microphones, cleaned.out_of_area_charge, cleaned.overtime_rate].filter(entry => entry != null);
    if (numeric.some(entry => !Number.isFinite(entry) || entry < 0)) throw new Error("Operator configuration contains an invalid numeric value.");
    if (cleaned.duration == null || cleaned.duration <= 0) throw new Error("Enter a valid Base Service Duration.");
    if (!Number.isInteger(cleaned.operators_included) || cleaned.operators_included < 1) throw new Error("Operators Included must be at least 1.");
    if (![cleaned.wired_microphones, cleaned.wireless_microphones].every(entry => Number.isInteger(entry) && entry >= 0)) throw new Error("Microphone quantities must be non-negative whole numbers.");
    if (cleaned.service_scope === "custom" && !cleaned.custom_scope) throw new Error("Enter the custom service scope.");
    if (!cleaned.setup_time) throw new Error("Enter the setup time before the event.");
    if (cleaned.transportation_policy === "custom" && !cleaned.custom_transportation_policy) throw new Error("Enter the custom transportation policy.");
    if (cleaned.power_requirement === "custom" && !cleaned.custom_power_requirement) throw new Error("Enter the custom power requirement.");
    if (cleaned.minimum_setup_space === "custom" && !cleaned.custom_minimum_setup_space) throw new Error("Enter the custom minimum setup space.");
    if (isLightOperatorService(category) && cleaned.rigging_requirement === "custom" && !cleaned.custom_rigging_requirement) throw new Error("Enter the custom rigging or mounting requirement.");
    if (cleaned.venue_requirements.includes("custom") && !cleaned.custom_venue_requirement) throw new Error("Enter the custom customer or venue requirement.");
    if (cleaned.technical_limitations.includes("custom") && !cleaned.custom_technical_limitation) throw new Error("Enter the custom technical limitation.");
    if (cleaned.capabilities.sound_system_included && !cleaned.equipment_details) throw new Error("Describe the included sound equipment.");
    if (cleaned.capabilities.microphones_included && cleaned.wired_microphones + cleaned.wireless_microphones <= 0) throw new Error("Enter at least one wired or wireless microphone.");
    if (cleaned.capabilities.speaker_setup_included && !cleaned.speaker_setup) throw new Error("Select the speaker setup type.");
    if (cleaned.capabilities.speaker_setup_included && cleaned.speaker_setup === "custom" && !cleaned.custom_speaker_setup) throw new Error("Describe the custom speaker setup.");
    if (cleaned.capabilities.lighting_equipment_included && !cleaned.equipment_details) throw new Error("Describe the included lighting equipment.");
    if (cleaned.capabilities.lighting_console_included && !cleaned.console_details) throw new Error("Select the lighting console type.");
    if (cleaned.capabilities.lighting_console_included && cleaned.console_details === "custom" && !cleaned.custom_console_details) throw new Error("Describe the custom lighting console.");
    if (cleaned.capabilities.stage_lighting_included && !cleaned.stage_lighting_setup) throw new Error("Select the stage lighting setup.");
    if (cleaned.capabilities.stage_lighting_included && cleaned.stage_lighting_setup === "custom" && !cleaned.custom_stage_lighting_setup) throw new Error("Describe the custom stage lighting setup.");
    return JSON.stringify({ version: 1, category: normalizedCategory, [key]: cleaned });
  }
  if (!value) return JSON.stringify({ version: 1, category: "Clown / Magician", supported_event_types: ["Birthday"], performance_choices: [], optional_addons: [], performance_details: {} });
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Customer options schema must be a JSON object.");
  const preserved = JSON.parse(JSON.stringify(parsed));
  delete preserved.__proto__;
  delete preserved.constructor;
  delete preserved.prototype;
  delete preserved.version;
  delete preserved.category;
  delete preserved.supported_event_types;
  delete preserved.performance_choices;
  delete preserved.optional_addons;
  delete preserved.performance_details;
  const details = parsed.performance_details && typeof parsed.performance_details === "object" ? parsed.performance_details : {};
  const numberOrNull = field => details[field] === "" || details[field] == null ? null : Number(details[field]);
  const text = field => String(details[field] || "").trim().slice(0, 1000);
  const cleanedDetails = {
    base_duration_hours: numberOrNull("base_duration_hours"),
    performers_included: numberOrNull("performers_included"),
    main_performer_type: text("main_performer_type"),
    recommended_audience: text("recommended_audience"),
    minimum_performance_space: text("minimum_performance_space"),
    sound_microphone_requirement: text("sound_microphone_requirement"),
    venue_suitability: text("venue_suitability"),
    transportation_policy: text("transportation_policy"),
    out_of_area_charge: numberOrNull("out_of_area_charge"),
    overtime_rate: numberOrNull("overtime_rate")
  };
  if ([cleanedDetails.base_duration_hours, cleanedDetails.performers_included, cleanedDetails.out_of_area_charge, cleanedDetails.overtime_rate].some(number => number != null && (!Number.isFinite(number) || number < 0))) throw new Error("Performance details contain an invalid numeric value.");
  return JSON.stringify({ ...preserved, version: 1, category: "Clown / Magician", supported_event_types: ["Birthday"], performance_choices: [], optional_addons: [], performance_details: cleanedDetails });
}

function cleanStructuredOptionGroups(value) {
  return parseJsonArrayField(value, "Option groups").map((group, groupIndex) => ({
    id: Number(group.id) || null,
    group_name: String(group.group_name || "").trim().slice(0, 150),
    group_code: String(group.group_code || "").trim().slice(0, 120) || null,
    description: String(group.description || "").trim(),
    selection_mode: ["single", "multiple", "display_only"].includes(group.selection_mode) ? group.selection_mode : "multiple",
    is_required: group.is_required === true || String(group.is_required) === "1" ? 1 : 0,
    min_selections: group.min_selections === "" || group.min_selections == null ? null : Number(group.min_selections),
    max_selections: group.max_selections === "" || group.max_selections == null ? null : Number(group.max_selections),
    status: String(group.status || "active") === "inactive" ? "inactive" : "active",
    sort_order: Number.isInteger(Number(group.sort_order)) ? Number(group.sort_order) : groupIndex,
    options: parseJsonArrayField(group.options, "Group options").map((option, optionIndex) => ({
      id: Number(option.id) || null,
      option_name: String(option.option_name || "").trim().slice(0, 180),
      option_code: String(option.option_code || "").trim().slice(0, 120) || null,
      description: String(option.description || "").trim(),
      default_quantity: option.default_quantity === "" || option.default_quantity == null ? null : Number(option.default_quantity),
      unit: String(option.unit || "").trim().slice(0, 80) || null,
      is_default: option.is_default === true || String(option.is_default) === "1" ? 1 : 0,
      is_included: option.is_included === false || String(option.is_included) === "0" ? 0 : 1,
      is_optional_addon: option.is_optional_addon === true || String(option.is_optional_addon) === "1" ? 1 : 0,
      addon_price: option.addon_price === "" || option.addon_price == null ? null : Number(option.addon_price),
      status: String(option.status || "active") === "inactive" ? "inactive" : "active",
      sort_order: Number.isInteger(Number(option.sort_order)) ? Number(option.sort_order) : optionIndex
    })).filter(option => option.option_name)
  })).filter(group => group.group_name);
}

function cleanServiceStructuredOptionGroups(value, category) {
  if (isKidsEntertainmentService(category) || isOperatorService(category)) return [];
  return cleanStructuredOptionGroups(value);
}

function cleanStructuredDetails(value, category = "") {
  if (!value && !isKidsEntertainmentService(category) && !isOperatorService(category)) return {};
  const details = !value ? {} : typeof value === "string" ? JSON.parse(value) : value;
  const cleaned = { min_coverage_hours: details.min_coverage_hours == null ? null : Number(details.min_coverage_hours), max_coverage_hours: details.max_coverage_hours == null ? null : Number(details.max_coverage_hours), personnel_count: details.personnel_count == null ? null : Number(details.personnel_count), max_audience: details.max_audience == null ? null : Number(details.max_audience), program_assistance_included: details.program_assistance_included ? 1 : 0, sound_system_required: details.sound_system_required ? 1 : 0, overtime_rate: details.overtime_rate == null ? null : Number(details.overtime_rate), location_limit: String(details.location_limit || "").trim(), transportation_policy: String(details.transportation_policy || "").trim(), venue_requirements: String(details.venue_requirements || "").trim(), equipment_notes: String(details.equipment_notes || "").trim(), requires_reference_image: details.requires_reference_image ? 1 : 0, reference_image_label: String(details.reference_image_label || "").trim(), reference_image_help_text: String(details.reference_image_help_text || "").trim() };
  if (isHostService(category)) {
    cleaned.requires_reference_image = 0;
    cleaned.reference_image_label = "Optional Program Flow or Event Reference";
    cleaned.reference_image_help_text = "Upload an optional program flow image or event reference when it helps the Host / Emcee prepare.";
  }
  if (isKidsEntertainmentService(category)) {
    cleaned.requires_reference_image = 0;
    cleaned.reference_image_label = "Optional Theme or Costume Image";
    cleaned.reference_image_help_text = "Upload an image only when you have a costume, character, color theme, or show inspiration. You may also continue without an image.";
  }
  if (isOperatorService(category)) {
    cleaned.requires_reference_image = 0;
    cleaned.reference_image_label = isSoundOperatorService(category) ? "Optional Venue or Setup Image" : "Optional Venue or Lighting Reference";
    cleaned.reference_image_help_text = isSoundOperatorService(category) ? "Optionally upload an image of the venue, stage, or sound setup area." : "Optionally upload an image of the venue, stage, or preferred lighting setup.";
  }
  return cleaned;
}

function validateStructuredOptionGroups(category, status, groups, details = {}) {
  if (!isGenericStructuredService(category)) return null;
  if (isHostService(category)) {
    const numericFields = ["min_coverage_hours", "max_coverage_hours", "personnel_count", "max_audience", "overtime_rate"];
    for (const field of numericFields) if (details[field] != null && (!Number.isFinite(Number(details[field])) || Number(details[field]) < 0)) return "Host numeric fields must be non-negative.";
    if (details.personnel_count != null && Number(details.personnel_count) < 1) return "Number of hosts must be at least 1 when provided.";
    if (details.min_coverage_hours != null && details.max_coverage_hours != null && Number(details.min_coverage_hours) > Number(details.max_coverage_hours)) return "Minimum hosting hours cannot exceed maximum hosting hours.";
  }
  if (isKidsEntertainmentService(category)) {
    for (const field of ["min_coverage_hours", "max_coverage_hours", "personnel_count", "overtime_rate"]) {
      if (details[field] != null && (!Number.isFinite(Number(details[field])) || Number(details[field]) < 0)) return "Performance numeric fields must be non-negative.";
    }
    if (details.min_coverage_hours != null && Number(details.min_coverage_hours) <= 0) return "Base performance duration must be greater than 0.";
    if (details.personnel_count != null && (!Number.isInteger(Number(details.personnel_count)) || Number(details.personnel_count) < 1)) return "Performers included must be at least 1 when provided.";
  }
  if (isOperatorService(category)) {
    for (const field of ["min_coverage_hours", "max_coverage_hours", "personnel_count", "overtime_rate"]) {
      if (details[field] != null && (!Number.isFinite(Number(details[field])) || Number(details[field]) < 0)) return "Operator numeric fields must be non-negative.";
    }
    if (details.min_coverage_hours == null || Number(details.min_coverage_hours) <= 0) return "Enter a valid Base Service Duration.";
    if (!Number.isInteger(Number(details.personnel_count)) || Number(details.personnel_count) < 1) return "Operators Included must be at least 1.";
  }
  const groupNames = new Set();
  const groupCodes = new Set();
  let hostingStyles = null;
  let languages = null;
  for (const group of groups) {
    const groupKey = group.group_name.toLowerCase();
    if (groupNames.has(groupKey)) return "Option group names must be unique.";
    groupNames.add(groupKey);
    if (group.group_code) {
      const codeKey = group.group_code.toLowerCase();
      if (groupCodes.has(codeKey)) return "Option group codes must be unique.";
      groupCodes.add(codeKey);
    }
    if (group.min_selections != null && (!Number.isInteger(group.min_selections) || group.min_selections < 0)) return "Minimum selections must be a non-negative whole number.";
    if (group.max_selections != null && (!Number.isInteger(group.max_selections) || group.max_selections < 0)) return "Maximum selections must be a non-negative whole number.";
    if (group.min_selections != null && group.max_selections != null && group.min_selections > group.max_selections) return "Minimum selections cannot exceed maximum selections.";
    if (group.selection_mode === "single" && group.min_selections > 1) return "Single-selection groups cannot require more than one option.";
    const optionNames = new Set();
    let activeDefaults = 0;
    for (const option of group.options) {
      const key = option.option_name.toLowerCase();
      if (optionNames.has(key)) return "Option names must be unique within each group.";
      optionNames.add(key);
      if (option.default_quantity != null && (!Number.isFinite(option.default_quantity) || option.default_quantity < 0)) return "Option quantities cannot be negative.";
      if (option.addon_price != null && (!Number.isFinite(option.addon_price) || option.addon_price < 0)) return "Option add-on prices cannot be negative.";
      if (option.is_optional_addon && option.addon_price == null) return "Optional add-ons require a price.";
      if (option.is_optional_addon && option.is_included && option.addon_price > 0) return "Paid optional add-ons cannot also be included.";
      if (option.status === "active" && option.is_default) activeDefaults += 1;
    }
    if (group.selection_mode === "single" && activeDefaults > 1) return "Single-selection groups may have only one active default option.";
    const activeOptionCount = group.options.filter(option => option.status === "active").length;
    if (group.max_selections != null && group.max_selections > activeOptionCount) return "Maximum selections cannot exceed active option count.";
    if (group.selection_mode === "single" && group.max_selections != null && group.max_selections > 1) return "Single-selection groups cannot allow more than one option.";
    if (String(status).toLowerCase() === "active" && group.is_required && group.status === "active" && !group.options.some(option => option.status === "active")) return "Required option groups need at least one active option.";
    if (isHostService(category) && group.status === "active" && groupKey === "hosting styles") hostingStyles = group;
    if (isHostService(category) && group.status === "active" && groupKey === "languages") languages = group;
  }
  if (isHostService(category) && String(status).toLowerCase() === "active") {
    if (!hostingStyles) return "An active Hosting Styles group is required for Host / Emcee services.";
    if (!hostingStyles.is_required || hostingStyles.selection_mode !== "single" || hostingStyles.min_selections !== 1 || hostingStyles.max_selections !== 1 || !hostingStyles.options.some(option => option.status === "active" && String(option.option_name || "").trim())) return "Hosting Styles must have at least one active available style.";
    if (!languages || !languages.is_required || languages.selection_mode !== "single" || languages.min_selections !== 1 || languages.max_selections !== 1 || !languages.options.some(option => option.status === "active" && String(option.option_name || "").trim())) return "Languages must have at least one active available language.";
  }
  return null;
}

async function syncServiceOptionGroups(connection, serviceId, groups, details = {}) {
  await transactionQuery(connection, "UPDATE services SET min_coverage_hours = ?, max_coverage_hours = ?, personnel_count = ?, max_audience = ?, program_assistance_included = ?, sound_system_required = ?, overtime_rate = ?, location_limit = ?, transportation_policy = ?, venue_requirements = ?, equipment_notes = ?, requires_reference_image = ?, reference_image_label = ?, reference_image_help_text = ? WHERE id = ?", [details.min_coverage_hours ?? null, details.max_coverage_hours ?? null, details.personnel_count ?? null, details.max_audience ?? null, details.program_assistance_included ? 1 : 0, details.sound_system_required ? 1 : 0, details.overtime_rate ?? null, details.location_limit || null, details.transportation_policy || null, details.venue_requirements || null, details.equipment_notes || null, details.requires_reference_image ? 1 : 0, details.reference_image_label || null, details.reference_image_help_text || null, serviceId]);
  const existingGroups = await transactionQuery(connection, "SELECT * FROM service_option_groups WHERE service_id = ? FOR UPDATE", [serviceId]);
  const editableGroups = (Array.isArray(groups) ? groups : []).filter(group => String(group.group_name || "").trim().toLowerCase() !== "special program requests");
  const submittedGroups = new Set();
  for (const group of editableGroups) {
    let groupId = group.id;
    if (groupId) {
      if (!existingGroups.some(row => Number(row.id) === groupId)) throw Object.assign(new Error("One or more option groups do not belong to this service."), { statusCode: 400 });
      await transactionQuery(connection, "UPDATE service_option_groups SET group_name = ?, group_code = ?, description = ?, selection_mode = ?, is_required = ?, min_selections = ?, max_selections = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?", [group.group_name, group.group_code, group.description || null, group.selection_mode, group.is_required, group.min_selections, group.max_selections, group.status, group.sort_order, groupId, serviceId]);
    } else {
      const result = await transactionQuery(connection, "INSERT INTO service_option_groups (service_id, group_name, group_code, description, selection_mode, is_required, min_selections, max_selections, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [serviceId, group.group_name, group.group_code, group.description || null, group.selection_mode, group.is_required, group.min_selections, group.max_selections, group.status, group.sort_order]);
      groupId = Number(result.insertId);
    }
    submittedGroups.add(Number(groupId));
    const existingOptions = await transactionQuery(connection, "SELECT * FROM service_options WHERE service_id = ? AND group_id = ? FOR UPDATE", [serviceId, groupId]);
    const submittedOptions = new Set();
    for (const option of group.options) {
      let optionId = option.id;
      if (optionId) {
        if (!existingOptions.some(row => Number(row.id) === optionId)) throw Object.assign(new Error("One or more options do not belong to this service or group."), { statusCode: 400 });
        await transactionQuery(connection, "UPDATE service_options SET option_name = ?, option_code = ?, description = ?, default_quantity = ?, unit = ?, is_default = ?, is_included = ?, is_optional_addon = ?, addon_price = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ? AND group_id = ?", [option.option_name, option.option_code, option.description || null, option.default_quantity, option.unit, option.is_default, option.is_included, option.is_optional_addon, option.addon_price, option.status, option.sort_order, optionId, serviceId, groupId]);
      } else {
        const result = await transactionQuery(connection, "INSERT INTO service_options (service_id, group_id, option_name, option_code, description, default_quantity, unit, is_default, is_included, is_optional_addon, addon_price, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [serviceId, groupId, option.option_name, option.option_code, option.description || null, option.default_quantity, option.unit, option.is_default, option.is_included, option.is_optional_addon, option.addon_price, option.status, option.sort_order]);
        optionId = Number(result.insertId);
      }
      submittedOptions.add(Number(optionId));
    }
    for (const option of existingOptions) if (!submittedOptions.has(Number(option.id))) await transactionQuery(connection, "DELETE FROM service_options WHERE id = ? AND service_id = ?", [option.id, serviceId]);
  }
  for (const group of existingGroups) if (!submittedGroups.has(Number(group.id)) && String(group.group_name || "").trim().toLowerCase() !== "special program requests") { await transactionQuery(connection, "DELETE FROM service_options WHERE group_id = ? AND service_id = ?", [group.id, serviceId]); await transactionQuery(connection, "DELETE FROM service_option_groups WHERE id = ? AND service_id = ?", [group.id, serviceId]); }
}

function parseJsonArrayField(value, fieldName) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === "") return [];
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new Error(`${fieldName} must be valid JSON.`); }
  if (!Array.isArray(parsed)) throw new Error(`${fieldName} must be an array.`);
  return parsed;
}

function cleanServingStyles(value) {
  return parseJsonArrayField(value, "Serving styles").map((style, index) => ({
    id: Number(style.id) || null,
    style_name: String(style.style_name || style.name || "").trim().slice(0, 120),
    status: ["active", "inactive"].includes(String(style.status || "active")) ? String(style.status || "active") : "active",
    sort_order: Number.isInteger(Number(style.sort_order)) ? Number(style.sort_order) : index
  })).filter(style => style.style_name);
}

function cleanServiceDishes(value) {
  return parseJsonArrayField(value, "Dishes").map((dish, index) => ({
    id: Number(dish.id) || null,
    dish_name: String(dish.dish_name || dish.name || "").trim().slice(0, 255),
    dish_category: String(dish.dish_category || dish.category || "").trim().slice(0, 100),
    description: String(dish.description || "").trim(),
    existing_image: String(dish.existing_image || dish.image || "").trim(),
    remove_image: Boolean(dish.remove_image),
    status: ["available", "unavailable"].includes(String(dish.status || "available")) ? String(dish.status || "available") : "available",
    sort_order: dish.sort_order === undefined || dish.sort_order === null || dish.sort_order === "" ? index : Number(dish.sort_order),
    new_image_index: Number.isInteger(Number(dish.new_image_index)) ? Number(dish.new_image_index) : null
  }));
}

function cleanDishCategoryRules(value, fieldName = "Menu category rules") {
  return parseJsonArrayField(value, fieldName).map((rule, index) => ({
    id: Number(rule.id) || null,
    category_name: String(rule.category_name || rule.name || "").trim().slice(0, 100),
    min_choices: Number(rule.min_choices),
    max_choices: Number(rule.max_choices),
    is_required: rule.is_required === true || String(rule.is_required) === "1" ? 1 : 0,
    status: String(rule.status || "active") === "inactive" ? "inactive" : "active",
    sort_order: rule.sort_order === undefined || rule.sort_order === null || rule.sort_order === "" ? index : Number(rule.sort_order)
  }));
}

function validateDishCategoryRules(rules, label = "Menu category") {
  const seen = new Set();
  for (const rule of rules) {
    if (!rule.category_name) return `${label} name is required.`;
    if (!Number.isInteger(rule.min_choices) || rule.min_choices < 0) return `${label} minimum choices must be a non-negative whole number.`;
    if (!Number.isInteger(rule.max_choices) || rule.max_choices < 1) return `${label} maximum choices must be a positive whole number.`;
    if (rule.max_choices < rule.min_choices) return `${label} maximum choices cannot be less than minimum choices.`;
    if (rule.is_required && rule.min_choices < 1) return `Required ${label.toLowerCase()} rules need at least one minimum choice.`;
    if (!Number.isInteger(rule.sort_order) || rule.sort_order < 0) return `${label} positions must be non-negative whole numbers.`;
    const key = rule.category_name.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) return `${label} names must be unique.`;
    seen.add(key);
  }
  return null;
}

function validateServiceDishImageMapping(dishRows, dishFiles) {
  const expected = dishRows.filter(row => row.new_image_index !== null).map(row => row.new_image_index);
  if (expected.some(index => !dishFiles[index])) return "One or more dish image uploads could not be matched to a dish.";
  if (new Set(expected).size !== expected.length) return "Each dish image may only be assigned once.";
  return null;
}

function cleanPhotographyPayload(body = {}) {
  let details = body.photography_details || {};
  if (typeof details === "string") details = JSON.parse(details || "{}");
  const fields = ["min_coverage_hours", "max_coverage_hours", "photographer_count", "videographer_count", "edited_photos_min", "edited_photos_max", "highlight_video_minutes_min", "highlight_video_minutes_max", "turnaround_days_min", "turnaround_days_max"];
  const numeric = Object.fromEntries(fields.map(field => [field, details[field] === "" || details[field] === undefined || details[field] === null ? null : Number(details[field])]));
  return {
    ...numeric,
    overtime_rate: details.overtime_rate === "" || details.overtime_rate === undefined || details.overtime_rate === null ? null : Number(details.overtime_rate),
    location_limit: String(details.location_limit || "").trim().slice(0, 255) || null,
    transportation_policy: String(details.transportation_policy || "").trim() || null
  };
}

function validatePhotographyPayload(category, status, details, coverageTypes, deliverables) {
  if (!isPhotographyService(category)) return null;
  const ranges = [["coverage hours", details.min_coverage_hours, details.max_coverage_hours], ["edited photos", details.edited_photos_min, details.edited_photos_max], ["highlight video duration", details.highlight_video_minutes_min, details.highlight_video_minutes_max], ["turnaround", details.turnaround_days_min, details.turnaround_days_max]];
  for (const [label, min, max] of ranges) {
    const minimum = ["coverage hours", "highlight video duration", "turnaround"].includes(label) ? 1 : 0;
    if ([min, max].some(value => value !== null && (!Number.isInteger(value) || value < minimum))) return `${label} values must be whole numbers of at least ${minimum}.`;
    if (min !== null && max !== null && min > max) return `Minimum ${label} cannot exceed maximum ${label}.`;
  }
  for (const field of ["photographer_count", "videographer_count"]) if (details[field] !== null && (!Number.isInteger(details[field]) || details[field] < 0)) return "Team counts must be non-negative whole numbers.";
  if (details.overtime_rate !== null && (!Number.isFinite(details.overtime_rate) || details.overtime_rate < 0)) return "Overtime rate cannot be negative.";
  const validCoverageTypes = coverageTypes.filter(row => String(row.coverage_name || "").trim());
  const validDeliverables = deliverables.filter(row => String(row.deliverable_name || "").trim());
  const seenCoverage = new Set();
  for (const row of validCoverageTypes) { const key = row.coverage_name.toLowerCase(); if (seenCoverage.has(key)) return "Coverage type names must be unique."; seenCoverage.add(key); }
  const seenDeliverables = new Set();
  for (const row of validDeliverables) { const key = row.deliverable_name.toLowerCase(); if (seenDeliverables.has(key)) return "Deliverable names must be unique."; seenDeliverables.add(key); if (row.default_quantity !== null && (!Number.isFinite(row.default_quantity) || row.default_quantity < 0)) return "Deliverable quantity cannot be negative."; if (row.addon_price !== null && (!Number.isFinite(row.addon_price) || row.addon_price < 0)) return "Deliverable add-on price cannot be negative."; if (row.is_optional_addon && row.addon_price === null) return "Optional deliverables need an add-on price."; }
  if (String(status).toLowerCase() === "active" && !validCoverageTypes.some(row => row.status === "active")) return "Add at least one named active coverage type.";
  if (String(status).toLowerCase() === "active" && !validDeliverables.some(row => row.status === "active")) return "Add at least one named active deliverable under the Deliverables section.";
  return null;
}

function cleanPhotographyChildren(body = {}) {
  const coverageTypes = parseJsonArrayField(body.coverage_types, "Coverage types").map((row, index) => ({ id: Number(row.id) || null, coverage_name: String(row.coverage_name || "").trim().slice(0, 150), coverage_code: String(row.coverage_code || "").trim().slice(0, 120) || null, description: String(row.description || "").trim(), status: String(row.status || "active") === "inactive" ? "inactive" : "active", sort_order: Number.isInteger(Number(row.sort_order)) ? Number(row.sort_order) : index })).filter(row => row.coverage_name);
  const deliverables = parseJsonArrayField(body.deliverables, "Deliverables").map((row, index) => ({ id: Number(row.id) || null, deliverable_name: String(row.deliverable_name || "").trim().slice(0, 180), description: String(row.description || "").trim(), default_quantity: row.default_quantity === "" || row.default_quantity === undefined || row.default_quantity === null ? null : Number(row.default_quantity), unit: String(row.unit || "").trim().slice(0, 80) || null, is_included: row.is_included === false || String(row.is_included) === "0" ? 0 : 1, is_optional_addon: row.is_optional_addon === true || String(row.is_optional_addon) === "1" ? 1 : 0, addon_price: row.addon_price === "" || row.addon_price === undefined || row.addon_price === null ? null : Number(row.addon_price), status: String(row.status || "active") === "inactive" ? "inactive" : "active", sort_order: Number.isInteger(Number(row.sort_order)) ? Number(row.sort_order) : index })).filter(row => row.deliverable_name);
  return { coverageTypes, deliverables };
}

async function syncServicePhotographyChildren(connection, serviceId, payload) {
  const existingCoverage = await transactionQuery(connection, "SELECT * FROM service_coverage_types WHERE service_id = ? FOR UPDATE", [serviceId]);
  const existingDeliverables = await transactionQuery(connection, "SELECT * FROM service_deliverables WHERE service_id = ? FOR UPDATE", [serviceId]);
  const coverageIds = new Set();
  for (const row of payload.coverageTypes) {
    if (row.id) {
      const current = existingCoverage.find(item => Number(item.id) === row.id);
      if (!current) throw Object.assign(new Error("One or more coverage types do not belong to this service."), { statusCode: 400 });
      coverageIds.add(row.id);
      await transactionQuery(connection, "UPDATE service_coverage_types SET coverage_name = ?, coverage_code = ?, description = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?", [row.coverage_name, row.coverage_code, row.description || null, row.status, row.sort_order, row.id, serviceId]);
    } else {
      const result = await transactionQuery(connection, "INSERT INTO service_coverage_types (service_id, coverage_name, coverage_code, description, status, sort_order) VALUES (?, ?, ?, ?, ?, ?)", [serviceId, row.coverage_name, row.coverage_code, row.description || null, row.status, row.sort_order]);
      coverageIds.add(Number(result.insertId));
    }
  }
  for (const row of existingCoverage) if (!coverageIds.has(Number(row.id))) { await transactionQuery(connection, "DELETE FROM package_service_coverage_types WHERE service_id = ? AND coverage_type_id = ?", [serviceId, row.id]); await transactionQuery(connection, "DELETE FROM service_coverage_types WHERE id = ? AND service_id = ?", [row.id, serviceId]); }
  const deliverableIds = new Set();
  for (const row of payload.deliverables) {
    if (row.id) {
      const current = existingDeliverables.find(item => Number(item.id) === row.id);
      if (!current) throw Object.assign(new Error("One or more deliverables do not belong to this service."), { statusCode: 400 });
      deliverableIds.add(row.id);
      await transactionQuery(connection, "UPDATE service_deliverables SET deliverable_name = ?, description = ?, default_quantity = ?, unit = ?, is_included = ?, is_optional_addon = ?, addon_price = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?", [row.deliverable_name, row.description || null, row.default_quantity, row.unit, row.is_included, row.is_optional_addon, row.addon_price, row.status, row.sort_order, row.id, serviceId]);
    } else {
      const result = await transactionQuery(connection, "INSERT INTO service_deliverables (service_id, deliverable_name, description, default_quantity, unit, is_included, is_optional_addon, addon_price, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [serviceId, row.deliverable_name, row.description || null, row.default_quantity, row.unit, row.is_included, row.is_optional_addon, row.addon_price, row.status, row.sort_order]);
      deliverableIds.add(Number(result.insertId));
    }
  }
  for (const row of existingDeliverables) if (!deliverableIds.has(Number(row.id))) { await transactionQuery(connection, "DELETE FROM package_service_deliverables WHERE service_id = ? AND deliverable_id = ?", [serviceId, row.id]); await transactionQuery(connection, "DELETE FROM service_deliverables WHERE id = ? AND service_id = ?", [row.id, serviceId]); }
}

async function syncServiceCateringChildren(connection, serviceId, servingStyles, categoryRules, dishRows, dishFiles) {
  const oldDishImagesToDelete = [];
  const historicalRows = await transactionQuery(connection, "SELECT selected_catering_dishes, service_options FROM bookings WHERE selected_catering_dishes IS NOT NULL OR service_options IS NOT NULL");
  const historicalDishIds = new Set();
  const historicalStyleIds = new Set();
  for (const booking of historicalRows) {
    const dishGroups = parseBookingJsonValue(booking.selected_catering_dishes, []);
    for (const group of Array.isArray(dishGroups) ? dishGroups : []) {
      if (Number(group.service_id) !== Number(serviceId)) continue;
      for (const dish of Array.isArray(group.dishes) ? group.dishes : []) {
        const dishId = Number(dish.dish_id || dish.id);
        if (dishId) historicalDishIds.add(dishId);
      }
    }
    const serviceOptions = parseBookingJsonValue(booking.service_options, {});
    for (const [key, option] of Object.entries(serviceOptions && typeof serviceOptions === "object" ? serviceOptions : {})) {
      const keyServiceId = Number(String(key).split(":").pop());
      if (Number(option?.service_id || keyServiceId) !== Number(serviceId)) continue;
      const styleId = Number(option?.serving_style_id);
      if (styleId) historicalStyleIds.add(styleId);
    }
  }
  const existingStyles = await transactionQuery(connection, "SELECT * FROM service_serving_styles WHERE service_id = ? FOR UPDATE", [serviceId]);
  const styleIds = new Set();
  for (const row of servingStyles) {
    if (row.id) {
      if (!existingStyles.some(item => Number(item.id) === row.id)) throw Object.assign(new Error("One or more serving styles do not belong to this service."), { statusCode: 400 });
      await transactionQuery(connection, "UPDATE service_serving_styles SET style_name = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?", [row.style_name, row.status, row.sort_order, row.id, serviceId]); styleIds.add(row.id);
    } else { const result = await transactionQuery(connection, "INSERT INTO service_serving_styles (service_id, style_name, status, sort_order) VALUES (?, ?, ?, ?)", [serviceId, row.style_name, row.status, row.sort_order]); styleIds.add(Number(result.insertId)); }
  }
  for (const row of existingStyles) {
    if (styleIds.has(Number(row.id))) continue;
    const usage = await transactionQuery(connection, "SELECT 1 FROM package_service_serving_styles WHERE service_id = ? AND serving_style_id = ? LIMIT 1", [serviceId, row.id]);
    if (usage.length || historicalStyleIds.has(Number(row.id))) await transactionQuery(connection, "UPDATE service_serving_styles SET status = 'inactive' WHERE id = ? AND service_id = ?", [row.id, serviceId]);
    else await transactionQuery(connection, "DELETE FROM service_serving_styles WHERE id = ? AND service_id = ?", [row.id, serviceId]);
  }
  const existingRules = await transactionQuery(connection, "SELECT * FROM service_dish_category_rules WHERE service_id = ? FOR UPDATE", [serviceId]);
  const ruleIds = new Set();
  for (const row of categoryRules) {
    if (row.id) {
      if (!existingRules.some(item => Number(item.id) === row.id)) throw Object.assign(new Error("One or more menu categories do not belong to this service."), { statusCode: 400 });
      await transactionQuery(connection, "UPDATE service_dish_category_rules SET category_name = ?, min_choices = ?, max_choices = ?, is_required = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?", [row.category_name, row.min_choices, row.max_choices, row.is_required, row.status, row.sort_order, row.id, serviceId]);
      ruleIds.add(row.id);
    } else {
      const result = await transactionQuery(connection, "INSERT INTO service_dish_category_rules (service_id, category_name, min_choices, max_choices, is_required, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)", [serviceId, row.category_name, row.min_choices, row.max_choices, row.is_required, row.status, row.sort_order]);
      ruleIds.add(Number(result.insertId));
    }
  }
  for (const row of existingRules) {
    if (ruleIds.has(Number(row.id))) continue;
    const dishUsage = await transactionQuery(connection, "SELECT 1 FROM service_dishes WHERE service_id = ? AND LOWER(TRIM(dish_category)) = LOWER(TRIM(?)) LIMIT 1", [serviceId, row.category_name]);
    const packageUsage = await transactionQuery(connection, "SELECT 1 FROM package_service_dish_category_rules AS pr INNER JOIN package_services AS ps ON ps.id = pr.package_service_id WHERE ps.service_id = ? AND LOWER(TRIM(pr.category_name)) = LOWER(TRIM(?)) LIMIT 1", [serviceId, row.category_name]);
    if (dishUsage.length || packageUsage.length) await transactionQuery(connection, "UPDATE service_dish_category_rules SET status = 'inactive' WHERE id = ? AND service_id = ?", [row.id, serviceId]);
    else await transactionQuery(connection, "DELETE FROM service_dish_category_rules WHERE id = ? AND service_id = ?", [row.id, serviceId]);
  }
  const existingDishes = await transactionQuery(connection, "SELECT * FROM service_dishes WHERE service_id = ? FOR UPDATE", [serviceId]);
  const dishIds = new Set();
  for (const row of dishRows) {
    let image = row.existing_image || null;
    if (row.new_image_index !== null && dishFiles[row.new_image_index]) image = `/uploads/${dishFiles[row.new_image_index].filename}`;
    if (row.id) {
      const current = existingDishes.find(item => Number(item.id) === row.id); if (!current) throw Object.assign(new Error("One or more dishes do not belong to this service."), { statusCode: 400 });
      if ((row.remove_image || row.new_image_index !== null) && current.image && current.image !== image) oldDishImagesToDelete.push(current.image);
      await transactionQuery(connection, "UPDATE service_dishes SET dish_name = ?, dish_category = ?, description = ?, image = ?, status = ?, sort_order = ? WHERE id = ? AND service_id = ?", [row.dish_name, row.dish_category || null, row.description || null, row.remove_image ? null : image, row.status, row.sort_order, row.id, serviceId]); dishIds.add(row.id);
    } else { const result = await transactionQuery(connection, "INSERT INTO service_dishes (service_id, dish_name, dish_category, description, image, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)", [serviceId, row.dish_name, row.dish_category || null, row.description || null, image, row.status, row.sort_order]); dishIds.add(Number(result.insertId)); }
  }
  for (const row of existingDishes) {
    if (dishIds.has(Number(row.id))) continue;
    const usage = await transactionQuery(connection, "SELECT 1 FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.service_id = ? AND psd.dish_id = ? LIMIT 1", [serviceId, row.id]);
    if (usage.length || historicalDishIds.has(Number(row.id))) await transactionQuery(connection, "UPDATE service_dishes SET status = 'unavailable' WHERE id = ? AND service_id = ?", [row.id, serviceId]);
    else {
      if (row.image) oldDishImagesToDelete.push(row.image);
      await transactionQuery(connection, "DELETE FROM service_dishes WHERE id = ? AND service_id = ?", [row.id, serviceId]);
    }
  }
  return oldDishImagesToDelete;
}

function validateCateringServicePayload(category, status, servingStyles, categoryRules, dishRows) {
  if (!isCateringCategory(category)) return null;
  const ruleError = validateDishCategoryRules(categoryRules);
  if (ruleError) return ruleError;
  if (String(status).toLowerCase() === "active" && !servingStyles.some(style => style.status === "active")) return "Add at least one active serving style.";
  if (String(status).toLowerCase() === "active" && !categoryRules.some(rule => rule.status === "active")) return "Add at least one active menu category.";
  if (String(status).toLowerCase() === "active" && !dishRows.some(dish => dish.status === "available")) return "Add at least one available dish.";
  const activeCategoryNames = new Set(categoryRules.filter(rule => rule.status === "active").map(rule => rule.category_name.toLowerCase().replace(/\s+/g, " ")));
  const allCategoryNames = new Set(categoryRules.map(rule => rule.category_name.toLowerCase().replace(/\s+/g, " ")));
  const styleNames = new Set();
  for (const style of servingStyles.filter(item => item.status === "active")) {
    const key = style.style_name.toLowerCase().replace(/\s+/g, " ");
    if (styleNames.has(key)) return "Active serving style names must be unique.";
    styleNames.add(key);
  }
  const names = new Set();
  for (const row of dishRows) {
    if (!row.dish_name) return "Every dish must have a name.";
    if (!Number.isInteger(row.sort_order) || row.sort_order < 0) return "Dish positions must be non-negative whole numbers.";
    const categoryKey = row.dish_category.toLowerCase().replace(/\s+/g, " ");
    if (!allCategoryNames.has(categoryKey)) return `Choose a configured menu category for \u2018${row.dish_name}\u2019.`;
    if (row.status === "available" && !activeCategoryNames.has(categoryKey)) return `Move \u2018${row.dish_name}\u2019 to an active menu category or mark the dish inactive.`;
    const key = `${categoryKey}\u0000${row.dish_name.toLowerCase().replace(/\s+/g, " ")}`;
    if (names.has(key)) return "Dish names must be unique within each menu category.";
    names.add(key);
  }
  return null;
}

function cleanCateringInclusions(value, category) {
  if (!isCateringCategory(category)) return { value: null, isLegacy: false };
  const raw = String(value || "").trim();
  if (!raw) return { value: JSON.stringify({ version: 1, staff: [], materials: [] }), isLegacy: false };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { value: raw, isLegacy: true }; }
  if (!parsed || Number(parsed.version) !== 1 || !Array.isArray(parsed.staff) || !Array.isArray(parsed.materials)) throw new Error("Catering inclusions must use the supported structured format.");
  const cleanEntries = (entries, type) => {
    const noneKey = type === "staff" ? "no_staff" : "no_materials";
    const seen = new Set();
    const cleaned = entries.map(entry => {
      const key = String(entry?.key || "").trim().slice(0, 80);
      const label = String(entry?.label || "").trim().slice(0, 150);
      if (!key || !label || seen.has(key)) throw new Error(`Each included ${type === "staff" ? "staff role" : "material"} must be unique and named.`);
      seen.add(key);
      if (key === noneKey) return { key, label };
      const quantity = Number(entry.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) throw new Error(`Each included ${type === "staff" ? "staff role" : "material"} needs a whole-number quantity of at least 1.`);
      const result = { key, label, quantity };
      if (type === "materials") {
        const unit = String(entry.unit || "").trim().slice(0, 50);
        if (!unit) throw new Error("Each included material needs a unit.");
        result.unit = unit;
      }
      return result;
    });
    if (cleaned.some(entry => entry.key === noneKey) && cleaned.length > 1) throw new Error(`${type === "staff" ? "No Staff Included" : "No Materials Included"} cannot be combined with other selections.`);
    return cleaned;
  };
  return { value: JSON.stringify({ version: 1, staff: cleanEntries(parsed.staff, "staff"), materials: cleanEntries(parsed.materials, "materials") }), isLegacy: false };
}

async function attachServiceChildren(rows) {
  const services = rows.map(service => ({ ...service, coverage_types: [], deliverables: [], serving_styles: [], dish_category_rules: [], dishes: [], option_groups: [] }));
  const ids = services.map(service => Number(service.id)).filter(Boolean);
  if (!ids.length) return services;
  const [styles, categoryRules, dishes, coverageTypes, deliverables, optionGroups, options] = await Promise.all([
    dbQuery("SELECT * FROM service_serving_styles WHERE service_id IN (?) ORDER BY service_id, sort_order, id", [ids]),
    dbQuery("SELECT id, service_id, category_name, min_choices, max_choices, is_required, status, sort_order FROM service_dish_category_rules WHERE service_id IN (?) ORDER BY service_id, sort_order, id", [ids]),
    dbQuery("SELECT * FROM service_dishes WHERE service_id IN (?) ORDER BY service_id, sort_order, id", [ids]),
    dbQuery("SELECT id, service_id, coverage_name, coverage_code, description, status, sort_order FROM service_coverage_types WHERE service_id IN (?) ORDER BY service_id, sort_order, id", [ids]),
    dbQuery("SELECT id, service_id, deliverable_name, description, default_quantity, unit, is_included, is_optional_addon, addon_price, status, sort_order FROM service_deliverables WHERE service_id IN (?) ORDER BY service_id, sort_order, id", [ids]),
    dbQuery("SELECT * FROM service_option_groups WHERE service_id IN (?) ORDER BY service_id, sort_order, id", [ids]),
    dbQuery("SELECT * FROM service_options WHERE service_id IN (?) ORDER BY service_id, group_id, sort_order, id", [ids])
  ]);
  const byId = new Map(services.map(service => [Number(service.id), service]));
  for (const row of styles || []) byId.get(Number(row.service_id))?.serving_styles.push(row);
  for (const row of categoryRules || []) byId.get(Number(row.service_id))?.dish_category_rules.push(row);
  for (const row of dishes || []) byId.get(Number(row.service_id))?.dishes.push(row);
  for (const row of coverageTypes || []) byId.get(Number(row.service_id))?.coverage_types.push(row);
  for (const row of deliverables || []) byId.get(Number(row.service_id))?.deliverables.push(row);
  for (const row of optionGroups || []) { const service = byId.get(Number(row.service_id)); if (service) service.option_groups.push({ ...row, options: (options || []).filter(option => Number(option.group_id) === Number(row.id)) }); }
  for (const service of services) {
    service.active_dish_category_rules = service.dish_category_rules.filter(rule => rule.status === "active");
    service.active_dishes = service.dishes.filter(dish => dish.status === "available");
    service.active_serving_styles = service.serving_styles.filter(style => style.status === "active");
  }
  return services;
}

async function verifyRequiredSchemaStructures(requirements, label) {
  const missing = [];
  for (const [table, requiredColumns] of Object.entries(requirements || {})) {
    let rows;
    try {
      rows = await runPackageSetupQuery(`SHOW COLUMNS FROM \`${table}\``);
    } catch {
      missing.push(`${table} (table unavailable)`);
      continue;
    }
    const columns = new Set((rows || []).map(row => String(row.Field || "")));
    const absent = requiredColumns.filter(column => !columns.has(column));
    if (absent.length) missing.push(`${table} (missing: ${absent.join(", ")})`);
  }
  if (missing.length) {
    throw Object.assign(new Error(`${label} schema verification failed: ${missing.join("; ")}`), {
      code: "SCHEMA_NOT_READY"
    });
  }
  return true;
}

function isAvailableInventoryStatus(status) {
  return ["active", "available", "low"].includes(String(status || "").toLowerCase());
}

function resolveTrustedPackageAvailability(packageRow = {}, inventoryItems = [], services = []) {
  const physicalItems = Array.isArray(inventoryItems) ? inventoryItems : [];
  const includedServices = Array.isArray(services) ? services : [];
  const hasPhysicalItems = physicalItems.length > 0;
  const hasServices = includedServices.length > 0;
  const supportedItemTypes = new Set(["for_rent", "for_sale", "event_addon"]);

  const servicesAvailable = includedServices.every(service => (
    Number(service.service_id || 0) > 0
    && Boolean(String(service.service_name || "").trim())
    && String(service.service_status || service.status || "").toLowerCase() === "active"
  ));

  const physicalItemsAvailable = physicalItems.every(item => {
    const requiredQuantity = Number(item.qty_needed || 0);
    const availableQuantity = Number(item.available_quantity ?? item.quantity ?? 0);
    return Number(item.inventory_id || 0) > 0
      && Boolean(String(item.item_name || "").trim())
      && supportedItemTypes.has(String(item.item_type || "").toLowerCase())
      && isAvailableInventoryStatus(item.inventory_status || item.status)
      && Number.isFinite(requiredQuantity)
      && requiredQuantity > 0
      && Number.isFinite(availableQuantity)
      && availableQuantity >= requiredQuantity;
  });

  const availableCount = hasPhysicalItems && physicalItemsAvailable
    ? Math.max(0, Math.min(...physicalItems.map(item => Math.floor(
      Number(item.available_quantity ?? item.quantity ?? 0) / Number(item.qty_needed || 1)
    ))))
    : (hasPhysicalItems ? 0 : null);
  const packageActive = String(packageRow.status || "").toLowerCase() === "active";
  const hasComponents = hasPhysicalItems || hasServices;
  const isBookable = packageActive
    && hasComponents
    && servicesAvailable
    && physicalItemsAvailable
    && (!hasPhysicalItems || availableCount > 0);

  let availabilityMessage = "Available for booking";
  if (!hasComponents) availabilityMessage = "This package is not configured for booking";
  else if (!servicesAvailable) availabilityMessage = "An included service is currently unavailable";
  else if (!physicalItemsAvailable || (hasPhysicalItems && availableCount <= 0)) availabilityMessage = "A package item is no longer available";
  else if (!packageActive) availabilityMessage = "This package is not configured for booking";

  if (PACKAGE_DIAGNOSTICS && (!isBookable || physicalItems.some(item => /balloons?/i.test(String(item.item_name || ""))))) {
    console.info("Package availability diagnostic:", {
      packageId: Number(packageRow.id || 0) || null,
      packageStatus: packageRow.status || null,
      packageItems: physicalItems.map(item => ({
        packageItemId: Number(item.package_item_id || item.id || 0) || null,
        inventoryId: Number(item.inventory_id || 0) || null,
        trustedType: item.item_type || null,
        trustedStatus: item.inventory_status || item.status || null,
        requiredQuantity: Number(item.qty_needed || 0),
        availableQuantity: Number(item.available_quantity ?? item.quantity ?? 0)
      })),
      packageServices: includedServices.map(service => ({
        packageServiceId: Number(service.package_service_id || service.id || 0) || null,
        serviceId: Number(service.service_id || 0) || null,
        trustedStatus: service.service_status || service.status || null
      })),
      isBookable,
      availabilityMessage
    });
  }

  return {
    has_physical_items: hasPhysicalItems,
    has_services: hasServices,
    services_available: servicesAvailable,
    physical_items_available: physicalItemsAvailable,
    is_bookable: isBookable,
    available_count: availableCount,
    availability_message: availabilityMessage
  };
}

async function validatePackageInventoryRelations(connection, items) {
  const submitted = Array.isArray(items) ? items : [];
  const ids = submitted.map(item => Number(item?.inventory_id || 0));
  if (ids.some(id => !Number.isInteger(id) || id <= 0)) {
    throw Object.assign(new Error("Each package inventory item needs a valid inventory selection."), { statusCode: 400 });
  }
  if (new Set(ids).size !== ids.length) {
    throw Object.assign(new Error("The same inventory item cannot be added to a package more than once."), { statusCode: 400 });
  }
  if (!ids.length) return [];

  const rows = await transactionQuery(
    connection,
    "SELECT id, item_name, item_type, status FROM inventory WHERE id IN (?) FOR UPDATE",
    [ids]
  );
  const byId = new Map(rows.map(row => [Number(row.id), row]));
  return submitted.map(item => {
    const trusted = byId.get(Number(item.inventory_id));
    const itemType = String(trusted?.item_type || "").toLowerCase();
    if (!trusted || !["for_rent", "for_sale", "event_addon"].includes(itemType)) {
      throw Object.assign(new Error("A package inventory selection is missing or has an unsupported item type."), { statusCode: 400 });
    }
    if (!isAvailableInventoryStatus(trusted.status)) {
      throw Object.assign(new Error(`The package item \u2018${trusted.item_name}\u2019 is currently unavailable.`), { statusCode: 400 });
    }
    const quantity = Number(item.qty_needed || item.qty || 0);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw Object.assign(new Error(`Enter a valid quantity for \u2018${trusted.item_name}\u2019.`), { statusCode: 400 });
    }
    return { ...item, inventory_id: Number(trusted.id), item_name: trusted.item_name, item_type: itemType, qty_needed: quantity };
  });
}

async function validatePackageCateringRelations(connection, services, packageId = 0) {
  const ids = (services || []).map(input => Number(input?.service_id || 0));
  if (ids.some(id => !Number.isInteger(id) || id <= 0)) throw Object.assign(new Error("Each package service needs a valid service selection."), { statusCode: 400 });
  if (new Set(ids).size !== ids.length) throw Object.assign(new Error("The same service cannot be added to a package more than once."), { statusCode: 400 });
  const validated = [];
  for (const input of services || []) {
    const serviceRows = await transactionQuery(connection, "SELECT id, service_name, category, status, min_coverage_hours, max_coverage_hours FROM services WHERE id = ? FOR UPDATE", [input.service_id]);
    if (!serviceRows.length) throw Object.assign(new Error("Selected service was not found."), { statusCode: 400 });
    const service = serviceRows[0];
    if (String(service.status || "").toLowerCase() !== "active") throw Object.assign(new Error(`The included service \u2018${service.service_name}\u2019 is currently unavailable.`), { statusCode: 400 });
    const submittedPackageServiceId = Number(input.package_service_id || 0);
    if (submittedPackageServiceId) {
      if (!Number.isInteger(submittedPackageServiceId) || Number(packageId) <= 0) throw Object.assign(new Error("The saved package service selection is invalid."), { statusCode: 400 });
      const ownedRows = await transactionQuery(connection, "SELECT id FROM package_services WHERE id = ? AND package_id = ? AND service_id = ? LIMIT 1", [submittedPackageServiceId, Number(packageId), service.id]);
      if (!ownedRows.length) throw Object.assign(new Error("The saved package service does not belong to this package."), { statusCode: 400 });
    }
    const row = { ...input, service_id: Number(input.service_id), service_name: service.service_name, requires_catering_dish_selection: input.requires_catering_dish_selection ? 1 : 0, requires_serving_style_selection: input.requires_serving_style_selection ? 1 : 0 };
    row.category = service.category;
    if (isCateringCategory(service.category)) {
      const requestedRuleMode = String(input.dish_rule_mode || "inherit");
      if (!["inherit", "override"].includes(requestedRuleMode)) throw Object.assign(new Error("Catering menu rules must use service rules or package-specific rules."), { statusCode: 400 });
      row.dish_rule_mode = requestedRuleMode;
      row.dish_category_rules = cleanDishCategoryRules(input.dish_category_rules, "Package menu category rules");
      if (row.dish_rule_mode === "override") {
        const ruleError = validateDishCategoryRules(row.dish_category_rules, "Package menu category");
        if (ruleError) throw Object.assign(new Error(ruleError), { statusCode: 400 });
        if (!row.dish_category_rules.some(rule => rule.status === "active")) throw Object.assign(new Error("Add at least one active package-specific Catering menu rule."), { statusCode: 400 });
        const serviceRules = await transactionQuery(connection, "SELECT category_name FROM service_dish_category_rules WHERE service_id = ? AND status = 'active'", [service.id]);
        const serviceCategoryNames = new Set(serviceRules.map(rule => String(rule.category_name || "").trim().toLowerCase().replace(/\s+/g, " ")));
        if (row.dish_category_rules.some(rule => !serviceCategoryNames.has(rule.category_name.toLowerCase().replace(/\s+/g, " ")))) {
          throw Object.assign(new Error("Package menu categories must match active categories configured for the Catering service."), { statusCode: 400 });
        }
      } else {
        row.dish_category_rules = [];
      }
      const submittedDishes = Array.isArray(input.allowed_dishes)
        ? input.allowed_dishes
        : (input.allowed_dish_ids || []).map(dishId => ({ dish_id: dishId, is_available: 1, additional_price: 0 }));
      const dishIds = submittedDishes.map(item => Number(item.dish_id || item.id)).filter(Boolean);
      if (new Set(dishIds).size !== dishIds.length) throw Object.assign(new Error("A Catering dish cannot be added to the package more than once."), { statusCode: 400 });
      if (dishIds.length) {
        const trustedDishes = await transactionQuery(connection, "SELECT id, dish_name, status FROM service_dishes WHERE service_id = ? AND id IN (?)", [service.id, dishIds]);
        const trustedById = new Map(trustedDishes.map(dish => [Number(dish.id), dish]));
        row.allowed_dishes = submittedDishes.map(item => {
          const dish = trustedById.get(Number(item.dish_id || item.id));
          if (!dish) throw Object.assign(new Error("One or more package dishes do not belong to the selected Catering service."), { statusCode: 400 });
          const isAvailable = item.is_available === false || String(item.is_available) === "0" ? 0 : 1;
          if (isAvailable && String(dish.status) !== "available") throw Object.assign(new Error(`The Catering dish \u2018${dish.dish_name}\u2019 is inactive and cannot be newly selected.`), { statusCode: 400 });
          const additionalPrice = item.additional_price === "" || item.additional_price == null ? 0 : Number(item.additional_price);
          if (!Number.isFinite(additionalPrice) || additionalPrice < 0) throw Object.assign(new Error("Package dish additional prices must be zero or greater."), { statusCode: 400 });
          return { dish_id: Number(dish.id), is_available: isAvailable, additional_price: additionalPrice };
        });
      } else {
        row.allowed_dishes = [];
      }
      row.allowed_dish_ids = row.allowed_dishes.filter(item => item.is_available).map(item => item.dish_id);
      if (row.requires_catering_dish_selection) {
        const requiredDishCount = Number(input.dishes_required);
        if (!Number.isInteger(requiredDishCount) || requiredDishCount <= 0) throw Object.assign(new Error("Enter a positive whole number of required Catering dishes."), { statusCode: 400 });
        if (!row.allowed_dish_ids.length) throw Object.assign(new Error("Select at least one available Catering dish for this package."), { statusCode: 400 });
        if (row.allowed_dish_ids.length < requiredDishCount) throw Object.assign(new Error("Select enough available Catering dishes to satisfy the required dish count."), { statusCode: 400 });
        row.dishes_required = requiredDishCount;
      } else {
        row.dishes_required = input.dishes_required == null || input.dishes_required === "" ? null : Number(input.dishes_required);
      }
      const styleIds = [...new Set((input.allowed_serving_style_ids || []).map(Number).filter(Boolean))];
      if (styleIds.length) {
        const validStyles = await transactionQuery(connection, "SELECT id FROM service_serving_styles WHERE service_id = ? AND status = 'active' AND id IN (?)", [service.id, styleIds]);
        if (validStyles.length !== styleIds.length) throw Object.assign(new Error("One or more serving styles do not belong to this Catering service or are inactive."), { statusCode: 400 });
      }
      row.allowed_serving_style_ids = styleIds;
      if (row.requires_serving_style_selection && !row.allowed_serving_style_ids.length) throw Object.assign(new Error("Select at least one active Catering serving style for this package."), { statusCode: 400 });
    } else {
      row.dish_rule_mode = "inherit";
      row.dish_category_rules = [];
      row.allowed_dishes = [];
      row.allowed_dish_ids = [];
      row.allowed_serving_style_ids = [];
    }
    if (isPhotographyService(service)) {
      row.requires_coverage_type_selection = input.requires_coverage_type_selection ? 1 : 0;
      row.requires_duration_selection = input.requires_duration_selection ? 1 : 0;
      row.requires_deliverable_selection = input.requires_deliverable_selection ? 1 : 0;
      row.min_allowed_hours = input.min_allowed_hours === "" || input.min_allowed_hours == null ? null : Number(input.min_allowed_hours);
      row.max_allowed_hours = input.max_allowed_hours === "" || input.max_allowed_hours == null ? null : Number(input.max_allowed_hours);
      row.default_included_hours = input.default_included_hours === "" || input.default_included_hours == null ? null : Number(input.default_included_hours);
      row.deliverables_required = input.deliverables_required === "" || input.deliverables_required == null ? null : Number(input.deliverables_required);
      if ([row.min_allowed_hours, row.max_allowed_hours, row.default_included_hours, row.deliverables_required].some(value => value !== null && (!Number.isInteger(value) || value < 0))) throw Object.assign(new Error("Photography package limits must be non-negative whole numbers."), { statusCode: 400 });
      if (row.min_allowed_hours !== null && row.max_allowed_hours !== null && row.min_allowed_hours > row.max_allowed_hours) throw Object.assign(new Error("Minimum allowed coverage hours cannot exceed maximum."), { statusCode: 400 });
      if (row.default_included_hours !== null && ((row.min_allowed_hours !== null && row.default_included_hours < row.min_allowed_hours) || (row.max_allowed_hours !== null && row.default_included_hours > row.max_allowed_hours))) throw Object.assign(new Error("Default included hours must be within the allowed range."), { statusCode: 400 });
      const coverageIds = [...new Set((input.allowed_coverage_type_ids || []).map(Number).filter(Boolean))];
      const deliverableRows = input.allowed_deliverables || [];
      const deliverableIds = [...new Set(deliverableRows.map(item => Number(item.id || item.deliverable_id)).filter(Boolean))];
      if (coverageIds.length) {
        const valid = await transactionQuery(connection, "SELECT id FROM service_coverage_types WHERE service_id = ? AND status = 'active' AND id IN (?)", [service.id, coverageIds]);
        if (valid.length !== coverageIds.length) throw Object.assign(new Error("One or more coverage types do not belong to this service or are inactive."), { statusCode: 400 });
      }
      if (deliverableIds.length) {
        const valid = await transactionQuery(connection, "SELECT id FROM service_deliverables WHERE service_id = ? AND status = 'active' AND id IN (?)", [service.id, deliverableIds]);
        if (valid.length !== deliverableIds.length) throw Object.assign(new Error("One or more deliverables do not belong to this service or are inactive."), { statusCode: 400 });
      }
      row.allowed_coverage_type_ids = coverageIds;
      row.allowed_deliverables = deliverableRows.filter(item => deliverableIds.includes(Number(item.id || item.deliverable_id))).map(item => ({ ...item, id: Number(item.id || item.deliverable_id), is_included: item.is_included === false || String(item.is_included) === "0" ? 0 : 1, is_optional_addon: item.is_optional_addon ? 1 : 0, addon_price_override: item.addon_price_override == null || item.addon_price_override === "" ? null : Number(item.addon_price_override) }));
    }
    validated.push(row);
  }
  return validated;
}

async function syncPackageCateringRelations(connection, packageId, services) {
  for (const service of services || []) {
    if (isCateringCategory(service.category || service.service_category || "")) {
      const packageServiceRows = await transactionQuery(connection, "SELECT id FROM package_services WHERE package_id = ? AND service_id = ? LIMIT 1", [packageId, service.service_id]);
      const packageServiceId = Number(packageServiceRows[0]?.id);
      if (!packageServiceId) throw Object.assign(new Error("The package Catering service could not be linked."), { statusCode: 400 });
      if (service.dish_rule_mode === "override" && service.dish_category_rules.length) {
        await transactionQuery(connection, "INSERT INTO package_service_dish_category_rules (package_service_id, category_name, min_choices, max_choices, is_required, status, sort_order) VALUES ?", [service.dish_category_rules.map(rule => [packageServiceId, rule.category_name, rule.min_choices, rule.max_choices, rule.is_required, rule.status, rule.sort_order])]);
      }
      if (service.allowed_dishes.length) {
        await transactionQuery(connection, "INSERT INTO package_service_dishes (package_service_id, dish_id, is_available, additional_price) VALUES ?", [service.allowed_dishes.map(dish => [packageServiceId, dish.dish_id, dish.is_available, dish.additional_price])]);
      }
      if (service.requires_serving_style_selection && service.allowed_serving_style_ids.length) {
        await transactionQuery(connection, "INSERT INTO package_service_serving_styles (package_id, service_id, serving_style_id) VALUES ?", [service.allowed_serving_style_ids.map(styleId => [packageId, service.service_id, styleId])]);
      }
      continue;
    }
    const coverageIds = service.requires_coverage_type_selection ? (service.allowed_coverage_type_ids || []) : [];
    if (coverageIds.length) await transactionQuery(connection, "INSERT INTO package_service_coverage_types (package_id, service_id, coverage_type_id, is_default) VALUES ?", [coverageIds.map(id => [packageId, service.service_id, id, Number(id) === Number(service.default_coverage_type_id) ? 1 : 0])]);
    const deliverables = service.requires_deliverable_selection ? (service.allowed_deliverables || []) : [];
    if (deliverables.length) await transactionQuery(connection, "INSERT INTO package_service_deliverables (package_id, service_id, deliverable_id, is_included, is_optional_addon, addon_price_override, sort_order) VALUES ?", [deliverables.map((item, index) => [packageId, service.service_id, item.id, item.is_included ? 1 : 0, item.is_optional_addon ? 1 : 0, item.addon_price_override, index])]);
  }
}

async function enrichPackageServiceRows(services, isAdmin = false) {
  const rows = services || [];
  const ids = [...new Set(rows.map(row => Number(row.service_id)).filter(Boolean))];
  if (!ids.length) return rows;
  const packageServiceIds = [...new Set(rows.map(row => Number(row.package_service_id)).filter(Boolean))];
  const [coverage, deliverables, optionGroups, options, serviceDetails, serviceRules, serviceDishes, serviceStyles, packageRules, packageDishes, packageStyles] = await Promise.all([
    dbQuery("SELECT psc.package_id, psc.service_id, psc.coverage_type_id, psc.is_default, ct.coverage_name, ct.status FROM package_service_coverage_types psc JOIN service_coverage_types ct ON ct.id = psc.coverage_type_id WHERE psc.service_id IN (?)", [ids]),
    dbQuery("SELECT psd.package_id, psd.service_id, psd.deliverable_id, psd.is_included, psd.is_optional_addon, psd.addon_price_override, d.deliverable_name, d.status FROM package_service_deliverables psd JOIN service_deliverables d ON d.id = psd.deliverable_id WHERE psd.service_id IN (?)", [ids]),
    dbQuery("SELECT * FROM service_option_groups WHERE service_id IN (?) AND status = 'active' ORDER BY service_id, sort_order, id", [ids]),
    dbQuery("SELECT * FROM service_options WHERE service_id IN (?) AND status = 'active' ORDER BY service_id, group_id, sort_order, id", [ids]),
    dbQuery("SELECT id, min_coverage_hours, max_coverage_hours, personnel_count, max_audience FROM services WHERE id IN (?)", [ids]),
    dbQuery(`SELECT id, service_id, category_name, min_choices, max_choices, is_required, status, sort_order FROM service_dish_category_rules WHERE service_id IN (?) ${isAdmin ? "" : "AND status = 'active'"} ORDER BY service_id, sort_order, id`, [ids]),
    dbQuery(`SELECT id, service_id, dish_name, dish_category, description, image, status, sort_order FROM service_dishes WHERE service_id IN (?) ${isAdmin ? "" : "AND status = 'available'"} ORDER BY service_id, sort_order, id`, [ids]),
    dbQuery(`SELECT id, service_id, style_name, status, sort_order FROM service_serving_styles WHERE service_id IN (?) ${isAdmin ? "" : "AND status = 'active'"} ORDER BY service_id, sort_order, id`, [ids]),
    packageServiceIds.length ? dbQuery(`SELECT id, package_service_id, category_name, min_choices, max_choices, is_required, status, sort_order FROM package_service_dish_category_rules WHERE package_service_id IN (?) ${isAdmin ? "" : "AND status = 'active'"} ORDER BY package_service_id, sort_order, id`, [packageServiceIds]) : Promise.resolve([]),
    packageServiceIds.length ? dbQuery("SELECT psd.package_service_id, psd.dish_id, psd.is_available, psd.additional_price FROM package_service_dishes psd WHERE psd.package_service_id IN (?)", [packageServiceIds]) : Promise.resolve([]),
    dbQuery("SELECT package_id, service_id, serving_style_id FROM package_service_serving_styles WHERE service_id IN (?)", [ids])
  ]);
  return rows.map(row => {
    const details = (serviceDetails || []).find(item => Number(item.id) === Number(row.service_id)) || {};
    const groups = (optionGroups || []).filter(group => Number(group.service_id) === Number(row.service_id) && !["supported event types", "special program requests"].includes(String(group.group_name || "").trim().toLowerCase())).map(group => ({ ...group, options: (options || []).filter(option => Number(option.group_id) === Number(group.id)) }));
    const cateringRules = (serviceRules || []).filter(item => Number(item.service_id) === Number(row.service_id));
    const overrides = (packageRules || []).filter(item => Number(item.package_service_id) === Number(row.package_service_id));
    const dishRelations = (packageDishes || []).filter(item => Number(item.package_service_id) === Number(row.package_service_id));
    const dishes = (serviceDishes || []).filter(item => Number(item.service_id) === Number(row.service_id)).map(dish => {
      const relation = dishRelations.find(item => Number(item.dish_id) === Number(dish.id));
      return { ...dish, package_is_available: relation ? Boolean(relation.is_available) : false, additional_price: relation?.additional_price ?? 0 };
    });
    const servingStyles = (serviceStyles || []).filter(item => Number(item.service_id) === Number(row.service_id));
    const allowedServingStyleIds = (packageStyles || []).filter(item => Number(item.package_id) === Number(row.package_id) && Number(item.service_id) === Number(row.service_id)).map(item => Number(item.serving_style_id));
    const effectiveRules = String(row.dish_rule_mode || "inherit") === "override" ? overrides : cateringRules;
    return { ...row, min_coverage_hours: details.min_coverage_hours, max_coverage_hours: details.max_coverage_hours, personnel_count: details.personnel_count, max_audience: details.max_audience, option_groups: groups, dish_rule_mode: String(row.dish_rule_mode || "inherit") === "override" ? "override" : "inherit", dish_category_rules: cateringRules, package_dish_category_rules: overrides, effective_dish_category_rules: effectiveRules, effective_dish_rule_source: String(row.dish_rule_mode || "inherit") === "override" ? "package" : "service", dishes, allowed_dishes: dishRelations, allowed_dish_ids: dishRelations.filter(item => Boolean(item.is_available)).map(item => Number(item.dish_id)), serving_styles: servingStyles, allowed_serving_style_ids: allowedServingStyleIds, allowed_coverage_type_ids: (coverage || []).filter(item => Number(item.package_id) === Number(row.package_id) && Number(item.service_id) === Number(row.service_id)).map(item => Number(item.coverage_type_id)), allowed_coverage_types: (coverage || []).filter(item => Number(item.package_id) === Number(row.package_id) && Number(item.service_id) === Number(row.service_id)).map(item => ({ id: item.coverage_type_id, coverage_name: item.coverage_name, is_default: Boolean(item.is_default), status: item.status })), allowed_deliverables: (deliverables || []).filter(item => Number(item.package_id) === Number(row.package_id) && Number(item.service_id) === Number(row.service_id)).map(item => ({ id: item.deliverable_id, deliverable_name: item.deliverable_name, is_included: Boolean(item.is_included), is_optional_addon: Boolean(item.is_optional_addon), addon_price_override: item.addon_price_override, status: item.status })) };
  });
}

let cateringEnhancementsError = null;
const cateringEnhancementsReady = ensureCateringEnhancements().catch((err) => {
  if (err !== packageEnhancementsError && err !== servicesTableError) {
    console.error("Catering schema verification failed:", err.message);
  }
  cateringEnhancementsError = err;
});

async function ensureUserProfileImageColumn() {
  const rows = await runPackageSetupQuery(`SHOW COLUMNS FROM users LIKE ?`, ["profile_image"]);
  if (rows.length) return;
  await runPackageSetupQuery(`ALTER TABLE users ADD COLUMN profile_image VARCHAR(255) NULL`);
}

let userProfileImageError = null;
const userProfileImageReady = ensureUserProfileImageColumn().catch((err) => {
  console.error("User profile image setup failed:", err.message);
  userProfileImageError = err;
});

async function ensureBookingSelectionColumns() {
  const columns = [
    ["customer_selections", "LONGTEXT NULL"],
    ["selected_addons", "LONGTEXT NULL"],
    ["selected_variants", "LONGTEXT NULL"],
    ["selected_catering_dishes", "LONGTEXT NULL"],
    ["reference_images", "LONGTEXT NULL"],
    ["service_options", "LONGTEXT NULL"]
  ];

  await Promise.all(columns.map(async ([column, definition]) => {
    const rows = await runPackageSetupQuery(`SHOW COLUMNS FROM bookings LIKE ?`, [column]);
    if (rows.length) return;
    await runPackageSetupQuery(`ALTER TABLE bookings ADD COLUMN ${column} ${definition}`);
  }));
}

let bookingSelectionColumnsError = null;
const bookingSelectionColumnsReady = ensureBookingSelectionColumns().catch((err) => {
  console.error("Booking selection schema setup failed:", err.message);
  bookingSelectionColumnsError = err;
});

let checkoutGroupStorageError = null;
let checkoutAttemptStorageError = null;
let paymongoWebhookStorageError = null;
const checkoutStorageReady = verifyRequiredSchemaStructures({
  checkout_attempts: ["attempt_key", "customer_id", "checkout_mode", "request_hash", "status"],
  checkout_groups: ["checkout_code", "customer_id", "booking_id", "sales_order_id", "payment_required_now", "payment_status"],
  paymongo_webhook_events: ["event_key", "event_type", "status", "processed_at"],
  bookings: ["checkout_group_id"],
  sales_orders: ["checkout_group_id"]
}, "Checkout storage").catch((err) => {
  console.error("Checkout storage schema verification failed:", err.message);
  checkoutGroupStorageError = err;
  checkoutAttemptStorageError = err;
  paymongoWebhookStorageError = err;
});
const checkoutGroupStorageReady = checkoutStorageReady;
const checkoutAttemptStorageReady = checkoutStorageReady;
const paymongoWebhookStorageReady = checkoutStorageReady;

async function ensureHostRequestColumns() {
  await runPackageSetupQuery("ALTER TABLE custom_item_requests MODIFY inventory_id INT NULL");
  const columns = [
    ["request_type", "VARCHAR(100) NULL"],
    ["booking_id", "INT NULL"],
    ["service_id", "INT NULL"],
    ["event_date", "DATE NULL"],
    ["event_type", "VARCHAR(100) NULL"]
  ];
  await Promise.all(columns.map(async ([column, definition]) => {
    const rows = await runPackageSetupQuery("SHOW COLUMNS FROM custom_item_requests LIKE ?", [column]);
    if (!rows.length) await runPackageSetupQuery(`ALTER TABLE custom_item_requests ADD COLUMN ${column} ${definition}`);
  }));
}

let hostRequestColumnsError = null;
const hostRequestColumnsReady = ensureHostRequestColumns().catch((err) => {
  console.error("Host request schema setup failed:", err.message);
  hostRequestColumnsError = err;
});

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

app.use(cors());

app.use(
  express.json({
    verify: (req, res, buffer) => {
      const pathname = String(req.originalUrl || "").split("?")[0];

      if (pathname === "/api/paymongo/webhook") {
        req.rawBody = Buffer.from(buffer);
      }
    }
  })
);

if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

app.use(
  session({
    name: SESSION_COOKIE_NAME,
    secret: process.env.SESSION_SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: SESSION_MAX_AGE,
      path: "/"
    }
  })
);

const BACKOFFICE_ROLES = new Set([
  "admin",
  "staff",
  "owner"
]);

function safeSessionUser(user = {}) {
  return {
    id: Number(user.id),
    full_name: String(user.full_name || "").trim(),
    email: String(user.email || "").trim(),
    phone: String(user.phone || "").trim(),
    address: String(user.address || "").trim(),
    profile_image: user.profile_image || null,
    role: String(user.role || "").trim().toLowerCase()
  };
}

function saveCurrentSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save(error => error ? reject(error) : resolve());
  });
}

function destroyCurrentSession(req, res) {
  return new Promise(resolve => {
    if (!req.session) {
      res.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/"
      });
      resolve();
      return;
    }

    req.session.destroy(() => {
      res.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/"
      });
      resolve();
    });
  });
}

async function loadCurrentSessionUser(req) {
  const userId = Number(req.session?.user?.id || 0);
  if (!Number.isInteger(userId) || userId <= 0) return null;

  const rows = await dbQuery(
    `SELECT
       id,
       full_name,
       email,
       phone,
       address,
       profile_image,
       role
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [userId]
  );

  if (!rows.length) {
    const error = new Error("Session account no longer exists.");
    error.code = "SESSION_ACCOUNT_MISSING";
    throw error;
  }

  const currentUser = safeSessionUser(rows[0]);
  req.session.user = currentUser;
  await saveCurrentSession(req);
  return currentUser;
}

async function handleSessionValidationFailure(req, res, error) {
  if (error?.code === "SESSION_ACCOUNT_MISSING") {
    await destroyCurrentSession(req, res);
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  console.error("Session validation failed:", {
    code: error?.code,
    message: error?.message
  });
  return res.status(500).json({
    message: "Unable to validate the login session."
  });
}

async function requireAuth(req, res, next) {
  if (!req.session?.user?.id) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  try {
    const user = await loadCurrentSessionUser(req);
    if (!user) {
      return res.status(401).json({
        message: "Authentication required."
      });
    }
    req.authUser = user;
    next();
  } catch (error) {
    return handleSessionValidationFailure(req, res, error);
  }
}

async function requireBackOffice(req, res, next) {
  if (!req.session?.user?.id) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  try {
    const user = await loadCurrentSessionUser(req);
    if (!user) {
      return res.status(401).json({
        message: "Authentication required."
      });
    }
    if (!BACKOFFICE_ROLES.has(user.role)) {
      return res.status(403).json({
        message: "Back-office access required."
      });
    }
    req.authUser = user;
    next();
  } catch (error) {
    return handleSessionValidationFailure(req, res, error);
  }
}

async function requireCustomer(req, res, next) {
  if (!req.session?.user?.id) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  try {
    const user = await loadCurrentSessionUser(req);
    if (!user) {
      return res.status(401).json({
        message: "Authentication required."
      });
    }
    if (user.role !== "customer") {
      return res.status(403).json({
        message: "Customer access required."
      });
    }
    req.authUser = user;
    next();
  } catch (error) {
    return handleSessionValidationFailure(req, res, error);
  }
}

async function loadOptionalSessionUser(req, res, next) {
  if (!req.session?.user?.id) {
    req.authUser = null;
    next();
    return;
  }

  try {
    req.authUser = await loadCurrentSessionUser(req);
  } catch (error) {
    if (error?.code === "SESSION_ACCOUNT_MISSING") {
      await destroyCurrentSession(req, res);
    } else {
      console.error("Optional session validation failed:", {
        code: error?.code,
        message: error?.message
      });
    }
    req.authUser = null;
  }
  next();
}

function getBackOfficeActor(req) {
  const user = req.authUser || {};
  return {
    id: Number(user.id) || null,
    name: String(user.full_name || user.email || "Back-office user").trim(),
    role: String(user.role || "").trim().toLowerCase()
  };
}

function requireSelf(req, res, next) {
  const requestedUserId = Number(req.params.id || 0);
  const sessionUserId = Number(req.authUser?.id || 0);

  if (!requestedUserId) {
    return res.status(400).json({
      message: "Valid user id is required."
    });
  }

  if (requestedUserId !== sessionUserId) {
    return res.status(403).json({
      message: "You can only manage your own account."
    });
  }

  next();
}

function requireCustomRequestAccess(req, res, next) {
  const requestId = Number(req.params.id || 0);
  const user = req.authUser;
  const role = String(user?.role || "").trim().toLowerCase();

  if (!requestId) {
    return res.status(400).json({
      message: "Valid custom request id is required."
    });
  }

  db.query(
    `SELECT id, customer_id
     FROM custom_item_requests
     WHERE id = ?
     LIMIT 1`,
    [requestId],
    (err, rows) => {
      if (err) {
        return res.status(500).json({
          message: "Unable to verify custom request access."
        });
      }

      if (!rows.length) {
        return res.status(404).json({
          message: "Custom request not found."
        });
      }

      const customRequest = rows[0];
      const isBackOffice = BACKOFFICE_ROLES.has(role);
      const isOwner =
        role === "customer" &&
        Number(customRequest.customer_id) === Number(user.id);

      if (!isBackOffice && !isOwner) {
        return res.status(403).json({
          message: "You cannot access this custom request."
        });
      }

      req.customRequest = customRequest;
      next();
    }
  );
}

function requireBookingAccess(req, res, next) {
  const bookingId = Number(req.params.id || 0);
  const user = req.authUser;
  const role = String(user?.role || "")
    .trim()
    .toLowerCase();

  if (!bookingId) {
    return res.status(400).json({
      message: "Valid booking id is required."
    });
  }

  db.query(
    `SELECT id, customer_id
     FROM bookings
     WHERE id = ?
     LIMIT 1`,
    [bookingId],
    (err, rows) => {
      if (err) {
        return res.status(500).json({
          message: "Unable to verify booking access."
        });
      }

      if (!rows.length) {
        return res.status(404).json({
          message: "Booking not found."
        });
      }

      const booking = rows[0];

      const isBackOffice = BACKOFFICE_ROLES.has(role);

      const isOwner =
        role === "customer" &&
        Number(booking.customer_id) === Number(user.id);

      if (!isBackOffice && !isOwner) {
        return res.status(403).json({
          message: "You cannot access this booking."
        });
      }

      req.bookingAccess = booking;
      next();
    }
  );
}

app.use(express.static(path.join(__dirname, "public")));

app.get("/api/test", (req, res) => {
  res.json({ message: "Backend is working" });
});

app.get("/api/test-db", (req, res) => {
  db.query("SELECT 1", (err) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }
    res.json({ message: "Database connected " });
  });
});

app.post("/api/signup", async (req, res) => {
  const { full_name, email, password } = req.body;

  if (!full_name || !email || !password) {
    return res.status(400).json({ message: "All fields are required" });
  }

  db.query(
    "SELECT id FROM users WHERE email = ?",
    [email],
    async (checkErr, checkResult) => {
      if (checkErr) {
        return res.status(500).json({ error: checkErr.message });
      }

      if (checkResult.length > 0) {
        return res.status(400).json({ message: "Email already exists" });
      }

      try {
        const hashedPassword = await bcrypt.hash(password, 10);

        db.query(
          "INSERT INTO users (full_name, email, password, role) VALUES (?, ?, ?, ?)",
          [full_name, email, hashedPassword, "customer"],
          (insertErr, result) => {
            if (insertErr) {
              return res.status(500).json({ error: insertErr.message });
            }

            res.json({
              message: "Signup successful",
              userId: result.insertId,
            });
          },
        );
      } catch (error) {
        res.status(500).json({ error: error.message });
      }
    },
  );
});

app.post("/api/login", (req, res) => {
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase();

  const password = String(req.body.password || "");

  if (!email || !password) {
    return res.status(400).json({
      message: "Email and password are required"
    });
  }

  db.query(
    `SELECT
       id,
       full_name,
       email,
       phone,
       address,
       profile_image,
       password,
       role
     FROM users
     WHERE LOWER(email) = ?
     LIMIT 1`,
    [email],
    async (err, results) => {
      if (err) {
        console.error("Login database error:", err);

        return res.status(500).json({
          message: "Unable to sign in right now."
        });
      }

      if (!results.length) {
        return res.status(401).json({
          message: "Invalid email or password"
        });
      }

      const user = results[0];

      try {
        const passwordMatches = await bcrypt.compare(
          password,
          user.password
        );

        if (!passwordMatches) {
          return res.status(401).json({
            message: "Invalid email or password"
          });
        }

        const sessionUser = {
          id: Number(user.id),
          full_name: String(user.full_name || "").trim(),
          email: String(user.email || "").trim(),
          phone: String(user.phone || "").trim(),
          address: String(user.address || "").trim(),
          profile_image: user.profile_image || null,
          role: String(user.role || "customer")
            .trim()
            .toLowerCase()
        };

        req.session.regenerate((regenerateError) => {
          if (regenerateError) {
            console.error(
              "Session regeneration error:",
              regenerateError
            );

            return res.status(500).json({
              message: "Unable to create a secure login session."
            });
          }

          req.session.user = sessionUser;

          req.session.save((saveError) => {
            if (saveError) {
              console.error(
                "Session save error:",
                saveError
              );

              return res.status(500).json({
                message: "Unable to save the login session."
              });
            }

            return res.json({
              message: "Login successful",
              user: sessionUser
            });
          });
        });
      } catch (error) {
        console.error("Login password error:", error);

        return res.status(500).json({
          message: "Unable to sign in right now."
        });
      }
    }
  );
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  return res.json({
    authenticated: true,
    user: req.authUser
  });
});

app.post("/api/logout", (req, res) => {
  if (!req.session) {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/"
    });

    return res.json({
      message: "Logged out successfully."
    });
  }

  req.session.destroy((error) => {
    if (error) {
      console.error("Logout error:", error);

      return res.status(500).json({
        message: "Unable to log out."
      });
    }

    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/"
    });

    return res.json({
      message: "Logged out successfully."
    });
  });
});

app.post("/api/forgot-password", (req, res) => {
  const { email } = req.body;

  if (!email) {
    return res.status(400).json({ message: "Email is required" });
  }

  db.query("SELECT id FROM users WHERE email = ?", [email], (err, results) => {
    if (err) {
      return res.status(500).json({ error: err.message });
    }

    if (results.length === 0) {
      return res.status(404).json({ message: "Email not found" });
    }

    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    db.query(
      "INSERT INTO password_resets (email, token, expires_at) VALUES (?, ?, ?)",
      [email, token, expiresAt],
      async (insertErr) => {
        if (insertErr) {
          return res.status(500).json({ error: insertErr.message });
        }

        try {
          const BASE_URL = process.env.BASE_URL || "http://localhost:5000";
const resetLink = `${BASE_URL}/reset-password.html?token=${token}`;

          await transporter.sendMail({
            from: '"Yus Party Shop" <justinangelodantes18@gmail.com>',
            to: email,
            subject: "Reset your password",
            html: `
              <h2>Password Reset Request</h2>
              <p>Click the button below to reset your password:</p>
              <p><a href="${resetLink}">Reset Password</a></p>
              <p>This link will expire in 15 minutes.</p>
            `,
          });

          res.json({ message: "Password reset link sent to your email." });
        } catch (mailError) {
          console.error("Email send error:", mailError);
          return res.status(500).json({ error: mailError.message });
        }
      },
    );
  });
});

app.post("/api/reset-password", async (req, res) => {
  const { token, newPassword } = req.body;
  if (DEBUG) console.log("Reset request token:", token);

  if (!token || !newPassword) {
    return res
      .status(400)
      .json({ message: "Token and new password are required" });
  }

  db.query(
    "SELECT * FROM password_resets WHERE token = ? AND expires_at > NOW() ORDER BY id DESC LIMIT 1",
    [token],
    async (err, results) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }

      if (DEBUG) console.log("Reset query results:", results);

      if (results.length === 0) {
        return res.status(400).json({ message: "Invalid or expired token" });
      }

      const email = results[0].email;

      try {
        const hashedPassword = await bcrypt.hash(newPassword, 10);

        db.query(
          "UPDATE users SET password = ? WHERE email = ?",
          [hashedPassword, email],
          (updateErr) => {
            if (updateErr) {
              return res.status(500).json({ error: updateErr.message });
            }

            db.query(
              "DELETE FROM password_resets WHERE email = ?",
              [email],
              (deleteErr) => {
                if (deleteErr) {
                  return res.status(500).json({ error: deleteErr.message });
                }

                res.json({ message: "Password reset successful" });
              },
            );
          },
        );
      } catch (error) {
        res.status(500).json({ error: error.message });
      }
    },
  );
});

app.put(
  "/api/change-password/:id",
  requireAuth,
  requireSelf,
  async (req, res) => {
    const id = Number(req.authUser.id);

  const { currentPassword, newPassword, confirmPassword } = req.body;

  if (!currentPassword || !newPassword || !confirmPassword) {
    return res
      .status(400)
      .json({ message: "All password fields are required" });
  }

  if (newPassword !== confirmPassword) {
    return res.status(400).json({ message: "New passwords do not match" });
  }

  if (newPassword.length < 6) {
    return res
      .status(400)
      .json({ message: "Password must be at least 6 characters" });
  }

  db.query(
    "SELECT id, password FROM users WHERE id = ?",
    [id],
    async (err, results) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }

      if (results.length === 0) {
        return res.status(404).json({ message: "User not found" });
      }

      const user = results[0];

      try {
        const match = await bcrypt.compare(currentPassword, user.password);

        if (!match) {
          return res
            .status(400)
            .json({ message: "Current password is incorrect" });
        }

        const hashedPassword = await bcrypt.hash(newPassword, 10);

        db.query(
          "UPDATE users SET password = ? WHERE id = ?",
          [hashedPassword, id],
          (updateErr) => {
            if (updateErr) {
              return res.status(500).json({ error: updateErr.message });
            }

            res.json({ message: "Password updated successfully" });
          },
        );
      } catch (error) {
        res.status(500).json({ error: error.message });
      }
    },
  );
  }
);

app.put("/api/profile/:id", requireAuth, requireSelf, upload.single("profile_image"), (req, res) => {
  const id = Number(req.authUser.id);
  const { full_name, email, phone, address, remove_profile_image } = req.body;

  if (!full_name || !email || !address) {
    return res
      .status(400)
      .json({ message: "Full name, email, and address are required" });
  }

  db.query(
    "SELECT id FROM users WHERE email = ? AND id <> ?",
    [email, id],
    (checkErr, checkResults) => {
      if (checkErr) {
        return res.status(500).json({ error: checkErr.message });
      }

      if (checkResults.length > 0) {
        return res
          .status(400)
          .json({ message: "Email is already used by another account" });
      }

      const nextProfileImage = req.file ? `/uploads/${req.file.filename}` : null;
      const wantsRemoveImage = String(remove_profile_image || "") === "1";
      const imageSql = req.file
        ? ", profile_image = ?"
        : wantsRemoveImage
          ? ", profile_image = NULL"
          : "";
      const values = [full_name, email, phone || null, address || null];
      if (req.file) values.push(nextProfileImage);
      values.push(id);

      db.query(
        `UPDATE users SET full_name = ?, email = ?, phone = ?, address = ?${imageSql} WHERE id = ?`,
        values,
        (updateErr) => {
          if (updateErr) {
            return res.status(500).json({ error: updateErr.message });
          }

          db.query(
            "SELECT id, full_name, email, phone, address, profile_image, role FROM users WHERE id = ?",
            [id],
            (fetchErr, results) => {
              if (fetchErr) {
                return res.status(500).json({ error: fetchErr.message });
              }

              if (results.length === 0) {
                return res.status(404).json({ message: "User not found" });
              }

              res.json({
                message: "Profile updated successfully",
                user: results[0],
              });
            },
          );
        },
      );
    },
  );
});

app.get("/api/shop-settings", (req, res) => {
  db.query(
    "SELECT * FROM shop_settings ORDER BY id ASC LIMIT 1",
    (err, results) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }

      if (results.length === 0) {
        return res.status(404).json({ message: "Shop settings not found" });
      }

      res.json(results[0]);
    },
  );
});

app.put("/api/shop-settings", requireBackOffice, (req, res) => {
  const { shop_name, contact_email, phone, address } = req.body;

  if (!shop_name || !contact_email) {
    return res
      .status(400)
      .json({ message: "Shop name and contact email are required" });
  }

  db.query(
    "SELECT id FROM shop_settings ORDER BY id ASC LIMIT 1",
    (findErr, rows) => {
      if (findErr) return res.status(500).json({ error: findErr.message });

      const values = [shop_name, contact_email, phone || null, address || null];
      const finish = () => {
        db.query(
          "SELECT * FROM shop_settings ORDER BY id ASC LIMIT 1",
          (fetchErr, results) => {
            if (fetchErr) return res.status(500).json({ error: fetchErr.message });

            res.json({
              message: "Shop settings saved successfully",
              settings: results[0],
            });
          },
        );
      };

      if (!rows.length) {
        db.query(
          "INSERT INTO shop_settings (shop_name, contact_email, phone, address) VALUES (?, ?, ?, ?)",
          values,
          (insertErr) => {
            if (insertErr) return res.status(500).json({ error: insertErr.message });
            finish();
          },
        );
        return;
      }

      db.query(
        "UPDATE shop_settings SET shop_name = ?, contact_email = ?, phone = ?, address = ? WHERE id = ?",
        [...values, rows[0].id],
        (updateErr) => {
          if (updateErr) return res.status(500).json({ error: updateErr.message });
          finish();
        },
      );
    },
  );
});

app.get("/api/admin-dashboard", requireBackOffice, async (req, res) => {
  try {
    const collectedStatuses = ["paid", "partial", "success", "completed"];
    const excludedStatuses = ["pending", "unpaid", "failed", "cancelled", "canceled", "awaiting_payment", "refunded"];
    const now = new Date();
    const year = now.getFullYear();
    const monthIndex = now.getMonth();
    const monthStart = `${year}-${String(monthIndex + 1).padStart(2, "0")}-01 00:00:00`;
    const monthEndDate = new Date(year, monthIndex + 1, 0).getDate();
    const monthEnd = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(monthEndDate).padStart(2, "0")} 23:59:59`;
    const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const [
      bookingSummaryRows,
      monthlyRevenueRows,
      dailySalesRows,
      pendingRequestRows,
      customerRows,
      inventoryRows,
      bookingDistributionRows,
      recentBookingRows,
      operationalRows
    ] = await Promise.all([
      dbQuery(`
        SELECT
          COUNT(*) AS total_bookings,
          SUM(CASE
            WHEN COALESCE(event_end_date, event_date) >= CURDATE()
              AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'canceled', 'awaiting_payment', 'completed')
            THEN 1 ELSE 0 END) AS upcoming_events
        FROM bookings
        WHERE LOWER(COALESCE(status, '')) <> 'awaiting_payment'
      `),
      dbQuery(`
        SELECT COALESCE(SUM(COALESCE(NULLIF(amount, 0), NULLIF(amount_paid, 0), 0)), 0) AS monthly_revenue
        FROM transactions t
        WHERE COALESCE(t.paid_at, t.transaction_date, t.created_at) BETWEEN ? AND ?
          AND (
            LOWER(COALESCE(t.status, '')) IN (?)
            OR LOWER(COALESCE(t.payment_status, '')) IN (?)
          )
          AND LOWER(COALESCE(t.status, '')) NOT IN (?)
          AND LOWER(COALESCE(t.payment_status, '')) NOT IN (?)
      `, [monthStart, monthEnd, collectedStatuses, collectedStatuses, excludedStatuses, excludedStatuses]),
      dbQuery(`
        SELECT
          DAY(COALESCE(t.paid_at, t.transaction_date, t.created_at)) AS day_num,
          COALESCE(SUM(CASE
            WHEN LOWER(COALESCE(t.payment_type, '')) = 'partial_payment'
              OR LOWER(COALESCE(t.status, '')) = 'partial'
              OR LOWER(COALESCE(t.payment_status, '')) = 'partial'
            THEN COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0)
            ELSE 0
          END), 0) AS partial_total,
          COALESCE(SUM(CASE
            WHEN LOWER(COALESCE(t.payment_type, '')) = 'partial_payment'
              OR LOWER(COALESCE(t.status, '')) = 'partial'
              OR LOWER(COALESCE(t.payment_status, '')) = 'partial'
            THEN 0
            ELSE COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0)
          END), 0) AS full_total,
          COALESCE(SUM(COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0)), 0) AS total
        FROM transactions t
        WHERE COALESCE(t.paid_at, t.transaction_date, t.created_at) BETWEEN ? AND ?
          AND (
            LOWER(COALESCE(t.status, '')) IN (?)
            OR LOWER(COALESCE(t.payment_status, '')) IN (?)
          )
          AND LOWER(COALESCE(t.status, '')) NOT IN (?)
          AND LOWER(COALESCE(t.payment_status, '')) NOT IN (?)
        GROUP BY DAY(COALESCE(t.paid_at, t.transaction_date, t.created_at))
        ORDER BY day_num ASC
      `, [monthStart, monthEnd, collectedStatuses, collectedStatuses, excludedStatuses, excludedStatuses]),
      dbQuery(`
        SELECT COUNT(*) AS total
        FROM custom_item_requests
        WHERE LOWER(COALESCE(status, 'pending')) IN ('pending', 'new', 'reviewed')
      `),
      dbQuery("SELECT COUNT(*) AS total FROM users WHERE role = 'customer'"),
      dbQuery("SELECT COUNT(*) AS total FROM inventory"),
      dbQuery(`
        SELECT COALESCE(NULLIF(TRIM(event_type), ''), 'Others') AS label, COUNT(*) AS count
        FROM bookings
        WHERE LOWER(COALESCE(status, '')) NOT IN ('awaiting_payment', 'cancelled', 'canceled')
        GROUP BY COALESCE(NULLIF(TRIM(event_type), ''), 'Others')
        ORDER BY count DESC, label ASC
      `),
      dbQuery(`
        SELECT
          id,
          booking_code,
          customer_name,
          event_type,
          package_name,
          payment_status,
          status,
          DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date
        FROM bookings
        WHERE LOWER(COALESCE(status, '')) <> 'awaiting_payment'
        ORDER BY event_date DESC, id DESC
        LIMIT 6
      `),
      dbQuery(`
        SELECT
          id,
          customer_name,
          item_name,
          message,
          status,
          DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
        FROM custom_item_requests
        ORDER BY created_at DESC, id DESC
        LIMIT 6
      `)
    ]);

    const dayTotals = new Map((dailySalesRows || []).map(row => [Number(row.day_num), Number(row.total || 0)]));
    const dailySales = Array.from({ length: monthEndDate }, (_, index) => {
      const day = index + 1;
      const row = (dailySalesRows || []).find(item => Number(item.day_num) === day) || {};
      return {
        day,
        label: `${monthLabels[monthIndex]} ${day}`,
        partial_total: Number(row.partial_total || 0),
        full_total: Number(row.full_total || 0),
        total: Number(dayTotals.get(day) || 0)
      };
    });

    const dashboard = {
      totalBookings: Number(bookingSummaryRows[0]?.total_bookings || 0),
      upcomingEvents: Number(bookingSummaryRows[0]?.upcoming_events || 0),
      monthlyRevenue: Number(monthlyRevenueRows[0]?.monthly_revenue || 0),
      pendingRequests: Number(pendingRequestRows[0]?.total || 0),
      totalCustomers: Number(customerRows[0]?.total || 0),
      totalInventory: Number(inventoryRows[0]?.total || 0),
      dailySales,
      salesRangeLabel: `${monthLabels[monthIndex]} ${year}`,
      bookingDistribution: (bookingDistributionRows || []).map(row => ({
        label: row.label || "Others",
        count: Number(row.count || 0)
      })),
      recentBookings: recentBookingRows || [],
      operationalTracking: operationalRows || []
    };

    res.json(dashboard);
  } catch (error) {
    console.error("admin-dashboard query error:", error);
    res.status(500).json({ error: error.message });
  }
});

async function runAutomaticBookingCompletion() {
  try {
    const result = await dbQuery(
      `
      UPDATE bookings
      SET status = 'completed'
      WHERE status = 'confirmed'
        AND LOWER(payment_status) = 'paid'
        AND DATE(COALESCE(event_end_date, event_date)) < CURDATE()
        AND (
          return_status = 'returned'
          OR rental_return_date IS NULL
          OR rental_return_date = ''
        )
      `
    );

    const affected = Number(result?.affectedRows || 0);
    if (affected > 0) {
      logAdminActivity({
        admin_name: "System",
        action_type: "edit",
        module: "bookings",
        details: `Automatic booking completion processed ${affected} booking(s).`
      });
    }
  } catch (error) {
    console.error("Automatic booking completion error:", error);
  }
}

app.get("/api/bookings", requireAuth, async (req, res) => {
  await runAutomaticBookingCompletion();

  const sessionRole = String(req.authUser?.role || "")
  .trim()
  .toLowerCase();

const isBackOffice = BACKOFFICE_ROLES.has(sessionRole);
const isCustomer = sessionRole === "customer";

if (!isBackOffice && !isCustomer) {
  return res.status(403).json({
    message: "Booking access denied."
  });
}

let customerId = null;

if (isCustomer) {
  // Customer can only load their own bookings.
  customerId = Number(req.authUser.id);
} else if (req.query.customer_id !== undefined) {
  // Back-office may optionally filter by a customer.
  const requestedCustomerId = Number(req.query.customer_id);

  if (!requestedCustomerId) {
    return res.status(400).json({
      message: "Invalid customer id."
    });
  }

  customerId = requestedCustomerId;
}

  let sql = `
    SELECT
      id,
      booking_code,
      customer_id,
      customer_name,
      event_type,
      DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
      TIME_FORMAT(event_start_time, '%H:%i') AS event_start_time,
      DATE_FORMAT(COALESCE(event_end_date, event_date), '%Y-%m-%d') AS event_end_date,
      DATE_FORMAT(rental_return_date, '%Y-%m-%d') AS rental_return_date,
      TIME_FORMAT(rental_return_time, '%H:%i') AS rental_return_time,
      release_status,
      DATE_FORMAT(released_at, '%Y-%m-%d %H:%i:%s') AS released_at,
      released_by,
      return_status,
      DATE_FORMAT(returned_at, '%Y-%m-%d %H:%i:%s') AS returned_at,
      returned_by,
      return_notes,
      booking_qr_token,
      package_id,
      package_name,
      subtotal,
      downpayment_required,
      amount_paid,
      paid_amount,
      required_payment,
      balance,
      payment_option,
      payment_status,
      stock_deducted,
      amount,
      status,
      COALESCE(cancellation_status, 'none') AS cancellation_status,
      cancellation_reason,
      DATE_FORMAT(cancellation_requested_at, '%Y-%m-%d %H:%i:%s') AS cancellation_requested_at,
      created_at,
      paid_at
    FROM bookings
    WHERE status <> 'awaiting_payment'
  `;

  const params = [];

  if (customerId) {
  sql += ` AND customer_id = ?`;
  params.push(customerId);
}

  sql += `
    ORDER BY
      CASE
        WHEN DATE(COALESCE(event_end_date, event_date)) >= CURDATE() THEN 0
        ELSE 1
      END ASC,

      CASE
        WHEN DATE(COALESCE(event_end_date, event_date)) >= CURDATE()
        THEN DATE(event_date)
      END ASC,

      CASE
        WHEN DATE(COALESCE(event_end_date, event_date)) < CURDATE()
        THEN DATE(event_date)
      END DESC,

      id DESC
  `;

  db.query(sql, params, (err, results) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(results || []);
  });
});

function createNotification({ user_role, user_id = null, title, message = null, type = "system", ref_id = null }, connection = null) {
  return new Promise((resolve, reject) => {
    (connection || db).query(
      `INSERT INTO notifications (user_role, user_id, title, message, type, ref_id, is_read)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
      [user_role, user_id, title, message, type, ref_id],
      (err, result) => {
        if (err) return reject(err);
        resolve(result);
      }
    );
  });
}

function normalizeDateOnly(value) {
  const s = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

function localDateString(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function eachDateInclusive(startDate, endDate) {
  const start = normalizeDateOnly(startDate);
  const end = normalizeDateOnly(endDate) || start;
  if (!start || !end) return [];

  const from = new Date(`${start}T00:00:00`);
  const to = new Date(`${end}T00:00:00`);

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    return [];
  }

  const dates = [];
  const cur = new Date(from);

  while (cur <= to) {
    dates.push(localDateString(cur));
    cur.setDate(cur.getDate() + 1);
  }

  return dates;
}

function normalizeTimeOnly(value) {
  const time = String(value || "").slice(0, 5);
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : "";
}

function validateEventStartDateTime(dateValue, timeValue) {
  const date = normalizeDateOnly(dateValue);
  const time = normalizeTimeOnly(timeValue);
  const today = localDateString(new Date());
  if (!date || !time) return "Event start time is required.";
  if (date < today) return "Past event dates are not allowed.";
  if (date === today && new Date(`${date}T${time}:00`) < new Date()) return "Event start time cannot be in the past.";
  return "";
}

function addDaysToDateOnly(dateValue, daysToAdd = 1) {
  const cleanDate = normalizeDateOnly(dateValue);
  if (!cleanDate) return "";

  const date = new Date(`${cleanDate}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";

  date.setDate(date.getDate() + Number(daysToAdd || 0));
  return localDateString(date);
}

function createBookingQrToken() {
  return crypto.randomBytes(32).toString("hex");
}

function normalizeCheckoutEventTypeKey(value = "") {
  return String(value || "").trim().toLowerCase().replace(/&/g, "and").replace(/\b(party|event)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

async function validateStructuredServiceSelections(selections, uploadedReferences = [], eventType = "", packageId = null, guestCount = null, packageComponents = null) {
  const services = Array.isArray(selections) ? selections : [];
  if (Number(packageId) > 0) {
    const packageRows = (packageComponents || await loadTrustedPackageComponents(packageId)).services;
    const requiredIds = packageRows
      .filter(row => isHostService(row) || isPhotographyService(row) || isKidsEntertainmentService(row) || isSoundOperatorService(row) || isLightOperatorService(row))
      .map(row => Number(row.service_id));
    const submittedIds = new Set(services.map(row => Number(row.service_id)).filter(Boolean));
    if (requiredIds.some(serviceId => !submittedIds.has(serviceId))) throw Object.assign(new Error("Complete the required package service configuration before continuing."), { statusCode: 400 });
  }
  if (!services.length) return { services: [], total: 0 };
  const trusted = [];
  let total = 0;
  for (const submitted of services) {
    const serviceRows = await dbQuery("SELECT * FROM services WHERE id = ? AND status = 'active' LIMIT 1", [Number(submitted.service_id)]);
    const service = serviceRows[0];
    const canonicalCategory = service ? normalizeServiceCategory(service.category) : "";
    const isHost = service && isHostService(service);
    const isPhotography = service && isPhotographyService(service);
    const isClown = service && isKidsEntertainmentService(service);
    const isSoundOperator = service && isSoundOperatorService(service);
    const isLightOperator = service && isLightOperatorService(service);
    const isOperator = isSoundOperator || isLightOperator;
    const isCatering = canonicalCategory === "Catering";
    if (!service || !["Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator", "Others"].includes(canonicalCategory)) throw Object.assign(new Error("The selected service is unavailable."), { statusCode: 400 });
    let packageService = null;
    if (Number(packageId) > 0) {
      const packageRows = await dbQuery("SELECT * FROM package_services WHERE package_id = ? AND service_id = ? LIMIT 1", [Number(packageId), service.id]);
      packageService = packageRows[0];
      if (!packageService) throw Object.assign(new Error("The selected service is not included in this package."), { statusCode: 400 });
    }
    const serviceLabel = canonicalCategory;
    const groupRows = !isHost ? [] : (await dbQuery("SELECT * FROM service_option_groups WHERE service_id = ? AND status = 'active' ORDER BY sort_order, id", [service.id]))
      .filter(group => String(group.group_name || "").trim().toLowerCase() !== "special program requests");
    const optionRows = !isHost ? [] : await dbQuery("SELECT * FROM service_options WHERE service_id = ? AND status = 'active' ORDER BY group_id, sort_order, id", [service.id]);
    const supportedGroup = groupRows.find(group => String(group.group_name || "").trim().toLowerCase() === "supported event types");
    const supportedEventTypes = supportedGroup ? optionRows.filter(option => Number(option.group_id) === Number(supportedGroup.id) && String(option.option_name || "").trim()).map(option => option.option_name) : [];
    if (isHost && (!supportedGroup || !supportedEventTypes.length)) throw Object.assign(new Error("This Host / Emcee service needs supported event types configured by staff."), { statusCode: 400 });
    if (isHost && !supportedEventTypes.some(value => normalizeCheckoutEventTypeKey(value) === normalizeCheckoutEventTypeKey(eventType))) throw Object.assign(new Error("This Host / Emcee service does not support the selected event type."), { statusCode: 400 });
    if (isClown && normalizeCheckoutEventTypeKey(eventType) !== "birthday") throw Object.assign(new Error("This Clown / Magician service is available only for children’s birthday events."), { statusCode: 400 });
    if (isCatering) {
      await resolveTrustedBookingGuestCount({
        submittedGuestCount: guestCount,
        structuredServices: [{
          category: canonicalCategory,
          min_pax: service.min_pax,
          max_pax: service.max_pax
        }]
      });
    }
    const hostingStylesGroup = groupRows.find(group => String(group.group_name || "").trim().toLowerCase() === "hosting styles");
    const languagesGroup = groupRows.find(group => String(group.group_name || "").trim().toLowerCase() === "languages");
    if (isHost && (!hostingStylesGroup || !optionRows.some(option => Number(option.group_id) === Number(hostingStylesGroup.id) && String(option.option_name || "").trim()))) throw Object.assign(new Error("This Host / Emcee service has no active hosting styles available."), { statusCode: 400 });
    if (isHost && (!languagesGroup || !optionRows.some(option => Number(option.group_id) === Number(languagesGroup.id) && String(option.option_name || "").trim()))) throw Object.assign(new Error("This Host / Emcee service has no active languages available."), { statusCode: 400 });
    const submittedGroups = new Map();
    const submittedOptionIds = new Set();
    for (const group of isHost ? (Array.isArray(submitted.groups) ? submitted.groups : []) : []) {
      const groupId = Number(group.group_id);
      if (!groupId || submittedGroups.has(groupId)) throw Object.assign(new Error("Duplicate or invalid service option group."), { statusCode: 400 });
      const rawOptionIds = (group.selected_options || []).map(option => Number(option.option_id)).filter(Boolean);
      if (new Set(rawOptionIds).size !== rawOptionIds.length || rawOptionIds.some(optionId => submittedOptionIds.has(optionId))) throw Object.assign(new Error("Duplicate service option selection."), { statusCode: 400 });
      rawOptionIds.forEach(optionId => submittedOptionIds.add(optionId));
      submittedGroups.set(groupId, rawOptionIds);
    }
    if ([...submittedGroups.keys()].some(groupId => !groupRows.some(group => Number(group.id) === groupId))) throw Object.assign(new Error("One or more service option groups are invalid."), { statusCode: 400 });
    const trustedGroups = [];
    let addons = 0;
    for (const group of groupRows) {
      const ids = submittedGroups.get(Number(group.id)) || [];
      const groupKey = String(group.group_name || "").trim().toLowerCase();
      if (groupKey === "supported event types") continue;
      if (groupKey === "hosting styles" && ids.length !== 1) throw Object.assign(new Error("Choose exactly one Hosting Style."), { statusCode: 400 });
      if (groupKey === "languages" && ids.length !== 1) throw Object.assign(new Error("Choose exactly one preferred language."), { statusCode: 400 });
      if (group.is_required && ids.length < Math.max(1, Number(group.min_selections || 1))) throw Object.assign(new Error(`Select the required ${group.group_name} option.`), { statusCode: 400 });
      if (group.max_selections != null && ids.length > Number(group.max_selections)) throw Object.assign(new Error(`${group.group_name} has too many selections.`), { statusCode: 400 });
      if (group.selection_mode === 'single' && ids.length > 1) throw Object.assign(new Error(`${group.group_name} allows one selection only.`), { statusCode: 400 });
      const selected = ids.map(id => optionRows.find(option => Number(option.id) === id && Number(option.group_id) === Number(group.id))).filter(Boolean);
      if (selected.length !== ids.length) throw Object.assign(new Error("One or more service options are invalid."), { statusCode: 400 });
      trustedGroups.push({ group_id: group.id, group_name: group.group_name, selection_mode: group.selection_mode, selected_options: selected.map(option => { const price = option.is_optional_addon && !option.is_included ? Number(option.addon_price || 0) : 0; addons += price; return { option_id: option.id, option_name: option.option_name, is_included: Boolean(option.is_included), is_optional_addon: Boolean(option.is_optional_addon), price }; }) });
    }
    let operatorDetails = {};
    if (isOperator) {
      try {
        const storedSchema = typeof service.customer_options_schema === "string" ? JSON.parse(service.customer_options_schema || "{}") : service.customer_options_schema || {};
        operatorDetails = storedSchema[isSoundOperator ? "sound_operator" : "light_operator"] || {};
      } catch { operatorDetails = {}; }
    }
    const configuredDuration = isOperator ? Number(operatorDetails.duration || service.min_coverage_hours || 1) : null;
    const duration = Number(submitted.duration_hours);
    const minDuration = packageService?.min_allowed_hours ?? service.min_coverage_hours;
    const maxDuration = packageService?.max_allowed_hours ?? service.max_coverage_hours;
    const hasConfiguredDuration = Number(service.min_coverage_hours || 0) > 0 || Number(service.max_coverage_hours || 0) > 0;
    const durationRequired = !isCatering && (packageService
      ? Boolean(packageService.requires_duration_selection) || isHost || isClown || isOperator
      : isHost || isPhotography || isClown || isOperator || hasConfiguredDuration);
    const invalidDuration = durationRequired && (!Number.isFinite(duration) || duration <= 0 || ((isHost || isPhotography) && !Number.isInteger(duration)) || (isOperator && duration !== configuredDuration) || (!isOperator && minDuration != null && duration < Number(minDuration)) || (!isOperator && maxDuration != null && duration > Number(maxDuration)));
    if (invalidDuration) throw Object.assign(new Error(isHost ? "Requested hosting duration is outside the service limits." : isPhotography ? "Requested coverage duration is outside the service limits." : isClown ? "Requested performance duration is invalid." : isOperator ? "The configured operator service duration is invalid." : "The selected service duration is invalid."), { statusCode: 400 });
    let photographySelection = null;
    if (isPhotography) {
      const selectedCoverageId = Number(submitted.coverage_type_id || 0);
      const selectedDeliverableIds = [...new Set((submitted.deliverable_ids || []).map(Number).filter(Boolean))];
      const allowedCoverage = await dbQuery("SELECT coverage_type_id FROM package_service_coverage_types WHERE package_id = ? AND service_id = ?", [Number(packageId || 0), service.id]);
      const allowedDeliverables = await dbQuery("SELECT deliverable_id, is_optional_addon, addon_price_override FROM package_service_deliverables WHERE package_id = ? AND service_id = ?", [Number(packageId || 0), service.id]);
      const coverageIds = allowedCoverage.map(row => Number(row.coverage_type_id));
      const deliverableById = new Map(allowedDeliverables.map(row => [Number(row.deliverable_id), row]));
      if (packageService?.requires_coverage_type_selection && (!selectedCoverageId || !coverageIds.includes(selectedCoverageId))) throw Object.assign(new Error("Choose an available Photography & Video coverage type."), { statusCode: 400 });
      if (selectedDeliverableIds.some(id => !deliverableById.has(id))) throw Object.assign(new Error("One or more Photography & Video deliverables are invalid."), { statusCode: 400 });
      if (packageService?.requires_deliverable_selection && selectedDeliverableIds.length !== Number(packageService.deliverables_required || 0)) throw Object.assign(new Error(`Choose exactly ${Number(packageService.deliverables_required || 0)} Photography & Video deliverable(s).`), { statusCode: 400 });
      selectedDeliverableIds.forEach(id => { const row = deliverableById.get(id); if (row?.is_optional_addon) addons += Number(row.addon_price_override || 0); });
      photographySelection = { coverage_type_id: selectedCoverageId || null, deliverable_ids: selectedDeliverableIds };
    }
    const serviceTotal = (packageService ? 0 : Number(service.price || 0)) + addons;
    total += serviceTotal;
    const referencePool = Number.isInteger(Number(submitted.reference_image_index)) && uploadedReferences[Number(submitted.reference_image_index)]
      ? [uploadedReferences[Number(submitted.reference_image_index)]]
      : (services.length === 1 ? uploadedReferences : []);
    const validatedReferences = (Array.isArray(referencePool) ? referencePool : [])
      .map(image => ({ path: String(image?.path || "").trim(), name: String(image?.name || "").trim().replace(/[^a-zA-Z0-9 ._-]/g, "_").slice(0, 255) }))
      .filter(image => image.path.startsWith("/uploads/") && image.name);
    const submittedRequest = isHost ? submitted.special_hosting_requests : isClown ? submitted.special_performance_requests || submitted.customer_notes : isSoundOperator ? submitted.special_sound_requests || submitted.customer_notes : submitted.special_lighting_requests || submitted.customer_notes;
    const specialRequest = String(submittedRequest || "").slice(0, 1000).trim();
    const customPreference = isHost ? String(submitted.custom_preference || "").slice(0, 500).trim() : "";
    let trustedServiceDetails = { personnel_count: service.personnel_count, max_audience: service.max_audience };
    if (isOperator) {
      const capabilities = operatorDetails.capabilities && typeof operatorDetails.capabilities === "object" ? operatorDetails.capabilities : {};
      const resolveChoice = (field, customField) => {
        const selected = String(operatorDetails[field] || "").trim();
        return ["custom", "Custom Scope"].includes(selected) ? String(operatorDetails[customField] || "").trim() : selected;
      };
      const resolveMulti = (field, customField) => {
        const values = Array.isArray(operatorDetails[field]) ? operatorDetails[field] : String(operatorDetails[field] || "").split(/\r?\n|,|;/);
        const customValue = String(operatorDetails[customField] || "").trim();
        return [...new Set(values.map(value => String(value || "").trim() === "custom" ? customValue : String(value || "").trim()).filter(Boolean))];
      };
      trustedServiceDetails = {
        operators_included: Number(operatorDetails.operators_included || service.personnel_count || 1),
        service_scope: resolveChoice("service_scope", "custom_scope"),
        setup_time: String(operatorDetails.setup_time || "").trim(),
        capabilities,
        equipment_details: (isSoundOperator ? capabilities.sound_system_included : capabilities.lighting_equipment_included) ? String(operatorDetails.equipment_details || "").trim() : "",
        wired_microphones: isSoundOperator && capabilities.microphones_included ? Number(operatorDetails.wired_microphones || 0) : 0,
        wireless_microphones: isSoundOperator && capabilities.microphones_included ? Number(operatorDetails.wireless_microphones || 0) : 0,
        speaker_setup: isSoundOperator && capabilities.speaker_setup_included ? resolveChoice("speaker_setup", "custom_speaker_setup") : "",
        console_details: isLightOperator && capabilities.lighting_console_included ? resolveChoice("console_details", "custom_console_details") : "",
        stage_lighting_setup: isLightOperator && capabilities.stage_lighting_included ? resolveChoice("stage_lighting_setup", "custom_stage_lighting_setup") : "",
        power_requirement: resolveChoice("power_requirement", "custom_power_requirement"),
        minimum_setup_space: resolveChoice("minimum_setup_space", "custom_minimum_setup_space"),
        rigging_requirement: resolveChoice("rigging_requirement", "custom_rigging_requirement"),
        venue_requirements: resolveMulti("venue_requirements", "custom_venue_requirement"),
        technical_limitations: resolveMulti("technical_limitations", "custom_technical_limitation"),
        transportation_policy: resolveChoice("transportation_policy", "custom_transportation_policy"),
        configured_out_of_area_charge: Number(operatorDetails.out_of_area_charge || 0),
        configured_overtime_rate: Number(operatorDetails.overtime_rate || 0)
      };
    }
    trusted.push({ package_id: packageService ? Number(packageId) : null, service_id: service.id, service_name: service.service_name, category: serviceLabel, price_unit: service.price_unit || "per service", min_pax: Number(service.min_pax || 0) || null, max_pax: Number(service.max_pax || 0) || null, supported_event_types: isClown ? ["Birthday"] : isHost ? supportedEventTypes : [], duration_hours: durationRequired ? duration : null, photography_selection: photographySelection, service_details: trustedServiceDetails, groups: trustedGroups, special_hosting_requests: isHost ? specialRequest : "", special_performance_requests: isClown ? specialRequest : "", special_sound_requests: isSoundOperator ? specialRequest : "", special_lighting_requests: isLightOperator ? specialRequest : "", custom_preference: customPreference, customer_notes: [specialRequest, customPreference ? `Custom preference: ${customPreference}` : ""].filter(Boolean).join("\n"), reference_images: validatedReferences, additional_charge: addons });
  }
  return { services: trusted, total };
}

async function validateBookingCateringSelections(packageId, selectedDishes, serviceOptions, guestCount) {
  const packageNumber = Number(packageId || 0);
  if (!packageNumber) return { selected_catering_dishes: [], service_options: {} };
  const packageServices = await dbQuery(
    `SELECT ps.id AS package_service_id, ps.package_id, ps.service_id, ps.dishes_required,
            ps.requires_catering_dish_selection, ps.requires_serving_style_selection,
            s.service_name, s.min_pax, s.max_pax
     FROM package_services ps
     INNER JOIN services s ON s.id = ps.service_id
     WHERE ps.package_id = ? AND LOWER(s.category) = 'catering'`,
    [packageNumber]
  );
  const submittedDishes = Array.isArray(selectedDishes) ? selectedDishes : [];
  const submittedOptions = serviceOptions && typeof serviceOptions === "object" && !Array.isArray(serviceOptions) ? serviceOptions : {};
  const trustedDishes = [];
  const trustedOptions = {};
  for (const packageService of packageServices) {
    const serviceId = Number(packageService.service_id);
    const key = `${packageNumber}:${serviceId}`;
    const selection = submittedDishes.find(row => Number(row.package_id) === packageNumber && Number(row.service_id) === serviceId) || {};
    const dishIds = [...new Set((selection.dishes || []).map(row => Number(row.dish_id)).filter(Boolean))];
    if (packageService.requires_catering_dish_selection) {
      const required = Number(packageService.dishes_required || 0);
      if (dishIds.length !== required) throw Object.assign(new Error(`${packageService.service_name} requires exactly ${required} dish${required === 1 ? "" : "es"}.`), { statusCode: 400 });
      const allowed = dishIds.length ? await dbQuery(
        `SELECT psd.dish_id
         FROM package_service_dishes psd
         INNER JOIN package_services ps ON ps.id = psd.package_service_id
         WHERE ps.package_id = ? AND ps.service_id = ? AND psd.is_available = 1 AND psd.dish_id IN (?)`,
        [packageNumber, serviceId, dishIds]
      ) : [];
      if (allowed.length !== dishIds.length) throw Object.assign(new Error("One or more selected Catering dishes are unavailable for this package."), { statusCode: 400 });
      trustedDishes.push({ package_id: packageNumber, service_id: serviceId, service_name: packageService.service_name, dishes_required: required, dishes: dishIds.map(dishId => ({ dish_id: dishId })) });
    }
    if (packageService.requires_serving_style_selection) {
      const styleId = Number(submittedOptions[key]?.serving_style_id || 0);
      if (!styleId) throw Object.assign(new Error(`Choose a serving style for ${packageService.service_name}.`), { statusCode: 400 });
      const allowed = await dbQuery("SELECT serving_style_id FROM package_service_serving_styles WHERE package_id = ? AND service_id = ? AND serving_style_id = ? LIMIT 1", [packageNumber, serviceId, styleId]);
      if (!allowed.length) throw Object.assign(new Error("The selected Catering serving style is unavailable for this package."), { statusCode: 400 });
      trustedOptions[key] = { package_id: packageNumber, service_id: serviceId, service_name: packageService.service_name, serving_style_id: styleId };
    }
    const guests = Number(guestCount || 0);
    if ((Number(packageService.min_pax || 0) || Number(packageService.max_pax || 0)) && (!Number.isInteger(guests) || guests <= 0)) throw Object.assign(new Error("Enter the guest count for the selected Catering service."), { statusCode: 400 });
    if (Number(packageService.min_pax || 0) && guests < Number(packageService.min_pax)) throw Object.assign(new Error(`${packageService.service_name} requires at least ${Number(packageService.min_pax)} guests.`), { statusCode: 400 });
    if (Number(packageService.max_pax || 0) && guests > Number(packageService.max_pax)) throw Object.assign(new Error(`${packageService.service_name} supports up to ${Number(packageService.max_pax)} guests.`), { statusCode: 400 });
  }
  return { selected_catering_dishes: trustedDishes, service_options: trustedOptions };
}

async function calculateTrustedNonHostBookingAmount({ packageId, bookingItems = [], eventAddons = [] } = {}) {
  let total = 0;
  if (Number(packageId) > 0) {
    const packageRows = await dbQuery("SELECT price FROM packages WHERE id = ? AND status = 'active' LIMIT 1", [Number(packageId)]);
    if (!packageRows.length) throw Object.assign(new Error("The selected package is unavailable."), { statusCode: 400 });
    total += Number(packageRows[0].price || 0);
  }
  const standaloneItems = (Array.isArray(bookingItems) ? bookingItems : []).filter(item => Number(item.inventory_id) > 0 && !Number(item.package_id || 0));
  const addonItems = Array.isArray(eventAddons) ? eventAddons : [];
  if ([...standaloneItems, ...addonItems].some(item => !["for_rent", "for_sale", "event_addon"].includes(String(item.item_type || "").toLowerCase()))) {
    throw Object.assign(new Error("One or more booking item types are unsupported."), { statusCode: 400 });
  }
  const inventoryIds = [...new Set([...standaloneItems, ...addonItems].map(item => Number(item.inventory_id)).filter(Boolean))];
  if (!inventoryIds.length) return total;
  const rows = await dbQuery("SELECT id, price FROM inventory WHERE id IN (?)", [inventoryIds]);
  const prices = new Map(rows.map(row => [Number(row.id), Number(row.price || 0)]));
  for (const item of [...standaloneItems, ...addonItems]) {
    const inventoryId = Number(item.inventory_id);
    if (!prices.has(inventoryId)) throw Object.assign(new Error("One or more selected items are unavailable."), { statusCode: 400 });
    total += prices.get(inventoryId) * Math.max(1, Number(item.qty || 1));
  }
  return total;
}

async function loadTrustedPackageComponents(packageId) {
  const normalizedPackageId = Number(packageId || 0);
  if (!Number.isInteger(normalizedPackageId) || normalizedPackageId <= 0) {
    throw Object.assign(new Error("The selected package is unavailable."), { statusCode: 400 });
  }

  const [packageRows, services, inventoryItems] = await Promise.all([
    dbQuery("SELECT id, name, price, status FROM packages WHERE id = ? LIMIT 1", [normalizedPackageId]),
    dbQuery(
      `SELECT ps.id AS package_service_id, ps.package_id, ps.service_id, ps.qty,
              ps.service_name AS configured_service_name,
              ps.requires_reference_image, ps.requires_catering_dish_selection,
              ps.requires_serving_style_selection, ps.requires_coverage_type_selection,
              ps.requires_duration_selection, ps.requires_deliverable_selection,
              s.service_name, s.category, s.status
       FROM package_services ps
       LEFT JOIN services s ON s.id = ps.service_id
       WHERE ps.package_id = ?
       ORDER BY ps.id`,
      [normalizedPackageId]
    ),
    dbQuery(
      `SELECT pi.id AS package_item_id, pi.package_id, pi.inventory_id, pi.qty_needed,
              pi.requires_variant_selection, pi.requires_reference_image,
              i.item_name, i.item_type, i.status, i.quantity AS available_quantity
       FROM package_items pi
       LEFT JOIN inventory i ON i.id = pi.inventory_id
       WHERE pi.package_id = ?
       ORDER BY pi.id`,
      [normalizedPackageId]
    )
  ]);

  const packageRow = packageRows[0];
  if (!packageRow) {
    throw Object.assign(new Error("The selected package is currently unavailable."), { statusCode: 400 });
  }

  if (PACKAGE_DIAGNOSTICS) {
    console.info("Package component diagnostic:", {
      packageId: normalizedPackageId,
      services: services.map(row => ({ id: Number(row.service_id || 0) || null, name: row.service_name || null })),
      inventoryItems: inventoryItems.map(row => ({ id: Number(row.inventory_id || 0) || null, name: row.item_name || null, type: row.item_type || null, status: row.status || null }))
    });
  }

  const availability = resolveTrustedPackageAvailability(packageRow, inventoryItems, services);
  if (!availability.is_bookable) {
    throw Object.assign(new Error(`${availability.availability_message}.`), { statusCode: 400 });
  }

  return { package: packageRow, services, inventoryItems, availability };
}

async function buildTrustedBookingInventoryItems({ packageId, bookingItems = [], eventAddons = [], packageComponents = null } = {}) {
  const trustedPackageItems = [];
  if (Number(packageId) > 0) {
    const rows = (packageComponents || await loadTrustedPackageComponents(packageId)).inventoryItems;
    for (const row of rows) {
      const itemType = String(row.item_type || "").toLowerCase();
      trustedPackageItems.push({ inventory_id: Number(row.inventory_id), qty: Math.max(1, Number(row.qty_needed || 1)), item_name: row.item_name || "Package item", item_type: itemType, package_id: Number(packageId), price: 0 });
    }
  }
  const submittedStandalone = (Array.isArray(bookingItems) ? bookingItems : []).filter(item => !Number(item.package_id || 0));
  const submittedAddons = Array.isArray(eventAddons) ? eventAddons : [];
  const supportedInventoryTypes = new Set(["for_rent", "for_sale", "event_addon"]);
  for (const item of submittedStandalone) {
    const submittedType = String(item?.item_type || "").toLowerCase();
    if (submittedType !== "for_rent" || !Number.isInteger(Number(item?.inventory_id || 0)) || Number(item.inventory_id) <= 0 || !Number.isInteger(Number(item?.qty || 0)) || Number(item.qty) <= 0) {
      throw Object.assign(new Error("One or more booking items have an unsupported type or invalid quantity."), { statusCode: 400 });
    }
  }
  for (const item of submittedAddons) {
    const submittedType = String(item?.item_type || "").toLowerCase();
    if (submittedType !== "event_addon" || !Number.isInteger(Number(item?.inventory_id || 0)) || Number(item.inventory_id) <= 0 || !Number.isInteger(Number(item?.qty || 0)) || Number(item.qty) <= 0) {
      throw Object.assign(new Error("One or more event add-ons have an unsupported type or invalid quantity."), { statusCode: 400 });
    }
  }
  const submitted = [...submittedStandalone, ...submittedAddons];
  const ids = [...new Set(submitted.map(item => Number(item.inventory_id)).filter(Boolean))];
  const rows = ids.length ? await dbQuery("SELECT id, item_name, item_type, status, price FROM inventory WHERE id IN (?)", [ids]) : [];
  const byId = new Map(rows.map(row => [Number(row.id), row]));
  const trustSubmitted = item => {
    const row = byId.get(Number(item.inventory_id));
    const itemType = String(row?.item_type || "").toLowerCase();
    const submittedType = String(item.item_type || "").toLowerCase();
    if (!row || !supportedInventoryTypes.has(itemType) || submittedType !== itemType || !isAvailableInventoryStatus(row.status)) throw Object.assign(new Error("One or more selected items are unavailable or use an unsupported item type."), { statusCode: 400 });
    return { inventory_id: Number(row.id), qty: Math.max(1, Number(item.qty || 1)), item_name: row.item_name || "Item", item_type: itemType, price: Number(row.price || 0) };
  };
  return {
    bookingItems: [...trustedPackageItems, ...submittedStandalone.map(trustSubmitted)],
    eventAddons: submittedAddons.map(trustSubmitted)
  };
}

async function deductBookingSaleProducts(bookingId, bookingCode = "") {
  const movements = await withDbTransaction(async connection => {
    const bookingRows = await transactionQuery(connection, "SELECT id, stock_deducted FROM bookings WHERE id = ? FOR UPDATE", [bookingId]);
    if (!bookingRows.length || Number(bookingRows[0].stock_deducted) === 1) return [];
    const items = await transactionQuery(
      connection,
      `SELECT bi.inventory_id, SUM(bi.qty) AS qty, i.item_name, i.quantity
       FROM booking_items bi
       INNER JOIN inventory i ON i.id = bi.inventory_id
       WHERE bi.booking_id = ? AND LOWER(i.item_type) = 'for_sale'
       GROUP BY bi.inventory_id, i.item_name, i.quantity
       FOR UPDATE`,
      [bookingId]
    );
    if (!items.length) return [];
    const results = [];
    for (const item of items) {
      const quantity = Number(item.qty || 0);
      const before = Number(item.quantity || 0);
      const update = await transactionQuery(
        connection,
        `UPDATE inventory
         SET quantity = quantity - ?,
             status = CASE WHEN quantity - ? <= 0 THEN 'out' WHEN quantity - ? < 10 THEN 'low' ELSE 'active' END
         WHERE id = ? AND quantity >= ?`,
        [quantity, quantity, quantity, item.inventory_id, quantity]
      );
      if (!update.affectedRows) throw Object.assign(new Error(`Insufficient stock for included product "${item.item_name}".`), { statusCode: 409 });
      results.push({ inventory_id: item.inventory_id, quantity, before, after: before - quantity });
    }
    await transactionQuery(connection, "UPDATE bookings SET stock_deducted = 1 WHERE id = ?", [bookingId]);
    return results;
  });
  for (const movement of movements) {
    await logInventoryMovement({ inventory_id: movement.inventory_id, movement_type: "sold", quantity: movement.quantity, stock_before: movement.before, stock_after: movement.after, reference_type: "booking", reference_id: bookingId, notes: `Included product consumed by booking ${bookingCode || bookingId}` });
  }
}

async function restoreBookingSaleProducts(bookingId, bookingCode = "") {
  const movements = await withDbTransaction(async connection => {
    const bookingRows = await transactionQuery(connection, "SELECT id, stock_deducted FROM bookings WHERE id = ? FOR UPDATE", [bookingId]);
    if (!bookingRows.length || Number(bookingRows[0].stock_deducted) !== 1) return [];
    const items = await transactionQuery(
      connection,
      `SELECT bi.inventory_id, SUM(bi.qty) AS qty, i.item_name, i.quantity
       FROM booking_items bi
       INNER JOIN inventory i ON i.id = bi.inventory_id
       WHERE bi.booking_id = ? AND LOWER(i.item_type) = 'for_sale'
       GROUP BY bi.inventory_id, i.item_name, i.quantity
       FOR UPDATE`,
      [bookingId]
    );
    const results = [];
    for (const item of items) {
      const quantity = Number(item.qty || 0);
      const before = Number(item.quantity || 0);
      await transactionQuery(connection, "UPDATE inventory SET quantity = quantity + ?, status = CASE WHEN quantity + ? < 10 THEN 'low' ELSE 'active' END WHERE id = ?", [quantity, quantity, item.inventory_id]);
      results.push({ inventory_id: item.inventory_id, quantity, before, after: before + quantity });
    }
    await transactionQuery(connection, "UPDATE bookings SET stock_deducted = 0 WHERE id = ?", [bookingId]);
    return results;
  });
  for (const movement of movements) {
    await logInventoryMovement({ inventory_id: movement.inventory_id, movement_type: "restock", quantity: movement.quantity, stock_before: movement.before, stock_after: movement.after, reference_type: "booking", reference_id: bookingId, notes: `Included product restored after booking cancellation ${bookingCode || bookingId}` });
  }
}

async function createStructuredServiceBookingRequests({ bookingId, customerId, customerName, eventDate, eventType, services = [] } = {}) {
  const messages = (Array.isArray(services) ? services : []).filter(service => {
    const message = String(service.special_hosting_requests || service.special_performance_requests || service.special_sound_requests || service.special_lighting_requests || "").trim();
    const reference = (Array.isArray(service.reference_images) ? service.reference_images : []).some(image => String(image?.path || "").startsWith("/uploads/"));
    return message || reference;
  });
  if (!messages.length) return;
  await hostRequestColumnsReady;
  for (const service of messages) {
    const isClown = normalizeServiceCategory(service.category) === "Clown / Magician";
    const isSoundOperator = normalizeServiceCategory(service.category) === "Sound Operator";
    const isLightOperator = normalizeServiceCategory(service.category) === "Light Operator";
    const requestType = isClown ? "Clown / Magician Request" : isSoundOperator ? "Sound Operator Request" : isLightOperator ? "Light Operator Request" : "Host / Emcee Request";
    const message = String(isClown ? service.special_performance_requests : isSoundOperator ? service.special_sound_requests : isLightOperator ? service.special_lighting_requests : service.special_hosting_requests).slice(0, 1000);
    const referenceImage = String((Array.isArray(service.reference_images) ? service.reference_images : []).find(image => image?.path)?.path || "");
    const existing = await dbQuery("SELECT id FROM custom_item_requests WHERE booking_id = ? AND service_id = ? AND request_type = ? LIMIT 1", [bookingId, Number(service.service_id), requestType]);
    if (existing.length) {
      await dbQuery("UPDATE custom_item_requests SET message = ?, reference_image = COALESCE(?, reference_image) WHERE id = ?", [message, referenceImage || null, existing[0].id]);
      continue;
    }
    const result = await dbQuery(
      `INSERT INTO custom_item_requests
       (customer_id, customer_name, inventory_id, item_name, message, reference_image, status, request_type, booking_id, service_id, event_date, event_type)
       VALUES (?, ?, NULL, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      [customerId, customerName, service.service_name || normalizeServiceCategory(service.category), message, referenceImage || null, requestType, bookingId, Number(service.service_id), eventDate, eventType]
    );
    await dbQuery(
      `INSERT INTO custom_request_messages
       (request_id, sender_role, sender_id, sender_name, message, image)
       VALUES (?, 'customer', ?, ?, ?, ?)`,
      [result.insertId, customerId, customerName, message, referenceImage || null]
    );
  }
}

function parseBookingJsonValue(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

function normalizeBookingPaymentPlan(value) {
  return value === "full" ? "full" : "50_percent";
}

function computeRequiredPayment(total, option) {
  const normalizedTotal = Number(total) || 0;
  const normalizedOption = normalizeBookingPaymentPlan(option);
  return normalizedOption === "full"
    ? Number(normalizedTotal.toFixed(2))
    : Number((normalizedTotal * 0.50).toFixed(2));
}

function normalizeCheckoutAttemptKey(value) {
  const key = String(value || "").trim();
  if (key.length < 20 || key.length > 100 || !/^[a-zA-Z0-9_-]+$/.test(key)) {
    throw Object.assign(new Error("A valid checkout attempt key is required."), { statusCode: 400 });
  }
  return key;
}

function normalizeCheckoutHashValue(value, key = "") {
  const ignored = new Set([
    "price", "unit_price", "subtotal", "amount", "total", "total_amount", "totals",
    "booking_required_now", "sales_required_now", "required_payment_now", "remaining_booking_balance",
    "customer_name", "item_name", "service_name", "category"
  ]);
  if (ignored.has(String(key).toLowerCase())) return undefined;
  if (Array.isArray(value)) {
    return value
      .map(item => normalizeCheckoutHashValue(item))
      .filter(item => item !== undefined)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((result, childKey) => {
      const normalized = normalizeCheckoutHashValue(value[childKey], childKey);
      if (normalized !== undefined) result[childKey] = normalized;
      return result;
    }, {});
  }
  if (typeof value === "string") return value.trim();
  return value == null ? null : value;
}

function buildCheckoutRequestHash({ customerId, checkoutMode, payload }) {
  const normalized = normalizeCheckoutHashValue({
    customer_id: Number(customerId),
    checkout_mode: String(checkoutMode || "").toLowerCase(),
    payload
  });
  return crypto.createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

function parseCheckoutAttemptJson(value, fallback = null) {
  if (!value) return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

function checkoutAttemptResponse(attempt) {
  const stored = parseCheckoutAttemptJson(attempt?.response_json, {}) || {};
  return {
    ...stored,
    booking_id: stored.booking_id || Number(attempt?.booking_id || 0) || null,
    sales_order_id: stored.sales_order_id || Number(attempt?.sales_order_id || 0) || null,
    checkout_group_id: stored.checkout_group_id || Number(attempt?.checkout_group_id || 0) || null,
    checkout_url: attempt?.checkout_url || stored.checkout_url || null,
    checkout_id: attempt?.paymongo_checkout_id || stored.checkout_id || null,
    trusted_totals: parseCheckoutAttemptJson(attempt?.trusted_totals_json, stored.trusted_totals || {}) || {}
  };
}

async function readCheckoutAttemptForUpdate(connection, customerId, attemptKey) {
  const rows = await transactionQuery(
    connection,
    "SELECT * FROM checkout_attempts WHERE customer_id = ? AND attempt_key = ? LIMIT 1 FOR UPDATE",
    [Number(customerId), attemptKey]
  );
  return rows[0] || null;
}

async function claimCheckoutAttempt({ customerId, attemptKey, checkoutMode, requestHash }) {
  await checkoutAttemptStorageReady;
  if (checkoutAttemptStorageError) throw checkoutAttemptStorageError;
  return withDbTransaction(async connection => {
    const insert = await transactionQuery(
      connection,
      `INSERT IGNORE INTO checkout_attempts
       (attempt_key, customer_id, checkout_mode, request_hash, status)
       VALUES (?, ?, ?, ?, 'processing')`,
      [attemptKey, Number(customerId), checkoutMode, requestHash]
    );
    let attempt = await readCheckoutAttemptForUpdate(connection, customerId, attemptKey);
    if (!attempt) throw new Error("Unable to claim checkout attempt.");
    if (String(attempt.request_hash) !== requestHash || String(attempt.checkout_mode) !== checkoutMode) {
      throw Object.assign(new Error("This checkout attempt key was already used for different checkout details."), { statusCode: 409, code: "CHECKOUT_ATTEMPT_MISMATCH" });
    }
    const isNew = Number(insert.affectedRows || 0) === 1;
    if (!isNew && String(attempt.status) === "processing") {
      throw Object.assign(new Error("This checkout is already being processed. Please wait a moment."), { statusCode: 409, code: "CHECKOUT_PROCESSING" });
    }
    if (!isNew && !["awaiting_payment", "paid", "cancelled"].includes(String(attempt.status))) {
      await transactionQuery(connection, "UPDATE checkout_attempts SET status = 'processing', last_error = NULL WHERE id = ?", [attempt.id]);
      attempt = { ...attempt, status: "processing" };
    }
    return { attempt, isNew };
  });
}

async function updateCheckoutAttempt(attemptId, fields = {}, connection = null) {
  const allowed = ["status", "booking_id", "sales_order_id", "checkout_group_id", "paymongo_checkout_id", "checkout_url", "trusted_totals_json", "response_json", "last_error"];
  const entries = Object.entries(fields).filter(([key]) => allowed.includes(key));
  if (!entries.length) return;
  const query = `UPDATE checkout_attempts SET ${entries.map(([key]) => `${key} = ?`).join(", ")} WHERE id = ?`;
  const values = entries.map(([, value]) => value).concat(Number(attemptId));
  if (connection) return transactionQuery(connection, query, values);
  return dbQuery(query, values);
}

async function markCheckoutAttemptFailed(attemptId, error) {
  if (!attemptId) return;
  await updateCheckoutAttempt(attemptId, {
    status: "failed",
    last_error: String(error?.message || error || "Checkout failed.").slice(0, 2000)
  }).catch(updateError => console.error("Checkout attempt failure update failed:", updateError.message));
}

function checkoutAttemptHttpError(res, error) {
  return res.status(error.statusCode || 500).json({
    code: error.code || undefined,
    message: error.statusCode ? error.message : "Checkout could not be prepared. Please try again."
  });
}

async function deriveTrustedPackageGuestCount(packageId) {
  const normalizedPackageId = Number(packageId || 0);
  if (!Number.isInteger(normalizedPackageId) || normalizedPackageId <= 0) return null;
  const packageRows = await dbQuery("SELECT min_pax, max_pax FROM packages WHERE id = ? LIMIT 1", [normalizedPackageId]);
  if (!packageRows.length) throw Object.assign(new Error("The selected package is unavailable."), { statusCode: 404 });
  const trustedMaximum = Number(packageRows[0].max_pax || 0);
  return Number.isInteger(trustedMaximum) && trustedMaximum > 0 ? trustedMaximum : null;
}

async function resolveTrustedBookingGuestCount({ packageId = null, submittedGuestCount = null, structuredServices = [], serviceAddons = [] } = {}) {
  if (Number(packageId) > 0) return deriveTrustedPackageGuestCount(packageId);
  const cateringServices = [...(structuredServices || []), ...(serviceAddons || [])]
    .filter(service => isCateringCategory(service.category)
      && (Number(service.min_pax || 0) > 0 || Number(service.max_pax || 0) > 0));
  if (!cateringServices.length) return null;

  const rawGuestCount = String(submittedGuestCount ?? "").trim();
  if (!rawGuestCount) {
    throw Object.assign(new Error("Enter the Catering guest count."), { statusCode: 400 });
  }
  const guests = Number(submittedGuestCount);
  if (!Number.isInteger(guests) || guests <= 0) {
    throw Object.assign(new Error("Catering guest count must be a positive whole number."), { statusCode: 400 });
  }
  for (const service of cateringServices) {
    const min = Number(service.min_pax || 0);
    const max = Number(service.max_pax || 0);
    if ((min && guests < min) || (max && guests > max)) {
      const range = min && max ? `${min}\u2013${max}` : min ? `at least ${min}` : `up to ${max}`;
      throw Object.assign(new Error(`This Catering service supports ${range} guests.`), { statusCode: 400 });
    }
  }
  return guests;
}

app.post("/api/bookings", requireCustomer, handleBookingUpload, async (req, res) => {
  const uploadedBookingPaths = bookingRequestUploadPaths(req);
  const cleanupFailedBookingUploads = () => uploadedBookingPaths.forEach(safeDeleteUploadFile);
  const customerId = Number(req.authUser.id);
  let checkoutAttempt = null;
  try {
    await bookingSelectionColumnsReady;
    if (bookingSelectionColumnsError) throw bookingSelectionColumnsError;
  } catch (setupErr) {
    cleanupFailedBookingUploads();
    console.error("Booking setup failed:", setupErr.message);
    return res.status(500).json({ message: "Unable to prepare the booking. Please try again." });
  }

 let {
  event_type,
  event_date,
  event_end_date,
  event_start_time,
  guest_count,
  package_id,
  package_name,
  agreed_partial_payment,
  agreed_terms,
  booking_items,
  event_addons,   // array of { inventory_id, qty, item_name, item_type } for event add-ons
  customer_selections,
  selected_variants,
  selected_catering_dishes,
  reference_images,
  service_options
 } = req.body;

  booking_items = parseBookingJsonValue(booking_items, []);
  event_addons = parseBookingJsonValue(event_addons, []);
  customer_selections = parseBookingJsonValue(customer_selections, {});
  selected_variants = parseBookingJsonValue(selected_variants, {});
  selected_catering_dishes = parseBookingJsonValue(selected_catering_dishes, []);
  reference_images = parseBookingJsonValue(reference_images, []);
  service_options = parseBookingJsonValue(service_options, {});

  try {
    const attemptKey = normalizeCheckoutAttemptKey(req.body?.checkout_attempt_key);
    const requestHash = buildCheckoutRequestHash({
      customerId,
      checkoutMode: "booking",
      payload: {
        event_type, event_date, event_end_date, event_start_time, guest_count, package_id,
        venue_address: req.body?.venue_address, notes: req.body?.notes,
        payment_option: req.body?.payment_option, booking_items, event_addons, customer_selections,
        selected_variants, selected_catering_dishes, reference_images, service_options
      }
    });
    const claim = await claimCheckoutAttempt({ customerId, attemptKey, checkoutMode: "booking", requestHash });
    checkoutAttempt = claim.attempt;
    if (!claim.isNew && checkoutAttempt.booking_id) {
      cleanupFailedBookingUploads();
      const response = checkoutAttemptResponse(checkoutAttempt);
      const reusedStatus = String(checkoutAttempt.status) === "paid"
        ? "paid"
        : checkoutAttempt.checkout_url ? "awaiting_payment" : "prepared";
      await updateCheckoutAttempt(checkoutAttempt.id, { status: reusedStatus });
      return res.json({ success: true, already_prepared: true, already_paid: reusedStatus === "paid", completed: reusedStatus === "paid", ...response });
    }
    if (!claim.isNew && ["awaiting_payment", "paid"].includes(String(checkoutAttempt.status))) {
      cleanupFailedBookingUploads();
      return res.json({ success: true, already_prepared: true, already_paid: String(checkoutAttempt.status) === "paid", ...checkoutAttemptResponse(checkoutAttempt) });
    }
  } catch (attemptError) {
    cleanupFailedBookingUploads();
    return checkoutAttemptHttpError(res, attemptError);
  }

  const startDate = normalizeDateOnly(event_date);
  const endDate = normalizeDateOnly(event_end_date) || startDate;

  const eventStartTime = normalizeTimeOnly(event_start_time);
  const submittedGuestCount = String(guest_count ?? "").trim();
  let guestCount = submittedGuestCount === "" ? null : Number(submittedGuestCount);
  const hasAgreed = value => value === true || value === 1 || value === "1" || value === "true";
  const agreedPartialPayment = hasAgreed(agreed_partial_payment);
  const agreedTerms = hasAgreed(agreed_terms);
  let rentalReturnDate = null;
  let rentalReturnTime = null;
  const bookingQrToken = createBookingQrToken();

  if (
    !event_type ||
    !startDate ||
    !package_name
  ) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, "All booking fields are required.");
    return res.status(400).json({ message: "All booking fields are required" });
  }

  if (!eventStartTime) {
  cleanupFailedBookingUploads();
  await markCheckoutAttemptFailed(checkoutAttempt?.id, "Event start time is required.");
  return res.status(400).json({
    message: "Event start time is required."
  });
}

  const eventStartError = validateEventStartDateTime(startDate, eventStartTime);
  if (eventStartError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, eventStartError);
    return res.status(400).json({ message: eventStartError });
  }

  if (endDate < startDate) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, "End date cannot be earlier than start date.");
    return res.status(400).json({
      message: "End date cannot be earlier than start date."
    });
  }

  try {
    guestCount = await resolveTrustedBookingGuestCount({
      packageId: package_id,
      submittedGuestCount
    });
  } catch (capacityError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, capacityError);
    return res.status(capacityError.statusCode || 500).json({
      message: capacityError.statusCode ? capacityError.message : "Unable to verify the booking capacity."
    });
  }

  if (!agreedPartialPayment || !agreedTerms) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, "Payment agreement and terms are required.");
    return res.status(400).json({
      message: "You must accept the payment agreement and terms."
    });
  }

  const normalizedPaymentOption = normalizeBookingPaymentPlan(req.body?.payment_option);
  let subtotal = 0;
  let downpayment_required = 0;
  const submittedEventAddons = Array.isArray(event_addons) ? event_addons : [];
  const unsupportedAddon = submittedEventAddons.find(item => !["for_rent", "for_sale", "event_addon", "event_service"].includes(String(item?.item_type || "").toLowerCase()));
  if (unsupportedAddon) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, "Unsupported booking add-on type.");
    return res.status(400).json({ message: "One or more booking add-ons use an unsupported item type." });
  }
  const submittedServiceAddons = submittedEventAddons.filter(item => String(item.item_type || "").toLowerCase() === "event_service");
  const submittedPhysicalAddons = submittedEventAddons.filter(item => String(item.item_type || "").toLowerCase() !== "event_service");
  const submittedStructuredServices = Array.isArray(customer_selections?.structured_services) ? customer_selections.structured_services : [];
  const serviceAddonIds = new Set(submittedServiceAddons.map(item => Number(item.service_id || item.inventory_id || 0)));
  const primaryStructuredServices = submittedStructuredServices.filter(item => !serviceAddonIds.has(Number(item.service_id || 0)));
  const serviceAddonConfigurations = submittedStructuredServices.filter(item => serviceAddonIds.has(Number(item.service_id || 0)));
  let trustedServiceAddons = { items: [], total: 0 };
  let trustedPackageComponents = null;

  try {
    if (Number(package_id) > 0) trustedPackageComponents = await loadTrustedPackageComponents(package_id);
    const trustedItems = await buildTrustedBookingInventoryItems({ packageId: package_id, bookingItems: booking_items, eventAddons: submittedPhysicalAddons, packageComponents: trustedPackageComponents });
    booking_items = trustedItems.bookingItems;
    event_addons = trustedItems.eventAddons;
    if ([...booking_items, ...event_addons].some(item => item.item_type === "for_rent" || item.item_type === "event_addon")) {
      rentalReturnDate = addDaysToDateOnly(endDate, 1);
      rentalReturnTime = "09:00:00";
    }
  } catch (itemValidationError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, itemValidationError);
    return res.status(itemValidationError.statusCode || 500).json({ message: itemValidationError.statusCode ? itemValidationError.message : "Item validation failed. Please try again." });
  }

  // --- Pre-flight availability check ---
  // Merge booking_items and event_addons into one list and check stock before inserting.
  const submittedItemsToCheck = [
    ...(Array.isArray(booking_items) ? booking_items : []),
    ...(Array.isArray(event_addons) ? event_addons : [])
  ].filter(it => Number(it.inventory_id) > 0);
  const allItemsToCheck = Array.from(submittedItemsToCheck.reduce((map, item) => {
    const id = Number(item.inventory_id);
    const current = map.get(id);
    if (current) current.qty += Math.max(1, Number(item.qty || 1));
    else map.set(id, { ...item, inventory_id: id, qty: Math.max(1, Number(item.qty || 1)) });
    return map;
  }, new Map()).values());

  if (allItemsToCheck.length) {
    try {
      const inventoryIds = allItemsToCheck.map(it => Number(it.inventory_id));

      const stockRows = await dbQuery(
        `SELECT id, item_name, quantity, item_type FROM inventory WHERE id IN (?)`,
        [inventoryIds]
      );
      const stockMap = {};
      for (const row of stockRows || []) {
        stockMap[Number(row.id)] = { item_name: row.item_name, quantity: Number(row.quantity || 0), item_type: String(row.item_type || "").toLowerCase() };
      }

      // Pending reservations overlapping this event date range (not yet deducted)
      const reservedRows = await dbQuery(
        `SELECT bi.inventory_id, SUM(bi.qty) AS reserved_qty
         FROM booking_items bi
         JOIN bookings b ON bi.booking_id = b.id
         WHERE b.status NOT IN ('awaiting_payment', 'cancelled')
           AND bi.inventory_id IN (?)
           AND (DATE(b.event_date) <= ? AND DATE(COALESCE(b.event_end_date, b.event_date)) >= ?)
         GROUP BY bi.inventory_id`,
        [inventoryIds, endDate, startDate]
      );
      const pendingMap = {};
      for (const row of reservedRows || []) {
        pendingMap[Number(row.inventory_id)] = Number(row.reserved_qty || 0);
      }

      const blockedItems = [];
      for (const it of allItemsToCheck) {
        const id = Number(it.inventory_id);
        const needed = Math.max(1, Number(it.qty || 1));
        const stock = stockMap[id];
        if (!stock) {
          blockedItems.push(`"${it.item_name || id}" is not in the catalog.`);
          continue;
        }
        const effective = stock.item_type === "for_sale" ? stock.quantity : stock.quantity - (pendingMap[id] || 0);
        if (effective < needed) {
          blockedItems.push(
            effective <= 0
              ? `"${stock.item_name}" is fully booked on the selected date(s).`
              : `Only ${effective} unit(s) of "${stock.item_name}" available; ${needed} requested.`
          );
        }
      }

      if (blockedItems.length) {
        cleanupFailedBookingUploads();
        await markCheckoutAttemptFailed(checkoutAttempt?.id, "Selected items are unavailable.");
        return res.status(409).json({
          message: "Some selected items are unavailable for the chosen date(s). " +
                   "Please review your selection before proceeding:\n• " + blockedItems.join("\n• ")
        });
      }
    } catch (availErr) {
      console.error("Booking availability pre-check error:", availErr);
      cleanupFailedBookingUploads();
      await markCheckoutAttemptFailed(checkoutAttempt?.id, availErr);
      return res.status(500).json({ message: "Availability check failed. Please try again." });
    }
  }
  // --- End pre-flight check ---

  let trustedStructuredSelections = { services: [], total: 0 };
  try {
    const uploadedReferences = (req.files?.host_reference_images || []).map(file => ({ path: `/uploads/${file.filename}`, name: file.originalname }));
    const serviceValidationGuestCount = Number(package_id) > 0 ? guestCount : submittedGuestCount;
    trustedStructuredSelections = await validateStructuredServiceSelections(primaryStructuredServices, uploadedReferences, event_type, package_id, serviceValidationGuestCount, trustedPackageComponents);
    trustedServiceAddons = await validateTrustedServiceAddons(submittedServiceAddons, {
      configurations: serviceAddonConfigurations,
      eventType: event_type,
      guestCount: serviceValidationGuestCount,
      uploadedReferences
    });
    guestCount = await resolveTrustedBookingGuestCount({
      packageId: package_id,
      submittedGuestCount,
      structuredServices: trustedStructuredSelections.services,
      serviceAddons: trustedServiceAddons.items
    });
    const trustedOtherAmount = await calculateTrustedNonHostBookingAmount({ packageId: package_id, bookingItems: booking_items, eventAddons: event_addons });
    subtotal = trustedOtherAmount + trustedStructuredSelections.total + trustedServiceAddons.total;
    if (!Number.isFinite(subtotal) || subtotal <= 0) {
      throw Object.assign(new Error("The booking total is invalid."), { statusCode: 400 });
    }
    downpayment_required = computeRequiredPayment(subtotal, normalizedPaymentOption);
  } catch (structuredServiceError) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, structuredServiceError);
    return res.status(structuredServiceError.statusCode || 500).json({ message: structuredServiceError.statusCode ? structuredServiceError.message : "Service option validation failed. Please try again." });
  }

  let trustedCateringSelections;
  try {
    await cateringEnhancementsReady;
    if (cateringEnhancementsError) throw cateringEnhancementsError;
    trustedCateringSelections = await validateBookingCateringSelections(
      package_id,
      selected_catering_dishes,
      service_options,
      guestCount
    );
  } catch (selectionErr) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, selectionErr);
    const schemaUnavailable = selectionErr.code === "SCHEMA_NOT_READY";
    return res.status(schemaUnavailable ? 503 : (selectionErr.statusCode || 500)).json({
      message: schemaUnavailable
        ? "Package configuration is temporarily unavailable."
        : (selectionErr.statusCode ? selectionErr.message : "Catering selection validation failed. Please try again.")
    });
  }

  try {
    const bookingResult = await withDbTransaction(async connection => {
      const lockedAttempt = await readCheckoutAttemptForUpdate(connection, customerId, checkoutAttempt.attempt_key);
      if (!lockedAttempt || Number(lockedAttempt.id) !== Number(checkoutAttempt.id)) throw new Error("Checkout attempt is unavailable.");
      if (lockedAttempt.booking_id) return { existing: true, bookingId: Number(lockedAttempt.booking_id), response: checkoutAttemptResponse(lockedAttempt) };
      const customerRows = await transactionQuery(
        connection,
        "SELECT id, full_name, role FROM users WHERE id = ? AND role = 'customer' LIMIT 1",
        [customerId]
      );
      if (!customerRows.length) {
        throw Object.assign(new Error("Invalid customer account"), { statusCode: 400 });
      }
      const customer = customerRows[0];

      const countRows = await transactionQuery(connection, "SELECT COUNT(*) AS total FROM bookings");
      const nextNumber = Number(countRows[0]?.total || 0) + 1;
      const bookingCode = `BK-${new Date().getFullYear()}-${String(nextNumber).padStart(3, "0")}`;

      const result = await transactionQuery(
        connection,
            `INSERT INTO bookings
            (
              booking_code,
              customer_id,
              customer_name,
              event_type,
              event_date,
              event_start_time,
              event_end_date,
              guest_count,
              rental_return_date,
              rental_return_time,
              booking_qr_token,
              package_id,
              package_name,
              subtotal,
              downpayment_required,
              amount_paid,
              payment_status,
              stock_deducted,
              amount,
              status,
              payment_option,
              required_payment,
              paid_amount,
              balance,
              agreed_partial_payment,
              agreed_terms,
              customer_selections,
              selected_addons,
              selected_variants,
              selected_catering_dishes,
              reference_images,
              service_options
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              bookingCode,
              customer.id,
              customer.full_name,
              event_type,
              startDate,
              `${eventStartTime}:00`,
              endDate,
              guestCount,
              rentalReturnDate,
              rentalReturnTime,
              bookingQrToken,
              package_id || null,
              package_name,
              subtotal,
              downpayment_required,
              0,
              "unpaid",
              0,
              subtotal,
              "awaiting_payment",
              normalizedPaymentOption,
              downpayment_required,
              0,
              subtotal,
              agreedPartialPayment ? 1 : 0,
              agreedTerms ? 1 : 0,
              JSON.stringify({ ...(customer_selections || {}), guest_count: guestCount, structured_services: [...trustedStructuredSelections.services, ...trustedServiceAddons.items] }),
              JSON.stringify([...(Array.isArray(event_addons) ? event_addons : []), ...trustedServiceAddons.items]),
              JSON.stringify(selected_variants || {}),
              JSON.stringify(trustedCateringSelections.selected_catering_dishes || []),
              JSON.stringify(reference_images || []),
              JSON.stringify(trustedCateringSelections.service_options || {})
            ]
      );

      const bookingId = result.insertId;
      const allItems = [
        ...(Array.isArray(booking_items) ? booking_items : []),
        ...(Array.isArray(event_addons) ? event_addons : [])
      ];
      const values = allItems
        .filter(item => Number(item.inventory_id) > 0 && Number(item.qty) > 0)
        .map(item => [bookingId, Number(item.inventory_id), Number(item.qty), String(item.item_name || "")]);

      if (values.length) {
        await transactionQuery(
          connection,
          `INSERT INTO booking_items
           (booking_id, inventory_id, qty, item_name, qty_released, qty_returned, qty_damaged, qty_lost, release_status, return_status)
           VALUES ?`,
          [values.map(row => [...row, 0, 0, 0, 0, "reserved", "pending_return"])]
        );
      }

      const trustedTotals = {
        booking_subtotal: subtotal,
        booking_payment_required: downpayment_required,
        sales_subtotal: 0,
        sales_payment_required: 0,
        payment_required_now: downpayment_required,
        remaining_booking_balance: Number((subtotal - downpayment_required).toFixed(2))
      };
      const response = { success: true, booking_id: bookingId, booking_code: bookingCode, required_payment: downpayment_required, trusted_totals: trustedTotals };
      await updateCheckoutAttempt(lockedAttempt.id, {
        status: "prepared",
        booking_id: bookingId,
        trusted_totals_json: JSON.stringify(trustedTotals),
        response_json: JSON.stringify(response)
      }, connection);
      return { bookingId, bookingCode, values, customerName: customer.full_name, trustedTotals };
    });

    if (bookingResult.existing) {
      cleanupFailedBookingUploads();
      return res.json({ success: true, already_prepared: true, ...bookingResult.response });
    }

    try {
      await createStructuredServiceBookingRequests({ bookingId: bookingResult.bookingId, customerId, customerName: bookingResult.customerName, eventDate: startDate, eventType: event_type, services: [...trustedStructuredSelections.services, ...trustedServiceAddons.items] });
    } catch (requestErr) {
      console.error("Structured service request creation failed:", requestErr.message);
    }

    bookingResult.values.forEach(row => {
      logInventoryMovement({
        inventory_id: row[1],
        movement_type: "reserved",
        quantity: row[2],
        reference_type: "booking",
        reference_id: bookingResult.bookingId,
        notes: `Reserved for booking ${bookingResult.bookingCode}`,
        created_by: bookingResult.customerName
      });
    });

    return res.json({
      success: true,
      booking_id: bookingResult.bookingId,
      booking_code: bookingResult.bookingCode,
      required_payment: downpayment_required,
      trusted_totals: bookingResult.trustedTotals
    });
  } catch (bookingErr) {
    cleanupFailedBookingUploads();
    await markCheckoutAttemptFailed(checkoutAttempt?.id, bookingErr);
    return res.status(bookingErr.statusCode || 500).json({
      message: bookingErr.statusCode ? bookingErr.message : "Unable to create booking. Please try again."
    });
  }
});

app.delete("/api/bookings/:id", requireCustomer, requireBookingAccess, (req, res) => {
  const id = Number(req.bookingAccess.id);
  const reason = String(req.body?.reason || "").trim();

  if (!reason) {
    return res.status(400).json({
      message: "Cancellation reason is required."
    });
  }

  db.query(
    `SELECT
      id,
      booking_code,
      customer_id,
      customer_name,
      status,
      cancellation_status
     FROM bookings
     WHERE id = ?`,
    [id],
    async (err, results) => {
      if (err) return res.status(500).json({ error: err.message });

      if (!results.length) {
        return res.status(404).json({ message: "Booking not found." });
      }

      const booking = results[0];
      const bookingStatus = String(booking.status || "").toLowerCase();
      const cancellationStatus = String(booking.cancellation_status || "none").toLowerCase();

      if (!["pending", "confirmed"].includes(bookingStatus)) {
        return res.status(400).json({
          message: "Only pending or confirmed bookings can request cancellation."
        });
      }

      if (cancellationStatus === "pending") {
        return res.status(400).json({
          message: "This booking already has a pending cancellation request."
        });
      }

      db.query(
        `UPDATE bookings
         SET
           cancellation_status = 'pending',
           cancellation_reason = ?,
           cancellation_requested_at = NOW(),
           cancellation_reviewed_at = NULL,
           cancellation_reviewed_by = NULL,
           cancellation_rejection_reason = NULL
         WHERE id = ?`,
        [reason, id],
        async (updateErr) => {
          if (updateErr) return res.status(500).json({ error: updateErr.message });

          try {
            await Promise.allSettled([
              createNotification({
                user_role: "admin",
                title: `Cancellation Request: ${booking.booking_code}`,
                message: `${booking.customer_name} requested to cancel booking ${booking.booking_code}. Reason: ${reason}`,
                type: "booking",
                ref_id: booking.id
              }),
              createNotification({
                user_role: "customer",
                user_id: booking.customer_id,
                title: "Cancellation Request Submitted",
                message: `Your cancellation request for booking ${booking.booking_code} has been submitted and is waiting for staff review.`,
                type: "booking",
                ref_id: booking.id
              })
            ]);
          } catch (notifyErr) {
            console.error("Cancellation request notification error:", notifyErr);
          }

          return res.json({
            success: true,
            message: "Cancellation request submitted. Waiting for staff review."
          });
        }
      );
    }
  );
});

app.post("/api/bookings/:id/cancellation/approve", requireBackOffice, async (req, res) => {

  const { id } = req.params;
  const actor = getBackOfficeActor(req);
  const adminName = actor.name;

  try {
    const rows = await dbQuery(
      `SELECT
        id,
        booking_code,
        customer_id,
        customer_name,
        status,
        stock_deducted,
        cancellation_status,
        cancellation_reason
       FROM bookings
       WHERE id = ?
       LIMIT 1`,
      [id]
    );

    if (!rows.length) {
      return res.status(404).json({ message: "Booking not found." });
    }

    const booking = rows[0];

    if (String(booking.cancellation_status || "").toLowerCase() !== "pending") {
      return res.status(400).json({
        message: "This booking has no pending cancellation request."
      });
    }

    const finishApprove = async () => {
      await restoreBookingSaleProducts(booking.id, booking.booking_code);
      await dbQuery(
        `UPDATE bookings
         SET
           status = 'cancelled',
           stock_deducted = CASE WHEN stock_deducted = 1 THEN 0 ELSE stock_deducted END,
           cancellation_status = 'approved',
           cancellation_reviewed_at = NOW(),
           cancellation_reviewed_by = ?
         WHERE id = ?`,
        [adminName, booking.id]
      );

      await Promise.allSettled([
        createNotification({
          user_role: "customer",
          user_id: booking.customer_id,
          title: "Cancellation Approved",
          message: `Your cancellation request for booking ${booking.booking_code} has been approved. Down payment is non-refundable.`,
          type: "booking",
          ref_id: booking.id
        }),
        createNotification({
          user_role: "admin",
          title: `Cancellation Approved: ${booking.booking_code}`,
          message: `${adminName} approved the cancellation request for ${booking.booking_code}.`,
          type: "booking",
          ref_id: booking.id
        })
      ]);

      return res.json({
        success: true,
        message: "Cancellation request approved."
      });
    };

    return await finishApprove();
  } catch (error) {
    console.error("Approve cancellation error:", error);
    return res.status(500).json({
      message: "Failed to approve cancellation request.",
      error: error.message
    });
  }
});

app.post("/api/bookings/:id/cancellation/reject", requireBackOffice, async (req, res) => {
  const { id } = req.params;
  const actor = getBackOfficeActor(req);
  const adminName = actor.name;
  const rejectionReason = String(req.body?.rejection_reason || "").trim();

  try {
    const rows = await dbQuery(
      `SELECT
        id,
        booking_code,
        customer_id,
        customer_name,
        cancellation_status
       FROM bookings
       WHERE id = ?
       LIMIT 1`,
      [id]
    );

    if (!rows.length) {
      return res.status(404).json({ message: "Booking not found." });
    }

    const booking = rows[0];

    if (String(booking.cancellation_status || "").toLowerCase() !== "pending") {
      return res.status(400).json({
        message: "This booking has no pending cancellation request."
      });
    }

    await dbQuery(
      `UPDATE bookings
       SET
         cancellation_status = 'rejected',
         cancellation_reviewed_at = NOW(),
         cancellation_reviewed_by = ?,
         cancellation_rejection_reason = ?
       WHERE id = ?`,
      [adminName, rejectionReason || null, booking.id]
    );

    await Promise.allSettled([
      createNotification({
        user_role: "customer",
        user_id: booking.customer_id,
        title: "Cancellation Request Rejected",
        message: rejectionReason
          ? `Your cancellation request for booking ${booking.booking_code} was rejected. Reason: ${rejectionReason}`
          : `Your cancellation request for booking ${booking.booking_code} was rejected.`,
        type: "booking",
        ref_id: booking.id
      }),
      createNotification({
        user_role: "admin",
        title: `Cancellation Rejected: ${booking.booking_code}`,
        message: `${adminName} rejected the cancellation request for ${booking.booking_code}.`,
        type: "booking",
        ref_id: booking.id
      })
    ]);

    return res.json({
      success: true,
      message: "Cancellation request rejected."
    });
  } catch (error) {
    console.error("Reject cancellation error:", error);
    return res.status(500).json({
      message: "Failed to reject cancellation request.",
      error: error.message
    });
  }
});

app.get(
  "/api/bookings/:id",
  requireAuth,
  requireBookingAccess,
  (req, res) => {
    const id = Number(req.bookingAccess.id);

  db.query(
    `SELECT
      b.id,
      b.booking_code,
      b.customer_id,
      b.customer_name,
      b.event_type,
      DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
      TIME_FORMAT(b.event_start_time, '%H:%i') AS event_start_time,
      DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
      DATE_FORMAT(b.rental_return_date, '%Y-%m-%d') AS rental_return_date,
      TIME_FORMAT(b.rental_return_time, '%H:%i') AS rental_return_time,
      b.release_status,
      DATE_FORMAT(b.released_at, '%Y-%m-%d %H:%i:%s') AS released_at,
      b.released_by,
      b.return_status,
      DATE_FORMAT(b.returned_at, '%Y-%m-%d %H:%i:%s') AS returned_at,
      b.returned_by,
      b.return_notes,
      b.booking_qr_token,
      b.package_id,
      b.package_name,
      b.subtotal,
      b.downpayment_required,
      b.amount_paid,
      b.paid_amount,
      b.required_payment,
      b.balance,
      b.payment_option,
      b.payment_status,
      b.stock_deducted,
      b.amount,
      b.status,
      b.customer_selections,
      b.selected_addons,
      b.selected_variants,
      b.selected_catering_dishes,
      b.reference_images,
      b.service_options,
      COALESCE(b.cancellation_status, 'none') AS cancellation_status,
      b.cancellation_reason,
      DATE_FORMAT(b.cancellation_requested_at, '%Y-%m-%d %H:%i:%s') AS cancellation_requested_at,
      u.email,
      u.phone,
      u.address
     FROM bookings b
     LEFT JOIN users u ON b.customer_id = u.id
     WHERE b.id = ?`,
    [id],
    (err, results) => {
      if (err) return res.status(500).json({ error: err.message });

      if (!results.length) {
        return res.status(404).json({ message: "Booking not found" });
      }

      res.json(results[0]);
    }
  );
  }
);

app.get("/api/customer-booking-receipt/:id", requireCustomer, async (req, res) => {
  const bookingId = Number(req.params.id || 0);
  const customerId = Number(req.authUser.id);

  if (!bookingId) {
    return res.status(400).json({
      message: "Booking ID is required."
    });
  }

  try {
    const bookings = await dbQuery(
      `
      SELECT
        b.id,
        b.booking_code,
        b.customer_id,
        b.customer_name,
        b.event_type,
        DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
        TIME_FORMAT(b.event_start_time, '%H:%i') AS event_start_time,
        DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
        DATE_FORMAT(b.rental_return_date, '%Y-%m-%d') AS rental_return_date,
        TIME_FORMAT(b.rental_return_time, '%H:%i') AS rental_return_time,
        b.release_status,
        DATE_FORMAT(b.released_at, '%Y-%m-%d %H:%i:%s') AS released_at,
        b.released_by,
        b.return_status,
        DATE_FORMAT(b.returned_at, '%Y-%m-%d %H:%i:%s') AS returned_at,
        b.returned_by,
        b.return_notes,
        b.booking_qr_token,
        b.package_name,
        b.subtotal,
        b.amount,
        b.downpayment_required,
        b.amount_paid,
        b.paid_amount,
        b.required_payment,
        b.balance,
        b.payment_option,
        b.payment_status,
        b.status,
        b.customer_selections,
        b.selected_addons,
        b.selected_variants,
        b.selected_catering_dishes,
        b.reference_images,
        b.service_options,
        DATE_FORMAT(b.created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(b.paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        u.email,
        u.phone,
        u.address
      FROM bookings b
      LEFT JOIN users u ON b.customer_id = u.id
      WHERE b.id = ?
        AND b.customer_id = ?
      LIMIT 1
      `,
      [bookingId, customerId]
    );

    if (!bookings.length) {
      return res.status(404).json({
        message: "Booking receipt not found."
      });
    }

    const booking = bookings[0];

    const items = await dbQuery(
      `
      SELECT
        bi.id,
        bi.inventory_id,
        bi.item_name,
        bi.qty,
        bi.qty_released,
        bi.qty_returned,
        bi.qty_damaged,
        bi.qty_lost,
        bi.release_status,
        bi.return_status,
        bi.release_notes,
        bi.return_notes,
        DATE_FORMAT(bi.released_at, '%Y-%m-%d %H:%i:%s') AS released_at,
        DATE_FORMAT(bi.returned_at, '%Y-%m-%d %H:%i:%s') AS returned_at,
        COALESCE(i.price, 0) AS unit_price,
        bi.qty * COALESCE(i.price, 0) AS subtotal,
        i.category,
        i.item_type,
        i.description
      FROM booking_items bi
      LEFT JOIN inventory i ON bi.inventory_id = i.id
      WHERE bi.booking_id = ?
      ORDER BY bi.id ASC
      `,
      [booking.id]
    );

    res.json({
      booking: {
        ...booking,
        subtotal: Number(booking.subtotal || booking.amount || 0),
        amount: Number(booking.amount || booking.subtotal || 0),
        amount_paid: Number(booking.amount_paid || booking.paid_amount || 0),
        paid_amount: Number(booking.paid_amount || booking.amount_paid || 0),
        balance: Number(booking.balance || 0)
      },
      items: (items || []).map(item => ({
        id: item.id,
        inventory_id: item.inventory_id,
        item_name: item.item_name || "",
        qty: Number(item.qty || 0),
        qty_released: Number(item.qty_released || 0),
        qty_returned: Number(item.qty_returned || 0),
        qty_damaged: Number(item.qty_damaged || 0),
        qty_lost: Number(item.qty_lost || 0),
        release_status: item.release_status || "",
        return_status: item.return_status || "",
        release_notes: item.release_notes || "",
        return_notes: item.return_notes || "",
        released_at: item.released_at || "",
        returned_at: item.returned_at || "",
        unit_price: Number(item.unit_price || 0),
        subtotal: Number(item.subtotal || 0),
        category: item.category || "",
        item_type: item.item_type || ""
      }))
    });
  } catch (error) {
    console.error("Customer booking receipt error:", error);
    res.status(500).json({
      message: "Failed to load booking receipt.",
      error: error.message
    });
  }
});

app.get("/api/customer/receipts/:bookingId", requireCustomer, async (req, res) => {
  const bookingId = Number(req.params.bookingId || 0);
  const customerId = Number(req.authUser.id);

  if (!bookingId) {
    return res.status(400).json({
      message: "Booking ID is required."
    });
  }

  try {
    const receipts = await dbQuery(
      `
      SELECT
        transaction_id,
        receipt_no,
        booking_id,
        booking_code,
        customer_id,
        customer_name,
        event_type,
        DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
        TIME_FORMAT(event_start_time, '%H:%i') AS event_start_time,
        DATE_FORMAT(event_end_date, '%Y-%m-%d') AS event_end_date,
        package_name,

        payment_type,
        CASE
          WHEN payment_type = 'partial_payment' THEN 'Partial Payment Receipt'
          WHEN payment_type = 'final_payment' THEN 'Final Payment Receipt'
          WHEN payment_type = 'full_payment' THEN 'Full Payment Receipt'
          ELSE 'Payment Receipt'
        END AS receipt_label,

        total_amount,
        amount_paid,
        balance_after,
        payment_method,
        payment_status,
        paymongo_checkout_id,
        paymongo_payment_id,
        DATE_FORMAT(paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at
      FROM v_customer_receipts
      WHERE booking_id = ?
        AND customer_id = ?
      ORDER BY transaction_id ASC
      `,
      [bookingId, customerId]
    );

    res.json((receipts || []).map(r => ({
      ...r,
      total_amount: Number(r.total_amount || 0),
      amount_paid: Number(r.amount_paid || 0),
      balance_after: Number(r.balance_after || 0)
    })));
  } catch (error) {
    console.error("Customer receipts error:", error);
    res.status(500).json({
      message: "Failed to load customer receipts.",
      error: error.message
    });
  }
});


app.get("/api/bookings-by-date/:date", (req, res) => {
  const pickedDate = normalizeDateOnly(req.params.date);

  if (!pickedDate) {
    return res.status(400).json({ message: "Invalid date." });
  }

  db.query(
    `SELECT
      b.id,
      b.booking_code,
      b.customer_id,
      b.customer_name,
      b.event_type,
      DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
      TIME_FORMAT(b.event_start_time, '%H:%i') AS event_start_time,
      DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
      DATE_FORMAT(b.rental_return_date, '%Y-%m-%d') AS rental_return_date,
      TIME_FORMAT(b.rental_return_time, '%H:%i') AS rental_return_time,
      b.release_status,
      b.return_status,
      b.booking_qr_token,
      b.package_id,
      b.package_name,
      b.subtotal,
      b.downpayment_required,
      b.amount_paid,
      b.payment_status,
      b.stock_deducted,
      b.amount,
      b.status,
      u.email,
      u.phone,
      u.address
     FROM bookings b
     LEFT JOIN users u ON b.customer_id = u.id
     WHERE ? BETWEEN DATE(b.event_date) AND DATE(COALESCE(b.event_end_date, b.event_date))
       AND b.status NOT IN ('awaiting_payment', 'cancelled')
     ORDER BY b.event_date DESC, b.id DESC`,
    [pickedDate],
    (err, results) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(results || []);
    }
  );
});

function computeBookingReturnStatusLabel(booking = {}) {
  const currentReturnStatus = String(booking.return_status || "").toLowerCase();

  if (currentReturnStatus === "returned") {
    return "returned";
  }

  const returnDate = normalizeDateOnly(booking.rental_return_date);
  const today = localDateString(new Date());

  if (!returnDate) {
    return "pending_return";
  }

  if (returnDate < today) {
    return "overdue";
  }

  if (returnDate === today) {
    return "due_today";
  }

  return "pending_return";
}

app.get("/api/booking-verification/:token", async (req, res) => {
  const token = String(req.params.token || "").trim();

  if (!token) {
    return res.status(400).json({
      message: "QR token is required."
    });
  }

  try {
    const bookings = await dbQuery(
      `
      SELECT
        b.id,
        b.booking_code,
        b.customer_id,
        b.customer_name,
        b.event_type,
        DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
        TIME_FORMAT(b.event_start_time, '%H:%i') AS event_start_time,
        DATE_FORMAT(COALESCE(b.event_end_date, b.event_date), '%Y-%m-%d') AS event_end_date,
        DATE_FORMAT(b.rental_return_date, '%Y-%m-%d') AS rental_return_date,
        TIME_FORMAT(b.rental_return_time, '%H:%i') AS rental_return_time,
        b.release_status,
        DATE_FORMAT(b.released_at, '%Y-%m-%d %H:%i:%s') AS released_at,
        b.released_by,
        b.return_status,
        DATE_FORMAT(b.returned_at, '%Y-%m-%d %H:%i:%s') AS returned_at,
        b.returned_by,
        b.return_notes,
        b.booking_qr_token,
        b.package_name,
        b.subtotal,
        b.amount,
        b.amount_paid,
        b.balance,
        b.payment_status,
        b.status,
        u.email,
        u.phone,
        u.address
      FROM bookings b
      LEFT JOIN users u ON b.customer_id = u.id
      WHERE b.booking_qr_token = ?
      LIMIT 1
      `,
      [token]
    );

    if (!bookings.length) {
      return res.status(404).json({
        message: "Booking not found or invalid QR code."
      });
    }

    const booking = bookings[0];

    const items = await dbQuery(
      `
      SELECT
        bi.id,
        bi.inventory_id,
        bi.item_name,
        bi.qty,
        bi.qty_released,
        bi.qty_returned,
        bi.qty_damaged,
        bi.qty_lost,
        bi.release_status,
        bi.return_status,
        bi.release_notes,
        bi.return_notes,
        DATE_FORMAT(bi.released_at, '%Y-%m-%d %H:%i:%s') AS released_at,
        DATE_FORMAT(bi.returned_at, '%Y-%m-%d %H:%i:%s') AS returned_at,
        i.category,
        i.item_type,
        i.description,
        i.image
      FROM booking_items bi
      LEFT JOIN inventory i ON bi.inventory_id = i.id
      WHERE bi.booking_id = ?
      ORDER BY bi.id ASC
      `,
      [booking.id]
    );

    res.json({
      booking: {
        ...booking,
        amount: Number(booking.amount || 0),
        subtotal: Number(booking.subtotal || 0),
        amount_paid: Number(booking.amount_paid || 0),
        balance: Number(booking.balance || Math.max(0, Number(booking.subtotal || booking.amount || 0) - Number(booking.amount_paid || 0))),
        computed_return_status: computeBookingReturnStatusLabel(booking)
      },
      items: (items || []).map(item => ({
        id: item.id,
        inventory_id: item.inventory_id,
        item_name: item.item_name || "",
        qty: Number(item.qty || 0),
        qty_released: Number(item.qty_released || 0),
        qty_returned: Number(item.qty_returned || 0),
        qty_damaged: Number(item.qty_damaged || 0),
        qty_lost: Number(item.qty_lost || 0),
        release_status: item.release_status || "",
        return_status: item.return_status || "",
        release_notes: item.release_notes || "",
        return_notes: item.return_notes || "",
        released_at: item.released_at || "",
        returned_at: item.returned_at || "",
        category: item.category || "",
        item_type: item.item_type || "",
        image: item.image || ""
      }))
    });
  } catch (error) {
    console.error("Booking QR verification lookup error:", error);
    res.status(500).json({
      message: "Failed to load booking verification details.",
      error: error.message
    });
  }
});

app.post("/api/booking-verification/:token/deliver", async (req, res) => {
  const token = String(req.params.token || "").trim();
  const deliveredBy = String(req.body?.delivered_by || req.body?.staff_name || "").trim();
  const submittedPin = String(req.body?.staff_pin || "").trim();
  const expectedPin = String(process.env.STAFF_SCAN_PIN || "").trim();

  if (!token) {
    return res.status(400).json({
      message: "QR token is required."
    });
  }

  if (!deliveredBy) {
    return res.status(400).json({
      message: "Staff name is required."
    });
  }

  if (!expectedPin) {
    return res.status(500).json({
      message: "Staff scan PIN is not configured on the server."
    });
  }

  if (!submittedPin || submittedPin !== expectedPin) {
    return res.status(403).json({
      message: "Invalid staff PIN."
    });
  }

  try {
    const bookings = await dbQuery(
      `
      SELECT
        id,
        booking_code,
        customer_name,
        payment_status,
        status,
        release_status
      FROM bookings
      WHERE booking_qr_token = ?
      LIMIT 1
      `,
      [token]
    );

    if (!bookings.length) {
      return res.status(404).json({
        message: "Booking not found or invalid QR code."
      });
    }

    const booking = bookings[0];

    if (!["confirmed", "completed"].includes(String(booking.status || "").toLowerCase())) {
      return res.status(400).json({
        message: "Only confirmed bookings can be marked as delivered."
      });
    }

    if (String(booking.release_status || "").toLowerCase() === "delivered") {
      return res.json({
        success: true,
        message: `Booking ${booking.booking_code} is already marked as delivered.`
      });
    }

    await dbQuery(
      `
      UPDATE bookings
      SET
        release_status = 'delivered',
        released_at = NOW(),
        released_by = ?
      WHERE id = ?
      `,
      [deliveredBy, booking.id]
    );

    const releaseItems = await dbQuery(
      `SELECT bi.id, bi.inventory_id, bi.qty, i.quantity
       FROM booking_items bi
       INNER JOIN inventory i ON bi.inventory_id = i.id
       WHERE bi.booking_id = ? AND LOWER(i.item_type) <> 'for_sale'`,
      [booking.id]
    );

    await dbQuery(
      `UPDATE booking_items bi
       INNER JOIN inventory i ON i.id = bi.inventory_id
       SET qty_released = qty,
           release_status = 'released',
           release_notes = ?,
           released_at = NOW()
       WHERE bi.booking_id = ? AND LOWER(i.item_type) <> 'for_sale'`,
      [`Released by ${deliveredBy}`, booking.id]
    );

    for (const item of releaseItems || []) {
      await logInventoryMovement({
        inventory_id: item.inventory_id,
        movement_type: "released",
        quantity: Number(item.qty || 0),
        stock_before: item.quantity,
        stock_after: item.quantity,
        reference_type: "booking",
        reference_id: booking.id,
        notes: `Released for booking ${booking.booking_code}`,
        created_by: deliveredBy
      });
    }

    logAdminActivity({
      admin_name: deliveredBy,
      action_type: "edit",
      module: "bookings",
      target_id: booking.id,
      target_name: booking.booking_code,
      details: "QR scan release confirmation completed."
    });

    res.json({
      success: true,
      message: `Booking ${booking.booking_code} marked as delivered.`
    });
  } catch (error) {
    console.error("Booking delivery verification error:", error);
    res.status(500).json({
      message: "Failed to mark booking as delivered.",
      error: error.message
    });
  }
});

app.post("/api/booking-verification/:token/manual-payment", async (req, res) => {
  const token = String(req.params.token || "").trim();
  const staffName = String(req.body?.staff_name || req.body?.recorded_by || "").trim();
  const submittedPin = String(req.body?.staff_pin || "").trim();
  const paymentMethod = String(req.body?.payment_method || "").trim().toLowerCase();
  const referenceNumber = String(req.body?.reference_number || "").trim();
  const paymentNotes = String(req.body?.payment_notes || "").trim();
  const amountReceived = Number(req.body?.amount_received || req.body?.amount_paid || 0);
  const expectedPin = String(process.env.STAFF_SCAN_PIN || "").trim();

  const allowedMethods = new Set(["cash", "manual_gcash", "bank_transfer", "other"]);

  if (!token) {
    return res.status(400).json({ message: "QR token is required." });
  }

  if (!staffName) {
    return res.status(400).json({ message: "Staff name is required." });
  }

  if (!expectedPin) {
    return res.status(500).json({ message: "Staff scan PIN is not configured on the server." });
  }

  if (!submittedPin || submittedPin !== expectedPin) {
    return res.status(403).json({ message: "Invalid staff PIN." });
  }

  if (!allowedMethods.has(paymentMethod)) {
    return res.status(400).json({
      message: "Payment method must be Cash, Manual GCash, Bank Transfer, or Other."
    });
  }

  if (!Number.isFinite(amountReceived) || amountReceived <= 0) {
    return res.status(400).json({ message: "Amount received must be greater than 0." });
  }

  try {
    const rows = await dbQuery(
      `
      SELECT
        id,
        booking_code,
        customer_id,
        customer_name,
        event_type,
        DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
        TIME_FORMAT(event_start_time, '%H:%i') AS event_start_time,
        package_name,
        subtotal,
        amount,
        amount_paid,
        downpayment_required,
        payment_status,
        status
      FROM bookings
      WHERE booking_qr_token = ?
      LIMIT 1
      `,
      [token]
    );

    if (!rows.length) {
      return res.status(404).json({ message: "Booking not found or invalid QR code." });
    }

    const booking = rows[0];
    const totalAmount = Number(booking.subtotal || booking.amount || 0);
    const currentPaid = Number(booking.amount_paid || 0);
    const newPaid = currentPaid + amountReceived;
    const newBalance = Math.max(0, totalAmount - newPaid);
    const newPaymentStatus = newPaid <= 0 ? "unpaid" : newPaid >= totalAmount ? "paid" : "partial";
    const downpaymentRequired = Number(booking.downpayment_required || 0);
    const currentStatus = String(booking.status || "").toLowerCase();
    const newBookingStatus =
      currentStatus === "completed" || currentStatus === "cancelled"
        ? currentStatus
        : newPaid >= downpaymentRequired
          ? "confirmed"
          : "pending";

    const txCountRows = await dbQuery(
      `SELECT COUNT(*) AS total FROM transactions WHERE booking_id = ?`,
      [booking.id]
    );

    const nextReceiptNo = Number(txCountRows[0]?.total || 0) + 1;
    const receiptNo = `RCPT-${booking.booking_code}-${String(nextReceiptNo).padStart(3, "0")}`;
    const paymentType =
      newPaid >= totalAmount && currentPaid <= 0
        ? "full_payment"
        : newPaid >= totalAmount
          ? "final_payment"
          : "partial_payment";

    await dbQuery(
      `
      UPDATE bookings
      SET
        amount_paid = ?,
        paid_amount = ?,
        balance = ?,
        payment_status = ?,
        status = ?,
        paid_at = NOW()
      WHERE id = ?
      `,
      [newPaid, newPaid, newBalance, newPaymentStatus, newBookingStatus, booking.id]
    );

    await dbQuery(
      `
      INSERT INTO transactions
      (
        booking_id,
        receipt_no,
        payment_type,
        total_amount,
        amount,
        balance_after,
        method,
        status,
        transaction_date
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
      `,
      [
        booking.id,
        receiptNo,
        paymentType,
        totalAmount,
        amountReceived,
        newBalance,
        paymentMethod,
        newPaymentStatus
      ]
    );

    logAdminActivity({
      admin_name: staffName,
      action_type: "add",
      module: "payments",
      target_id: booking.id,
      target_name: booking.booking_code,
      details: `Manual QR payment recorded: ${paymentMethod}, amount ${amountReceived}, reference ${referenceNumber || "none"}${paymentNotes ? `, notes: ${paymentNotes}` : ""}`
    });

    return res.json({
      success: true,
      message: `Payment recorded for booking ${booking.booking_code}.`,
      receipt_no: receiptNo,
      amount_paid: newPaid,
      balance: newBalance,
      payment_status: newPaymentStatus,
      status: newBookingStatus
    });
  } catch (error) {
    console.error("Manual QR payment error:", error);
    return res.status(500).json({
      message: "Failed to record manual payment.",
      error: error.message
    });
  }
});

app.post("/api/booking-verification/:token/return", async (req, res) => {
  const token = String(req.params.token || "").trim();
  const returnedBy = String(req.body?.returned_by || req.body?.staff_name || "").trim();
  const returnNotes = String(req.body?.return_notes || "").trim();
  const submittedItems = Array.isArray(req.body?.items) ? req.body.items : Array.isArray(req.body?.return_items) ? req.body.return_items : [];
  const submittedPin = String(req.body?.staff_pin || "").trim();
  const expectedPin = String(process.env.STAFF_SCAN_PIN || "").trim();

  if (!token) {
    return res.status(400).json({
      message: "QR token is required."
    });
  }

  if (!returnedBy) {
    return res.status(400).json({
      message: "Staff name is required."
    });
  }

  if (!expectedPin) {
    return res.status(500).json({
      message: "Staff scan PIN is not configured on the server."
    });
  }

  if (!submittedPin || submittedPin !== expectedPin) {
    return res.status(403).json({
      message: "Invalid staff PIN."
    });
  }

  try {
    const bookings = await dbQuery(
      `
      SELECT
        id,
        booking_code,
        customer_name,
        release_status,
        return_status,
        status
      FROM bookings
      WHERE booking_qr_token = ?
      LIMIT 1
      `,
      [token]
    );

    if (!bookings.length) {
      return res.status(404).json({
        message: "Booking not found or invalid QR code."
      });
    }

    const booking = bookings[0];

    if (String(booking.release_status || "").toLowerCase() !== "delivered") {
      return res.status(400).json({
        message: "This booking must be marked as delivered before it can be marked as returned."
      });
    }

    if (String(booking.return_status || "").toLowerCase() === "returned") {
      await dbQuery(
        `
        UPDATE bookings
        SET status = 'completed'
        WHERE id = ?
          AND status <> 'completed'
        `,
        [booking.id]
      );

      return res.json({
        success: true,
        message: `Booking ${booking.booking_code} is already marked as returned and completed.`
      });
    }

    const returnItems = await dbQuery(
      `SELECT bi.id, bi.inventory_id, bi.qty, bi.qty_released, i.quantity
       FROM booking_items bi
       INNER JOIN inventory i ON bi.inventory_id = i.id
       WHERE bi.booking_id = ? AND LOWER(i.item_type) <> 'for_sale'`,
      [booking.id]
    );

    const submittedById = new Map(submittedItems.map(item => [Number(item.booking_item_id || item.id || 0), item]));
    const inventoryColumnRows = await dbQuery("SHOW COLUMNS FROM inventory");
    const inventoryColumns = new Set((inventoryColumnRows || []).map(row => row.Field));
    let allAccounted = true;

    for (const item of returnItems || []) {
      const submitted = submittedById.get(Number(item.id)) || {};
      const releasedQty = Number(item.qty_released || item.qty || 0);
      const qtyReturned = Math.max(0, Number(submitted.qty_returned ?? submitted.returned_qty ?? releasedQty));
      const qtyDamaged = Math.max(0, Number(submitted.qty_damaged ?? submitted.damaged_qty ?? 0));
      const qtyLost = Math.max(0, Number(submitted.qty_lost ?? submitted.lost_qty ?? 0));
      const accountedQty = qtyReturned + qtyDamaged + qtyLost;

      if (accountedQty > releasedQty) {
        return res.status(400).json({
          message: `Return quantities for ${item.id} exceed released/reserved quantity.`
        });
      }

      if (accountedQty < releasedQty || qtyDamaged > 0 || qtyLost > 0) allAccounted = false;

      await dbQuery(
        `UPDATE booking_items
         SET qty_returned = ?,
             qty_damaged = ?,
             qty_lost = ?,
             return_status = ?,
             return_notes = ?,
             returned_at = NOW()
         WHERE id = ?`,
        [
          qtyReturned,
          qtyDamaged,
          qtyLost,
          accountedQty >= releasedQty && qtyDamaged === 0 && qtyLost === 0 ? "returned" : "partial_return",
          submitted.return_notes || returnNotes || null,
          item.id
        ]
      );

      if (qtyDamaged > 0 && inventoryColumns.has("damaged_quantity")) {
        await dbQuery("UPDATE inventory SET damaged_quantity = COALESCE(damaged_quantity, 0) + ? WHERE id = ?", [qtyDamaged, item.inventory_id]);
      }

      if (qtyLost > 0 && inventoryColumns.has("lost_quantity")) {
        await dbQuery("UPDATE inventory SET lost_quantity = COALESCE(lost_quantity, 0) + ? WHERE id = ?", [qtyLost, item.inventory_id]);
      }

      const before = Number(item.quantity || 0);
      if (qtyReturned > 0) {
        await logInventoryMovement({
          inventory_id: item.inventory_id,
          movement_type: "returned",
          quantity: qtyReturned,
          stock_before: before,
          stock_after: before,
          reference_type: "booking",
          reference_id: booking.id,
          notes: submitted.return_notes || returnNotes || `Returned for booking ${booking.booking_code}`,
          created_by: returnedBy
        });
      }

      if (qtyDamaged > 0) {
        await logInventoryMovement({
          inventory_id: item.inventory_id,
          movement_type: "damaged",
          quantity: qtyDamaged,
          stock_before: before,
          stock_after: before,
          reference_type: "booking",
          reference_id: booking.id,
          notes: submitted.return_notes || returnNotes || `Damaged return for booking ${booking.booking_code}`,
          created_by: returnedBy
        });
      }

      if (qtyLost > 0) {
        await logInventoryMovement({
          inventory_id: item.inventory_id,
          movement_type: "lost",
          quantity: qtyLost,
          stock_before: before,
          stock_after: before,
          reference_type: "booking",
          reference_id: booking.id,
          notes: submitted.return_notes || returnNotes || `Lost return for booking ${booking.booking_code}`,
          created_by: returnedBy
        });
      }
    }

    await dbQuery(
      `
      UPDATE bookings
      SET
        return_status = ?,
        returned_at = NOW(),
        returned_by = ?,
        return_notes = ?,
        status = ?
      WHERE id = ?
      `,
      [
        allAccounted ? "returned" : "partial_return",
        returnedBy,
        returnNotes || null,
        allAccounted ? "completed" : booking.status,
        booking.id
      ]
    );

    logAdminActivity({
      admin_name: returnedBy,
      action_type: "edit",
      module: "bookings",
      target_id: booking.id,
      target_name: booking.booking_code,
      details: `QR scan return confirmation completed${returnNotes ? ` with notes: ${returnNotes}` : ""}. Rental stock remains computed from returned, damaged, and lost quantities.`
    });

    return res.json({
      success: true,
      message: allAccounted
        ? `Booking ${booking.booking_code} marked as returned and completed.`
        : `Booking ${booking.booking_code} marked as partially returned.`
    });
  } catch (error) {
    console.error("Booking return verification error:", error);

    return res.status(500).json({
      message: "Failed to mark booking as returned.",
      error: error.message
    });
  }
});

function getNotificationScope(req) {
  const user = req.authUser;
  const role = String(user?.role || "")
    .trim()
    .toLowerCase();

  if (BACKOFFICE_ROLES.has(role)) {
    return {
      userRole: "admin",
      userId: null
    };
  }

  if (role === "customer") {
    return {
      userRole: "customer",
      userId: Number(user.id)
    };
  }

  return null;
}

app.get("/api/notifications", requireAuth, (req, res) => {
  const scope = getNotificationScope(req);

  if (!scope) {
    return res.status(403).json({
      message: "Notification access denied."
    });
  }

  let sql = `
    SELECT
      id,
      user_role,
      user_id,
      title,
      message,
      type,
      ref_id,
      is_read,
      DATE_FORMAT(
        created_at,
        '%Y-%m-%d %H:%i:%s'
      ) AS created_at
    FROM notifications
    WHERE user_role = ?
  `;

  const params = [scope.userRole];

  if (scope.userRole === "customer") {
    sql += " AND user_id = ?";
    params.push(scope.userId);
  }

  sql += " ORDER BY id DESC LIMIT 20";

  db.query(sql, params, (err, results) => {
    if (err) {
      return res.status(500).json({
        error: err.message
      });
    }

    return res.json(results);
  });
});

app.post("/api/notifications/:id/read", requireAuth, (req, res) => {
  const notificationId = Number(req.params.id || 0);
  const scope = getNotificationScope(req);

  if (!notificationId) {
    return res.status(400).json({
      message: "Invalid notification id."
    });
  }

  if (!scope) {
    return res.status(403).json({
      message: "Notification access denied."
    });
  }

  let sql = `
    UPDATE notifications
    SET is_read = 1
    WHERE id = ?
      AND user_role = ?
  `;

  const params = [
    notificationId,
    scope.userRole
  ];

  if (scope.userRole === "customer") {
    sql += " AND user_id = ?";
    params.push(scope.userId);
  }

  db.query(sql, params, (err, result) => {
    if (err) {
      return res.status(500).json({
        message: "Unable to update notification."
      });
    }

    if (!result.affectedRows) {
      return res.status(404).json({
        message: "Notification not found."
      });
    }

    return res.json({
      success: true
    });
  });
});

app.post("/api/notifications/read-all", requireAuth, (req, res) => {
  const scope = getNotificationScope(req);

  if (!scope) {
    return res.status(403).json({
      message: "Notification access denied."
    });
  }

  let sql = `
    UPDATE notifications
    SET is_read = 1
    WHERE user_role = ?
  `;

  const params = [scope.userRole];

  if (scope.userRole === "customer") {
    sql += " AND user_id = ?";
    params.push(scope.userId);
  }

  db.query(sql, params, (err, result) => {
    if (err) {
      return res.status(500).json({
        message: "Unable to update notifications."
      });
    }

    return res.json({
      success: true,
      updated: Number(result.affectedRows || 0)
    });
  });
});

function cleanInventoryText(value, maxLength = 1000) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeOptionText(value) {
  return String(value || "")
    .split(",")
    .map(v => v.trim())
    .filter(Boolean)
    .join(", ");
}

function normalizeInventoryItemType(value) {
  const type = String(value || "").trim();

  if (["for_sale", "for_rent", "event_addon", "service", "event_service"].includes(type)) {
    return type;
  }

  return "for_sale";
}

function normalizeVariantText(value, maxLength = 100) {
  return String(value || "").trim().slice(0, maxLength);
}

function getInventoryStatus(qty) {
  const n = Number(qty || 0);
  if (n <= 0) return "out";
  if (n < 10) return "low";
  return "available";
}

let inventoryMovementColumnsCache = null;

async function getInventoryMovementColumns(connection = null) {
  if (inventoryMovementColumnsCache) return inventoryMovementColumnsCache;
  try {
    const rows = connection
      ? await transactionQuery(connection, "SHOW COLUMNS FROM inventory_movements")
      : await dbQuery("SHOW COLUMNS FROM inventory_movements");
    inventoryMovementColumnsCache = new Set((rows || []).map(row => row.Field));
  } catch (error) {
    inventoryMovementColumnsCache = new Set();
    console.error("Inventory movement column lookup failed:", error.message);
  }
  return inventoryMovementColumnsCache;
}

async function logInventoryMovement({
  inventory_id,
  movement_type,
  quantity = 0,
  stock_before = null,
  stock_after = null,
  reference_type = null,
  reference_id = null,
  notes = null,
  created_by = null,
  connection = null
} = {}) {
  const inventoryId = Number(inventory_id || 0);
  if (!inventoryId || !movement_type) return;

  try {
    const columns = await getInventoryMovementColumns(connection);
    if (!columns.size) {
      console.error("Inventory movement log failed: inventory_movements table is unavailable or has no readable columns.");
      return;
    }

    const fieldValues = {
      inventory_id: inventoryId,
      movement_type: String(movement_type),
      quantity: Number(quantity || 0),
      qty: Number(quantity || 0),
      stock_before: stock_before === null || stock_before === undefined ? null : Number(stock_before),
      stock_after: stock_after === null || stock_after === undefined ? null : Number(stock_after),
      reference_type: reference_type || null,
      source_type: reference_type || null,
      reference_id: reference_id || null,
      source_id: reference_id || null,
      notes: notes || null,
      created_by: created_by || null,
      staff_name: created_by || null
    };

    const insertColumns = [
      "inventory_id",
      "movement_type",
      columns.has("quantity") ? "quantity" : "qty",
      "stock_before",
      "stock_after",
      columns.has("reference_type") ? "reference_type" : "source_type",
      columns.has("reference_id") ? "reference_id" : "source_id",
      "notes",
      columns.has("created_by") ? "created_by" : "staff_name"
    ].filter(column => columns.has(column));

    if (!insertColumns.includes("inventory_id") || !insertColumns.includes("movement_type")) {
      console.error("Inventory movement log failed: inventory_movements is missing inventory_id or movement_type.");
      return;
    }

    const query = connection ? transactionQuery : dbQuery;
    await query(
      ...(connection ? [connection] : []),
      `INSERT INTO inventory_movements (${insertColumns.join(", ")})
       VALUES (${insertColumns.map(() => "?").join(", ")})`,
      insertColumns.map(column => fieldValues[column])
    );
  } catch (error) {
    console.error("Inventory movement log failed:", error.message);
  }
}

app.post("/api/bookings/:id/pay", requireBackOffice, async (req, res) => {
  const id = Number(req.params.id || 0);

  if (!id) {
    return res.status(400).json({
      message: "Invalid booking id."
    });
  }
 const paymentAmount = Number(req.body.amount_paid);

if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
  return res.status(400).json({
    message: "Invalid payment amount."
  });
}

  try {
    const bookingRows = await dbQuery(
      `SELECT id, amount_paid, downpayment_required, subtotal, status
       FROM bookings
       WHERE id = ?
       LIMIT 1`,
      [id]
    );

    if (!bookingRows.length) return res.status(404).json({ message: "Booking not found" });

    const booking = bookingRows[0];
    const currentAmountPaid = Number(booking.amount_paid || 0);
    const subtotal = Number(booking.subtotal || 0);
    const remainingBalance = Math.max(subtotal - currentAmountPaid, 0);

    if (remainingBalance <= 0) {
      return res.status(400).json({
        message: "This booking is already fully paid."
      });
    }

    if (paymentAmount > remainingBalance) {
      return res.status(400).json({
        message: `Payment exceeds the remaining balance of ₱${remainingBalance.toFixed(2)}.`
      });
    }

    const newAmountPaid = currentAmountPaid + paymentAmount;
    const downpaymentRequired = Number(booking.downpayment_required || 0);
    const newPaymentStatus = newAmountPaid >= subtotal ? "paid" : newAmountPaid > 0 ? "partial" : "unpaid";
    const nextStatus = newAmountPaid >= downpaymentRequired ? "confirmed" : "pending";

    await dbQuery(
      `UPDATE bookings
       SET amount_paid = ?, payment_status = ?, status = ?
       WHERE id = ?`,
      [newAmountPaid, newPaymentStatus, nextStatus, id]
    );

    res.json({
      message: "Payment recorded. Rental availability is tracked from booking reservations.",
      amount_paid: newAmountPaid,
      payment_status: newPaymentStatus,
      status: nextStatus,
      stock_deducted: 0
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});



app.put("/api/bookings/:id/status", requireBackOffice, (req, res) => {
  const { id } = req.params;
  const newStatus = String(req.body.status || "").toLowerCase();

if (!["awaiting_payment", "pending", "confirmed", "completed", "cancelled"].includes(newStatus)) {    
  return res.status(400).json({ message: "Invalid status" });
  }

  db.query(
    `UPDATE bookings
     SET status = ?, stock_deducted = CASE WHEN ? = 'cancelled' THEN 0 ELSE stock_deducted END
     WHERE id = ?`,
    [newStatus, newStatus, id],
    (updateErr, result) => {
      if (updateErr) return res.status(500).json({ error: updateErr.message });
      if (!result.affectedRows) return res.status(404).json({ message: "Booking not found" });
      res.json({
        message: "Booking status updated successfully. Rental stock is computed from active reservations.",
        stock_restored: false
      });
    }
  );
});

app.post(
  "/api/custom-item-requests",
  requireCustomer,
  upload.single("reference_image"),
  (req, res) => {
  const customerId = Number(req.authUser.id);
  const inventoryId = Number(req.body.inventory_id || 0);
  const message = String(req.body.message || "").trim();

  if (!customerId || !inventoryId) {
    return res.status(400).json({
      message: "Customer and item are required."
    });
  }

  if (!message) {
    return res.status(400).json({
      message: "Please enter a description or instruction for the staff."
    });
  }

  const referenceImage = req.file ? `/uploads/${req.file.filename}` : null;

  db.query(
    "SELECT id, full_name FROM users WHERE id = ? AND role = 'customer' LIMIT 1",
    [customerId],
    (userErr, userRows) => {
      if (userErr) return res.status(500).json({ error: userErr.message });

      if (!userRows.length) {
        return res.status(400).json({
          message: "Invalid customer account."
        });
      }

      const customer = userRows[0];

      db.query(
        "SELECT id, item_name FROM inventory WHERE id = ? LIMIT 1",
        [inventoryId],
        (itemErr, itemRows) => {
          if (itemErr) return res.status(500).json({ error: itemErr.message });

          if (!itemRows.length) {
            return res.status(404).json({
              message: "Inventory item not found."
            });
          }

          const item = itemRows[0];

          db.query(
            `INSERT INTO custom_item_requests
             (customer_id, customer_name, inventory_id, item_name, message, reference_image, status)
             VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
            [
              customer.id,
              customer.full_name,
              item.id,
              item.item_name,
              message,
              referenceImage
            ],
            (insertErr, result) => {
              if (insertErr) {
                return res.status(500).json({ error: insertErr.message });
              }

              const requestId = result.insertId;

              db.query(
                `INSERT INTO custom_request_messages
                 (request_id, sender_role, sender_id, sender_name, message, image)
                 VALUES (?, 'customer', ?, ?, ?, ?)`,
                [
                  requestId,
                  customer.id,
                  customer.full_name,
                  message,
                  referenceImage
                ],
                (msgErr) => {
                  if (msgErr) {
                    return res.status(500).json({ error: msgErr.message });
                  }

                  return res.json({
                    success: true,
                    message: "Your customization request was sent to the staff.",
                    request_id: requestId,
                    reference_image: referenceImage
                  });
                }
              );
            }
          );
        }
      );
    }
  );
});

app.get("/api/admin/custom-item-requests", requireBackOffice, (req, res) => {
  db.query(
    `SELECT
      r.id,
      r.customer_id,
      r.customer_name,
      r.inventory_id,
      r.item_name,
      r.message,
      r.reference_image,
      r.status,
      r.request_type,
      r.booking_id,
      r.service_id,
      DATE_FORMAT(r.event_date, '%Y-%m-%d') AS event_date,
      r.event_type,
      r.staff_reply,
      r.reviewed_by,
      DATE_FORMAT(r.reviewed_at, '%Y-%m-%d %H:%i:%s') AS reviewed_at,
      DATE_FORMAT(r.admin_viewed_at, '%Y-%m-%d %H:%i:%s') AS admin_viewed_at,
      CASE 
        WHEN r.admin_viewed_at IS NULL THEN 1 
        ELSE 0 
      END AS is_admin_unread,
      DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,

      COALESCE((
        SELECT m.message
        FROM custom_request_messages m
        WHERE m.request_id = r.id
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 1
      ), r.message) AS last_message,

      COALESCE((
        SELECT m.sender_role
        FROM custom_request_messages m
        WHERE m.request_id = r.id
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 1
      ), 'customer') AS last_sender_role,

      COALESCE((
        SELECT DATE_FORMAT(m.created_at, '%Y-%m-%d %H:%i:%s')
        FROM custom_request_messages m
        WHERE m.request_id = r.id
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 1
      ), DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i:%s')) AS last_message_at

     FROM custom_item_requests r
     ORDER BY 
       CASE WHEN r.admin_viewed_at IS NULL THEN 0 ELSE 1 END ASC,
       last_message_at DESC,
       r.id DESC`,
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows || []);
    }
  );
});

app.put("/api/custom-item-requests/:id/reply", requireBackOffice, (req, res) => {
  const { id } = req.params;

  const status = String(req.body.status || "reviewed").toLowerCase();
  const staffReply = String(req.body.staff_reply || "").trim();
  const reviewedBy = getBackOfficeActor(req).name;

  const allowedStatuses = ["pending", "reviewed", "approved", "declined", "completed"];

  if (!allowedStatuses.includes(status)) {
    return res.status(400).json({
      message: "Invalid request status."
    });
  }

  if (!staffReply) {
    return res.status(400).json({
      message: "Staff reply is required."
    });
  }

  db.query(
    `SELECT id, customer_id, item_name
     FROM custom_item_requests
     WHERE id = ?
     LIMIT 1`,
    [id],
    (findErr, rows) => {
      if (findErr) return res.status(500).json({ error: findErr.message });

      if (!rows.length) {
        return res.status(404).json({
          message: "Customization request not found."
        });
      }

      const request = rows[0];

      db.query(
        `UPDATE custom_item_requests
         SET
          status = ?,
          staff_reply = ?,
          reviewed_by = ?,
          reviewed_at = NOW()
         WHERE id = ?`,
        [status, staffReply, reviewedBy, id],
        async (updateErr) => {
          if (updateErr) return res.status(500).json({ error: updateErr.message });

          res.json({
            success: true,
            message: "Customization request updated successfully."
          });
        }
      );
    }
  );
});

app.get(
  "/api/custom-item-requests/:id/messages",
  requireAuth,
  requireCustomRequestAccess,
  (req, res) => {
  const { id } = req.params;

  db.query(
    `SELECT
      id,
      request_id,
      sender_role,
      sender_id,
      sender_name,
      message,
      image,
      DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
     FROM custom_request_messages
     WHERE request_id = ?
     ORDER BY created_at ASC, id ASC`,
    [id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows || []);
    }
  );
  }
);

app.post(
  "/api/custom-item-requests/:id/messages",
  requireAuth,
  requireCustomRequestAccess,
  upload.single("image"),
  (req, res) => {
    const requestId = Number(req.customRequest?.id || req.params.id);

    const sessionRole = String(req.authUser.role || "")
      .trim()
      .toLowerCase();

    const senderRole = BACKOFFICE_ROLES.has(sessionRole)
      ? "staff"
      : "customer";

    const senderId = Number(req.authUser.id);

    const senderName = String(
      req.authUser.full_name ||
      req.authUser.name ||
      req.authUser.email ||
      "User"
    ).trim();

    const message = String(req.body.message || "").trim();
    const image = req.file
      ? `/uploads/${req.file.filename}`
      : null;

    if (!message && !image) {
      return res.status(400).json({
        message: "Message or image is required."
      });
    }

    db.query(
      `INSERT INTO custom_request_messages
       (request_id, sender_role, sender_id, sender_name, message, image)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        requestId,
        senderRole,
        senderId,
        senderName,
        message || null,
        image
      ],
      (insertErr, result) => {
        if (insertErr) {
          if (image) {
            safeDeleteUploadFile(image);
          }

          return res.status(500).json({
            message: "Unable to send message."
          });
        }

        return res.json({
          success: true,
          message: "Message sent.",
          id: result.insertId,
          image
        });
      }
    );
  }
);

async function finalizeSalesOrderPaymentInTransaction(connection, {
  salesOrderId,
  paymongoPaymentId = null,
  paidAmount = 0
}) {
  const orderRows = await transactionQuery(
    connection,
    `SELECT id, order_code, customer_id, customer_name, total_amount, payment_status, stock_deducted
     FROM sales_orders
     WHERE id = ?
     LIMIT 1
     FOR UPDATE`,
    [salesOrderId]
  );
  if (!orderRows.length) throw new Error("Sales order not found.");

  const order = orderRows[0];
  if (String(order.payment_status || "").toLowerCase() === "paid" && Number(order.stock_deducted || 0) === 1) {
    await transactionQuery(connection, "UPDATE checkout_attempts SET status = 'paid', updated_at = NOW() WHERE sales_order_id = ? AND status <> 'paid'", [order.id]);
    return { order, alreadyFinalized: true };
  }

  const items = await transactionQuery(
    connection,
    `SELECT id, inventory_id, variant_id, item_name, qty
     FROM sales_order_items
     WHERE order_id = ?`,
    [order.id]
  );
  if (!items.length) throw new Error("Sales order has no items.");

  for (const item of items) {
    const qty = Number(item.qty || 0);
    if (!Number.isFinite(qty) || qty <= 0) throw new Error(`Invalid quantity for ${item.item_name}.`);

    if (Number(item.variant_id || 0) > 0) {
      const variantRows = await transactionQuery(
        connection,
        `SELECT inventory_id, quantity
         FROM inventory_variants
         WHERE id = ? AND inventory_id = ?
         LIMIT 1
         FOR UPDATE`,
        [item.variant_id, item.inventory_id]
      );
      if (!variantRows.length) throw new Error(`Variant not found for ${item.item_name}.`);
      const beforeQty = Number(variantRows[0].quantity || 0);
      const result = await transactionQuery(
        connection,
        `UPDATE inventory_variants
         SET quantity = quantity - ?,
             status = CASE
               WHEN quantity - ? <= 0 THEN 'out'
               WHEN quantity - ? < 10 THEN 'low'
               ELSE 'available'
             END
         WHERE id = ? AND inventory_id = ? AND quantity >= ?`,
        [qty, qty, qty, item.variant_id, item.inventory_id, qty]
      );
      if (!result.affectedRows) throw new Error(`Not enough variant stock for ${item.item_name}.`);
      await logInventoryMovement({
        inventory_id: item.inventory_id,
        movement_type: "stock_out",
        quantity: qty,
        stock_before: beforeQty,
        stock_after: beforeQty - qty,
        reference_type: "sales_order",
        reference_id: order.id,
        notes: `Sold ${item.item_name} in sales order ${order.order_code}`,
        created_by: order.customer_name,
        connection
      });
    } else {
      const inventoryRows = await transactionQuery(
        connection,
        "SELECT quantity FROM inventory WHERE id = ? LIMIT 1 FOR UPDATE",
        [item.inventory_id]
      );
      if (!inventoryRows.length) throw new Error(`Inventory item not found for ${item.item_name}.`);
      const beforeQty = Number(inventoryRows[0].quantity || 0);
      const result = await transactionQuery(
        connection,
        `UPDATE inventory
         SET quantity = quantity - ?,
             status = CASE
               WHEN quantity - ? <= 0 THEN 'out'
               WHEN quantity - ? < 10 THEN 'low'
               ELSE 'available'
             END
         WHERE id = ? AND quantity >= ?`,
        [qty, qty, qty, item.inventory_id, qty]
      );
      if (!result.affectedRows) throw new Error(`Not enough stock for ${item.item_name}.`);
      await logInventoryMovement({
        inventory_id: item.inventory_id,
        movement_type: "stock_out",
        quantity: qty,
        stock_before: beforeQty,
        stock_after: beforeQty - qty,
        reference_type: "sales_order",
        reference_id: order.id,
        notes: `Sold ${item.item_name} in sales order ${order.order_code}`,
        created_by: order.customer_name,
        connection
      });
    }
  }

  const finalPaidAmount = paidAmount > 0 ? paidAmount : Number(order.total_amount || 0);
  await transactionQuery(
    connection,
    `UPDATE sales_orders
     SET payment_status = 'paid',
         status = 'pending',
         amount_paid = ?,
         stock_deducted = 1,
         paymongo_payment_id = ?,
         paid_at = NOW(),
         receipt_code = ?,
         receipt_qr_token = ?
     WHERE id = ?`,
    [
      finalPaidAmount,
      paymongoPaymentId,
      `RCPT-${order.order_code}`,
      crypto.randomBytes(32).toString("hex"),
      order.id
    ]
  );
  await transactionQuery(connection, "UPDATE checkout_attempts SET status = 'paid', updated_at = NOW() WHERE sales_order_id = ?", [order.id]);

  return { order, alreadyFinalized: false };
}

async function createSalesOrderPaymentNotifications(order, connection = null) {
  await createNotification({
    user_role: "admin",
    title: `Paid sales order ${order.order_code}`,
    message: `${order.customer_name} successfully paid for sales order ${order.order_code}.`,
    type: "sales_order",
    ref_id: order.id
  }, connection);
  await createNotification({
    user_role: "customer",
    user_id: order.customer_id,
    title: `Sales order ${order.order_code} confirmed`,
    message: "Your payment was successful. Please present your digital receipt QR code to staff.",
    type: "sales_order",
    ref_id: order.id
  }, connection);
}

async function finalizeSalesOrderPayment({ salesOrderId, paymongoPaymentId = null, paidAmount = 0 }) {
  const result = await withDbTransaction(connection =>
    finalizeSalesOrderPaymentInTransaction(connection, { salesOrderId, paymongoPaymentId, paidAmount })
  );
  if (result.alreadyFinalized) return;
  try {
    await createSalesOrderPaymentNotifications(result.order);
  } catch (notifyErr) {
    if (DEBUG) console.warn("Sales order notification failed:", notifyErr?.message || notifyErr);
  }
}

async function deductBookingSaleProductsInTransaction(connection, booking) {
  if (Number(booking.stock_deducted || 0) === 1) return;
  const items = await transactionQuery(
    connection,
    `SELECT bi.inventory_id, SUM(bi.qty) AS qty, i.item_name, i.quantity
     FROM booking_items bi
     INNER JOIN inventory i ON i.id = bi.inventory_id
     WHERE bi.booking_id = ? AND LOWER(i.item_type) = 'for_sale'
     GROUP BY bi.inventory_id, i.item_name, i.quantity
     FOR UPDATE`,
    [booking.id]
  );
  if (!items.length) return;
  for (const item of items) {
    const qty = Number(item.qty || 0);
    const before = Number(item.quantity || 0);
    const result = await transactionQuery(
      connection,
      `UPDATE inventory
       SET quantity = quantity - ?,
           status = CASE WHEN quantity - ? <= 0 THEN 'out' WHEN quantity - ? < 10 THEN 'low' ELSE 'active' END
       WHERE id = ? AND quantity >= ?`,
      [qty, qty, qty, item.inventory_id, qty]
    );
    if (!result.affectedRows) throw Object.assign(new Error(`Insufficient stock for included product "${item.item_name}".`), { statusCode: 409 });
    await logInventoryMovement({
      inventory_id: item.inventory_id,
      movement_type: "sold",
      quantity: qty,
      stock_before: before,
      stock_after: before - qty,
      reference_type: "booking",
      reference_id: booking.id,
      notes: `Included product consumed by booking ${booking.booking_code}`,
      created_by: booking.customer_name,
      connection
    });
  }
  await transactionQuery(connection, "UPDATE bookings SET stock_deducted = 1 WHERE id = ?", [booking.id]);
}

async function finalizeBookingPaymentInTransaction(connection, {
  bookingId = null,
  checkoutSessionId = null,
  paymongoPaymentId = null,
  paidAmount = 0,
  paymentType = "downpayment"
}) {
  const whereSql = bookingId ? "id = ?" : "paymongo_checkout_id = ?";
  const whereValue = bookingId || checkoutSessionId;
  if (!whereValue) throw new Error("Booking payment reference is required.");
  const rows = await transactionQuery(
    connection,
    `SELECT id, booking_code, customer_id, customer_name, event_type, subtotal, amount,
            downpayment_required, amount_paid, payment_status, stock_deducted, status
     FROM bookings
     WHERE ${whereSql}
     LIMIT 1
     FOR UPDATE`,
    [whereValue]
  );
  if (!rows.length) throw new Error("Booking not found for webhook.");
  const booking = rows[0];

  const duplicateRows = await transactionQuery(
    connection,
    `SELECT id FROM transactions
     WHERE (paymongo_payment_id = ? AND ? IS NOT NULL)
        OR (paymongo_checkout_id = ? AND ? IS NOT NULL)
     LIMIT 1
     FOR UPDATE`,
    [paymongoPaymentId, paymongoPaymentId, checkoutSessionId, checkoutSessionId]
  );
  if (duplicateRows.length) {
    await transactionQuery(connection, "UPDATE checkout_attempts SET status = 'paid', updated_at = NOW() WHERE booking_id = ? AND status <> 'paid'", [booking.id]);
    return { booking, alreadyFinalized: true };
  }

  const subtotal = Number(booking.subtotal || booking.amount || 0);
  const currentAmountPaid = Number(booking.amount_paid || 0);
  const paymentAmount = Number(paidAmount || 0);
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) throw new Error("Invalid booking payment amount.");
  const newAmountPaid = currentAmountPaid + paymentAmount;
  const newBalance = Math.max(0, subtotal - newAmountPaid);
  const newPaymentStatus = newBalance <= 0 ? "paid" : "partial";
  const currentStatus = String(booking.status || "").toLowerCase();
  const newStatus = currentStatus === "completed" || currentStatus === "cancelled"
    ? currentStatus
    : newAmountPaid >= Number(booking.downpayment_required || 0) ? "confirmed" : "pending";
  const normalizedPaymentType = String(paymentType || "downpayment").toLowerCase();
  const receiptPaymentType = normalizedPaymentType === "remaining_balance"
    ? "final_payment"
    : paymentAmount >= subtotal && newBalance <= 0
      ? "full_payment"
      : newBalance <= 0 ? "final_payment" : "partial_payment";

  await transactionQuery(
    connection,
    `UPDATE bookings
     SET payment_status = ?, status = ?, amount_paid = ?, paid_amount = ?, balance = ?,
         paid_at = NOW(), paymongo_payment_id = ?
     WHERE id = ?`,
    [newPaymentStatus, newStatus, newAmountPaid, newAmountPaid, newBalance, paymongoPaymentId, booking.id]
  );

  const countRows = await transactionQuery(connection, "SELECT COUNT(*) AS total FROM transactions WHERE booking_id = ?", [booking.id]);
  const receiptNo = `RCPT-${booking.booking_code}-${String(Number(countRows[0]?.total || 0) + 1).padStart(3, "0")}`;
  await transactionQuery(
    connection,
    `INSERT INTO transactions
     (booking_id, receipt_no, payment_type, total_amount, amount, balance_after, method, status,
      transaction_date, paymongo_checkout_id, paymongo_payment_id)
     VALUES (?, ?, ?, ?, ?, ?, 'gcash', ?, NOW(), ?, ?)`,
    [booking.id, receiptNo, receiptPaymentType, subtotal, paymentAmount, newBalance, newPaymentStatus, checkoutSessionId, paymongoPaymentId]
  );

  await deductBookingSaleProductsInTransaction(connection, booking);
  const reservedItems = await transactionQuery(
    connection,
    `SELECT bi.inventory_id, bi.qty
     FROM booking_items bi
     INNER JOIN inventory i ON i.id = bi.inventory_id
     WHERE bi.booking_id = ? AND LOWER(i.item_type) <> 'for_sale'`,
    [booking.id]
  );
  for (const item of reservedItems || []) {
    await logInventoryMovement({
      inventory_id: item.inventory_id,
      movement_type: "reserved",
      quantity: Number(item.qty || 0),
      reference_type: "booking",
      reference_id: booking.id,
      notes: `Reservation confirmed by payment for ${booking.booking_code}`,
      created_by: booking.customer_name,
      connection
    });
  }
  await transactionQuery(connection, "UPDATE checkout_attempts SET status = 'paid', updated_at = NOW() WHERE booking_id = ?", [booking.id]);
  return { booking, alreadyFinalized: false, newBalance, paymentStatus: newPaymentStatus, paymentType: normalizedPaymentType };
}

async function createBookingPaymentNotifications(result, connection = null) {
  const { booking, paymentType } = result;
  const isBalancePayment = paymentType === "remaining_balance";
  await createNotification({
    user_role: "customer",
    user_id: booking.customer_id,
    title: isBalancePayment ? `Remaining balance paid for ${booking.booking_code}` : `Booking ${booking.booking_code} confirmed`,
    message: isBalancePayment
      ? `Your remaining balance payment for booking ${booking.booking_code} was successful.`
      : "Your payment was successful and your booking is now confirmed.",
    type: "booking",
    ref_id: booking.id
  }, connection);
  await createNotification({
    user_role: "admin",
    title: isBalancePayment ? `Remaining balance paid: ${booking.booking_code}` : `New paid booking ${booking.booking_code}`,
    message: isBalancePayment
      ? `${booking.customer_name} paid the remaining balance for booking ${booking.booking_code}.`
      : `${booking.customer_name} successfully paid for a ${booking.event_type} booking.`,
    type: "booking",
    ref_id: booking.id
  }, connection);
}

async function finalizeBookingPayment(options) {
  const result = await withDbTransaction(connection => finalizeBookingPaymentInTransaction(connection, options));
  if (!result.alreadyFinalized) {
    try {
      await createBookingPaymentNotifications(result);
    } catch (notifyErr) {
      if (DEBUG) console.warn("Booking payment notification failed:", notifyErr?.message || notifyErr);
    }
  }
  return result;
}

function createCheckoutCode(prefix = "CHK") {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

function calculateTrustedCheckoutPayment({ bookingSubtotal = 0, salesSubtotal = 0, paymentOption = "" } = {}) {
  const bookingTotal = Number(bookingSubtotal || 0);
  const salesTotal = Number(salesSubtotal || 0);
  const normalizedPaymentOption = normalizeBookingPaymentPlan(paymentOption);
  const bookingPaymentRequired = computeRequiredPayment(bookingTotal, normalizedPaymentOption);
  return {
    bookingPaymentRequired,
    salesPaymentRequired: Number(salesTotal.toFixed(2)),
    paymentRequiredNow: Number((bookingPaymentRequired + salesTotal).toFixed(2)),
    remainingBookingBalance: Number(Math.max(0, bookingTotal - bookingPaymentRequired).toFixed(2))
  };
}

async function createPayMongoCheckoutSession({ lineItems, description, successUrl, cancelUrl, metadata }) {
  const response = await axios.post(
    "https://api.paymongo.com/v1/checkout_sessions",
    {
      data: {
        attributes: {
          line_items: lineItems.filter(item => Number(item.amount || 0) > 0),
          payment_method_types: ["gcash"],
          send_email_receipt: false,
          show_description: true,
          show_line_items: true,
          description,
          success_url: successUrl,
          cancel_url: cancelUrl,
          metadata
        }
      }
    },
    {
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: getPayMongoAuthHeader()
      }
    }
  );
  const session = response.data?.data;
  if (!session?.id || !session?.attributes?.checkout_url) throw new Error("PayMongo did not return a checkout session.");
  return { checkoutId: session.id, checkoutUrl: session.attributes.checkout_url };
}

async function validateTrustedSalesItems(items = [], connection = null, lockRows = false) {
  const submitted = Array.isArray(items) ? items : [];
  if (!submitted.length) throw Object.assign(new Error("Add at least one Shop Item."), { statusCode: 400 });
  const submittedLines = submitted.map(item => ({
    inventory_id: Number(item.inventory_id || 0),
    variant_id: Number(item.variant_id || 0) || null,
    qty: Number(item.qty || 0)
  }));
  if (submittedLines.some(item => !Number.isInteger(item.inventory_id) || item.inventory_id <= 0 || !Number.isInteger(item.qty) || item.qty <= 0)) {
    throw Object.assign(new Error("One or more Shop Item selections are invalid."), { statusCode: 400 });
  }
  const normalized = Array.from(submittedLines.reduce((lines, item) => {
    const key = `${item.inventory_id}:${item.variant_id || 0}`;
    const existing = lines.get(key);
    if (existing) existing.qty += item.qty;
    else lines.set(key, { ...item });
    return lines;
  }, new Map()).values());
  const query = connection ? transactionQuery : dbQuery;
  const args = connection ? [connection] : [];
  const ids = [...new Set(normalized.map(item => item.inventory_id))];
  const inventoryRows = await query(
    ...args,
    `SELECT id, item_name, item_type, status, quantity, price, image
     FROM inventory
     WHERE id IN (?)${lockRows ? " FOR UPDATE" : ""}`,
    [ids]
  );
  const inventoryById = new Map(inventoryRows.map(row => [Number(row.id), row]));
  const variantIds = [...new Set(normalized.map(item => item.variant_id).filter(Boolean))];
  const variantRows = variantIds.length
    ? await query(
        ...args,
        `SELECT id, inventory_id, color, size, quantity, price_adjustment, image, status
         FROM inventory_variants
         WHERE id IN (?)${lockRows ? " FOR UPDATE" : ""}`,
        [variantIds]
      )
    : [];
  const variantsById = new Map(variantRows.map(row => [Number(row.id), row]));
  const variantCountRows = await query(
    ...args,
    "SELECT inventory_id, COUNT(*) AS total FROM inventory_variants WHERE inventory_id IN (?) AND status = 'available' GROUP BY inventory_id",
    [ids]
  );
  const variantCounts = new Map(variantCountRows.map(row => [Number(row.inventory_id), Number(row.total || 0)]));
  const trusted = [];
  for (const item of normalized) {
    const inventory = inventoryById.get(item.inventory_id);
    if (!inventory || String(inventory.item_type || "").toLowerCase() !== "for_sale") {
      throw Object.assign(new Error("One or more Shop Items are currently unavailable."), { statusCode: 400 });
    }
    if (!isAvailableInventoryStatus(inventory.status)) {
      const itemName = String(inventory.item_name || "").trim();
      const message = itemName
        ? `The Shop Item \u2018${itemName}\u2019 is currently unavailable.`
        : "One or more Shop Items are currently unavailable.";
      throw Object.assign(new Error(message), { statusCode: 400 });
    }
    let variant = null;
    if (item.variant_id) {
      variant = variantsById.get(item.variant_id);
      if (!variant || Number(variant.inventory_id) !== item.inventory_id || String(variant.status || "").toLowerCase() !== "available") {
        throw Object.assign(new Error(`The selected variant for ${inventory.item_name} is unavailable.`), { statusCode: 400 });
      }
    } else if (Number(variantCounts.get(item.inventory_id) || 0) > 0) {
      throw Object.assign(new Error(`Select a variant for ${inventory.item_name}.`), { statusCode: 400 });
    }
    const available = Number(variant ? variant.quantity : inventory.quantity || 0);
    if (available < item.qty) {
      throw Object.assign(new Error(`Only ${Math.max(0, available)} ${inventory.item_name} are available.`), { statusCode: 409 });
    }
    const unitPrice = Number(inventory.price || 0) + Number(variant?.price_adjustment || 0);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw Object.assign(new Error(`The price for ${inventory.item_name} is invalid.`), { statusCode: 409 });
    }
    trusted.push({
      inventory_id: item.inventory_id,
      variant_id: item.variant_id,
      item_name: inventory.item_name,
      selected_color: variant?.color || "",
      selected_size: variant?.size || "",
      qty: item.qty,
      unit_price: unitPrice,
      image: variant?.image || inventory.image || ""
    });
  }
  return { items: trusted, subtotal: trusted.reduce((sum, item) => sum + item.unit_price * item.qty, 0) };
}

async function validateTrustedServiceAddons(items = [], { configurations = [], eventType = "", guestCount = null, uploadedReferences = [] } = {}) {
  const submitted = (Array.isArray(items) ? items : []).filter(item => String(item.item_type || "").toLowerCase() === "event_service");
  if (!submitted.length) return { items: [], total: 0 };
  const normalized = submitted.map(item => ({
    service_id: Number(item.service_id || item.inventory_id || 0),
    qty: Number(item.qty || 0)
  }));
  if (normalized.some(item => !Number.isInteger(item.service_id) || item.service_id <= 0 || !Number.isInteger(item.qty) || item.qty <= 0)) {
    throw Object.assign(new Error("One or more service add-ons are invalid."), { statusCode: 400 });
  }
  const duplicateServiceIds = normalized.map(item => item.service_id);
  if (new Set(duplicateServiceIds).size !== duplicateServiceIds.length) {
    throw Object.assign(new Error("A service add-on was selected more than once."), { statusCode: 400 });
  }
  const ids = [...new Set(normalized.map(item => item.service_id))];
  const rows = ids.length
    ? await dbQuery("SELECT id, service_name, category, price, price_unit, status, min_pax, max_pax, customer_options_schema FROM services WHERE id IN (?)", [ids])
    : [];
  const byId = new Map(rows.map(row => [Number(row.id), row]));
  normalized.forEach(item => {
    const service = byId.get(item.service_id);
    if (!service || String(service.status || "").toLowerCase() !== "active") {
      throw Object.assign(new Error("One or more selected services are unavailable."), { statusCode: 400 });
    }
  });
  const configurationIds = (Array.isArray(configurations) ? configurations : []).map(row => Number(row?.service_id || 0));
  if (new Set(configurationIds).size !== configurationIds.length || ids.some(id => !configurationIds.includes(id)) || configurationIds.some(id => !ids.includes(id))) {
    throw Object.assign(new Error("Complete the required configuration for each selected service add-on."), { statusCode: 400 });
  }
  const validated = await validateStructuredServiceSelections(configurations, uploadedReferences, eventType, null, guestCount);
  const trustedById = new Map(validated.services.map(service => [Number(service.service_id), service]));
  const trusted = normalized.map(item => {
    const service = byId.get(item.service_id);
    const configuration = trustedById.get(item.service_id);
    if (!configuration) throw Object.assign(new Error("A selected service add-on configuration is invalid."), { statusCode: 400 });
    if (item.qty !== 1) throw Object.assign(new Error("Service add-ons must use a quantity of one."), { statusCode: 400 });
    return {
      ...configuration,
      service_id: Number(service.id),
      service_name: service.service_name,
      category: normalizeServiceCategory(service.category),
      price_unit: service.price_unit || "per service",
      min_pax: Number(service.min_pax || 0) || null,
      max_pax: Number(service.max_pax || 0) || null,
      qty: 1,
      price: Number(service.price || 0) + Number(configuration.additional_charge || 0)
    };
  });
  return { items: trusted, total: validated.total };
}

async function validateBookingAvailabilityInTransaction(connection, items, startDate, endDate, { excludeBookingId = null } = {}) {
  const merged = Array.from((items || []).reduce((map, item) => {
    const id = Number(item.inventory_id || 0);
    if (!id || !["for_rent", "event_addon"].includes(String(item.item_type || "").toLowerCase())) return map;
    const current = map.get(id);
    if (current) current.qty += Number(item.qty || 0);
    else map.set(id, { ...item, inventory_id: id, qty: Number(item.qty || 0) });
    return map;
  }, new Map()).values());
  if (!merged.length) return;
  const ids = merged.map(item => item.inventory_id);
  const stockRows = await transactionQuery(
    connection,
    "SELECT id, item_name, quantity FROM inventory WHERE id IN (?) FOR UPDATE",
    [ids]
  );
  const stock = new Map(stockRows.map(row => [Number(row.id), row]));
  const reservedRows = await transactionQuery(
    connection,
    `SELECT bi.inventory_id, SUM(bi.qty) AS reserved_qty
     FROM booking_items bi
     INNER JOIN bookings b ON b.id = bi.booking_id
     WHERE b.status NOT IN ('awaiting_payment', 'cancelled')
       AND bi.inventory_id IN (?)
       AND DATE(b.event_date) <= ?
       AND DATE(COALESCE(b.event_end_date, b.event_date)) >= ?
       AND (? IS NULL OR b.id <> ?)
     GROUP BY bi.inventory_id`,
    [ids, endDate, startDate, excludeBookingId || null, excludeBookingId || null]
  );
  const reserved = new Map(reservedRows.map(row => [Number(row.inventory_id), Number(row.reserved_qty || 0)]));
  for (const item of merged) {
    const row = stock.get(item.inventory_id);
    const available = Number(row?.quantity || 0) - Number(reserved.get(item.inventory_id) || 0);
    if (!row || available < item.qty) {
      throw Object.assign(new Error(available <= 0
        ? `${row?.item_name || item.item_name || "Rental item"} is fully booked for the selected dates.`
        : `Only ${available} ${row.item_name} are available for the selected dates.`), { statusCode: 409 });
    }
  }
}

function checkoutReviewRequired(message = "Some booking items or services are no longer available. Please review your checkout.") {
  return Object.assign(new Error(message), { statusCode: 409, code: "CHECKOUT_REVIEW_REQUIRED" });
}

function checkoutTotalChanged(message = "Booking pricing changed. Please review your checkout before paying.") {
  return Object.assign(new Error(message), { statusCode: 409, code: "CHECKOUT_TOTAL_CHANGED" });
}

function prepareStoredServiceSelections(selections = []) {
  const uploadedReferences = [];
  const prepared = (Array.isArray(selections) ? selections : []).map(selection => {
    const copy = { ...selection };
    const reference = (Array.isArray(selection.reference_images) ? selection.reference_images : []).find(image => image?.path);
    if (reference) {
      copy.reference_image_index = uploadedReferences.length;
      uploadedReferences.push(reference);
    }
    return copy;
  });
  return { prepared, uploadedReferences };
}

async function revalidatePreparedBookingCheckout(connection, { bookingId, customerId, lockedBooking = null } = {}) {
  const rows = lockedBooking ? [lockedBooking] : await transactionQuery(
    connection,
    `SELECT id, booking_code, customer_id, event_type, event_date, event_end_date, package_id, guest_count,
            payment_option, subtotal, downpayment_required, amount_paid, payment_status, status,
            customer_selections, selected_addons
     FROM bookings
     WHERE id = ? AND customer_id = ?
     LIMIT 1 FOR UPDATE`,
    [Number(bookingId), Number(customerId)]
  );
  if (!rows.length) throw checkoutReviewRequired("This prepared booking is no longer available. Please review your checkout.");
  const booking = rows[0];
  if (Number(booking.customer_id) !== Number(customerId)) throw checkoutReviewRequired("This prepared booking is no longer available. Please review your checkout.");
  if (Number(booking.amount_paid || 0) > 0 || !["unpaid", "awaiting_payment"].includes(String(booking.payment_status || "unpaid").toLowerCase())) {
    throw checkoutReviewRequired("This booking is no longer eligible for its original payment checkout.");
  }
  if (["cancelled", "completed"].includes(String(booking.status || "").toLowerCase())) {
    throw checkoutReviewRequired("This booking is no longer eligible for payment.");
  }

  const bookingItems = await transactionQuery(
    connection,
    `SELECT bi.inventory_id, bi.qty, bi.item_name, i.item_type, i.status, i.price, i.quantity
     FROM booking_items bi
     LEFT JOIN inventory i ON i.id = bi.inventory_id
     WHERE bi.booking_id = ?
     FOR UPDATE`,
    [booking.id]
  );
  if (bookingItems.some(item => !item.inventory_id || !isAvailableInventoryStatus(item.status))) {
    throw checkoutReviewRequired();
  }
  const normalizedItems = bookingItems.map(item => ({
    inventory_id: Number(item.inventory_id),
    qty: Number(item.qty || 0),
    item_name: item.item_name,
    item_type: String(item.item_type || "").toLowerCase(),
    price: Number(item.price || 0),
    quantity: Number(item.quantity || 0)
  }));
  if (normalizedItems.some(item => !["for_rent", "for_sale", "event_addon"].includes(item.item_type) || !Number.isInteger(item.qty) || item.qty <= 0)) {
    throw checkoutReviewRequired();
  }
  if (normalizedItems.some(item => item.item_type === "for_sale" && item.quantity < item.qty)) throw checkoutReviewRequired();

  try {
    await validateBookingAvailabilityInTransaction(
      connection,
      normalizedItems,
      normalizeDateOnly(booking.event_date),
      normalizeDateOnly(booking.event_end_date) || normalizeDateOnly(booking.event_date),
      { excludeBookingId: Number(booking.id) }
    );
  } catch {
    throw checkoutReviewRequired();
  }

  const customerSelections = parseBookingJsonValue(booking.customer_selections, {});
  const selectedAddons = parseBookingJsonValue(booking.selected_addons, []);
  const storedServices = Array.isArray(customerSelections.structured_services) ? customerSelections.structured_services : [];
  const serviceAddonIds = new Set(selectedAddons.map(item => Number(item?.service_id || 0)).filter(Boolean));
  const primaryServices = storedServices.filter(item => !serviceAddonIds.has(Number(item?.service_id || 0)));
  const addonConfigurations = storedServices.filter(item => serviceAddonIds.has(Number(item?.service_id || 0)));
  const serviceAddons = selectedAddons
    .filter(item => Number(item?.service_id || 0) > 0)
    .map(item => ({ ...item, item_type: "event_service", qty: 1 }));
  const storedSelectionData = prepareStoredServiceSelections(storedServices);
  const primaryIds = new Set(primaryServices.map(item => Number(item?.service_id || 0)));
  const preparedPrimary = storedSelectionData.prepared.filter(item => primaryIds.has(Number(item?.service_id || 0)));
  const preparedAddons = storedSelectionData.prepared.filter(item => serviceAddonIds.has(Number(item?.service_id || 0)));

  let trustedStructured;
  let trustedServiceAddons;
  try {
    trustedStructured = await validateStructuredServiceSelections(
      preparedPrimary,
      storedSelectionData.uploadedReferences,
      booking.event_type,
      booking.package_id,
      booking.guest_count
    );
    trustedServiceAddons = await validateTrustedServiceAddons(serviceAddons, {
      configurations: preparedAddons.length ? preparedAddons : addonConfigurations,
      eventType: booking.event_type,
      guestCount: booking.guest_count,
      uploadedReferences: storedSelectionData.uploadedReferences
    });
  } catch {
    throw checkoutReviewRequired();
  }

  let inventorySubtotal = 0;
  if (Number(booking.package_id || 0) > 0) {
    const packageRows = await transactionQuery(connection, "SELECT id, price, status FROM packages WHERE id = ? LIMIT 1 FOR UPDATE", [Number(booking.package_id)]);
    if (!packageRows.length || String(packageRows[0].status || "").toLowerCase() !== "active") throw checkoutReviewRequired();
    const packageServices = await transactionQuery(
      connection,
      `SELECT ps.service_id, s.status
       FROM package_services ps
       LEFT JOIN services s ON s.id = ps.service_id
       WHERE ps.package_id = ?
       FOR UPDATE`,
      [Number(booking.package_id)]
    );
    if (packageServices.some(service => !service.service_id || String(service.status || "").toLowerCase() !== "active")) throw checkoutReviewRequired();
    inventorySubtotal = Number(packageRows[0].price || 0);
    const inventoryPrices = new Map(normalizedItems.map(item => [item.inventory_id, item.price]));
    inventorySubtotal += selectedAddons
      .filter(item => Number(item?.inventory_id || 0) > 0 && !Number(item?.service_id || 0))
      .reduce((sum, item) => sum + Number(inventoryPrices.get(Number(item.inventory_id)) || 0) * Number(item.qty || 0), 0);
  } else {
    inventorySubtotal = normalizedItems.reduce((sum, item) => sum + item.price * item.qty, 0);
  }
  const trustedSubtotal = Number((inventorySubtotal + trustedStructured.total + trustedServiceAddons.total).toFixed(2));
  const trustedRequiredPayment = computeRequiredPayment(trustedSubtotal, booking.payment_option);
  if (Math.abs(trustedSubtotal - Number(booking.subtotal || 0)) > 0.001 || Math.abs(trustedRequiredPayment - Number(booking.downpayment_required || 0)) > 0.001) {
    throw checkoutTotalChanged();
  }
  return {
    booking,
    bookingItems: normalizedItems,
    trustedTotals: {
      booking_subtotal: trustedSubtotal,
      booking_payment_required: trustedRequiredPayment,
      sales_subtotal: 0,
      sales_payment_required: 0,
      payment_required_now: trustedRequiredPayment,
      remaining_booking_balance: Number((trustedSubtotal - trustedRequiredPayment).toFixed(2))
    }
  };
}

async function createSalesOrderInTransaction(connection, { customer, sale, trustedSales, checkoutGroupId = null }) {
  const countRows = await transactionQuery(connection, "SELECT COUNT(*) AS total FROM sales_orders");
  const orderCode = `SO-${new Date().getFullYear()}-${String(Number(countRows[0]?.total || 0) + 1).padStart(4, "0")}`;
  const result = await transactionQuery(
    connection,
    `INSERT INTO sales_orders
     (order_code, customer_id, customer_name, fulfillment_method, delivery_address, pickup_date, pickup_time,
      notes, total_amount, amount_paid, payment_status, status, stock_deducted, checkout_group_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'unpaid', 'awaiting_payment', 0, ?)`,
    [orderCode, customer.id, customer.full_name, sale.fulfillment_method, sale.delivery_address || null,
      sale.fulfillment_date, sale.fulfillment_time, sale.notes || null, trustedSales.subtotal, checkoutGroupId]
  );
  const orderId = result.insertId;
  await transactionQuery(
    connection,
    `INSERT INTO sales_order_items
     (order_id, inventory_id, variant_id, item_name, selected_color, selected_size, qty, unit_price, image)
     VALUES ?`,
    [trustedSales.items.map(item => [orderId, item.inventory_id, item.variant_id, item.item_name, item.selected_color, item.selected_size, item.qty, item.unit_price, item.image])]
  );
  return { orderId, orderCode };
}

async function createBookingInTransaction(connection, {
  customer,
  booking,
  trustedBookingItems,
  trustedEventAddons,
  trustedServiceAddons,
  trustedStructuredSelections,
  bookingSubtotal,
  payment,
  checkoutGroupId = null
}) {
  const startDate = normalizeDateOnly(booking.event_date);
  const endDate = normalizeDateOnly(booking.event_end_date) || startDate;
  const eventStartTime = normalizeTimeOnly(booking.event_start_time);
  const hasRentals = [...trustedBookingItems, ...trustedEventAddons].some(item => ["for_rent", "event_addon"].includes(item.item_type));
  const countRows = await transactionQuery(connection, "SELECT COUNT(*) AS total FROM bookings");
  const bookingCode = `BK-${new Date().getFullYear()}-${String(Number(countRows[0]?.total || 0) + 1).padStart(3, "0")}`;
  const packageName = [...new Set([
    ...trustedBookingItems.map(item => item.item_name),
    ...trustedEventAddons.map(item => item.item_name),
    ...trustedServiceAddons.map(item => item.service_name),
    ...trustedStructuredSelections.services.map(service => service.service_name)
  ].filter(Boolean))].join(", ").slice(0, 255) || "Event Booking";
  const selectedAddons = [...trustedEventAddons, ...trustedServiceAddons];
  const result = await transactionQuery(
    connection,
    `INSERT INTO bookings
     (booking_code, customer_id, customer_name, event_type, event_date, event_start_time, event_end_date, guest_count,
      rental_return_date, rental_return_time, booking_qr_token, package_id, package_name, subtotal,
      downpayment_required, amount_paid, payment_status, stock_deducted, amount, status, payment_option,
      required_payment, paid_amount, balance, agreed_partial_payment, agreed_terms, customer_selections,
      selected_addons, selected_variants, selected_catering_dishes, reference_images, service_options,
      checkout_group_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, 'unpaid', 0, ?, 'awaiting_payment', ?, ?, 0, ?, 1, 1, ?, ?, '{}', '[]', '[]', '{}', ?)`,
    [bookingCode, customer.id, customer.full_name, booking.event_type, startDate, `${eventStartTime}:00`, endDate,
      booking.guest_count == null ? null : Number(booking.guest_count),
      hasRentals ? addDaysToDateOnly(endDate, 1) : null, hasRentals ? "09:00:00" : null, createBookingQrToken(),
      packageName, bookingSubtotal, payment.bookingPaymentRequired, bookingSubtotal, booking.payment_option,
      payment.bookingPaymentRequired, bookingSubtotal,
      JSON.stringify({
        structured_services: trustedStructuredSelections.services,
        guest_count: Number(booking.guest_count || 0),
        venue_address: String(booking.venue_address || "").trim(),
        booking_notes: String(booking.notes || "").trim()
      }),
      JSON.stringify(selectedAddons), checkoutGroupId]
  );
  const bookingId = result.insertId;
  const allInventoryItems = [...trustedBookingItems, ...trustedEventAddons];
  if (allInventoryItems.length) {
    await transactionQuery(
      connection,
      `INSERT INTO booking_items
       (booking_id, inventory_id, qty, item_name, qty_released, qty_returned, qty_damaged, qty_lost, release_status, return_status)
       VALUES ?`,
      [allInventoryItems.map(item => [bookingId, item.inventory_id, item.qty, item.item_name, 0, 0, 0, 0, "reserved", "pending_return"])]
    );
  }
  return { bookingId, bookingCode };
}
async function finalizeCombinedCheckoutPayment({ checkoutGroupId, checkoutSessionId, paymongoPaymentId, paidAmount }) {
  await checkoutGroupStorageReady;
  if (checkoutGroupStorageError) throw checkoutGroupStorageError;
  return withDbTransaction(async connection => {
    const whereSql = checkoutGroupId ? "id = ?" : "paymongo_checkout_id = ?";
    const reference = checkoutGroupId || checkoutSessionId;
    if (!reference) throw new Error("Combined checkout reference is required.");
    const rows = await transactionQuery(connection, `SELECT * FROM checkout_groups WHERE ${whereSql} LIMIT 1 FOR UPDATE`, [reference]);
    if (!rows.length) throw new Error("Checkout group not found.");
    const group = rows[0];
    if (String(group.payment_status || "").toLowerCase() === "paid") return { alreadyFinalized: true, group };
    if (!paymongoPaymentId) throw new Error("Combined checkout payment reference is missing.");
    if (group.paymongo_checkout_id && checkoutSessionId && String(group.paymongo_checkout_id) !== String(checkoutSessionId)) {
      throw new Error("Combined checkout session does not match the prepared payment.");
    }
    if (Number(paidAmount || 0) + 0.01 < Number(group.payment_required_now || 0)) {
      throw new Error("Combined checkout payment amount is incomplete.");
    }

    let bookingResult = null;
    let salesResult = null;
    if (Number(group.booking_id || 0) > 0) {
      bookingResult = await finalizeBookingPaymentInTransaction(connection, {
        bookingId: Number(group.booking_id), checkoutSessionId, paymongoPaymentId,
        paidAmount: Number(group.booking_payment_required || 0), paymentType: "downpayment"
      });
    }
    if (Number(group.sales_order_id || 0) > 0) {
      salesResult = await finalizeSalesOrderPaymentInTransaction(connection, {
        salesOrderId: Number(group.sales_order_id), paymongoPaymentId,
        paidAmount: Number(group.sales_payment_required || 0)
      });
    }
    if (bookingResult && !bookingResult.alreadyFinalized) await createBookingPaymentNotifications(bookingResult, connection);
    if (salesResult && !salesResult.alreadyFinalized) await createSalesOrderPaymentNotifications(salesResult.order, connection);
    await transactionQuery(
      connection,
      `UPDATE checkout_groups
       SET payment_status = 'paid', status = 'paid', paymongo_checkout_id = ?, paymongo_payment_id = ?, paid_at = NOW()
       WHERE id = ?`,
      [checkoutSessionId, paymongoPaymentId, group.id]
    );
    await transactionQuery(connection, "UPDATE checkout_attempts SET status = 'paid', updated_at = NOW() WHERE checkout_group_id = ?", [group.id]);
    return { alreadyFinalized: false, group };
  });
}

app.post("/api/combined-checkout/prepare", requireCustomer, async (req, res) => {
  let preparedCheckout = null;
  let checkoutAttempt = null;
  let paymongoCreated = null;
  try {
    await Promise.all([checkoutGroupStorageReady, bookingSelectionColumnsReady, checkoutAttemptStorageReady]);
    if (checkoutGroupStorageError) throw checkoutGroupStorageError;
    if (bookingSelectionColumnsError) throw bookingSelectionColumnsError;

    const customerId = Number(req.authUser.id);
    const booking = req.body?.booking && typeof req.body.booking === "object" ? req.body.booking : {};
    const sale = req.body?.sale_order && typeof req.body.sale_order === "object" ? req.body.sale_order : {};
    const submittedPayment = req.body?.payment && typeof req.body.payment === "object" ? req.body.payment : {};
    const agreed = value => value === true || value === 1 || value === "1";
    if (!customerId) throw Object.assign(new Error("Invalid customer account."), { statusCode: 400 });
    if (!agreed(submittedPayment.agreed_payment) || !agreed(submittedPayment.agreed_terms)) {
      throw Object.assign(new Error("You must accept the payment agreement and terms."), { statusCode: 400 });
    }
    const checkoutMode = ["booking", "sale", "combined"].includes(String(req.body?.checkout_mode || "").toLowerCase())
      ? String(req.body.checkout_mode).toLowerCase()
      : "combined";
    const attemptKey = normalizeCheckoutAttemptKey(req.body?.checkout_attempt_key);
    const requestHash = buildCheckoutRequestHash({ customerId, checkoutMode, payload: req.body });
    const claim = await claimCheckoutAttempt({ customerId, attemptKey, checkoutMode, requestHash });
    checkoutAttempt = claim.attempt;
    if (!claim.isNew && ["awaiting_payment", "paid"].includes(String(checkoutAttempt.status))) {
      return res.json({ already_prepared: true, already_paid: String(checkoutAttempt.status) === "paid", ...checkoutAttemptResponse(checkoutAttempt) });
    }

    const submittedBookingItems = Array.isArray(booking.booking_items) ? booking.booking_items : [];
    const submittedAddons = Array.isArray(booking.event_addons) ? booking.event_addons : [];
    const submittedStructuredServices = Array.isArray(booking.structured_services) ? booking.structured_services : [];
    const submittedSalesItems = Array.isArray(sale.order_items) ? sale.order_items : [];
    if (submittedBookingItems.some(item => Number(item?.package_id || 0) > 0)) {
      throw Object.assign(new Error("Packages must be booked through the package booking checkout."), { statusCode: 400 });
    }

    const physicalAddons = submittedAddons.filter(item => String(item?.item_type || "").toLowerCase() !== "event_service");
    const serviceAddons = submittedAddons.filter(item => String(item?.item_type || "").toLowerCase() === "event_service");
    const submittedInventoryLines = [...submittedBookingItems, ...physicalAddons];
    if (submittedInventoryLines.some(item => !Number.isInteger(Number(item?.inventory_id || 0)) || Number(item.inventory_id) <= 0 || !Number.isInteger(Number(item?.qty || 0)) || Number(item.qty) <= 0)) {
      throw Object.assign(new Error("One or more booking item quantities are invalid."), { statusCode: 400 });
    }
    const structuredServiceIds = submittedStructuredServices.map(item => Number(item?.service_id || 0));
    if (structuredServiceIds.some(id => !Number.isInteger(id) || id <= 0) || new Set(structuredServiceIds).size !== structuredServiceIds.length) {
      throw Object.assign(new Error("One or more service selections are invalid or duplicated."), { statusCode: 400 });
    }
    const serviceAddonIds = serviceAddons.map(item => Number(item?.service_id || item?.inventory_id || 0));
    const serviceAddonIdSet = new Set(serviceAddonIds);
    const primaryStructuredServices = submittedStructuredServices.filter(item => !serviceAddonIdSet.has(Number(item.service_id || 0)));
    const serviceAddonConfigurations = submittedStructuredServices.filter(item => serviceAddonIdSet.has(Number(item.service_id || 0)));
    const hasSubmittedBookingItems = submittedBookingItems.length > 0 || physicalAddons.length > 0 || serviceAddons.length > 0 || submittedStructuredServices.length > 0;
    const hasSubmittedSalesItems = submittedSalesItems.length > 0;
    if (!hasSubmittedBookingItems && !hasSubmittedSalesItems) {
      throw Object.assign(new Error("Your checkout has no eligible items."), { statusCode: 400 });
    }

    let startDate = "";
    let endDate = "";
    let eventStartTime = "";
    let trustedInventory = { bookingItems: [], eventAddons: [] };
    let trustedStructuredSelections = { services: [], total: 0 };
    let trustedServiceAddons = { items: [], total: 0 };
    let bookingSubtotal = 0;
    if (hasSubmittedBookingItems) {
      startDate = normalizeDateOnly(booking.event_date);
      endDate = normalizeDateOnly(booking.event_end_date) || startDate;
      eventStartTime = normalizeTimeOnly(booking.event_start_time);
      if (!startDate || !endDate || endDate < startDate || !eventStartTime || !String(booking.event_type || "").trim() || !String(booking.venue_address || "").trim()) {
        throw Object.assign(new Error("Complete the required event details."), { statusCode: 400 });
      }
      const eventStartError = validateEventStartDateTime(startDate, eventStartTime);
      if (eventStartError) throw Object.assign(new Error(eventStartError), { statusCode: 400 });
      const submittedCateringGuestCount = String(booking.guest_count ?? "").trim();
      booking.guest_count = await resolveTrustedBookingGuestCount({
        submittedGuestCount: submittedCateringGuestCount
      });
      trustedInventory = await buildTrustedBookingInventoryItems({
        packageId: null,
        bookingItems: submittedBookingItems,
        eventAddons: physicalAddons
      });
      if ([...trustedInventory.bookingItems, ...trustedInventory.eventAddons].some(item => item.item_type === "for_sale")) {
        throw Object.assign(new Error("Shop Items must be submitted in the Shop order portion of checkout."), { statusCode: 400 });
      }
      trustedStructuredSelections = await validateStructuredServiceSelections(
        primaryStructuredServices,
        [],
        String(booking.event_type || "").trim(),
        null,
        submittedCateringGuestCount
      );
      trustedServiceAddons = await validateTrustedServiceAddons(serviceAddons, {
        configurations: serviceAddonConfigurations,
        eventType: String(booking.event_type || "").trim(),
        guestCount: submittedCateringGuestCount
      });
      booking.guest_count = await resolveTrustedBookingGuestCount({
        submittedGuestCount: submittedCateringGuestCount,
        structuredServices: trustedStructuredSelections.services,
        serviceAddons: trustedServiceAddons.items
      });
      const inventorySubtotal = await calculateTrustedNonHostBookingAmount({
        packageId: null,
        bookingItems: trustedInventory.bookingItems,
        eventAddons: trustedInventory.eventAddons
      });
      bookingSubtotal = Number((inventorySubtotal + trustedStructuredSelections.total + trustedServiceAddons.total).toFixed(2));
      if (bookingSubtotal <= 0) throw Object.assign(new Error("The booking total is invalid."), { statusCode: 400 });
    }

    let trustedSales = { items: [], subtotal: 0 };
    if (hasSubmittedSalesItems) {
      const fulfillmentMethod = String(sale.fulfillment_method || "").toLowerCase();
      const fulfillmentDate = normalizeDateOnly(sale.fulfillment_date);
      const fulfillmentTime = normalizeTimeOnly(sale.fulfillment_time);
      if (!["pickup", "delivery"].includes(fulfillmentMethod) || !fulfillmentDate || !fulfillmentTime) {
        throw Object.assign(new Error("Complete the required Shop fulfillment details."), { statusCode: 400 });
      }
      sale.fulfillment_method = fulfillmentMethod;
      sale.fulfillment_date = fulfillmentDate;
      sale.fulfillment_time = fulfillmentTime;
      sale.delivery_address = fulfillmentMethod === "delivery" ? String(sale.delivery_address || "").trim() : "";
      if (fulfillmentMethod === "delivery" && !sale.delivery_address) {
        throw Object.assign(new Error("Enter the delivery address."), { statusCode: 400 });
      }
      trustedSales = await validateTrustedSalesItems(submittedSalesItems);
      if (trustedSales.subtotal <= 0) throw Object.assign(new Error("The Shop Items total is invalid."), { statusCode: 400 });
    }

    const paymentOption = hasSubmittedBookingItems
      ? normalizeBookingPaymentPlan(submittedPayment.option)
      : "full";
    let trustedPayment = calculateTrustedCheckoutPayment({
      bookingSubtotal,
      salesSubtotal: trustedSales.subtotal,
      paymentOption
    });
    const customerRows = await dbQuery("SELECT id, full_name, role FROM users WHERE id = ? AND role = 'customer' LIMIT 1", [customerId]);
    if (!customerRows.length) throw Object.assign(new Error("Invalid customer account."), { statusCode: 400 });

    if (Number(checkoutAttempt.checkout_group_id || 0) > 0) {
      const revalidated = await withDbTransaction(async connection => {
        const lockedAttempt = await readCheckoutAttemptForUpdate(connection, customerId, attemptKey);
        if (!lockedAttempt || Number(lockedAttempt.id) !== Number(checkoutAttempt.id)) throw checkoutReviewRequired("The prepared checkout is no longer available. Please review your checkout.");
        const groups = await transactionQuery(
          connection,
          `SELECT * FROM checkout_groups WHERE id = ? AND customer_id = ? LIMIT 1 FOR UPDATE`,
          [Number(checkoutAttempt.checkout_group_id), customerId]
        );
        if (!groups.length) throw checkoutReviewRequired("The prepared checkout records are no longer available. Please review your checkout.");
        const group = groups[0];
        let bookingValidation = null;
        let salesValidation = { items: [], subtotal: 0 };
        let bookingCode = null;
        let orderCode = null;
        if (Number(group.booking_id || 0) > 0) {
          bookingValidation = await revalidatePreparedBookingCheckout(connection, { bookingId: Number(group.booking_id), customerId });
          bookingCode = bookingValidation.booking.booking_code;
        }
        if (Number(group.sales_order_id || 0) > 0) {
          const orders = await transactionQuery(
            connection,
            "SELECT id, order_code, total_amount, amount_paid, payment_status, status FROM sales_orders WHERE id = ? AND customer_id = ? LIMIT 1 FOR UPDATE",
            [Number(group.sales_order_id), customerId]
          );
          if (!orders.length || Number(orders[0].amount_paid || 0) > 0 || !["unpaid", "awaiting_payment"].includes(String(orders[0].payment_status || "unpaid").toLowerCase())) throw checkoutReviewRequired("The prepared Shop order is no longer available. Please review your checkout.");
          const orderItems = await transactionQuery(connection, "SELECT inventory_id, variant_id, qty FROM sales_order_items WHERE order_id = ?", [orders[0].id]);
          try {
            salesValidation = await validateTrustedSalesItems(orderItems, connection, true);
          } catch {
            throw checkoutReviewRequired("Some Shop Items are no longer available. Please review your checkout.");
          }
          if (Math.abs(Number(salesValidation.subtotal) - Number(orders[0].total_amount || 0)) > 0.001) throw checkoutTotalChanged("Shop Item pricing changed. Please review your checkout before paying.");
          orderCode = orders[0].order_code;
        }
        const revalidatedBookingSubtotal = Number(bookingValidation?.trustedTotals.booking_subtotal || 0);
        const recalculatedPayment = calculateTrustedCheckoutPayment({
          bookingSubtotal: revalidatedBookingSubtotal,
          salesSubtotal: Number(salesValidation.subtotal || 0),
          paymentOption: group.payment_option
        });
        const comparisons = [
          [revalidatedBookingSubtotal, group.booking_subtotal],
          [salesValidation.subtotal, group.sales_subtotal],
          [recalculatedPayment.bookingPaymentRequired, group.booking_payment_required],
          [recalculatedPayment.salesPaymentRequired, group.sales_payment_required],
          [recalculatedPayment.paymentRequiredNow, group.payment_required_now],
          [recalculatedPayment.remainingBookingBalance, group.remaining_booking_balance]
        ];
        if (comparisons.some(([current, stored]) => Math.abs(Number(current || 0) - Number(stored || 0)) > 0.001)) throw checkoutTotalChanged("Checkout pricing changed. Please review your checkout before paying.");
        return { group, bookingValidation, salesValidation, recalculatedPayment, bookingCode, orderCode };
      });
      bookingSubtotal = Number(revalidated.bookingValidation?.trustedTotals.booking_subtotal || 0);
      trustedSales = revalidated.salesValidation;
      trustedPayment = revalidated.recalculatedPayment;
      preparedCheckout = {
        checkoutGroupId: Number(revalidated.group.id),
        checkoutCode: revalidated.group.checkout_code,
        bookingRecord: revalidated.group.booking_id ? { bookingId: Number(revalidated.group.booking_id), bookingCode: revalidated.bookingCode } : null,
        salesRecord: revalidated.group.sales_order_id ? { orderId: Number(revalidated.group.sales_order_id), orderCode: revalidated.orderCode } : null
      };
    } else preparedCheckout = await withDbTransaction(async connection => {
      const lockedAttempt = await readCheckoutAttemptForUpdate(connection, customerId, attemptKey);
      if (!lockedAttempt || Number(lockedAttempt.id) !== Number(checkoutAttempt.id)) throw new Error("Checkout attempt is unavailable.");
      if (lockedAttempt.checkout_group_id) throw Object.assign(new Error("Checkout records were already prepared."), { statusCode: 409, code: "CHECKOUT_PROCESSING" });
      const lockedCustomers = await transactionQuery(
        connection,
        "SELECT id, full_name, role FROM users WHERE id = ? AND role = 'customer' LIMIT 1 FOR UPDATE",
        [customerId]
      );
      if (!lockedCustomers.length) throw Object.assign(new Error("Invalid customer account."), { statusCode: 400 });
      const customer = lockedCustomers[0];
      if (hasSubmittedSalesItems) {
        const lockedSales = await validateTrustedSalesItems(submittedSalesItems, connection, true);
        if (Math.abs(Number(lockedSales.subtotal) - Number(trustedSales.subtotal)) > 0.001) {
          throw Object.assign(new Error("Shop Item pricing changed. Please review your checkout."), { statusCode: 409 });
        }
        trustedSales = lockedSales;
      }
      if (hasSubmittedBookingItems) {
        await validateBookingAvailabilityInTransaction(
          connection,
          [...trustedInventory.bookingItems, ...trustedInventory.eventAddons],
          startDate,
          endDate
        );
      }

      const checkoutCode = createCheckoutCode("CG");
      const groupResult = await transactionQuery(
        connection,
        `INSERT INTO checkout_groups
         (checkout_code, customer_id, booking_subtotal, sales_subtotal, booking_payment_required,
          sales_payment_required, payment_required_now, remaining_booking_balance, payment_option,
          payment_status, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_payment', 'pending')`,
        [checkoutCode, customer.id, bookingSubtotal, trustedSales.subtotal, trustedPayment.bookingPaymentRequired,
          trustedPayment.salesPaymentRequired, trustedPayment.paymentRequiredNow,
          trustedPayment.remainingBookingBalance, paymentOption]
      );
      const checkoutGroupId = groupResult.insertId;
      let bookingRecord = null;
      let salesRecord = null;
      if (hasSubmittedBookingItems) {
        bookingRecord = await createBookingInTransaction(connection, {
          customer,
          booking: { ...booking, event_date: startDate, event_end_date: endDate, event_start_time: eventStartTime, payment_option: paymentOption },
          trustedBookingItems: trustedInventory.bookingItems,
          trustedEventAddons: trustedInventory.eventAddons,
          trustedServiceAddons: trustedServiceAddons.items,
          trustedStructuredSelections,
          bookingSubtotal,
          payment: trustedPayment,
          checkoutGroupId
        });
      }
      if (hasSubmittedSalesItems) {
        salesRecord = await createSalesOrderInTransaction(connection, { customer, sale, trustedSales, checkoutGroupId });
      }
      await transactionQuery(
        connection,
        "UPDATE checkout_groups SET booking_id = ?, sales_order_id = ? WHERE id = ?",
        [bookingRecord?.bookingId || null, salesRecord?.orderId || null, checkoutGroupId]
      );
      const preparedResponse = {
        checkout_group_id: checkoutGroupId,
        checkout_code: checkoutCode,
        booking_id: bookingRecord?.bookingId || null,
        booking_code: bookingRecord?.bookingCode || null,
        sales_order_id: salesRecord?.orderId || null,
        order_code: salesRecord?.orderCode || null
      };
      await updateCheckoutAttempt(lockedAttempt.id, {
        status: "prepared",
        booking_id: bookingRecord?.bookingId || null,
        sales_order_id: salesRecord?.orderId || null,
        checkout_group_id: checkoutGroupId,
        trusted_totals_json: JSON.stringify({
          booking_subtotal: bookingSubtotal,
          sales_subtotal: trustedSales.subtotal,
          booking_payment_required: trustedPayment.bookingPaymentRequired,
          sales_payment_required: trustedPayment.salesPaymentRequired,
          payment_required_now: trustedPayment.paymentRequiredNow,
          remaining_booking_balance: trustedPayment.remainingBookingBalance
        }),
        response_json: JSON.stringify(preparedResponse)
      }, connection);
      return { checkoutGroupId, checkoutCode, bookingRecord, salesRecord };
    });

    try {
      const lineItems = [];
      if (trustedPayment.bookingPaymentRequired > 0) {
        lineItems.push({ currency: "PHP", amount: Math.round(trustedPayment.bookingPaymentRequired * 100), name: "Event Booking Payment", quantity: 1 });
      }
      if (trustedPayment.salesPaymentRequired > 0) {
        lineItems.push({ currency: "PHP", amount: Math.round(trustedPayment.salesPaymentRequired * 100), name: "Shop Items Payment", quantity: 1 });
      }
      paymongoCreated = await createPayMongoCheckoutSession({
        lineItems,
        description: `Yus Party Shop checkout ${preparedCheckout.checkoutCode}`,
        successUrl: `${process.env.APP_BASE_URL}/?payreturn=success&view=checkout&checkout_group_id=${preparedCheckout.checkoutGroupId}`,
        cancelUrl: `${process.env.APP_BASE_URL}/?payreturn=cancel&view=checkout&checkout_group_id=${preparedCheckout.checkoutGroupId}`,
        metadata: {
          payment_for: "combined_checkout",
          checkout_group_id: String(preparedCheckout.checkoutGroupId),
          checkout_code: preparedCheckout.checkoutCode,
          booking_id: String(preparedCheckout.bookingRecord?.bookingId || ""),
          sales_order_id: String(preparedCheckout.salesRecord?.orderId || ""),
          booking_payment_required: trustedPayment.bookingPaymentRequired.toFixed(2),
          sales_payment_required: trustedPayment.salesPaymentRequired.toFixed(2)
          ,checkout_attempt_key: checkoutAttempt.attempt_key
        }
      });
      await withDbTransaction(async connection => {
        const groups = await transactionQuery(connection, "SELECT id, payment_status FROM checkout_groups WHERE id = ? FOR UPDATE", [preparedCheckout.checkoutGroupId]);
        if (!groups.length || !["awaiting_payment", "failed"].includes(String(groups[0].payment_status))) throw new Error("Checkout group is no longer available.");
        await transactionQuery(connection, "UPDATE checkout_groups SET paymongo_checkout_id = ?, payment_status = 'awaiting_payment', status = 'pending' WHERE id = ?", [paymongoCreated.checkoutId, preparedCheckout.checkoutGroupId]);
        if (preparedCheckout.bookingRecord) await transactionQuery(connection, "UPDATE bookings SET paymongo_checkout_id = ? WHERE id = ?", [paymongoCreated.checkoutId, preparedCheckout.bookingRecord.bookingId]);
        if (preparedCheckout.salesRecord) await transactionQuery(connection, "UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ?", [paymongoCreated.checkoutId, preparedCheckout.salesRecord.orderId]);
        const finalResponse = {
          checkout_group_id: preparedCheckout.checkoutGroupId, checkout_code: preparedCheckout.checkoutCode,
          booking_id: preparedCheckout.bookingRecord?.bookingId || null, booking_code: preparedCheckout.bookingRecord?.bookingCode || null,
          sales_order_id: preparedCheckout.salesRecord?.orderId || null, order_code: preparedCheckout.salesRecord?.orderCode || null,
          checkout_url: paymongoCreated.checkoutUrl,
          trusted_totals: { booking_subtotal: bookingSubtotal, sales_subtotal: trustedSales.subtotal, booking_payment_required: trustedPayment.bookingPaymentRequired, sales_payment_required: trustedPayment.salesPaymentRequired, payment_required_now: trustedPayment.paymentRequiredNow, remaining_booking_balance: trustedPayment.remainingBookingBalance }
        };
        await updateCheckoutAttempt(checkoutAttempt.id, { status: "awaiting_payment", paymongo_checkout_id: paymongoCreated.checkoutId, checkout_url: paymongoCreated.checkoutUrl, trusted_totals_json: JSON.stringify(finalResponse.trusted_totals), response_json: JSON.stringify(finalResponse) }, connection);
      });
      return res.json({
        checkout_group_id: preparedCheckout.checkoutGroupId,
        checkout_code: preparedCheckout.checkoutCode,
        booking_id: preparedCheckout.bookingRecord?.bookingId || null,
        booking_code: preparedCheckout.bookingRecord?.bookingCode || null,
        sales_order_id: preparedCheckout.salesRecord?.orderId || null,
        order_code: preparedCheckout.salesRecord?.orderCode || null,
        checkout_url: paymongoCreated.checkoutUrl,
        trusted_totals: {
          booking_subtotal: bookingSubtotal,
          sales_subtotal: trustedSales.subtotal,
          booking_payment_required: trustedPayment.bookingPaymentRequired,
          sales_payment_required: trustedPayment.salesPaymentRequired,
          payment_required_now: trustedPayment.paymentRequiredNow,
          remaining_booking_balance: trustedPayment.remainingBookingBalance
        }
      });
    } catch (paymentError) {
      if (!paymongoCreated) {
        await dbQuery(
          "UPDATE checkout_groups SET payment_status = 'failed', status = 'failed' WHERE id = ? AND payment_status = 'awaiting_payment'",
          [preparedCheckout.checkoutGroupId]
        ).catch(updateError => console.error("Combined checkout failure status update failed:", updateError));
        await markCheckoutAttemptFailed(checkoutAttempt?.id, paymentError);
      } else {
        const recoveryResponse = {
          checkout_group_id: preparedCheckout.checkoutGroupId,
          checkout_code: preparedCheckout.checkoutCode,
          booking_id: preparedCheckout.bookingRecord?.bookingId || null,
          booking_code: preparedCheckout.bookingRecord?.bookingCode || null,
          sales_order_id: preparedCheckout.salesRecord?.orderId || null,
          order_code: preparedCheckout.salesRecord?.orderCode || null,
          checkout_url: paymongoCreated.checkoutUrl,
          trusted_totals: { booking_subtotal: bookingSubtotal, sales_subtotal: trustedSales.subtotal, booking_payment_required: trustedPayment.bookingPaymentRequired, sales_payment_required: trustedPayment.salesPaymentRequired, payment_required_now: trustedPayment.paymentRequiredNow, remaining_booking_balance: trustedPayment.remainingBookingBalance }
        };
        await dbQuery("UPDATE checkout_groups SET paymongo_checkout_id = ?, payment_status = 'awaiting_payment', status = 'pending' WHERE id = ?", [paymongoCreated.checkoutId, preparedCheckout.checkoutGroupId]).catch(() => {});
        await updateCheckoutAttempt(checkoutAttempt?.id, { status: "awaiting_payment", paymongo_checkout_id: paymongoCreated.checkoutId, checkout_url: paymongoCreated.checkoutUrl, trusted_totals_json: JSON.stringify(recoveryResponse.trusted_totals), response_json: JSON.stringify(recoveryResponse), last_error: String(paymentError.message || paymentError).slice(0, 2000) }).catch(() => {});
        console.error("Combined PayMongo persistence failed after session creation:", { checkoutGroupId: preparedCheckout.checkoutGroupId, checkoutId: paymongoCreated.checkoutId, attemptId: checkoutAttempt?.id });
      }
      console.error("Combined PayMongo checkout error:", paymentError.response?.data || paymentError.message || paymentError);
      return res.status(503).json({
        retryable: true,
        message: "Payment checkout could not be started. Please try again.",
        checkout_group_id: preparedCheckout.checkoutGroupId,
        checkout_code: preparedCheckout.checkoutCode,
        booking_id: preparedCheckout.bookingRecord?.bookingId || null,
        sales_order_id: preparedCheckout.salesRecord?.orderId || null
      });
    }
  } catch (error) {
    const responseError = checkoutAttempt?.checkout_group_id && error.statusCode && error.statusCode < 500 && !error.code
      ? checkoutReviewRequired()
      : error;
    if (!paymongoCreated) await markCheckoutAttemptFailed(checkoutAttempt?.id, responseError);
    console.error("Combined checkout preparation failed:", error);
    return checkoutAttemptHttpError(res, responseError);
  }
});

app.get("/api/combined-checkout/:id/status", requireCustomer, async (req, res) => {  try {
    await checkoutGroupStorageReady;
    if (checkoutGroupStorageError) throw checkoutGroupStorageError;
    const checkoutGroupId = Number(req.params.id || 0);
    const customerId = Number(req.authUser.id);
      if (!Number.isInteger(checkoutGroupId) || checkoutGroupId <= 0) {
        return res.status(400).json({
          message: "Invalid checkout reference."
        });
      }
    const rows = await dbQuery(
      `SELECT cg.id, cg.checkout_code, cg.booking_id, cg.sales_order_id,
              cg.booking_subtotal, cg.sales_subtotal, cg.booking_payment_required,
              cg.sales_payment_required, cg.payment_required_now,
              cg.remaining_booking_balance, cg.payment_status, cg.status,
              b.booking_code, so.order_code
       FROM checkout_groups AS cg
       LEFT JOIN bookings AS b ON b.id = cg.booking_id
       LEFT JOIN sales_orders AS so ON so.id = cg.sales_order_id
       WHERE cg.id = ? AND cg.customer_id = ?
       LIMIT 1`,
      [checkoutGroupId, customerId]
    );
    if (!rows.length) return res.status(404).json({ message: "Checkout not found." });
    const checkout = rows[0];
    return res.json({
      checkout_group_id: checkout.id,
      checkout_code: checkout.checkout_code,
      booking_id: checkout.booking_id,
      booking_code: checkout.booking_code,
      sales_order_id: checkout.sales_order_id,
      order_code: checkout.order_code,
      payment_status: checkout.payment_status,
      status: checkout.status,
      paid: String(checkout.payment_status || "").toLowerCase() === "paid",
      trusted_totals: {
        booking_subtotal: Number(checkout.booking_subtotal || 0),
        sales_subtotal: Number(checkout.sales_subtotal || 0),
        booking_payment_required: Number(checkout.booking_payment_required || 0),
        sales_payment_required: Number(checkout.sales_payment_required || 0),
        payment_required_now: Number(checkout.payment_required_now || 0),
        remaining_booking_balance: Number(checkout.remaining_booking_balance || 0)
      }
    });
  } catch (error) {
    console.error("Combined checkout status lookup failed:", error);
    return res.status(500).json({ message: "Unable to verify checkout right now." });
  }
});

app.post("/api/sales-orders", requireCustomer, async (req, res) => {
  let checkoutAttempt = null;
  try {
    await Promise.all([checkoutGroupStorageReady, checkoutAttemptStorageReady]);
    if (checkoutGroupStorageError) throw checkoutGroupStorageError;
    const customerId = Number(req.authUser.id);    
    const fulfillmentMethod = String(req.body?.fulfillment_method || "");
    const fulfillmentDate = normalizeDateOnly(req.body?.pickup_date || req.body?.fulfillment_date);
    const fulfillmentTime = normalizeTimeOnly(req.body?.pickup_time || req.body?.fulfillment_time);
    if (!customerId || !["pickup", "delivery"].includes(fulfillmentMethod) || !fulfillmentDate || !fulfillmentTime) {
      throw Object.assign(new Error("Complete the required Shop order details."), { statusCode: 400 });
    }
    const deliveryAddress = fulfillmentMethod === "delivery" ? String(req.body?.delivery_address || "").trim() : "";
    if (fulfillmentMethod === "delivery" && !deliveryAddress) {
      throw Object.assign(new Error("Enter the delivery address."), { statusCode: 400 });
    }
    const agreedTerms = [true, 1, "1", "true"].includes(req.body?.agreed_terms);
    if (!agreedTerms) {
      throw Object.assign(new Error("You must accept the order, fulfillment, and payment terms."), { statusCode: 400 });
    }
    const attemptKey = normalizeCheckoutAttemptKey(req.body?.checkout_attempt_key);
    const requestHash = buildCheckoutRequestHash({ customerId, checkoutMode: "sale", payload: req.body });
    const claim = await claimCheckoutAttempt({ customerId, attemptKey, checkoutMode: "sale", requestHash });
    checkoutAttempt = claim.attempt;
    if (!claim.isNew && checkoutAttempt.sales_order_id) {
      const response = checkoutAttemptResponse(checkoutAttempt);
      const reusedStatus = String(checkoutAttempt.status) === "paid"
        ? "paid"
        : checkoutAttempt.checkout_url ? "awaiting_payment" : "prepared";
      await updateCheckoutAttempt(checkoutAttempt.id, { status: reusedStatus });
      return res.json({ success: true, already_prepared: true, already_paid: reusedStatus === "paid", completed: reusedStatus === "paid", order_id: response.sales_order_id, ...response });
    }
    if (!claim.isNew && ["awaiting_payment", "paid"].includes(String(checkoutAttempt.status))) {
      return res.json({ success: true, already_prepared: true, already_paid: String(checkoutAttempt.status) === "paid", ...checkoutAttemptResponse(checkoutAttempt) });
    }
    const result = await withDbTransaction(async connection => {
      const lockedAttempt = await readCheckoutAttemptForUpdate(connection, customerId, attemptKey);
      if (!lockedAttempt || Number(lockedAttempt.id) !== Number(checkoutAttempt.id)) throw new Error("Checkout attempt is unavailable.");
      if (lockedAttempt.sales_order_id) return { existing: true, response: checkoutAttemptResponse(lockedAttempt) };
      const customers = await transactionQuery(connection, "SELECT id, full_name, role FROM users WHERE id = ? AND role = 'customer' LIMIT 1 FOR UPDATE", [customerId]);
      if (!customers.length) throw Object.assign(new Error("Invalid customer account."), { statusCode: 400 });
      const trustedSales = await validateTrustedSalesItems(req.body?.order_items, connection, true);
      if (trustedSales.subtotal <= 0) throw Object.assign(new Error("The Shop Items total is invalid."), { statusCode: 400 });
      const order = await createSalesOrderInTransaction(connection, {
        customer: customers[0],
        sale: {
          fulfillment_method: fulfillmentMethod,
          fulfillment_date: fulfillmentDate,
          fulfillment_time: fulfillmentTime,
          delivery_address: deliveryAddress,
          notes: String(req.body?.notes || "").trim()
        },
        trustedSales
      });
      const trustedTotals = { booking_subtotal: 0, booking_payment_required: 0, sales_subtotal: trustedSales.subtotal, sales_payment_required: trustedSales.subtotal, payment_required_now: trustedSales.subtotal, remaining_booking_balance: 0 };
      const response = { success: true, order_id: order.orderId, sales_order_id: order.orderId, order_code: order.orderCode, total_amount: trustedSales.subtotal, trusted_totals: trustedTotals };
      await updateCheckoutAttempt(lockedAttempt.id, { status: "prepared", sales_order_id: order.orderId, trusted_totals_json: JSON.stringify(trustedTotals), response_json: JSON.stringify(response) }, connection);
      return { ...order, total: trustedSales.subtotal, trustedTotals };
    });
    if (result.existing) return res.json({ success: true, already_prepared: true, ...result.response });
    return res.json({ success: true, order_id: result.orderId, sales_order_id: result.orderId, order_code: result.orderCode, total_amount: result.total, trusted_totals: result.trustedTotals });
  } catch (error) {
    await markCheckoutAttemptFailed(checkoutAttempt?.id, error);
    return checkoutAttemptHttpError(res, error);
  }
});

app.post("/api/paymongo/sales-checkout", requireCustomer, async (req, res) => {
  let attempt = null;
  let paymongoCreated = null;
  try {
    const salesOrderId = Number(req.body?.sales_order_id || req.body?.order_id || 0);
    const customerId = Number(req.authUser.id);
    if (!salesOrderId) return res.status(400).json({ message: "order_id is required." });
    const attemptKey = normalizeCheckoutAttemptKey(req.body?.checkout_attempt_key);
   const rows = await dbQuery(
  `SELECT
     id,
     order_code,
     customer_id,
     customer_name,
     total_amount,
     payment_status,
     status
   FROM sales_orders
   WHERE id = ?
     AND customer_id = ?
   LIMIT 1`,
  [salesOrderId, customerId]
);
    if (!rows.length) return res.status(404).json({ message: "Sales Order not found." });
    const order = rows[0];
    attempt = await withDbTransaction(async connection => {
      const locked = await readCheckoutAttemptForUpdate(connection, customerId, attemptKey);
      if (!locked || Number(locked.sales_order_id || 0) !== salesOrderId || String(locked.checkout_mode) !== "sale") throw Object.assign(new Error("Checkout attempt does not match this Sales Order."), { statusCode: 409, code: "CHECKOUT_ATTEMPT_MISMATCH" });
      if (["paid", "awaiting_payment"].includes(String(locked.status)) && (String(locked.status) === "paid" || locked.checkout_url)) return locked;
      if (String(locked.status) === "processing") throw Object.assign(new Error("This checkout is already being processed. Please wait a moment."), { statusCode: 409, code: "CHECKOUT_PROCESSING" });
      await transactionQuery(connection, "UPDATE checkout_attempts SET status = 'processing', last_error = NULL WHERE id = ?", [locked.id]);
      return { ...locked, status: "processing" };
    });
    if (String(attempt.status) === "paid" || String(order.payment_status || "").toLowerCase() === "paid") return res.json({ already_paid: true, completed: true, ...checkoutAttemptResponse(attempt) });
    if (String(attempt.status) === "awaiting_payment" && attempt.checkout_url) return res.json(checkoutAttemptResponse(attempt));
    const orderItems = await dbQuery(
      "SELECT inventory_id, variant_id, qty FROM sales_order_items WHERE order_id = ?",
      [order.id]
    );
    const trustedSales = await validateTrustedSalesItems(orderItems);
    if (Math.abs(Number(trustedSales.subtotal) - Number(order.total_amount || 0)) > 0.001) {
      throw Object.assign(new Error("Shop Item pricing changed. Please review your order."), { statusCode: 409, code: "CHECKOUT_TOTAL_CHANGED" });
    }
    paymongoCreated = await createPayMongoCheckoutSession({
      lineItems: [{ currency: "PHP", amount: Math.round(Number(order.total_amount || 0) * 100), name: `Shop Items Payment - ${order.order_code}`, quantity: 1 }],
      description: `Shop Items payment for ${order.customer_name}`,
      successUrl: `${process.env.APP_BASE_URL}/?payreturn=success&view=checkout&sales_order_id=${order.id}`,
      cancelUrl: `${process.env.APP_BASE_URL}/?payreturn=cancel&view=checkout&sales_order_id=${order.id}`,
      metadata: { payment_for: "sales_order", sales_order_id: String(order.id), order_code: order.order_code, checkout_attempt_key: attempt.attempt_key }
    });
    const trustedTotals = parseCheckoutAttemptJson(attempt.trusted_totals_json, { booking_subtotal: 0, booking_payment_required: 0, sales_subtotal: Number(order.total_amount || 0), sales_payment_required: Number(order.total_amount || 0), payment_required_now: Number(order.total_amount || 0), remaining_booking_balance: 0 });
    const response = { sales_order_id: order.id, order_code: order.order_code, checkout_url: paymongoCreated.checkoutUrl, checkout_id: paymongoCreated.checkoutId, trusted_totals: trustedTotals };
    await withDbTransaction(async connection => {
      await transactionQuery(connection, "UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?", [paymongoCreated.checkoutId, order.id, customerId]);
      await updateCheckoutAttempt(attempt.id, { status: "awaiting_payment", paymongo_checkout_id: paymongoCreated.checkoutId, checkout_url: paymongoCreated.checkoutUrl, trusted_totals_json: JSON.stringify(trustedTotals), response_json: JSON.stringify(response) }, connection);
    });
    return res.json(response);
  } catch (error) {
    if (attempt && !paymongoCreated) await markCheckoutAttemptFailed(attempt.id, error);
    if (paymongoCreated) {
      const recoveryTotals = parseCheckoutAttemptJson(attempt?.trusted_totals_json, {});
      const recoveryResponse = { sales_order_id: Number(req.body?.sales_order_id || req.body?.order_id || 0), checkout_url: paymongoCreated.checkoutUrl, checkout_id: paymongoCreated.checkoutId, trusted_totals: recoveryTotals };
      await dbQuery("UPDATE sales_orders SET paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?", [paymongoCreated.checkoutId, recoveryResponse.sales_order_id, Number(req.authUser.id)]).catch(() => {});
      await updateCheckoutAttempt(attempt?.id, { status: "awaiting_payment", paymongo_checkout_id: paymongoCreated.checkoutId, checkout_url: paymongoCreated.checkoutUrl, response_json: JSON.stringify(recoveryResponse), last_error: String(error.message || error).slice(0, 2000) }).catch(() => {});
      console.error("PayMongo sales persistence failed after session creation:", { salesOrderId: req.body?.order_id, checkoutId: paymongoCreated.checkoutId, attemptId: attempt?.id, message: error.message });
    }
    else console.error("Sales PayMongo checkout error:", error.response?.data || error.message || error);
    return checkoutAttemptHttpError(res, error);
  }
});
/*
 * GET /api/check-availability
 * Pre-checkout availability check for physical package items and event add-ons.
 * Called by the customer UI before initiating payment.
 * Query params: event_date, event_end_date (optional)
 * Body (POST-style via GET query string or POST body): inventory_ids (comma-separated or JSON array)
 *
 * Accepts POST so the client can send a JSON body with the full item list.
 */
app.post("/api/check-availability", async (req, res) => {
  try {
    const {
      event_date,
      event_end_date,
      items // array of { inventory_id, qty, item_name }
    } = req.body || {};

    const startDate = normalizeDateOnly(event_date);
    if (!startDate) {
      return res.status(400).json({ available: false, message: "event_date is required." });
    }

    const endDate = normalizeDateOnly(event_end_date) || startDate;
    const submittedItems = Array.isArray(items) ? items : [];
    const checkItems = Array.from(submittedItems.reduce((map, item) => {
      const id = Number(item.inventory_id);
      if (!id) return map;
      const current = map.get(id);
      if (current) current.qty += Math.max(1, Number(item.qty || 1));
      else map.set(id, { ...item, inventory_id: id, qty: Math.max(1, Number(item.qty || 1)) });
      return map;
    }, new Map()).values());

    if (!checkItems.length) {
      return res.json({ available: true, message: "No items to check." });
    }

    const inventoryIds = checkItems
      .map(it => Number(it.inventory_id))
      .filter(id => id > 0);

    if (!inventoryIds.length) {
      return res.json({ available: true, message: "No valid inventory IDs." });
    }

    // Current stock from inventory
    const stockRows = await dbQuery(
      `SELECT id, item_name, quantity, item_type FROM inventory WHERE id IN (?)`,
      [inventoryIds]
    );

    const stockMap = {};
    for (const row of stockRows || []) {
      stockMap[Number(row.id)] = {
        item_name: row.item_name,
        quantity: Number(row.quantity || 0),
        item_type: row.item_type || ""
      };
    }

    // Units already reserved by active bookings overlapping the event dates.
    const reservedRows = await dbQuery(
      `SELECT bi.inventory_id, SUM(bi.qty) AS reserved_qty
       FROM booking_items bi
       JOIN bookings b ON bi.booking_id = b.id
       WHERE b.status NOT IN ('awaiting_payment', 'cancelled')
         AND bi.inventory_id IN (?)
         AND (
           DATE(b.event_date) <= ? AND DATE(COALESCE(b.event_end_date, b.event_date)) >= ?
         )
       GROUP BY bi.inventory_id`,
      [inventoryIds, endDate, startDate]
    );

    const pendingReservedMap = {};
    for (const row of reservedRows || []) {
      pendingReservedMap[Number(row.inventory_id)] = Number(row.reserved_qty || 0);
    }

    const blockedItems = [];

    for (const it of checkItems) {
      const inventoryId = Number(it.inventory_id);
      const neededQty = Math.max(1, Number(it.qty || 1));
      const stock = stockMap[inventoryId];

      if (!stock) {
        blockedItems.push({
          inventory_id: inventoryId,
          item_name: it.item_name || "Unknown item",
          reason: "Item not found in catalog."
        });
        continue;
      }

      const pendingReserved = stock.item_type === "for_sale" ? 0 : pendingReservedMap[inventoryId] || 0;
      const effectiveAvailable = stock.quantity - pendingReserved;

      if (effectiveAvailable < neededQty) {
        blockedItems.push({
          inventory_id: inventoryId,
          item_name: stock.item_name,
          reason: effectiveAvailable <= 0
            ? `${stock.item_name} is fully booked on the selected date(s).`
            : `Only ${effectiveAvailable} unit(s) of "${stock.item_name}" are available for the selected date(s), but ${neededQty} was requested.`
        });
      }
    }

    if (blockedItems.length) {
      return res.status(409).json({
        available: false,
        message: "Some selected items are unavailable for the chosen date(s).",
        blocked_items: blockedItems
      });
    }

    return res.json({
      available: true,
      message: "All selected items are available."
    });
  } catch (error) {
    console.error("Check availability error:", error);
    return res.status(500).json({
      available: false,
      message: "Availability check failed.",
      error: error.message
    });
  }
});

app.post("/api/paymongo/checkout", requireCustomer, async (req, res) => {
  const bookingId = Number(req.body?.booking_id || 0);
  const customerId = Number(req.authUser.id);
  const paymentType = String(req.body?.payment_type || "downpayment").trim().toLowerCase();
  let attempt = null;
  let paymongoCreated = null;
  let preparedValidation = null;
  try {
    if (!bookingId) throw Object.assign(new Error("Valid booking id is required."), { statusCode: 400 });
    if (!["downpayment", "remaining_balance"].includes(paymentType)) throw Object.assign(new Error("Invalid payment type."), { statusCode: 400 });
    const rows = await dbQuery(
      `SELECT id, booking_code, customer_id, customer_name, subtotal, downpayment_required,
              amount_paid, balance, payment_status
       FROM bookings WHERE id = ? AND customer_id = ? LIMIT 1`,
      [bookingId, customerId]
    );
    if (!rows.length) throw Object.assign(new Error("Booking not found."), { statusCode: 404 });
    const booking = rows[0];
    let subtotal = Number(booking.subtotal || 0);
    const amountPaid = Number(booking.amount_paid || 0);
    let remainingBalance = Math.max(subtotal - amountPaid, 0);
    let amountToPay = paymentType === "remaining_balance"
      ? remainingBalance
      : Math.min(Math.max(Number(booking.downpayment_required || 0) - amountPaid, 0), remainingBalance);

    if (paymentType === "downpayment") {
      const attemptKey = normalizeCheckoutAttemptKey(req.body?.checkout_attempt_key);
      attempt = await withDbTransaction(async connection => {
        const locked = await readCheckoutAttemptForUpdate(connection, customerId, attemptKey);
        if (!locked || Number(locked.booking_id || 0) !== bookingId || String(locked.checkout_mode) !== "booking") {
          throw Object.assign(new Error("Checkout attempt does not match this booking."), { statusCode: 409, code: "CHECKOUT_ATTEMPT_MISMATCH" });
        }
        if (String(locked.status) === "paid") return locked;
        if (String(locked.status) === "awaiting_payment" && locked.checkout_url) return locked;
        if (String(locked.status) === "processing") throw Object.assign(new Error("This checkout is already being processed. Please wait a moment."), { statusCode: 409, code: "CHECKOUT_PROCESSING" });
        await transactionQuery(connection, "UPDATE checkout_attempts SET status = 'processing', last_error = NULL WHERE id = ?", [locked.id]);
        return { ...locked, status: "processing" };
      });
      if (String(attempt.status) === "paid") return res.json({ already_paid: true, completed: true, ...checkoutAttemptResponse(attempt) });
      if (String(attempt.status) === "awaiting_payment" && attempt.checkout_url) return res.json(checkoutAttemptResponse(attempt));
      preparedValidation = await withDbTransaction(connection => revalidatePreparedBookingCheckout(connection, { bookingId, customerId }));
      subtotal = preparedValidation.trustedTotals.booking_subtotal;
      amountToPay = preparedValidation.trustedTotals.booking_payment_required;
      remainingBalance = subtotal;
    }
    if (remainingBalance <= 0) throw Object.assign(new Error("This booking is already fully paid."), { statusCode: 409 });
    if (amountToPay <= 0) throw Object.assign(new Error("The required down payment has already been completed."), { statusCode: 409 });

    const trustedTotals = preparedValidation
      ? preparedValidation.trustedTotals
      : attempt
        ? parseCheckoutAttemptJson(attempt.trusted_totals_json, {})
      : { booking_subtotal: subtotal, booking_payment_required: amountToPay, sales_subtotal: 0, sales_payment_required: 0, payment_required_now: amountToPay, remaining_booking_balance: Number((remainingBalance - amountToPay).toFixed(2)) };
    paymongoCreated = await createPayMongoCheckoutSession({
      lineItems: [{ currency: "PHP", amount: Math.round(amountToPay * 100), name: paymentType === "remaining_balance" ? `Remaining balance for ${booking.booking_code}` : `Booking payment for ${booking.booking_code}`, quantity: 1 }],
      description: paymentType === "remaining_balance" ? `Remaining balance payment for ${booking.customer_name}` : `Required booking payment for ${booking.customer_name}`,
      successUrl: `${process.env.APP_BASE_URL}/?payreturn=success&view=checkout&booking_id=${booking.id}`,
      cancelUrl: `${process.env.APP_BASE_URL}/?payreturn=cancel&view=checkout&booking_id=${booking.id}`,
      metadata: { payment_for: "booking", booking_id: String(booking.id), booking_code: booking.booking_code, payment_type: paymentType, amount_to_pay: String(amountToPay), checkout_attempt_key: attempt?.attempt_key || "" }
    });
    await withDbTransaction(async connection => {
      await transactionQuery(connection, "UPDATE bookings SET payment_method = 'gcash', paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?", [paymongoCreated.checkoutId, booking.id, customerId]);
      if (attempt) {
        const response = { booking_id: booking.id, booking_code: booking.booking_code, checkout_url: paymongoCreated.checkoutUrl, checkout_id: paymongoCreated.checkoutId, trusted_totals: trustedTotals };
        await updateCheckoutAttempt(attempt.id, { status: "awaiting_payment", paymongo_checkout_id: paymongoCreated.checkoutId, checkout_url: paymongoCreated.checkoutUrl, response_json: JSON.stringify(response), trusted_totals_json: JSON.stringify(trustedTotals) }, connection);
      }
    });
    return res.json({ booking_id: booking.id, booking_code: booking.booking_code, checkout_url: paymongoCreated.checkoutUrl, checkout_id: paymongoCreated.checkoutId, trusted_totals: trustedTotals });
  } catch (error) {
    if (attempt && !paymongoCreated) await markCheckoutAttemptFailed(attempt.id, error);
    if (paymongoCreated) {
      const recoveryTotals = parseCheckoutAttemptJson(attempt?.trusted_totals_json, {});
      const recoveryResponse = { booking_id: bookingId, checkout_url: paymongoCreated.checkoutUrl, checkout_id: paymongoCreated.checkoutId, trusted_totals: recoveryTotals };
      await dbQuery("UPDATE bookings SET payment_method = 'gcash', paymongo_checkout_id = ? WHERE id = ? AND customer_id = ?", [paymongoCreated.checkoutId, bookingId, customerId]).catch(() => {});
      await updateCheckoutAttempt(attempt?.id, { status: "awaiting_payment", paymongo_checkout_id: paymongoCreated.checkoutId, checkout_url: paymongoCreated.checkoutUrl, response_json: JSON.stringify(recoveryResponse), last_error: String(error.message || error).slice(0, 2000) }).catch(() => {});
      console.error("PayMongo booking persistence failed after session creation:", { bookingId, checkoutId: paymongoCreated.checkoutId, attemptId: attempt?.id, message: error.message });
    }
    else console.error("PayMongo checkout error:", error.response?.data || error.message || error);
    return checkoutAttemptHttpError(res, error);
  }
});

app.post("/api/paymongo/webhook", async (req, res) => {
  if (!process.env.PAYMONGO_WEBHOOK_SECRET) {
    console.error(
      "PAYMONGO_WEBHOOK_SECRET is missing from .env"
    );

    return res.status(500).json({
      message: "Webhook verification is not configured."
    });
  }

  if (!verifyPayMongoWebhookSignature(req)) {
    return res.status(401).json({
      message: "Invalid PayMongo webhook signature."
    });
  }

  let claimedEventKey = null;

  try {
    const event = req.body?.data;
    const eventType = event?.attributes?.type;

    if (!eventType) {
      return res.status(400).json({ message: "Invalid PayMongo webhook payload" });
    }

    if (eventType !== "checkout_session.payment.paid") {
      return res.status(200).json({ message: "ignored" });
    }

    const paymentData = event?.attributes?.data || {};
    const sessionAttributes = paymentData?.attributes || {};
    const payments = Array.isArray(sessionAttributes?.payments)
      ? sessionAttributes.payments
      : [];

    const firstPayment = payments[0] || {};
    const firstPaymentAttrs = firstPayment?.attributes || {};

    const paymentMetadata =
      firstPaymentAttrs?.metadata ||
      sessionAttributes?.metadata ||
      {};

    const checkoutSessionId = paymentData?.id || null;

    const bookingIdFromMetadata = paymentMetadata?.booking_id
      ? Number(paymentMetadata.booking_id)
      : null;

    const salesOrderIdFromMetadata = paymentMetadata?.sales_order_id
      ? Number(paymentMetadata.sales_order_id)
      : null;

    const checkoutGroupIdFromMetadata = paymentMetadata?.checkout_group_id
      ? Number(paymentMetadata.checkout_group_id)
      : null;

    const paymongoPaymentId = firstPayment?.id || null;
    const paidAmount = Number(firstPaymentAttrs?.amount || 0) / 100;

    const eventKey = getPayMongoWebhookEventKey({
      event,
      eventType,
      paymentId: paymongoPaymentId,
      checkoutSessionId,
      rawBody: req.rawBody
    });
    if (!eventKey) {
      return res.status(400).json({ message: "Unable to identify PayMongo webhook event." });
    }

    const claim = await claimPayMongoWebhookEvent({
      eventKey,
      eventType,
      paymentId: paymongoPaymentId,
      checkoutSessionId
    });
    if (!claim.claimed && claim.state === "processed") {
      return res.status(200).json({ message: "Webhook event already processed." });
    }
    if (!claim.claimed && claim.state === "processing") {
      res.set("Retry-After", "5");
      return res.status(503).json({ message: "Webhook event is already processing." });
    }
    claimedEventKey = eventKey;

    if (paymentMetadata?.payment_for === "combined_checkout") {
      await finalizeCombinedCheckoutPayment({
        checkoutGroupId: checkoutGroupIdFromMetadata,
        checkoutSessionId,
        paymongoPaymentId,
        paidAmount
      });
      await markPayMongoWebhookProcessed(claimedEventKey);
      return res.status(200).json({ message: "Combined checkout payment processed." });
    }

    /*
      SALES ORDER PAYMENT FLOW
    */
    if (
      paymentMetadata?.payment_for === "sales_order" ||
      salesOrderIdFromMetadata
    ) {
      await finalizeSalesOrderPayment({
        salesOrderId: salesOrderIdFromMetadata,
        paymongoPaymentId,
        paidAmount
      });

      await markPayMongoWebhookProcessed(claimedEventKey);
      return res.status(200).json({
        message: "Sales order payment processed."
      });
    }

    /*
      BOOKING PAYMENT FLOW
    */
    await finalizeBookingPayment({
      bookingId: bookingIdFromMetadata,
      checkoutSessionId,
      paymongoPaymentId,
      paidAmount,
      paymentType: paymentMetadata?.payment_type || "downpayment"
    });
    await markPayMongoWebhookProcessed(claimedEventKey);
    return res.status(200).json({ message: "Booking payment processed." });

  } catch (error) {
    if (claimedEventKey) {
      try {
        await releasePayMongoWebhookEvent(claimedEventKey);
      } catch (cleanupError) {
        console.error("PayMongo webhook claim cleanup failed:", {
          code: cleanupError?.code,
          message: cleanupError?.message
        });
      }
    }

    console.error("PayMongo webhook processing failed:", {
      code: error?.code,
      message: error?.message
    });

    return res.status(500).json({
      message: "Webhook processing failed."
    });
  }
});

app.get("/api/inventory", async (req, res) => {
  try {
    const columnRows = await dbQuery("SHOW COLUMNS FROM inventory");
    const columns = new Set((columnRows || []).map(row => row.Field));
    const optional = (column, fallback, alias = column) =>
      columns.has(column) ? column : `${fallback} AS ${alias}`;

    const items = await dbQuery(
      `SELECT
        id,
        item_name,
        category,
        description,
        quantity,
        ${optional("base_quantity", "quantity", "base_quantity")},
        ${optional("low_stock_threshold", "10", "low_stock_threshold")},
        ${optional("damaged_quantity", "0", "damaged_quantity")},
        ${optional("lost_quantity", "0", "lost_quantity")},
        ${optional("is_visible", "1", "is_visible")},
        COALESCE((
          SELECT SUM(
            GREATEST(
              0,
              COALESCE(bi.qty, 0)
              - COALESCE(bi.qty_returned, 0)
              - COALESCE(bi.qty_damaged, 0)
              - COALESCE(bi.qty_lost, 0)
            )
          )
          FROM booking_items bi
          JOIN bookings b ON b.id = bi.booking_id
          WHERE bi.inventory_id = inventory.id
            AND LOWER(COALESCE(b.status, '')) NOT IN ('awaiting_payment', 'cancelled', 'canceled', 'completed')
        ), 0) AS reserved_quantity,
        COALESCE((
          SELECT SUM(COALESCE(bi.qty_damaged, 0) + COALESCE(bi.qty_lost, 0))
          FROM booking_items bi
          WHERE bi.inventory_id = inventory.id
        ), 0) AS damaged_lost_qty,
        price,
        price_unit,
        item_type,
        COALESCE(is_customizable, 0) AS is_customizable,
        COALESCE(customization_note, '') AS customization_note,
        image,
        status,
        created_at
       FROM inventory
       ORDER BY id DESC`
    );

    if (!items.length) return res.json([]);

    const ids = items.map(item => item.id);
    const variants = await dbQuery(
      `SELECT
        id,
        inventory_id,
        color,
        size,
        quantity,
        price_adjustment,
        image,
        status
       FROM inventory_variants
       WHERE inventory_id IN (?)
       ORDER BY id ASC`,
      [ids]
    );

    const variantsByInventory = {};
    (variants || []).forEach(variant => {
      const inventoryId = Number(variant.inventory_id);
      if (!variantsByInventory[inventoryId]) variantsByInventory[inventoryId] = [];
      variantsByInventory[inventoryId].push({
        id: variant.id,
        inventory_id: variant.inventory_id,
        color: variant.color || "",
        size: variant.size || "",
        quantity: Number(variant.quantity || 0),
        price_adjustment: Number(variant.price_adjustment || 0),
        image: variant.image || "",
        status: variant.status || "available"
      });
    });

    res.json(items.map(item => {
      const damagedLostQty = Number(item.damaged_lost_qty || 0);
      const damagedQuantity = Number(item.damaged_quantity || 0);
      const lostQuantity = Number(item.lost_quantity || 0);
      const unavailableQty = Math.max(damagedLostQty, damagedQuantity + lostQuantity);
      return {
        ...item,
        description: item.description || "",
        item_type: item.item_type || "for_sale",
        low_stock_threshold: Number(item.low_stock_threshold || 10),
        damaged_quantity: damagedQuantity,
        lost_quantity: lostQuantity,
        is_visible: Number(item.is_visible ?? 1),
        reserved_quantity: Number(item.reserved_quantity || 0),
        damaged_lost_qty: unavailableQty,
        available_quantity: Math.max(0, Number(item.quantity || 0) - Number(item.reserved_quantity || 0) - unavailableQty),
        is_customizable: Number(item.is_customizable || 0),
        customization_note: item.customization_note || "",
        variants: variantsByInventory[Number(item.id)] || []
      };
    }));
  } catch (error) {
    console.error("Inventory API error:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/inventory", requireBackOffice, upload.single("image"), (req, res) => {
    const {
    item_name,
    category,
    description,
    quantity,
    price,
    price_unit,
    item_type,
    size_options,
    color_options,
    is_customizable,
    customization_note,
    management_context
  } = req.body;
  const actor = getBackOfficeActor(req);

  if (!item_name || !category) {
    return res.status(400).json({
      message: "Item name and category are required"
    });
  }

  const qty = Number(quantity);
  const itemPrice = Number(price);
  const normalizedItemType = normalizeInventoryItemType(item_type);

  if (management_context === "shop_products" && normalizedItemType !== "for_sale") {
    return res.status(400).json({ message: "Shop Products can only save items with item_type for_sale." });
  }

  if (management_context === "rental_assets" && !["for_rent", "event_addon"].includes(normalizedItemType)) {
    return res.status(400).json({ message: "Rental Assets can only save items with item_type for_rent or event_addon." });
  }

  const cleanDescription = cleanInventoryText(description, 1200);
  const cleanSizeOptions = normalizeOptionText(size_options);
  const cleanColorOptions = normalizeOptionText(color_options);

  const allowCustomization = String(is_customizable || "0") === "1" ? 1 : 0;
  const cleanCustomizationNote = cleanInventoryText(customization_note, 1200);

  if (Number.isNaN(qty) || qty <= 0) {
    return res.status(400).json({
      message: "Quantity must be greater than 0"
    });
  }

  if (Number.isNaN(itemPrice) || itemPrice <= 0) {
    return res.status(400).json({
      message: "Price must be greater than 0"
    });
  }

  const image = req.file ? `/uploads/${req.file.filename}` : null;
  const status = getInventoryStatus(qty);

  db.query(
    `INSERT INTO inventory
     (
       item_name,
       category,
       description,
       quantity,
       base_quantity,
       price,
       price_unit,
       item_type,
       size_options,
       color_options,
       is_customizable,
       customization_note,
       image,
       status
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      item_name,
      category,
      cleanDescription,
      qty,
      qty,
      itemPrice,
      price_unit || "per rental",
      normalizedItemType,
      cleanSizeOptions,
      cleanColorOptions,
      allowCustomization,
      cleanCustomizationNote,
      image,
      status
    ],
    (err, result) => {
      if (err) return res.status(500).json({ error: err.message });

      logAdminActivity({
        admin_id: actor.id,
        admin_name: actor.name,
        action_type: "add",
        module: "inventory",
        target_id: result.insertId,
        target_name: item_name,
        details: `Added inventory item "${item_name}" with quantity ${qty}`
      });

      logInventoryMovement({
        inventory_id: result.insertId,
        movement_type: "stock_in",
        quantity: qty,
        stock_before: 0,
        stock_after: qty,
        reference_type: "admin_inventory",
        reference_id: result.insertId,
        notes: `Initial stock for ${item_name}`,
        created_by: actor.name
      });

      res.json({
        message: "Inventory added successfully",
        id: result.insertId,
        image,
        item_type: normalizedItemType,
        description: cleanDescription,
        size_options: cleanSizeOptions,
        color_options: cleanColorOptions,
        is_customizable: allowCustomization,
        customization_note: cleanCustomizationNote
      });
    }
  );
});

app.put("/api/inventory/:id", requireBackOffice, upload.single("image"), (req, res) => {
  const { id } = req.params;

  const {
    item_name,
    category,
    description,
    quantity,
    price,
    price_unit,
    item_type,
    size_options,
    color_options,
    is_customizable,
    customization_note,
    management_context,
    remove_image
  } = req.body;
  const actor = getBackOfficeActor(req);

  const qty = Number(quantity || 0);
  const itemPrice = Number(price || 0);
  const normalizedItemType = normalizeInventoryItemType(item_type);

  if (management_context === "shop_products" && normalizedItemType !== "for_sale") {
    return res.status(400).json({ message: "Shop Products can only save items with item_type for_sale." });
  }

  if (management_context === "rental_assets" && !["for_rent", "event_addon"].includes(normalizedItemType)) {
    return res.status(400).json({ message: "Rental Assets can only save items with item_type for_rent or event_addon." });
  }

  const cleanDescription = cleanInventoryText(description, 1200);
  const cleanSizeOptions = normalizeOptionText(size_options);
  const cleanColorOptions = normalizeOptionText(color_options);

  const allowCustomization = String(is_customizable || "0") === "1" ? 1 : 0;
  const cleanCustomizationNote = cleanInventoryText(customization_note, 1200);

  const status = getInventoryStatus(qty);

  db.query(`SELECT image, quantity FROM inventory WHERE id = ?`, [id], (findErr, rows) => {
    if (findErr) return res.status(500).json({ error: findErr.message });
    if (!rows.length) return res.status(404).json({ message: "Item not found" });

    const oldImage = rows[0].image || null;
    const oldQty = Number(rows[0].quantity || 0);
    let image = oldImage;

    if (remove_image === "1") {
      image = null;
    }

    if (req.file) {
      image = `/uploads/${req.file.filename}`;
    }

    db.query(
      `UPDATE inventory
       SET item_name = ?,
           category = ?,
           description = ?,
           quantity = ?,
           price = ?,
           price_unit = ?,
           item_type = ?,
           size_options = ?,
           color_options = ?,
           is_customizable = ?,
           customization_note = ?,
           image = ?,
           status = ?
       WHERE id = ?`,
      [
        item_name,
        category,
        cleanDescription,
        qty,
        itemPrice,
        price_unit || "per rental",
        normalizedItemType,
        cleanSizeOptions,
        cleanColorOptions,
        allowCustomization,
        cleanCustomizationNote,
        image,
        status,
        id
      ],
      (err) => {
        if (err) return res.status(500).json({ error: err.message });

        logAdminActivity({
          admin_id: actor.id,
          admin_name: actor.name,
          action_type: "edit",
          module: "inventory",
          target_id: id,
          target_name: item_name,
          details: `Updated inventory item "${item_name}" (qty: ${qty}, price: ${itemPrice})`
        });

        if (oldQty !== qty) {
          logInventoryMovement({
            inventory_id: id,
            movement_type: "adjustment",
            quantity: qty - oldQty,
            stock_before: oldQty,
            stock_after: qty,
            reference_type: "admin_inventory",
            reference_id: id,
            notes: `Manual stock adjustment for ${item_name}`,
            created_by: actor.name
          });
        }

        res.json({
          message: "Inventory updated successfully",
          image,
          item_type: normalizedItemType,
          description: cleanDescription,
          size_options: cleanSizeOptions,
          color_options: cleanColorOptions,
          is_customizable: allowCustomization,
          customization_note: cleanCustomizationNote
        });
      }
    );
  });
});

app.post("/api/inventory/:id/variants", requireBackOffice, upload.single("image"), (req, res) => {
  const { id } = req.params;

  const color = normalizeVariantText(req.body.color);
  const size = normalizeVariantText(req.body.size);
  const quantity = Number(req.body.quantity || 0);
  const priceAdjustment = Number(req.body.price_adjustment || 0);

  if (!color && !size) {
    return res.status(400).json({
      message: "Variant color or size is required."
    });
  }

  if (Number.isNaN(quantity) || quantity < 0) {
    return res.status(400).json({
      message: "Variant quantity must be 0 or greater."
    });
  }

  if (Number.isNaN(priceAdjustment)) {
    return res.status(400).json({
      message: "Invalid price adjustment."
    });
  }

  const image = req.file ? `/uploads/${req.file.filename}` : null;
  const status = getInventoryStatus(quantity);

  db.query(
    "SELECT id FROM inventory WHERE id = ?",
    [id],
    (findErr, rows) => {
      if (findErr) return res.status(500).json({ error: findErr.message });

      if (!rows.length) {
        return res.status(404).json({ message: "Inventory item not found." });
      }

      db.query(
        `INSERT INTO inventory_variants
         (inventory_id, color, size, quantity, price_adjustment, image, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          color || null,
          size || null,
          quantity,
          priceAdjustment,
          image,
          status
        ],
        (err, result) => {
          if (err) return res.status(500).json({ error: err.message });

          res.json({
            message: "Variant added successfully.",
            variant: {
              id: result.insertId,
              inventory_id: Number(id),
              color,
              size,
              quantity,
              price_adjustment: priceAdjustment,
              image,
              status
            }
          });
        }
      );
    }
  );
});

app.put("/api/inventory-variants/:variantId", requireBackOffice, upload.single("image"), (req, res) => {
    const { variantId } = req.params;

  const color = normalizeVariantText(req.body.color);
  const size = normalizeVariantText(req.body.size);
  const quantity = Number(req.body.quantity || 0);
  const priceAdjustment = Number(req.body.price_adjustment || 0);
  const removeImage = String(req.body.remove_image || "0") === "1";

  if (!color && !size) {
    return res.status(400).json({
      message: "Variant color or size is required."
    });
  }

  if (Number.isNaN(quantity) || quantity < 0) {
    return res.status(400).json({
      message: "Variant quantity must be 0 or greater."
    });
  }

  if (Number.isNaN(priceAdjustment)) {
    return res.status(400).json({
      message: "Invalid price adjustment."
    });
  }

  db.query(
    "SELECT image FROM inventory_variants WHERE id = ?",
    [variantId],
    (findErr, rows) => {
      if (findErr) return res.status(500).json({ error: findErr.message });

      if (!rows.length) {
        return res.status(404).json({ message: "Variant not found." });
      }

      let image = rows[0].image || null;

      if (removeImage) {
        image = null;
      }

      if (req.file) {
        image = `/uploads/${req.file.filename}`;
      }

      const status = getInventoryStatus(quantity);

      db.query(
        `UPDATE inventory_variants
         SET color = ?,
             size = ?,
             quantity = ?,
             price_adjustment = ?,
             image = ?,
             status = ?
         WHERE id = ?`,
        [
          color || null,
          size || null,
          quantity,
          priceAdjustment,
          image,
          status,
          variantId
        ],
        (err) => {
          if (err) return res.status(500).json({ error: err.message });

          res.json({
            message: "Variant updated successfully.",
            image,
            status
          });
        }
      );
    }
  );
});

app.delete("/api/inventory-variants/:variantId", requireBackOffice, (req, res) => {
  const { variantId } = req.params;

  db.query(
    "DELETE FROM inventory_variants WHERE id = ?",
    [variantId],
    (err, result) => {
      if (err) return res.status(500).json({ error: err.message });

      if (!result.affectedRows) {
        return res.status(404).json({ message: "Variant not found." });
      }

      res.json({
        message: "Variant deleted successfully."
      });
    }
  );
});

app.delete("/api/inventory/:id", requireBackOffice, (req, res) => {
  const { id } = req.params;
  const actor = getBackOfficeActor(req);

  db.query("SELECT item_name FROM inventory WHERE id = ?", [id], (findErr, rows) => {
    if (findErr) return res.status(500).json({ error: findErr.message });
    if (!rows.length) return res.status(404).json({ message: "Item not found" });

    const itemName = rows[0].item_name || "Unknown Item";

    db.query(
      `SELECT
         (SELECT COUNT(*) FROM package_items WHERE inventory_id = ?) AS package_count,
         (SELECT COUNT(*) FROM booking_items WHERE inventory_id = ?) AS booking_count`,
      [id, id],
      (usageErr, usageRows) => {
        if (usageErr) return res.status(500).json({ error: usageErr.message });

        const usage = usageRows[0] || {};
        if (Number(usage.package_count || 0) > 0 || Number(usage.booking_count || 0) > 0) {
          return res.status(409).json({
            message: "This item cannot be deleted because it is used in packages or bookings."
          });
        }

        db.query("DELETE FROM inventory WHERE id = ?", [id], (err, result) => {
          if (err) return res.status(500).json({ error: err.message });
          if (!result.affectedRows) {
            return res.status(404).json({ message: "Item not found" });
          }

          logAdminActivity({
            admin_id: actor.id,
            admin_name: actor.name,
            action_type: "delete",
            module: "inventory",
            target_id: id,
            target_name: itemName,
            details: `Deleted inventory item "${itemName}"`
          });

          res.json({ message: "Item deleted successfully" });
        });
      }
    );
  });
});

app.get("/api/services", async (req, res) => {
  try {
    await servicesTableReady;
    await cateringEnhancementsReady;
    if (servicesTableError) throw servicesTableError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;
  } catch (setupErr) {
    return res.status(503).json({ message: "Services are temporarily unavailable." });
  }

  try {
    const rows = await dbQuery(
      `SELECT *
       FROM services
       ORDER BY id DESC`
    );
    res.json(await attachServiceChildren(rows || []));
  } catch (err) {
    if (DEBUG) console.error("GET /api/services failed:", err);
    res.status(500).json({ message: "Unable to load services right now. Please try again." });
  }
});

app.delete("/api/notifications/:id", requireAuth, (req, res) => {
  const notificationId = Number(req.params.id || 0);
  const scope = getNotificationScope(req);

  if (!notificationId) {
    return res.status(400).json({
      message: "Invalid notification id."
    });
  }

  if (!scope) {
    return res.status(403).json({
      message: "Notification access denied."
    });
  }

  let sql = `
    DELETE FROM notifications
    WHERE id = ?
      AND user_role = ?
  `;

  const params = [
    notificationId,
    scope.userRole
  ];

  if (scope.userRole === "customer") {
    sql += " AND user_id = ?";
    params.push(scope.userId);
  }

  db.query(sql, params, (err, result) => {
    if (err) {
      return res.status(500).json({
        message: "Unable to delete notification."
      });
    }

    if (!result.affectedRows) {
      return res.status(404).json({
        message: "Notification not found."
      });
    }

    return res.json({
      success: true
    });
  });
});

app.patch("/api/admin/custom-item-requests/:id/viewed", requireBackOffice, (req, res) => {
    const id = Number(req.params.id);
  const actor = getBackOfficeActor(req);
  const viewedBy = actor.name;

  if (!id) {
    return res.status(400).json({ message: "Invalid request id." });
  }

  db.query(
    `UPDATE custom_item_requests
     SET admin_viewed_at = COALESCE(admin_viewed_at, NOW())
     WHERE id = ?`,
    [id],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });

      logAdminActivity({
        admin_id: actor.id,
        admin_name: viewedBy,
        action_type: "view",
        module: "custom_requests",
        target_id: id,
        target_name: `Custom Request ${id}`,
        details: `Viewed custom request ${id}.`
      });

      res.json({ success: true });
    }
  );
});

app.get("/api/admin/custom-item-requests/:id", requireBackOffice, (req, res) => {
  const id = Number(req.params.id);

  if (!id) {
    return res.status(400).json({ message: "Invalid request id." });
  }

  db.query(
    `SELECT
      id,
      customer_id,
      customer_name,
      inventory_id,
      item_name,
      message,
      reference_image,
      status,
      request_type,
      booking_id,
      service_id,
      DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
      event_type,
      staff_reply,
      reviewed_by,
      DATE_FORMAT(reviewed_at, '%Y-%m-%d %H:%i:%s') AS reviewed_at,
      DATE_FORMAT(admin_viewed_at, '%Y-%m-%d %H:%i:%s') AS admin_viewed_at,
      CASE
        WHEN admin_viewed_at IS NULL THEN 1
        ELSE 0
      END AS is_admin_unread,
      DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
     FROM custom_item_requests
     WHERE id = ?
     LIMIT 1`,
    [id],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: err.message });
      }

      if (!rows.length) {
        return res.status(404).json({ message: "Request not found." });
      }

      res.json(rows[0]);
    }
  );
});

app.patch("/api/admin/custom-item-requests/:id/status", requireBackOffice, (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body.status || "").toLowerCase();
  const actor = getBackOfficeActor(req);
  const reviewedBy = actor.name;
  const allowed = ["pending", "reviewed", "approved", "rejected", "declined", "completed"];

  if (!id) return res.status(400).json({ message: "Invalid request id." });
  if (!allowed.includes(status)) return res.status(400).json({ message: "Invalid request status." });

  db.query(
    `UPDATE custom_item_requests
     SET status = ?,
         reviewed_by = ?,
         reviewed_at = CASE WHEN ? IN ('reviewed', 'approved', 'rejected', 'declined', 'completed') THEN NOW() ELSE reviewed_at END
     WHERE id = ?`,
    [status, reviewedBy, status, id],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });
      logAdminActivity({
        admin_id: actor.id,
        admin_name: reviewedBy,
        action_type: `custom_request_${status}`,
        module: "custom_requests",
        target_id: id,
        target_name: `Custom Request ${id}`,
        details: `Marked custom request ${id} as ${status}.`
      });
      res.json({ success: true, status });
    }
  );
});

app.post("/api/services", requireBackOffice, upload.fields([
  { name: "image", maxCount: 1 },
  { name: "dish_images", maxCount: 50 }
]), async (req, res) => {
  const uploadedPaths = serviceRequestUploadPaths(req);
  const cleanupFailedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);

  try {
    await servicesTableReady;
    await cateringEnhancementsReady;
    if (servicesTableError) throw servicesTableError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;
  } catch (setupErr) {
    cleanupFailedUploads();
    return res.status(503).json({ message: "Services are temporarily unavailable." });
  }

  const {
    service_name,
    category,
    description,
    price,
    price_unit,
    status,
    is_customizable,
    min_pax,
    max_pax,
    dishes_included,
    menu_inclusions,
    serving_style,
    included_staff_materials
  } = req.body;
  const actor = getBackOfficeActor(req);

  if (!service_name || !category || price === undefined || !price_unit || !status) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Service name, category, price, price unit, and status are required." });
  }

  let servingStyles = [];
  let dishCategoryRules = [];
  let dishRows = [];
  let photographyDetails = {};
  let photographyChildren = { coverageTypes: [], deliverables: [] };
  let structuredOptionGroups = [];
  let structuredDetails = {};
  let customerOptionsSchema = null;
  let cateringInclusions = { value: null, isLegacy: false };
  try {
    servingStyles = cleanServingStyles(req.body.serving_styles);
    dishCategoryRules = cleanDishCategoryRules(req.body.dish_category_rules);
    dishRows = cleanServiceDishes(req.body.dishes);
    photographyDetails = cleanPhotographyPayload(req.body);
    photographyChildren = cleanPhotographyChildren(req.body);
    structuredOptionGroups = cleanServiceStructuredOptionGroups(req.body.option_groups, category);
    structuredDetails = cleanStructuredDetails(req.body.structured_details, category);
    customerOptionsSchema = cleanCustomerOptionsSchema(req.body.customer_options_schema, category);
    cateringInclusions = cleanCateringInclusions(included_staff_materials, category);
    if (cateringInclusions.isLegacy) throw new Error("Choose structured Catering staff and material inclusions before saving a new service.");
  } catch (parseErr) {
    cleanupFailedUploads();
    return res.status(400).json({ message: parseErr.message });
  }

  const servicePrice = Number(price);
  const minPax = min_pax ? Number(min_pax) : null;
  const maxPax = max_pax ? Number(max_pax) : null;
  const dishes = dishes_included ? Number(dishes_included) : null;

  if (Number.isNaN(servicePrice) || servicePrice < 0) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Base price must be 0 or greater." });
  }

  if (minPax && maxPax && minPax > maxPax) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Minimum pax should not be greater than maximum pax." });
  }

  if (dishes !== null && (Number.isNaN(dishes) || dishes < 0)) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Number of dishes should not be negative." });
  }

  const validationError = validateCateringServicePayload(category, status, servingStyles, dishCategoryRules, dishRows);
  if (validationError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: validationError });
  }
  const photographyValidationError = validatePhotographyPayload(category, status, photographyDetails, photographyChildren.coverageTypes, photographyChildren.deliverables);
  if (photographyValidationError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: photographyValidationError });
  }
  const structuredValidationError = validateStructuredOptionGroups(category, status, structuredOptionGroups, structuredDetails);
  if (structuredValidationError) { cleanupFailedUploads(); return res.status(400).json({ message: structuredValidationError }); }

  const imageFile = req.files?.image?.[0] || null;
  const dishFiles = req.files?.dish_images || [];
  const dishImageMappingError = validateServiceDishImageMapping(dishRows, dishFiles);
  if (dishImageMappingError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: dishImageMappingError });
  }
  const image = imageFile ? `/uploads/${imageFile.filename}` : null;

  try {
    const transactionResult = await withDbTransaction(async (connection) => {
      const result = await transactionQuery(
      connection,
      `INSERT INTO services
       (service_name, category, description, price, price_unit, status, is_customizable, image,
        min_pax, max_pax, dishes_included, menu_inclusions, serving_style, included_staff_materials,
        min_coverage_hours, max_coverage_hours, photographer_count, videographer_count, edited_photos_min, edited_photos_max,
        highlight_video_minutes_min, highlight_video_minutes_max, turnaround_days_min, turnaround_days_max, overtime_rate, location_limit, transportation_policy,
        customer_options_schema)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        service_name,
        normalizeServiceCategory(category),
        description || null,
        servicePrice,
        price_unit,
        status || "active",
        String(is_customizable || "0") === "1" ? 1 : 0,
        image,
        minPax,
        maxPax,
        dishes,
        menu_inclusions || null,
        serving_style || null,
        cateringInclusions.value,
        isPhotographyService(category) ? photographyDetails.min_coverage_hours : null,
        isPhotographyService(category) ? photographyDetails.max_coverage_hours : null,
        isPhotographyService(category) ? photographyDetails.photographer_count : null,
        isPhotographyService(category) ? photographyDetails.videographer_count : null,
        isPhotographyService(category) ? photographyDetails.edited_photos_min : null,
        isPhotographyService(category) ? photographyDetails.edited_photos_max : null,
        isPhotographyService(category) ? photographyDetails.highlight_video_minutes_min : null,
        isPhotographyService(category) ? photographyDetails.highlight_video_minutes_max : null,
        isPhotographyService(category) ? photographyDetails.turnaround_days_min : null,
        isPhotographyService(category) ? photographyDetails.turnaround_days_max : null,
        isPhotographyService(category) ? photographyDetails.overtime_rate : null,
        isPhotographyService(category) ? photographyDetails.location_limit : null,
        isPhotographyService(category) ? photographyDetails.transportation_policy : null,
        customerOptionsSchema
      ]
    );
      const serviceId = result.insertId;
      const oldDishImagesToDelete = isCateringCategory(category)
        ? await syncServiceCateringChildren(connection, serviceId, servingStyles, dishCategoryRules, dishRows, dishFiles)
        : [];
      if (isPhotographyService(category)) await syncServicePhotographyChildren(connection, serviceId, photographyChildren);
      if (isGenericStructuredService(category)) await syncServiceOptionGroups(connection, serviceId, structuredOptionGroups, structuredDetails);
      return { serviceId, oldDishImagesToDelete };
    });

    const serviceId = transactionResult.serviceId;
    (transactionResult.oldDishImagesToDelete || []).forEach(safeDeleteUploadFile);

    logAdminActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "add",
      module: "service",
      target_id: serviceId,
      target_name: service_name,
      details: `Added service "${service_name}"`
    });

    let savedService = null;
    try {
      const savedRows = await dbQuery("SELECT * FROM services WHERE id = ? LIMIT 1", [serviceId]);
      savedService = (await attachServiceChildren(savedRows))[0] || null;
    } catch (readError) {
      if (DEBUG) console.warn("Saved service reload failed:", readError.message);
    }
    res.json({ message: "Service added successfully.", id: serviceId, image, service: savedService });
  } catch (error) {
    cleanupFailedUploads();
    console.error("POST /api/services failed:", error);
    return res.status(error.statusCode || 500).json({
      message: error.statusCode ? error.message : "Unable to save service.",
      error: DEBUG ? error.message : undefined
    });
  }
});

app.put("/api/services/:id", requireBackOffice, upload.fields([
  { name: "image", maxCount: 1 },
  { name: "dish_images", maxCount: 50 }
]), async (req, res) => {
  const uploadedPaths = serviceRequestUploadPaths(req);
  const cleanupFailedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);

  try {
    await servicesTableReady;
    await cateringEnhancementsReady;
    if (servicesTableError) throw servicesTableError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;
  } catch (setupErr) {
    cleanupFailedUploads();
    return res.status(503).json({ message: "Services are temporarily unavailable." });
  }

  const { id } = req.params;
  const {
    service_name,
    category,
    description,
    price,
    price_unit,
    status,
    is_customizable,
    remove_image,
    min_pax,
    max_pax,
    dishes_included,
    menu_inclusions,
    serving_style,
    included_staff_materials
  } = req.body;
  const actor = getBackOfficeActor(req);

  if (!service_name || !category || price === undefined || !price_unit || !status) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Service name, category, price, price unit, and status are required." });
  }

  let servingStyles = [];
  let dishCategoryRules = [];
  let dishRows = [];
  let photographyDetails = {};
  let photographyChildren = { coverageTypes: [], deliverables: [] };
  let structuredOptionGroups = [];
  let structuredDetails = {};
  let customerOptionsSchema = null;
  let cateringInclusions = { value: null, isLegacy: false };
  try {
    servingStyles = cleanServingStyles(req.body.serving_styles);
    dishCategoryRules = cleanDishCategoryRules(req.body.dish_category_rules);
    dishRows = cleanServiceDishes(req.body.dishes);
    photographyDetails = cleanPhotographyPayload(req.body);
    photographyChildren = cleanPhotographyChildren(req.body);
    structuredOptionGroups = cleanServiceStructuredOptionGroups(req.body.option_groups, category);
    structuredDetails = cleanStructuredDetails(req.body.structured_details, category);
    customerOptionsSchema = cleanCustomerOptionsSchema(req.body.customer_options_schema, category);
    cateringInclusions = cleanCateringInclusions(included_staff_materials, category);
  } catch (parseErr) {
    cleanupFailedUploads();
    return res.status(400).json({ message: parseErr.message });
  }

  const servicePrice = Number(price);
  const minPax = min_pax ? Number(min_pax) : null;
  const maxPax = max_pax ? Number(max_pax) : null;
  const dishes = dishes_included ? Number(dishes_included) : null;

  if (Number.isNaN(servicePrice) || servicePrice < 0) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Base price must be 0 or greater." });
  }

  if (minPax && maxPax && minPax > maxPax) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Minimum pax should not be greater than maximum pax." });
  }

  if (dishes !== null && (Number.isNaN(dishes) || dishes < 0)) {
    cleanupFailedUploads();
    return res.status(400).json({ message: "Number of dishes should not be negative." });
  }

  const validationError = validateCateringServicePayload(category, status, servingStyles, dishCategoryRules, dishRows);
  if (validationError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: validationError });
  }
  const photographyValidationError = validatePhotographyPayload(category, status, photographyDetails, photographyChildren.coverageTypes, photographyChildren.deliverables);
  if (photographyValidationError) {
    cleanupFailedUploads();
    return res.status(400).json({ message: photographyValidationError });
  }
  const structuredValidationError = validateStructuredOptionGroups(category, status, structuredOptionGroups, structuredDetails);
  if (structuredValidationError) { cleanupFailedUploads(); return res.status(400).json({ message: structuredValidationError }); }

  try {
    const imageFile = req.files?.image?.[0] || null;
    const dishFiles = req.files?.dish_images || [];
    const dishImageMappingError = validateServiceDishImageMapping(dishRows, dishFiles);
    if (dishImageMappingError) {
      cleanupFailedUploads();
      return res.status(400).json({ message: dishImageMappingError });
    }

    const transactionResult = await withDbTransaction(async (connection) => {
      const rows = await transactionQuery(connection, "SELECT image, included_staff_materials FROM services WHERE id = ? LIMIT 1 FOR UPDATE", [id]);
      if (!rows.length) {
        const notFound = new Error("Service not found.");
        notFound.statusCode = 404;
        throw notFound;
      }

      const oldImage = rows[0].image || null;
      if (cateringInclusions.isLegacy && String(rows[0].included_staff_materials || "").trim() !== cateringInclusions.value) {
        throw Object.assign(new Error("Choose structured Catering staff and material inclusions before replacing the legacy note."), { statusCode: 400 });
      }
      let image = oldImage;
      if (remove_image === "1") image = null;
      if (imageFile) image = `/uploads/${imageFile.filename}`;

      await transactionQuery(
      connection,
      `UPDATE services
       SET service_name = ?, category = ?, description = ?, price = ?, price_unit = ?,
           status = ?, is_customizable = ?, image = ?, min_pax = ?, max_pax = ?,
           dishes_included = ?, menu_inclusions = ?, serving_style = ?, included_staff_materials = ?,
           min_coverage_hours = ?, max_coverage_hours = ?, photographer_count = ?, videographer_count = ?,
           edited_photos_min = ?, edited_photos_max = ?, highlight_video_minutes_min = ?, highlight_video_minutes_max = ?,
           turnaround_days_min = ?, turnaround_days_max = ?, overtime_rate = ?, location_limit = ?, transportation_policy = ?,
           customer_options_schema = COALESCE(?, customer_options_schema)
       WHERE id = ?`,
      [
        service_name,
        normalizeServiceCategory(category),
        description || null,
        servicePrice,
        price_unit,
        status || "active",
        String(is_customizable || "0") === "1" ? 1 : 0,
        image,
        minPax,
        maxPax,
        dishes,
        menu_inclusions || null,
        serving_style || null,
        cateringInclusions.value,
        isPhotographyService(category) ? photographyDetails.min_coverage_hours : null,
        isPhotographyService(category) ? photographyDetails.max_coverage_hours : null,
        isPhotographyService(category) ? photographyDetails.photographer_count : null,
        isPhotographyService(category) ? photographyDetails.videographer_count : null,
        isPhotographyService(category) ? photographyDetails.edited_photos_min : null,
        isPhotographyService(category) ? photographyDetails.edited_photos_max : null,
        isPhotographyService(category) ? photographyDetails.highlight_video_minutes_min : null,
        isPhotographyService(category) ? photographyDetails.highlight_video_minutes_max : null,
        isPhotographyService(category) ? photographyDetails.turnaround_days_min : null,
        isPhotographyService(category) ? photographyDetails.turnaround_days_max : null,
        isPhotographyService(category) ? photographyDetails.overtime_rate : null,
        isPhotographyService(category) ? photographyDetails.location_limit : null,
        isPhotographyService(category) ? photographyDetails.transportation_policy : null,
        customerOptionsSchema,
        id
      ]
    );
      let oldDishImagesToDelete = [];
      if (isCateringCategory(category)) {
        oldDishImagesToDelete = await syncServiceCateringChildren(connection, Number(id), servingStyles, dishCategoryRules, dishRows, dishFiles);
      } else if (isPhotographyService(category)) {
        await syncServicePhotographyChildren(connection, Number(id), photographyChildren);
      } else if (isGenericStructuredService(category)) {
        await syncServiceOptionGroups(connection, Number(id), structuredOptionGroups, structuredDetails);
      } else {
        await transactionQuery(connection, `DELETE psd FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE pr FROM package_service_dish_category_rules AS pr INNER JOIN package_services AS ps ON ps.id = pr.package_service_id WHERE ps.service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE FROM package_service_serving_styles WHERE service_id = ?`, [id]);
        const oldDishes = await transactionQuery(connection, `SELECT image FROM service_dishes WHERE service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE FROM service_dishes WHERE service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE FROM service_dish_category_rules WHERE service_id = ?`, [id]);
        await transactionQuery(connection, `DELETE FROM service_serving_styles WHERE service_id = ?`, [id]);
        await transactionQuery(connection, `UPDATE package_services SET dish_rule_mode = 'inherit', requires_catering_dish_selection = 0, requires_serving_style_selection = 0 WHERE service_id = ?`, [id]);
        oldDishImagesToDelete = (oldDishes || []).map(dish => dish.image).filter(Boolean);
      }

      return {
        image,
        oldCoverImageToDelete: (remove_image === "1" || imageFile) && oldImage && oldImage !== image ? oldImage : null,
        oldDishImagesToDelete
      };
    });

    const image = transactionResult.image;
    if (transactionResult.oldCoverImageToDelete) safeDeleteUploadFile(transactionResult.oldCoverImageToDelete);
    (transactionResult.oldDishImagesToDelete || []).forEach(safeDeleteUploadFile);

    logAdminActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "edit",
      module: "service",
      target_id: id,
      target_name: service_name,
      details: `Updated service "${service_name}"`
    });

    let savedService = null;
    try {
      const savedRows = await dbQuery("SELECT * FROM services WHERE id = ? LIMIT 1", [id]);
      savedService = (await attachServiceChildren(savedRows))[0] || null;
    } catch (readError) {
      if (DEBUG) console.warn("Saved service reload failed:", readError.message);
    }
    res.json({ message: "Service updated successfully.", image, service: savedService });
  } catch (error) {
    cleanupFailedUploads();
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error("PUT /api/services failed:", error);
    return res.status(500).json({
      message: "Unable to save service.",
      error: DEBUG ? error.message : undefined
    });
  }
});

app.delete("/api/services/:id", requireBackOffice, async (req, res) => {
  try {
    await servicesTableReady;
    await cateringEnhancementsReady;
    if (servicesTableError) throw servicesTableError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid service id." });
    }
    const actor = getBackOfficeActor(req);
    const result = await withDbTransaction(async connection => {
      const rows = await transactionQuery(connection, "SELECT service_name, image FROM services WHERE id = ? FOR UPDATE", [id]);
      if (!rows.length) throw Object.assign(new Error("Service not found."), { statusCode: 404 });

      const packageUsageRows = await transactionQuery(connection, `
        SELECT
          (SELECT COUNT(*) FROM package_services WHERE service_id = ?) AS package_services,
          (SELECT COUNT(*) FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.service_id = ?) AS package_dishes,
          (SELECT COUNT(*) FROM package_service_serving_styles WHERE service_id = ?) AS package_styles,
          (SELECT COUNT(*) FROM package_service_coverage_types WHERE service_id = ?) AS package_coverage,
          (SELECT COUNT(*) FROM package_service_deliverables WHERE service_id = ?) AS package_deliverables
      `, [id, id, id, id, id]);
      const packageUsage = Object.values(packageUsageRows[0] || {}).reduce((total, value) => total + Number(value || 0), 0);
      if (packageUsage > 0) {
        throw Object.assign(new Error("This service is included in a package. Remove it from the package first."), { statusCode: 409 });
      }

      const bookingRows = await transactionQuery(connection, "SELECT id, customer_selections FROM bookings WHERE customer_selections IS NOT NULL AND customer_selections <> ''");
      const hasBookingReference = bookingRows.some(booking => {
        const selections = parseBookingJsonValue(booking.customer_selections, {});
        return Array.isArray(selections?.structured_services) && selections.structured_services.some(service => Number(service?.service_id) === id);
      });
      if (hasBookingReference) {
        throw Object.assign(new Error("This service has existing records. Set it to Inactive instead."), { statusCode: 409 });
      }
      const transactionBookingRows = await transactionQuery(connection, `
        SELECT b.customer_selections
        FROM transactions t
        INNER JOIN bookings b ON b.id = t.booking_id
        WHERE b.customer_selections IS NOT NULL AND b.customer_selections <> ''
      `);
      const hasHistoricalTransactionReference = transactionBookingRows.some(booking => {
        const selections = parseBookingJsonValue(booking.customer_selections, {});
        return Array.isArray(selections?.structured_services) && selections.structured_services.some(service => Number(service?.service_id) === id);
      });
      if (hasHistoricalTransactionReference) {
        throw Object.assign(new Error("This service has existing records. Set it to Inactive instead."), { statusCode: 409 });
      }

      const dishRows = await transactionQuery(connection, "SELECT image FROM service_dishes WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE psd FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_serving_styles WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_coverage_types WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_deliverables WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_dishes WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_dish_category_rules WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_serving_styles WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_coverage_types WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_deliverables WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_options WHERE service_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM service_option_groups WHERE service_id = ?", [id]);
      const deleteResult = await transactionQuery(connection, "DELETE FROM services WHERE id = ?", [id]);
      if (!deleteResult.affectedRows) throw Object.assign(new Error("Service not found."), { statusCode: 404 });

      return {
        serviceName: rows[0].service_name || "Unknown Service",
        imagePaths: [rows[0].image, ...dishRows.map(dish => dish.image)].filter(Boolean)
      };
    });

    result.imagePaths.forEach(safeDeleteUploadFile);
    logAdminActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "delete",
      module: "service",
      target_id: id,
      target_name: result.serviceName,
      details: "Deleted service \"" + result.serviceName + "\""
    });
    return res.json({ message: "Service deleted successfully." });
  } catch (error) {
    if (error.code === "SCHEMA_NOT_READY") {
      return res.status(503).json({
        message: "Services are temporarily unavailable."
      });
    }
    if (DEBUG) {
      console.error("DELETE service failed:", {
        serviceId: req.params.id,
        code: error.code,
        sqlMessage: error.sqlMessage,
        message: error.message
      });
    } else {
      console.error("DELETE service failed.");
    }
    return res.status(error.statusCode || 500).json({
      message: error.statusCode === 404 || error.statusCode === 409 || DEBUG ? error.message : "Unable to delete the service.",
      error: DEBUG ? error.message : undefined
    });
  }
});
app.get("/api/customers", requireBackOffice, (req, res) => {
    db.query(
    `SELECT
      u.id,
      CONCAT('CUS-', LPAD(u.id, 3, '0')) AS customer_code,
      u.full_name AS name,
      u.email,
      u.phone,
      DATE_FORMAT(u.created_at, '%b %e, %Y') AS joined,
      COALESCE(bs.total_bookings, 0) AS bookings,
      COALESCE(bs.total_bookings, 0) AS total_bookings,
      COALESCE(ts.total_spent, 0) AS total_spent,
      DATE_FORMAT(bs.first_booking_date, '%Y-%m-%d') AS first_booking_date,
      DATE_FORMAT(bs.last_booking_date, '%Y-%m-%d') AS last_booking_date,
      DATE_FORMAT(bs.upcoming_event_date, '%Y-%m-%d') AS upcoming_event_date,
      DATE_FORMAT(bs.upcoming_event_date, '%Y-%m-%d') AS next_event_date,
      CASE
        WHEN COALESCE(bs.total_bookings, 0) > 0
          OR COALESCE(ts.transaction_count, 0) > 0
          OR COALESCE(ss.sales_order_count, 0) > 0
        THEN 'Active'
        ELSE 'New'
      END AS status
     FROM users u
     LEFT JOIN (
       SELECT
         customer_id,
         COUNT(*) AS total_bookings,
         MIN(event_date) AS first_booking_date,
         MAX(event_date) AS last_booking_date,
         MIN(CASE
           WHEN event_date >= CURDATE()
             AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'canceled', 'awaiting_payment', 'completed')
           THEN event_date
           ELSE NULL
         END) AS upcoming_event_date
       FROM bookings
       WHERE LOWER(COALESCE(status, '')) <> 'awaiting_payment'
       GROUP BY customer_id
     ) bs ON bs.customer_id = u.id
     LEFT JOIN (
       SELECT
         customer_id,
         COUNT(*) AS transaction_count,
         COALESCE(SUM(COALESCE(NULLIF(amount, 0), NULLIF(amount_paid, 0), 0)), 0) AS total_spent
       FROM transactions
       WHERE (
           LOWER(COALESCE(status, '')) IN ('paid', 'partial', 'success', 'completed')
           OR LOWER(COALESCE(payment_status, '')) IN ('paid', 'partial', 'success', 'completed')
         )
         AND LOWER(COALESCE(status, '')) NOT IN ('pending', 'unpaid', 'failed', 'cancelled', 'canceled', 'awaiting_payment', 'refunded')
         AND LOWER(COALESCE(payment_status, '')) NOT IN ('pending', 'unpaid', 'failed', 'cancelled', 'canceled', 'awaiting_payment', 'refunded')
       GROUP BY customer_id
     ) ts ON ts.customer_id = u.id
     LEFT JOIN (
       SELECT customer_id, COUNT(*) AS sales_order_count
       FROM sales_orders
       WHERE LOWER(COALESCE(status, '')) <> 'awaiting_payment'
       GROUP BY customer_id
     ) ss ON ss.customer_id = u.id
     WHERE u.role = 'customer'
     ORDER BY u.id DESC`,
    (err, results) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(results);
    }
  );
});

app.get(
  "/api/customers/:id/bookings",
  requireBackOffice,
  (req, res) => {
      const { id } = req.params;

  db.query(
    `SELECT
       b.id,
  b.booking_code,
  b.customer_id,
  b.customer_name,
  b.event_type,
  DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date,
  b.package_name,
  b.amount,
  b.payment_status,
  b.status,
  u.email,
  u.phone
     FROM bookings b
     LEFT JOIN users u ON b.customer_id = u.id
     WHERE b.customer_id = ?
     ORDER BY b.event_date DESC, b.id DESC`,
    [id],
    (err, results) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(results);
    }
  );
});

app.get(
  "/api/customers/:id/sales-orders",
  requireBackOffice,
  async (req, res) => {
    const customerId = Number(req.params.id || 0);

    if (!customerId) {
      return res.status(400).json({
        message: "Valid customer id is required."
      });
    }

    try {
      const orders = await dbQuery(
        `
        SELECT
          so.id,
          so.order_code,
          so.order_code AS order_no,
          so.customer_id,
          so.customer_name,
          so.total_amount,
          so.amount_paid,
          so.payment_status,
          so.status,
          DATE_FORMAT(
            so.created_at,
            '%Y-%m-%d %h:%i %p'
          ) AS created_at,
          COALESCE(item_summary.item_count, 0) AS item_count,
          COALESCE(item_summary.items_text, '') AS summary
        FROM sales_orders so
        LEFT JOIN (
          SELECT
            order_id,
            COUNT(*) AS item_count,
            GROUP_CONCAT(
              CONCAT(
                item_name,
                CASE
                  WHEN COALESCE(selected_color, '') <> ''
                    OR COALESCE(selected_size, '') <> ''
                  THEN CONCAT(
                    ' (',
                    COALESCE(selected_color, ''),
                    CASE
                      WHEN COALESCE(selected_color, '') <> ''
                        AND COALESCE(selected_size, '') <> ''
                      THEN ' / '
                      ELSE ''
                    END,
                    COALESCE(selected_size, ''),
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
          AND LOWER(COALESCE(so.status, ''))
              <> 'awaiting_payment'
        ORDER BY so.id DESC
        `,
        [customerId]
      );

      return res.json(
        (orders || []).map((order) => ({
          ...order,
          total_amount: Number(order.total_amount || 0),
          amount_paid: Number(order.amount_paid || 0),
          item_count: Number(order.item_count || 0)
        }))
      );
    } catch (error) {
      console.error(
        "Back-office customer sales orders error:",
        error
      );

      return res.status(500).json({
        message: "Failed to load customer sales orders."
      });
    }
  }
);

app.get("/api/packages", loadOptionalSessionUser, async (req, res) => {
  const hasBackOfficeAccess = BACKOFFICE_ROLES.has(req.authUser?.role);
  try {
    await packageEnhancementsReady;
    await servicesTableReady;
    await cateringEnhancementsReady;
    if (packageEnhancementsError) throw packageEnhancementsError;
    if (servicesTableError) throw servicesTableError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;
  } catch (setupErr) {
    return res.status(503).json({ message: "Packages are temporarily unavailable." });
  }

  db.query(
    `SELECT
      p.*,
      demand.booking_count
     FROM packages p
     LEFT JOIN (
       SELECT
         p2.id AS package_id,
         COUNT(b.id) AS booking_count
       FROM packages p2
       LEFT JOIN bookings b
         ON (
           b.package_id = p2.id
           OR LOWER(TRIM(b.package_name)) = LOWER(TRIM(p2.name))
           OR LOWER(TRIM(SUBSTRING_INDEX(b.package_name, ' x', 1))) = LOWER(TRIM(p2.name))
         )
         AND LOWER(b.status) IN ('confirmed', 'completed')
       GROUP BY p2.id
     ) demand ON p.id = demand.package_id
     WHERE (? = 1 OR p.status = 'active')
     ORDER BY p.id DESC`,
    [hasBackOfficeAccess ? 1 : 0],
    (err, packages) => {
      if (err) return res.status(500).json({ error: err.message });

      if (!packages.length) return res.json([]);

      const ids = packages.map(p => p.id);

      db.query(
        `SELECT
          pi.id AS package_item_id,
          pi.package_id,
          pi.inventory_id,
          pi.qty_needed,
          pi.is_included,
          pi.is_priced_addon,
          pi.requires_variant_selection,
          pi.variant_type,
          pi.requires_reference_image,
          pi.reference_image_label,
          pi.reference_image_help_text,
          i.item_name,
          i.category,
          i.item_type,
          i.status AS inventory_status,
          i.quantity AS available_quantity,
          (
            SELECT COUNT(*)
            FROM inventory_variants iv
            WHERE iv.inventory_id = pi.inventory_id
          ) AS variant_count
         FROM package_items pi
         LEFT JOIN inventory i ON pi.inventory_id = i.id
         WHERE pi.package_id IN (?)
         ORDER BY pi.id ASC`,
        [ids],
        (itemErr, items) => {
          if (itemErr) return res.status(500).json({ error: itemErr.message });

          const byPackage = {};
          items.forEach(it => {
            if (!byPackage[it.package_id]) byPackage[it.package_id] = [];
            byPackage[it.package_id].push({
              package_item_id: it.package_item_id,
              inventory_id: it.inventory_id,
              item_name: it.item_name || "",
              category: it.category || "",
              item_type: ["for_rent", "for_sale", "event_addon"].includes(String(it.item_type || "").toLowerCase()) ? String(it.item_type).toLowerCase() : "",
              inventory_status: it.inventory_status || "",
              available_quantity: Number(it.available_quantity || 0),
              qty_needed: Number(it.qty_needed || 0),
              is_included: Boolean(it.is_included),
              is_priced_addon: Boolean(it.is_priced_addon),
              requires_variant_selection: Boolean(it.requires_variant_selection),
              variant_type: it.variant_type || "",
              requires_reference_image: Boolean(it.requires_reference_image),
              reference_image_label: it.reference_image_label || "",
              reference_image_help_text: it.reference_image_help_text || "",
              variant_count: Number(it.variant_count || 0)
            });
          });

          db.query(
            `SELECT
               ps.id AS package_service_id,
               ps.package_id,
               ps.service_id,
               ps.qty,
               COALESCE(s.service_name, ps.service_name) AS service_name,
               COALESCE(s.category, '') AS category,
               s.status AS service_status,
               ps.unit,
               ps.is_included,
               COALESCE(ps.requires_reference_image, s.requires_reference_image, 0) AS requires_reference_image,
               COALESCE(ps.reference_image_label, s.reference_image_label, '') AS reference_image_label,
               COALESCE(ps.reference_image_help_text, s.reference_image_help_text, '') AS reference_image_help_text,
               ps.requires_catering_dish_selection,
               ps.requires_serving_style_selection,
               ps.dishes_required,
               ps.dish_rule_mode,
               ps.requires_coverage_type_selection,
               ps.requires_duration_selection,
               ps.min_allowed_hours,
               ps.max_allowed_hours,
               ps.default_included_hours,
               ps.requires_deliverable_selection,
               ps.deliverables_required,
               COALESCE(ps.customer_options_schema, s.customer_options_schema, '') AS customer_options_schema
             FROM package_services ps
             LEFT JOIN services s ON ps.service_id = s.id
             WHERE ps.package_id IN (?)
             ORDER BY ps.id ASC`,
            [ids],
            async (serviceErr, services) => {
              if (serviceErr) return res.status(500).json({ error: serviceErr.message });

              try {
                services = await enrichPackageServiceRows(services || [], hasBackOfficeAccess);
              } catch (enrichErr) {
                return res.status(500).json({ error: enrichErr.message });
              }

              db.query(
                `SELECT package_id, COALESCE(NULLIF(image_path, ''), image_url) AS image_path, is_cover, sort_order
                 FROM package_images
                 WHERE package_id IN (?)
                 ORDER BY package_id ASC, is_cover DESC, sort_order ASC, id ASC`,
                [ids],
                (imageErr, images) => {
                  if (imageErr) return res.status(500).json({ error: imageErr.message });

                  const servicesByPackage = {};
                  services.forEach(svc => {
                    if (!servicesByPackage[svc.package_id]) servicesByPackage[svc.package_id] = [];
                    servicesByPackage[svc.package_id].push({
                      package_service_id: svc.package_service_id,
                      service_id: svc.service_id,
                      service_name: svc.service_name || "",
                      category: svc.category || "",
                      service_status: svc.service_status || "",
                      qty: Number(svc.qty || 0),
                      unit: svc.unit || "",
                      is_included: Boolean(svc.is_included),
                      requires_reference_image: isHostService(svc) ? false : Boolean(svc.requires_reference_image),
                      reference_image_label: svc.reference_image_label || "",
                      reference_image_help_text: svc.reference_image_help_text || "",
                      requires_catering_dish_selection: Boolean(svc.requires_catering_dish_selection),
                      requires_serving_style_selection: Boolean(svc.requires_serving_style_selection),
                      dishes_required: svc.dishes_required || "",
                      dish_rule_mode: svc.dish_rule_mode || "inherit",
                      dish_category_rules: svc.dish_category_rules || [],
                      package_dish_category_rules: svc.package_dish_category_rules || [],
                      effective_dish_category_rules: svc.effective_dish_category_rules || [],
                      effective_dish_rule_source: svc.effective_dish_rule_source || "service",
                      allowed_dishes: svc.allowed_dishes || [],
                      requires_coverage_type_selection: Boolean(svc.requires_coverage_type_selection),
                      requires_duration_selection: Boolean(svc.requires_duration_selection),
                      min_allowed_hours: svc.min_allowed_hours,
                      max_allowed_hours: svc.max_allowed_hours,
                      default_included_hours: svc.default_included_hours,
                      requires_deliverable_selection: Boolean(svc.requires_deliverable_selection),
                      deliverables_required: svc.deliverables_required,
                      min_coverage_hours: svc.min_coverage_hours,
                      max_coverage_hours: svc.max_coverage_hours,
                      allowed_coverage_types: svc.allowed_coverage_types || [],
                      allowed_deliverables: svc.allowed_deliverables || [],
                      option_groups: svc.option_groups || [],
                      allowed_dish_ids: svc.allowed_dish_ids || [],
                      allowed_serving_style_ids: svc.allowed_serving_style_ids || [],
                      dishes: svc.dishes || [],
                      serving_styles: svc.serving_styles || [],
                      customer_options_schema: svc.customer_options_schema || ""
                    });
                  });

                  const imagesByPackage = {};
                  images.forEach(img => {
                    if (!img.image_path) return;
                    if (!imagesByPackage[img.package_id]) imagesByPackage[img.package_id] = [];
                    imagesByPackage[img.package_id].push({
                      image_path: img.image_path,
                      is_cover: Boolean(img.is_cover),
                      sort_order: Number(img.sort_order || 0)
                    });
                  });

                  const maxBookingCount = Math.max(...packages.map(item => Number(item.booking_count || 0)));

                  res.json(
                    packages.map(pkg => {
                      const gallery = imagesByPackage[pkg.id] || (pkg.image ? [{ image_path: pkg.image, is_cover: true, sort_order: 0 }] : []);
                      const coverImage = gallery.find(img => img.is_cover)?.image_path || pkg.image || gallery[0]?.image_path || "";
                      const bookingCount = Number(pkg.booking_count || 0);
                      const packageItems = byPackage[pkg.id] || [];
                      const packageServices = servicesByPackage[pkg.id] || [];
                      const availability = resolveTrustedPackageAvailability(pkg, packageItems, packageServices);

                      return {
                      id: pkg.id,
                      name: pkg.name,
                      desc: pkg.description || "Custom event package",
                      description: pkg.description || "",
                      event_type: pkg.event_type || "",
                      price: Number(pkg.price || 0),
                      min_pax: pkg.min_pax || "",
                      max_pax: pkg.max_pax || "",
                      guest_range: pkg.min_pax && pkg.max_pax ? `${pkg.min_pax}-${pkg.max_pax} pax` : "",
                      status: pkg.status || "active",
                      is_customizable: Boolean(pkg.is_customizable),
                      is_featured: bookingCount > 0 && bookingCount === maxBookingCount,
                      booking_count: bookingCount,
                      ...availability,
                      avail: availability.available_count,
                      image: coverImage,
                      cover_image: coverImage,
                      images: gallery,
                      gallery,
                      items: (byPackage[pkg.id] || []).map(it => `${it.qty_needed} ${it.item_name}`),
                      rawItems: packageItems,
                      services: packageServices.map(svc => `${svc.qty} ${svc.service_name}`),
                      rawServices: packageServices
                    };
                    })
                  );
                }
              );
            }
          );
        }
      );
    }
  );
});

async function auditExistingPackageMappings(connection, packageId) {
  const [services, inventoryItems] = await Promise.all([
    transactionQuery(
      connection,
      `SELECT ps.id, ps.service_id, ps.service_name AS configured_name, s.service_name, s.status
       FROM package_services ps
       LEFT JOIN services s ON s.id = ps.service_id
       WHERE ps.package_id = ?`,
      [packageId]
    ),
    transactionQuery(
      connection,
      `SELECT pi.id, pi.inventory_id, i.item_name, i.item_type, i.status
       FROM package_items pi
       LEFT JOIN inventory i ON i.id = pi.inventory_id
       WHERE pi.package_id = ?`,
      [packageId]
    )
  ]);
  const invalidServices = services.filter(row => !row.service_id || !row.service_name);
  const invalidItems = inventoryItems.filter(row => !row.inventory_id || !row.item_name || !["for_rent", "for_sale", "event_addon"].includes(String(row.item_type || "").toLowerCase()));
  if (PACKAGE_DIAGNOSTICS) {
    console.info("Package editor mapping audit:", {
      packageId,
      services: services.map(row => ({ id: Number(row.service_id || 0) || null, name: row.service_name || row.configured_name || null, status: row.status || null })),
      inventoryItems: inventoryItems.map(row => ({ id: Number(row.inventory_id || 0) || null, name: row.item_name || null, type: row.item_type || null, status: row.status || null }))
    });
  }
  if (invalidServices.length || invalidItems.length) {
    if (DEBUG) console.warn(`Package ${packageId} contains an invalid inventory or service relation.`);
    throw Object.assign(new Error("This package contains an invalid saved item or service mapping."), { statusCode: 409 });
  }
}

async function savePackageTransaction(connection, payload) {
  const {
    id,
    name,
    description,
    packagePrice,
    cleanStatus,
    image,
    event_type,
    minPax,
    maxPax,
    is_customizable,
    items,
    services,
    imagePaths,
    isEdit
  } = payload;
  const packageId = Number(id || 0);
  let oldImagePaths = [];
  const validatedItems = await validatePackageInventoryRelations(connection, items);
  const validatedServices = await validatePackageCateringRelations(connection, services, packageId);

  if (isEdit) {
    const existing = await transactionQuery(connection, `SELECT image FROM packages WHERE id = ? FOR UPDATE`, [packageId]);
    if (!existing.length) throw Object.assign(new Error("Package not found"), { statusCode: 404 });
    await auditExistingPackageMappings(connection, packageId);
    const savedImage = image === undefined ? (existing[0].image || null) : image;
    oldImagePaths = (await transactionQuery(connection, `SELECT COALESCE(NULLIF(image_path, ''), image_url) AS image_path FROM package_images WHERE package_id = ?`, [packageId])).map(row => row.image_path).filter(Boolean);
    await transactionQuery(connection, `DELETE psd FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE pr FROM package_service_dish_category_rules AS pr INNER JOIN package_services AS ps ON ps.id = pr.package_service_id WHERE ps.package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE FROM package_service_serving_styles WHERE package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE FROM package_items WHERE package_id = ?`, [packageId]);
    await transactionQuery(connection, `DELETE FROM package_services WHERE package_id = ?`, [packageId]);
    if (imagePaths) await transactionQuery(connection, `DELETE FROM package_images WHERE package_id = ?`, [packageId]);
    await transactionQuery(
      connection,
      `UPDATE packages SET name = ?, description = ?, price = ?, image = ?, event_type = ?, min_pax = ?, max_pax = ?, status = ?, is_customizable = ? WHERE id = ?`,
      [name, description || null, packagePrice, savedImage, event_type || null, minPax, maxPax, cleanStatus, is_customizable === "1" ? 1 : 0, packageId]
    );
  } else {
    const result = await transactionQuery(
      connection,
      `INSERT INTO packages (name, description, price, status, image, event_type, min_pax, max_pax, is_customizable, is_featured) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, description || null, packagePrice, cleanStatus, image, event_type || null, minPax, maxPax, is_customizable === "1" ? 1 : 0, 0]
    );
    payload.id = result.insertId;
  }

  const savedPackageId = Number(payload.id);
  const itemValues = validatedItems.map(item => [
    savedPackageId, Number(item.inventory_id), Number(item.qty_needed || item.qty),
    item.is_included === false || String(item.is_included) === "0" ? 0 : 1,
    item.is_priced_addon === true || String(item.is_priced_addon) === "1" ? 1 : 0,
    item.requires_variant_selection === true || String(item.requires_variant_selection) === "1" ? 1 : 0,
    item.variant_type || null,
    item.requires_reference_image === true || String(item.requires_reference_image) === "1" ? 1 : 0,
    item.reference_image_label || null, item.reference_image_help_text || null
  ]);
  if (itemValues.length) await transactionQuery(connection, `INSERT INTO package_items (package_id, inventory_id, qty_needed, is_included, is_priced_addon, requires_variant_selection, variant_type, requires_reference_image, reference_image_label, reference_image_help_text) VALUES ?`, [itemValues]);

  const serviceValues = validatedServices.map(service => [
    savedPackageId, service.service_id, Number(service.qty || 1), service.service_name || "", service.unit || "",
    service.is_included === false || String(service.is_included) === "0" ? 0 : 1,
    service.requires_reference_image === true || String(service.requires_reference_image) === "1" ? 1 : 0,
    service.reference_image_label || null, service.reference_image_help_text || null,
    service.requires_catering_dish_selection, service.requires_serving_style_selection, service.dishes_required,
    service.customer_options_schema || null, service.requires_coverage_type_selection || 0, service.requires_duration_selection || 0,
    service.min_allowed_hours ?? null, service.max_allowed_hours ?? null, service.default_included_hours ?? null,
    service.requires_deliverable_selection || 0, service.deliverables_required ?? null, service.dish_rule_mode || "inherit"
  ]);
  if (serviceValues.length) await transactionQuery(connection, `INSERT INTO package_services (package_id, service_id, qty, service_name, unit, is_included, requires_reference_image, reference_image_label, reference_image_help_text, requires_catering_dish_selection, requires_serving_style_selection, dishes_required, customer_options_schema, requires_coverage_type_selection, requires_duration_selection, min_allowed_hours, max_allowed_hours, default_included_hours, requires_deliverable_selection, deliverables_required, dish_rule_mode) VALUES ?`, [serviceValues]);

  if (imagePaths) {
    const imageValues = imagePaths.map((pathName, index) => [savedPackageId, pathName, index === 0 ? 1 : 0, index]);
    if (imageValues.length) await transactionQuery(connection, `INSERT INTO package_images (package_id, image_path, is_cover, sort_order) VALUES ?`, [imageValues]);
  }
  await syncPackageCateringRelations(connection, savedPackageId, validatedServices);
  return { packageId: savedPackageId, validatedServices, oldImagePaths };
}

function parsePackagePayloadArray(value, fieldName) {
  try {
    return parseJsonArrayField(value, fieldName);
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
}

app.post("/api/packages", requireBackOffice, upload.fields([
  { name: "image", maxCount: 1 },
  { name: "images", maxCount: 10 }
]), async (req, res) => {
  const uploadedPaths = packageRequestUploadPaths(req);
  const cleanupFailedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);
  try {
    await packageEnhancementsReady;
    await servicesTableReady;
    await cateringEnhancementsReady;
    if (packageEnhancementsError) throw packageEnhancementsError;
    if (servicesTableError) throw servicesTableError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;
    const { name, description, price, event_type, min_pax, max_pax, status, is_customizable } = req.body;
    const actor = getBackOfficeActor(req);
    const items = parsePackagePayloadArray(req.body.items, "package items");
    const services = parsePackagePayloadArray(req.body.services, "package services");
    if (!name || price === undefined) throw Object.assign(new Error("Package name and price are required"), { statusCode: 400 });
    if (!items.length && !services.length) throw Object.assign(new Error("Add at least one included inventory item or included service"), { statusCode: 400 });
    const packagePrice = Number(price);
    const minPax = min_pax ? Number(min_pax) : null;
    const maxPax = max_pax ? Number(max_pax) : null;
    if (Number.isNaN(packagePrice) || packagePrice <= 0) throw Object.assign(new Error("Invalid package price"), { statusCode: 400 });
    if ((minPax && !maxPax) || (!minPax && maxPax) || (minPax && maxPax && minPax > maxPax)) throw Object.assign(new Error("Invalid package guest range"), { statusCode: 400 });
    const imagePaths = uploadedPaths;
    const image = imagePaths[0] || null;
    const cleanStatus = ["active", "inactive", "archived"].includes(String(status || "").toLowerCase()) ? String(status).toLowerCase() : "active";
    const result = await withDbTransaction(connection => savePackageTransaction(connection, { name, description, packagePrice, cleanStatus, image, event_type, minPax, maxPax, is_customizable, items, services, imagePaths }));
    logAdminActivity({ admin_id: actor.id, admin_name: actor.name, action_type: "add", module: "package", target_id: result.packageId, target_name: name, details: "Created package " + name });
    return res.json({ message: "Package added successfully", packageId: result.packageId, image, images: imagePaths });
  } catch (error) {
    cleanupFailedUploads();
    const schemaUnavailable = error.code === "SCHEMA_NOT_READY";
    return res.status(schemaUnavailable ? 503 : (error.statusCode || 500)).json({
      message: schemaUnavailable ? "Package configuration is temporarily unavailable." : (error.message || "Unable to save package."),
      error: DEBUG && !schemaUnavailable ? error.message : undefined
    });
  }
});

app.put("/api/packages/:id", requireBackOffice, upload.fields([
  { name: "image", maxCount: 1 },
  { name: "images", maxCount: 10 }
]), async (req, res) => {
  const uploadedPaths = packageRequestUploadPaths(req);
  const cleanupFailedUploads = () => uploadedPaths.forEach(safeDeleteUploadFile);
  try {
    await packageEnhancementsReady;
    await servicesTableReady;
    await cateringEnhancementsReady;
    if (packageEnhancementsError) throw packageEnhancementsError;
    if (servicesTableError) throw servicesTableError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;
    const { id } = req.params;
    const { name, description, price, event_type, min_pax, max_pax, status, is_customizable, remove_image, existing_images } = req.body;
    const actor = getBackOfficeActor(req);
    const items = parsePackagePayloadArray(req.body.items, "package items");
    const services = parsePackagePayloadArray(req.body.services, "package services");
    if (!name || price === undefined || (!items.length && !services.length)) throw Object.assign(new Error("Name, price, and at least one included item or service are required"), { statusCode: 400 });
    let keptExistingImages = [];
    if (existing_images !== undefined) keptExistingImages = parsePackagePayloadArray(existing_images, "existing package images").filter(pathName => typeof pathName === "string" && pathName.trim()).map(pathName => pathName.trim());
    const packagePrice = Number(price);
    const minPax = min_pax ? Number(min_pax) : null;
    const maxPax = max_pax ? Number(max_pax) : null;
    if (Number.isNaN(packagePrice) || packagePrice <= 0) throw Object.assign(new Error("Invalid package price"), { statusCode: 400 });
    if ((minPax && !maxPax) || (!minPax && maxPax) || (minPax && maxPax && minPax > maxPax)) throw Object.assign(new Error("Invalid package guest range"), { statusCode: 400 });
    const shouldSyncImages = existing_images !== undefined || uploadedPaths.length || remove_image === "1";
    const finalImagePaths = shouldSyncImages ? (remove_image === "1" ? [] : [...keptExistingImages, ...uploadedPaths]) : null;
    const image = shouldSyncImages ? (finalImagePaths[0] || null) : undefined;
    const cleanStatus = ["active", "inactive", "archived"].includes(String(status || "").toLowerCase()) ? String(status).toLowerCase() : "active";
    const result = await withDbTransaction(connection => savePackageTransaction(connection, { id, name, description, packagePrice, cleanStatus, image, event_type, minPax, maxPax, is_customizable, items, services, imagePaths: finalImagePaths, isEdit: true }));
    if (result.oldImagePaths.length) result.oldImagePaths.filter(pathName => !finalImagePaths?.includes(pathName)).forEach(safeDeleteUploadFile);
    logAdminActivity({ admin_id: actor.id, admin_name: actor.name, action_type: "edit", module: "package", target_id: id, target_name: name, details: "Updated package " + name });
    return res.json({ message: "Package updated successfully", image: image === undefined ? null : image, images: finalImagePaths || [] });
  } catch (error) {
    cleanupFailedUploads();
    const schemaUnavailable = error.code === "SCHEMA_NOT_READY";
    return res.status(schemaUnavailable ? 503 : (error.statusCode || 500)).json({
      message: schemaUnavailable ? "Package configuration is temporarily unavailable." : (error.message || "Unable to save package."),
      error: DEBUG && !schemaUnavailable ? error.message : undefined
    });
  }
});
app.get("/api/packages/:id", loadOptionalSessionUser, async (req, res) => {
  const { id } = req.params;
  const hasBackOfficeAccess = BACKOFFICE_ROLES.has(req.authUser?.role);
  try {
    await packageEnhancementsReady;
    await cateringEnhancementsReady;
    if (packageEnhancementsError) throw packageEnhancementsError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;
  } catch (setupErr) {
    return res.status(503).json({ message: "Packages are temporarily unavailable." });
  }

  db.query(
    `SELECT
       p.*,
       (
         SELECT COUNT(b.id)
         FROM bookings b
         WHERE (
           b.package_id = p.id
           OR LOWER(TRIM(b.package_name)) = LOWER(TRIM(p.name))
           OR LOWER(TRIM(SUBSTRING_INDEX(b.package_name, ' x', 1))) = LOWER(TRIM(p.name))
         )
         AND LOWER(b.status) IN ('confirmed', 'completed')
       ) AS booking_count,
       (
         SELECT MAX(package_booking_count)
         FROM (
           SELECT COUNT(b2.id) AS package_booking_count
           FROM packages p2
           LEFT JOIN bookings b2
             ON (
               b2.package_id = p2.id
               OR LOWER(TRIM(b2.package_name)) = LOWER(TRIM(p2.name))
               OR LOWER(TRIM(SUBSTRING_INDEX(b2.package_name, ' x', 1))) = LOWER(TRIM(p2.name))
             )
             AND LOWER(b2.status) IN ('confirmed', 'completed')
           GROUP BY p2.id
         ) package_demand
       ) AS max_booking_count
     FROM packages p
     WHERE p.id = ?
       AND (? = 1 OR p.status = 'active')`,
    [id, hasBackOfficeAccess ? 1 : 0],
    (err, results) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!results.length) {
        return res.status(404).json({ message: "Package not found" });
      }

      const pkg = results[0];
      const bookingCount = Number(pkg.booking_count || 0);
      const maxBookingCount = Number(pkg.max_booking_count || 0);

      db.query(
        `SELECT
           pi.id AS package_item_id,
           pi.inventory_id,
           pi.qty_needed,
           pi.is_included,
           pi.is_priced_addon,
           pi.requires_variant_selection,
           pi.variant_type,
           pi.requires_reference_image,
           pi.reference_image_label,
           pi.reference_image_help_text,
           i.item_name,
           i.category,
           i.item_type,
           i.status AS inventory_status,
           i.quantity AS available_quantity,
           (
             SELECT COUNT(*)
             FROM inventory_variants iv
             WHERE iv.inventory_id = pi.inventory_id
           ) AS variant_count
         FROM package_items pi
         LEFT JOIN inventory i ON pi.inventory_id = i.id
         WHERE pi.package_id = ?
         ORDER BY pi.id ASC`,
        [id],
        (itemErr, items) => {
          if (itemErr) return res.status(500).json({ error: itemErr.message });

          db.query(
            `SELECT
               ps.id AS package_service_id,
               ps.service_id,
               ps.qty,
               COALESCE(s.service_name, ps.service_name) AS service_name,
               COALESCE(s.category, '') AS category,
               s.status AS service_status,
               ps.unit,
               ps.is_included,
               COALESCE(ps.requires_reference_image, s.requires_reference_image, 0) AS requires_reference_image,
               COALESCE(ps.reference_image_label, s.reference_image_label, '') AS reference_image_label,
               COALESCE(ps.reference_image_help_text, s.reference_image_help_text, '') AS reference_image_help_text,
               ps.requires_catering_dish_selection,
               ps.requires_serving_style_selection,
               ps.dishes_required,
               ps.dish_rule_mode,
               ps.requires_coverage_type_selection,
               ps.requires_duration_selection,
               ps.min_allowed_hours,
               ps.max_allowed_hours,
               ps.default_included_hours,
               ps.requires_deliverable_selection,
               ps.deliverables_required,
               COALESCE(ps.customer_options_schema, s.customer_options_schema, '') AS customer_options_schema
             FROM package_services ps
             LEFT JOIN services s ON ps.service_id = s.id
             WHERE ps.package_id = ?
             ORDER BY ps.id ASC`,
            [id],
            async (serviceErr, services) => {
              if (serviceErr) return res.status(500).json({ error: serviceErr.message });

              try {
                services = await enrichPackageServiceRows(
                  (services || []).map(svc => ({
                    ...svc,
                    package_id: Number(id)
                  })),
                  hasBackOfficeAccess
                );
              } catch (enrichErr) {
                return res.status(500).json({ error: enrichErr.message });
              }

              db.query(
                `SELECT COALESCE(NULLIF(image_path, ''), image_url) AS image_path, is_cover, sort_order
                 FROM package_images
                 WHERE package_id = ?
                 ORDER BY is_cover DESC, sort_order ASC, id ASC`,
                [id],
                (imageErr, images) => {
                  if (imageErr) return res.status(500).json({ error: imageErr.message });

                  const mappedItems = items.map(it => ({
                    package_item_id: it.package_item_id,
                    inventory_id: it.inventory_id,
                    item_name: it.item_name || "",
                    category: it.category || "",
                    item_type: ["for_rent", "for_sale", "event_addon"].includes(String(it.item_type || "").toLowerCase()) ? String(it.item_type).toLowerCase() : "",
                    inventory_status: it.inventory_status || "",
                    available_quantity: Number(it.available_quantity || 0),
                    qty_needed: Number(it.qty_needed || 0),
                    is_included: Boolean(it.is_included),
                    is_priced_addon: Boolean(it.is_priced_addon),
                    requires_variant_selection: Boolean(it.requires_variant_selection),
                    variant_type: it.variant_type || "",
                    requires_reference_image: Boolean(it.requires_reference_image),
                    reference_image_label: it.reference_image_label || "",
                    reference_image_help_text: it.reference_image_help_text || "",
                    variant_count: Number(it.variant_count || 0)
                  }));
                  const mappedServices = services.map(svc => ({
                    package_service_id: svc.package_service_id,
                    service_id: svc.service_id,
                    service_name: svc.service_name || "",
                    category: svc.category || "",
                    service_status: svc.service_status || "",
                    qty: Number(svc.qty || 0),
                    unit: svc.unit || "",
                    is_included: Boolean(svc.is_included),
                    requires_reference_image: isHostService(svc) ? false : Boolean(svc.requires_reference_image),
                    reference_image_label: svc.reference_image_label || "",
                    reference_image_help_text: svc.reference_image_help_text || "",
                    requires_catering_dish_selection: Boolean(svc.requires_catering_dish_selection),
                    requires_serving_style_selection: Boolean(svc.requires_serving_style_selection),
                    dishes_required: svc.dishes_required || "",
                    dish_rule_mode: svc.dish_rule_mode || "inherit",
                    dish_category_rules: svc.dish_category_rules || [],
                    package_dish_category_rules: svc.package_dish_category_rules || [],
                    effective_dish_category_rules: svc.effective_dish_category_rules || [],
                    effective_dish_rule_source: svc.effective_dish_rule_source || "service",
                    allowed_dishes: svc.allowed_dishes || [],
                    requires_coverage_type_selection: Boolean(svc.requires_coverage_type_selection),
                    requires_duration_selection: Boolean(svc.requires_duration_selection),
                    min_allowed_hours: svc.min_allowed_hours,
                    max_allowed_hours: svc.max_allowed_hours,
                    default_included_hours: svc.default_included_hours,
                    requires_deliverable_selection: Boolean(svc.requires_deliverable_selection),
                    deliverables_required: svc.deliverables_required,
                    min_coverage_hours: svc.min_coverage_hours,
                    max_coverage_hours: svc.max_coverage_hours,
                    allowed_coverage_types: svc.allowed_coverage_types || [],
                    allowed_deliverables: svc.allowed_deliverables || [],
                    option_groups: svc.option_groups || [],
                    allowed_dish_ids: svc.allowed_dish_ids || [],
                    allowed_serving_style_ids: svc.allowed_serving_style_ids || [],
                    dishes: svc.dishes || [],
                    serving_styles: svc.serving_styles || [],
                    customer_options_schema: svc.customer_options_schema || ""
                  }));
                  const availability = resolveTrustedPackageAvailability(pkg, mappedItems, mappedServices);
                  const gallery = images.filter(image => image.image_path);
                  const coverImage = gallery.find(image => Boolean(image.is_cover))?.image_path || pkg.image || gallery[0]?.image_path || "";

                  res.json({
                    id: pkg.id,
                    name: pkg.name,
                    description: pkg.description || "",
                    event_type: pkg.event_type || "",
                    price: Number(pkg.price || 0),
                    min_pax: pkg.min_pax || "",
                    max_pax: pkg.max_pax || "",
                    status: pkg.status || "active",
                    is_customizable: Boolean(pkg.is_customizable),
                    is_featured: bookingCount > 0 && bookingCount === maxBookingCount,
                    booking_count: bookingCount,
                    ...availability,
                    avail: availability.available_count,
                    image: coverImage,
                    cover_image: coverImage,
                    images: gallery.length ? gallery : (pkg.image ? [{ image_path: pkg.image, is_cover: true, sort_order: 0 }] : []),
                    items: mappedItems,
                    services: mappedServices
                  });
                }
              );
            }
          );
        }
      );
    }
  );
});



app.delete("/api/packages/:id", requireBackOffice, async (req, res) => {
  const { id } = req.params;
  const actor = getBackOfficeActor(req);

  try {
    await packageEnhancementsReady;
    await cateringEnhancementsReady;
    if (packageEnhancementsError) throw packageEnhancementsError;
    if (cateringEnhancementsError) throw cateringEnhancementsError;

    const result = await withDbTransaction(async connection => {
      const rows = await transactionQuery(connection, "SELECT name, image FROM packages WHERE id = ? FOR UPDATE", [id]);
      if (!rows.length) throw Object.assign(new Error("Package not found"), { statusCode: 404 });

      const packageName = rows[0].name || "Unknown Package";
      const usageRows = await transactionQuery(
        connection,
        "SELECT COUNT(*) AS total FROM bookings WHERE package_id = ? OR LOWER(TRIM(package_name)) = LOWER(TRIM(?)) OR LOWER(TRIM(SUBSTRING_INDEX(package_name, ' x', 1))) = LOWER(TRIM(?))",
        [id, packageName, packageName]
      );
      if (Number(usageRows[0]?.total || 0) > 0) {
        throw Object.assign(new Error("This package cannot be deleted because it is already used in bookings."), { statusCode: 409 });
      }

      const imageRows = await transactionQuery(connection, "SELECT COALESCE(NULLIF(image_path, ''), image_url) AS image_path FROM package_images WHERE package_id = ?", [id]);
      await transactionQuery(connection, "DELETE psd FROM package_service_dishes AS psd INNER JOIN package_services AS ps ON ps.id = psd.package_service_id WHERE ps.package_id = ?", [id]);
      await transactionQuery(connection, "DELETE pr FROM package_service_dish_category_rules AS pr INNER JOIN package_services AS ps ON ps.id = pr.package_service_id WHERE ps.package_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_serving_styles WHERE package_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_coverage_types WHERE package_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_service_deliverables WHERE package_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_items WHERE package_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_services WHERE package_id = ?", [id]);
      await transactionQuery(connection, "DELETE FROM package_images WHERE package_id = ?", [id]);
      const deleteResult = await transactionQuery(connection, "DELETE FROM packages WHERE id = ?", [id]);
      if (!deleteResult.affectedRows) throw Object.assign(new Error("Package not found"), { statusCode: 404 });

      return {
        packageName,
        imagePaths: [rows[0].image, ...imageRows.map(row => row.image_path)].filter(Boolean)
      };
    });

    result.imagePaths.forEach(safeDeleteUploadFile);
    logAdminActivity({
      admin_id: actor.id,
      admin_name: actor.name,
      action_type: "delete",
      module: "package",
      target_id: id,
      target_name: result.packageName,
      details: "Deleted package \"" + result.packageName + "\""
    });
    return res.json({ message: "Package deleted successfully." });
  } catch (error) {
    if (error.code === "SCHEMA_NOT_READY") {
      return res.status(503).json({
        message: "Package configuration is temporarily unavailable."
      });
    }
    console.error("DELETE /api/packages failed:", error);
    return res.status(error.statusCode || 500).json({
      message: error.statusCode === 404 || error.statusCode === 409 ? error.message : "Unable to delete the package.",
      error: DEBUG ? error.message : undefined
    });
  }
});
app.get("/api/admin-sales-orders", requireBackOffice, async (req, res) => {
    try {
    const dateRange = cleanAdminFilter(req.query.date_range);
    const paymentType = cleanAdminFilter(req.query.payment_type);
    const source = cleanAdminFilter(req.query.source);
    const status = cleanAdminFilter(req.query.status);
    const search = cleanAdminFilter(req.query.search).toLowerCase();

    const whereParts = [`so.status <> 'awaiting_payment'`];
    const params = [];

    addAdminDateFilter(whereParts, params, `COALESCE(so.paid_at, so.created_at)`, dateRange);

    if (paymentType && paymentType !== "sales_order") {
      whereParts.push(`1 = 0`);
    }

    if (source && source !== "Sales Orders") {
      whereParts.push(`1 = 0`);
    }

    if (status) {
      whereParts.push(`(so.status = ? OR so.payment_status = ?)`);
      params.push(status, status);
    }

    if (search) {
      whereParts.push(`
        LOWER(CONCAT_WS(' ',
          so.order_code,
          so.receipt_code,
          so.customer_name,
          so.fulfillment_method,
          so.payment_status,
          so.status,
          COALESCE(item_summary.items_text, '')
        )) LIKE ?
      `);
      params.push(`%${search}%`);
    }

    const orders = await dbQuery(`
      SELECT
        so.id,
        so.order_code,
        so.customer_id,
        so.customer_name,
        so.fulfillment_method,
        so.delivery_address,
        DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(so.pickup_time, '%H:%i') AS pickup_time,
        so.notes,
        so.total_amount,
        so.payment_status,
        so.status,
        DATE_FORMAT(COALESCE(so.paid_at, so.created_at), '%Y-%m-%d') AS date,
        DATE_FORMAT(so.created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(so.paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        so.receipt_code,
        COALESCE(item_summary.item_count, 0) AS item_count,
        COALESCE(item_summary.items_text, '') AS items_text
      FROM sales_orders so
      LEFT JOIN (
        SELECT
          order_id,
          COUNT(*) AS item_count,
          GROUP_CONCAT(
            CONCAT(
              item_name,
              CASE
                WHEN COALESCE(selected_color, '') <> ''
                  OR COALESCE(selected_size, '') <> ''
                THEN CONCAT(
                  ' (',
                  COALESCE(selected_color, ''),
                  CASE
                    WHEN COALESCE(selected_color, '') <> ''
                      AND COALESCE(selected_size, '') <> ''
                    THEN ' / '
                    ELSE ''
                  END,
                  COALESCE(selected_size, ''),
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
      ) item_summary ON item_summary.order_id = so.id
      WHERE ${whereParts.join(" AND ")}
      ORDER BY COALESCE(so.paid_at, so.created_at) DESC, so.id DESC
    `, params);

    const normalizedOrders = (orders || []).map(order => ({
      ...order,
      total_amount: Number(order.total_amount || 0),
      item_count: Number(order.item_count || 0)
    }));

    const totalSalesRevenue = normalizedOrders.reduce((sum, order) => {
      const isPaid = String(order.payment_status || "").toLowerCase() === "paid";
      const isCancelled = String(order.status || "").toLowerCase() === "cancelled";

      if (!isPaid || isCancelled) return sum;

      return sum + Number(order.total_amount || 0);
    }, 0);

    const pendingSalesOrders = normalizedOrders.filter(order => {
      return String(order.status || "").toLowerCase() === "pending";
    }).length;

    res.json({
      orders: normalizedOrders,
      totalSalesRevenue,
      count: normalizedOrders.length,
      pendingSalesOrders
    });
  } catch (error) {
    console.error("Admin sales orders error:", error);

    res.status(500).json({
      message: "Failed to load sales orders.",
      error: error.message
    });
  }
});

function cleanAdminFilter(value) {
  return String(value || "").trim();
}

function normalizeAdminDateRangeInput(value) {
  const raw = cleanAdminFilter(value);

  if (!raw) return "";

  return raw
    .replace(/^(\d{4}-\d{2}-\d{2})\s*(?:to|[-–])\s*(\d{4}-\d{2}-\d{2})$/i, "$1 - $2")
    .replace(/^(\d{4}-\d{2})\s*(?:to|[-–])\s*(\d{4}-\d{2})$/i, "$1 - $2")
    .replace(/^(\d{4})\s*(?:to|[-–])\s*(\d{4})$/i, "$1 - $2")
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ");
}

function parseAdminDateRangeFilter(rawValue) {
  const raw = normalizeAdminDateRangeInput(rawValue);
  if (!raw) return null;

  const pad = value => String(value).padStart(2, "0");

  const parts = raw
    .replace(/\s+to\s+/i, " - ")
    .replace(/\s+–\s+/g, " - ")
    .split(/\s+-\s+/)
    .map(part => part.trim())
    .filter(Boolean);

  const first = parts[0];
  const last = parts[1] || parts[0];

  if (!first) return null;

  if (parts.length === 1 && /^\d{4}$/.test(first)) {
    const year = Number(first);
    return {
      start: `${year}-01-01 00:00:00`,
      end: `${year}-12-31 23:59:59`
    };
  }

  if (parts.length === 1 && /^\d{4}-\d{2}$/.test(first)) {
    const [year, month] = first.split("-").map(Number);
    return {
      start: `${year}-${pad(month)}-01 00:00:00`,
      end: `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())} 23:59:59`
    };
  }

  if (parts.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(first)) {
    return {
      start: `${first} 00:00:00`,
      end: `${first} 23:59:59`
    };
  }

  const parseBoundary = (value, useEnd) => {
    if (/^\d{4}$/.test(value)) {
      const year = Number(value);
      return useEnd
        ? `${year}-12-31`
        : `${year}-01-01`;
    }

    if (/^\d{4}-\d{2}$/.test(value)) {
      const [year, month] = value.split("-").map(Number);
      return useEnd
        ? `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`
        : `${year}-${pad(month)}-01`;
    }

    return value.slice(0, 10);
  };

  return {
    start: `${parseBoundary(first, false)} 00:00:00`,
    end: `${parseBoundary(last, true)} 23:59:59`
  };
}

function addAdminDateFilter(whereParts, params, dateExpression, rawDateRange) {
  const range = parseAdminDateRangeFilter(rawDateRange);
  if (!range) return;

  whereParts.push(`${dateExpression} BETWEEN ? AND ?`);
  params.push(range.start, range.end);
}

app.get("/api/admin-sales-orders/:id", requireBackOffice, async (req, res) => {
    const { id } = req.params;

  try {
    const orders = await dbQuery(
      `
      SELECT
        id,
        order_code,
        customer_id,
        customer_name,
        fulfillment_method,
        delivery_address,
        DATE_FORMAT(pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(pickup_time, '%H:%i') AS pickup_time,
        notes,
        total_amount,
        payment_status,
        status,
        DATE_FORMAT(created_at, '%Y-%m-%d %h:%i %p') AS created_at
      FROM sales_orders
      WHERE id = ?
      LIMIT 1
      `,
      [id]
    );

    if (!orders.length) {
      return res.status(404).json({ message: "Sales order not found." });
    }

    const items = await dbQuery(
      `
      SELECT
        id,
        order_id,
        inventory_id,
        variant_id,
        item_name,
        selected_color,
        selected_size,
        qty,
        unit_price,
        image,
        qty * unit_price AS subtotal
      FROM sales_order_items
      WHERE order_id = ?
      ORDER BY id ASC
      `,
      [id]
    );

    res.json({
      order: {
        ...orders[0],
        total_amount: Number(orders[0].total_amount || 0)
      },
      items: (items || []).map(item => ({
        ...item,
        qty: Number(item.qty || 0),
        unit_price: Number(item.unit_price || 0),
        subtotal: Number(item.subtotal || 0)
      }))
    });
  } catch (error) {
    console.error("Sales order details error:", error);
    res.status(500).json({
      message: "Failed to load sales order details.",
      error: error.message
    });
  }
});

app.get("/api/customer-sales-orders", requireCustomer, async (req, res) => {
  const customerId = Number(req.authUser.id);

  try {
    const orders = await dbQuery(
      `
      SELECT
        so.id,
        so.order_code,
        so.customer_id,
        so.customer_name,
        so.fulfillment_method,
        so.delivery_address,
        DATE_FORMAT(so.pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(pickup_time, '%H:%i') AS pickup_time,
        so.notes,
        so.total_amount,
        so.amount_paid,
        so.payment_status,
        so.status,
        so.receipt_code,
        so.receipt_qr_token,
        DATE_FORMAT(so.created_at, '%Y-%m-%d') AS date,
        DATE_FORMAT(so.created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(so.paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        DATE_FORMAT(so.completed_at, '%Y-%m-%d %h:%i %p') AS completed_at,
        COALESCE(item_summary.item_count, 0) AS item_count,
        COALESCE(item_summary.items_text, '') AS items_text
      FROM sales_orders so
      LEFT JOIN (
        SELECT
          order_id,
          COUNT(*) AS item_count,
          GROUP_CONCAT(
            CONCAT(
              item_name,
              CASE
                WHEN COALESCE(selected_color, '') <> '' OR COALESCE(selected_size, '') <> ''
                THEN CONCAT(
                  ' (',
                  COALESCE(selected_color, ''),
                  CASE
                    WHEN COALESCE(selected_color, '') <> '' AND COALESCE(selected_size, '') <> ''
                    THEN ' / '
                    ELSE ''
                  END,
                  COALESCE(selected_size, ''),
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
      ) item_summary ON item_summary.order_id = so.id
      WHERE so.customer_id = ?
        AND so.status <> 'awaiting_payment'
      ORDER BY so.id DESC
      `,
      [customerId]
    );

    const orderIds = (orders || []).map(order => Number(order.id)).filter(Boolean);
    let itemsByOrder = new Map();

    if (orderIds.length) {
      const items = await dbQuery(
        `
        SELECT
          order_id,
          inventory_id,
          variant_id,
          item_name,
          selected_color,
          selected_size,
          qty,
          unit_price,
          image,
          qty * unit_price AS subtotal
        FROM sales_order_items
        WHERE order_id IN (?)
        ORDER BY id ASC
        `,
        [orderIds]
      );

      itemsByOrder = (items || []).reduce((map, item) => {
        const orderId = Number(item.order_id || 0);
        if (!map.has(orderId)) map.set(orderId, []);
        map.get(orderId).push({
          ...item,
          qty: Number(item.qty || 0),
          unit_price: Number(item.unit_price || 0),
          subtotal: Number(item.subtotal || 0)
        });
        return map;
      }, new Map());
    }

    res.json({
      orders: (orders || []).map(order => ({
        ...order,
        total_amount: Number(order.total_amount || 0),
        amount_paid: Number(order.amount_paid || 0),
        item_count: Number(order.item_count || 0),
        items: itemsByOrder.get(Number(order.id)) || []
      }))
    });
  } catch (error) {
    console.error("Customer sales orders error:", error);
    res.status(500).json({
      message: "Failed to load customer sales orders.",
      error: error.message
    });
  }
});

app.get("/api/customer-sales-orders/:id", requireCustomer, async (req, res) => {
  const orderId = Number(req.params.id || 0);
  const customerId = Number(req.authUser.id);

  if (!orderId) {
    return res.status(400).json({
      message: "Valid sales order id is required."
    });
  }

  try {
    const orders = await dbQuery(
      `
      SELECT
        id,
        order_code,
        customer_id,
        customer_name,
        fulfillment_method,
        delivery_address,
        DATE_FORMAT(pickup_date, '%Y-%m-%d') AS pickup_date,
        DATE_FORMAT(pickup_time, '%H:%i') AS pickup_time,
        notes,
        total_amount,
        amount_paid,
        payment_status,
        status,
        receipt_code,
        receipt_qr_token,
        DATE_FORMAT(created_at, '%Y-%m-%d %h:%i %p') AS created_at,
        DATE_FORMAT(paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
        DATE_FORMAT(completed_at, '%Y-%m-%d %h:%i %p') AS completed_at
      FROM sales_orders
      WHERE id = ?
        AND customer_id = ?
        AND status <> 'awaiting_payment'
      LIMIT 1
      `,
      [orderId, customerId]
    );

    if (!orders.length) {
      return res.status(404).json({ message: "Sales order not found." });
    }

    const items = await dbQuery(
      `
      SELECT
        id,
        order_id,
        inventory_id,
        variant_id,
        item_name,
        selected_color,
        selected_size,
        qty,
        unit_price,
        image,
        qty * unit_price AS subtotal
      FROM sales_order_items
      WHERE order_id = ?
      ORDER BY id ASC
      `,
      [orderId]
    );

    res.json({
      order: {
        ...orders[0],
        total_amount: Number(orders[0].total_amount || 0),
        amount_paid: Number(orders[0].amount_paid || 0)
      },
      items: (items || []).map(item => ({
        ...item,
        qty: Number(item.qty || 0),
        unit_price: Number(item.unit_price || 0),
        subtotal: Number(item.subtotal || 0)
      }))
    });
  } catch (error) {
    console.error("Customer sales order details error:", error);
    res.status(500).json({
      message: "Failed to load sales order receipt.",
      error: error.message
    });
  }
});


app.put("/api/admin-sales-orders/:id/status", requireBackOffice, async (req, res) => {

  const { id } = req.params;
  const { payment_status, status } = req.body;

  const allowedPaymentStatuses = ["unpaid", "partial", "paid", "refunded"];
  const allowedOrderStatuses = ["pending", "preparing", "ready", "completed", "cancelled"];

  const nextPaymentStatus = String(payment_status || "").toLowerCase();
  const nextStatus = String(status || "").toLowerCase();

  if (!allowedPaymentStatuses.includes(nextPaymentStatus)) {
    return res.status(400).json({ message: "Invalid payment status." });
  }

  if (!allowedOrderStatuses.includes(nextStatus)) {
    return res.status(400).json({ message: "Invalid order status." });
  }

  try {
    await dbQuery(
      `
      UPDATE sales_orders
      SET payment_status = ?, status = ?
      WHERE id = ?
      `,
      [nextPaymentStatus, nextStatus, id]
    );

    res.json({ message: "Sales order status updated successfully." });
  } catch (error) {
    console.error("Update sales order status error:", error);
    res.status(500).json({
      message: "Failed to update sales order status.",
      error: error.message
    });
  }
});

app.get("/api/admin-sales", requireBackOffice, (req, res) => {
  const dateRange = cleanAdminFilter(req.query.date_range);
  const paymentType = cleanAdminFilter(req.query.payment_type);
  const source = cleanAdminFilter(req.query.source);
  const status = cleanAdminFilter(req.query.status);
  const search = cleanAdminFilter(req.query.search).toLowerCase();

  const whereParts = [`x.date_raw IS NOT NULL`];
  const params = [];

  addAdminDateFilter(whereParts, params, `x.date_raw`, dateRange);

  if (paymentType) {
    whereParts.push(`x.payment_type = ?`);
    params.push(paymentType);
  }

  if (source) {
    whereParts.push(`(x.category_label = ? OR x.source_label = ? OR x.source_type = ?)`);
    params.push(source, source, source);
  }

  if (status) {
    whereParts.push(`(x.status = ? OR x.payment_status = ? OR x.booking_payment_status = ?)`);
    params.push(status, status, status);
  }

  if (search) {
    whereParts.push(`
      LOWER(CONCAT_WS(' ',
        x.receipt_no,
        x.booking_code,
        x.customer_name,
        x.payment_type,
        x.method,
        x.payment_method,
        x.source,
        x.source_type,
        x.source_label,
        x.category_label,
        x.status,
        x.payment_status,
        x.package_name
      )) LIKE ?
    `);
    params.push(`%${search}%`);
  }

  db.query(
    `
    SELECT *
    FROM (
      SELECT
        t.id,
        t.booking_id,
        t.sales_order_id,
        t.customer_id,
        t.receipt_no,
        t.payment_type,
        t.total_amount,
        t.amount,
        t.amount_paid,
        COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS collected_amount,
        COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS paid_amount_display,
        t.balance_after,
        t.method,
        t.payment_method,
        t.status,
        COALESCE(t.payment_status, b.payment_status) AS payment_status,
        DATE_FORMAT(t.transaction_date, '%Y-%m-%d %H:%i:%s') AS transaction_date,
        DATE_FORMAT(t.paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at,
        DATE_FORMAT(t.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
        COALESCE(t.paid_at, t.transaction_date, t.created_at) AS date_raw,
        DATE_FORMAT(COALESCE(t.paid_at, t.transaction_date, t.created_at, NOW()), '%Y-%m-%d') AS date,
        t.paymongo_checkout_id,
        t.paymongo_payment_id,
        b.booking_code,
        b.customer_name,
        b.subtotal AS booking_total,
        b.amount AS booking_amount,
        b.status AS booking_status,
        b.payment_status AS booking_payment_status,
        b.package_id,
        COALESCE(
          NULLIF(TRIM(p.name), ''),
          NULLIF(TRIM(b.package_name), ''),
          'Custom Order'
        ) AS package_name,
        CASE
          WHEN t.booking_id IS NOT NULL THEN 'booking'
          WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
          ELSE 'manual'
        END AS source,
        CASE
          WHEN t.booking_id IS NOT NULL THEN 'booking'
          WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
          ELSE 'manual'
        END AS source_type,
        CASE
          WHEN t.sales_order_id IS NOT NULL THEN 'Sales Orders'
          WHEN t.booking_id IS NOT NULL AND (
            b.package_id IS NOT NULL
            OR NULLIF(TRIM(COALESCE(b.package_name, '')), '') IS NOT NULL
          ) THEN 'Packages'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('service', 'services') THEN 'Services'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('catering') THEN 'Catering'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('photography', 'photography & video', 'photography/video') THEN 'Photography & Video'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('host/emcee', 'host / emcee', 'host', 'emcee') THEN 'Host / Emcee'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('clown', 'magician', 'mascot', 'magic') THEN 'Clown / Magician'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('sound', 'sound operator', 'sounds operator', 'audio operator') THEN 'Sound Operator'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('light', 'light operator', 'lights operator', 'lighting operator') THEN 'Light Operator'
          WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('styling & decoration', 'styling/decoration', 'styling and decoration') THEN 'Others'
          WHEN t.booking_id IS NOT NULL THEN 'Bookings'
          ELSE 'Others'
        END AS category_label,
        CASE
          WHEN t.sales_order_id IS NOT NULL THEN 'Sales Orders / Items Sold'
          WHEN t.booking_id IS NOT NULL AND (
            b.package_id IS NOT NULL
            OR NULLIF(TRIM(COALESCE(b.package_name, '')), '') IS NOT NULL
          ) THEN 'Package / Booking Payments'
          WHEN t.booking_id IS NOT NULL THEN 'Booking Payments'
          ELSE 'Other Receipts'
        END AS source_label
      FROM transactions t
      LEFT JOIN bookings b ON t.booking_id = b.id
      LEFT JOIN packages p ON b.package_id = p.id
    ) x
    WHERE ${whereParts.join(" AND ")}
    ORDER BY x.date_raw DESC, x.id DESC
    `,
    params,
    (err, rows) => {
      if (err) {
        console.error("admin-sales query error:", err);
        return res.status(500).json({ error: err.message });
      }

      const transactions = rows || [];

      const bookingMap = new Map();
      transactions.forEach(t => {
        const bookingId = Number(t.booking_id || 0);
        const bookingTotal = Number(t.booking_total || t.booking_amount || 0);
        const bookingStatus = String(t.booking_status || "").toLowerCase();

        if (
          bookingId &&
          bookingTotal > 0 &&
          (bookingStatus === "confirmed" || bookingStatus === "completed")
        ) {
          bookingMap.set(bookingId, bookingTotal);
        }
      });

      const totalRevenue = [...bookingMap.values()].reduce((a, v) => a + v, 0);
      const paidRevenue = transactions.reduce((a, t) => a + Number(t.collected_amount || 0), 0);

      return res.json({
        transactions,
        totalRevenue,
        paidRevenue,
        count: transactions.length,
        avgPerBooking: bookingMap.size ? totalRevenue / bookingMap.size : 0
      });
    }
  );
});

app.get("/api/admin-transaction-collections", requireBackOffice, async (req, res) => {
    try {
    const now = new Date();
    const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthLongLabels = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const collectedStatuses = ["paid", "partial", "success", "completed"];
    const excludedStatuses = ["pending", "unpaid", "failed", "cancelled", "canceled", "awaiting_payment", "refunded"];
    const clean = value => String(value || "").trim();
    const pad = value => String(value).padStart(2, "0");
    const parseDateRange = () => {
      const rawRange = clean(req.query.date_range);
      const selectedYear = clean(req.query.selected_year);
      const selectedMonth = clean(req.query.selected_month);
      let type = "default";
      let startDate = `${now.getFullYear()}-01-01`;
      let endDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate())}`;

      const applyRaw = (raw) => {
        if (!raw) return false;
        const parts = raw
          .replace(/\s+to\s+/i, " - ")
          .replace(/\s+–\s+/g, " - ")
          .split(/\s+-\s+/)
          .map(part => part.trim())
          .filter(Boolean);
        const first = parts[0];
        const last = parts[1] || parts[0];
        if (!first) return false;

        if (parts.length === 1 && /^\d{4}$/.test(first)) {
          const year = Number(first);
          const lastMonth = year === now.getFullYear() ? now.getMonth() : 11;
          type = "year";
          startDate = `${year}-01-01`;
          endDate = `${year}-${pad(lastMonth + 1)}-${pad(new Date(year, lastMonth + 1, 0).getDate())}`;
          return true;
        }

        if (parts.length === 1 && /^\d{4}-\d{2}$/.test(first)) {
          const [year, month] = first.split("-").map(Number);
          type = "month";
          startDate = `${year}-${pad(month)}-01`;
          endDate = `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`;
          return true;
        }

        if (parts.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(first)) {
          type = "date";
          startDate = first;
          endDate = first;
          return true;
        }

        const parseBoundary = (value, useEnd) => {
          if (/^\d{4}-\d{2}$/.test(value)) {
            const [year, month] = value.split("-").map(Number);
            return useEnd
              ? `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`
              : `${year}-${pad(month)}-01`;
          }
          return value.slice(0, 10);
        };
        type = "range";
        startDate = parseBoundary(first, false);
        endDate = parseBoundary(last, true);
        return true;
      };

      if (rawRange) applyRaw(rawRange);
      if (selectedYear && /^\d{4}$/.test(selectedYear)) applyRaw(selectedYear);
      if (selectedMonth && /^\d{4}-\d{2}$/.test(selectedMonth)) applyRaw(selectedMonth);
      if (clean(req.query.start_date || req.query.date_from)) {
        type = clean(req.query.end_date || req.query.date_to) ? "range" : "date";
        startDate = clean(req.query.start_date || req.query.date_from).slice(0, 10);
        endDate = clean(req.query.end_date || req.query.date_to).slice(0, 10) || startDate;
      }

      return { type, startDate, endDate };
    };

    const parsedRange = parseDateRange();
    let { type, startDate, endDate } = parsedRange;

    const start = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${endDate}T00:00:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return res.status(400).json({ message: "Invalid collection date filter." });
    }

    const startBound = `${startDate} 00:00:00`;
    const endBound = `${endDate} 23:59:59`;
    const paymentType = clean(req.query.payment_type);
    const source = clean(req.query.source);
    const status = clean(req.query.status);
    const search = clean(req.query.search).toLowerCase();
    const sameYear = start.getFullYear() === end.getFullYear();
    const collectionLabel =
      type === "default" ? "This Month's Collections" :
      type === "year" ? "Selected Year Collections" :
      type === "month" ? "Selected Month Collections" :
      "Selected Period Collections";
    const collectionSubtitle =
      type === "default" ? `Collected in ${monthLongLabels[now.getMonth()]} ${now.getFullYear()}` :
      type === "year" ? `Collected in ${start.getFullYear()}` :
      type === "month" ? `Collected in ${monthLongLabels[start.getMonth()]} ${start.getFullYear()}` :
      type === "date" ? `Collected on ${start.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}` :
      `Collected from ${monthLabels[start.getMonth()]}${type === "range" && start.getDate() !== 1 ? ` ${start.getDate()},` : ""} ${start.getFullYear()} to ${monthLabels[end.getMonth()]}${end.getDate() !== new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate() ? ` ${end.getDate()},` : ""} ${end.getFullYear()}`;
    const chartRangeLabel =
      type === "date" ? start.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) :
      sameYear
        ? `${monthLabels[start.getMonth()]}${start.getMonth() === end.getMonth() ? "" : `-${monthLabels[end.getMonth()]}`} ${start.getFullYear()}`
        : `${monthLabels[start.getMonth()]} ${start.getFullYear()}-${monthLabels[end.getMonth()]} ${end.getFullYear()}`;

    const baseRowsSql = `
      SELECT *
      FROM (
        SELECT
          t.id,
          t.receipt_no,
          t.booking_id,
          t.sales_order_id,
          t.payment_type,
          t.method,
          t.payment_method,
          t.status,
          t.payment_status,
          t.balance_after,
          b.booking_code,
          b.customer_name,
          b.package_id,
          b.package_name,
          b.event_type,
          COALESCE(t.paid_at, t.transaction_date, t.created_at) AS paid_date,
          COALESCE(NULLIF(t.amount, 0), NULLIF(t.amount_paid, 0), 0) AS collected_amount,
          CASE
            WHEN t.sales_order_id IS NOT NULL THEN 'sales_order'
            WHEN t.booking_id IS NOT NULL THEN 'booking'
            ELSE 'manual'
          END AS source,
          CASE
            WHEN t.sales_order_id IS NOT NULL THEN 'Sales Orders'
            WHEN t.booking_id IS NOT NULL AND (
              b.package_id IS NOT NULL
              OR NULLIF(TRIM(COALESCE(b.package_name, '')), '') IS NOT NULL
            ) THEN 'Packages'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('service', 'services') THEN 'Services'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('catering') THEN 'Catering'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('photography', 'photography & video', 'photography/video') THEN 'Photography & Video'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('host/emcee', 'host / emcee', 'host', 'emcee') THEN 'Host / Emcee'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('clown', 'magician', 'mascot', 'magic') THEN 'Clown / Magician'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('sound', 'sound operator', 'sounds operator', 'audio operator') THEN 'Sound Operator'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('light', 'light operator', 'lights operator', 'lighting operator') THEN 'Light Operator'
            WHEN t.booking_id IS NOT NULL AND LOWER(TRIM(COALESCE(b.event_type, ''))) IN ('styling & decoration', 'styling/decoration', 'styling and decoration') THEN 'Others'
            WHEN t.booking_id IS NOT NULL THEN 'Bookings'
            ELSE 'Others'
          END AS category_label
        FROM transactions t
        LEFT JOIN bookings b ON t.booking_id = b.id
        UNION ALL
        SELECT
          so.id,
          so.receipt_code AS receipt_no,
          NULL AS booking_id,
          so.id AS sales_order_id,
          'sales_order' AS payment_type,
          '' AS method,
          '' AS payment_method,
          so.status,
          so.payment_status,
          0 AS balance_after,
          so.order_code AS booking_code,
          so.customer_name,
          NULL AS package_id,
          NULL AS package_name,
          NULL AS event_type,
          COALESCE(so.paid_at, so.created_at) AS paid_date,
          COALESCE(NULLIF(so.amount_paid, 0), 0) AS collected_amount,
          'sales_order' AS source,
          'Sales Orders' AS category_label
        FROM sales_orders so
        WHERE NOT EXISTS (
          SELECT 1
          FROM transactions t2
          WHERE t2.sales_order_id = so.id
        )
      ) x
      WHERE x.paid_date IS NOT NULL
        AND x.paid_date BETWEEN ? AND ?
        AND (
          LOWER(COALESCE(x.status, '')) IN (?)
          OR LOWER(COALESCE(x.payment_status, '')) IN (?)
        )
        AND LOWER(COALESCE(x.status, '')) NOT IN (?)
        AND LOWER(COALESCE(x.payment_status, '')) NOT IN (?)
    `;
    const baseParams = [startBound, endBound, collectedStatuses, collectedStatuses, excludedStatuses, excludedStatuses];
    const filtersSql = [];
    const filterParams = [];
    if (paymentType) {
      filtersSql.push("x.payment_type = ?");
      filterParams.push(paymentType);
    }
    if (source) {
      filtersSql.push("x.category_label = ?");
      filterParams.push(source);
    }
    if (status) {
      filtersSql.push("(x.status = ? OR x.payment_status = ?)");
      filterParams.push(status, status);
    }
    if (search) {
      filtersSql.push(`LOWER(CONCAT_WS(' ', x.receipt_no, x.booking_code, x.customer_name, x.payment_type, x.method, x.payment_method, x.source, x.category_label, x.status, x.payment_status)) LIKE ?`);
      filterParams.push(`%${search}%`);
    }
    const whereSuffix = filtersSql.length ? ` AND ${filtersSql.join(" AND ")}` : "";
    const params = [...baseParams, ...filterParams];

    const transactionRows = await dbQuery(
      `
      SELECT
        YEAR(paid_date) AS year_num,
        MONTH(paid_date) AS month_num,
        COALESCE(SUM(collected_amount), 0) AS total
      FROM (${baseRowsSql}${whereSuffix}) filtered_rows
      GROUP BY YEAR(paid_date), MONTH(paid_date)
      ORDER BY month_num ASC
      `,
      params
    );

    const categoryRows = await dbQuery(
      `
      SELECT
        COALESCE(NULLIF(TRIM(category_label), ''), 'Others') AS label,
        COALESCE(SUM(collected_amount), 0) AS total
      FROM (${baseRowsSql}${whereSuffix}) filtered_rows
      GROUP BY COALESCE(NULLIF(TRIM(category_label), ''), 'Others')
      ORDER BY total DESC, label ASC
      `,
      params
    );

    const kpiRows = await dbQuery(
      `
      SELECT
        COUNT(*) AS total_transactions,
        COALESCE(SUM(collected_amount), 0) AS selected_period_collections,
        SUM(CASE
          WHEN (
            LOWER(COALESCE(payment_type, '')) = 'partial_payment'
            OR LOWER(COALESCE(payment_status, '')) = 'partial'
            OR LOWER(COALESCE(status, '')) = 'partial'
          )
          AND COALESCE(balance_after, 1) > 0
          THEN 1 ELSE 0
        END) AS partial_payments,
        SUM(CASE WHEN LOWER(COALESCE(status, payment_status, payment_type, '')) IN ('paid', 'success', 'completed', 'full', 'full payment', 'full_payment') THEN 1 ELSE 0 END) AS full_payments
      FROM (${baseRowsSql}${whereSuffix}) filtered_rows
      `,
      params
    );

    const totals = new Map();
    (transactionRows || []).forEach(row => {
      const rowYear = Number(row.year_num || 0);
      const month = Number(row.month_num || 0);
      if (month < 1 || month > 12) return;
      const key = `${rowYear}-${month}`;
      totals.set(key, (totals.get(key) || 0) + Number(row.total || 0));
    });

    const monthBuckets = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    const endCursor = new Date(end.getFullYear(), end.getMonth(), 1);
    while (cursor <= endCursor) {
      const bucketYear = cursor.getFullYear();
      const bucketMonth = cursor.getMonth() + 1;
      monthBuckets.push({
        year: bucketYear,
        month: bucketMonth,
        label: type === "date"
          ? start.toLocaleDateString("en-US", { month: "short", day: "numeric" })
          : monthLabels[bucketMonth - 1],
        total: Number(totals.get(`${bucketYear}-${bucketMonth}`) || 0)
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }

    const kpis = kpiRows[0] || {};
    const currentMonthKey = `${now.getFullYear()}-${now.getMonth() + 1}`;
    const currentMonthCollections = Number(totals.get(currentMonthKey) || 0);
    const selectedPeriodCollections = Number(kpis.selected_period_collections || 0);

    res.json({
      filter_context: {
        type,
        start_date: startDate,
        end_date: endDate,
        label: chartRangeLabel,
        chart_title: sameYear
          ? `Collections by Month (${start.getFullYear()})`
          : `Collections by Month (${start.getFullYear()}-${end.getFullYear()})`,
        chart_range_label: chartRangeLabel,
        collection_label: collectionLabel,
        collection_subtitle: collectionSubtitle
      },
      kpis: {
        total_transactions: Number(kpis.total_transactions || 0),
        selected_period_collections: selectedPeriodCollections,
        current_month_collections: type === "default" ? currentMonthCollections : selectedPeriodCollections,
        partial_payments: Number(kpis.partial_payments || 0),
        full_payments: Number(kpis.full_payments || 0)
      },
      monthly_collections: monthBuckets,
      category_distribution: (categoryRows || []).map(row => ({
        label: row.label || "Others",
        total: Number(row.total || 0)
      })),
      category_options: ["Package / Booking Payments", "Sales Orders", "Shop Products", "Packages", "Services", "Catering", "Photography & Video", "Host / Emcee", "Clown / Magician", "Sound Operator", "Light Operator", "Bookings", "Others"],
      year: start.getFullYear(),
      currentMonth: end.getMonth() + 1,
      startMonth: start.getMonth() + 1,
      rangeLabel: chartRangeLabel,
      currentMonthTotal: type === "default" ? currentMonthCollections : selectedPeriodCollections,
      monthly: monthBuckets.map(row => ({
        year_num: row.year,
        month_num: row.month,
        label: row.label,
        total: row.total
      }))
    });
  } catch (error) {
    console.error("Admin transaction collections error:", error);
    res.status(500).json({
      message: "Failed to load monthly collections.",
      error: error.message
    });
  }
});


app.get("/api/sales-orders/receipt/:token", async (req, res) => {
  const { token } = req.params;

  try {
    const orders = await dbQuery(
      `SELECT
         id,
         order_code,
         customer_name,
         fulfillment_method,
         delivery_address,
         DATE_FORMAT(pickup_date, '%Y-%m-%d') AS pickup_date,
         DATE_FORMAT(pickup_time, '%H:%i') AS pickup_time,
         total_amount,
         payment_status,
         status,
         receipt_code,
         receipt_qr_token,
         DATE_FORMAT(paid_at, '%Y-%m-%d %h:%i %p') AS paid_at,
         DATE_FORMAT(completed_at, '%Y-%m-%d %h:%i %p') AS completed_at
       FROM sales_orders
       WHERE receipt_qr_token = ?
       LIMIT 1`,
      [token]
    );

    if (!orders.length) {
      return res.status(404).json({ message: "Receipt not found." });
    }

    const order = orders[0];

    const items = await dbQuery(
      `SELECT item_name, selected_color, selected_size, qty, unit_price, qty * unit_price AS subtotal
       FROM sales_order_items
       WHERE order_id = ?
       ORDER BY id ASC`,
      [order.id]
    );

    res.json({
      order: {
        ...order,
        total_amount: Number(order.total_amount || 0)
      },
      items: (items || []).map(item => ({
        ...item,
        qty: Number(item.qty || 0),
        unit_price: Number(item.unit_price || 0),
        subtotal: Number(item.subtotal || 0)
      }))
    });
  } catch (error) {
    console.error("Receipt lookup error:", error);
    res.status(500).json({
      message: "Failed to load receipt.",
      error: error.message
    });
  }
});
app.post("/api/sales-orders/complete/:token", async (req, res) => {
  const { token } = req.params;
  const { completed_by, staff_pin } = req.body || {};

  if (!token) {
    return res.status(400).json({
      message: "Receipt token is required."
    });
  }

  const expectedPin = String(process.env.STAFF_SCAN_PIN || "").trim();
  const submittedPin = String(staff_pin || "").trim();
  const completedBy = String(completed_by || "").trim();

  if (!completedBy) {
    return res.status(400).json({
      message: "Staff name is required before completing this order."
    });
  }

  if (!expectedPin) {
    return res.status(500).json({
      message: "Staff scan PIN is not configured on the server."
    });
  }

  if (!submittedPin || submittedPin !== expectedPin) {
    return res.status(403).json({
      message: "Invalid staff PIN. Only authorized staff can complete this order."
    });
  }

  try {
    const orders = await dbQuery(
      `
      SELECT
        id,
        order_code,
        customer_name,
        payment_status,
        status,
        completed_by
      FROM sales_orders
      WHERE receipt_qr_token = ?
      LIMIT 1
      `,
      [token]
    );

    if (!orders.length) {
      return res.status(404).json({
        message: "Receipt not found or invalid QR code."
      });
    }

    const order = orders[0];

    if (String(order.payment_status || "").toLowerCase() !== "paid") {
      return res.status(400).json({
        message: "This order cannot be completed because it is not paid yet."
      });
    }

    if (String(order.status || "").toLowerCase() === "completed") {
      if (!String(order.completed_by || "").trim()) {
        await dbQuery(
          `
          UPDATE sales_orders
          SET completed_by = ?
          WHERE id = ?
          `,
          [completedBy, order.id]
        );
      }

      return res.json({
        success: true,
        message: `Sales order ${order.order_code} is already completed.`
      });
    }

    await dbQuery(
      `
      UPDATE sales_orders
      SET
        status = 'completed',
        completed_at = NOW(),
        completed_by = ?
      WHERE id = ?
      `,
      [completedBy, order.id]
    );

    try {
      await createNotification({
        user_role: "admin",
        title: `Sales order ${order.order_code} completed`,
        message: `${order.customer_name}'s sales order was completed by ${completedBy}.`,
        type: "sales_order",
        ref_id: order.id
      });
    } catch (notifyErr) {
      if (DEBUG) console.warn("Complete sales order notification failed:", notifyErr?.message || notifyErr);
    }

    res.json({
      success: true,
      message: `Sales order ${order.order_code} marked as completed.`
    });
  } catch (error) {
    console.error("Complete sales order error:", error);

    res.status(500).json({
      message: "Failed to complete sales order.",
      error: error.message
    });
  }
});

app.get("/api/admin-activity-logs", requireBackOffice, (req, res) => {
  db.query(
    `SELECT id, admin_id, admin_name, action_type, module, target_id, target_name, details, created_at
     FROM admin_activity_logs
     ORDER BY id DESC`,
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows || []);
    }
  );
});




  function cleanJsonResponse(text = "") {
    return String(text || "")
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
  }

  function safeJsonParse(text, fallback = null) {
    try {
      return JSON.parse(cleanJsonResponse(text));
    } catch (error) {
      return fallback;
    }
  }

  function textIncludesLoose(message = "", keyword = "") {
  const msg = normalizeText(message);
  const key = normalizeText(keyword);

  if (!msg || !key) return false;
  if (msg.includes(key)) return true;

  const keyWords = key.split(/\s+/).filter(Boolean);
  const matchedCount = keyWords.filter((w) => msg.includes(w)).length;

  return keyWords.length > 0 && matchedCount >= Math.ceil(keyWords.length * 0.6);
}

  function normalizeText(value = "") {
  return String(value || "").toLowerCase().trim();
}

  function dbQueryAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
      db.query(sql, params, (err, rows) => {
        if (err) return reject(err);
        resolve(rows || []);
      });
    });
  }

  function normalizeIntent(value = "") {
    const allowed = [
      "faq",
      "delivery_fee",
      "schedule_check",
      "fully_booked_dates",
      "package_items",
      "package_lookup",
      "inventory_lookup",
      "budget_estimate",
      "fallback"
    ];

    const intent = normalizeText(value);
    return allowed.includes(intent) ? intent : "fallback";
  }

  function toBoolean(value, fallback = false) {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      const v = value.trim().toLowerCase();
      if (["true", "yes", "1"].includes(v)) return true;
      if (["false", "no", "0"].includes(v)) return false;
    }
    return fallback;
  }

 async function extractChatIntentAndEntities(userMessage = "", memoryContext = {}) {
  if (!AI_ENABLED) {
    return {
      mock: true,
      intent: "fallback",
      customerName: "",
      eventType: "",
      guestCount: 0,
      budgetGoal: 0,
      stylePreference: "",
      needsTables: false,
      needsChairs: false,
      needsBackdrop: false,
      needsBalloons: false,
      needsLights: false,
      needsDelivery: false,
      location: "",
      date: "",
      selectedPackage: "",
      productQuery: "",
      faqTopic: "",
      confidence: 0
    };
  }

  try {
    const extractionPrompt = `
You are an intent and entity extractor for Yus Party Shop.

Return ONLY valid JSON.
Do not add markdown.
Do not explain.

Allowed intents:
- faq
- delivery_fee
- schedule_check
- fully_booked_dates
- package_items
- package_lookup
- inventory_lookup
- budget_estimate
- fallback

Important rules:
- Understand misspelled English or Filipino-English chat messages.
- If the user is asking for dates that are fully booked in general, use "fully_booked_dates".
- If the user is asking if a specific date is available/full/busy, use "schedule_check".
- If the message contains phrases like "what is included", "included in", "what's inside", or "inclusions" and mentions a package name, ALWAYS use "package_items", never "inventory_lookup".
- If the user is asking about products/items/chairs/tables/backdrops/balloons/lights, use "inventory_lookup".
- If the user is asking for package suggestions based on budget/guest count/event/style, use "budget_estimate".
- If the user is asking to see packages in general, use "package_lookup".
- If the user is asking office hours, location, booking process, payment methods, customization, or delivery/setup in general, use "faq".
- If unsure, use "fallback".

Extract as many fields as possible from the message.

JSON format:
{
  "intent": "fallback",
  "customerName": "",
  "eventType": "",
  "guestCount": 0,
  "budgetGoal": 0,
  "stylePreference": "",
  "needsTables": false,
  "needsChairs": false,
  "needsBackdrop": false,
  "needsBalloons": false,
  "needsLights": false,
  "needsDelivery": false,
  "location": "",
  "date": "",
  "selectedPackage": "",
  "productQuery": "",
  "faqTopic": "",
  "confidence": 0
}

Context memory:
${JSON.stringify(memoryContext, null, 2)}

User message:
${userMessage}
`;

    const raw = await callOpenAI(extractionPrompt, {
      temperature: 0
    });

    const parsed = safeJsonParse(raw || "", null);

    if (!parsed || typeof parsed !== "object") {
      return null;
    }

    return {
      intent: normalizeIntent(parsed.intent),
      customerName: String(parsed.customerName || "").trim(),
      eventType: String(parsed.eventType || "").trim(),
      guestCount: Number(parsed.guestCount || 0),
      budgetGoal: Number(parsed.budgetGoal || 0),
      stylePreference: String(parsed.stylePreference || "").trim(),
      needsTables: toBoolean(parsed.needsTables, false),
      needsChairs: toBoolean(parsed.needsChairs, false),
      needsBackdrop: toBoolean(parsed.needsBackdrop, false),
      needsBalloons: toBoolean(parsed.needsBalloons, false),
      needsLights: toBoolean(parsed.needsLights, false),
      needsDelivery: toBoolean(parsed.needsDelivery, false),
      location: String(parsed.location || "").trim(),
      date: String(parsed.date || "").trim(),
      selectedPackage: String(parsed.selectedPackage || "").trim(),
      productQuery: String(parsed.productQuery || "").trim(),
      faqTopic: String(parsed.faqTopic || "").trim(),
      confidence: Number(parsed.confidence || 0)
    };
  } catch (error) {
    console.error("Ollama extraction error:", error.message);
    return null;
  }
}

  async function askOllamaForReply(userMessage = "", groundedContext = {}) {
  if (!AI_ENABLED) {
    return "AI is disabled for development.";
  }

  try {
    const systemPrompt = `
You are Yus Party Shop assistant.

Rules:
- Be helpful, natural, and concise.
- Never invent store facts.
- Only use the grounded context provided.
- If data is not available, politely say so.
- Use customer-friendly wording.
- If payment option is asked, say GCASH only if that appears in grounded context or explicit business rule.
- Keep answers short and clear.
- If a customer name is given, address them naturally.
- All prices must be shown in Philippine Peso using the symbol ₱.
- Never use the dollar sign ($).
- If a price is provided in grounded context, keep the same numeric value and only format it as ₱.
- Do not convert currencies. Just format the existing numeric value as Philippine Peso.
- The current timeline now is 2026, if they ask about bookings for earlier years, tell them that they should pick a date now or in the future.
-

Return plain text only.
`;

    const fullPrompt = `
${systemPrompt}

Grounded context:
${JSON.stringify(groundedContext, null, 2)}

User:
${userMessage}

Assistant:
`;

    return await callOpenAI(fullPrompt, {
      temperature: 0.3
    });
  } catch (error) {
    console.error("Ollama reply error:", error.message);
    return null;
  }
}

function getChatMemory(sessionKey) {
  cleanupChatMemory();
  return chatMemory[sessionKey]?.context || {};
}

function saveChatMemory(sessionKey, context) {
  chatMemory[sessionKey] = {
    context,
    updatedAt: Date.now()
  };
}



function mergeChatContext(memory = {}, incoming = {}) {
  return {
    customerName: incoming.customerName || memory.customerName || "",
    eventType: incoming.eventType || memory.eventType || "",
    guestCount:
      Number(incoming.guestCount || 0) > 0
        ? Number(incoming.guestCount)
        : Number(memory.guestCount || 0),
    budgetGoal:
      Number(incoming.budgetGoal || 0) > 0
        ? Number(incoming.budgetGoal)
        : Number(memory.budgetGoal || 0),
    stylePreference: incoming.stylePreference || memory.stylePreference || "",
    needsTables:
      typeof incoming.needsTables === "boolean"
        ? incoming.needsTables
        : !!memory.needsTables,
    needsChairs:
      typeof incoming.needsChairs === "boolean"
        ? incoming.needsChairs
        : !!memory.needsChairs,
    needsBackdrop:
      typeof incoming.needsBackdrop === "boolean"
        ? incoming.needsBackdrop
        : !!memory.needsBackdrop,
    needsBalloons:
      typeof incoming.needsBalloons === "boolean"
        ? incoming.needsBalloons
        : !!memory.needsBalloons,
    needsLights:
      typeof incoming.needsLights === "boolean"
        ? incoming.needsLights
        : !!memory.needsLights,
    needsDelivery:
      typeof incoming.needsDelivery === "boolean"
        ? incoming.needsDelivery
        : !!memory.needsDelivery,
    location: incoming.location || memory.location || "",
    date: incoming.date || memory.date || "",
    selectedPackage: incoming.selectedPackage || memory.selectedPackage || ""
  };
}
function extractProductSearchTerms(message = "") {
  let cleaned = normalizeText(message)
    .replace(/\b(do you have|may|meron ba kayong|meron|available ba|is there|do you sell|do you offer)\b/g, " ")
    .replace(/\b(how much|magkano|price of|cost of|hm)\b/g, " ")
    .replace(/\b(product|products|item|items)\b/g, " ")
    .replace(/\b(available|availability|in stock|stock|po|ba|kau|kayo)\b/g, " ")
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  cleaned = cleaned
    .replace(/\bballoons\b/g, "balloon")
    .replace(/\bchairs\b/g, "chair")
    .replace(/\btables\b/g, "table")
    .replace(/\blights\b/g, "light");

  const words = cleaned
    .split(" ")
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);

  return {
    raw: cleaned,
    words
  };
}

function withCustomerName(reply = "", customerName = "") {
  const name = String(customerName || "").trim();
  if (!name) return reply;
  return `${name}, ${reply}`;
}

function extractDeliveryLocation(message = "") {
  const text = normalizeText(message);

  const patterns = [
    /delivery fee to\s+(.+)/i,
    /deliver to\s+(.+)/i,
    /delivery to\s+(.+)/i,
    /to\s+(.+)/i
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match && match[1]) {
      return match[1].replace(/[?.!,]+$/g, "").trim();
    }
  }

  return text.trim();
}function getDeliveryFeeByLocation(location = "") {
  const area = normalizeText(location);

  if (!area) {
    return {
      area: "",
      fee: 0,
      label: "Unknown",
      message: "Please provide a delivery location so I can estimate the delivery fee."
    };
  }

  const FEES = [
    { match: ["crossing calamba", "calamba crossing", "calamba"], fee: 200, label: "Within Calamba" },
    { match: ["los banos", "los baños"], fee: 400, label: "Nearby City" },
    { match: ["cabuyao"], fee: 400, label: "Nearby City" },
    { match: ["santo tomas", "sto tomas"], fee: 400, label: "Nearby City" },
    { match: ["binan", "biñan", "san pedro"], fee: 1000, label: "Farther Nearby City" },
    { match: ["santa rosa", "sta rosa", "sta.rosa"], fee: 600, label: "Farther Nearby City" }
  ];

  const found = FEES.find((row) => row.match.some((m) => area.includes(m)));

  if (!found) {
    return {
      area: location,
      fee: 350,
      label: "Custom",
      message: `Delivery to ${location} may require a custom quotation. Estimated starting delivery fee is ₱350.`
    };
  }

  return {
    area: location,
    fee: found.fee,
    label: found.label,
    message: `Estimated delivery fee for ${location} is ₱${found.fee}.`
  };
}

function extractDateFromMessage(message = "", fallbackYear = new Date().getFullYear()) {
  const text = normalizeText(message);

  const monthMap = {
    january: 0,
    february: 1,
    march: 2,
    april: 3,
    may: 4,
    june: 5,
    july: 6,
    august: 7,
    september: 8,
    october: 9,
    november: 10,
    december: 11
  };

  const isoMatch = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  const monthNames = Object.keys(monthMap).join("|");
  const naturalMatch = text.match(
    new RegExp(`\\b(${monthNames})\\s+(\\d{1,2})(?:,?\\s*(\\d{4}))?\\b`, "i")
  );

  if (naturalMatch) {
    const monthName = naturalMatch[1].toLowerCase();
    const day = Number(naturalMatch[2]);
    const year = Number(naturalMatch[3] || fallbackYear);
    const monthIndex = monthMap[monthName];

    const dateObj = new Date(year, monthIndex, day);

    if (
      dateObj.getFullYear() === year &&
      dateObj.getMonth() === monthIndex &&
      dateObj.getDate() === day
    ) {
      const yyyy = year;
      const mm = String(monthIndex + 1).padStart(2, "0");
      const dd = String(day).padStart(2, "0");
      return `${yyyy}-${mm}-${dd}`;
    }
  }

  return "";
}

function isPastDate(dateString = "") {
  if (!dateString) return false;

  const input = new Date(`${dateString}T00:00:00`);
  const today = new Date();
  const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  return input < todayOnly;
}

const CHATBOT_FAQS = [
  {
    keywords: ["hours", "open", "close", "business hours", "office hours"],
    answer: "Our office hours are Monday to Sunday, 8:00 AM to 6:00 PM."
  },
  {
    keywords: ["location", "located", "where are you", "address"],
    answer: "Yus Party Shop is located at Crossing, Calamba City."
  },
  {
    keywords: ["payment", "payment methods", "gcash", "cash", "bank"],
    answer: "We currently accept GCash as the payment option."
  },
  {
    keywords: ["how to book", "booking process", "book", "reserve"],
    answer: "Booking is easy: browse packages or services, view details, check availability, proceed to booking, select your event date, and continue to payment."
  },
  {
    keywords: ["customize", "custom package", "personalized", "customized"],
    answer: "Yes, packages can be customized depending on item availability, budget, and event needs."
  },
  {
    keywords: ["delivery", "setup"],
    answer: "Yes, we can provide delivery and setup depending on the location, date, and package requirements."
  }
];

function findFaqAnswer(message = "") {
  const text = normalizeText(message);

  for (const faq of CHATBOT_FAQS) {
    const matched = (faq.keywords || []).some((keyword) =>
      textIncludesLoose(text, keyword)
    );

    if (matched) {
      return faq.answer;
    }
  }

  return null;
}

async function callOpenAI(prompt = "", options = {}) {
  try {
    if (!AI_ENABLED) {
      return options.mockText || "AI is disabled for development.";
    }

    if (!process.env.OPENAI_API_KEY) {
      console.error("Missing OPENAI_API_KEY in .env");
      return null;
    }

    const response = await openai.responses.create({
      model: options.model || OPENAI_MODEL,
      input: prompt,
      temperature: typeof options.temperature === "number" ? options.temperature : 0.2,
      max_output_tokens: options.max_output_tokens || options.num_predict || 2000
    });

    return response.output_text?.trim() || null;
  } catch (error) {
    console.error("OpenAI error:", error.message);

    if (error.status) {
      console.error("OpenAI status:", error.status);
    }

    if (error.response?.data) {
      console.error("OpenAI details:", error.response.data);
    }

    return null;
  }
}

function extractJsonObjectFromText(text = "") {
  const cleaned = String(text || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");

  if (first === -1 || last === -1 || last <= first) {
    return "";
  }

  return cleaned.slice(first, last + 1);
}

async function generateAiBusinessInsights(insightData = {}) {
  if (!AI_ENABLED) {
    return {
      mock: true,
      summary: "AI is disabled for development. Metrics-only business insights are still available.",
      insights: [],
      recommendations: []
    };
  }

  const prompt = `
You are an AI business analyst for Yus Party Shop.

Analyze the provided business data and generate useful admin insights.

Rules:
- Use ONLY the provided business data.
- Do not invent fake bookings, fake revenue, fake products, fake months, or fake numbers.
-  Always use Philippine peso symbol ₱ for money values. Do not use $.
- Use the cleaned package_name values exactly as provided in topPackages.
- If monthlyRevenue has fewer than 2 records, do not compare revenue to previous months.
- If bookingTrends has fewer than 2 records, do not claim demand increased or decreased.
- If there is limited data, clearly say that the data is limited.
- Keep the recommendations practical for a party shop admin.
- Return ONLY valid JSON.
- Do not use markdown.
- Do not add explanation outside JSON.
- Use salesForecast when discussing future sales.
- Use packageDemandForecast when discussing booking/package demand.
- The forecast values are generated by a seasonal regression forecasting model trained from historical monthly data.
- Explain forecasts as estimates or projections, not guaranteed exact results.
- Do not claim certainty. Use words like "projected", "estimated", or "expected".
- Use bestSellingItems when suggesting best-selling items or packages.
- Use peakBookingMonths when identifying the busiest booking months.
- Do not invent fake sales, packages, items, dates, months, or numbers.
- If the forecast confidence is limited, clearly say that more historical data is needed.
Do not use markdown.
Do not add explanation outside JSON.

Required JSON format:
{
  "summary": "3 to 5 sentence AI-generated business summary.",
  "insights": [
    {
      "type": "sales_forecast",
      "title": "Sales Forecast",
      "message": "AI-generated explanation of future sales based on monthly revenue and salesForecast."
    },
    {
      "type": "package_demand_forecast",
      "title": "Package Demand Forecast",
      "message": "AI-generated explanation of future package demand based on packageDemandForecast and topPackages."
    },
    {
      "type": "best_selling_items",
      "title": "Best-Selling Items",
      "message": "AI-generated recommendation based on bestSellingItems."
    },
    {
      "type": "peak_booking_months",
      "title": "Peak Booking Months",
      "message": "AI-generated explanation of the busiest booking months based on historical booking records."
    }
  ],
  "recommendations": [
    {
      "priority": "high",
      "message": "Short actionable recommendation for the admin."
    }
  ]
}

Business data:
${JSON.stringify(insightData, null, 2)}
`;

  const raw = await callOpenAI(prompt, {
     temperature: 0.25 
    });

  if (!raw) {
    return null;
  }

  const jsonText = extractJsonObjectFromText(raw);
  const parsed = safeJsonParse(jsonText, null);

  if (!parsed || typeof parsed !== "object") {
    if (DEBUG) console.error("AI Business Insights JSON parse failed:", raw);
    return null;
  }

  if (!parsed.summary || !Array.isArray(parsed.insights)) {
    if (DEBUG) console.error("AI Business Insights invalid structure:", parsed);
    return null;
  }

  return {
    summary: String(parsed.summary || "").trim(),
    insights: parsed.insights,
    recommendations: Array.isArray(parsed.recommendations)
      ? parsed.recommendations
      : []
  };
}

const chatMemory = {};
const CHAT_MEMORY_TTL = 1000 * 60 * 30; // 30 minutes

function getSessionKey(body = {}, req = null) {
  const raw =
    body.sessionId ||
    body.userId ||
    body.customerName ||
    (req && req.ip) ||
    "guest";

  return String(raw).trim().toLowerCase();
}

function cleanupChatMemory() {
  const now = Date.now();

  Object.keys(chatMemory).forEach((key) => {
    if (!chatMemory[key]?.updatedAt) return;

    if (now - chatMemory[key].updatedAt > CHAT_MEMORY_TTL) {
      delete chatMemory[key];
    }
  });
}

function classifyScheduleCrowd(totalBookings = 0) {
  const total = Number(totalBookings || 0);

  if (total >= 5) {
    return {
      level: "fully_booked",
      label: "Fully Booked",
      message: "This date is already fully booked."
    };
  }

  if (total >= 3) {
    return {
      level: "crowded",
      label: "Crowded",
      message: "This date is getting busy."
    };
  }

  if (total >= 1) {
    return {
      level: "limited",
      label: "Limited Availability",
      message: "This date still has availability, but there are already bookings."
    };
  }

  return {
    level: "available",
    label: "Available",
    message: "This date is currently available."
  };
}
async function estimateExtraItemsCost({
  selectedItems = []
} = {}) {
  const inventoryRows = await dbQueryAsync(
    `SELECT id, item_name, COALESCE(price,0) AS price, COALESCE(quantity,0) AS quantity
     FROM inventory
     ORDER BY item_name ASC`
  );

  const packageRows = await dbQueryAsync(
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

  app.post("/api/chatbot/query", async (req, res) => {
    try {
      const {
        message = "",
        customerName = "",
        eventType = "",
        guestCount = 0,
        budgetGoal = 0,
        stylePreference = "",
        needsTables = false,
        needsChairs = false,
        needsBackdrop = false,
        needsBalloons = false,
        needsLights = false,
        needsDelivery = false,
        location = "",
        date = "",
        selectedPackage = "",
        sessionId = "",
        userId = ""
      } = req.body || {};

      const sessionKey = getSessionKey(
        { sessionId, userId, customerName },
        req
      );

      if (!AI_ENABLED) {
        return res.json({
          success: true,
          mock: true,
          intent: "fallback",
          message: "AI is disabled for development.",
          reply: "AI is temporarily disabled while the website is being fixed.",
          context: {
            customerName,
            eventType,
            guestCount,
            budgetGoal,
            stylePreference,
            needsTables,
            needsChairs,
            needsBackdrop,
            needsBalloons,
            needsLights,
            needsDelivery,
            location,
            date,
            selectedPackage
          },
          ai: {
            mode: "disabled",
            model: OPENAI_MODEL
          }
        });
      }

      const oldMemory = getChatMemory(sessionKey);

      const incomingContext = {
        customerName,
        eventType,
        guestCount,
        budgetGoal,
        stylePreference,
        needsTables,
        needsChairs,
        needsBackdrop,
        needsBalloons,
        needsLights,
        needsDelivery,
        location,
        date,
        selectedPackage
      };

      const mergedContext = mergeChatContext(oldMemory, incomingContext);

      // AI FIRST: understand user message
   const aiExtraction = await extractChatIntentAndEntities(message, mergedContext);

if (!aiExtraction) {
  return res.json({
    intent: "fallback",
    reply: "The AI assistant is temporarily unavailable right now. Please try again in a moment.",
    context: mergedContext
  });
}

const resolvedIntent =
  aiExtraction.intent && aiExtraction.intent !== "fallback"
    ? aiExtraction.intent
    : "fallback";

      const resolvedContext = mergeChatContext(mergedContext, {
        customerName: aiExtraction?.customerName || mergedContext.customerName,
        eventType: aiExtraction?.eventType || mergedContext.eventType,
        guestCount:
          Number(aiExtraction?.guestCount || 0) > 0
            ? Number(aiExtraction.guestCount)
            : mergedContext.guestCount,
        budgetGoal:
          Number(aiExtraction?.budgetGoal || 0) > 0
            ? Number(aiExtraction.budgetGoal)
            : mergedContext.budgetGoal,
        stylePreference: aiExtraction?.stylePreference || mergedContext.stylePreference,
        needsTables:
          typeof aiExtraction?.needsTables === "boolean"
            ? aiExtraction.needsTables
            : mergedContext.needsTables,
        needsChairs:
          typeof aiExtraction?.needsChairs === "boolean"
            ? aiExtraction.needsChairs
            : mergedContext.needsChairs,
        needsBackdrop:
          typeof aiExtraction?.needsBackdrop === "boolean"
            ? aiExtraction.needsBackdrop
            : mergedContext.needsBackdrop,
        needsBalloons:
          typeof aiExtraction?.needsBalloons === "boolean"
            ? aiExtraction.needsBalloons
            : mergedContext.needsBalloons,
        needsLights:
          typeof aiExtraction?.needsLights === "boolean"
            ? aiExtraction.needsLights
            : mergedContext.needsLights,
        needsDelivery:
          typeof aiExtraction?.needsDelivery === "boolean"
            ? aiExtraction.needsDelivery
            : mergedContext.needsDelivery,
        location: aiExtraction?.location || mergedContext.location,
        date:
          aiExtraction?.date ||
          mergedContext.date ||
          "",
        selectedPackage: aiExtraction?.selectedPackage || mergedContext.selectedPackage
      });

      saveChatMemory(sessionKey, resolvedContext);

      // =========================
      // FAQ
      // =========================
      if (resolvedIntent === "faq") {
        const faqAnswer = findFaqAnswer(message);

        if (faqAnswer) {
          return res.json({
            intent: resolvedIntent,
            reply: withCustomerName(faqAnswer, resolvedContext.customerName),
            context: resolvedContext,
            ai: {
              extraction: aiExtraction,
              mode: "ai_understanding + faq_grounding"
            }
          });
        }

        const aiReply = await askOllamaForReply(message, {
          type: "faq",
          customerName: resolvedContext.customerName,
          knownFaqs: CHATBOT_FAQS
        });

        return res.json({
          intent: resolvedIntent,
          reply: withCustomerName(
            aiReply || "How can I help you today?",
            resolvedContext.customerName
          ),
          context: resolvedContext,
          ai: {
            extraction: aiExtraction,
            mode: "ai_understanding + ai_wording"
          }
        });
      }

      // =========================
      // DELIVERY FEE
      // =========================
      if (resolvedIntent === "delivery_fee") {
        const parsedLocation =
          resolvedContext.location || extractDeliveryLocation(message);

        const delivery = getDeliveryFeeByLocation(parsedLocation);

        const updatedContext = {
          ...resolvedContext,
          location: parsedLocation,
          needsDelivery: true
        };

        saveChatMemory(sessionKey, updatedContext);

        const aiReply = await askOllamaForReply(message, {
          type: "delivery_fee",
          customerName: updatedContext.customerName,
          location: parsedLocation,
          delivery
        });

        return res.json({
          intent: resolvedIntent,
          reply: withCustomerName(
            aiReply || delivery.message,
            updatedContext.customerName
          ),
          data: delivery,
          context: updatedContext,
          ai: {
            extraction: aiExtraction,
            mode: "ai_understanding + grounded_delivery"
          }
        });
      }

      // =========================
      // FULLY BOOKED DATES
      // =========================
     if (resolvedIntent === "fully_booked_dates") {
  const bookings = await dbQueryAsync(
    `SELECT
      DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
      DATE_FORMAT(COALESCE(event_end_date, event_date), '%Y-%m-%d') AS event_end_date,
      status
     FROM bookings
     WHERE status NOT IN ('cancelled', 'awaiting_payment')
       AND DATE(COALESCE(event_end_date, event_date)) >= CURDATE()`
  );

  const dateCounts = {};

  (bookings || []).forEach(b => {
    const start = String(b.event_date || "").slice(0, 10);
    const end = String(b.event_end_date || b.event_date || "").slice(0, 10);

    if (!start) return;

    const dates = eachDateInclusive(start, end);
    dates.forEach(dateStr => {
      if (dateStr < new Date().toISOString().slice(0, 10)) return;
      dateCounts[dateStr] = (dateCounts[dateStr] || 0) + 1;
    });
  });

  const rows = Object.entries(dateCounts)
    .filter(([, total]) => total >= 5)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(0, 20)
    .map(([event_date, total_bookings]) => ({
      event_date,
      total_bookings
    }));

  const fallbackReply = rows.length
    ? `These are the currently fully booked dates:\n${rows
        .map(d => `• ${d.event_date} (${d.total_bookings} bookings)`)
        .join("\n")}`
    : "There are currently no fully booked future dates in the system.";

  return res.json({
    intent: resolvedIntent,
    reply: withCustomerName(fallbackReply, resolvedContext.customerName),
    data: {
      fullyBookedDates: rows,
      threshold: 5
    },
    context: resolvedContext,
    ai: {
      extraction: aiExtraction,
      mode: "grounded_db_only"
    }
  });
}

      // =========================
      // SCHEDULE CHECK
      // =========================
      if (resolvedIntent === "schedule_check") {
        const parsedDate =
          resolvedContext.date || extractDateFromMessage(message);

        if (!parsedDate) {
          return res.json({
            intent: resolvedIntent,
            reply: withCustomerName(
              "Please provide your preferred event date so I can check the availability for you.",
              resolvedContext.customerName
            ),
            context: resolvedContext,
            ai: {
              extraction: aiExtraction,
              mode: "ai_understanding"
            }
          });
        }

        if (isPastDate(parsedDate)) {
          return res.json({
            intent: resolvedIntent,
            reply: withCustomerName(
              "That date is already in the past. Please choose a future date for your event.",
              resolvedContext.customerName
            ),
            context: {
              ...resolvedContext,
              date: parsedDate
            },
            ai: {
              extraction: aiExtraction,
              mode: "ai_understanding"
            }
          });
        }

        const updatedContext = {
          ...resolvedContext,
          date: parsedDate
        };
        saveChatMemory(sessionKey, updatedContext);

       const rows = await dbQueryAsync(
  `SELECT id, status, event_date
   FROM bookings
   WHERE DATE(event_date) = DATE(?)
     AND status NOT IN ('cancelled')`,
  [parsedDate]
);


        const totalBookings = rows.length;
const status = classifyScheduleCrowd(totalBookings);

const fallbackReply =
  `${status.message} There are currently ${totalBookings} active booking(s) on ${parsedDate}.`;

return res.json({
  intent: resolvedIntent,
  reply: withCustomerName(fallbackReply, updatedContext.customerName),
  data: {
    date: parsedDate,
    totalBookings,
    status
  },
  context: updatedContext,
  ai: {
    extraction: aiExtraction,
    mode: "grounded_db_only"
  }
});
      }

      // =========================
      // PACKAGE ITEMS
      // =========================
      if (resolvedIntent === "package_items") {
        const rows = await dbQueryAsync(
          `SELECT
            p.id,
            p.name,
            p.price,
            p.description,
            i.item_name,
            pi.qty_needed
          FROM packages p
          LEFT JOIN package_items pi ON p.id = pi.package_id
          LEFT JOIN inventory i ON pi.inventory_id = i.id
          WHERE p.status = 'active'
          ORDER BY p.name ASC, pi.id ASC`
        );

        const grouped = {};
        rows.forEach((r) => {
          if (!grouped[r.id]) {
            grouped[r.id] = {
              id: r.id,
              name: r.name,
              price: Number(r.price || 0),
              description: r.description || "",
              items: []
            };
          }

          if (r.item_name) {
            grouped[r.id].items.push({
              item_name: r.item_name,
              qty_needed: Number(r.qty_needed || 0)
            });
          }
        });

        const packages = Object.values(grouped);
        const packageNameGuess =
          resolvedContext.selectedPackage || aiExtraction?.selectedPackage || "";

        const found =
          packages.find((p) => textIncludesLoose(message, p.name)) ||
          packages.find((p) => normalizeText(p.name) === normalizeText(packageNameGuess));

        if (!found) {
          return res.json({
            intent: resolvedIntent,
            reply: withCustomerName(
              "Please tell me the exact package name so I can show the included items.",
              resolvedContext.customerName
            ),
            context: resolvedContext,
            ai: {
              extraction: aiExtraction,
              mode: "ai_understanding"
            }
          });
        }

        const updatedContext = {
          ...resolvedContext,
          selectedPackage: found.name
        };
        saveChatMemory(sessionKey, updatedContext);

        const aiReply = await askOllamaForReply(message, {
          type: "package_items",
          customerName: updatedContext.customerName,
          package: found
        });

        const lines = found.items.length
          ? found.items.map((it) => `• ${it.item_name} x${it.qty_needed}`).join("\n")
          : "No item list found for this package yet.";

        return res.json({
          intent: resolvedIntent,
          reply: withCustomerName(
            aiReply ||
              `${found.name} costs ₱${found.price.toLocaleString()}.\n\nIncluded items:\n${lines}`,
            updatedContext.customerName
          ),
          data: found,
          context: updatedContext,
          ai: {
            extraction: aiExtraction,
            mode: "ai_understanding + grounded_db"
          }
        });
      }

      // =========================
      // PACKAGE LOOKUP
      // =========================
      if (resolvedIntent === "package_lookup") {
        const packages = await dbQueryAsync(
          `SELECT
            p.id,
            p.name,
            p.description,
            p.price,
            p.status,
            MIN(
              CASE
                WHEN pi.qty_needed > 0 THEN FLOOR(i.quantity / pi.qty_needed)
                ELSE 0
              END
            ) AS available_count
          FROM packages p
          LEFT JOIN package_items pi ON p.id = pi.package_id
          LEFT JOIN inventory i ON pi.inventory_id = i.id
          WHERE p.status = 'active'
          GROUP BY p.id, p.name, p.description, p.price, p.status
          ORDER BY p.price ASC`
        );

        if (!packages.length) {
          return res.json({
            intent: resolvedIntent,
            reply: withCustomerName(
              "There are no active packages available right now.",
              resolvedContext.customerName
            ),
            context: resolvedContext
          });
        }

        const found = packages.find((p) => textIncludesLoose(message, p.name));

        if (found) {
          const updatedContext = {
            ...resolvedContext,
            selectedPackage: found.name
          };
          saveChatMemory(sessionKey, updatedContext);

          const aiReply = await askOllamaForReply(message, {
            type: "package_lookup_single",
            customerName: updatedContext.customerName,
            package: found
          });

          return res.json({
            intent: resolvedIntent,
            reply: withCustomerName(
              aiReply ||
                `${found.name} costs ₱${Number(found.price || 0).toLocaleString()} and currently has estimated availability for ${Math.max(
                  0,
                  Number(found.available_count || 0)
                )} booking set(s).`,
              updatedContext.customerName
            ),
            data: found,
            context: updatedContext,
            ai: {
              extraction: aiExtraction,
              mode: "ai_understanding + grounded_db"
            }
          });
        }

        const aiReply = await askOllamaForReply(message, {
          type: "package_lookup_list",
          customerName: resolvedContext.customerName,
          packages: packages.slice(0, 6)
        });

        const preview = packages
          .slice(0, 4)
          .map((p) => `• ${p.name} — ₱${Number(p.price || 0).toLocaleString()}`)
          .join("\n");

        return res.json({
          intent: resolvedIntent,
          reply: withCustomerName(
            aiReply ||
              `Here are some active packages:\n${preview}\n\nYou can also ask me, "What is included in [package name]?"`,
            resolvedContext.customerName
          ),
          data: packages,
          context: resolvedContext,
          ai: {
            extraction: aiExtraction,
            mode: "ai_understanding + grounded_db"
          }
        });
      }

      // =========================
      // INVENTORY LOOKUP
      // =========================
   if (resolvedIntent === "inventory_lookup") {
  const productMessage = aiExtraction?.productQuery || message;
  const productSearch = extractProductSearchTerms(productMessage);
  const rawSearch = productSearch.raw;
  const words = productSearch.words;

  const likeClauses = [];
  const params = [];

  if (rawSearch) {
    likeClauses.push("LOWER(i.item_name) LIKE ?");
    params.push(`%${rawSearch}%`);

    likeClauses.push("LOWER(COALESCE(i.category, '')) LIKE ?");
    params.push(`%${rawSearch}%`);
  }

  words.forEach((word) => {
    likeClauses.push("LOWER(i.item_name) LIKE ?");
    params.push(`%${word}%`);

    likeClauses.push("LOWER(COALESCE(i.category, '')) LIKE ?");
    params.push(`%${word}%`);
  });

  if (!likeClauses.length) {
    return res.json({
      intent: resolvedIntent,
      reply: withCustomerName(
        "Please tell me the product name and I’ll check it for you.",
        resolvedContext.customerName
      ),
      context: resolvedContext
    });
  }

  const exactRaw = normalizeText(rawSearch);

  const rows = await dbQueryAsync(
    `SELECT
       i.id,
       i.item_name,
       COALESCE(i.category, '') AS category,
       COALESCE(i.price, 0) AS price,
       COALESCE(i.quantity, 0) AS quantity,
       COALESCE(i.status, '') AS status
     FROM inventory i
     WHERE ${likeClauses.join(" OR ")}
     ORDER BY
       CASE
         WHEN LOWER(i.item_name) = ? THEN 1
         WHEN LOWER(i.item_name) LIKE ? THEN 2
         ELSE 3
       END,
       i.item_name ASC
     LIMIT 10`,
    [...params, exactRaw, `%${exactRaw}%`]
  );

  const fallbackReply = rows.length
    ? `Yes, we have these matching items:\n\n${rows
        .map(
          (item) =>
            `• ${item.item_name} — ₱${Number(item.price || 0).toLocaleString()} | Available: ${item.quantity}`
        )
        .join("\n")}`
    : "Sorry, I could not find a matching item right now.";

  return res.json({
    intent: resolvedIntent,
    reply: withCustomerName(
      fallbackReply,
      resolvedContext.customerName
    ),
    data: rows,
    context: resolvedContext,
    ai: {
      extraction: aiExtraction,
      mode: "ai_understanding + grounded_db"
    }
  });
}

      // =========================
      // BUDGET ESTIMATE
      // =========================
      if (resolvedIntent === "budget_estimate") {
       return res.json({
    intent: resolvedIntent,
    reply: withCustomerName(
      "For budget estimates, please use the Budget Estimator section so we can calculate your package recommendation more accurately.",
      resolvedContext.customerName
    ),
    context: resolvedContext,
    ai: {
      extraction: aiExtraction,
      mode: "ai_understanding + redirect"
    }
  });
}

      // =========================
      // FALLBACK
      // =========================
      const aiReply = await askOllamaForReply(message, {
        type: "fallback",
        customerName: resolvedContext.customerName,
        knownFaqs: CHATBOT_FAQS,
        context: resolvedContext
      });

      return res.json({
        intent: "fallback",
        reply: withCustomerName(
          aiReply ||
            "I can help you check packages, available items, booking dates, delivery fee, and budget estimates.",
          resolvedContext.customerName
        ),
        context: resolvedContext,
        ai: {
          extraction: aiExtraction,
          mode: "ai_understanding + fallback"
        }
      });
    } catch (error) {
      console.error("Chatbot route error:", error);
      return res.status(500).json({
        error: error.message || "Something went wrong in the chatbot API."
      });
    }
  });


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

  if (!AI_ENABLED) {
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

    if (DEBUG) console.log("BUDGET AI RAW STRING:", JSON.stringify(raw));

    let parsed = null;

    try {
      const jsonText = extractJsonObjectFromText(raw || "");
      parsed = JSON.parse(jsonText);
    } catch (err) {
      console.error("BUDGET AI JSON PARSE ERROR:", err.message);
      return null;
    }

    if (DEBUG) console.log("BUDGET AI PARSED:", parsed);

    return parsed;
}

app.post("/api/budget-estimate", async (req, res) => {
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
  const cleanGuestCount = Math.max(1, Number(guestCount || 0));
  const cleanBudgetGoal = Math.max(0, Number(budgetGoal || 0));
  const cleanStylePreference = String(stylePreference || "simple").trim();

  if (!cleanEventType) {
    return res.status(400).json({ message: "Event type is required." });
  }

  if (cleanGuestCount >= 101) {
    return res.status(400).json({
      message: "We only cater events with up to 100 guests. Please contact Yus Party Shop directly for larger events."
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
      if (pkgErr) return res.status(500).json({ error: pkgErr.message });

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
          if (invErr) return res.status(500).json({ error: invErr.message });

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
                console.error("Budget estimate AI error:", err);
                return res.status(500).json({ message: "Failed to generate budget estimate. Please try again." });
              }
            }
          );
        }
      );
    }
  );
});


function cleanPackageNameForInsights(value = "") {
  let text = String(value || "").trim();

  if (!text) return "Custom Order";

  text = text.replace(/\s+/g, " ");

  // Remove checkout/detail text after separators.
  text = text.split(/\s*\|\s*/)[0];

  // Remove quantity suffix like "Birthday Package x1"
  text = text.replace(/\s+x\d+$/i, "").trim();

  // Remove common labels if accidentally saved.
  text = text
    .replace(/^package:\s*/i, "")
    .replace(/^item:\s*/i, "")
    .trim();

  return text || "Custom Order";
}

function mergeAndSortTopPackages(rows = []) {
  const map = new Map();

  (rows || []).forEach(row => {
    const cleanName = cleanPackageNameForInsights(row.package_name);
    const existing = map.get(cleanName) || {
      package_name: cleanName,
      total_orders: 0,
      total_sales: 0
    };

    existing.total_orders += Number(row.total_orders || 0);
    existing.total_sales += Number(row.total_sales || 0);

    map.set(cleanName, existing);
  });

  return Array.from(map.values())
    .sort((a, b) => {
      if (b.total_orders !== a.total_orders) {
        return b.total_orders - a.total_orders;
      }
      return b.total_sales - a.total_sales;
    })
    .slice(0, 5);
}

function normalizeAiBusinessText(text = "") {
  return String(text || "")
    .replace(/\$(?=\s?\d)/g, "₱")
    .replace(/Philippine Peso/g, "₱");
}

function toNumber(value) {
  const n = Number(value || 0);
  return Number.isNaN(n) ? 0 : n;
}

function monthKeyToDate(monthKey = "") {
  const [year, month] = String(monthKey || "").split("-").map(Number);
  if (!year || !month || month < 1 || month > 12) return null;
  return new Date(year, month - 1, 1);
}

function dateToMonthKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function dateToMonthLabel(date) {
  return date.toLocaleDateString("en-US", {
    month: "short",
    year: "numeric"
  });
}

function addMonths(date, count) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + count);
  return next;
}

function getForecastConfidence(recordCount = 0) {
  if (recordCount >= 24) {
    return {
      level: "good",
      label: "Good historical coverage",
      note: "Forecast is supported by at least two years of monthly historical data."
    };
  }

  if (recordCount >= 12) {
    return {
      level: "moderate",
      label: "Moderate historical coverage",
      note: "Forecast is supported by at least one year of monthly historical data."
    };
  }

  if (recordCount >= 6) {
    return {
      level: "limited",
      label: "Limited historical coverage",
      note: "Forecast can be generated, but more monthly records will improve reliability."
    };
  }

  if (recordCount >= 2) {
    return {
      level: "very_limited",
      label: "Very limited historical coverage",
      note: "Forecast is a rough estimate only. At least 6 months of data are needed for a reliable model."
    };
  }

  return {
    level: "insufficient",
    label: "Insufficient historical coverage",
    note: "Not enough data to generate a forecast. At least 2 monthly records are required."
  };
}

function forecastAverage(values = []) {
  const cleanValues = values
    .map(value => Number(value || 0))
    .filter(value => !Number.isNaN(value));

  if (!cleanValues.length) return 0;

  return cleanValues.reduce((sum, value) => sum + value, 0) / cleanValues.length;
}

function clampForecastScore(value) {
  const n = Number(value || 0);
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function buildSeasonalRegressionFeatures(date, index, trainingLength) {
  const monthIndex = date.getMonth(); // 0 = January, 11 = December
  const seasonalAngle = (2 * Math.PI * monthIndex) / 12;

  const denominator = Math.max(1, trainingLength - 1);
  const normalizedTime = index / denominator;

  return [
    1, // intercept
    normalizedTime, // learned trend over time
    Math.sin(seasonalAngle), // learned seasonal pattern
    Math.cos(seasonalAngle) // learned seasonal pattern
  ];
}

function solveLinearSystem(matrix = [], vector = []) {
  const n = matrix.length;

  if (!n || vector.length !== n) return null;

  const augmented = matrix.map((row, i) => [
    ...row.map(value => Number(value || 0)),
    Number(vector[i] || 0)
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;

    for (let row = col + 1; row < n; row++) {
      if (Math.abs(augmented[row][col]) > Math.abs(augmented[pivotRow][col])) {
        pivotRow = row;
      }
    }

    if (Math.abs(augmented[pivotRow][col]) < 1e-12) {
      return null;
    }

    if (pivotRow !== col) {
      const temp = augmented[col];
      augmented[col] = augmented[pivotRow];
      augmented[pivotRow] = temp;
    }

    const pivotValue = augmented[col][col];

    for (let j = col; j <= n; j++) {
      augmented[col][j] /= pivotValue;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;

      const factor = augmented[row][col];

      for (let j = col; j <= n; j++) {
        augmented[row][j] -= factor * augmented[col][j];
      }
    }
  }

  return augmented.map(row => row[n]);
}

function fitRidgeRegression(featureRows = [], targetValues = [], lambda = 0.25) {
  if (!featureRows.length || featureRows.length !== targetValues.length) {
    return null;
  }

  const featureCount = featureRows[0].length;

  const xtx = Array.from({ length: featureCount }, () =>
    Array(featureCount).fill(0)
  );

  const xty = Array(featureCount).fill(0);

  for (let rowIndex = 0; rowIndex < featureRows.length; rowIndex++) {
    const features = featureRows[rowIndex];
    const target = Number(targetValues[rowIndex] || 0);

    for (let i = 0; i < featureCount; i++) {
      xty[i] += features[i] * target;

      for (let j = 0; j < featureCount; j++) {
        xtx[i][j] += features[i] * features[j];
      }
    }
  }

  for (let i = 0; i < featureCount; i++) {
    xtx[i][i] += i === 0 ? lambda * 0.01 : lambda;
  }

  return solveLinearSystem(xtx, xty);
}

function predictRegression(coefficients = [], features = []) {
  return features.reduce((sum, value, index) => {
    return sum + value * Number(coefficients[index] || 0);
  }, 0);
}

function buildMonthlyForecast(rows = [], valueKey = "value", outputKey = "forecast_value", monthsAhead = 3) {
  const cleanRows = (Array.isArray(rows) ? rows : [])
    .map(row => ({
      month_key: row.month_key,
      month_label: row.month_label,
      value: toNumber(row[valueKey]),
      date: monthKeyToDate(row.month_key)
    }))
    .filter(row => row.date)
    .sort((a, b) => a.date - b.date);

  const confidence = getForecastConfidence(cleanRows.length);

  if (!cleanRows.length) {
    return {
      method: "no_historical_data",
      model: "Seasonal Linear Regression",
      confidence: confidence.level,
      confidenceLabel: confidence.label,
      note: "No historical monthly data is available yet.",
      historicalMonthsUsed: 0,
      points: []
    };
  }

  if (cleanRows.length < 2) {
    return {
      method: "not_enough_training_data",
      model: "Seasonal Linear Regression",
      confidence: confidence.level,
      confidenceLabel: confidence.label,
      note: confidence.note,
      historicalMonthsUsed: cleanRows.length,
      points: []
    };
  }

  const trainingLength = cleanRows.length;
  const targetValues = cleanRows.map(row => row.value);

  const featureRows = cleanRows.map((row, index) =>
    buildSeasonalRegressionFeatures(row.date, index, trainingLength)
  );

  const coefficients = fitRidgeRegression(featureRows, targetValues);

  if (!coefficients) {
    return {
      method: "model_training_failed",
      model: "Seasonal Linear Regression",
      confidence: confidence.level,
      confidenceLabel: confidence.label,
      note: "The forecasting model could not be trained from the available data.",
      historicalMonthsUsed: cleanRows.length,
      points: []
    };
  }

  const fittedValues = featureRows.map(features =>
    Math.max(0, predictRegression(coefficients, features))
  );

  const absoluteErrors = fittedValues.map((value, index) =>
    Math.abs(value - targetValues[index])
  );

  const mae = forecastAverage(absoluteErrors);
  const meanActual = forecastAverage(targetValues.map(value => Math.abs(value)));

  const modelFitScore =
    meanActual > 0
      ? clampForecastScore(100 - (mae / meanActual) * 100)
      : null;

  const lastRow = cleanRows[cleanRows.length - 1];
  const points = [];

  const totalLength = trainingLength + monthsAhead;

  for (let i = 1; i <= monthsAhead; i++) {
    const futureDate = addMonths(lastRow.date, i);
    const futureIndex = cleanRows.length + i - 1;

    const futureFeatures = buildSeasonalRegressionFeatures(
      futureDate,
      futureIndex,
      totalLength 
    );

    const predictedValue = Math.max(
      0,
      Math.round(predictRegression(coefficients, futureFeatures))
    );

    points.push({
      month_key: dateToMonthKey(futureDate),
      month_label: dateToMonthLabel(futureDate),
      [outputKey]: predictedValue,
      is_forecast: true
    });
  }

  return {
    method: "seasonal_regression_forecast",
    model: "Seasonal Linear Regression with Ridge Stabilization",
    confidence: confidence.level,
    confidenceLabel: confidence.label,
    note: confidence.note,
    historicalMonthsUsed: cleanRows.length,
    modelQuality: {
      meanAbsoluteError: Math.round(mae),
      fitScore: modelFitScore
    },
    points
  };
}



app.get("/api/admin-business-insights", requireBackOffice, async (req, res) => {
  const insights = {
    summary: {},
    salesForecast: null,
    packageDemandForecast: null,
    bestSellingItems: [],
    peakBookingMonths: [],
    topPackages: [],
    lowStockItems: [],
    monthlyRevenue: [],
    bookingTrends: [],
    recommendations: [],
    aiSummary: "",
    aiInsights: [],
    aiRecommendations: [],
    ai: {
      mode: "loading",
      model: OPENAI_MODEL,
      generated_at: null
    }
  };

  function clampScore(value) {
    return Math.max(0, Math.min(100, Math.round(value)));
  }

  try {
    const bookingSummaryRows = await dbQuery(`
      SELECT
        COUNT(*) AS total_bookings,
        SUM(CASE WHEN LOWER(status) = 'pending' THEN 1 ELSE 0 END) AS pending_bookings,
        SUM(CASE WHEN LOWER(status) = 'confirmed' THEN 1 ELSE 0 END) AS confirmed_bookings,
        SUM(CASE WHEN LOWER(status) = 'completed' THEN 1 ELSE 0 END) AS completed_bookings,
        SUM(CASE WHEN LOWER(status) = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_bookings
      FROM bookings
      WHERE status <> 'awaiting_payment'
    `);

    const revenueRows = await dbQuery(`
      SELECT
        COALESCE(SUM(amount), 0) AS paid_revenue
      FROM transactions
      WHERE LOWER(status) IN ('paid', 'partial')
    `);

    const topPackageRows = await dbQuery(`
      SELECT
        p.id AS package_id,
        p.name AS package_name,
        COUNT(b.id) AS total_orders,
        COALESCE(SUM(b.amount), 0) AS total_sales
      FROM packages p
      LEFT JOIN bookings b
        ON (
          b.package_id = p.id
          OR LOWER(TRIM(b.package_name)) = LOWER(TRIM(p.name))
          OR LOWER(TRIM(SUBSTRING_INDEX(b.package_name, ' x', 1))) = LOWER(TRIM(p.name))
        )
        AND LOWER(b.status) NOT IN ('awaiting_payment', 'cancelled')
      WHERE TRIM(p.name) <> ''
      GROUP BY p.id, p.name
      HAVING total_orders > 0
      ORDER BY total_orders DESC, total_sales DESC
      LIMIT 5
    `);

    const inventoryRows = await dbQuery(`
      SELECT
        id,
        item_name,
        quantity,
        price
      FROM inventory
      ORDER BY quantity ASC, item_name ASC
    `);

    const monthlyRevenueRows = await dbQuery(`
      SELECT
        DATE_FORMAT(COALESCE(t.created_at, b.created_at), '%Y-%m') AS month_key,
        DATE_FORMAT(COALESCE(t.created_at, b.created_at), '%b %Y') AS month_label,
        COALESCE(SUM(t.amount), 0) AS revenue
      FROM transactions t
      LEFT JOIN bookings b ON t.booking_id = b.id
      WHERE LOWER(t.status) IN ('paid', 'partial')
        AND COALESCE(t.created_at, b.created_at) IS NOT NULL
      GROUP BY
        YEAR(COALESCE(t.created_at, b.created_at)),
        MONTH(COALESCE(t.created_at, b.created_at))
      ORDER BY
        YEAR(COALESCE(t.created_at, b.created_at)),
        MONTH(COALESCE(t.created_at, b.created_at))
    `);

    const bookingTrendRows = await dbQuery(`
      SELECT
        DATE_FORMAT(event_date, '%Y-%m') AS month_key,
        DATE_FORMAT(event_date, '%b %Y') AS month_label,
        COUNT(*) AS total_bookings
      FROM bookings
      WHERE LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
        AND event_date IS NOT NULL
      GROUP BY YEAR(event_date), MONTH(event_date)
      ORDER BY YEAR(event_date), MONTH(event_date)
    `);

    const salesItemRows = await dbQuery(`
      SELECT
        soi.item_name,
        SUM(soi.qty) AS total_quantity,
        COALESCE(SUM(soi.qty * soi.unit_price), 0) AS total_sales
      FROM sales_order_items soi
      INNER JOIN sales_orders so ON soi.order_id = so.id
      WHERE LOWER(so.payment_status) = 'paid'
      GROUP BY soi.item_name
      ORDER BY total_quantity DESC, total_sales DESC
      LIMIT 5
    `);

    const currentMonthRevenueRows = await dbQuery(`
      SELECT COALESCE(SUM(t.amount), 0) AS monthly_revenue
      FROM transactions t
      WHERE LOWER(t.status) IN ('paid', 'partial')
        AND t.created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
        AND t.created_at < DATE_ADD(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 1 MONTH)
    `);

    const upcomingEventRows = await dbQuery(`
      SELECT COUNT(*) AS upcoming_events
      FROM bookings
      WHERE LOWER(status) NOT IN ('awaiting_payment', 'cancelled', 'completed')
        AND event_date >= CURDATE()
    `);

    const pendingInquiryRows = await dbQuery(`
      SELECT COUNT(*) AS pending_inquiries
      FROM custom_item_requests
      WHERE LOWER(status) = 'pending'
    `);

    const serviceDemandRows = await dbQuery(`
      SELECT
        COALESCE(i.item_name, bi.item_name, 'Unlisted Service') AS service_name,
        COALESCE(i.category, '') AS category,
        COALESCE(i.item_type, '') AS item_type,
        COUNT(DISTINCT b.id) AS booking_count,
        COALESCE(SUM(bi.qty), 0) AS total_quantity,
        COALESCE(SUM(b.amount), 0) AS attributed_revenue
      FROM booking_items bi
      INNER JOIN bookings b ON bi.booking_id = b.id
      LEFT JOIN inventory i ON bi.inventory_id = i.id
      WHERE LOWER(b.status) NOT IN ('awaiting_payment', 'cancelled')
        AND (
          i.item_type = 'event_addon'
          OR LOWER(i.category) LIKE '%service%'
          OR LOWER(COALESCE(i.item_name, bi.item_name, '')) REGEXP 'catering|sound|photo|decor|photography|host|emcee|clown|magician|mascot|operator|lights'
        )
      GROUP BY service_name, category, item_type
      ORDER BY booking_count DESC, total_quantity DESC, attributed_revenue DESC
      LIMIT 12
    `);

    const eventTypeRows = await dbQuery(`
      SELECT
        COALESCE(NULLIF(TRIM(event_type), ''), 'Unspecified') AS event_type,
        COUNT(*) AS total_bookings
      FROM bookings
      WHERE LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
      GROUP BY COALESCE(NULLIF(TRIM(event_type), ''), 'Unspecified')
      ORDER BY total_bookings DESC
      LIMIT 8
    `);

    const weekdayRows = await dbQuery(`
      SELECT
        DAYNAME(event_date) AS weekday_name,
        DAYOFWEEK(event_date) AS weekday_number,
        COUNT(*) AS total_bookings
      FROM bookings
      WHERE LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
        AND event_date IS NOT NULL
      GROUP BY DAYNAME(event_date), DAYOFWEEK(event_date)
      ORDER BY weekday_number
    `);

    const customerLocationRows = await dbQuery(`
      SELECT
        COALESCE(NULLIF(TRIM(address), ''), 'Unspecified') AS location,
        COUNT(*) AS total_customers
      FROM users
      WHERE role = 'customer'
      GROUP BY COALESCE(NULLIF(TRIM(address), ''), 'Unspecified')
      ORDER BY total_customers DESC
      LIMIT 6
    `);

    const repeatBookingRows = await dbQuery(`
      SELECT COUNT(*) AS repeat_customers
      FROM (
        SELECT customer_id
        FROM bookings
        WHERE customer_id IS NOT NULL
          AND LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
        GROUP BY customer_id
        HAVING COUNT(*) > 1
      ) repeaters
    `);

    const leadTimeRows = await dbQuery(`
      SELECT AVG(DATEDIFF(event_date, DATE(created_at))) AS avg_lead_days
      FROM bookings
      WHERE event_date IS NOT NULL
        AND created_at IS NOT NULL
        AND DATEDIFF(event_date, DATE(created_at)) >= 0
        AND LOWER(status) NOT IN ('awaiting_payment', 'cancelled')
    `);

    const paymentRiskRows = await dbQuery(`
      SELECT COUNT(*) AS delayed_payments
      FROM bookings
      WHERE LOWER(status) IN ('pending', 'confirmed')
        AND LOWER(COALESCE(payment_status, '')) NOT IN ('paid', 'fully_paid')
        AND event_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 14 DAY)
    `);



    const bookingSummary = bookingSummaryRows[0] || {};
    const paidRevenue = toNumber(revenueRows[0]?.paid_revenue);
    const monthlyRevenueTotal = toNumber(currentMonthRevenueRows[0]?.monthly_revenue);
    const upcomingEvents = toNumber(upcomingEventRows[0]?.upcoming_events);
    const pendingInquiries = toNumber(pendingInquiryRows[0]?.pending_inquiries);

    const totalBookings = toNumber(bookingSummary.total_bookings);
    const pendingBookings = toNumber(bookingSummary.pending_bookings);
    const confirmedBookings = toNumber(bookingSummary.confirmed_bookings);
    const completedBookings = toNumber(bookingSummary.completed_bookings);
    const cancelledBookings = toNumber(bookingSummary.cancelled_bookings);

    const topPackages = (topPackageRows || []).map(row => ({
      package_id: toNumber(row.package_id),
      package_name: String(row.package_name || "Unnamed Package").trim(),
      total_orders: toNumber(row.total_orders),
      total_sales: toNumber(row.total_sales)
    }));

    const lowStockItems = (inventoryRows || [])
      .filter(item => toNumber(item.quantity) <= 5)
      .map(item => ({
        id: item.id,
        item_name: item.item_name,
        quantity: toNumber(item.quantity),
        price: toNumber(item.price),
        stock_level:
          toNumber(item.quantity) === 0
            ? "out_of_stock"
            : toNumber(item.quantity) <= 2
            ? "critical"
            : "low"
      }));

    const monthlyRevenue = (monthlyRevenueRows || []).map(row => ({
      month_key: row.month_key,
      month_label: row.month_label,
      revenue: toNumber(row.revenue)
    }));

    const bookingTrends = (bookingTrendRows || []).map(row => ({
      month_key: row.month_key,
      month_label: row.month_label,
      total_bookings: toNumber(row.total_bookings)
    }));

    const salesForecast = buildMonthlyForecast(
      monthlyRevenue,
      "revenue",
      "forecast_revenue",
      3
    );

    const packageDemandForecast = buildMonthlyForecast(
      bookingTrends,
      "total_bookings",
      "forecast_bookings",
      3
    );

    const salesItems = (salesItemRows || []).map(row => ({
      name: String(row.item_name || "Unnamed Item").trim(),
      type: "sales_item",
      total_orders: toNumber(row.total_quantity),
      total_sales: toNumber(row.total_sales)
    }));

    const packageItems = topPackages.map(pkg => ({
      name: pkg.package_name,
      type: "package",
      total_orders: pkg.total_orders,
      total_sales: pkg.total_sales
    }));

    const bestSellingItems = [...packageItems, ...salesItems]
      .sort((a, b) => {
        if (b.total_orders !== a.total_orders) {
          return b.total_orders - a.total_orders;
        }

        return b.total_sales - a.total_sales;
      })
      .slice(0, 8);

    const serviceDemand = (serviceDemandRows || []).map(row => ({
      service_name: String(row.service_name || "Unlisted Service").trim(),
      category: String(row.category || "").trim(),
      item_type: String(row.item_type || "").trim(),
      booking_count: toNumber(row.booking_count),
      total_quantity: toNumber(row.total_quantity),
      attributed_revenue: toNumber(row.attributed_revenue)
    }));

    const eventTypeTrends = (eventTypeRows || []).map(row => ({
      event_type: String(row.event_type || "Unspecified").trim(),
      total_bookings: toNumber(row.total_bookings)
    }));

    const preferredEventDays = (weekdayRows || []).map(row => ({
      weekday_name: row.weekday_name || "Unspecified",
      weekday_number: toNumber(row.weekday_number),
      total_bookings: toNumber(row.total_bookings)
    }));

    const customerLocations = (customerLocationRows || []).map(row => ({
      location: String(row.location || "Unspecified").trim(),
      total_customers: toNumber(row.total_customers)
    }));

    const repeatCustomers = toNumber(repeatBookingRows[0]?.repeat_customers);
    const averageLeadTimeDays = Math.round(toNumber(leadTimeRows[0]?.avg_lead_days));
    const delayedPayments = toNumber(paymentRiskRows[0]?.delayed_payments);

 

    const peakBookingMonths = [...bookingTrends]
      .sort((a, b) => b.total_bookings - a.total_bookings)
      .slice(0, 5);

    const metricRecommendations = [];

    if (pendingBookings >= 5) {
      metricRecommendations.push({
        type: "operations",
        title: "High pending bookings",
        message: `You currently have ${pendingBookings} pending bookings. Consider reviewing them immediately to avoid delays.`
      });
    }

    if (topPackages.length > 0) {
      metricRecommendations.push({
        type: "package_demand",
        title: "Top package demand",
        message: `${topPackages[0].package_name} is currently the most booked package with ${topPackages[0].total_orders} booking(s).`
      });
    }

    if (bestSellingItems.length > 0) {
      metricRecommendations.push({
        type: "best_selling_items",
        title: "Best-selling item detected",
        message: `${bestSellingItems[0].name} is currently the leading item/package based on order volume.`
      });
    }

    if (peakBookingMonths.length > 0) {
      metricRecommendations.push({
        type: "peak_booking_months",
        title: "Peak booking month detected",
        message: `${peakBookingMonths[0].month_label} has the highest booking volume with ${peakBookingMonths[0].total_bookings} booking(s).`
      });
    }

    if (lowStockItems.some(item => item.stock_level === "out_of_stock")) {
      metricRecommendations.push({
        type: "inventory",
        title: "Out-of-stock items detected",
        message: "Some inventory items are already out of stock. Restock soon to avoid affecting bookings or sales."
      });
    }

    if (monthlyRevenue.length >= 2) {
      const last = monthlyRevenue[monthlyRevenue.length - 1];
      const prev = monthlyRevenue[monthlyRevenue.length - 2];

      if (last.revenue > prev.revenue) {
        metricRecommendations.push({
          type: "sales_forecast",
          title: "Revenue is improving",
          message: `Revenue increased from ₱${prev.revenue.toFixed(2)} to ₱${last.revenue.toFixed(2)}.`
        });
      } else if (last.revenue < prev.revenue) {
        metricRecommendations.push({
          type: "sales_forecast",
          title: "Revenue dropped this period",
          message: `Revenue decreased from ₱${prev.revenue.toFixed(2)} to ₱${last.revenue.toFixed(2)}. Consider promos or follow-ups.`
        });
      }
    }

    let businessHealthScore = 100;

    if (totalBookings === 0) businessHealthScore -= 25;

    if (pendingBookings >= 5) {
      businessHealthScore -= 20;
    } else if (pendingBookings >= 3) {
      businessHealthScore -= 10;
    } else if (pendingBookings > 0) {
      businessHealthScore -= 5;
    }

    if (totalBookings > 0) {
      const completionRate = completedBookings / totalBookings;
      if (completionRate >= 0.6) {
        businessHealthScore += 10;
      } else if (completionRate < 0.3) {
        businessHealthScore -= 10;
      }

      const cancellationRate = cancelledBookings / totalBookings;
      if (cancellationRate >= 0.3) {
        businessHealthScore -= 15;
      } else if (cancellationRate >= 0.15) {
        businessHealthScore -= 8;
      }
    }

    if (paidRevenue <= 0) {
      businessHealthScore -= 20;
    } else if (paidRevenue < 5000) {
      businessHealthScore -= 8;
    } else if (paidRevenue >= 20000) {
      businessHealthScore += 8;
    }

    const outOfStockCount = lowStockItems.filter(
      item => item.stock_level === "out_of_stock"
    ).length;

    const criticalStockCount = lowStockItems.filter(
      item => item.stock_level === "critical"
    ).length;

    businessHealthScore -= outOfStockCount * 8;
    businessHealthScore -= criticalStockCount * 4;

    businessHealthScore = clampScore(businessHealthScore);

    insights.summary = {
      totalBookings,
      pendingBookings,
      confirmedBookings,
      completedBookings,
      cancelledBookings,
      paidRevenue,
      monthlyRevenue: monthlyRevenueTotal,
      upcomingEvents,
      pendingInquiries,
      averageRevenuePerBooking:
        totalBookings > 0
          ? Number((paidRevenue / totalBookings).toFixed(2))
          : 0,
      cancellationRate:
        totalBookings > 0
          ? Number(((cancelledBookings / totalBookings) * 100).toFixed(1))
          : 0,
      repeatCustomers,
      averageLeadTimeDays,
      delayedPayments,
      mostBookedService: serviceDemand[0]?.service_name || "",
      mostBookedPackage: topPackages[0]?.package_name || "",
      businessHealthScore
    };

    insights.salesForecast = salesForecast;
    insights.packageDemandForecast = packageDemandForecast;
    insights.bestSellingItems = bestSellingItems;
    insights.peakBookingMonths = peakBookingMonths;
    insights.topPackages = topPackages;
    insights.lowStockItems = lowStockItems;
    insights.monthlyRevenue = monthlyRevenue;
    insights.bookingTrends = bookingTrends;
    insights.serviceDemand = serviceDemand;
    insights.eventTypeTrends = eventTypeTrends;
    insights.preferredEventDays = preferredEventDays;
    insights.customerLocations = customerLocations;
    insights.recommendations = metricRecommendations;

    try {
const aiResult = await withTimeout(generateAiBusinessInsights({
          summary: insights.summary,
        salesForecast: insights.salesForecast,
        packageDemandForecast: insights.packageDemandForecast,
        bestSellingItems: insights.bestSellingItems,
        peakBookingMonths: insights.peakBookingMonths,
        topPackages: insights.topPackages,
        lowStockItems: insights.lowStockItems,
        monthlyRevenue: insights.monthlyRevenue,
        bookingTrends: insights.bookingTrends,
        datasetHints: {
          monthlyRevenueRecords: insights.monthlyRevenue.length,
          bookingTrendRecords: insights.bookingTrends.length,
          salesForecastConfidence: insights.salesForecast?.confidence || "limited",
          packageDemandForecastConfidence: insights.packageDemandForecast?.confidence || "limited",
          bestSellingItemsCount: insights.bestSellingItems.length,
          peakBookingMonthsCount: insights.peakBookingMonths.length       
 },
        metricRecommendations
}), 30000);


      if (aiResult) {
        insights.aiSummary = aiResult.summary;
        insights.aiInsights = aiResult.insights;
        insights.aiRecommendations = aiResult.recommendations;
        insights.ai = {
          mode: aiResult.mock ? "disabled" : "llm_generated",
          model: OPENAI_MODEL,
          generated_at: new Date().toISOString()
        };
      } else {
        insights.aiSummary = "";
        insights.aiInsights = [];
        insights.aiRecommendations = [];
        insights.ai = {
          mode: "metrics_fallback",
          model: OPENAI_MODEL,
          generated_at: new Date().toISOString()
        };
      }
    } catch (aiError) {
      console.error("AI Business Insights generation error:", aiError.message);

      insights.aiSummary = "";
      insights.aiInsights = [];
      insights.aiRecommendations = [];
      insights.ai = {
        mode: "metrics_fallback",
        model: OPENAI_MODEL,
        generated_at: new Date().toISOString()
      };
    }

    return res.json(insights);
  } catch (error) {
    console.error("Admin business insights error:", error);

    return res.status(500).json({
      message: "Failed to load business insights.",
      error: error.message
    });
  }
});



// =======================================================
// CUSTOM PACKAGE BUILDER USING EXISTING OLLAMA SETUP
// Uses existing: callOllama(), extractJsonObjectFromText(), dbQuery()
// Does NOT insert, update, delete, or alter database data.
// =======================================================

function safeParseAiJson(rawText) {
  const jsonText = extractJsonObjectFromText(rawText || "");

  if (!jsonText) {
    throw new Error("AI did not return valid JSON.");
  }

  return JSON.parse(jsonText);
}

function calculateBudgetStatus(total, budget) {
  total = Number(total || 0);
  budget = Number(budget || 0);

  if (budget <= 0) return "no_budget";

  if (total <= budget) return "within_budget";

  const overPercent = ((total - budget) / budget) * 100;

  if (overPercent <= 20) return "slightly_over_budget";

  return "over_budget";
}

// =======================================================
// ROUTE 1: Build custom package from customer's description
// =======================================================
app.post("/api/ai/package-builder", async (req, res) => {
  try {
    const {
      customer_request,
      event_type,
      event_date,
      guest_count,
      budget,
      checklist_answers,
      must_have_items,
      optional_items,
      excluded_items
    } = req.body || {};

    const cleanCustomerRequest = String(customer_request || "").trim();
    const cleanEventType = String(event_type || "Not specified").trim();
    const cleanEventDate = String(event_date || "Not specified").trim();
    const cleanGuestCount = Math.max(1, Number(guest_count || 0));
    const cleanBudget = Math.max(0, Number(budget || 0));

    if (!cleanCustomerRequest) {
      return res.status(400).json({
        success: false,
        message: "Please describe what kind of event setup you want."
      });
    }

    if (!cleanGuestCount) {
      return res.status(400).json({
        success: false,
        message: "Guest count is required."
      });
    }

    if (!cleanBudget) {
      return res.status(400).json({
        success: false,
        message: "Budget is required."
      });
    }

    if (!AI_ENABLED) {
      return res.json({
        success: true,
        mock: true,
        message: "AI is disabled for development.",
        reply: "AI is temporarily disabled while the website is being fixed.",
        ai: {
          mode: "disabled",
          model: OPENAI_MODEL
        }
      });
    }

    const packageRows = await dbQuery(
      `
      SELECT
        id,
        name,
        description,
        image,
        price,
        status
      FROM packages
      WHERE status = 'active'
      ORDER BY price ASC
      `
    );

    const inventoryRows = await dbQuery(
      `
      SELECT
        id,
        item_name,
        COALESCE(category, '') AS category,
        COALESCE(item_type, '') AS item_type,
        COALESCE(quantity, 0) AS quantity,
        COALESCE(price, 0) AS price,
        COALESCE(status, '') AS status
      FROM inventory
      WHERE COALESCE(quantity, 0) > 0
      ORDER BY item_name ASC
      `
    );

    const packageSummary = (packageRows || []).map(pkg => ({
      id: pkg.id,
      name: pkg.name,
      description: pkg.description || "",
      image: pkg.image || "",
      price: Number(pkg.price || 0),
      status: pkg.status || ""
    }));

    const inventorySummary = (inventoryRows || []).map(item => ({
      id: item.id,
      item_name: item.item_name,
      category: item.category || "",
      item_type: item.item_type || "",
      available_quantity: Number(item.quantity || 0),
      price: Number(item.price || 0),
      status: item.status || ""
    }));

    const prompt = `
You are an AI Custom Package Builder for Yus Party Shop.

The customer will describe what they want for their event. Your job is to recommend a custom package using only the available packages and inventory items from the database.

IMPORTANT RULES:
1. Use only the packages and inventory items listed below.
2. Do not invent package names, item names, services, prices, or unavailable products.
3. Delivery fee must be excluded from the total price.
4. You may choose one base package if it fits the customer's request and budget.
5. You may add available inventory items as add-ons, such as backdrop, balloons, table setup, chairs, lights, decorations, or souvenirs, only if they exist in the inventory list.
6. If no base package fits, create a custom recommendation using inventory items only.
7. Match the customer's description as closely as possible.
8. Consider event type, guest count, budget, must-have items, optional items, and excluded items.
9. Do not always choose the most expensive package.
10. Do not force all requested items if the budget is too low.
11. Item quantity must not exceed available_quantity.
12. Subtotal must equal quantity multiplied by unit_price.
13. estimated_total_without_delivery must equal base package price plus selected add-ons subtotal.
14. If the total is above the budget, explain why.
15. If the total is below the budget, suggest optional upgrades.
16. Tell the customer that they may modify the recommendation.
17. Explain that adding items can increase the price, while removing or reducing items can lessen it.
18. Return only valid JSON.
19. Do not use markdown.
20. Do not add text outside the JSON.

CUSTOMER DETAILS:
Customer Request:
${cleanCustomerRequest}

Event Type:
${cleanEventType}

Event Date:
${cleanEventDate}

Guest Count:
${cleanGuestCount}

Customer Budget:
${cleanBudget}

Checklist Answers:
${JSON.stringify(checklist_answers || {}, null, 2)}

Must-Have Items:
${JSON.stringify(must_have_items || [], null, 2)}

Optional Items:
${JSON.stringify(optional_items || [], null, 2)}

Excluded Items:
${JSON.stringify(excluded_items || ["delivery fee"], null, 2)}

AVAILABLE PACKAGES:
${JSON.stringify(packageSummary, null, 2)}

AVAILABLE INVENTORY ITEMS / ADD-ONS:
${JSON.stringify(inventorySummary, null, 2)}

Return exactly this JSON format:

{
  "recommended_package_name": "",
  "recommendation_type": "base_package_with_addons",
  "customer_request_understanding": "",
  "short_summary": "",
  "base_package": {
    "id": null,
    "name": "",
    "price": 0,
    "reason": ""
  },
  "selected_addons": [
    {
      "inventory_id": null,
      "item_name": "",
      "category": "",
      "item_type": "",
      "quantity": 0,
      "unit_price": 0,
      "subtotal": 0,
      "reason": ""
    }
  ],
  "excluded_from_price": [
    "Delivery fee"
  ],
  "estimated_total_without_delivery": 0,
  "customer_budget": ${cleanBudget},
  "budget_status": "within_budget",
  "budget_explanation": "",
  "optional_upgrades": [
    {
      "inventory_id": null,
      "item_name": "",
      "additional_cost": 0,
      "reason": ""
    }
  ],
  "cost_reduction_suggestions": [
    {
      "item_to_remove_or_reduce": "",
      "estimated_savings": 0,
      "reason": ""
    }
  ],
  "why_this_suits_the_customer": "",
  "modification_note": "You may still modify this package. Adding more items may increase the price, while removing or reducing items may lower the total cost."
}

Allowed budget_status:
- "within_budget"
- "slightly_over_budget"
- "over_budget"
- "too_low"
`;

    const raw = await callOpenAI(prompt, { temperature: 0.2 });

    if (!raw) {
      return res.status(500).json({
        success: false,
        message: "OpenAI did not return a response."
      });
    }

    const aiResult = safeParseAiJson(raw);

    // Backend safety recalculation
    const basePrice = Number(aiResult?.base_package?.price || 0);
    const addons = Array.isArray(aiResult.selected_addons)
      ? aiResult.selected_addons
      : [];

    const addonsTotal = addons.reduce((sum, item) => {
      return sum + Number(item.subtotal || 0);
    }, 0);

      const computedTotal = basePrice + addonsTotal;

      aiResult.estimated_total_without_delivery = computedTotal;
      aiResult.customer_budget = cleanBudget;
      aiResult.excluded_from_price = ["Delivery fee"];

      if (!aiResult.budget_status) {
        aiResult.budget_status = "AI-reviewed";
      }

    return res.json({
      success: true,
      message: "Custom package recommendation generated successfully.",
      data: aiResult
    });

  } catch (error) {
    console.error("Custom package builder error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to generate custom package recommendation.",
      error: error.message
    });
  }
});

// =======================================================
// ROUTE 2: Modify existing custom package recommendation
// =======================================================
app.post("/api/ai/package-builder/modify", async (req, res) => {
  try {
    const {
      customer_request,
      event_type,
      guest_count,
      budget,
      current_recommendation,
      modification_request
    } = req.body || {};

    const cleanCustomerRequest = String(customer_request || "").trim();
    const cleanEventType = String(event_type || "Not specified").trim();
    const cleanGuestCount = Math.max(1, Number(guest_count || 0));
    const cleanBudget = Math.max(0, Number(budget || 0));
    const cleanModificationRequest = String(modification_request || "").trim();

    if (!current_recommendation) {
      return res.status(400).json({
        success: false,
        message: "Current recommendation is required before modifying."
      });
    }

    if (!cleanModificationRequest) {
      return res.status(400).json({
        success: false,
        message: "Please describe what you want to modify."
      });
    }

    if (!AI_ENABLED) {
      return res.json({
        success: true,
        mock: true,
        message: "AI is disabled for development.",
        reply: "AI is temporarily disabled while the website is being fixed.",
        ai: {
          mode: "disabled",
          model: OPENAI_MODEL
        }
      });
    }

    const packageRows = await dbQuery(
      `
      SELECT
        id,
        name,
        description,
        image,
        price,
        status
      FROM packages
      WHERE status = 'active'
      ORDER BY price ASC
      `
    );

    const inventoryRows = await dbQuery(
      `
      SELECT
        id,
        item_name,
        COALESCE(category, '') AS category,
        COALESCE(item_type, '') AS item_type,
        COALESCE(quantity, 0) AS quantity,
        COALESCE(price, 0) AS price,
        COALESCE(status, '') AS status
      FROM inventory
      WHERE COALESCE(quantity, 0) > 0
      ORDER BY item_name ASC
      `
    );

    const packageSummary = (packageRows || []).map(pkg => ({
      id: pkg.id,
      name: pkg.name,
      description: pkg.description || "",
      image: pkg.image || "",
      price: Number(pkg.price || 0),
      status: pkg.status || ""
    }));

    const inventorySummary = (inventoryRows || []).map(item => ({
      id: item.id,
      item_name: item.item_name,
      category: item.category || "",
      item_type: item.item_type || "",
      available_quantity: Number(item.quantity || 0),
      price: Number(item.price || 0),
      status: item.status || ""
    }));

    const previousTotal = Number(
      current_recommendation.estimated_total_without_delivery ||
      current_recommendation.new_total_without_delivery ||
      0
    );

    const prompt = `
You are an AI Custom Package Builder for Yus Party Shop.

The customer already received a recommended package. Now they want to modify it.

Your job is to update the package recommendation based on the customer's modification request.

IMPORTANT RULES:
1. Use only the available packages and inventory items listed below.
2. Do not invent package names, item names, services, prices, or unavailable products.
3. Delivery fee must remain excluded from the total price.
4. Recalculate the total price after modification.
5. Clearly explain whether the modification increases, decreases, or does not change the price.
6. If the customer adds items, explain that the price increases.
7. If the customer removes items or reduces quantity, explain that the price decreases.
8. If the requested item is unavailable, suggest the closest available alternative.
9. Keep the recommendation practical for the event type, guest count, and budget.
10. Item quantity must not exceed available_quantity.
11. Subtotal must equal quantity multiplied by unit_price.
12. new_total_without_delivery must equal updated base package price plus updated add-ons subtotal.
13. Delivery fee must not be included.
14. Return only valid JSON.
15. Do not use markdown.
16. Do not add text outside the JSON.

ORIGINAL CUSTOMER DETAILS:
Customer Request:
${cleanCustomerRequest}

Event Type:
${cleanEventType}

Guest Count:
${cleanGuestCount}

Customer Budget:
${cleanBudget}

CURRENT RECOMMENDATION:
${JSON.stringify(current_recommendation, null, 2)}

CUSTOMER MODIFICATION REQUEST:
${cleanModificationRequest}

AVAILABLE PACKAGES:
${JSON.stringify(packageSummary, null, 2)}

AVAILABLE INVENTORY ITEMS / ADD-ONS:
${JSON.stringify(inventorySummary, null, 2)}

Return exactly this JSON format:

{
  "updated_package_name": "",
  "modification_summary": "",
  "price_change_type": "same",
  "price_change_message": "",
  "previous_total_without_delivery": ${previousTotal},
  "new_total_without_delivery": 0,
  "price_difference": 0,
  "customer_budget": ${cleanBudget},
  "updated_budget_status": "within_budget",
  "updated_base_package": {
    "id": null,
    "name": "",
    "price": 0,
    "change_made": ""
  },
  "updated_addons": [
    {
      "inventory_id": null,
      "item_name": "",
      "category": "",
      "item_type": "",
      "quantity": 0,
      "unit_price": 0,
      "subtotal": 0,
      "change_made": "",
      "reason": ""
    }
  ],
  "removed_items": [
    {
      "inventory_id": null,
      "item_name": "",
      "estimated_savings": 0,
      "reason": ""
    }
  ],
  "added_items": [
    {
      "inventory_id": null,
      "item_name": "",
      "additional_cost": 0,
      "reason": ""
    }
  ],
  "unavailable_requests": [
    {
      "requested_item": "",
      "reason_unavailable": "",
      "suggested_alternative": ""
    }
  ],
  "excluded_from_price": [
    "Delivery fee"
  ],
  "final_explanation": "",
  "customer_note": "This is only an updated recommendation. Adding items can increase the total price, while removing or reducing items can lower the total price."
}

Allowed price_change_type:
- "increased"
- "decreased"
- "same"

Allowed updated_budget_status:
- "within_budget"
- "slightly_over_budget"
- "over_budget"
- "too_low"
`;

    const raw = await callOpenAI(prompt, { temperature: 0.2 });

    if (!raw) {
      return res.status(500).json({
        success: false,
        message: "OpenAI did not return a response."
      });
    }

    const aiResult = safeParseAiJson(raw);

    // Backend safety recalculation
    const updatedBasePrice = Number(aiResult?.updated_base_package?.price || 0);
    const updatedAddons = Array.isArray(aiResult.updated_addons)
      ? aiResult.updated_addons
      : [];

    const updatedAddonsTotal = updatedAddons.reduce((sum, item) => {
      return sum + Number(item.subtotal || 0);
    }, 0);

    const newTotal = updatedBasePrice + updatedAddonsTotal;
    const priceDifference = newTotal - previousTotal;

    aiResult.previous_total_without_delivery = previousTotal;
    aiResult.new_total_without_delivery = newTotal;
    aiResult.price_difference = priceDifference;
    aiResult.customer_budget = cleanBudget;
    if (!aiResult.updated_budget_status) {
      aiResult.updated_budget_status = "AI-reviewed";
    }
    aiResult.excluded_from_price = ["Delivery fee"];

    if (priceDifference > 0) {
      aiResult.price_change_type = "increased";
    } else if (priceDifference < 0) {
      aiResult.price_change_type = "decreased";
    } else {
      aiResult.price_change_type = "same";
    }

    return res.json({
      success: true,
      message: "Package modification generated successfully.",
      data: aiResult
    });

  } catch (error) {
    console.error("Custom package modify error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to modify custom package recommendation.",
      error: error.message
    });
  }
});

function withTimeout(promise, ms = 30000) {
  return Promise.race([
    promise,
    new Promise(resolve => {
      setTimeout(() => resolve(null), ms);
    })
  ]);
}


app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  if (DEBUG) console.log(`Server running on port ${PORT}`);
});
