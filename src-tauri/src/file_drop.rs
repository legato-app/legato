//! Windows: files dropped on the window. The page gets the drop (wry's own handler, off in `lib.rs`: it took files on
//! disk only, so a link dragged from Discord was refused), hands its `File` objects back over WebView2's message channel
//! (`ui/src/features/library/windowDrop.ts`), and their paths come out here, back to the page as `files-dropped`. A page
//! can't make up a path: only a file the user dropped or picked carries one.

use tauri::{AppHandle, Emitter, Manager, Url};
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2};
use webview2_com::{WebMessageReceivedEventHandler, take_pwstr};
use windows::core::{Interface, PWSTR};

/// The message that comes with the files. An object, not a string: Tauri reads every string as one of its own calls.
const MARK: &str = r#"{"legatoDrop":true}"#;

/// Where the app's own page comes from: the dev server under `pnpm dev`, else Tauri's address on Windows.
fn app_page(app: &AppHandle) -> Url {
    let dev_server = app.config().build.dev_url.clone().filter(|_| tauri::is_dev());
    dev_server.unwrap_or_else(|| Url::parse("http://tauri.localhost").expect("a fixed address"))
}

/// Trust boundary: files are taken from the app's own page alone (its origin whole, not a prefix of the address).
fn same_origin(source: &str, page: &Url) -> bool {
    Url::parse(source).is_ok_and(|source| source.origin() == page.origin())
}

pub fn install(webview: &tauri::Webview) -> tauri::Result<()> {
    let app = webview.app_handle().clone();
    let page = app_page(&app);
    webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut source = PWSTR::null();
            args.Source(&mut source)?;
            if !same_origin(&take_pwstr(source), &page) {
                return Ok(());
            }
            let mut message = PWSTR::null();
            args.WebMessageAsJson(&mut message)?;
            if take_pwstr(message) != MARK {
                return Ok(());
            }
            let objects = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?.AdditionalObjects()?;
            let mut count = 0;
            objects.Count(&mut count)?;
            let paths: Vec<String> = (0..count)
                .filter_map(|index| {
                    let file = objects.GetValueAtIndex(index).ok()?.cast::<ICoreWebView2File>().ok()?;
                    let mut path = PWSTR::null();
                    file.Path(&mut path).ok()?;
                    Some(take_pwstr(path))
                })
                // A picture dragged out of another page is a file with no path.
                .filter(|path| !path.is_empty())
                .collect();
            if !paths.is_empty() {
                let _ = app.emit_to("main", "files-dropped", paths);
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = core.add_WebMessageReceived(&handler, &mut token);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_come_from_the_apps_own_page_only() {
        let page = Url::parse("http://tauri.localhost").unwrap();
        assert!(same_origin("http://tauri.localhost/", &page));
        assert!(same_origin("http://tauri.localhost/index.html?view=home", &page));
        for source in ["https://tauri.localhost/", "http://tauri.localhost.example.com/", "http://tauri.localhost:8080/", "https://www.youtube.com/watch?v=abcdefghijk", "file:///C:/page.html", ""] {
            assert!(!same_origin(source, &page), "{source}");
        }
        assert!(same_origin("http://localhost:5173/", &Url::parse("http://localhost:5173/").unwrap()));
    }
}
