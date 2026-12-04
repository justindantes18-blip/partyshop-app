require("dotenv").config();
require("./src/config/auth-production").validateProductionAuthConfiguration();
const {
  DEBUG,
  logServerError
} = require("./src/utils/shared/logger");

const {
  normalizeDateOnly,
  eachDateInclusive,
  normalizeTimeOnly,
  validateEventStartDateTime
} = require(
  "./src/utils/shared/date-time"
);

const {
  createQrActionError,
  createBookingQrToken
} = require(
  "./src/utils/shared/qr-actions"
);

const {
  cleanJsonResponse,
  safeJsonParse
} = require(
  "./src/utils/shared/json"
);

const {
  createCheckoutCode
} = require(
  "./src/utils/checkout/checkout-code"
);

const {
  normalizeBookingPaymentPlan,
  computeRequiredPayment
} = require(
  "./src/utils/booking/booking-payment-plan"
);

const {
  checkoutReviewRequired,
  checkoutTotalChanged
} = require(
  "./src/utils/checkout/checkout-errors"
);

const {
  calculateTrustedCheckoutPayment
} = require(
  "./src/utils/checkout/checkout-payment"
);

const {
  isAvailableInventoryStatus
} = require(
  "./src/utils/inventory/inventory-status"
);

const {
  prepareStoredServiceSelections
} = require(
  "./src/utils/booking/stored-service-selections"
);

const {
  parseBookingJsonValue
} = require(
  "./src/utils/booking/booking-json"
);

const {
  normalizeCheckoutAttemptKey,
  buildCheckoutRequestHash,
  parseCheckoutAttemptJson,
  checkoutAttemptResponse
} = require(
  "./src/utils/checkout/checkout-attempt"
);

const {
  checkoutAttemptHttpError
} = require(
  "./src/utils/checkout/checkout-http-error"
);

const {
  validateSubmittedBookingSelectionIdentity
} = require(
  "./src/utils/booking/booking-selection-identity"
);

const {
  normalizeDatabaseFlag,
  normalizeStrictDatabaseFlag
} = require(
  "./src/utils/shared/database-flags"
);

const {
  cleanInventoryText,
  normalizeOptionText
} = require(
  "./src/utils/inventory/inventory-text"
);

const {
  normalizeInventoryItemType
} = require(
  "./src/utils/inventory/inventory-item-type"
);

const {
  normalizeInventoryUnitDetails
} = require(
  "./src/utils/inventory/inventory-unit-details"
);

const {
  normalizeInventorySetCapacity
} = require(
  "./src/utils/inventory/inventory-set-capacity"
);

const {
  parseJsonArrayField
} = require(
  "./src/utils/shared/json-array"
);

const {
  normalizeVariantText
} = require(
  "./src/utils/inventory/inventory-variant-text"
);

const {
  cleanInventorySetComponents
} = require(
  "./src/utils/inventory/inventory-set-components"
);

const {
  getInventoryStatus
} = require(
  "./src/utils/inventory/inventory-stock-status"
);

const {
  cleanAdminFilter,
  addAdminDateFilter
} = require(
  "./src/utils/shared/admin-transaction-filters"
);

const {
  normalizeServiceCategory,
  isPhotographyService,
  isCateringCategory,
  isHostService,
  isKidsEntertainmentService,
  isSoundOperatorService,
  isLightOperatorService,
  isOperatorService,
  isGenericStructuredService
} = require(
  "./src/utils/shared/service-category"
);

const {
  normalizeCheckoutEventTypeKey
} = require(
  "./src/utils/checkout/checkout-event-type"
);

const AI_ENABLED =
  process.env.AI_ENABLED === "true";

const OPENAI_MODEL =
  process.env.OPENAI_MODEL ||
  "gpt-4.1-mini";

const OPENAI_TRANSCRIBE_MODEL =
  process.env.OPENAI_TRANSCRIBE_MODEL ||
  "gpt-4o-mini-transcribe";

const OPENAI_BUSINESS_INSIGHTS_MODEL =
  process.env.OPENAI_BUSINESS_INSIGHTS_MODEL ||
  OPENAI_MODEL;

const OPENAI_WORKSPACE_MODEL =
  process.env.OPENAI_WORKSPACE_MODEL ||
  OPENAI_MODEL;

const OPENAI_INPUT_COST_PER_1M =
  Math.max(
    0,
    Number(
      process.env.OPENAI_INPUT_COST_PER_1M ||
      0
    )
  );

const OPENAI_CACHED_INPUT_COST_PER_1M =
  Math.max(
    0,
    Number(
      process.env
        .OPENAI_CACHED_INPUT_COST_PER_1M ||
      0
    )
  );

const OPENAI_OUTPUT_COST_PER_1M =
  Math.max(
    0,
    Number(
      process.env.OPENAI_OUTPUT_COST_PER_1M ||
      0
    )
  );

const PACKAGE_DIAGNOSTICS = process.env.PACKAGE_DIAGNOSTICS === "true";

if (DEBUG) {
  console.log("RUNNING THIS SERVER FILE");
  console.log("AI_ENABLED:", AI_ENABLED);
  console.log("OPENAI_MODEL:", OPENAI_MODEL);
}
const express = require("express");
const path = require("path");

const {
  BACKOFFICE_ROLES
} = require("./src/config/roles");
 
const bcrypt = require("bcrypt");
const crypto = require("crypto");

const db = require("./db");
const {
  dbQuery,
  transactionQuery
} = require("./src/database/query");

const {
  runPackageSetupQuery
} = require("./src/database/setup-query");

const {
  withDbTransaction
} = require("./src/database/transaction");

const {
  saveBookingServiceSelections
} = require(
  "./src/services/booking/booking-service-selection-storage"
);

const {
  createNotification
} = require(
  "./src/services/notifications/notifications"
);

const {
  logAdminActivity
} = require(
  "./src/services/admin/admin-activity"
);

const {
  logInventoryMovement
} = require(
  "./src/services/inventory/inventory-movements"
);

const {
  finalizeSalesOrderPaymentInTransaction,
  createSalesOrderPaymentNotifications,
  finalizeSalesOrderPayment
} = require(
  "./src/services/sales/sales-order-payments"
);

const {
  finalizeBookingPaymentInTransaction,
  createBookingPaymentNotifications,
  finalizeBookingPayment
} = require(
  "./src/services/booking/booking-payments"
);

const {
  createPayMongoCheckoutSession
} = require(
  "./src/services/checkout/paymongo-checkout"
);

const {
  validateTrustedSalesItems
} = require(
  "./src/services/sales/trusted-sales-items"
);

const {
  createTrustedServiceAddonValidator
} = require(
  "./src/services/services/trusted-service-addons"
);

const {
  validateBookingAvailabilityInTransaction
} = require(
  "./src/services/booking/booking-availability"
);

const {
  createPreparedBookingCheckoutRevalidator
} = require(
  "./src/services/checkout/prepared-booking-checkout"
);

const {
  createSalesOrderInTransaction
} = require(
  "./src/services/sales/sales-order-creation"
);

const {
  createBookingInTransactionFactory
} = require(
  "./src/services/booking/booking-creation"
);

const {
  createCatalogSchemaSetup
} = require(
  "./src/services/schema/catalog-schema-setup"
);

const {
  createCombinedCheckoutPaymentFinalizer
} = require(
  "./src/services/checkout/combined-checkout-payments"
);

const {
  configurePaidCheckoutReconciliation,
  expireStaleRentalCheckoutHolds
} = require(
  "./src/services/booking/rental-checkout-holds"
);

const {
  createCheckoutAttemptService
} = require(
  "./src/services/checkout/checkout-attempts"
);

const {
  createTrustedBookingGuestCountResolver
} = require(
  "./src/services/booking/booking-guest-count"
);

const {
  validateInventorySetComponents
} = require(
  "./src/services/inventory/inventory-set-validation"
)

const {
  replaceInventorySetComponents
} = require(
  "./src/services/inventory/inventory-set-component-sync"
);

const {
  calculateTrustedNonHostBookingAmount
} = require(
  "./src/services/booking/booking-inventory-subtotal"
);

const {
  resolveTrustedPackageAvailability
} = require(
  "./src/services/packages/package-availability"
);

const {
  loadTrustedPackageComponents
} = require(
  "./src/services/packages/package-component-loader"
);

const {
  buildTrustedBookingInventoryItems
} = require(
  "./src/services/booking/trusted-booking-inventory"
);

const {
  createTrustedBookingManifestResolver
} = require(
  "./src/services/booking/trusted-booking-manifest"
);

const {
  restoreBookingSaleProducts
} = require(
  "./src/services/booking/booking-sale-product-restock"
);

const {
  createBookingServiceRequestWriter
} = require(
  "./src/services/booking/booking-service-request-writer"
);

const {
  cleanCustomerOptionsSchema
} = require(
  "./src/services/services/service-customer-options-schema"
);

