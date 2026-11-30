import { clamp } from "./color.js";

const ALLOWED_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_LOGO_SIZE = 5 * 1024 * 1024;

export const createLogoEditor = ({
  dialog,
  loadingEl,
  workspaceEl,
  cropStage,
  cropSourceImg,
  cropFrame,
  zoomSlider,
  fitBtn,
  cancelBtn,
  applyBtn,
  logoInput,
  onApply,
  onError,
  onClearError,
}) => {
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
  let supportsDisplayTransition;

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
    cropState.imgX =
      imgW >= frameSize
        ? clamp(cropState.imgX, frameLeft + frameSize - imgW, frameLeft)
        : clamp(cropState.imgX, frameLeft, frameLeft + frameSize - imgW);
    cropState.imgY =
      imgH >= frameSize
        ? clamp(cropState.imgY, frameTop + frameSize - imgH, frameTop)
        : clamp(cropState.imgY, frameTop, frameTop + frameSize - imgH);
  };

  const renderCropImage = () => {
    const { imgW, imgH } = getScaledImageSize();
    cropSourceImg.style.left = `${cropState.imgX}px`;
    cropSourceImg.style.top = `${cropState.imgY}px`;
    cropSourceImg.style.width = `${imgW}px`;
    cropSourceImg.style.height = `${imgH}px`;
    zoomSlider.value = cropState.zoom.toFixed(2);
  };

  const recalcGeometry = (preserveExistingCrop = true) => {
    if (!cropState.image) return;
    const prevNorm =
      preserveExistingCrop && cropState.frameSize > 0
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

  const fitImage = () => {
    if (!cropState.image || cropState.baseScale <= 0) return;
    const containScale = Math.min(
      cropState.frameSize / cropState.image.naturalWidth,
      cropState.frameSize / cropState.image.naturalHeight
    );
    const fitZoom = containScale / cropState.baseScale;
    cropState.zoom = clamp(fitZoom, cropState.minZoom, cropState.maxZoom);
    const { imgW, imgH } = getScaledImageSize();
    cropState.imgX = cropState.frameLeft + (cropState.frameSize - imgW) / 2;
    cropState.imgY = cropState.frameTop + (cropState.frameSize - imgH) / 2;
    clampImagePosition();
    renderCropImage();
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

  const cleanupSession = () => {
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

  const closeModal = async (returnValue = "cancel") => {
    if (!dialog.open) return;
    if (!(window.CSS?.supports?.("overlay", "auto") && canTransitionDisplay())) {
      if (dialog.hasAttribute("data-closing")) return;
      dialog.setAttribute("data-closing", "");
      const animations = dialog.getAnimations({ subtree: true });
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((anim) => anim.finished)),
          new Promise((resolve) => setTimeout(resolve, 1000)),
        ]);
      }
      if (!dialog.hasAttribute("data-closing")) return;
      dialog.removeAttribute("data-closing");
    }
    dialog.close(returnValue);
  };

  const open = async (file, { generateIfEmpty = false, previousCrop = null } = {}) => {
    if (!file) return;
    onClearError();

    if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
      onError("Use PNG, JPG, WebP, or GIF image.");
      logoInput.value = "";
      return;
    }
    if (file.size > MAX_LOGO_SIZE) {
      onError("Logo file must be under 5 MB.");
      logoInput.value = "";
      return;
    }

    cleanupSession();
    const token = ++cropState.loadToken;
    cropState.file = file;
    cropState.fileName = file.name;
    cropState.generateIfEmpty = generateIfEmpty;
    cropState.usePreviousCrop = Boolean(previousCrop);

    dialog.removeAttribute("data-closing");
    loadingEl.hidden = false;
    workspaceEl.hidden = true;
    applyBtn.disabled = true;

    if (!dialog.open) {
      dialog.showModal();
    }

    const objectUrl = URL.createObjectURL(file);
    cropState.objectUrl = objectUrl;
    const img = new Image();

    const failLoad = (message) => {
      if (token !== cropState.loadToken) return;
      if (dialog.open) {
        closeModal("error");
      }
      onError(message);
    };

    img.onerror = () => failLoad("Unable to read selected image.");

    img.onload = async () => {
      try {
        if (img.decode) {
          await img.decode();
        }
      } catch {
      }
      if (token !== cropState.loadToken || !dialog.open) return;
      if (!img.naturalWidth || !img.naturalHeight) {
        failLoad("Unable to read selected image.");
        return;
      }

      loadingEl.hidden = true;
      workspaceEl.hidden = false;
      applyBtn.disabled = false;
      cropSourceImg.src = objectUrl;

      requestAnimationFrame(() => {
        if (token !== cropState.loadToken || !dialog.open) return;
        cropState.image = img;
        const containRatio =
          Math.min(img.naturalWidth, img.naturalHeight) / Math.max(img.naturalWidth, img.naturalHeight);
        cropState.minZoom = clamp(Math.min(0.5, Number((containRatio * 0.9).toFixed(2))), 0.1, 0.5);
        zoomSlider.min = String(cropState.minZoom);
        zoomSlider.max = String(cropState.maxZoom);

        if (previousCrop) {
          cropState.zoom = clamp(previousCrop.zoom, cropState.minZoom, cropState.maxZoom);
          recalcGeometry(false);
          cropState.imgX = cropState.frameLeft + previousCrop.normX * cropState.frameSize;
          cropState.imgY = cropState.frameTop + previousCrop.normY * cropState.frameSize;
          clampImagePosition();
          renderCropImage();
        } else {
          cropState.zoom = 1;
          recalcGeometry(false);
        }

        cropStage.focus();
      });
    };

    img.src = objectUrl;
  };

  const getPinchMetrics = () => {
    const [p1, p2] = Array.from(activePointers.values());
    const stageRect = cropStage.getBoundingClientRect();
    return {
      midX: (p1.x + p2.x) / 2 - stageRect.left,
      midY: (p1.y + p2.y) / 2 - stageRect.top,
      dist: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
    };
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
      cropState.imgX += event.clientX - dragLastPoint.x;
      cropState.imgY += event.clientY - dragLastPoint.y;
      dragLastPoint = { x: event.clientX, y: event.clientY };
      clampImagePosition();
      renderCropImage();
    } else if (activePointers.size === 2) {
      const current = getPinchMetrics();
      if (pinchPrev) {
        cropState.imgX += current.midX - pinchPrev.midX;
        cropState.imgY += current.midY - pinchPrev.midY;
        setZoomAroundPoint(cropState.zoom * (current.dist / pinchPrev.dist), current.midX, current.midY);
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

  cropStage.addEventListener(
    "wheel",
    (event) => {
      if (!cropState.image) return;
      event.preventDefault();
      const rect = cropStage.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.0022);
      setZoomAroundPoint(cropState.zoom * factor, event.clientX - rect.left, event.clientY - rect.top);
    },
    { passive: false }
  );

  cropStage.addEventListener("keydown", (event) => {
    if (!cropState.image) return;
    const step = event.shiftKey ? 12 : 3;
    const moves = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = moves[event.key];
    if (!delta) return;
    event.preventDefault();
    cropState.imgX += delta[0];
    cropState.imgY += delta[1];
    clampImagePosition();
    renderCropImage();
  });

  zoomSlider.addEventListener("input", () => {
    if (!cropState.image) return;
    const centerX = cropState.frameLeft + cropState.frameSize / 2;
    const centerY = cropState.frameTop + cropState.frameSize / 2;
    setZoomAroundPoint(Number(zoomSlider.value), centerX, centerY);
  });

  fitBtn?.addEventListener("click", fitImage);

  applyBtn.addEventListener("click", () => {
    if (!cropState.image) return;
    const { imgW, imgH } = getScaledImageSize();
    const targetSize = 512;
    const outScale = targetSize / cropState.frameSize;

    const canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, targetSize, targetSize);
    ctx.drawImage(
      cropState.image,
      (cropState.imgX - cropState.frameLeft) * outScale,
      (cropState.imgY - cropState.frameTop) * outScale,
      imgW * outScale,
      imgH * outScale
    );

    const pngUrl = canvas.toDataURL("image/png");
    let dataUrl = pngUrl;
    if (pngUrl.length > 1200000) {
      const webpUrl = canvas.toDataURL("image/webp", 0.92);
      if (webpUrl.startsWith("data:image/webp") && webpUrl.length < pngUrl.length) {
        dataUrl = webpUrl;
      }
    }

    const cropNorm = {
      normX: (cropState.imgX - cropState.frameLeft) / cropState.frameSize,
      normY: (cropState.imgY - cropState.frameTop) / cropState.frameSize,
      zoom: cropState.zoom,
    };
    const result = {
      dataUrl,
      file: cropState.file,
      fileName: cropState.fileName,
      cropNorm,
      generateIfEmpty: cropState.generateIfEmpty,
    };

    closeModal("apply");
    onApply(result);
  });

  cancelBtn.addEventListener("click", () => closeModal("cancel"));

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeModal("cancel");
  });

  dialog.addEventListener("close", () => {
    dialog.removeAttribute("data-closing");
    dialog.returnValue = "";
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      Promise.allSettled(animations.map((anim) => anim.finished)).then(() => {
        if (!dialog.open) {
          cleanupSession();
        }
      });
    } else {
      cleanupSession();
    }
  });

  return {
    open,
    handleResize() {
      if (dialog.open && cropState.image) {
        recalcGeometry(true);
      }
    },
  };
};
