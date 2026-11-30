import {
  clamp,
  findAccessibleBothColors,
  findAccessibleSingleColor,
  getHexContrast,
  hexToRgb,
  hsbToRgb,
  parseHexColor,
  rgbToHex,
  rgbToHsb,
} from "./color.js";
import {
  bindOutsideLightDismiss,
  bindPopoverToggle,
  createLruCache,
  enableHorizontalScroll,
  positionAnchoredPopover,
  triggerBlobDownload,
  validateClientUrl,
} from "./ui.js";
import { createAsciiLoader } from "./ascii-loader.js";
import { createLogoEditor } from "./logo-editor.js";

const DEFAULT_DEV_URL = "https://example.com";
const COLOR_HISTORY_KEY = "qr_color_history_v2";
const DEFAULT_SWATCHES = {
  fg: ["#111827", "#312e81", "#1d4ed8", "#6d28d9", "#be123c", "#9a3412", "#166534", "#115e59"],
  bg: ["#ffffff", "#eef2ff", "#eff6ff", "#f5f3ff", "#fff1f2", "#fff7ed", "#f0fdf4", "#f0fdfa"],
};

const appLayout = document.getElementById("app_layout");
const previewPane = document.querySelector(".preview-pane");
const sidebarPane = document.querySelector(".sidebar-pane");
const form = document.getElementById("qr_form");
const urlInput = document.getElementById("url_input");
const pasteUrlBtn = document.getElementById("paste_url_btn");
const clearUrlBtn = document.getElementById("clear_url_btn");
const urlError = document.getElementById("url_error");
const generateBtn = document.getElementById("generate_btn");
const qrStage = document.getElementById("qr_stage");
const qrFrame = document.querySelector(".qr-frame");
const qrEmptyState = document.getElementById("qr_empty_state");
const qrPreviewStage = document.getElementById("qr_preview_stage");
const qrPreviewMask = document.getElementById("qr_preview_mask");
const qrLogoOverlay = document.getElementById("qr_logo_overlay");
const qrAsciiLoader = document.getElementById("qr_ascii_loader");
const qrAsciiMatrix = document.getElementById("qr_ascii_matrix");
const qrResultMeta = document.getElementById("qr_result_meta");
const encodedUrlText = document.getElementById("encoded_url_text");
const copyUrlBtn = document.getElementById("copy_url_btn");
const liveAnnouncer = document.getElementById("live_announcer");
const styleRadios = Array.from(document.querySelectorAll('input[name="qr_style"]'));

const mobileTopbar = document.getElementById("mobile_topbar");
const mobileExportBtn = document.getElementById("mobile_export_btn");
const mobileExportLabel = document.getElementById("mobile_export_label");
const exportPopover = document.getElementById("export_popover");
const exportPngBtn = document.getElementById("export_png_btn");
const exportPngMeta = document.getElementById("export_png_meta");
const exportSvgBtn = document.getElementById("export_svg_btn");
const exportSvgMeta = document.getElementById("export_svg_meta");

const fgColorBar = document.getElementById("fg_color_bar");
const fgSwatchStrip = document.getElementById("fg_swatch_strip");
const fgWheelPickerBtn = document.getElementById("fg_wheel_picker_btn");
const fgSwatchList = document.getElementById("fg_swatch_list");
const bgColorBar = document.getElementById("bg_color_bar");
const bgSwatchStrip = document.getElementById("bg_swatch_strip");
const bgWheelPickerBtn = document.getElementById("bg_wheel_picker_btn");
const bgTransparentSwatchBtn = document.getElementById("bg_transparent_swatch_btn");
const bgSwatchList = document.getElementById("bg_swatch_list");

const contrastSnackbar = document.getElementById("contrast_snackbar");
const contrastSnackbarText = document.getElementById("contrast_snackbar_text");
const contrastFixBtn = document.getElementById("contrast_fix_btn");
const contrastFixPopover = document.getElementById("contrast_fix_popover");
const fixFgColorBtn = document.getElementById("fix_fg_color_btn");
const fixBgColorBtn = document.getElementById("fix_bg_color_btn");
const fixBothColorBtn = document.getElementById("fix_both_color_btn");

const colorPopover = document.getElementById("color_popover");
const colorSheetTitle = document.getElementById("color_sheet_title");
const colorSheetDoneBtn = document.getElementById("color_sheet_done_btn");
const wheelPreviewBar = document.getElementById("wheel_preview_bar");
const popoverHexInput = document.getElementById("popover_hex_input");
const colorSvArea = document.getElementById("color_sv_area");
const colorHueSlider = document.getElementById("color_hue_slider");

const logoInput = document.getElementById("logo_input");
const logoUploadBtn = document.getElementById("logo_upload_btn");
const logoPlaceholderBox = document.getElementById("logo_placeholder_box");
const logoThumbImg = document.getElementById("logo_thumb_img");
const logoBtnLabel = document.getElementById("logo_btn_label");
const logoEditBtn = document.getElementById("logo_edit_btn");
const logoRemoveBtn = document.getElementById("logo_remove_btn");
const logoError = document.getElementById("logo_error");

const mobileTrayClip = document.getElementById("mobile_tray_clip");
const mobileTrayInner = mobileTrayClip ? mobileTrayClip.querySelector(".mobile-tray-inner") : null;
const qrAdvancedTools = document.getElementById("qr_advanced_tools");
const mobileToolbar = document.getElementById("mobile_toolbar");
const mobileToolScroll = document.getElementById("mobile_tool_scroll");
const styleGrid = document.querySelector(".style-grid");
const mobileToolBtns = Array.from(document.querySelectorAll("button.mobile-tool-btn[data-tool]"));
const mobileToolPanels = Array.from(document.querySelectorAll("[data-mobile-tool]"));

const mobileQuery = window.matchMedia("(max-width: 900px)");
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

const qrPreviewCache = createLruCache(24);
const qrExportPngCache = createLruCache(24);
const qrSvgCache = createLruCache(24);

let activeUrl = "";
let activeController = null;
let requestSeq = 0;
let hasEditedUrl = false;
let announceTimer = null;
let pasteHintTimer = null;
let copyResetTimer = null;
let fgHex = "#111827";
let bgHex = "#ffffff";
let bgMode = "filled";
let activeColorTarget = "fg";
const hsbByTarget = {
  fg: { h: 221, s: 56, b: 15 },
  bg: { h: 0, s: 0, b: 100 },
};
let isDraggingSv = false;
let resultObjectUrl = "";
let resultFilename = "qr-code.png";
let activeExportTrigger = null;
let snackbarGlideTimer = null;
let isExporting = false;
let activeLogoDataUrl = "";
let logoRevision = 0;
let lastLogoFile = null;
let lastCropNorm = null;

const asciiLoader = createAsciiLoader({
  qrStage,
  qrAsciiLoader,
  qrAsciiMatrix,
  reducedMotionQuery,
});

