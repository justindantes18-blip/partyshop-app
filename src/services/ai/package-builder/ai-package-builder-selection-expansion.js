function expandStoredUnmetRequirements(entries = []) {
  return (Array.isArray(entries) ? entries : []).map(entry => ({
    requirement_key: entry?.requirement_key,
    reason: entry?.reason
  }));
}

function expandStoredAiBuilderSelection(selection) {
  const rows = (items, idKey) => (items || []).map(item => ({
    [idKey]: item.id,
    quantity: item.requestedQuantity ?? item.quantity,
    requirement_keys: item.requirementKeys,
    reason: item.reason
  }));
  return {
    base_package_id: selection?.baseId || null,
    base_package_requirement_keys: selection?.baseRequirementKeys || [],
    base_package_reason: selection?.baseReason || "",
    services: rows(selection?.services, "service_id"),
    rentals: rows(selection?.rentals, "inventory_id"),
    shop_items: rows(selection?.shopItems, "inventory_id"),
    unmet_requirements: expandStoredUnmetRequirements(selection?.unmetRequirements),
    summary: selection?.summary || "",
    budget_note: selection?.budgetNote || ""
  };
}

module.exports = {
  expandStoredUnmetRequirements,
  expandStoredAiBuilderSelection
};
