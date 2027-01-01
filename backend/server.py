from fastapi import FastAPI, APIRouter, BackgroundTasks, HTTPException, Query, UploadFile, File
from fastapi.responses import FileResponse, Response, JSONResponse, StreamingResponse
from fastapi import Request
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import asyncio
import tempfile
import shutil
import gzip
import json
import re
import uuid
import logging
import requests
from pathlib import Path
import bcrypt
import hmac
import secrets
import jwt
from bson import ObjectId
from pydantic import BaseModel, Field, ConfigDict, BeforeValidator
from typing import List, Optional, Annotated
from datetime import datetime, timezone, timedelta

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

STATIC_DIR = ROOT_DIR / 'static'
MODEL_PATH = STATIC_DIR / 'nab3d.glb'
OBJECTS_CACHE = STATIC_DIR / 'objects.json'
VIEWER_PATH = STATIC_DIR / 'viewer.html'
TIPOS_AREA_PATH = ROOT_DIR / 'tipos_area.json'

VALID_STATUSES = {"fabricado", "enviado", "instalado", "entregable", "observaciones"}
STATUS_ORDER = ["fabricado", "enviado", "instalado", "entregable", "observaciones"]
# Secuencia obligatoria de etiquetado (observaciones no sigue esta regla)
STAGE_ORDER = ["fabricado", "enviado", "instalado", "entregable"]
STATUS_LABELS = {
    "fabricado": "Fabricado",
    "enviado": "Enviado",
    "instalado": "Instalado",
    "entregado": "Entregado",  # kept for historical events in old reports
    "entregable": "Liberado",
    "observaciones": "Observaciones",
    "all": "Todas",
}

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
# Pass credentials separately so characters such as @, :, / and % are not parsed as URI syntax.
mongo_credentials = {}
if os.environ.get('MONGO_USER'):
    mongo_credentials = {
        'username': os.environ['MONGO_USER'],
        'password': os.environ['MONGO_PASSWORD'],
        'authSource': os.environ.get('MONGO_AUTH_SOURCE', 'admin'),
    }
client = AsyncIOMotorClient(mongo_url, **mongo_credentials)
db = client[os.environ['DB_NAME']]

app = FastAPI()
api_router = APIRouter(prefix="/api")

# ---------- Admin auth (server-side) ----------
JWT_SECRET = os.environ.get("JWT_SECRET") or secrets.token_hex(32)
if not os.environ.get("JWT_SECRET"):
    logging.warning("JWT_SECRET no definido: se usa uno aleatorio (las sesiones se pierden al reiniciar).")
JWT_TTL = timedelta(days=7)
READ_METHODS = {"GET", "HEAD", "OPTIONS"}
PUBLIC_WRITES = {"/api/admin/verify"}


def _is_admin_token(token: str) -> bool:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=["HS256"]).get("role") == "admin"
    except Exception:
        return False


@app.middleware("http")
async def require_admin_for_writes(request: Request, call_next):
    path = request.url.path.rstrip("/")
    if path.startswith("/api") and request.method not in READ_METHODS and path not in PUBLIC_WRITES:
        header = request.headers.get("authorization", "")
        token = header[7:] if header.lower().startswith("bearer ") else ""
        if not _is_admin_token(token):
            return JSONResponse({"detail": "Se requiere sesión de administrador."}, status_code=401)
    return await call_next(request)

# ---------- Object storage (Emergent) ----------

STORAGE_BASE = (os.environ.get("INTEGRATION_PROXY_URL") or "").strip() or "https://integrations.emergentagent.com"
STORAGE_URL = STORAGE_BASE.rstrip("/") + "/objstore/api/v1/storage"
APP_NAME = "bimtracker"
storage_key = None


def init_storage(force: bool = False):
    global storage_key
    if storage_key and not force:
        return storage_key
    resp = requests.post(f"{STORAGE_URL}/init", json={"emergent_key": os.environ.get("EMERGENT_LLM_KEY")}, timeout=30)
    resp.raise_for_status()
    storage_key = resp.json()["storage_key"]
    return storage_key


# Si EMERGENT_LLM_KEY esta definida se usa el almacenamiento de Emergent; si no, el disco local
# (UPLOAD_DIR, montado como volumen de Docker para que las fotos sobrevivan a los reinicios).
UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", "/data/uploads"))


def _use_emergent_storage() -> bool:
    return bool((os.environ.get("EMERGENT_LLM_KEY") or "").strip())


def _local_path(path: str) -> Path:
    base = UPLOAD_DIR.resolve()
    target = (base / path).resolve()
    if base != target and base not in target.parents:
        raise ValueError("Ruta de archivo no valida")
    return target


def put_object(path: str, data: bytes, content_type: str) -> dict:
    if not _use_emergent_storage():
        target = _local_path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return {"path": path, "size": len(data)}
    key = init_storage()
    resp = requests.put(f"{STORAGE_URL}/objects/{path}",
                        headers={"X-Storage-Key": key, "Content-Type": content_type},
                        data=data, timeout=120)
    if resp.status_code == 404:
        key = init_storage(force=True)
        resp = requests.put(f"{STORAGE_URL}/objects/{path}",
                            headers={"X-Storage-Key": key, "Content-Type": content_type},
                            data=data, timeout=120)
    resp.raise_for_status()
    return resp.json()


def storage_get_object(path: str):
    if not _use_emergent_storage():
        data = _local_path(path).read_bytes()
        return data, "application/octet-stream"
    key = init_storage()
    resp = requests.get(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key}, timeout=60)
    resp.raise_for_status()
    return resp.content, resp.headers.get("Content-Type", "application/octet-stream")

# ---------- Superficies por tipo (listado CANTIDADES GRC) ----------
TIPOS_AREA: dict = {}


def load_tipos_area() -> dict:
    if not TIPOS_AREA_PATH.exists():
        return {}
    with open(TIPOS_AREA_PATH, encoding='utf-8') as f:
        raw = json.load(f)
    return {str(k).strip(): float(v) for k, v in raw.items()}


def area_for(mark: str):
    """m2 del tipo segun el listado de cantidades; None si el tipo no esta listado."""
    if not mark:
        return None
    if mark in TIPOS_AREA:
        return TIPOS_AREA[mark]
    # Variantes tipo "C7B-2" (duplicados del modelo) usan el area del tipo base
    return TIPOS_AREA.get(re.sub(r'-\d+$', '', mark))


# ---------- Object catalog (extracted from GLB) ----------

def load_objects():
    if OBJECTS_CACHE.exists():
        with open(OBJECTS_CACHE) as f:
            return json.load(f)
    from pygltflib import GLTF2
    g = GLTF2().load(str(MODEL_PATH))
    objs, seen = [], set()
    for n in g.nodes:
        if n.mesh is not None and n.name and n.name not in seen:
            seen.add(n.name)
            objs.append({'name': n.name, 'mark': n.name.split(' ')[0]})
    with open(OBJECTS_CACHE, 'w') as f:
        json.dump(objs, f)
    return objs


import mmap
import struct
import numpy as np

GLB: dict = {}
MESH_CACHE: dict = {}
COMP_DTYPE = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
TYPE_SIZE = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def load_glb_index():
    """Parse GLB header + JSON chunk once; keep the binary chunk memory-mapped."""
    f = open(MODEL_PATH, 'rb')
    mm = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
    clen, _ = struct.unpack_from('<II', mm, 12)
    js = json.loads(mm[20:20 + clen])
    bin_off = 20 + clen + 8
    parents = {}
    for i, n in enumerate(js.get('nodes', [])):
        for c in n.get('children', []):
            parents[c] = i
    by_name = {}
    for i, n in enumerate(js.get('nodes', [])):
        if n.get('mesh') is not None and n.get('name') and n['name'] not in by_name:
            by_name[n['name']] = i
    GLB.update(js=js, mm=mm, bin_off=bin_off, parents=parents, by_name=by_name)


def node_local_matrix(n: dict) -> np.ndarray:
    if n.get('matrix'):
        return np.array(n['matrix'], dtype=np.float64).reshape(4, 4).T
    t = n.get('translation', [0, 0, 0])
    x, y, z, w = n.get('rotation', [0, 0, 0, 1])
    s = n.get('scale', [1, 1, 1])
    R = np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])
    M = np.eye(4)
    M[:3, :3] = R * np.array(s)[None, :]
    M[:3, 3] = t
    return M


def node_world_matrix(idx: int) -> np.ndarray:
    M = node_local_matrix(GLB['js']['nodes'][idx])
    p = GLB['parents'].get(idx)
    while p is not None:
        M = node_local_matrix(GLB['js']['nodes'][p]) @ M
        p = GLB['parents'].get(p)
    return M


