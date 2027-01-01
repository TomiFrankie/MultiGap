// Menu do ícone da bandeja: Show, "Launch preset" (um item por preset) e Quit.
// Ver docs/features/ui-layout.md ("Bandeja") e docs/features/presets.md.
//
// - Os itens levam **só o nome do preset** — nunca conta (o modo "Names
//   hidden" vale também aqui, e o menu da bandeja aparece por cima de tudo).
// - Clicar num preset **traz a janela à frente** e manda a tela rodar o launch
//   normal (evento `tray-launch-preset`): assim vale a pergunta de "conta
//   online" (Fix 4), que a janela conhece e o backend não. Com o app trancado
//   por inatividade (`app_is_locked`), a bandeja **recusa** (`tray-launch-blocked`),
//   e o submenu aparece desabilitado.
// - O submenu é refeito quando os presets mudam (salvar, apagar, restaurar
//   backup) e quando o app tranca/destranca (`refresh_tray_menu`).
// - **Rodar preset é PRO** (`ProFeature::LaunchPresets`, 13/11/2026): na build
//   grátis o menu é só Show e Quit — o submenu e o evento `tray-launch-preset`
//   só compilam com a feature `pro`. Licença vencida na PRO: o launch que a
//   janela roda recusa com `PRO_REQUIRED` e a janela de upgrade abre.

const TRAY_ID: &str = "main";
const TRAY_SHOW_ID: &str = "show";
const TRAY_QUIT_ID: &str = "quit";

/// A tela está trancada por inatividade (ideia 27)? A sobreposição de bloqueio
/// é só do frontend (deixa a janela `inert`), mas o lançar pela bandeja roda no
/// **backend** e não passa por ela — sem este sinal, qualquer um no PC abriria
/// um preset com o app trancado. O frontend liga/desliga via `set_app_locked`.
/// Começa destrancado; reinicia destrancado a cada processo, que é o certo.
static APP_LOCKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

// Só o submenu de presets (PRO) consulta.
#[allow(dead_code)]
pub(crate) fn app_is_locked() -> bool {
    APP_LOCKED.load(std::sync::atomic::Ordering::SeqCst)
}

/// O frontend liga ao trancar por inatividade e desliga ao destrancar.
#[tauri::command]
fn set_app_locked(app: AppHandle<Wry>, locked: bool) {
    APP_LOCKED.store(locked, std::sync::atomic::Ordering::SeqCst);
    // O submenu "Launch preset" passa a aparecer desabilitado enquanto trancado.
    refresh_tray_menu(&app);
}

fn build_tray_menu(app: &AppHandle<Wry>) -> tauri::Result<tauri::menu::Menu<Wry>> {
    let show = MenuItemBuilder::with_id(TRAY_SHOW_ID, "Show").build(app)?;
    let quit = MenuItemBuilder::with_id(TRAY_QUIT_ID, "Quit").build(app)?;
    #[allow(unused_mut)]
    let mut menu = MenuBuilder::new(app).item(&show);
    menu.separator().item(&quit).build()
}

/// Refaz o menu da bandeja (presets mudaram). Falha só vai para o log: o menu
/// antigo continua funcionando, e um preset que sumiu responde "no longer exists".
fn refresh_tray_menu(app: &AppHandle<Wry>) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    match build_tray_menu(app) {
        Ok(menu) => {
            if let Err(e) = tray.set_menu(Some(menu)) {
                eprintln!("Tray menu refresh failed: {e}");
            }
        }
        Err(e) => eprintln!("Tray menu build failed: {e}"),
    }
}

/// Traz a janela principal de volta: aparece, sai do minimizado e ganha o
/// foco, nessa ordem. É o único lugar que faz isso — bandeja (Show e clique no
/// ícone), segunda cópia do app e clique num preset passam por aqui.
fn show_main_window(app: &AppHandle<Wry>) {
    if let Some(main) = app.get_webview_window("main") {
        // Cada passo é melhor esforço: falhar um não impede os outros.
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

fn handle_tray_menu_event(app: &AppHandle<Wry>, menu_id: &str) {
    match menu_id {
        TRAY_SHOW_ID => show_main_window(app),
        TRAY_QUIT_ID => app.exit(0),
        _ => {}
    }
}

#[cfg(test)]
mod tray_menu_tests {
    #[allow(unused_imports)]
    use super::*;

    #[test]
    fn the_tray_never_shows_account_data() {
        // Modo "Names hidden": o menu da bandeja não passa pela máscara da
        // tela, então não pode ter conta nenhuma. Só o nome do preset.
        let source = include_str!("tray.rs");
        let production = source.split("#[cfg(test)]").next().unwrap_or_default();
        for forbidden in ["AccountStore", "username", "alias", "user_ids"] {
            assert!(!production.contains(forbidden), "found {forbidden}");
        }
    }
}
