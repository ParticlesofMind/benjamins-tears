"""
meshy_generate.py
Batch-generates 3D assets via the Meshy REST API (text-to-3d, preview + refine)
and downloads the resulting .glb into assets/models/.

Setup:
  1. Put your key in the project-root .env file: MESHY_API_KEY=...
     (.env is gitignored — never commit it)
  2. .venv/bin/pip install requests   # already in requirements-dev.txt scope

Usage:
  .venv/bin/python3 tools/meshy_generate.py --list          # show planned assets, no API calls
  .venv/bin/python3 tools/meshy_generate.py --yes           # actually generate + download
  .venv/bin/python3 tools/meshy_generate.py --yes --only dead_tree,mossy_boulder

Each call to Meshy costs credits (preview + refine ~= 20-30 credits per asset).
Nothing is submitted unless --yes is passed.
"""

import argparse
import os
import sys
import time

import requests

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API_BASE = "https://api.meshy.ai/openapi/v2/text-to-3d"
POLL_INTERVAL_SECONDS = 5
POLL_TIMEOUT_SECONDS = 900

# Shared style direction applied to every prompt so assets read as one world:
# dark, painterly-cartoon, still grounded/believable — not flat-shaded toy style.
STYLE_SUFFIX = (
    ", stylized dark fantasy game asset, painterly cartoon look with believable "
    "proportions, moody desaturated color palette, weathered and grimy surfaces, "
    "thick readable silhouette, low ambient occlusion baked into texture"
)
TEXTURE_STYLE_SUFFIX = (
    "dark, desaturated, painterly cel-shaded texture, subtle grime and moss, "
    "no bright saturated colors"
)

# (name, category, prompt)
# category maps to assets/models/<category>/<name>/<name>.glb
FOREST_OF_BEASTS_ASSETS = [
    (
        "dead_tree",
        "vegetation",
        "a gnarled dead tree with bare twisted branches, low-poly game asset",
    ),
    (
        "mossy_boulder",
        "vegetation",
        "a large mossy boulder cluster with cracked stone, low-poly game asset",
    ),
    (
        "thornbush",
        "vegetation",
        "a dense thorny bush with sharp tangled branches, low-poly game asset",
    ),
    (
        "beast_wolf",
        "creatures",
        "a lean feral wolf-like beast with matted fur and glowing eyes, "
        "biped-compatible low-poly game creature",
    ),
]

ASSET_SETS = {
    "forest_of_beasts": FOREST_OF_BEASTS_ASSETS,
}


def load_api_key() -> str:
    key = os.environ.get("MESHY_API_KEY")
    if key:
        return key
    env_path = os.path.join(PROJECT_ROOT, ".env")
    if os.path.exists(env_path):
        with open(env_path) as f:
            for line in f:
                line = line.strip()
                if line.startswith("MESHY_API_KEY="):
                    key = line.split("=", 1)[1].strip()
                    if key:
                        return key
    sys.exit(
        "MESHY_API_KEY not set. Add it to the project-root .env file "
        "(MESHY_API_KEY=your_key) or export it in your shell."
    )


def _headers(api_key: str) -> dict:
    return {"Authorization": f"Bearer {api_key}"}


def submit_preview(api_key: str, prompt: str) -> str:
    resp = requests.post(
        API_BASE,
        headers=_headers(api_key),
        json={"mode": "preview", "prompt": prompt, "ai_model": "latest"},
        timeout=30,
    )
    resp.raise_for_status()
    return resp.json()["result"]


def submit_refine(api_key: str, preview_task_id: str, texture_prompt: str) -> str:
    resp = requests.post(
        API_BASE,
        headers=_headers(api_key),
        json={
            "mode": "refine",
            "preview_task_id": preview_task_id,
            "texture_prompt": texture_prompt,
            "enable_pbr": True,
        },
        timeout=30,
    )
    resp.raise_for_status()
    return resp.json()["result"]


def poll_task(api_key: str, task_id: str) -> dict:
    deadline = time.time() + POLL_TIMEOUT_SECONDS
    while time.time() < deadline:
        resp = requests.get(f"{API_BASE}/{task_id}", headers=_headers(api_key), timeout=30)
        resp.raise_for_status()
        task = resp.json()
        status = task["status"]
        if status == "SUCCEEDED":
            return task
        if status in ("FAILED", "CANCELED"):
            raise RuntimeError(f"Task {task_id} ended with status {status}: {task.get('task_error')}")
        print(f"    [{status}] progress={task.get('progress', 0)}%")
        time.sleep(POLL_INTERVAL_SECONDS)
    raise TimeoutError(f"Task {task_id} did not finish within {POLL_TIMEOUT_SECONDS}s")


def download(url: str, dest_path: str) -> None:
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    resp = requests.get(url, timeout=60)
    resp.raise_for_status()
    with open(dest_path, "wb") as f:
        f.write(resp.content)


def generate_asset(api_key: str, name: str, category: str, prompt: str) -> None:
    dest_path = os.path.join(PROJECT_ROOT, "assets", "models", category, name, f"{name}.glb")
    print(f"\n[meshy] {name}: submitting preview...")
    preview_id = submit_preview(api_key, prompt + STYLE_SUFFIX)
    preview_task = poll_task(api_key, preview_id)
    print(f"[meshy] {name}: preview done, submitting refine...")
    refine_id = submit_refine(api_key, preview_task["id"], TEXTURE_STYLE_SUFFIX)
    refine_task = poll_task(api_key, refine_id)
    glb_url = refine_task["model_urls"]["glb"]
    print(f"[meshy] {name}: downloading -> {dest_path}")
    download(glb_url, dest_path)
    print(f"[meshy] {name}: done ({refine_task.get('consumed_credits', '?')} credits)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--set", default="forest_of_beasts", choices=sorted(ASSET_SETS))
    parser.add_argument("--only", help="comma-separated asset names to restrict to")
    parser.add_argument("--list", action="store_true", help="print planned assets and exit")
    parser.add_argument("--yes", action="store_true", help="actually call the Meshy API (spends credits)")
    args = parser.parse_args()

    assets = ASSET_SETS[args.set]
    if args.only:
        wanted = set(args.only.split(","))
        assets = [a for a in assets if a[0] in wanted]

    print(f"Planned assets for '{args.set}':")
    for name, category, prompt in assets:
        print(f"  - {name} ({category}): {prompt}")

    if args.list or not args.yes:
        print("\nDry run — pass --yes to actually generate (this spends Meshy credits).")
        return

    api_key = load_api_key()
    for name, category, prompt in assets:
        generate_asset(api_key, name, category, prompt)


if __name__ == "__main__":
    main()
