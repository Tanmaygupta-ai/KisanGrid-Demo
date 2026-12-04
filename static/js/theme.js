(() => {
  const storageKey = "kisanmitra-theme";
  const root = document.documentElement;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const motion = window.kisanmitraMotion ??= {};
  let activeTheme = null;
  let fallbackTimer = null;
  let queuedButton = null;

  function savedTheme() {
    try {
      return localStorage.getItem(storageKey) === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  }

  function nextTheme() {
    return root.dataset.theme === "dark" ? "light" : "dark";
  }

  function updateButton(button) {
    const label = `Switch to ${nextTheme()} theme`;
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  function applyTheme(theme) {
    root.dataset.theme = theme;
    themeColor.content = theme === "dark" ? "#111812" : "#fbfbf5";
  }

  function commitTheme(button, theme) {
    applyTheme(theme);
    updateButton(button);
    try {
      localStorage.setItem(storageKey, theme);
    } catch {
      // The selected theme remains active for this page when storage is unavailable.
    }
  }

  function milliseconds(value, fallback) {
    const time = Number.parseFloat(value);
    if (!Number.isFinite(time)) return fallback;
    return value.endsWith("ms") ? time : time * 1000;
  }

  function clearFallback() {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
    delete root.dataset.themeFallback;
  }

  function cancelTheme() {
    if (activeTheme) {
      const effect = activeTheme;
      activeTheme = null;
      effect.commit();
      effect.transition.skipTransition();
      delete root.dataset.themeTransition;
    }
    clearFallback();
    if (queuedButton) {
      commitTheme(queuedButton, nextTheme());
      queuedButton = null;
    }
  }

  function runQueuedTheme() {
    if (!queuedButton) return;
    const button = queuedButton;
    queuedButton = null;
    switchTheme(button);
  }

  function fadeTheme(commit, styles) {
    root.dataset.themeFallback = "";
    commit();
    const duration = milliseconds(styles.getPropertyValue("--motion-panel").trim(), 260);
    fallbackTimer = setTimeout(() => {
      clearFallback();
      runQueuedTheme();
    }, duration + 40);
  }

  function revealTheme(button, theme, commit, styles) {
    const { left, top, width, height } = button.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    const radius = Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)));
    const clips = [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`];
    const revealingDark = theme === "dark";
    const duration = milliseconds(styles.getPropertyValue("--motion-theme").trim(), 640);
    const easing = styles.getPropertyValue("--motion-ease").trim() || "cubic-bezier(.22, 1, .36, 1)";

    root.dataset.themeTransition = theme;
    let transition;
    try {
      transition = document.startViewTransition(commit);
    } catch {
      delete root.dataset.themeTransition;
      fadeTheme(commit, styles);
      return;
    }

    const effect = { transition, commit };
    activeTheme = effect;
    transition.ready.then(() => {
      if (activeTheme !== effect) return;
      root.animate({ clipPath: revealingDark ? clips : clips.reverse() }, {
        duration,
        easing,
        fill: "both",
        pseudoElement: revealingDark ? "::view-transition-new(root)" : "::view-transition-old(root)",
      });
    }).catch(() => {
      if (activeTheme === effect) transition.skipTransition();
    });
    Promise.allSettled([transition.finished, transition.updateCallbackDone]).then(() => {
      if (activeTheme !== effect) return;
      activeTheme = null;
      delete root.dataset.themeTransition;
      runQueuedTheme();
    });
  }

  function switchTheme(button) {
    if (activeTheme || fallbackTimer !== null) {
      queuedButton = queuedButton ? null : button;
      return;
    }
    motion.cancelRoute?.();
    const theme = nextTheme();
    let committed = false;
    const commit = () => {
      if (committed) return;
      committed = true;
      commitTheme(button, theme);
    };

    if (reducedMotion.matches) {
      commit();
      return;
    }
    const styles = getComputedStyle(root);
    if (typeof document.startViewTransition === "function" && typeof KeyframeEffect !== "undefined"
        && "pseudoElement" in KeyframeEffect.prototype && typeof root.animate === "function") {
      revealTheme(button, theme, commit, styles);
    } else fadeTheme(commit, styles);
  }

  applyTheme(savedTheme());
  motion.cancelTheme = cancelTheme;
  reducedMotion.addEventListener("change", ({ matches }) => {
    if (matches) cancelTheme();
  });

  document.addEventListener("DOMContentLoaded", () => {
    const button = document.querySelector("#theme-toggle");
    updateButton(button);
    button.addEventListener("click", () => switchTheme(button));
  });
})();
