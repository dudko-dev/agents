#!/usr/bin/env python3
"""The App Store and Google Play images of "AI Agent by dudko.dev", composed from the native
screenshots.

    python3 compose.py --raw RAW --fonts FONTS --captions captions.json --out FINAL

RAW holds what .github/workflows/store-screenshots.yml took: RAW/{iphone,ipad,mac}/<scene>.png
(the simulator's screenshot, the macOS window's) and RAW/<device>/flutter/<scene>.png (the app's
own frame, at 2x on the Mac). FONTS holds Inter 4.1 (SIL Open Font License): InterDisplay-Bold.ttf
and Inter-Medium.ttf. Writes, per language of captions.json:

    FINAL/<lang>/iphone/01..05.png   1320 x 2868
    FINAL/<lang>/ipad/01..05.png     2064 x 2752
    FINAL/<lang>/mac/01..05.png      2880 x 1800
    FINAL/<lang>/assets/featured.png 3840 x 2560 (the search results / featured asset)
    FINAL/<lang>/assets/header.png   3840 x 1646 (the product page header)

and for Google Play, from the same screenshots and words (Play refuses a phone screenshot longer
than 2:1, and the iPhone's is 2.17:1):

    FINAL/<lang>/android/01..05.png        1080 x 1920 (9:16, the iPhone's screenshot in it)
    FINAL/<lang>/assets/play-feature.png   1024 x 500 (the feature graphic)
    FINAL/assets/play-icon-512.png         512 x 512, RGBA (the app icon, square: Play masks it)

The iPad images already meet Play's limits for 7" and 10" tablets (each side 320 to 3840 px, at
most 2:1), so they are the tablets' screenshots too.

Each image but the icon a PNG in RGB, no alpha. The look is the app's Glass skin in the dark: its
canvas, its two tints, a frosted pane, its accent. Refuses a headline over 40 characters, any line
that does not fit and a Play image over Play's limits. Needs Pillow only.
"""

import argparse
import json
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

# The Glass skin, dark (packages/agent-flutter/lib/src/theme/tokens.g.dart) and the app's accent.
CANVAS = (11, 14, 21)
TINT_1 = (99, 102, 241)  # indigo, --awr-glass-tint-1
TINT_2 = (14, 165, 233)  # sky, --awr-glass-tint-2
FG = (241, 243, 246)
MUTED = (205, 210, 218)
ACCENT = (47, 159, 224)  # --awr-accent
ACCENT_STRONG = (91, 183, 238)
FILL = (22, 25, 34)

SIZES = {'iphone': (1320, 2868), 'ipad': (2064, 2752), 'mac': (2880, 1800),
         'android': (1080, 1920)}
# A device with no screenshots of its own: whose it shows.
SOURCE = {'android': 'iphone'}
# Google Play's limits: a screenshot's sides 320..3840 px, the long one at most twice the short one,
# 8 MB; the feature graphic 15 MB; the icon 1 MB.
PLAY = {'android', 'ipad'}
PLAY_MAX_BYTES = {'screenshot': 8 << 20, 'feature': 15 << 20, 'icon': 1 << 20}

# Per device: the caption's sizes and the screenshot's width on the image, its corner radius (at
# the screenshot's own scale: the device's screen corners), the gaps.
LAYOUT = {
    'iphone': dict(head=100, sub=50, top=120, shot_w=970, radius=165, bottom=110, side=96),
    'ipad': dict(head=104, sub=52, top=130, shot_w=1600, radius=60, bottom=110, side=150),
    'mac': dict(head=92, sub=46, top=96, shot_w=2140, radius=24, bottom=80, side=200),
    'android': dict(head=68, sub=36, top=84, shot_w=660, radius=165, bottom=72, side=72),
}

HERE = os.path.dirname(os.path.abspath(__file__))
ICON = os.path.join(HERE, '..', 'ios', 'Runner', 'Assets.xcassets', 'AppIcon.appiconset',
                    'Icon-App-1024x1024@1x.png')


def fail(msg):
    print('compose: ' + msg, file=sys.stderr)
    sys.exit(1)


def font(fonts, name, size):
    return ImageFont.truetype(os.path.join(fonts, name), size)


