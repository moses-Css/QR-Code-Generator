import base64
import hashlib
import io
import ipaddress
import os
from pathlib import Path
import re
from urllib.parse import urlparse

from PIL import Image, ImageOps, UnidentifiedImageError
import qrcode

BASE_DIR = Path(__file__).resolve().parent.parent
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
DEFAULT_BG_COLOR = "#fdfdfd"
DEFAULT_DEV_URL = "https://example.com"
DEV_MODE = os.environ.get("QR_DEV_MODE", "1").strip().lower() not in ("0", "false", "no")
MAX_URL_LENGTH = 2048
MAX_BODY_BYTES = 8 * 1024 * 1024
MAX_LOGO_BYTES = 5 * 1024 * 1024

HOST_LABEL_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
URL_SCHEME_RE = re.compile(r"^([A-Za-z][A-Za-z0-9+.-]*):(.*)$")
DATA_IMAGE_RE = re.compile(r"^data:image/(?:png|jpeg|jpg|webp|gif);base64,(.+)$", re.IGNORECASE | re.DOTALL)


def hex_to_rgb(hex_color):
    value = hex_color.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def relative_luminance(rgb):
    channels = [
        (c / 255.0) / 12.92 if (c / 255.0) <= 0.03928 else (((c / 255.0) + 0.055) / 1.055) ** 2.4
        for c in rgb
    ]
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def contrast_ratio(lum_a, lum_b):
    lighter = max(lum_a, lum_b)
    darker = min(lum_a, lum_b)
    return (lighter + 0.05) / (darker + 0.05)


def normalize_style(raw_style):
    style = (raw_style or "square").strip().lower()
    if style not in VALID_STYLES:
        raise ValueError("Style must be one of: square, rounded, dotted, gapped.")
    return style


def normalize_error_correction(raw_ec):
    ec = (raw_ec or "M").strip().upper()
    return ec if ec in ERROR_CORRECTION_MAP else "M"


def normalize_bg_mode(raw_mode):
    mode = (raw_mode or "filled").strip().lower()
    if mode not in VALID_BG_MODES:
        raise ValueError("Background mode must be filled or transparent.")
    return mode


def normalize_hex_color(raw_color, default=DEFAULT_QR_COLOR):
    if raw_color is None or raw_color == "":
        return default
    if not isinstance(raw_color, str):
        raise ValueError("Color must be a hex string.")
    cleaned = raw_color.strip().lstrip("#")
    if re.fullmatch(r"[0-9A-Fa-f]{3}", cleaned):
        cleaned = "".join(ch * 2 for ch in cleaned)
    elif not re.fullmatch(r"[0-9A-Fa-f]{6}", cleaned):
        raise ValueError("Enter a valid hex color, for example #111827.")
    return f"#{cleaned.lower()}"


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
    if not all(HOST_LABEL_RE.match(label) for label in labels):
        return False
    return len(labels[-1]) >= 2 and not labels[-1].isdigit()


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

    scheme_match = URL_SCHEME_RE.match(cleaned)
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


def decode_logo_image(raw_logo):
    if not raw_logo:
        return None, ""
    if not isinstance(raw_logo, str):
        raise ValueError("Invalid logo format.")
    cleaned = raw_logo.strip()
    if cleaned.startswith("data:"):
        match = DATA_IMAGE_RE.match(cleaned)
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
        opened = ImageOps.exif_transpose(Image.open(io.BytesIO(raw_bytes)))
        logo_rgba = opened.convert("RGBA")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValueError("Unable to read logo image.") from exc

    return logo_rgba, hashlib.sha256(raw_bytes).hexdigest()[:10]
