// Changes the server of an open Roblox client without closing it: leaves the
// game to Roblox's home screen, opens the card of a friend who is already in
// the right server and clicks Join. Roblox offers no other way in: a
// `roblox-player:` link always opens another client while this one is in a game.
//
// Every step is decided by the text on the window (`next_switch_step`), never by
// a fixed position. Whether the account really landed in the right server is
// checked by the caller, in Roblox's own log.

/// A piece of text on the window, in pixels of its inner area.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct TextSpot {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl TextSpot {
    fn center(&self) -> (f32, f32) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
    fn says(&self, text: &str) -> bool {
        plain_text(&self.text) == plain_text(text)
    }
}

/// Lowercase letters and digits only, with the look-alikes the recognizer mixes
/// up (`GAP1V9` is read as `GAPIV9`) folded together.
fn plain_text(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            '1' | 'l' | '|' => 'i',
            '0' => 'o',
            '5' => 's',
            '8' => 'b',
            other => other,
        })
        .collect()
}

/// The name of a friend under their picture. Long names are cut with `...`.
fn is_friend_name(seen: &str, name: &str) -> bool {
    let (shown, wanted) = (plain_text(seen), plain_text(name));
    if shown.is_empty() || wanted.is_empty() {
        return false;
    }
    let cut = seen.trim_end().ends_with("...") || seen.trim_end().ends_with('…');
    shown == wanted || (cut && shown.chars().count() >= 6 && wanted.starts_with(&shown))
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum SwitchStep {
    /// In a game: Roblox's menu, then its Leave page.
    AskToLeave,
    /// Roblox asks "Are you sure you want to leave the game?".
    ConfirmLeave,
    Click { x: f32, y: f32 },
    /// The click that joins the friend: the last step.
    Join { x: f32, y: f32 },
    Wait,
    Fail(&'static str),
}

#[derive(Debug, Default)]
struct SwitchMemory {
    left_game: bool,
    asks: u32,
    confirms: u32,
    friend_clicks: u32,
    /// Looks in a row that changed nothing since the last action.
    idle: u32,
}

const MAX_TRIES: u32 = 3;
/// Looks at an unchanged screen before trying again or giving up.
const LOOKS_BEFORE_RETRY: u32 = 5;
const LOOKS_FOR_FRIEND: u32 = 12;

/// The next step for what is on the window. `scale` is the window's DPI scale.
fn next_switch_step(seen: &[TextSpot], friend_names: &[String], scale: f32, memory: &mut SwitchMemory) -> SwitchStep {
    let find = |text: &str| seen.iter().find(|spot| spot.says(text));
    let click = |spot: &TextSpot| {
        let (x, y) = spot.center();
        SwitchStep::Click { x, y }
    };

    if seen.iter().any(|spot| plain_text(&spot.text).contains(&plain_text("want to leave the game"))) {
        memory.confirms += 1;
        memory.idle = 0;
        if memory.confirms > MAX_TRIES {
            return SwitchStep::Fail("stillInGame");
        }
        memory.left_game = true;
        return SwitchStep::ConfirmLeave;
    }

    let home = find("Home").is_some() && find("Charts").is_some();
    if !home {
        memory.idle += 1;
        if memory.left_game {
            return SwitchStep::Wait;
        }
        if memory.asks == 0 || memory.idle >= LOOKS_BEFORE_RETRY {
            if memory.asks >= MAX_TRIES {
                return SwitchStep::Fail("stillInGame");
            }
            memory.asks += 1;
            memory.idle = 0;
            return SwitchStep::AskToLeave;
        }
        return SwitchStep::Wait;
    }
    memory.left_game = true;

    // Roblox's offers over the home screen: always the answer that turns nothing on.
    if let Some(later) = find("Ask Later").or_else(|| find("Not Now")).or_else(|| find("Maybe Later")) {
        return click(later);
    }

    if let Some(profile) = find("View profile") {
        // The Join of the friend's card, right above "View profile": the page has others.
        let (px, py) = profile.center();
        let join = seen.iter().find(|spot| {
            let (x, y) = spot.center();
            spot.says("Join") && (x - px).abs() < 60.0 * scale && y < py && py - y < 80.0 * scale
        });
        if let Some(join) = join {
            let (x, y) = join.center();
            return SwitchStep::Join { x, y };
        }
        memory.idle += 1;
        return if memory.idle >= LOOKS_BEFORE_RETRY { SwitchStep::Fail("noJoin") } else { SwitchStep::Wait };
    }

    memory.idle += 1;
    let friend = seen.iter().find(|spot| friend_names.iter().any(|name| is_friend_name(&spot.text, name)));
    if let Some(friend) = friend {
        if memory.friend_clicks > 0 && memory.idle < LOOKS_BEFORE_RETRY {
            return SwitchStep::Wait;
        }
        if memory.friend_clicks >= MAX_TRIES {
            return SwitchStep::Fail("noCard");
        }
        memory.friend_clicks += 1;
        memory.idle = 0;
        // The picture is above the name.
        let (x, y) = friend.center();
        return SwitchStep::Click { x, y: (y - 60.0 * scale).max(1.0) };
    }
    if memory.idle >= LOOKS_FOR_FRIEND {
        return SwitchStep::Fail("friendNotFound");
    }
    // Another page of Roblox (Charts, Avatar...): the friends are on Home.
    if memory.idle == LOOKS_BEFORE_RETRY && !seen.iter().any(|s| plain_text(&s.text).starts_with("friends")) {
        if let Some(tab) = find("Home") {
            return click(tab);
        }
    }
    SwitchStep::Wait
}

/// Raised by `cancel_server_switch`; a change in progress stops at its next step.
static SERVER_SWITCH_CANCELS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

#[tauri::command]
fn cancel_server_switch() {
    SERVER_SWITCH_CANCELS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
}

/// Takes the open client of `user_id` to the server of `friend_user_id`, who has
/// to be a Roblox friend in a game. `Ok` = the Join button was clicked. Errors
/// are codes: `noWindow`, `focusLost` and `cancelled` (the person used the PC or
/// pressed Stop), `unavailable`, or the step that did not work.
#[tauri::command]
async fn switch_server_in_window(user_id: i64, friend_user_id: i64) -> Result<(), String> {
    #[cfg(all(target_os = "windows", feature = "server-switch"))]
    {
        let cancels = SERVER_SWITCH_CANCELS.load(std::sync::atomic::Ordering::SeqCst);
        let friend = api::roblox::get_user_info(None, friend_user_id).await?;
        let names = vec![friend.display_name, friend.name];
        return tokio::task::spawn_blocking(move || run_server_switch(user_id, &names, cancels))
            .await
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(all(target_os = "windows", feature = "server-switch")))]
    {
        let _ = (user_id, friend_user_id);
        Err("unavailable".into())
    }
}

/// Size the window gets while its text is read (small grid windows are not
/// readable), in pixels at 100% scale.
#[cfg(all(target_os = "windows", feature = "server-switch"))]
const SWITCH_WINDOW: (i32, i32) = (1200, 800);
#[cfg(all(target_os = "windows", feature = "server-switch"))]
const SWITCH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

#[cfg(all(target_os = "windows", feature = "server-switch"))]
fn run_server_switch(user_id: i64, friend_names: &[String], cancels: u64) -> Result<(), String> {
    use platform::windows;
    use std::time::Duration;
    // The same turn as AFK mode and the auto clicker: never two inputs at once.
    let _turn = AFK_CYCLE_LOCK.blocking_lock();
    let _one_body = AFK_CYCLE_SEQ.lock().unwrap_or_else(std::sync::PoisonError::into_inner);

    let pid = windows::tracker().current_pid(user_id).ok_or("noWindow")?;
    if !windows::get_roblox_pids().contains(&pid) {
        return Err("noWindow".into());
    }
    let hwnd = windows::find_main_window(pid).ok_or("noWindow")?;
    let before = windows::get_foreground_hwnd();
    let cursor = windows::cursor_position();
    let was_minimized = windows::window_is_minimized(hwnd);
    windows::bring_forward_for_cycle(hwnd);
    std::thread::sleep(Duration::from_millis(AFK_FOCUS_SETTLE_MS));
    let small = windows::enlarge_for_reading(hwnd, SWITCH_WINDOW);

    let result = (|| {
        let started = std::time::Instant::now();
        let mut memory = SwitchMemory::default();
        let ready = || {
            if SERVER_SWITCH_CANCELS.load(std::sync::atomic::Ordering::SeqCst) != cancels {
                Err("cancelled".to_string())
            } else if !windows::window_exists(hwnd) {
                Err("noWindow".to_string())
            } else if windows::get_foreground_hwnd() != hwnd {
                Err("focusLost".to_string())
            } else {
                Ok(())
            }
        };
        while started.elapsed() < SWITCH_TIMEOUT {
            std::thread::sleep(Duration::from_millis(600));
            ready()?;
            let (w, h, pixels) = windows::capture_client_bgra_print_only(hwnd)?;
            let seen = windows::read_screen_text(w, h, &pixels)?;
            let step = next_switch_step(&seen, friend_names, windows::window_scale(hwnd), &mut memory);
            // Reading takes a moment: the person may have moved to another window.
            ready()?;
            match step {
                SwitchStep::Wait => {}
                SwitchStep::Fail(code) => return Err(code.into()),
                SwitchStep::AskToLeave => {
                    windows::press_leave_game_key(windows::LeaveGameKey::Menu)?;
                    std::thread::sleep(Duration::from_millis(700));
                    ready()?;
                    windows::press_leave_game_key(windows::LeaveGameKey::LeavePage)?;
                }
                SwitchStep::ConfirmLeave => {
                    windows::press_leave_game_key(windows::LeaveGameKey::Confirm)?;
                    std::thread::sleep(Duration::from_millis(1500));
                }
                SwitchStep::Click { x, y } | SwitchStep::Join { x, y } => {
                    let point = AfkPoint::clamped(
                        f64::from(x) * 100.0 / f64::from(w.max(2) - 1),
                        f64::from(y) * 100.0 / f64::from(h.max(2) - 1),
                    );
                    windows::auto_click_point(hwnd, point, false, false, AUTO_CLICK_HOLD_MS, true)
                        .map_err(|e| match e {
                            windows::ClickFailure::Covered { .. } => "focusLost".to_string(),
                            windows::ClickFailure::Refused(message) => message,
                        })?;
                    if matches!(step, SwitchStep::Join { .. }) {
                        std::thread::sleep(Duration::from_millis(1500));
                        return Ok(());
                    }
                }
            }
        }
        Err("timedOut".to_string())
    })();

    // Everything back where it was: the window, the cursor and the focus.
    if windows::window_exists(hwnd) {
        if let Some(rect) = small {
            windows::hold_window_rect(hwnd, rect, true);
        }
        if was_minimized {
            windows::minimize_window_quietly(hwnd);
        }
    }
    if let Some(at) = cursor {
        windows::put_cursor_back(at);
    }
    if result != Err("focusLost".to_string()) && before != hwnd && windows::window_exists(before) {
        let _ = windows::give_focus_back_after_cycle(before, &[hwnd]);
    }
    if let Err(code) = &result {
        println!("[server switch] account {user_id}: {code}");
    }
    result
}

#[cfg(test)]
mod server_switch_tests {
    use super::*;

    fn at(text: &str, x: f32, y: f32) -> TextSpot {
        TextSpot { text: text.into(), x, y, w: 40.0, h: 12.0 }
    }
    fn names() -> Vec<String> {
        vec!["RealTomiFrankie".into()]
    }
    /// Roblox's home screen as the recognizer read it on 2027-01-01.
    fn home() -> Vec<TextSpot> {
        vec![
            at("Home", 16.0, 133.0),
            at("Charts", 13.0, 196.0),
            at("RawrFrankus", 864.0, 52.0),
            at("Friends (2) >", 96.0, 245.0),
            at("RealTomiFrankie", 246.0, 394.0),
            at("GAPIV9", 358.0, 394.0),
            at("Join", 162.0, 771.0),
        ]
    }
    fn step(seen: &[TextSpot], memory: &mut SwitchMemory) -> SwitchStep {
        next_switch_step(seen, &names(), 1.0, memory)
    }

    #[test]
    fn from_the_game_to_the_friends_join_button() {
        let mut memory = SwitchMemory::default();
        assert_eq!(step(&[at("AUTO: OFF", 400.0, 570.0)], &mut memory), SwitchStep::AskToLeave);
        let prompt = [at("Are you sure you want to leave the game?", 350.0, 240.0), at("Leave", 460.0, 365.0)];
        assert_eq!(step(&prompt, &mut memory), SwitchStep::ConfirmLeave);
        assert_eq!(step(&[], &mut memory), SwitchStep::Wait, "the home screen is still loading");
        // The picture above the name.
        assert_eq!(step(&home(), &mut memory), SwitchStep::Click { x: 266.0, y: 340.0 });
        let mut card = home();
        card.extend([at("RealTomiFrankie is playing", 200.0, 443.0), at("Join", 246.0, 503.0), at("View profile", 246.0, 543.0)]);
        assert_eq!(step(&card, &mut memory), SwitchStep::Join { x: 266.0, y: 509.0 }, "not the Join of the banner");
    }

    #[test]
    fn an_offer_is_answered_with_ask_later() {
        let mut seen = home();
        seen.extend([at("Turn On", 560.0, 548.0), at("Ask Later", 560.0, 596.0)]);
        assert_eq!(step(&seen, &mut SwitchMemory::default()), SwitchStep::Click { x: 580.0, y: 602.0 });
    }

    #[test]
    fn after_leaving_no_key_is_sent_again() {
        let mut memory = SwitchMemory { left_game: true, ..Default::default() };
        for _ in 0..40 {
            assert_eq!(step(&[], &mut memory), SwitchStep::Wait);
        }
    }

    #[test]
    fn it_gives_up_instead_of_repeating_forever() {
        let run = |seen: Vec<TextSpot>| {
            let mut memory = SwitchMemory::default();
            (0..60).map(|_| step(&seen, &mut memory)).find(|s| matches!(s, SwitchStep::Fail(_)))
        };
        assert_eq!(run(vec![at("AUTO: OFF", 1.0, 1.0)]), Some(SwitchStep::Fail("stillInGame")));
        assert_eq!(run(vec![at("want to leave the game", 1.0, 1.0)]), Some(SwitchStep::Fail("stillInGame")));
        assert_eq!(run(home()), Some(SwitchStep::Fail("noCard")));
        let mut alone = home();
        alone.retain(|s| s.text != "RealTomiFrankie");
        assert_eq!(run(alone), Some(SwitchStep::Fail("friendNotFound")));
        let mut offline = home();
        offline.push(at("View profile", 246.0, 543.0));
        assert_eq!(run(offline), Some(SwitchStep::Fail("noJoin")));
    }

    #[test]
    fn names_survive_look_alikes_and_cuts_but_not_other_people() {
        assert!(is_friend_name("GAPIV9", "GAP1V9"));
        assert!(is_friend_name("RealTomiFr...", "RealTomiFrankie"));
        assert!(!is_friend_name("RealTomiFr", "RealTomiFrankie"));
        assert!(!is_friend_name("Real...", "RealTomiFrankie"));
        assert!(!is_friend_name("RealTomiFrankie is playing", "RealTomiFrankie"));
        assert!(!is_friend_name("", ""));
    }

    /// Draws nothing and reads nothing: a blank picture has no text, and the
    /// recognizer of this Windows answers.
    #[cfg(all(target_os = "windows", feature = "server-switch"))]
    #[test]
    fn the_recognizer_of_windows_answers() {
        match platform::windows::read_screen_text(200, 100, &vec![255u8; 200 * 100 * 4]) {
            Ok(seen) => assert!(seen.is_empty()),
            // A Windows without any recognition language: the account is reopened instead.
            Err(message) => println!("no recognizer here: {message}"),
        }
    }
}
