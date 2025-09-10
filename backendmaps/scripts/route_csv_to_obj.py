# scripts/route_csv_to_obj.py
# Blender 2.93 — Headless
# CSV (x,y,z) -> rubans de route avec UV, découpés en blocs, export .obj

import bpy
import csv
import os
import math
import argparse
import sys

# ==========================
# ======= UTILITAIRES ======
# ==========================
def read_route_csv(path, delimiter="auto", has_header=True):
    if not os.path.exists(path):
        raise FileNotFoundError(f"CSV non trouvé: {path}")

    # détecte le séparateur si 'auto'
    if delimiter == "auto":
        with open(path, "r", newline="", encoding="utf-8") as f:
            sample = f.read(2048)
        try:
            dialect = csv.Sniffer().sniff(sample, delimiters=";, \t")
            delim = dialect.delimiter
        except Exception:
            delim = ","
    else:
        delim = delimiter

    rows = []
    with open(path, "r", newline="", encoding="utf-8") as f:
        r = csv.reader(f, delimiter=delim)
        rows = list(r)

    if has_header and rows:
        rows = rows[1:]

    pts = []
    for r in rows:
        if len(r) < 3:
            continue
        try:
            x = float(str(r[0]).strip())
            y = float(str(r[1]).strip())
            z = float(str(r[2]).strip())
            pts.append((x, y, z))
        except Exception:
            continue

    if len(pts) < 2:
        raise ValueError("Moins de 2 points valides dans le CSV.")
    return pts

def normalize_min_z(points, enable=True):
    if not enable or not points:
        return points, 0.0
    zmin = min(p[2] for p in points)
    if zmin != 0.0:
        points = [(x, y, z - zmin) for (x, y, z) in points]
    return points, zmin

def center_xy_to_first(points, enable=True):
    if not enable or not points:
        return points, (0.0, 0.0)
    x0, y0 = points[0][0], points[0][1]
    pts = [(x - x0, y - y0, z) for (x, y, z) in points]
    return pts, (x0, y0)

def seg_len_2d(a, b):
    return math.hypot(b[0] - a[0], b[1] - a[1])

def split_by_block_length(points, block_len_m):
    if block_len_m <= 0:
        return [points[:]]
    blocks, cur, acc = [], [points[0]], 0.0
    for i in range(1, len(points)):
        a, b = points[i - 1], points[i]
        d = seg_len_2d(a, b)
        acc += d
        cur.append(b)
        if acc >= block_len_m and len(cur) >= 2:
            blocks.append(cur[:])
            cur, acc = [cur[-1]], 0.0
    if len(cur) >= 2:
        blocks.append(cur)
    return blocks

def build_ribbon_mesh(points, width_m, tex_repeat_m, name, material=None,
                      shade_smooth=True, solidify_thick=0.0, triangulate=False):
    if len(points) < 2:
        return None

    # direction lissée pour chaque point
    def dir2d(i):
        if i == 0:
            a, b = points[i], points[i+1]
        elif i == len(points)-1:
            a, b = points[i-1], points[i]
        else:
            a, b = points[i-1], points[i+1]
        dx, dy = (b[0]-a[0]), (b[1]-a[1])
        l = math.hypot(dx, dy)
        if l < 1e-9:
            return (1.0, 0.0)
        return (dx/l, dy/l)

    # cumul longueur pour UV-V
    cum = [0.0]
    for i in range(1, len(points)):
        cum.append(cum[-1] + seg_len_2d(points[i-1], points[i]))
    v_scale = 1.0 / max(1e-6, tex_repeat_m)
    half_w = width_m * 0.5

    verts = []
    faces = []
    # 2 vertices par point (gauche/droite)
    for i, (x, y, z) in enumerate(points):
        dx, dy = dir2d(i)
        nx, ny = -dy, dx
        nlen = math.hypot(nx, ny) or 1.0
        nx /= nlen; ny /= nlen
        left  = (x - nx*half_w, y - ny*half_w, z)
        right = (x + nx*half_w, y + ny*half_w, z)
        verts.extend([left, right])

    # quads
    for i in range(len(points) - 1):
        faces.append((2*i, 2*i+1, 2*(i+1)+1, 2*(i+1)))

    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()

    # UV
    uv_layer = mesh.uv_layers.new(name="UVMap")
    uv_data = uv_layer.data
    for poly in mesh.polygons:
        for li, vi in zip(poly.loop_indices, poly.vertices):
            idx_point = vi // 2
            side = vi % 2  # 0=gauche, 1=droite
            u = 0.0 if side == 0 else 1.0
            v = cum[idx_point] * v_scale
            uv_data[li].uv = (u, v)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    if material:
        if len(obj.data.materials) == 0:
            obj.data.materials.append(material)
        else:
            obj.data.materials[0] = material

    if shade_smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
        obj.data.use_auto_smooth = True
        obj.data.auto_smooth_angle = math.radians(60)

    if solidify_thick and solidify_thick > 0:
        solid = obj.modifiers.new(name="Solidify", type='SOLIDIFY')
        solid.thickness = solidify_thick
        solid.offset = 0.0
        solid.use_quality_normals = True

    if triangulate:
        tri = obj.modifiers.new(name="Triangulate", type='TRIANGULATE')
        tri.quad_method = 'BEAUTY'
        tri.ngon_method = 'BEAUTY'

    return obj

