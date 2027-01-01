// Takes a team of Steal An Anime Pack into a dungeon. The work is done by the
// Python script in `automation/anime_pack`, carried inside the app and written
// to the data folder before each run. It needs Python 3.8 or newer on the PC;
// MultiGap does not install it.

const DUNGEON_FILES: [(&str, &str); 5] = [
    ("dungeon.py", include_str!("../../../automation/anime_pack/dungeon.py")),
    ("client.py", include_str!("../../../automation/anime_pack/client.py")),
    ("screen.py", include_str!("../../../automation/anime_pack/screen.py")),
    ("ocr.ps1", include_str!("../../../automation/anime_pack/ocr.ps1")),
    ("bases.json", include_str!("../../../automation/anime_pack/bases.json")),
];

/// Raised by `cancel_dungeon_run`; the script is told to let go of the keys and end.
static DUNGEON_CANCELS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

#[tauri::command]
fn cancel_dungeon_run() {
    DUNGEON_CANCELS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
}

/// Takes the open clients of `user_ids` (the leader first, up to 3, all in the
/// same server) into the dungeon and arranges the windows once the leader is in.
/// Errors are codes: `pythonMissing`, `noWindow`, `focusLost`, `cancelled`,
/// `timedOut`, `unavailable`; anything else is the script's own explanation.
#[tauri::command]
async fn enter_dungeon(user_ids: Vec<i64>) -> Result<(), String> {
    if user_ids.is_empty() || user_ids.len() > 3 {
        return Err("a team has 1 to 3 accounts".into());
    }
    #[cfg(target_os = "windows")]
    {
        let cancels = DUNGEON_CANCELS.load(std::sync::atomic::Ordering::SeqCst);
        let mut team = Vec::new();
        // The game lists the players by their display names.
        let mut shown = Vec::new();
        for user_id in user_ids {
            let info = api::roblox::get_user_info(None, user_id).await?;
            team.push((user_id, info.name));
            shown.push(info.display_name);
        }
        tokio::task::spawn_blocking(move || run_dungeon_script(&team, &shown, cancels)).await.map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "windows"))]
    Err("unavailable".into())
}

/// Version in the name of a Python folder or registry entry: `Python39`,
/// `Python312-32`, `pythoncore-3.14-64`, `3.13`. `None` = the name does not say.
fn python_name_version(name: &str) -> Option<(u32, u32)> {
    let text = name.trim_start_matches(|c: char| !c.is_ascii_digit());
    let digits: String = text.chars().take_while(char::is_ascii_digit).collect();
    if let Some(rest) = text[digits.len()..].strip_prefix('.') {
        let minor: String = rest.chars().take_while(char::is_ascii_digit).collect();
        return Some((digits.parse().ok()?, minor.parse().ok()?));
    }
    let (major, minor) = digits.split_at_checked(1)?;
    Some((major.parse().ok()?, minor.parse().ok()?))
}

/// The order to try them in: the newest first, the ones whose name does not say
/// the version after, each file once, and nothing known to be older than 3.8.
fn python_order(mut found: Vec<(Option<(u32, u32)>, std::path::PathBuf)>) -> Vec<std::path::PathBuf> {
    found.retain(|(version, _)| version.is_none_or(|v| v >= (3, 8)));
    found.sort_by_key(|(version, _)| std::cmp::Reverse(*version));
    let mut seen = std::collections::HashSet::new();
    found.into_iter().map(|(_, exe)| exe).filter(|exe| seen.insert(exe.to_string_lossy().to_lowercase())).collect()
}

/// The file with the `python.exe` the person chose.
#[cfg(target_os = "windows")]
fn chosen_python_file() -> std::path::PathBuf {
    crate::data::settings::get_runtime_data_dir().join("python-path.txt")
}

#[cfg(target_os = "windows")]
fn installed_pythons() -> Vec<std::path::PathBuf> {
    use std::path::PathBuf;
    let env = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let mut found: Vec<(Option<(u32, u32)>, PathBuf)> =
        platform::windows::registered_pythons().into_iter().map(|(name, exe)| (python_name_version(&name), exe)).collect();
    let local = env("LOCALAPPDATA");
    let roots = [
        local.as_ref().map(|p| p.join("Programs").join("Python")),
        // The Python Install Manager.
        local.as_ref().map(|p| p.join("Python")),
        env("ProgramFiles"),
        env("ProgramFiles(x86)"),
        std::env::var_os("SystemDrive").map(|p| PathBuf::from(format!("{}\\", p.to_string_lossy()))),
    ];
    for entry in roots.into_iter().flatten().filter_map(|root| std::fs::read_dir(root).ok()).flat_map(|entries| entries.flatten()) {
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if name.starts_with("python") {
            found.push((python_name_version(&name), entry.path().join("python.exe")));
        }
    }
    for root in [env("USERPROFILE"), local, env("ProgramData"), env("SystemDrive").map(|p| p.join("\\"))].into_iter().flatten() {
        for name in ["anaconda3", "miniconda3", "miniforge3"] {
            found.push((None, root.join(name).join("python.exe")));
        }
    }
    python_order(found)
}