const announcePolite = (message, delayMs = 0) => {
  clearTimeout(announceTimer);
  liveAnnouncer.textContent = "";
  if (!message) return;
  announceTimer = setTimeout(() => {
    liveAnnouncer.textContent = message;
  }, delayMs);
};

const getSelectedStyle = () => styleRadios.find((radio) => radio.checked)?.value || "square";

const resolveEffectiveUrl = (fallback = activeUrl) => {
  const currentInput = urlInput.value.trim();
  return currentInput && !validateClientUrl(currentInput) ? currentInput : fallback;
};

const getTargetHex = (target = activeColorTarget) => (target === "bg" ? bgHex : fgHex);

const setTargetHex = (target, hexVal) => {
  if (target === "bg") {
    bgHex = hexVal;
  } else {
    fgHex = hexVal;
  }
};

const getTargetElements = (target = activeColorTarget) =>
  target === "bg"
    ? { bar: bgColorBar, swatchStrip: bgSwatchStrip, swatchList: bgSwatchList }
    : { bar: fgColorBar, swatchStrip: fgSwatchStrip, swatchList: fgSwatchList };

const hidePopoverIfOpen = (popoverEl) => {
  if (popoverEl && popoverEl.matches(":popover-open")) {
    popoverEl.hidePopover();
  }
};

const closeFloatingPopovers = ({ except = null } = {}) => {
  [colorPopover, exportPopover, contrastFixPopover].forEach((popoverEl) => {
    if (popoverEl && popoverEl !== except) {
      hidePopoverIfOpen(popoverEl);
    }
  });
};

const loadColorHistory = () => {
  const empty = { fg: [], bg: [] };
  try {
    const parsed = JSON.parse(localStorage.getItem(COLOR_HISTORY_KEY) || "null");
    ["fg", "bg"].forEach((key) => {
      if (Array.isArray(parsed?.[key])) {
        empty[key] = parsed[key]
          .map((hex) => parseHexColor(hex))
          .filter((hex, idx, arr) => hex && arr.indexOf(hex) === idx)
          .slice(0, 6);
      }
    });
  } catch {
  }
  return empty;
};

const colorHistoryByTarget = loadColorHistory();

const saveColorHistory = () => {
  try {
    localStorage.setItem(COLOR_HISTORY_KEY, JSON.stringify(colorHistoryByTarget));
  } catch {
  }
};

const getDisplaySwatches = (target) => {
  const combined = [...colorHistoryByTarget[target], ...DEFAULT_SWATCHES[target]];
  return combined.filter((hex, idx) => combined.indexOf(hex) === idx);
};

const syncSwatchSelection = (target) => {
  const { swatchList } = getTargetElements(target);
  if (!swatchList) return;
  const isBgTransparent = target === "bg" && bgMode === "transparent";
  if (target === "bg" && bgTransparentSwatchBtn) {
    bgTransparentSwatchBtn.setAttribute("aria-pressed", isBgTransparent ? "true" : "false");
  }
  const currentHex = getTargetHex(target);
  swatchList.querySelectorAll(".color-swatch-btn").forEach((btn) => {
    btn.setAttribute("aria-pressed", !isBgTransparent && btn.dataset.color === currentHex ? "true" : "false");
  });
};

const renderSwatchStrip = (target) => {
  const { swatchList } = getTargetElements(target);
  if (!swatchList) return;
  const currentHex = getTargetHex(target);
  const labelPrefix = target === "bg" ? "Background color" : "QR color";
  const fragment = document.createDocumentFragment();
  getDisplaySwatches(target).forEach((hex) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "color-swatch-btn";
    btn.dataset.color = hex;
    btn.style.setProperty("--swatch-color", hex);
    btn.setAttribute("aria-label", `${labelPrefix} ${hex.toUpperCase()}`);
    btn.setAttribute("aria-pressed", hex === currentHex ? "true" : "false");
    fragment.appendChild(btn);
  });
  swatchList.replaceChildren(fragment);
  syncSwatchSelection(target);
};

const setBgModeState = (nextMode) => {
  bgMode = nextMode === "transparent" ? "transparent" : "filled";
};

const recordColorHistory = (target, rawHex) => {
  const parsed = parseHexColor(rawHex);
  if (!parsed) return;
  if (DEFAULT_SWATCHES[target].includes(parsed)) {
    syncSwatchSelection(target);
    return;
  }
  const existing = colorHistoryByTarget[target];
  if (existing[0] === parsed) {
    syncSwatchSelection(target);
    return;
  }
  colorHistoryByTarget[target] = [parsed, ...existing.filter((item) => item !== parsed)].slice(0, 6);
  saveColorHistory();
  renderSwatchStrip(target);
  const { swatchStrip } = getTargetElements(target);
  if (swatchStrip) {
    swatchStrip.scrollLeft = 0;
  }
};

const positionColorPopover = () => {
  positionAnchoredPopover(colorPopover, getTargetElements(activeColorTarget).bar, {
    align: "start",
    matchAnchorWidth: true,
    minWidth: 260,
    fallbackHeight: 280,
    mobileFullSheetQuery: mobileQuery,
  });
};

const positionContrastFixPopover = () => {
  positionAnchoredPopover(contrastFixPopover, contrastFixBtn, {
    align: "end",
    fallbackWidth: 196,
    fallbackHeight: 136,
  });
};

const positionExportPopover = (triggerEl = activeExportTrigger || mobileExportBtn) => {
  positionAnchoredPopover(exportPopover, triggerEl, {
    align: "end",
    fallbackWidth: Math.min(232, window.innerWidth - 24),
    fallbackHeight: 116,
  });
};

const positionContrastSnackbar = (withGlide = false) => {
  if (!contrastSnackbar || !contrastSnackbar.matches(":popover-open")) return;
  if (withGlide) {
    clearTimeout(snackbarGlideTimer);
    contrastSnackbar.classList.add("is-sheet-glide");
    snackbarGlideTimer = setTimeout(() => {
      contrastSnackbar.classList.remove("is-sheet-glide");
    }, 360);
  }
  if (colorPopover.matches(":popover-open") && mobileQuery.matches) {
    const sheetHeight = colorPopover.offsetHeight || 320;
    contrastSnackbar.style.bottom = `${sheetHeight + 10}px`;
    contrastSnackbar.style.left = `${window.innerWidth / 2}px`;
  } else if (previewPane) {
    const rect = previewPane.getBoundingClientRect();
    contrastSnackbar.style.bottom = `${Math.max(10, window.innerHeight - rect.bottom + 10)}px`;
    contrastSnackbar.style.left = `${rect.left + rect.width / 2}px`;
  }
  if (contrastFixPopover && contrastFixPopover.matches(":popover-open")) {
    positionContrastFixPopover();
  }
};

