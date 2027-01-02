"""Takes one team into a dungeon of Steal An Anime Pack.

    python dungeon.py --dungeon "Ghoul's Playground" LEADER [MEMBER MEMBER]

The accounts must be open (through MultiGap, which puts the account name in the
window title) and in the same server. The leader closes what pops up, runs to
the dungeon portal, chooses the dungeon and invites the others; they accept and
keep the characters they already have; the leader starts.

It uses the mouse and the keyboard. Click any other window to stop it.

It never buys anything: it clicks only the buttons named in this file.
"""
import argparse
import difflib
import json
import os
import sys
import threading
import time
from pathlib import Path

from client import STOP, Client, Interrupted, Reader, arrange_windows, minimize_windows, minimized_windows, roblox_windows
import screen

TURN_SPEED = 105.0  # degrees per second of the arrow keys
INVITE_X = 1545 / 1920  # column of the Invite buttons
# The list of players to invite, as parts of the window: about four rows show at a time.
INVITE_LIST = (0.62, 0.33, 0.855, 0.695)
STARTED = time.monotonic()

# The learned bases: where the signs are after turning toward the shops, which
# way the portal is after the second turn, and how long the walk took.
BASES_FILE = Path(__file__).with_name("bases.json")
STEPS_OUT = 1.5  # seconds from the base to the open lane, in Slow Mode
USUAL_HEADING = 5.0  # degrees to the portal from a base that is not known yet


class Failed(Exception):
    """A step did not work; the message says which."""


SAID = []


def say(text):
    SAID.append("[%5.1f] %s" % (time.monotonic() - STARTED, text))
    print("[%5.1f] %s" % (time.monotonic() - STARTED, text), flush=True)


def wait_for(client, what, look, seconds):
    """Reads the window until `look(texts, image)` finds something."""
    end = time.monotonic() + seconds
    while True:
        client.check()
        image = client.shot()
        found = look(client.texts(image), image)
        if found:
            return found
        if time.monotonic() > end:
            raise Failed("%s: did not see %s" % (client.name, what))
        time.sleep(0.25)


def click_until(client, what, button, arrived, seconds=30):
    """Clicks what `button(texts, image)` finds, again if need be, until `arrived(texts)`: a single click can be missed."""
    end = time.monotonic() + seconds
    clicks = 0
    while True:
        client.check()
        image = client.shot()
        texts = client.texts(image)
        found = arrived(texts)
        if found:
            return found
        if time.monotonic() > end:
            raise Failed("%s: did not see %s (clicked %d times)" % (client.name, what, clicks))
        target = button(texts, image)
        if target:
            clicks += 1
            if clicks > 1:
                say("%s: clicking %s again" % (client.name, target.text))
            client.glide_click(target.x, target.y)
            # Time to react, and more each time: a slow PC may only be late.
            time.sleep(0.8 + 0.7 * min(clicks - 1, 4))
        else:
            time.sleep(0.25)


# ── pop-ups ─────────────────────────────────────────────────────────────────
def read_game(client):
    """The window and its texts; the column of the game's buttons is read enlarged if nothing in it was understood."""
    image = client.shot()
    texts = client.texts(image)
    if not screen.hud_visible(texts, image):
        texts = texts + client.texts(image, (0, int(image.height * 0.2), int(image.width * 0.16), int(image.height * 0.5)), 2)
    return texts, image


