const db = require("../../db");

const {
  dbQuery
} = require("../database/query");

const {
  BACKOFFICE_ROLES,
  VALID_ACCOUNT_ROLES
} = require("../config/roles");

const {
  SESSION_COOKIE_NAME
} = require("../config/session");

const {
  logServerError
} = require("../utils/shared/logger");

function safeSessionUser(user = {}) {
  return {
    id: Number(user.id),

    full_name: String(
      user.full_name || ""
    ).trim(),

    email: String(
      user.email || ""
    ).trim(),

    phone: String(
      user.phone || ""
    ).trim(),

    address: String(
      user.address || ""
    ).trim(),

    profile_image:
      user.profile_image || null,

    role: String(
      user.role || ""
    )
      .trim()
      .toLowerCase()
  };
}

function saveCurrentSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

function destroyCurrentSession(req, res) {
  return new Promise((resolve) => {
    const cookieOptions = {
      httpOnly: true,
      sameSite: "lax",
      secure:
        process.env.NODE_ENV === "production",
      path: "/"
    };

    if (!req.session) {
      res.clearCookie(
        SESSION_COOKIE_NAME,
        cookieOptions
      );

      resolve();
      return;
    }

    req.session.destroy(() => {
      res.clearCookie(
        SESSION_COOKIE_NAME,
        cookieOptions
      );

      resolve();
    });
  });
}

