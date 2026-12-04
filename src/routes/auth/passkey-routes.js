"use strict";

const express = require("express");
const bcrypt = require("bcrypt");

const {
  dbQuery
} = require("../../database/query");

const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse
} = require("@simplewebauthn/server");

const {
  VALID_ACCOUNT_ROLES
} = require("../../config/roles");

const {
  requireAuth,
  safeSessionUser,
  saveCurrentSession
} = require("../../middleware/auth");

const {
  createBoundedRequestLimiter,
  requestIpKey
} = require("../../middleware/rate-limit");

const {
  logServerError
} = require("../../utils/shared/logger");

const {
  isUsableBcryptHash
} = require("../../utils/shared/auth-validation");

const {
  getPasskeyConfigForRequest
} = require("../../utils/auth/passkey-config");

const {
  createWebAuthnUserId,
  getWebAuthnUserIdForUser,
  getPasskeysForUserAndRp,
  getPasskeysForUser,
  getPasskeyForAuthentication,
  createPasskey,
  updatePasskeyAuthentication,
  deletePasskeyForUser
} = require("../../services/auth/passkey-service");


const passkeyRoutes =
  express.Router();


const PASSKEY_CHALLENGE_TTL_MS =
  2 * 60 * 1000;

const PASSKEY_TIMEOUT_MS =
  60 * 1000;

const PASSKEY_MANAGEMENT_REAUTH_TTL_MS =
  5 * 60 * 1000;

const passkeyRegistrationLimiter =
  createBoundedRequestLimiter({
    windowMs: 15 * 60 * 1000,

    maxRequests: 20,

    keyForRequest: (req) =>
      `passkey-register:${
        Number(req.authUser?.id || 0) ||
        requestIpKey(req)
      }`,

    message:
      "Too many passkey registration attempts. Please try again later."
  });


const passkeyAuthenticationLimiter =
  createBoundedRequestLimiter({
    windowMs: 15 * 60 * 1000,

    maxRequests: 30,

    keyForRequest: (req) =>
      `passkey-auth:${requestIpKey(req)}`,

    message:
      "Too many passkey sign-in attempts. Please try again later."
  });

  const passkeyManagementReauthLimiter =
  createBoundedRequestLimiter({
    windowMs: 15 * 60 * 1000,

    maxRequests: 5,

    keyForRequest: (req) =>
      `passkey-manage-reauth:${
        Number(req.authUser?.id || 0) ||
        requestIpKey(req)
      }`,

    message:
      "Too many identity confirmation attempts. Please try again later."
  });


function getRequestPasskeyConfig(
  req,
  res
) {
  const config =
    getPasskeyConfigForRequest(req);

  if (!config) {
    res.status(400).json({
      message:
        "Passkey authentication is not available from this site origin."
    });

    return null;
  }

  return config;
}


function isFreshChallenge(state) {
  return Boolean(
    state &&
    typeof state.challenge === "string" &&
    state.challenge &&
    Number(state.expiresAt || 0) >
      Date.now()
  );
}


async function consumeRegistrationChallenge(
  req
) {
  const state =
    req.session?.passkeyRegistration ||
    null;

  if (req.session) {
    delete req.session
      .passkeyRegistration;

    await saveCurrentSession(req);
  }

  return state;
}


async function consumeAuthenticationChallenge(
  req
) {
  const state =
    req.session?.passkeyAuthentication ||
    null;

  if (req.session) {
    delete req.session
      .passkeyAuthentication;

    await saveCurrentSession(req);
  }

  return state;
}


function regenerateCurrentSession(req) {
  return new Promise(
    (resolve, reject) => {
      req.session.regenerate(
        (error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        }
      );
    }
  );
}

function hasRecentPasskeyManagementAuth(req) {
  const state =
    req.session?.passkeyManagementAuth ||
    null;

  return Boolean(
    state &&
    Number(state.userId) ===
      Number(req.authUser?.id || 0) &&
    Number(state.expiresAt || 0) >
      Date.now()
  );
}