const promoteSnackbarAboveSheet = () => {
  if (!contrastSnackbar || !contrastSnackbar.matches(":popover-open")) return;
  const computed = getComputedStyle(contrastSnackbar);
  const prevBottom = contrastSnackbar.style.bottom || computed.bottom;
  const prevLeft = contrastSnackbar.style.left || computed.left;
  contrastSnackbar.style.transition = "none";
  contrastSnackbar.hidePopover();
  contrastSnackbar.showPopover();
  contrastSnackbar.style.bottom = prevBottom;
  contrastSnackbar.style.left = prevLeft;
  contrastSnackbar.style.opacity = "1";
  contrastSnackbar.style.transform = "translate(-50%, 0)";
  void contrastSnackbar.offsetHeight;
  contrastSnackbar.style.transition = "";
  contrastSnackbar.style.opacity = "";
  contrastSnackbar.style.transform = "";
  positionContrastSnackbar(true);
};

const syncBackgroundAndContrastUI = () => {
  const isTransparent = bgMode === "transparent";
  const isFocused = appLayout.classList.contains("is-qr-focused");
  syncSwatchSelection("bg");
  if (isTransparent && activeColorTarget === "bg") {
    hidePopoverIfOpen(colorPopover);
  }

  if (qrStage.classList.contains("has-result")) {
    qrFrame.classList.toggle("is-transparent-bg", isTransparent);
    qrFrame.style.backgroundColor = isTransparent ? "" : bgHex;
  }

  if (!contrastSnackbar || !contrastSnackbarText) return;

  if (isTransparent || isFocused) {
    hidePopoverIfOpen(contrastFixPopover);
    hidePopoverIfOpen(contrastSnackbar);
    contrastSnackbar.setAttribute("aria-hidden", "true");
    return;
  }

  const cr = getHexContrast(fgHex, bgHex);
  if (cr < 4.5) {
    contrastSnackbarText.textContent = `Low contrast (${cr.toFixed(1)}:1)`;
    contrastSnackbar.setAttribute("aria-hidden", "false");
    if (!contrastSnackbar.matches(":popover-open")) {
      contrastSnackbar.showPopover();
    }
    positionContrastSnackbar(false);
    requestAnimationFrame(() => positionContrastSnackbar(false));
  } else {
    hidePopoverIfOpen(contrastFixPopover);
    hidePopoverIfOpen(contrastSnackbar);
    contrastSnackbar.setAttribute("aria-hidden", "true");
  }
};

const syncPopoverVisuals = (target = activeColorTarget) => {
  const hsb = hsbByTarget[target];
  const hex = getTargetHex(target);
  if (colorSheetTitle) {
    colorSheetTitle.textContent = target === "bg" ? "Background color" : "QR color";
  }
  wheelPreviewBar.style.backgroundColor = hex;
  popoverHexInput.value = hex.toUpperCase();
  const pureHue = hsbToRgb(hsb.h, 100, 100);
  colorSvArea.style.setProperty("--sv-hue-color", rgbToHex(pureHue.r, pureHue.g, pureHue.b));
  colorSvArea.style.setProperty("--sv-current-color", hex);
  colorSvArea.style.setProperty("--sv-s", String(hsb.s));
  colorSvArea.style.setProperty("--sv-b", String(hsb.b));
  colorSvArea.setAttribute("aria-valuetext", `Saturation ${hsb.s}%, brightness ${hsb.b}%`);
  colorHueSlider.value = String(hsb.h);
};

const syncColorUI = (target = activeColorTarget, source = "picker") => {
  const hsb = hsbByTarget[target];
  const { r, g, b } = hsbToRgb(hsb.h, hsb.s, hsb.b);
  const nextHex = rgbToHex(r, g, b);
  setTargetHex(target, nextHex);

  if (source === "init") {
    renderSwatchStrip(target);
  } else {
    syncSwatchSelection(target);
  }

  if (target === "fg" && qrPreviewStage) {
    qrPreviewStage.style.setProperty("--qr-fg-color", nextHex);
  }
  if (target === activeColorTarget) {
    syncPopoverVisuals(target);
  }
  syncBackgroundAndContrastUI();
};

const buildPreviewCacheKey = (urlStr, style) =>
  `${String(urlStr || "").trim()}|${style}|${logoRevision}`;

const buildExportCacheKey = (urlStr, style, colorHex, bgModeVal, bgColorHex) => {
  const bgKey = bgModeVal === "transparent" ? "transparent" : String(bgColorHex || "#ffffff").toLowerCase();
  return `${String(urlStr || "").trim()}|${style}|${String(colorHex || "#111827").toLowerCase()}|${bgKey}|${logoRevision}`;
};

const linkErrorDescribedBy = (shown) => {
  const errorId = urlInput.dataset.error;
  if (!errorId) return;
  const ids = (urlInput.getAttribute("aria-describedby") || "")
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) {
    urlInput.setAttribute("aria-describedby", ids.join(" "));
  } else {
    urlInput.removeAttribute("aria-describedby");
  }
};

const showValidationError = (message, announce = false) => {
  urlError.textContent = message;
  urlInput.setCustomValidity(message);
  urlInput.classList.add("user-invalid-fallback");
  urlInput.setAttribute("aria-invalid", "true");
  linkErrorDescribedBy(true);
  if (announce) {
    announcePolite(message, 250);
  }
};

const clearValidationError = () => {
  urlError.textContent = "";
  urlInput.setCustomValidity("");
  urlInput.classList.remove("user-invalid-fallback");
  urlInput.setAttribute("aria-invalid", "false");
  linkErrorDescribedBy(false);
  announcePolite("");
};

const syncToolbarRevealMetric = () => {
  if (mobileToolbar) {
    appLayout.style.setProperty("--toolbar-reveal-h", `${mobileToolbar.offsetHeight}px`);
  }
};

const syncQrFocusTransform = (resetBeforeMeasure = false) => {
  if (!qrFrame) return;
  if (resetBeforeMeasure) {
    qrFrame.style.transform = "none";
  }
  const rect = qrFrame.getBoundingClientRect();
  if (resetBeforeMeasure) {
    qrFrame.style.transform = "";
  }
  if (!rect.width || !rect.height) return;
  const targetMax = mobileQuery.matches
    ? Math.min(336, window.innerWidth * 0.84, window.innerHeight * 0.52)
    : Math.min(448, window.innerWidth * 0.78, window.innerHeight * 0.72);
  const scale = clamp(targetMax / rect.width, 1, 1.85);
  const dx = window.innerWidth / 2 - (rect.left + rect.width / 2);
  const dy = window.innerHeight / 2 - (rect.top + rect.height / 2);
  qrFrame.style.setProperty("--focus-dx", `${dx.toFixed(1)}px`);
  qrFrame.style.setProperty("--focus-dy", `${dy.toFixed(1)}px`);
  qrFrame.style.setProperty("--focus-scale", scale.toFixed(4));
};

const syncLayoutInertState = () => {
  const hasQr = appLayout.classList.contains("has-qr");
  const isFocused = appLayout.classList.contains("is-qr-focused");
  if (sidebarPane) {
    sidebarPane.inert = isFocused;
  }
  if (qrAdvancedTools) {
    qrAdvancedTools.inert = !hasQr && !mobileQuery.matches;
  }
  if (mobileTopbar) {
    mobileTopbar.inert = isFocused;
  }
  if (mobileExportBtn) {
    mobileExportBtn.inert = !hasQr || isFocused;
  }
  if (mobileToolbar) {
    mobileToolbar.inert = !hasQr || isFocused;
  }
};

