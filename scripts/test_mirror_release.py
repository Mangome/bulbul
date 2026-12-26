import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from mirror_release import can_resume, main, mirror, upload_asset, validate_assets, verify_github_manifest


BASE = "https://downloads.example.com"
GITHUB = "https://github.com/Mangome/bulbul/releases/latest/download/latest.json"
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
        mirror(self.client, "bucket", "ap-guangzhou", BASE, self.release, self.folder, GITHUB, 16)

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
            if request == GITHUB:
                response.status = 200
                response.read.return_value = (self.folder / "latest.json").read_bytes()
            elif isinstance(request, str):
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

    @patch("mirror_release.urlopen")
    def test_multipart_settings_and_progress(self, urlopen):
        path = self.folder / WIN
        data = b"x" * (1024 * 1024 + 1)
        path.write_bytes(data)
        key = f"releases/v0.7.16/{WIN}"
        url = f"{BASE}/{key}"
        urlopen.side_effect = HTTPError(url, 404, "missing", {}, None)

        def upload(**kwargs):
            kwargs["progress_callback"](1024 * 1024, len(data))
            kwargs["progress_callback"](len(data), len(data))
            return {"ETag": "complete"}

        self.client.upload_file.side_effect = upload
        upload_asset(self.client, "bucket", key, path, url, 24)
        self.assertEqual(urlopen.call_args.args[0].get_method(), "HEAD")
        self.client.put_object.assert_not_called()
        args = self.client.upload_file.call_args.kwargs
        self.assertEqual((args["Key"], args["LocalFilePath"]), (key, str(path)))
        self.assertEqual((args["PartSize"], args["MAXThread"], args["EnableMD5"]), (1, 24, True))
        self.assertEqual(args["Metadata"]["x-cos-meta-sha256"], hashlib.sha256(data).hexdigest())

    @patch("mirror_release.urlopen")
    def test_reuse_requires_size_and_digest(self, urlopen):
        path = self.folder / WIN
        data = b"x" * (1024 * 1024 + 1)
        path.write_bytes(data)
        digest = hashlib.sha256(data).hexdigest()
        response = urlopen.return_value.__enter__.return_value
        response.status = 200
        self.client.upload_file.return_value = {"ETag": "complete"}
        for size, sha, expected in [(len(data), digest, 0), (len(data), "other", 1), (1, digest, 1)]:
            with self.subTest(size=size, sha=sha):
                self.client.reset_mock()
                response.headers = {"Content-Length": str(size), "x-cos-meta-sha256": sha}
                upload_asset(self.client, "bucket", WIN, path, f"{BASE}/{WIN}", 16)
                self.assertEqual(self.client.upload_file.call_count, expected)

    @patch("mirror_release.check_public")
    @patch("mirror_release.already_uploaded", return_value=False)
    def test_list_denied_uploads_whole_files_in_parallel_and_propagates_failure(self, reuse, check):
        denied = Exception("denied")
        denied.get_status_code = lambda: 403
        denied.get_error_code = lambda: "AccessDenied"
        self.client.list_multipart_uploads.side_effect = denied
        self.release["assets"] = [a for a in self.release["assets"] if a["name"].endswith(".sig")]
        data = b"x" * (1024 * 1024 + 1)
        for name in (WIN, MAC, DMG):
            self.asset(name, data)
        started = Barrier(3, timeout=5)

        def put(Key, Body, Metadata, **kwargs):
            if not Key.endswith(".sig"):
                self.assertEqual(Metadata["x-cos-meta-sha256"], hashlib.sha256(data).hexdigest())
                started.wait()
                if Key.endswith(".dmg"):
                    raise OSError("interrupted")
            return {}

        self.client.put_object.side_effect = put
        with self.assertRaisesRegex(OSError, "interrupted"):
            self.publish()
        self.client.upload_file.assert_not_called()
        self.client.copy_object.assert_not_called()
        self.assertEqual(self.client.put_object.call_count, 5)
        self.assertEqual(check.call_count, 4)

    def test_list_error_is_not_mistaken_for_missing_permission(self):
        for status, code in [(403, "SignatureDoesNotMatch"), (503, "SlowDown")]:
            error = Exception(code)
            error.get_status_code = lambda: status
            error.get_error_code = lambda: code
            self.client.list_multipart_uploads.side_effect = error
            with self.assertRaisesRegex(Exception, code):
                can_resume(self.client, "bucket", "key")

    @patch("mirror_release.check_public")
    @patch("mirror_release.already_uploaded", return_value=False)
    def test_incomplete_multipart_does_not_publish(self, already_uploaded, check_public):
        self.release["assets"] = [a for a in self.release["assets"] if a["name"] != WIN]
        self.asset(WIN, b"x" * (1024 * 1024 + 1))
        self.client.upload_file.return_value = {}
        with self.assertRaisesRegex(ValueError, "completion ETag"):
            self.publish()
        self.assertEqual(self.client.put_object.call_count, 2)
        self.client.copy_object.assert_not_called()

    @patch("mirror_release.check_public")
    @patch("mirror_release.verify_github_manifest", side_effect=ValueError("superseded"))
    def test_superseded_release_does_not_switch_aliases_or_manifest(self, verify, check_public):
        with self.assertRaisesRegex(ValueError, "superseded"):
            self.publish()
        verify.assert_called_once_with(self.folder, GITHUB)
        self.assertEqual(check_public.call_count, 5)
        self.client.copy_object.assert_not_called()
        self.assertEqual(self.client.put_object.call_count, 5)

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