async function requireRecentPasskeyManagementAuth(
  req,
  res,
  next
) {
  if (hasRecentPasskeyManagementAuth(req)) {
    next();
    return;
  }

  if (req.session?.passkeyManagementAuth) {
    delete req.session.passkeyManagementAuth;

    try {
      await saveCurrentSession(req);
    } catch (error) {
      logServerError(
        "clear expired passkey management authentication",
        error
      );

      return res.status(500).json({
        message:
          "Unable to confirm account security right now."
      });
    }
  }

  return res.status(428).json({
    code: "PASSKEY_REAUTH_REQUIRED",

    message:
      "Confirm your current password before changing Passkeys."
  });
}

passkeyRoutes.post(
  "/passkeys/manage/reauth",

  requireAuth,

  passkeyManagementReauthLimiter,

  async (req, res) => {
    const password =
      req.body?.password;

    if (
      typeof password !== "string" ||
      !password ||
      password.length > 128
    ) {
      return res.status(400).json({
        code:
          "CURRENT_PASSWORD_REQUIRED",

        message:
          "Enter your current password."
      });
    }

    try {
      const rows =
        await dbQuery(
          `SELECT password
           FROM users
           WHERE id = ?
           LIMIT 1`,
          [req.authUser.id]
        );

      const passwordHash =
        rows[0]?.password;

      const passwordMatches =
        isUsableBcryptHash(passwordHash)
          ? await bcrypt.compare(
              password,
              passwordHash
            )
          : false;

      if (!passwordMatches) {
        return res.status(401).json({
          code:
            "CURRENT_PASSWORD_INVALID",

          message:
            "Current password is incorrect."
        });
      }

      const now =
        Date.now();

      req.session.passkeyManagementAuth = {
        userId:
          Number(req.authUser.id),

        verifiedAt:
          now,

        expiresAt:
          now +
          PASSKEY_MANAGEMENT_REAUTH_TTL_MS
      };

      await saveCurrentSession(req);

      return res.json({
        verified: true,

        expiresInMs:
          PASSKEY_MANAGEMENT_REAUTH_TTL_MS
      });
    } catch (error) {
      logServerError(
        "reauthenticate passkey management",
        error
      );

      return res.status(500).json({
        message:
          "Unable to confirm your identity right now."
      });
    }
  }
);

passkeyRoutes.post(
  "/passkeys/register/options",

  requireAuth,

  requireRecentPasskeyManagementAuth,

  passkeyRegistrationLimiter,

  async (req, res) => {
    const config =
      getRequestPasskeyConfig(
        req,
        res
      );

    if (!config) return;

    try {
      const userId =
        Number(req.authUser.id);

      const existingPasskeys =
        await getPasskeysForUserAndRp({
          userId,
          rpId: config.rpID
        });

      let webauthnUserId =
        await getWebAuthnUserIdForUser({
          userId,
          rpId: config.rpID
        });

      if (!webauthnUserId) {
        webauthnUserId =
          createWebAuthnUserId();
      }

      const options =
        await generateRegistrationOptions({
          rpName:
            config.rpName,

          rpID:
            config.rpID,

          userID: Buffer.from(
            webauthnUserId,
            "base64url"
          ),

          userName:
            String(
              req.authUser.email || ""
            ).trim(),

          userDisplayName:
            String(
              req.authUser.full_name ||
              req.authUser.email ||
              "PartyShop User"
            ).trim(),

          timeout:
            PASSKEY_TIMEOUT_MS,

          attestationType:
            "none",

          excludeCredentials:
            existingPasskeys.map(
              passkey => ({
                id:
                  passkey
                    .credential_id,

                transports:
                  passkey
                    .transports
              })
            ),

          authenticatorSelection: {
            residentKey:
              "required",

            userVerification:
              "required"
          }
        });

            req.session
            .passkeyRegistration = {
                challenge:
                options.challenge,

                userId,

                rpId:
                config.rpID,

                webauthnUserId,

                expiresAt:
                Date.now() +
                PASSKEY_CHALLENGE_TTL_MS
            };
            delete req.session
            .passkeyManagementAuth;

            await saveCurrentSession(req);

            return res.json(options);
    } catch (error) {
      logServerError(
        "PASSKEY_REGISTER registration-options",
        error
      );

      return res
        .status(500)
        .json({
          message:
            "Unable to start passkey registration right now."
        });
    }
  }
);


