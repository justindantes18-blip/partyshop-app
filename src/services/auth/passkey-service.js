"use strict";

const crypto = require("crypto");

const {
  dbQuery
} = require("../../database/query");

const {
  toUtcIsoTimestamp
} = require("../../utils/shared/date-time");


function normalizeUserId(value) {
  const userId = Number(value);

  if (
    !Number.isInteger(userId) ||
    userId <= 0
  ) {
    throw new Error(
      "A valid user id is required."
    );
  }

  return userId;
}


function normalizePasskeyId(value) {
  const passkeyId = Number(value);

  if (
    !Number.isInteger(passkeyId) ||
    passkeyId <= 0
  ) {
    throw new Error(
      "A valid passkey id is required."
    );
  }

  return passkeyId;
}


function normalizeRpId(value) {
  const rpId = String(value || "")
    .trim()
    .toLowerCase();

  if (
    !rpId ||
    rpId.length > 253
  ) {
    throw new Error(
      "A valid passkey RP ID is required."
    );
  }

  return rpId;
}


function normalizeCredentialId(value) {
  const credentialId =
    String(value || "").trim();

  if (
    !credentialId ||
    credentialId.length > 2048
  ) {
    throw new Error(
      "A valid passkey credential id is required."
    );
  }

  return credentialId;
}


function normalizeWebAuthnUserId(value) {
  const webAuthnUserId =
    String(value || "").trim();

  if (
    !webAuthnUserId ||
    webAuthnUserId.length > 255
  ) {
    throw new Error(
      "A valid WebAuthn user id is required."
    );
  }

  return webAuthnUserId;
}


function normalizeCounter(value) {
  const counter = Number(value);

  if (
    !Number.isSafeInteger(counter) ||
    counter < 0
  ) {
    throw new Error(
      "A valid passkey counter is required."
    );
  }

  return counter;
}


function normalizeDeviceType(value) {
  const deviceType =
    String(value || "").trim();

  return deviceType
    ? deviceType.slice(0, 32)
    : null;
}


function normalizePasskeyLabel(value) {
  const label =
    String(value || "").trim();

  return label
    ? label.slice(0, 100)
    : null;
}


function normalizeTransports(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const transports = [];

  for (const entry of value) {
    const transport =
      String(entry || "")
        .trim()
        .toLowerCase()
        .slice(0, 32);

    if (
      transport &&
      !transports.includes(transport)
    ) {
      transports.push(transport);
    }

    if (transports.length >= 10) {
      break;
    }
  }

  return transports;
}


function serializeTransports(value) {
  const transports =
    normalizeTransports(value);

  return transports.length
    ? JSON.stringify(transports)
    : null;
}


function parseTransports(value) {
  if (!value) {
    return [];
  }

  if (Array.isArray(value)) {
    return normalizeTransports(value);
  }

  try {
    return normalizeTransports(
      JSON.parse(String(value))
    );
  } catch {
    return [];
  }
}


function normalizePublicKey(value) {
  if (Buffer.isBuffer(value)) {
    return Buffer.from(value);
  }

  if (value instanceof Uint8Array) {
    return Buffer.from(value);
  }

  throw new Error(
    "A valid passkey public key is required."
  );
}


function createWebAuthnUserId() {
  return crypto
    .randomBytes(32)
    .toString("base64url");
}


function mapPasskeyRow(row = {}) {
  return {
    id: Number(row.id),

    user_id: Number(row.user_id),

    rp_id: String(
      row.rp_id || ""
    ),

    credential_id: String(
      row.credential_id || ""
    ),

    public_key:
      row.public_key
        ? Buffer.from(row.public_key)
        : null,

    webauthn_user_id: String(
      row.webauthn_user_id || ""
    ),

    counter: Number(
      row.counter || 0
    ),

    transports:
      parseTransports(
        row.transports
      ),

    device_type:
      row.device_type || null,

    backed_up:
      Number(row.backed_up) === 1,

    label:
      row.label || null,

    created_at:
      toUtcIsoTimestamp(
        row.created_at
      ),

    last_used_at:
      toUtcIsoTimestamp(
        row.last_used_at
      )
  };
}


async function getWebAuthnUserIdForUser({
  userId,
  rpId
}) {
  const normalizedUserId =
    normalizeUserId(userId);

  const normalizedRpId =
    normalizeRpId(rpId);

  const rows = await dbQuery(
    `SELECT webauthn_user_id
     FROM user_passkeys
     WHERE user_id = ?
       AND rp_id = ?
     ORDER BY id ASC
     LIMIT 1`,
    [
      normalizedUserId,
      normalizedRpId
    ]
  );

  if (!rows.length) {
    return null;
  }

  return String(
    rows[0].webauthn_user_id || ""
  );
}


async function getPasskeysForUserAndRp({
  userId,
  rpId
}) {
  const normalizedUserId =
    normalizeUserId(userId);

  const normalizedRpId =
    normalizeRpId(rpId);

  const rows = await dbQuery(
    `SELECT
       id,
       user_id,
       rp_id,
       credential_id,
       public_key,
       webauthn_user_id,
       counter,
       transports,
       device_type,
       backed_up,
       label,
       created_at,
       last_used_at
     FROM user_passkeys
     WHERE user_id = ?
       AND rp_id = ?
     ORDER BY created_at ASC,
              id ASC`,
    [
      normalizedUserId,
      normalizedRpId
    ]
  );

  return rows.map(
    mapPasskeyRow
  );
}


