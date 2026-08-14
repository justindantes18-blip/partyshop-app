(() => {
  const theme = localStorage.getItem("customerTheme") || "light";
  document.documentElement.setAttribute("data-theme", theme === "dark" ? "dark" : "light");
})();
