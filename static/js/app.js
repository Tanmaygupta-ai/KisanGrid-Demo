const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
})[char]);
const title = (value) => String(value ?? "").replace(/\b\w/g, (letter) => letter.toUpperCase());
const number = (value, digits = 1) => value == null ? "N/A" : Number(value).toLocaleString(undefined, { maximumFractionDigits: digits });
const withUnit = (value, unit, digits = 1) => value == null ? "N/A" : `${number(value, digits)}${unit}`;
const rupees = (value) => value == null ? "N/A" : `₹${number(value, 0)}`;

let csrfToken;
let csrfRequest;
let authenticatedUser = null;
let sessionReady = false;
let dashboardRequest;
let messageTimer;
let noticeAnimation;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const motion = window.kisanmitraMotion ??= {};

function motionOptions(duration, fallback, easing = "ease") {
  const properties = getComputedStyle(document.documentElement);
  const time = properties.getPropertyValue(`--motion-${duration}`).trim();
  return {
    duration: Number.parseFloat(time) * (time.endsWith("ms") ? 1 : 1000) || fallback,
    easing: properties.getPropertyValue(`--motion-${easing}`).trim() || "cubic-bezier(.22, 1, .36, 1)",
    fill: "both",
  };
}

async function api(url, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = { "Content-Type": "application/json", ...options.headers };
  if (csrfToken && !["GET", "HEAD", "OPTIONS"].includes(method)) headers["X-CSRF-Token"] = csrfToken;
  const response = await fetch(url, { ...options, method, headers, credentials: "same-origin" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || payload.detail || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return payload.data ?? payload;
}

function ensureCsrfToken() {
  if (csrfToken) return Promise.resolve();
  csrfRequest ??= api("/api/auth/csrf")
    .then((data) => { csrfToken = data.csrf_token; })
    .finally(() => { csrfRequest = null; });
  return csrfRequest;
}

function message(text, isError = false) {
  const element = $("#message");
  clearTimeout(messageTimer);
  noticeAnimation?.cancel();
  element.dataset.status = isError ? "error" : "success";
  element.textContent = text;
  element.classList.remove("hidden");
  if (!reducedMotion.matches && element.animate) {
    noticeAnimation = element.animate([
      { opacity: 0, transform: "translateY(9px) scale(.985)" },
      { opacity: 1, transform: "none" },
    ], motionOptions("component", 220));
  }
  if (!isError) messageTimer = setTimeout(() => clearMessage(true), 6000);
}

function clearMessage(animate = false) {
  clearTimeout(messageTimer);
  const element = $("#message");
  noticeAnimation?.cancel();
  noticeAnimation = null;
  const hide = () => {
    element.classList.add("hidden");
    element.textContent = "";
  };
  if (animate && !element.classList.contains("hidden") && !reducedMotion.matches && element.animate) {
    const animation = element.animate([
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "translateY(7px) scale(.985)" },
    ], motionOptions("micro", 160, "standard"));
    noticeAnimation = animation;
    animation.finished.then(() => {
      if (noticeAnimation !== animation) return;
      hide();
      animation.cancel();
      noticeAnimation = null;
    }, () => {});
  } else hide();
}

const routeLabels = {
  home: "Overview",
  recommend: "Crop recommendations",
  "recommend-detail": "Crop details",
  yield: "Yield prediction",
  weather: "Weather",
  stats: "Statistics",
  login: "Sign in",
  register: "Registration",
  account: "Profile",
  history: "Recommendation history",
};
const routeAliases = { dashboard: "home", profile: "account", statistics: "stats" };
const mobileMenu = matchMedia("(max-width: 880px)");
const sidebar = $("#sidebar");
const menuToggle = $("#menu-toggle");
const menuOverlay = $("#menu-overlay");
const appBody = $(".app-body");
const skipLink = $(".skip-link");
const navIndicator = document.createElement("span");
navIndicator.className = "nav-indicator";
navIndicator.setAttribute("aria-hidden", "true");
sidebar.prepend(navIndicator);
let indicatorAnimation;
let indicatorRect;
let menuOpen = false;
let historyDepth = 0;
let entrySequence = Date.now();
let currentEntry;
let currentRoute;
let currentCrop;
let authHistoryDepth = null;
let authReturnNotice = "";
let routeAnimation;
const entryScroll = new Map();

function routeFromHash() {
  const hash = location.hash.slice(1);
  if (Object.hasOwn(routeLabels, hash)) return hash;
  return Object.hasOwn(routeAliases, hash) ? routeAliases[hash] : "home";
}

function setMenu(open, returnFocus = false) {
  menuOpen = mobileMenu.matches && open;
  if (menuOpen) {
    cancelRouteMotion();
    motion.cancelTheme?.();
  }
  appBody.inert = menuOpen;
  skipLink.inert = menuOpen;
  if (!menuOpen && mobileMenu.matches && (returnFocus || sidebar.contains(document.activeElement))) menuToggle.focus();
  document.body.classList.toggle("menu-open", menuOpen);
  sidebar.inert = mobileMenu.matches && !menuOpen;
  if (menuOpen) {
    sidebar.setAttribute("role", "dialog");
    sidebar.setAttribute("aria-modal", "true");
  } else {
    sidebar.removeAttribute("role");
    sidebar.removeAttribute("aria-modal");
  }
  menuToggle.setAttribute("aria-expanded", String(menuOpen));
  if (menuOpen) {
    updateNavIndicator();
    sidebar.querySelector("[data-close-menu]")?.focus();
  }
}

function updateNavIndicator(animate = false) {
  if (mobileMenu.matches && !menuOpen) return;
  const active = sidebar.querySelector('.nav-link[aria-current="page"]:not(.hidden)');
  const rect = active?.getBoundingClientRect();
  if (!rect?.width || !rect.height) {
    indicatorAnimation?.cancel();
    indicatorRect = null;
    sidebar.classList.remove("has-nav-indicator");
    return;
  }
  const previous = indicatorRect && navIndicator.getBoundingClientRect();
  const sidebarRect = sidebar.getBoundingClientRect();
  const next = {
    top: rect.top - sidebarRect.top + sidebar.scrollTop - sidebar.clientTop,
    left: rect.left - sidebarRect.left - sidebar.clientLeft,
    width: rect.width,
    height: rect.height,
  };
  if (indicatorRect && Object.keys(next).every((key) => Math.abs(indicatorRect[key] - next[key]) < 0.5)) return;
  indicatorAnimation?.cancel();
  Object.entries(next).forEach(([key, value]) => { navIndicator.style[key] = `${value}px`; });
  indicatorRect = next;
  sidebar.classList.add("has-nav-indicator");
  if (!animate || !previous || reducedMotion.matches || !navIndicator.animate) return;
  indicatorAnimation = navIndicator.animate([
    { transform: `translate(${previous.left - rect.left}px, ${previous.top - rect.top}px) scale(${previous.width / rect.width}, ${previous.height / rect.height})` },
    { transform: "none" },
  ], motionOptions("panel", 260));
}

function panelForRoute(route) {
  return $(`#page-${route === "recommend-detail" ? "recommend" : route}`);
}

function cancelRouteMotion() {
  if (!routeAnimation) return;
  const { animations, incoming, layer } = routeAnimation;
  routeAnimation = null;
  animations.forEach((animation) => animation.cancel());
  incoming.classList.remove("motion-route-target");
  layer?.remove();
}

motion.cancelRoute = cancelRouteMotion;

function routeSnapshot(panel, direction) {
  const rect = panel.getBoundingClientRect();
  const visibleTop = Math.max(rect.top, $(".topbar").getBoundingClientRect().bottom, 0);
  if (!rect.width || rect.bottom <= visibleTop || rect.top >= window.innerHeight) return null;
  const layer = document.createElement("div");
  layer.className = "motion-route-layer";
  layer.dataset.direction = direction;
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  Object.assign(layer.style, {
    top: `${visibleTop}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    height: `${window.innerHeight - visibleTop}px`,
  });
  const snapshot = panel.cloneNode(true);
  snapshot.classList.remove("page-panel");
  snapshot.classList.add("motion-route-snapshot");
  snapshot.removeAttribute("id");
  snapshot.removeAttribute("aria-labelledby");
  snapshot.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  snapshot.querySelectorAll('input[type="password"]').forEach((node) => { node.value = ""; });
  const sourceControls = panel.querySelectorAll("select");
  snapshot.querySelectorAll("select").forEach((select, index) => { select.value = sourceControls[index].value; });
  Object.assign(snapshot.style, { top: `${rect.top - visibleTop}px`, width: `${rect.width}px` });
  layer.append(snapshot);
  document.body.append(layer);
  const sourceTables = panel.querySelectorAll(".table-scroll");
  snapshot.querySelectorAll(".table-scroll").forEach((table, index) => { table.scrollLeft = sourceTables[index].scrollLeft; });
  return { layer, snapshot, width: rect.width };
}

function startRouteMotion(incoming, outgoing, direction) {
  const width = outgoing?.width || incoming.getBoundingClientRect().width;
  if (!width) return;
  const { layer, snapshot } = outgoing || {};
  const backwards = direction === "back";
  const fromSidebar = direction === "sidebar";
  const timing = fromSidebar ? motionOptions("component", 220, "standard") : motionOptions("page", 420);
  const travel = fromSidebar ? 10 : Math.min(112, width * .19);
  const startOpacity = fromSidebar ? .86 : backwards ? .82 : .45;
  incoming.classList.add("motion-route-target");
  const animations = [incoming.animate([
    { opacity: startOpacity, transform: `translateX(${backwards ? -travel : travel}px)` },
    { opacity: 1, transform: "none" },
  ], timing)];
  if (snapshot) {
    const exit = backwards
      ? [{ transform: "none" }, { transform: `translateX(${width + 8}px)` }]
      : [{ opacity: 1, transform: "none" }, { opacity: .34, transform: `translateX(${-travel}px)` }];
    animations.push(snapshot.animate(exit, timing));
  }
  const transition = { animations, layer, incoming };
  routeAnimation = transition;
  Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
    if (routeAnimation === transition) cancelRouteMotion();
  });
}

function renderRoute(route, crop, focus, scrollTop) {
  const isDetail = route === "recommend-detail";
  const page = isDetail ? "recommend" : route;
  $$(".page-panel").forEach((panel) => panel.classList.toggle("hidden", panel.id !== `page-${page}`));
  $$(".nav-link[data-page]").forEach((link) => {
    if (link.dataset.page === page) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  $("#current-page-title").textContent = routeLabels[route];
  document.title = `${routeLabels[route]} · KisanGrid`;
  $("#page-back").classList.toggle("hidden", page === "home");
  $("#recommend-form").classList.toggle("hidden", isDetail);
  $("#recommend-results").classList.toggle("hidden", isDetail);
  $("#crop-detail").classList.toggle("hidden", !isDetail);
  if (page === "recommend") {
    $("#recommend-title").textContent = routeLabels[route];
    $("#page-recommend .page-subtitle").classList.toggle("hidden", isDetail);
  }
  if (isDetail) renderCropDetail(crop);
  if (page === "stats") loadStats();
  if (page === "history" && authenticatedUser) loadRecommendationHistory();
  updateNavIndicator(focus);
  if (focus) {
    const heading = $(`#page-${page} h1`);
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    window.scrollTo({ top: scrollTop, behavior: "instant" });
  }
}

function writeRoute(route, crop, method, { entry = ++entrySequence, direction = "forward" } = {}) {
  const changing = route !== currentRoute || crop !== currentCrop;
  const focus = currentRoute != null && changing;
  const animated = focus && !reducedMotion.matches && Element.prototype.animate;
  let outgoing;
  if (focus) {
    if (currentEntry !== entry) entryScroll.set(currentEntry, window.scrollY);
    cancelRouteMotion();
    motion.cancelTheme?.();
    if (animated && direction !== "sidebar") outgoing = routeSnapshot(panelForRoute(currentRoute), direction);
  }
  currentRoute = route;
  currentCrop = crop;
  currentEntry = entry;
  history[method]({
    kisanmitra: true, route, crop, entry, depth: historyDepth, authHistoryDepth: isGuestRoute(route) ? authHistoryDepth : null,
  }, "", `#${route}`);
  if (changing) renderRoute(route, crop, focus, entryScroll.get(entry) || 0);
  if (animated) startRouteMotion(panelForRoute(route), outgoing, direction);
}

function isGuestRoute(route) {
  return route === "login" || route === "register";
}

function navigateTo(route, crop = null, replace = false, { direction = "forward" } = {}) {
  if (!Object.hasOwn(routeLabels, route)) return;
  if (authenticatedUser && isGuestRoute(route)) route = "account";
  setMenu(false);
  if (currentRoute === route && currentCrop === crop) return;
  clearMessage();
  if (!replace) historyDepth += 1;
  writeRoute(route, crop, replace ? "replaceState" : "pushState", { direction });
}

function restoreRoute() {
  const hashRoute = routeFromHash();
  const route = authenticatedUser && isGuestRoute(hashRoute) ? "account" : hashRoute;
  const stored = history.state?.kisanmitra && history.state.route === hashRoute ? history.state : null;
  const crop = route === "recommend-detail" ? stored?.crop ?? null : null;
  const destinationDepth = stored?.depth ?? (currentRoute == null ? 0 : historyDepth + 1);
  const direction = destinationDepth < historyDepth ? "back" : "forward";
  historyDepth = destinationDepth;
  authHistoryDepth = isGuestRoute(route) ? stored?.authHistoryDepth ?? null : null;
  if (route === currentRoute && crop === currentCrop && stored?.entry === currentEntry) return;
  clearMessage();
  setMenu(false);
  writeRoute(route, crop, "replaceState", { entry: stored?.entry, direction });
  if (authReturnNotice) {
    message(authReturnNotice);
    authReturnNotice = "";
  }
}

function goBack() {
  if (historyDepth > 0) history.back();
  else if (currentRoute !== "home") navigateTo("home", null, true, { direction: "back" });
}

document.addEventListener("click", (event) => {
  const control = event.target.closest("[data-page], #page-back, [data-back], [data-close-menu]");
  if (!control || (control.matches("a") && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey))) return;
  event.preventDefault();
  if (control.matches("[data-close-menu]")) setMenu(false, true);
  else if (control.dataset.page) {
    if (currentRoute === "history" && isGuestRoute(control.dataset.page)) authHistoryDepth = historyDepth;
    else if (!isGuestRoute(control.dataset.page) || !isGuestRoute(currentRoute)) authHistoryDepth = null;
    navigateTo(control.dataset.page, null, false, {
      direction: sidebar.contains(control) ? "sidebar" : "forward",
    });
  } else goBack();
});
menuToggle.addEventListener("click", () => setMenu(!menuOpen, menuOpen));
menuOverlay.addEventListener("click", () => setMenu(false, true));
mobileMenu.addEventListener("change", () => {
  setMenu(false);
  updateNavIndicator();
});
const sidebarResize = new ResizeObserver(() => updateNavIndicator());
sidebarResize.observe(sidebar);
sidebar.querySelectorAll(".sidebar-nav").forEach((nav) => sidebarResize.observe(nav));
window.addEventListener("resize", cancelRouteMotion);
reducedMotion.addEventListener("change", () => {
  if (!reducedMotion.matches) return;
  cancelRouteMotion();
  indicatorAnimation?.cancel();
  noticeAnimation?.finish();
});
document.addEventListener("keydown", (event) => {
  if (!menuOpen) return;
  if (event.key === "Escape") setMenu(false, true);
  if (event.key !== "Tab") return;
  const controls = Array.from(sidebar.querySelectorAll("a[href], button:not([disabled])"))
    .filter((control) => control.getClientRects().length);
  const first = controls.at(0);
  const last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
window.addEventListener("popstate", restoreRoute);
window.addEventListener("hashchange", restoreRoute);
history.scrollRestoration = "manual";
skipLink.addEventListener("click", (event) => {
  event.preventDefault();
  const content = $("#main-content");
  content.focus({ preventScroll: true });
  content.scrollIntoView();
});

function setOptions(select, values, placeholder, display = (value) => value, selected = "") {
  select.replaceChildren(new Option(placeholder, ""));
  values.forEach((value) => select.add(new Option(display(value), value)));
  select.value = values.includes(selected) ? selected : "";
  select.disabled = values.length === 0;
}

function bindLocationForm(workflow, fields, { display = (value) => value, update = () => {} } = {}) {
  const form = $(`#${workflow}-form`);
  const selects = fields.map(({ id }) => $(`#${id}`));
  const submit = form.querySelector("[type=submit]");
  const setSubmitState = () => {
    submit.disabled = form.dataset.busy === "true" || Array.from(form.querySelectorAll("select[required]")).some((select) => !select.value);
  };
  let request = 0;

  async function refresh(retain = 0) {
    const sequence = ++request;
    const params = new URLSearchParams({ workflow });
    const selected = selects.slice(0, retain).map((select, index) => {
      if (select.value) params.set(fields[index].parameter, select.value);
      return select.value;
    });
    fields.slice(retain).forEach(({ id, placeholder }) => setOptions($(`#${id}`), [], placeholder, display));
    setSubmitState();
    try {
      const data = await api(`/api/options?${params}`);
      if (sequence !== request) return;
      fields.forEach(({ option, placeholder }, index) => {
        setOptions(selects[index], data[option], placeholder, display, selected[index]);
      });
      update(data, selected);
      setSubmitState();
    } catch (error) {
      if (sequence === request) message(error.message, true);
    }
  }

  selects.slice(0, -1).forEach((select, index) => select.addEventListener("change", () => refresh(index + 1)));
  form.addEventListener("change", setSubmitState);
  refresh();
  return setSubmitState;
}

const locationField = (prefix, parameter) => ({
  parameter, id: `${prefix}-${parameter}`, option: `${parameter}s`, placeholder: `Choose ${parameter}`,
});

const updateRecommendSubmit = bindLocationForm("recommend", ["state", "district", "season"].map((field) => locationField("rec", field)));
let lastYieldState;
const updateYieldSubmit = bindLocationForm("yield", ["state", "district", "season", "crop"].map((field) => locationField("yield", field)), {
  display: title,
  update: (data, [state]) => {
    if (state !== lastYieldState && data.normal_rainfall_mm != null) $("#yield-rainfall").value = Math.round(data.normal_rainfall_mm);
    lastYieldState = state;
    const rainfallScenario = $("#yield-rain-scenario");
    const fertilizerScenario = $("#yield-fertilizer-scenario");
    setOptions(rainfallScenario, data.rainfall_scenarios, "Choose scenario", undefined, rainfallScenario.value || "Theek (normal)");
    setOptions(fertilizerScenario, data.fertilizer_scenarios, "Choose scenario", undefined, fertilizerScenario.value || "Recommended jitna");
  },
});
const updateWeatherSubmit = bindLocationForm("weather", ["state", "season"].map((field) => locationField("weather", field)));

const pendingSkeletons = new WeakMap();
const settlingResults = new WeakMap();

function pending(output, text) {
  clearTimeout(pendingSkeletons.get(output));
  clearTimeout(settlingResults.get(output));
  output.classList.remove("motion-results-ready");
  output.setAttribute("aria-busy", "true");
  output.innerHTML = `<p class="result-card loading" role="status">${esc(text)}</p>`;
  pendingSkeletons.set(output, setTimeout(() => {
    output.innerHTML = `<div class="result-card result-skeleton"><p class="loading" role="status">${esc(text)}</p>
      <span class="result-skeleton-line" aria-hidden="true"></span>
      <span class="result-skeleton-line" aria-hidden="true"></span>
      <span class="result-skeleton-line" aria-hidden="true"></span></div>`;
  }, 130));
}

function finishPending(output, reveal = false) {
  clearTimeout(pendingSkeletons.get(output));
  pendingSkeletons.delete(output);
  output.removeAttribute("aria-busy");
  if (!reveal || reducedMotion.matches || output.closest(".page-panel")?.classList.contains("hidden")) return;
  clearTimeout(settlingResults.get(output));
  output.classList.add("motion-results-ready");
  settlingResults.set(output, setTimeout(() => {
    output.classList.remove("motion-results-ready");
    settlingResults.delete(output);
  }, motionOptions("page", 420).duration + 250));
}

function emptyState(text) {
  return `<p class="result-card empty-state">${esc(text)}</p>`;
}

function resultError(output, error) {
  output.innerHTML = emptyState(error.message);
}

function bindWorkflow(formId, outputId, updateSubmit, loadingText, load) {
  const form = $(`#${formId}`);
  const output = $(`#${outputId}`);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("[type=submit]");
    if (button.disabled) return;
    const startedOnRoute = currentRoute;
    form.dataset.busy = "true";
    updateSubmit();
    clearMessage();
    pending(output, loadingText);
    let resolved = false;
    try {
      await load();
      resolved = true;
    } catch (error) {
      resultError(output, error);
      if (!output.closest(".page-panel").classList.contains("hidden")) message(error.message, true);
    } finally {
      finishPending(output, resolved);
      delete form.dataset.busy;
      updateSubmit();
      if (!menuOpen && currentRoute === startedOnRoute && (document.activeElement === document.body || form.contains(document.activeElement))) {
        const heading = output.querySelector(".result-heading, .empty-state");
        if (heading) {
          heading.tabIndex = -1;
          heading.focus();
        }
      }
    }
  });
}

function table(headers, rows, empty = "No records to show.") {
  const headings = headers.map((heading) => `<th scope="col">${esc(heading)}</th>`).join("");
  const body = rows.length
    ? rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${headers.length}">${esc(empty)}</td></tr>`;
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(headers[0])} data table"><table class="data-table"><thead><tr>${headings}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function metricCards(metrics) {
  return `<div class="metric-grid">${metrics.map(([label, value]) => `<article class="metric-card"><p class="metric-label">${esc(label)}</p><p class="metric-value">${esc(value)}</p></article>`).join("")}</div>`;
}