def clear_popups(client, clicks=14, loading=75):
    """Closes windows until the game's own buttons show. True = it had to click something.

    A slow PC may still be loading: it gets `loading` seconds to show anything known.
    """
    acted = False
    name = None
    waiting_since = time.monotonic()
    claims = 0
    while clicks:
        texts, image = read_game(client)
        cancel = screen.find(texts, "Cancel")
        decline = screen.find_trade_decline(texts)
        claim = screen.find_claim(texts, image)
        close = screen.find_close(image)
        if cancel:  # Roblox's purchase prompt
            target, name = (cancel.x, cancel.y), "Cancel"
        elif decline:
            target, name = (decline.x, decline.y), "Decline (a trade)"
        elif claim and not (close and claims >= 2):  # a window that stays open after its Claim is closed with its X
            target, name = claim, "Claim"
            claims += 1
        elif close:
            target, name = close, "X"
        elif screen.hud_visible(texts, image):
            return acted
        else:
            # Still loading: the intro has a Skip button low in the middle.
            skip = screen.find(texts, "SKIP")
            if not skip or abs(skip.x - image.width / 2) > image.width * 0.03 or skip.y < image.height * 0.8:
                if time.monotonic() - waiting_since > loading:
                    if image.blank():
                        raise Failed("%s: the picture of the window is empty" % client.name)
                    raise Failed("%s: the game's buttons (SHOP, INDEX) did not show. It is still loading, or a window is open that has to be closed by hand" % client.name)
                time.sleep(1)
                continue
            target, name = (skip.x, skip.y), "Skip"
        say("%s: clicking %s" % (client.name, name))
        client.click(*target)
        acted = True
        clicks -= 1
        # After the intro, the Offline Cash window takes a moment to come up.
        time.sleep(2.5 if name == "Skip" else 0.9)
        waiting_since = time.monotonic()
    raise Failed("%s: a window does not close (clicked %s)" % (client.name, name))


# ── running to the portal ───────────────────────────────────────────────────
def turn(client, degrees):
    if abs(degrees) >= 1.5:
        client.hold("right" if degrees > 0 else "left", abs(degrees) / TURN_SPEED)
        time.sleep(0.12)


def turn_and_look(client, degrees):
    """A turn that is repeated when the view stayed the same: a game that is still loading misses the key."""
    for attempt in range(4):
        before = screen.scenery(client.shot())
        turn(client, degrees)
        end = time.monotonic() + 2  # a slow PC draws the turn late
        while time.monotonic() < end:
            time.sleep(0.2)
            if not screen.same_scenery(before, screen.scenery(client.shot())):
                return
        if attempt < 3:
            say("%s: the camera did not turn, trying again" % client.name)
            time.sleep(1.5)


def wait_until_loaded(client, seconds=20):
    """Until the game's buttons show and the view stands still. Goes on after `seconds`: something may always move."""
    end = time.monotonic() + seconds
    before, still = None, 0
    while time.monotonic() < end:
        texts, image = read_game(client)
        now = screen.scenery(image)
        ready = screen.hud_visible(texts, image)
        if not ready:
            clear_popups(client)
        still = still + 1 if ready and before and screen.same_scenery(before, now) else 0
        if still >= 2:
            return
        before = now
        time.sleep(0.4)
    say("%s: the view did not stand still, going on" % client.name)


def load_bases():
    return json.loads(BASES_FILE.read_text(encoding="utf-8")) if BASES_FILE.exists() else {}


def reset_character(client):
    """Back into the base. After joining, the camera points at the pen; after a reset it always points the same way."""
    client.press("escape")
    time.sleep(0.8)
    client.press("r")
    time.sleep(0.6)
    client.press("enter")
    time.sleep(6)
    wait_until_loaded(client)


def leave_base(client):
    """Out of the base and facing the portal. Returns (landmarks, name of the base or `None`, pictures after the turns).

    Every base is built the same: an account appears with its pen on the left
    and its treadmill on the right. So: a right turn toward the shops, a few
    steps into the open lane, and a left turn; then nothing is in the way.
    """
    turn_and_look(client, 90)
    time.sleep(0.3)
    image = client.shot()
    region = (int(image.width * 0.15), 0, int(image.width * 0.78), int(image.height * 0.4))
    seen = screen.landmarks(client.texts(image, region, 2) + client.texts(image, region, 3))
    base = screen.recognize_base(seen, load_bases(), image.width)
    pictures = [image]
    say("%s: %s, signs %s" % (client.name, "base %s" % base if base else "a base not seen before", seen))
    # The signs also tell how far the turn really went: at a low frame rate a key is held a little longer or shorter.
    extra = screen.turned_too_far(seen, load_bases()[base]["landmarks"], image) if base else 0.0
    if abs(extra) >= 4:  # less is the reading, not the turn
        say("%s: the turn was off by %+.1f degrees" % (client.name, extra))
        turn(client, -extra)
    client.hold("w", STEPS_OUT)
    for _ in range(3):
        turn_and_look(client, -90)
        time.sleep(0.2)
        image = client.shot()
        pictures.append(image)
        if not screen.treadmill_ahead(client.texts(image), image):
            break
        say("%s: the treadmill is still ahead, stepping out further" % client.name)
        turn_and_look(client, 90)
        client.hold("w", STEPS_OUT / 2)
    return seen, base, pictures


