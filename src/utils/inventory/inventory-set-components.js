const {
  parseJsonArrayField
} = require("../shared/json-array");

function cleanInventorySetComponents(
  value
) {
  let rows;

  try {
    rows = parseJsonArrayField(
      value,
      "Set components"
    );
  } catch (error) {
    throw Object.assign(
      error,
      {
        statusCode: 400
      }
    );
  }

  const components =
    rows.map(
      (row) => ({
        component_inventory_id:
          Number(
            row?.component_inventory_id
          ),

        quantity_per_set:
          Number(
            row?.quantity_per_set
          )
      })
    );

  if (
    components.length < 2
  ) {
    throw Object.assign(
      new Error(
        "Add at least two rental components to create a complete set."
      ),
      {
        statusCode: 400
      }
    );
  }

  if (
    components.some(
      (component) =>
        !Number.isInteger(
          component.component_inventory_id
        ) ||
        component.component_inventory_id <=
          0 ||
        !Number.isInteger(
          component.quantity_per_set
        ) ||
        component.quantity_per_set <
          1 ||
        component.quantity_per_set >
          100000
    )
  ) {
    throw Object.assign(
      new Error(
        "Select a valid Rental Asset and quantity for every set component."
      ),
      {
        statusCode: 400
      }
    );
  }

  const ids =
    components.map(
      (component) =>
        component.component_inventory_id
    );

  if (
    new Set(ids).size !==
    ids.length
  ) {
    throw Object.assign(
      new Error(
        "Each component can only be added once. Increase its Quantity per Set instead."
      ),
      {
        statusCode: 400
      }
    );
  }

  return components;
}

module.exports = {
  cleanInventorySetComponents
};