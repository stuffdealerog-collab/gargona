# Regenerates the static, subset TTFs the Setup window embeds (installer/ links them as WPF resources).
# WPF renders only the default instance of a variable font, so Unbounded is instanced to the three
# weights the design uses; Inter ships static TTFs. Both are SIL OFL 1.1 (licences next to the fonts).
#
# Sources (download into one folder, pass it as argv[1]):
#   Unbounded[wght].ttf  https://github.com/google/fonts/raw/main/ofl/unbounded/Unbounded%5Bwght%5D.ttf
#                        (save as Unbounded-wght.ttf)
#   Inter-4.1.zip        https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
#                        (extract extras/ttf/Inter-{Regular,Medium,SemiBold}.ttf, InterDisplay-SemiBold.ttf)
# Needs fontTools (any Python with fonttools installed):  python -I prepare-fonts.py <src> <out>
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

src = Path(sys.argv[1])
out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).parent

# Latin, Latin-1, Latin Ext-A/B (Uzbek Latin), modifier letters ʻ ʼ, Cyrillic (incl. Uzbek ў қ ғ ҳ),
# general punctuation, №, arrows, minus, check/cross marks are drawn as paths (not text).
UNICODES = (
    list(range(0x20, 0x7F))
    + list(range(0xA0, 0x250))
    + [0x2BB, 0x2BC, 0x2C6, 0x2DA, 0x2DC]
    + list(range(0x400, 0x530))
    + list(range(0x2010, 0x2028))
    + list(range(0x2030, 0x203B))
    + [0x2044, 0x20AC, 0x20BD, 0x2116, 0x2122, 0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2009, 0x202F, 0x2060]
)


def sub(font: TTFont, dst: Path) -> None:
    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.name_languages = ["*"]
    opts.notdef_outline = True
    opts.glyph_names = False
    opts.hinting = True
    s = subset.Subsetter(opts)
    s.populate(unicodes=UNICODES)
    s.subset(font)
    font.save(str(dst))
    print(dst.name, dst.stat().st_size)


for wght, style in ((400, "Regular"), (500, "Medium")):
    vf = TTFont(str(src / "Unbounded-wght.ttf"))
    inst = instancer.instantiateVariableFont(vf, {"wght": wght}, updateFontNames=True)
    sub(inst, out / f"Unbounded-{style}.ttf")

for name in ("Inter-Regular", "Inter-Medium", "Inter-SemiBold", "InterDisplay-SemiBold"):
    sub(TTFont(str(src / f"{name}.ttf")), out / f"{name}.ttf")
