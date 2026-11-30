from http.server import BaseHTTPRequestHandler
from qr_app.server import QRHandlerMixin


class handler(QRHandlerMixin, BaseHTTPRequestHandler):
    pass