def get_or_create_material(name="RoadMat"):
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (0.05, 0.05, 0.05, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.9
    return mat

# ==========================
# =========== MAIN =========
# ==========================
def main(args):
    # scène vide
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # lecture CSV
    pts = read_route_csv(
        args.csv_in,
        delimiter=args.delimiter,
        has_header=bool(args.has_header)
    )

    # normalisation Z & centrage optionnels
    pts, zmin = normalize_min_z(pts, enable=bool(args.normalize))
    if args.center_xy:
        pts, (x0, y0) = center_xy_to_first(pts, enable=True)

    # découpe en blocs
    blocks = split_by_block_length(pts, args.block_len)

    # matière
    mat = get_or_create_material(args.mat_name) if args.mat_name else None

    created = []
    for i, block in enumerate(blocks, start=1):
        name = f"{args.name_prefix}_{i:03d}"
        obj = build_ribbon_mesh(
            block,
            width_m=args.width,
            tex_repeat_m=args.tex_repeat,
            name=name,
            material=mat,
            shade_smooth=bool(args.smooth),
            solidify_thick=args.solidify,
            triangulate=bool(args.triangulate),
        )
        if obj:
            created.append(obj)

    # export OBJ
    out_dir = os.path.dirname(args.obj_out)
    if out_dir and not os.path.exists(out_dir):
        os.makedirs(out_dir, exist_ok=True)

    bpy.ops.export_scene.obj(
        filepath=args.obj_out,
        use_selection=False,
        use_materials=bool(args.write_mtl),
        path_mode='AUTO',
        axis_forward='-Z',
        axis_up='Y'
    )
    print(f"[OK] Export OBJ -> {args.obj_out} ({len(created)} objet(s))")

# ==========================
# ======== ARGPARSE ========
# ==========================
def parse_args():
    # IMPORTANT : avec Blender, on ne lit que ce qui vient après "--"
    if "--" in sys.argv:
        argv = sys.argv[sys.argv.index("--") + 1:]
    else:
        argv = []

    p = argparse.ArgumentParser(description="Route CSV (x,y,z) -> OBJ (rubans UV, blocs)")
    p.add_argument("--in",  dest="csv_in",  required=True, help="Chemin CSV x,y,z")
    p.add_argument("--out", dest="obj_out", required=True, help="Chemin OBJ de sortie")

    # Lecture CSV
    p.add_argument("--delimiter",   default="auto", help="auto, ',' , ';' , '\\t' ...")
    p.add_argument("--has_header",  type=int, default=1, help="1=ignore 1ère ligne")

    # Pré-traitements
    p.add_argument("--normalize",   type=int, default=1, help="1=min(Z)->0")
    p.add_argument("--center_xy",   type=int, default=1, help="1=XY recentré au premier point")
    p.add_argument("--block",       dest="block_len", type=float, default=50.0, help="longueur ~bloc (m)")

    # Construction ruban
    p.add_argument("--width",       type=float, default=6.0, help="largeur route (m)")
    p.add_argument("--tex_repeat",  type=float, default=5.0, help="répétition texture V (m par 1.0 UV)")
    p.add_argument("--solidify",    type=float, default=0.05, help="épaisseur Solidify (0=off)")
    p.add_argument("--triangulate", type=int,   default=0, help="1=Triangulate")
    p.add_argument("--smooth",      type=int,   default=1, help="1=Shade Smooth")

    # Matériaux / noms
    p.add_argument("--mat_name",    default="RoadMat", help="nom matériau (''=aucun)")
    p.add_argument("--name_prefix", default="RoadBlock", help="préfixe des objets")
    p.add_argument("--write_mtl",   type=int, default=0, help="1=écrire .mtl")

    args = p.parse_args(argv)
    if args.mat_name == "":
        args.mat_name = None
    return args

if __name__ == "__main__":
    main(parse_args())