def background(w, h, seed=0):
    """The canvas with the two tints as soft glows (the app's `.awr-chat` glass background)."""
    img = Image.new('RGB', (w, h), CANVAS)
    glow = Image.new('RGB', (w, h), (0, 0, 0))
    d = ImageDraw.Draw(glow)
    r = max(w, h)
    spots = [
        (TINT_1, 0.42, (-0.15 * w, -0.12 * h, 0.75 * w, 0.55 * h)),
        (TINT_2, 0.32, (0.35 * w, 0.55 * h, 1.2 * w, 1.15 * h)),
        (TINT_1, 0.16, (0.55 * w, -0.2 * h, 1.25 * w, 0.3 * h)),
    ]
    if seed % 2:
        spots[0], spots[2] = spots[2], spots[0]
    for colour, alpha, box in spots:
        c = tuple(int(v * alpha) for v in colour)
        d.ellipse(box, fill=c)
    glow = glow.filter(ImageFilter.GaussianBlur(r * 0.12))
    return ImageChops.add(img, glow)


def rounded_mask(size, radius, scale=4):
    w, h = size
    big = Image.new('L', (w * scale, h * scale), 0)
    ImageDraw.Draw(big).rounded_rectangle((0, 0, w * scale - 1, h * scale - 1),
                                          radius * scale, fill=255)
    return big.resize((w, h), Image.LANCZOS)


def shadow(canvas, box, radius, blur, alpha=0.55, offset=(0, 24)):
    x0, y0, x1, y1 = box
    layer = Image.new('L', canvas.size, 0)
    ImageDraw.Draw(layer).rounded_rectangle(
        (x0 + offset[0], y0 + offset[1], x1 + offset[0], y1 + offset[1]), radius,
        fill=int(255 * alpha))
    layer = layer.filter(ImageFilter.GaussianBlur(blur))
    canvas.paste(Image.new('RGB', canvas.size, (0, 0, 0)), (0, 0), layer)


def frosted(canvas, box, radius, tint=0.45, edge=0.16):
    """A glass pane: what is behind it blurred, the fill over it, a light edge."""
    x0, y0, x1, y1 = [int(v) for v in box]
    region = canvas.crop((x0, y0, x1, y1)).filter(ImageFilter.GaussianBlur(40))
    region = Image.blend(region, Image.new('RGB', region.size, FILL), tint)
    canvas.paste(region, (x0, y0), rounded_mask(region.size, radius))
    line = Image.new('L', canvas.size, 0)
    ImageDraw.Draw(line).rounded_rectangle((x0, y0, x1 - 1, y1 - 1), radius,
                                           outline=int(255 * edge), width=3)
    canvas.paste(Image.new('RGB', canvas.size, (255, 255, 255)), (0, 0), line)


def place(canvas, shot, box_xy, radius, edge=0.18):
    """[shot] with rounded corners at [box_xy], a hairline edge and a shadow under it."""
    x, y = box_xy
    w, h = shot.size
    shadow(canvas, (x, y, x + w, y + h), radius, blur=60)
    canvas.paste(shot, (x, y), rounded_mask(shot.size, radius))
    line = Image.new('L', canvas.size, 0)
    ImageDraw.Draw(line).rounded_rectangle((x, y, x + w - 1, y + h - 1), radius,
                                           outline=int(255 * edge), width=3)
    canvas.paste(Image.new('RGB', canvas.size, (255, 255, 255)), (0, 0), line)


def wrap(draw, text, fnt, width):
    """Greedy word wrap; the lines."""
    words, lines, cur = text.split(), [], ''
    for word in words:
        trial = (cur + ' ' + word).strip()
        if draw.textlength(trial, font=fnt) <= width or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    for line in lines:
        if draw.textlength(line, font=fnt) > width:
            fail(f'a word does not fit: {line!r}')
    return lines


def text_block(canvas, lines_spec, x_center, y, width, align='center', x_left=None):
    """Draws [(text, font, colour, line_height, gap_after)] wrapped to [width]; returns the bottom."""
    d = ImageDraw.Draw(canvas)
    for text, fnt, colour, lh, gap, max_lines in lines_spec:
        lines = wrap(d, text, fnt, width)
        if len(lines) > max_lines:
            fail(f'{text!r} takes {len(lines)} lines, at most {max_lines}')
        for line in lines:
            tw = d.textlength(line, font=fnt)
            x = x_center - tw / 2 if align == 'center' else x_left
            d.text((x, y), line, font=fnt, fill=colour)
            y += lh
        y += gap
    return y


def measure(canvas, lines_spec, width):
    d = ImageDraw.Draw(canvas)
    h = 0
    for text, fnt, colour, lh, gap, max_lines in lines_spec:
        h += len(wrap(d, text, fnt, width)) * lh + gap
    return h


