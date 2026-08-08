function prepareStoredServiceSelections(
  selections = []
) {
  const uploadedReferences = [];

  const prepared = (
    Array.isArray(selections)
      ? selections
      : []
  ).map((selection) => {
    const copy = {
      ...selection
    };

    const reference = (
      Array.isArray(
        selection.reference_images
      )
        ? selection.reference_images
        : []
    ).find(
      (image) =>
        image?.path
    );

    if (reference) {
      copy.reference_image_index =
        uploadedReferences.length;

      uploadedReferences.push(
        reference
      );
    }

    return copy;
  });

  return {
    prepared,
    uploadedReferences
  };
}

module.exports = {
  prepareStoredServiceSelections
};