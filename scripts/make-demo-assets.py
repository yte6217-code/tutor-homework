#!/usr/bin/env python3
"""데모/스크린샷용 샘플 '공책 사진'과 짧은 영상을 만듭니다. (Pillow + ffmpeg)
실행: python3 scripts/make-demo-assets.py  → .demo-assets/ 에 저장
"""
import os
import random
import subprocess
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.join(os.path.dirname(__file__), "..")
OUT = os.path.join(ROOT, ".demo-assets")
os.makedirs(OUT, exist_ok=True)

FONT_KR = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"
FONT_SANS_B = "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf"
FONT_SANS = "/usr/share/fonts/truetype/freefont/FreeSans.ttf"
FONT_MONO = "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf"

random.seed(7)


def font(path, size):
    return ImageFont.truetype(path, size)


def paper_photo(w, h, rotate=-1.4, title="", subtitle="", lines=None, checks=None, highlight=(), stamp=None):
    """책상 위에 놓인 공책 페이지 사진 느낌의 이미지"""
    desk = Image.new("RGB", (w, h), (27, 31, 40))
    dd = ImageDraw.Draw(desk)
    # 책상 결/그라데이션
    for y in range(0, h, 4):
        c = 27 + int(8 * (y / h))
        dd.rectangle([0, y, w, y + 4], fill=(c, c + 4, c + 13))

    # 종이
    m = int(min(w, h) * 0.055)
    paper = Image.new("RGB", (w - 2 * m, h - 2 * m), (247, 244, 235))
    pd = ImageDraw.Draw(paper)
    pw, ph = paper.size

    # 줄친 종이 선
    line_gap = max(46, int(ph / 21))
    top = int(ph * 0.17)
    for i in range(20):
        y = top + i * line_gap
        if y > ph - int(ph * 0.06):
            break
        pd.line([(int(pw * 0.075), y), (pw - int(pw * 0.06), y)], fill=(214, 221, 232), width=3)
    # 왼쪽 여백선
    pd.line([(int(pw * 0.11), int(ph * 0.07)), (int(pw * 0.11), ph - int(ph * 0.05))], fill=(240, 180, 180), width=3)

    # 제목
    if title:
        tf = font(FONT_SANS_B, max(34, int(pw * 0.062)))
        pd.text((int(pw * 0.14), int(ph * 0.055)), title, font=tf, fill=(17, 24, 39))
    if subtitle:
        sf = font(FONT_KR, max(22, int(pw * 0.034)))
        pd.text((int(pw * 0.14), int(ph * 0.105)), subtitle, font=sf, fill=(75, 85, 99))

    # 본문 줄
    lf = font(FONT_KR, max(24, int(pw * 0.04)))
    lfm = font(FONT_MONO, max(24, int(pw * 0.04)))
    lines = lines or []
    for i, txt in enumerate(lines):
        y = top + i * line_gap - int(lf.size * 0.95)
        if y + lf.size > ph - int(ph * 0.05):
            break
        if i in highlight:
            wpx = pd.textlength(txt, font=lf)
            pd.rectangle(
                [int(pw * 0.135), y + int(lf.size * 0.15), int(pw * 0.135) + wpx + 16, y + lf.size + 2],
                fill=(253, 230, 138),
            )
        pd.text((int(pw * 0.135), y), txt, font=lf if any("\uac00" <= c <= "\ud7a3" for c in txt) else lfm, fill=(31, 41, 55))

    # 초록 체크
    for idx in checks or []:
        y = top + idx * line_gap - int(lf.size * 0.75)
        x = pw - int(pw * 0.115)
        pd.line([(x, y + 18), (x + 14, y + 34)], fill=(22, 163, 74), width=7)
        pd.line([(x + 14, y + 34), (x + 42, y - 6)], fill=(22, 163, 74), width=7)

    if stamp:
        sf2 = font(FONT_KR, max(22, int(pw * 0.032)))
        tw = pd.textlength(stamp, font=sf2)
        bx, by = pw - tw - 64, ph - 92
        pd.rounded_rectangle([bx, by, pw - 30, by + 58], radius=12, outline=(220, 38, 38), width=4)
        pd.text((bx + 16, by + 10), stamp, font=sf2, fill=(220, 38, 38))

    # 종이를 살짝 돌려서 책상 위에
    rot = paper.rotate(rotate, expand=True, resample=Image.BICUBIC, fillcolor=(27, 31, 40))
    # 그림자
    shadow = Image.new("RGBA", desk.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    ox = (w - rot.width) // 2
    oy = (h - rot.height) // 2
    sd.rectangle([ox + 10, oy + 14, ox + rot.width + 10, oy + rot.height + 14], fill=(0, 0, 0, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    desk = Image.alpha_composite(desk.convert("RGBA"), shadow).convert("RGB")
    desk.paste(rot, (ox, oy))

    # 살짝 흐릿하고 입자감 있는 사진 느낌
    desk = desk.filter(ImageFilter.GaussianBlur(0.6))
    px = desk.load()
    for _ in range(int(w * h * 0.018)):
        x = random.randrange(w)
        y = random.randrange(h)
        r, g, b = px[x, y]
        d = random.randint(-7, 7)
        px[x, y] = (max(0, min(255, r + d)), max(0, min(255, g + d)), max(0, min(255, b + d)))
    return desk


def save(img, name):
    p = os.path.join(OUT, name)
    img.save(p, "JPEG" if name.endswith(".jpg") else "PNG", quality=88)
    print("saved", p)
    return p


# 1) 민서: 영단어 50개 (세로 공책 사진)
vocab = paper_photo(
    1200,
    1500,
    rotate=-1.6,
    title="Unit 7 · Vocabulary 50",
    subtitle="고2 영어 · 단어장 7과",
    lines=[
        "1. achieve     달성하다",
        "2. adapt       적응하다",
        "3. benefit     이익, 혜택",
        "4. conclude    결론짓다",
        "5. contribute  기여하다",
        "6. demonstrate 입증하다",
        "7. efficient   효율적인",
        "8. emphasize   강조하다",
        "9. generate    발생시키다",
        "10. maintain   유지하다",
        "11. perspective 관점",
        "12. significant 중요한",
    ],
    checks=[0, 2, 5, 8, 10],
    highlight=(3, 7),
    stamp="확인",
)
save(vocab, "vocab.jpg")

# 2) 민서: 독해 2지문 (가로 지문 풀이)
reading = paper_photo(
    1500,
    1100,
    rotate=1.2,
    title="Reading · 2 Passages",
    subtitle="지문에 근거 표시하기",
    lines=[
        "P1. The value of small habits",
        "  - main idea: 반복이 만드는 변화 (1문단)",
        "  - 근거: lines 4-7, 'tiny choices add up'",
        "  - 정답 ③  /  오답 ①·②: 지문에 없는 내용",
        "P2. Why cities need trees",
        "  - 주제: 도시의 나무가 기온을 낮춘다",
        "  - 근거: 2문단, 4문단 수치",
        "  - 정답 ②",
    ],
    checks=[3, 7],
    highlight=(2, 6),
    stamp="검토",
)
save(reading, "reading.jpg")

# 3) 지우: 영단어 40개
jiwoo_vocab = paper_photo(
    1200,
    1500,
    rotate=1.8,
    title="Unit 5 · Vocabulary 40",
    subtitle="중2 영어 · 단어장 5과",
    lines=[
        "1. borrow      빌리다",
        "2. careless    부주의한",
        "3. decide      결정하다",
        "4. explore     탐험하다",
        "5. familiar    익숙한",
        "6. gather      모으다",
        "7. improve     향상시키다",
        "8. polite      예의 바른",
        "9. provide     제공하다",
        "10. suppose    추측하다",
    ],
    checks=[0, 1, 3, 5, 8],
    highlight=(4,),
    stamp="완료",
)
save(jiwoo_vocab, "jiwoo_vocab.jpg")

# 4) 지우: 문법 워크북
grammar = paper_photo(
    1200,
    1500,
    rotate=-1.0,
    title="Grammar Workbook p.8~11",
    subtitle="중2 · 현재완료 연습",
    lines=[
        "1. She has (finished) her homework.",
        "2. I have (never seen) this movie.",
        "3. Have you (ever been) to Busan?",
        "4. He has (lived) here for 5 years.",
        "5. We have (known) each other since 2020.",
        "6. They have (just left) the room.",
        "7. I have (lost) my umbrella.",
        "8. She has (been reading) for an hour.",
    ],
    checks=[0, 1, 2, 4, 5, 7],
    highlight=(3, 6),
    stamp="확인",
)
save(grammar, "grammar.jpg")

# 5) 도윤: 파닉스 단어 20개
phonics = paper_photo(
    1200,
    1500,
    rotate=-2.0,
    title="Phonics · 20 Words",
    subtitle="초5 · 공책에 쓰기",
    lines=[
        "1. apple    a  애",
        "2. banana   b  브",
        "3. cat      c  크",
        "4. dog      d  드",
        "5. egg      e  에",
        "6. fish     f  프",
        "7. grape    g  그",
        "8. hat      h  흐",
        "9. igloo    i  이",
        "10. juice   j  즈",
    ],
    checks=[0, 1, 2, 4, 5, 6, 8],
    highlight=(2, 9),
    stamp="완료",
)
save(phonics, "phonics.jpg")

# 6) 민서: 섀도잉 10분 영상 프레임 → mp4
w, h = 540, 960
vid = Image.new("RGB", (w, h), (15, 22, 35))
vd = ImageDraw.Draw(vid)
for y in range(h):
    t = y / h
    vd.line([(0, y), (w, y)], fill=(int(16 + 14 * t), int(24 + 18 * t), int(40 + 26 * t)))
vf = font(FONT_SANS_B, 42)
vs = font(FONT_KR, 26)
vd.rounded_rectangle([78, 330, w - 78, 530], radius=28, fill=(30, 41, 59))
vd.text((120, 368), "Shadowing", font=vf, fill=(226, 232, 240))
vd.text((120, 428), "Section 3 · 10 min", font=vs, fill=(148, 163, 184))
vd.text((120, 472), "소리 내어 3번 읽기", font=vs, fill=(148, 163, 184))
for i, bh in enumerate([26, 58, 96, 44, 120, 72, 36, 88, 54, 104, 62, 30, 78, 48, 92]):
    x = 90 + i * 24
    vd.rounded_rectangle([x, 660 - bh // 2, x + 12, 660 + bh // 2], radius=6, fill=(96, 165, 250))
frame = os.path.join(OUT, "shadowing_frame.png")
vid.save(frame)
mp4 = os.path.join(OUT, "shadowing.mp4")
subprocess.run(
    [
        "ffmpeg", "-y", "-loglevel", "error", "-loop", "1", "-i", frame, "-t", "3",
        "-r", "24", "-vf", "format=yuv420p", "-c:v", "libx264", "-movflags", "+faststart", mp4,
    ],
    check=True,
)
print("saved", mp4)