function resultLead(label, heading, meta = "", action = "") {
  return `<div class="result-lead"><div><p class="result-meta">${esc(label)}</p><h2 class="result-heading">${esc(heading)}</h2>${meta ? `<p>${esc(meta)}</p>` : ""}</div>${action}</div>`;
}

function resultCard(heading, content, level = 3) {
  return `<article class="result-card"><h${level} class="card-title">${esc(heading)}</h${level}>${content}</article>`;
}

function barChart(label, items, format) {
  if (!items.length) return "";
  const max = Math.max(...items.map(([, value]) => Number(value)), 0);
  return `<figure class="bar-chart" aria-label="${esc(label)}"><ul>${items.map(([name, value]) => {
    const size = max ? Math.max(0, Math.min(100, Number(value) / max * 100)) : 0;
    return `<li class="bar-row"><span>${esc(name)}</span><span class="bar-track" aria-hidden="true"><span class="bar-fill" style="width:${size.toFixed(2)}%"></span></span><span class="bar-value">${esc(format(value))}</span></li>`;
  }).join("")}</ul></figure>`;
}

function badge(text) {
  const tone = ["Good", "High", "OK", "Profit"].includes(text) ? "positive"
    : ["Poor", "Low", "Loss"].includes(text) ? "negative"
    : ["Moderate", "Medium"].includes(text) ? "warning" : "neutral";
  return `<span class="badge" data-tone="${tone}">${esc(text)}</span>`;
}