def mac_window(raw_dir, scene):
    """The Mac's window: the native capture when it is at 2x, else the app's own 2x frame with
    the window's title bar drawn as macOS draws it in the dark (the capture's look at 1x)."""
    native = os.path.join(raw_dir, scene + '.png')
    if os.path.exists(native):
        img = Image.open(native).convert('RGB')
        if img.width >= 2800:
            return img, 'native'
    frame = Image.open(os.path.join(raw_dir, 'flutter', scene + '.png')).convert('RGB')
    if frame.size != (2880, 1800):
        fail(f'the Mac frame of {scene} is {frame.size}, not 2880 x 1800')
    bar_h = 56  # 28 points at 2x
    win = Image.new('RGB', (frame.width, frame.height + bar_h), (38, 38, 42))
    d = ImageDraw.Draw(win)
    d.line((0, bar_h - 1, frame.width, bar_h - 1), fill=(14, 14, 16), width=2)
    for i, c in enumerate([(255, 95, 87), (254, 188, 46), (40, 200, 64)]):
        cx, cy, r = 40 + i * 40, bar_h // 2, 12
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=c)
    win.paste(frame, (0, bar_h))
    return win, 'drawn bar'


def load_shot(raw, device, scene):
    device = SOURCE.get(device, device)
    if device == 'mac':
        return mac_window(os.path.join(raw, 'mac'), scene)[0]
    path = os.path.join(raw, device, scene + '.png')
    if not os.path.exists(path):
        fail(f'no screenshot {path}')
    img = Image.open(path).convert('RGB')
    if img.size != SIZES[device]:
        fail(f'{path} is {img.size}, not the {device} size {SIZES[device]}')
    return img


def screenshot_image(device, shot, caption, fonts, index):
    W, H = SIZES[device]
    L = LAYOUT[device]
    canvas = background(W, H, seed=index)
    scale = L['shot_w'] / shot.width
    sw, sh = L['shot_w'], round(shot.height * scale)
    shot = shot.resize((sw, sh), Image.LANCZOS)
    sx, sy = (W - sw) // 2, H - sh - L['bottom']
    head = font(fonts, 'InterDisplay-Bold.ttf', L['head'])
    sub = font(fonts, 'Inter-Medium.ttf', L['sub'])
    spec = [(caption['headline'], head, FG, round(L['head'] * 1.12), round(L['head'] * 0.32), 2)]
    if caption.get('sub'):
        spec.append((caption['sub'], sub, MUTED, round(L['sub'] * 1.32), 0, 2))
    text_w = W - 2 * L['side']
    th = measure(canvas, spec, text_w)
    room = sy - L['top'] - 40
    if th > room:
        fail(f'{device} {caption["headline"]!r}: the caption needs {th}px, there are {room}')
    radius = round(L['radius'] * scale) if device != 'mac' else L['radius']
    place(canvas, shot, (sx, sy), radius)
    ty = L['top'] + (room - th) // 2
    text_block(canvas, spec, W / 2, ty, text_w)
    return canvas


def icon(size):
    img = Image.open(ICON).convert('RGB').resize((size, size), Image.LANCZOS)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), rounded_mask((size, size), round(size * 0.2237)))
    return out


def brand(canvas, x, y, size, fonts, line, sub, width, align='left'):
    """The mark, "AI Agent" (Agent in the accent, as the app's bar) and the line under it."""
    d = ImageDraw.Draw(canvas)
    name_font = font(fonts, 'InterDisplay-Bold.ttf', size)
    lead, accent = 'AI ', 'Agent'
    mark = round(size * 1.25)
    name_w = d.textlength(lead + accent, font=name_font)
    row_w = mark + round(size * 0.4) + name_w
    x0 = x if align == 'left' else x - row_w / 2
    ic = icon(mark)
    shadow(canvas, (int(x0), int(y), int(x0) + mark, int(y) + mark), round(mark * 0.22), 30,
           alpha=0.5, offset=(0, 12))
    canvas.paste(ic, (int(x0), int(y)), ic)
    tx = x0 + mark + round(size * 0.4)
    ty = y + (mark - size * 1.2) / 2
    d.text((tx, ty), lead, font=name_font, fill=FG)
    d.text((tx + d.textlength(lead, font=name_font), ty), accent, font=name_font,
           fill=ACCENT_STRONG)
    line_font = font(fonts, 'InterDisplay-Bold.ttf', round(size * 0.62))
    sub_font = font(fonts, 'Inter-Medium.ttf', round(size * 0.38))
    spec = [(line, line_font, FG, round(size * 0.74), round(size * 0.22), 2),
            (sub, sub_font, MUTED, round(size * 0.5), 0, 2)]
    top = y + mark + round(size * 0.45)
    if align == 'left':
        bottom = text_block(canvas, spec, 0, top, width, align='left', x_left=x)
    else:
        bottom = text_block(canvas, spec, x, top, width)
    return bottom


