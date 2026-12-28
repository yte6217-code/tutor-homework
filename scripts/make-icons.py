#!/usr/bin/env python3
"""과외 숙제 관리 PWA 아이콘을 만듭니다. (Pillow 필요)
실행: python3 scripts/make-icons.py
"""
from PIL import Image, ImageDraw
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "icons")
os.makedirs(OUT, exist_ok=True)

BG = (22, 25, 32, 255)       # #161920
BG_EDGE = (15, 17, 21, 255)  # #0F1115
BLUE = (96, 165, 250, 255)   # #60A5FA
WHITE = (243, 244, 246, 255) # #F3F4F6
SCALE = 4


def draw_icon(size, maskable=False, bg=True):
    big = size * SCALE
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if bg:
        d.rectangle([0, 0, big, big], fill=BG)
        # 은은한 위쪽 블루 글로우
        glow = Image.new("RGBA", (big, big), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        gd.ellipse([big * 0.35, -big * 0.35, big * 1.25, big * 0.55], fill=(96, 165, 250, 26))
        img = Image.alpha_composite(img, glow)
        d = ImageDraw.Draw(img)

    # maskable은 안전 영역(가운데 80%) 안에, 일반은 조금 더 크게
    pad = big * (0.205 if maskable else 0.19)
    box = [pad, pad, big - pad, big - pad]
    radius = (box[2] - box[0]) * 0.24
    stroke = max(2, int((box[2] - box[0]) * 0.075))
    d.rounded_rectangle(box, radius=radius, outline=BLUE, width=stroke)

    # 체크 표시
    w = box[2] - box[0]
    x0 = box[0] + w * 0.25
    y_mid = box[1] + w * 0.52
    x1 = box[0] + w * 0.43
    y1 = box[1] + w * 0.70
    x2 = box[0] + w * 0.77
    y2 = box[1] + w * 0.34
    cw = max(2, int(w * 0.085))
    pts = [(x0, y_mid), (x1, y1), (x2, y2)]
    d.line(pts, fill=WHITE, width=cw, joint="curve")
    # 둥근 끝/모서리
    r = cw / 2
    for px, py in pts:
        d.ellipse([px - r, py - r, px + r, py + r], fill=WHITE)

    return img.resize((size, size), Image.LANCZOS)


def save(img, name):
    p = os.path.join(OUT, name)
    img.save(p, "PNG")
    print("saved", p)


save(draw_icon(512), "icon-512.png")
save(draw_icon(192), "icon-192.png")
save(draw_icon(512, maskable=True), "icon-maskable-512.png")
save(draw_icon(180), "apple-touch-icon.png")

# 알림 배지용 (투명 배경 + 흰 체크)
badge = Image.new("RGBA", (72 * SCALE, 72 * SCALE), (0, 0, 0, 0))
bd = ImageDraw.Draw(badge)
s = 72 * SCALE
cw = int(s * 0.13)
pts = [(s * 0.2, s * 0.52), (s * 0.42, s * 0.74), (s * 0.8, s * 0.28)]
bd.line(pts, fill=WHITE, width=cw, joint="curve")
r = cw / 2
for px, py in pts:
    bd.ellipse([px - r, py - r, px + r, py + r], fill=WHITE)
save(badge.resize((72, 72), Image.LANCZOS), "badge-72.png")

svg = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="#161920"/>
  <rect x="104" y="104" width="304" height="304" rx="74" fill="none" stroke="#60A5FA" stroke-width="23"/>
  <path d="M180 266l52 52 104-112" fill="none" stroke="#F3F4F6" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
'''
with open(os.path.join(OUT, "icon.svg"), "w", encoding="utf-8") as f:
    f.write(svg)
print("saved icon.svg")
