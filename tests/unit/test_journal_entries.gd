extends GutTest

const JournalMapScene := preload("res://scenes/JournalMap.tscn")
const JournalMapScript := preload("res://scripts/ui/journal_map.gd")

var _saved := {}


func before_each() -> void:
	for act in StoryManager.acts:
		for beat in act.beats:
			_saved[beat.id] = beat.completed
			beat.completed = false


func after_each() -> void:
	for act in StoryManager.acts:
		for beat in act.beats:
			beat.completed = _saved[beat.id]
	StoryManager.call("_save_progress")


func test_journal_starts_without_entries() -> void:
	var journal: CanvasLayer = add_child_autofree(JournalMapScene.instantiate())
	journal.refresh_entries()
	assert_eq(_journal_text(journal), "")


func test_completed_beat_is_written_into_the_journal() -> void:
	var journal: CanvasLayer = add_child_autofree(JournalMapScene.instantiate())
	var beat := StoryManager.find_beat(&"spot_yumaya")

	StoryManager.complete_beat(&"spot_yumaya")

	var text := _journal_text(journal)
	assert_string_contains(text, beat.title)
	assert_string_contains(text, beat.description)
	var notice: Label = journal.get_node("Notice")
	assert_true(notice.visible, "Completing a beat should tell the player the journal changed.")
	assert_string_contains(notice.text, beat.title)


func test_latest_story_beat_is_listed_first() -> void:
	var journal: CanvasLayer = add_child_autofree(JournalMapScene.instantiate())
	StoryManager.complete_beat(&"spot_yumaya")
	StoryManager.complete_beat(&"emerge_from_crater")

	var text := _journal_text(journal)
	var yumaya := StoryManager.find_beat(&"spot_yumaya")
	var crater := StoryManager.find_beat(&"emerge_from_crater")
	assert_lt(text.find(yumaya.title), text.find(crater.title))


func test_every_zone_is_inside_the_window() -> void:
	for size: Vector2i in [Vector2i(1152, 648), Vector2i(1920, 1080)]:
		var window: SubViewport = add_child_autofree(SubViewport.new())
		window.size = size
		var journal := JournalMapScene.instantiate()
		window.add_child(journal)
		assert_eq(journal._zone_nodes.size(), JournalMapScript.ZONE_DATA.size())
		for button in journal._zone_nodes:
			assert_true(
				Rect2(Vector2.ZERO, size).has_point(button.global_position),
				"Zone '%s' should be on screen at %s." % [button.tooltip_text, size]
			)


func _journal_text(journal: Node) -> String:
	var lines := PackedStringArray()
	for label in journal.get_node("Background/EntryScroll/Entries").find_children(
		"*", "Label", true, false
	):
		lines.append(label.text)
	return "\n".join(lines)
