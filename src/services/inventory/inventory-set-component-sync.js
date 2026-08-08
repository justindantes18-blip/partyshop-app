const {
  transactionQuery
} = require(
  "../../database/query"
);

async function replaceInventorySetComponents(
  connection,
  parentId,
  components
) {
  await transactionQuery(
    connection,
    "DELETE FROM inventory_set_components WHERE set_inventory_id = ?",
    [parentId]
  );

  for (
    const component
    of components
  ) {
    await transactionQuery(
      connection,
      "INSERT INTO inventory_set_components (set_inventory_id, component_inventory_id, quantity_per_set) VALUES (?, ?, ?)",
      [
        parentId,
        component.component_inventory_id,
        component.quantity_per_set
      ]
    );
  }
}

module.exports = {
  replaceInventorySetComponents
};