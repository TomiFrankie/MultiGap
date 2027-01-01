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
        for user_id in user_ids {
            team.push((user_id, api::roblox::get_user_info(None, user_id).await?.name));
        }
        tokio::task::spawn_blocking(move || run_dungeon_script(&team, cancels)).await.map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "windows"))]
    Err("unavailable".into())
}

/// Version in the name of a Python folder: `Python39` and `Python312-32` are (3, 9) and (3, 12).
fn python_folder_version(folder: &str) -> Option<(u32, u32)> {
    let digits: String = folder.strip_prefix("Python")?.chars().take_while(char::is_ascii_digit).collect();
    let (major, minor) = digits.split_at_checked(1)?;
    Some((major.parse().ok()?, minor.parse().ok()?))
}

/// The newest Python 3.8+ in the folders its installer uses. The `python` of the
/// PATH is not tried: on many PCs it only opens the Microsoft Store.
#[cfg(target_os = "windows")]
fn find_python() -> Option<std::path::PathBuf> {
    let roots = [
        std::env::var_os("LOCALAPPDATA").map(|p| std::path::PathBuf::from(p).join("Programs").join("Python")),
        std::env::var_os("ProgramFiles").map(std::path::PathBuf::from),
        std::env::var_os("SystemDrive").map(|p| std::path::PathBuf::from(format!("{}\\", p.to_string_lossy()))),
    ];
    roots
        .into_iter()
        .flatten()
        .filter_map(|root| std::fs::read_dir(root).ok())
        .flat_map(|entries| entries.flatten())
        .filter_map(|entry| {
            let version = python_folder_version(&entry.file_name().to_string_lossy())?;
            let exe = entry.path().join("python.exe");
            (version >= (3, 8) && exe.is_file()).then_some((version, exe))
        })
        .max_by_key(|(version, _)| *version)
        .map(|(_, exe)| exe)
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
fn run_dungeon_script(team: &[(i64, String)], cancels: u64) -> Result<(), String> {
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
        .args(team.iter().map(|(_, name)| name))
        .env("PYTHONIOENCODING", "utf-8")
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
    fn python_folders_are_read_by_version_not_by_name() {
        assert_eq!(python_folder_version("Python39"), Some((3, 9)));
        assert_eq!(python_folder_version("Python312-32"), Some((3, 12)));
        assert!(python_folder_version("Python312") > python_folder_version("Python39"));
        assert_eq!(python_folder_version("Python"), None);
        assert_eq!(python_folder_version("Launcher"), None);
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
    }
}
