import re
import unicodedata

EXERCISES = {
    "Barbell Row",
    "Bench Press (Barbell)",
    "Bicep Curl (Dumbbell)",
    "Bulgarian Split Squat (Dumbbell)",
    "Chest Fly (Machine)",
    "Chest Press (Machine)",
    "Face Pull (Cable)",
    "Hanging Leg Raise",
    "High-Bar Squat (Barbell)",
    "Incline Bench Press (Barbell)",
    "Incline Curl (Dumbbell)",
    "Lat Pulldown",
    "Lateral Raise (Cable)",
    "Leg Extension",
    "Overhead Press (Dumbbell)",
    "Overhead Tricep Extension (Cable)",
    "Pallof Press",
    "Pull-Up (Neutral Grip)",
    "Reverse Lunge (Dumbbell)",
    "Romanian Deadlift (Barbell)",
    "Seated Hamstring Curl",
    "Seated Row (Machine)",
    "Single Leg Calf Raise (Weighted)",
    "Standing Calf Raise",
    "Tricep Extension (Cable)",
}
PULL_UP = "Pull-Up (Neutral Grip)"
ASSISTED = ("Assisted Pull-Up (Neutral Grip)", "Pull-Up (Neutral Grip, Assisted)")
UNILATERAL = {
    "Bulgarian Split Squat (Dumbbell)", "Pallof Press", "Reverse Lunge (Dumbbell)",
    "Single Leg Calf Raise (Weighted)",
}
ALIASES = {
    "High Bar Barbell Squat": "High-Bar Squat (Barbell)",
    "Seated Leg Curl (Machine)": "Seated Hamstring Curl",
    "Lat Pull Down": "Lat Pulldown",
    "Row (Barbell)": "Barbell Row",
    "Dumbbell Shoulder Press": "Overhead Press (Dumbbell)",
    "Biceps Curl (Dumbbell)": "Bicep Curl (Dumbbell)",
    "Triceps Extension (Cable)": "Tricep Extension (Cable)",
    "Overhead Triceps Extension (Cable)": "Overhead Tricep Extension (Cable)",
    "Pull-Up (Neutral Grip, Bodyweight)": PULL_UP,
    **dict.fromkeys(ASSISTED, PULL_UP),
}


def normalized(value: str) -> str:
    value = unicodedata.normalize("NFKC", value).casefold()
    return re.sub(r"[^\w]+", "", value)


NAMES = {normalized(name): option for name, option in ALIASES.items()}
NAMES.update({normalized(name): name for name in EXERCISES})