def read_accessor(idx: int) -> np.ndarray:
    js = GLB['js']
    acc = js['accessors'][idx]
    bv = js['bufferViews'][acc['bufferView']]
    dtype = np.dtype(COMP_DTYPE[acc['componentType']])
    ncomp = TYPE_SIZE[acc['type']]
    count = acc['count']
    start = GLB['bin_off'] + bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    stride = bv.get('byteStride') or dtype.itemsize * ncomp
    if stride == dtype.itemsize * ncomp:
        arr = np.frombuffer(GLB['mm'], dtype=dtype, count=count * ncomp, offset=start)
    else:
        raw = np.frombuffer(GLB['mm'], dtype=np.uint8, count=stride * count, offset=start)
        arr = np.lib.stride_tricks.as_strided(raw.view(dtype), shape=(count, ncomp), strides=(stride, dtype.itemsize)).copy()
    return arr.reshape(count, ncomp)


def extract_mesh(name: str) -> dict:
    if name in MESH_CACHE:
        return MESH_CACHE[name]
    idx = GLB['by_name'].get(name)
    if idx is None:
        raise HTTPException(status_code=404, detail="Geometría no encontrada")
    js = GLB['js']
    M = node_world_matrix(idx)
    positions, indices, base = [], [], 0
    for prim in js['meshes'][js['nodes'][idx]['mesh']]['primitives']:
        if prim.get('mode', 4) != 4 or 'POSITION' not in prim['attributes']:
            continue
        pos = read_accessor(prim['attributes']['POSITION']).astype(np.float64)
        pos = pos @ M[:3, :3].T + M[:3, 3]
        if prim.get('indices') is not None:
            ind = read_accessor(prim['indices']).reshape(-1).astype(np.int64)
        else:
            ind = np.arange(len(pos), dtype=np.int64)
        positions.append(pos)
        indices.append(ind + base)
        base += len(pos)
    if not positions:
        raise HTTPException(status_code=404, detail="Geometría vacía")
    P = np.vstack(positions)
    center = (P.min(axis=0) + P.max(axis=0)) / 2
    P = P - center
    result = {
        "name": name,
        "positions": [round(float(v), 4) for v in P.reshape(-1)],
        "indices": np.concatenate(indices).tolist(),
        "size": [round(float(v), 4) for v in (P.max(axis=0) - P.min(axis=0))],
    }
    if len(MESH_CACHE) > 200:
        MESH_CACHE.clear()
    MESH_CACHE[name] = result
    return result


OBJECTS: List[dict] = []
NAME_SET = set()
FACADE_NAMES = set()
FACADES: dict = {}
FACADES_PATH = STATIC_DIR / 'facades.json'
DIMS: dict = {}
DIMS_PATH = STATIC_DIR / 'dims.json'
VALID_FACADES = {"norte", "sur", "este", "oeste"}
FACADE_LABELS = {"norte": "Norte", "sur": "Sur", "este": "Este", "oeste": "Oeste", "all": "Todas"}

# Façade = marks starting with C or L followed by a number (C1, C7B-2, L3G, ...) → 533 objects (per user)
FACADE_RE = re.compile(r"^[CL]\d")


def is_facade(mark: str) -> bool:
    return bool(FACADE_RE.match(mark))


@app.on_event("startup")
async def startup():
    # Build the compressed model in the background so the first visitor does not wait for it.
    if MODEL_PATH.exists():
        asyncio.get_running_loop().run_in_executor(None, _gzip_model)
    global OBJECTS, NAME_SET, FACADE_NAMES, FACADES, DIMS, TIPOS_AREA
    OBJECTS = load_objects()
    NAME_SET = {o['name'] for o in OBJECTS}
    TIPOS_AREA = load_tipos_area()
    try:
        load_glb_index()
    except Exception as e:
        logging.error(f"GLB index failed: {e}")
    FACADE_NAMES = {o['name'] for o in OBJECTS if is_facade(o['mark'])}
    if FACADES_PATH.exists():
        with open(FACADES_PATH) as f:
            FACADES = json.load(f)
    if DIMS_PATH.exists():
        with open(DIMS_PATH) as f:
            DIMS = json.load(f)
    await db.tags.create_index("object_name", unique=True)
    # 'entregado' status removed from the app: clear it from existing tags (history is kept)
    await db.tags.update_many({"status": "entregado"}, {"$set": {"status": None}})
    # Backfill created_at / history for tags created before history support
    async for doc in db.tags.find():
        upd = {}
        date = doc.get("updated_at") or datetime.now(timezone.utc).isoformat()
        if not doc.get("created_at"):
            upd["created_at"] = date
        if doc.get("status") and not doc.get("history"):
            upd["history"] = [{"status": doc["status"], "date": date}]
        if upd:
            await db.tags.update_one({"_id": doc["_id"]}, {"$set": upd})
    if _use_emergent_storage():
        try:
            init_storage()
            logging.info("Emergent object storage initialized")
        except Exception as e:
            logging.error(f"Storage init failed: {e}")
    else:
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        logging.info(f"Photos stored on local disk: {UPLOAD_DIR}")
    logging.info(f"Loaded {len(OBJECTS)} objects ({len(FACADE_NAMES)} facade) from model")


# ---------- Models ----------

PyObjectId = Annotated[str, BeforeValidator(str)]