def go_to_portal(client):
    """From the base where the account appeared to the portal's menu."""
    reset_character(client)
    seen, base, pictures = leave_base(client)
    heading = load_bases()[base]["heading"] if base else USUAL_HEADING
    started = time.monotonic()
    result = walk_to_portal(client, None, heading, 15)
    seconds = time.monotonic() - started
    if result in ("menu", "close") and stand_in_circle(client):
        say("%s: %.1f seconds from the base" % (client.name, seconds))
        return seen, base, seconds
    say("%s: the saved way did not work (%s), searching" % (client.name, result))
    save_route(pictures)
    run_to_portal(client)
    return seen, base, None


def portal_menu(texts):
    """The choice "[1] Dugeons / [2] Raids / [3] Nevermind" that opens on the portal's circle."""
    return screen.containing(texts, "Nevermind")


def set_slow_mode(client, on):
    """Turns the Slow Mode switch and looks that it did turn. True = it was the other way before."""
    changed = False
    for _ in range(8):
        texts, image = read_game(client)
        switch = screen.slow_mode(image, texts)
        if switch and switch[0] is on:
            if changed:
                say("%s: Slow Mode %s" % (client.name, "on" if on else "off"))
            return changed
        if switch:
            client.glide_click(switch[1], switch[2])
            changed = True
        else:
            # Daily Rewards can open late, over the switch.
            clear_popups(client)
        time.sleep(0.6)
    if on:
        # The way to the portal is measured in Slow Mode.
        raise Failed("%s: could not turn Slow Mode on" % client.name)
    return changed


def in_the_way(texts, image):
    """Something that has to be closed or left before walking on."""
    return (
        screen.find(texts, "Stop")
        or screen.find_trade_decline(texts)
        or screen.find_close(image)
        or not screen.hud_visible(texts, image)
    )


def walk_to_portal(client, portal=None, heading=0.0, blind=0.0):
    """Keeps W down and steers on the way. "menu" = arrived, "blocked", "lost" or "close" (at the arch, no menu).

    Without `portal` it walks toward `heading` (degrees), up to `blind` seconds
    until the portal is near enough to be recognized.
    """
    if portal:
        x, half = portal
        heading = screen.bearing(client.shot(), x)
    else:
        half = 28.0
    turn(client, heading)
    expected = (client.size()[0] / 2, half)
    seen_at = time.monotonic() + blind
    moved_at, before = time.monotonic(), None
    sure = portal is not None
    biggest = half
    near = False
    blocked = 0
    side = "a"  # the shops are on the right
    with client.holding("w"):
        while True:
            image = client.shot()
            texts = client.texts(image)
            if portal_menu(texts):
                return "menu"
            # Twice in a row: one unreadable picture is no reason to stop.
            blocked = blocked + 1 if in_the_way(texts, image) else 0
            if blocked >= 2:
                return "blocked"
            now = time.monotonic()
            scenery = screen.scenery(image)
            if before is None or not screen.same_scenery(before, scenery):
                moved_at, before = now, scenery
            elif now - moved_at > 1.2:
                say("%s: something is in the way, going around it" % client.name)
                client.hold([side, "space"], 0.8)
                side = "a" if side == "d" else "d"
                moved_at, before = time.monotonic(), None
            circle = screen.find_circle(image) if near or biggest >= 46 or now > seen_at else None
            if circle is not None:
                # The last steps: to the middle of the circle.
                seen_at, biggest = now, max(biggest, 80)
                angle = max(-25.0, min(25.0, screen.bearing(image, circle)))
                if abs(angle) >= 3:
                    client.hold("right" if angle > 0 else "left", abs(angle) / TURN_SPEED)
                continue
            found = screen.find_portal(image, expected)
            label = screen.find_portal_label(texts)
            if label is None and biggest < 80:
                middle = (int(image.width * 0.31), int(image.height * 0.12), int(image.width * 0.37), int(image.height * 0.16))
                closer = client.texts(image, middle, 4) + ([] if sure else client.texts(image, middle, 2))
                label = screen.find_portal_label(closer)
                summon = next((t for t in closer + texts if "summ" in screen.plain(t.text) and t.y < image.height * 0.35), None)
                if label is None and summon and not sure:
                    # The sign that can be read from every base, also when a player's unit hides the portal.
                    angle = screen.bearing(image, summon.x) + screen.summon_to_portal(image, summon.y)
                    near = near or summon.y < image.height * 0.12
                    say("%s: SUMMON sign, correcting %+d degrees" % (client.name, angle))
                    if abs(angle) >= 3:
                        angle = max(-25.0, min(25.0, angle))
                        client.hold("right" if angle > 0 else "left", abs(angle) / TURN_SPEED)
                    continue
            if label is not None and abs(label - image.width / 2) < image.width * 0.3:
                found = (label, found[1] if found else half)
            if found and not sure:
                # Far away other things look like the arch: only the sign, or an arch dead ahead and not tiny.
                sure = label is not None or (found[1] >= 46 and abs(screen.bearing(image, found[0])) < 5)
                found = found if sure else None
            if found:
                x, half = found
                seen_at = max(seen_at, now)
                angle = screen.bearing(image, x)
                say("%s: portal %+d degrees, size %d" % (client.name, angle, half))
                biggest = max(biggest, half)
                # At the arch only small corrections: pieces of it look like the whole.
                most = 5.0 if biggest >= 112 else 25.0
                steer = max(-most, min(most, angle))
                if abs(steer) >= 2:
                    client.hold("right" if steer > 0 else "left", abs(steer) / TURN_SPEED)
                expected = (image.width / 2, max(half, 0.9 * biggest))
            elif biggest >= 80:
                # Too close to see the whole arch: straight on, the circle is right ahead.
                if now - seen_at > 1.5:
                    return "close"
            elif now - seen_at > 2:
                return "lost"