/// The version of this Python, if it runs, is 3.8 or newer and has what the
/// script uses. The fake `python.exe` of the Microsoft Store fails here: with
/// arguments it only prints an error, without opening the Store.
#[cfg(target_os = "windows")]
fn working_python(exe: &std::path::Path) -> Option<String> {
    use std::io::Read;
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const PROBE: &str = "import sys, ctypes, json, zlib, subprocess, tempfile; assert sys.version_info >= (3, 8); print('ok %d.%d' % sys.version_info[:2])";
    let mut child = std::process::Command::new(exe)
        .args(["-I", "-c", PROBE])
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONPATH")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .ok()?;
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(None) if started.elapsed() < std::time::Duration::from_secs(10) => std::thread::sleep(std::time::Duration::from_millis(20)),
            Ok(Some(_)) => return None,
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut text = String::new();
    child.stdout.take()?.read_to_string(&mut text).ok()?;
    text.trim().strip_prefix("ok ").map(str::to_string)
}

/// The Python the script runs with: the one the person chose, the newest
/// installed one that works, or the one of the PATH (also the Store's).
#[cfg(target_os = "windows")]
fn find_python() -> Option<std::path::PathBuf> {
    let works = |exe: &std::path::PathBuf| working_python(exe).is_some();
    let chosen = std::fs::read_to_string(chosen_python_file()).ok().map(|text| std::path::PathBuf::from(text.trim()));
    if let Some(exe) = chosen.filter(|exe| exe.is_absolute()).filter(works) {
        return Some(exe);
    }
    if let Some(exe) = installed_pythons().into_iter().filter(|exe| exe.is_file()).find(works) {
        return Some(exe);
    }
    let path = std::env::var_os("PATH")?;
    // Not `is_file`: the Store's entry is a link that Rust cannot follow.
    std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("python.exe"))
        .filter(|exe| exe.symlink_metadata().is_ok())
        .find(works)
}

/// Lets the person point at `python.exe` and remembers it. Answers its version;
/// `None` = cancelled; the error `pythonNotWorking` = that file does not do.
#[tauri::command]
async fn choose_python(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        tokio::task::spawn_blocking(move || {
            let Some(exe) = platform::windows::pick_python_exe(owner, "Choose python.exe")? else { return Ok(None) };
            let version = working_python(&exe).ok_or("pythonNotWorking")?;
            std::fs::write(chosen_python_file(), exe.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
            Ok(Some(version))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
        Err("unavailable".into())
    }
}

/// What the script's last words mean to the page.
fn dungeon_error(last_words: &str) -> String {
    let line = last_words.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("the script ended without a reason");
    if line.starts_with("Stopped:") {
        return "focusLost".into();
    }
    line.strip_prefix("Failed: ").unwrap_or(line).to_string()
}

#[cfg(target_os = "windows")]
const DUNGEON_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8 * 60);

#[cfg(target_os = "windows")]
fn run_dungeon_script(team: &[(i64, String)], shown: &[String], cancels: u64) -> Result<(), String> {
    use platform::windows;
    use std::io::{BufRead, Read};
    use std::os::windows::process::CommandExt;
    use std::process::Stdio;
    use std::time::{Duration, Instant};
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let python = find_python().ok_or("pythonMissing")?;
    // The same turn as AFK mode and the server change: never two inputs at once.
    let _turn = AFK_CYCLE_LOCK.blocking_lock();
    let _one_body = AFK_CYCLE_SEQ.lock().unwrap_or_else(std::sync::PoisonError::into_inner);

    let alive = windows::get_roblox_pids();
    let mut handles = Vec::new();
    for (user_id, _) in team {
        let pid = windows::tracker().current_pid(*user_id).filter(|pid| alive.contains(pid)).ok_or("noWindow")?;
        handles.push((windows::find_main_window(pid).ok_or("noWindow")? as isize).to_string());
    }

    let folder = crate::data::settings::get_runtime_data_dir().join("animePack");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    for (name, text) in DUNGEON_FILES {
        std::fs::write(folder.join(name), text).map_err(|e| e.to_string())?;
    }

    let mut child = std::process::Command::new(python)
        .args(["-u", "-B"])
        .arg(folder.join("dungeon.py"))
        .arg("--from-app")
        .args(["--windows", &handles.join(",")])
        .args(["--display-names", &serde_json::to_string(shown).map_err(|e| e.to_string())?])
        .args(team.iter().map(|(_, name)| name))
        .env("PYTHONIOENCODING", "utf-8")
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONPATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| e.to_string())?;
    // Closing this tells the script to stop; it also closes if MultiGap ends.
    let mut line_to_script = child.stdin.take();
    let steps = child.stdout.take().map(|out| {
        std::thread::spawn(move || {
            for line in std::io::BufReader::new(out).lines().map_while(Result::ok) {
                println!("[dungeon] {line}");
            }
        })
    });
    let complaints = child.stderr.take().map(|mut err| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = err.read_to_end(&mut bytes);
            String::from_utf8_lossy(&bytes).into_owned()
        })
    });

    let started = Instant::now();
    let mut stopped: Option<(&str, Instant)> = None;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        match stopped {
            None => {
                let reason = if DUNGEON_CANCELS.load(std::sync::atomic::Ordering::SeqCst) != cancels {
                    Some("cancelled")
                } else if started.elapsed() > DUNGEON_TIMEOUT {
                    Some("timedOut")
                } else {
                    None
                };
                if let Some(reason) = reason {
                    line_to_script = None;
                    stopped = Some((reason, Instant::now()));
                }
            }
            // It had time to release the keys.
            Some((_, since)) if since.elapsed() > Duration::from_secs(10) => {
                let _ = child.kill();
            }
            Some(_) => {}
        }
        std::thread::sleep(Duration::from_millis(200));
    };
    drop(line_to_script);
    if let Some(thread) = steps {
        let _ = thread.join();
    }
    let last_words = complaints.and_then(|thread| thread.join().ok()).unwrap_or_default();
    let result = match stopped {
        _ if status.success() => Ok(()),
        Some((reason, _)) => Err(reason.to_string()),
        None => Err(dungeon_error(&last_words)),
    };
    if result.is_err() {
        println!("[dungeon] {}", last_words.trim());
    }
    result
}

