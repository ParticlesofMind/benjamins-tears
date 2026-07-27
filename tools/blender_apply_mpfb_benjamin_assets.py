"""Apply fitted MPFB assets to Benjamin's MakeHuman basemesh.

Run with Blender:
  blender -b assets/models/characters/benjamin/character-benjamin.blend --python tools/blender_apply_mpfb_benjamin_assets.py
"""

from __future__ import annotations

from pathlib import Path

import bpy
from mathutils import Vector

from bl_ext.blender_org.mpfb.services import HumanService


ROOT = Path(__file__).resolve().parents[1]
BLEND = ROOT / "assets/models/characters/benjamin/character-benjamin.blend"
PREVIEW = ROOT / "assets/models/characters/benjamin/character-benjamin-preview.png"
MPFB_DATA = Path.home() / "Library/Application Support/Blender/5.1/extensions/.user/blender_org/mpfb/data"


ASSETS = [
    ("clothes/male_elegantsuit01/male_elegantsuit01.mhclo", "Clothes"),
    ("clothes/shoes04/shoes04.mhclo", "Clothes"),
    ("clothes/fedora01/fedora01.mhclo", "Clothes"),
    ("hair/short01/short01.mhclo", "Hair"),
    ("eyebrows/eyebrow012/eyebrow012.mhclo", "Eyebrows"),
    ("eyes/low-poly/low-poly.mhclo", "Eyes"),
]


def make_mat(name: str, color: tuple[float, float, float, float]) -> bpy.types.Material:
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color = color
    return mat


def remove_previous_generated_objects() -> None:
    for obj in list(bpy.data.objects):
        generated = obj.name.startswith("Benjamin_")
        generated = generated or obj.name.startswith("Human.")
        if generated:
            bpy.data.objects.remove(obj, do_unlink=True)

    for material in list(bpy.data.materials):
        if material.users == 0 and material.name.startswith("Benjamin_"):
            bpy.data.materials.remove(material)


def get_basemesh() -> bpy.types.Object:
    base = bpy.data.objects.get("Human") or bpy.data.objects.get("Human_Base_Reference")
    if base is None:
        raise RuntimeError("Could not find the MakeHuman basemesh object.")

    base.name = "Human"
    base.hide_viewport = False
    base.hide_render = False

    skin = make_mat("Benjamin_skin_pale_base", (0.72, 0.62, 0.55, 1.0))
    base.data.materials.clear()
    base.data.materials.append(skin)

    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = base
    base.select_set(True)
    return base


def apply_assets(base: bpy.types.Object) -> list[bpy.types.Object]:
    loaded: list[bpy.types.Object] = []
    for fragment, object_type in ASSETS:
        asset_path = MPFB_DATA / fragment
        if not asset_path.exists():
            raise FileNotFoundError(asset_path)

        before = set(bpy.data.objects)
        HumanService.add_mhclo_asset(
            str(asset_path),
            base,
            asset_type=object_type,
            subdiv_levels=0,
            material_type="MAKESKIN",
            set_up_rigging=False,
            interpolate_weights=True,
            import_subrig=True,
            import_weights=True,
        )
        after = set(bpy.data.objects)
        loaded.extend(obj for obj in after - before if obj.type == "MESH")

    for obj in loaded:
        obj.hide_viewport = False
        obj.hide_render = False
        if obj.name.startswith("Human."):
            obj.name = "Benjamin_" + obj.name.split(".", 1)[1]
    return loaded


def setup_preview_camera(objects: list[bpy.types.Object]) -> None:
    bpy.context.view_layer.update()
    coords = [obj.matrix_world @ Vector(corner) for obj in objects for corner in obj.bound_box]
    mn = Vector((min(c.x for c in coords), min(c.y for c in coords), min(c.z for c in coords)))
    mx = Vector((max(c.x for c in coords), max(c.y for c in coords), max(c.z for c in coords)))
    center = (mn + mx) / 2.0
    height = mx.z - mn.z

    for obj in list(bpy.data.objects):
        if obj.type == "LIGHT":
            bpy.data.objects.remove(obj, do_unlink=True)

    light_data = bpy.data.lights.new("Benjamin_Key_Light", "AREA")
    light_data.energy = 650
    light_data.size = 5
    light = bpy.data.objects.new("Benjamin_Key_Light", light_data)
    bpy.context.collection.objects.link(light)
    light.location = (center.x - 2.0, center.y - 3.2, center.z + 3.0)

    camera = bpy.data.objects.get("Camera")
    if camera is None:
        camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
        bpy.context.collection.objects.link(camera)

    bpy.context.scene.camera = camera
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = height * 1.12
    camera.location = (center.x, center.y - 5.0, center.z)
    direction = center - camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def main() -> None:
    if bpy.ops.object.mode_set.poll():
        bpy.ops.object.mode_set(mode="OBJECT")

    remove_previous_generated_objects()
    base = get_basemesh()
    fitted_assets = apply_assets(base)
    setup_preview_camera([base, *fitted_assets])

    bpy.context.scene["Benjamin_asset_note"] = (
        "Uses MPFB fitted assets on the Human basemesh: suit, shoes, fedora, hair, eyebrows, and eyes."
    )

    try:
        bpy.context.scene.render.engine = "BLENDER_EEVEE_NEXT"
    except Exception:
        pass
    bpy.context.scene.world.color = (0.62, 0.62, 0.62)
    bpy.context.scene.render.resolution_x = 1000
    bpy.context.scene.render.resolution_y = 1300
    bpy.context.scene.render.filepath = str(PREVIEW)
    bpy.ops.render.render(write_still=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND))

    print(f"BENJAMIN_BLEND={BLEND}")
    print(f"BENJAMIN_PREVIEW={PREVIEW}")
    print("BENJAMIN_ASSETS=" + ", ".join(obj.name for obj in fitted_assets))


if __name__ == "__main__":
    main()
