"""Porchlight logo: flat solid shapes only (no glow, no gradients). Writes SVG + PNG sizes.
Run: python3 brand/make_logo.py"""
import os, sys
from PIL import Image, ImageDraw

BG, CREAM, LAMP = "#0c0f13", "#ece6da", "#f0ad48"
HERE = os.path.dirname(os.path.abspath(__file__))

def shapes(variant):
    # 1024 grid. Returns list of (kind, points/rect, color)
    if variant == "A":   # one roofline over a lit porch light
        dy = 28   # centre the mark vertically
        roof = [(176, 560), (512, 248), (848, 560), (848, 650), (512, 338), (176, 650)]
        return [("poly", [(x, y + dy) for x, y in roof], CREAM), ("rect", (412, 520 + dy, 612, 720 + dy), LAMP)]
    if variant == "B":   # two neighbors' roofs, both porch lights on: one lit, one passing it on
        r1 = [(96, 560), (352, 320), (608, 560), (608, 636), (352, 396), (96, 636)]
        r2 = [(416, 560), (672, 320), (928, 560), (928, 636), (672, 396), (416, 636)]
        return [("poly", r1, CREAM), ("poly", r2, CREAM), ("rect", (282, 560, 422, 700), LAMP), ("rect", (602, 560, 742, 700), LAMP)]
    if variant == "C":   # house outline with a lit square window/lamp
        outer = [(232, 820), (232, 500), (512, 236), (792, 500), (792, 820)]
        inner = [(300, 752), (300, 530), (512, 330), (724, 530), (724, 752)]
        return [("poly", outer, CREAM), ("poly", inner, BG), ("rect", (432, 540, 592, 700), LAMP)]
    raise ValueError(variant)

def svg(variant, rounded=False):
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">']
    out.append(f'<rect width="1024" height="1024" {"rx=\"224\" " if rounded else ""}fill="{BG}"/>')
    for k, g, c in shapes(variant):
        if k == "poly":
            out.append(f'<polygon points="{" ".join(f"{x},{y}" for x, y in g)}" fill="{c}"/>')
        else:
            x0, y0, x1, y1 = g
            out.append(f'<rect x="{x0}" y="{y0}" width="{x1-x0}" height="{y1-y0}" fill="{c}"/>')
    out.append("</svg>")
    return "\n".join(out) + "\n"

def png(variant, size, rounded=False):
    ss = 4
    S = 1024 * ss
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if rounded:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=224 * ss, fill=BG)
    else:
        d.rectangle([0, 0, S, S], fill=BG)
    for k, g, c in shapes(variant):
        if k == "poly":
            d.polygon([(x * ss, y * ss) for x, y in g], fill=c)
        else:
            d.rectangle([v * ss for v in g], fill=c)
    im = im.resize((size, size), Image.LANCZOS)
    return im if rounded else im.convert("RGB")

def write_all(variant="A"):
    root = os.path.dirname(HERE)
    open(os.path.join(HERE, "porchlight-logo.svg"), "w").write(svg(variant))
    png(variant, 1024).save(os.path.join(HERE, "porchlight-logo-1024.png"))
    # Chrome / web: tab icon, PWA install icons (full-bleed so "maskable" crops cleanly)
    open(os.path.join(root, "web", "public", "favicon.svg"), "w").write(svg(variant, rounded=True))
    for sz in (192, 512):
        png(variant, sz).save(os.path.join(root, "web", "public", f"icon-{sz}.png"))
    png(variant, 180).save(os.path.join(root, "web", "public", "apple-touch-icon.png"))
    # iOS: single 1024 app icon (iOS rounds the corners itself; no alpha allowed)
    ios = os.path.join(root, "ios", "Porchlight", "Resources", "Assets.xcassets", "AppIcon.appiconset")
    os.makedirs(ios, exist_ok=True)
    png(variant, 1024).save(os.path.join(ios, "AppIcon-1024.png"))


if __name__ == "__main__":
    if len(sys.argv) > 2:   # preview a variant into a folder
        os.makedirs(sys.argv[2], exist_ok=True)
        png(sys.argv[1], 1024).save(os.path.join(sys.argv[2], f"logo-{sys.argv[1]}-1024.png"))
    else:
        write_all()
