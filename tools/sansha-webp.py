# 殺三國模型貼圖縮小：把 public/models/sansha/ 裡的 PNG（單獨的檔、包在 .glb 裡的）轉成 WebP。
# 用法：python tools/sansha-webp.py [資料夾]   （需要 pip install pillow；已經轉過的會略過，可以重複執行）
# 新武將照舊把 <key>.glb、<key>_action.png、<key>_armor.glb 複製進資料夾，再跑一次就好。原始檔在 殺三國/設計檔/，不會動到。
import io, json, os, struct, sys
from PIL import Image

DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "models", "sansha")
KEEP = {"flame.png"}  # 火焰靠透明邊緣做形狀，只有 18 KB，維持 PNG


def webp(data):
    im = Image.open(io.BytesIO(data))
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA" if "transparency" in im.info else "RGB")
    out = io.BytesIO()
    im.save(out, "WEBP", quality=90, method=6)
    return out.getvalue()


def write(path, data):
    with open(path + ".tmp", "wb") as f:
        f.write(data)
    os.replace(path + ".tmp", path)


def glb(path):
    with open(path, "rb") as f:
        b = f.read()
    n = struct.unpack("<I", b[12:16])[0]
    j, body = json.loads(b[20:20 + n]), b[28 + n:]
    imgs = {i["bufferView"]: i for i in j.get("images", []) if i.get("mimeType") == "image/png"}
    if not imgs:
        return False
    out = bytearray()
    for k, v in enumerate(j["bufferViews"]):
        at = v.get("byteOffset", 0)
        part = body[at:at + v["byteLength"]]
        if k in imgs:
            part = webp(part)
            imgs[k]["mimeType"] = "image/webp"
        v["byteOffset"], v["byteLength"] = len(out), len(part)
        out += part + b"\0" * (-len(part) % 4)
    j["buffers"][0]["byteLength"] = len(out)
    js = json.dumps(j, ensure_ascii=False, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    write(path, struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(out)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(out), 0x004E4942) + out)
    return True


def size():
    return sum(os.path.getsize(os.path.join(DIR, f)) for f in os.listdir(DIR))


before, done = size(), 0
for f in sorted(os.listdir(DIR)):
    p = os.path.join(DIR, f)
    if f.endswith(".glb"):
        done += glb(p)
    elif f.endswith(".png") and f not in KEEP:
        with open(p, "rb") as s:
            data = webp(s.read())
        write(p[:-4] + ".webp", data)
        os.remove(p)
        done += 1
print("轉了 %d 個檔，%.1f MB → %.1f MB" % (done, before / 1e6, size() / 1e6))
