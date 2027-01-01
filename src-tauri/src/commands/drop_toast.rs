// Notificação do Windows quando uma conta cai (ideia 43): o aviso que o
// Discord daria, sem mandar nada para fora do PC. **Grátis** (decisão do dono,
// 14/11/2026) e **desligada por padrão** (`General.DropNotification`). Ver
// docs/features/watcher.md, "Notificação do Windows quando a conta cai".
//
// Sem crate novo (regra do antivírus): o texto sai daqui, e quem mostra é o
// ícone da bandeja que o app já tem (`show_tray_notification`, um balão que o
// Windows 10/11 vira notificação). Com o "Não incomodar" do Windows ligado,
// ela não aparece. As frases do motivo são as mesmas do aviso do Discord
// (api/discord_webhook.rs, que só existe na PRO).

/// O motivo da queda em uma frase, com o código do Roblox. O texto cru do
/// kick pode citar o nome real de outro jogador: com os nomes ocultos, só a
/// categoria.
fn drop_toast_reason(drop: &ClientDrop, mask_names: bool) -> String {
    let with_code = |text: &str| match drop.code {
        Some(c) => format!("{text} (code {c})"),
        None => text.to_string(),
    };
    match drop.kind {
        DropKind::Disconnected => match drop.reason {
            Some(DropReason::ConnectionLost) => {
                with_code("Lost the connection")
            }
            Some(DropReason::JoinedElsewhere) => with_code("The account joined from somewhere else"),
            Some(DropReason::Idle) => with_code("Idle for too long"),
            Some(DropReason::NoAccess) => with_code("Roblox won't let this account back in"),
            _ => with_code("Disconnected"),
        },
        DropKind::Kicked => match drop.message.as_deref().filter(|m| !mask_names && !m.trim().is_empty()) {
            Some(message) => format!("Kicked: {message}"),
            None => with_code("Kicked from the game"),
        },
        DropKind::ServerShutdown => with_code("The server shut down"),
        DropKind::Crashed => "The Roblox client closed without leaving the game"
            .to_string(),
    }
}

/// Título e texto da notificação. O título leva o nome da conta como a tela
/// mostra (mascarado com os nomes ocultos). Os tetos são os do Windows (64 e
/// 256 caracteres, com o fim). Puro.
fn drop_toast_text(account: &str, drop: &ClientDrop, mask_names: bool) -> (String, String) {
    let title = format!("{account} dropped");
    let body = drop_toast_reason(drop, mask_names);
    (title.chars().take(63).collect(), body.chars().take(255).collect())
}

/// A opção está ligada? Só o texto "true" liga.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn drop_toast_enabled(value: &str) -> bool {
    value.trim() == "true"
}

/// A janela do ícone da bandeja (guardada depois da primeira vez).
#[cfg(target_os = "windows")]
static TRAY_WINDOW: std::sync::OnceLock<isize> = std::sync::OnceLock::new();

#[cfg(target_os = "windows")]
fn tray_window(app: &tauri::AppHandle) -> Option<isize> {
    if let Some(hwnd) = TRAY_WINDOW.get() {
        return Some(*hwnd);
    }
    let tray = app.tray_by_id(TRAY_ID)?;
    let hwnd = tray.with_inner_tray_icon(|inner| inner.window_handle() as isize).ok()?;
    (hwnd != 0).then(|| *TRAY_WINDOW.get_or_init(|| hwnd))
}

/// Depois de cada passada do monitor de quedas: uma notificação por conta que
/// caiu, se a opção estiver ligada.
#[cfg(target_os = "windows")]
pub(crate) fn drop_toast_after_health_tick(app: &tauri::AppHandle, notices: &[HealthNotice]) {
    let drops: Vec<(&i64, &ClientDrop)> = notices
        .iter()
        .filter_map(|n| match n {
            HealthNotice::Dropped { user_id, drop, .. } => Some((user_id, drop)),
            _ => None,
        })
        .collect();
    if drops.is_empty() {
        return;
    }
    let settings = app.state::<SettingsStore>();
    if !drop_toast_enabled(&settings.get_string("General", "DropNotification")) {
        return;
    }
    let hidden = settings.get_bool("General", "HideUsernames");
    let letters = settings.get_int("General", "HiddenNameLetters").unwrap_or(0);
    let accounts = app.state::<AccountStore>().get_all().unwrap_or_default();
    let Some(tray) = tray_window(app) else {
        return;
    };
    for (user_id, drop) in drops {
        let account = accounts
            .iter()
            .find(|a| a.user_id == *user_id)
            .map(|a| window_account_label(&a.alias, &a.username, hidden, letters))
            .unwrap_or_else(|| "MultiGap".to_string());
        let (title, body) = drop_toast_text(&account, drop, hidden);
        platform::windows::show_tray_notification(tray, &title, &body);
    }
}

#[cfg(test)]
mod drop_toast_tests {
    use super::*;

    fn drop(kind: DropKind, reason: Option<DropReason>, code: Option<u32>, message: Option<&str>) -> ClientDrop {
        ClientDrop {
            kind,
            reason,
            code,
            message: message.map(String::from),
            since_ms: 0,
        }
    }

    #[test]
    fn the_notification_names_the_account_and_says_why() {
        let lost = drop(DropKind::Disconnected, Some(DropReason::ConnectionLost), Some(277), None);
        assert_eq!(
            drop_toast_text("Farm 1", &lost, false),
            ("Farm 1 dropped".to_string(), "Lost the connection (code 277)".to_string())
        );
        let crash = drop(DropKind::Crashed, None, None, None);
        assert_eq!(
            drop_toast_text("Farm 1", &crash, false).1,
            "The Roblox client closed without leaving the game"
        );
    }

    #[test]
    fn with_names_hidden_the_kick_text_stays_out_and_long_texts_are_cut() {
        let kick = drop(DropKind::Kicked, None, Some(267), Some("Kicked by SomeRealPlayer42"));
        assert_eq!(drop_toast_text("Fa******", &kick, true).1, "Kicked from the game (code 267)");
        assert_eq!(drop_toast_text("Farm", &kick, false).1, "Kicked: Kicked by SomeRealPlayer42");
        let long = "x".repeat(400);
        let (title, body) = drop_toast_text(&long, &drop(DropKind::Kicked, None, None, Some(&long)), false);
        assert_eq!(title.chars().count(), 63);
        assert_eq!(body.chars().count(), 255);
    }

    #[test]
    fn the_notification_is_off_unless_turned_on() {
        assert!(!drop_toast_enabled(""));
        assert!(!drop_toast_enabled("false"));
        assert!(drop_toast_enabled("true"));
    }
}
