const {
  transactionQuery
} = require(
  "../../database/query"
);

const {
  getBusinessDateTimeParts
} = require("./date-time");

function normalizeCodeType(
  value
) {
  const codeType =
    String(value || "")
      .trim()
      .toUpperCase();

  if (
    !/^[A-Z0-9_]{1,20}$/.test(
      codeType
    )
  ) {
    throw new TypeError(
      "Invalid business code type."
    );
  }

  return codeType;
}

function normalizeCodeYear(
  value
) {
  const year =
    Number(value);

  if (
    !Number.isInteger(year) ||
    year < 2000 ||
    year > 9999
  ) {
    throw new TypeError(
      "Invalid business code year."
    );
  }

  return year;
}

async function reserveBusinessCode({
  connection,
  codeType,
  year =
    getBusinessDateTimeParts().year,
  padLength = 3
}) {
  if (!connection) {
    throw new TypeError(
      "A database transaction connection is required."
    );
  }

  const cleanType =
    normalizeCodeType(
      codeType
    );

  const cleanYear =
    normalizeCodeYear(
      year
    );

  await transactionQuery(
    connection,
    `INSERT IGNORE INTO business_code_sequences
       (code_type, code_year, last_number)
     VALUES (?, ?, 0)`,
    [
      cleanType,
      cleanYear
    ]
  );

  const rows =
    await transactionQuery(
      connection,
      `SELECT last_number
       FROM business_code_sequences
       WHERE code_type = ?
         AND code_year = ?
       FOR UPDATE`,
      [
        cleanType,
        cleanYear
      ]
    );

  if (!rows.length) {
    throw new Error(
      "Business code sequence is unavailable."
    );
  }

  const nextNumber =
    Number(
      rows[0].last_number || 0
    ) + 1;

  if (
    !Number.isSafeInteger(
      nextNumber
    ) ||
    nextNumber < 1
  ) {
    throw new Error(
      "Business code sequence is invalid."
    );
  }

  const update =
    await transactionQuery(
      connection,
      `UPDATE business_code_sequences
       SET last_number = ?
       WHERE code_type = ?
         AND code_year = ?`,
      [
        nextNumber,
        cleanType,
        cleanYear
      ]
    );

  if (
    Number(
      update.affectedRows || 0
    ) !== 1
  ) {
    throw new Error(
      "Unable to reserve the next business code."
    );
  }

  return (
    `${cleanType}-${cleanYear}-` +
    String(
      nextNumber
    ).padStart(
      Math.max(
        1,
        Number(
          padLength || 1
        )
      ),
      "0"
    )
  );
}

module.exports = {
  reserveBusinessCode
};