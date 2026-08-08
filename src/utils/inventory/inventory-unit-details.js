const {
  cleanInventoryText
} = require("./inventory-text");

function normalizeInventoryUnitDetails(
  priceUnit,
  piecesPerPack,
  setContents,
  compositeRentalSet = false,
  defaultPriceUnit = "per rental"
) {
  const normalizedPriceUnit =
    cleanInventoryText(
      priceUnit,
      80
    ).toLowerCase() ||
    defaultPriceUnit;

  if (
    normalizedPriceUnit ===
    "per pack"
  ) {
    const rawPieces =
      String(
        piecesPerPack ?? ""
      ).trim();

    const normalizedPieces =
      Number(rawPieces);

    const valid =
      /^\d+$/.test(rawPieces) &&
      Number.isInteger(
        normalizedPieces
      ) &&
      normalizedPieces >= 1 &&
      normalizedPieces <= 100000;

    return {
      priceUnit:
        normalizedPriceUnit,

      piecesPerPack:
        valid
          ? normalizedPieces
          : null,

      setContents: null,

      valid,

      message:
        valid
          ? ""
          : "Enter a valid number of pieces included in each pack."
    };
  }

  if (
    normalizedPriceUnit ===
    "per set"
  ) {
    if (compositeRentalSet) {
      return {
        priceUnit:
          normalizedPriceUnit,

        piecesPerPack: null,
        setContents: null,
        valid: true,
        message: ""
      };
    }

    const normalizedSetContents =
      String(
        setContents ?? ""
      ).trim();

    const valid =
      normalizedSetContents.length >
        0 &&
      normalizedSetContents.length <=
        255;

    return {
      priceUnit:
        normalizedPriceUnit,

      piecesPerPack: null,

      setContents:
        valid
          ? normalizedSetContents
          : null,

      valid,

      message:
        valid
          ? ""
          : normalizedSetContents
                .length > 255
            ? "Set Includes must not exceed 255 characters."
            : "Describe what is included in one complete set."
    };
  }

  return {
    priceUnit:
      normalizedPriceUnit,

    piecesPerPack: null,
    setContents: null,
    valid: true,
    message: ""
  };
}

module.exports = {
  normalizeInventoryUnitDetails
};