async function getPasskeysForUser(
  userId
) {
  const normalizedUserId =
    normalizeUserId(userId);

  const rows = await dbQuery(
    `SELECT
       id,
       user_id,
       rp_id,
       credential_id,
       webauthn_user_id,
       counter,
       transports,
       device_type,
       backed_up,
       label,
       created_at,
       last_used_at
     FROM user_passkeys
     WHERE user_id = ?
     ORDER BY created_at DESC,
              id DESC`,
    [normalizedUserId]
  );

  return rows.map(
    mapPasskeyRow
  );
}


async function getPasskeyForAuthentication({
  credentialId,
  rpId
}) {
  const normalizedCredentialId =
    normalizeCredentialId(
      credentialId
    );

  const normalizedRpId =
    normalizeRpId(rpId);

  const rows = await dbQuery(
    `SELECT
       p.id,
       p.user_id,
       p.rp_id,
       p.credential_id,
       p.public_key,
       p.webauthn_user_id,
       p.counter,
       p.transports,
       p.device_type,
       p.backed_up,
       p.label,
       p.created_at,
       p.last_used_at,

       u.full_name,
       u.email,
       u.phone,
       u.address,
       u.profile_image,
       u.role,
       u.status

     FROM user_passkeys p

     INNER JOIN users u
       ON u.id = p.user_id

     WHERE p.rp_id = ?
       AND p.credential_id = ?

     LIMIT 1`,
    [
      normalizedRpId,
      normalizedCredentialId
    ]
  );

  if (!rows.length) {
    return null;
  }

  const row = rows[0];

  return {
    passkey:
      mapPasskeyRow(row),

    user: {
      id: Number(row.user_id),

      full_name:
        String(
          row.full_name || ""
        ).trim(),

      email:
        String(
          row.email || ""
        ).trim(),

      phone:
        String(
          row.phone || ""
        ).trim(),

      address:
        String(
          row.address || ""
        ).trim(),

      profile_image:
        row.profile_image || null,

      role:
        String(
          row.role || ""
        )
          .trim()
          .toLowerCase(),

      status:
        String(
          row.status || ""
        )
          .trim()
          .toLowerCase()
    }
  };
}


async function createPasskey({
  userId,
  rpId,
  credentialId,
  publicKey,
  webauthnUserId,
  counter = 0,
  transports = [],
  deviceType = null,
  backedUp = false,
  label = null
}) {
  const normalizedUserId =
    normalizeUserId(userId);

  const normalizedRpId =
    normalizeRpId(rpId);

  const normalizedCredentialId =
    normalizeCredentialId(
      credentialId
    );

  const normalizedPublicKey =
    normalizePublicKey(
      publicKey
    );

  const normalizedWebAuthnUserId =
    normalizeWebAuthnUserId(
      webauthnUserId
    );

  const normalizedCounter =
    normalizeCounter(counter);

  const result = await dbQuery(
    `INSERT INTO user_passkeys
     (
       user_id,
       rp_id,
       credential_id,
       public_key,
       webauthn_user_id,
       counter,
       transports,
       device_type,
       backed_up,
       label
     )
     VALUES
     (
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?
     )`,
    [
      normalizedUserId,
      normalizedRpId,
      normalizedCredentialId,
      normalizedPublicKey,
      normalizedWebAuthnUserId,
      normalizedCounter,
      serializeTransports(
        transports
      ),
      normalizeDeviceType(
        deviceType
      ),
      backedUp ? 1 : 0,
      normalizePasskeyLabel(
        label
      )
    ]
  );

  return {
    id: Number(
      result.insertId
    )
  };
}


async function updatePasskeyAuthentication({
  passkeyId,
  counter
}) {
  const normalizedPasskeyId =
    normalizePasskeyId(
      passkeyId
    );

  const normalizedCounter =
    normalizeCounter(counter);

  const result = await dbQuery(
    `UPDATE user_passkeys
     SET counter = GREATEST(
           counter,
           ?
         ),
         last_used_at =
           CURRENT_TIMESTAMP
     WHERE id = ?
     LIMIT 1`,
    [
      normalizedCounter,
      normalizedPasskeyId
    ]
  );

  return Number(
    result.affectedRows || 0
  );
}


async function deletePasskeyForUser({
  passkeyId,
  userId
}) {
  const normalizedPasskeyId =
    normalizePasskeyId(
      passkeyId
    );

  const normalizedUserId =
    normalizeUserId(
      userId
    );

  const result = await dbQuery(
    `DELETE FROM user_passkeys
     WHERE id = ?
       AND user_id = ?
     LIMIT 1`,
    [
      normalizedPasskeyId,
      normalizedUserId
    ]
  );

  return Number(
    result.affectedRows || 0
  );
}


module.exports = {
  createWebAuthnUserId,

  getWebAuthnUserIdForUser,

  getPasskeysForUserAndRp,

  getPasskeysForUser,

  getPasskeyForAuthentication,

  createPasskey,

  updatePasskeyAuthentication,

  deletePasskeyForUser
};