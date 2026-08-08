function normalizeAuthEmail(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function isValidAuthEmail(email) {
  return (
    email.length > 0 &&
    email.length <= 254 &&
    !/\s/.test(email) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      email
    )
  );
}

function normalizeAuthFullName(value) {
  const rawName = String(value || "");

  if (
    /[\u0000-\u001f\u007f]/.test(
      rawName
    )
  ) {
    return "";
  }

  return rawName
    .trim()
    .replace(/ {2,}/g, " ");
}

function isValidAuthFullName(name) {
  return (
    name.length >= 2 &&
    name.length <= 100
  );
}

function isValidNewAuthPassword(
  password
) {
  return (
    typeof password === "string" &&
    password.length >= 8 &&
    password.length <= 128 &&
    /\S/.test(password)
  );
}

function isUsableBcryptHash(value) {
  return (
    typeof value === "string" &&
    /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(
      value
    )
  );
}

function createAuthActionError(
  statusCode,
  message
) {
  const error = new Error(message);

  error.statusCode = statusCode;
  error.isPublicAuthError = true;

  return error;
}

module.exports = {
  normalizeAuthEmail,
  isValidAuthEmail,
  normalizeAuthFullName,
  isValidAuthFullName,
  isValidNewAuthPassword,
  isUsableBcryptHash,
  createAuthActionError
};