class BaseDocument(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    id: Optional[PyObjectId] = Field(default=None, alias="_id")

    def to_mongo(self) -> dict:
        d = self.model_dump(by_alias=True)
        d.pop("_id", None)
        return d

    @classmethod
    def from_mongo(cls, doc: Optional[dict]):
        return cls(**doc) if doc else None


class Tag(BaseDocument):
    object_name: str
    status: Optional[str] = None
    observation: str = ""
    updated_at: str = ""
    created_at: str = ""
    history: List[dict] = []
    observations: List[dict] = []


class TagUpsert(BaseModel):
    object_name: str
    status: Optional[str] = None
    observation: str = ""
    photo: Optional[str] = None
    team_id: Optional[str] = None
    team_name: Optional[str] = None
    operarios: List[str] = []


class TagBulkUpsert(BaseModel):
    names: List[str]
    status: str
    observation: str = ""
    team_id: Optional[str] = None
    team_name: Optional[str] = None


class Team(BaseDocument):
    nombre: str
    tipo: str = "instalacion"  # "instalacion" | "fabricacion"
    integrantes: List[str] = []
    created_at: str = ""


class TeamUpsert(BaseModel):
    nombre: str
    tipo: str = "instalacion"
    integrantes: List[str] = []


class AdminVerifyRequest(BaseModel):
    password: str


class FacadesPayload(BaseModel):
    facades: dict


class DimsPayload(BaseModel):
    dims: dict


class SettingsPayload(BaseModel):
    total_facade_override: Optional[int] = None


# ---------- Helpers ----------

def display_name(name: str) -> str:
    parts = name.split(" ")
    if len(parts) >= 2 and parts[0] == parts[1]:
        parts.pop(1)
    return " ".join(parts)


async def fetch_tags_map() -> dict:
    tags = {}
    async for doc in db.tags.find():
        try:
            t = Tag.from_mongo(doc)
        except Exception:
            logging.warning(f"Skipping malformed tag doc: {doc.get('object_name')}")
            continue
        tags[t.object_name] = t
    return tags


# ---------- Routes ----------

@api_router.get("/")
async def root():
    return {"message": "BIMTracker API", "objects": len(OBJECTS)}


_MODEL_GZ = {"path": None, "stamp": None}


def _gzip_model() -> Path:
    """Compressed copy of the GLB (built once per model version): the geometry shrinks to ~25%."""
    stamp = (MODEL_PATH.stat().st_size, int(MODEL_PATH.stat().st_mtime))
    target = Path(tempfile.gettempdir()) / f"nab3d-{stamp[0]}-{stamp[1]}.glb.gz"
    if _MODEL_GZ["stamp"] == stamp and target.exists():
        return target
    if not target.exists():
        part = target.with_suffix(".part")
        with open(MODEL_PATH, "rb") as src, gzip.GzipFile(fileobj=open(part, "wb"), mode="wb", compresslevel=9, mtime=0) as out:
            shutil.copyfileobj(src, out, 1024 * 1024)
        part.replace(target)
    _MODEL_GZ.update(path=target, stamp=stamp)
    return target


@api_router.get("/model")
async def get_model(request: Request):
    st = MODEL_PATH.stat()
    etag = f'W/"{st.st_size}-{int(st.st_mtime)}"'
    # no-cache: se guarda pero se revalida siempre, para que un modelo nuevo nunca conviva con uno viejo en caché
    cache = {"Cache-Control": "public, no-cache", "ETag": etag, "Vary": "Accept-Encoding"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=cache)
    if "gzip" not in request.headers.get("accept-encoding", "").lower():
        return FileResponse(MODEL_PATH, media_type="model/gltf-binary", headers=cache)
    path = await asyncio.to_thread(_gzip_model)

    def chunks():
        with open(path, "rb") as fh:
            while block := fh.read(256 * 1024):
                yield block

    # No Content-Length on purpose: browsers count the decompressed bytes, so progress uses X-File-Size.
    return StreamingResponse(chunks(), media_type="model/gltf-binary",
                             headers={**cache, "Content-Encoding": "gzip", "X-File-Size": str(st.st_size),
                                      "Access-Control-Expose-Headers": "X-File-Size"})


@api_router.get("/viewer-assets/three-0.160.0/{asset_path:path}")
async def get_viewer_asset(asset_path: str):
    # Fixed allowlist: never expose arbitrary files from the backend.
    allowed = {
        "build/three.module.js",
        "examples/jsm/controls/OrbitControls.js",
        "examples/jsm/loaders/GLTFLoader.js",
        "examples/jsm/utils/BufferGeometryUtils.js",
        "examples/jsm/libs/meshopt_decoder.module.js",
    }
    if asset_path not in allowed:
        raise HTTPException(status_code=404, detail="Recurso del visor no encontrado")
    return FileResponse(STATIC_DIR / "vendor" / "three-0.160.0" / asset_path,
                        media_type="application/javascript",
                        headers={"Cache-Control": "public, max-age=31536000, immutable"})


@api_router.get("/viewer")
async def get_viewer():
    return FileResponse(VIEWER_PATH, media_type="text/html",
                        headers={"Cache-Control": "no-cache"})


@api_router.get("/auth/me")
async def auth_me(request: Request):
    header = request.headers.get("authorization", "")
    token = header[7:] if header.lower().startswith("bearer ") else ""
    return {"admin": _is_admin_token(token)}


@api_router.post("/admin/verify")
async def verify_admin(payload: AdminVerifyRequest):
    """Check the shared admin password (ADMIN_PASSWORD or bcrypt ADMIN_PASSWORD_HASH) and issue a JWT."""
    ok = False
    pw = payload.password or ""
    plain = os.environ.get("ADMIN_PASSWORD", "")
    hashed = os.environ.get("ADMIN_PASSWORD_HASH", "")
    if pw and plain:
        ok = hmac.compare_digest(pw.encode(), plain.encode())
    if not ok and pw and hashed:
        try:
            ok = bcrypt.checkpw(pw.encode(), hashed.encode())
        except Exception:
            ok = False
    if not ok:
        return {"ok": False, "message": "Contraseña de administrador incorrecta."}
    token = jwt.encode({"role": "admin", "exp": datetime.now(timezone.utc) + JWT_TTL}, JWT_SECRET, algorithm="HS256")
    return {"ok": True, "message": "Acceso de administrador concedido.", "token": token}


@api_router.get("/facade-panels")
async def facade_panels():
    """Nombres de los paneles de fachada (los unicos que se cargan y se pueden seleccionar en el visor 3D)."""
    return {"count": len(FACADE_NAMES), "names": sorted(FACADE_NAMES)}


@api_router.get("/facades/count")
async def facades_count():
    return {"count": len(FACADES)}


@api_router.post("/facades")
async def save_facades(payload: FacadesPayload):
    """Persist the per-object cardinal orientation computed by the 3D viewer."""
    global FACADES
    clean = {k: v for k, v in payload.facades.items() if k in NAME_SET and v in VALID_FACADES}
    if not clean:
        raise HTTPException(status_code=422, detail="Sin orientaciones válidas")
    FACADES = clean
    with open(FACADES_PATH, 'w') as f:
        json.dump(clean, f)
    return {"saved": len(clean)}


@api_router.get("/dims/count")
async def dims_count():
    return {"count": len(DIMS)}


@api_router.post("/dims")
async def save_dims(payload: DimsPayload):
    """Persist per-object bounding box sizes [sx, sy, sz] computed by the 3D viewer."""
    global DIMS
    clean = {}
    for k, v in payload.dims.items():
        if k in NAME_SET and isinstance(v, list) and len(v) == 3:
            try:
                clean[k] = [round(float(x), 4) for x in v]
            except (TypeError, ValueError):
                continue
    if not clean:
        raise HTTPException(status_code=422, detail="Sin dimensiones válidas")
    DIMS = clean
    with open(DIMS_PATH, 'w') as f:
        json.dump(clean, f)
    return {"saved": len(clean)}


ALLOWED_IMG = {"image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"}


@api_router.post("/upload")
async def upload_photo(file: UploadFile = File(...)):
    if file.content_type not in ALLOWED_IMG:
        raise HTTPException(status_code=422, detail="Solo se permiten imágenes (JPG, PNG, WEBP, GIF)")
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=422, detail="La imagen supera el límite de 10 MB")
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in (file.filename or "") else "jpg"
    if not re.fullmatch(r"[a-z0-9]{1,5}", ext):
        ext = "jpg"
    path = f"{APP_NAME}/uploads/{uuid.uuid4()}.{ext}"
    try:
        result = put_object(path, data, file.content_type)
    except Exception as e:
        logging.error(f"Photo upload failed: {e}")
        raise HTTPException(status_code=502, detail="No se pudo subir la foto. Inténtalo de nuevo.")
    await db.files.insert_one({
        "storage_path": result["path"],
        "original_filename": file.filename,
        "content_type": file.content_type,
        "size": result.get("size", len(data)),
        "is_deleted": False,
        "created_at": datetime.now(timezone.utc).isoformat(),
    })
    return {"path": result["path"]}


@api_router.get("/files/{path:path}")
async def serve_file(path: str):
    record = await db.files.find_one({"storage_path": path, "is_deleted": False})
    if not record:
        raise HTTPException(status_code=404, detail="Archivo no encontrado")
    try:
        data, ct = storage_get_object(path)
    except Exception as e:
        logging.error(f"Photo download failed: {e}")
        raise HTTPException(status_code=502, detail="No se pudo descargar la foto.")
    return Response(content=data, media_type=record.get("content_type") or ct,
                    headers={"Cache-Control": "public, max-age=86400"})


@api_router.get("/photos")
async def list_photos(
    facade: str = "all",
    from_: str = Query(default="", alias="from"),
    to: str = "",
):
    """Gallery of all obra photos attached to observations, filterable by facade and date."""
    if facade != "all" and facade not in VALID_FACADES:
        raise HTTPException(status_code=422, detail="Fachada inválida")
    items = []
    async for doc in db.tags.find({"observations.photo": {"$exists": True}}):
        t = Tag.from_mongo(doc)
        fac = FACADES.get(t.object_name)
        if facade != "all" and fac != facade:
            continue
        for ob in t.observations or []:
            photo = ob.get("photo")
            if not photo:
                continue
            d = (ob.get("date") or "")[:10]
            if from_ and d < from_:
                continue
            if to and d > to:
                continue
            items.append({
                "name": t.object_name,
                "mark": t.object_name.split(" ")[0],
                "facade": fac,
                "photo": photo,
                "text": ob.get("text", ""),
                "date": ob.get("date"),
                "status": t.status,
            })
    items.sort(key=lambda x: x["date"] or "", reverse=True)
    return {"total": len(items), "items": items}


@api_router.delete("/photos")
async def delete_photo(object_name: str, photo: str):
    """Remove an obra photo from a tag observation and soft-delete its file record."""
    doc = await db.tags.find_one({"object_name": object_name})
    t = Tag.from_mongo(doc)
    if not t or not any(ob.get("photo") == photo for ob in t.observations or []):
        raise HTTPException(status_code=404, detail="Foto no encontrada")
    observations = []
    for ob in t.observations:
        if ob.get("photo") != photo:
            observations.append(ob)
            continue
        if (ob.get("text") or "").strip():
            observations.append({k: v for k, v in ob.items() if k != "photo"})
    latest_obs = observations[-1]["text"] if observations else ""
    if t.status is None and not observations:
        await db.tags.delete_one({"object_name": object_name})
    else:
        await db.tags.update_one(
            {"object_name": object_name},
            {"$set": {"observations": observations, "observation": latest_obs,
                      "updated_at": datetime.now(timezone.utc).isoformat()}},
        )
    await db.files.update_one({"storage_path": photo}, {"$set": {"is_deleted": True}})
    return {"deleted": True, "object_name": object_name, "observations": observations}


class PhotoUpdate(BaseModel):
    object_name: str
    photo: str
    text: str = ""


@api_router.put("/photos")
async def update_photo(payload: PhotoUpdate):
    """Edita la nota (observación) asociada a una foto de obra."""
    doc = await db.tags.find_one({"object_name": payload.object_name})
    t = Tag.from_mongo(doc)
    if not t or not any(ob.get("photo") == payload.photo for ob in t.observations or []):
        raise HTTPException(status_code=404, detail="Foto no encontrada")
    text = payload.text.strip()
    observations = []
    for ob in t.observations or []:
        entry = dict(ob)
        if entry.get("photo") == payload.photo:
            entry["text"] = text
        observations.append(entry)
    latest_obs = observations[-1].get("text", "") if observations else ""
    await db.tags.update_one(
        {"object_name": payload.object_name},
        {"$set": {"observations": observations, "observation": latest_obs,
                  "updated_at": datetime.now(timezone.utc).isoformat()}},
    )
    return {"updated": True, "object_name": payload.object_name, "photo": payload.photo, "text": text}


def missing_prev_steps(t) -> list:
    """Pasos previos que faltan en el history según el estado actual (bloquean avanzar al siguiente).
    Vacío si no aplica (sin estado, observaciones, etapa final o progresión completa)."""
    if not t or not t.status or t.status not in STAGE_ORDER:
        return []
    idx = STAGE_ORDER.index(t.status)
    if idx == len(STAGE_ORDER) - 1:
        return []  # etapa final: no hay siguiente estado
    done = {ev.get("status") for ev in (t.history or [])}
    return [s for s in STAGE_ORDER[:idx] if s not in done]


