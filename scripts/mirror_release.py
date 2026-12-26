"""Publish a verified GitHub Release to COS without changing its signed bundles."""

import hashlib
import json
import os
from pathlib import Path
import re
import sys
import threading
import time
from urllib.request import Request, urlopen


def validate_assets(release, folder, base_url=None):
    """Shared checks for a release draft and for the published files used by COS."""
    tag = release["tag_name"]
    assets = {asset["name"]: asset for asset in release["assets"]}
    if len(assets) != len(release["assets"]):
        raise ValueError("Duplicate release asset name")

    def checked(name):
        asset = assets.get(name)
        if not asset or not re.fullmatch(r"[\w.-]+", name):
            raise ValueError(f"Missing or invalid release asset: {name}")
        path = folder / name
        if not path.is_file() or not asset["size"] or path.stat().st_size != asset["size"]:
            raise ValueError(f"Missing or incomplete download: {name}")
        if asset.get("digest"):
            with path.open("rb") as file:
                digest = hashlib.file_digest(file, "sha256").hexdigest()
            if asset["digest"] != f"sha256:{digest}":
                raise ValueError(f"GitHub digest mismatch: {name}")
        return path

    def single(suffix):
        matches = [name for name in assets if name.endswith(suffix)]
        if len(matches) != 1:
            raise ValueError(f"Expected one {suffix} asset, got {matches}")
        return checked(matches[0])

    manifest = json.loads(checked("latest.json").read_bytes())
    if manifest["version"].removeprefix("v") != tag[1:]:
        raise ValueError(f"latest.json does not match {tag}")

    msi, dmg, archive = single(".msi"), single(".dmg"), single(".app.tar.gz")
    files = [msi, dmg, archive]
    platforms = manifest["platforms"]
    unmapped = set(platforms)
    # tauri-action may emit both the generic and installer-specific platform keys.
    for target, installer, bundle in [
        ("windows-x86_64", "msi", msi),
        ("darwin-aarch64", "app", archive),
    ]:
        sig = checked(bundle.name + ".sig")
        files.append(sig)
        signature = sig.read_text(encoding="utf-8").strip()
        keys = {target, f"{target}-{installer}"} & platforms.keys()
        if not keys or not signature:
            raise ValueError(f"Missing platform or signature: {target}")
        unmapped.difference_update(keys)
        for key in keys:
            entry = platforms[key]
            url = f"https://github.com/Mangome/bulbul/releases/download/{tag}/{bundle.name}"
            if entry["url"] != url or (not release["draft"] and assets[bundle.name]["browser_download_url"] != url):
                raise ValueError(f"Unexpected updater URL for {key}")
            if entry["signature"].strip() != signature:
                raise ValueError(f"Signature mismatch for {key}")
            if base_url:
                entry["url"] = f"{base_url}/releases/{tag}/{bundle.name}"

    if unmapped:
        raise ValueError(f"Unmapped updater platforms: {unmapped}")
    aliases = {"bulbul-x64.msi": msi, "bulbul-aarch64.dmg": dmg}
    return files, aliases, json.dumps(manifest, ensure_ascii=False, indent=2).encode()


def prepare(release, folder, base_url):
    """Only published stable releases may update the mirror."""
    tag = release["tag_name"]
    if release["draft"] or release["prerelease"] or not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
        raise ValueError(f"Expected a published stable release, got {tag}")
    return validate_assets(release, folder, base_url)


def verify_github_manifest(folder, endpoint):
    # Verify the same unauthenticated redirect used by installed clients.
    expected = (folder / "latest.json").read_bytes()
    with urlopen(endpoint, timeout=30) as response:
        if response.status != 200 or response.read(len(expected) + 1) != expected:
            raise ValueError("GitHub latest.json differs from the published release")


def check_public(url, size):
    # Use an unsigned request like the desktop client, without downloading the whole bundle.
    request = Request(url, headers={"Range": "bytes=0-0"})
    with urlopen(request, timeout=30) as response:
        if response.status != 206 or response.headers.get("Content-Range") != f"bytes 0-0/{size}":
            raise ValueError(f"Invalid public download or size: {url}")


