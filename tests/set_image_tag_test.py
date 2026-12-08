import pathlib
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / ".github/scripts/set-image-tag.py"
SHA = "c53ba7b68c9a34026baf4fcee68bf522aa5feaee"


class SetImageTagTest(unittest.TestCase):
    def run_script(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True)

    def test_replaces_digests_and_tags_only_for_kratix_images(self):
        text = (
            "image: teknologieur1acr.azurecr.io/kratix-notify@sha256:" + "a" * 64 + "\n"
            "image: teknologieur1acr.azurecr.io/kratix-ownership:0123456789abcdef0123456789abcdef01234567\n"
            "image: teknologieur1acr.azurecr.io/rest-api:latest\n"
            "image: ghcr.io/other/kratix-notify:1.0\n"
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "promise.yaml"
            path.write_text(text)
            result = self.run_script(SHA, str(path))
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(
                path.read_text(),
                f"image: teknologieur1acr.azurecr.io/kratix-notify:{SHA}\n"
                f"image: teknologieur1acr.azurecr.io/kratix-ownership:{SHA}\n"
                "image: teknologieur1acr.azurecr.io/rest-api:latest\n"
                "image: ghcr.io/other/kratix-notify:1.0\n",
            )

    def test_promise_default_leaves_the_headlamp_plugin_alone(self):
        text = "image: teknologieur1acr.azurecr.io/headlamp-plugin-kratix-console:" + "1" * 40 + "\n"
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "helm-values.yaml"
            path.write_text(text)
            result = self.run_script(SHA, str(path))
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(path.read_text(), text)

    def test_sets_only_the_headlamp_plugin_image(self):
        values = (ROOT / "tenants/platform/headlamp/base/helm-values.yaml").read_text()
        text = values + (
            "other: teknologieur1acr.azurecr.io/kratix-notify:" + "a" * 40 + "\n"
            "other: teknologieur1acr.azurecr.io/headlamp-plugin-kratix-console-x:1.0\n"
        )
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "helm-values.yaml"
            path.write_text(text)
            result = self.run_script("--image", "headlamp-plugin-kratix-console", "abc123", str(path))
            self.assertEqual(result.returncode, 0, result.stderr)
            new = path.read_text()
        old_lines, new_lines = text.splitlines(), new.splitlines()
        changed = [(o, n) for o, n in zip(old_lines, new_lines) if o != n]
        self.assertEqual(len(old_lines), len(new_lines))
        self.assertEqual(len(changed), 1, changed)
        self.assertRegex(changed[0][1], r"image: teknologieur1acr\.azurecr\.io/headlamp-plugin-kratix-console:abc123\Z")

    def test_rejects_an_unknown_image(self):
        self.assertEqual(self.run_script("--image", "rest-api", SHA).returncode, 2)

    def test_headlamp_plugin_uses_a_commit_sha(self):
        values = (ROOT / "tenants/platform/headlamp/base/helm-values.yaml").read_text()
        import re
        tags = re.findall(r"teknologieur1acr\.azurecr\.io/headlamp-plugin-kratix-console([:@][^\s\"]+)", values)
        self.assertEqual(len(tags), 1, tags)
        self.assertRegex(tags[0], r"\A:[0-9a-f]{40}\Z")

    def test_rejects_an_invalid_tag(self):
        self.assertEqual(self.run_script("bad tag").returncode, 2)

    def test_repo_manifests_all_use_one_tag(self):
        import re
        tags = set()
        files = sorted(ROOT.glob("promises/*/promise.yaml"))
        files.append(ROOT / "tenants/platform/notify-watcher/base/configs/deployment.yaml")
        for path in files:
            tags.update(re.findall(r"teknologieur1acr\.azurecr\.io/kratix-[a-z0-9-]+([:@][^\s\"]+)", path.read_text()))
        self.assertEqual(len(tags), 1, tags)
        self.assertRegex(tags.pop(), r"\A:[0-9a-f]{40}\Z")


if __name__ == "__main__":
    unittest.main()