@api_router.get("/objects")
async def list_objects(
    search: str = "",
    status: str = "all",
    facade: str = "all",
    skip: int = 0,
    limit: int = Query(default=50, le=200),
):
    tags = await fetch_tags_map()
    q = search.strip().lower()
    filtered = []
    for o in OBJECTS:
        if q and q not in o['name'].lower():
            continue
        if facade != "all" and FACADES.get(o['name']) != facade:
            continue
        t = tags.get(o['name'])
        t_status = t.status if t else None
        if status == "none":
            if t_status is not None:
                continue
        elif status != "all":
            if t_status != status:
                continue
        filtered.append({
            "name": o['name'],
            "mark": o['mark'],
            "facade": FACADES.get(o['name']),
            "status": t_status,
            "observation": t.observation if t else "",
            "blocked_missing": missing_prev_steps(t),
            "area_m2": area_for(o['mark']),
        })
    total = len(filtered)
    area_total = round(sum(o["area_m2"] for o in filtered if o["area_m2"] is not None), 2)
    return {"total": total, "items": filtered[skip:skip + limit], "area_total": area_total}


@api_router.get("/object")
async def get_object(name: str):
    if name not in NAME_SET:
        raise HTTPException(status_code=404, detail="Objeto no encontrado")
    doc = await db.tags.find_one({"object_name": name})
    t = Tag.from_mongo(doc)
    mark = name.split(' ')[0]
    return {
        "name": name,
        "mark": mark,
        "facade": FACADES.get(name),
        "dimensions": DIMS.get(name),
        "area_m2": area_for(mark),
        "status": t.status if t else None,
        "observation": t.observation if t else "",
        "created_at": t.created_at if t else "",
        "history": t.history if t else [],
        "observations": t.observations if t else [],
    }


@api_router.get("/areas")
async def areas_for(names: str = ""):
    """m2 de cada objeto pedido (nombres separados por '|'), para la selección múltiple del visor."""
    items = []
    for name in [n for n in names.split("|") if n][:200]:
        mark = name.split(" ")[0]
        items.append({"name": name, "mark": mark, "area_m2": area_for(mark)})
    total = round(sum(i["area_m2"] for i in items if i["area_m2"] is not None), 2)
    return {"items": items, "area_total": total, "missing": sum(1 for i in items if i["area_m2"] is None)}


@api_router.get("/object/mesh")
async def get_object_mesh(name: str):
    """Triangulated geometry of a single object (world-space, centered) for the panel preview."""
    if name not in NAME_SET:
        raise HTTPException(status_code=404, detail="Objeto no encontrado")
    if not GLB:
        raise HTTPException(status_code=503, detail="Modelo no indexado")
    return extract_mesh(name)


def _current_status_date(tag):
    if not tag.status:
        return None
    return next((event.get("date") for event in reversed(tag.history or [])
                 if event.get("status") == tag.status), None)


@api_router.get("/tags")
async def get_tags():
    tags = await fetch_tags_map()
    return {
        name: {"status": t.status, "observation": t.observation,
               "status_date": _current_status_date(t)}
        for name, t in tags.items()
    }


async def _fabricados_en_fecha(day: str, offset: int) -> list:
    # getTimezoneOffset() devuelve UTC menos hora local, en minutos.
    try:
        local_start = datetime.strptime(day, "%Y-%m-%d")
        start = local_start.replace(tzinfo=timezone.utc) + timedelta(minutes=offset)
        end = start + timedelta(days=1)
    except (ValueError, OverflowError):
        raise HTTPException(status_code=422, detail="Fecha de fabricación no válida")

    items = []
    query = {"object_name": {"$in": list(FACADE_NAMES)}, "history.status": "fabricado"}
    projection = {"_id": 0, "object_name": 1, "history.status": 1, "history.date": 1}
    async for tag in db.tags.find(query, projection):
        for event in tag.get("history") or []:
            if not isinstance(event, dict) or event.get("status") != "fabricado":
                continue
            raw = event.get("date")
            if not isinstance(raw, str):
                continue
            try:
                stamp = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            except ValueError:
                continue
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=timezone.utc)
            if start <= stamp < end:
                name = tag["object_name"]
                mark = name.split()[0]
                items.append({"object_name": name, "mark": mark, "area_m2": area_for(mark)})
                break
    return sorted(items, key=lambda item: item["object_name"])


