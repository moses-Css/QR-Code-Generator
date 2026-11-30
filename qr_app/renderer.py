import base64
from datetime import date
import hashlib
import io
import os
from pathlib import Path
import tempfile
from urllib.parse import urlparse

from PIL import Image, ImageDraw, ImageOps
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

from .validators import (
    BASE_DIR,
    DEFAULT_BG_COLOR,
    DEFAULT_QR_COLOR,
    EC_FALLBACK_ORDER,
    ERROR_CORRECTION_MAP,
    QR_IMG_DIR,
    contrast_ratio,
    decode_logo_image,
    hex_to_rgb,
    normalize_and_validate_url,
    normalize_bg_mode,
    normalize_error_correction,
    normalize_hex_color,
    normalize_style,
    relative_luminance,
    sanitize_host_slug,
)

PREVIEW_BOX_SIZE = 20
EXPORT_BOX_SIZE = 56
EXPORT_DPI = (300, 300)

SVG_EYE_RADII = {
    "dotted": (20.0, 12.5, 8.0),
    "rounded": (15.0, 9.0, 5.0),
}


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
    return full_path, relative_path, f"/{relative_path}"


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
    effective_ec = "H" if has_logo else ("L" if optimize_sparse else preferred_ec)
    start_idx = EC_FALLBACK_ORDER.index(effective_ec) if effective_ec in EC_FALLBACK_ORDER else 0
    last_error = None
    for ec_level in EC_FALLBACK_ORDER[start_idx:]:
        try:
            qr = build_qr_for_ec(encoded_url, ec_level, box_size=box_size)
            used_ec = ec_level
            if has_logo and ec_level == "H" and qr.version >= 5:
                qr = build_qr_for_ec(encoded_url, "Q", box_size=box_size)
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


def _prepare_qr_context(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
    box_size=EXPORT_BOX_SIZE,
    include_contrast=False,
    has_logo_override=False,
):
    normalized_style = normalize_style(style)
    preferred_ec = normalize_error_correction(error_correction)
    normalized_color = normalize_hex_color(color, default=DEFAULT_QR_COLOR)
    normalized_bg_mode = normalize_bg_mode(bg_mode)
    normalized_bg_color = (
        None if normalized_bg_mode == "transparent" else normalize_hex_color(bg_color, default=DEFAULT_BG_COLOR)
    )
    encoded_url = normalize_and_validate_url(raw_url)
    logo_rgba, logo_digest = decode_logo_image(logo)
    has_logo = bool(has_logo_override) or logo_rgba is not None

    chosen_contrast = None
    if include_contrast and normalized_bg_color is not None:
        fg_lum = relative_luminance(hex_to_rgb(normalized_color))
        bg_lum = relative_luminance(hex_to_rgb(normalized_bg_color))
        chosen_contrast = contrast_ratio(fg_lum, bg_lum)

    qr, used_ec = make_qr_matrix(
        encoded_url,
        preferred_ec=preferred_ec,
        optimize_sparse=(normalized_style == "dotted"),
        has_logo=has_logo,
        box_size=box_size,
    )
    logo_box = ""
    if has_logo:
        clear_center_modules(qr)
        offset_mod, clear_modules = compute_logo_clear_box(qr)
        total_mod = qr.modules_count + qr.border * 2
        box_pos_pct = ((qr.border + offset_mod) / total_mod) * 100.0
        box_size_pct = (clear_modules / total_mod) * 100.0
        logo_box = f"{box_pos_pct:.4f},{box_size_pct:.4f}"

    host_slug = sanitize_host_slug(urlparse(encoded_url).hostname)
    return {
        "encoded_url": encoded_url,
        "style": normalized_style,
        "color": normalized_color,
        "bg_mode": normalized_bg_mode,
        "bg_color": normalized_bg_color,
        "contrast_ratio": chosen_contrast,
        "used_ec": used_ec,
        "qr": qr,
        "logo_rgba": logo_rgba,
        "logo_digest": logo_digest,
        "has_logo": has_logo,
        "logo_box": logo_box,
        "host_slug": host_slug,
    }


def _render_styled_qr_pil(ctx):
    qr = ctx["qr"]
    module_drawer, eye_drawer = build_drawers(ctx["style"])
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

    if ctx["bg_mode"] == "transparent":
        gray = styled_img.convert("L")
        fg_rgb = hex_to_rgb(ctx["color"])
        final_img = Image.new("RGBA", gray.size, (fg_rgb[0], fg_rgb[1], fg_rgb[2], 255))
        final_img.putalpha(ImageOps.invert(gray))
    else:
        final_img = ImageOps.colorize(
            styled_img.convert("L"), black=ctx["color"], white=ctx["bg_color"]
        )

    if ctx["has_logo"] and ctx["logo_rgba"] is not None:
        final_img.box_size = bs
        final_img = composite_center_logo(final_img, qr, ctx["logo_rgba"], bg_color=ctx["bg_color"])
    return final_img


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
    ctx = _prepare_qr_context(
        raw_url=raw_url,
        style=style,
        error_correction=error_correction,
        color=color,
        bg_mode=bg_mode,
        bg_color=bg_color,
        logo=logo,
        box_size=box_size,
        include_contrast=True,
    )
    final_img = _render_styled_qr_pil(ctx)
    return (
        final_img,
        ctx["encoded_url"],
        ctx["style"],
        ctx["color"],
        ctx["bg_mode"],
        ctx["bg_color"],
        ctx["contrast_ratio"],
        ctx["used_ec"],
        ctx["qr"],
        ctx["logo_digest"],
    )


