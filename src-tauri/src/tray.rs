//! Notification area icon: current track, play / pause, next, previous, show window, quit.
//! Menu actions go to the UI as `media-key`, like media keys.

use crate::lang;
use crate::media::NowPlaying;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Wry};

pub struct Tray {
    icon: TrayIcon,
    now: MenuItem<Wry>,
    toggle: MenuItem<Wry>,
    next: MenuItem<Wry>,
    prev: MenuItem<Wry>,
    show: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    /// Last track shown: relabeling in another language keeps it.
    last: Mutex<Option<NowPlaying>>,
}

/// Tooltip and menu header. Windows cuts tooltips at 127 UTF-16 units.
pub fn label(now: Option<&NowPlaying>) -> String {
    let Some(n) = now else { return crate::identity::PRODUCT.into() };
    let text = format!("{} · {}", n.title, n.artist);
    let (mut out, mut units) = (String::new(), 0);
    for c in text.chars() {
        if units + c.len_utf16() > 120 {
            out.push('…');
            break;
        }
        units += c.len_utf16();
        out.push(c);
    }
    out
}

impl Tray {
    pub fn install(app: &AppHandle) -> tauri::Result<Self> {
        let now = MenuItem::with_id(app, "now", lang::tr("Nothing playing"), false, None::<&str>)?;
        let toggle = MenuItem::with_id(app, "toggle", lang::tr("Play"), false, None::<&str>)?;
        let next = MenuItem::with_id(app, "next", lang::tr("Next"), true, None::<&str>)?;
        let prev = MenuItem::with_id(app, "previous", lang::tr("Previous"), true, None::<&str>)?;
        let show = MenuItem::with_id(app, "show", lang::tr("Show Legato"), true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", lang::tr("Quit"), true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&now, &PredefinedMenuItem::separator(app)?, &toggle, &next, &prev, &PredefinedMenuItem::separator(app)?, &show, &quit])?;
        let mut builder = TrayIconBuilder::with_id("main")
            .tooltip(crate::identity::PRODUCT)
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, e| match e.id.as_ref() {
                "show" => show_main(app),
                "quit" => crate::background::quit(app),
                key @ ("toggle" | "next" | "previous") => {
                    crate::background::wake(app);
                    let _ = app.emit_to("main", "media-key", key);
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, e| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                    show_main(tray.app_handle());
                }
            });
        // Windows draws the notification area at its small icon size (16 px at 100 %): the app icon's own drawing for
        // that size, not the window's 32 px one shrunk. Elsewhere, the window's.
        #[cfg(windows)]
        let drawn = {
            use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSMICON};
            tauri::image::Image::from_app_icon_resource(unsafe { GetSystemMetrics(SM_CXSMICON) }.max(16) as u32).ok()
        };
        #[cfg(not(windows))]
        let drawn: Option<tauri::image::Image> = None;
        if let Some(icon) = drawn.or_else(|| app.default_window_icon().cloned()) {
            builder = builder.icon(icon);
        }
        // Flatpak's sandbox: the panel outside reads the icon's file, so it goes where both see it.
        #[cfg(target_os = "linux")]
        if let Some(folder) = crate::desktop_file::flatpak().and_then(|id| crate::desktop_file::shared_runtime_folder(std::env::var_os("XDG_RUNTIME_DIR"), &id)) {
            builder = builder.temp_dir_path(folder.join("tray-icon"));
        }
        Ok(Self { icon: builder.build(app)?, now, toggle, next, prev, show, quit, last: Mutex::default() })
    }

    pub fn update(&self, now: Option<&NowPlaying>) -> tauri::Result<()> {
        *self.last.lock().unwrap() = now.cloned();
        let text = label(now);
        self.icon.set_tooltip(Some(&text))?;
        self.now.set_text(if now.is_some() { text.as_str() } else { lang::tr("Nothing playing") })?;
        self.toggle.set_text(if now.is_some_and(|n| n.playing) { lang::tr("Pause") } else { lang::tr("Play") })?;
        self.toggle.set_enabled(now.is_some())
    }

    /// Interface language changed.
    pub fn relabel(&self) -> tauri::Result<()> {
        self.next.set_text(lang::tr("Next"))?;
        self.prev.set_text(lang::tr("Previous"))?;
        self.show.set_text(lang::tr("Show Legato"))?;
        self.quit.set_text(lang::tr("Quit"))?;
        let last = self.last.lock().unwrap().clone();
        self.update(last.as_ref())
    }
}

/// Whether an icon in the notification area can show: always, but on Linux, where a desktop may have nowhere to put it
/// (GNOME without an extension). Asked each time: the desktop's tray may start after the app.
#[cfg(not(target_os = "linux"))]
pub fn host_seen() -> bool {
    true
}

#[cfg(target_os = "linux")]
pub fn host_seen() -> bool {
    let owned = || -> zbus::Result<bool> {
        let connection = zbus::blocking::Connection::session()?;
        Ok(zbus::blocking::fdo::DBusProxy::new(&connection)?.name_has_owner("org.kde.StatusNotifierWatcher".try_into()?)?)
    };
    owned().unwrap_or(false)
}

/// Restore and focus the main window (hidden in the tray, minimized or behind others).
pub fn show_main(app: &AppHandle) {
    crate::background::show(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn np(title: &str) -> NowPlaying {
        NowPlaying { title: title.into(), artist: "Daft Punk".into(), album: None, playing: true, wanted: true, position_ms: 0, duration_ms: None, youtube: false }
    }

    #[test]
    fn label_names_track_and_fits_tooltip() {
        assert_eq!(label(None), crate::identity::PRODUCT);
        assert_eq!(label(Some(&np("Get Lucky"))), "Get Lucky · Daft Punk");
        let long = label(Some(&np(&"é".repeat(300))));
        assert!(long.ends_with('…'));
        assert!(long.encode_utf16().count() <= 127);
    }
}