@api_router.get("/tags/fabricados")
async def get_fabricados(date: str = Query(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"),
                         offset: int = Query(0, ge=-840, le=840)):
    return {"items": await _fabricados_en_fecha(date, offset)}


@api_router.get("/tags/fabricados/pdf")
async def get_fabricados_pdf(date: str = Query(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"),
                             offset: int = Query(0, ge=-840, le=840)):
    from io import BytesIO
    from reportlab.lib import colors
    from reportlab.platypus import SimpleDocTemplate, Table, TableStyle

    items = await _fabricados_en_fecha(date, offset)
    total = sum(item["area_m2"] for item in items if item["area_m2"] is not None)
    rows = [[f"Paneles fabricados el {date} ({len(items)})", "Área (m²)"]]
    rows.extend([item["object_name"], f'{item["area_m2"]:.2f}' if item["area_m2"] is not None else "Sin área"]
                for item in items)
    rows.append(["Total de fabricados (m²)", f"{total:.2f}"])
    table = Table(rows, colWidths=[350, 105], repeatRows=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#E5E5EA")),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
    ]))
    output = BytesIO()
    SimpleDocTemplate(output, title=f"Fabricados {date}").build([table])
    return Response(output.getvalue(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="fabricados-{date}.pdf"'})


@api_router.get("/last-update")
async def get_last_update():
    """Fecha y hora del último cambio registrado en el modelo (etiquetas de piezas)."""
    doc = await db.tags.find_one({"updated_at": {"$nin": [None, ""]}}, sort=[("updated_at", -1)])
    updated_at = doc.get("updated_at") if doc else None
    return {"updated_at": updated_at}


# ---------- Capa "Plan de instalacion" (moldes.grcontreras.es) ----------
MOLDES_PLAN_URL = os.environ.get("MOLDES_PLAN_URL", "https://moldes.grcontreras.es/api/phases")
MOLDES_PLAN_TTL = 300  # segundos de cache: la capa se refresca sola cada 5 min
_plan_cache = {"at": 0.0, "data": None}
_MESES_ES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]


def _shade_hex(hex_color: str, amount: float) -> str:
    """Aclara un color igual que el plan de moldes: c + (255 - c) * amount."""
    value = int(hex_color.lstrip("#")[:6], 16)
    out = []
    for shift in (16, 8, 0):
        c = (value >> shift) & 255
        out.append(round(c + (255 - c) * amount))
    return "#" + "".join(f"{c:02x}" for c in out)


def _week_labels(week: str):
    """(rango '8 feb - 13 feb 2027', corto '8 feb') de una semana de instalacion."""
    try:
        start = datetime.fromisoformat(str(week)[:10])
    except ValueError:
        return str(week), str(week)
    end = start + timedelta(days=5)
    short = f"{start.day} {_MESES_ES[start.month - 1]}"
    span = f"{short} - {end.day} {_MESES_ES[end.month - 1]} {end.year}"
    return span, short


@api_router.get("/installation-plan")
async def get_installation_plan():
    """Frentes y semana de instalacion de cada pieza, leidos del plan de moldes.grcontreras.es."""
    now = datetime.now(timezone.utc).timestamp()
    if _plan_cache["data"] and now - _plan_cache["at"] < MOLDES_PLAN_TTL:
        return _plan_cache["data"]

    def fetch_plan():
        resp = requests.get(MOLDES_PLAN_URL, timeout=15)
        resp.raise_for_status()
        return resp.json()

    try:
        raw_plan = await asyncio.to_thread(fetch_plan)
    except Exception as exc:
        if _plan_cache["data"]:
            return _plan_cache["data"]
        raise HTTPException(status_code=502, detail=f"No se pudo leer el plan de instalacion: {exc}")

    fronts = [
        {"id": f.get("id"), "name": f.get("name") or "Frente", "color": f.get("color") or "#8E8E93"}
        for f in (raw_plan.get("fronts") or [])
        if f.get("id")
    ]
    by_id = {f["id"]: f for f in fronts}
    grouped = {}
    for it in raw_plan.get("items") or []:
        name = it.get("object_name")
        front = by_id.get(it.get("front_id"))
        if not name or not front:
            continue
        grouped.setdefault(front["id"], []).append((name, it.get("week") or ""))

    # Igual que moldes: color del frente aclarado segun la semana y titulo "Frente · Sem. rango".
    items = {}
    for front in fronts:
        rows = grouped.get(front["id"]) or []
        front["weeks"] = []
        front["count"] = len(rows)
        for index, week in enumerate(sorted({w for _, w in rows if w})):
            color = _shade_hex(front["color"], min(0.22 * index, 0.66))
            span, short = _week_labels(week)
            week_rows = [n for n, w in rows if w == week]
            front["weeks"].append({
                "week": week,
                "index": index,
                "color": color,
                "short": short,
                "label": span,
                "count": len(week_rows),
            })
            for name in week_rows:
                items[name] = {
                    "front_id": front["id"],
                    "front": front["name"],
                    "week": week,
                    "week_index": index,
                    "color": color,
                    "label": f"{front['name']} · Sem. {span}",
                }

    payload = {
        "fronts": fronts,
        "items": items,
        "count": len(items),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    _plan_cache["data"] = payload
    _plan_cache["at"] = now
    return payload


async def _apply_tag(object_name: str, status, obs: str, photo, team_id, team_name, operarios=None):
    """Aplica estado/observacion a una pieza. Devuelve el tag guardado o None si se borro."""
    existing = await db.tags.find_one({"object_name": object_name})
    prev = Tag.from_mongo(existing) if existing else None
    # Regla de progresion: fabricado -> enviado -> instalado -> recepcionado (solo al cambiar de estado)
    if status in STAGE_ORDER and (not prev or prev.status != status):
        done = {ev.get("status") for ev in (prev.history if prev else [])}
        idx = STAGE_ORDER.index(status)
        missing = [s for s in STAGE_ORDER[:idx] if s not in done]
        if missing:
            labels = ", ".join(STATUS_LABELS.get(s, s) for s in missing)
            raise HTTPException(
                status_code=422,
                detail=f"No puedes marcar '{STATUS_LABELS.get(status, status)}' sin antes marcar: {labels}.",
            )
    # delete only if clearing status, no new observation/photo and no observation history
    if status is None and not obs and not photo and not (prev and prev.observations):
        await db.tags.delete_one({"object_name": object_name})
        return None
    now = datetime.now(timezone.utc).isoformat()
    created_at = prev.created_at if prev and prev.created_at else now
    history = list(prev.history) if prev else []
    if status and (not prev or prev.status != status):
        history.append({"status": status, "date": now})
    # attach the crew (and the operators who worked) to the latest event of that stage
    if status in ("fabricado", "instalado"):
        team_id = (team_id or "").strip() or None
        team_name = (team_name or "").strip() or None
        if team_id:
            try:
                tdoc = await db.teams.find_one({"_id": ObjectId(team_id)})
            except Exception:
                tdoc = None
            if not tdoc:
                raise HTTPException(status_code=422, detail="El equipo seleccionado ya no existe.")
            actual = tdoc.get("tipo") or "instalacion"
            esperado = TEAM_TIPO_POR_ESTADO.get(status, "instalacion")
            if actual != esperado:
                raise HTTPException(
                    status_code=422,
                    detail=(f"Ese equipo es de {TEAM_TIPOS.get(actual, 'instalación')}. "
                            f"Para esta marca necesitas un equipo de {TEAM_TIPOS[esperado]}."),
                )
            ops = [str(o).strip() for o in (operarios or []) if str(o).strip()]
            for ev in reversed(history):
                if ev.get("status") == status:
                    ev["team_id"] = team_id
                    ev["team_name"] = team_name
                    if ops:
                        ev["operarios"] = ops
                    break
    observations = list(prev.observations) if prev else []
    if (obs or photo) and (photo or not observations or observations[-1].get("text") != obs):
        entry = {"text": obs, "date": now}
        if photo:
            entry["photo"] = photo
        observations.append(entry)
    latest_obs = observations[-1]["text"] if observations else ""
    tag = Tag(
        object_name=object_name,
        status=status,
        observation=latest_obs,
        updated_at=now,
        created_at=created_at,
        history=history,
        observations=observations,
    )
    await db.tags.update_one(
        {"object_name": object_name},
        {"$set": tag.to_mongo()},
        upsert=True,
    )
    return {
        "object_name": tag.object_name,
        "status": tag.status,
        "observation": tag.observation,
        "created_at": tag.created_at,
        "history": tag.history,
        "observations": tag.observations,
    }


def _notify_panel_states_updated():
    url = os.environ.get("PANEL_STATE_WEBHOOK_URL", "").strip()
    if not url:
        return
    try:
        response = requests.post(url, json={"event": "panel.estado_actualizado"},
                                 timeout=(3, 5), allow_redirects=False)
        if not response.ok or response.is_redirect:
            logging.warning("Aviso de sincronización de paneles rechazado (%s)", response.status_code)
    except requests.RequestException:
        # La URL es una credencial; no registrar el error HTTP ni el destino.
        logging.warning("No se pudo enviar el aviso de sincronización de paneles")


@api_router.put("/tags")
async def upsert_tag(payload: TagUpsert, background_tasks: BackgroundTasks):
    if payload.object_name not in NAME_SET:
        raise HTTPException(status_code=404, detail="Objeto no encontrado")
    if payload.status is not None and payload.status not in VALID_STATUSES:
        raise HTTPException(status_code=422, detail="Estado inválido")
    tag = await _apply_tag(
        payload.object_name,
        payload.status,
        payload.observation.strip(),
        (payload.photo or "").strip() or None,
        payload.team_id,
        payload.team_name,
        payload.operarios,
    )
    if payload.object_name in FACADE_NAMES:
        background_tasks.add_task(_notify_panel_states_updated)
    if tag is None:
        return {"object_name": payload.object_name, "status": None, "observation": "", "observations": []}
    return tag


@api_router.post("/tags/bulk")
async def bulk_upsert_tags(payload: TagBulkUpsert, background_tasks: BackgroundTasks):
    """Etiqueta en lote las piezas seleccionadas en el visor (solo administradores)."""
    if payload.status not in VALID_STATUSES:
        raise HTTPException(status_code=422, detail="Estado inválido")
    names: List[str] = []
    for n in payload.names:
        if n in NAME_SET and n not in names:
            names.append(n)
    if not names:
        raise HTTPException(status_code=422, detail="No hay piezas válidas en la selección")
    if len(names) > 500:
        raise HTTPException(status_code=422, detail="Selecciona como máximo 500 piezas a la vez")
    obs = payload.observation.strip()
    updated: List[str] = []
    blocked = []
    for name in names:
        try:
            await _apply_tag(name, payload.status, obs, None, payload.team_id, payload.team_name)
            updated.append(name)
        except HTTPException as exc:
            blocked.append({"name": name, "detail": exc.detail})
    if any(name in FACADE_NAMES for name in updated):
        background_tasks.add_task(_notify_panel_states_updated)
    return {"updated": len(updated), "names": updated, "blocked": blocked}


# ---------- Teams (installation and fabrication crews) ----------

TEAM_TIPOS = {"instalacion": "instalación", "fabricacion": "fabricación"}
# Cada equipo solo puede etiquetar la marca de su propio tipo.
TEAM_TIPO_POR_ESTADO = {"fabricado": "fabricacion", "instalado": "instalacion"}


def _team_tipo(value: Optional[str]) -> str:
    tipo = (value or "instalacion").strip().lower()
    if tipo not in TEAM_TIPOS:
        raise HTTPException(status_code=422, detail="El tipo de equipo debe ser instalación o fabricación")
    return tipo


def _team_out(t: Team) -> dict:
    return {"id": t.id, "nombre": t.nombre, "tipo": t.tipo or "instalacion", "integrantes": t.integrantes}


@api_router.get("/teams")
async def list_teams():
    out = []
    async for doc in db.teams.find().sort("nombre", 1):
        out.append(_team_out(Team.from_mongo(doc)))
    return out


@api_router.post("/teams")
async def create_team(payload: TeamUpsert):
    nombre = payload.nombre.strip()
    if not nombre:
        raise HTTPException(status_code=422, detail="El nombre o número del equipo es obligatorio")
    tipo = _team_tipo(payload.tipo)
    integrantes = [i.strip() for i in payload.integrantes if i.strip()]
    now = datetime.now(timezone.utc).isoformat()
    team = Team(nombre=nombre, tipo=tipo, integrantes=integrantes, created_at=now)
    res = await db.teams.insert_one(team.to_mongo())
    return {"id": str(res.inserted_id), "nombre": nombre, "tipo": tipo, "integrantes": integrantes}


@api_router.put("/teams/{team_id}")
async def update_team(team_id: str, payload: TeamUpsert):
    nombre = payload.nombre.strip()
    if not nombre:
        raise HTTPException(status_code=422, detail="El nombre o número del equipo es obligatorio")
    tipo = _team_tipo(payload.tipo)
    integrantes = [i.strip() for i in payload.integrantes if i.strip()]
    try:
        oid = ObjectId(team_id)
    except Exception:
        raise HTTPException(status_code=404, detail="Equipo no encontrado")
    res = await db.teams.update_one(
        {"_id": oid}, {"$set": {"nombre": nombre, "tipo": tipo, "integrantes": integrantes}}
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Equipo no encontrado")
    return {"id": team_id, "nombre": nombre, "tipo": tipo, "integrantes": integrantes}


@api_router.delete("/teams/{team_id}")
async def delete_team(team_id: str):
    try:
        oid = ObjectId(team_id)
    except Exception:
        raise HTTPException(status_code=404, detail="Equipo no encontrado")
    await db.teams.delete_one({"_id": oid})
    return {"deleted": True, "id": team_id}


async def get_total_facade_effective() -> int:
    """Total de paneles de fachada usado en los cálculos: override manual si existe, si no el conteo real del modelo."""
    doc = await db.settings.find_one({"_id": "app"})
    if doc and isinstance(doc.get("total_facade_override"), int) and doc["total_facade_override"] > 0:
        return doc["total_facade_override"]
    return len(FACADE_NAMES)


@api_router.get("/settings")
async def get_settings():
    doc = await db.settings.find_one({"_id": "app"})
    override = doc.get("total_facade_override") if doc else None
    if not (isinstance(override, int) and override > 0):
        override = None
    return {
        "total_facade_override": override,
        "total_facade_default": len(FACADE_NAMES),
        "total_facade_effective": override if override else len(FACADE_NAMES),
    }


@api_router.put("/settings")
async def update_settings(payload: SettingsPayload):
    override = payload.total_facade_override
    if override is not None and (not isinstance(override, int) or override <= 0):
        raise HTTPException(status_code=422, detail="El total debe ser un número entero mayor que 0")
    await db.settings.update_one(
        {"_id": "app"},
        {"$set": {"total_facade_override": override}},
        upsert=True,
    )
    return {
        "total_facade_override": override,
        "total_facade_default": len(FACADE_NAMES),
        "total_facade_effective": override if override else len(FACADE_NAMES),
    }



def _team_panel_rec(name: str, ev: dict) -> dict:
    return {
        "object_name": name,
        "mark": name.split(" ")[0],
        "facade": FACADES.get(name),
        "date": (ev.get("date") or "")[:10],
        "operarios": ev.get("operarios") or [],
        "area_m2": area_for(name.split(" ")[0]),
    }


@api_router.get("/teams/stats")
async def teams_stats():
    tags = await fetch_tags_map()
    total_facade = await get_total_facade_effective()
    teams = {}
    async for doc in db.teams.find().sort("nombre", 1):
        tm = Team.from_mongo(doc)
        teams[tm.id] = {
            "id": tm.id,
            "nombre": tm.nombre,
            "tipo": tm.tipo or "instalacion",
            "integrantes": tm.integrantes,
            "paneles": [],
            "paneles_fabricados": [],
        }
    sin_equipo = []
    sin_equipo_fab = []
    total_installed = 0
    for name, t in tags.items():
        if name not in FACADE_NAMES:
            continue
        hist = t.history or []
        if t.status == "instalado":
            ev_i = next((e for e in reversed(hist) if e.get("status") == "instalado"), None)
            if ev_i:
                total_installed += 1
                rec_i = _team_panel_rec(name, ev_i)
                tid_i = ev_i.get("team_id")
                if tid_i and tid_i in teams:
                    teams[tid_i]["paneles"].append(rec_i)
                else:
                    sin_equipo.append(rec_i)
        ev_f = next((e for e in reversed(hist) if e.get("status") == "fabricado"), None)
        if ev_f:
            rec_f = _team_panel_rec(name, ev_f)
            tid_f = ev_f.get("team_id")
            if tid_f and tid_f in teams:
                teams[tid_f]["paneles_fabricados"].append(rec_f)
            else:
                sin_equipo_fab.append(rec_f)
    result = []
    for tm in teams.values():
        cnt = len(tm["paneles"])
        tm["paneles"].sort(key=lambda x: x["date"] or "", reverse=True)
        tm["paneles_fabricados"].sort(key=lambda x: x["date"] or "", reverse=True)
        result.append({
            **tm,
            "instalados": cnt,
            "fabricados": len(tm["paneles_fabricados"]),
            "pct_total": (cnt / total_facade * 100) if total_facade else 0,
            "pct_instalados": (cnt / total_installed * 100) if total_installed else 0,
        })
    result.sort(key=lambda x: x["instalados"], reverse=True)
    sin_equipo.sort(key=lambda x: x["date"] or "", reverse=True)
    sin_equipo_fab.sort(key=lambda x: x["date"] or "", reverse=True)
    return {
        "total_facade": total_facade,
        "total_installed": total_installed,
        "teams": result,
        "sin_equipo": {
            "instalados": len(sin_equipo),
            "paneles": sin_equipo,
            "fabricados": len(sin_equipo_fab),
            "paneles_fabricados": sin_equipo_fab,
        },
    }


@api_router.get("/teams/{team_id}/panels")
async def team_panels(team_id: str):
    try:
        oid = ObjectId(team_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Equipo invalido")
    doc = await db.teams.find_one({"_id": oid})
    if not doc:
        raise HTTPException(status_code=404, detail="Equipo no encontrado")
    tm = Team(**doc)
    tags = await fetch_tags_map()
    instalados, fabricados = [], []
    for name, t in tags.items():
        if name not in FACADE_NAMES:
            continue
        hist = t.history or []
        ev_i = next(
            (e for e in reversed(hist) if e.get("status") == "instalado" and e.get("team_id") == tm.id),
            None,
        )
        if ev_i:
            instalados.append(_team_panel_rec(name, ev_i))
        ev_f = next(
            (e for e in reversed(hist) if e.get("status") == "fabricado" and e.get("team_id") == tm.id),
            None,
        )
        if ev_f:
            fabricados.append(_team_panel_rec(name, ev_f))
    instalados.sort(key=lambda x: x["date"] or "", reverse=True)
    fabricados.sort(key=lambda x: x["date"] or "", reverse=True)
    return {
        "team": {"id": tm.id, "nombre": tm.nombre, "integrantes": tm.integrantes},
        "instalados": instalados,
        "fabricados": fabricados,
    }


def _fabrication_installation_progress(tags, today):
    # Cuenta una sola vez cada hito real por panel, aunque después cambie de estado.
    by_day = {}
    for name, tag in tags.items():
        if name not in FACADE_NAMES:
            continue
        first = {}
        for event in tag.history or []:
            status = event.get("status")
            if status not in ("fabricado", "instalado"):
                continue
            try:
                day = datetime.strptime((event.get("date") or "")[:10], "%Y-%m-%d").date()
            except (TypeError, ValueError):
                continue
            if day <= today and (status not in first or day < first[status]):
                first[status] = day
        for status, day in first.items():
            counts = by_day.setdefault(day, dict(fabricado=0, instalado=0))
            counts[status] += 1
    if not by_day:
        return None

    first_day = min(by_day)
    recent_start = today - timedelta(days=6)
    totals = dict(fabricado=0, instalado=0)
    recent = dict(fabricado=0, instalado=0)
    curve = [{"fecha": (first_day - timedelta(days=1)).isoformat(), **totals}]
    for day, counts in sorted(by_day.items()):
        for status, count in counts.items():
            totals[status] += count
            if day >= recent_start:
                recent[status] += count
        curve.append({"fecha": day.isoformat(), **totals})
    if curve[-1]["fecha"] != today.isoformat():
        curve.append({"fecha": today.isoformat(), **totals})
    return {"curva": curve, "ultimos_7_dias": recent}


@api_router.get("/stats")
async def get_stats():
    tags = await fetch_tags_map()
    counts = {s: 0 for s in STATUS_ORDER}
    con_obs = 0
    tagged = 0
    for name, t in tags.items():
        if name not in FACADE_NAMES:
            continue
        if t.status in counts:
            counts[t.status] += 1
            tagged += 1
        if t.observation:
            con_obs += 1
    total = await get_total_facade_effective()
    por_fachada = {d: {"total": 0, "etiquetados": 0, "instalados": 0} for d in ["norte", "sur", "este", "oeste"]}
    for name in FACADE_NAMES:
        d = FACADES.get(name)
        if d not in por_fachada:
            continue
        por_fachada[d]["total"] += 1
        t = tags.get(name)
        if t and t.status in counts:
            por_fachada[d]["etiquetados"] += 1
        if t and t.status == "instalado":
            por_fachada[d]["instalados"] += 1
    # weekly installed comparison (Mon-Sun, facade panels, from history events)
    today = datetime.now(timezone.utc).date()
    monday = today - timedelta(days=today.weekday())
    cur_from, cur_to = monday.isoformat(), (monday + timedelta(days=6)).isoformat()
    prev_from, prev_to = (monday - timedelta(days=7)).isoformat(), (monday - timedelta(days=1)).isoformat()
    semana = {"actual": 0, "anterior": 0, "desde": cur_from, "hasta": cur_to}
    for name, t in tags.items():
        if name not in FACADE_NAMES or t.status != "instalado":
            continue
        inst_dates = [(ev.get("date") or "")[:10] for ev in t.history or [] if ev.get("status") == "instalado"]
        if not inst_dates:
            continue
        d = max(inst_dates)
        if cur_from <= d <= cur_to:
            semana["actual"] += 1
        elif prev_from <= d <= prev_to:
            semana["anterior"] += 1
    return {
        "total": total,
        "counts": counts,
        "etiquetados": tagged,
        "sin_estado": max(total - tagged, 0),
        "con_observaciones": con_obs,
        "por_fachada": por_fachada,
        "semana": semana,
        "fabricacion_instalacion": _fabrication_installation_progress(tags, today),
    }


async def fetch_team_names() -> dict:
    names = {}
    async for doc in db.teams.find():
        tm = Team.from_mongo(doc)
        names[tm.id] = tm.nombre
    return names


def team_filter_label(team: str, team_names: dict) -> str:
    if team == "all":
        return "Todos"
    if team == "none":
        return "Sin equipo"
    return team_names.get(team, "Equipo")


async def build_report(from_: str, to: str, status: str, facade: str = "all", team: str = "all"):
    if status != "all" and status not in VALID_STATUSES:
        raise HTTPException(status_code=422, detail="Estado inválido")
    if facade != "all" and facade not in VALID_FACADES:
        raise HTTPException(status_code=422, detail="Fachada inválida")
    tags = await fetch_tags_map()
    team_names = await fetch_team_names()
    counts = {s: 0 for s in STATUS_ORDER}
    items = []

    def _photo_for(t, event_day):
        obs_photos = [((ob.get("date") or "")[:10], ob.get("photo")) for ob in (t.observations or []) if ob.get("photo")]
        if not obs_photos:
            return None
        same = [p for dd, p in obs_photos if dd == event_day]
        if same:
            return same[-1]
        obs_photos.sort(key=lambda x: x[0])
        return obs_photos[-1][1]

    for name, t in tags.items():
        if facade != "all" and FACADES.get(name) != facade:
            continue
        if status != "all":
            # Snapshot por estado ACTUAL: refleja lo que se ve en el modelo 3D.
            # Solo incluye paneles cuyo estado actual es el filtrado (no eventos revertidos).
            if t.status != status:
                continue
            evs = [ev for ev in (t.history or []) if ev.get("status") == status]
            if not evs:
                continue
            ev = evs[-1]  # última vez que pasó a su estado actual
            d = (ev.get("date") or "")[:10]
            if not d:
                continue
            if from_ and d < from_:
                continue
            if to and d > to:
                continue
            tid = ev.get("team_id")
            if team == "none":
                if status != "instalado" or (tid and tid in team_names):
                    continue
            elif team != "all" and tid != team:
                continue
            items.append({
                "name": name,
                "mark": name.split(' ')[0],
                "facade": FACADES.get(name),
                "status": status,
                "date": ev.get("date"),
                "observation": t.observation,
                "team_id": tid,
                "team_name": team_names.get(tid) or ev.get("team_name") or None,
                "photo": _photo_for(t, d),
            })
            counts[status] += 1
        else:
            # status == 'all': registro de movimientos (todos los eventos del history en el rango)
            for ev in t.history or []:
                ev_status = ev.get("status")
                d = (ev.get("date") or "")[:10]
                if not ev_status or not d:
                    continue
                if from_ and d < from_:
                    continue
                if to and d > to:
                    continue
                tid = ev.get("team_id")
                if team == "none" and (ev_status != "instalado" or (tid and tid in team_names)):
                    continue
                if team not in ("all", "none") and tid != team:
                    continue
                items.append({
                    "name": name,
                    "mark": name.split(' ')[0],
                    "facade": FACADES.get(name),
                    "status": ev_status,
                    "date": ev.get("date"),
                    "observation": t.observation,
                    "team_id": tid,
                    "team_name": team_names.get(tid) or ev.get("team_name") or None,
                    "photo": _photo_for(t, d),
                })
                if ev_status in counts:
                    counts[ev_status] += 1
    items.sort(key=lambda x: x["date"] or "", reverse=True)
    # El informe se divide en una parte de fabricación y otra de instalación.
    parts = {}
    for part_key, part_statuses in (
        ("fabricacion", ("fabricado", "enviado")),
        ("instalacion", ("instalado", "entregable")),
    ):
        sub = [it for it in items if it["status"] in part_statuses]
        parts[part_key] = {
            "total": len(sub),
            "items": sub,
            "counts": {s: sum(1 for it in sub if it["status"] == s) for s in part_statuses},
        }
    return {
        "total": len(items),
        "counts": counts,
        "items": items,
        "parts": parts,
        "team_label": team_filter_label(team, team_names),
    }


@api_router.get("/report")
async def get_report(
    from_: str = Query(default="", alias="from"),
    to: str = "",
    status: str = "all",
    facade: str = "all",
    team: str = "all",
):
    """Report of status-change events (from tag history) within a date range.
    from/to: YYYY-MM-DD (inclusive). status: 'all' or a status key. facade: 'all'|norte|sur|este|oeste.
    team: 'all' | 'none' | team_id."""
    return await build_report(from_, to, status, facade, team)


def _pdf_letterhead(elems, mm):
    from reportlab.platypus import Table, TableStyle, Spacer
    from reportlab.platypus import Image as RLImage

    logo_defs = [
        ("logo_fiberkret.png", 1600 / 533),
        ("logo_entrepisos.png", 921 / 371),
        ("logo_grcontreras.png", 921 / 372),
    ]
    lh = 12 * mm
    imgs = [RLImage(str(STATIC_DIR / f), width=lh * r, height=lh)
            for f, r in logo_defs if (STATIC_DIR / f).exists()]
    if imgs:
        letterhead = Table([imgs], colWidths=[i.drawWidth + 8 * mm for i in imgs], hAlign="CENTER")
        letterhead.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ]))
        elems.append(letterhead)
        elems.append(Spacer(1, 5 * mm))


def _pdf_table_style(rl_colors, TableStyle):
    return TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), rl_colors.HexColor("#1C1C1E")),
        ("TEXTCOLOR", (0, 0), (-1, 0), rl_colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("GRID", (0, 0), (-1, -1), 0.4, rl_colors.HexColor("#C7C7CC")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [rl_colors.white, rl_colors.HexColor("#F2F2F7")]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ])


