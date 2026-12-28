#!/usr/bin/env python3
"""Builds the wallpaper's image layers from the original screenshot.

  python3 tools/build_assets.py [path/to/screenshot]

All coordinates are in the 2000x1125 space of the supplied screenshot and are
scaled to the input, so a larger export of the *same* shot can be dropped in.
Needs: numpy, opencv-python-headless.
"""
import base64, json, os, sys
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'syngenta-47-wallpaper')
DEBUG = os.environ.get('DEBUG_DIR')
src_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'source.jpg')
src = cv2.imread(src_path)
H, W = src.shape[:2]
K = W / 2000.0
if abs(H - 1125 * K) > 2:
    sys.exit('Expected a 16:9 version of the same screenshot')
rng = np.random.default_rng(47)


# ---------------------------------------------------------------- clean plate
# Paint what is behind the baked-in flame, then use it only where flame was.
X0, Y0, X1, Y1 = 690, 530, 850, 640            # working window
SS = 8                                         # supersampling
def poly(img, pts, rgb):
    p = np.array([[(x - X0) * SS, (y - Y0) * SS] for x, y in pts])
    cv2.fillPoly(img, [np.round(p).astype(np.int32)], rgb[::-1], cv2.LINE_AA)

def line(y_at_838, slope=0.19):
    return lambda x: y_at_838 + (x - 838) * slope

def band(img, top, bottom, rgb, xa=X0, xb=X1):
    poly(img, [(xa, top(xa)), (xb, top(xb)), (xb, bottom(xb)), (xa, bottom(xa))], rgb)

win = np.zeros(((Y1 - Y0) * SS, (X1 - X0) * SS, 3), np.uint8)
win[:] = (85, 81, 81)                                      # white door panel
NAVY, GREEN, SHADOW = (4, 4, 25), (2, 53, 3), (9, 9, 5)
far = lambda x: 700
band(win, line(580.8), far, NAVY)
band(win, line(590.6), line(601.6), GREEN)
band(win, line(623.4), far, SHADOW)
poly(win, [(X0, 530), (750.6, 530), (729.5, 560), (X0, 560)], NAVY)   # diagonal
poly(win, [(X0, 530), (739, 530), (724, 552), (X0, 552)], GREEN)
poly(win, [(794, 555.8), (806, 557), (818, 559.5), (827, 564), (832.5, 571),  # fairing
           (834.3, 579), (832.5, 586), (828, 591.5), (818, 594), (794, 590.5)], (46, 46, 49))
poly(win, [(794, 558), (803, 559), (806, 566), (807, 575), (805, 585), (801, 590), (794, 589)],
     (15, 14, 16))                                         # open mouth of the pipe
poly(win, [(794, 561), (799, 562), (801.5, 575), (799, 587), (794, 586)], (7, 6, 8))
poly(win, [(X0, 530), (723.5, 530), (723.5, 545), (722.6, 558), (720.5, 572),
           (717, 584), (711, 592), (700, 597), (X0, 598)], (25, 24, 21))       # tyre
poly(win, [(X0, 598), (700, 597), (711, 592), (717, 584), (719, 590), (740, 606), (X0, 600)], SHADOW)
w, h = round((X1 - X0) * K), round((Y1 - Y0) * K)
win = cv2.GaussianBlur(win, (0, 0), SS * 0.55)
win = cv2.resize(win, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)

x0, y0 = round(X0 * K), round(Y0 * K)
orig = src[y0:y0 + h, x0:x0 + w].astype(np.float32)
gx, gy = np.meshgrid(np.arange(w) / K + X0, np.arange(h) / K + Y0)

# Asphalt: continue the real motion-blurred surface from just below the flame.
shift = round(16 * K)
asphalt = src[y0 + shift:y0 + shift + h, x0:x0 + w].astype(np.float32)
sill = line(628.8)
edge = np.maximum(sill(gx), np.interp(gx, [690, 712, 730], [601, 603, 608]))
t = np.clip((gy - edge) / 5 + 0.5, 0, 1)[..., None]
win = win * (1 - t) + asphalt * t
win += cv2.GaussianBlur(rng.normal(0, 1, (h, w, 1)).astype(np.float32), (0, 0), 0.7 * K)[..., None] * 1.8

rough = np.zeros((h, w), np.uint8)
cv2.fillPoly(rough, [np.round((np.array(
    [(715, 562), (728, 554), (745, 549), (752, 549), (772, 553), (790, 562), (794, 557), (812, 552),
     (824, 560), (833, 574), (832, 588), (826, 598), (812, 605), (794, 603), (770, 610), (752, 619),
     (738, 621), (722, 616), (713, 604), (714, 586)]) - (X0, Y0)) * K).astype(np.int32)], 255)
diff = np.abs(orig - win).max(2)
hot = ((diff > 16) & (rough > 0)).astype(np.uint8)
k = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * round(r * K) + 1,) * 2)
hot = cv2.morphologyEx(hot, cv2.MORPH_CLOSE, k(6))
hot = cv2.dilate(hot, k(2.2)).astype(np.float32)
hot = cv2.GaussianBlur(hot, (0, 0), 0.8 * K)[..., None]
plate = src.copy()
plate[y0:y0 + h, x0:x0 + w] = np.clip(win * hot + orig * (1 - hot), 0, 255).astype(np.uint8)