const exitMobileEditingState = () => {
  closeFloatingPopovers();
  appLayout.classList.remove("is-mobile-editing");
  mobileToolBtns.forEach((btn) => btn.setAttribute("aria-pressed", "false"));
};

const scrollMobileToolIntoView = (btn) => {
  if (!mobileToolScroll || !btn) return;
  const btnLeft = btn.offsetLeft;
  const btnRight = btnLeft + btn.offsetWidth;
  const viewLeft = mobileToolScroll.scrollLeft;
  const viewRight = viewLeft + mobileToolScroll.clientWidth;
  if (btnLeft < viewLeft + 16) {
    mobileToolScroll.scrollLeft = Math.max(0, btnLeft - 16);
  } else if (btnRight > viewRight - 16) {
    mobileToolScroll.scrollLeft = btnRight - mobileToolScroll.clientWidth + 16;
  }
};

const animateMobileTray = (mutateFn) => {
  if (!mobileTrayClip || !mobileTrayInner || !mobileQuery.matches || reducedMotionQuery.matches) {
    mutateFn();
    if (mobileTrayClip) {
      mobileTrayClip.style.height = "";
      mobileTrayClip.style.opacity = "";
    }
    return;
  }

  const startHeight = mobileTrayClip.getBoundingClientRect().height;
  const startOpacity = getComputedStyle(mobileTrayClip).opacity;
  const snackbarOpenBefore =
    contrastSnackbar && contrastSnackbar.matches(":popover-open") && !colorPopover.matches(":popover-open");
  const prevPaneBottom = snackbarOpenBefore && previewPane ? previewPane.getBoundingClientRect().bottom : 0;

  mobileTrayClip.style.transition = "none";
  mobileTrayClip.style.height = `${startHeight}px`;
  mobileTrayClip.style.opacity = startOpacity;

  mutateFn();

  const shouldBeOpen =
    !appLayout.classList.contains("has-qr") || appLayout.classList.contains("is-mobile-editing");
  const targetHeight = shouldBeOpen ? mobileTrayInner.offsetHeight : 0;

  void mobileTrayClip.offsetHeight;
  mobileTrayClip.style.transition = "";
  mobileTrayClip.style.height = `${targetHeight}px`;
  mobileTrayClip.style.opacity = shouldBeOpen ? "1" : "0";

  if (snackbarOpenBefore && prevPaneBottom > 0) {
    const nextPaneBottom = prevPaneBottom - (targetHeight - startHeight);
    clearTimeout(snackbarGlideTimer);
    contrastSnackbar.classList.add("is-sheet-glide");
    contrastSnackbar.style.bottom = `${Math.max(10, window.innerHeight - nextPaneBottom + 10)}px`;
    snackbarGlideTimer = setTimeout(() => {
      contrastSnackbar.classList.remove("is-sheet-glide");
    }, 360);
  }
};

const activateMobileTool = (toolName) => {
  if (!toolName) return;
  closeFloatingPopovers();
  animateMobileTray(() => {
    if (appLayout.classList.contains("has-qr")) {
      appLayout.classList.add("is-mobile-editing");
    }
    mobileToolPanels.forEach((panel) => {
      panel.classList.toggle("is-mobile-active", panel.dataset.mobileTool === toolName);
    });
    mobileToolBtns.forEach((btn) => {
      const isSelected = btn.dataset.tool === toolName;
      btn.setAttribute("aria-pressed", isSelected ? "true" : "false");
      if (isSelected) {
        scrollMobileToolIntoView(btn);
      }
    });
  });
};

const toggleMobileTool = (toolName) => {
  if (!toolName) return;
  const isCurrentlyOpen =
    appLayout.classList.contains("is-mobile-editing") &&
    mobileToolPanels.some(
      (panel) => panel.dataset.mobileTool === toolName && panel.classList.contains("is-mobile-active")
    );
  if (isCurrentlyOpen) {
    animateMobileTray(exitMobileEditingState);
    return;
  }
  activateMobileTool(toolName);
};

const parseLogoBoxHeader = (rawHeader) => {
  if (!rawHeader) return null;
  const [posRaw, sizeRaw] = rawHeader.split(",");
  const pos = Number(posRaw);
  const size = Number(sizeRaw);
  if (!Number.isFinite(pos) || !Number.isFinite(size) || size <= 0) return null;
  return { posPct: `${pos}%`, sizePct: `${size}%` };
};

const renderResult = (blob, meta) => {
  if (resultObjectUrl) {
    URL.revokeObjectURL(resultObjectUrl);
    resultObjectUrl = "";
  }
  const nextUrl = URL.createObjectURL(blob);
  resultObjectUrl = nextUrl;
  activeUrl = meta.url;
  qrPreviewStage.style.setProperty("--qr-fg-color", fgHex);
  qrPreviewMask.style.setProperty("--qr-mask-url", `url("${nextUrl}")`);
  qrPreviewStage.setAttribute("aria-label", `QR code for ${meta.url} in ${meta.style} style`);
  if (meta.logoBox && activeLogoDataUrl) {
    qrLogoOverlay.style.setProperty("--logo-box-pos", meta.logoBox.posPct);
    qrLogoOverlay.style.setProperty("--logo-box-size", meta.logoBox.sizePct);
    qrLogoOverlay.src = activeLogoDataUrl;
    qrLogoOverlay.hidden = false;
  } else {
    qrLogoOverlay.src = "";
    qrLogoOverlay.hidden = true;
  }
  qrPreviewStage.hidden = false;
  qrEmptyState.hidden = true;
  const wasGenerated = appLayout.classList.contains("has-qr");
  qrStage.classList.add("has-result");
  if (!wasGenerated) {
    syncToolbarRevealMetric();
    animateMobileTray(() => {
      appLayout.classList.add("has-qr");
      exitMobileEditingState();
    });
    syncLayoutInertState();
  } else {
    appLayout.classList.add("has-qr");
    syncLayoutInertState();
  }
  qrFrame.tabIndex = 0;
  qrFrame.setAttribute("role", "button");
  qrFrame.setAttribute("aria-label", "Toggle centered QR preview");
  qrFrame.setAttribute("aria-pressed", appLayout.classList.contains("is-qr-focused") ? "true" : "false");
  syncBackgroundAndContrastUI();

  encodedUrlText.textContent = meta.url;
  resultFilename = meta.filename || `qr-${meta.style || "code"}.png`;
  qrResultMeta.hidden = false;
  announcePolite(`QR code ready in ${meta.style} style.`);
};