def stand_in_circle(client):
    """The menu closes again when the character slides out of the circle: small steps back in."""
    for _ in range(8):
        time.sleep(0.5)
        image = client.shot()
        if portal_menu(client.texts(image)):
            return True
        circle = screen.find_circle(image)
        if circle is None:
            client.hold("s", 0.4)
        else:
            turn(client, screen.bearing(image, circle))
            client.hold("w", 0.3)
    return False


def run_to_portal(client, seconds=150):
    end = time.monotonic() + seconds
    looked = 0  # turns in place without seeing the portal
    heading = 0.0  # degrees turned since the search began
    best_sign = None  # (rank, heading) of the best sign seen in this turn
    side = "d"
    while time.monotonic() < end:
        image = client.shot()
        texts = client.texts(image)
        if portal_menu(texts):
            return
        stop = screen.find(texts, "Stop")
        if stop:
            say("%s: getting off the treadmill" % client.name)
            client.click(stop.x, stop.y)
            time.sleep(0.6)
            client.hold([side, "space"], 0.9)
            side = "a" if side == "d" else "d"
            continue
        if in_the_way(texts, image):
            window = screen.find_close(image) and not screen.find_trade_decline(texts)
            if clear_popups(client) and window:
                # A circle on the ground opened it: step off before going on.
                client.hold("s", 0.4)
                client.hold("a", 1.0)
            continue
        region = (int(image.width * 0.15), 0, int(image.width * 0.78), int(image.height * 0.4))
        signs = client.texts(image, region, 2)
        portal = screen.locate_portal(image, signs)
        if portal:
            looked, heading, best_sign = 0, 0.0, None
            result = walk_to_portal(client, portal)
            if result in ("menu", "close") and stand_in_circle(client):
                return
            continue
        looked += 1
        sign = screen.find_sign(signs, image)
        if sign:
            seen = (sign[0], heading + screen.bearing(image, sign[1]))
            best_sign = min(best_sign, seen) if best_sign else seen
        if looked >= 9 or (best_sign and best_sign[0] == 0):
            # Once around without the portal: toward the square.
            if best_sign:
                say("%s: no portal in view, going toward the %s sign" % (client.name, screen.SIGNS[best_sign[0]]))
                turn(client, (best_sign[1] - heading + 180) % 360 - 180)
            client.hold(["w", "space"], 2.0)
            looked, heading, best_sign = 0, 0.0, None
        else:
            turn(client, 40)
            heading += 40
    raise Failed("%s: did not reach the dungeon portal" % client.name)


