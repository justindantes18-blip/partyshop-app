const BACKOFFICE_ROLES = new Set([
  "admin",
  "staff",
  "owner"
]);

const VALID_ACCOUNT_ROLES = new Set([
  "admin",
  "staff",
  "owner",
  "customer"
]);

module.exports = {
  BACKOFFICE_ROLES,
  VALID_ACCOUNT_ROLES
};