def _xlsx_header(ws, header, Font, PatternFill):
    ws.append(header)
    hrow = ws.max_row
    for col in range(1, len(header) + 1):
        c = ws.cell(row=hrow, column=col)
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill(start_color="1C1C1E", end_color="1C1C1E", fill_type="solid")


def _pdf_text(value, limit: int = 600) -> str:
    """User text made safe for a ReportLab Paragraph: escapes <, > and & (a stray '<b>' or '<x>' used to
    abort the whole PDF), drops control characters and caps the length so one row can never outgrow a page."""
    from xml.sax.saxutils import escape
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(value or "").replace("\r", ""))
    if len(text) > limit:
        text = text[:limit].rstrip() + "…"
    return escape(text).replace("\n", "<br/>")


def _xlsx_text(value, limit: int = 32000):
    """Excel cells reject control characters (openpyxl raises IllegalCharacterError) and >32,767 characters."""
    if not isinstance(value, str):
        return value
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", value)[:limit]


PDF_THUMB_PX = 360  # the photo cell is 26x22 mm: ~350 px is plenty at print resolution


def _pdf_thumbnail(path):
    """(jpeg_bytes, width, height) of a small, upright copy of the stored photo, or None if it can't be read.
    Phone photos are 3-5 MB each; embedding them untouched made the PDF huge and exhausted the server's memory."""
    from io import BytesIO
    from PIL import Image as PILImage, ImageOps
    data, _ = storage_get_object(path)
    with PILImage.open(BytesIO(data)) as im:
        im.draft("RGB", (PDF_THUMB_PX * 2, PDF_THUMB_PX * 2))  # JPEG: decode at reduced size (fast, little memory)
        im = ImageOps.exif_transpose(im).convert("RGB")      # phones store portrait shots rotated in the EXIF tag
        im.thumbnail((PDF_THUMB_PX, PDF_THUMB_PX))
        out = BytesIO()
        im.save(out, "JPEG", quality=72, optimize=True)
        return out.getvalue(), im.size[0], im.size[1]


