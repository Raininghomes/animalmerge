#!/usr/bin/env python3
"""Import animal PNG/SVG assets for the WebGL game.

This script crops transparent PNG borders, keeps a timestamped backup of the
original PNG files, and regenerates src/asset-manifest.js so the game can be
opened directly from index.html without a local server.
"""

from __future__ import annotations

import argparse
import base64
import json
import shutil
import struct
import time
import zlib
from pathlib import Path


PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DEFAULT_ALPHA_THRESHOLD = 16


def read_png(path: Path) -> tuple[int, int, list[list[int]]]:
    data = path.read_bytes()
    if not data.startswith(PNG_SIGNATURE):
        raise ValueError(f"{path} is not a PNG file")

    pos = len(PNG_SIGNATURE)
    ihdr = None
    idat_chunks: list[bytes] = []

    while pos < len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        pos += 4
        chunk_type = data[pos : pos + 4]
        pos += 4
        chunk = data[pos : pos + length]
        pos += length
        pos += 4  # CRC

        if chunk_type == b"IHDR":
            ihdr = chunk
        elif chunk_type == b"IDAT":
            idat_chunks.append(chunk)
        elif chunk_type == b"IEND":
            break

    if ihdr is None:
        raise ValueError(f"{path} has no IHDR chunk")

    width, height, bit_depth, color_type, compression, png_filter, interlace = struct.unpack(
        ">IIBBBBB", ihdr
    )
    if (bit_depth, color_type, compression, png_filter, interlace) != (8, 6, 0, 0, 0):
        raise ValueError(
            f"{path} uses unsupported PNG format: "
            f"bit={bit_depth}, color={color_type}, interlace={interlace}. "
            "Please export as non-interlaced 8-bit RGBA PNG."
        )

    raw = zlib.decompress(b"".join(idat_chunks))
    bytes_per_pixel = 4
    stride = width * bytes_per_pixel
    rows: list[list[int]] = []
    previous = [0] * stride
    i = 0

    for _y in range(height):
        filter_type = raw[i]
        i += 1
        scanline = list(raw[i : i + stride])
        i += stride
        reconstructed = [0] * stride

        for x, value in enumerate(scanline):
            left = reconstructed[x - bytes_per_pixel] if x >= bytes_per_pixel else 0
            up = previous[x]
            up_left = previous[x - bytes_per_pixel] if x >= bytes_per_pixel else 0

            if filter_type == 0:
                result = value
            elif filter_type == 1:
                result = (value + left) & 255
            elif filter_type == 2:
                result = (value + up) & 255
            elif filter_type == 3:
                result = (value + ((left + up) // 2)) & 255
            elif filter_type == 4:
                result = (value + paeth(left, up, up_left)) & 255
            else:
                raise ValueError(f"{path} has invalid PNG filter type {filter_type}")

            reconstructed[x] = result

        rows.append(reconstructed)
        previous = reconstructed

    return width, height, rows


def paeth(left: int, up: int, up_left: int) -> int:
    estimate = left + up - up_left
    left_distance = abs(estimate - left)
    up_distance = abs(estimate - up)
    up_left_distance = abs(estimate - up_left)
    if left_distance <= up_distance and left_distance <= up_left_distance:
        return left
    if up_distance <= up_left_distance:
        return up
    return up_left


def write_png(path: Path, width: int, height: int, rows: list[list[int]]) -> None:
    def chunk(chunk_type: bytes, chunk_data: bytes) -> bytes:
        crc = zlib.crc32(chunk_type + chunk_data) & 0xFFFFFFFF
        return struct.pack(">I", len(chunk_data)) + chunk_type + chunk_data + struct.pack(">I", crc)

    raw = b"".join(b"\x00" + bytes(row) for row in rows)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    data = PNG_SIGNATURE + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.write_bytes(data)


def visible_bounds(rows: list[list[int]], width: int, height: int, alpha_threshold: int) -> tuple[int, int, int, int] | None:
    xs: list[int] = []
    ys: list[int] = []
    for y, row in enumerate(rows):
        for x in range(width):
            if row[x * 4 + 3] > alpha_threshold:
                xs.append(x)
                ys.append(y)
    if not xs:
        return None
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1


def crop_png(path: Path, backup_root: Path, assets_root: Path, alpha_threshold: int) -> tuple[bool, str]:
    width, height, rows = read_png(path)
    bounds = visible_bounds(rows, width, height, alpha_threshold)
    if bounds is None and alpha_threshold > 0:
        bounds = visible_bounds(rows, width, height, 0)
    if bounds is None:
        return False, f"{path}: skipped, no visible pixels"

    left, top, right, bottom = bounds
    rel = path.relative_to(assets_root)
    backup_path = backup_root / rel
    backup_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, backup_path)

    if (left, top, right, bottom) == (0, 0, width, height):
        return False, f"{path}: unchanged ({width}x{height})"

    cropped_rows = [row[left * 4 : right * 4] for row in rows[top:bottom]]
    new_width = right - left
    new_height = bottom - top
    write_png(path, new_width, new_height, cropped_rows)
    return True, f"{path}: {width}x{height} -> {new_width}x{new_height}"


def regenerate_manifest(project_root: Path, assets_root: Path, manifest_path: Path) -> int:
    entries: dict[str, str] = {}
    for path in sorted(assets_root.rglob("*")):
        if any(part.startswith("_backup") for part in path.relative_to(assets_root).parts):
            continue
        if not path.is_file() or path.suffix.lower() not in {".png", ".svg"}:
            continue

        rel = path.relative_to(project_root).as_posix()
        mime = "image/svg+xml" if path.suffix.lower() == ".svg" else "image/png"
        entries[rel] = f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode('ascii')}"

    manifest_path.write_text(
        "window.ANIMAL_ASSET_DATA = "
        + json.dumps(entries, ensure_ascii=False, separators=(",", ":"))
        + ";\n",
        encoding="utf-8",
    )
    return len(entries)


def main() -> None:
    parser = argparse.ArgumentParser(description="Crop animal PNG transparency and regenerate asset manifest.")
    parser.add_argument("--project-root", default=".", help="Project root containing assets/ and src/.")
    parser.add_argument("--alpha-threshold", type=int, default=DEFAULT_ALPHA_THRESHOLD, help="Crop pixels with alpha <= threshold.")
    parser.add_argument("--no-crop", action="store_true", help="Only regenerate manifest, do not crop PNGs.")
    args = parser.parse_args()

    project_root = Path(args.project_root).resolve()
    assets_root = project_root / "assets" / "animals"
    manifest_path = project_root / "src" / "asset-manifest.js"
    backup_root = assets_root / f"_backup_import_{time.strftime('%Y%m%d_%H%M%S')}"

    changed = 0
    if not args.no_crop:
      for path in sorted(assets_root.rglob("*.png")):
          if any(part.startswith("_backup") for part in path.relative_to(assets_root).parts):
              continue
          did_change, message = crop_png(path, backup_root, assets_root, args.alpha_threshold)
          changed += int(did_change)
          print(message)

    count = regenerate_manifest(project_root, assets_root, manifest_path)
    print(f"Manifest regenerated: {manifest_path} ({count} assets)")
    if not args.no_crop:
        print(f"Cropped PNG files: {changed}")
        print(f"Backups: {backup_root}")


if __name__ == "__main__":
    main()
