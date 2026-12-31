extends CanvasLayer

# Zone data parsed from story/world_sketch.tldr
# Format: [label, tldraw_x, tldraw_y]
const ZONE_DATA := [
	["Forest of Beasts", 689, -1098],
	["Culture of Ice", 1750, -981],
	["The Watchtower I", 2656, -958],
	["Maze I", 4232, -844],
	["Old Guard Posts", 1230, -778],
	["The Crossing", 2702, -678],
	["Maze II", 4225, -615],
	["Town", 817, -610],
	["The Arena", 3282, -556],
	["The Heavens", 4596, -524],
	["Drylands", 470, -512],
	["Church", 1217, -495],
	["The Wall", 2787, -418],
	["Maze III", 4198, -366],
	["Drylands (North)", 270, -360],
	["Beach", 1158, -285],
	["Wetlands", 726, -255],
	["Culture of Fire", 1836, -182],
	["Ruins", 248, -147],
	["The Watchtower II", 2565, -145],
	["Maze IV", 4218, -139],
	["Ruins (South)", 625, -99],
	["Dropoff", 625, 42],
	["Graveyard of Angels", 248, 63],
	["The Lighthouse", 1424, 91],
	["Crater", 469, 157],
]

# Connections between zones (index pairs)
const CONNECTIONS := [
	[0, 4],
	[0, 7],  # Forest of Beasts — Old Guard Posts, Town
	[4, 7],
	[4, 11],  # Old Guard Posts — Town, Church
	[7, 10],
	[7, 16],
	[7, 11],  # Town — Drylands, Wetlands, Church
	[10, 14],
	[10, 18],  # Drylands — Drylands North, Ruins
	[11, 1],  # Church — Culture of Ice
	[1, 5],
	[1, 2],  # Culture of Ice — The Crossing, Watchtower I
	[5, 12],
	[5, 8],  # The Crossing — The Wall, The Arena
	[12, 9],  # The Wall — The Heavens (via maze)
	[15, 24],  # Beach — The Lighthouse
	[17, 5],  # Culture of Fire — The Crossing
	[18, 23],
	[23, 25],  # Ruins — Graveyard — Crater
	[22, 25],
	[22, 23],  # Dropoff — Crater, Graveyard
]

# Source coordinate bounds
const SRC_X_MIN := 248.0
const SRC_X_MAX := 4596.0
const SRC_Y_MIN := -1098.0
const SRC_Y_MAX := 157.0

# Layout, in pixels. The map takes the upper part of the window, the written entries the rest.
const MARGIN_LEFT := 60.0
const MARGIN_RIGHT := 130.0  # leaves room for the label of the easternmost zone
const MAP_TOP := 64.0
const MAP_HEIGHT_RATIO := 0.52
const NOTICE_SECONDS := 5.0

## Maps a zone label to the ZoneIcon shape that best represents it.
const _ZONE_ICON_KINDS := {
	"Town": "house",
	"Church": "church",
	"Forest of Beasts": "forest",
	"The Watchtower I": "tower",
	"The Watchtower II": "tower",
	"The Wall": "wall",
	"Crater": "crater",
	"The Arena": "arena",
	"The Lighthouse": "lighthouse",
	"Beach": "wave",
	"Culture of Fire": "fire",
	"Culture of Ice": "ice",
	"Ruins": "ruins",
	"Ruins (South)": "ruins",
	"Graveyard of Angels": "grave",
	"Maze I": "maze",
	"Maze II": "maze",
	"Maze III": "maze",
	"Maze IV": "maze",
	"The Heavens": "heavens",
}

var _zone_nodes: Array = []
var _zone_dots: Dictionary = {}
var _visible := false
var _map_rect := Rect2()
var _notice_tween: Tween

