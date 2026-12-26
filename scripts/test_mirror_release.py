import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from mirror_release import main, mirror, validate_assets, verify_github_manifest


BASE = "https://downloads.example.com"
WIN = "bulbul_0.7.16_x64_en-US.msi"
MAC = "bulbul_aarch64.app.tar.gz"
DMG = "bulbul_0.7.16_aarch64.dmg"


def github_url(name):
    return f"https://github.com/Mangome/bulbul/releases/download/v0.7.16/{name}"


class MirrorTests(unittest.TestCase):
    def setUp(self):
        workdir = TemporaryDirectory()
        self.addCleanup(workdir.cleanup)
        self.folder = Path(workdir.name)
        self.release = {"tag_name": "v0.7.16", "draft": False, "prerelease": False, "assets": []}
        self.manifest = {"version": "0.7.16", "notes": "更新说明", "platforms": {}}
        for platform, suffix, name in [("windows-x86_64", "msi", WIN), ("darwin-aarch64", "app", MAC)]:
            self.asset(name, b"installer")
            self.asset(name + ".sig", (name + "-signature\n").encode())
            for key in [platform, platform + "-" + suffix]:
                self.manifest["platforms"][key] = {"url": github_url(name), "signature": name + "-signature"}
        self.asset(DMG, b"disk image")
        self.client = Mock()

    def asset(self, name, body):
        (self.folder / name).write_bytes(body)
        self.release["assets"].append({
            "name": name, "size": len(body), "browser_download_url": github_url(name),
            "digest": "sha256:" + hashlib.sha256(body).hexdigest(),
        })

    def publish(self):
        self.asset("latest.json", json.dumps(self.manifest).encode())
        mirror(self.client, "bucket", "ap-guangzhou", BASE, self.release, self.folder)

    @patch("mirror_release.urlopen")
    def test_signed_urls_and_manual_downloads_before_manifest(self, urlopen):
        objects = {}

        def put(Key, Body, **kwargs):
            objects[Key] = Body if isinstance(Body, bytes) else Body.read()
            return {"x-cos-request-id": "unit-test"}

        def copy(Key, CopySource, **kwargs):
            objects[Key] = objects[CopySource["Key"]]

        def public(request, timeout):
            response = urlopen.return_value.__enter__.return_value
            if isinstance(request, str):
                response.read.return_value = objects[request.removeprefix(BASE + "/")]
            else:
                body = objects[request.full_url.removeprefix(BASE + "/")]
                self.assertEqual(request.get_header("Range"), "bytes=0-0")
                response.status = 206
                response.headers = {"Content-Range": f"bytes 0-0/{len(body)}"}
            return urlopen.return_value

        self.client.put_object.side_effect = put
        self.client.copy_object.side_effect = copy
        urlopen.side_effect = public
        self.publish()
        self.assertEqual(list(objects)[:2], [f"releases/v0.7.16/{name}.sig" for name in (WIN, MAC)])
        self.assertEqual(list(objects)[-1], "releases/latest.json")
        self.assertEqual(objects["releases/latest/bulbul-x64.msi"], b"installer")
        self.assertEqual(objects["releases/latest/bulbul-aarch64.dmg"], b"disk image")
        self.assertEqual(self.client.put_object.call_args.kwargs["CacheControl"], "no-cache")
        manifest = json.loads(objects["releases/latest.json"])
        self.assertEqual(manifest["notes"], self.manifest["notes"])
        for key, entry in manifest["platforms"].items():
            name = WIN if key.startswith("windows") else MAC
            self.assertEqual(entry["url"], f"{BASE}/releases/v0.7.16/{name}")
            self.assertEqual(entry["signature"], self.manifest["platforms"][key]["signature"])

    def assert_rejected(self, message):
        with self.assertRaisesRegex(ValueError, message):
            self.publish()
        self.client.put_object.assert_not_called()

    def test_draft(self):
        self.release["draft"] = True
        self.assert_rejected("published stable")

    def test_draft_verification_never_publishes(self):
        self.release["draft"] = True
        self.asset("latest.json", json.dumps(self.manifest).encode())
        raw = self.folder / "release.json"
        raw.write_text(json.dumps(self.release), encoding="utf8")
        args = ["mirror_release.py", "--verify-draft", str(raw), str(self.folder), "v0.7.16"]
        with patch("sys.argv", args):
            main()
        with patch("sys.argv", args[:-1] + ["v0.8.0"]):
            with self.assertRaisesRegex(ValueError, "matching stable"):
                main()
        self.client.put_object.assert_not_called()

    def test_manual_installers_alone_are_not_an_update(self):
        self.release["assets"] = [a for a in self.release["assets"] if a["name"] in (WIN, DMG)]
        with self.assertRaisesRegex(ValueError, "latest.json"):
            validate_assets(self.release, self.folder)

    @patch("mirror_release.urlopen")
    def test_public_github_channel_must_match_verified_manifest(self, urlopen):
        self.asset("latest.json", json.dumps(self.manifest).encode())
        response = urlopen.return_value.__enter__.return_value
        response.status = 200
        response.read.return_value = (self.folder / "latest.json").read_bytes()
        verify_github_manifest(self.folder, "https://example.com/latest.json")
        for status, raw in [(404, b""), (200, b"stale")]:
            response.status, response.read.return_value = status, raw
            with self.assertRaisesRegex(ValueError, "differs"):
                verify_github_manifest(self.folder, "https://example.com/latest.json")

    def test_prerelease(self):
        self.release["prerelease"] = True
        self.assert_rejected("published stable")

    def test_wrong_version(self):
        self.manifest["version"] = "0.7.15"
        self.assert_rejected("does not match")

    def test_missing_platform(self):
        del self.manifest["platforms"]["darwin-aarch64"]
        del self.manifest["platforms"]["darwin-aarch64-app"]
        self.assert_rejected("Missing platform")

    def test_wrong_signature(self):
        self.manifest["platforms"]["windows-x86_64-msi"]["signature"] = "mismatch"
        self.assert_rejected("Signature mismatch")

    def test_wrong_digest(self):
        (self.folder / WIN).write_bytes(b"corrupted")
        self.assert_rejected("digest mismatch")

    def test_wrong_url(self):
        self.manifest["platforms"]["darwin-aarch64"]["url"] = github_url(DMG)
        self.assert_rejected("Unexpected updater URL")

    @patch("mirror_release.urlopen")
    def test_public_download_failure_does_not_switch_latest(self, urlopen):
        urlopen.return_value.__enter__.return_value.status = 403
        with self.assertRaisesRegex(ValueError, "public download"):
            self.publish()
        self.client.copy_object.assert_not_called()
        self.assertEqual(self.client.put_object.call_count, 1)
        self.assertEqual(self.client.put_object.call_args.kwargs["Key"], "releases/v0.7.16/" + WIN + ".sig")

    @patch("mirror_release.urlopen")
    def test_write_failure_is_distinct_from_public_read_failure(self, urlopen):
        self.client.put_object.side_effect = PermissionError("denied")
        with self.assertRaises(PermissionError):
            self.publish()
        urlopen.assert_not_called()
        self.assertEqual(self.client.put_object.call_count, 1)
        self.client.copy_object.assert_not_called()