passkeyRoutes.post(
  "/passkeys/register/verify",

  requireAuth,

  passkeyRegistrationLimiter,

  async (req, res) => {
    const config =
      getRequestPasskeyConfig(
        req,
        res
      );

    if (!config) return;

    const response =
      req.body?.response;

    const label =
      req.body?.label;

    if (
      !response ||
      typeof response !== "object" ||
      Array.isArray(response)
    ) {
      return res.status(400).json({
        message:
          "A valid passkey registration response is required."
      });
    }

    let state;

    try {
      state =
        await consumeRegistrationChallenge(
          req
        );
    } catch (error) {
      logServerError(
        "consume passkey registration challenge",
        error
      );

      return res.status(500).json({
        message:
          "Unable to verify the passkey right now."
      });
    }

    if (
      !isFreshChallenge(state) ||
      Number(state.userId) !==
        Number(req.authUser.id) ||
      String(state.rpId || "") !==
        config.rpID ||
      !state.webauthnUserId
    ) {
      return res.status(400).json({
        message:
          "The passkey registration request expired. Please try again."
      });
    }

    try {
      const verification =
        await verifyRegistrationResponse({
          response,

          expectedChallenge:
            state.challenge,

          expectedOrigin:
            config.origin,

          expectedRPID:
            config.rpID,

          requireUserVerification:
            true
        });

      if (
        !verification.verified ||
        !verification.registrationInfo
      ) {
        return res
          .status(400)
          .json({
            message:
              "The passkey registration could not be verified."
          });
      }

      const {
        credential,
        credentialDeviceType,
        credentialBackedUp
      } =
        verification
          .registrationInfo;

      const created =
        await createPasskey({
          userId:
            req.authUser.id,

          rpId:
            config.rpID,

          credentialId:
            credential.id,

          publicKey:
            credential.publicKey,

          webauthnUserId:
            state.webauthnUserId,

          counter:
            credential.counter,

          transports:
            credential.transports ||
            [],

          deviceType:
            credentialDeviceType,

          backedUp:
            credentialBackedUp,

          label
        });

      return res.json({
        verified: true,

        message:
          "Passkey added successfully.",

        passkey: {
          id:
            created.id,

          rp_id:
            config.rpID,

          label:
            String(
              label || ""
            ).trim() || null,

          device_type:
            credentialDeviceType ||
            null,

          backed_up:
            Boolean(
              credentialBackedUp
            )
        }
      });
    } catch (error) {
      if (
        error?.code ===
        "ER_DUP_ENTRY"
      ) {
        return res
          .status(409)
          .json({
            message:
              "This passkey is already registered."
          });
      }

      logServerError(
        "PASSKEY_REGISTER registration-verification",
        error
      );

      return res.status(400).json({
        message:
          "The passkey registration could not be verified."
      });
    }
  }
);


passkeyRoutes.post(
  "/passkeys/auth/options",

  passkeyAuthenticationLimiter,

  async (req, res) => {
    const config =
      getRequestPasskeyConfig(
        req,
        res
      );

    if (!config) return;

    try {
      const options =
        await generateAuthenticationOptions({
          rpID:
            config.rpID,

          timeout:
            PASSKEY_TIMEOUT_MS,

          userVerification:
            "required"
        });

      req.session
        .passkeyAuthentication = {
          challenge:
            options.challenge,

          rpId:
            config.rpID,

          expiresAt:
            Date.now() +
            PASSKEY_CHALLENGE_TTL_MS
        };

      await saveCurrentSession(req);

      return res.json(options);
    } catch (error) {
      logServerError(
        "generate passkey authentication options",
        error
      );

      return res.status(500).json({
        message:
          "Unable to start passkey sign-in right now."
      });
    }
  }
);