let latestRecommendations;
let recommendationOwner;
let detailRequest = 0;

bindWorkflow("recommend-form", "recommend-results", updateRecommendSubmit, "Finding crops for this location…", async () => {
  const owner = authenticatedUser?.id;
  await ensureCsrfToken();
  const data = await api("/api/predict", { method: "POST", body: JSON.stringify({
    state: $("#rec-state").value, district: $("#rec-district").value, season: $("#rec-season").value,
  }) });
  if (owner && authenticatedUser?.id !== owner) {
    $("#recommend-results").replaceChildren();
    return;
  }
  setRecommendations(data, owner);
});

function setRecommendations(data, owner) {
  latestRecommendations = data;
  recommendationOwner = owner;
  renderRecommendations(data);
}

function renderRecommendations(data) {
  const output = $("#recommend-results");
  const rows = data.recommendations || [];
  if (!rows.length) {
    output.innerHTML = emptyState("No crop records were found for this location and season.");
    return;
  }
  const option = (value) => `<option value="${esc(value)}">${esc(value)}</option>`;
  const filter = (id, label, values) => `<label class="field-label">${label}<select id="${id}"><option value="">All</option>${values.map(option).join("")}</select></label>`;
  const filters = `<div class="result-filters field-grid field-grid--four">
    ${filter("filter-performance", "Performance", ["High", "Medium", "Low"])}
    ${filter("filter-effort", "Effort", [...new Set(rows.map((row) => row.effort))])}
    ${filter("filter-weather", "Weather fit", ["Good", "Moderate", "Poor", "N/A"])}
    <label class="check-label"><input id="filter-profit" type="checkbox"> Only profitable crops</label>
  </div>`;
  const { state, district, season } = data.context;
  output.innerHTML = `${resultLead("Top-ranked crop", data.predicted_crop || rows[0].crop, `${district}, ${state} · ${season}`)}
    <section class="result-card"><h2 class="card-title">Ranked crops</h2>
    <p class="result-meta">Ordered by estimated profit per hectare. The reliability column uses the project's weaker-crop list.</p>
    ${filters}<div id="recommend-table"></div></section>`;

  const performance = $("#filter-performance");
  const effort = $("#filter-effort");
  const weather = $("#filter-weather");
  const profit = $("#filter-profit");
  const draw = () => {
    const filtered = rows.filter((row) => (!performance.value || row.performance === performance.value)
      && (!effort.value || row.effort === effort.value)
      && (!weather.value || row.weather_fit === weather.value)
      && (!profit.checked || row.estimated_profit_inr_ha > 0));
    const bodyRows = filtered.map((row) => [
      `<strong>${esc(row.crop)}</strong>`, badge(row.performance), number(row.predicted_yield_t_ha, 2), esc(row.effort),
      badge(row.weather_fit), badge(row.profit_or_loss), rupees(row.estimated_profit_inr_ha), badge(row.reliability_flag),
      `<button class="table-action" type="button" data-crop="${esc(row.crop)}" aria-label="Details for ${esc(row.crop)}">Details</button>`,
    ]);
    $("#recommend-table").innerHTML = table(
      ["Crop", "Performance", "Yield (t/ha)", "Effort", "Weather fit", "Profit or loss", "Est. ₹/ha", "Reliability", "Action"],
      bodyRows, "No crops match these filters.",
    );
  };
  [performance, effort, weather, profit].forEach((input) => input.addEventListener("change", draw));
  $("#recommend-table").addEventListener("click", (event) => {
    const button = event.target.closest("[data-crop]");
    if (button) navigateTo("recommend-detail", button.dataset.crop);
  });
  draw();
}