const {
  cleanStructuredOptionGroups,
  cleanServiceStructuredOptionGroups,
  cleanStructuredDetails,
  validateStructuredOptionGroups,
  syncServiceOptionGroups
} = require(
  "./src/services/services/service-structured-options"
);

const {
  cleanServingStyles,
  cleanServiceDishes,
  cleanDishCategoryRules,
  validateDishCategoryRules,
  validateServiceDishImageMapping,
  validateCateringServicePayload,
  cleanCateringInclusions
} = require(
  "./src/services/services/service-catering-input"
);

const {
  cleanPhotographyPayload,
  validatePhotographyPayload,
  cleanPhotographyChildren,
  syncServicePhotographyChildren
} = require(
  "./src/services/services/service-photography-input"
);

const {
  syncServiceCateringChildren
} = require(
  "./src/services/services/service-catering-sync"
);

const {
  attachServiceChildren,
  filterPublicServiceChildren,
  enrichPackageServiceRows
} = require(
  "./src/services/services/service-catalog-enrichment"
);
const {
  createSchemaVerifier
} = require(
  "./src/services/schema/schema-verification"
);

const {
  validatePackageInventoryRelations,
  validatePackageCateringRelations,
  syncPackageCateringRelations
} = require(
  "./src/services/packages/package-relations"
);

const {
  createSchemaColumnSetup
} = require(
  "./src/services/schema/schema-column-setup"
);

const {
  createStructuredServiceSelectionValidator
} = require(
  "./src/services/services/structured-service-selection-validation"
);

const {
  validateBookingCateringSelections
} = require(
  "./src/services/booking/booking-catering-selection-validation"
);
const {
  createOpenAiRuntime
} = require(
  "./src/services/ai/runtime/openai-runtime"
);

const {
  createBookingConflictAi
} = require(
  "./src/services/ai/booking-conflicts/booking-conflict-ai"
);

const {
  createBookingServiceTimingEstimator
} = require(
  "./src/services/ai/booking-timing/booking-service-timing-estimator"
);

const {
  createBookingServiceTimingAnalysis
} = require(
  "./src/services/booking/booking-service-timing"
);

const {
  createBookingConflictEvidenceService
} = require(
  "./src/services/booking/booking-conflict-evidence"
);

const {
  createServiceTeamSchedulingEvidenceService
} = require(
  "./src/services/booking/service-team-scheduling-evidence"
);

const {
  createBookingOperationalReviewEvidenceService
} = require(
  "./src/services/booking/booking-operational-review-evidence"
);

const {
  createServiceTeamReservationService,
  releaseServiceTeamReservationsInTransaction
} = require(
  "./src/services/booking/service-team-reservations"
);

const {
  createCustomerFlexibleAvailabilityService
} = require(
  "./src/services/booking/customer-flexible-availability"
);

const {
  createBookingConflictAnalysis
} = require(
  "./src/services/booking/booking-conflict-analysis"
);

const {
  createBusinessInsightAi
} = require(
  "./src/services/ai/business-insights/business-insight-ai"
);


const {
  BUSINESS_TIME_ZONE,
  DEFAULT_BUSINESS_INSIGHT_SETTINGS,
  normalizeBusinessTimezone,
  normalizeInsightInteger,
  normalizeHealthScoreWeights,
  loadBusinessInsightSettings
} = require(
  "./src/services/ai/business-insights/business-insight-settings"
);

const {
  BUSINESS_SQL_UTC_OFFSET,
  BUSINESS_SQL_LOCAL_OFFSET,
  getBusinessDateParts,
  getBusinessDateKey,
  getBusinessMonthUtcRange,
  monthKeyToDate,
  dateToMonthKey,
  dateToMonthLabel,
  addMonths,
  getMonthStart,
  getMonthDistance,
  toMysqlDateTime
} = require(
  "./src/services/ai/business-insights/business-insight-periods"
);

const {
  createBusinessInsightForecasting
} = require(
  "./src/services/ai/business-insights/business-insight-forecasting"
);

const {
  buildSeasonalContext
} = require(
  "./src/services/ai/business-insights/business-insight-seasonality"
);

const {
  buildRevenueMomentumMetrics,
  buildBusinessHealthScore
} = require(
  "./src/services/ai/business-insights/business-insight-health"
);

const {
  createBusinessInsightSnapshots
} = require("./src/services/ai/business-insights/business-insight-snapshots");

const {
  createAiPackageBuilderCore
} = require(
  "./src/services/ai/package-builder/ai-package-builder-core"
);

const {
  createAiPackageBuilderConfiguration
} = require(
  "./src/services/ai/package-builder/ai-package-builder-configuration"
);

const {
  createAiRetentionCleanup
} = require(
  "./src/services/ai/runtime/ai-retention-cleanup"
);

const {
  saveCurrentSession,
  loadCurrentSessionUser,
  handleSessionValidationFailure,
  requireAuth,
  requireBackOffice,
  requireCustomer,
  loadOptionalSessionUser,
  getBackOfficeActor,
  requireCustomRequestAccess
} = require(
  "./src/middleware/auth"
);

const {
  jsonBodyParser,
  handleJsonBodyParserError
} = require("./src/middleware/body-parser");

const {
  apiNotFoundHandler,
  globalErrorHandler
} = require("./src/middleware/errors");

const {
  createAiRateLimiters,
  createCustomerAvailabilityLimiter
} = require(
  "./src/middleware/rate-limit"
);

const {
  applyGlobalSecurityHeaders,
  preventAuthenticatedApiCaching,
  protectAuthenticatedApiWritesByOrigin
} = require("./src/middleware/security");

const {
  sessionMiddleware
} = require("./src/middleware/session");

const {
  uploadedFilesMiddleware,
  publicFilesMiddleware
} = require("./src/middleware/static-files");

const {
  secureSingleImageUpload,
  secureImageUploadFields,
  safeDeleteUploadFile,
  serviceRequestUploadPaths,
  packageRequestUploadPaths,
  bookingRequestUploadPaths,
  handleBookingUpload,
  secureAiConfigurationUpload
} = require("./src/middleware/uploads");


const {
  authEntryRoutes,
  authPasswordRoutes
} = require(
  "./src/routes/auth/auth-routes"
);

const {
  passkeyRoutes
} = require(
  "./src/routes/auth/passkey-routes"
);

const {
  adminDashboardRoutes
} = require(
  "./src/routes/admin/admin-dashboard-routes"
);

const {
  adminActivityRoutes
} = require(
  "./src/routes/admin/admin-activity-routes"
);

const {
  accountManagementRoutes
} = require(
  "./src/routes/admin/account-management-routes"
);

const {
  adminSalesOrderRoutes
} = require(
  "./src/routes/admin/admin-sales-order-routes"
);

const {
  adminSalesRoutes
} = require("./src/routes/admin/admin-sales-routes");

const {
  adminTransactionCollectionRoutes
} = require(
  "./src/routes/admin/admin-transaction-collection-routes"
);

const {
  createAdminBusinessInsightUsageRoutes
} = require(
  "./src/routes/ai/business-insights/admin-business-insight-usage-routes"
);

const {
  createAdminBusinessInsightSnapshotRoutes
} = require(
  "./src/routes/ai/business-insights/admin-business-insight-snapshot-routes"
);

const {
  createAdminBusinessInsightMainRoutes
} = require(
  "./src/routes/ai/business-insights/admin-business-insight-main-routes"
);

const {
  createAiWorkspaceRoutes
} = require(
  "./src/routes/ai/workspace/ai-workspace-routes"
);

const {
  createAdminMediaCaptionRoutes
} = require(
  "./src/routes/ai/media-caption/admin-media-caption-routes"
);

const {
  createWorkspaceService
} = require(
  "./src/services/ai/workspace/workspace-service"
);

const {
  createMediaCaptionGenerator
} = require(
  "./src/services/ai/media-caption/media-caption-generator"
);

const {
  createAiPackageBuilderPlanRoutes
} = require(
  "./src/routes/ai/package-builder/ai-package-builder-plan-routes"
);

const {
  createAiPackageBuilderConfigureRoutes
} = require(
  "./src/routes/ai/package-builder/ai-package-builder-configure-routes"
);

const {
  createAiPackageBuilderConfigurationCompositionRoutes
} = require(
  "./src/routes/ai/package-builder/ai-package-builder-configuration-composition-routes"
);

const {
  createAiPackageBuilderConfigurationSaveRoutes
} = require(
  "./src/routes/ai/package-builder/ai-package-builder-configuration-save-routes"
);

const {
  createAiPackageBuilderCheckoutRoutes
} = require(
  "./src/routes/ai/package-builder/ai-package-builder-checkout-routes"
);

const {
  createBookingRoutes
} = require(
  "./src/routes/booking/booking-routes"
);

const {
  createPsgcRoutes
} = require(
  "./src/routes/location/psgc-routes"
);

const {
  createBookingCreateRoutes
} = require(
  "./src/routes/booking/booking-create-routes"
);

const {
  createBookingCancellationRoutes
} = require(
  "./src/routes/booking/booking-cancellation-routes"
);

