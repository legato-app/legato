//! Words the shell shows itself (tray menu, taskbar buttons, error boxes) in the interface's language, which the UI sets
//! (`set_ui_language`); until it does, the saved one (`start`). The interface's own texts live in `ui/src/shared/i18n`.

use std::sync::atomic::{AtomicU8, Ordering};

/// 0 = English, 1 = French. Same order as `LANGS`.
static CURRENT: AtomicU8 = AtomicU8::new(0);
const LANGS: [&str; 2] = ["en", "fr"];

const FRENCH: &[(&str, &str)] = &[
    ("Nothing playing", "Rien en lecture"),
    ("Play", "Lecture"),
    ("Pause", "Pause"),
    ("Next", "Suivant"),
    ("Previous", "Précédent"),
    ("Show Legato", "Afficher Legato"),
    ("Quit", "Quitter"),
    ("Legato's window stopped working several times in a row, so the music was stopped.", "La fenêtre de Legato a cessé de fonctionner plusieurs fois de suite : la musique a été arrêtée."),
    ("Legato's window took too long to open.", "La fenêtre de Legato a mis trop de temps à s'ouvrir."),
    ("Load it again", "La recharger"),
    // `stop_with` (lib.rs).
    ("Legato can't move your library and settings to its new folder ({detail}). Close Music App if it still runs, then start Legato again.", "Legato ne peut pas déplacer votre bibliothèque et vos réglages vers son nouveau dossier ({detail}). Fermez Music App si elle tourne encore, puis relancez Legato."),
    ("This library was made by a newer version of Legato (schema {detail}). Update the app.", "Cette bibliothèque vient d'une version plus récente de Legato (schéma {detail}). Mettez l'application à jour."),
    ("Legato can't open its library. Copies made before updates and each day sit next to it (library-before-v*.db, library-daily.db).\n\n{detail}", "Legato ne peut pas ouvrir sa bibliothèque. Des copies faites avant les mises à jour et chaque jour sont à côté (library-before-v*.db, library-daily.db).\n\n{detail}"),
];

/// Before the page can say: the language in the saved settings (`ui`), else the system's.
#[cfg(desktop)]
pub fn start(ui: Option<&serde_json::Value>) {
    set(&code(ui.and_then(|ui| ui.get("language")?.as_str()), &system()));
}

/// As the page resolves it (`resolveLang`), from the system's first language only.
#[cfg(desktop)]
fn code(setting: Option<&str>, system: &str) -> String {
    let asked = setting.filter(|s| *s != "system").unwrap_or(system);
    asked.split(['-', '_', '.']).next().unwrap_or_default().to_lowercase()
}

/// `fr-FR` (Windows), `fr_FR.UTF-8` (Linux); empty when it doesn't say.
#[cfg(desktop)]
fn system() -> String {
    #[cfg(windows)]
    let first = windows_registry::CURRENT_USER.open(r"Control Panel\International\User Profile").and_then(|key| key.get_multi_string("Languages")).ok().and_then(|all| all.into_iter().next());
    #[cfg(not(windows))]
    let first = ["LC_ALL", "LC_MESSAGES", "LANG"].iter().filter_map(|name| std::env::var(name).ok()).find(|value| !value.is_empty());
    first.unwrap_or_default()
}

/// Language code from the UI; true when it changed. Unknown codes = English.
pub fn set(code: &str) -> bool {
    let i = LANGS.iter().position(|l| *l == code).unwrap_or(0) as u8;
    CURRENT.swap(i, Ordering::Relaxed) != i
}

/// English text → the current language's (English when there's no translation).
pub fn tr(en: &'static str) -> &'static str {
    match CURRENT.load(Ordering::Relaxed) {
        1 => FRENCH.iter().find(|(k, _)| *k == en).map_or(en, |(_, v)| v),
        _ => en,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_shell_word_has_its_french() {
        // Texts passed to lang::tr in the shell's own files.
        for file in [include_str!("tray.rs"), include_str!("thumbbar.rs"), include_str!("webview_watch.rs")] {
            for part in file.split("lang::tr(\"").skip(1) {
                let word = &part[..part.find('"').unwrap()];
                assert!(FRENCH.iter().any(|(k, _)| *k == word), "no French for {word:?}");
            }
        }
        for part in include_str!("lib.rs").split("stop_with(\"").skip(1) {
            let word = part[..part.find('"').unwrap()].replace("\\n", "\n");
            assert!(FRENCH.iter().any(|(k, _)| *k == word), "no French for {word:?}");
        }
    }

    #[test]
    fn the_saved_language_speaks_first_else_the_systems() {
        assert_eq!(code(Some("fr"), "en-US"), "fr");
        assert_eq!(code(Some("en"), "fr-FR"), "en");
        for unsaid in [None, Some("system")] {
            assert_eq!(code(unsaid, "fr-FR"), "fr");
            assert_eq!(code(unsaid, "fr_FR.UTF-8"), "fr");
            assert_eq!(code(unsaid, ""), "");
        }
    }

    #[test]
    fn switches_and_falls_back() {
        assert!(set("fr"));
        assert!(!set("fr"));
        assert_eq!(tr("Quit"), "Quitter");
        assert_eq!(tr("Unknown words"), "Unknown words");
        assert!(set("xx"));
        assert_eq!(tr("Quit"), "Quit");
    }
}
