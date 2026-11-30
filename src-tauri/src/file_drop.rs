//! Windows: files dropped on the window. The page gets the drop (wry's own handler, off in `lib.rs`: it took files on
//! disk only, so a link dragged from Discord was refused), hands its `File` objects back over WebView2's message channel
//! (`ui/src/features/library/windowDrop.ts`), and their paths come out here, back to the page as `files-dropped`. A page
//! can't make up a path: only a file the user dropped or picked carries one.

use tauri::{Emitter, Manager};
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2};
use webview2_com::{WebMessageReceivedEventHandler, take_pwstr};
use windows::core::{Interface, PWSTR};

/// The message that comes with the files. An object, not a string: Tauri reads every string as one of its own calls.
const MARK: &str = r#"{"legatoDrop":true}"#;

pub fn install(webview: &tauri::Webview) -> tauri::Result<()> {
    let app = webview.app_handle().clone();
    webview.with_webview(move |platform| unsafe {
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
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
