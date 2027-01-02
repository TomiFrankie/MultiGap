"""What is on a Steal An Anime Pack screen: the portal, windows, buttons and states.

Only looks at pictures and texts; nothing here presses anything. Positions are
measured on a 1920 x 1017 window (maximized on a 1080p monitor) and scaled.
"""
import difflib
import math
import re
import unicodedata

BASE_WIDTH, BASE_HEIGHT = 1920, 1017
LOOK_ALIKES = str.maketrans("1l05|", "iiosi")


def plain(text):
    """Lowercase letters and digits, without accents."""
    flat = unicodedata.normalize("NFKD", text).lower()
    return "".join(c for c in flat if c.isascii() and c.isalnum())


def same_name(seen, name):
    """Names with the characters the recognizer mixes up (GAP1V9 is read GAPIV9)."""
    return plain(seen).translate(LOOK_ALIKES) == plain(name).translate(LOOK_ALIKES)


def starts_with_name(seen, name):
    return plain(seen).translate(LOOK_ALIKES).startswith(plain(name).translate(LOOK_ALIKES))


def is_row_of(seen, name):
    """A row of the invite list: the name, alone or with its button ("Ann Invite"); never "Ann2" for "Ann"."""
    words = re.split(r"[^\w]+", seen)
    if any(same_name("".join(words[:count]), name) for count in range(1, len(words) + 1)):
        return True
    return any(same_name(seen, name + button) for button in ("Invite", "Sent", "Friend"))


def names_include(seen, name):
    """`name` is in the text as whole words: names that stand close together are read as one line."""
    words = [word for word in re.split(r"[^\w]+", seen) if word]
    return any(same_name("".join(words[first:last]), name) for first in range(len(words)) for last in range(first + 1, len(words) + 1))


def readable(names):
    """The names that the recognizer can read: letters of other alphabets and emoji leave nothing to compare."""
    return [name for name in names if len(plain(name)) >= 2]


def find(texts, *wanted):
    """The first text that is one of `wanted` (ignoring case and signs); small reading mistakes only if none is exact."""
    wanted = [plain(text) for text in wanted]
    exact = next((text for text in texts if plain(text.text) in wanted), None)
    return exact or next((text for text in texts if any(_nearly(plain(text.text), word) for word in wanted)), None)


def _nearly(seen, word):
    """The same word with characters mixed up or, in a long one, a letter wrong. "Accepted" is not "Accept"."""
    seen, word = seen.translate(LOOK_ALIKES), word.translate(LOOK_ALIKES)
    return seen == word or len(word) >= 6 and difflib.SequenceMatcher(None, seen, word).ratio() >= 0.87


def containing(texts, part):
    part = plain(part)
    exact = next((text for text in texts if part in plain(text.text)), None)
    # "Invite Friends" is read "tlnvite Friends" now and then.
    return exact or next((text for text in texts if part.translate(LOOK_ALIKES) in plain(text.text).translate(LOOK_ALIKES)), None)


# ── the portal ──────────────────────────────────────────────────────────────
def _stone(pixel):
    r, g, b = pixel
    # The leaderboards are a greyer blue.
    return b > 2.1 * r and b > 1.55 * g and g >= 1.05 * r and 30 < b < 170


def _inside(pixel):
    """The wall seen through the arch (orange, blue in events), or the glow that comes and goes."""
    r, g, b = pixel
    orange = r > 1.3 * g and r > 35
    blue = b > 190 and b > 1.35 * g and b > 3 * r
    return orange or blue or min(r, b) > 225 and g < 250