def play_feature(caption, fonts):
    """1024 x 500, Google Play's feature graphic: the brand and the line, centred, well inside the
    edges (Play may crop them and lays its own play button over the middle of a video's)."""
    W, H = 1024, 500
    canvas = background(W, H, seed=1)
    size, width = 62, 820
    spec_h = measure(canvas, [(caption['line'], font(fonts, 'InterDisplay-Bold.ttf', 38), FG, 46,
                               14, 2), (caption['sub'], font(fonts, 'Inter-Medium.ttf', 24),
                                        MUTED, 31, 0, 2)], width)
    total = round(size * 1.25) + round(size * 0.45) + spec_h
    top = (H - total) // 2
    bottom = brand(canvas, W / 2, top, size, fonts, caption['line'], caption['sub'], width,
                   align='center')
    check_safe('play-feature', ((W - width) // 2, top, (W + width) // 2, bottom),
               (60, 40, W - 120, H - 80))
    return canvas


def play_icon():
    """512 x 512, 32-bit: the 1024 icon, square and opaque (Play rounds its corners itself)."""
    return Image.open(ICON).convert('RGB').resize((512, 512), Image.LANCZOS).convert('RGBA')


def check_play(path, kind):
    size = os.path.getsize(path)
    if size > PLAY_MAX_BYTES[kind]:
        fail(f'{path} is {size} bytes, over Google Play\'s {PLAY_MAX_BYTES[kind]} for a {kind}')
    if kind == 'screenshot':
        w, h = Image.open(path).size
        if min(w, h) < 320 or max(w, h) > 3840 or max(w, h) > 2 * min(w, h):
            fail(f'{path} is {w} x {h}: Google Play takes 320..3840 px and at most 2:1')


def check_safe(name, box, safe):
    x0, y0, x1, y1 = box
    sx, sy, sw, sh = safe
    if x0 < sx or y0 < sy or x1 > sx + sw or y1 > sy + sh:
        fail(f'{name}: the key art {box} leaves the safe area {safe}')


def featured(raw, caption, fonts):
    """3840 x 2560, the search results / featured asset. Art safe area 2168 x 1030 at (836, 765)
    (App Store Connect's creative assets specifications): the brand, the line, the Mac window and
    the iPhone in it; the tints and a faded window around it."""
    W, H = 3840, 2560
    safe = (836, 765, 2168, 1030)
    canvas = background(W, H, seed=1)
    # Auxiliary art: the chat on the Mac, large and faded, behind everything.
    mac, _ = mac_window(os.path.join(raw, 'mac'), '01-chat-plan')
    back = mac.resize((3400, round(mac.height * 3400 / mac.width)), Image.LANCZOS)
    back = Image.blend(back, Image.new('RGB', back.size, CANVAS), 0.86).filter(
        ImageFilter.GaussianBlur(6))
    canvas.paste(back, ((W - back.width) // 2, H - back.height + 260),
                 rounded_mask(back.size, 40))
    canvas = Image.blend(canvas, background(W, H, seed=1), 0.35)
    sx, sy, sw, sh = safe
    # Key art: the brand on the left half of the safe area, the devices on the right.
    win = mac.resize((1000, round(mac.height * 1000 / mac.width)), Image.LANCZOS)
    phone = Image.open(os.path.join(raw, 'iphone', '01-chat-plan.png')).convert('RGB')
    ph = sh - 70
    phone = phone.resize((round(phone.width * ph / phone.height), ph), Image.LANCZOS)
    wx = sx + sw - win.width - 130
    wy = sy + (sh - win.height) // 2 - 40
    place(canvas, win, (wx, wy), 18)
    px, py = sx + sw - phone.width, sy + 35
    place(canvas, phone, (px, py), round(165 * ph / 2868))
    size = 140
    spec_h = measure(canvas, [(caption['line'], font(fonts, 'InterDisplay-Bold.ttf', 87), FG, 104,
                               31, 2), (caption['sub'], font(fonts, 'Inter-Medium.ttf', 53),
                                        MUTED, 70, 0, 2)], wx - sx - 70)
    top = sy + (sh - (round(size * 1.25) + round(size * 0.45) + spec_h)) // 2
    bottom = brand(canvas, sx, top, size, fonts, caption['line'], caption['sub'], wx - sx - 70,
                   align='left')
    check_safe('featured', (sx, top, wx, bottom), safe)
    check_safe('featured devices', (wx, wy, px + phone.width, py + phone.height), safe)
    return canvas


def header(raw, caption, fonts):
    """3840 x 1646, the product page header. Art safe area 1646 x 661 at (1097, 493): the brand
    and the line there; the Mac window and the iPhone on either side as auxiliary art."""
    W, H = 3840, 1646
    safe = (1097, 493, 1646, 661)
    canvas = background(W, H, seed=0)
    mac, _ = mac_window(os.path.join(raw, 'mac'), '03-settings-models')
    win = mac.resize((1500, round(mac.height * 1500 / mac.width)), Image.LANCZOS)
    win = Image.blend(win, Image.new('RGB', win.size, CANVAS), 0.25)
    place(canvas, win, (-330, (H - win.height) // 2 + 120), 18)
    phone = Image.open(os.path.join(raw, 'iphone', '02-files-picture.png')).convert('RGB')
    ph = 1500
    phone = phone.resize((round(phone.width * ph / phone.height), ph), Image.LANCZOS)
    phone = Image.blend(phone, Image.new('RGB', phone.size, CANVAS), 0.25)
    place(canvas, phone, (W - phone.width - 180, (H - ph) // 2 + 260), round(165 * ph / 2868))
    sx, sy, sw, sh = safe
    frosted(canvas, (sx - 40, sy - 30, sx + sw + 40, sy + sh + 30), 48, tint=0.55)
    d = ImageDraw.Draw(canvas)
    size = 112
    spec_h = measure(canvas, [(caption['line'], font(fonts, 'InterDisplay-Bold.ttf', 69), FG, 83,
                               25, 2), (caption['sub'], font(fonts, 'Inter-Medium.ttf', 43),
                                        MUTED, 56, 0, 2)], sw - 120)
    total = round(size * 1.25) + round(size * 0.45) + spec_h
    top = sy + (sh - total) // 2
    bottom = brand(canvas, sx + sw / 2, top, size, fonts, caption['line'], caption['sub'],
                   sw - 120, align='center')
    del d
    check_safe('header', (sx, top, sx + sw, bottom), safe)
    return canvas


def save(img, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.convert('RGB').save(path, 'PNG', optimize=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', required=True)
    ap.add_argument('--fonts', required=True)
    ap.add_argument('--captions', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--only', default='', help='devices / "assets", comma-separated')
    a = ap.parse_args()
    captions = json.load(open(a.captions, encoding='utf-8'))
    scenes = captions['scenes']
    only = set(filter(None, a.only.split(',')))
    for lang in ('en', 'ru'):
        c = captions[lang]
        for scene in scenes:
            if len(c[scene]['headline']) > 40:
                fail(f'{lang} {scene}: the headline is over 40 characters')
        for device in SIZES:
            if only and device not in only:
                continue
            for i, scene in enumerate(scenes):
                shot = load_shot(a.raw, device, scene)
                img = screenshot_image(device, shot, c[scene], a.fonts, i)
                assert img.size == SIZES[device]
                path = os.path.join(a.out, lang, device, scene[:2] + '.png')
                save(img, path)
                if device in PLAY:
                    check_play(path, 'screenshot')
                print(f'{lang}/{device}/{scene[:2]}.png')
        if not only or 'assets' in only:
            save(featured(a.raw, c['assets'], a.fonts), os.path.join(a.out, lang, 'assets',
                                                                    'featured.png'))
            save(header(a.raw, c['assets'], a.fonts), os.path.join(a.out, lang, 'assets',
                                                                  'header.png'))
            path = os.path.join(a.out, lang, 'assets', 'play-feature.png')
            save(play_feature(c['assets'], a.fonts), path)
            check_play(path, 'feature')
            print(f'{lang}/assets')
    if not only or 'assets' in only:
        path = os.path.join(a.out, 'assets', 'play-icon-512.png')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        play_icon().save(path, 'PNG', optimize=True)
        check_play(path, 'icon')
        print('assets/play-icon-512.png')


if __name__ == '__main__':
    main()
