import argparse
import base64
from datetime import date
import hashlib
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import ipaddress
import json
import mimetypes
import os
from pathlib import Path
import re
import tempfile
from urllib.parse import parse_qs, quote, urlparse

from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError
import qrcode
from qrcode.image.styledpil import StyledPilImage
from qrcode.image.styles.moduledrawers import (
    GappedSquareModuleDrawer,
    RoundedModuleDrawer,
    SquareModuleDrawer,
)
from qrcode.image.styles.moduledrawers.pil import (
    ANTIALIASING_FACTOR,
    StyledPilQRModuleDrawer,
)

BASE_DIR = Path(__file__).resolve().parent
VIEWS_DIR = BASE_DIR / "views"
STATIC_DIR = BASE_DIR / "static"
IMG_ROOT_DIR = STATIC_DIR / "src" / "img"
CSS_DIR = STATIC_DIR / "src" / "css"
JS_DIR = STATIC_DIR / "src" / "js"
QR_IMG_DIR = IMG_ROOT_DIR / "qr"

ERROR_CORRECTION_MAP = {
    "H": qrcode.constants.ERROR_CORRECT_H,
    "Q": qrcode.constants.ERROR_CORRECT_Q,
    "M": qrcode.constants.ERROR_CORRECT_M,
    "L": qrcode.constants.ERROR_CORRECT_L,
}

EC_FALLBACK_ORDER = ("H", "Q", "M", "L")
VALID_STYLES = ("square", "rounded", "dotted", "gapped")
VALID_BG_MODES = ("filled", "transparent")
DEFAULT_QR_COLOR = "#111827"
DEFAULT_BG_COLOR = "#ffffff"
DEFAULT_DEV_URL = "https://example.com"
DEV_MODE = os.environ.get("QR_DEV_MODE", "1").strip().lower() not in ("0", "false", "no")
MAX_URL_LENGTH = 2048
MAX_BODY_BYTES = 8 * 1024 * 1024
MAX_LOGO_BYTES = 5 * 1024 * 1024
PREVIEW_BOX_SIZE = 20
EXPORT_BOX_SIZE = 56
EXPORT_DPI = (300, 300)


def decode_logo_image(raw_logo):
    if not raw_logo:
        return None, ""
    if not isinstance(raw_logo, str):
        raise ValueError("Invalid logo format.")
    cleaned = raw_logo.strip()
    if cleaned.startswith("data:"):
        match = re.match(r"^data:image/(?:png|jpeg|jpg|webp|gif);base64,(.+)$", cleaned, re.IGNORECASE | re.DOTALL)
        if not match:
            raise ValueError("Logo must be a valid PNG, JPEG, WebP, or GIF image.")
        try:
            raw_bytes = base64.b64decode(match.group(1), validate=True)
        except Exception as exc:
            raise ValueError("Invalid base64 logo data.") from exc
    else:
        logo_path = Path(cleaned)
        if not logo_path.is_file():
            raise ValueError("Logo file not found.")
        raw_bytes = logo_path.read_bytes()

    if len(raw_bytes) == 0 or len(raw_bytes) > MAX_LOGO_BYTES:
        raise ValueError("Logo image must be smaller than 5 MB.")

    try:
        opened = Image.open(io.BytesIO(raw_bytes))
        opened = ImageOps.exif_transpose(opened)
        logo_rgba = opened.convert("RGBA")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValueError("Unable to read logo image.") from exc

    logo_digest = hashlib.sha256(raw_bytes).hexdigest()[:10]
    return logo_rgba, logo_digest