def upload_asset(client, bucket, key, path):
    """Log the local file position separately from the server's acknowledgement."""
    size = path.stat().st_size
    started = time.monotonic()
    stop = threading.Event()
    uploader = threading.get_ident()
    with path.open("rb") as body:
        def report():
            while not stop.wait(30):
                # Show where the SDK is waiting without logging request headers or credentials.
                code = sys._current_frames()[uploader].f_code
                location = f"{Path(code.co_filename).name}:{code.co_name}"
                print(f"PUT pending {key} elapsed={time.monotonic() - started:.0f}s "
                      f"file_position={body.tell()}/{size} "
                      f"sdk_retries_total={client.get_retry_exe_times()} at={location}", flush=True)

        print(f"PUT start {key} bytes={size}", flush=True)
        monitor = threading.Thread(target=report, daemon=True)
        monitor.start()
        try:
            result = client.put_object(Bucket=bucket, Key=key, Body=body, EnableMD5=True,
                                       CacheControl="public, max-age=31536000, immutable")
        finally:
            stop.set()
            monitor.join()
    print(f"PUT accepted {key} elapsed={time.monotonic() - started:.1f}s "
          f"request_id={result.get('x-cos-request-id', 'unknown')}", flush=True)


def mirror(client, bucket, region, base_url, release, folder):
    files, aliases, manifest = prepare(release, folder, base_url)
    prefix = f"releases/{release['tag_name']}"
    # Check signed write and anonymous read with an actual small release asset first.
    for path in sorted(files, key=lambda item: item.suffix != ".sig"):
        key = f"{prefix}/{path.name}"
        upload_asset(client, bucket, key, path)
        print(f"Public GET start {key}", flush=True)
        check_public(f"{base_url}/{key}", path.stat().st_size)
        print(f"Public GET verified {key}", flush=True)

    # Fixed URLs for manual installs. Updaters always use the versioned files above.
    for name, path in aliases.items():
        key = f"releases/latest/{name}"
        source = {"Bucket": bucket, "Region": region, "Key": f"{prefix}/{path.name}"}
        print(f"COPY {key}", flush=True)
        client.copy_object(Bucket=bucket, Key=key, CopySource=source,
                           CopyStatus="Replaced", CacheControl="no-cache",
                           ContentType="application/octet-stream")
        check_public(f"{base_url}/{key}", path.stat().st_size)

    # Commit the channel pointer last so failed uploads leave the previous update usable.
    key = "releases/latest.json"
    print(f"PUT manifest {key}", flush=True)
    client.put_object(Bucket=bucket, Key=key, Body=manifest, EnableMD5=True,
                      ContentType="application/json", CacheControl="no-cache")
    with urlopen(f"{base_url}/{key}", timeout=30) as response:
        if response.read() != manifest:
            raise ValueError("Public latest.json differs from the uploaded manifest")
    print(f"Published {release['tag_name']} at {base_url}/{key}")


def main():
    if len(sys.argv) == 5 and sys.argv[1] == "--verify-draft":
        release = json.loads(Path(sys.argv[2]).read_bytes())
        if (not release["draft"] or release["prerelease"] or release["tag_name"] != sys.argv[4]
                or not re.fullmatch(r"v\d+\.\d+\.\d+", sys.argv[4])):
            raise ValueError("Expected a matching stable release draft")
        validate_assets(release, Path(sys.argv[3]))
        print(f"Verified both updater platforms for {release['tag_name']}")
        return

    from qcloud_cos import CosConfig, CosS3Client

    bucket, region = os.environ["COS_BUCKET"], os.environ["COS_REGION"]
    base_url = os.environ["COS_BASE_URL"].rstrip("/")
    config_file = Path(__file__).resolve().parents[1] / "src-tauri" / "tauri.conf.json"
    endpoints = json.loads(config_file.read_bytes())["plugins"]["updater"]["endpoints"]
    if not base_url.startswith("https://") or endpoints[0] != f"{base_url}/releases/latest.json":
        raise ValueError("COS_BASE_URL must match the primary Tauri updater endpoint")
    config = CosConfig(Region=region, SecretId=os.environ["COS_SECRET_ID"],
                       SecretKey=os.environ["COS_SECRET_KEY"], Scheme="https", Timeout=120)
    release = json.loads(Path(sys.argv[1]).read_bytes())
    mirror(CosS3Client(config), bucket, region, base_url, release, Path(sys.argv[2]))
    verify_github_manifest(Path(sys.argv[2]), endpoints[1])


if __name__ == "__main__":
    main()
