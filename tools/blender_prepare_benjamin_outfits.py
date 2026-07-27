"""Organize Benjamin's body and clothing into outfit collections.

Run with Blender:
  blender -b assets/models/characters/benjamin/character-benjamin.blend --python tools/blender_prepare_benjamin_outfits.py
"""

from __future__ import annotations

import json
from pathlib import Path

import bpy


ROOT = Path(__file__).resolve().parents[1]
BLEND = ROOT / "assets/models/characters/benjamin/character-benjamin.blend"
MANIFEST = ROOT / "assets/models/characters/benjamin/source/benjamin_outfits_manifest.json"


def read_manifest() -> dict:
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def ensure_collection(name: str, parent: bpy.types.Collection | None = None) -> bpy.types.Collection:
    collection = bpy.data.collections.get(name)
    if collection is None:
        collection = bpy.data.collections.new(name)
    if parent is None:
        parent = bpy.context.scene.collection
    if collection.name not in parent.children:
        try:
            parent.children.link(collection)
        except RuntimeError:
            pass
    return collection


def move_to_collection(obj_name: str, collection: bpy.types.Collection) -> None:
    obj = bpy.data.objects.get(obj_name)
    if obj is None:
        print(f"[Benjamin outfits] Missing object: {obj_name}")
        return
    if obj.name not in collection.objects:
        collection.objects.link(obj)
    for existing in list(obj.users_collection):
        if existing != collection and existing.name == "Collection":
            existing.objects.unlink(obj)


def set_visible(names: set[str]) -> None:
    for obj in bpy.data.objects:
        if obj.type not in {"MESH", "ARMATURE"}:
            continue
        obj.hide_viewport = obj.name not in names
        obj.hide_render = obj.name not in names


def main() -> None:
    manifest = read_manifest()

    root = ensure_collection("Benjamin")
    body_collection = ensure_collection("Benjamin_Body", root)
    identity_collection = ensure_collection("Benjamin_Identity_Attachments", root)
    outfits_root = ensure_collection("Benjamin_Outfits", root)
    rigging_root = ensure_collection("Benjamin_Rigging_Exports", root)
    ensure_collection("Benjamin_Cameras_Lights", root)
    ensure_collection("M2M_base_body", rigging_root).hide_viewport = True

    for obj_name in manifest["body"]["core"]:
        move_to_collection(obj_name, body_collection)
        obj = bpy.data.objects.get(obj_name)
        if obj:
            obj["bt_role"] = "body_core"

    for obj_name in manifest["body"]["identity"]:
        move_to_collection(obj_name, identity_collection)
        obj = bpy.data.objects.get(obj_name)
        if obj:
            obj["bt_role"] = "body_identity"

    active_names = set(manifest["body"]["core"]) | set(manifest["body"]["identity"])
    for outfit_name, outfit in manifest["outfits"].items():
        outfit_collection = ensure_collection(f"Outfit_{outfit_name}", outfits_root)
        export_collection = ensure_collection(f"M2M_{outfit_name}", rigging_root)
        export_collection.hide_viewport = True
        export_collection.hide_render = True

        for obj_name in outfit["objects"]:
            move_to_collection(obj_name, outfit_collection)
            obj = bpy.data.objects.get(obj_name)
            if obj:
                obj["bt_role"] = "outfit"
                obj["bt_outfit"] = outfit_name

        if outfit_name == manifest.get("active_outfit"):
            active_names |= set(outfit["objects"])
            outfit_collection.hide_viewport = False
            outfit_collection.hide_render = False
        else:
            outfit_collection.hide_viewport = True
            outfit_collection.hide_render = True

    for obj_name in ("Camera", "Benjamin_Key_Light", "Light"):
        if obj_name in bpy.data.objects:
            move_to_collection(obj_name, bpy.data.collections["Benjamin_Cameras_Lights"])

    set_visible(active_names)
    bpy.context.scene["bt_outfits_manifest"] = str(MANIFEST.relative_to(ROOT))
    bpy.context.scene["bt_active_outfit"] = manifest.get("active_outfit", "")
    bpy.context.scene["bt_active_rig_target"] = "base_body"
    bpy.context.scene["bt_body_objects"] = ",".join(manifest["body"]["core"] + manifest["body"]["identity"])

    # If the Benjamin Pipeline add-on is registered, seed its Mesh2Motion target field
    # with the active outfit. This avoids the old source-file defaults.
    if hasattr(bpy.context.scene, "godot_exporter"):
        base_target = manifest.get("rig_targets", {}).get("base_body")
        if base_target:
            bpy.context.scene.godot_exporter.mesh2motion_target_names = ",".join(base_target["objects"])
        else:
            bpy.context.scene.godot_exporter.mesh2motion_target_names = ",".join(
                manifest["body"]["core"] + manifest["body"]["identity"]
            )
        bpy.context.scene.godot_exporter.mesh2motion_prune_clothed_body = False
        bpy.context.scene.godot_exporter.mesh2motion_join_upload_meshes = False

    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND))
    print(f"[Benjamin outfits] Organized {BLEND}")


if __name__ == "__main__":
    main()