const requestQrGeneration = async (
  rawUrl,
  style,
  focusOnError = false,
  showLoading = true,
  lockGenerateBtn = true
) => {
  if (activeController) {
    activeController.abort();
  }
  const controller = new AbortController();
  activeController = controller;
  const currentSeq = ++requestSeq;
  const cacheKey = buildPreviewCacheKey(rawUrl, style);
  const cached = qrPreviewCache.get(cacheKey);

  if (cached) {
    generateBtn.disabled = false;
    asciiLoader.stop();
    clearValidationError();
    renderResult(cached.blob, cached.meta);
    return;
  }

  if (showLoading) {
    if (lockGenerateBtn) {
      generateBtn.disabled = true;
    }
    asciiLoader.start(style, fgHex);
  }

  try {
    const response = await fetch("/api/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: rawUrl,
        style,
        preview_mask: true,
        has_logo: Boolean(activeLogoDataUrl),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({ ok: false, error: "Unexpected server response." }));
      if (currentSeq !== requestSeq) return;
      showValidationError(errData.error || "Failed to generate QR code.", !focusOnError);
      if (focusOnError) {
        activateMobileTool("link");
        urlInput.focus();
      }
      return;
    }

    const blob = await response.blob();
    if (currentSeq !== requestSeq) return;

    const rawHeaderUrl = response.headers.get("X-QR-Url");
    let resolvedUrl = rawUrl;
    if (rawHeaderUrl) {
      try {
        resolvedUrl = decodeURIComponent(rawHeaderUrl);
      } catch {
        resolvedUrl = rawHeaderUrl;
      }
    }
    const resolvedStyle = response.headers.get("X-QR-Style") || style;
    const resolvedFilename = response.headers.get("X-QR-Filename") || `qr-${resolvedStyle}.png`;
    const logoBox = parseLogoBoxHeader(response.headers.get("X-QR-Logo-Box"));

    clearValidationError();
    const resultMeta = { url: resolvedUrl, style: resolvedStyle, filename: resolvedFilename, logoBox };
    qrPreviewCache.set(cacheKey, { blob, meta: resultMeta });
    const resolvedKey = buildPreviewCacheKey(resolvedUrl, resolvedStyle);
    if (resolvedKey !== cacheKey) {
      qrPreviewCache.set(resolvedKey, { blob, meta: resultMeta });
    }
    renderResult(blob, resultMeta);
  } catch (err) {
    if ((err && err.name === "AbortError") || currentSeq !== requestSeq) return;
    showValidationError("Unable to connect to generator service. Try again.", true);
  } finally {
    if (currentSeq === requestSeq) {
      generateBtn.disabled = false;
      asciiLoader.stop();
    }
  }
};

const applyHexString = (rawHex, target, source) => {
  const parsed = parseHexColor(rawHex);
  if (!parsed) return false;
  const { r, g, b } = hexToRgb(parsed);
  hsbByTarget[target] = rgbToHsb(r, g, b, hsbByTarget[target].h);
  syncColorUI(target, source);
  return true;
};

const applyContrastFix = (mode) => {
  hidePopoverIfOpen(contrastFixPopover);
  if (bgMode === "transparent") return;
  if (mode === "fg") {
    const fixedFg = findAccessibleSingleColor(fgHex, bgHex);
    applyHexString(fixedFg, "fg", "picker", true);
    recordColorHistory("fg", fixedFg);
  } else if (mode === "bg") {
    const fixedBg = findAccessibleSingleColor(bgHex, fgHex);
    applyHexString(fixedBg, "bg", "picker", true);
    recordColorHistory("bg", fixedBg);
  } else if (mode === "both") {
    const nextPair = findAccessibleBothColors(fgHex, bgHex);
    applyHexString(nextPair.bg, "bg", "picker", false);
    applyHexString(nextPair.fg, "fg", "picker", true);
    recordColorHistory("bg", nextPair.bg);
    recordColorHistory("fg", nextPair.fg);
  }
  announcePolite("Contrast adjusted.");
};

const bindSwatchStripEvents = (target) => {
  const { swatchList } = getTargetElements(target);
  if (!swatchList) return;
  swatchList.addEventListener("click", (event) => {
    const btn = event.target.closest(".color-swatch-btn");
    if (!btn || !btn.dataset.color) return;
    if (target === "bg" && bgMode === "transparent") {
      setBgModeState("filled");
    }
    applyHexString(btn.dataset.color, target, "swatch", true);
  });
};

bindSwatchStripEvents("fg");
bindSwatchStripEvents("bg");

if (bgTransparentSwatchBtn) {
  bgTransparentSwatchBtn.addEventListener("click", () => {
    if (bgMode === "transparent") return;
    setBgModeState("transparent");
    syncBackgroundAndContrastUI();
  });
}

const updateFromSvPointer = (clientX, clientY) => {
  const rect = colorSvArea.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const hsb = hsbByTarget[activeColorTarget];
  hsb.s = Math.round(clamp((clientX - rect.left) / rect.width, 0, 1) * 100);
  hsb.b = Math.round((1 - clamp((clientY - rect.top) / rect.height, 0, 1)) * 100);
  syncColorUI(activeColorTarget, "picker");
};

colorSvArea.addEventListener("pointerdown", (event) => {
  colorSvArea.setPointerCapture(event.pointerId);
  isDraggingSv = true;
  colorSvArea.classList.add("is-dragging");
  document.body.classList.add("is-picking-color");
  updateFromSvPointer(event.clientX, event.clientY);
});

colorSvArea.addEventListener("pointermove", (event) => {
  if (isDraggingSv) {
    updateFromSvPointer(event.clientX, event.clientY);
  }
});

const endSvDrag = () => {
  if (!isDraggingSv) return;
  isDraggingSv = false;
  colorSvArea.classList.remove("is-dragging");
  document.body.classList.remove("is-picking-color");
  recordColorHistory(activeColorTarget, getTargetHex(activeColorTarget));
};

colorSvArea.addEventListener("pointerup", endSvDrag);
colorSvArea.addEventListener("pointercancel", endSvDrag);

colorSvArea.addEventListener("keydown", (event) => {
  const step = event.shiftKey ? 5 : 1;
  const hsb = hsbByTarget[activeColorTarget];
  const deltas = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, step],
    ArrowDown: [0, -step],
  };
  const delta = deltas[event.key];
  if (!delta) return;
  event.preventDefault();
  hsb.s = clamp(hsb.s + delta[0], 0, 100);
  hsb.b = clamp(hsb.b + delta[1], 0, 100);
  syncColorUI(activeColorTarget, "picker");
});

colorHueSlider.addEventListener("input", () => {
  hsbByTarget[activeColorTarget].h = Number(colorHueSlider.value) % 360;
  syncColorUI(activeColorTarget, "picker");
});

colorHueSlider.addEventListener("change", () => {
  hsbByTarget[activeColorTarget].h = Number(colorHueSlider.value) % 360;
  syncColorUI(activeColorTarget, "picker");
  recordColorHistory(activeColorTarget, getTargetHex(activeColorTarget));
});

