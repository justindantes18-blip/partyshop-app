const { transactionQuery } = require("../../database/query");

const CATALOG_LOCK_HIERARCHY = Object.freeze([
  "catalog-service advisory mutation gates",
  "package parents",
  "package event/service/item relations",
  "services",
  "service configuration children",
  "service team mapping and team when required",
  "inventory",
  "variants"
]);

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function catalogServiceMutationLockName(serviceId) {
  const id = positiveInteger(serviceId);
  if (!id) throw Object.assign(new Error("Invalid service id."), { statusCode: 400 });
  return `catalog-service:${id}`;
}

function catalogServiceMutationLockNames(services = []) {
  return [...new Set((Array.isArray(services) ? services : [])
    .map(service => positiveInteger(service?.service_id ?? service))
    .filter(Boolean))]
    .sort((left, right) => left - right)
    .map(catalogServiceMutationLockName);
}

function sameIds(left = [], right = []) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function catalogRelationChangedError() {
  return Object.assign(
    new Error("Package relationships changed while this Service was being opened for editing. Please review and try again."),
    { statusCode: 409, code: "SERVICE_PACKAGE_RELATIONS_CHANGED" }
  );
}

async function lockAffectedPackageCatalogForServiceMutation(connection, serviceId) {
  const id = positiveInteger(serviceId);
  if (!id) throw Object.assign(new Error("Invalid service id."), { statusCode: 400 });

  const discoveredRows = await transactionQuery(
    connection,
    `SELECT DISTINCT package_id
     FROM package_services
     WHERE service_id = ?
     ORDER BY package_id`,
    [id]
  );
  const discoveredPackageIds = discoveredRows
    .map(row => positiveInteger(row.package_id))
    .filter(Boolean);

  if (discoveredPackageIds.length) {
    const packageRows = await transactionQuery(
      connection,
      `SELECT id
       FROM packages
       WHERE id IN (?)
       ORDER BY id ASC
       FOR UPDATE`,
      [discoveredPackageIds]
    );
    const lockedPackageIds = packageRows.map(row => Number(row.id));
    if (!sameIds(discoveredPackageIds, lockedPackageIds)) throw catalogRelationChangedError();

    await transactionQuery(
      connection,
      `SELECT package_id, event_type
       FROM package_event_types
       WHERE package_id IN (?)
       ORDER BY package_id ASC, event_type ASC
       FOR UPDATE`,
      [discoveredPackageIds]
    );
    await transactionQuery(
      connection,
      `SELECT id, package_id, service_id
       FROM package_services
       WHERE package_id IN (?)
       ORDER BY package_id ASC, id ASC
       FOR UPDATE`,
      [discoveredPackageIds]
    );
    await transactionQuery(
      connection,
      `SELECT id, package_id, inventory_id
       FROM package_items
       WHERE package_id IN (?)
       ORDER BY package_id ASC, id ASC
       FOR UPDATE`,
      [discoveredPackageIds]
    );
  }

  // This locking current-read revalidates the discovered set. Package writers
  // use the same per-Service advisory mutation gate, so a new relation cannot
  // appear between this check and the following Service-row lock.
  const currentRows = await transactionQuery(
    connection,
    `SELECT id, package_id
     FROM package_services
     WHERE service_id = ?
     ORDER BY package_id ASC, id ASC
     FOR UPDATE`,
    [id]
  );
  const currentPackageIds = [...new Set(currentRows
    .map(row => positiveInteger(row.package_id))
    .filter(Boolean))]
    .sort((left, right) => left - right);
  if (!sameIds(discoveredPackageIds, currentPackageIds)) throw catalogRelationChangedError();

  return Object.freeze({
    service_id: id,
    affected_package_ids: Object.freeze([...currentPackageIds])
  });
}

module.exports = {
  CATALOG_LOCK_HIERARCHY,
  catalogServiceMutationLockName,
  catalogServiceMutationLockNames,
  catalogRelationChangedError,
  lockAffectedPackageCatalogForServiceMutation
};