const {
  bookingDetailRoutes
} = require(
  "./src/routes/booking/booking-detail-routes"
);

const {
  bookingReceiptRoutes
} = require(
  "./src/routes/booking/booking-receipt-routes"
);

const {
  bookingDateRoutes
} = require(
  "./src/routes/booking/booking-date-routes"
);

const {
  createCustomerAvailabilityRoutes
} = require(
  "./src/routes/booking/customer-availability-routes"
);

const {
  createBookingConflictRoutes
} = require(
  "./src/routes/booking/booking-conflict-routes"
);

const {
  createBookingServiceTimingRoutes
} = require(
  "./src/routes/booking/booking-service-timing-routes"
);

const {
  createBookingVenueRoutingRoutes
} = require(
  "./src/routes/booking/booking-venue-routing-routes"
);

const {
  createOpenRouteServiceProvider
} = require(
  "./src/services/routing/openrouteservice-provider"
);

const {
  createRoutingService
} = require(
  "./src/services/routing/routing-service"
);

const {
  createVenueGeocodingService
} = require(
  "./src/services/location/venue-geocoding-service"
);

const {
  createBookingVenueRoutingAnalysis
} = require(
  "./src/services/booking/booking-venue-routing"
);

const {
  bookingVerificationRoutes
} = require(
  "./src/routes/booking/booking-verification-routes"
);

const {
  createBookingFulfillmentRoutes
} = require(
  "./src/routes/booking/booking-fulfillment-routes"
);

const {
  createBookingDeliveryRoutes
} = require(
  "./src/routes/booking/booking-delivery-routes"
);

const {
  createBookingManualPaymentRoutes
} = require(
  "./src/routes/booking/booking-manual-payment-routes"
);

const {
  createBookingReturnRoutes
} = require(
  "./src/routes/booking/booking-return-routes"
);

const {
  bookingPaymentRoutes
} = require(
  "./src/routes/booking/booking-payment-routes"
);

const {
  bookingStatusRoutes
} = require(
  "./src/routes/booking/booking-status-routes"
);

const {
  createBookingPayMongoCheckoutRoutes
} = require(
  "./src/routes/booking/booking-paymongo-checkout-routes"
);

const {
inventoryCatalogRoutes
} = require(
  "./src/routes/inventory/inventory-catalog-routes"
);

const {
  inventoryItemWriteRoutes
} = require(
  "./src/routes/inventory/inventory-item-write-routes"
);

const {
  inventoryVariantRoutes
} = require(
  "./src/routes/inventory/inventory-variant-routes"
);

const {
  inventoryDeleteRoutes
} = require(
  "./src/routes/inventory/inventory-delete-routes"
);

const {
  salesOrderReceiptRoutes
} = require(
  "./src/routes/sales/sales-order-receipt-routes"
);

const {
  salesOrderCompletionRoutes
} = require(
  "./src/routes/sales/sales-order-completion-routes"
);

const {
  createSalesOrderCheckoutRoutes
} = require(
  "./src/routes/checkout/sales-order-checkout-routes"
);

const {
  createServiceCatalogRoutes
} = require(
  "./src/routes/services/service-catalog-routes"
);

const {
  createServiceWriteRoutes
} = require(
  "./src/routes/services/service-write-routes"
);

const {
  createServiceDeleteRoutes
} = require(
  "./src/routes/services/service-delete-routes"
);

const {
  createServiceTeamRoutes
} = require(
  "./src/routes/services/service-team-routes"
);

const {
  createPackageCatalogRoutes
} = require(
  "./src/routes/packages/package-catalog-routes"
);

const {
  createPackageWriteRoutes
} = require(
  "./src/routes/packages/package-write-routes"
);

const {
  createPackageDetailRoutes
} = require(
  "./src/routes/packages/package-detail-routes"
);

const {
  createPackageDeleteRoutes
} = require(
  "./src/routes/packages/package-delete-routes"
);

const {
  customerSalesOrderRoutes
} = require(
  "./src/routes/sales/customer-sales-order-routes"
);

const {
  checkoutAvailabilityRoutes
} = require(
  "./src/routes/checkout/checkout-availability-routes"
);

const {
  customItemRequestCreateRoutes
} = require(
  "./src/routes/custom-requests/custom-item-request-create-routes"
);

const {
  customItemRequestAdminListRoutes
} = require(
  "./src/routes/custom-requests/custom-item-request-admin-list-routes"
);

const {
  customItemRequestReplyRoutes
} = require(
  "./src/routes/custom-requests/custom-item-request-reply-routes"
);

const {
  customItemRequestMessageRoutes
} = require(
  "./src/routes/custom-requests/custom-item-request-message-routes"
);

const {
  customItemRequestAdminManagementRoutes
} = require(
  "./src/routes/custom-requests/custom-item-request-admin-management-routes"
);

const {
  createCombinedCheckoutStatusRoutes
} = require(
  "./src/routes/checkout/combined-checkout-status-routes"
);

const {
  createCheckoutAttemptResolutionRoutes
} = require(
  "./src/routes/checkout/checkout-attempt-resolution-routes"
);

const {
  createCombinedCheckoutPrepareRoutes
} = require(
  "./src/routes/checkout/combined-checkout-prepare-routes"
);

const {
  createPayMongoWebhookRoutes
} = require(
  "./src/routes/checkout/paymongo-webhook-routes"
);

const {
  customerManagementRoutes
} = require(
  "./src/routes/admin/customer-management-routes"
);

const {
  createCustomerChatbotRoutes
} = require(
  "./src/routes/ai/chatbot/customer-chatbot-routes"
);

const {
  createCustomerChatbotTranscriptionRoutes
} = require(
  "./src/routes/ai/chatbot/customer-chatbot-transcription-routes"
);

const {
  createCustomerBudgetEstimatorRoutes
} = require(
  "./src/routes/ai/budget-estimator/customer-budget-estimator-routes"
);

const {
  developmentRoutes
} = require(
  "./src/routes/system/development"
);

const {
  createMediaUploadRoutes
} = require(
  "./src/routes/media/media-upload-routes"
);

const {
  createCustomerMediaRoutes
} = require(
  "./src/routes/media/customer-media-routes"
);

const {
  createVideoProjectRoutes
} = require(
  "./src/routes/video-studio/video-project-routes"
);

const {
  createVideoOriginalUploadRoutes
} = require(
  "./src/routes/video-studio/video-original-upload-routes"
);

const {
  createVideoProcessingRoutes
} = require(
  "./src/routes/video-studio/video-processing-routes"
);

const {
  pageRoutes
} = require("./src/routes/system/pages");

const {
  passwordResetRoutes
} = require(
  "./src/routes/auth/password-reset-routes"
);

const {
  profileRoutes
} = require(
  "./src/routes/auth/profile-routes"
);

const {
  shopSettingsRoutes
} = require(
  "./src/routes/system/shop-settings-routes"
);

const {
  notificationReadRoutes,
  notificationDeleteRoutes
} = require(
  "./src/routes/notifications/notification-routes"
);

const {
  createRealtimeRoutes
} = require(
  "./src/routes/realtime/realtime-routes"
);

const app = express();
app.disable("x-powered-by");

//const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
//const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3.2";

const {
  verifyRequiredSchemaStructures
} = createSchemaVerifier({
  runPackageSetupQuery
});

const {
  ensureUserProfileImageColumn,
  ensureBookingSelectionColumns,
  ensureHostRequestColumns
} = createSchemaColumnSetup({
  runPackageSetupQuery
});

const {
  ensurePackageEnhancements,
  ensureServicesTable,
  verifySchedulingMetadataSchema,
  verifyCateringEnhancementSchema
} = createCatalogSchemaSetup({
  verifyRequiredSchemaStructures
});

let packageEnhancementsError = null;
const packageEnhancementsReady = ensurePackageEnhancements().catch((err) => {
  logServerError("verify package schema", err);
  packageEnhancementsError = err;
});

let servicesTableError = null;
const servicesTableReady = ensureServicesTable().catch((err) => {
  logServerError("verify services schema", err);
  servicesTableError = err;
});

let schedulingMetadataError = null;
const schedulingMetadataReady = (async () => {
  await servicesTableReady;
  if (servicesTableError) throw servicesTableError;
  await verifySchedulingMetadataSchema();
})().catch((err) => {
  if (err !== servicesTableError) {
    logServerError("verify scheduling metadata schema", err);
  }
  schedulingMetadataError = err;
});

async function ensureCateringEnhancements() {
  await packageEnhancementsReady;
  await servicesTableReady;
  if (packageEnhancementsError) throw packageEnhancementsError;
  if (servicesTableError) throw servicesTableError;

await verifyCateringEnhancementSchema();
}


let cateringEnhancementsError = null;
const cateringEnhancementsReady = ensureCateringEnhancements().catch((err) => {
  if (err !== packageEnhancementsError && err !== servicesTableError) {
    logServerError("verify catering schema", err);
  }
  cateringEnhancementsError = err;
});