if (popoverHexInput) {
  popoverHexInput.addEventListener("input", () => {
    const raw = popoverHexInput.value.trim();
    if (/^#?[0-9A-Fa-f]{6}$/.test(raw)) {
      applyHexString(raw, activeColorTarget, "hex_popover", false);
    }
  });

  popoverHexInput.addEventListener("paste", () => {
    setTimeout(() => {
      if (applyHexString(popoverHexInput.value, activeColorTarget, "hex_popover", true)) {
        popoverHexInput.value = getTargetHex(activeColorTarget).toUpperCase();
      }
    }, 0);
  });

  const commitPopoverHex = () => {
    if (!applyHexString(popoverHexInput.value, activeColorTarget, "hex_popover", true)) {
      popoverHexInput.value = getTargetHex(activeColorTarget).toUpperCase();
      return;
    }
    const appliedHex = getTargetHex(activeColorTarget);
    popoverHexInput.value = appliedHex.toUpperCase();
    recordColorHistory(activeColorTarget, appliedHex);
  };

  popoverHexInput.addEventListener("blur", commitPopoverHex);
  popoverHexInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitPopoverHex();
    }
  });
}

[
  [fgWheelPickerBtn, "fg"],
  [bgWheelPickerBtn, "bg"],
].forEach(([btnEl, target]) => {
  bindPopoverToggle({
    triggerEl: btnEl,
    popoverEl: colorPopover,
    key: target,
    getOpenKey: () => activeColorTarget,
    onOpen() {
      closeFloatingPopovers({ except: colorPopover });
      if (target === "bg" && bgMode === "transparent") {
        setBgModeState("filled");
        syncBackgroundAndContrastUI();
      }
      activeColorTarget = target;
      syncPopoverVisuals(target);
      colorPopover.showPopover();
      positionColorPopover();
      promoteSnackbarAboveSheet();
      requestAnimationFrame(positionColorPopover);
    },
  });
});

if (colorSheetDoneBtn) {
  colorSheetDoneBtn.addEventListener("click", () => colorPopover.hidePopover());
}

colorPopover.addEventListener("toggle", (event) => {
  const isOpen = event.newState === "open";
  fgWheelPickerBtn?.setAttribute("aria-expanded", isOpen && activeColorTarget === "fg" ? "true" : "false");
  bgWheelPickerBtn?.setAttribute("aria-expanded", isOpen && activeColorTarget === "bg" ? "true" : "false");
  if (isOpen) {
    positionColorPopover();
    requestAnimationFrame(() => {
      positionColorPopover();
      positionContrastSnackbar(true);
    });
  } else {
    hidePopoverIfOpen(contrastFixPopover);
    recordColorHistory(activeColorTarget, getTargetHex(activeColorTarget));
    positionContrastSnackbar(true);
    requestAnimationFrame(() => positionContrastSnackbar(true));
  }
});

if (contrastFixBtn && contrastFixPopover) {
  bindPopoverToggle({
    triggerEl: contrastFixBtn,
    popoverEl: contrastFixPopover,
    key: "fix",
    getOpenKey: () => "fix",
    onOpen() {
      hidePopoverIfOpen(exportPopover);
      contrastFixPopover.showPopover();
      positionContrastFixPopover();
      requestAnimationFrame(positionContrastFixPopover);
    },
  });

  contrastFixPopover.addEventListener("toggle", (event) => {
    const isOpen = event.newState === "open";
    contrastFixBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    if (isOpen) {
      positionContrastFixPopover();
      requestAnimationFrame(positionContrastFixPopover);
    }
  });
}

fixFgColorBtn?.addEventListener("click", () => applyContrastFix("fg"));
fixBgColorBtn?.addEventListener("click", () => applyContrastFix("bg"));
fixBothColorBtn?.addEventListener("click", () => applyContrastFix("both"));

bindOutsideLightDismiss([
  {
    popoverEl: contrastFixPopover,
    allowElements: () => [contrastFixBtn],
    onDismiss: () => hidePopoverIfOpen(contrastFixPopover),
  },
  {
    popoverEl: colorPopover,
    allowElements: () => [fgWheelPickerBtn, bgWheelPickerBtn, contrastSnackbar, contrastFixPopover],
    onDismiss: () => hidePopoverIfOpen(colorPopover),
  },
]);

bindPopoverToggle({
  triggerEl: mobileExportBtn,
  popoverEl: exportPopover,
  key: mobileExportBtn,
  getOpenKey: () => activeExportTrigger,
  canOpen: () => appLayout.classList.contains("has-qr") && Boolean(resultObjectUrl),
  onOpen() {
    hidePopoverIfOpen(colorPopover);
    activeExportTrigger = mobileExportBtn;
    exportPopover.showPopover();
    positionExportPopover(mobileExportBtn);
    requestAnimationFrame(() => positionExportPopover(mobileExportBtn));
  },
});

exportPopover?.addEventListener("toggle", (event) => {
  const isOpen = event.newState === "open";
  mobileExportBtn?.setAttribute("aria-expanded", isOpen ? "true" : "false");
  if (!isOpen) {
    activeExportTrigger = null;
  }
});

const setExportLoadingState = (format, loading) => {
  isExporting = loading;
  if (mobileExportBtn) {
    mobileExportBtn.disabled = loading;
    mobileExportBtn.classList.toggle("is-exporting", loading);
    mobileExportBtn.setAttribute("aria-busy", loading ? "true" : "false");
  }
  if (mobileExportLabel) {
    mobileExportLabel.textContent = loading ? "Exporting..." : "Export";
  }
  if (exportPngBtn) {
    exportPngBtn.disabled = loading;
    exportPngBtn.classList.toggle("is-exporting", loading && format === "png");
  }
  if (exportSvgBtn) {
    exportSvgBtn.disabled = loading;
    exportSvgBtn.classList.toggle("is-exporting", loading && format === "svg");
  }
  if (exportPngMeta) {
    exportPngMeta.textContent = loading && format === "png" ? "Rendering PNG..." : "High-res raster · 300 DPI";
  }
  if (exportSvgMeta) {
    exportSvgMeta.textContent = loading && format === "svg" ? "Rendering SVG..." : "Scalable vector graphic";
  }
};

