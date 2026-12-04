const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const preload = read("public/js/customer/core/preload.js");
const tour = read("public/js/customer/features/dashboard-tour.js");
const markup = read("public/index.html");
const actions = read("public/js/customer/core/actions.js");
const css = read("public/css/style.css");

function themeRuntime(initialTheme, { throws = false } = {}) {
  const stored = new Map(initialTheme ? [["customerTheme", initialTheme]] : []);
  const attributes = new Map();
  const icon = { textContent: "" };
  const button = {
    attributes: new Map(),
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
    querySelector(selector) {
      if (selector === "[data-public-theme-icon]") return icon;
      return null;
    }
  };
  const context = vm.createContext({
    document: {
      readyState: "complete",
      documentElement: {
        setAttribute(name, value) { attributes.set(name, String(value)); },
        getAttribute(name) { return attributes.get(name) || null; }
      },
      querySelectorAll(selector) {
        return selector === "[data-public-theme-toggle]" ? [button] : [];
      },
      addEventListener() {}
    },
    localStorage: {
      getItem(key) {
        if (throws) throw new Error("blocked");
        return stored.get(key) || null;
      },
      setItem(key, value) {
        if (throws) throw new Error("blocked");
        stored.set(key, String(value));
      }
    }
  });
  vm.runInContext(preload, context, { filename: "preload.js" });
  return { context, stored, attributes, button, icon };
}

test("landing theme is applied before CSS, persists through the shared preference, and survives blocked storage", () => {
  const dark = themeRuntime("dark");
  assert.equal(dark.attributes.get("data-theme"), "dark");
  assert.equal(dark.icon.textContent, "light_mode");
  assert.equal(dark.button.attributes.get("aria-label"), "Switch to Light Mode");
  assert.equal(dark.button.attributes.get("title"), "Switch to Light Mode");
  vm.runInContext('PartyShopTheme.apply("light", { persist: true })', dark.context);
  assert.equal(dark.stored.get("customerTheme"), "light");
  assert.equal(dark.attributes.get("data-theme"), "light");

  const blocked = themeRuntime("dark", { throws: true });
  assert.equal(blocked.attributes.get("data-theme"), "light");
  assert.doesNotThrow(() => vm.runInContext('PartyShopTheme.toggle()', blocked.context));
  assert.equal(blocked.attributes.get("data-theme"), "dark");

  assert.ok(markup.indexOf("./js/customer/core/preload.js") < markup.indexOf("./css/style.css"));
  assert.match(markup, /data-public-theme-toggle[^>]*data-csp-click="togglePublicTheme"/);
  const navActions = markup.match(/<div class="lp-nav-actions">([\s\S]*?)<\/div>/)?.[1] || "";
  assert.ok(navActions.indexOf("Log In") < navActions.indexOf("Sign Up"));
  assert.ok(navActions.indexOf("Sign Up") < navActions.indexOf("data-public-theme-toggle"));
  assert.doesNotMatch(navActions, /data-public-theme-label|>\s*(?:Light|Dark)\s*</);
  assert.match(actions, /togglePublicTheme:/);
  assert.match(css, /#view-guest \.lp-theme-toggle\s*\{[\s\S]*?border-radius:\s*50%/);
  assert.match(css, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\) 44px/);
});

function classList(initial = []) {
  const values = new Set(initial);
  return {
    contains(value) { return values.has(value); },
    add(value) { values.add(value); },
    remove(value) { values.delete(value); },
    toggle(value, force) {
      if (force === false) values.delete(value);
      else values.add(value);
    }
  };
}

function tourRuntime(sessionValues, customerId = 41) {
  const handlers = {};
  const view = { classList: classList(["active", "is-home-page"]) };
  const welcome = { classList: classList(), setAttribute() {} };
  const welcomeStart = { addEventListener(type, fn) { handlers[`start:${type}`] = fn; } };
  const welcomeSkip = { addEventListener(type, fn) { handlers[`skip:${type}`] = fn; } };
  const byId = new Map([
    ["view-customer", view],
    ["customer-tour-welcome", welcome],
    ["customer-tour-start", welcomeStart],
    ["customer-tour-welcome-skip", welcomeSkip]
  ]);
  let welcomeCount = 0;
  const context = vm.createContext({
    getLoggedInCustomer: () => ({ id: customerId }),
    activateCustomerDialog(element) {
      welcomeCount += 1;
      element.classList.add("open");
    },
    deactivateCustomerDialog(element) { element.classList.remove("open"); },
    document: {
      readyState: "complete",
      body: { classList: classList() },
      documentElement: { clientWidth: 1200 },
      activeElement: null,
      getElementById(id) { return byId.get(id) || null; },
      querySelector(selector) {
        if (selector === '[data-tour="service-calendar"]') return { hidden: false };
        return null;
      },
      addEventListener() {}
    },
    window: {
      innerHeight: 800,
      matchMedia: () => ({ matches: true }),
      setTimeout(fn) { fn(); return 1; },
      clearTimeout() {},
      addEventListener() {},
      requestAnimationFrame(fn) { fn(); return 1; },
      cancelAnimationFrame() {}
    },
    localStorage: {
      getItem() { throw new Error("blocked"); },
      setItem() { throw new Error("blocked"); }
    },
    sessionStorage: {
      getItem(key) { return sessionValues.get(key) || null; },
      setItem(key, value) { sessionValues.set(key, String(value)); }
    }
  });
  vm.runInContext(tour, context, { filename: "dashboard-tour.js" });
  return { context, handlers, getWelcomeCount: () => welcomeCount };
}

test("tour skip persists per customer in session storage when local storage is blocked", () => {
  const sessionValues = new Map();
  const firstPage = tourRuntime(sessionValues, 41);
  firstPage.context.CustomerDashboardTour.onDashboardRendered();
  assert.equal(firstPage.getWelcomeCount(), 1);
  firstPage.handlers["skip:click"]();
  assert.equal(sessionValues.get("yus_customer_dashboard_tour_41"), "skipped");

  const reloadedPage = tourRuntime(sessionValues, 41);
  reloadedPage.context.CustomerDashboardTour.onDashboardRendered();
  assert.equal(reloadedPage.getWelcomeCount(), 0);

  const otherCustomer = tourRuntime(sessionValues, 42);
  otherCustomer.context.CustomerDashboardTour.onDashboardRendered();
  assert.equal(otherCustomer.getWelcomeCount(), 1);
  assert.doesNotMatch(tour, /removeItem\(/);
});
