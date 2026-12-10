#!/usr/bin/env python3
"""Read-only gauge measurement on the BV1aXfJBREz6 reference video.

Locates the bottom-center N2O bar (top border y≈499, x 386..685 at 960-wide scale)
and reports orange fill width and the right-hand N2O icon luminance per frame.
Used for: original fill rate (~1500 units/s, full in 3.2-3.8 s) and the
full-gauge flash/icon-glow timing (~0.15-0.3 s at t≈21.32-21.56).

Usage:
  ffmpeg -y -ss 17.4 -i BV1aXfJBREz6.mp4 -t 20 -vf fps=4,scale=960:-1 frames/s%03d.png
  python3 gauge_video_measure.py frames/
"""
import glob
import sys

import numpy as np
from PIL import Image


def main():
    frames = sorted(glob.glob(f"{sys.argv[1]}/*.png"))
    print("frame  fillPx  iconMeanLum  iconBright%")
    for frame in frames:
        image = np.asarray(Image.open(frame).convert("RGB")).astype(int)
        bar = image[500:512, 380:690]
        red, green, blue = bar[..., 0], bar[..., 1], bar[..., 2]
        orange = (red > 170) & (green > 70) & (green < 190) & (blue < 130) & (red - blue > 50)
        columns = np.argwhere(orange.any(axis=0)).flatten()
        fill = int(columns.max()) + 1 if len(columns) else 0
        icon = image[496:524, 686:792]
        luminance = float(icon.mean())
        bright = float(((icon > 200).all(axis=2)).mean() * 100)
        print(f"{frame}  {fill:4d}  {luminance:8.1f}  {bright:6.1f}")


if __name__ == "__main__":
    main()