def hex_to_rgb(hex_color):
    value = hex_color.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def relative_luminance(rgb):
    channels = []
    for channel in rgb:
        srgb = channel / 255.0
        channels.append(srgb / 12.92 if srgb <= 0.03928 else ((srgb + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def contrast_ratio(lum_a, lum_b):
    lighter = max(lum_a, lum_b)
    darker = min(lum_a, lum_b)
    return (lighter + 0.05) / (darker + 0.05)


def normalize_bg_mode(raw_mode):
    mode = (raw_mode or "filled").strip().lower()
    if mode not in VALID_BG_MODES:
        raise ValueError("Background mode must be filled or transparent.")
    return mode


def compute_logo_clear_box(qr):
    n = qr.modules_count
    clear_modules = max(5, round(n * 0.28))
    if clear_modules % 2 == 0:
        clear_modules += 1
    clear_modules = min(clear_modules, max(5, n - 16))
    offset_mod = (n - clear_modules) // 2
    return offset_mod, clear_modules


def clear_center_modules(qr):
    offset_mod, clear_modules = compute_logo_clear_box(qr)
    for row in range(offset_mod, offset_mod + clear_modules):
        for col in range(offset_mod, offset_mod + clear_modules):
            qr.modules[row][col] = False


def composite_center_logo(qr_img, qr, logo_rgba, bg_color=DEFAULT_BG_COLOR):
    bs = qr_img.box_size if hasattr(qr_img, "box_size") else 18
    b = qr.border
    offset_mod, clear_modules = compute_logo_clear_box(qr)
    box_x0 = (b + offset_mod) * bs
    box_y0 = (b + offset_mod) * bs
    box_px = clear_modules * bs

    canvas = qr_img.convert("RGBA")
    if bg_color is None:
        canvas.paste((0, 0, 0, 0), (box_x0, box_y0, box_x0 + box_px, box_y0 + box_px))
    else:
        bg_rgb = hex_to_rgb(bg_color)
        draw = ImageDraw.Draw(canvas)
        draw.rectangle(
            (box_x0, box_y0, box_x0 + box_px - 1, box_y0 + box_px - 1),
            fill=(bg_rgb[0], bg_rgb[1], bg_rgb[2], 255),
        )

    inner_pad = max(8, round(box_px * 0.07))
    logo_target = max(16, box_px - inner_pad * 2)
    fitted = ImageOps.contain(logo_rgba, (logo_target, logo_target), method=Image.Resampling.LANCZOS)
    square_logo = Image.new("RGBA", (logo_target, logo_target), (255, 255, 255, 0))
    paste_x = (logo_target - fitted.width) // 2
    paste_y = (logo_target - fitted.height) // 2
    square_logo.paste(fitted, (paste_x, paste_y), fitted)

    canvas.alpha_composite(square_logo, (box_x0 + inner_pad, box_y0 + inner_pad))
    return canvas if bg_color is None else canvas.convert("RGB")


def normalize_hex_color(raw_color, default=DEFAULT_QR_COLOR):
    if raw_color is None or raw_color == "":
        return default
    if not isinstance(raw_color, str):
        raise ValueError("Color must be a hex string.")
    cleaned = raw_color.strip()
    if cleaned.startswith("#"):
        cleaned = cleaned[1:]
    if re.fullmatch(r"[0-9A-Fa-f]{3}", cleaned):
        cleaned = "".join(ch * 2 for ch in cleaned)
    elif not re.fullmatch(r"[0-9A-Fa-f]{6}", cleaned):
        raise ValueError("Enter a valid hex color, for example #111827.")
    return f"#{cleaned.lower()}"


def ensure_directories():
    for directory in (VIEWS_DIR, QR_IMG_DIR, CSS_DIR, JS_DIR):
        directory.mkdir(parents=True, exist_ok=True)


class SpacedCircleModuleDrawer(StyledPilQRModuleDrawer):
    def __init__(self, size_ratio=0.72):
        self.size_ratio = size_ratio
        self.circle = None

    def initialize(self, *args, **kwargs):
        super().initialize(*args, **kwargs)
        box_size = self.img.box_size
        fake_size = box_size * ANTIALIASING_FACTOR
        margin = (1 - self.size_ratio) * fake_size / 2
        self.circle = Image.new(
            self.img.mode,
            (fake_size, fake_size),
            self.img.color_mask.back_color,
        )
        ImageDraw.Draw(self.circle).ellipse(
            (margin, margin, fake_size - margin, fake_size - margin),
            fill=self.img.paint_color,
        )
        self.circle = self.circle.resize((box_size, box_size), Image.Resampling.LANCZOS)

    def drawrect(self, box, is_active):
        if is_active:
            self.img._img.paste(self.circle, (box[0][0], box[0][1]))


class SmoothEyeDrawer(StyledPilQRModuleDrawer):
    needs_neighbors = False

    def initialize(self, *args, **kwargs):
        super().initialize(*args, **kwargs)
        bs = self.img.box_size
        scale = ANTIALIASING_FACTOR
        eye_px = 7 * bs
        fake_px = eye_px * scale
        eye_img = Image.new(
            self.img.mode,
            (fake_px, fake_px),
            self.img.color_mask.back_color,
        )
        draw = ImageDraw.Draw(eye_img)
        draw.rounded_rectangle(
            (0, 0, fake_px - 1, fake_px - 1),
            radius=int(2.0 * bs * scale),
            fill=self.img.paint_color,
        )
        pad1 = bs * scale
        draw.rounded_rectangle(
            (pad1, pad1, fake_px - pad1 - 1, fake_px - pad1 - 1),
            radius=int(1.25 * bs * scale),
            fill=self.img.color_mask.back_color,
        )
        pad2 = 2 * bs * scale
        draw.rounded_rectangle(
            (pad2, pad2, fake_px - pad2 - 1, fake_px - pad2 - 1),
            radius=int(0.8 * bs * scale),
            fill=self.img.paint_color,
        )
        self.eye_sprite = eye_img.resize((eye_px, eye_px), Image.Resampling.LANCZOS)

    def drawrect(self, box, is_active):
        return


def build_drawers(style):
    if style == "square":
        return SquareModuleDrawer(), SquareModuleDrawer()
    if style == "rounded":
        return RoundedModuleDrawer(radius_ratio=1.0), RoundedModuleDrawer(radius_ratio=0.75)
    if style == "dotted":
        return SpacedCircleModuleDrawer(size_ratio=0.82), SmoothEyeDrawer()
    if style == "gapped":
        return GappedSquareModuleDrawer(size_ratio=0.76), SquareModuleDrawer()
    raise ValueError(f"Unsupported style: {style}")


def is_valid_hostname(hostname):
    if not hostname or len(hostname) > 253:
        return False
    if hostname.lower() == "localhost":
        return True
    try:
        ipaddress.ip_address(hostname)
        return True
    except ValueError:
        pass
    try:
        ascii_host = hostname.encode("idna").decode("ascii")
    except UnicodeError:
        return False
    if "." not in ascii_host:
        return False
    labels = ascii_host.split(".")
    label_pattern = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
    if not all(label_pattern.match(label) for label in labels):
        return False
    if len(labels[-1]) < 2 or labels[-1].isdigit():
        return False
    return True


def normalize_and_validate_url(raw_url):
    if raw_url is None:
        raw_url = ""
    if not isinstance(raw_url, str):
        raise ValueError("URL must be a text string.")
    cleaned = raw_url.strip()
    if not cleaned:
        if DEV_MODE:
            return DEFAULT_DEV_URL
        raise ValueError("Please paste a link before generating.")
    if len(cleaned) > MAX_URL_LENGTH:
        raise ValueError(f"Link exceeds maximum length of {MAX_URL_LENGTH} characters.")
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise ValueError("Link cannot contain spaces or control characters.")

    scheme_match = re.match(r"^([A-Za-z][A-Za-z0-9+.-]*):(.*)$", cleaned)
    if scheme_match:
        scheme_lower = scheme_match.group(1).lower()
        rest = scheme_match.group(2)
        if scheme_lower not in ("http", "https"):
            raise ValueError("Only http and https links are supported.")
        if not rest.startswith("//"):
            raise ValueError("Enter a valid link, for example https://example.com.")
        candidate = f"{scheme_lower}:{rest}"
    else:
        candidate = f"https://{cleaned}"

    try:
        parsed = urlparse(candidate)
        _ = parsed.port
    except ValueError as exc:
        raise ValueError("Link contains an invalid port or host.") from exc

    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Enter a valid link, for example https://example.com.")
    if not is_valid_hostname(parsed.hostname):
        raise ValueError("Enter a valid domain or IP address, for example https://example.com.")

    return candidate


def sanitize_host_slug(hostname):
    slug = re.sub(r"[^a-z0-9]+", "-", (hostname or "link").lower()).strip("-")
    if not slug:
        return "link"
    return slug[:40].strip("-") or "link"


def build_qr_output_path(
    encoded_url, style, ec_level, hex_color, bg_mode="filled", bg_color=DEFAULT_BG_COLOR, logo_digest=""
):
    parsed = urlparse(encoded_url)
    today_folder = date.today().isoformat()
    host_slug = sanitize_host_slug(parsed.hostname)
    bg_key = "transparent" if bg_mode == "transparent" else (bg_color or DEFAULT_BG_COLOR)
    digest = hashlib.sha256(
        f"v17|{encoded_url}|{ec_level}|{hex_color}|{bg_key}|{logo_digest}".encode("utf-8")
    ).hexdigest()[:12]
    filename = f"{digest}_{style}.png"
    target_dir = QR_IMG_DIR / today_folder / host_slug
    target_dir.mkdir(parents=True, exist_ok=True)
    full_path = target_dir / filename
    relative_path = full_path.relative_to(BASE_DIR).as_posix()
    web_url = f"/{relative_path}"
    return full_path, relative_path, web_url


def score_sparse_matrix(qr, ignore_center=False):
    mods = qr.modules
    n = qr.modules_count
    off = clear_end = -1
    if ignore_center:
        off, clear_modules = compute_logo_clear_box(qr)
        clear_end = off + clear_modules
    dots = 0
    adjacent = 0
    for r_idx in range(n):
        row = mods[r_idx]
        for c_idx in range(n):
            if ignore_center and off <= r_idx < clear_end and off <= c_idx < clear_end:
                continue
            if not row[c_idx]:
                continue
            dots += 1
            if c_idx + 1 < n and mods[r_idx][c_idx + 1]:
                if not (ignore_center and off <= r_idx < clear_end and off <= c_idx + 1 < clear_end):
                    adjacent += 1
            if r_idx + 1 < n and mods[r_idx + 1][c_idx]:
                if not (ignore_center and off <= r_idx + 1 < clear_end and off <= c_idx < clear_end):
                    adjacent += 1
    return adjacent * 2 + dots


def build_qr_for_ec(encoded_url, ec_level, box_size=EXPORT_BOX_SIZE):
    qr = qrcode.QRCode(
        version=None,
        error_correction=ERROR_CORRECTION_MAP[ec_level],
        box_size=box_size,
        border=4,
    )
    qr.add_data(encoded_url)
    qr.make(fit=True)
    return qr


def make_qr_matrix(encoded_url, preferred_ec="M", optimize_sparse=False, has_logo=False, box_size=EXPORT_BOX_SIZE):
    if has_logo:
        effective_ec = "H"
    elif optimize_sparse:
        effective_ec = "L"
    else:
        effective_ec = preferred_ec
    start_idx = EC_FALLBACK_ORDER.index(effective_ec) if effective_ec in EC_FALLBACK_ORDER else 0
    last_error = None
    for ec_level in EC_FALLBACK_ORDER[start_idx:]:
        try:
            qr = build_qr_for_ec(encoded_url, ec_level, box_size=box_size)
            used_ec = ec_level
            if has_logo and ec_level == "H" and qr.version >= 5:
                q_qr = build_qr_for_ec(encoded_url, "Q", box_size=box_size)
                qr = q_qr
                used_ec = "Q"
            if not optimize_sparse:
                return qr, used_ec
            best_qr = qr
            best_score = score_sparse_matrix(qr, ignore_center=has_logo)
            for mask_idx in range(8):
                candidate = qrcode.QRCode(
                    version=qr.version,
                    error_correction=ERROR_CORRECTION_MAP[used_ec],
                    box_size=box_size,
                    border=4,
                    mask_pattern=mask_idx,
                )
                candidate.add_data(encoded_url)
                candidate.make(fit=False)
                score = score_sparse_matrix(candidate, ignore_center=has_logo)
                if score < best_score:
                    best_score = score
                    best_qr = candidate
            return best_qr, used_ec
        except qrcode.exceptions.DataOverflowError as exc:
            last_error = exc
    raise ValueError("Link is too long to encode into a QR code.") from last_error


def render_qr_image(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
    box_size=EXPORT_BOX_SIZE,
):
    normalized_style = (style or "square").strip().lower()
    if normalized_style not in VALID_STYLES:
        raise ValueError("Style must be one of: square, rounded, dotted, gapped.")

    preferred_ec = (error_correction or "M").strip().upper()
    if preferred_ec not in ERROR_CORRECTION_MAP:
        preferred_ec = "M"

    normalized_color = normalize_hex_color(color, default=DEFAULT_QR_COLOR)
    normalized_bg_mode = normalize_bg_mode(bg_mode)
    normalized_bg_color = (
        None if normalized_bg_mode == "transparent" else normalize_hex_color(bg_color, default=DEFAULT_BG_COLOR)
    )
    if normalized_bg_color is not None:
        fg_lum = relative_luminance(hex_to_rgb(normalized_color))
        bg_lum = relative_luminance(hex_to_rgb(normalized_bg_color))
        chosen_contrast = contrast_ratio(fg_lum, bg_lum)
    else:
        chosen_contrast = None
    encoded_url = normalize_and_validate_url(raw_url)
    logo_rgba, logo_digest = decode_logo_image(logo)
    has_logo = logo_rgba is not None

    qr, used_ec = make_qr_matrix(
        encoded_url,
        preferred_ec=preferred_ec,
        optimize_sparse=(normalized_style == "dotted"),
        has_logo=has_logo,
        box_size=box_size,
    )
    if has_logo:
        clear_center_modules(qr)

    module_drawer, eye_drawer = build_drawers(normalized_style)
    styled_img = qr.make_image(
        image_factory=StyledPilImage,
        module_drawer=module_drawer,
        eye_drawer=eye_drawer,
    )
    bs = styled_img.box_size
    if isinstance(eye_drawer, SmoothEyeDrawer):
        n = qr.modules_count
        b = qr.border
        for row, col in ((b, b), (b, b + n - 7), (b + n - 7, b)):
            styled_img._img.paste(eye_drawer.eye_sprite, (col * bs, row * bs))
    if normalized_bg_mode == "transparent":
        gray = styled_img.convert("L")
        alpha = ImageOps.invert(gray)
        fg_rgb = hex_to_rgb(normalized_color)
        final_img = Image.new("RGBA", gray.size, (fg_rgb[0], fg_rgb[1], fg_rgb[2], 255))
        final_img.putalpha(alpha)
    else:
        final_img = ImageOps.colorize(
            styled_img.convert("L"), black=normalized_color, white=normalized_bg_color
        )
    if has_logo:
        final_img.box_size = bs
        final_img = composite_center_logo(final_img, qr, logo_rgba, bg_color=normalized_bg_color)
    return (
        final_img,
        encoded_url,
        normalized_style,
        normalized_color,
        normalized_bg_mode,
        normalized_bg_color,
        chosen_contrast,
        used_ec,
        qr,
        logo_digest,
    )


def render_qr_preview_bytes(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
):
    final_img, _, _, _, _, _, _, _, _, _ = render_qr_image(
        raw_url=raw_url,
        style=style,
        error_correction=error_correction,
        color=color,
        bg_mode=bg_mode,
        bg_color=bg_color,
        logo=logo,
        box_size=PREVIEW_BOX_SIZE,
    )
    buffer = io.BytesIO()
    final_img.save(buffer, format="PNG", compress_level=1)
    return buffer.getvalue()


def render_qr_export_bytes(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
):
    (
        final_img,
        encoded_url,
        normalized_style,
        normalized_color,
        normalized_bg_mode,
        normalized_bg_color,
        chosen_contrast,
        used_ec,
        qr,
        _,
    ) = render_qr_image(
        raw_url=raw_url,
        style=style,
        error_correction=error_correction,
        color=color,
        bg_mode=bg_mode,
        bg_color=bg_color,
        logo=logo,
        box_size=EXPORT_BOX_SIZE,
    )
    buffer = io.BytesIO()
    final_img.save(buffer, format="PNG", optimize=True, dpi=EXPORT_DPI)
    parsed = urlparse(encoded_url)
    host_slug = sanitize_host_slug(parsed.hostname)
    return {
        "png_bytes": buffer.getvalue(),
        "url": encoded_url,
        "style": normalized_style,
        "color": normalized_color,
        "bg_mode": normalized_bg_mode,
        "bg_color": normalized_bg_color,
        "contrast_ratio": round(chosen_contrast, 2) if chosen_contrast is not None else None,
        "error_correction": used_ec,
        "version": qr.version,
        "modules": qr.modules_count,
        "size": list(final_img.size),
        "filename": f"qr-{host_slug}-{normalized_style}.png",
    }


def is_finder_module(row, col, modules_count):
    return (
        (row < 7 and col < 7)
        or (row < 7 and col >= modules_count - 7)
        or (row >= modules_count - 7 and col < 7)
    )


def svg_rounded_rect_path(x, y, size, radius):
    r = min(radius, size / 2)
    return (
        f"M{x + r:.2f},{y:.2f}"
        f"h{size - 2 * r:.2f}"
        f"a{r:.2f},{r:.2f} 0 0 1 {r:.2f},{r:.2f}"
        f"v{size - 2 * r:.2f}"
        f"a{r:.2f},{r:.2f} 0 0 1 -{r:.2f},{r:.2f}"
        f"h-{size - 2 * r:.2f}"
        f"a{r:.2f},{r:.2f} 0 0 1 -{r:.2f},-{r:.2f}"
        f"v-{size - 2 * r:.2f}"
        f"a{r:.2f},{r:.2f} 0 0 1 {r:.2f},-{r:.2f}z"
    )


def svg_rounded_cell_path(x0, y0, x1, y1, r_tl, r_tr, r_br, r_bl):
    parts = [f"M{x0 + r_tl:.2f},{y0:.2f}"]
    parts.append(f"H{x1 - r_tr:.2f}")
    if r_tr > 0:
        parts.append(f"A{r_tr:.2f},{r_tr:.2f} 0 0 1 {x1:.2f},{y0 + r_tr:.2f}")
    parts.append(f"V{y1 - r_br:.2f}")
    if r_br > 0:
        parts.append(f"A{r_br:.2f},{r_br:.2f} 0 0 1 {x1 - r_br:.2f},{y1:.2f}")
    parts.append(f"H{x0 + r_bl:.2f}")
    if r_bl > 0:
        parts.append(f"A{r_bl:.2f},{r_bl:.2f} 0 0 1 {x0:.2f},{y1 - r_bl:.2f}")
    parts.append(f"V{y0 + r_tl:.2f}")
    if r_tl > 0:
        parts.append(f"A{r_tl:.2f},{r_tl:.2f} 0 0 1 {x0 + r_tl:.2f},{y0:.2f}")
    parts.append("Z")
    return "".join(parts)


def render_qr_svg_bytes(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
):
    normalized_style = (style or "square").strip().lower()
    if normalized_style not in VALID_STYLES:
        raise ValueError("Style must be one of: square, rounded, dotted, gapped.")

    preferred_ec = (error_correction or "M").strip().upper()
    if preferred_ec not in ERROR_CORRECTION_MAP:
        preferred_ec = "M"

    normalized_color = normalize_hex_color(color, default=DEFAULT_QR_COLOR)
    normalized_bg_mode = normalize_bg_mode(bg_mode)
    normalized_bg_color = (
        None if normalized_bg_mode == "transparent" else normalize_hex_color(bg_color, default=DEFAULT_BG_COLOR)
    )
    encoded_url = normalize_and_validate_url(raw_url)
    logo_rgba, _ = decode_logo_image(logo)
    has_logo = logo_rgba is not None

    qr, _ = make_qr_matrix(
        encoded_url,
        preferred_ec=preferred_ec,
        optimize_sparse=(normalized_style == "dotted"),
        has_logo=has_logo,
    )
    if has_logo:
        clear_center_modules(qr)

    cell = 10
    n = qr.modules_count
    b = qr.border
    total = (n + b * 2) * cell
    mods = qr.modules

    svg_parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" width="{total}" height="{total}" shape-rendering="geometricPrecision">'
    ]
    if normalized_bg_color is not None:
        svg_parts.append(f'<rect width="{total}" height="{total}" fill="{normalized_bg_color}"/>')

    finder_origins = ((0, 0), (0, n - 7), (n - 7, 0))
    eye_paths = []
    for fr, fc in finder_origins:
        fx = (b + fc) * cell
        fy = (b + fr) * cell
        if normalized_style == "dotted":
            eye_paths.append(svg_rounded_rect_path(fx, fy, 70, 20))
            eye_paths.append(svg_rounded_rect_path(fx + 10, fy + 10, 50, 12.5))
            eye_paths.append(svg_rounded_rect_path(fx + 20, fy + 20, 30, 8))
        elif normalized_style == "rounded":
            eye_paths.append(svg_rounded_rect_path(fx, fy, 70, 15))
            eye_paths.append(svg_rounded_rect_path(fx + 10, fy + 10, 50, 9))
            eye_paths.append(svg_rounded_rect_path(fx + 20, fy + 20, 30, 5))
        else:
            eye_paths.append(f"M{fx},{fy}h70v70h-70z")
            eye_paths.append(f"M{fx + 10},{fy + 10}h50v50h-50z")
            eye_paths.append(f"M{fx + 20},{fy + 20}h30v30h-30z")

    svg_parts.append(f'<path fill="{normalized_color}" fill-rule="evenodd" d="{" ".join(eye_paths)}"/>')

    if normalized_style == "dotted":
        circles = []
        radius = 4.1
        for r in range(n):
            for c in range(n):
                if is_finder_module(r, c, n) or not mods[r][c]:
                    continue
                cx = (b + c) * cell + 5
                cy = (b + r) * cell + 5
                circles.append(f'<circle cx="{cx}" cy="{cy}" r="{radius}"/>')
        if circles:
            svg_parts.append(f'<g fill="{normalized_color}">{"".join(circles)}</g>')
    elif normalized_style == "gapped":
        rects = []
        for r in range(n):
            for c in range(n):
                if is_finder_module(r, c, n) or not mods[r][c]:
                    continue
                x = (b + c) * cell + 1.2
                y = (b + r) * cell + 1.2
                rects.append(f'<rect x="{x:.1f}" y="{y:.1f}" width="7.6" height="7.6"/>')
        if rects:
            svg_parts.append(f'<g fill="{normalized_color}">{"".join(rects)}</g>')
    elif normalized_style == "rounded":
        blobs = []
        overlap = 0.08
        for r in range(n):
            for c in range(n):
                if is_finder_module(r, c, n) or not mods[r][c]:
                    continue
                up = r > 0 and not is_finder_module(r - 1, c, n) and mods[r - 1][c]
                down = r + 1 < n and not is_finder_module(r + 1, c, n) and mods[r + 1][c]
                left = c > 0 and not is_finder_module(r, c - 1, n) and mods[r][c - 1]
                right = c + 1 < n and not is_finder_module(r, c + 1, n) and mods[r][c + 1]
                x0 = (b + c) * cell - (overlap if left else 0)
                y0 = (b + r) * cell - (overlap if up else 0)
                x1 = (b + c + 1) * cell + (overlap if right else 0)
                y1 = (b + r + 1) * cell + (overlap if down else 0)
                r_tl = 0 if (up or left) else 5
                r_tr = 0 if (up or right) else 5
                r_br = 0 if (down or right) else 5
                r_bl = 0 if (down or left) else 5
                blobs.append(svg_rounded_cell_path(x0, y0, x1, y1, r_tl, r_tr, r_br, r_bl))
        if blobs:
            svg_parts.append(f'<path fill="{normalized_color}" d="{"".join(blobs)}"/>')
    else:
        rects = []
        for r in range(n):
            c = 0
            while c < n:
                if is_finder_module(r, c, n) or not mods[r][c]:
                    c += 1
                    continue
                start = c
                while c < n and not is_finder_module(r, c, n) and mods[r][c]:
                    c += 1
                x = (b + start) * cell
                y = (b + r) * cell
                w = (c - start) * cell
                rects.append(f'<rect x="{x}" y="{y}" width="{w}" height="{cell}"/>')
        if rects:
            svg_parts.append(f'<g fill="{normalized_color}">{"".join(rects)}</g>')

    if has_logo:
        offset_mod, clear_modules = compute_logo_clear_box(qr)
        box_u = clear_modules * cell
        inner_pad_u = max(3.5, round(box_u * 0.07, 2))
        logo_u = max(10.0, round(box_u - inner_pad_u * 2, 2))
        logo_x = round((b + offset_mod) * cell + inner_pad_u, 2)
        logo_y = round((b + offset_mod) * cell + inner_pad_u, 2)
        logo_buf = io.BytesIO()
        logo_rgba.save(logo_buf, format="PNG", optimize=True)
        logo_b64 = base64.b64encode(logo_buf.getvalue()).decode("ascii")
        svg_parts.append(
            f'<image x="{logo_x}" y="{logo_y}" width="{logo_u}" height="{logo_u}" href="data:image/png;base64,{logo_b64}" preserveAspectRatio="xMidYMid meet"/>'
        )

    svg_parts.append("</svg>")
    parsed = urlparse(encoded_url)
    host_slug = sanitize_host_slug(parsed.hostname)
    return {
        "svg_bytes": "".join(svg_parts).encode("utf-8"),
        "url": encoded_url,
        "style": normalized_style,
        "filename": f"qr-{host_slug}-{normalized_style}.svg",
    }


def generate_qr_code(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
):
    ensure_directories()
    (
        final_img,
        encoded_url,
        normalized_style,
        normalized_color,
        normalized_bg_mode,
        normalized_bg_color,
        chosen_contrast,
        used_ec,
        qr,
        logo_digest,
    ) = render_qr_image(
        raw_url=raw_url,
        style=style,
        error_correction=error_correction,
        color=color,
        bg_mode=bg_mode,
        bg_color=bg_color,
        logo=logo,
    )
    output_path, relative_path, image_url = build_qr_output_path(
        encoded_url,
        normalized_style,
        used_ec,
        normalized_color,
        bg_mode=normalized_bg_mode,
        bg_color=normalized_bg_color,
        logo_digest=logo_digest,
    )

    with tempfile.NamedTemporaryFile(
        dir=output_path.parent,
        prefix=".tmp_qr_",
        suffix=".png",
        delete=False,
    ) as tmp_file:
        tmp_path = Path(tmp_file.name)
    try:
        final_img.save(tmp_path, format="PNG", optimize=True, dpi=EXPORT_DPI)
        os.replace(tmp_path, output_path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)

    return {
        "ok": True,
        "url": encoded_url,
        "style": normalized_style,
        "color": normalized_color,
        "bg_mode": normalized_bg_mode,
        "bg_color": normalized_bg_color,
        "contrast_ratio": round(chosen_contrast, 2) if chosen_contrast is not None else None,
        "error_correction": used_ec,
        "version": qr.version,
        "modules": qr.modules_count,
        "size": list(final_img.size),
        "file_path": relative_path,
        "image_url": image_url,
    }


class QRRequestHandler(BaseHTTPRequestHandler):
    server_version = "QRGenerator/1.0"

    def log_message(self, format, *args):
        return

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, file_path, content_type=None, download_name=None, no_store=False):
        if not file_path.is_file():
            self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "File not found."})
            return
        data = file_path.read_bytes()
        resolved_type = content_type or mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"
        if resolved_type.startswith("text/") or resolved_type == "application/javascript":
            resolved_type = f"{resolved_type}; charset=utf-8"
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", resolved_type)
        self.send_header("Content-Length", str(len(data)))
        if download_name:
            self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        if no_store:
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "public, max-age=3600")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        parsed = urlparse(self.path)
        req_path = parsed.path

        if req_path in ("/", "/views/index.html"):
            self.send_file(VIEWS_DIR / "index.html", content_type="text/html", no_store=True)
            return

        if req_path == "/api/health":
            self.send_json(HTTPStatus.OK, {"ok": True})
            return

        if req_path == "/api/download":
            params = parse_qs(parsed.query)
            requested = (params.get("file") or [""])[0].lstrip("/")
            candidate = (BASE_DIR / requested).resolve()
            if not candidate.is_relative_to(QR_IMG_DIR.resolve()) or not candidate.is_file():
                self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "QR image not found."})
                return
            host_part = sanitize_host_slug(candidate.parent.name)
            download_name = f"qr-{host_part}-{candidate.stem}.png"
            self.send_file(candidate, content_type="image/png", download_name=download_name, no_store=True)
            return

        if req_path.startswith("/static/"):
            rel_path = req_path.lstrip("/")
            candidate = (BASE_DIR / rel_path).resolve()
            if not candidate.is_relative_to(STATIC_DIR.resolve()):
                self.send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Access denied."})
                return
            self.send_file(candidate, no_store=True)
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found."})

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path not in ("/api/generate", "/api/preview"):
            self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found."})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid Content-Length."})
            return

        if content_length <= 0 or content_length > MAX_BODY_BYTES:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid request payload size."})
            return

        raw_body = self.rfile.read(content_length)
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON body."})
            return

        if not isinstance(payload, dict):
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "JSON object expected."})
            return

        try:
            if parsed.path == "/api/preview":
                png_bytes = render_qr_preview_bytes(
                    raw_url=payload.get("url", ""),
                    style=payload.get("style", "square"),
                    error_correction=payload.get("error_correction", "M"),
                    color=payload.get("color", DEFAULT_QR_COLOR),
                    bg_mode=payload.get("bg_mode", "filled"),
                    bg_color=payload.get("bg_color", DEFAULT_BG_COLOR),
                    logo=payload.get("logo"),
                )
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/png")
                self.send_header("Content-Length", str(len(png_bytes)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(png_bytes)
                return

            export_format = (payload.get("format") or "png").strip().lower()
            if export_format not in ("png", "svg"):
                raise ValueError("Format must be png or svg.")

            if export_format == "svg":
                exported_svg = render_qr_svg_bytes(
                    raw_url=payload.get("url", ""),
                    style=payload.get("style", "square"),
                    error_correction=payload.get("error_correction", "M"),
                    color=payload.get("color", DEFAULT_QR_COLOR),
                    bg_mode=payload.get("bg_mode", "filled"),
                    bg_color=payload.get("bg_color", DEFAULT_BG_COLOR),
                    logo=payload.get("logo"),
                )
                svg_bytes = exported_svg["svg_bytes"]
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/svg+xml; charset=utf-8")
                self.send_header("Content-Length", str(len(svg_bytes)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-QR-Url", quote(exported_svg["url"], safe=""))
                self.send_header("X-QR-Style", exported_svg["style"])
                self.send_header("X-QR-Filename", exported_svg["filename"])
                self.end_headers()
                self.wfile.write(svg_bytes)
                return

            exported = render_qr_export_bytes(
                raw_url=payload.get("url", ""),
                style=payload.get("style", "square"),
                error_correction=payload.get("error_correction", "M"),
                color=payload.get("color", DEFAULT_QR_COLOR),
                bg_mode=payload.get("bg_mode", "filled"),
                bg_color=payload.get("bg_color", DEFAULT_BG_COLOR),
                logo=payload.get("logo"),
            )
            png_bytes = exported["png_bytes"]
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(png_bytes)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-QR-Url", quote(exported["url"], safe=""))
            self.send_header("X-QR-Style", exported["style"])
            self.send_header("X-QR-Filename", exported["filename"])
            self.end_headers()
            self.wfile.write(png_bytes)
        except ValueError as exc:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
        except Exception:
            self.send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"ok": False, "error": "Failed to generate QR code."},
            )


def run_server(host, port):
    server = ThreadingHTTPServer((host, port), QRRequestHandler)
    print(f"QR Code Generator running at http://{host}:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def main():
    parser = argparse.ArgumentParser(description="QR Code Generator")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    parser.add_argument("--url", help="Generate a single QR code via CLI")
    parser.add_argument("--style", default="square", choices=VALID_STYLES)
    parser.add_argument("--ec", default="M", choices=EC_FALLBACK_ORDER)
    parser.add_argument("--color", default=DEFAULT_QR_COLOR)
    parser.add_argument("--bg-mode", default="filled", choices=VALID_BG_MODES)
    parser.add_argument("--bg-color", default=DEFAULT_BG_COLOR)
    parser.add_argument("--logo", default=None)
    args = parser.parse_args()

    if args.url:
        result = generate_qr_code(
            args.url,
            style=args.style,
            error_correction=args.ec,
            color=args.color,
            bg_mode=args.bg_mode,
            bg_color=args.bg_color,
            logo=args.logo,
        )
        print(json.dumps(result, indent=2))
        return

    run_server(args.host, args.port)


if __name__ == "__main__":
    main()