function weatherSummary(weather) {
  return weather
    ? `Temperature ${withUnit(weather.temperature_c, " °C")} · Rain ${withUnit(weather.rainfall_mm, " mm", 0)} · Humidity ${withUnit(weather.humidity_pct, "%", 0)}`
    : "Weather data is unavailable for this state and season.";
}

async function renderCropDetail(crop) {
  const detail = $("#crop-detail");
  const request = ++detailRequest;
  const data = latestRecommendations;
  const row = data?.recommendations.find((item) => item.crop === crop);
  if (!row) {
    detail.innerHTML = `<div class="result-card"><p>Run a recommendation to view crop details.</p><p><button class="secondary-button" type="button" data-page="recommend">Go to crop recommendations</button></p></div>`;
    finishPending(detail);
    return;
  }

  const context = data.context;
  const params = new URLSearchParams({ state: context.state, district: context.district, season: context.season, crop });
  pending(detail, "Loading crop details…");
  let resolved = false;
  try {
    const historyData = await api(`/api/crop-history?${params}`);
    if (request !== detailRequest || currentRoute !== "recommend-detail" || latestRecommendations !== data) return;

    const assessment = row.weather_assessment;
    const weather = `<p>${esc(weatherSummary(data.weather))}</p><p>Weather fit ${badge(row.weather_fit)}</p>
      ${assessment ? `<p class="result-meta">Ideal temperature ${esc(assessment.ideal_temperature_c.join("–"))} °C · Minimum rainfall ${number(assessment.minimum_rainfall_mm)} mm</p>` : ""}`;
    const profit = row.estimated_profit_inr_ha;
    const earnings = `<p>Price ${rupees(row.price_inr_quintal)} per quintal · Revenue ${rupees(row.revenue_inr_ha)} · Cost ${rupees(row.cost_inr_ha)}</p>
      <p>${profit == null ? "Earnings estimate unavailable" : `Estimated ${esc(row.profit_or_loss.toLowerCase())} ${rupees(Math.abs(profit))}`}</p>`;
    const historyRows = historyData.history.map((item) => [item.year, number(item.yield_t_ha, 2)]);
    detail.innerHTML = `${resultLead(`${context.district}, ${context.state} · ${context.season}`, crop,
      `${withUnit(row.predicted_yield_t_ha, " t/ha", 2)} · ${row.performance} performance · ${row.effort} effort`,
      '<button id="close-detail" class="secondary-button" type="button" data-back>Close details</button>')}
      <div class="result-grid">${resultCard("Weather suitability", weather)}${resultCard("Estimated earnings per hectare", earnings)}</div>
      ${resultCard("What-if price and land area", `<div class="field-grid field-grid--three">
        <label class="field-label">Price (₹/quintal)<input id="detail-price" type="number" min="0" step="any" required value="${esc(row.price_inr_quintal ?? 0)}"></label>
        <label class="field-label">Land area (hectares)<input id="detail-area" type="number" min="0.1" max="500" step="0.1" required value="1"></label>
        <p id="detail-estimate" class="result-meta" role="status"></p></div>`)}
      ${resultCard("Past district yields", table(["Year", "Yield (t/ha)"], historyRows))}`;

    const price = $("#detail-price");
    const area = $("#detail-area");
    const update = () => {
      const estimate = $("#detail-estimate");
      if (!price.validity.valid || !area.validity.valid) {
        estimate.textContent = "Enter a valid price and land area.";
        return;
      }
      const value = (row.predicted_yield_t_ha * 10 * price.valueAsNumber - (row.cost_inr_ha ?? 0)) * area.valueAsNumber;
      estimate.textContent = `Estimated ${value >= 0 ? "profit" : "loss"} ${rupees(Math.abs(value))}`;
    };
    price.addEventListener("input", update);
    area.addEventListener("input", update);
    update();
    resolved = true;
  } catch (error) {
    if (request === detailRequest) resultError(detail, error);
  } finally {
    if (request === detailRequest) finishPending(detail, resolved);
  }
}

