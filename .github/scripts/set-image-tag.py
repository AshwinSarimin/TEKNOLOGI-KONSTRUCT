#!/usr/bin/env python3
"""Set the tag of Konstruct images in the GitOps files.

Usage: set-image-tag.py [--image headlamp-plugin-kratix-console] <tag> [file ...]
Without --image it sets the Promise images: every
teknologieur1acr.azurecr.io/kratix-<name> reference, and without files it
updates every promises/*/promise.yaml and the notify-watcher Deployment.
With --image headlamp-plugin-kratix-console it sets only that image, and without
files it updates Headlamp's helm-values.yaml.
A reference with a tag or a digest gets :<tag>. Prints the files it changed.
"""

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
REGISTRY = r"teknologieur1acr\.azurecr\.io/"
SUFFIX = r"(?::[A-Za-z0-9_.-]+|@sha256:[0-9a-f]{64})"
TAG = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}\Z")

PROMISES = re.compile(rf"(?P<image>{REGISTRY}kratix-[a-z0-9-]+){SUFFIX}")

# Images outside the Promise set: name -> files it is set in.
IMAGES = {
    "headlamp-plugin-kratix-console": ["tenants/platform/headlamp/base/helm-values.yaml"],
}


def default_files(image=None):
    if image:
        return [ROOT / f for f in IMAGES[image]]
    files = sorted(ROOT.glob("promises/*/promise.yaml"))
    files.append(ROOT / "tenants/platform/notify-watcher/base/configs/deployment.yaml")
    return files


def reference(image=None):
    if image:
        # A name followed by ":" or "@", so headlamp-plugin-kratix-console-x does not match.
        return re.compile(rf"(?P<image>{REGISTRY}{re.escape(image)}){SUFFIX}")
    return PROMISES


def set_tag(text, tag, image=None):
    return reference(image).sub(lambda m: f"{m.group('image')}:{tag}", text)


def main(argv):
    args = argv[1:]
    image = None
    if args[:1] == ["--image"]:
        if len(args) < 2 or args[1] not in IMAGES:
            print(__doc__.strip(), file=sys.stderr)
            return 2
        image = args[1]
        args = args[2:]
    if not args or not TAG.match(args[0]):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    tag = args[0]
    files = [pathlib.Path(f) for f in args[1:]] or default_files(image)
    for path in files:
        old = path.read_text()
        new = set_tag(old, tag, image)
        if new != old:
            path.write_text(new)
            print(path)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