let userProfileImageError = null;
const userProfileImageReady = ensureUserProfileImageColumn().catch((err) => {
  logServerError("verify user profile image support", err);
  userProfileImageError = err;
});

let bookingSelectionColumnsError = null;
const bookingSelectionColumnsReady = ensureBookingSelectionColumns().catch((err) => {
  logServerError("verify booking selection support", err);
  bookingSelectionColumnsError = err;
});

let checkoutGroupStorageError = null;
let checkoutAttemptStorageError = null;
let paymongoWebhookStorageError = null;

const checkoutStorageReady =
  verifyRequiredSchemaStructures({
    checkout_attempts: [
      "attempt_key",
      "customer_id",
      "checkout_mode",
      "request_hash",
      "status"
    ],

    checkout_groups: [
      "checkout_code",
      "customer_id",
      "booking_id",
      "sales_order_id",
      "payment_required_now",
      "payment_status"
    ],

    paymongo_webhook_events: [
      "event_key",
      "event_type",
      "status",
      "processed_at"
    ],

    business_code_sequences: [
      "code_type",
      "code_year",
      "last_number"
    ],

    bookings: [
      "checkout_group_id"
    ],

    sales_orders: [
      "checkout_group_id"
    ],

    customization_request_drafts: [
      "customer_id",
      "booking_id",
      "sales_order_id",
      "inventory_id",
      "service_id",
      "line_key",
      "custom_request_id"
    ]
  }, "Checkout storage");

void checkoutStorageReady.catch((err) => {
  checkoutGroupStorageError = err;
  checkoutAttemptStorageError = err;
  paymongoWebhookStorageError = err;
});

const checkoutGroupStorageReady = checkoutStorageReady;
const checkoutAttemptStorageReady = checkoutStorageReady;
const paymongoWebhookStorageReady = checkoutStorageReady;

let hostRequestColumnsError = null;
const hostRequestColumnsReady = ensureHostRequestColumns().catch((err) => {
  logServerError("verify host request storage", err);
  hostRequestColumnsError = err;
});

if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
} else {
  app.set("trust proxy", "loopback");
}

app.use(applyGlobalSecurityHeaders);

app.use("/uploads",uploadedFilesMiddleware);

app.use(jsonBodyParser);

app.use(handleJsonBodyParserError);

app.use(sessionMiddleware);

app.use(preventAuthenticatedApiCaching);

app.use(protectAuthenticatedApiWritesByOrigin);

app.use(publicFilesMiddleware);

if (DEBUG) {app.use("/api", developmentRoutes);}

app.use("/api", authEntryRoutes);

app.use("/api", passkeyRoutes);

app.use("/api", createRealtimeRoutes());

app.use(
  "/api",
  createMediaUploadRoutes()
);

app.use(
  "/api",
  createCustomerMediaRoutes()
);

app.use(
  "/api",
  createVideoProjectRoutes()
);

app.use(
  "/api",
  createVideoOriginalUploadRoutes()
);

app.use(
  "/api",
  createVideoProcessingRoutes()
);

const {
  aiChatLimiter,
  aiTranscriptionLimiter,
  aiTranscriptionBurstLimiter,
  aiBudgetEstimateLimiter,
  aiPackageBuilderLimiter,
  aiPackageAvailabilityLimiter,
  aiPackageModificationLimiter,
  aiPackageConfigurationLimiter,
  aiBusinessInsightsLimiter,
  aiBookingConflictLimiter,
  routingAnalysisLimiter,
  aiWorkspaceLimiter,
  aiMediaCaptionLimiter
} = createAiRateLimiters();

const customerAvailabilityLimiter =
  createCustomerAvailabilityLimiter();

function trimAiText(value, maxLength, fallback = "") {
  return String(value ?? fallback).trim().slice(0, maxLength);
}

function cleanAiPromptCollection(value, fallback = []) {
  const source = value === undefined || value === null ? fallback : value;
  const isArray = Array.isArray(source);
  const isObject = !isArray
    && source
    && typeof source === "object"
    && Object.getPrototypeOf(source) === Object.prototype;
  const entries = isArray
    ? source
    : isObject
      ? Object.entries(source)
      : [];

  if (entries.length > 50) {
    return { valid: false, value: isArray ? [] : {} };
  }

  const cleanValue = (entry, depth = 0) => {
    if (typeof entry === "string") return trimAiText(entry, 200);
    if (
      entry === null
      || typeof entry === "boolean"
      || (typeof entry === "number" && Number.isFinite(entry))
    ) {
      return entry;
    }
    if (depth >= 3) return "";
    if (Array.isArray(entry)) {
      return entry.slice(0, 50).map(item => cleanValue(item, depth + 1));
    }
    if (entry && typeof entry === "object") {
      return Object.fromEntries(
        Object.entries(entry)
          .slice(0, 50)
          .map(([key, item]) => [
            trimAiText(key, 200),
            cleanValue(item, depth + 1)
          ])
      );
    }
    return "";
  };

  return {
    valid: true,
    value: isArray
      ? entries.map(entry => cleanValue(entry))
      : Object.fromEntries(entries.map(([key, entry]) => [
          trimAiText(key, 200),
          cleanValue(entry)
        ]))
  };
}

app.use("/api", passwordResetRoutes);

app.use("/api", authPasswordRoutes);

app.use("/api", profileRoutes);

app.use("/api", shopSettingsRoutes);

app.use("/api", createPsgcRoutes());

app.use("/api", adminDashboardRoutes);

const bookingRoutes = createBookingRoutes();

app.use("/api", bookingRoutes);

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
    await logInventoryMovement({ inventory_id: movement.inventory_id, movement_type: "stock_out", quantity: movement.quantity, stock_before: movement.before, stock_after: movement.after, reference_type: "booking", reference_id: bookingId, notes: `Included product consumed by booking ${bookingCode || bookingId}` });
  }
}

const {
  createStructuredServiceBookingRequests
} = createBookingServiceRequestWriter({
  hostRequestColumnsReady,
  normalizeServiceCategory
});

const {
  readCheckoutAttemptForUpdate,
  claimCheckoutAttempt,
  updateCheckoutAttempt,
  markCheckoutAttemptFailed
} = createCheckoutAttemptService({
  checkoutAttemptStorageReady,

  getCheckoutAttemptStorageError:
    () =>
      checkoutAttemptStorageError
});

const resolveTrustedBookingGuestCount =
  createTrustedBookingGuestCountResolver({
    isCateringCategory
  });

const {
  validateStructuredServiceSelections
} = createStructuredServiceSelectionValidator({
  dbQuery,
  loadTrustedPackageComponents,
  resolveTrustedBookingGuestCount,
  normalizeDatabaseFlag,
  normalizeServiceCategory,
  isHostService,
  isPhotographyService,
  isKidsEntertainmentService,
  isSoundOperatorService,
  isLightOperatorService,
  normalizeCheckoutEventTypeKey
});

const validateTrustedServiceAddons =
  createTrustedServiceAddonValidator({
    validateStructuredServiceSelections,
    normalizeServiceCategory
  });

const resolveTrustedBookingManifest =
  createTrustedBookingManifestResolver({
    query: dbQuery,
    packageLoader: loadTrustedPackageComponents,
    inventoryResolver: buildTrustedBookingInventoryItems,
    validateStructuredServiceSelections,
    validateTrustedServiceAddons
  });

const routingProviderName = String(
  process.env.ROUTING_PROVIDER || ""
).trim().toLowerCase();

const geocodingProviderName = String(
  process.env.GEOCODING_PROVIDER || ""
).trim().toLowerCase();

const venueRoutingProvider =
  routingProviderName === "openrouteservice"
    ? createOpenRouteServiceProvider({
        apiKey: process.env.ORS_API_KEY
      })
    : null;

/*
 * Geocoding and road routing are separate advisory dependencies. ORS can
 * remain enabled for directions while venue geocoding safely stays
 * unavailable unless a geocoder is explicitly configured.
 */
const venueGeocodingProvider =
  geocodingProviderName === "openrouteservice"
    ? createOpenRouteServiceProvider({
        apiKey: process.env.ORS_API_KEY
      })
    : null;

const venueGeocodingService =
  createVenueGeocodingService({
    provider: venueGeocodingProvider
  });

const roadRoutingService =
  createRoutingService({
    provider: venueRoutingProvider,
    shopLatitude: process.env.SHOP_LATITUDE,
    shopLongitude: process.env.SHOP_LONGITUDE
  });

const serviceTeamReservations =
  createServiceTeamReservationService();

const previewCustomerFlexibleAvailability =
  createCustomerFlexibleAvailabilityService({
    resolveTrustedBookingManifest,
    serviceTeamReservations
  });

const customerAvailabilityRoutes =
  createCustomerAvailabilityRoutes({
    requireCustomer,
    availabilityLimiter: customerAvailabilityLimiter,
    validateSubmittedBookingSelectionIdentity,
    previewCustomerFlexibleAvailability,
    isAiCheckoutDraftRequest,
    deriveTrustedAiCheckoutPayload,
    logServerError
  });

