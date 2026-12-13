// Applies the saved theme before the app loads, so there's no flash of the wrong colours.
// Kept as a file (not an inline script) so the Content-Security-Policy can block inline scripts.
(function () {
  var saved = localStorage.getItem("tansen-theme");
  if (saved === "light") {
    document.documentElement.classList.remove("dark");
  } else {
    document.documentElement.classList.add("dark");
  }
})();
