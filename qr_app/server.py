from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from urllib.parse import parse_qs, quote, urlparse

from .renderer import render_qr_export_bytes, render_qr_preview_bytes, render_qr_svg_bytes
from .validators import (
    BASE_DIR,
    CSS_DIR,
    DEFAULT_BG_COLOR,
    DEFAULT_QR_COLOR,
    JS_DIR,
    MAX_BODY_BYTES,
    QR_IMG_DIR,
    STATIC_DIR,
    VIEWS_DIR,
    sanitize_host_slug,
)

STATIC_ROOT = STATIC_DIR.resolve()
QR_IMG_ROOT = QR_IMG_DIR.resolve()
STATIC_MIME_OVERRIDES = {
    ".js": "text/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".svg": "image/svg+xml",
}


def ensure_directories():
    for directory in (VIEWS_DIR, QR_IMG_DIR, CSS_DIR, JS_DIR):
        directory.mkdir(parents=True, exist_ok=True)


class QRHandlerMixin:
    server_version = "QRGenerator/1.0"

    def log_message(self, format, *args):
        return

    def _resolve_request_path(self):
        parsed = urlparse(self.path)
        params = parse_qs(parsed.query)
        req_path = parsed.path
        if req_path == "/api/index":
            routed = (params.get("route") or ["/"])[0]
            parsed_routed = urlparse(routed)
            req_path = parsed_routed.path or "/"
            if parsed_routed.query:
                params = parse_qs(parsed_routed.query)
        return req_path, params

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
        resolved_type = (
            content_type
            or STATIC_MIME_OVERRIDES.get(file_path.suffix.lower())
            or mimetypes.guess_type(str(file_path))[0]
            or "application/octet-stream"
        )
        if resolved_type.startswith("text/") or resolved_type in ("application/javascript", "image/svg+xml"):
            resolved_type = f"{resolved_type}; charset=utf-8"
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", resolved_type)
        self.send_header("Content-Length", str(len(data)))
        if download_name:
            self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        self.send_header("Cache-Control", "no-store" if no_store else "public, max-age=3600")
        self.end_headers()
        self.wfile.write(data)

    def _send_qr_asset(self, asset_bytes, content_type, url, style, filename, logo_box=""):
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(asset_bytes)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-QR-Url", quote(url, safe=""))
        self.send_header("X-QR-Style", style)
        self.send_header("X-QR-Filename", filename)
        if logo_box:
            self.send_header("X-QR-Logo-Box", logo_box)
        self.end_headers()
        self.wfile.write(asset_bytes)

    def _read_json_body(self):
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid Content-Length."})
            return None

        if content_length <= 0 or content_length > MAX_BODY_BYTES:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid request payload size."})
            return None

        raw_body = self.rfile.read(content_length)
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON body."})
            return None

        if not isinstance(payload, dict):
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "JSON object expected."})
            return None
        return payload

    def do_GET(self):
        req_path, params = self._resolve_request_path()

        if req_path in ("/", "/views/index.html"):
            self.send_file(VIEWS_DIR / "index.html", content_type="text/html", no_store=True)
            return

        if req_path == "/api/health":
            self.send_json(HTTPStatus.OK, {"ok": True})
            return

        if req_path == "/api/download":
            requested = (params.get("file") or [""])[0].lstrip("/")
            candidate = (BASE_DIR / requested).resolve()
            if not candidate.is_relative_to(QR_IMG_ROOT) or not candidate.is_file():
                self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "QR image not found."})
                return
            host_part = sanitize_host_slug(candidate.parent.name)
            self.send_file(
                candidate,
                content_type="image/png",
                download_name=f"qr-{host_part}-{candidate.stem}.png",
                no_store=True,
            )
            return

        if req_path.startswith("/static/"):
            candidate = (BASE_DIR / req_path.lstrip("/")).resolve()
            if not candidate.is_relative_to(STATIC_ROOT):
                self.send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Access denied."})
                return
            self.send_file(candidate, no_store=True)
            return

        self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found."})

    def do_POST(self):
        req_path, _ = self._resolve_request_path()
        if req_path not in ("/api/generate", "/api/preview"):
            self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found."})
            return

        payload = self._read_json_body()
        if payload is None:
            return

        render_kwargs = {
            "raw_url": payload.get("url", ""),
            "style": payload.get("style", "square"),
            "error_correction": payload.get("error_correction", "M"),
            "color": payload.get("color", DEFAULT_QR_COLOR),
            "bg_mode": payload.get("bg_mode", "filled"),
            "bg_color": payload.get("bg_color", DEFAULT_BG_COLOR),
            "logo": payload.get("logo"),
        }

        try:
            if req_path == "/api/preview":
                preview_data = render_qr_preview_bytes(
                    **render_kwargs,
                    preview_mask=bool(payload.get("preview_mask")),
                    has_logo=bool(payload.get("has_logo")),
                )
                self._send_qr_asset(
                    preview_data["png_bytes"],
                    "image/png",
                    preview_data["url"],
                    preview_data["style"],
                    preview_data["filename"],
                    logo_box=preview_data.get("logo_box", ""),
                )
                return

            export_format = (payload.get("format") or "png").strip().lower()
            if export_format not in ("png", "svg"):
                raise ValueError("Format must be png or svg.")

            if export_format == "svg":
                exported_svg = render_qr_svg_bytes(**render_kwargs)
                self._send_qr_asset(
                    exported_svg["svg_bytes"],
                    "image/svg+xml; charset=utf-8",
                    exported_svg["url"],
                    exported_svg["style"],
                    exported_svg["filename"],
                )
                return

            exported_png = render_qr_export_bytes(**render_kwargs)
            self._send_qr_asset(
                exported_png["png_bytes"],
                "image/png",
                exported_png["url"],
                exported_png["style"],
                exported_png["filename"],
            )
        except ValueError as exc:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
        except Exception:
            self.send_json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"ok": False, "error": "Failed to generate QR code."},
            )


class QRRequestHandler(QRHandlerMixin, BaseHTTPRequestHandler):
    pass


def run_server(host, port):
    server = ThreadingHTTPServer((host, port), QRRequestHandler)
    print(f"QR Code Generator running at http://{host}:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
