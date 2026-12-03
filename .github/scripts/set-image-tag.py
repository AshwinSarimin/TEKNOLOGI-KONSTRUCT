#!/usr/bin/env python3
"""Set the tag of every Konstruct Promise image in the GitOps files.

Usage: set-image-tag.py <tag> [file ...]
Without files it updates every promises/*/promise.yaml and the notify-watcher
Deployment. Every teknologieur1acr.azurecr.io/kratix-<name> reference, with a
tag or a digest, gets :<tag>. Prints the files it changed.
"""

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
REFERENCE = re.compile(
    r"(?P<image>teknologieur1acr\.azurecr\.io/kratix-[a-z0-9-]+)"
    r"(?::[A-Za-z0-9_.-]+|@sha256:[0-9a-f]{64})"
)
TAG = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}\Z")


def default_files():
    files = sorted(ROOT.glob("promises/*/promise.yaml"))
    files.append(ROOT / "tenants/platform/notify-watcher/base/configs/deployment.yaml")
    return files


def set_tag(text, tag):
    return REFERENCE.sub(lambda m: f"{m.group('image')}:{tag}", text)


def main(argv):
    if len(argv) < 2 or not TAG.match(argv[1]):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    tag = argv[1]
    files = [pathlib.Path(f) for f in argv[2:]] or default_files()
    for path in files:
        old = path.read_text()
        new = set_tag(old, tag)
        if new != old:
            path.write_text(new)
            print(path)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