def _render_png_asset(
    raw_url,
    style,
    error_correction,
    color,
    bg_mode,
    bg_color,
    logo,
    box_size,
    include_contrast,
    save_kwargs,
    has_logo_override=False,
):
    ctx = _prepare_qr_context(
        raw_url=raw_url,
        style=style,
        error_correction=error_correction,
        color=color,
        bg_mode=bg_mode,
        bg_color=bg_color,
        logo=logo,
        box_size=box_size,
        include_contrast=include_contrast,
        has_logo_override=has_logo_override,
    )
    final_img = _render_styled_qr_pil(ctx)
    buffer = io.BytesIO()
    final_img.save(buffer, format="PNG", **save_kwargs)
    return ctx, final_img, buffer.getvalue()


def render_qr_preview_bytes(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
    preview_mask=False,
    has_logo=False,
):
    effective_color = "#000000" if preview_mask else color
    effective_bg_mode = "transparent" if preview_mask else bg_mode
    effective_logo = None if preview_mask else logo
    ctx, _, png_bytes = _render_png_asset(
        raw_url,
        style,
        error_correction,
        effective_color,
        effective_bg_mode,
        bg_color,
        effective_logo,
        PREVIEW_BOX_SIZE,
        False,
        {"compress_level": 1},
        has_logo_override=bool(preview_mask and has_logo),
    )
    return {
        "png_bytes": png_bytes,
        "url": ctx["encoded_url"],
        "style": ctx["style"],
        "filename": f"qr-{ctx['host_slug']}-{ctx['style']}.png",
        "logo_box": ctx["logo_box"],
    }


