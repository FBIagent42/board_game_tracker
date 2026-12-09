const siteMenuToggle = document.querySelector("#site-menu-toggle");
const siteSidebar = document.querySelector("#site-sidebar");
const siteSidebarBackdrop = document.querySelector("#site-sidebar-backdrop");
const siteMenuClose = document.querySelector("#site-menu-close");
const sitePages = [
  { label: "Collection", href: "collection.html", icon: "collection" },
  { label: "Plays", href: "plays.html", icon: "plays" },
  { label: "Stats", href: "stats.html", icon: "stats" },
];
const currentPage = window.location.pathname.split("/").pop() || "index.html";

function createSidebarIcon(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.classList.add("sidebar-nav-icon");

  const path = (d) => {
    const shape = document.createElementNS(ns, "path");
    shape.setAttribute("d", d);
    icon.append(shape);
  };
  const circle = (cx, cy, r = 1) => {
    const shape = document.createElementNS(ns, "circle");
    shape.setAttribute("cx", cx);
    shape.setAttribute("cy", cy);
    shape.setAttribute("r", r);
    icon.append(shape);
  };

  if (kind === "collection") {
    path("M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z");
  } else if (kind === "plays") {
    path("M6 3.5h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z");
    circle(8, 8); circle(16, 8); circle(12, 12); circle(8, 16); circle(16, 16);
  } else if (kind === "stats") {
    path("M4 20h16M6 16V9m6 7V4m6 12v-5");
  } else if (kind === "players") {
    path("M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM16 4.2a3.5 3.5 0 0 1 0 6.6M17 15h.5a3.5 3.5 0 0 1 3.5 3.5V20");
  } else if (kind === "scorecards") {
    path("M8 5h12M8 12h12M8 19h12");
    circle(4, 5, 0.8); circle(4, 12, 0.8); circle(4, 19, 0.8);
  }
  return icon;
}

function renderSiteLinks(container) {
  for (const page of sitePages) {
    const link = document.createElement("a");
    link.href = page.href;
    if (container.classList.contains("site-sidebar-nav")) link.append(createSidebarIcon(page.icon));
    const label = document.createElement("span");
    label.textContent = page.label;
    link.append(label);
    if (currentPage === page.href) link.setAttribute("aria-current", "page");
    container.append(link);
  }
}

document.querySelectorAll(".site-nav").forEach(renderSiteLinks);
document.querySelectorAll(".site-sidebar-nav").forEach(renderSiteLinks);
document.querySelectorAll("[data-plays-view]").forEach((option) => {
  const iconKind = option.dataset.playsView === "panel-players"
    ? "players"
    : option.dataset.playsView === "panel-scorecards" ? "scorecards" : "plays";
  option.prepend(createSidebarIcon(iconKind));
});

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

siteMenuClose?.addEventListener("click", () => setSiteSidebarOpen(false, true));
siteSidebarBackdrop.addEventListener("click", () => setSiteSidebarOpen(false, true));

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !siteSidebar.hidden) setSiteSidebarOpen(false, true);
});
