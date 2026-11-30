export const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export const hsbToRgb = (h, s, b) => {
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

export const rgbToHsb = (r, g, b, fallbackHue = 0) => {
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

export const rgbToHex = (r, g, b) => {
  const toHex = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
};

export const parseHexColor = (raw) => {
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

export const hexToRgb = (hex) => {
  const num = parseInt(hex.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
};

export const relativeLuminance = (r, g, b) => {
  const linear = [r, g, b].map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};

export const contrastRatio = (lumA, lumB) => {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
};

export const getHexLuminance = (hex) => {
  const { r, g, b } = hexToRgb(hex);
  return relativeLuminance(r, g, b);
};

export const getHexContrast = (hexA, hexB) => contrastRatio(getHexLuminance(hexA), getHexLuminance(hexB));

const shiftHsbToward = (hsb, goDarker, t) => {
  if (goDarker) {
    const rgb = hsbToRgb(hsb.h, hsb.s, hsb.b * (1 - t));
    return rgbToHex(rgb.r, rgb.g, rgb.b);
  }
  const upRange = 100 - hsb.b;
  const total = upRange + hsb.s;
  if (total === 0) return "#ffffff";
  const step = t * total;
  if (step <= upRange) {
    const rgb = hsbToRgb(hsb.h, hsb.s, hsb.b + step);
    return rgbToHex(rgb.r, rgb.g, rgb.b);
  }
  const sNext = Math.max(0, hsb.s - (step - upRange));
  const rgb = hsbToRgb(hsb.h, sNext, 100);
  return rgbToHex(rgb.r, rgb.g, rgb.b);
};

export const findAccessibleSingleColor = (targetHex, anchorHex, minRatio = 4.55) => {
  const rgb = hexToRgb(targetHex);
  const hsb = rgbToHsb(rgb.r, rgb.g, rgb.b, 0);
  const canDark = getHexContrast("#000000", anchorHex) >= minRatio;
  const canLight = getHexContrast("#ffffff", anchorHex) >= minRatio;
  const preferDark = getHexLuminance(anchorHex) > 0.179;
  const order = [preferDark, !preferDark];

  for (const goDark of order) {
    if (goDark && !canDark) continue;
    if (!goDark && !canLight) continue;
    let lo = 0;
    let hi = 1;
    let best = goDark ? "#000000" : "#ffffff";
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      const cand = shiftHsbToward(hsb, goDark, mid);
      if (getHexContrast(cand, anchorHex) >= minRatio) {
        best = cand;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return best;
  }

  return getHexContrast("#000000", anchorHex) >= getHexContrast("#ffffff", anchorHex)
    ? "#000000"
    : "#ffffff";
};

export const findAccessibleBothColors = (currentFg, currentBg, minRatio = 4.6) => {
  const fgRgb = hexToRgb(currentFg);
  const bgRgb = hexToRgb(currentBg);
  const fgHsb = rgbToHsb(fgRgb.r, fgRgb.g, fgRgb.b, 0);
  const bgHsb = rgbToHsb(bgRgb.r, bgRgb.g, bgRgb.b, 0);
  const fgDarker = getHexLuminance(currentFg) <= getHexLuminance(currentBg);
  let lo = 0;
  let hi = 1;
  let bestFg = fgDarker ? "#000000" : "#ffffff";
  let bestBg = fgDarker ? "#ffffff" : "#000000";

  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    const candFg = shiftHsbToward(fgHsb, fgDarker, mid);
    const candBg = shiftHsbToward(bgHsb, !fgDarker, mid);
    if (getHexContrast(candFg, candBg) >= minRatio) {
      bestFg = candFg;
      bestBg = candBg;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return { fg: bestFg, bg: bestBg };
};
