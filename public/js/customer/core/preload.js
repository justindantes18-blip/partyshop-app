(() => {
  "use strict";

  const STORAGE_KEY = "customerTheme";
  const normalize = value => value === "dark" ? "dark" : "light";

  function read() {
    try {
      return normalize(globalThis.localStorage?.getItem(STORAGE_KEY));
    } catch {
      return "light";
    }
  }

  function syncControls(mode) {
    const dark = normalize(mode) === "dark";
    document.querySelectorAll?.("[data-customer-theme-toggle]").forEach(toggle => {
      toggle.checked = dark;
    });
    document.querySelectorAll?.("[data-public-theme-toggle]").forEach(button => {
      const nextLabel = dark ? "Switch to Light Mode" : "Switch to Dark Mode";
      button.setAttribute("aria-label", nextLabel);
      button.setAttribute("title", nextLabel);
      button.setAttribute("aria-pressed", String(dark));
      const icon = button.querySelector?.("[data-public-theme-icon]");
      if (icon) icon.textContent = dark ? "light_mode" : "dark_mode";
    });
  }

  function apply(value, { persist = false } = {}) {
    const mode = normalize(value);
    document.documentElement.setAttribute("data-theme", mode);
    if (persist) {
      try {
        globalThis.localStorage?.setItem(STORAGE_KEY, mode);
      } catch {
      }
    }
    syncControls(mode);
    return mode;
  }

  function toggle({ persist = true } = {}) {
    const current = normalize(document.documentElement.getAttribute("data-theme"));
    return apply(current === "dark" ? "light" : "dark", { persist });
  }

  globalThis.PartyShopTheme = Object.freeze({ read, apply, toggle, syncControls });

  const initialTheme = read();
  document.documentElement.setAttribute("data-theme", initialTheme);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => syncControls(initialTheme), { once: true });
  } else {
    syncControls(initialTheme);
  }
})();
