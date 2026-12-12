from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class WorkingSet:
    exercise: str
    exercise_id: str
    source_name: str
    set_id: str
    number: int
    weight: float | None
    reps: int | None
    rir: float | None
    note: str
    seconds: float | None = None
    exercise_order: int | None = None

    @property
    def signature(self) -> tuple:
        return self.weight, self.reps, self.rir, self.seconds


@dataclass(frozen=True)
class Workout:
    key: str
    source_id: str
    slot: str
    completed: datetime
    day: str | None
    title: str
    program: str
    sets: tuple[WorkingSet, ...]
    fully_mapped: bool = True
    duration_seconds: int | None = None
    program_context: dict | None = None
