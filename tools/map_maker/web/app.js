// Benjamin's Tears — Map Maker
// Vanilla JS, no build step. Paints a structured JSON model that a small
// local Python server persists to disk (tools/map_maker/exports/current_map.json)
// so it can be read and turned into Godot scene/terrain code.

(() => {
  "use strict";

  const canvas = document.getElementById("map-canvas");
  const ctx = canvas.getContext("2d");
  const paletteScroll = document.getElementById("palette-scroll");
  const searchInput = document.getElementById("search");
  const activeLabel = document.getElementById("active-label");
  const coordReadout = document.getElementById("coord-readout");
  const saveStatus = document.getElementById("save-status");
  const zoomLabel = document.getElementById("zoom-label");
  const moveBtn = document.getElementById("tool-move");
  const eraserBtn = document.getElementById("tool-eraser");
  const eraserSizeLabel = document.getElementById("eraser-size-label");
  const undoBtn = document.getElementById("tool-undo");
  const clearBtn = document.getElementById("tool-clear");
  const saveNowBtn = document.getElementById("save-now");
  const gridToggle = document.getElementById("toggle-grid");
  const viewTopdownBtn = document.getElementById("view-topdown");
  const viewIsometricBtn = document.getElementById("view-isometric");

  /** @type {{version:number, grid_size:number, layers:{areas:Object, paths:Array, points:Array}}} */
  let model = {
    version: 1,
    grid_size: 1.0,
    layers: { areas: {}, paths: [], points: [] },
  };

  let manifest = null;
  let elementsById = {}; // id -> {label, color, category, brush}
  let activeItem = null; // {id, label, color, category, brush}
  let moveActive = false;
  let eraserActive = false;
  let eraserSize = 1; // radius in grid cells/meters; 1 = just the cell under the cursor
  const ERASER_MIN = 1;
  const ERASER_MAX = 6;
  let viewMode = "topdown"; // "topdown" | "isometric"

  let pixelsPerUnit = 24;
  let panX = 120;
  let panY = 120;
  const ZOOM_MIN = 4;
  const ZOOM_MAX = 120;

  let isPointerDown = false;
  let isPanning = false;
  let panStart = null;
  let draggingIndex = -1;
  let draggingPathIndex = -1;
  let dragPathLast = null;
  let isMarqueeSelecting = false;
  let marqueeStart = null;
  let marqueeEnd = null;
  let selectionRect = null; // {x0,y0,x1,y1} in world space, or null
  let draggingSelection = false;
  let dragSelectionLast = null;
  let currentRoad = null; // {category, id, points: [[x,y],...]}
  let pendingPos = null;
  let pendingRotation = 0;

  let history = [];
  const HISTORY_LIMIT = 50;
  let saveTimer = null;

  function slugify(name) {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  }

  // ---- Manifest / palette --------------------------------------------------

  fetch("manifest.json")
    .then((r) => r.json())
    .then((m) => {
      manifest = m;
      for (const cat of manifest.categories) {
        for (const item of cat.items) {
          elementsById[item.id] = {
            label: item.label,
            color: item.color,
            category: cat.name,
            brush: cat.brush,
          };
        }
      }
      buildPalette();
      render();
    })
    .catch((err) => {
      activeLabel.textContent = "Failed to load manifest.json";
      console.error(err);
    });

  function buildPalette() {
    paletteScroll.innerHTML = "";
    for (const cat of manifest.categories) {
      const header = document.createElement("div");
      header.className = "category-header";
      header.textContent = cat.name;

      const itemsWrap = document.createElement("div");
      itemsWrap.className = "category-items";

      header.addEventListener("click", () => {
        itemsWrap.style.display = itemsWrap.style.display === "none" ? "flex" : "none";
      });

      for (const item of cat.items) {
        const row = document.createElement("div");
        row.className = "palette-item";
        row.dataset.id = item.id;
        row.dataset.label = item.label.toLowerCase();

        const swatch = document.createElement("span");
        swatch.className = "swatch";
        swatch.style.background = item.color;

        const label = document.createElement("span");
        label.textContent = item.label;

        row.appendChild(swatch);
        row.appendChild(label);
        row.addEventListener("click", () => selectItem(item, cat, row));
        itemsWrap.appendChild(row);
      }

      paletteScroll.appendChild(header);
      paletteScroll.appendChild(itemsWrap);
    }
  }

  function selectItem(item, cat, row) {
    eraserActive = false;
    eraserBtn.classList.remove("active");
    moveActive = false;
    moveBtn.classList.remove("active");
    selectionRect = null;
    document.querySelectorAll(".palette-item.active").forEach((el) => el.classList.remove("active"));
    row.classList.add("active");
    activeItem = { id: item.id, label: item.label, color: item.color, category: cat.name, brush: cat.brush };
    activeLabel.textContent = `${cat.name}: ${item.label}`;
    currentRoad = null;
  }

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    document.querySelectorAll(".category-header").forEach((header) => {
      const itemsWrap = header.nextElementSibling;
      let anyVisible = false;
      itemsWrap.querySelectorAll(".palette-item").forEach((row) => {
        const match = !q || row.dataset.label.includes(q);
        row.style.display = match ? "flex" : "none";
        if (match) anyVisible = true;
      });
      header.style.display = anyVisible ? "block" : "none";
      itemsWrap.style.display = anyVisible ? "flex" : "none";
    });
  });

  // ---- View mode -----------------------------------------------------------

  function setViewMode(mode) {
    viewMode = mode;
    viewTopdownBtn.classList.toggle("active", mode === "topdown");
    viewIsometricBtn.classList.toggle("active", mode === "isometric");
    render();
  }
  viewTopdownBtn.addEventListener("click", () => setViewMode("topdown"));
  viewIsometricBtn.addEventListener("click", () => setViewMode("isometric"));

  // ---- Coordinate conversion -------------------------------------------

  // Isometric uses a classic 2:1 diamond projection. Everything else in the
  // app (painting, hit-testing, undo) works purely in world space and calls
  // through these two functions, so switching view modes doesn't touch any
  // editing logic — only how the same model gets drawn/picked on screen.
  function worldToScreen(wx, wy) {
    if (viewMode === "isometric") {
      const tw = pixelsPerUnit * 2;
      const th = pixelsPerUnit;
      return { x: panX + (wx - wy) * (tw / 2), y: panY + (wx + wy) * (th / 2) };
    }
    return { x: panX + wx * pixelsPerUnit, y: panY + wy * pixelsPerUnit };
  }

  function screenToWorld(sx, sy) {
    if (viewMode === "isometric") {
      const tw = pixelsPerUnit * 2;
      const th = pixelsPerUnit;
      const a = (sx - panX) / (tw / 2);
      const b = (sy - panY) / (th / 2);
      return { x: (a + b) / 2, y: (b - a) / 2 };
    }
    return { x: (sx - panX) / pixelsPerUnit, y: (sy - panY) / pixelsPerUnit };
  }

  function cellKey(worldPos) {
    const gx = Math.floor(worldPos.x / model.grid_size);
    const gy = Math.floor(worldPos.y / model.grid_size);
    return `${gx},${gy}`;
  }

  // ---- History ---------------------------------------------------------

  function pushHistory() {
    history.push(JSON.stringify(model));
    if (history.length > HISTORY_LIMIT) history.shift();
  }

  function undo() {
    if (history.length === 0) return;
    model = JSON.parse(history.pop());
    render();
    scheduleSave();
  }

  // ---- Editing ops -------------------------------------------------------

  function paintAt(worldPos) {
    const slug = slugify(activeItem.category);
    if (!model.layers.areas[slug]) model.layers.areas[slug] = {};
    model.layers.areas[slug][cellKey(worldPos)] = activeItem.id;
  }

  function eraserReach() {
    return Math.max(0.6, (eraserSize - 1) * model.grid_size + 0.6);
  }

  function eraseAt(worldPos) {
    const gs = model.grid_size;
    const centerGx = Math.floor(worldPos.x / gs);
    const centerGy = Math.floor(worldPos.y / gs);
    const r = eraserSize - 1;
    let changed = false;

    for (let dgx = -r; dgx <= r; dgx++) {
      for (let dgy = -r; dgy <= r; dgy++) {
        if (Math.hypot(dgx, dgy) > r + 0.01) continue;
        const key = `${centerGx + dgx},${centerGy + dgy}`;
        for (const slug in model.layers.areas) {
          if (key in model.layers.areas[slug]) {
            delete model.layers.areas[slug][key];
            changed = true;
          }
        }
      }
    }

    const reach = eraserReach();
    const pointIdxs = [];
    model.layers.points.forEach((pt, idx) => {
      if (Math.hypot(pt.x - worldPos.x, pt.y - worldPos.y) <= reach) pointIdxs.push(idx);
    });
    pointIdxs
      .sort((a, b) => b - a)
      .forEach((idx) => model.layers.points.splice(idx, 1));
    if (pointIdxs.length) changed = true;

    const pathIdxs = [];
    model.layers.paths.forEach((path, idx) => {
      for (let i = 0; i < path.points.length - 1; i++) {
        if (pointToSegmentDist(worldPos, path.points[i], path.points[i + 1]) <= reach) {
          pathIdxs.push(idx);
          break;
        }
      }
    });
    pathIdxs
      .sort((a, b) => b - a)
      .forEach((idx) => model.layers.paths.splice(idx, 1));
    if (pathIdxs.length) changed = true;

    return changed;
  }

  function findNearestPointIndex(pos, maxDist) {
    let best = -1;
    let bestDist = maxDist;
    model.layers.points.forEach((pt, idx) => {
      const d = Math.hypot(pt.x - pos.x, pt.y - pos.y);
      if (d <= bestDist) {
        bestDist = d;
        best = idx;
      }
    });
    return best;
  }

  function pointToSegmentDist(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(p.x - a[0], p.y - a[1]);
    let t = ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const px = a[0] + t * dx;
    const py = a[1] + t * dy;
    return Math.hypot(p.x - px, p.y - py);
  }

  function findNearestPathIndex(pos, maxDist) {
    let best = -1;
    let bestDist = maxDist;
    model.layers.paths.forEach((path, idx) => {
      for (let i = 0; i < path.points.length - 1; i++) {
        const d = pointToSegmentDist(pos, path.points[i], path.points[i + 1]);
        if (d <= bestDist) {
          bestDist = d;
          best = idx;
        }
      }
    });
    return best;
  }

  // Everything a marquee rectangle currently covers: points whose position
  // falls inside it, paths with at least one vertex inside it, and terrain
  // cells inside it. Recomputed fresh each time rather than cached, since
  // nothing else should move between selecting and deleting.
  function getSelectionContents(rect) {
    const x0 = Math.min(rect.x0, rect.x1);
    const x1 = Math.max(rect.x0, rect.x1);
    const y0 = Math.min(rect.y0, rect.y1);
    const y1 = Math.max(rect.y0, rect.y1);

    const pointIndices = [];
    model.layers.points.forEach((pt, idx) => {
      if (pt.x >= x0 && pt.x <= x1 && pt.y >= y0 && pt.y <= y1) pointIndices.push(idx);
    });

    const pathIndices = [];
    model.layers.paths.forEach((path, idx) => {
      const touches = path.points.some(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
      if (touches) pathIndices.push(idx);
    });

    const gs = model.grid_size;
    const gx0 = Math.floor(x0 / gs);
    const gx1 = Math.floor(x1 / gs);
    const gy0 = Math.floor(y0 / gs);
    const gy1 = Math.floor(y1 / gs);
    const cellKeys = [];
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const key = `${gx},${gy}`;
        for (const slug in model.layers.areas) {
          if (key in model.layers.areas[slug]) {
            cellKeys.push(key);
            break;
          }
        }
      }
    }

    return { pointIndices, pathIndices, cellKeys };
  }

  function deleteSelection() {
    if (!selectionRect) return;
    const { pointIndices, pathIndices, cellKeys } = getSelectionContents(selectionRect);
    if (pointIndices.length === 0 && pathIndices.length === 0 && cellKeys.length === 0) {
      selectionRect = null;
      render();
      return;
    }
    pushHistory();
    pointIndices
      .sort((a, b) => b - a)
      .forEach((idx) => model.layers.points.splice(idx, 1));
    pathIndices
      .sort((a, b) => b - a)
      .forEach((idx) => model.layers.paths.splice(idx, 1));
    for (const slug in model.layers.areas) {
      for (const key of cellKeys) delete model.layers.areas[slug][key];
    }
    selectionRect = null;
    scheduleSave();
    render();
  }

  function finalizeRoad() {
    if (currentRoad && currentRoad.points.length >= 2) {
      pushHistory();
      model.layers.paths.push({
        category: currentRoad.category,
        type: currentRoad.id,
        points: currentRoad.points,
      });
      scheduleSave();
    }
    currentRoad = null;
    render();
  }

  // ---- Pointer interaction ------------------------------------------------

  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const worldPos = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    pushHistory();
    const changed = (() => {
      const pIdx = findNearestPointIndex(worldPos, 0.6);
      if (pIdx !== -1) {
        model.layers.points.splice(pIdx, 1);
        return true;
      }
      const rIdx = findNearestPathIndex(worldPos, 0.6);
      if (rIdx !== -1) {
        model.layers.paths.splice(rIdx, 1);
        return true;
      }
      return false;
    })();
    if (changed) {
      scheduleSave();
      render();
    } else {
      history.pop();
    }
  });

  canvas.addEventListener("pointerdown", (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldPos = screenToWorld(sx, sy);

    if (e.button === 1) {
      isPanning = true;
      panStart = { sx, sy, panX, panY };
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;

    if (eraserActive) {
      pushHistory();
      isPointerDown = true;
      if (!eraseAt(worldPos)) history.pop();
      render();
      return;
    }

    if (moveActive || !activeItem) {
      // Clicking directly on something that's already selected drags the
      // whole selection together, not just the one element under the
      // cursor — matches Lorien's SelectionTool (click a selected stroke to
      // move the group; click elsewhere starts a fresh selection instead).
      if (selectionRect) {
        const sel = getSelectionContents(selectionRect);
        const onSelectedPoint = sel.pointIndices.some((i) => {
          const pt = model.layers.points[i];
          return Math.hypot(pt.x - worldPos.x, pt.y - worldPos.y) <= 0.5;
        });
        const onSelectedPath =
          !onSelectedPoint &&
          sel.pathIndices.some((i) => {
            const path = model.layers.paths[i];
            for (let j = 0; j < path.points.length - 1; j++) {
              if (pointToSegmentDist(worldPos, path.points[j], path.points[j + 1]) <= 0.6) return true;
            }
            return false;
          });
        if (onSelectedPoint || onSelectedPath) {
          pushHistory();
          draggingSelection = true;
          dragSelectionLast = worldPos;
          render();
          return;
        }
      }

      // Move tool (or nothing selected): click-drag an existing element to
      // move it instead of painting/placing. Points win over paths when both
      // are near the click, since a placed object is usually the more
      // precise target. activeItem/currentRoad are left untouched so turning
      // Move back off resumes exactly where the previous tool left off.
      const idx = findNearestPointIndex(worldPos, 0.5);
      if (idx !== -1) {
        pushHistory();
        draggingIndex = idx;
        selectionRect = null;
        render();
        return;
      }
      const pIdx = findNearestPathIndex(worldPos, 0.6);
      if (pIdx !== -1) {
        pushHistory();
        draggingPathIndex = pIdx;
        dragPathLast = worldPos;
        selectionRect = null;
        return;
      }
      // Empty space: drag a marquee box to select multiple elements at once.
      isMarqueeSelecting = true;
      marqueeStart = worldPos;
      marqueeEnd = worldPos;
      selectionRect = null;
      render();
      return;
    }

    if (activeItem.brush === "area") {
      pushHistory();
      isPointerDown = true;
      paintAt(worldPos);
      scheduleSave();
      render();
    } else if (activeItem.brush === "point") {
      const idx = findNearestPointIndex(worldPos, 0.5);
      if (idx !== -1) {
        pushHistory();
        draggingIndex = idx;
      } else {
        pushHistory();
        model.layers.points.push({
          category: activeItem.category,
          type: activeItem.id,
          x: worldPos.x,
          y: worldPos.y,
          rotation: pendingRotation,
        });
        scheduleSave();
      }
      render();
    } else if (activeItem.brush === "path") {
      // Pencil tool: draw freehand by dragging, like painting a stroke — no
      // more click-a-point-at-a-time. finalizeRoad() (on release) is what
      // actually snapshots history, since nothing in `model` changes yet.
      isPointerDown = true;
      currentRoad = { category: activeItem.category, id: activeItem.id, points: [[worldPos.x, worldPos.y]] };
      render();
    }
  });

  window.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldPos = screenToWorld(sx, sy);
    coordReadout.textContent = `${worldPos.x.toFixed(1)}, ${worldPos.y.toFixed(1)}`;

    if (isPanning && panStart) {
      panX = panStart.panX + (sx - panStart.sx);
      panY = panStart.panY + (sy - panStart.sy);
      render();
      return;
    }

    if (isMarqueeSelecting) {
      marqueeEnd = worldPos;
      render();
      return;
    }

    if (isPointerDown && eraserActive) {
      eraseAt(worldPos);
      render();
      return;
    }
    if (isPointerDown && activeItem && activeItem.brush === "area") {
      paintAt(worldPos);
      scheduleSave();
      render();
      return;
    }
    if (draggingIndex !== -1) {
      model.layers.points[draggingIndex].x = worldPos.x;
      model.layers.points[draggingIndex].y = worldPos.y;
      render();
      return;
    }
    if (draggingPathIndex !== -1 && dragPathLast) {
      const dx = worldPos.x - dragPathLast.x;
      const dy = worldPos.y - dragPathLast.y;
      const path = model.layers.paths[draggingPathIndex];
      path.points = path.points.map(([x, y]) => [x + dx, y + dy]);
      dragPathLast = worldPos;
      render();
      return;
    }
    if (draggingSelection && dragSelectionLast && selectionRect) {
      const dx = worldPos.x - dragSelectionLast.x;
      const dy = worldPos.y - dragSelectionLast.y;
      const sel = getSelectionContents(selectionRect);
      sel.pointIndices.forEach((idx) => {
        model.layers.points[idx].x += dx;
        model.layers.points[idx].y += dy;
      });
      sel.pathIndices.forEach((idx) => {
        const path = model.layers.paths[idx];
        path.points = path.points.map(([x, y]) => [x + dx, y + dy]);
      });
      // Shift the selection rectangle by the same delta so it keeps
      // enclosing the moved elements — re-deriving contents next frame
      // still finds the same set instead of "losing" them mid-drag.
      selectionRect.x0 += dx;
      selectionRect.x1 += dx;
      selectionRect.y0 += dy;
      selectionRect.y1 += dy;
      dragSelectionLast = worldPos;
      render();
      return;
    }
    if (isPointerDown && currentRoad) {
      // Pencil sampling (distance-or-angle filter, same idea as Lorien's
      // BrushStrokeOptimizer): normally wait until we've moved far enough
      // from the last kept point, but keep a point early anyway if the
      // direction changed sharply — otherwise a fast corner gets rounded
      // off into a smooth curve instead of staying a corner.
      const pts = currentRoad.points;
      const last = pts[pts.length - 1];
      const dist = Math.hypot(worldPos.x - last[0], worldPos.y - last[1]);
      let shouldAdd = dist >= 0.35;
      if (!shouldAdd && dist >= 0.05 && pts.length >= 2) {
        const prev = pts[pts.length - 2];
        const prevAngle = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
        const newAngle = Math.atan2(worldPos.y - last[1], worldPos.x - last[0]);
        let angleDiff = Math.abs(newAngle - prevAngle);
        if (angleDiff > Math.PI) angleDiff = Math.PI * 2 - angleDiff;
        shouldAdd = angleDiff > (20 * Math.PI) / 180;
      }
      if (shouldAdd) {
        pts.push([worldPos.x, worldPos.y]);
        render();
      }
      return;
    }
    if (eraserActive || (activeItem && activeItem.brush === "point")) {
      pendingPos = worldPos;
      render();
    }
  });

  window.addEventListener("pointerup", () => {
    if (isPanning) {
      isPanning = false;
      panStart = null;
      return;
    }
    if (isMarqueeSelecting) {
      isMarqueeSelecting = false;
      const dx = marqueeEnd.x - marqueeStart.x;
      const dy = marqueeEnd.y - marqueeStart.y;
      // Ignore accidental micro-drags (effectively a click on empty space).
      selectionRect =
        Math.hypot(dx, dy) > 0.3
          ? {
              x0: Math.min(marqueeStart.x, marqueeEnd.x),
              y0: Math.min(marqueeStart.y, marqueeEnd.y),
              x1: Math.max(marqueeStart.x, marqueeEnd.x),
              y1: Math.max(marqueeStart.y, marqueeEnd.y),
            }
          : null;
      marqueeStart = null;
      marqueeEnd = null;
      render();
      return;
    }
    if (isPointerDown) {
      isPointerDown = false;
      if (currentRoad) {
        finalizeRoad();
      } else {
        scheduleSave();
      }
    }
    if (draggingIndex !== -1) {
      draggingIndex = -1;
      scheduleSave();
    }
    if (draggingPathIndex !== -1) {
      draggingPathIndex = -1;
      dragPathLast = null;
      scheduleSave();
    }
    if (draggingSelection) {
      draggingSelection = false;
      dragSelectionLast = null;
      scheduleSave();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.target === searchInput) return; // typing a filter, not issuing a shortcut

    if (e.key === "Escape") {
      currentRoad = null;
      isMarqueeSelecting = false;
      selectionRect = null;
      render();
    } else if (e.key === "Enter") {
      finalizeRoad();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      if (selectionRect) {
        e.preventDefault();
        deleteSelection();
      }
    } else if (e.key === "[") {
      pendingRotation = (pendingRotation - 15 + 360) % 360;
      render();
    } else if (e.key === "]") {
      pendingRotation = (pendingRotation + 15) % 360;
      render();
    } else if (e.key === "x" || e.key === "X") {
      toggleEraser();
    } else if (e.key === "v" || e.key === "V") {
      toggleMove();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
    }
  });

  function toggleEraser() {
    eraserActive = !eraserActive;
    eraserBtn.classList.toggle("active", eraserActive);
    if (eraserActive) {
      moveActive = false;
      moveBtn.classList.remove("active");
      selectionRect = null;
    }
    currentRoad = null;
  }

  function toggleMove() {
    // Deliberately does NOT touch activeItem or currentRoad: turning Move
    // back off should resume exactly the tool/in-progress road you had.
    moveActive = !moveActive;
    moveBtn.classList.toggle("active", moveActive);
    if (moveActive) {
      eraserActive = false;
      eraserBtn.classList.remove("active");
    } else {
      selectionRect = null;
    }
  }

  eraserBtn.addEventListener("click", toggleEraser);
  moveBtn.addEventListener("click", toggleMove);
  undoBtn.addEventListener("click", undo);

  document.getElementById("eraser-size-down").addEventListener("click", () => {
    eraserSize = Math.max(ERASER_MIN, eraserSize - 1);
    eraserSizeLabel.textContent = `Size ${eraserSize}`;
    render();
  });
  document.getElementById("eraser-size-up").addEventListener("click", () => {
    eraserSize = Math.min(ERASER_MAX, eraserSize + 1);
    eraserSizeLabel.textContent = `Size ${eraserSize}`;
    render();
  });

  clearBtn.addEventListener("click", () => {
    const empty =
      Object.keys(model.layers.areas).length === 0 &&
      model.layers.paths.length === 0 &&
      model.layers.points.length === 0;
    if (empty) return;
    if (!window.confirm("Clear the entire map? You can Undo (Ctrl+Z) right after if this was a mistake.")) {
      return;
    }
    pushHistory();
    model.layers = { areas: {}, paths: [], points: [] };
    scheduleSave();
    render();
  });

  document.getElementById("zoom-in").addEventListener("click", () => {
    pixelsPerUnit = Math.min(ZOOM_MAX, Math.round(pixelsPerUnit * 1.25));
    zoomLabel.textContent = `${pixelsPerUnit} px/m`;
    render();
  });
  document.getElementById("zoom-out").addEventListener("click", () => {
    pixelsPerUnit = Math.max(ZOOM_MIN, Math.round(pixelsPerUnit / 1.25));
    zoomLabel.textContent = `${pixelsPerUnit} px/m`;
    render();
  });
  gridToggle.addEventListener("change", render);

  // Cmd/Ctrl + scroll wheel: zoom in/out centered on the cursor, so the point
  // under the mouse stays put instead of the view drifting while zooming.
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!e.metaKey && !e.ctrlKey) return;
      e.preventDefault();

      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const worldBefore = screenToWorld(sx, sy);

      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      pixelsPerUnit = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pixelsPerUnit * factor));
      zoomLabel.textContent = `${Math.round(pixelsPerUnit)} px/m`;

      panX = 0;
      panY = 0;
      const screenAtOrigin = worldToScreen(worldBefore.x, worldBefore.y);
      panX = sx - screenAtOrigin.x;
      panY = sy - screenAtOrigin.y;

      render();
    },
    { passive: false }
  );

  // ---- Save / load --------------------------------------------------------

  function scheduleSave() {
    saveStatus.textContent = "Unsaved changes...";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(doSave, 600);
  }

  function doSave() {
    fetch("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(model),
    })
      .then((r) => {
        if (!r.ok) throw new Error("save failed");
        saveStatus.textContent = `Saved ${new Date().toLocaleTimeString()}`;
      })
      .catch(() => {
        saveStatus.textContent = "Save failed (is the server running?)";
      });
  }

  saveNowBtn.addEventListener("click", () => {
    clearTimeout(saveTimer);
    doSave();
  });

  fetch("/api/load")
    .then((r) => r.json())
    .then((data) => {
      if (data && data.layers) {
        model = data;
        saveStatus.textContent = "Loaded existing map";
      } else {
        saveStatus.textContent = "New map";
      }
      render();
    })
    .catch(() => {
      saveStatus.textContent = "New map (load failed)";
    });

  // ---- Drawing primitives / procedural icons ------------------------------

  function shade(hex, amount) {
    const num = parseInt(hex.replace("#", ""), 16);
    let r = (num >> 16) + amount;
    let g = ((num >> 8) & 0xff) + amount;
    let b = (num & 0xff) + amount;
    r = Math.min(255, Math.max(0, r));
    g = Math.min(255, Math.max(0, g));
    b = Math.min(255, Math.max(0, b));
    return `rgb(${r},${g},${b})`;
  }

  // Frosted-glass fill: translucent tinted fill, soft drop shadow, thin light
  // rim stroke. Assumes a path has already been built on ctx (moveTo/lineTo/
  // arc/etc.) — this just fills and strokes it with the glass treatment.
  function withAlpha(hex, alpha) {
    const num = parseInt(hex.replace("#", ""), 16);
    const r = (num >> 16) & 0xff;
    const g = (num >> 8) & 0xff;
    const b = num & 0xff;
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function applyGlassFill(color) {
    ctx.shadowColor = "rgba(6,10,16,0.35)";
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = withAlpha(color, 0.6);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = "rgba(235,242,248,0.4)";
    ctx.stroke();
  }

  function fillRect(x, y, w, h, color) {
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    applyGlassFill(color);
  }

  function fillTriangle(x1, y1, x2, y2, x3, y3, color) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.closePath();
    applyGlassFill(color);
  }

  function fillCircle(x, y, r, color) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    applyGlassFill(color);
  }

  // Each icon is drawn in local space, origin (0,0) at the object's ground
  // anchor, "s" is roughly one grid unit in screen pixels. Negative y = up.
  // Anything not listed here falls back to a plain colored/rotation dot, so
  // new manifest entries always render even before an icon is written.
  const ICONS = {
    church(s, color) {
      fillRect(-0.35 * s, -0.9 * s, 0.7 * s, 0.9 * s, color);
      fillTriangle(-0.42 * s, -0.9 * s, 0.42 * s, -0.9 * s, 0, -1.3 * s, shade(color, -25));
      fillRect(-0.06 * s, -1.6 * s, 0.12 * s, 0.35 * s, shade(color, -15));
      ctx.strokeStyle = "#f0ead8";
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.beginPath();
      ctx.moveTo(0, -1.78 * s);
      ctx.lineTo(0, -1.6 * s);
      ctx.moveTo(-0.06 * s, -1.69 * s);
      ctx.lineTo(0.06 * s, -1.69 * s);
      ctx.stroke();
      fillRect(-0.1 * s, -0.35 * s, 0.2 * s, 0.35 * s, "#2a1f16");
    },
    house_narrow(s, color) {
      fillRect(-0.28 * s, -0.75 * s, 0.56 * s, 0.75 * s, color);
      fillTriangle(-0.34 * s, -0.75 * s, 0.34 * s, -0.75 * s, 0, -1.15 * s, shade(color, -25));
      fillRect(-0.08 * s, -0.35 * s, 0.16 * s, 0.35 * s, "#2a1f16");
      fillRect(0.08 * s, -0.55 * s, 0.13 * s, 0.13 * s, "#cfe0ea");
    },
    house_commercial(s, color) {
      fillRect(-0.55 * s, -0.6 * s, 1.1 * s, 0.6 * s, color);
      fillRect(-0.6 * s, -0.7 * s, 1.2 * s, 0.12 * s, shade(color, -25));
      fillRect(-0.1 * s, -0.35 * s, 0.2 * s, 0.35 * s, "#2a1f16");
      fillRect(-0.42 * s, -0.5 * s, 0.16 * s, 0.16 * s, "#cfe0ea");
      fillRect(0.26 * s, -0.5 * s, 0.16 * s, 0.16 * s, "#cfe0ea");
    },
    house_squat(s, color) {
      fillRect(-0.5 * s, -0.45 * s, 1.0 * s, 0.45 * s, color);
      fillTriangle(-0.58 * s, -0.45 * s, 0.58 * s, -0.45 * s, 0, -0.75 * s, shade(color, -25));
      fillRect(-0.09 * s, -0.25 * s, 0.18 * s, 0.25 * s, "#2a1f16");
    },
    generic_building(s, color) {
      fillRect(-0.4 * s, -0.6 * s, 0.8 * s, 0.6 * s, color);
      fillRect(-0.42 * s, -0.66 * s, 0.84 * s, 0.08 * s, shade(color, -25));
    },
    street_lamp(s, color) {
      ctx.strokeStyle = "#555";
      ctx.lineWidth = Math.max(1, s * 0.06);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -0.9 * s);
      ctx.stroke();
      fillCircle(0, -1.0 * s, 0.14 * s, color);
    },
    tree(s, color) {
      fillRect(-0.05 * s, -0.4 * s, 0.1 * s, 0.4 * s, "#5a3a1a");
      fillCircle(-0.18 * s, -0.42 * s, 0.22 * s, shade(color, -10));
      fillCircle(0.18 * s, -0.42 * s, 0.22 * s, shade(color, -10));
      fillCircle(0, -0.58 * s, 0.32 * s, color);
    },
    rock(s, color) {
      ctx.beginPath();
      ctx.moveTo(-0.3 * s, 0);
      ctx.lineTo(-0.32 * s, -0.2 * s);
      ctx.lineTo(-0.1 * s, -0.35 * s);
      ctx.lineTo(0.15 * s, -0.3 * s);
      ctx.lineTo(0.32 * s, -0.1 * s);
      ctx.lineTo(0.2 * s, 0);
      ctx.closePath();
      applyGlassFill(color);
    },
    bench(s, color) {
      fillRect(-0.35 * s, -0.42 * s, 0.06 * s, 0.2 * s, color);
      fillRect(0.29 * s, -0.42 * s, 0.06 * s, 0.2 * s, color);
      fillRect(-0.35 * s, -0.42 * s, 0.7 * s, 0.06 * s, color);
      fillRect(-0.35 * s, -0.22 * s, 0.7 * s, 0.08 * s, color);
      fillRect(-0.3 * s, -0.14 * s, 0.06 * s, 0.14 * s, color);
      fillRect(0.24 * s, -0.14 * s, 0.06 * s, 0.14 * s, color);
    },
    market_stall(s, color) {
      fillRect(-0.34 * s, -0.55 * s, 0.05 * s, 0.55 * s, "#5a4a3a");
      fillRect(0.29 * s, -0.55 * s, 0.05 * s, 0.55 * s, "#5a4a3a");
      fillTriangle(-0.4 * s, -0.55 * s, 0.4 * s, -0.55 * s, 0, -0.85 * s, color);
      fillRect(-0.35 * s, -0.55 * s, 0.7 * s, 0.1 * s, shade(color, -15));
      fillRect(-0.3 * s, -0.3 * s, 0.6 * s, 0.3 * s, "#8a6a4a");
    },
    well(s, color) {
      fillRect(-0.3 * s, -0.5 * s, 0.04 * s, 0.45 * s, "#5a4a3a");
      fillRect(0.26 * s, -0.5 * s, 0.04 * s, 0.45 * s, "#5a4a3a");
      fillTriangle(-0.35 * s, -0.5 * s, 0.35 * s, -0.5 * s, 0, -0.75 * s, "#7a5a3a");
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, s * 0.09);
      ctx.beginPath();
      ctx.ellipse(0, -0.05 * s, 0.28 * s, 0.12 * s, 0, 0, Math.PI * 2);
      ctx.stroke();
    },
    ruins_pillar(s, color) {
      ctx.beginPath();
      ctx.moveTo(-0.18 * s, 0);
      ctx.lineTo(-0.18 * s, -0.7 * s);
      ctx.lineTo(-0.05 * s, -0.85 * s);
      ctx.lineTo(0.1 * s, -0.65 * s);
      ctx.lineTo(0.18 * s, -0.75 * s);
      ctx.lineTo(0.18 * s, 0);
      ctx.closePath();
      applyGlassFill(color);
    },
    campfire(s, color) {
      ctx.strokeStyle = "#5a3a1a";
      ctx.lineWidth = Math.max(1, s * 0.07);
      ctx.beginPath();
      ctx.moveTo(-0.2 * s, 0);
      ctx.lineTo(0.2 * s, -0.2 * s);
      ctx.moveTo(0.2 * s, 0);
      ctx.lineTo(-0.2 * s, -0.2 * s);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -0.55 * s);
      ctx.quadraticCurveTo(0.15 * s, -0.35 * s, 0.08 * s, -0.15 * s);
      ctx.quadraticCurveTo(0, -0.05 * s, -0.08 * s, -0.15 * s);
      ctx.quadraticCurveTo(-0.15 * s, -0.35 * s, 0, -0.55 * s);
      ctx.closePath();
      applyGlassFill(color);
    },
    statue(s, color) {
      fillRect(-0.25 * s, -0.15 * s, 0.5 * s, 0.15 * s, "#8a8a8a");
      fillRect(-0.08 * s, -0.55 * s, 0.16 * s, 0.4 * s, color);
      fillCircle(0, -0.65 * s, 0.11 * s, color);
    },
    fence_post(s, color) {
      fillRect(-0.05 * s, -0.4 * s, 0.1 * s, 0.4 * s, color);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.beginPath();
      ctx.moveTo(-0.35 * s, -0.25 * s);
      ctx.lineTo(0.35 * s, -0.25 * s);
      ctx.stroke();
    },
    spawn_point(s, color) {
      fillCircle(0, -0.7 * s, 0.12 * s, color);
      fillTriangle(-0.2 * s, -0.6 * s, 0.2 * s, -0.6 * s, 0, -0.2 * s, color);
    },
    safe_area(s, color) {
      ctx.beginPath();
      ctx.moveTo(0, -0.7 * s);
      ctx.lineTo(0.25 * s, -0.55 * s);
      ctx.lineTo(0.25 * s, -0.15 * s);
      ctx.lineTo(0, 0.05 * s);
      ctx.lineTo(-0.25 * s, -0.15 * s);
      ctx.lineTo(-0.25 * s, -0.55 * s);
      ctx.closePath();
      applyGlassFill(color);
    },
    npc_spot(s, color) {
      fillCircle(0, -0.55 * s, 0.13 * s, color);
      ctx.beginPath();
      ctx.moveTo(-0.16 * s, 0);
      ctx.quadraticCurveTo(-0.2 * s, -0.35 * s, 0, -0.4 * s);
      ctx.quadraticCurveTo(0.2 * s, -0.35 * s, 0.16 * s, 0);
      ctx.closePath();
      applyGlassFill(color);
    },
    story_beat_marker(s, color) {
      fillRect(-0.15 * s, -0.55 * s, 0.3 * s, 0.4 * s, color);
      ctx.fillStyle = "#2a2a2a";
      ctx.fillRect(-0.025 * s, -0.48 * s, 0.05 * s, 0.2 * s);
      ctx.fillRect(-0.025 * s, -0.22 * s, 0.05 * s, 0.06 * s);
    },
    zone_label(s, color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, s * 0.08);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -0.6 * s);
      ctx.stroke();
      fillTriangle(0, -0.6 * s, 0.3 * s, -0.5 * s, 0, -0.4 * s, color);
    },
  };

  function drawIcon(typeId, color, s, rotationRad) {
    const icon = ICONS[typeId];
    ctx.save();
    ctx.rotate(rotationRad);
    if (icon) {
      icon(s, color);
    } else {
      const r = Math.max(3, s * 0.32);
      fillCircle(0, 0, r, color);
      ctx.strokeStyle = "rgba(235,242,248,0.5)";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -r * 1.6);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---- Deterministic per-cell texture (so accents don't flicker) --------

  function hash2(a, b) {
    let h = (a * 374761393 + b * 668265263) ^ (a * 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = (h ^ (h >>> 16)) >>> 0;
    return h;
  }
  function rand2(a, b, salt) {
    return (hash2(a * 3 + salt, b * 7 + salt) % 1000) / 1000;
  }

  function drawTerrainTexture(itemId, cx, cy, sizePx, gx, gy) {
    switch (itemId) {
      case "grass":
      case "forest_floor": {
        ctx.strokeStyle = itemId === "grass" ? "rgba(20,60,10,0.5)" : "rgba(10,30,10,0.6)";
        ctx.lineWidth = 1;
        for (let i = 0; i < 3; i++) {
          const ox = (rand2(gx, gy, i) - 0.5) * sizePx * 0.6;
          const oy = (rand2(gx, gy, i + 10) - 0.5) * sizePx * 0.6;
          ctx.beginPath();
          ctx.moveTo(cx + ox, cy + oy + 4);
          ctx.lineTo(cx + ox, cy + oy - 4);
          ctx.stroke();
        }
        break;
      }
      case "sand": {
        ctx.fillStyle = "rgba(255,255,255,0.18)";
        for (let i = 0; i < 4; i++) {
          const ox = (rand2(gx, gy, i) - 0.5) * sizePx * 0.7;
          const oy = (rand2(gx, gy, i + 20) - 0.5) * sizePx * 0.7;
          ctx.beginPath();
          ctx.arc(cx + ox, cy + oy, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case "stone_path": {
        ctx.strokeStyle = "rgba(0,0,0,0.25)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - sizePx / 2, cy);
        ctx.lineTo(cx + sizePx / 2, cy);
        ctx.moveTo(cx, cy - sizePx / 2);
        ctx.lineTo(cx, cy + sizePx / 2);
        ctx.stroke();
        break;
      }
      case "drylands": {
        ctx.strokeStyle = "rgba(90,60,20,0.5)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - sizePx * 0.3, cy - sizePx * 0.2);
        ctx.lineTo(cx + sizePx * 0.1, cy + sizePx * 0.1);
        ctx.lineTo(cx + sizePx * 0.3, cy - sizePx * 0.05);
        ctx.stroke();
        break;
      }
      case "wetlands_mud": {
        ctx.fillStyle = "rgba(20,30,15,0.4)";
        ctx.beginPath();
        ctx.ellipse(cx, cy, sizePx * 0.25, sizePx * 0.15, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case "ruins_rubble": {
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        for (let i = 0; i < 2; i++) {
          const ox = (rand2(gx, gy, i + 30) - 0.5) * sizePx * 0.6;
          const oy = (rand2(gx, gy, i + 40) - 0.5) * sizePx * 0.6;
          ctx.fillRect(cx + ox - 2, cy + oy - 2, 4, 4);
        }
        break;
      }
      case "ash": {
        if (rand2(gx, gy, 1) > 0.7) {
          ctx.fillStyle = "rgba(255,120,30,0.6)";
          ctx.beginPath();
          ctx.arc(cx, cy, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case "frost": {
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 1;
        for (let i = 0; i < 3; i++) {
          const a = rand2(gx, gy, i + 70) * Math.PI * 2;
          const ox = (rand2(gx, gy, i) - 0.5) * sizePx * 0.5;
          const oy = (rand2(gx, gy, i + 10) - 0.5) * sizePx * 0.5;
          ctx.beginPath();
          ctx.moveTo(cx + ox - Math.cos(a) * 3, cy + oy - Math.sin(a) * 3);
          ctx.lineTo(cx + ox + Math.cos(a) * 3, cy + oy + Math.sin(a) * 3);
          ctx.stroke();
        }
        break;
      }
      case "dirt": {
        ctx.fillStyle = "rgba(0,0,0,0.15)";
        for (let i = 0; i < 2; i++) {
          const ox = (rand2(gx, gy, i + 50) - 0.5) * sizePx * 0.6;
          const oy = (rand2(gx, gy, i + 60) - 0.5) * sizePx * 0.6;
          ctx.beginPath();
          ctx.arc(cx + ox, cy + oy, 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case "pond":
      case "lake":
      case "river_shallow": {
        ctx.strokeStyle = "rgba(255,255,255,0.3)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - sizePx * 0.3, cy);
        ctx.quadraticCurveTo(cx, cy - sizePx * 0.15, cx + sizePx * 0.3, cy);
        ctx.stroke();
        break;
      }
    }
  }

  // ---- Road / path styling ------------------------------------------------

  function drawPerpendicularTicks(pts, length, spacingPx, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (segLen === 0) continue;
      const dirX = (b.x - a.x) / segLen;
      const dirY = (b.y - a.y) / segLen;
      const nx = -dirY;
      const ny = dirX;
      for (let d = spacingPx; d < segLen; d += spacingPx) {
        const px = a.x + dirX * d;
        const py = a.y + dirY * d;
        ctx.beginPath();
        ctx.moveTo(px - (nx * length) / 2, py - (ny * length) / 2);
        ctx.lineTo(px + (nx * length) / 2, py + (ny * length) / 2);
        ctx.stroke();
      }
    }
  }

  function strokePolyline(pts, color, width, dash) {
    ctx.setLineDash(dash || []);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function drawRoad(worldPoints, type, color) {
    const pts = worldPoints.map(([x, y]) => worldToScreen(x, y));
    const baseWidth = Math.max(2, pixelsPerUnit * (type === "sidewalk" ? 0.35 : 0.6));
    strokePolyline(pts, color, baseWidth);

    if (type === "road_paved") {
      strokePolyline(pts, "rgba(255,255,255,0.6)", Math.max(1, baseWidth * 0.08), [6, 6]);
    } else if (type === "bridge") {
      drawPerpendicularTicks(pts, baseWidth * 1.3, 10, "rgba(0,0,0,0.35)");
    } else if (type === "sidewalk") {
      drawPerpendicularTicks(pts, baseWidth * 1.4, 14, "rgba(0,0,0,0.25)");
    } else if (type === "road_dirt") {
      strokePolyline(pts, "rgba(0,0,0,0.2)", 1);
    }
  }

  // ---- Rendering ----------------------------------------------------------

  function resizeCanvas() {
    // The canvas is a full-bleed background layer; the palette/toolbar/hint
    // float on top of it as separate overlay panels (see style.css), so it
    // always fills the whole window rather than a reduced flex area.
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    render();
  }
  window.addEventListener("resize", resizeCanvas);

  function render() {
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const gs = model.grid_size;
    const topLeft = screenToWorld(0, 0);
    const bottomRight = screenToWorld(w, h);
    const worldMinX = Math.min(topLeft.x, bottomRight.x, screenToWorld(w, 0).x, screenToWorld(0, h).x) - gs;
    const worldMaxX = Math.max(topLeft.x, bottomRight.x, screenToWorld(w, 0).x, screenToWorld(0, h).x) + gs;
    const worldMinY = Math.min(topLeft.y, bottomRight.y, screenToWorld(w, 0).y, screenToWorld(0, h).y) - gs;
    const worldMaxY = Math.max(topLeft.y, bottomRight.y, screenToWorld(w, 0).y, screenToWorld(0, h).y) + gs;

    if (gridToggle.checked && pixelsPerUnit >= 8) {
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      const startX = Math.floor(worldMinX / gs) * gs;
      const startY = Math.floor(worldMinY / gs) * gs;
      for (let x = startX; x <= worldMaxX; x += gs) {
        const p1 = worldToScreen(x, worldMinY);
        const p2 = worldToScreen(x, worldMaxY);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
      for (let y = startY; y <= worldMaxY; y += gs) {
        const p1 = worldToScreen(worldMinX, y);
        const p2 = worldToScreen(worldMaxX, y);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }

    // Area layers (terrain-like categories): ground plane, drawn first.
    for (const slug in model.layers.areas) {
      const bucket = model.layers.areas[slug];
      for (const key in bucket) {
        const [gx, gy] = key.split(",").map(Number);
        const wx = gx * gs;
        const wy = gy * gs;
        if (wx + gs < worldMinX || wx > worldMaxX || wy + gs < worldMinY || wy > worldMaxY) continue;
        const itemId = bucket[key];
        const el = elementsById[itemId];
        const color = el ? el.color : "#444";

        if (viewMode === "isometric") {
          const p0 = worldToScreen(wx, wy);
          const p1 = worldToScreen(wx + gs, wy);
          const p2 = worldToScreen(wx + gs, wy + gs);
          const p3 = worldToScreen(wx, wy + gs);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.lineTo(p3.x, p3.y);
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
        } else {
          const p = worldToScreen(wx, wy);
          ctx.fillStyle = color;
          ctx.fillRect(p.x, p.y, gs * pixelsPerUnit + 1, gs * pixelsPerUnit + 1);
        }

        const center = worldToScreen(wx + gs / 2, wy + gs / 2);
        drawTerrainTexture(itemId, center.x, center.y, gs * pixelsPerUnit, gx, gy);
      }
    }

    // Paths (roads etc.)
    for (const path of model.layers.paths) {
      const el = elementsById[path.type];
      drawRoad(path.points, path.type, el ? el.color : "#888");
    }

    // In-progress road (being drawn right now, pencil-style)
    if (currentRoad) {
      const el = elementsById[currentRoad.id];
      const pts = currentRoad.points.map(([x, y]) => worldToScreen(x, y));
      strokePolyline(
        pts,
        el ? el.color : "#ccc",
        Math.max(2, pixelsPerUnit * 0.6),
        [6, 4]
      );
    }

    // Point objects — depth-sorted in isometric mode so nearer objects draw
    // on top of farther ones (classic painter's algorithm).
    const points = model.layers.points.slice();
    if (viewMode === "isometric") {
      points.sort((a, b) => a.x + a.y - (b.x + b.y));
    }
    const iconSize = pixelsPerUnit;
    points.forEach((pt) => {
      const el = elementsById[pt.type];
      const p = worldToScreen(pt.x, pt.y);
      const color = el ? el.color : "#fff";
      ctx.save();
      ctx.translate(p.x, p.y);
      drawIcon(pt.type, color, iconSize, (pt.rotation || 0) * (Math.PI / 180));
      ctx.restore();

      const label = pt.name || (el && el.label);
      if (pixelsPerUnit >= 14 && label) {
        ctx.fillStyle = "#e8e6e0";
        ctx.font = "10px sans-serif";
        ctx.fillText(label, p.x + iconSize * 0.4 + 3, p.y + 3);
      }
    });

    // Ghost preview for pending point placement
    if (!eraserActive && activeItem && activeItem.brush === "point" && pendingPos && draggingIndex === -1) {
      const p = worldToScreen(pendingPos.x, pendingPos.y);
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.translate(p.x, p.y);
      drawIcon(activeItem.id, activeItem.color, iconSize, pendingRotation * (Math.PI / 180));
      ctx.restore();
    }

    // Eraser size preview: shows the reach of the current eraser size.
    if (eraserActive && pendingPos) {
      const p = worldToScreen(pendingPos.x, pendingPos.y);
      const radiusPx = eraserReach() * pixelsPerUnit;
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, radiusPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Live marquee box + live element highlighting while dragging — you see
    // what will be selected as you sweep over it, not just after releasing
    // (matches Lorien's SelectionTool highlighting strokes during the drag).
    if (isMarqueeSelecting && marqueeStart && marqueeEnd) {
      drawMarqueeRect(marqueeStart, marqueeEnd, false);
      drawSelectionHighlights({
        x0: Math.min(marqueeStart.x, marqueeEnd.x),
        y0: Math.min(marqueeStart.y, marqueeEnd.y),
        x1: Math.max(marqueeStart.x, marqueeEnd.x),
        y1: Math.max(marqueeStart.y, marqueeEnd.y),
      });
    }

    // Finalized selection: the box itself is gone once you let go — only the
    // elements it caught stay highlighted, until Delete/Backspace removes
    // them or Esc/a new tool clears the selection.
    if (selectionRect) {
      drawSelectionHighlights(selectionRect);
    }
  }

  function drawSelectionHighlights(rect) {
    const gs = model.grid_size;
    const sel = getSelectionContents(rect);
    sel.pointIndices.forEach((idx) => {
      const pt = model.layers.points[idx];
      const p = worldToScreen(pt.x, pt.y);
      ctx.strokeStyle = "rgba(147,174,189,0.9)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, pixelsPerUnit * 0.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    });
    sel.pathIndices.forEach((idx) => {
      const path = model.layers.paths[idx];
      const pts = path.points.map(([x, y]) => worldToScreen(x, y));
      ctx.strokeStyle = "rgba(147,174,189,0.9)";
      ctx.lineWidth = Math.max(3, pixelsPerUnit * 0.7);
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.setLineDash([]);
    });
    sel.cellKeys.forEach((key) => {
      const [gx, gy] = key.split(",").map(Number);
      const wx = gx * gs;
      const wy = gy * gs;
      if (viewMode === "isometric") {
        const p0 = worldToScreen(wx, wy);
        const p1 = worldToScreen(wx + gs, wy);
        const p2 = worldToScreen(wx + gs, wy + gs);
        const p3 = worldToScreen(wx, wy + gs);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.lineTo(p3.x, p3.y);
        ctx.closePath();
      } else {
        const p = worldToScreen(wx, wy);
        ctx.beginPath();
        ctx.rect(p.x, p.y, gs * pixelsPerUnit, gs * pixelsPerUnit);
      }
      ctx.fillStyle = "rgba(147,174,189,0.3)";
      ctx.fill();
      ctx.strokeStyle = "rgba(147,174,189,0.8)";
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }

  function drawMarqueeRect(a, b, finalized) {
    const p0 = worldToScreen(a.x, a.y);
    const p1 = worldToScreen(b.x, b.y);
    const x = Math.min(p0.x, p1.x);
    const y = Math.min(p0.y, p1.y);
    const w = Math.abs(p1.x - p0.x);
    const h = Math.abs(p1.y - p0.y);
    ctx.fillStyle = "rgba(147,174,189,0.12)";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = finalized ? "rgba(147,174,189,0.9)" : "rgba(147,174,189,0.6)";
    ctx.lineWidth = 1;
    ctx.setLineDash(finalized ? [5, 4] : [3, 3]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  }

  resizeCanvas();
})();
