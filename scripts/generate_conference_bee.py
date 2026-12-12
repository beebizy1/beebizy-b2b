"""Draw an original Beebizy success-flight sprite with Pillow. No image-generation API.

Reproduce with: python3 scripts/generate_conference_bee.py
The generated PNG is a decorative asset, never a template or screenshot of the app.
"""
from pathlib import Path
import math
from PIL import Image, ImageDraw

SIZE, SCALE, FRAMES = 64, 4, 12
INK, GOLD, WING = '#283229', '#edcc35', '#fbfcf4'


def curve(points, steps=18):
    p0, p1, p2, p3 = points
    return [tuple((1-t)**3*p0[j]+3*(1-t)**2*t*p1[j]+3*(1-t)*t*t*p2[j]+t**3*p3[j] for j in (0, 1)) for t in [i/steps for i in range(steps+1)]]


def polygon(draw, points, fill, outline=INK, width=2):
    points = [(round(x*SCALE), round(y*SCALE)) for x, y in points]
    draw.polygon(points, fill=fill)
    draw.line(points+[points[0]], fill=outline, width=width*SCALE, joint='curve')


def ellipse(draw, box, fill, outline=INK, width=2):
    draw.ellipse(tuple(round(v*SCALE) for v in box), fill=fill, outline=outline, width=width*SCALE)


sheet = Image.new('RGBA', (SIZE*FRAMES, SIZE))
for i in range(FRAMES):
    image = Image.new('RGBA', (SIZE*SCALE, SIZE*SCALE))
    draw = ImageDraw.Draw(image)
    flap = (math.sin(i*math.pi/2)+1)/2
    # Distinct wing geometry folds toward and away from the body at a fixed anchor.
    left = curve([(29, 34), (3, 22-13*flap), (14, 2+13*(1-flap)), (28, 25)])
    left += curve([(28, 25), (31, 29), (32, 32), (29, 34)])[1:]
    right = curve([(31, 32), (37, 3+14*(1-flap)), (58, 9+9*(1-flap)), (44, 28)])
    right += curve([(44, 28), (40, 34), (35, 35), (31, 32)])[1:]
    polygon(draw, left, WING)
    polygon(draw, right, WING)
    polygon(draw, [(18, 37), (8, 43), (15, 31)], INK, width=1)
    ellipse(draw, (16, 25, 49, 47), GOLD)
    mask = Image.new('L', image.size)
    ImageDraw.Draw(mask).ellipse(tuple(v*SCALE for v in (17, 26, 48, 46)), fill=255)
    stripes = Image.new('RGBA', image.size)
    sd = ImageDraw.Draw(stripes)
    for x in (26, 36):
        sd.polygon([(x*SCALE, 23*SCALE), ((x+4)*SCALE, 24*SCALE), ((x+1)*SCALE, 49*SCALE), ((x-4)*SCALE, 48*SCALE)], fill=INK)
    image.alpha_composite(Image.composite(stripes, Image.new('RGBA', image.size), mask))
    draw = ImageDraw.Draw(image)
    draw.arc((16*SCALE, 25*SCALE, 49*SCALE, 47*SCALE), 0, 360, fill=INK, width=2*SCALE)
    ellipse(draw, (43, 31, 46, 34), INK, width=1)
    draw.line([(43*SCALE, 27*SCALE), (45*SCALE, 21*SCALE), (49*SCALE, 19*SCALE)], fill=INK, width=2*SCALE, joint='curve')
    draw.arc((42*SCALE, 34*SCALE, 49*SCALE, 40*SCALE), 8, 75, fill=INK, width=SCALE)
    draw.line([(26*SCALE, 46*SCALE), (25*SCALE, 51*SCALE), (30*SCALE, 51*SCALE)], fill=INK, width=2*SCALE)
    draw.line([(37*SCALE, 46*SCALE), (38*SCALE, 50*SCALE), (43*SCALE, 49*SCALE)], fill=INK, width=2*SCALE)
    image = image.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    sheet.alpha_composite(image, (SIZE*i, 0))

output = Path(__file__).resolve().parents[1]/'public/conference/bee-flight.png'
output.parent.mkdir(parents=True, exist_ok=True)
sheet.save(output, optimize=True)
print(f'{output}: {FRAMES} hand-coded frames, {SIZE}px, transparent')
