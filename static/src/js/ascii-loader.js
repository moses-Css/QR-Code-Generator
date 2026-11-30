import { clamp, getHexContrast } from "./color.js";

const ASCII_MATRIX_SIZE = 21;
const ASCII_STYLE_RAMPS = {
  square: ["", "·", "░", "▒", "▓", "█"],
  rounded: ["", "·", "░", "▒", "▓", "█"],
  dotted: ["", "·", "◦", "○", "◉", "●"],
  gapped: ["", "·", "▫", "▪", "▪", "■"],
};

const getAsciiEyeModule = (r, c, size) => {
  const inTopLeft = r < 7 && c < 7;
  const inTopRight = r < 7 && c >= size - 7;
  const inBottomLeft = r >= size - 7 && c < 7;
  if (!inTopLeft && !inTopRight && !inBottomLeft) return -1;
  const lr = r < 7 ? r : r - (size - 7);
  const lc = c < 7 ? c : c - (size - 7);
  const isOuter = lr === 0 || lr === 6 || lc === 0 || lc === 6;
  const isCore = lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4;
  return isOuter || isCore ? 5 : 0;
};

const isAsciiEyeGap = (r, c, size) =>
  (r === 7 && (c <= 7 || c >= size - 8)) ||
  (c === 7 && (r <= 7 || r >= size - 8)) ||
  (c === size - 8 && r <= 7) ||
  (r === size - 8 && c <= 7);

export const createAsciiLoader = ({ qrStage, qrAsciiLoader, qrAsciiMatrix, reducedMotionQuery }) => {
  let timer = null;
  let tick = 0;
  let cells = [];

  const ensureCells = () => {
    if (!qrAsciiMatrix || cells.length === ASCII_MATRIX_SIZE * ASCII_MATRIX_SIZE) return;
    const fragment = document.createDocumentFragment();
    cells = [];
    for (let i = 0; i < ASCII_MATRIX_SIZE * ASCII_MATRIX_SIZE; i += 1) {
      const cell = document.createElement("span");
      cell.className = "qr-ascii-cell";
      cells.push(cell);
      fragment.appendChild(cell);
    }
    qrAsciiMatrix.replaceChildren(fragment);
  };

  const renderFrame = (frameTick, style) => {
    if (!qrAsciiMatrix) return;
    ensureCells();
    const size = ASCII_MATRIX_SIZE;
    const ramp = ASCII_STYLE_RAMPS[style] || ASCII_STYLE_RAMPS.square;
    let idx = 0;
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        let level = 0;
        const eyeVal = getAsciiEyeModule(r, c, size);
        if (eyeVal >= 0) {
          level = eyeVal;
        } else if (isAsciiEyeGap(r, c, size)) {
          level = 0;
        } else if (r === 6 || c === 6) {
          level = (r + c) % 2 === 0 ? 5 : 0;
        } else {
          const wave = (Math.sin((r + c) * 0.45 - frameTick * 0.6) + 1) * 0.5;
          const noise = ((r * 19 + c * 37 + Math.floor(frameTick / 2) * 13) % 11) / 10;
          level = clamp(Math.round((wave * 0.65 + noise * 0.35) * 5), 0, 5);
        }
        const ch = ramp[level];
        if (cells[idx].textContent !== ch) {
          cells[idx].textContent = ch;
        }
        idx += 1;
      }
    }
  };

  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    qrStage.classList.remove("is-loading");
  };

  const start = (style, fgHex) => {
    if (!qrAsciiLoader) {
      qrStage.classList.add("is-loading");
      return;
    }
    const ink = getHexContrast(fgHex, "#ffffff") >= 4.5 ? fgHex : "#111827";
    qrAsciiLoader.style.setProperty("--ascii-ink", ink);
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    tick = 0;
    renderFrame(tick, style);
    qrStage.classList.add("is-loading");
    if (!reducedMotionQuery.matches) {
      timer = setInterval(() => {
        tick = (tick + 1) % 120;
        renderFrame(tick, style);
      }, 95);
    }
  };

  return { start, stop };
};
