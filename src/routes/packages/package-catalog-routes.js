const express = require("express");

const db = require("../../../db");

const {
  loadOptionalSessionUser
} = require("../../middleware/auth");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  normalizeStrictDatabaseFlag
} = require("../../utils/shared/database-flags");

const {
  isHostService
} = require("../../utils/shared/service-category");

const {
  enrichPackageServiceRows
} = require("../../services/services/service-catalog-enrichment");

const {
  resolveTrustedPackageAvailability
} = require("../../services/packages/package-availability");

const {
  packageEventTypesFromRow
} = require("../../services/packages/package-event-compatibility");

function createPackageCatalogRoutes({
  packageSetup,
  servicesSetup,
  cateringSetup
}) {
  const router = express.Router();

router.get("/packages", loadOptionalSessionUser, async (req, res) => {
  const hasBackOfficeAccess = BACKOFFICE_ROLES.has(req.authUser?.role);
  try {
    await packageSetup.ready;
    await servicesSetup.ready;
    await cateringSetup.ready;

    if (packageSetup.error) {
    throw packageSetup.error;
    }

    if (servicesSetup.error) {
    throw servicesSetup.error;
    }

    if (cateringSetup.error) {
    throw cateringSetup.error;
    }
    } catch (setupErr) {
    return res.status(503).json({ message: "Packages are temporarily unavailable." });
  }

  db.query(
    `SELECT
      p.*,
      demand.booking_count,
      suitable_events.event_types_text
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
     LEFT JOIN (
       SELECT package_id, GROUP_CONCAT(event_type ORDER BY event_type SEPARATOR '|||') AS event_types_text
       FROM package_event_types
       GROUP BY package_id
     ) suitable_events ON suitable_events.package_id = p.id
     WHERE (? = 1 OR p.status = 'active')
     ORDER BY p.id DESC`,
    [hasBackOfficeAccess ? 1 : 0],
    (err, packages) => {
      if (err) {
        return res.status(500).json({
          message: "Unable to load packages right now."
        });
      }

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
          if (itemErr) {
            return res.status(500).json({
              message: "Unable to load package items right now."
            });
          }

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
              if (serviceErr) {
                return res.status(500).json({
                  message: "Unable to load package services right now."
                });
              }

              try {
                services = await enrichPackageServiceRows(services || [], hasBackOfficeAccess);
              } catch (enrichErr) {
                return res.status(500).json({
                  message: "Unable to load package options right now."
                });
              }

              db.query(
                `SELECT package_id, COALESCE(NULLIF(image_path, ''), image_url) AS image_path, is_cover, sort_order
                 FROM package_images
                 WHERE package_id IN (?)
                 ORDER BY package_id ASC, is_cover DESC, sort_order ASC, id ASC`,
                [ids],
                (imageErr, images) => {
                  if (imageErr) {
                    return res.status(500).json({
                      message: "Unable to load package images right now."
                    });
                  }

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
                      applies_to_all_events: Boolean(normalizeStrictDatabaseFlag(pkg.applies_to_all_events)),
                      event_types: packageEventTypesFromRow(pkg),
                      price: Number(pkg.price || 0),
                      min_pax: pkg.min_pax || "",
                      max_pax: pkg.max_pax || "",
                      guest_range: pkg.min_pax && pkg.max_pax ? `${pkg.min_pax}-${pkg.max_pax} pax` : "",
                      status: pkg.status || "active",
                      is_customizable: Boolean(pkg.is_customizable),
                      ai_builder_enabled: normalizeStrictDatabaseFlag(pkg.ai_builder_enabled),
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

  return router;
}

module.exports = {
  createPackageCatalogRoutes
};
