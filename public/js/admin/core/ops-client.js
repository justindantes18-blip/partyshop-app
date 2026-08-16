// Operational API configuration and request infrastructure.

const API = {
  login: "/api/login",
  passkeys: "/api/passkeys",
  passkeyManagementReauth: "/api/passkeys/manage/reauth",
  passkeyRegisterOptions: "/api/passkeys/register/options",
  passkeyRegisterVerify: "/api/passkeys/register/verify",
  passkeyAuthOptions: "/api/passkeys/auth/options",
  passkeyAuthVerify: "/api/passkeys/auth/verify",
  dashboard: "/api/admin-dashboard",
  dashboardRange: (period, anchor) => `/api/admin-dashboard?period=${encodeURIComponent(period)}&anchor=${encodeURIComponent(anchor)}`,
  bookings: "/api/bookings",
  inventory: "/api/inventory",
  services: "/api/services",
  packages: "/api/packages",
  customers: "/api/customers",
  customerBookings: (id) => `/api/customers/${encodeURIComponent(id)}/bookings`,
  customerSalesOrders: (id) => `/api/customers/${encodeURIComponent(id)}/sales-orders`,
  adminSales: "/api/admin-sales",
  transactionCollections: "/api/admin-transaction-collections",
  adminSalesOrders: "/api/admin-sales-orders",
  requests: "/api/admin/custom-item-requests",
  insights: "/api/admin-business-insights",
  insightsGenerate: "/api/admin-business-insights/generate",
  insightUsage: "/api/admin-business-insights/usage",
  insightSnapshots: "/api/admin-business-insights/snapshots",
  insightSnapshot: id => `/api/admin-business-insights/snapshots/${encodeURIComponent(id)}`,
  aiWorkspaceQuery: "/api/ai-workspace/query",
  aiWorkspaceContext: "/api/ai-workspace/context",
  logs: "/api/admin-activity-logs",
  settings: "/api/shop-settings",
  notifications: "/api/notifications",
  notificationRead: (id) => `/api/notifications/${encodeURIComponent(id)}/read`,
  notificationDelete: (id) => `/api/notifications/${encodeURIComponent(id)}`,
  notificationsReadAll: "/api/notifications/read-all",
  requestStatus: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}/status`,
  requestDetails: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}`,
  requestMessages: (id) => `/api/custom-item-requests/${encodeURIComponent(id)}/messages`,
  requestViewed: (id) => `/api/admin/custom-item-requests/${encodeURIComponent(id)}/viewed`,
};

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: { "Accept": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (error) {
    data = text;
  }
  if (!response.ok) {
    const message = typeof data === "object" && data ? (data.message || data.error) : "Request failed";
    throw new Error(message || `Request failed: ${response.status}`);
  }
  return data;
}