# ── choosing the dungeon ────────────────────────────────────────────────────
def row_button(texts, dungeon, label, scale=1.0):
    """The button with `label` in the row of `dungeon`."""
    # The game writes "Dugeons", and the recognizer may misread the decorated titles.
    name = screen.plain(dungeon).replace("dungeon", "dugeon")

    def is_title(text):
        seen = screen.plain(text.text).replace("dungeon", "dugeon")
        alike = difflib.SequenceMatcher(None, name, seen).ratio() >= 0.6
        return len(seen) >= 5 and (alike or name.startswith(seen))

    for title in filter(is_title, texts):
        for text in texts:
            if screen.plain(text.text) == label and text.x > title.x and 60 * scale < text.y - title.y < 260 * scale:
                return text
    return None


def choose_dungeon(client, menu, dungeon):
    client.press("1" if menu == "dungeons" else "2")
    wait_for(client, "the list of dungeons", lambda texts, _: screen.find(texts, "View"), 8)
    width, height = client.size()
    for _ in range(14):
        texts = client.texts()
        scale = height / screen.BASE_HEIGHT
        view = row_button(texts, dungeon, "view", scale)
        if view or row_button(texts, dungeon, "enter", scale):
            break
        client.scroll(width * 0.385, height * 0.51, -2)
        time.sleep(0.6)
    else:
        raise Failed('%s: "%s" is not in the list' % (client.name, dungeon))

    def enter(texts):
        """Only the chosen row has an Enter."""
        return row_button(texts, dungeon, "enter", scale) or next(
            (t for t in texts if view and screen.plain(t.text) == "enter" and abs(t.y - view.y) < 40 * scale), None)

    click_until(client, "Enter", lambda texts, _: row_button(texts, dungeon, "view", scale), enter, 20)
    click_until(client, "Continue", lambda texts, _: enter(texts), lambda texts: screen.find(texts, "Continue") or screen.containing(texts, "YOUR TEAM") or lobby(texts))
    say("%s: chose %s" % (client.name, dungeon))


def keep_loadout(client):
    """Continue on "Your Team", with the characters that are already there, until the lobby opens."""
    click_until(client, "the party lobby", screen.find_continue, lobby)


# Announcements cover the top third of the screen now and then, so the windows are
# recognized by what is lower down.

# ── the party ───────────────────────────────────────────────────────────────
def lobby(texts):
    """The party's window, from any of its titles: one may be covered or misread."""
    found = (screen.containing(texts, title) for title in ("Invite Friends", "Invite Players", "Your Party", "Waiting for the leader"))
    return next(filter(None, found), None)


def in_party(client, texts, names):
    """Members are shown under their picture, on the left half of the lobby."""
    width, height = client.size()
    names = screen.readable(names)

    def shown(texts):
        return any(any(screen.names_include(t.text, name) for name in names) and t.x < width * 0.47 and t.y > height * 0.54 for t in texts)

    # Enlarged if it is not there: the names are small.
    return shown(texts) or shown(client.texts(None, (0, int(height * 0.54), int(width * 0.47), int(height * 0.2)), 2))


def accept_invite(member, leader):
    """Clicks Accept until the loadout opens: a click while the invite slides in is lost.

    A trade request in the way is declined.
    """
    def look_for_it(seconds):
        def look(texts, image):
            trade = screen.find_trade_decline(texts)
            return trade or screen.find_invite_accept(texts, leader.names, image) or screen.find_continue(texts, image)

        try:
            return wait_for(member, "the invite", look, seconds)
        except Failed:
            return None

    accept = look_for_it(6)
    for attempt in range(1, 6):
        # Where it is once it stopped sliding in.
        for _ in range(8):
            if accept is None or screen.plain(accept.text) == "continue":
                break
            time.sleep(0.15)
            before, accept = accept, look_for_it(2)
            if accept and accept.text == before.text and abs(accept.x - before.x) < 4 and abs(accept.y - before.y) < 4:
                break
        if accept is None:
            return False
        if screen.plain(accept.text) == "continue":
            return True
        say("%s: clicking %s (%d)" % (member.name, accept.text, attempt))
        # Another part of the button each time.
        member.glide_click(accept.x + (0, 20, -20, 30, -30)[attempt - 1], accept.y)
        time.sleep(0.8)
        accept = look_for_it(6)
    return accept is not None and screen.plain(accept.text) == "continue"


