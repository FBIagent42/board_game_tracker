const siteMenuToggle = document.querySelector("#site-menu-toggle");
const siteSidebar = document.querySelector("#site-sidebar");
const siteSidebarBackdrop = document.querySelector("#site-sidebar-backdrop");
const siteMenuClose = document.querySelector("#site-menu-close");
const sitePages = [
  { label: "Collection", href: "collection.html" },
  { label: "Plays", href: "plays.html" },
];
const currentPage = window.location.pathname.split("/").pop() || "index.html";

function renderSiteLinks(container) {
  for (const page of sitePages) {
    const link = document.createElement("a");
    link.href = page.href;
    link.textContent = page.label;
    if (currentPage === page.href) link.setAttribute("aria-current", "page");
    container.append(link);
  }
}

document.querySelectorAll(".site-nav, .site-sidebar-nav").forEach(renderSiteLinks);

function setSiteSidebarOpen(open, returnFocus = false) {
  siteSidebar.hidden = !open;
  siteSidebarBackdrop.hidden = !open;
  siteMenuToggle.setAttribute("aria-expanded", String(open));
  siteMenuToggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
  if (open) {
    siteSidebar.querySelector("a, button")?.focus();
  } else if (returnFocus) {
    siteMenuToggle.focus();
  }
}

window.closeSiteSidebar = () => setSiteSidebarOpen(false, true);

siteMenuToggle.addEventListener("click", () => {
  setSiteSidebarOpen(siteSidebar.hidden);
});

siteMenuClose.addEventListener("click", () => setSiteSidebarOpen(false, true));
siteSidebarBackdrop.addEventListener("click", () => setSiteSidebarOpen(false, true));

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !siteSidebar.hidden) setSiteSidebarOpen(false, true);
});