app.use("/api", customerAvailabilityRoutes);

const revalidatePreparedBookingCheckout =
  createPreparedBookingCheckoutRevalidator({
    parseBookingJsonValue,
    serviceTeamReservations
  });

const bookingCreateRoutes =
  createBookingCreateRoutes({
    bookingSelectionSetup: {
      ready:
        bookingSelectionColumnsReady,

      get error() {
        return bookingSelectionColumnsError;
      }
    },

    cateringSetup: {
      ready:
        cateringEnhancementsReady,

      get error() {
        return cateringEnhancementsError;
      }
    },

    parseBookingJsonValue,
    isAiCheckoutDraftRequest,
    deriveTrustedAiCheckoutPayload,
    normalizeCheckoutAttemptKey,
    buildCheckoutRequestHash,
    claimCheckoutAttempt,
    checkoutAttemptResponse,
    updateCheckoutAttempt,
    checkoutAttemptHttpError,
    markCheckoutAttemptFailed,
    resolveTrustedBookingGuestCount,
    normalizeBookingPaymentPlan,
    validateSubmittedBookingSelectionIdentity,
    loadTrustedPackageComponents,
    buildTrustedBookingInventoryItems,
    validateStructuredServiceSelections,
    validateTrustedServiceAddons,
    resolveTrustedBookingManifest,
    calculateTrustedNonHostBookingAmount,
    computeRequiredPayment,
    normalizeServiceCategory,
    validateBookingCateringSelections,
    readCheckoutAttemptForUpdate,
    createBookingQrToken,
    saveBookingServiceSelections,
    serviceTeamReservations,
    createStructuredServiceBookingRequests,
    logInventoryMovement
  });

app.use("/api", bookingCreateRoutes);
 
const bookingCancellationRoutes =
  createBookingCancellationRoutes({
    createNotification,
    restoreBookingSaleProducts,
    releaseServiceTeamReservationsInTransaction
  });

app.use("/api", bookingCancellationRoutes);

app.use("/api", bookingDetailRoutes);

app.use("/api", bookingReceiptRoutes);

app.use("/api", bookingDateRoutes);

app.use("/api", bookingVerificationRoutes);

const bookingFulfillmentRoutes =
  createBookingFulfillmentRoutes({
    logAdminActivity,
    notificationWriter: createNotification
  });

app.use("/api", bookingFulfillmentRoutes);

const bookingDeliveryRoutes =
  createBookingDeliveryRoutes({
    createQrActionError,
    logInventoryMovement,
    logAdminActivity,
    notificationWriter: createNotification
  });

app.use("/api", bookingDeliveryRoutes);

const bookingManualPaymentRoutes =
  createBookingManualPaymentRoutes({
    createQrActionError,
    logAdminActivity
  });

app.use("/api",bookingManualPaymentRoutes);

const bookingReturnRoutes =
  createBookingReturnRoutes({
    createQrActionError,
    logInventoryMovement,
    logAdminActivity,
    notificationWriter: createNotification
  });

app.use("/api", bookingReturnRoutes);

app.use("/api", notificationReadRoutes);

app.use("/api", bookingPaymentRoutes);

app.use( "/api", bookingStatusRoutes);

app.use("/api", customItemRequestCreateRoutes);

app.use("/api", customItemRequestAdminListRoutes);

app.use("/api", customItemRequestReplyRoutes);

app.use( "/api", customItemRequestMessageRoutes);

const createBookingInTransaction =
  createBookingInTransactionFactory({
    normalizeServiceCategory,
    createBookingQrToken,
    saveBookingServiceSelections,
    serviceTeamReservations
  });

const finalizeCombinedCheckoutPayment =
  createCombinedCheckoutPaymentFinalizer({
    checkoutGroupStorageReady,

    getCheckoutGroupStorageError:
      () => checkoutGroupStorageError
  });

configurePaidCheckoutReconciliation({
  finalizeBookingPayment,
  finalizeCombinedCheckoutPayment
});
require('./src/services/inventory/product-hold-reconciliation').configureProductHoldReconciliation({
  finalizeBookingPayment, finalizeCombinedCheckoutPayment, finalizeSalesOrderPayment
});

const combinedCheckoutPrepareRoutes =
  createCombinedCheckoutPrepareRoutes({
    requireCustomer,
    handleBookingUpload,
    bookingRequestUploadPaths,
    safeDeleteUploadFile,

    checkoutGroupStorageReady,
    bookingSelectionColumnsReady,
    checkoutAttemptStorageReady,

    getCheckoutGroupStorageError:
      () => checkoutGroupStorageError,

    getBookingSelectionColumnsError:
      () => bookingSelectionColumnsError,

    parseBookingJsonValue,
    isAiCheckoutDraftRequest,
    deriveTrustedAiCheckoutPayload,

    normalizeCheckoutAttemptKey,
    buildCheckoutRequestHash,
    claimCheckoutAttempt,
    checkoutAttemptResponse,

    validateSubmittedBookingSelectionIdentity,

    normalizeDateOnly,
    normalizeTimeOnly,
    validateEventStartDateTime,

    resolveTrustedBookingGuestCount,
    buildTrustedBookingInventoryItems,
    validateStructuredServiceSelections,
    validateTrustedServiceAddons,
    resolveTrustedBookingManifest,
    calculateTrustedNonHostBookingAmount,

    validateTrustedSalesItems,

    normalizeBookingPaymentPlan,
    calculateTrustedCheckoutPayment,

    dbQuery,
    transactionQuery,
    withDbTransaction,

    readCheckoutAttemptForUpdate,
    revalidatePreparedBookingCheckout,

    checkoutReviewRequired,
    checkoutTotalChanged,

    validateBookingAvailabilityInTransaction,

    createCheckoutCode,
    createBookingInTransaction,
    createSalesOrderInTransaction,

    updateCheckoutAttempt,
    markCheckoutAttemptFailed,

    createPayMongoCheckoutSession,

    checkoutAttemptHttpError,
    logServerError
  });

app.use(combinedCheckoutPrepareRoutes);

app.use(createCombinedCheckoutStatusRoutes({
    checkoutGroupStorageReady,
    getCheckoutGroupStorageError:
      () => checkoutGroupStorageError
  })
);

app.use(createCheckoutAttemptResolutionRoutes({
    finalizeCombinedCheckoutPayment,
    finalizeSalesOrderPayment,
    finalizeBookingPayment
  })
);

const salesOrderCheckoutRoutes =
  createSalesOrderCheckoutRoutes({
    requireCustomer,

    checkoutGroupStorageReady,
    checkoutAttemptStorageReady,

    getCheckoutGroupStorageError:
      () =>
        checkoutGroupStorageError,

    isAiCheckoutDraftRequest,
    deriveTrustedAiCheckoutPayload,

    normalizeDateOnly,
    normalizeTimeOnly,

    normalizeCheckoutAttemptKey,
    buildCheckoutRequestHash,
    claimCheckoutAttempt,
    checkoutAttemptResponse,

    updateCheckoutAttempt,
    markCheckoutAttemptFailed,
    readCheckoutAttemptForUpdate,

    withDbTransaction,
    transactionQuery,
    dbQuery,

    validateTrustedSalesItems,
    createSalesOrderInTransaction,

    createPayMongoCheckoutSession,
    parseCheckoutAttemptJson,

    checkoutAttemptHttpError,
    logServerError
  });

app.use("/api", salesOrderCheckoutRoutes);

app.use("/api", checkoutAvailabilityRoutes);

const bookingPayMongoCheckoutRoutes =
  createBookingPayMongoCheckoutRoutes({
    readCheckoutAttemptForUpdate,
    updateCheckoutAttempt,
    markCheckoutAttemptFailed,
    revalidatePreparedBookingCheckout
  });

app.use("/api", bookingPayMongoCheckoutRoutes);

const payMongoWebhookRoutes =
  createPayMongoWebhookRoutes({
    paymongoWebhookStorageReady,

    getPaymongoWebhookStorageError:
      () =>
        paymongoWebhookStorageError,

    finalizeCombinedCheckoutPayment,
    finalizeSalesOrderPayment,
    finalizeBookingPayment
  });

app.use("/api", payMongoWebhookRoutes);

app.use("/api", inventoryCatalogRoutes);

app.use("/api", inventoryItemWriteRoutes);

app.use("/api", inventoryVariantRoutes);

app.use("/api", inventoryDeleteRoutes);

const serviceCatalogRoutes =
  createServiceCatalogRoutes({
    servicesSetup: {
      ready: servicesTableReady,

      get error() {
        return servicesTableError;
      }
    },

    cateringSetup: {
      ready: cateringEnhancementsReady,

      get error() {
        return cateringEnhancementsError;
      }
    },

    schedulingSetup: {
      ready: schedulingMetadataReady,

      get error() {
        return schedulingMetadataError;
      }
    }
  });

app.use("/api", serviceCatalogRoutes);

app.use("/api", notificationDeleteRoutes);

app.use("/api", customItemRequestAdminManagementRoutes);