bindWorkflow("yield-form", "yield-results", updateYieldSubmit, "Calculating yield…", async () => {
  const request = {
    state: $("#yield-state").value, district: $("#yield-district").value, season: $("#yield-season").value,
    crop: $("#yield-crop").value, area_hectares: $("#yield-area").valueAsNumber,
    rainfall_mm: $("#yield-rainfall").valueAsNumber, rainfall_scenario: $("#yield-rain-scenario").value,
    fertilizer_scenario: $("#yield-fertilizer-scenario").value,
  };
  renderYield(await api("/api/yield", { method: "POST", body: JSON.stringify(request) }));
});

function renderYield(data) {
  const { context, economics, weather } = data;
  const profit = economics.estimated_profit_or_loss_inr;
  const profitLabel = profit == null ? "Earnings estimate unavailable"
    : `Estimated ${profit >= 0 ? "profit" : "loss"} ${rupees(Math.abs(profit))}`;
  const metrics = metricCards([
    ["Predicted yield", withUnit(data.predicted_yield_quintals_ha, " q/ha")],
    ["Total production", withUnit(data.production_quintals, " q")],
    ["Historical average", withUnit(data.historical_average_quintals_ha, " q/ha")],
    ["Difference vs history", withUnit(data.difference_from_historical_pct, "%")],
  ]);
  const history = data.historical_yield_by_year.map((item) => [item.year, number(item.yield_quintals_ha, 2)]);
  const sensitivity = data.rainfall_sensitivity.map((item) => [number(item.rainfall_mm, 0), number(item.yield_quintals_ha, 2)]);
  const chart = barChart("Base yield by rainfall", data.rainfall_sensitivity.map((item) => [
    withUnit(item.rainfall_mm, " mm", 0), item.yield_quintals_ha,
  ]), (value) => withUnit(value, " q/ha", 2));
  $("#yield-results").innerHTML = `${resultLead(`${title(context.district)}, ${title(context.state)} · ${title(context.season)}`,
    title(context.crop), `Base model yield ${withUnit(data.base_yield_quintals_ha, " q/ha")}`)}
    ${metrics}
    <div class="result-grid">
    ${resultCard("Estimated earnings", `<p>Revenue ${rupees(economics.revenue_inr)} · Cost ${rupees(economics.estimated_cost_inr)}</p>
      <p><strong>${profitLabel}</strong> · Effort ${esc(economics.effort)}</p>
      <p class="result-meta">Rainfall ${esc(data.rainfall_scenario)} · Fertilizer ${esc(data.fertilizer_scenario)}</p>`)}
    ${resultCard("Weather check", `<p>${esc(weatherSummary(weather))}</p><p>Crop fit ${badge(data.weather_assessment?.fit || "N/A")}</p>`)}
    </div>
    <div class="result-grid">
    ${resultCard("Rainfall sensitivity", `<p class="result-meta">Base yield at each rainfall level, before scenario adjustments.</p>${chart}${table(["Rainfall (mm)", "Yield (q/ha)"], sensitivity)}`)}
    ${resultCard("Past district yields", table(["Year", "Yield (q/ha)"], history))}
    </div>`;
}

