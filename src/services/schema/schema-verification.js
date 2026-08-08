function createSchemaVerifier({
  runPackageSetupQuery
}) {
  async function verifyRequiredSchemaStructures(
    requirements,
    label
  ) {
    const missing = [];

    for (
      const [
        table,
        requiredColumns
      ] of Object.entries(
        requirements || {}
      )
    ) {
      let rows;

      try {
        rows =
          await runPackageSetupQuery(
            `SHOW COLUMNS FROM \`${table}\``
          );
      } catch {
        missing.push(
          `${table} (table unavailable)`
        );

        continue;
      }

      const columns =
        new Set(
          (rows || []).map(
            row =>
              String(
                row.Field || ""
              )
          )
        );

      const absent =
        requiredColumns.filter(
          column =>
            !columns.has(column)
        );

      if (
        absent.length
      ) {
        missing.push(
          `${table} (missing: ${absent.join(", ")})`
        );
      }
    }

    if (
      missing.length
    ) {
      throw Object.assign(
        new Error(
          `${label} schema verification failed: ${missing.join("; ")}`
        ),
        {
          code:
            "SCHEMA_NOT_READY"
        }
      );
    }

    return true;
  }

  return {
    verifyRequiredSchemaStructures
  };
}

module.exports = {
  createSchemaVerifier
};