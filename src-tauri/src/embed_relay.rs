//! Linux: YouTube refuses an embed with no http page around it (WebKitGTK sends no Referer from `tauri://`), so there
//! the embed sits in one fixed page, served to this PC only, which passes the player's messages both ways.

/// Where that page is served, started on the first ask and kept while the app runs. None: this system's own page is
/// http, or the app runs from its dev server (http too), and the embed needs no page around it.
#[tauri::command]
pub async fn embed_host() -> Option<String> {
    #[cfg(target_os = "linux")]
    if !tauri::is_dev() {
        static HOST: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
        return HOST.get_or_init(server::start).clone();
    }
    None
}

#[cfg(any(target_os = "linux", test))]
mod server {
    use base64::Engine;
    use sha2::{Digest, Sha256};
    use std::io::Write;
    use std::net::{Ipv4Addr, TcpListener, TcpStream};
    use std::sync::Arc;
    use std::time::Duration;

    /// The whole page's script. Messages go through only between the app (its parent) and YouTube (its frame); the
    /// address's query is the embed's own (youtube.ts `relayUrl`).
    pub(super) const SCRIPT: &str = r#"
const APP = 'tauri://localhost'
const YOUTUBE = 'https://www.youtube.com'
const player = document.createElement('iframe')
player.allow = 'autoplay; encrypted-media; picture-in-picture'
player.referrerPolicy = 'strict-origin-when-cross-origin'
Object.assign(player.style, { position: 'fixed', top: '0', left: '0', width: '100%', height: '100%', border: '0' })
addEventListener('message', (event) => {
  if (event.source === parent && event.origin === APP) player.contentWindow.postMessage(event.data, YOUTUBE)
  else if (event.source === player.contentWindow && event.origin === YOUTUBE) parent.postMessage(event.data, APP)
})
player.src = YOUTUBE + '/embed/' + location.search.slice(1)
document.body.append(player)
"#;

    /// Serves the page on a free port of the loopback address; the page's origin.
    pub(super) fn start() -> Option<String> {
        let bound = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).and_then(|listener| {
            let port = listener.local_addr()?.port();
            std::thread::Builder::new().name("embed-relay".into()).spawn(move || serve(listener))?;
            Ok(format!("http://127.0.0.1:{port}"))
        });
        bound.inspect_err(|error| crate::diag::warn("youtube", "the embed's local page failed to start", &error.to_string())).ok()
    }

    fn serve(listener: TcpListener) {
        let open = Arc::default();
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            };
            // A thread each: a connection opened ahead and left silent holds up no other.
            crate::remote::answer_apart(&open, "embed-relay-ask", move || drop(answer(stream)));
        }
    }

    fn answer(mut stream: TcpStream) -> std::io::Result<()> {
        stream.set_write_timeout(Some(Duration::from_secs(10)))?;
        let head = crate::remote::read_head(&mut stream, Duration::from_secs(10))?;
        stream.write_all(response(&head).as_bytes())
    }

    /// The page for `GET /embed`, nothing for anything else. No part of the request is written back.
    pub(super) fn response(head: &str) -> String {
        let mut words = head.split_whitespace();
        let page_asked = words.next() == Some("GET") && words.next().is_some_and(|target| target.split('?').next() == Some("/embed"));
        if !page_asked {
            return "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into();
        }
        let page = format!("<!doctype html><meta charset=\"utf-8\"><title>YouTube</title><body><script>{SCRIPT}</script>");
        let script_hash = base64::engine::general_purpose::STANDARD.encode(Sha256::digest(SCRIPT));
        let policy = format!("default-src 'none'; script-src 'sha256-{script_hash}'; frame-src https://www.youtube.com; frame-ancestors tauri://localhost");
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nContent-Security-Policy: {policy}\r\nReferrer-Policy: strict-origin-when-cross-origin\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n{page}",
            page.len()
        )
    }
}

#[cfg(test)]
mod tests {
    use super::server::{SCRIPT, response, start};
    use base64::Engine;
    use sha2::{Digest, Sha256};
    use std::io::{Read, Write};
    use std::net::TcpStream;

    #[test]
    fn the_page_is_served_on_this_pc() {
        let host = start().unwrap();
        let address = host.strip_prefix("http://").unwrap();
        assert!(address.starts_with("127.0.0.1:"), "{address}");
        let mut stream = TcpStream::connect(address).unwrap();
        stream.write_all(b"GET /embed?abc123?autoplay=1 HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut served = String::new();
        stream.read_to_string(&mut served).unwrap();
        assert_eq!(served, response("GET /embed HTTP/1.1"));
        assert!(!served.contains("abc123"), "the request stays out of the page");
    }

    #[test]
    fn a_crowd_of_silent_connections_is_not_kept() {
        let host = start().unwrap();
        let address = host.strip_prefix("http://").unwrap();
        let mut crowd: Vec<_> = (0..12).map(|_| TcpStream::connect(address).unwrap()).collect();
        // The last one: closed at once (0 bytes or a reset), not after the time a silent one is given.
        let last = crowd.last_mut().unwrap();
        last.set_read_timeout(Some(std::time::Duration::from_secs(3))).unwrap();
        let closed = match last.read(&mut [0u8; 1]) {
            Ok(read) => read == 0,
            Err(error) => error.kind() == std::io::ErrorKind::ConnectionReset,
        };
        assert!(closed);
    }

    #[test]
    fn the_page_comes_with_its_policy() {
        let served = response("GET /embed HTTP/1.1\r\n\r\n");
        let (head, page) = served.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("HTTP/1.1 200 OK"), "{head}");
        let script = page.split_once("<script>").unwrap().1.strip_suffix("</script>").unwrap();
        let hash = base64::engine::general_purpose::STANDARD.encode(Sha256::digest(script));
        let policy = format!("Content-Security-Policy: default-src 'none'; script-src 'sha256-{hash}'; frame-src https://www.youtube.com; frame-ancestors tauri://localhost\r\n");
        assert!(head.contains(&policy), "{head}");
        assert!(head.contains("Referrer-Policy: strict-origin-when-cross-origin\r\n") && head.contains("Cache-Control: no-store\r\n"), "{head}");
        assert!(head.contains(&format!("Content-Length: {}\r\n", page.len())), "{head}");
    }

    #[test]
    fn nothing_else_is_served() {
        for head in ["GET / HTTP/1.1", "GET /embed/x HTTP/1.1", "GET /embedded HTTP/1.1", "GET /x?/embed HTTP/1.1", "POST /embed HTTP/1.1", "HEAD /embed HTTP/1.1", ""] {
            assert!(response(head).starts_with("HTTP/1.1 404"), "{head}");
        }
    }

    #[test]
    fn messages_pass_only_between_the_app_and_youtube() {
        assert!(SCRIPT.contains("event.source === parent && event.origin === APP) player.contentWindow.postMessage(event.data, YOUTUBE)"));
        assert!(SCRIPT.contains("event.source === player.contentWindow && event.origin === YOUTUBE) parent.postMessage(event.data, APP)"));
    }

    #[test]
    fn linux_lets_the_app_frame_the_page() {
        let policy = |config: &str| serde_json::from_str::<serde_json::Value>(config).unwrap()["app"]["security"]["csp"].as_str().unwrap().to_owned();
        let framed = policy(include_str!("../tauri.conf.json")).replace("frame-src https://www.youtube.com", "frame-src https://www.youtube.com http://127.0.0.1:*");
        for config in [include_str!("../tauri.linux.conf.json"), include_str!("../tauri.lite-linux.conf.json")] {
            assert_eq!(policy(config), framed);
        }
    }
}