@onready var _background: Control = $Background
@onready var _map_area: Control = $Background/MapPanel/MapArea
@onready var _line_layer: Node2D = $Background/MapPanel/Lines
@onready var _border_top: Control = $Background/BorderTop
@onready var _border_bottom: Control = $Background/BorderBottom
@onready var _entry_scroll: ScrollContainer = $Background/EntryScroll
@onready var _entry_list: VBoxContainer = $Background/EntryScroll/Entries
@onready var _notice: Label = $Notice


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	_background.visible = false
	_notice.visible = false
	_layout()
	get_viewport().size_changed.connect(_layout)
	var story_manager := get_node_or_null("/root/StoryManager")
	if story_manager and story_manager.has_signal("beat_completed"):
		story_manager.beat_completed.connect(_on_story_beat_completed)


func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo:
		if event.keycode == KEY_M and not _pause_menu_open():
			_toggle()
			get_viewport().set_input_as_handled()
		elif event.keycode == KEY_ESCAPE and _visible:
			_close()
			get_viewport().set_input_as_handled()


func _pause_menu_open() -> bool:
	var pause_menu := get_node_or_null("../PauseMenu")
	if not is_instance_valid(pause_menu) or not pause_menu.has_method("is_open"):
		return false
	return pause_menu.is_open()


func is_open() -> bool:
	return _visible


func _toggle() -> void:
	if _visible:
		_close()
	else:
		_open()


func _open() -> void:
	_visible = true
	_background.visible = true
	_notice.visible = false
	refresh_zone_colors()
	refresh_entries()
	get_tree().paused = true
	Input.set_mouse_mode(Input.MOUSE_MODE_VISIBLE)


func refresh_zone_colors() -> void:
	for zone_label in _zone_dots:
		var icon: ZoneIcon = _zone_dots[zone_label]
		if is_instance_valid(icon):
			icon.modulate = _zone_color(zone_label)


func _close() -> void:
	_visible = false
	_background.visible = false
	get_tree().paused = false
	Input.set_mouse_mode(Input.MOUSE_MODE_CAPTURED)


func _src_to_screen(tx: float, ty: float) -> Vector2:
	var nx := (tx - SRC_X_MIN) / (SRC_X_MAX - SRC_X_MIN)
	var ny := (ty - SRC_Y_MIN) / (SRC_Y_MAX - SRC_Y_MIN)
	return Vector2(
		_map_rect.position.x + nx * _map_rect.size.x, _map_rect.position.y + ny * _map_rect.size.y
	)


## Fits the map and the entries to the window. Runs again whenever the window is resized.
func _layout() -> void:
	var view := get_viewport().get_visible_rect().size
	_map_rect = Rect2(
		MARGIN_LEFT, MAP_TOP, view.x - MARGIN_LEFT - MARGIN_RIGHT, view.y * MAP_HEIGHT_RATIO
	)
	_map_area.position = _map_rect.position
	_map_area.size = _map_rect.size
	_line_layer.position = _map_rect.position

	var entries_top := _map_rect.end.y + 36.0
	_border_top.position = Vector2(MARGIN_LEFT, MAP_TOP - 14.0)
	_border_top.size = Vector2(view.x - MARGIN_LEFT * 2.0, 1.0)
	_border_bottom.position = Vector2(MARGIN_LEFT, entries_top - 12.0)
	_border_bottom.size = _border_top.size
	_entry_scroll.position = Vector2(MARGIN_LEFT, entries_top)
	_entry_scroll.size = Vector2(view.x - MARGIN_LEFT * 2.0, view.y - entries_top - 40.0)

	_build_zones()


