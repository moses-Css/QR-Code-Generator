import { clamp } from "./color.js";

export const createLruCache = (maxEntries = 24) => {
  const store = new Map();
  return {
    get(key) {
      if (!store.has(key)) return null;
      const entry = store.get(key);
      store.delete(key);
      store.set(key, entry);
      return entry;
    },
    set(key, value) {
      if (store.has(key)) {
        store.delete(key);
      }
      store.set(key, value);
      if (store.size > maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
    },
    clear() {
      store.clear();
    },
  };
};

export const positionAnchoredPopover = (
  popoverEl,
  anchorEl,
  {
    align = "start",
    minWidth = 0,
    fallbackWidth = 220,
    fallbackHeight = 140,
    matchAnchorWidth = false,
    mobileFullSheetQuery = null,
  } = {}
) => {
  if (!popoverEl || !anchorEl) return;
  if (mobileFullSheetQuery && mobileFullSheetQuery.matches) {
    popoverEl.style.width = "";
    popoverEl.style.top = "";
    popoverEl.style.left = "";
    popoverEl.dataset.placement = "bottom";
    return;
  }

  const rect = anchorEl.getBoundingClientRect();
  let popWidth = popoverEl.offsetWidth || fallbackWidth;
  if (matchAnchorWidth) {
    popWidth = Math.min(Math.max(rect.width, minWidth), window.innerWidth - 24);
    popoverEl.style.width = `${popWidth}px`;
  }

  const popHeight = popoverEl.offsetHeight || popoverEl.getBoundingClientRect().height || fallbackHeight;
  const gap = 8;
  const vh = window.innerHeight;
  let placement = "bottom";
  let top = rect.bottom + gap;
  if (top + popHeight > vh - 12 && rect.top - popHeight - gap >= 12) {
    top = rect.top - popHeight - gap;
    placement = "top";
  }

  const preferredLeft = align === "end" ? rect.right - popWidth : rect.left;
  const left = clamp(preferredLeft, 12, Math.max(12, window.innerWidth - popWidth - 12));
  popoverEl.dataset.placement = placement;
  popoverEl.style.top = `${top}px`;
  popoverEl.style.left = `${left}px`;
};

export const bindPopoverToggle = ({ triggerEl, popoverEl, key, getOpenKey, canOpen, onOpen }) => {
  if (!triggerEl || !popoverEl) return;
  let pendingCloseKey = null;

  triggerEl.addEventListener("pointerdown", () => {
    pendingCloseKey = popoverEl.matches(":popover-open") && getOpenKey() === key ? key : null;
  });

  triggerEl.addEventListener("click", () => {
    if (canOpen && !canOpen()) return;
    if (pendingCloseKey === key) {
      pendingCloseKey = null;
      return;
    }
    pendingCloseKey = null;
    if (popoverEl.matches(":popover-open") && getOpenKey() === key) {
      popoverEl.hidePopover();
      return;
    }
    onOpen();
  });
};

const isPointerOutsideElement = (event, el) => {
  const rect = el.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
};

const isTargetInsideAny = (target, elements) =>
  target instanceof Node && elements.some((el) => el && el.contains(target));

export const bindOutsideLightDismiss = (entries) => {
  const startedOutside = new Array(entries.length).fill(false);

  const shouldDismiss = (event, entry) =>
    Boolean(
      entry.popoverEl &&
      entry.popoverEl.matches(":popover-open") &&
      isPointerOutsideElement(event, entry.popoverEl) &&
      !isTargetInsideAny(event.target, entry.allowElements())
    );

  document.addEventListener("pointerdown", (event) => {
    entries.forEach((entry, idx) => {
      startedOutside[idx] = shouldDismiss(event, entry);
    });
  });

  document.addEventListener("pointerup", (event) => {
    for (let idx = 0; idx < entries.length; idx += 1) {
      const entry = entries[idx];
      if (startedOutside[idx] && shouldDismiss(event, entry)) {
        startedOutside.fill(false);
        entry.onDismiss();
        return;
      }
    }
    startedOutside.fill(false);
  });
};

export const enableHorizontalScroll = (containerEl) => {
  if (!containerEl) return;
  let isDragging = false;
  let didScroll = false;
  let startX = 0;
  let startScrollLeft = 0;

  const onWindowMove = (event) => {
    if (!isDragging) return;
    const dx = event.clientX - startX;
    if (Math.abs(dx) > 5) {
      didScroll = true;
    }
    if (didScroll) {
      containerEl.scrollLeft = startScrollLeft - dx;
    }
  };

  const endDragScroll = () => {
    if (!isDragging) return;
    isDragging = false;
    window.removeEventListener("pointermove", onWindowMove);
    window.removeEventListener("pointerup", endDragScroll);
    window.removeEventListener("pointercancel", endDragScroll);
    setTimeout(() => {
      didScroll = false;
    }, 0);
  };

  containerEl.addEventListener(
    "wheel",
    (event) => {
      if (containerEl.scrollWidth <= containerEl.clientWidth) return;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        containerEl.scrollLeft += event.deltaY;
      }
    },
    { passive: false }
  );

  containerEl.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if (containerEl.scrollWidth <= containerEl.clientWidth) return;
    isDragging = true;
    didScroll = false;
    startX = event.clientX;
    startScrollLeft = containerEl.scrollLeft;
    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", endDragScroll);
    window.addEventListener("pointercancel", endDragScroll);
  });

  containerEl.addEventListener(
    "click",
    (event) => {
      if (didScroll) {
        event.preventDefault();
        event.stopPropagation();
        didScroll = false;
      }
    },
    true
  );
};

export const validateClientUrl = (raw) => {
  const trimmed = raw.trim();
  if (!trimmed) return "";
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

export const triggerBlobDownload = (objectUrl, filename) => {
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
};
