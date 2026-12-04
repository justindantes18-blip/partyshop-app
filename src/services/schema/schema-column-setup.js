function createSchemaColumnSetup({
  runPackageSetupQuery
}) {
  async function requireColumn(
    table,
    column,
    {
      nullable = null
    } = {}
  ) {
    const rows =
      await runPackageSetupQuery(
        `SHOW COLUMNS
         FROM \`${table}\`
         LIKE ?`,
        [
          column
        ]
      );

    if (!rows.length) {
      throw Object.assign(
        new Error(
          `${table}.${column} is missing. Run the required database migration before starting the server.`
        ),
        {
          code:
            "SCHEMA_NOT_READY"
        }
      );
    }

    if (
      nullable !== null
    ) {
      const isNullable =
        String(
          rows[0].Null || ""
        ).toUpperCase() ===
        "YES";

      if (
        isNullable !==
        Boolean(nullable)
      ) {
        throw Object.assign(
          new Error(
            `${table}.${column} has the wrong NULL configuration. Run the required database migration before starting the server.`
          ),
          {
            code:
              "SCHEMA_NOT_READY"
          }
        );
      }
    }

    return rows[0];
  }

  async function ensureUserProfileImageColumn() {
    await requireColumn(
      "users",
      "profile_image"
    );
  }

  async function ensureBookingSelectionColumns() {
    const columns = [
      "customer_selections",
      "selected_addons",
      "selected_variants",
      "selected_catering_dishes",
      "reference_images",
      "service_options"
    ];

    await Promise.all(
      columns.map(
        column =>
          requireColumn(
            "bookings",
            column
          )
      )
    );
  }

  async function ensureHostRequestColumns() {
    await requireColumn(
      "custom_item_requests",
      "inventory_id",
      {
        nullable: true
      }
    );

    const columns = [
      "request_type",
      "booking_id",
      "sales_order_id",
      "customization_draft_id",
      "service_id",
      "event_date",
      "event_type"
    ];

    await Promise.all(
      columns.map(
        column =>
          requireColumn(
            "custom_item_requests",
            column
          )
      )
    );
  }

  return {
    ensureUserProfileImageColumn,
    ensureBookingSelectionColumns,
    ensureHostRequestColumns
  };
}

module.exports = {
  createSchemaColumnSetup
};