const serviceWriteRoutes =
  createServiceWriteRoutes({
    servicesSetup: {
      ready: servicesTableReady,

      get error() {
        return servicesTableError;
      }
    },

    cateringSetup: {
      ready: cateringEnhancementsReady,

      get error() {
        return cateringEnhancementsError;
      }
    },

    schedulingSetup: {
      ready: schedulingMetadataReady,

      get error() {
        return schedulingMetadataError;
      }
    }
  });

app.use("/api", serviceWriteRoutes);

app.use(
  "/api",
  createServiceTeamRoutes({
    schedulingSetup: {
      ready: schedulingMetadataReady,

      get error() {
        return schedulingMetadataError;
      }
    }
  })
);

const serviceDeleteRoutes =
  createServiceDeleteRoutes({
    servicesSetup: {
      ready: servicesTableReady,

      get error() {
        return servicesTableError;
      }
    },

    cateringSetup: {
      ready: cateringEnhancementsReady,

      get error() {
        return cateringEnhancementsError;
      }
    }
  });

app.use( "/api", serviceDeleteRoutes);

app.use("/api", customerManagementRoutes);

app.use("/api", accountManagementRoutes);

const packageCatalogRoutes =
  createPackageCatalogRoutes({
    packageSetup: {
      ready: packageEnhancementsReady,

      get error() {
        return packageEnhancementsError;
      }
    },

    servicesSetup: {
      ready: servicesTableReady,

      get error() {
        return servicesTableError;
      }
    },

    cateringSetup: {
      ready: cateringEnhancementsReady,

      get error() {
        return cateringEnhancementsError;
      }
    }
  });

app.use("/api", packageCatalogRoutes);


const packageWriteRoutes =
  createPackageWriteRoutes({
    packageSetup: {
      ready: packageEnhancementsReady,

      get error() {
        return packageEnhancementsError;
      }
    },

    servicesSetup: {
      ready: servicesTableReady,

      get error() {
        return servicesTableError;
      }
    },

    cateringSetup: {
      ready: cateringEnhancementsReady,

      get error() {
        return cateringEnhancementsError;
      }
    },

    packageDiagnostics:
      PACKAGE_DIAGNOSTICS
  });

app.use("/api", packageWriteRoutes);

const packageDetailRoutes =
  createPackageDetailRoutes({
    packageSetup: {
      ready: packageEnhancementsReady,

      get error() {
        return packageEnhancementsError;
      }
    },

    cateringSetup: {
      ready: cateringEnhancementsReady,

      get error() {
        return cateringEnhancementsError;
      }
    }
  });

app.use("/api", packageDetailRoutes);

const packageDeleteRoutes =
  createPackageDeleteRoutes({
    packageSetup: {
      ready: packageEnhancementsReady,

      get error() {
        return packageEnhancementsError;
      }
    },

    cateringSetup: {
      ready: cateringEnhancementsReady,

      get error() {
        return cateringEnhancementsError;
      }
    }
  });

app.use("/api", packageDeleteRoutes);

app.use("/api", adminSalesOrderRoutes);

app.use("/api", customerSalesOrderRoutes);

app.use("/api", adminSalesRoutes);

app.use("/api", adminTransactionCollectionRoutes);
app.use('/api', require('./src/routes/checkout/refund-routes').refundRoutes);
app.use('/api', require('./src/routes/checkout/refund-conversation-routes').refundConversationRoutes);

app.use("/api", salesOrderReceiptRoutes);

app.use("/api", salesOrderCompletionRoutes);

app.use("/api", adminActivityRoutes);

const {
  callOpenAI,
  transcribeAudio,
  createAiCacheKey,
  readAiResponseCache,
  writeAiResponseCache,
  runAiSingleFlight,
  extractJsonObjectFromText
} = createOpenAiRuntime({
  aiEnabled: AI_ENABLED,
  defaultModel: OPENAI_MODEL,
  inputCostPer1M:
    OPENAI_INPUT_COST_PER_1M,
  cachedInputCostPer1M:
    OPENAI_CACHED_INPUT_COST_PER_1M,
  outputCostPer1M:
    OPENAI_OUTPUT_COST_PER_1M
});



const {
  estimateServices: estimateBookingServiceTiming
} = createBookingServiceTimingEstimator({
  aiEnabled: AI_ENABLED,
  model: OPENAI_MODEL,
  callOpenAI,
  extractJsonObjectFromText,
  runAiSingleFlight
});

const {
  analyzeBooking: analyzeBookingServiceTiming
} = createBookingServiceTimingAnalysis({
  estimateServices: estimateBookingServiceTiming
});

app.use(
  "/api",
  createBookingServiceTimingRoutes({
    analyzeBooking: analyzeBookingServiceTiming,
    aiRateLimiter: aiBookingConflictLimiter
  })
);

const {
  analyzeBookingVenue,
  analyzeBookingVenueAdvisory
} = createBookingVenueRoutingAnalysis({
  geocodingService: venueGeocodingService,
  routingService: roadRoutingService
});

app.use(
  "/api",
  createBookingVenueRoutingRoutes({
    analyzeBookingVenue,
    rateLimiter: routingAnalysisLimiter
  })
);

/*
 * FINAL BOOKING CONFLICT RUNTIME
 *
 * Conflict dependencies are initialized only
 * after Booking Service timing and routing are
 * available.
 */

const loadBookingConflictEvidence =
  createBookingConflictEvidenceService({
    routingService:
      roadRoutingService
  });

const loadAuthoritativeServiceTeamSchedulingEvidence =
  createServiceTeamSchedulingEvidenceService();

const loadServiceTeamSchedulingEvidence =
  createBookingOperationalReviewEvidenceService({
    loadSchedule:
      loadAuthoritativeServiceTeamSchedulingEvidence,

    routingService:
      roadRoutingService
  });

const {
  refreshBookingConflictEvidence
} = createBookingConflictAnalysis({
  loadEvidence:
    loadBookingConflictEvidence,

  analyzeBookingTiming:
    analyzeBookingServiceTiming,

  analyzeBookingVenue:
    analyzeBookingVenue,

  loadServiceTeamSchedulingEvidence:
    loadServiceTeamSchedulingEvidence
});

const {
  analyzeConflictEvidenceResponse
} = createBookingConflictAi({
  aiEnabled:
    AI_ENABLED,

  bookingConflictModel:
    OPENAI_MODEL,

  callOpenAI,

  extractJsonObjectFromText,

  runAiSingleFlight
});

const bookingConflictRoutes =
  createBookingConflictRoutes({
    loadEvidence:
      loadBookingConflictEvidence,

    loadServiceTeamSchedulingEvidence,

    refreshEvidence:
      refreshBookingConflictEvidence,

    analyzeEvidence:
      analyzeConflictEvidenceResponse,

    aiRateLimiter:
      aiBookingConflictLimiter
  });

app.use(
  "/api",
  bookingConflictRoutes
);

const {
  sanitizeBusinessInsightRisksForAi,
  buildTrustedBusinessDataset,
  generateAiBusinessInsights
} = createBusinessInsightAi({
  aiEnabled: AI_ENABLED,
  businessInsightsModel:
    OPENAI_BUSINESS_INSIGHTS_MODEL,
  defaultSettings:
    DEFAULT_BUSINESS_INSIGHT_SETTINGS,
  normalizeInsightInteger,
  callOpenAI,
  extractJsonObjectFromText,
  debug: DEBUG
});


const {
  saveBusinessInsightSnapshot,
  formatBusinessSnapshotDateOnly,
  parseBusinessSnapshotJson
} = createBusinessInsightSnapshots({
  sanitizeBusinessInsightRisksForAi,
  buildTrustedBusinessDataset,
  businessInsightsModel:
    OPENAI_BUSINESS_INSIGHTS_MODEL
});

const adminBusinessInsightMainRoutes =
  createAdminBusinessInsightMainRoutes({
    aiEnabled: AI_ENABLED,
    businessInsightsModel:
      OPENAI_BUSINESS_INSIGHTS_MODEL,
    aiBusinessInsightsLimiter,
    createAiCacheKey,
    readAiResponseCache,
    writeAiResponseCache,
    runAiSingleFlight,
    generateAiBusinessInsights,
    sanitizeBusinessInsightRisksForAi,
    saveBusinessInsightSnapshot
  });

const adminBusinessInsightUsageRoutes =
  createAdminBusinessInsightUsageRoutes({
    formatBusinessSnapshotDateOnly
  });

const adminBusinessInsightSnapshotRoutes =
  createAdminBusinessInsightSnapshotRoutes({
    formatBusinessSnapshotDateOnly,
    parseBusinessSnapshotJson
  });

const {
  answerWorkspaceQuestion
} = createWorkspaceService({
  callOpenAI,
  extractJsonObjectFromText,
  workspaceModel: OPENAI_WORKSPACE_MODEL
});

