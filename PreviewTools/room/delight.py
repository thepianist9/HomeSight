# Takes the baked lamp light out of the room's painted surfaces (green walls, white ceilings and walls),
# so the room can be lit live by room.js instead. Usage: delight.py <in image> <out image>
import sys, numpy as np
from PIL import Image, ImageFilter
U = lambda x: Image.fromarray(np.clip(x * 255, 0, 255).astype(np.uint8))
F = lambda im: np.asarray(im).astype(np.float32) / 255 + 1e-3
def delight(a):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]; lum = a @ np.array([.3, .59, .11], np.float32)
    mx, mn = a.max(-1), a.min(-1); sat = (mx - mn) / (mx + 1e-3)
    sm = F(U(lum).filter(ImageFilter.GaussianBlur(8)))
    # how busy each spot is: paint is smooth, furniture and objects have detail
    var = F(U(np.abs(lum - sm) * 4).filter(ImageFilter.GaussianBlur(10)))
    green = (g > r * 1.25) & (g > b * 1.25) & (g > .04)
    pale = ~green & (sat < .45) & (lum > .15) & ((var < .2) | (lum > .5))
    pale = F(U(pale.astype(np.float32)).filter(ImageFilter.MaxFilter(9))) > .5
    out = a.copy()
    for mask, grey in ((green, False), (pale, True)):
        if mask.mean() < .005: continue
        m = F(U(mask.astype(np.float32)).filter(ImageFilter.GaussianBlur(6)))
        T = np.percentile(lum[mask], 30)
        k = 1 + (np.clip(T / sm, 0, 1.05) - 1) * np.clip(m * 1.2, 0, 1)
        flat = out * k[..., None]
        if grey:  # the lamps also tinted the white paint warm; take that out too
            l2 = flat @ np.array([.3, .59, .11], np.float32)
            flat = flat + (np.stack([l2 * 1.0, l2 * .99, l2 * .96], -1) - flat) * np.clip(m * 1.2, 0, 1)[..., None]
        out = flat
    return out
if __name__ == '__main__':
    im = Image.open(sys.argv[1]); a = np.asarray(im.convert('RGB')).astype(np.float32) / 255
    o = U(delight(a))
    if im.mode == 'RGBA': o.putalpha(im.getchannel('A'))
    o.save(sys.argv[2])