#[cfg(test)]
mod dungeon_run_tests {
    use super::*;

    #[test]
    fn the_version_is_read_from_every_kind_of_name() {
        for (name, version) in [
            ("Python39", (3, 9)),
            ("python312-32", (3, 12)),
            ("pythoncore-3.14-64", (3, 14)),
            ("3.13", (3, 13)),
            ("3.8-32", (3, 8)),
        ] {
            assert_eq!(python_name_version(name), Some(version), "{name}");
        }
        assert_eq!(python_name_version("Python"), None);
        assert_eq!(python_name_version("Launcher"), None);
    }

    #[test]
    fn the_newest_python_is_tried_first_and_each_one_once() {
        let found = [(None, "C:/conda/python.exe"), (Some((3, 9)), "C:/a/python.exe"), (Some((3, 14)), "C:/b/python.exe"), (Some((3, 9)), "c:/A/python.exe"), (Some((3, 7)), "C:/old/python.exe"), (Some((2, 7)), "C:/two/python.exe")];
        let order = python_order(found.iter().map(|(v, p)| (*v, p.into())).collect());
        assert_eq!(order, ["C:/b/python.exe", "C:/a/python.exe", "C:/conda/python.exe"].map(std::path::PathBuf::from));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn a_program_that_is_not_python_is_refused() {
        let system = std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
        assert_eq!(working_python(&system.join("whoami.exe")), None);
        assert_eq!(working_python(&system.join("no-such-python.exe")), None);
    }

    /// Looks at this PC: `cargo test finds_python_here -- --ignored --nocapture`.
    #[cfg(target_os = "windows")]
    #[test]
    #[ignore]
    fn finds_python_here() {
        println!("registered: {:?}", platform::windows::registered_pythons());
        println!("installed: {:?}", installed_pythons().iter().filter(|exe| exe.is_file()).collect::<Vec<_>>());
        let store = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap()).join(r"Microsoft\WindowsApps\python.exe");
        println!("store entry exists: {}, works: {:?}", store.symlink_metadata().is_ok(), working_python(&store));
        let exe = find_python().expect("no Python found");
        println!("using {exe:?} {:?}", working_python(&exe));
    }

    #[test]
    fn the_last_line_of_the_script_is_the_reason() {
        assert_eq!(dungeon_error("Stopped: \"Discord\" came in front of A\r\n"), "focusLost");
        assert_eq!(dungeon_error("noise\nFailed: A did not get into the party\n\n"), "A did not get into the party");
        assert_eq!(dungeon_error(""), "the script ended without a reason");
    }

    #[test]
    fn the_script_travels_whole() {
        for (name, text) in DUNGEON_FILES {
            assert!(!text.trim().is_empty(), "{name}");
        }
        assert!(DUNGEON_FILES[0].1.contains("--from-app") && DUNGEON_FILES[0].1.contains("--windows"));
        assert!(DUNGEON_FILES[0].1.contains("--display-names"));
    }
}
