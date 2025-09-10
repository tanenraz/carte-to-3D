import os
import uuid
import time
import shutil
import asyncio
import subprocess
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from pydantic import BaseModel

# ========= Chargement config depuis .env (simple) =========
def getenv_path(key: str, default: Optional[str] = None) -> Path:
    v = os.getenv(key, default)
    if not v:
        raise RuntimeError(f"Missing env var: {key}")
    return Path(v).expanduser()

BLENDER_PATH = getenv_path("BLENDER_PATH", r"C:\Program Files\Blender Foundation\Blender 2.93\blender.exe")
SCRIPTS_DIR  = getenv_path("SCRIPTS_DIR", r"C:\bossy\M2\backendmaps\scripts")
INPUT_DIR    = getenv_path("INPUT_DIR",   r"C:\bossy\M2\backendmaps\data\input")
OUTPUT_DIR   = getenv_path("OUTPUT_DIR",  r"C:\bossy\M2\backendmaps\data\output")

INPUT_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

# Scripts
SCRIPT_LANDSCAPE = SCRIPTS_DIR / "blender_csv_to_obj.py"
SCRIPT_ROUTE     = SCRIPTS_DIR / "route_csv_to_obj.py"

# ========= FastAPI & CORS =========
app = FastAPI(title="Maps → Blender Headless API")

origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()]
if not origins:
    origins = ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ========= Helpers =========
async def run_blender(script_path: Path, script_args: list[str], timeout: int = 600) -> subprocess.CompletedProcess:
    """Exécute Blender en headless avec un script et des args CLI."""
    if not BLENDER_PATH.exists():
        raise HTTPException(status_code=500, detail=f"Blender introuvable: {BLENDER_PATH}")
    if not script_path.exists():
        raise HTTPException(status_code=500, detail=f"Script introuvable: {script_path}")

    cmd = [
        str(BLENDER_PATH),
        "-b",
        "-P", str(script_path),
        "--",
        *script_args
    ]
    # Exécuter dans un thread pour ne pas bloquer l'event loop
    try:
        proc = await asyncio.to_thread(
            subprocess.run,
            cmd,
            check=True,
            capture_output=True,
            text=True
        )
        return proc
    except subprocess.CalledProcessError as e:
        raise HTTPException(
            status_code=500,
            detail=f"Blender error\nCMD: {' '.join(cmd)}\nSTDOUT:\n{e.stdout}\nSTDERR:\n{e.stderr}"
        )

def save_upload_to(path: Path, up: UploadFile):
    with path.open("wb") as f:
        shutil.copyfileobj(up.file, f)

def wait_for_file(path: Path, timeout: float = 30.0, interval: float = 0.2):
    """Attendre que le fichier apparaisse sur le disque (Windows I/O lag)."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        if path.exists() and path.stat().st_size > 0:
            return
        time.sleep(interval)
    raise HTTPException(status_code=500, detail=f"Fichier attendu non trouvé: {path}")

# ========= Modèles (facultatif si tu veux un JSON route) =========
class RouteParams(BaseModel):
    block: float = 50.0
    normalize: int = 1  # 1=min->0, 0=brut

# ========= Endpoints =========

@app.get("/", response_class=PlainTextResponse)
def root():
    return "OK"

@app.post("/csv-to-obj")
async def csv_to_obj(
    # --- communs ---
    mode: str = Form("landscape"),  # "landscape" | "route"
    # --- fichiers ---
    csv_matrix: UploadFile = File(None),  # pour landscape (grille matrix ; séparateur ';' ok côté script)
    csv_route:  UploadFile = File(None),  # pour route (x,y,z)
    # --- options landscape ---
    z_scale: float = Form(1.0),
    center: int = Form(1),
    triangulate: int = Form(1),
    decimate: float = Form(0.0),
    normalize_min0: int = Form(1),
    step_m: float = Form(0.0),
    # --- options route ---
    block: float = Form(50.0),
    normalize: int = Form(1),
):
    """
    Unifie les deux usages:
      - mode=landscape  -> blender_csv_to_obj.py
        attend 'csv_matrix'
      - mode=route      -> route_csv_to_obj.py
        attend 'csv_route' (x,y,z)
    Retourne un OBJ.
    """
    session = uuid.uuid4().hex[:8]
    input_dir = INPUT_DIR / session
    output_dir = OUTPUT_DIR / session
    input_dir.mkdir(parents=True, exist_ok=True)
    output_dir.mkdir(parents=True, exist_ok=True)

    if mode not in {"landscape", "route"}:
        raise HTTPException(status_code=400, detail="mode doit être 'landscape' ou 'route'")

    if mode == "landscape":
        if csv_matrix is None:
            raise HTTPException(status_code=400, detail="csv_matrix (UploadFile) requis pour mode=landscape")
        in_csv  = input_dir / "matrix.csv"
        out_obj = output_dir / "mesh.obj"
        save_upload_to(in_csv, csv_matrix)

        # Construire args script paysage
        # Les noms d'options doivent correspondre à ton blender_csv_to_obj.py
        args = [
            "--in", str(in_csv),
            "--out", str(out_obj),
            "--z_scale", str(z_scale),
            "--center", "1" if center else "0",
            "--triangulate", "1" if triangulate else "0",
            "--decimate", str(decimate),
            "--normalize_min0", "1" if normalize_min0 else "0",
        ]
        if step_m and step_m > 0:
            args += ["--step_m", str(step_m)]

        proc = await run_blender(SCRIPT_LANDSCAPE, args, timeout=1200)
        # (optionnel) log console
        print(proc.stdout)

    else:  # mode == "route"
        if csv_route is None:
            # pour compat: si frontend t'envoie aussi via csv_matrix, on accepte
            if csv_matrix is None:
                raise HTTPException(status_code=400, detail="csv_route (UploadFile) requis pour mode=route")
            csv_route = csv_matrix

        in_csv  = input_dir / "route_xyz.csv"
        out_obj = output_dir / "road.obj"
        save_upload_to(in_csv, csv_route)

        # Construire args script route
        args = [
            "--in", str(in_csv),
            "--out", str(out_obj),
            "--block", str(block),
            "--normalize", "1" if normalize else "0",
        ]
        proc = await run_blender(SCRIPT_ROUTE, args, timeout=1200)
        print(proc.stdout)

    # Attendre que l'OBJ existe réellement
    wait_for_file(out_obj, timeout=60)

    # Retourner le fichier
    return FileResponse(
        path=str(out_obj),
        media_type="text/plain",
        filename=out_obj.name,
    )

# Endpoints 
@app.post("/route-csv-to-obj")
async def route_csv_to_obj(
    csv_route: UploadFile = File(...),
    block: float = Form(50.0),
    normalize: int = Form(1),
):
    session = uuid.uuid4().hex[:8]
    input_dir = INPUT_DIR / session
    output_dir = OUTPUT_DIR / session
    input_dir.mkdir(parents=True, exist_ok=True)
    output_dir.mkdir(parents=True, exist_ok=True)

    in_csv  = input_dir / "route_xyz.csv"
    out_obj = output_dir / "road.obj"
    save_upload_to(in_csv, csv_route)

    args = [
        "--in", str(in_csv),
        "--out", str(out_obj),
        "--block", str(block),
        "--normalize", "1" if normalize else "0",
    ]
    proc = await run_blender(SCRIPT_ROUTE, args, timeout=1200)
    print(proc.stdout)

    wait_for_file(out_obj, timeout=60)
    return FileResponse(
        path=str(out_obj),
        media_type="text/plain",
        filename=out_obj.name,
    )
