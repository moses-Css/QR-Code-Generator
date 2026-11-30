import argparse
import json
import os

from qr_app.renderer import (
    build_drawers,
    build_qr_output_path,
    generate_qr_code,
    render_qr_export_bytes,
    render_qr_image,
    render_qr_preview_bytes,
    render_qr_svg_bytes,
)
from qr_app.server import QRRequestHandler, ensure_directories, run_server
from qr_app.validators import (
    DEFAULT_BG_COLOR,
    DEFAULT_QR_COLOR,
    EC_FALLBACK_ORDER,
    VALID_BG_MODES,
    VALID_STYLES,
    normalize_and_validate_url,
)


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