const exportQrAsset = async (format) => {
  if (!activeUrl || isExporting) return;
  const normalizedFormat = format === "svg" ? "svg" : "png";
  const currentStyle = getSelectedStyle();
  const cacheMap = normalizedFormat === "svg" ? qrSvgCache : qrExportPngCache;
  const cacheKey = buildExportCacheKey(activeUrl, currentStyle, fgHex, bgMode, bgHex);
  const cachedAsset = cacheMap.get(cacheKey);
  if (cachedAsset) {
    const cachedUrl = URL.createObjectURL(cachedAsset.blob);
    hidePopoverIfOpen(exportPopover);
    triggerBlobDownload(cachedUrl, cachedAsset.filename);
    setTimeout(() => URL.revokeObjectURL(cachedUrl), 1000);
    announcePolite(`${normalizedFormat.toUpperCase()} downloaded.`);
    return;
  }

  setExportLoadingState(normalizedFormat, true);
  announcePolite(`Rendering ${normalizedFormat.toUpperCase()} for export.`);
  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: activeUrl,
        style: currentStyle,
        color: fgHex,
        bg_mode: bgMode,
        bg_color: bgHex,
        logo: activeLogoDataUrl || null,
        format: normalizedFormat,
      }),
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({ error: `Failed to export ${normalizedFormat.toUpperCase()}.` }));
      hidePopoverIfOpen(exportPopover);
      showValidationError(errData.error || `Failed to export ${normalizedFormat.toUpperCase()}.`, true);
      return;
    }
    const assetBlob = await response.blob();
    const defaultExt = normalizedFormat === "svg" ? ".svg" : ".png";
    const assetFilename =
      response.headers.get("X-QR-Filename") || resultFilename.replace(/\.(png|svg)$/i, defaultExt);
    cacheMap.set(cacheKey, { blob: assetBlob, filename: assetFilename });
    const assetUrl = URL.createObjectURL(assetBlob);
    hidePopoverIfOpen(exportPopover);
    triggerBlobDownload(assetUrl, assetFilename);
    setTimeout(() => URL.revokeObjectURL(assetUrl), 1000);
    announcePolite(`${normalizedFormat.toUpperCase()} downloaded.`);
  } catch {
    hidePopoverIfOpen(exportPopover);
    showValidationError(`Unable to export ${normalizedFormat.toUpperCase()}. Try again.`, true);
  } finally {
    setExportLoadingState(normalizedFormat, false);
  }
};

exportPngBtn?.addEventListener("click", () => exportQrAsset("png"));
exportSvgBtn?.addEventListener("click", () => exportQrAsset("svg"));

const syncUrlClearBtn = () => {
  const hasValue = urlInput.value.length > 0;
  clearUrlBtn.hidden = !hasValue;
  if (pasteUrlBtn) {
    pasteUrlBtn.hidden = hasValue;
  }
};

const showPasteFeedback = (label, message) => {
  if (!pasteUrlBtn) return;
  const labelEl = pasteUrlBtn.querySelector("span");
  if (!labelEl) return;
  clearTimeout(pasteHintTimer);
  labelEl.textContent = label;
  announcePolite(message);
  pasteHintTimer = setTimeout(() => {
    labelEl.textContent = "Paste";
  }, 1600);
};

pasteUrlBtn?.addEventListener("click", async () => {
  if (!navigator.clipboard?.readText) {
    urlInput.focus();
    showPasteFeedback("Ctrl+V", "Press Ctrl+V to paste a link.");
    return;
  }
  try {
    const clipText = (await navigator.clipboard.readText()).trim();
    if (!clipText) {
      urlInput.focus();
      showPasteFeedback("Empty", "Clipboard is empty.");
      return;
    }
    urlInput.value = clipText;
    hasEditedUrl = true;
    syncUrlClearBtn();
    const errorMsg = validateClientUrl(clipText);
    if (errorMsg) {
      showValidationError(errorMsg, true);
    } else {
      clearValidationError();
      announcePolite("Link pasted.");
    }
    urlInput.focus();
  } catch {
    urlInput.focus();
    showPasteFeedback("Ctrl+V", "Clipboard permission denied. Press Ctrl+V to paste.");
  }
});

urlInput.addEventListener("input", () => {
  hasEditedUrl = true;
  syncUrlClearBtn();
  if (urlInput.getAttribute("aria-invalid") === "true" || urlInput.validationMessage) {
    clearValidationError();
  }
});

urlInput.addEventListener("change", syncUrlClearBtn);

clearUrlBtn.addEventListener("click", () => {
  urlInput.value = "";
  hasEditedUrl = false;
  clearValidationError();
  syncUrlClearBtn();
  urlInput.focus();
});

syncUrlClearBtn();

urlInput.addEventListener("blur", () => {
  if (!hasEditedUrl && !urlInput.value.trim()) return;
  const errorMsg = validateClientUrl(urlInput.value);
  if (errorMsg) {
    showValidationError(errorMsg, true);
  } else {
    clearValidationError();
  }
});

mobileTrayClip?.addEventListener("transitionend", (event) => {
  if (event.target !== mobileTrayClip || event.propertyName !== "height") return;
  const shouldBeOpen =
    !appLayout.classList.contains("has-qr") || appLayout.classList.contains("is-mobile-editing");
  if (shouldBeOpen && mobileQuery.matches) {
    mobileTrayClip.style.height = "auto";
  }
});

[mobileToolScroll, styleGrid, fgSwatchStrip, bgSwatchStrip].forEach(enableHorizontalScroll);

mobileToolBtns.forEach((btn, idx) => {
  btn.addEventListener("click", () => toggleMobileTool(btn.dataset.tool));

  btn.addEventListener("keydown", (event) => {
    const last = mobileToolBtns.length - 1;
    const keyMap = {
      ArrowRight: (idx + 1) % mobileToolBtns.length,
      ArrowLeft: (idx - 1 + mobileToolBtns.length) % mobileToolBtns.length,
      Home: 0,
      End: last,
    };
    const nextIdx = keyMap[event.key];
    if (nextIdx === undefined) return;
    event.preventDefault();
    const targetBtn = mobileToolBtns[nextIdx];
    scrollMobileToolIntoView(targetBtn);
    targetBtn.focus();
  });
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const errorMsg = validateClientUrl(urlInput.value);
  if (errorMsg) {
    activateMobileTool("link");
    showValidationError(errorMsg, false);
    urlInput.focus();
    return;
  }
  clearValidationError();
  requestQrGeneration(urlInput.value.trim() || DEFAULT_DEV_URL, getSelectedStyle(), true, true);
});

styleRadios.forEach((radio) => {
  radio.addEventListener("change", () => {
    if (!radio.checked) return;
    radio.closest(".style-option")?.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
    if (!activeUrl) return;
    requestQrGeneration(resolveEffectiveUrl(), radio.value, false, true, false);
  });
});

copyUrlBtn.addEventListener("click", async () => {
  if (!activeUrl) return;
  clearTimeout(copyResetTimer);
  try {
    await navigator.clipboard.writeText(activeUrl);
    copyUrlBtn.textContent = "Copied";
    announcePolite("Link copied to clipboard.");
  } catch {
    copyUrlBtn.textContent = "Copy failed";
    announcePolite("Unable to copy link automatically.");
  }
  copyResetTimer = setTimeout(() => {
    copyUrlBtn.textContent = "Copy Link";
  }, 1800);
});

const showLogoError = (message) => {
  logoError.textContent = message;
  logoError.classList.add("is-visible");
  announcePolite(message);
};

const clearLogoError = () => {
  logoError.textContent = "";
  logoError.classList.remove("is-visible");
};