bindWorkflow("weather-form", "weather-results", updateWeatherSubmit, "Loading historical weather…", async () => {
  const params = new URLSearchParams({ state: $("#weather-state").value, season: $("#weather-season").value });
  renderWeather(await api(`/api/weather?${params}`));
});

function renderWeather(data) {
  const weather = data.weather;
  const metrics = metricCards([
    ["Temperature", withUnit(weather.temperature_c, " °C")],
    ["Season rainfall", withUnit(weather.rainfall_mm, " mm", 0)],
    ["Humidity", withUnit(weather.humidity_pct, "%", 0)],
  ]);
  const weatherRow = (label, item) => [esc(label), withUnit(item.temperature_c, " °C"),
    withUnit(item.rainfall_mm, " mm", 0), withUnit(item.humidity_pct, "%", 0)];
  const fits = data.crop_fits.map((item) => [esc(item.crop), badge(item.fit),
    `${esc(item.ideal_temperature_c.join("–"))} °C`, withUnit(item.minimum_rainfall_mm, " mm")]);
  const seasons = data.season_comparison.map((item) => weatherRow(item.Season, item));
  const states = data.state_comparison.slice(0, 20).map((item) => weatherRow(item.State, item));
  const { Good: good, Moderate: moderate, Poor: poor } = data.fit_counts;
  $("#weather-results").innerHTML = `${resultLead("Historical weather", `${data.state} · ${data.season}`)}
    ${metrics}
    ${resultCard("Crop suitability", `<p class="result-meta">${good} good · ${moderate} moderate · ${poor} poor</p>
      ${table(["Crop", "Fit", "Ideal temperature", "Minimum rain"], fits)}`)}
    <div class="result-grid">
    ${resultCard(`Compare seasons in ${data.state}`, table(["Season", "Temperature", "Rainfall", "Humidity"], seasons))}
    ${resultCard(`Highest rainfall states in ${data.season}`, `<p class="result-meta">Top 20 states</p>${table(["State", "Temperature", "Rainfall", "Humidity"], states)}`)}
    </div>`;
}