def read_invite_list(leader):
    image = leader.shot()
    left, top, right, bottom = INVITE_LIST
    region = (int(image.width * left), int(image.height * top), int(image.width * (right - left)), int(image.height * (bottom - top)))
    # The larger reading too: small names are misread now and then.
    texts = leader.texts(image, region, 1) + leader.texts(image, region, 2)
    return [t for t in texts if region[1] + 8 < t.y < region[1] + region[3] - 8]


def find_invite_row(leader, names):
    """The row with one of `names` in the invite list, scrolling through all of it if needed. `None` = not there."""
    names = screen.readable(names)
    def row_in(texts):
        return next((t for name in names for t in texts if screen.is_row_of(t.text, name)), None)

    def seen_in(texts):
        return sorted((screen.plain(t.text), round(t.y / 12)) for t in texts)

    row = row_in(read_invite_list(leader))
    if row:
        return row
    width, height = leader.size()
    x, y = width * (INVITE_LIST[0] + INVITE_LIST[2]) / 2, height * (INVITE_LIST[1] + INVITE_LIST[3]) / 2
    say("%s: %s is not in view, scrolling the list" % (leader.name, " / ".join(names)))
    for notches in (5, -1):  # to the top, then down a little at a time
        before = None
        for _ in range(60):
            texts = read_invite_list(leader)
            if row_in(texts):
                # Read again once the list stands still: the click goes where the row is now.
                time.sleep(0.3)
                return row_in(read_invite_list(leader)) or row_in(texts)
            if seen_in(texts) == before:
                break  # the end of the list
            before = seen_in(texts)
            leader.scroll(x, y, notches)
            time.sleep(0.5)
    return None


def invite(leader, member, tries=4):
    for _ in range(tries):
        leader.front()
        texts = click_until(leader, "the party lobby", screen.find_continue, lambda t: lobby(t) and t)
        if in_party(leader, texts, member.names):
            return
        row = find_invite_row(leader, member.names)
        if row is None:
            time.sleep(1)
            continue
        if "sent" not in screen.plain(row.text):
            width, _ = leader.size()
            leader.glide_click(width * INVITE_X, row.y + 6)
            say("%s: invited %s" % (leader.name, member.name))
            time.sleep(0.3)
        member.front()
        if not accept_invite(member, leader):
            clear_popups(member)
            continue
        say("%s: accepted" % member.name)
        keep_loadout(member)
        say("%s: ready" % member.name)
        return
    raise Failed("%s did not get into the party: check that it is in the same server. In the list it is called %s" % (member.name, " or ".join(member.names)))


def start(leader, members):
    leader.front()
    size = len(members) + 1

    def ready(texts, image):
        if screen.containing(texts, "PICKIN"):
            return None
        # The button itself counts who is in: "Start (3/3)".
        wanted = screen.containing(texts, "Start %d3" % size if members else "Start Solo")
        if wanted or not all(in_party(leader, texts, m.names) for m in members):
            return wanted
        # Everyone is in: the count on the button may be misread.
        start = next((t for t in texts if screen.plain(t.text).startswith("start") and t.x > leader.size()[0] / 2), None)
        if start:
            return None if "solo" in screen.plain(start.text) else start
        return screen.find_main_button(image, "Start") if image and lobby(texts) else None

    button = wait_for(leader, "everyone ready", ready, 30)
    for _ in range(3):
        leader.glide_click(button.x, button.y)
        time.sleep(4)
        image = leader.shot()
        texts = leader.texts(image)
        button = lobby(texts) and ready(texts, image)
        if not button:
            break
        say("%s: clicking Start again" % leader.name)
    say("%s: started" % leader.name)


