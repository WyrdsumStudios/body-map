#!/usr/bin/env python3
"""Original home-screen icons. No third-party artwork."""

import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def write_png(path, width, height, rgba):
    raw = b"".join(b"\x00" + rgba[y * width * 4 : (y + 1) * width * 4] for y in range(height))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as handle:
        handle.write(png)


def blend(buf, width, height, x, y, color, cover):
    if cover <= 0 or x < 0 or y < 0 or x >= width or y >= height:
        return
    i = (y * width + x) * 4
    sr, sg, sb, alpha = color
    sa = (alpha / 255) * cover
    da = buf[i + 3] / 255
    out_a = sa + da * (1 - sa)
    if out_a <= 0:
        return
    for channel, source in enumerate((sr, sg, sb)):
        dst = buf[i + channel] / 255
        value = round(255 * (source / 255 * sa + dst * da * (1 - sa)) / out_a)
        buf[i + channel] = max(0, min(255, value))
    buf[i + 3] = max(0, min(255, round(255 * out_a)))


def fill(buf, width, height, color):
    for i in range(0, len(buf), 4):
        buf[i : i + 4] = bytes(color)


def disc(buf, width, height, cx, cy, rx, ry, color):
    x0 = max(0, int(cx - rx - 2))
    x1 = min(width - 1, int(cx + rx + 2))
    y0 = max(0, int(cy - ry - 2))
    y1 = min(height - 1, int(cy + ry + 2))
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            nx = (x + 0.5 - cx) / rx
            ny = (y + 0.5 - cy) / ry
            d = nx * nx + ny * ny
            if d <= 1:
                cover = 1
            elif d <= 1.08:
                cover = max(0, (1.08 - d) / 0.08)
            else:
                continue
            blend(buf, width, height, x, y, color, cover)


def icon(size):
    """A small front-facing figure, kept inside the maskable safe circle."""
    buf = bytearray(size * size * 4)
    fill(buf, size, size, (243, 235, 227, 255))
    s = size / 512
    skin = (236, 205, 192, 255)
    hair = (176, 137, 128, 255)
    dress = (226, 176, 176, 255)
    disc(buf, size, size, 256 * s, 164 * s, 34 * s, 38 * s, skin)
    disc(buf, size, size, 256 * s, 146 * s, 36 * s, 22 * s, hair)
    disc(buf, size, size, 256 * s, 262 * s, 54 * s, 78 * s, dress)
    disc(buf, size, size, 190 * s, 300 * s, 14 * s, 58 * s, skin)
    disc(buf, size, size, 322 * s, 300 * s, 14 * s, 58 * s, skin)
    disc(buf, size, size, 232 * s, 400 * s, 16 * s, 62 * s, skin)
    disc(buf, size, size, 280 * s, 400 * s, 16 * s, 62 * s, skin)
    return buf


def main():
    for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
        write_png(os.path.join(ROOT, name), size, size, icon(size))
        print(name, size)


if __name__ == "__main__":
    main()