# ------------------------------------------------------------------ car matte
sm = cv2.resize(plate, (2000, 1125), interpolation=cv2.INTER_AREA)
outline = np.array([
    (519, 402), (531, 398), (640, 402), (690, 394), (740, 387), (820, 382), (900, 385), (980, 392),
    (1060, 408), (1110, 430), (1165, 470), (1195, 496), (1270, 504), (1340, 522), (1400, 548),
    (1445, 575), (1468, 610), (1478, 650), (1482, 682), (1498, 688), (1490, 702), (1450, 712),
    (1380, 715), (1290, 709), (1209, 697), (1212, 660), (1200, 678), (1170, 686), (1135, 680),
    (1100, 655), (1090, 648), (1058, 662), (960, 645), (830, 624), (722, 602), (712, 592), (690, 597),
    (655, 593), (632, 572), (620, 545), (609, 552), (560, 532), (496, 497), (498, 450)])
gc = np.full((1125, 2000), cv2.GC_BGD, np.uint8)
fill = np.zeros_like(gc); cv2.fillPoly(fill, [outline], 1)
kk = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
gc[cv2.dilate(fill, kk(5)) > 0] = cv2.GC_PR_BGD
gc[fill > 0] = cv2.GC_PR_FGD
gc[cv2.erode(fill, kk(5)) > 0] = cv2.GC_FGD
cv2.grabCut(sm, gc, None, np.zeros((1, 65)), np.zeros((1, 65)), 4, cv2.GC_INIT_WITH_MASK)
car = ((gc == 1) | (gc == 3)).astype(np.uint8)
car = cv2.morphologyEx(cv2.morphologyEx(car, cv2.MORPH_OPEN, kk(2)), cv2.MORPH_CLOSE, kk(3))
n, lab, st, _ = cv2.connectedComponentsWithStats(car)
car = (lab == 1 + np.argmax(st[1:, 4])).astype(np.uint8)
spoiler = np.zeros_like(car)
cv2.fillPoly(spoiler, [np.array([(528, 366), (716, 376), (716, 396), (690, 402), (528, 402)])], 1)
protected = car | spoiler
car_soft = cv2.GaussianBlur(car.astype(np.float32), (0, 0), 1.1)

# How far a pixel is from the car: scenery motion fades out before it gets there.
dist = cv2.distanceTransform(1 - protected, cv2.DIST_L2, 5)
free = np.clip((dist - 3) / 45, 0, 1); free = free * free * (3 - 2 * free)

# Metallic / glossy parts of the car: bright neutral pixels in the wheels + gloss.
f = sm.astype(np.float32) / 255
lum = f @ np.array([.114, .587, .299], np.float32)
sat = f.max(2) - f.min(2)
wheels = np.zeros((1125, 2000), np.float32)
cv2.ellipse(wheels, ((676, 530), (82, 92), -8), 1, -1)
cv2.ellipse(wheels, ((1152, 609), (88, 100), -8), 1, -1)
wheels = cv2.GaussianBlur(wheels, (0, 0), 2)
metal = wheels * np.clip((lum - .12) / .35, 0, 1) * np.clip(1 - sat * 3, 0, 1)
metal = cv2.GaussianBlur(metal, (0, 0), .8)

# Surfaces that face the overhead lights (roof, deck, hood, top of the doors).
top = np.array([np.argmax(car[:, x]) if car[:, x].any() else 1125 for x in range(2000)], np.float32)
top = cv2.GaussianBlur(top[None], (0, 0), 14)[0]
yy, xx = np.mgrid[0:1125, 0:2000].astype(np.float32)
up = np.exp(-np.clip(yy - top[None], 0, None) / 62) * car
sheen = np.clip(cv2.GaussianBlur(up, (0, 0), 5) * .8 + .2, 0, 1) * car_soft
sheen = sheen * (1 - .75 * cv2.GaussianBlur(np.clip(wheels * 1.0, 0, 1), (0, 0), 3))

