const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const adminHtml = read("public/admin.html");
const adminCss = read("public/css/admin.css");
const adminApp = read("public/js/admin/ops-app.js");
const adminPreload = read("public/js/admin/core/ops-theme-preload.js");
const adminSession = read("public/js/admin/features/ops-session.js");

function createClassList() {
  const values = new Set();
  return {
    toggle(name, force) {
      if (force) values.add(name);
      else values.delete(name);
    },
    contains(name) { return values.has(name); }
  };
}

function createElement() {
  const listeners = new Map();
  const attributes = new Map();
  return {
    value: "",
    checked: false,
    textContent: "",
    dataset: {},
    classList: createClassList(),
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) || null; },
    addEventListener(type, handler) {
      const current = listeners.get(type) || [];
      current.push(handler);
      listeners.set(type, current);
    },
    click() { (listeners.get("click") || []).forEach(handler => handler({ currentTarget: this })); },
    listenerCount(type) { return (listeners.get(type) || []).length; }
  };
}

test("Management login and header theme controls use the existing preference and synchronize every control", () => {
  const loginToggle = createElement();
  const loginIcon = createElement();
  const headerToggle = createElement();
  const headerIcon = createElement();
  const profileToggle = createElement();
  const settingsInput = createElement();
  const darkChoice = createElement();
  darkChoice.dataset.themeChoice = "dark";
  const lightChoice = createElement();
  lightChoice.dataset.themeChoice = "light";
  const elements = new Map([
    ["adminLoginThemeToggle", loginToggle],
    ["adminLoginThemeIcon", loginIcon],
    ["adminHeaderThemeToggle", headerToggle],
    ["adminHeaderThemeIcon", headerIcon],
    ["adminAccountThemeToggle", profileToggle],
    ["settingsThemeInput", settingsInput]
  ]);
  const stored = new Map([["adminTheme", "dark"]]);
  const documentElement = {
    dataset: { theme: "dark" },
    setAttribute(name, value) {
      if (name === "data-theme") this.dataset.theme = String(value);
    }
  };
  const body = {
    dataset: {},
    setAttribute(name, value) {
      if (name === "data-theme") this.dataset.theme = String(value);
    }
  };
  const context = vm.createContext({
    document: { documentElement, body },
    localStorage: {
      getItem(key) { return stored.get(key) || null; },
      setItem(key, value) { stored.set(key, String(value)); }
    },
    appState: { currentPage: "dashboard", data: {} },
    $: selector => elements.get(String(selector).replace(/^#/, "")) || null,
    $all: selector => selector === "[data-theme-choice]" ? [darkChoice, lightChoice] : []
  });
  const start = adminApp.indexOf('const THEME_STORAGE_KEY = "adminTheme";');
  const end = adminApp.indexOf("function resetAdminAppState()", start);
  vm.runInContext(adminApp.slice(start, end), context, { filename: "ops-app-theme.js" });

  vm.runInContext('applyTheme("light")', context);
  assert.equal(documentElement.dataset.theme, "light");
  assert.equal(body.dataset.theme, "light");
  assert.equal(stored.get("adminTheme"), "light");
  assert.equal(profileToggle.checked, false);
  assert.equal(loginIcon.textContent, "dark_mode");
  assert.equal(loginToggle.getAttribute("aria-label"), "Switch to Dark Mode");
  assert.equal(loginToggle.getAttribute("title"), "Switch to Dark Mode");
  assert.equal(headerIcon.textContent, "dark_mode");
  assert.equal(headerToggle.getAttribute("aria-label"), "Switch to Dark Mode");
  assert.equal(headerToggle.getAttribute("title"), "Switch to Dark Mode");
  assert.equal(lightChoice.classList.contains("is-active"), true);

  vm.runInContext("setupAdminThemeToggles(); setupAdminThemeToggles();", context);
  assert.equal(loginToggle.listenerCount("click"), 1);
  assert.equal(headerToggle.listenerCount("click"), 1);
  loginToggle.click();
  assert.equal(documentElement.dataset.theme, "dark");
  assert.equal(profileToggle.checked, true);
  assert.equal(loginIcon.textContent, "light_mode");
  assert.equal(headerIcon.textContent, "light_mode");
  assert.equal(headerToggle.getAttribute("aria-label"), "Switch to Light Mode");
});

test("Management theme preload is early, storage-safe, role-neutral, icon-only, and responsive", () => {
  const attributes = new Map();
  const context = vm.createContext({
    document: { documentElement: { setAttribute(name, value) { attributes.set(name, String(value)); } } },
    localStorage: { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }
  });
  assert.doesNotThrow(() => vm.runInContext(adminPreload, context, { filename: "ops-theme-preload.js" }));
  assert.equal(attributes.get("data-theme"), "dark");

  assert.ok(adminHtml.indexOf("ops-theme-preload.js") < adminHtml.indexOf("admin.css"));
  const authScreen = adminHtml.match(/<section class="admin-auth-screen[\s\S]*?<\/section>/)?.[0] || "";
  const loginToggleMarkup = authScreen.match(/<button[^>]*id="adminLoginThemeToggle"[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(loginToggleMarkup, /id="adminLoginThemeIcon"[^>]*>light_mode<\/span>/);
  assert.doesNotMatch(loginToggleMarkup, />\s*(?:Light Mode|Dark Mode)\s*</);
  assert.ok(authScreen.indexOf("adminLoginThemeToggle") < authScreen.indexOf("admin-auth-layout"));
  assert.ok(authScreen.indexOf("adminLoginThemeToggle") < authScreen.indexOf("adminLoginForm"));
  const topbar = adminHtml.match(/<div class="topbar-actions">([\s\S]*?)<\/header>/)?.[1] || "";
  assert.match(topbar, /id="notifBtn"/);
  assert.match(topbar, /id="adminHeaderThemeToggle"[\s\S]*?id="adminHeaderThemeIcon"/);
  assert.match(topbar, /id="profileBtn"/);
  assert.doesNotMatch(topbar.match(/id="adminHeaderThemeToggle"([\s\S]*?)<\/button>/)?.[1] || "", />\s*(?:Light|Dark)\s*</);
  assert.doesNotMatch(topbar, /adminHeaderThemeToggle[^>]*data-admin-role-only/);
  assert.match(adminHtml, /id="adminAccountThemeToggle"/);
  assert.doesNotMatch(adminSession, /removeItem\(["']adminTheme["']\)/);
  assert.match(adminCss, /\.admin-auth-screen \.admin-login-theme-toggle\s*\{[\s\S]*?position:\s*fixed[\s\S]*?border-radius:\s*50%/);
  assert.match(adminCss, /@media \(max-width: 620px\)[\s\S]*?\.admin-auth-screen \.admin-login-theme-toggle/);
  assert.match(adminCss, /\.admin-header-theme-toggle\s*\{[\s\S]*?border-radius:\s*50%/);
  assert.match(adminCss, /@media \(max-width: 520px\)[\s\S]*?\.topbar \.admin-header-theme-toggle\s*\{[\s\S]*?border-radius:\s*50%/);
  assert.match(adminCss, /html\[data-theme="light"\][\s\S]*?--page-bg:[\s\S]*?--input-bg:[\s\S]*?--placeholder:[\s\S]*?--error-text:/);
  assert.match(adminCss, /\.admin-auth-hero\s*\{[\s\S]*?var\(--hero-glow\)[\s\S]*?var\(--card-bg-strong\)/);
  assert.match(adminCss, /\.admin-auth-card\s*\{[\s\S]*?var\(--card-bg-strong\)/);
  assert.match(adminCss, /\.admin-auth-input-shell\s*\{[\s\S]*?background:\s*var\(--input-bg\)/);
  assert.match(adminCss, /\.admin-auth-form \.admin-auth-control\s*\{[\s\S]*?color:\s*var\(--text\)/);
  assert.match(adminCss, /\.admin-auth-form \.admin-auth-control::placeholder\s*\{[\s\S]*?color:\s*var\(--muted\)/);
  assert.match(adminCss, /\.admin-auth-error\s*\{[\s\S]*?color:\s*var\(--error-text\)/);
  assert.match(adminCss, /\.admin-passkey-login-btn\s*\{[\s\S]*?background:\s*var\(--button-secondary-bg\)[\s\S]*?color:\s*var\(--text\)/);
});
