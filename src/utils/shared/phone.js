function normalizePhone(value = "") {
  return String(value || "").trim();
}

function isValidPhone(value = "", { required = true } = {}) {
  const phone = normalizePhone(value);
  if (!phone) return !required;
  if (!/^[+0-9().\-\s]+$/.test(phone)) return false;
  if ((phone.match(/\+/g) || []).length > 1) return false;
  if (phone.includes("+") && !phone.startsWith("+")) return false;
  const digitCount = phone.replace(/\D/g, "").length;
  return digitCount >= 7 && digitCount <= 15;
}

function normalizeOptionalPhone(value = "") {
  const phone = normalizePhone(value);
  if (!phone) return null;
  if (!isValidPhone(phone)) {
    throw Object.assign(
      new Error("Enter a valid phone number containing 7 to 15 digits."),
      { statusCode: 400 }
    );
  }
  return phone;
}

module.exports = {
  isValidPhone,
  normalizeOptionalPhone,
  normalizePhone
};
