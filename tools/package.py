"""Create and verify the unpacked-extension ZIP. Python 3, no dependencies."""
from hashlib import sha256
from json import loads
from pathlib import Path, PurePosixPath
from struct import unpack
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
manifest = loads((EXT / "manifest.json").read_text(encoding="utf-8"))
version = manifest["version"]
if not all(n.isdigit() for n in version.split(".")):
    raise ValueError("Bad manifest version")

names = {
    "manifest.json", "background.js", "providers.js", "settings.js", "locales.js", "language-headers.js",
    "rules.js", "page.js", "bridge.js", "globe.svg",
    "popup.html", "popup.js", "popup.css", "early/catalog.js"
}
names.update(manifest["icons"].values())
names.update(path.relative_to(EXT).as_posix() for kind in ("row", "pick", "locales", "select")
             for path in (EXT / "early").glob(kind + "-[0-9]*.js"))
for file in manifest["content_scripts"]:
    assert set(file["js"]) <= names
assert manifest["manifest_version"] == 3
assert manifest["background"]["service_worker"] in names
assert manifest["action"]["default_popup"] in names
assert set(manifest["action"]["default_icon"].values()) <= names
for pixels, name in manifest["icons"].items():
    data = (EXT / name).read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    assert unpack(">II", data[16:24]) == (int(pixels), int(pixels))

def source(name):
    path = EXT / name
    if not path.resolve().is_relative_to(EXT.resolve()) or PurePosixPath(name).is_absolute():
        raise ValueError("Unsafe archive path")
    if not path.is_file():
        raise FileNotFoundError(path)
    return path.read_bytes()

target = ROOT / "dist" / ("IP-Time-Zone-" + version + ".zip")
target.parent.mkdir(exist_ok=True)
with ZipFile(target, "w") as archive:
    for name in sorted(names):
        info = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.external_attr = 0o100644 << 16
        archive.writestr(info, source(name), compress_type=ZIP_DEFLATED, compresslevel=9)
with ZipFile(target, "r") as archive:
    assert archive.testzip() is None
    assert set(archive.namelist()) == names
    assert all(archive.read(name) == source(name) for name in names)
    assert loads(archive.read("manifest.json")) == manifest
print(f"Verified {target.relative_to(ROOT)}, {len(names)} files, {target.stat().st_size} bytes")
print("SHA256", sha256(target.read_bytes()).hexdigest())
