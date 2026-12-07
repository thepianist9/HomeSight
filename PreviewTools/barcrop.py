# Prints an ffmpeg crop (w:h:x:y) that removes flat letterbox bars from a recorded frame, or nothing.
import sys
from PIL import Image, ImageStat
im = Image.open(sys.argv[1]).convert('RGB'); w, h = im.size
def flat_row(y):
    s = ImageStat.Stat(im.crop((0, y, w, y + 1)))
    return max(s.stddev) < 2.5
def flat_col(x):
    s = ImageStat.Stat(im.crop((x, 0, x + 1, h)))
    return max(s.stddev) < 2.5
top = 0
while top < h // 3 and flat_row(top): top += 1
bot = h - 1
while bot > h * 2 // 3 and flat_row(bot): bot -= 1
left = 0
while left < w // 3 and flat_col(left): left += 1
right = w - 1
while right > w * 2 // 3 and flat_col(right): right -= 1
cw, ch = (right - left + 1) // 2 * 2, (bot - top + 1) // 2 * 2
if (cw, ch) != (w, h) and cw > w // 2 and ch > h // 2: print(f'{cw}:{ch}:{left}:{top}')
