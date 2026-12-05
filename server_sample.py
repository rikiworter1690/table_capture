"""
動作確認用の簡易受信サーバー（FastAPI）

インストール:
    pip install fastapi uvicorn python-multipart

起動（HTTP）:
    python server_sample.py --host 0.0.0.0 --port 8000

起動（HTTPS / GitHub Pages から LAN 内の端末へ送る場合に推奨）:
    mkcert -install
    mkcert 192.168.0.10 localhost 127.0.0.1        # IPは自分のPCのものに
    python server_sample.py --port 8000 --ssl-certfile 192.168.0.10+2.pem --ssl-keyfile 192.168.0.10+2-key.pem
    ※ mkcert のルートCA(rootCA.pem)をスマホにインストール・信頼設定する必要があります。

受信先URL（アプリの設定タブに入力）:
    http(s)://<PCのIP>:8000/api/upload
"""
import argparse
import json
import re
from datetime import datetime
from pathlib import Path

import uvicorn
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware

UPLOAD_DIR = Path(__file__).parent / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

app = FastAPI(title="Billiard capture receiver")

# CORS: 本番では allow_origins を "https://<user>.github.io" に絞ること
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def private_network_access(request: Request, call_next):
    """Chrome の Private Network Access（公開サイト→LAN）のプリフライトに応答する。"""
    response = await call_next(request)
    if request.headers.get("access-control-request-private-network") == "true":
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


@app.get("/health")
@app.get("/api/health")
def health():
    return {"ok": True, "time": datetime.now().isoformat()}


@app.post("/api/upload")
async def upload(image: UploadFile = File(...), metadata: str = Form("{}")):
    try:
        meta = json.loads(metadata)
    except json.JSONDecodeError:
        meta = {"_raw": metadata}

    # uuid をファイル名に使うので、再送しても同じファイルを上書きするだけ（重複しない）
    uid = re.sub(r"[^A-Za-z0-9_-]", "", str(meta.get("uuid", ""))) or datetime.now().strftime("%Y%m%d%H%M%S%f")
    stamp = re.sub(r"[^0-9]", "", str(meta.get("capturedAt", "")))[:14] or "nodate"
    ext = Path(image.filename or "").suffix.lower()
    if ext not in {".jpg", ".jpeg", ".png", ".webp", ".heic"}:
        ext = ".jpg"

    base = f"{stamp}_{uid}"
    img_path = UPLOAD_DIR / f"{base}{ext}"
    img_path.write_bytes(await image.read())
    (UPLOAD_DIR / f"{base}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[recv] {img_path.name} ({img_path.stat().st_size/1e6:.2f} MB) note={meta.get('note')!r}")
    return {"ok": True, "saved": img_path.name, "size": img_path.stat().st_size}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--ssl-certfile")
    ap.add_argument("--ssl-keyfile")
    a = ap.parse_args()
    uvicorn.run(app, host=a.host, port=a.port, ssl_certfile=a.ssl_certfile, ssl_keyfile=a.ssl_keyfile)
