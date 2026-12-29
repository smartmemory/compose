#!/usr/bin/python3
"""Build an on-demand Compose.app for an existing local source checkout."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def run(*args):
    subprocess.run([str(v) for v in args], check=True)


def icon(folder, resources):
    target = folder / "Compose.iconset"
    target.mkdir()
    for width in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            size = width * scale
            suffix = "@2x" if scale == 2 else ""
            image = target / f"icon_{width}x{width}{suffix}.png"
            run("/usr/bin/sips", "-Z", size, REPO / "public/icon-512.png", "--out", image)
    run("/usr/bin/iconutil", "-c", "icns", "-o", resources / "Compose.icns", target)


def build(project, checkout, output, node, ports, extra_path=(), acceptance=None):
    project, checkout, output = project.resolve(), checkout.resolve(), output.absolute()
    if output.exists() or output.is_symlink():
        raise SystemExit(f"Keep the existing app or move it aside first: {output}")
    for source in [checkout / ".git", checkout / "node_modules/.bin/vite", checkout / "bin/compose.js",
                   project / ".compose/compose.json", node]:
        if not source.exists():
            raise SystemExit(f"Missing {source}")
    version = subprocess.check_output([node, "-p", "process.versions.node"], text=True).strip()
    if tuple(map(int, version.split(".")[:2])) < (22, 15):
        raise SystemExit("Compose needs Node 22.15 or later.")
    if len(set(ports)) != 3 or not all(1024 <= v <= 65535 for v in ports):
        raise SystemExit("Choose three different ports from 1024 to 65535.")
    search = [str(node.parent), *extra_path, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    path = os.pathsep.join(dict.fromkeys(str(Path(entry).expanduser()) for entry in search if entry))
    if not all(Path(item).is_absolute() for item in path.split(os.pathsep)):
        raise SystemExit("Only absolute tool paths are allowed.")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".compose-build-") as base:
        bundle = Path(base) / "Compose.app"
        contents = bundle / "Contents"
        programs, resources = contents / "MacOS", contents / "Resources"
        for folder in (programs, resources):
            folder.mkdir(parents=True)
        plist = dict(CFBundleIdentifier="ai.smartmemory.compose.local" + (".acceptance" if acceptance else ""),
                     CFBundleName="Compose", CFBundleDisplayName="Compose", CFBundleExecutable="Compose",
                     CFBundleShortVersionString=json.loads((checkout / "package.json").read_text())["version"],
                     CFBundleVersion="1", CFBundlePackageType="APPL", CFBundleIconFile="Compose.icns",
                     NSHighResolutionCapable=True, NSPrincipalClass="NSApplication", LSMinimumSystemVersion="13.0",
                     NSAppTransportSecurity=dict(NSAllowsLocalNetworking=True))
        (contents / "Info.plist").write_bytes(plistlib.dumps(plist))
        settings = dict(project=str(project), checkout=str(checkout), path=path, node=str(node), ports=ports)
        (resources / "settings.json").write_text(json.dumps(settings, indent=2) + "\n")
        shutil.copy2(HERE / "compose-service", resources)
        icon(Path(base), resources)
        extras = ["-D", "ACCEPTANCE", acceptance] if acceptance else []
        run("/usr/bin/xcrun", "swiftc", "-swift-version", "5", "-warnings-as-errors",
            "-target", os.uname().machine + "-apple-macos13.0", "-framework", "WebKit", "-framework", "AppKit",
            "-o", programs / "Compose", *sorted(HERE.glob("*.swift")), *extras)
        run("/usr/bin/codesign", "--force", "--sign", "-", bundle)
        run("/usr/bin/codesign", "--verify", "--strict", bundle)
        if output.exists():
            raise SystemExit(f"Another build installed {output}")
        bundle.rename(output)
    print("Built", output)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--project", type=Path, required=True)
    cli.add_argument("--checkout", type=Path, default=REPO)
    cli.add_argument("--output", type=Path, default=Path.home() / "Applications/Compose.app")
    cli.add_argument("--node", type=Path, default=Path(shutil.which("node") or "node"))
    cli.add_argument("--ports", nargs=3, type=int, default=[4001, 4002, 5195], metavar=("API", "AGENT", "UI"))
    cli.add_argument("--tool-path", action="append", default=[], help="Additional directory to search for local tools")
    opts = cli.parse_args()
    build(opts.project, opts.checkout, opts.output, opts.node.absolute(), opts.ports, opts.tool_path)
