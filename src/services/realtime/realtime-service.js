const crypto = require("crypto");

const {
  BACKOFFICE_ROLES
} = require("../../config/roles");

const {
  sanitizeRealtimePayload
} = require("./realtime-events");

const {
  logServerError
} = require("../../utils/shared/logger");

const DEFAULT_MAX_CONNECTIONS_PER_USER = 3;
const DEFAULT_MAX_CONNECTIONS_PER_IP = 30;
const DEFAULT_HEARTBEAT_MS = 25 * 1000;

class RealtimeConnectionLimitError extends Error {
  constructor(message = "Too many active realtime connections.") {
    super(message);
    this.name = "RealtimeConnectionLimitError";
    this.code = "REALTIME_CONNECTION_LIMIT";
    this.statusCode = 429;
  }
}

function normalizeRequestIp(request) {
  const trustedAddress = String(
    request?.ip || request?.socket?.remoteAddress || "unknown"
  )
    .trim()
    .toLowerCase()
    .slice(0, 128);

  return trustedAddress.startsWith("::ffff:")
    ? trustedAddress.slice(7)
    : trustedAddress || "unknown";
}

function createRealtimeService({
  maxConnectionsPerUser = DEFAULT_MAX_CONNECTIONS_PER_USER,
  maxConnectionsPerIp = DEFAULT_MAX_CONNECTIONS_PER_IP,
  heartbeatMs = DEFAULT_HEARTBEAT_MS,
  logError = logServerError
} = {}) {
  const connections = new Map();
  const connectionsByUser = new Map();
  const connectionsByIp = new Map();
  const customerConnections = new Map();
  const backofficeConnections = new Set();
  const adminConnections = new Set();
  let heartbeatTimer = null;
  let eventSequence = 0;

  function stopHeartbeatWhenIdle() {
    if (connections.size || !heartbeatTimer) return;
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  function unregisterConnection(connectionId) {
    const client = connections.get(connectionId);
    if (!client) return false;

    connections.delete(connectionId);

    const userSet = connectionsByUser.get(client.userId);
    userSet?.delete(connectionId);
    if (!userSet?.size) connectionsByUser.delete(client.userId);

    const ipSet = connectionsByIp.get(client.ipAddress);
    ipSet?.delete(connectionId);
    if (!ipSet?.size) connectionsByIp.delete(client.ipAddress);

    if (client.role === "customer") {
      const customerSet = customerConnections.get(client.userId);
      customerSet?.delete(connectionId);
      if (!customerSet?.size) customerConnections.delete(client.userId);
    } else {
      backofficeConnections.delete(connectionId);
      adminConnections.delete(connectionId);
    }

    for (const [emitter, eventName, listener] of client.cleanupListeners) {
      emitter.removeListener(eventName, listener);
    }
    client.cleanupListeners.length = 0;
    stopHeartbeatWhenIdle();
    return true;
  }

  function closeConnection(client, { destroy = false } = {}) {
    if (!client || !unregisterConnection(client.id)) return;
    try {
      if (destroy && typeof client.response.destroy === "function") {
        client.response.destroy();
      } else if (!client.response.writableEnded) {
        client.response.end();
      }
    } catch (error) {
      logError("close realtime connection", error);
    }
  }

  async function heartbeatClient(client) {
    if (!connections.has(client.id) || client.validationPending) return;
    client.validationPending = true;

    try {
      if (typeof client.validateSession === "function") {
        const currentUser = await client.validateSession();
        const currentId = Number(currentUser?.id || 0);
        const currentRole = String(currentUser?.role || "").trim().toLowerCase();

        if (currentId !== client.userId || currentRole !== client.role) {
          closeConnection(client);
          return;
        }
      }

      if (!connections.has(client.id)) return;
      const accepted = client.response.write(": heartbeat\n\n");
      if (accepted === false) closeConnection(client, { destroy: true });
    } catch (error) {
      if (error?.code !== "ECONNRESET" && error?.code !== "EPIPE") {
        logError("validate realtime connection", error);
      }
      closeConnection(client);
    } finally {
      client.validationPending = false;
    }
  }

  function ensureHeartbeat() {
    if (heartbeatTimer || !connections.size) return;
    heartbeatTimer = setInterval(() => {
      for (const client of connections.values()) {
        void heartbeatClient(client);
      }
    }, heartbeatMs);
    heartbeatTimer.unref?.();
  }

  function registerConnection({
    user,
    request,
    response,
    validateSession
  }) {
    const userId = Number(user?.id || 0);
    const role = String(user?.role || "").trim().toLowerCase();
    const ipAddress = normalizeRequestIp(request);
    const authorizedRole = role === "customer" || BACKOFFICE_ROLES.has(role);

    if (!Number.isInteger(userId) || userId <= 0 || !authorizedRole) {
      const error = new Error("Realtime access denied.");
      error.code = "REALTIME_ACCESS_DENIED";
      error.statusCode = 403;
      throw error;
    }

    const activeForUser = connectionsByUser.get(userId);
    if ((activeForUser?.size || 0) >= maxConnectionsPerUser) {
      throw new RealtimeConnectionLimitError();
    }

    const activeForIp = connectionsByIp.get(ipAddress);
    if ((activeForIp?.size || 0) >= maxConnectionsPerIp) {
      const error = new RealtimeConnectionLimitError();
      error.code = "REALTIME_IP_CONNECTION_LIMIT";
      throw error;
    }

    response.status(200);
    response.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    response.setHeader("Cache-Control", "no-cache, no-store, no-transform");
    response.setHeader("Pragma", "no-cache");
    response.setHeader("Connection", "keep-alive");
    response.setHeader("X-Accel-Buffering", "no");
    response.flushHeaders?.();

    const id = crypto.randomUUID();
    const client = {
      id,
      userId,
      role,
      ipAddress,
      request,
      response,
      validateSession,
      validationPending: false,
      cleanupListeners: []
    };

    connections.set(id, client);
    if (!connectionsByUser.has(userId)) connectionsByUser.set(userId, new Set());
    connectionsByUser.get(userId).add(id);

    if (!connectionsByIp.has(ipAddress)) connectionsByIp.set(ipAddress, new Set());
    connectionsByIp.get(ipAddress).add(id);

    if (role === "customer") {
      if (!customerConnections.has(userId)) customerConnections.set(userId, new Set());
      customerConnections.get(userId).add(id);
    } else {
      backofficeConnections.add(id);
      if (role === "admin") {
        adminConnections.add(id);
      }
    }

    const cleanup = () => unregisterConnection(id);
    for (const [emitter, eventName] of [
      [request, "aborted"],
      [request, "close"],
      [response, "close"],
      [response, "error"]
    ]) {
      if (typeof emitter?.once !== "function") continue;
      emitter.once(eventName, cleanup);
      client.cleanupListeners.push([emitter, eventName, cleanup]);
    }

    const accepted = response.write("retry: 5000\n: connected\n\n");
    if (accepted === false) {
      closeConnection(client, { destroy: true });
      return { id, userId, role, ipAddress, closed: true };
    }

    ensureHeartbeat();
    return { id, userId, role, ipAddress, closed: false };
  }

  function writeToConnection(connectionId, eventName, serializedPayload) {
    const client = connections.get(connectionId);
    if (!client) return false;

    try {
      eventSequence = (eventSequence + 1) % Number.MAX_SAFE_INTEGER;
      const accepted = client.response.write(
        `id: ${Date.now()}-${eventSequence}\n` +
        `event: ${eventName}\n` +
        `data: ${serializedPayload}\n\n`
      );

      if (accepted === false) {
        closeConnection(client, { destroy: true });
        return false;
      }
      return true;
    } catch (error) {
      if (error?.code !== "ECONNRESET" && error?.code !== "EPIPE") {
        logError("deliver realtime event", error);
      }
      closeConnection(client);
      return false;
    }
  }

  function publishToIds(connectionIds, eventName, payload) {
    const cleanPayload = sanitizeRealtimePayload(eventName, payload);
    if (!cleanPayload) return 0;

    let serializedPayload;
    try {
      serializedPayload = JSON.stringify(cleanPayload);
    } catch (error) {
      logError("serialize realtime event", error);
      return 0;
    }

    let delivered = 0;
    for (const connectionId of [...connectionIds]) {
      if (writeToConnection(connectionId, eventName, serializedPayload)) {
        delivered += 1;
      }
    }
    return delivered;
  }

  function publishToCustomer(userId, eventName, payload) {
    const normalizedUserId = Number(userId || 0);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) return 0;
    return publishToIds(
      customerConnections.get(normalizedUserId) || [],
      eventName,
      payload
    );
  }

  function publishToBackoffice(eventName, payload) {
    return publishToIds(backofficeConnections, eventName, payload);
  }

  function publishToAdmin(eventName, payload) {
    return publishToIds(adminConnections, eventName, payload);
  }

  function publishToAll(eventName, payload) {
    // Only public availability invalidations may be broadcast to every role.
    if (eventName !== "business_closures.changed") return 0;
    return publishToIds(connections.keys(), eventName, payload);
  }

  function activeConnectionCount(userId = null) {
    if (userId === null || userId === undefined) return connections.size;
    return connectionsByUser.get(Number(userId))?.size || 0;
  }

  function activeConnectionCountForIp(ipAddress) {
    return connectionsByIp.get(String(ipAddress || "").toLowerCase())?.size || 0;
  }

  function shutdown() {
    for (const client of [...connections.values()]) closeConnection(client);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  return {
    registerConnection,
    unregisterConnection,
    publishToCustomer,
    publishToBackoffice,
    publishToAdmin,
    publishToAll,
    activeConnectionCount,
    activeConnectionCountForIp,
    shutdown,
    maxConnectionsPerUser,
    maxConnectionsPerIp
  };
}

const realtimeService = createRealtimeService();

module.exports = {
  DEFAULT_MAX_CONNECTIONS_PER_USER,
  DEFAULT_MAX_CONNECTIONS_PER_IP,
  DEFAULT_HEARTBEAT_MS,
  RealtimeConnectionLimitError,
  normalizeRequestIp,
  createRealtimeService,
  realtimeService
};