def render_qr_export_bytes(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
):
    ctx, final_img, png_bytes = _render_png_asset(
        raw_url, style, error_correction, color, bg_mode, bg_color, logo, EXPORT_BOX_SIZE, True, {"optimize": True, "dpi": EXPORT_DPI}
    )
    chosen_contrast = ctx["contrast_ratio"]
    return {
        "png_bytes": png_bytes,
        "url": ctx["encoded_url"],
        "style": ctx["style"],
        "color": ctx["color"],
        "bg_mode": ctx["bg_mode"],
        "bg_color": ctx["bg_color"],
        "contrast_ratio": round(chosen_contrast, 2) if chosen_contrast is not None else None,
        "error_correction": ctx["used_ec"],
        "version": ctx["qr"].version,
        "modules": ctx["qr"].modules_count,
        "size": list(final_img.size),
        "filename": f"qr-{ctx['host_slug']}-{ctx['style']}.png",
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
    parts = [f"M{x0 + r_tl:.2f},{y0:.2f}", f"H{x1 - r_tr:.2f}"]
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


def _build_svg_finder_eyes(style, n, b, cell):
    radii = SVG_EYE_RADII.get(style)
    eye_paths = []
    for fr, fc in ((0, 0), (0, n - 7), (n - 7, 0)):
        fx = (b + fc) * cell
        fy = (b + fr) * cell
        for inset, box_size, radius in zip((0, 10, 20), (70, 50, 30), radii or (0, 0, 0)):
            if radii:
                eye_paths.append(svg_rounded_rect_path(fx + inset, fy + inset, box_size, radius))
            else:
                eye_paths.append(f"M{fx + inset},{fy + inset}h{box_size}v{box_size}h-{box_size}z")
    return eye_paths


def _build_svg_modules_markup(style, mods, n, b, cell, color):
    if style == "dotted":
        circles = [
            f'<circle cx="{(b + c) * cell + 5}" cy="{(b + r) * cell + 5}" r="4.1"/>'
            for r in range(n)
            for c in range(n)
            if not is_finder_module(r, c, n) and mods[r][c]
        ]
        return f'<g fill="{color}">{"".join(circles)}</g>' if circles else ""

    if style == "gapped":
        rects = [
            f'<rect x="{(b + c) * cell + 1.2:.1f}" y="{(b + r) * cell + 1.2:.1f}" width="7.6" height="7.6"/>'
            for r in range(n)
            for c in range(n)
            if not is_finder_module(r, c, n) and mods[r][c]
        ]
        return f'<g fill="{color}">{"".join(rects)}</g>' if rects else ""

    if style == "rounded":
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
                blobs.append(
                    svg_rounded_cell_path(
                        (b + c) * cell - (overlap if left else 0),
                        (b + r) * cell - (overlap if up else 0),
                        (b + c + 1) * cell + (overlap if right else 0),
                        (b + r + 1) * cell + (overlap if down else 0),
                        0 if (up or left) else 5,
                        0 if (up or right) else 5,
                        0 if (down or right) else 5,
                        0 if (down or left) else 5,
                    )
                )
        return f'<path fill="{color}" d="{"".join(blobs)}"/>' if blobs else ""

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
            rects.append(f'<rect x="{(b + start) * cell}" y="{(b + r) * cell}" width="{(c - start) * cell}" height="{cell}"/>')
    return f'<g fill="{color}">{"".join(rects)}</g>' if rects else ""


def render_qr_svg_bytes(
    raw_url,
    style="square",
    error_correction="M",
    color=DEFAULT_QR_COLOR,
    bg_mode="filled",
    bg_color=DEFAULT_BG_COLOR,
    logo=None,
):
    ctx = _prepare_qr_context(
        raw_url=raw_url,
        style=style,
        error_correction=error_correction,
        color=color,
        bg_mode=bg_mode,
        bg_color=bg_color,
        logo=logo,
        box_size=EXPORT_BOX_SIZE,
        include_contrast=False,
    )
    qr = ctx["qr"]
    cell = 10
    n = qr.modules_count
    b = qr.border
    total = (n + b * 2) * cell
    normalized_color = ctx["color"]
    normalized_style = ctx["style"]

    svg_parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" width="{total}" height="{total}" shape-rendering="geometricPrecision">'
    ]
    if ctx["bg_color"] is not None:
        svg_parts.append(f'<rect width="{total}" height="{total}" fill="{ctx["bg_color"]}"/>')

    eye_paths = _build_svg_finder_eyes(normalized_style, n, b, cell)
    svg_parts.append(f'<path fill="{normalized_color}" fill-rule="evenodd" d="{" ".join(eye_paths)}"/>')

    body_markup = _build_svg_modules_markup(normalized_style, qr.modules, n, b, cell, normalized_color)
    if body_markup:
        svg_parts.append(body_markup)

    if ctx["has_logo"]:
        offset_mod, clear_modules = compute_logo_clear_box(qr)
        box_u = clear_modules * cell
        inner_pad_u = max(3.5, round(box_u * 0.07, 2))
        logo_u = max(10.0, round(box_u - inner_pad_u * 2, 2))
        logo_x = round((b + offset_mod) * cell + inner_pad_u, 2)
        logo_y = round((b + offset_mod) * cell + inner_pad_u, 2)
        logo_buf = io.BytesIO()
        ctx["logo_rgba"].save(logo_buf, format="PNG", optimize=True)
        logo_b64 = base64.b64encode(logo_buf.getvalue()).decode("ascii")
        svg_parts.append(
            f'<image x="{logo_x}" y="{logo_y}" width="{logo_u}" height="{logo_u}" href="data:image/png;base64,{logo_b64}" preserveAspectRatio="xMidYMid meet"/>'
        )

    svg_parts.append("</svg>")
    return {
        "svg_bytes": "".join(svg_parts).encode("utf-8"),
        "url": ctx["encoded_url"],
        "style": normalized_style,
        "filename": f"qr-{ctx['host_slug']}-{normalized_style}.svg",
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
    QR_IMG_DIR.mkdir(parents=True, exist_ok=True)
    ctx = _prepare_qr_context(
        raw_url=raw_url,
        style=style,
        error_correction=error_correction,
        color=color,
        bg_mode=bg_mode,
        bg_color=bg_color,
        logo=logo,
        box_size=EXPORT_BOX_SIZE,
        include_contrast=True,
    )
    final_img = _render_styled_qr_pil(ctx)
    qr = ctx["qr"]
    output_path, relative_path, image_url = build_qr_output_path(
        ctx["encoded_url"],
        ctx["style"],
        ctx["used_ec"],
        ctx["color"],
        bg_mode=ctx["bg_mode"],
        bg_color=ctx["bg_color"],
        logo_digest=ctx["logo_digest"],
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

    chosen_contrast = ctx["contrast_ratio"]
    return {
        "ok": True,
        "url": ctx["encoded_url"],
        "style": ctx["style"],
        "color": ctx["color"],
        "bg_mode": ctx["bg_mode"],
        "bg_color": ctx["bg_color"],
        "contrast_ratio": round(chosen_contrast, 2) if chosen_contrast is not None else None,
        "error_correction": ctx["used_ec"],
        "version": qr.version,
        "modules": qr.modules_count,
        "size": list(final_img.size),
        "file_path": relative_path,
        "image_url": image_url,
    }
