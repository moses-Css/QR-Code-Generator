(() => {
  const appLayout = document.getElementById("app_layout");
  const sidebarPane = document.querySelector(".sidebar-pane");
  const form = document.getElementById("qr_form");
  const urlInput = document.getElementById("url_input");
  const clearUrlBtn = document.getElementById("clear_url_btn");
  const urlError = document.getElementById("url_error");
  const generateBtn = document.getElementById("generate_btn");
  const qrStage = document.getElementById("qr_stage");
  const qrEmptyState = document.getElementById("qr_empty_state");
  const qrPreviewImg = document.getElementById("qr_preview_img");
  const qrResultMeta = document.getElementById("qr_result_meta");
  const encodedUrlText = document.getElementById("encoded_url_text");
  const exportBtn = document.getElementById("export_btn");
  const mobileTopbar = document.getElementById("mobile_topbar");
  const mobileExportBtn = document.getElementById("mobile_export_btn");
  const exportPopover = document.getElementById("export_popover");
  const exportPngBtn = document.getElementById("export_png_btn");
  const exportSvgBtn = document.getElementById("export_svg_btn");
  const copyUrlBtn = document.getElementById("copy_url_btn");
  const liveAnnouncer = document.getElementById("live_announcer");
  const styleRadios = Array.from(document.querySelectorAll('input[name="qr_style"]'));
  const bgModeRadios = Array.from(document.querySelectorAll('input[name="bg_mode"]'));

  const fgColorBar = document.getElementById("fg_color_bar");
  const colorDropdownBtn = document.getElementById("color_dropdown_btn");
  const colorSwatchDot = document.getElementById("color_swatch_dot");
  const hexInput = document.getElementById("hex_input");
  const hexError = document.getElementById("hex_error");
  const bgColorWrap = document.getElementById("bg_color_wrap");
  const bgColorBar = document.getElementById("bg_color_bar");
  const bgColorDropdownBtn = document.getElementById("bg_color_dropdown_btn");
  const bgSwatchDot = document.getElementById("bg_swatch_dot");
  const bgHexInput = document.getElementById("bg_hex_input");
  const bgHexError = document.getElementById("bg_hex_error");
  const colorContrastNote = document.getElementById("color_contrast_note");
  const colorPopover = document.getElementById("color_popover");
  const wheelPreviewBar = document.getElementById("wheel_preview_bar");
  const popoverHexInput = document.getElementById("popover_hex_input");
  const colorSvArea = document.getElementById("color_sv_area");
  const colorHueSlider = document.getElementById("color_hue_slider");

  const qrFrame = document.querySelector(".qr-frame");
  const logoInput = document.getElementById("logo_input");
  const logoUploadBtn = document.getElementById("logo_upload_btn");
  const logoPlaceholderBox = document.getElementById("logo_placeholder_box");
  const logoThumbImg = document.getElementById("logo_thumb_img");
  const logoBtnLabel = document.getElementById("logo_btn_label");
  const logoEditBtn = document.getElementById("logo_edit_btn");
  const logoRemoveBtn = document.getElementById("logo_remove_btn");
  const logoError = document.getElementById("logo_error");

  const logoEditorDialog = document.getElementById("logo_editor_dialog");
  const logoEditorLoading = document.getElementById("logo_editor_loading");
  const logoEditorWorkspace = document.getElementById("logo_editor_workspace");
  const cropStage = document.getElementById("crop_stage");
  const cropSourceImg = document.getElementById("crop_source_img");
  const cropFrame = document.getElementById("crop_frame");
  const cropZoomSlider = document.getElementById("crop_zoom_slider");
  const logoDialogCancelBtn = document.getElementById("logo_dialog_cancel_btn");
  const logoDialogApplyBtn = document.getElementById("logo_dialog_apply_btn");
  const mobileTrayClip = document.getElementById("mobile_tray_clip");
  const mobileTrayInner = mobileTrayClip ? mobileTrayClip.querySelector(".mobile-tray-inner") : null;
  const mobileToolScroll = document.getElementById("mobile_tool_scroll");
  const styleGrid = document.querySelector(".style-grid");
  const mobileToolBtns = Array.from(document.querySelectorAll("button.mobile-tool-btn[data-tool]"));
  const mobileToolPanels = Array.from(document.querySelectorAll("[data-mobile-tool]"));

  const DEFAULT_DEV_URL = "https://example.com";

  let activeUrl = "";
  let activeController = null;
  let requestSeq = 0;
  let hasEditedUrl = false;
  let announceTimer = null;
  let copyResetTimer = null;
  let colorDebounceTimer = null;
  let fgHex = "#111827";
  let bgHex = "#ffffff";
  let bgMode = "filled";
  let activeColorTarget = "fg";
  let pendingTriggerClose = "";
  const hsbByTarget = {
    fg: { h: 221, s: 56, b: 15 },
    bg: { h: 0, s: 0, b: 100 },
  };
  let isDraggingSv = false;
  let previewInFlight = false;
  let pendingPreview = null;
  let previewSession = 0;
  let lastObjectUrl = "";
  let resultObjectUrl = "";
  let resultFilename = "qr-code.png";
  let activeExportTrigger = null;
  let pendingExportTriggerClose = null;
  let isExportingSvg = false;
  let activeLogoDataUrl = "";
  let lastLogoFile = null;
  let lastCropNorm = null;

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

  const announcePolite = (message, delayMs = 0) => {
    clearTimeout(announceTimer);
    liveAnnouncer.textContent = "";
    if (!message) return;
    announceTimer = setTimeout(() => {
      liveAnnouncer.textContent = message;
    }, delayMs);
  };

  const hsbToRgb = (h, s, b) => {
    const hue = ((h % 360) + 360) % 360;
    const sat = clamp(s, 0, 100) / 100;
    const val = clamp(b, 0, 100) / 100;
    const c = val * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = val - c;
    let r1 = 0;
    let g1 = 0;
    let b1 = 0;

    if (hue < 60) {
      r1 = c;
      g1 = x;
    } else if (hue < 120) {
      r1 = x;
      g1 = c;
    } else if (hue < 180) {
      g1 = c;
      b1 = x;
    } else if (hue < 240) {
      g1 = x;
      b1 = c;
    } else if (hue < 300) {
      r1 = x;
      b1 = c;
    } else {
      r1 = c;
      b1 = x;
    }

    return {
      r: Math.round((r1 + m) * 255),
      g: Math.round((g1 + m) * 255),
      b: Math.round((b1 + m) * 255),
    };
  };

  const rgbToHsb = (r, g, b, fallbackHue = hsbState.h) => {
    const r1 = clamp(r, 0, 255) / 255;
    const g1 = clamp(g, 0, 255) / 255;
    const b1 = clamp(b, 0, 255) / 255;
    const max = Math.max(r1, g1, b1);
    const min = Math.min(r1, g1, b1);
    const delta = max - min;

    let h = fallbackHue;
    if (delta > 0) {
      if (max === r1) {
        h = 60 * (((g1 - b1) / delta) % 6);
      } else if (max === g1) {
        h = 60 * ((b1 - r1) / delta + 2);
      } else {
        h = 60 * ((r1 - g1) / delta + 4);
      }
      if (h < 0) h += 360;
    }

    const s = max === 0 ? 0 : (delta / max) * 100;
    const v = max * 100;
    return {
      h: Math.round(h) % 360,
      s: Math.round(s),
      b: Math.round(v),
    };
  };

  const rgbToHex = (r, g, b) => {
    const toHex = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  };

  const parseHexColor = (raw) => {
    if (typeof raw !== "string") return null;
    let cleaned = raw.trim();
    if (cleaned.startsWith("#")) {
      cleaned = cleaned.slice(1);
    }
    if (/^[0-9A-Fa-f]{3}$/.test(cleaned)) {
      cleaned = cleaned
        .split("")
        .map((ch) => ch + ch)
        .join("");
    } else if (!/^[0-9A-Fa-f]{6}$/.test(cleaned)) {
      return null;
    }
    return `#${cleaned.toLowerCase()}`;
  };

  const hexToRgb = (hex) => {
    const num = parseInt(hex.slice(1), 16);
    return {
      r: (num >> 16) & 255,
      g: (num >> 8) & 255,
      b: num & 255,
    };
  };

  const relativeLuminance = (r, g, b) => {
    const linear = [r, g, b].map((channel) => {
      const srgb = channel / 255;
      return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };

  const contrastRatio = (lumA, lumB) => {
    const lighter = Math.max(lumA, lumB);
    const darker = Math.min(lumA, lumB);
    return (lighter + 0.05) / (darker + 0.05);
  };

  const getTargetHex = (target = activeColorTarget) => (target === "bg" ? bgHex : fgHex);

  const setTargetHex = (target, hexVal) => {
    if (target === "bg") {
      bgHex = hexVal;
    } else {
      fgHex = hexVal;
    }
  };

  const getTargetElements = (target = activeColorTarget) => {
    if (target === "bg") {
      return {
        bar: bgColorBar,
        btn: bgColorDropdownBtn,
        dot: bgSwatchDot,
        input: bgHexInput,
        error: bgHexError,
        example: "#FFFFFF",
      };
    }
    return {
      bar: fgColorBar,
      btn: colorDropdownBtn,
      dot: colorSwatchDot,
      input: hexInput,
      error: hexError,
      example: "#111827",
    };
  };

  const clearHexError = (target = activeColorTarget) => {
    const { input, error } = getTargetElements(target);
    error.textContent = "";
    input.setCustomValidity("");
    input.classList.remove("user-invalid-fallback");
    input.setAttribute("aria-invalid", "false");
  };

  const showHexError = (target, message) => {
    const { input, error } = getTargetElements(target);
    error.textContent = message;
    input.setCustomValidity(message);
    input.classList.add("user-invalid-fallback");
    input.setAttribute("aria-invalid", "true");
  };

  const syncBackgroundAndContrastUI = () => {
    const isTransparent = bgMode === "transparent";
    bgColorWrap.hidden = isTransparent;
    if (isTransparent && colorPopover.matches(":popover-open") && activeColorTarget === "bg") {
      colorPopover.hidePopover();
    }

    if (qrStage.classList.contains("has-result")) {
      qrFrame.classList.toggle("is-transparent-bg", isTransparent);
      qrFrame.style.backgroundColor = isTransparent ? "" : bgHex;
    }

    if (isTransparent) {
      colorContrastNote.hidden = true;
      return;
    }

    const fgRgb = hexToRgb(fgHex);
    const bgRgb = hexToRgb(bgHex);
    const cr = contrastRatio(
      relativeLuminance(fgRgb.r, fgRgb.g, fgRgb.b),
      relativeLuminance(bgRgb.r, bgRgb.g, bgRgb.b)
    );
    if (cr < 4.5) {
      colorContrastNote.textContent = `Low contrast (${cr.toFixed(1)}:1) — scanners may struggle`;
      colorContrastNote.hidden = false;
    } else {
      colorContrastNote.hidden = true;
    }
  };

  const syncPopoverVisuals = (target = activeColorTarget) => {
    const hsb = hsbByTarget[target];
    const hex = getTargetHex(target);
    wheelPreviewBar.style.backgroundColor = hex;
    popoverHexInput.value = hex.toUpperCase();
    const pureHue = hsbToRgb(hsb.h, 100, 100);
    colorSvArea.style.setProperty("--sv-hue-color", rgbToHex(pureHue.r, pureHue.g, pureHue.b));
    colorSvArea.style.setProperty("--sv-current-color", hex);
    colorSvArea.style.setProperty("--sv-s", String(hsb.s));
    colorSvArea.style.setProperty("--sv-b", String(hsb.b));
    colorSvArea.setAttribute(
      "aria-valuetext",
      `Saturation ${hsb.s}%, brightness ${hsb.b}%`
    );
    colorHueSlider.value = String(hsb.h);
  };

  const syncColorUI = (target = activeColorTarget, source = "picker") => {
    const hsb = hsbByTarget[target];
    const { r, g, b } = hsbToRgb(hsb.h, hsb.s, hsb.b);
    const nextHex = rgbToHex(r, g, b);
    setTargetHex(target, nextHex);

    const els = getTargetElements(target);
    els.dot.style.backgroundColor = nextHex;
    if (source !== "hex_main") {
      els.input.value = nextHex.toUpperCase();
    }
    clearHexError(target);

    if (target === activeColorTarget) {
      syncPopoverVisuals(target);
      if (source === "hex_popover") {
        popoverHexInput.value = els.input.value;
      }
    }

    syncBackgroundAndContrastUI();
  };

  const flushLivePreview = async () => {
    if (previewInFlight || !pendingPreview) return;
    const job = pendingPreview;
    pendingPreview = null;
    previewInFlight = true;
    const jobSession = previewSession;
    try {
      const response = await fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(job),
      });
      if (!response.ok || jobSession !== previewSession) {
        return;
      }
      const blob = await response.blob();
      if (jobSession !== previewSession) {
        return;
      }
      const nextUrl = URL.createObjectURL(blob);
      const prevUrl = lastObjectUrl;
      lastObjectUrl = nextUrl;
      qrPreviewImg.src = nextUrl;
      if (prevUrl) {
        URL.revokeObjectURL(prevUrl);
      }
    } catch {
    } finally {
      previewInFlight = false;
      if (pendingPreview) {
        flushLivePreview();
      }
    }
  };

  const scheduleQrRefreshForColor = (immediate = false) => {
    if (!activeUrl) return;
    const currentInput = urlInput.value.trim();
    const targetUrl = currentInput && !validateClientUrl(currentInput) ? currentInput : activeUrl;
    clearTimeout(colorDebounceTimer);
    if (immediate) {
      pendingPreview = null;
      previewSession += 1;
      requestQrGeneration(targetUrl, getSelectedStyle(), fgHex, bgMode, bgHex, false, false);
      return;
    }
    pendingPreview = {
      url: targetUrl,
      style: getSelectedStyle(),
      color: fgHex,
      bg_mode: bgMode,
      bg_color: bgHex,
      logo: activeLogoDataUrl || null,
    };
    flushLivePreview();
  };

  const applyHexString = (rawHex, target, source, commitImmediate = false) => {
    const parsed = parseHexColor(rawHex);
    if (!parsed) return false;
    const { r, g, b } = hexToRgb(parsed);
    hsbByTarget[target] = rgbToHsb(r, g, b, hsbByTarget[target].h);
    syncColorUI(target, source);
    scheduleQrRefreshForColor(commitImmediate);
    return true;
  };

  const updateFromSvPointer = (clientX, clientY) => {
    const rect = colorSvArea.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xRatio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const yRatio = clamp((clientY - rect.top) / rect.height, 0, 1);
    const hsb = hsbByTarget[activeColorTarget];
    hsb.s = Math.round(xRatio * 100);
    hsb.b = Math.round((1 - yRatio) * 100);
    syncColorUI(activeColorTarget, "picker");
    scheduleQrRefreshForColor(false);
  };

  colorSvArea.addEventListener("pointerdown", (event) => {
    colorSvArea.setPointerCapture(event.pointerId);
    isDraggingSv = true;
    colorSvArea.classList.add("is-dragging");
    document.body.classList.add("is-picking-color");
    updateFromSvPointer(event.clientX, event.clientY);
  });

  colorSvArea.addEventListener("pointermove", (event) => {
    if (!isDraggingSv) return;
    updateFromSvPointer(event.clientX, event.clientY);
  });

  const endSvDrag = () => {
    if (!isDraggingSv) return;
    isDraggingSv = false;
    colorSvArea.classList.remove("is-dragging");
    document.body.classList.remove("is-picking-color");
    scheduleQrRefreshForColor(true);
  };

  colorSvArea.addEventListener("pointerup", endSvDrag);
  colorSvArea.addEventListener("pointercancel", endSvDrag);

  colorSvArea.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 5 : 1;
    const hsb = hsbByTarget[activeColorTarget];
    let handled = true;
    if (event.key === "ArrowLeft") {
      hsb.s = clamp(hsb.s - step, 0, 100);
    } else if (event.key === "ArrowRight") {
      hsb.s = clamp(hsb.s + step, 0, 100);
    } else if (event.key === "ArrowUp") {
      hsb.b = clamp(hsb.b + step, 0, 100);
    } else if (event.key === "ArrowDown") {
      hsb.b = clamp(hsb.b - step, 0, 100);
    } else {
      handled = false;
    }
    if (!handled) return;
    event.preventDefault();
    syncColorUI(activeColorTarget, "picker");
    scheduleQrRefreshForColor(true);
  });

  colorHueSlider.addEventListener("input", () => {
    hsbByTarget[activeColorTarget].h = Number(colorHueSlider.value) % 360;
    syncColorUI(activeColorTarget, "picker");
    scheduleQrRefreshForColor(false);
  });

  colorHueSlider.addEventListener("change", () => {
    hsbByTarget[activeColorTarget].h = Number(colorHueSlider.value) % 360;
    syncColorUI(activeColorTarget, "picker");
    scheduleQrRefreshForColor(true);
  });

  const bindHexField = (inputEl, fixedTarget, sourceName) => {
    const resolveTarget = () => fixedTarget || activeColorTarget;

    inputEl.addEventListener("input", () => {
      const target = resolveTarget();
      const raw = inputEl.value.trim();
      const normalizedNoHash = raw.startsWith("#") ? raw.slice(1) : raw;
      if (/^[0-9A-Fa-f]{6}$/.test(normalizedNoHash)) {
        applyHexString(raw, target, sourceName, false);
      } else {
        clearHexError(target);
      }
    });

    inputEl.addEventListener("paste", () => {
      setTimeout(() => {
        const target = resolveTarget();
        const applied = applyHexString(inputEl.value, target, sourceName, true);
        if (applied) {
          inputEl.value = getTargetHex(target).toUpperCase();
        }
      }, 0);
    });

    const commitHex = () => {
      const target = resolveTarget();
      const els = getTargetElements(target);
      if (!applyHexString(inputEl.value, target, sourceName, true)) {
        if (sourceName === "hex_main") {
          showHexError(target, `Enter a valid hex code, for example ${els.example}`);
        } else {
          inputEl.value = getTargetHex(target).toUpperCase();
        }
      } else {
        inputEl.value = getTargetHex(target).toUpperCase();
      }
    };

    inputEl.addEventListener("blur", commitHex);
    inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        commitHex();
      }
    });
  };

  bindHexField(hexInput, "fg", "hex_main");
  bindHexField(bgHexInput, "bg", "hex_main");
  bindHexField(popoverHexInput, null, "hex_popover");

  const positionColorPopover = () => {
    const activeBar = getTargetElements(activeColorTarget).bar;
    const barRect = activeBar.getBoundingClientRect();
    const targetWidth = Math.min(barRect.width, window.innerWidth - 24);
    colorPopover.style.width = `${targetWidth}px`;
    const popHeight = colorPopover.offsetHeight || colorPopover.getBoundingClientRect().height;
    const gap = 8;
    const vh = window.innerHeight;
    let placement = "bottom";
    let top = barRect.bottom + gap;
    if (top + popHeight > vh - 12 && barRect.top - popHeight - gap >= 12) {
      top = barRect.top - popHeight - gap;
      placement = "top";
    }
    const left = clamp(barRect.left, 12, Math.max(12, window.innerWidth - targetWidth - 12));
    colorPopover.dataset.placement = placement;
    colorPopover.style.top = `${top}px`;
    colorPopover.style.left = `${left}px`;
  };

  const bindPopoverTrigger = (btnEl, target) => {
    btnEl.addEventListener("pointerdown", () => {
      pendingTriggerClose = colorPopover.matches(":popover-open") && activeColorTarget === target ? target : "";
    });

    btnEl.addEventListener("click", () => {
      if (pendingTriggerClose === target) {
        pendingTriggerClose = "";
        return;
      }
      pendingTriggerClose = "";
      if (colorPopover.matches(":popover-open") && activeColorTarget === target) {
        colorPopover.hidePopover();
        return;
      }
      activeColorTarget = target;
      syncPopoverVisuals(target);
      colorPopover.showPopover();
      positionColorPopover();
      requestAnimationFrame(positionColorPopover);
    });
  };

  bindPopoverTrigger(colorDropdownBtn, "fg");
  bindPopoverTrigger(bgColorDropdownBtn, "bg");

  colorPopover.addEventListener("toggle", (event) => {
    const isOpen = event.newState === "open";
    colorDropdownBtn.setAttribute("aria-expanded", isOpen && activeColorTarget === "fg" ? "true" : "false");
    bgColorDropdownBtn.setAttribute("aria-expanded", isOpen && activeColorTarget === "bg" ? "true" : "false");
    if (isOpen) {
      positionColorPopover();
      requestAnimationFrame(positionColorPopover);
    }
  });

  window.addEventListener("resize", () => {
    if (!window.matchMedia("(max-width: 900px)").matches && mobileTrayClip) {
      mobileTrayClip.style.height = "";
      mobileTrayClip.style.opacity = "";
    }
    if (appLayout.classList.contains("is-qr-focused")) {
      syncSidebarFocusMetrics();
    }
    if (colorPopover.matches(":popover-open")) {
      positionColorPopover();
    }
    if (exportPopover && exportPopover.matches(":popover-open")) {
      if (activeExportTrigger && activeExportTrigger.offsetParent === null) {
        closeExportPopover();
      } else {
        positionExportPopover();
      }
    }
    if (logoEditorDialog.open && cropState.image) {
      recalcCropGeometry(true);
    }
  });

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

  const validateClientUrl = (raw) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return "";
    }
    if (trimmed.length > 2048) {
      return "Link exceeds maximum length of 2048 characters.";
    }
    if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) {
      return "Link cannot contain spaces or control characters.";
    }

    const schemeMatch = trimmed.match(/^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/);
    let candidate = trimmed;
    if (schemeMatch) {
      const scheme = schemeMatch[1].toLowerCase();
      const rest = schemeMatch[2];
      if (scheme !== "http" && scheme !== "https") {
        return "Only http and https links are supported.";
      }
      if (!rest.startsWith("//")) {
        return "Enter a valid link, for example https://example.com.";
      }
      candidate = `${scheme}:${rest}`;
    } else {
      candidate = `https://${trimmed}`;
    }

    let parsed;
    try {
      parsed = new URL(candidate);
    } catch {
      return "Enter a valid link, for example https://example.com.";
    }

    const host = parsed.hostname;
    if (!host) {
      return "Enter a valid link, for example https://example.com.";
    }
    const isLocalhost = host.toLowerCase() === "localhost";
    const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(host);
    const hasDotTld = host.includes(".") && !host.startsWith(".") && !host.endsWith(".");
    if (!isLocalhost && !isIpv4 && !hasDotTld) {
      return "Enter a valid domain, for example https://example.com.";
    }
    return "";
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

  const getSelectedStyle = () => {
    const checked = styleRadios.find((radio) => radio.checked);
    return checked ? checked.value : "square";
  };

  const renderResult = (blob, meta) => {
    previewSession += 1;
    pendingPreview = null;
    if (lastObjectUrl) {
      URL.revokeObjectURL(lastObjectUrl);
      lastObjectUrl = "";
    }
    if (resultObjectUrl) {
      URL.revokeObjectURL(resultObjectUrl);
      resultObjectUrl = "";
    }
    const nextUrl = URL.createObjectURL(blob);
    resultObjectUrl = nextUrl;
    activeUrl = meta.url;
    qrPreviewImg.src = nextUrl;
    qrPreviewImg.alt = `QR code for ${meta.url} in ${meta.style} style`;
    qrPreviewImg.hidden = false;
    qrEmptyState.hidden = true;
    const wasGenerated = appLayout.classList.contains("has-qr");
    qrStage.classList.add("has-result");
    if (!wasGenerated) {
      animateMobileTray(() => {
        appLayout.classList.add("has-qr");
        exitMobileEditingState();
      });
    } else {
      appLayout.classList.add("has-qr");
    }
    qrFrame.tabIndex = 0;
    qrFrame.setAttribute("role", "button");
    qrFrame.setAttribute("aria-label", "Toggle centered QR preview");
    qrFrame.setAttribute("aria-pressed", appLayout.classList.contains("is-qr-focused") ? "true" : "false");
    syncBackgroundAndContrastUI();

    const dlName = meta.filename || `qr-${meta.style || "code"}.png`;
    encodedUrlText.textContent = meta.url;
    resultFilename = dlName;
    qrResultMeta.hidden = false;

    announcePolite(`QR code ready in ${meta.style} style.`);
  };

  const triggerBlobDownload = (objectUrl, filename) => {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const closeExportPopover = () => {
    if (exportPopover && exportPopover.matches(":popover-open")) {
      exportPopover.hidePopover();
    }
  };

  const positionExportPopover = (triggerEl = activeExportTrigger) => {
    if (!exportPopover || !triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const popWidth = exportPopover.offsetWidth || Math.min(232, window.innerWidth - 24);
    const popHeight = exportPopover.offsetHeight || 116;
    const gap = 8;
    const vh = window.innerHeight;
    let placement = "bottom";
    let top = rect.bottom + gap;
    if (top + popHeight > vh - 12 && rect.top - popHeight - gap >= 12) {
      top = rect.top - popHeight - gap;
      placement = "top";
    }
    const left = clamp(rect.right - popWidth, 12, Math.max(12, window.innerWidth - popWidth - 12));
    exportPopover.dataset.placement = placement;
    exportPopover.style.top = `${top}px`;
    exportPopover.style.left = `${left}px`;
  };

  const bindExportTrigger = (btnEl) => {
    if (!btnEl || !exportPopover) return;

    btnEl.addEventListener("pointerdown", () => {
      pendingExportTriggerClose =
        exportPopover.matches(":popover-open") && activeExportTrigger === btnEl ? btnEl : null;
    });

    btnEl.addEventListener("click", () => {
      if (!appLayout.classList.contains("has-qr") || !resultObjectUrl) return;
      if (pendingExportTriggerClose === btnEl) {
        pendingExportTriggerClose = null;
        return;
      }
      pendingExportTriggerClose = null;
      if (exportPopover.matches(":popover-open") && activeExportTrigger === btnEl) {
        exportPopover.hidePopover();
        return;
      }
      if (colorPopover.matches(":popover-open")) {
        colorPopover.hidePopover();
      }
      activeExportTrigger = btnEl;
      exportPopover.showPopover();
      positionExportPopover(btnEl);
      requestAnimationFrame(() => positionExportPopover(btnEl));
    });
  };

  bindExportTrigger(exportBtn);
  bindExportTrigger(mobileExportBtn);

  if (exportPopover) {
    exportPopover.addEventListener("toggle", (event) => {
      const isOpen = event.newState === "open";
      [exportBtn, mobileExportBtn].forEach((btn) => {
        if (btn) {
          btn.setAttribute("aria-expanded", isOpen && activeExportTrigger === btn ? "true" : "false");
        }
      });
      if (!isOpen) {
        activeExportTrigger = null;
      }
    });
  }

  if (exportPngBtn) {
    exportPngBtn.addEventListener("click", () => {
      if (!resultObjectUrl) return;
      closeExportPopover();
      triggerBlobDownload(resultObjectUrl, resultFilename);
      announcePolite("PNG downloaded.");
    });
  }

  if (exportSvgBtn) {
    exportSvgBtn.addEventListener("click", async () => {
      if (!activeUrl || isExportingSvg) return;
      isExportingSvg = true;
      exportSvgBtn.disabled = true;
      try {
        const response = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: activeUrl,
            style: getSelectedStyle(),
            color: fgHex,
            bg_mode: bgMode,
            bg_color: bgHex,
            logo: activeLogoDataUrl || null,
            format: "svg",
          }),
        });
        if (!response.ok) {
          const errData = await response.json().catch(() => ({ error: "Failed to export SVG." }));
          closeExportPopover();
          showValidationError(errData.error || "Failed to export SVG.", true);
          return;
        }
        const svgBlob = await response.blob();
        const svgFilename =
          response.headers.get("X-QR-Filename") || resultFilename.replace(/\.png$/i, ".svg");
        const svgUrl = URL.createObjectURL(svgBlob);
        closeExportPopover();
        triggerBlobDownload(svgUrl, svgFilename);
        setTimeout(() => URL.revokeObjectURL(svgUrl), 1000);
        announcePolite("SVG downloaded.");
      } catch {
        closeExportPopover();
        showValidationError("Unable to export SVG. Try again.", true);
      } finally {
        isExportingSvg = false;
        exportSvgBtn.disabled = false;
      }
    });
  }

  const requestQrGeneration = async (
    rawUrl,
    style,
    colorHex = fgHex,
    bgModeVal = bgMode,
    bgColorHex = bgHex,
    focusOnError = false,
    showLoading = true
  ) => {
    if (activeController) {
      activeController.abort();
    }
    const controller = new AbortController();
    activeController = controller;
    const currentSeq = ++requestSeq;

    if (showLoading) {
      generateBtn.disabled = true;
      qrStage.classList.add("is-loading");
    }

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: rawUrl,
          style,
          color: colorHex,
          bg_mode: bgModeVal,
          bg_color: bgColorHex,
          logo: activeLogoDataUrl || null,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({ ok: false, error: "Unexpected server response." }));
        if (currentSeq !== requestSeq) {
          return;
        }
        const message = errData.error || "Failed to generate QR code.";
        showValidationError(message, !focusOnError);
        if (focusOnError) {
          activateMobileTool("link");
          urlInput.focus();
        }
        return;
      }

      const blob = await response.blob();
      if (currentSeq !== requestSeq) {
        return;
      }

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

      clearValidationError();
      renderResult(blob, {
        url: resolvedUrl,
        style: resolvedStyle,
        filename: resolvedFilename,
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        return;
      }
      if (currentSeq !== requestSeq) {
        return;
      }
      const message = "Unable to connect to generator service. Try again.";
      showValidationError(message, true);
    } finally {
      if (currentSeq === requestSeq) {
        generateBtn.disabled = false;
        qrStage.classList.remove("is-loading");
      }
    }
  };

  const syncUrlClearBtn = () => {
    clearUrlBtn.hidden = urlInput.value.length === 0;
  };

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
    if (!hasEditedUrl && !urlInput.value.trim()) {
      return;
    }
    const errorMsg = validateClientUrl(urlInput.value);
    if (errorMsg) {
      showValidationError(errorMsg, true);
    } else {
      clearValidationError();
    }
  });

  const mobileQuery = window.matchMedia("(max-width: 900px)");
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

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
    mobileTrayClip.style.transition = "none";
    mobileTrayClip.style.height = `${startHeight}px`;

    mutateFn();

    const shouldBeOpen =
      !appLayout.classList.contains("has-qr") || appLayout.classList.contains("is-mobile-editing");
    const targetHeight = shouldBeOpen ? mobileTrayInner.offsetHeight : 0;

    void mobileTrayClip.offsetHeight;
    mobileTrayClip.style.transition = "";
    mobileTrayClip.style.height = `${targetHeight}px`;
    mobileTrayClip.style.opacity = shouldBeOpen ? "1" : "0";
  };

  if (mobileTrayClip) {
    mobileTrayClip.addEventListener("transitionend", (event) => {
      if (event.target !== mobileTrayClip || event.propertyName !== "height") return;
      const shouldBeOpen =
        !appLayout.classList.contains("has-qr") || appLayout.classList.contains("is-mobile-editing");
      if (shouldBeOpen && mobileQuery.matches) {
        mobileTrayClip.style.height = "auto";
      }
    });
  }

  const exitMobileEditingState = () => {
    if (colorPopover.matches(":popover-open")) {
      colorPopover.hidePopover();
    }
    closeExportPopover();
    appLayout.classList.remove("is-mobile-editing");
    mobileToolBtns.forEach((btn) => btn.setAttribute("aria-pressed", "false"));
  };

  const activateMobileTool = (toolName) => {
    if (!toolName) return;
    if (colorPopover.matches(":popover-open")) {
      colorPopover.hidePopover();
    }
    closeExportPopover();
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
          btn.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
        }
      });
    });
  };

  const exitMobileEditing = () => {
    animateMobileTray(exitMobileEditingState);
  };

  const toggleMobileTool = (toolName) => {
    if (!toolName) return;
    const isCurrentlyOpen =
      appLayout.classList.contains("is-mobile-editing") &&
      mobileToolPanels.some((panel) => panel.dataset.mobileTool === toolName && panel.classList.contains("is-mobile-active"));
    if (isCurrentlyOpen) {
      exitMobileEditing();
      return;
    }
    activateMobileTool(toolName);
  };

  const enableHorizontalScroll = (containerEl) => {
    if (!containerEl) return;
    let isDragging = false;
    let didScroll = false;
    let startX = 0;
    let startScrollLeft = 0;

    containerEl.addEventListener("wheel", (event) => {
      if (containerEl.scrollWidth <= containerEl.clientWidth) return;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        containerEl.scrollLeft += event.deltaY;
      }
    }, { passive: false });

    containerEl.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      if (containerEl.scrollWidth <= containerEl.clientWidth) return;
      isDragging = true;
      didScroll = false;
      startX = event.clientX;
      startScrollLeft = containerEl.scrollLeft;
    });

    window.addEventListener("pointermove", (event) => {
      if (!isDragging) return;
      const dx = event.clientX - startX;
      if (Math.abs(dx) > 5) {
        didScroll = true;
      }
      if (didScroll) {
        containerEl.scrollLeft = startScrollLeft - dx;
      }
    });

    const endDragScroll = () => {
      if (!isDragging) return;
      isDragging = false;
      setTimeout(() => {
        didScroll = false;
      }, 0);
    };

    window.addEventListener("pointerup", endDragScroll);
    window.addEventListener("pointercancel", endDragScroll);

    containerEl.addEventListener("click", (event) => {
      if (didScroll) {
        event.preventDefault();
        event.stopPropagation();
        didScroll = false;
      }
    }, true);
  };

  enableHorizontalScroll(mobileToolScroll);
  enableHorizontalScroll(styleGrid);

  mobileToolBtns.forEach((btn, idx) => {
    btn.addEventListener("click", () => {
      toggleMobileTool(btn.dataset.tool);
    });

    btn.addEventListener("keydown", (event) => {
      let nextIdx = -1;
      if (event.key === "ArrowRight") {
        nextIdx = (idx + 1) % mobileToolBtns.length;
      } else if (event.key === "ArrowLeft") {
        nextIdx = (idx - 1 + mobileToolBtns.length) % mobileToolBtns.length;
      } else if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = mobileToolBtns.length - 1;
      }
      if (nextIdx < 0) return;
      event.preventDefault();
      const targetBtn = mobileToolBtns[nextIdx];
      targetBtn.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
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
    const parsedFgHex = parseHexColor(hexInput.value);
    if (parsedFgHex) {
      applyHexString(parsedFgHex, "fg", "hex_main", false);
    } else {
      activateMobileTool("color");
      showHexError("fg", "Enter a valid hex code, for example #111827");
      hexInput.focus();
      return;
    }
    if (bgMode === "filled") {
      const parsedBgHex = parseHexColor(bgHexInput.value);
      if (parsedBgHex) {
        applyHexString(parsedBgHex, "bg", "hex_main", false);
      } else {
        activateMobileTool("color");
        showHexError("bg", "Enter a valid hex code, for example #FFFFFF");
        bgHexInput.focus();
        return;
      }
    }
    const targetUrl = urlInput.value.trim() || DEFAULT_DEV_URL;
    requestQrGeneration(targetUrl, getSelectedStyle(), fgHex, bgMode, bgHex, true, true);
  });

  styleRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
      if (!radio.checked) {
        return;
      }
      radio.closest(".style-option")?.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
      if (!activeUrl) {
        return;
      }
      const currentInput = urlInput.value.trim();
      const targetUrl = currentInput && !validateClientUrl(currentInput) ? currentInput : activeUrl;
      requestQrGeneration(targetUrl, radio.value, fgHex, bgMode, bgHex, false, false);
    });
  });

  bgModeRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
      if (!radio.checked) {
        return;
      }
      bgMode = radio.value;
      animateMobileTray(() => {
        syncBackgroundAndContrastUI();
      });
      if (!activeUrl) {
        return;
      }
      const currentInput = urlInput.value.trim();
      const targetUrl = currentInput && !validateClientUrl(currentInput) ? currentInput : activeUrl;
      requestQrGeneration(targetUrl, getSelectedStyle(), fgHex, bgMode, bgHex, false, false);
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
      logoBtnLabel.textContent = "Upload logo";
      logoEditBtn.hidden = true;
      logoRemoveBtn.hidden = true;
    }
  };

  const cropState = {
    file: null,
    image: null,
    objectUrl: "",
    fileName: "",
    generateIfEmpty: false,
    usePreviousCrop: false,
    stageW: 0,
    stageH: 0,
    frameLeft: 0,
    frameTop: 0,
    frameSize: 216,
    baseScale: 1,
    zoom: 1,
    minZoom: 0.5,
    maxZoom: 4,
    imgX: 0,
    imgY: 0,
    loadToken: 0,
  };
  const activePointers = new Map();
  let dragLastPoint = null;
  let pinchPrev = null;

  const getScaledImageSize = () => {
    if (!cropState.image) return { imgW: 0, imgH: 0 };
    const totalScale = cropState.baseScale * cropState.zoom;
    return {
      imgW: cropState.image.naturalWidth * totalScale,
      imgH: cropState.image.naturalHeight * totalScale,
    };
  };

  const clampImagePosition = () => {
    const { imgW, imgH } = getScaledImageSize();
    const { frameLeft, frameTop, frameSize } = cropState;
    if (imgW >= frameSize) {
      cropState.imgX = clamp(cropState.imgX, frameLeft + frameSize - imgW, frameLeft);
    } else {
      cropState.imgX = clamp(cropState.imgX, frameLeft, frameLeft + frameSize - imgW);
    }
    if (imgH >= frameSize) {
      cropState.imgY = clamp(cropState.imgY, frameTop + frameSize - imgH, frameTop);
    } else {
      cropState.imgY = clamp(cropState.imgY, frameTop, frameTop + frameSize - imgH);
    }
  };

  const recalcCropGeometry = (preserveExistingCrop = true) => {
    if (!cropState.image) return;
    const prevNorm = preserveExistingCrop && cropState.frameSize > 0
      ? {
          normX: (cropState.imgX - cropState.frameLeft) / cropState.frameSize,
          normY: (cropState.imgY - cropState.frameTop) / cropState.frameSize,
        }
      : null;
    const stageW = cropStage.clientWidth;
    const stageH = cropStage.clientHeight;
    const frameSize = cropFrame.clientWidth || 216;
    const frameLeft = (stageW - frameSize) / 2;
    const frameTop = (stageH - frameSize) / 2;
    const baseScale = Math.max(frameSize / cropState.image.naturalWidth, frameSize / cropState.image.naturalHeight);

    cropState.stageW = stageW;
    cropState.stageH = stageH;
    cropState.frameLeft = frameLeft;
    cropState.frameTop = frameTop;
    cropState.frameSize = frameSize;
    cropState.baseScale = baseScale;

    if (prevNorm) {
      cropState.imgX = frameLeft + prevNorm.normX * frameSize;
      cropState.imgY = frameTop + prevNorm.normY * frameSize;
      clampImagePosition();
    } else {
      const { imgW, imgH } = getScaledImageSize();
      cropState.imgX = frameLeft + (frameSize - imgW) / 2;
      cropState.imgY = frameTop + (frameSize - imgH) / 2;
    }
    renderCropImage();
  };

  const renderCropImage = () => {
    const { imgW, imgH } = getScaledImageSize();
    cropSourceImg.style.left = `${cropState.imgX}px`;
    cropSourceImg.style.top = `${cropState.imgY}px`;
    cropSourceImg.style.width = `${imgW}px`;
    cropSourceImg.style.height = `${imgH}px`;
    cropZoomSlider.value = cropState.zoom.toFixed(2);
  };

  const setZoomAroundPoint = (nextZoom, anchorX, anchorY) => {
    const clampedZoom = clamp(nextZoom, cropState.minZoom, cropState.maxZoom);
    const ratio = clampedZoom / cropState.zoom;
    cropState.imgX = anchorX - (anchorX - cropState.imgX) * ratio;
    cropState.imgY = anchorY - (anchorY - cropState.imgY) * ratio;
    cropState.zoom = clampedZoom;
    clampImagePosition();
    renderCropImage();
  };

  const cleanupCropSession = () => {
    cropState.loadToken += 1;
    activePointers.clear();
    dragLastPoint = null;
    pinchPrev = null;
    cropStage.classList.remove("is-dragging");
    if (cropState.objectUrl) {
      URL.revokeObjectURL(cropState.objectUrl);
      cropState.objectUrl = "";
    }
    cropState.image = null;
    cropSourceImg.src = "";
    logoInput.value = "";
  };

  const openLogoEditor = async (file, generateIfEmpty = false, usePreviousCrop = false) => {
    if (!file) return;
    clearLogoError();

    const allowedTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];
    if (!allowedTypes.includes(file.type)) {
      showLogoError("Use PNG, JPG, WebP, or GIF image.");
      logoInput.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showLogoError("Logo file must be under 5 MB.");
      logoInput.value = "";
      return;
    }

    cleanupCropSession();
    const token = ++cropState.loadToken;
    cropState.file = file;
    cropState.fileName = file.name;
    cropState.generateIfEmpty = generateIfEmpty;
    cropState.usePreviousCrop = usePreviousCrop;

    logoEditorDialog.removeAttribute("data-closing");
    logoEditorLoading.hidden = false;
    logoEditorWorkspace.hidden = true;
    logoDialogApplyBtn.disabled = true;

    if (!logoEditorDialog.open) {
      logoEditorDialog.showModal();
    }

    const objectUrl = URL.createObjectURL(file);
    cropState.objectUrl = objectUrl;
    const img = new Image();

    const failLoad = (message) => {
      if (token !== cropState.loadToken) return;
      if (logoEditorDialog.open) {
        closeLogoModal("error");
      }
      showLogoError(message);
    };

    img.onerror = () => failLoad("Unable to read selected image.");

    img.onload = async () => {
      try {
        if (img.decode) {
          await img.decode();
        }
      } catch {
      }
      if (token !== cropState.loadToken || !logoEditorDialog.open) return;
      if (!img.naturalWidth || !img.naturalHeight) {
        failLoad("Unable to read selected image.");
        return;
      }

      logoEditorLoading.hidden = true;
      logoEditorWorkspace.hidden = false;
      logoDialogApplyBtn.disabled = false;
      cropSourceImg.src = objectUrl;

      requestAnimationFrame(() => {
        if (token !== cropState.loadToken || !logoEditorDialog.open) return;

        cropState.image = img;
        cropZoomSlider.min = String(cropState.minZoom);
        cropZoomSlider.max = String(cropState.maxZoom);

        if (cropState.usePreviousCrop && lastCropNorm) {
          cropState.zoom = clamp(lastCropNorm.zoom, cropState.minZoom, cropState.maxZoom);
          recalcCropGeometry(false);
          cropState.imgX = cropState.frameLeft + lastCropNorm.normX * cropState.frameSize;
          cropState.imgY = cropState.frameTop + lastCropNorm.normY * cropState.frameSize;
          clampImagePosition();
          renderCropImage();
        } else {
          cropState.zoom = 1;
          recalcCropGeometry(false);
        }

        cropStage.focus();
      });
    };

    img.src = objectUrl;
  };

  const getPinchMetrics = () => {
    const pts = Array.from(activePointers.values());
    const p1 = pts[0];
    const p2 = pts[1];
    const stageRect = cropStage.getBoundingClientRect();
    const midX = (p1.x + p2.x) / 2 - stageRect.left;
    const midY = (p1.y + p2.y) / 2 - stageRect.top;
    const dist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    return { midX, midY, dist };
  };

  cropStage.addEventListener("pointerdown", (event) => {
    if (!cropState.image) return;
    event.preventDefault();
    cropStage.setPointerCapture(event.pointerId);
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    cropStage.classList.add("is-dragging");

    if (activePointers.size === 1) {
      dragLastPoint = { x: event.clientX, y: event.clientY };
      pinchPrev = null;
    } else if (activePointers.size === 2) {
      dragLastPoint = null;
      pinchPrev = getPinchMetrics();
    }
  });

  cropStage.addEventListener("pointermove", (event) => {
    if (!cropState.image || !activePointers.has(event.pointerId)) return;
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (activePointers.size === 1 && dragLastPoint) {
      const dx = event.clientX - dragLastPoint.x;
      const dy = event.clientY - dragLastPoint.y;
      dragLastPoint = { x: event.clientX, y: event.clientY };
      cropState.imgX += dx;
      cropState.imgY += dy;
      clampImagePosition();
      renderCropImage();
    } else if (activePointers.size === 2) {
      const current = getPinchMetrics();
      if (pinchPrev) {
        cropState.imgX += current.midX - pinchPrev.midX;
        cropState.imgY += current.midY - pinchPrev.midY;
        const nextZoom = cropState.zoom * (current.dist / pinchPrev.dist);
        setZoomAroundPoint(nextZoom, current.midX, current.midY);
      }
      pinchPrev = current;
    }
  });

  const handleCropPointerEnd = (event) => {
    if (!activePointers.has(event.pointerId)) return;
    activePointers.delete(event.pointerId);

    if (activePointers.size === 1) {
      const remaining = Array.from(activePointers.values())[0];
      dragLastPoint = { x: remaining.x, y: remaining.y };
      pinchPrev = null;
    } else if (activePointers.size === 0) {
      dragLastPoint = null;
      pinchPrev = null;
      cropStage.classList.remove("is-dragging");
    }
  };

  cropStage.addEventListener("pointerup", handleCropPointerEnd);
  cropStage.addEventListener("pointercancel", handleCropPointerEnd);

  cropStage.addEventListener("wheel", (event) => {
    if (!cropState.image) return;
    event.preventDefault();
    const rect = cropStage.getBoundingClientRect();
    const anchorX = event.clientX - rect.left;
    const anchorY = event.clientY - rect.top;
    const factor = Math.exp(-event.deltaY * 0.0022);
    setZoomAroundPoint(cropState.zoom * factor, anchorX, anchorY);
  }, { passive: false });

  cropStage.addEventListener("keydown", (event) => {
    if (!cropState.image) return;
    const step = event.shiftKey ? 12 : 3;
    let handled = true;
    if (event.key === "ArrowLeft") {
      cropState.imgX -= step;
    } else if (event.key === "ArrowRight") {
      cropState.imgX += step;
    } else if (event.key === "ArrowUp") {
      cropState.imgY -= step;
    } else if (event.key === "ArrowDown") {
      cropState.imgY += step;
    } else {
      handled = false;
    }
    if (!handled) return;
    event.preventDefault();
    clampImagePosition();
    renderCropImage();
  });

  cropZoomSlider.addEventListener("input", () => {
    if (!cropState.image) return;
    const centerX = cropState.frameLeft + cropState.frameSize / 2;
    const centerY = cropState.frameTop + cropState.frameSize / 2;
    setZoomAroundPoint(Number(cropZoomSlider.value), centerX, centerY);
  });

  let supportsDisplayTransition;

  const canTransitionDisplay = () => {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (!window.CSS?.supports?.("transition-behavior", "allow-discrete") || !document.body) {
      return false;
    }
    const probe = document.createElement("div");
    probe.style.cssText = "transition: display 1s allow-discrete !important; display: block;";
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = "none";
    supportsDisplayTransition = getComputedStyle(probe).display === "block";
    probe.remove();
    return supportsDisplayTransition;
  };

  const supportsTopLayerExit = () => window.CSS?.supports?.("overlay", "auto") && canTransitionDisplay();

  const closeLogoModal = async (returnValue = "cancel") => {
    if (!logoEditorDialog.open) return;
    if (!supportsTopLayerExit()) {
      if (logoEditorDialog.hasAttribute("data-closing")) return;
      logoEditorDialog.setAttribute("data-closing", "");
      const animations = logoEditorDialog.getAnimations({ subtree: true });
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((anim) => anim.finished)),
          new Promise((resolve) => setTimeout(resolve, 1000)),
        ]);
      }
      if (!logoEditorDialog.hasAttribute("data-closing")) return;
      logoEditorDialog.removeAttribute("data-closing");
    }
    logoEditorDialog.close(returnValue);
  };

  logoDialogApplyBtn.addEventListener("click", () => {
    if (!cropState.image) return;
    const img = cropState.image;
    const { imgW, imgH } = getScaledImageSize();
    const targetSize = 1024;
    const outScale = targetSize / cropState.frameSize;

    const canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, targetSize, targetSize);
    ctx.drawImage(
      img,
      (cropState.imgX - cropState.frameLeft) * outScale,
      (cropState.imgY - cropState.frameTop) * outScale,
      imgW * outScale,
      imgH * outScale
    );

    activeLogoDataUrl = canvas.toDataURL("image/png");
    lastLogoFile = cropState.file;
    lastCropNorm = {
      normX: (cropState.imgX - cropState.frameLeft) / cropState.frameSize,
      normY: (cropState.imgY - cropState.frameTop) / cropState.frameSize,
      zoom: cropState.zoom,
    };
    const shortName = cropState.fileName.length > 18
      ? `${cropState.fileName.slice(0, 15)}...`
      : cropState.fileName;
    const shouldGenerateIfEmpty = cropState.generateIfEmpty;

    closeLogoModal("apply");
    syncLogoUI(shortName);

    if (activeUrl) {
      const currentInput = urlInput.value.trim();
      const targetUrl = currentInput && !validateClientUrl(currentInput) ? currentInput : activeUrl;
      requestQrGeneration(targetUrl, getSelectedStyle(), fgHex, bgMode, bgHex, false, false);
    } else if (shouldGenerateIfEmpty) {
      const currentInput = urlInput.value.trim();
      const targetUrl = currentInput && !validateClientUrl(currentInput) ? currentInput : DEFAULT_DEV_URL;
      requestQrGeneration(targetUrl, getSelectedStyle(), fgHex, bgMode, bgHex, false, true);
    } else {
      announcePolite("Center logo ready.");
    }
  });

  logoDialogCancelBtn.addEventListener("click", () => {
    closeLogoModal("cancel");
  });

  logoEditorDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeLogoModal("cancel");
  });

  logoEditorDialog.addEventListener("close", () => {
    logoEditorDialog.removeAttribute("data-closing");
    logoEditorDialog.returnValue = "";
    const animations = logoEditorDialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      Promise.allSettled(animations.map((anim) => anim.finished)).then(() => {
        if (!logoEditorDialog.open) {
          cleanupCropSession();
        }
      });
    } else {
      cleanupCropSession();
    }
  });

  logoUploadBtn.addEventListener("click", () => {
    logoInput.click();
  });

  logoEditBtn.addEventListener("click", () => {
    if (lastLogoFile) {
      openLogoEditor(lastLogoFile, false, true);
    }
  });

  logoInput.addEventListener("change", () => {
    const file = logoInput.files?.[0];
    if (file) {
      openLogoEditor(file, false, false);
    }
  });

  logoRemoveBtn.addEventListener("click", () => {
    activeLogoDataUrl = "";
    lastLogoFile = null;
    lastCropNorm = null;
    logoInput.value = "";
    clearLogoError();
    syncLogoUI();
    if (activeUrl) {
      const currentInput = urlInput.value.trim();
      const targetUrl = currentInput && !validateClientUrl(currentInput) ? currentInput : activeUrl;
      requestQrGeneration(targetUrl, getSelectedStyle(), fgHex, bgMode, bgHex, false, false);
    }
  });

  const syncSidebarFocusMetrics = () => {
    if (sidebarPane) {
      appLayout.style.setProperty("--sidebar-focus-w", `${sidebarPane.offsetWidth}px`);
      appLayout.style.setProperty("--sidebar-focus-h", `${sidebarPane.offsetHeight}px`);
    }
    if (mobileTopbar) {
      appLayout.style.setProperty("--topbar-focus-h", `${mobileTopbar.offsetHeight}px`);
    }
  };

  const enterQrFocusMode = (pushHistory = true) => {
    if (!appLayout.classList.contains("has-qr") || appLayout.classList.contains("is-qr-focused")) return;
    if (colorPopover.matches(":popover-open")) {
      colorPopover.hidePopover();
    }
    closeExportPopover();
    syncSidebarFocusMetrics();
    appLayout.classList.add("is-qr-focused");
    if (sidebarPane) {
      sidebarPane.inert = true;
    }
    if (mobileTopbar) {
      mobileTopbar.inert = true;
    }
    qrFrame.setAttribute("aria-pressed", "true");
    if (pushHistory && (!history.state || !history.state.qrFocus)) {
      history.pushState({ qrFocus: true }, "");
    }
    announcePolite("Expanded QR preview.");
  };

  const exitQrFocusMode = (syncHistory = true) => {
    if (!appLayout.classList.contains("is-qr-focused")) return;
    syncSidebarFocusMetrics();
    appLayout.classList.remove("is-qr-focused");
    if (sidebarPane) {
      sidebarPane.inert = false;
    }
    if (mobileTopbar) {
      mobileTopbar.inert = false;
    }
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

  window.addEventListener("popstate", () => {
    if (appLayout.classList.contains("is-qr-focused") && (!history.state || !history.state.qrFocus)) {
      exitQrFocusMode(false);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (
      event.key === "Escape" &&
      appLayout.classList.contains("is-qr-focused") &&
      !logoEditorDialog.open &&
      !colorPopover.matches(":popover-open") &&
      (!exportPopover || !exportPopover.matches(":popover-open"))
    ) {
      exitQrFocusMode(true);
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
      openLogoEditor(file, true);
    }
  });

  window.addEventListener("pagehide", () => {
    if (lastObjectUrl) {
      URL.revokeObjectURL(lastObjectUrl);
      lastObjectUrl = "";
    }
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
})();
