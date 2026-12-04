function createCatalogSchemaSetup({
  verifyRequiredSchemaStructures
}) {

    async function ensurePackageEnhancements() {
  await verifyRequiredSchemaStructures({
    packages: ["id", "name", "price", "status", "event_type", "min_pax", "max_pax", "is_customizable", "is_featured", "ai_builder_enabled"],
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
async function ensureServicesTable() {
  await verifyRequiredSchemaStructures({
    services: [
      "id", "service_name", "category", "price", "status", "min_pax",
      "max_pax", "dishes_included", "customer_options_schema", "ai_builder_enabled",
      "preparation_minutes", "setup_minutes"
    ]
  }, "Services");
}
async function verifySchedulingMetadataSchema() {
  await verifyRequiredSchemaStructures({
    service_teams: [
      "id", "team_code", "team_name", "available_team_count",
      "is_active", "created_at", "updated_at"
    ],
    service_team_assignments: [
      "id", "service_id", "service_team_id", "is_active",
      "created_at", "updated_at"
    ],
    booking_service_team_snapshots: [
      "id", "booking_id", "service_team_id",
      "team_code_snapshot", "team_name_snapshot", "captured_at"
    ],
    service_team_reservations: [
      "id", "booking_id", "service_team_id", "checkout_attempt_id",
      "checkout_group_id", "reservation_status", "hold_expires_at",
      "created_at", "updated_at"
    ],
    shop_settings: ["id", "minimum_turnaround_minutes"]
  }, "Scheduling metadata");
}
async function verifyCateringEnhancementSchema() {
  await verifyRequiredSchemaStructures({
    service_serving_styles: [
      "id",
      "service_id",
      "style_name",
      "status"
    ],
    service_dishes: [
      "id",
      "service_id",
      "dish_name",
      "dish_category",
      "status"
    ],
    service_dish_category_rules: [
      "id",
      "service_id",
      "category_name",
      "min_choices",
      "max_choices",
      "is_required",
      "status",
      "sort_order"
    ],
    package_service_dish_category_rules: [
      "id",
      "package_service_id",
      "category_name",
      "min_choices",
      "max_choices",
      "is_required",
      "status",
      "sort_order"
    ],
    package_service_serving_styles: [
      "package_id",
      "service_id",
      "serving_style_id"
    ]
  }, "Catering");
}

  return {
    ensurePackageEnhancements,
    ensureServicesTable,
    verifySchedulingMetadataSchema,
    verifyCateringEnhancementSchema
  };
}

module.exports = {
  createCatalogSchemaSetup
};