const aiWorkspaceRoutes =
  createAiWorkspaceRoutes({
    aiEnabled: AI_ENABLED,
    aiWorkspaceLimiter,
    aiTranscriptionLimiter,
    aiTranscriptionBurstLimiter,
    answerWorkspaceQuestion,
    transcribeAudio,
    transcriptionModel:
      OPENAI_TRANSCRIBE_MODEL
  });

const mediaCaptionGenerator =
  createMediaCaptionGenerator({
    aiEnabled: AI_ENABLED,
    callOpenAI,
    imageModel: OPENAI_MODEL
  });

const adminMediaCaptionRoutes =
  createAdminMediaCaptionRoutes({
    limiter: aiMediaCaptionLimiter,
    generator: mediaCaptionGenerator
  });

const {
  scheduleAiRetentionCleanup
} = createAiRetentionCleanup({
  debug: DEBUG
});

const customerChatbotRoutes =
  createCustomerChatbotRoutes({
    aiEnabled: AI_ENABLED,
    aiChatLimiter,
    callOpenAI,
    extractJsonObjectFromText
  });

app.use("/api", customerChatbotRoutes);

const customerChatbotTranscriptionRoutes =
  createCustomerChatbotTranscriptionRoutes({
    aiEnabled: AI_ENABLED,
    aiTranscriptionLimiter,
    aiTranscriptionBurstLimiter,
    transcribeAudio,
    transcriptionModel:
      OPENAI_TRANSCRIBE_MODEL
  });

app.use(
  "/api",
  customerChatbotTranscriptionRoutes
);

const {
  AI_BUILDER_PLAN_TTL_MS,
  isPlainObject,
  cleanAiBuilderText,
  hasMeaningfulAiBuilderText,
  validateAiBuilderEventDate,
  normalizeAiBuilderRequest,
  aiBuilderTextMatches,
  loadAiBuilderCandidates,
  safeParseAiJson,
  aiBuilderCandidatePayload,
  validateAiBuilderPlanSelection,
  compactAiBuilderSelection,
  interpretAiBuilderModification,
  generateAiBuilderStage,
  buildTrustedAiBuilderPlan,
  calculateAiBuilderAdjustments,
  purgeAiBuilderSessionPlans,
  storeAiBuilderSessionPlan,
  buildAiBuilderResponseData,
  buildAiBuilderRecommendedResponseData,
  safeAiConfigurationError,
  normalizeAiBuilderAvailabilityRequest,
  buildAiBuilderRequirementCompatibility,
  buildAiBuilderRequirementAvailability,
  buildTrustedRequestedFallbackSelection,
  getTrustedAiBuilderComponentAlternatives,
  resolveTrustedAiBuilderCandidateChanges
} = createAiPackageBuilderCore({
  aiEnabled: AI_ENABLED,
  callOpenAI,
  extractJsonObjectFromText,
  normalizeCheckoutEventTypeKey,
  saveCurrentSession
});

const customerBudgetEstimatorRoutes =
  createCustomerBudgetEstimatorRoutes({
    aiEnabled: AI_ENABLED,
    debug: DEBUG,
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
  });

app.use("/api", customerBudgetEstimatorRoutes);


app.use("/api", adminBusinessInsightMainRoutes);

app.use("/api", adminBusinessInsightUsageRoutes);

app.use("/api", adminBusinessInsightSnapshotRoutes);

app.use("/api", aiWorkspaceRoutes);

app.use("/api", adminMediaCaptionRoutes);

const {
  loadAiBuilderConfigurationManifest,
  getAiBuilderSessionConfiguration,
  getTrustedAiCheckoutDraft,
  validateTrustedAiConfiguration
} = createAiPackageBuilderConfiguration({
  loadAiBuilderCandidates,
  validateAiBuilderPlanSelection,
  buildTrustedAiBuilderPlan,
  isPlainObject,
  purgeAiBuilderSessionPlans,
  saveCurrentSession
});

const aiPackageBuilderPlanRoutes =
  createAiPackageBuilderPlanRoutes({
    aiPackageBuilderLimiter,
    aiPackageAvailabilityLimiter,
    aiPackageModificationLimiter,
    AI_BUILDER_PLAN_TTL_MS,
    isPlainObject,
    cleanAiBuilderText,
    hasMeaningfulAiBuilderText,
    normalizeAiBuilderRequest,
    normalizeAiBuilderAvailabilityRequest,
    loadAiBuilderCandidates,
    buildAiBuilderRequirementCompatibility,
    buildAiBuilderRequirementAvailability,
    serviceTeamReservations,
    previewCustomerFlexibleAvailability,
    buildTrustedRequestedFallbackSelection,
    resolveTrustedAiBuilderCandidateChanges,
    generateAiBuilderStage,
    validateAiBuilderPlanSelection,
    buildTrustedAiBuilderPlan,
    compactAiBuilderSelection,
    calculateAiBuilderAdjustments,
    purgeAiBuilderSessionPlans,
    storeAiBuilderSessionPlan,
    buildAiBuilderRecommendedResponseData,
    interpretAiBuilderModification
  });

const aiPackageBuilderConfigureRoutes =
  createAiPackageBuilderConfigureRoutes({
    aiPackageConfigurationLimiter,
    AI_BUILDER_PLAN_TTL_MS,
    isPlainObject,
    purgeAiBuilderSessionPlans,
    loadAiBuilderConfigurationManifest,
    safeAiConfigurationError
  });

const aiPackageBuilderConfigurationCompositionRoutes =
  createAiPackageBuilderConfigurationCompositionRoutes({
    aiPackageConfigurationLimiter,
    AI_BUILDER_PLAN_TTL_MS,
    isPlainObject,
    purgeAiBuilderSessionPlans,
    getAiBuilderSessionConfiguration,
    loadAiBuilderCandidates,
    getTrustedAiBuilderComponentAlternatives,
    buildTrustedRequestedFallbackSelection,
    validateAiBuilderPlanSelection,
    buildTrustedAiBuilderPlan,
    compactAiBuilderSelection,
    loadAiBuilderConfigurationManifest,
    validateTrustedAiConfiguration,
    safeAiConfigurationError
  });

  const aiPackageBuilderConfigurationSaveRoutes =
  createAiPackageBuilderConfigurationSaveRoutes({
    aiPackageConfigurationLimiter,
    AI_BUILDER_PLAN_TTL_MS,
    isPlainObject,
    cleanAiBuilderText,
    purgeAiBuilderSessionPlans,
    getAiBuilderSessionConfiguration,
    loadAiBuilderConfigurationManifest,
    validateTrustedAiConfiguration,
    safeAiConfigurationError
  });

  const aiPackageBuilderCheckoutRoutes =
  createAiPackageBuilderCheckoutRoutes({
    aiPackageConfigurationLimiter,
    AI_BUILDER_PLAN_TTL_MS,
    isPlainObject,
    purgeAiBuilderSessionPlans,
    getAiBuilderSessionConfiguration,
    loadAiBuilderConfigurationManifest,
    validateTrustedAiConfiguration,
    deriveTrustedAiCheckoutPayload,
    previewCustomerFlexibleAvailability,
    safeAiConfigurationError
  });

app.use("/api", aiPackageBuilderPlanRoutes);

app.use("/api", aiPackageBuilderConfigureRoutes);

app.use("/api", aiPackageBuilderConfigurationCompositionRoutes);

app.use("/api", aiPackageBuilderConfigurationSaveRoutes);

app.use("/api", aiPackageBuilderCheckoutRoutes);

function isAiCheckoutDraftRequest(body) {
  return String(body?.checkout_source || "").trim().toLowerCase() === "ai_checkout_draft";
}