# ------------------------------------------------- motion-blur streamlines
# psi(x,y): constant along the photograph's own blur direction, so procedural
# streaks laid along it follow the curve of the track exactly.
g = cv2.GaussianBlur(lum, (0, 0), 1.5)
ix, iy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)
wgt = (dist > 14).astype(np.float32)
J = [cv2.GaussianBlur(a * wgt, (0, 0), 14)[::12, ::12].ravel() for a in (ix * ix, ix * iy, iy * iy)]
ang = .5 * np.arctan2(2 * J[1], J[0] - J[2]) + np.pi / 2
coh = np.sqrt((J[0] - J[2]) ** 2 + 4 * J[1] ** 2) / (J[0] + J[2] + 1e-6)
dx, dy = np.cos(ang), np.sin(ang); dx, dy = np.where(dx < 0, -dx, dx), np.where(dx < 0, -dy, dy)
px, py = xx[::12, ::12].ravel() / 1000 - 1, yy[::12, ::12].ravel() / 1000 - .5625
ok = (coh > .6) & (wgt[::12, ::12].ravel() > 0) & (dy / dx > -.12) & (dy / dx < .5)
terms = [(i, j) for i in range(1, 5) for j in range(0, 4) if i + j <= 4]
mono = lambda x, y, i, j: x ** i * y ** j
A = np.stack([dx * i * px ** (i - 1) * py ** j + (dy * j * px ** i * py ** (j - 1) if j else 0) for i, j in terms], 1)
b, ww = -dy, ok * coh * np.sqrt(np.clip(J[0] + J[2], 0, None)) ** .3
for _ in range(12):                                        # robust least squares
    c = np.linalg.lstsq(np.vstack([A * ww[:, None], np.eye(len(terms)) * .4]),
                        np.concatenate([b * ww, np.zeros(len(terms))]), rcond=None)[0]
    r = np.abs(A @ c - b); ww = ok * coh / np.maximum(r, .02)
psi = lambda x, y: y + sum(ck * mono(x, y, i, j) for ck, (i, j) in zip(c, terms))

# Asphalt matte: below the inner edge of the track.
trk = np.zeros((1125, 2000), np.float32)
cv2.fillPoly(trk, [np.array([(0, 205), (150, 258), (400, 322), (560, 332), (640, 330), (800, 356), (1200, 440),
                             (1600, 505), (2000, 560), (2000, 1125), (0, 1125)])], 1)
trk = cv2.GaussianBlur(trk, (0, 0), 9)

# Bloom from the genuinely lit parts of the frame (stands, rail, floodlit wall).
lit = np.clip((lum - .5) / .4, 0, 1)[..., None] * f * (1 - cv2.dilate(protected, kk(4)))[..., None]
bloom = sum(cv2.GaussianBlur(lit, (0, 0), s) * a for s, a in ((14, .45), (42, .7), (110, 1.0)))
bloom = np.clip(bloom * (1 - .92 * car_soft[..., None]), 0, 1)

u8 = lambda a: np.clip(a * 255 + .5, 0, 255).astype(np.uint8)
maskA = cv2.merge([u8(free), u8(sheen), u8(car_soft)])      # BGR -> r=car g=sheen b=free
maskB = cv2.merge([u8(trk), u8(metal), u8(np.clip((lum - .3) / .5, 0, 1) * (1 - car_soft))])  # r=lit g=metal b=track

os.makedirs(OUT + '/assets', exist_ok=True)
def write(name, img, *a):
    cv2.imwrite(f'{OUT}/assets/{name}', img, *a)
if src_path.lower().endswith(('.jpg', '.jpeg')):
    open(f'{OUT}/assets/original.jpg', 'wb').write(open(src_path, 'rb').read())
else:
    write('original.jpg', src, [cv2.IMWRITE_JPEG_QUALITY, 97])
# Only the small area behind the flame is replaced; every other pixel stays original.
write('exhaust-patch.png', plate[y0:y0 + h, x0:x0 + w])
write('mask-car.png', maskA)
write('mask-scene.png', maskB)
write('bloom.jpg', cv2.resize(u8(np.sqrt(bloom)), (500, 281), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 95])

# Embedded copies: WebGL may refuse images loaded from file://, data URIs always work.
def uri(n):
    m = 'image/png' if n.endswith('png') else 'image/jpeg'
    return f'data:{m};base64,' + base64.b64encode(open(f'{OUT}/assets/{n}', 'rb').read()).decode()
with open(f'{OUT}/js/assets.js', 'w') as fh:
    fh.write('// Generated by tools/build_assets.py from the files in /assets. Do not edit.\n')
    fh.write('window.WP_ASSETS = ' + json.dumps({
        'photo': uri('original.jpg'), 'patch': uri('exhaust-patch.png'), 'patchXY': [x0, y0],
        'car': uri('mask-car.png'), 'scene': uri('mask-scene.png'), 'bloom': uri('bloom.jpg'),
        'streamTerms': [[i, j, round(float(ck), 5)] for ck, (i, j) in zip(c, terms)]}, indent=0) + ';\n')

if DEBUG:
    cv2.imwrite(DEBUG + '/d_plate.png', cv2.resize(plate[y0 - 10:y0 + h, x0:x0 + w], None, fx=8, fy=8, interpolation=cv2.INTER_CUBIC))
    ov = sm.copy(); ov[car == 0] = ov[car == 0] // 3 + np.array([90, 0, 90], np.uint8)
    cv2.imwrite(DEBUG + '/d_matte.png', ov[340:740, 470:1520])
    s = sm.astype(np.float32); p = psi(xx / 1000 - 1, yy / 1000 - .5625)
    s[(np.mod(p * 1000, 50) < 2)] = (0, 0, 255); cv2.imwrite(DEBUG + '/d_psi.png', s)
    cv2.imwrite(DEBUG + '/d_masks.png', np.vstack([np.hstack([maskA, maskB]), np.hstack([u8(bloom), u8(np.repeat(metal[..., None], 3, 2))])])[::2, ::2])
