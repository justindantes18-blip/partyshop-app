(() => {
  "use strict";

  const STORAGE_KEY = "adminTheme";
  const normalize = value => value === "light" ? "light" : "dark";

  function read() {
    try {
      return normalize(globalThis.localStorage?.getItem(STORAGE_KEY));
    } catch {
      return "dark";
    }
  }

  function write(value) {
    const theme = normalize(value);
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, theme);
    } catch {
    }
    return theme;
  }

  const initialTheme = read();
  document.documentElement.setAttribute("data-theme", initialTheme);
  globalThis.PartyShopAdminThemeStorage = Object.freeze({ read, write });
})();