async function deriveTrustedAiCheckoutPayload(req, body) {
  const trusted = await getTrustedAiCheckoutDraft(req, { draftId: body?.ai_checkout_draft_id, draftVersion: body?.ai_checkout_draft_version, requireCustomerId: req.authUser.id });
  const refreshed = await loadAiBuilderConfigurationManifest(trusted.plan, trusted.configuration.planType);
  const freshValidation = validateTrustedAiConfiguration({ manifest: refreshed, storedComponents: trusted.configuration.components, mode: "checkout" });
  if (!freshValidation.completionStatus.is_complete) throw Object.assign(new Error("The saved configuration changed. Review the affected components again."), { statusCode: 409 });
  const manifestMap = new Map(refreshed.components.map(component => [component.key, component]));
  const savedKeys = Object.keys(trusted.configuration.components || {});
  if (savedKeys.some(key => !manifestMap.has(key))) throw Object.assign(new Error("A configured component changed. Review the AI configuration again."), { statusCode: 409 });
  let configuredTotal = 0;
  const bookingItems = [];
  const salesItems = [];
  const structuredServices = [];
  const customizationRequests = [];
  const bookingSummaryNames = [];
  let packageId = null;
  for (const component of refreshed.components) {
    const saved = freshValidation.components?.[component.key] || {};
    if (component.optional && saved.selected !== true) continue;
    const quantity = Number(saved.quantity ?? component.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000 || component.included && quantity !== Number(component.quantity || 1) || component.kind === "shop_item" && /decorations/i.test(component.name) && quantity !== 1) throw Object.assign(new Error(`${component.name} needs configuration review.`), { statusCode: 409 });
    if (component.kind === "package") { packageId = Number(component.id); configuredTotal += Number(component.unit_price || 0); continue; }
    const config = component.configuration || {};
    const variantId = Number(saved.variantId || 0) || null;
    const variant = variantId ? (config.variants || []).find(row => Number(row.id) === variantId) : null;
    if (variantId && (!variant || Number(variant.quantity || 0) < quantity)) throw Object.assign(new Error(`${component.name} variant changed. Review the configuration again.`), { statusCode: 409 });
    if (config.requires_variant_selection && !variant) throw Object.assign(new Error(`${component.name} needs a variant selection.`), { statusCode: 409 });
    if (!component.included && Number.isFinite(Number(config.available_quantity)) && quantity > Number(config.available_quantity)) throw Object.assign(new Error(`${component.name} no longer has enough availability.`), { statusCode: 409 });
    if (config.requires_reference_image && !String(saved.referencePath || "").startsWith("/uploads/")) throw Object.assign(new Error(`${component.name} needs a trusted reference image.`), { statusCode: 409 });
    if (!component.included) configuredTotal += Number(component.unit_price || 0) * quantity;
    configuredTotal += Number(variant?.price_adjustment || 0) * quantity;
    if (["rental", "shop_item", "package_item_addon"].includes(component.kind)) {
      const itemType = component.kind === "rental" ? "for_rent" : component.kind === "shop_item" ? "for_sale" : String(config.item_type || "for_rent").toLowerCase();
      const line = {
        inventory_id: Number(component.id),
        package_id: component.kind === "package_item_addon"
          ? Number(component.package_id || packageId)
          : null,
        package_item_id: component.kind === "package_item_addon"
          ? Number(component.package_item_id || 0) || null
          : null,
        variant_id: variantId,
        qty: quantity,
        item_name: component.name,
        item_type: itemType,
        customization_message: saved.customizationMessage || "",
        requested_quantity: Number(config.requested_quantity || quantity),
        billing_quantity: Number(config.billing_quantity || quantity),
        coverage_quantity: Number(config.coverage_quantity || quantity),
        billing_unit_label: String(config.billing_unit_label || "items"),
        price_unit: String(config.price_unit || "per item"),
        pieces_per_pack: Number(config.pieces_per_pack || 0) || null,
        capacity_per_set: Number(config.capacity_per_set || 0) || null,
        source_component_kind: component.kind
      };
      if (itemType === "for_sale") salesItems.push(line); else { bookingItems.push(line); if (!packageId) bookingSummaryNames.push(component.name); }
      if (config.customization_available === true && String(saved.customizationMessage || "").trim()) {
        customizationRequests.push({
          inventory_id: Number(component.id),
          variant_id: variantId,
          message: String(saved.customizationMessage || "").trim(),
          _trusted_reference_image: String(saved.referencePath || "").startsWith("/uploads/") ? saved.referencePath : null,
          transaction_kind: itemType === "for_sale" ? "sale" : "booking"
        });
      }
      continue;
    }
    if (!["service", "package_service", "package_service_addon"].includes(component.kind)) continue;
    const styleId = Number(saved.servingStyleId || 0) || null;
    if (styleId && !(config.serving_styles || []).some(row => Number(row.id) === styleId)) throw Object.assign(new Error(`${component.name} serving style changed. Review the configuration again.`), { statusCode: 409 });
    const dishIds = Array.isArray(saved.dishIds) ? saved.dishIds.map(Number) : [];
    if (dishIds.some(id => !(config.dishes || []).some(row => Number(row.id) === id))) throw Object.assign(new Error(`${component.name} menu changed. Review the configuration again.`), { statusCode: 409 });
    const optionIds = Array.isArray(saved.optionIds) ? saved.optionIds.map(Number) : [];
    const optionGroups = config.option_groups || [];
    const allOptions = optionGroups.flatMap(group => group.options || []);
    if (optionIds.some(id => !allOptions.some(row => Number(row.id) === id))) throw Object.assign(new Error(`${component.name} options changed. Review the configuration again.`), { statusCode: 409 });
    const deliverableIds = Array.isArray(saved.deliverableIds) ? saved.deliverableIds.map(Number) : [];
    if (deliverableIds.some(id => !(config.deliverables || []).some(row => Number(row.id) === id))) throw Object.assign(new Error(`${component.name} deliverables changed. Review the configuration again.`), { statusCode: 409 });
    for (const optionId of optionIds) { const option = allOptions.find(row => Number(row.id) === optionId); if (normalizeDatabaseFlag(option?.is_optional_addon) && !normalizeDatabaseFlag(option?.is_included)) configuredTotal += Number(option.addon_price || 0); }
    for (const dishId of dishIds) { const dish = (config.dishes || []).find(row => Number(row.id) === dishId); configuredTotal += Number(dish?.addon_price || dish?.additional_price || 0); }
    for (const deliverableId of deliverableIds) { const deliverable = (config.deliverables || []).find(row => Number(row.id) === deliverableId); if (normalizeDatabaseFlag(deliverable?.is_optional_addon) && !normalizeDatabaseFlag(deliverable?.is_included)) configuredTotal += Number(deliverable.addon_price_override ?? deliverable.addon_price ?? 0); }
    structuredServices.push({ service_id: Number(component.id), _package_service: ["package_service", "package_service_addon"].includes(component.kind), serving_style_id: styleId, dish_groups: (config.dish_category_rules || []).map(rule => ({ category_name: rule.category_name, dishes: dishIds.filter(id => (config.dishes || []).some(dish => Number(dish.id) === id && String(dish.dish_category || "Other").toLowerCase() === String(rule.category_name || "Other").toLowerCase())).map(dish_id => ({ dish_id })) })), groups: optionGroups.map(group => ({ group_id: Number(group.id), selected_options: optionIds.filter(id => (group.options || []).some(option => Number(option.id) === id)).map(option_id => ({ option_id })) })), coverage_type_id: Number(saved.coverageTypeId || 0) || null, optional_deliverables: deliverableIds.map(deliverable_id => ({ deliverable_id })), duration_hours: saved.durationHours, customer_notes: saved.customizationMessage || "" });
    structuredServices[structuredServices.length - 1]._reference_path = saved.referencePath || "";
    if (config.customization_available === true && String(saved.customizationMessage || "").trim()) {
      customizationRequests.push({
        service_id: Number(component.id),
        message: String(saved.customizationMessage || "").trim(),
        _trusted_reference_image: String(saved.referencePath || "").startsWith("/uploads/") ? saved.referencePath : null,
        transaction_kind: "booking"
      });
    }
  }
  if (!packageId) {
    for (const component of refreshed.components) {
      const saved = freshValidation.components?.[component.key] || {};
      if (["service", "rental"].includes(component.kind) && (!component.optional || saved.selected === true)) bookingSummaryNames.push(component.name);
    }
  }
  const reviewedTotal = Number(trusted.configuration.completionStatus?.configured_total);
  if (Number.isFinite(reviewedTotal) && Math.abs(freshValidation.configuredTotal - reviewedTotal) > 0.001) throw Object.assign(new Error("The configuration price changed. Review the updated total before continuing."), { statusCode: 409 });
  configuredTotal = freshValidation.configuredTotal;
  const packageName = packageId ? refreshed.packageName : null;
  const bookingName = packageName || [...new Set(bookingSummaryNames.filter(Boolean))].join(", ").slice(0, 255) || "Event Booking";
  return { ...trusted, packageId, packageName, bookingName, bookingItems, salesItems, structuredServices, customizationRequests, configuredTotal, eventType: trusted.plan.request.eventType, eventDate: trusted.plan.request.eventDate, eventEndDate: trusted.plan.request.eventEndDate, eventStartTime: trusted.plan.request.eventStartTime, eventEndTime: trusted.plan.request.eventEndTime, guestCount: trusted.plan.request.guestCount, cateringPax: trusted.plan.request.cateringPax };
}

app.use(pageRoutes); 

app.use("/api",apiNotFoundHandler);
app.use(globalErrorHandler);

const PORT = process.env.PORT || 5000;

Promise.all([
  require("./db").ready,
  require("./src/config/session-store").sessionStoreReady
]).then(() => app.listen(PORT, () => {
  if (DEBUG) {
    console.log(
      `Server running on port ${PORT}`
    );
  }

  scheduleAiRetentionCleanup();
  const reconcileProducts = () => require('./src/services/inventory/product-hold-reconciliation')
    .reconcileProductHolds().catch(error => logServerError('reconcile product stock holds', error));
  reconcileProducts();
  setInterval(reconcileProducts, 60000).unref();
  expireStaleRentalCheckoutHolds().catch(error =>
    logServerError("reconcile stale checkout holds at startup", error)
  );
})).catch(error => {
  console.error("Server startup failed: database or session store is unavailable.", error?.code || "UNKNOWN_ERROR");
  process.exit(1);
});
