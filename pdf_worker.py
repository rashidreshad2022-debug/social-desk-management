"""Bridge from the standalone app to the existing Social Desk billing renderer.

Reads one JSON request on stdin and writes one PDF (or a validated logo PNG) to stdout.
The billing rules, validation and layout stay in the existing billing.py; this file
only adapts input/output. No network access, no files kept.
"""
import base64
import json
import os
import sys
import tempfile
import types
from decimal import Decimal
from io import BytesIO

BILLING_DIR = os.environ.get("SD_BILLING_DIR") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "vendor", "billing")
sys.path.insert(0, os.path.abspath(BILLING_DIR))

try:
    import fitz  # noqa: F401  (PyMuPDF: needed for signature fields)
    HAS_FITZ = True
except ImportError:
    # Without PyMuPDF the renderer still works for documents without signature fields.
    HAS_FITZ = False

    class _Passthrough:
        def __init__(self, stream=None, filetype=None):
            self._raw = stream

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def tobytes(self):
            return self._raw

    sys.modules["fitz"] = types.SimpleNamespace(open=_Passthrough)

import billing  # noqa: E402


def fail(message, code=2):
    sys.stderr.write(json.dumps({"error": str(message)}))
    sys.exit(code)


def main():
    try:
        req = json.loads(sys.stdin.read(6_000_000), parse_float=Decimal)
    except ValueError:
        fail("Invalid request")
    mode = req.get("mode")
    try:
        if mode == "logo":
            raw = base64.b64decode(req["logo_b64"], validate=True)
            if len(raw) > 5 * 1024 * 1024:
                raise ValueError("Logo must be 5 MiB or smaller.")
            buf, _, _ = billing.prepare_logo(raw)
            sys.stdout.buffer.write(buf.getvalue())
            return
        if mode != "pdf":
            fail("Unknown mode")
        doc = req["document"]
        if doc.get("signatures") and not HAS_FITZ:
            raise ValueError("Signature fields need PyMuPDF on the server; remove them or install pymupdf.")
        logo_path = None
        try:
            if req.get("logo_b64"):
                fd, logo_path = tempfile.mkstemp(suffix=".png")
                with os.fdopen(fd, "wb") as f:
                    f.write(base64.b64decode(req["logo_b64"], validate=True))
            payload = billing.build(doc, logo_path, req.get("logo_position") if logo_path else None)
        finally:
            if logo_path:
                os.unlink(logo_path)
        sys.stdout.buffer.write(payload)
    except (ValueError, KeyError, TypeError) as e:
        fail(e, 1)


if __name__ == "__main__":
    main()
