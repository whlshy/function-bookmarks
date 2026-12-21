class_name Player
extends CharacterBody2D

signal health_changed(value: int)

enum State {
	IDLE,
	RUN,
}

class Stats:
	func reset() -> void:
		pass

static func create_default() -> Player:
	return Player.new()

func _ready() -> void:
	var note := """
	func fake_in_string():
		pass
	"""
	health_changed.emit(100)