passkeyRoutes.post(
  "/passkeys/auth/verify",

  passkeyAuthenticationLimiter,

  async (req, res) => {
    const config =
      getRequestPasskeyConfig(
        req,
        res
      );

    if (!config) return;

    const response =
      req.body?.response;

    if (
      !response ||
      typeof response !== "object" ||
      Array.isArray(response) ||
      typeof response.id !== "string" ||
      !response.id.trim()
    ) {
      return res.status(400).json({
        message:
          "A valid passkey authentication response is required."
      });
    }

    let state;

    try {
      state =
        await consumeAuthenticationChallenge(
          req
        );
    } catch (error) {
      logServerError(
        "consume passkey authentication challenge",
        error
      );

      return res.status(500).json({
        message:
          "Unable to verify the passkey right now."
      });
    }

    if (
      !isFreshChallenge(state) ||
      String(state.rpId || "") !==
        config.rpID
    ) {
      return res.status(400).json({
        message:
          "The passkey sign-in request expired. Please try again."
      });
    }

    try {
      const record =
        await getPasskeyForAuthentication({
          credentialId:
            response.id,

          rpId:
            config.rpID
        });

      if (
        !record?.passkey ||
        !record?.user
      ) {
        return res
          .status(401)
          .json({
            message:
              "Passkey sign-in could not be verified."
          });
      }

      const passkey =
        record.passkey;

      const user =
        record.user;

      const verification =
        await verifyAuthenticationResponse({
          response,

          expectedChallenge:
            state.challenge,

          expectedOrigin:
            config.origin,

          expectedRPID:
            config.rpID,

          credential: {
            id:
              passkey
                .credential_id,

            publicKey:
              new Uint8Array(
                passkey.public_key
              ),

            counter:
              passkey.counter,

            transports:
              passkey.transports
          },

          requireUserVerification:
            true
        });

      if (!verification.verified) {
        return res
          .status(401)
          .json({
            message:
              "Passkey sign-in could not be verified."
          });
      }

      const role =
        String(
          user.role || ""
        )
          .trim()
          .toLowerCase();

      const status =
        String(
          user.status || ""
        )
          .trim()
          .toLowerCase();

      if (
        status !== "active" ||
        !VALID_ACCOUNT_ROLES.has(
          role
        )
      ) {
        return res.status(403).json({
          message:
            "Account access is unavailable."
        });
      }

      await updatePasskeyAuthentication({
        passkeyId:
          passkey.id,

        counter:
          verification
            .authenticationInfo
            .newCounter
      });

      const sessionUser =
        safeSessionUser({
          ...user,
          role
        });

      await regenerateCurrentSession(
        req
      );

      req.session.user =
        sessionUser;

      await saveCurrentSession(req);

      return res.json({
        message:
          "Login successful",

        user:
          sessionUser
      });
    } catch (error) {
      logServerError(
        "verify passkey authentication",
        error
      );

      return res.status(401).json({
        message:
          "Passkey sign-in could not be verified."
      });
    }
  }
);


passkeyRoutes.get(
  "/passkeys",

  requireAuth,

  async (req, res) => {
    try {
      const passkeys =
        await getPasskeysForUser(
          req.authUser.id
        );

      return res.json({
        passkeys:
          passkeys.map(
            passkey => ({
              id:
                passkey.id,

              rp_id:
                passkey.rp_id,

              transports:
                passkey.transports,

              device_type:
                passkey.device_type,

              backed_up:
                passkey.backed_up,

              label:
                passkey.label,

              created_at:
                passkey.created_at,

              last_used_at:
                passkey.last_used_at
            })
          )
      });
    } catch (error) {
      logServerError(
        "list account passkeys",
        error
      );

      return res.status(500).json({
        message:
          "Unable to load passkeys right now."
      });
    }
  }
);

passkeyRoutes.delete(
  "/passkeys/:id",

  requireAuth,

  requireRecentPasskeyManagementAuth,

  async (req, res) => {
    const passkeyId =
      Number(
        req.params.id || 0
      );

    if (
      !Number.isInteger(
        passkeyId
      ) ||
      passkeyId <= 0
    ) {
      return res.status(400).json({
        message:
          "A valid passkey id is required."
      });
    }

try {

  delete req.session
    .passkeyManagementAuth;

  await saveCurrentSession(req);

  const deleted =
    await deletePasskeyForUser({
      passkeyId,

      userId:
        req.authUser.id
    });

      if (!deleted) {
        return res
          .status(404)
          .json({
            message:
              "Passkey not found."
          });
      }

      return res.json({
        message:
          "Passkey removed successfully."
      });
    } catch (error) {
      logServerError(
        "delete account passkey",
        error
      );

      return res.status(500).json({
        message:
          "Unable to remove the passkey right now."
      });
    }
  }
);


module.exports = {
  passkeyRoutes
};