func _build_zones() -> void:
	for old in _line_layer.get_children() + _map_area.get_children():
		old.queue_free()
	_zone_nodes.clear()
	_zone_dots.clear()

	# Draw connection lines first (behind dots)
	for conn in CONNECTIONS:
		var a := _src_to_screen(ZONE_DATA[conn[0]][1], ZONE_DATA[conn[0]][2])
		var b := _src_to_screen(ZONE_DATA[conn[1]][1], ZONE_DATA[conn[1]][2])
		var line := Line2D.new()
		line.add_point(a - _map_rect.position)
		line.add_point(b - _map_rect.position)
		line.width = 1.0
		line.default_color = Color(0.55, 0.45, 0.3, 0.35)
		_line_layer.add_child(line)

	# Draw zone nodes
	for zone in ZONE_DATA:
		var label: String = zone[0]
		var screen_pos := _src_to_screen(zone[1], zone[2])
		var local_pos := screen_pos - _map_rect.position

		var btn := Button.new()
		btn.flat = true
		btn.text = ""
		btn.custom_minimum_size = Vector2(14, 14)
		btn.position = local_pos - Vector2(7, 7)
		btn.tooltip_text = label
		_map_area.add_child(btn)

		# Icon — shape reflects the zone's content, colour reflects story beat status
		var icon := ZoneIcon.new()
		icon.kind = _zone_icon_kind(label)
		icon.position = Vector2(7, 10)
		icon.modulate = _zone_color(label)
		btn.add_child(icon)
		_zone_dots[label] = icon

		# Label
		var lbl := Label.new()
		lbl.text = label
		lbl.position = Vector2(12, -6)
		lbl.add_theme_font_size_override("font_size", 10)
		lbl.add_theme_color_override("font_color", Color(0.8, 0.72, 0.55, 0.85))
		btn.add_child(lbl)

		_zone_nodes.append(btn)


## Returns a dot colour based on story beat completion for a given zone label.
## - All beats done   → green
## - Some beats done  → amber
## - No beats / zone not in story → default parchment
func _zone_color(zone_label: String) -> Color:
	var story_manager := get_node_or_null("/root/StoryManager")
	if not story_manager or not story_manager.has_method("beats_for_zone"):
		return Color(0.85, 0.75, 0.55, 0.9)
	var beats: Array = story_manager.beats_for_zone(zone_label)
	if beats.is_empty():
		return Color(0.85, 0.75, 0.55, 0.9)
	var done := beats.filter(func(b): return b.completed).size()
	if done == beats.size():
		return Color(0.4, 0.85, 0.45, 0.9)  # all complete — green
	if done > 0:
		return Color(0.95, 0.75, 0.2, 0.9)  # partial — amber
	return Color(0.85, 0.75, 0.55, 0.9)  # untouched — parchment


func _on_story_beat_completed(beat: StoryBeat) -> void:
	refresh_zone_colors()
	refresh_entries()
	_show_notice(beat)


## Writes out every completed story beat, latest in the story first.
func refresh_entries() -> void:
	for old in _entry_list.get_children():
		_entry_list.remove_child(old)
		old.queue_free()

	var story_manager := get_node_or_null("/root/StoryManager")
	if not story_manager:
		return
	var beats: Array = story_manager.completed_beats()
	beats.reverse()
	for beat in beats:
		_entry_list.add_child(_make_entry(beat))


func _make_entry(beat: StoryBeat) -> Control:
	var entry := VBoxContainer.new()
	entry.add_theme_constant_override("separation", 0)

	var heading := Label.new()
	heading.text = beat.title if beat.zone.is_empty() else "%s  ·  %s" % [beat.title, beat.zone]
	heading.add_theme_font_size_override("font_size", 15)
	heading.add_theme_color_override("font_color", Color(0.9, 0.78, 0.52, 1.0))
	entry.add_child(heading)

	var body := Label.new()
	body.text = beat.description
	body.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	body.add_theme_font_size_override("font_size", 13)
	body.add_theme_color_override("font_color", Color(0.8, 0.74, 0.62, 0.95))
	entry.add_child(body)
	return entry


## Tells the player that something was just written down, and how to read it.
func _show_notice(beat: StoryBeat) -> void:
	if _visible:
		return
	_notice.text = "Journal: %s   [M]" % beat.title
	_notice.modulate.a = 1.0
	_notice.visible = true
	if _notice_tween:
		_notice_tween.kill()
	_notice_tween = create_tween()
	_notice_tween.tween_interval(NOTICE_SECONDS)
	_notice_tween.tween_property(_notice, "modulate:a", 0.0, 0.6)
	_notice_tween.tween_callback(_notice.hide)


func _zone_icon_kind(zone_label: String) -> String:
	return _ZONE_ICON_KINDS.get(zone_label, "marker")
