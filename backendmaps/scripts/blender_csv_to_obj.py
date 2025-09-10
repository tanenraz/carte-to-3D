# scripts/blender_csv_to_obj.py
import sys, os, csv, math
import bpy  # dispo uniquement quand on est lancé via Blender

def log(*a): print("[CSV->OBJ]", *a)

def parse_args(argv):
    # Args CLI après le séparateur '--'
    args = {
        "--in": None,           # chemin CSV
        "--out": None,          # chemin OBJ
        "--z_scale": "1.0",     # échelle verticale
        "--triangulate": "1",   # 1/0
        "--center": "1",        # 1/0
        "--normalize_min0": "1",# 1/0 : z := z - min
        "--step_m": None,       # force l'espacement XY (m) si non None
        "--decimate": "0.0",    # 0.0 (off) ou ratio 0..1
    }
    if "--" in argv: argv = argv[argv.index("--")+1:]
    else: argv = []

    it = iter(argv)
    for k in it:
        if k in args:
            try: args[k] = next(it)
            except StopIteration: pass

    if not args["--in"] or not args["--out"]:
        raise RuntimeError("Arguments requis: --in <csv> --out <obj>")

    args["--z_scale"] = float(args["--z_scale"])
    args["--triangulate"] = bool(int(args["--triangulate"]))
    args["--center"] = bool(int(args["--center"]))
    args["--normalize_min0"] = bool(int(args["--normalize_min0"]))
    if args["--step_m"] is not None:
        args["--step_m"] = float(args["--step_m"])
    args["--decimate"] = float(args["--decimate"])
    return args

def read_elev_csv(path):
    """
    CSV ';' type elevation :
      ;lon1;lon2;...;lonN
      lat1;z11;z12;...;z1N
      ...
      latM;zM1;...;zMN
    """
    with open(path, "r", encoding="utf-8") as f:
        rows = [r for r in csv.reader(f, delimiter=";") if any(c.strip() for c in r)]
    if not rows or len(rows[0]) < 2:
        raise RuntimeError("CSV invalide: entête ';lon1;lon2;...'")

    lons = [float(c) for c in rows[0][1:]]
    lats, values, nan_cnt = [], [], 0
    for r in rows[1:]:
        lats.append(float(r[0]))
        row = []
        for c in r[1:]:
            if c.strip()=="":
                row.append(float("nan")); nan_cnt += 1
            else:
                try: row.append(float(c))
                except: row.append(float("nan")); nan_cnt += 1
        values.append(row)
    return lats, lons, values, nan_cnt

def meters_per_degree(lat_deg):
    m_lat = 111320.0
    m_lon = 111320.0 * math.cos(math.radians(lat_deg))
    return m_lat, m_lon

def estimate_xy_spacing(lats, lons, step_m=None):
    if step_m is not None: return step_m, step_m
    if len(lons)>1: dlon = (lons[-1]-lons[0])/max(1,(len(lons)-1))
    else: dlon = 0.0
    if len(lats)>1: dlat = (lats[-1]-lats[0])/max(1,(len(lats)-1))
    else: dlat = 0.0
    mid_lat = 0.5*(lats[0]+lats[-1]) if lats else 0.0
    m_lat, m_lon = meters_per_degree(mid_lat)
    dx = abs(dlon)*m_lon or 1.0
    dy = abs(dlat)*m_lat or dx
    return dx, dy

# ————— Efface la scène sans reset (conserve les add-ons) —————
def clear_scene_keep_addons():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    # supprime meshes orphelins
    for m in list(bpy.data.meshes):
        try: bpy.data.meshes.remove(m)
        except: pass

# ————— Construit le mesh —————
def build_mesh(lats, lons, values, z_scale=1.0, dx=1.0, dy=1.0,
               center=True, triangulate=True, normalize_min0=True, decimate_ratio=0.0):
    M, N = len(lats), len(lons)
    if M<1 or N<1: raise RuntimeError("Dimensions CSV vides")

    # normalise z := z - min(z)
    if normalize_min0:
        min_z = min((v for row in values for v in row if v==v), default=0.0)
    else:
        min_z = 0.0

    width  = (N-1)*dx if N>1 else 0.0
    height = (M-1)*dy if M>1 else 0.0
    ox = width*0.5 if center else 0.0
    oy = height*0.5 if center else 0.0

    verts = []
    def vid(i,j): return i*N + j
    for i in range(M):
        y = i*dy - oy
        row = values[i]
        for j in range(N):
            x = j*dx - ox
            z = row[j]
            if z!=z: z = 0.0
            else:    z = (z - min_z)
            verts.append((x, y, z*z_scale))

    faces = []
    for i in range(M-1):
        for j in range(N-1):
            z00=values[i][j]; z10=values[i+1][j]; z01=values[i][j+1]; z11=values[i+1][j+1]
            if (z00!=z00) or (z10!=z10) or (z01!=z01) or (z11!=z11): continue
            v00=vid(i,j); v01=vid(i,j+1); v10=vid(i+1,j); v11=vid(i+1,j+1)
            if triangulate:
                faces.append((v00,v01,v11))
                faces.append((v00,v11,v10))
            else:
                faces.append((v00,v01,v11,v10))

    mesh = bpy.data.meshes.new("csv_mesh")
    mesh.from_pydata(verts, [], faces); mesh.update()
    obj = bpy.data.objects.new("CSV_OBJ", mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_smooth()

    if 0.0 < decimate_ratio < 1.0:
        mod = obj.modifiers.new(name="Decimate", type='DECIMATE')
        mod.ratio = decimate_ratio
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj

# ————— Export OBJ (nécessite l’add-on Wavefront OBJ actif) —————
def export_obj(path):
    if not hasattr(bpy.ops.export_scene, "obj"):
        raise RuntimeError("Exporter OBJ indisponible : activez l'add-on Wavefront OBJ (io_scene_obj) dans Blender.")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.obj(
        filepath=path,
        use_selection=False,
        use_materials=False,
        use_normals=True,
        use_triangles=True,
        global_scale=1.0,
        axis_forward='-Z',
        axis_up='Y',
    )

def main():
    a = parse_args(sys.argv)
    lats,lons,vals,nan_cnt = read_elev_csv(a["--in"])
    dx,dy = estimate_xy_spacing(lats,lons, step_m=a["--step_m"])
    log("Blender:", bpy.app.version_string, "| CSV:", len(lats),"x",len(lons), "NaN:", nan_cnt)
    log(f"dx={dx:.3f}m dy={dy:.3f}m z_scale={a['--z_scale']} center={a['--center']} tri={a['--triangulate']}")

    clear_scene_keep_addons()
    _ = build_mesh(
        lats,lons,vals,
        z_scale=a["--z_scale"], dx=dx, dy=dy,
        center=a["--center"], triangulate=a["--triangulate"],
        normalize_min0=a["--normalize_min0"], decimate_ratio=a["--decimate"]
    )
    export_obj(a["--out"])
    log("Exported:", a["--out"])

if __name__ == "__main__":
    main()