function dashboardData() {
  dashboardRequest ??= api("/api/dashboard").catch((error) => {
    dashboardRequest = null;
    throw error;
  });
  return dashboardRequest;
}

async function populateOverview() {
  const metrics = ["crops", "districts", "states", "records"];
  try {
    const data = await dashboardData();
    metrics.forEach((metric) => {
      const element = $(`#overview-${metric}`);
      if (element) element.textContent = number(data.dataset[metric], 0);
    });
  } catch {
    metrics.forEach((metric) => {
      const element = $(`#overview-${metric}`);
      if (element) element.textContent = "N/A";
    });
  }
}

let statsLoading = false;
let statsLoaded = false;

async function loadStats() {
  if (statsLoading || statsLoaded) return;
  const output = $("#stats-results");
  statsLoading = true;
  pending(output, "Loading project statistics…");
  try {
    const data = await dashboardData();
    const dataset = data.dataset;
    const metrics = data.reported_model_metrics;
    const averages = data.average_yield_by_crop.slice(0, 15);
    const counts = data.records_by_crop.slice(0, 15);
    const chart = barChart("Average yield by crop", averages.slice(0, 8).map((row) => [row.crop, row.yield_t_ha]),
      (value) => withUnit(value, " t/ha", 2));
    const countChart = barChart("Crop record counts", counts.slice(0, 8).map((row) => [row.crop, row.records]),
      (value) => number(value, 0));
    const byYear = new Map(data.records_by_year.map((row) => [row.year, row.records]));
    output.innerHTML = `${metricCards([
      ["Records", number(dataset.records, 0)], ["States", dataset.states], ["Districts", dataset.districts], ["Crops", dataset.crops],
    ])}
    ${resultCard("Reported model performance", `<p class="result-meta">Source ${esc(metrics.source)}</p>${metricCards([
      ["Years covered", `${dataset.year_min}–${dataset.year_max}`], ["R²", metrics.r_squared],
      ["Mean absolute error", withUnit(metrics.mean_absolute_error_t_ha, " t/ha", 2)],
      ["Label accuracy", withUnit(metrics.performance_label_accuracy_pct, "%")],
    ])}`, 2)}
    <div class="result-grid">
      ${resultCard("Average yield by crop", `<p class="result-meta">Top 8 shown in the chart, with 15 in the table.</p>${chart}
        ${table(["Crop", "Yield (t/ha)"], averages.map((row) => [esc(row.crop), number(row.yield_t_ha, 2)]))}`, 2)}
      ${resultCard("Most-recorded crops", `<p class="result-meta">Top 8 shown in the chart, with 15 in the table.</p>${countChart}
        ${table(["Crop", "Records"], counts.map((row) => [esc(row.crop), number(row.records, 0)]))}`, 2)}
      ${resultCard("Yield by year", table(["Year", "Average yield (t/ha)", "Records"], data.average_yield_by_year.map(
        (row) => [row.year, number(row.yield_t_ha, 2), number(byYear.get(row.year), 0)],
      )), 2)}
      ${resultCard("Season coverage", table(["Season", "Records"], data.records_by_season.map(
        (row) => [esc(row.season), number(row.records, 0)],
      )), 2)}
      ${resultCard("District coverage by state", table(["State", "Districts"], data.districts_by_state.map(
        (row) => [esc(row.state), number(row.districts, 0)],
      )), 2)}
    </div>`;
    statsLoaded = true;
  } catch (error) {
    resultError(output, error);
  } finally {
    finishPending(output, statsLoaded);
    statsLoading = false;
  }
}

let historyRequest = 0;