const syncLogoUI = (labelText = "") => {
  if (activeLogoDataUrl) {
    logoThumbImg.src = activeLogoDataUrl;
    logoThumbImg.hidden = false;
    logoPlaceholderBox.hidden = true;
    logoBtnLabel.textContent = labelText || "Logo ready";
    logoEditBtn.hidden = !lastLogoFile;
    logoRemoveBtn.hidden = false;
  } else {
    logoThumbImg.src = "";
    logoThumbImg.hidden = true;
    logoPlaceholderBox.hidden = false;
    logoBtnLabel.textContent = "Upload logo (Max 5MB)";
    logoEditBtn.hidden = true;
    logoRemoveBtn.hidden = true;
  }
};

const logoEditor = createLogoEditor({
  dialog: document.getElementById("logo_editor_dialog"),
  loadingEl: document.getElementById("logo_editor_loading"),
  workspaceEl: document.getElementById("logo_editor_workspace"),
  cropStage: document.getElementById("crop_stage"),
  cropSourceImg: document.getElementById("crop_source_img"),
  cropFrame: document.getElementById("crop_frame"),
  zoomSlider: document.getElementById("crop_zoom_slider"),
  fitBtn: document.getElementById("crop_fit_btn"),
  cancelBtn: document.getElementById("logo_dialog_cancel_btn"),
  applyBtn: document.getElementById("logo_dialog_apply_btn"),
  logoInput,
  onError: showLogoError,
  onClearError: clearLogoError,
  onApply({ dataUrl, file, fileName, cropNorm, generateIfEmpty }) {
    activeLogoDataUrl = dataUrl;
    logoRevision += 1;
    lastLogoFile = file;
    lastCropNorm = cropNorm;
    const shortName = fileName.length > 18 ? `${fileName.slice(0, 15)}...` : fileName;
    syncLogoUI(shortName);

    if (activeUrl) {
      requestQrGeneration(resolveEffectiveUrl(), getSelectedStyle(), false, true, false);
    } else if (generateIfEmpty) {
      requestQrGeneration(resolveEffectiveUrl(DEFAULT_DEV_URL), getSelectedStyle(), false, true);
    } else {
      announcePolite("Center logo ready.");
    }
  },
});

logoUploadBtn.addEventListener("click", () => logoInput.click());

logoEditBtn.addEventListener("click", () => {
  if (lastLogoFile) {
    logoEditor.open(lastLogoFile, { generateIfEmpty: false, previousCrop: lastCropNorm });
  }
});

logoInput.addEventListener("change", () => {
  const file = logoInput.files?.[0];
  if (file) {
    logoEditor.open(file);
  }
});

logoRemoveBtn.addEventListener("click", () => {
  activeLogoDataUrl = "";
  logoRevision += 1;
  lastLogoFile = null;
  lastCropNorm = null;
  logoInput.value = "";
  clearLogoError();
  syncLogoUI();
  if (activeUrl) {
    requestQrGeneration(resolveEffectiveUrl(), getSelectedStyle(), false, true, false);
  }
});

const enterQrFocusMode = (pushHistory = true) => {
  if (!appLayout.classList.contains("has-qr") || appLayout.classList.contains("is-qr-focused")) return;
  closeFloatingPopovers();
  syncQrFocusTransform(false);
  appLayout.classList.add("is-qr-focused");
  syncLayoutInertState();
  syncBackgroundAndContrastUI();
  qrFrame.setAttribute("aria-pressed", "true");
  if (pushHistory && (!history.state || !history.state.qrFocus)) {
    history.pushState({ qrFocus: true }, "");
  }
  announcePolite("Expanded QR preview.");
};

const exitQrFocusMode = (syncHistory = true) => {
  if (!appLayout.classList.contains("is-qr-focused")) return;
  appLayout.classList.remove("is-qr-focused");
  syncLayoutInertState();
  syncBackgroundAndContrastUI();
  qrFrame.setAttribute("aria-pressed", "false");
  if (syncHistory && history.state && history.state.qrFocus) {
    history.back();
  }
  announcePolite("Returned to QR editor.");
};

qrFrame.addEventListener("click", () => {
  if (!appLayout.classList.contains("has-qr")) return;
  if (appLayout.classList.contains("is-qr-focused")) {
    exitQrFocusMode(true);
  } else {
    enterQrFocusMode(true);
  }
});

qrFrame.addEventListener("keydown", (event) => {
  if (!appLayout.classList.contains("has-qr")) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    qrFrame.click();
  }
});

qrFrame.addEventListener("dragover", (event) => {
  event.preventDefault();
  qrFrame.classList.add("is-dragover");
});

qrFrame.addEventListener("dragleave", () => {
  qrFrame.classList.remove("is-dragover");
});

qrFrame.addEventListener("drop", (event) => {
  event.preventDefault();
  qrFrame.classList.remove("is-dragover");
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    logoEditor.open(file, { generateIfEmpty: true });
  }
});

window.addEventListener("popstate", () => {
  if (appLayout.classList.contains("is-qr-focused") && (!history.state || !history.state.qrFocus)) {
    exitQrFocusMode(false);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (contrastFixPopover && contrastFixPopover.matches(":popover-open")) {
    hidePopoverIfOpen(contrastFixPopover);
    return;
  }
  if (colorPopover.matches(":popover-open")) {
    hidePopoverIfOpen(colorPopover);
    return;
  }
  if (
    appLayout.classList.contains("is-qr-focused") &&
    !document.getElementById("logo_editor_dialog").open &&
    (!exportPopover || !exportPopover.matches(":popover-open"))
  ) {
    exitQrFocusMode(true);
  }
});

window.addEventListener("resize", () => {
  if (!mobileQuery.matches && mobileTrayClip) {
    mobileTrayClip.style.height = "";
    mobileTrayClip.style.opacity = "";
  }
  syncLayoutInertState();
  syncToolbarRevealMetric();
  if (appLayout.classList.contains("is-qr-focused")) {
    syncQrFocusTransform(true);
  }
  if (colorPopover.matches(":popover-open")) {
    positionColorPopover();
  }
  if (exportPopover && exportPopover.matches(":popover-open")) {
    positionExportPopover();
  }
  if (contrastFixPopover && contrastFixPopover.matches(":popover-open")) {
    positionContrastFixPopover();
  }
  if (contrastSnackbar && contrastSnackbar.matches(":popover-open")) {
    positionContrastSnackbar(false);
  }
  logoEditor.handleResize();
});

window.addEventListener("pagehide", () => {
  asciiLoader.stop();
  qrPreviewCache.clear();
  qrExportPngCache.clear();
  qrSvgCache.clear();
  if (resultObjectUrl) {
    URL.revokeObjectURL(resultObjectUrl);
    resultObjectUrl = "";
  }
});

const initFgRgb = hexToRgb(fgHex);
hsbByTarget.fg = rgbToHsb(initFgRgb.r, initFgRgb.g, initFgRgb.b, 221);
const initBgRgb = hexToRgb(bgHex);
hsbByTarget.bg = rgbToHsb(initBgRgb.r, initBgRgb.g, initBgRgb.b, 0);
syncColorUI("bg", "init");
syncColorUI("fg", "init");
syncToolbarRevealMetric();
syncLayoutInertState();
void appLayout.offsetHeight;
appLayout.classList.add("is-motion-ready");