def wait_for_dungeon(leader):
    """The game moves the whole party at once: when the leader is in, the others are on their way."""
    leader.front()
    wait_for(leader, "the dungeon", screen.fight_state, 120)
    say("%s: in the dungeon" % leader.name)


def run(leader, members, menu, dungeon):
    for client in members + [leader]:
        client.front()
        image = client.shot()
        if screen.fight_state(client.texts(image), image):
            raise Failed("%s is already in a dungeon" % client.name)
        clear_popups(client)
    slowed = set_slow_mode(leader, True)
    try:
        go_to_portal(leader)
        say("%s: at the portal" % leader.name)
    finally:
        if slowed and leader.is_front():
            set_slow_mode(leader, False)
    enter_together(leader, members, menu, dungeon)


def enter_together(leader, members, menu, dungeon):
    """From the portal's menu into the dungeon."""
    choose_dungeon(leader, menu, dungeon)
    keep_loadout(leader)
    for member in members:
        invite(leader, member)
    start(leader, members)
    wait_for_dungeon(leader)


def save_route(pictures):
    """What the account saw after each turn out of the base, to find out why the saved way missed the portal."""
    for number, image in enumerate(pictures, 1):
        try:
            image.save(Path(__file__).with_name("last-route-%d.png" % number))
        except OSError:
            return


def save_problem(reason):
    """Keeps the last picture and the steps next to this script, to look at or to send. Returns where."""
    if Client.last is None:
        return ""
    client, image = Client.last
    picture = Path(__file__).with_name("last-problem.png")
    try:
        image.save(picture)
        size = "%s: %d x %d" % (client.name, image.width, image.height)
        picture.with_suffix(".txt").write_text("\n".join(SAID + [size, str(reason)]), encoding="utf-8")
    except OSError:
        return ""
    return ". Picture saved: %s" % str(picture).replace(os.environ.get("LOCALAPPDATA") or "\0", "%LOCALAPPDATA%")


def stop_with_the_app():
    """MultiGap keeps our input open for as long as it wants us to go on."""
    def wait():
        # Not sys.stdin: a thread still waiting in it can crash Python when the script ends.
        while os.read(0, 1024):
            pass
        STOP.set()

    threading.Thread(target=wait, daemon=True).start()


def main():
    parser = argparse.ArgumentParser(description="Takes one team into a dungeon of Steal An Anime Pack.")
    parser.add_argument("accounts", nargs="+", metavar="ACCOUNT", help="the leader first, then up to two members")
    parser.add_argument("--dungeon", default="Ghoul's Playground")
    parser.add_argument("--menu", choices=("dungeons", "raids"), default="dungeons")
    parser.add_argument("--monitor", type=int, default=1, help="where the windows go at the end, 1 = leftmost")
    parser.add_argument("--windows", help="window handles of the accounts, in the same order, with commas")
    parser.add_argument("--display-names", help="what the game calls the accounts, in the same order, as a JSON list")
    parser.add_argument("--from-app", action="store_true", help="stop when the standard input closes")
    options = parser.parse_args()
    if options.from_app:
        stop_with_the_app()
    if len(options.accounts) > 3:
        parser.error("a team has at most 3 accounts")
    if options.windows:
        windows = dict(zip(options.accounts, map(int, options.windows.split(","))))
    else:
        windows = roblox_windows()
    missing = [name for name in options.accounts if name not in windows]
    if missing:
        sys.exit("Not open: %s" % ", ".join(missing))
    reader = Reader()
    try:
        clients = [Client(name, windows[name], reader) for name in options.accounts]
        for client, shown in zip(clients, json.loads(options.display_names or "[]")):
            if shown and shown != client.name:
                client.names = [shown, client.name]
        run(clients[0], clients[1:], options.menu, options.dungeon)
    except Interrupted as reason:
        sys.exit("Stopped: %s" % reason)
    except Failed as reason:
        sys.exit("Failed: %s%s" % (reason, save_problem(reason)))
    finally:
        reader.close()
    # Teams that went in earlier are minimized already: arranging brings them back.
    away = minimized_windows() + [windows[name] for name in options.accounts]
    say("arranged %d of %d windows" % (arrange_windows(options.monitor), len(roblox_windows())))
    say("minimized %d windows" % minimize_windows(away))


if __name__ == "__main__":
    main()
