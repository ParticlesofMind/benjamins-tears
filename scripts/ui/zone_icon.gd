class_name ZoneIcon
extends Node2D

## Small vector icon for a journal map zone dot. `kind` picks the shape drawn
## (house, church, forest, ...); colour comes from the parent's `modulate`,
## which journal_map.gd drives from story-beat completion status.

const SIZE := 7.0

@export var kind: String = "marker"


func _draw() -> void:
	match kind:
		"house":
			_draw_house()
		"church":
			_draw_church()
		"forest":
			_draw_forest()
		"tower":
			_draw_tower()
		"wall":
			_draw_wall()
		"crater":
			_draw_crater()
		"arena":
			_draw_arena()
		"lighthouse":
			_draw_lighthouse()
		"wave":
			_draw_wave()
		"fire":
			_draw_fire()
		"ice":
			_draw_ice()
		"ruins":
			_draw_ruins()
		"grave":
			_draw_grave()
		"maze":
			_draw_maze()
		"heavens":
			_draw_heavens()
		_:
			_draw_marker()


func _draw_marker() -> void:
	draw_circle(Vector2.ZERO, SIZE * 0.55, Color.WHITE)


func _draw_house() -> void:
	var s := SIZE
	draw_rect(Rect2(-s * 0.55, -s * 0.1, s * 1.1, s * 0.9), Color.WHITE)
	draw_colored_polygon(
		PackedVector2Array(
			[Vector2(-s * 0.65, -s * 0.1), Vector2(s * 0.65, -s * 0.1), Vector2(0, -s * 0.9)]
		),
		Color.WHITE
	)


func _draw_church() -> void:
	var s := SIZE
	draw_rect(Rect2(-s * 0.45, -s * 0.15, s * 0.9, s * 0.95), Color.WHITE)
	draw_colored_polygon(
		PackedVector2Array(
			[Vector2(-s * 0.55, -s * 0.15), Vector2(s * 0.55, -s * 0.15), Vector2(0, -s * 1.0)]
		),
		Color.WHITE
	)
	draw_line(Vector2(0, -s * 1.35), Vector2(0, -s * 1.0), Color.WHITE, 1.2)
	draw_line(Vector2(-s * 0.15, -s * 1.2), Vector2(s * 0.15, -s * 1.2), Color.WHITE, 1.2)


func _draw_forest() -> void:
	var s := SIZE
	draw_circle(Vector2(-s * 0.3, -s * 0.3), s * 0.35, Color.WHITE)
	draw_circle(Vector2(s * 0.3, -s * 0.3), s * 0.35, Color.WHITE)
	draw_circle(Vector2(0, -s * 0.55), s * 0.42, Color.WHITE)


func _draw_tower() -> void:
	var s := SIZE
	draw_rect(Rect2(-s * 0.2, -s * 1.0, s * 0.4, s * 1.0), Color.WHITE)
	draw_colored_polygon(
		PackedVector2Array(
			[Vector2(-s * 0.3, -s * 1.0), Vector2(s * 0.3, -s * 1.0), Vector2(0, -s * 1.4)]
		),
		Color.WHITE
	)


func _draw_wall() -> void:
	var s := SIZE
	draw_line(Vector2(0, -s * 1.4), Vector2(0, s * 0.5), Color.WHITE, 2.0)


func _draw_crater() -> void:
	var s := SIZE
	draw_arc(Vector2.ZERO, s * 0.55, 0, TAU, 16, Color.WHITE, 1.5)


func _draw_arena() -> void:
	var s := SIZE
	draw_arc(Vector2.ZERO, s * 0.5, 0, TAU, 20, Color.WHITE, 2.0)


func _draw_lighthouse() -> void:
	var s := SIZE
	draw_rect(Rect2(-s * 0.18, -s * 1.1, s * 0.36, s * 1.1), Color.WHITE)
	draw_circle(Vector2(0, -s * 1.2), s * 0.22, Color.WHITE)


func _draw_wave() -> void:
	var s := SIZE
	var points := PackedVector2Array()
	for i in range(9):
		var t := i / 8.0
		points.append(Vector2(-s * 0.6 + t * s * 1.2, sin(t * TAU) * s * 0.18))
	draw_polyline(points, Color.WHITE, 1.5)


func _draw_fire() -> void:
	var s := SIZE
	draw_colored_polygon(
		PackedVector2Array(
			[
				Vector2(0, -s * 1.2),
				Vector2(s * 0.35, -s * 0.5),
				Vector2(s * 0.18, -s * 0.05),
				Vector2(0, -s * 0.3),
				Vector2(-s * 0.18, -s * 0.05),
				Vector2(-s * 0.35, -s * 0.5),
			]
		),
		Color.WHITE
	)


func _draw_ice() -> void:
	var s := SIZE
	for i in range(6):
		var a := i * PI / 3.0
		draw_line(Vector2.ZERO, Vector2(cos(a), sin(a)) * s * 0.6, Color.WHITE, 1.2)


func _draw_ruins() -> void:
	var s := SIZE
	draw_rect(Rect2(-s * 0.45, -s * 0.5, s * 0.25, s * 0.5), Color.WHITE)
	draw_rect(Rect2(s * 0.05, -s * 0.75, s * 0.25, s * 0.75), Color.WHITE)


func _draw_grave() -> void:
	var s := SIZE
	draw_rect(Rect2(-s * 0.22, -s * 0.6, s * 0.44, s * 0.6), Color.WHITE)


func _draw_maze() -> void:
	var s := SIZE
	draw_rect(Rect2(-s * 0.5, -s * 0.5, s, s), Color.WHITE, false, 1.5)
	draw_line(Vector2(-s * 0.5, 0), Vector2(0, 0), Color.WHITE, 1.2)
	draw_line(Vector2(0, -s * 0.5), Vector2(0, s * 0.1), Color.WHITE, 1.2)


func _draw_heavens() -> void:
	var s := SIZE
	var center := Vector2(0, -s * 0.6)
	draw_circle(center, s * 0.3, Color.WHITE)
	for i in range(5):
		var a := (i / 5.0) * TAU
		draw_line(
			center + Vector2(cos(a), sin(a)) * s * 0.4,
			center + Vector2(cos(a), sin(a)) * s * 0.65,
			Color.WHITE,
			1.0
		)