def find_portal(image, expected=None):
    """(center x, half width) of the arch: two dark blue pillars with the wall or the glow between them.

    The half width tells how close it is. `None` = not in view. With `expected`
    (the last result, moved to where it should be now) only that part is
    searched, less strictly: a player or a ring may cover a piece of the arch.
    """
    scale = image.height / BASE_HEIGHT
    known = {}

    def at(test, x, y):
        key = (test is _stone, x, y)
        if key not in known:
            inside = 0 <= x < image.width and 0 <= y < image.height
            known[key] = inside and test(image.pixel(x, y))
        return known[key]

    best = None
    sizes = (24, 28, 33, 39, 46, 55, 66, 80, 95, 112, 130, 155, 185)
    first, last = int(300 * scale), image.width - int(140 * scale)
    least_inside, least_pillar = 7, 0.5
    if expected:
        x, half = expected
        sizes = [size for size in sizes if 0.8 * half <= size <= 2.3 * half]
        reach = int((170 + half) * scale)
        first, last = max(first, int(x) - reach), min(last, int(x) + reach)
        least_inside, least_pillar = 6, 0.4
    for half in sizes:
        half = int(half * scale)
        for x in range(first, last, max(4, half // 7)):
            for base in range(int(330 * scale), int(402 * scale), max(4, int(8 * scale))):
                wall = [at(_inside, x + int(a * half), base - int(b * half)) for a in (-0.4, 0, 0.4) for b in (0.75, 1.0, 1.3)]
                if sum(wall) < least_inside:
                    continue
                pillars = [
                    sum(at(_stone, x + side * int(a * half), base - int(b * half)) for a in (0.9, 1.05) for b in (0.3, 0.6, 0.9, 1.2, 1.5, 1.8)) / 12
                    for side in (-1, 1)
                ]
                if min(pillars) <= least_pillar:
                    continue
                top = sum(at(_stone, x, base - int(b * half)) for b in (2.05, 2.2)) / 2
                if not expected and top < 0.5:
                    continue
                if expected:
                    top -= abs(x - expected[0]) / reach
                score = 0.7 * min(pillars) + 0.3 * max(pillars) + 0.15 * top
                # From the larger sizes on a tie: small ones also fit inside one pillar.
                if best is None or score >= best[0] - 0.02:
                    best = (score, x, half / scale)
    return best and best[1:]


def find_circle(image):
    """x of the orange circle at the foot of the portal, once it is near. Nothing ever covers it."""
    scale = image.height / BASE_HEIGHT
    columns = []
    for y in range(395, 760, 6):
        row = []
        for x in range(-660, 661, 8):
            r, g, b = image.pixel(image.width / 2 + x * scale, y * scale)
            if r > 190 and 0.42 * r < g < 0.68 * r and 0.3 * r < b < 0.56 * r and g > b + 15:
                row.append(x)
        if len(row) >= 4:
            columns += row
    return image.width / 2 + sum(columns) / len(columns) * scale if len(columns) >= 100 else None


def summon_to_portal(image, y):
    """Degrees from the SUMMON sign to the portal. The nearer, the higher the sign and the wider the angle.

    Measured on walks from two bases. Far away a little less, to keep clear of the Sell circle.
    """
    y = y * BASE_HEIGHT / image.height
    angle = min(26.0, 12.5 + 0.1 * (208 - y))
    return angle - 3.0 * max(0.0, min(1.0, (y - 130) / 50))


def find_portal_label(texts):
    """x of the "DUGEONS + RAIDS" sign, which hangs right above the arch."""
    for text in texts:
        seen = plain(text.text).replace("dungeon", "dugeon")
        if "double" in seen or not ("dugeons" in seen or "ugeonsr" in seen):
            continue
        whole = "r" in seen.split("geons", 1)[-1]
        return text.x if whole else text.x + text.width * 0.55  # only the first word was read
    return None


def locate_portal(image, texts):
    """Like `find_portal`, but trusts the sign first: gaps between boards can look like the arch."""
    label = find_portal_label(texts)
    if label is None:
        return find_portal(image)
    near = find_portal(image, (label, 60.0))
    return near if near and abs(near[0] - label) < 0.5 * near[1] * image.height / BASE_HEIGHT + 15 else (label, 46.0)


def bearing(image, x):
    """Degrees to the right of the center (Roblox's vertical field of view is 70)."""
    focal = image.height / 2 / math.tan(math.radians(35))
    return math.degrees(math.atan((x - image.width / 2) / focal))


# Signs of the square in the middle, where the portal is easy to see; best first.
SIGNS = ("summon", "awaken", "sellyour", "unlockaura", "aura", "getextraspeed", "coaches", "inviteafriend")


def find_sign(texts, image):
    """(rank, x) of the best sign in view, lower rank first, or `None`. Side buttons do not count."""
    found = []
    for text in texts:
        if image.width * 0.16 < text.x < image.width * 0.92 and text.y < image.height * 0.37:
            for rank, sign in enumerate(SIGNS):
                if sign in plain(text.text):
                    found.append((rank, text.x))
                    break
    return min(found) if found else None


# What is seen from a base after turning right, toward the shops: the same things
# further left or right. Skins and events do not change these signs.
LANDMARKS = {
    "merge": ("mergemut", "mergemu"),
    "awaken": ("awakenun", "gradestraits"),
    "sell": ("sellyourchar",),
    "craft": ("craftmach", "eventstarts"),
    "invite": ("inviteafriend",),
    "aura": ("unlockaura", "increasespeed"),
    "coaches": ("getextraspeed", "extraspeed"),
    "likes": ("likeforrewards", "nextreward", "forrewards"),
    "money": ("topmoney",),
    "time": ("toptime",),
    "speed": ("topspeed",),
    "steals": ("topsteals", "stoals", "steals"),
}


def landmarks(texts):
    """{landmark: x} of the signs that can be read."""
    found = {}
    for text in texts:
        seen = plain(text.text)
        for name, spellings in LANDMARKS.items():
            if name not in found and any(spelling in seen for spelling in spellings):
                found[name] = round(text.x)
    return found


def treadmill_ahead(texts, image):
    """The signs of the base's treadmill ("Level20 > Level21", "SKIP") in the middle: walking on would end on it."""
    return any(
        (text.plain.startswith("skip") or text.plain.count("level") == 2 or text.plain == "upgrade")
        and abs(text.x - image.width / 2) < image.width * 0.22
        and text.y > image.height * 0.42
        for text in texts
    )


def recognize_base(seen, bases, width=BASE_WIDTH):
    """The saved base whose landmarks are where `seen` has them, or `None`."""
    best = None
    for name, base in bases.items():
        known = base["landmarks"]
        common = [abs(seen[key] * BASE_WIDTH / width - known[key]) for key in seen if key in known]
        if common:
            distance = sum(common) / len(common) - 10 * len(common)
            if max(common) < 130 and (best is None or distance < best[0]):
                best = (distance, name)
    return best and best[1]


def turned_too_far(seen, known, image):
    """Degrees the turn toward the shops went past the saved one, from where the signs are; negative = not far enough."""
    off = sorted(bearing(image, known[key] * image.width / BASE_WIDTH) - bearing(image, seen[key]) for key in seen if key in known)
    middle = off[len(off) // 2] if off else 0.0
    return middle if abs(middle) < 12 else 0.0


# ── windows and buttons ─────────────────────────────────────────────────────
def find_close(image):
    """The center of an open window's orange X button."""
    scale = image.height / BASE_HEIGHT

    def orange(x, y):
        r, g, b = image.pixel(x, y)
        return r > 215 and 35 < g < 140 and b < 75 and r - g > 110

    for y in range(int(110 * scale), int(330 * scale), 6):
        for x in range(int(900 * scale), image.width - int(60 * scale), 6):
            # Two sizes of window.
            if not any(
                all(orange(x + dx, y + dy) for dx, dy in ((-edge, 0), (edge, 0), (-edge, -edge // 2), (edge, edge // 2), (0, -edge), (0, edge)))
                for edge in (int(27 * scale), int(20 * scale))
            ):
                continue
            # The white X: its middle and its four arms.
            arm = int(9 * scale)
            points = [(0, 0), (-arm, -arm), (arm, arm), (-arm, arm), (arm, -arm)]
            if sum(min(image.pixel(x + dx, y + dy)) > 200 for dx, dy in points) >= 4:
                return x, y
    return None


def find_claim(texts, image):
    """The green Claim button of the Offline Cash or Daily Rewards window; never the purple 2x one, which costs Robux."""
    button = find(texts, "CLAIM", "CLAIM!")
    if button:
        return button.x, button.y
    if containing(texts, "DAILY REWARD"):
        # Left and right of its word, which covers the middle.
        x, y, unit = image.width / 2, image.height * 0.823, image.height / 1017
        beside = [image.pixel(x + dx * unit, y + dy * unit) for dx in (-165, -150, -135, 125, 140, 155) for dy in (-15, 0, 15)]
        return (x, y) if sum(map(_green, beside)) >= 15 else None
    # "Claimed … offline cash" stays on the screen for a while after the window is gone.
    if not (containing(texts, "You earned") or containing(texts, "Touch your chest")):
        return None
    # The recognizer sometimes misses the word: the button is at a fixed place.
    scale = image.height / BASE_HEIGHT
    x, y = image.width / 2 - 204 * scale, 738 * scale
    r, g, b = image.pixel(x - 200 * scale, y)
    return (x, y) if g > 180 and g > r and b < 90 else None


class Button:
    """A button known by its place and color: the recognizer sometimes leaves its word out."""

    def __init__(self, text, x, y):
        self.text, self.x, self.y = text, x, y


def _button_color(image, x, y, test):
    """Most of the button around (x, y) has the color; the rest is its word."""
    scale = image.height / BASE_HEIGHT
    spots = [(x + dx * scale, y + dy * scale) for dx in range(-100, 101, 10) for dy in (-20, -12, 0, 12, 20)]
    inside = [image.pixel(px, py) for px, py in spots if 0 <= px < image.width and 0 <= py < image.height]
    return len(inside) == len(spots) and sum(map(test, inside)) >= 0.5 * len(spots)


def _green(pixel):
    r, g, b = pixel
    return g > 120 and g > 1.3 * r and g > 1.25 * b


def _red(pixel):
    r, g, b = pixel
    return r > 140 and r > 1.5 * g and r > 1.5 * b


def find_main_button(image, text):
    """The green button low on the right of the team's and the party's window (Continue, Start)."""
    scale = image.height / BASE_HEIGHT
    x, y = image.width / 2 + 396 * scale, 768 * scale

    def green(dx, dy):
        px, py = x + dx * scale, y + dy * scale
        return 0 <= px < image.width and 0 <= py < image.height and _green(image.pixel(px, py))

    # Its two ends, where no word is, and nothing green beyond them: grass is green everywhere.
    ends = [green(side * dx, dy) for side in (-1, 1) for dx in (150, 170, 190, 205) for dy in (-15, 0, 15)]
    beyond = [green(side * 262, dy) for side in (-1, 1) for dy in (-15, 0, 15)]
    return Button(text, x, y) if sum(ends) >= 0.9 * len(ends) and not any(beyond) else None


def find_continue(texts, image):
    """Continue of "Your Team"."""
    return find(texts, "Continue") or (find_main_button(image, "Continue") if image and containing(texts, "YOUR TEAM") else None)


def find_trade_decline(texts):
    """The Decline button of another player's trade request."""
    if containing(texts, "TRADE REQUEST") or containing(texts, "trade with you"):
        return find(texts, "DECLINE")
    return None


def find_invite_accept(texts, leaders, image=None):
    """The Accept button of the dungeon invite from `leader`; never that of a trade or of anyone else."""
    if containing(texts, "TRADE REQUEST") or containing(texts, "trade with you"):
        return None
    if not any(starts_with_name(text.text, name) for text in texts for name in readable(leaders)):
        return None
    line = containing(texts, "with you")
    if line is None:
        return None
    accept = find(texts, "Accept")
    if accept or image is None:
        return accept
    # The word was not read: the green button under that line, with the red one next to it.
    scale = image.height / BASE_HEIGHT
    x, y = line.x - 228 * scale, line.y + 131 * scale
    both = _button_color(image, x, y, _green) and _button_color(image, x + 278 * scale, y, _red)
    return Button("Accept", x, y) if both else None


def scenery(image):
    """A few hundred pixels of the map, without the character and the buttons, to tell whether it moves."""
    xs = [image.width * (0.2 + 0.03 * i) for i in range(21) if not 0.4 < 0.2 + 0.03 * i < 0.6]
    return [image.pixel(x, image.height * (0.2 + 0.04 * i)) for x in xs for i in range(12)]


def same_scenery(before, now):
    """Nothing moved: standing against something."""
    alike = sum(max(abs(a - b) for a, b in zip(p, q)) < 12 for p, q in zip(before, now))
    return alike > 0.97 * len(now)


def slow_mode(image, texts=()):
    """(on, x, y) of the Slow Mode switch, `None` when it is not on screen."""
    scale = image.height / BASE_HEIGHT
    on = _switch_at_usual_place(image, scale)
    if on is not None:
        return on, 85 * scale, 273 * scale
    # Elsewhere on another screen: it is always left of its name, green or red.
    label = next((text for text in texts if "slowmode" in plain(text.text) and text.x < image.width * 0.3), None)
    if label is None:
        return None
    left = label.x - label.width / 2
    row = range(max(0, int(left - 2.2 * label.width)), int(left), 2)
    pixels = [(x, image.pixel(x, label.y + dy * label.height)) for x in row for dy in (-0.4, 0, 0.4)]
    green = [x for x, (r, g, b) in pixels if g > 160 and r < 110 and b < 110]
    red = [x for x, (r, g, b) in pixels if r > 160 and g < 110 and b < 110]
    found = max(green, red, key=len)
    return (found is green, sum(found) / len(found), label.y) if len(found) >= 8 else None


def _switch_at_usual_place(image, scale):
    r, g, b = image.pixel(118 * scale, 273 * scale)
    if g > 180 and r < 90 and b < 90:
        return True
    r, g, b = image.pixel(50 * scale, 273 * scale)
    return False if r > 180 and g < 90 and b < 90 else None


def hud_visible(texts, image):
    """The buttons of the main game are hidden while a window is open."""
    left = [text for text in texts if text.x < image.width * 0.16]
    if any(containing(left, name) for name in ("SHOP", "INDEX", "REBIRTH")):
        return True
    return find(texts, "Stop") is not None  # on the treadmill


def fight_state(texts, image):
    """"fighting", "lobby" (inside the dungeon, before the first wave) or `None`."""
    # Under the dungeon's name, top center: leaderboards elsewhere also say "Wave".
    title = [t for t in texts if abs(t.x - image.width / 2) < image.width * 0.13 and t.y < image.height * 0.2]
    if any(re.match(r"wave\d", plain(text.text)) for text in title):
        return "fighting"
    return "lobby" if any("lobby" in plain(text.text) for text in title) or containing(texts, "STARTI") else None
