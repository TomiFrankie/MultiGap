// Where Python may be on this PC (commands/dungeon_run.rs). Read only: the
// registry list every installer writes (PEP 514), the usual folders and the
// PATH. Which of them works is decided by the caller, by running it.

/// The names of the subkeys of `path`.
fn python_subkeys(root: HKEY, path: &str) -> Vec<String> {
    use windows_sys::Win32::System::Registry::RegEnumKeyExW;
    let wide = encode_wide(path);
    let mut key = std::ptr::null_mut();
    // SAFETY: the path ends in NUL; the key is closed below.
    if unsafe { RegOpenKeyExW(root, wide.as_ptr(), 0, KEY_READ, &mut key) } != 0 {
        return Vec::new();
    }
    let mut names = Vec::new();
    for index in 0u32..256 {
        let mut name = [0u16; 256];
        let mut len = name.len() as u32;
        use std::ptr::null_mut as none;
        // SAFETY: local buffer with its size; the key is open.
        if unsafe { RegEnumKeyExW(key, index, name.as_mut_ptr(), &mut len, none(), none(), none(), none()) } != 0 {
            break;
        }
        names.push(String::from_utf16_lossy(&name[..len as usize]));
    }
    // SAFETY: opened above.
    unsafe { RegCloseKey(key) };
    names
}

fn python_registry_text(root: HKEY, path: &str, name: &str) -> Option<String> {
    let wide = encode_wide(path);
    let mut key = std::ptr::null_mut();
    // SAFETY: the path ends in NUL; the key is closed below.
    if unsafe { RegOpenKeyExW(root, wide.as_ptr(), 0, KEY_READ, &mut key) } != 0 {
        return None;
    }
    let text = pc_specs_string(pc_specs_query_value(key, name));
    // SAFETY: opened above.
    unsafe { RegCloseKey(key) };
    text.filter(|t| !t.trim().is_empty())
}

/// Every Python registered on this PC, for this user and for everyone:
/// python.org (any folder), the Python Install Manager, Anaconda and others.
/// Each one comes as `(version name, python.exe)`.
pub fn registered_pythons() -> Vec<(String, std::path::PathBuf)> {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    let mut found = Vec::new();
    for (root, base) in [
        (HKEY_CURRENT_USER, r"Software\Python"),
        (HKEY_LOCAL_MACHINE, r"Software\Python"),
        (HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Python"),
    ] {
        for company in python_subkeys(root, base) {
            for tag in python_subkeys(root, &format!(r"{base}\{company}")) {
                let key = format!(r"{base}\{company}\{tag}");
                let install = format!(r"{key}\InstallPath");
                let exe = python_registry_text(root, &install, "ExecutablePath")
                    .map(std::path::PathBuf::from)
                    .or_else(|| python_registry_text(root, &install, "").map(|dir| std::path::PathBuf::from(dir).join("python.exe")));
                if let Some(exe) = exe {
                    found.push((python_registry_text(root, &key, "SysVersion").unwrap_or(tag), exe));
                }
            }
        }
    }
    found
}