def _pdf_photo(path, mm, RLImage, cache):
    """Devuelve un RLImage con la foto del panel (aspecto conservado) o '—' si no hay/error."""
    if not path:
        return "—"
    try:
        from io import BytesIO
        if path not in cache:
            cache[path] = _pdf_thumbnail(path)
        if cache[path] is None:
            return "—"
        data, w, h = cache[path]
        maxw, maxh = 26 * mm, 22 * mm
        rw, rh = maxw, maxw * h / w
        if rh > maxh:
            rh, rw = maxh, maxh * w / h
        return RLImage(BytesIO(data), width=rw, height=rh)
    except Exception as e:
        cache.setdefault(path, None)
        logging.warning(f"PDF foto falló ({path}): {e}")
        return "—"


def make_pdf(data: dict, from_: str, to: str, status: str, facade: str = "all", team: str = "all") -> bytes:
    from io import BytesIO
    from reportlab.lib.pagesizes import A4
    from reportlab.lib import colors as rl_colors
    from reportlab.lib.units import mm
    from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
    from reportlab.platypus import Image as RLImage
    from reportlab.lib.styles import getSampleStyleSheet

    buf = BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, title="Reporte de Instalación NAB Universidad Lima",
                            leftMargin=15 * mm, rightMargin=15 * mm,
                            topMargin=15 * mm, bottomMargin=15 * mm)
    styles = getSampleStyleSheet()
    elems = []
    _pdf_letterhead(elems, mm)
    period = f"Período: {_pdf_text(from_, 20)} a {_pdf_text(to, 20)} &nbsp;·&nbsp; Etiqueta: {_pdf_text(STATUS_LABELS.get(status, status), 40)}"
    if facade != "all":
        period += f" &nbsp;·&nbsp; Fachada: {_pdf_text(FACADE_LABELS.get(facade, facade), 40)}"
    if team != "all":
        period += f" &nbsp;·&nbsp; Equipo: {_pdf_text(data.get('team_label', ''), 80)}"
    center_normal = styles["Normal"].clone("CenterNormal")
    center_normal.alignment = 1
    elems += [
        Paragraph("REPORTE DE INSTALACION NAB UNIVERSIDAD LIMA", styles["Title"]),
        Paragraph(period, center_normal),
        Spacer(1, 4 * mm),
    ]
    summary = "   ·   ".join(
        f"{STATUS_LABELS[k]}: {v}" for k, v in data["counts"].items() if v
    )
    elems.append(Paragraph(f"Total de movimientos: {data['total']}", styles["Heading3"]))
    if summary:
        elems.append(Paragraph(summary, styles["Normal"]))
    elems.append(Spacer(1, 5 * mm))
    photo_cache = {}
    rows = [["Pieza", "Estado", "Fachada", "Equipo", "Fecha", "Observación", "Foto"]]
    for it in data["items"]:
        rows.append([
            Paragraph(_pdf_text(display_name(it["name"]), 120), styles["BodyText"]),
            STATUS_LABELS.get(it["status"], it["status"]),
            FACADE_LABELS.get(it.get("facade") or "", "—"),
            Paragraph(_pdf_text(it.get("team_name") or "—", 120), styles["BodyText"]),
            (it["date"] or "")[:10],
            Paragraph(_pdf_text(it["observation"], 1200), styles["BodyText"]),
            _pdf_photo(it.get("photo"), mm, RLImage, photo_cache),
        ])
    table = Table(rows, colWidths=[32 * mm, 18 * mm, 16 * mm, 22 * mm, 18 * mm, 46 * mm, 28 * mm], repeatRows=1)
    table.setStyle(_pdf_table_style(rl_colors, TableStyle))
    elems.append(table)
    doc.build(elems)
    return buf.getvalue()