function setAuthenticatedUser(user) {
  authenticatedUser = user || null;
  sessionReady = true;
  const signedIn = Boolean(user);
  $$("[data-auth-only]").forEach((element) => element.classList.toggle("hidden", !signedIn));
  $$("[data-guest-only]").forEach((element) => element.classList.toggle("hidden", signedIn));
  updateNavIndicator();

  if (!signedIn) {
    historyRequest += 1;
    $("#history-list").replaceChildren();
    finishPending($("#history-list"));
  }
  if (recommendationOwner && recommendationOwner !== user?.id) {
    latestRecommendations = null;
    recommendationOwner = null;
    $("#recommend-results").replaceChildren();
    $("#crop-detail").replaceChildren();
    if (currentRoute === "recommend-detail") renderCropDetail(null);
  }
  if (!signedIn) return;
  $("#account-welcome").textContent = `Welcome, ${user.name}`;
  $("#account-email").textContent = user.email;
  const profile = $("#profile-form");
  ["name", "state", "district"].forEach((field) => { profile.elements[field].value = user[field] || ""; });
  const avatar = $("#account-avatar");
  if (avatar) avatar.textContent = user.name.trim().slice(0, 1).toUpperCase();
}

async function loadRecommendationHistory() {
  if (!authenticatedUser) return;
  const request = ++historyRequest;
  const list = $("#history-list");
  pending(list, "Loading saved recommendations…");
  let resolved = false;
  try {
    const data = await api("/api/auth/history");
    if (request !== historyRequest) return;
    resolved = true;
    if (!data.history.length) {
      list.innerHTML = `<p class="empty-state">Run a crop recommendation while signed in to save it here.</p><a class="secondary-button" href="#recommend" data-page="recommend">Recommend crops</a>`;
      return;
    }
    list.innerHTML = `<ul class="history-items">${data.history.map((entry) => {
      const context = entry.result.context || entry.input;
      const heading = entry.predicted_crop || "Recommendation";
      const locationLabel = [context.district, context.state].filter(Boolean).join(", ");
      const timestamp = new Date(entry.created_at);
      const date = Number.isNaN(timestamp.valueOf()) ? entry.created_at : timestamp.toLocaleString();
      return `<li class="history-item"><div><h3 class="card-title">${esc(heading)}</h3><p class="result-meta">
        ${esc([locationLabel, context.season, date].filter(Boolean).join(" · "))}</p></div><div class="history-actions">
        <button type="button" class="secondary-button" data-history-view="${esc(entry.id)}" aria-label="View recommendation for ${esc(heading)}">View</button>
        <button type="button" class="table-action" data-history-delete="${esc(entry.id)}" aria-label="Delete saved recommendation for ${esc(heading)}">Delete</button>
        </div></li>`;
    }).join("")}</ul>`;

    list.querySelectorAll("[data-history-view]").forEach((button) => button.addEventListener("click", () => {
      const item = data.history.find((entry) => String(entry.id) === button.dataset.historyView);
      if (!item) return;
      setRecommendations(item.result, authenticatedUser?.id);
      navigateTo("recommend");
      const heading = $("#recommend-results .result-heading");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }));
    list.querySelectorAll("[data-history-delete]").forEach((button) => button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await ensureCsrfToken();
        await api(`/api/auth/history/${encodeURIComponent(button.dataset.historyDelete)}`, { method: "DELETE" });
        await loadRecommendationHistory();
        message("Saved recommendation deleted.");
      } catch (error) {
        button.disabled = false;
        message(error.message, true);
      }
    }));
  } catch (error) {
    if (request !== historyRequest) return;
    if (error.status === 401) setAuthenticatedUser(null);
    else list.textContent = error.message;
  } finally {
    if (request === historyRequest) finishPending(list, resolved);
  }
}

function bindAccountForm(id, submitData) {
  $(`#${id}`).addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("[type=submit]");
    if (button.disabled) return;
    button.disabled = true;
    clearMessage();
    try {
      await ensureCsrfToken();
      await submitData(form, JSON.stringify(Object.fromEntries(new FormData(form))));
    } catch (error) {
      message(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}

function bindGuestForm(formId, endpoint, successText) {
  bindAccountForm(formId, async (form, body) => {
    const data = await api(`/api/auth/${endpoint}`, { method: "POST", body });
    csrfToken = data.csrf_token;
    setAuthenticatedUser(data.user);
    form.reset();
    if (authHistoryDepth != null && authHistoryDepth < historyDepth && isGuestRoute(currentRoute)) {
      authReturnNotice = successText;
      history.go(authHistoryDepth - historyDepth);
      return;
    }
    navigateTo("account", null, true);
    message(successText);
  });
}

bindGuestForm("login-form", "login", "You are signed in.");
bindGuestForm("register-form", "register", "Your account is ready.");

bindAccountForm("profile-form", async (_form, body) => {
  const data = await api("/api/auth/account", { method: "PATCH", body });
  setAuthenticatedUser(data.user);
  message("Account details updated.");
});

bindAccountForm("password-form", async (form, body) => {
  const data = await api("/api/auth/password", { method: "POST", body });
  csrfToken = data.csrf_token;
  form.reset();
  setAuthenticatedUser(data.user);
  message("Password updated. Other active sign-ins have been ended.");
});

$("#logout-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  clearMessage();
  try {
    await ensureCsrfToken();
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    csrfToken = null;
    setAuthenticatedUser(null);
    navigateTo("login", null, true);
    message("You have signed out.");
  } catch (error) {
    message(error.message, true);
  } finally {
    button.disabled = false;
  }
});
$("#refresh-history").addEventListener("click", loadRecommendationHistory);

async function restoreSession() {
  try {
    const data = await api("/api/auth/me");
    if (sessionReady) return;
    setAuthenticatedUser(data.user);
    if (data.user && isGuestRoute(currentRoute)) navigateTo("account", null, true);
    else if (currentRoute === "history" && data.user) loadRecommendationHistory();
  } catch (error) {
    if (!sessionReady) message(error.message, true);
  }
}

setMenu(false);
restoreRoute();
populateOverview();
restoreSession();
