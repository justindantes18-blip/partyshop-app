function createSchemaColumnSetup({
  runPackageSetupQuery
}) {
  async function ensureUserProfileImageColumn() {
    const rows =
      await runPackageSetupQuery(
        "SHOW COLUMNS FROM users LIKE ?",
        ["profile_image"]
      );

    if (rows.length) {
      return;
    }

    await runPackageSetupQuery(
      "ALTER TABLE users ADD COLUMN profile_image VARCHAR(255) NULL"
    );
  }

  async function ensureBookingSelectionColumns() {
    const columns = [
      [
        "customer_selections",
        "LONGTEXT NULL"
      ],
      [
        "selected_addons",
        "LONGTEXT NULL"
      ],
      [
        "selected_variants",
        "LONGTEXT NULL"
      ],
      [
        "selected_catering_dishes",
        "LONGTEXT NULL"
      ],
      [
        "reference_images",
        "LONGTEXT NULL"
      ],
      [
        "service_options",
        "LONGTEXT NULL"
      ]
    ];

    await Promise.all(
      columns.map(
        async (
          [
            column,
            definition
          ]
        ) => {
          const rows =
            await runPackageSetupQuery(
              "SHOW COLUMNS FROM bookings LIKE ?",
              [column]
            );

          if (rows.length) {
            return;
          }

          await runPackageSetupQuery(
            `ALTER TABLE bookings ADD COLUMN ${column} ${definition}`
          );
        }
      )
    );
  }

  async function ensureHostRequestColumns() {
    await runPackageSetupQuery(
      "ALTER TABLE custom_item_requests MODIFY inventory_id INT NULL"
    );

    const columns = [
      [
        "request_type",
        "VARCHAR(100) NULL"
      ],
      [
        "booking_id",
        "INT NULL"
      ],
      [
        "service_id",
        "INT NULL"
      ],
      [
        "event_date",
        "DATE NULL"
      ],
      [
        "event_type",
        "VARCHAR(100) NULL"
      ]
    ];

    await Promise.all(
      columns.map(
        async (
          [
            column,
            definition
          ]
        ) => {
          const rows =
            await runPackageSetupQuery(
              "SHOW COLUMNS FROM custom_item_requests LIKE ?",
              [column]
            );

          if (!rows.length) {
            await runPackageSetupQuery(
              `ALTER TABLE custom_item_requests ADD COLUMN ${column} ${definition}`
            );
          }
        }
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