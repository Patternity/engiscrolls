"""Extract a pinned, bounded legacy compatibility archive."""
import pathlib
import re
import sys
import zipfile

archive, output = sys.argv[1:]
destination = pathlib.Path(output)
destination.mkdir(parents=True, exist_ok=False)
with zipfile.ZipFile(archive) as source:
    files = source.infolist()
    if len(files) > 4000 or sum(item.file_size for item in files) > 128 * 1024 * 1024:
        raise ValueError("Frozen snapshot exceeds limits")
    seen = set()
    for item in files:
        parts = pathlib.PurePosixPath(item.filename).parts
        if not parts or any(not re.fullmatch(r"[a-zA-Z0-9._-]+", part) or part in {".", ".."} for part in parts):
            raise ValueError("Unexpected frozen snapshot path")
        name = "/".join(parts)
        if name in seen:
            raise ValueError("Duplicate archive entry")
        seen.add(name)
        target = destination.joinpath(*parts)
        if item.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as file:
                file.write(source.read(item))
