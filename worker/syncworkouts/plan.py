import re
import unicodedata

DAYS = {
    "Limbs A": (
        "High-Bar Squat (Barbell)", "Romanian Deadlift (Barbell)",
        "Bulgarian Split Squat (Dumbbell)", "Bicep Curl (Dumbbell)",
        "Tricep Extension (Cable)", "Seated Hamstring Curl", "Standing Calf Raise", "Pallof Press",
    ),
    "Torso A": (
        "Bench Press (Barbell)", "Lat Pulldown", "Overhead Press (Dumbbell)",
        "Barbell Row", "Lateral Raise (Cable)", "Chest Fly (Machine)",
    ),
    "Limbs B": (
        "High-Bar Squat (Barbell)", "Reverse Lunge (Dumbbell)", "Incline Curl (Dumbbell)",
        "Overhead Tricep Extension (Cable)", "Leg Extension", "Seated Hamstring Curl",
        "Single Leg Calf Raise (Weighted)", "Hanging Leg Raise",
    ),
    "Torso B": (
        "Incline Bench Press (Barbell)", "Pull-Up (Neutral Grip)", "Chest Press (Machine)",
        "Lateral Raise (Cable)", "Seated Row (Machine)", "Face Pull (Cable)",
    ),
}
EXERCISES = set().union(*DAYS.values())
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
DAY_NAMES = {normalized(day): day for day in DAYS}