def make_xlsx(data: dict, from_: str, to: str, status: str, facade: str = "all", team: str = "all") -> bytes:
    from io import BytesIO
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill

    wb = Workbook()
    ws = wb.active
    ws.title = "Reporte"
    ws.append(["Reporte BIMTracker — Fachada"])
    ws["A1"].font = Font(bold=True, size=14)
    row2 = [f"Período: {from_} a {to}", f"Etiqueta: {STATUS_LABELS.get(status, status)}"]
    if facade != "all":
        row2.append(f"Fachada: {FACADE_LABELS.get(facade, facade)}")
    if team != "all":
        row2.append(f"Equipo: {data.get('team_label', '')}")
    ws.append(row2)
    ws.append([f"Total de movimientos: {data['total']}"])
    ws.append([f"{STATUS_LABELS[k]}: {v}" for k, v in data["counts"].items() if v])
    ws.append([])
    _xlsx_header(ws, ["Pieza", "Estado", "Fachada", "Equipo", "Fecha", "Observación"], Font, PatternFill)
    for it in data["items"]:
        ws.append([_xlsx_text(v) for v in (
            display_name(it["name"]),
            STATUS_LABELS.get(it["status"], it["status"]),
            FACADE_LABELS.get(it.get("facade") or "", "—"),
            it.get("team_name") or "—",
            (it["date"] or "")[:10],
            it["observation"] or "",
        )])
    for col, width in zip("ABCDEF", [40, 16, 12, 20, 14, 50]):
        ws.column_dimensions[col].width = width
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


@api_router.get("/report/export")
async def export_report(
    format: str = "xlsx",
    from_: str = Query(default="", alias="from"),
    to: str = "",
    status: str = "all",
    facade: str = "all",
    team: str = "all",
):
    if format not in ("pdf", "xlsx"):
        raise HTTPException(status_code=422, detail="Formato inválido (pdf|xlsx)")
    from starlette.concurrency import run_in_threadpool
    data = await build_report(from_, to, status, facade, team)
    # Built in a worker thread: with many photos it takes seconds and used to freeze the whole app meanwhile.
    try:
        if format == "pdf":
            content = await run_in_threadpool(make_pdf, data, from_, to, status, facade, team)
            media = "application/pdf"
        else:
            content = await run_in_threadpool(make_xlsx, data, from_, to, status, facade, team)
            media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    except Exception:
        logging.exception("Fallo al generar el reporte %s", format)
        raise HTTPException(status_code=500, detail="No se pudo generar el archivo. Prueba con un rango de fechas más corto o sin fotos.")
    filename = re.sub(r"[^0-9A-Za-z_.-]", "_", f"reporte_{from_}_{to}") + f".{format}"
    return Response(
        content=content,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _install_records(stats: dict, team: str) -> list:
    rows = []
    for tm in stats["teams"]:
        # Los equipos de fabricación no entran en el registro de instalaciones.
        if (tm.get("tipo") or "instalacion") != "instalacion":
            continue
        if team not in ("all", tm["id"]):
            continue
        rows += [{**p, "equipo": tm["nombre"]} for p in tm["paneles"]]
    if team in ("all", "none"):
        rows += [{**p, "equipo": None} for p in stats["sin_equipo"]["paneles"]]
    rows.sort(key=lambda x: x["date"] or "", reverse=True)
    return rows


def make_teams_pdf(rows: list, label: str) -> bytes:
    from io import BytesIO
    from reportlab.lib.pagesizes import A4
    from reportlab.lib import colors as rl_colors
    from reportlab.lib.units import mm
    from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
    from reportlab.lib.styles import getSampleStyleSheet

    buf = BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, title="Registro de instalaciones",
                            leftMargin=15 * mm, rightMargin=15 * mm,
                            topMargin=15 * mm, bottomMargin=15 * mm)
    styles = getSampleStyleSheet()
    elems = []
    _pdf_letterhead(elems, mm)
    elems += [
        Paragraph("Registro de instalaciones por equipo", styles["Title"]),
        Paragraph(f"Equipo: {_pdf_text(label, 80)} &nbsp;·&nbsp; Generado: {datetime.now(timezone.utc).date().isoformat()}", styles["Normal"]),
        Spacer(1, 4 * mm),
        Paragraph(f"Total de paneles instalados: {len(rows)}", styles["Heading3"]),
        Spacer(1, 5 * mm),
    ]
    table_rows = [["Equipo", "Código panel", "Fachada", "Fecha"]]
    for r in rows:
        table_rows.append([
            Paragraph(_pdf_text(r["equipo"] or "Sin equipo", 120), styles["BodyText"]),
            Paragraph(_pdf_text(display_name(r["object_name"]), 120), styles["BodyText"]),
            FACADE_LABELS.get(r.get("facade") or "", "—"),
            r["date"] or "",
        ])
    table = Table(table_rows, colWidths=[45 * mm, 75 * mm, 25 * mm, 25 * mm], repeatRows=1)
    table.setStyle(_pdf_table_style(rl_colors, TableStyle))
    elems.append(table)
    doc.build(elems)
    return buf.getvalue()


def make_teams_xlsx(rows: list, label: str) -> bytes:
    from io import BytesIO
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill

    wb = Workbook()
    ws = wb.active
    ws.title = "Instalaciones"
    ws.append(["Registro de instalaciones por equipo"])
    ws["A1"].font = Font(bold=True, size=14)
    ws.append([f"Equipo: {label}", f"Generado: {datetime.now(timezone.utc).date().isoformat()}"])
    ws.append([f"Total de paneles instalados: {len(rows)}"])
    ws.append([])
    _xlsx_header(ws, ["Equipo", "Código panel", "Fachada", "Fecha"], Font, PatternFill)
    for r in rows:
        ws.append([
            r["equipo"] or "Sin equipo",
            display_name(r["object_name"]),
            FACADE_LABELS.get(r.get("facade") or "", "—"),
            r["date"] or "",
        ])
    for col, width in zip("ABCD", [24, 40, 12, 14]):
        ws.column_dimensions[col].width = width
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


@api_router.get("/teams/export")
async def export_teams(format: str = "xlsx", team: str = "all"):
    if format not in ("pdf", "xlsx"):
        raise HTTPException(status_code=422, detail="Formato inválido (pdf|xlsx)")
    stats = await teams_stats()
    rows = _install_records(stats, team)
    label = team_filter_label(team, {t["id"]: t["nombre"] for t in stats["teams"]})
    if format == "pdf":
        content = make_teams_pdf(rows, label)
        media = "application/pdf"
    else:
        content = make_teams_xlsx(rows, label)
        media = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    filename = f"instalaciones_equipos.{format}"
    return Response(
        content=content,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
