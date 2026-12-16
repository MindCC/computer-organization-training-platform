"""Run from prototype with fonttools[woff] and the 26.07.26 release in qa-artifacts/.

Source and OFL.txt: https://github.com/lxgw/975Yuan/releases/tag/26.07.26
Keep the webfont license in public/fonts/975-yuan/OFL.txt.
"""
import hashlib
import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

hashes = {
    400: "d14f5a453a221525f0db4887412712cbc03a84d0dc44ce2d22d51d1c136ed9a1",
    500: "f2ab724d799497b9eafed501528fbc15ba6987769b767ab450ee28f7b81bb4d8",
    700: "f392de4cba941f3c44c7770cfed7ac3c658b46b7e3a4b2546fe155010109d403",
}
chars = set("，。！？、…；：（）「」“”《》【】")
for root in ("src", "server"):
    for file in Path(root).rglob("*"):
        if file.suffix in {".jsx", ".js", ".json", ".css"}:
            chars.update(re.findall(r"[一-鿿　-〿！-～]", file.read_text(encoding="utf8")))

out = Path("public/fonts/975-yuan")
out.mkdir(parents=True, exist_ok=True)
for weight, digest in hashes.items():
    source = Path(f"qa-artifacts/LXGW975YuanSC-{weight}W.ttf")
    if hashlib.sha256(source.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Unexpected source file: {source}")
    font = TTFont(source, recalcTimestamp=False)
    options = subset.Options()
    options.hinting = False
    options.name_IDs += [13, 14]
    cutter = subset.Subsetter(options=options)
    cutter.populate(text="".join(sorted(chars)))
    cutter.subset(font)
    font.flavor = "woff2"
    target = out / f"ui-{weight}.woff2"
    font.save(target)
    print(target, len(font.getBestCmap()), target.stat().st_size)
