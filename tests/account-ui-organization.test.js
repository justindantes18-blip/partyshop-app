const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const readIfExists = relativePath => {
  const target = path.join(root, relativePath);
  return fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
};

const customerHtml = read("public/index.html");
const customerProfile = read("public/js/customer/features/profile.js");
const customerNavigation = read("public/js/customer/features/navigation.js");
const customerActions = read("public/js/customer/core/actions.js");
const customerBookings = read("public/js/customer/features/bookings.js");
const customerCss = read("public/css/style.css");
const adminHtml = read("public/admin.html");
const adminAccount = readIfExists("public/js/admin/features/ops-account.js");
const adminSession = read("public/js/admin/features/ops-session.js");
const adminCss = read("public/css/admin.css");

test("1. Customer account menu exposes only implemented account actions", () => {
  const menu = customerHtml.match(/<div class="profile-dropdown[\s\S]*?<\/div>\s*<\/div>\s*<\/div>\s*<\/header>/)?.[0] || "";
  assert.match(menu, /data-csp-arg-0="profile"[\s\S]*My Profile/);
  assert.match(menu, /data-csp-arg-0="account-settings"[\s\S]*Account Settings/);
  assert.match(menu, /<input[^>]*role="switch"[^>]*aria-label="Dark Mode"[^>]*data-csp-change="setCustomerDarkModeFromToggle"/);
  assert.match(menu, /confirmLogout[\s\S]*Log Out/);
  assert.doesNotMatch(menu, /Billing|Switch Account|data-csp-arg-0="settings"/);
  assert.match(customerActions, /setCustomerDarkModeFromToggle:/);
});

test("2. Customer Profile and Account Settings have one separated renderer each", () => {
  assert.equal((customerProfile.match(/function custProfile\s*\(/g) || []).length, 1);
  assert.equal((customerProfile.match(/function custAccountSettings\s*\(/g) || []).length, 1);
  assert.doesNotMatch(customerProfile, /function custSettings\s*\(/);

  const profileMarkup = customerProfile.slice(
    customerProfile.indexOf("function custProfile"),
    customerProfile.indexOf("function custAccountSettings")
  );
  const securityMarkup = customerProfile.slice(
    customerProfile.indexOf("function custAccountSettings"),
    customerProfile.indexOf("async function saveCustomerProfile")
  );

  assert.match(profileMarkup, /Profile Photo[\s\S]*Full Name[\s\S]*Email Address[\s\S]*Phone Number[\s\S]*Complete Address/);
  assert.match(profileMarkup, /customer-account-card[\s\S]*customer-account-role/);
  assert.doesNotMatch(profileMarkup, /Current Password|Quick Actions|View My Bookings|Open AI Helper/);
  assert.match(securityMarkup, /Current Password[\s\S]*New Password[\s\S]*Confirm New Password[\s\S]*Update Password/);
  assert.doesNotMatch(securityMarkup, /Profile Photo|Full Name|Email Address|Quick Actions/);
});

test("3. Customer navigation uses Profile and Account Settings without a generic Settings page", () => {
  assert.match(customerNavigation, /profile:\s*\{[^}]*title:\s*'My Profile'/);
  assert.match(customerNavigation, /'account-settings':\s*\{[^}]*title:\s*'Account Settings'/);
  assert.match(customerNavigation, /profile:\s*custProfile/);
  assert.match(customerNavigation, /'account-settings':\s*custAccountSettings/);
  assert.doesNotMatch(customerNavigation, /settings:\s*custSettings/);
  assert.match(customerHtml, /id="cnav-profile"[\s\S]*My Profile/);
  assert.match(customerHtml, /id="cnav-account-settings"[\s\S]*Account Settings/);
});

test("4. Booking cards retain filters and actions while using a compact scan hierarchy", () => {
  for (const label of ["Packages", "Services", "Rentals", "Upcoming", "Partial / Unpaid", "Completed", "Cancelled"]) {
    assert.match(customerBookings, new RegExp(`>${label.replace("/", "\\/")}<`));
  }
  assert.match(customerBookings, /customer-booking-card-header/);
  assert.match(customerBookings, /customer-booking-facts/);
  assert.match(customerBookings, /customer-booking-financials/);
  assert.match(customerBookings, /View Details[\s\S]*Receipt/);
  assert.match(customerBookings, /Cancel Booking/);
  assert.match(customerBookings, /Includes \$\{selectionCount\} selection/);
  assert.match(customerBookings, /components\.slice\(0, 2\)/);
});

test("5. Back-office account menu and pages support all management roles without role editing", () => {
  assert.match(adminHtml, /admin-profile-menu-summary/);
  assert.match(adminHtml, /data-page-target="account-profile"[\s\S]*My Profile/);
  assert.match(adminHtml, /data-page-target="account-settings"[\s\S]*Account Settings/);
  assert.match(adminHtml, /<input[^>]*id="adminAccountThemeToggle"[^>]*role="switch"[^>]*aria-label="Dark Mode"/);
  assert.match(adminHtml, /id="logoutBtn"[\s\S]*Logout/);
  assert.match(adminHtml, /id="page-account-profile"/);
  assert.match(adminHtml, /id="page-account-settings"/);
  assert.match(adminHtml, /id="adminAccountRole"[^>]*readonly/);
  assert.doesNotMatch(adminHtml, /name="role"/);

  assert.match(adminSession, /phone:[\s\S]*address:[\s\S]*profile_image:/);
  assert.match(adminAccount, /apiFetch\("\/api\/profile\/me"/);
  assert.match(adminAccount, /fetchJson\("\/api\/change-password"/);
  assert.doesNotMatch(adminAccount, /customer_id|user_id\s*:|role\s*:/);
  assert.match(adminAccount, /appState\.adminUser/);
});

test("6. revised account, dashboard, dropdown, booking, and password layouts are responsive and CSP-safe", () => {
  assert.match(customerCss, /customer-dashboard-stats[^{]*\{[^}]*grid-template-columns:\s*repeat\(2/);
  assert.match(customerCss, /customer-booking-card-header/);
  assert.match(customerCss, /customer-account-settings-layout/);
  assert.match(customerCss, /customer-password-wrap\s+\.eye-btn[\s\S]*position:\s*absolute/);
  assert.match(customerCss, /@media\s*\(max-width:\s*700px\)[\s\S]*customer-booking-actions[\s\S]*grid-template-columns:\s*1fr/);
  assert.match(adminCss, /admin-account-grid/);
  assert.match(adminCss, /admin-account-password-field[\s\S]*position:\s*relative/);
  assert.match(adminCss, /@media\s*\(max-width:\s*720px\)[\s\S]*admin-account-grid[\s\S]*grid-template-columns:\s*1fr/);

  for (const source of [customerHtml, customerProfile, customerBookings, adminHtml, adminAccount]) {
    assert.doesNotMatch(source, /\son(?:click|change|submit)=/i);
    assert.doesNotMatch(source, /\sstyle=/i);
  }
});

function createAdminAccountRuntime({ fetchImpl, fetchJsonImpl } = {}) {
  const elements = new Map();
  const createElement = () => {
    const classes = new Set();
    return {
      value: "",
      textContent: "",
      innerHTML: "",
      disabled: false,
      files: [],
      dataset: {},
      children: [],
      classList: {
        add(...names) { names.forEach(name => classes.add(name)); },
        remove(...names) { names.forEach(name => classes.delete(name)); },
        toggle(name, force) {
          if (force === true) classes.add(name);
          else if (force === false) classes.delete(name);
          else if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        },
        contains(name) { return classes.has(name); }
      },
      replaceChildren() { this.children = []; this.textContent = ""; },
      appendChild(child) { this.children.push(child); },
      setAttribute(name, value) { this[name] = String(value); },
      getAttribute(name) { return this[name] ?? null; },
      removeAttribute(name) { delete this[name]; },
      querySelector(selector) {
        if (selector === '.material-symbols-rounded') return this.icon || null;
        if (selector === 'button[type="submit"]') return this.submitButton || null;
        return null;
      },
      addEventListener() {},
      click() {},
      focus() {}
    };
  };
  const get = id => {
    if (!elements.has(id)) elements.set(id, createElement());
    return elements.get(id);
  };
  const context = vm.createContext({
    console,
    FormData,
    FileReader: class {},
    document: {
      documentElement: { dataset: { theme: "dark" } },
      getElementById: get,
      createElement
    },
    appState: {
      adminUser: {
        id: 7,
        full_name: "Operations Owner",
        email: "owner@example.test",
        phone: "09170000000",
        address: "PartyShop Office",
        profile_image: "",
        role: "owner"
      }
    },
    managementRoleLabel: role => ({ owner: "Owner", admin: "System Administrator", staff: "Staff" })[role] || role,
    setText(id, value) { get(id).textContent = String(value); },
    $: selector => selector.startsWith("#") ? get(selector.slice(1)) : null,
    $all: () => [],
    showToast() {},
    applyTheme() {},
    setAdminSession(user) { context.appState.adminUser = user; return user; },
    clearAdminSession() {},
    resetAdminAppState() {},
    resetAdminLoginForm() {},
    showAdminLoginScreen() {},
    fetch: fetchImpl || (async () => { throw new Error("Unexpected fetch"); }),
    apiFetch: fetchImpl || (async () => { throw new Error("Unexpected apiFetch"); }),
    fetchJson: fetchJsonImpl || (async () => { throw new Error("Unexpected fetchJson"); })
  });
  vm.runInContext(adminAccount, context, { filename: "public/js/admin/features/ops-account.js" });
  return { context, elements, get };
}

test("7. back-office account pages render session-derived identity and a read-only role", () => {
  const runtime = createAdminAccountRuntime();
  vm.runInContext("renderAdminAccountPages()", runtime.context);
  assert.equal(runtime.get("adminAccountName").value, "Operations Owner");
  assert.equal(runtime.get("adminAccountEmail").value, "owner@example.test");
  assert.equal(runtime.get("adminAccountRole").value, "Owner");
  assert.equal(runtime.get("adminMenuRole").textContent, "Owner");
});

test("8. back-office profile and password requests use ID-free authenticated routes", async () => {
  const requests = [];
  const runtime = createAdminAccountRuntime({
    fetchImpl: async (url, options) => {
      requests.push({ kind: "profile", url, options });
      return {
        ok: true,
        async json() {
          return {
            user: {
              id: 7,
              full_name: "Updated Owner",
              email: "updated@example.test",
              phone: "09171111111",
              address: "Updated Office",
              profile_image: "",
              role: "owner"
            }
          };
        }
      };
    },
    fetchJsonImpl: async (url, options) => {
      requests.push({ kind: "password", url, options });
      return { message: "Password updated" };
    }
  });
  runtime.get("adminAccountName").value = "Updated Owner";
  runtime.get("adminAccountEmail").value = "updated@example.test";
  runtime.get("adminAccountPhone").value = "09171111111";
  runtime.get("adminAccountAddress").value = "Updated Office";
  runtime.get("adminAccountPhotoInput").files = [];
  const profileForm = runtime.get("adminAccountProfileForm");
  profileForm.submitButton = runtime.get("adminProfileSubmit");

  await vm.runInContext("saveAdminAccountProfile", runtime.context)({
    preventDefault() {},
    currentTarget: profileForm
  });
  assert.equal(requests[0].url, "/api/profile/me");
  assert.equal(requests[0].options.method, "PUT");
  assert.equal(requests[0].options.body.get("full_name"), "Updated Owner");
  assert.equal(requests[0].options.body.has("user_id"), false);
  assert.equal(requests[0].options.body.has("role"), false);

  runtime.get("adminCurrentPassword").value = "current-password";
  runtime.get("adminNewPassword").value = "new-password-123";
  runtime.get("adminConfirmPassword").value = "new-password-123";
  await vm.runInContext("saveAdminAccountPassword", runtime.context)({ preventDefault() {} });
  assert.equal(requests[1].url, "/api/change-password");
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    currentPassword: "current-password",
    newPassword: "new-password-123",
    confirmPassword: "new-password-123"
  });
});
