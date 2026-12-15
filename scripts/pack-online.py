import argparse
import hashlib
import io
import json
import subprocess
import tarfile
import unicodedata
from pathlib import Path


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def pack(target):
    sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=no"]):
        raise ValueError("请从已提交的版本打包")
    online = Path("dist-online")
    practice = Path("dist-time-trial")
    build = json.loads((online / "site/duel.json").read_text())
    if (build["scene"] != digest(online / "site/duel.bin")
            or build["wasm"] != digest(online / "site/duel.wasm")):
        raise ValueError("对战资源校验失败")
    site = online / "site"
    catalog_path = site / "online-catalog.json"
    if digest(catalog_path) != build["catalog"]:
        raise ValueError("多人目录校验失败")
    catalog = json.loads(catalog_path.read_text())
    if (catalog["buildId"] != build["buildId"] or catalog["wasm"] != build["wasm"]
            or digest(site / catalog["configUrl"]) != build["karts"]):
        raise ValueError("多人车型表校验失败")
    for track in catalog["tracks"]:
        path = site / track["url"]
        if path.stat().st_size != track["bytes"] or digest(path) != track["hash"]:
            raise ValueError(f"多人场景校验失败 {track['id']}")
    for folder, mode in [(online / "site", "online"), (practice, "time-trial")]:
        if json.loads((folder / "version.json").read_text())["mode"] != mode:
            raise ValueError(f"构建类型错误 {folder}")
    checksums = {}
    unique = {}
    with tarfile.open(target, "x:gz", compresslevel=1) as archive:
        def add(source, name):
            name = unicodedata.normalize("NFC", name)
            if (name in checksums or source.is_symlink() or not source.is_file()
                    or any(char in name for char in "\r\n\\") or source.name == ".DS_Store"):
                raise ValueError(name)
            checksum = digest(source)
            checksums[name] = checksum
            item = tarfile.TarInfo(name)
            if checksum in unique:
                item.type = tarfile.LNKTYPE
                item.linkname = unique[checksum]
                archive.addfile(item)
            else:
                unique[checksum] = name
                item.size = source.stat().st_size
                with source.open("rb") as content:
                    archive.addfile(item, content)

        add(online / "server.cjs", "online/server.cjs")
        for folder, prefix in [(online / "site", "online/site"), (practice, "practice")]:
            for source in sorted(folder.rglob("*")):
                if not source.is_dir():
                    add(source, f"{prefix}/{source.relative_to(folder).as_posix()}")
        for name in ["stage.sh", "select.sh", "kart.conf", "practice.conf", "nginx.conf", "kart-proxy.service"]:
            add(Path("deploy") / name, name)
        def metadata(name, data):
            payload = data.encode()
            item = tarfile.TarInfo(name)
            item.size = len(payload)
            archive.addfile(item, io.BytesIO(payload))
            checksums[name] = hashlib.sha256(payload).hexdigest()

        metadata("REVISION", sha + "\n")
        metadata("SHA256SUMS", "".join(f"{value}  {path}\n" for path, value in checksums.items()))
    print(f"{sha} · {len(checksums)} files · {target.stat().st_size} bytes")
    print(f"{digest(target)}  {target.name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("target", type=Path)
    pack(parser.parse_args().target)