async function loadCurrentSessionUser(
  req,
  { persistSession = true } = {}
) {
  const userId = Number(
    req.session?.user?.id || 0
  );

  if (
    !Number.isInteger(userId) ||
    userId <= 0
  ) {
    return null;
  }

  const rows = await dbQuery(
    `SELECT
       id,
       full_name,
       email,
       phone,
       address,
       profile_image,
       role,
       status
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [userId]
  );

  if (!rows.length) {
    const error = new Error(
      "Session account no longer exists."
    );

    error.code =
      "SESSION_ACCOUNT_MISSING";

    throw error;
  }

  const currentUser =
    safeSessionUser(rows[0]);

  const accountStatus = String(
    rows[0].status || ""
  )
    .trim()
    .toLowerCase();

  if (accountStatus !== "active") {
    const error = new Error(
      "Session account is not active."
    );

    error.code =
      "SESSION_ACCOUNT_INACTIVE";

    throw error;
  }

  if (
    !VALID_ACCOUNT_ROLES.has(
      currentUser.role
    )
  ) {
    const error = new Error(
      "Session account role is unsupported."
    );

    error.code =
      "SESSION_ROLE_UNSUPPORTED";

    throw error;
  }

  req.session.user = currentUser;

  if (persistSession) {
    await saveCurrentSession(req);
  }

  return currentUser;
}

function reloadCurrentSession(req) {
  return new Promise((resolve, reject) => {
    if (!req.session || typeof req.session.reload !== "function") {
      reject(Object.assign(
        new Error("Session is unavailable."),
        { code: "SESSION_UNAVAILABLE" }
      ));
      return;
    }

    req.session.reload(error => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function revalidateRealtimeSession(req) {
  await reloadCurrentSession(req);

  const expiresAt = req.session?.cookie?.expires
    ? new Date(req.session.cookie.expires).getTime()
    : null;

  if (expiresAt && expiresAt <= Date.now()) {
    return null;
  }

  return loadCurrentSessionUser(req, {
    persistSession: false
  });
}

async function handleSessionValidationFailure(
  req,
  res,
  error
) {
  if (
    error?.code ===
    "SESSION_ACCOUNT_MISSING"
  ) {
    await destroyCurrentSession(req, res);

    return res.status(401).json({
      message: "Authentication required."
    });
  }

  if (
    error?.code ===
    "SESSION_ROLE_UNSUPPORTED"
  ) {
    await destroyCurrentSession(req, res);

    return res.status(403).json({
      message:
        "Account access is not configured."
    });
  }

  if (
    error?.code ===
    "SESSION_ACCOUNT_INACTIVE"
  ) {
    await destroyCurrentSession(req, res);

    return res.status(403).json({
      message:
        "Account access is unavailable."
    });
  }

  logServerError(
    "validate authenticated session",
    error
  );

  return res.status(500).json({
    message:
      "Unable to validate the login session."
  });
}

async function requireAuth(
  req,
  res,
  next
) {
  if (!req.session?.user?.id) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  try {
    const user =
      await loadCurrentSessionUser(req);

    if (!user) {
      return res.status(401).json({
        message:
          "Authentication required."
      });
    }

    req.authUser = user;
    next();
  } catch (error) {
    return handleSessionValidationFailure(
      req,
      res,
      error
    );
  }
}

async function requireBackOffice(
  req,
  res,
  next
) {
  if (!req.session?.user?.id) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  try {
    const user =
      await loadCurrentSessionUser(req);

    if (!user) {
      return res.status(401).json({
        message:
          "Authentication required."
      });
    }

    if (
      !BACKOFFICE_ROLES.has(user.role)
    ) {
      return res.status(403).json({
        message:
          "Back-office access required."
      });
    }

    req.authUser = user;
    next();
  } catch (error) {
    return handleSessionValidationFailure(
      req,
      res,
      error
    );
  }
}

async function requireAdmin(
  req,
  res,
  next
) {
  if (!req.session?.user?.id) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  try {
    const user =
      await loadCurrentSessionUser(req);

    if (!user) {
      return res.status(401).json({
        message:
          "Authentication required."
      });
    }

    if (user.role !== "admin") {
      return res.status(403).json({
        message:
          "Administrator access required."
      });
    }

    req.authUser = user;
    next();
  } catch (error) {
    return handleSessionValidationFailure(
      req,
      res,
      error
    );
  }
}

async function requireCustomer(
  req,
  res,
  next
) {
  if (!req.session?.user?.id) {
    return res.status(401).json({
      message: "Authentication required."
    });
  }

  try {
    const user =
      await loadCurrentSessionUser(req);

    if (!user) {
      return res.status(401).json({
        message:
          "Authentication required."
      });
    }

    if (user.role !== "customer") {
      return res.status(403).json({
        message:
          "Customer access required."
      });
    }

    req.authUser = user;
    next();
  } catch (error) {
    return handleSessionValidationFailure(
      req,
      res,
      error
    );
  }
}

async function loadOptionalSessionUser(
  req,
  res,
  next
) {
  if (!req.session?.user?.id) {
    req.authUser = null;
    next();
    return;
  }

  try {
    req.authUser =
      await loadCurrentSessionUser(req);
  } catch (error) {
    const invalidSessionCodes = [
      "SESSION_ACCOUNT_MISSING",
      "SESSION_ROLE_UNSUPPORTED",
      "SESSION_ACCOUNT_INACTIVE"
    ];

    if (
      invalidSessionCodes.includes(
        error?.code
      )
    ) {
      await destroyCurrentSession(req, res);
    } else {
      logServerError(
        "validate optional session",
        error
      );
    }

    req.authUser = null;
  }

  next();
}

function getBackOfficeActor(req) {
  const user = req.authUser || {};

  return {
    id: Number(user.id) || null,

    name: String(
      user.full_name ||
      user.email ||
      "Back-office user"
    ).trim(),

    role: String(user.role || "")
      .trim()
      .toLowerCase()
  };
}

function requireSelf(req, res, next) {
  const requestedUserId = Number(
    req.params.id || 0
  );

  const sessionUserId = Number(
    req.authUser?.id || 0
  );

  if (!requestedUserId) {
    return res.status(400).json({
      message:
        "Valid user id is required."
    });
  }

  if (
    requestedUserId !== sessionUserId
  ) {
    return res.status(403).json({
      message:
        "You can only manage your own account."
    });
  }

  next();
}

function requireCustomRequestAccess(
  req,
  res,
  next
) {
  const requestId = Number(
    req.params.id || 0
  );

  const user = req.authUser;

  const role = String(user?.role || "")
    .trim()
    .toLowerCase();

  if (!requestId) {
    return res.status(400).json({
      message:
        "Valid custom request id is required."
    });
  }

  db.query(
    `SELECT id, customer_id
     FROM custom_item_requests
     WHERE id = ?
     LIMIT 1`,
    [requestId],
    (error, rows) => {
      if (error) {
        return res.status(500).json({
          message:
            "Unable to verify custom request access."
        });
      }

      if (!rows.length) {
        return res.status(404).json({
          message:
            "Custom request not found."
        });
      }

      const customRequest = rows[0];

      const isBackOffice =
        BACKOFFICE_ROLES.has(role);

      const isOwner =
        role === "customer" &&
        Number(
          customRequest.customer_id
        ) === Number(user.id);

      if (!isBackOffice && !isOwner) {
        return res.status(403).json({
          message:
            "You cannot access this custom request."
        });
      }

      req.customRequest =
        customRequest;

      next();
    }
  );
}

function requireBookingAccess(
  req,
  res,
  next
) {
  const bookingId = Number(
    req.params.id || 0
  );

  const user = req.authUser;

  const role = String(user?.role || "")
    .trim()
    .toLowerCase();

  if (!bookingId) {
    return res.status(400).json({
      message:
        "Valid booking id is required."
    });
  }

  db.query(
    `SELECT id, customer_id
     FROM bookings
     WHERE id = ?
     LIMIT 1`,
    [bookingId],
    (error, rows) => {
      if (error) {
        return res.status(500).json({
          message:
            "Unable to verify booking access."
        });
      }

      if (!rows.length) {
        return res.status(404).json({
          message: "Booking not found."
        });
      }

      const booking = rows[0];

      const isBackOffice =
        BACKOFFICE_ROLES.has(role);

      const isOwner =
        role === "customer" &&
        Number(booking.customer_id) ===
          Number(user.id);

      if (!isBackOffice && !isOwner) {
        return res.status(403).json({
          message:
            "You cannot access this booking."
        });
      }

      req.bookingAccess = booking;
      next();
    }
  );
}

module.exports = {
  safeSessionUser,
  saveCurrentSession,
  destroyCurrentSession,
  loadCurrentSessionUser,
  reloadCurrentSession,
  revalidateRealtimeSession,
  handleSessionValidationFailure,
  requireAuth,
  requireBackOffice,
  requireAdmin,
  requireCustomer,
  loadOptionalSessionUser,
  getBackOfficeActor,
  requireSelf,
  requireCustomRequestAccess,
  requireBookingAccess
};
