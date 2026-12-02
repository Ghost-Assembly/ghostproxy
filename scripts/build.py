"""Build a reproducible release ZIP of the unpacked extension, plus its SHA-256."""

import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
DIST = ROOT / "dist"
# Shipped files, by glob relative to extension/. Anything else present fails the build.
SHIPPED = ("manifest.json", "*.js", "*.html", "*.css", "lib/*.js", "icons/icon-*.png")
# Sources kept beside the extension that are deliberately not shipped.
NOT_SHIPPED = {"icons/icon.svg"}
EPOCH = (1980, 1, 1, 0, 0, 0)


def collect() -> list[str]:
    shipped = {p.relative_to(EXT).as_posix() for g in SHIPPED for p in EXT.glob(g) if p.is_file()}
    present = {p.relative_to(EXT).as_posix() for p in EXT.rglob("*") if p.is_file()}
    unexpected = sorted(present - shipped - NOT_SHIPPED)
    if unexpected:
        sys.exit(f"build: unexpected files in extension/: {', '.join(unexpected)}")
    return sorted(shipped)


def version() -> str:
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))["version"]
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    if manifest != package:
        sys.exit(f"build: manifest version {manifest} != package.json version {package}")
    return manifest


def main() -> None:
    files = collect()
    DIST.mkdir(exist_ok=True)
    out = DIST / f"ghostproxy-{version()}.zip"
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for name in files:
            info = zipfile.ZipInfo(name, date_time=EPOCH)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, (EXT / name).read_bytes())
    digest = hashlib.sha256(out.read_bytes()).hexdigest()
    out.with_name(out.name + ".sha256").write_text(f"{digest}  {out.name}\n", encoding="utf-8")
    print(f"{out.relative_to(ROOT)} ({len(files)} files) sha256 {digest}")


if __name__ == "__main__":
    main()
