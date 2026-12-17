"""Tiny object-store abstraction for the cloud measurement job: a local directory or a gs:// bucket."""

from __future__ import annotations

from pathlib import Path


class LocalStore:
    def __init__(self, root: str) -> None:
        self.root = Path(root)

    def list(self, prefix: str) -> list[str]:
        base = self.root
        return sorted(
            str(p.relative_to(base))
            for p in base.rglob("*")
            if p.is_file() and str(p.relative_to(base)).startswith(prefix)
        )

    def read(self, name: str) -> bytes | None:
        path = self.root / name
        return path.read_bytes() if path.exists() else None

    def write(self, name: str, data: bytes) -> None:
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


class GcsStore:
    def __init__(self, bucket: str) -> None:
        from google.cloud import storage

        self.bucket = storage.Client().bucket(bucket)

    def list(self, prefix: str) -> list[str]:
        return sorted(blob.name for blob in self.bucket.list_blobs(prefix=prefix))

    def read(self, name: str) -> bytes | None:
        blob = self.bucket.blob(name)
        return blob.download_as_bytes() if blob.exists() else None

    def write(self, name: str, data: bytes) -> None:
        self.bucket.blob(name).upload_from_string(data)


def open_store(target: str):
    """``gs://bucket`` for Cloud Storage, anything else is a local directory."""
    return GcsStore(target.removeprefix("gs://").strip("/")) if target.startswith("gs://") else LocalStore(target)
