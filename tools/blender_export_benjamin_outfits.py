"""Export Benjamin outfit-specific static GLBs for Mesh2Motion.

Each outfit is exported as body identity + that outfit's clothing. The resulting
GLB is meant to be uploaded to Mesh2Motion and rigged as a separate character
variant.

Run with Blender:
  blender -b assets/models/characters/benjamin/character-benjamin.blend --python tools/blender_export_benjamin_outfits.py
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import bmesh
import bpy


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "assets/models/characters/benjamin/source/benjamin_outfits_manifest.json"


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Export Benjamin outfit Mesh2Motion upload GLBs")
    parser.add_argument("--rig-target", default="base_body", help="Rig target key to export, or 'all'/'none'")
    parser.add_argument("--outfit", default="", help="Outfit key to export, or 'all'. Empty means no outfit export")
    parser.add_argument("--keep-full-body", action="store_true", help="Do not prune covered body geometry")
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    return parser.parse_args(argv)


def read_manifest() -> dict:
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def temporary_duplicate(source: bpy.types.Object, collection: bpy.types.Collection) -> bpy.types.Object:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = source.evaluated_get(depsgraph)
    mesh = bpy.data.meshes.new_from_object(
        evaluated,
        depsgraph=depsgraph,
        preserve_all_data_layers=True,
    )
    duplicate = bpy.data.objects.new(f"{source.name}_M2M", mesh)
    duplicate.matrix_world = source.matrix_world.copy()
    duplicate.parent = None
    collection.objects.link(duplicate)
    for material in source.data.materials:
        duplicate.data.materials.append(make_safe_material(material))
    return duplicate


def make_safe_material(material: bpy.types.Material | None) -> bpy.types.Material:
    source_name = material.name if material else "none"
    name = f"M2M_{source_name}_Opaque"
    safe = bpy.data.materials.get(name)
    if safe is None:
        safe = bpy.data.materials.new(name)
    color = material.diffuse_color if material else (0.6, 0.6, 0.6, 1.0)
    safe.diffuse_color = (color[0], color[1], color[2], 1.0)
    safe.use_nodes = True
    safe.blend_method = "OPAQUE"
    safe.show_transparent_back = False
    nodes = safe.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    if shader:
        shader.inputs["Base Color"].default_value = safe.diffuse_color
        shader.inputs["Alpha"].default_value = 1.0
        shader.inputs["Roughness"].default_value = 0.75
    return safe


def prune_body_for_formal_outfit(obj: bpy.types.Object) -> int:
    """Keep head/neck/hands; remove body areas covered by suit and shoes."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()

    to_delete = []
    for face in bm.faces:
        center = face.calc_center_median()
        keep_head_neck = center.z >= 1.35
        keep_hands = abs(center.x) >= 0.36 and 0.72 <= center.z <= 1.12
        if not (keep_head_neck or keep_hands):
            to_delete.append(face)

    if to_delete:
        bmesh.ops.delete(bm, geom=to_delete, context="FACES")
    removed = len(to_delete)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return removed


def export_object_set(
    label: str,
    object_names: list[str],
    output_fragment: str,
    prune_body: bool,
) -> Path:
    missing = [name for name in object_names if bpy.data.objects.get(name) is None]
    if missing:
        raise RuntimeError(f"{label}: missing objects: {', '.join(missing)}")

    temp_collection = bpy.data.collections.new(f"BT_M2M_{label}_Temp")
    bpy.context.scene.collection.children.link(temp_collection)
    temp_objects: list[bpy.types.Object] = []
    removed_faces = 0

    try:
        for name in object_names:
            source = bpy.data.objects[name]
            duplicate = temporary_duplicate(source, temp_collection)
            temp_objects.append(duplicate)
            if name == "Human" and prune_body:
                removed_faces += prune_body_for_formal_outfit(duplicate)

        output = ROOT / output_fragment
        output.parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.object.select_all(action="DESELECT")
        for obj in temp_objects:
            obj.select_set(True)
            obj.hide_viewport = False
            obj.hide_render = False
        bpy.context.view_layer.objects.active = temp_objects[0]
        bpy.ops.export_scene.gltf(
            filepath=str(output),
            export_format="GLB",
            use_selection=True,
            export_apply=True,
            export_materials="EXPORT",
            export_texcoords=True,
            export_normals=True,
            export_skins=False,
            export_morph=False,
            export_animations=False,
            export_cameras=False,
            export_lights=False,
            export_yup=True,
        )
        print(
            f"[Benjamin outfits] {label}: exported {output} "
            f"({len(temp_objects)} meshes, removed {removed_faces} covered body faces)"
        )
        return output
    finally:
        for obj in list(temp_objects):
            if obj.name in bpy.data.objects:
                bpy.data.objects.remove(obj, do_unlink=True)
        if temp_collection.name in bpy.data.collections:
            bpy.data.collections.remove(temp_collection)


def export_rig_target(manifest: dict, target_name: str) -> Path:
    target = manifest["rig_targets"][target_name]
    return export_object_set(
        target_name,
        target["objects"],
        target["mesh2motion_upload"],
        prune_body=False,
    )


def export_outfit(manifest: dict, outfit_name: str, keep_full_body: bool) -> Path:
    outfit = manifest["outfits"][outfit_name]
    object_names = manifest["body"]["core"] + manifest["body"]["identity"] + outfit["objects"]
    return export_object_set(
        outfit_name,
        object_names,
        outfit["mesh2motion_upload"],
        prune_body=(not keep_full_body and outfit.get("body_keep") == "head_hands"),
    )


def main() -> None:
    args = parse_args(sys.argv)
    if bpy.ops.object.mode_set.poll():
        bpy.ops.object.mode_set(mode="OBJECT")

    manifest = read_manifest()
    if args.rig_target != "none":
        rig_target_names = (
            list(manifest.get("rig_targets", {}).keys())
            if args.rig_target == "all"
            else [args.rig_target]
        )
        for target_name in rig_target_names:
            if target_name not in manifest.get("rig_targets", {}):
                raise RuntimeError(f"Unknown rig target: {target_name}")
            export_rig_target(manifest, target_name)

    if args.outfit:
        outfit_names = list(manifest["outfits"].keys()) if args.outfit == "all" else [args.outfit]
        for outfit_name in outfit_names:
            if outfit_name not in manifest["outfits"]:
                raise RuntimeError(f"Unknown outfit: {outfit_name}")
            export_outfit(manifest, outfit_name, keep_full_body=args.keep_full_body)


if __name__ == "__main__":
    main()
