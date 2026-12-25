pub mod acoustid;
pub mod apk;
pub mod apple_page;
pub mod art;
pub mod audd;
pub mod deezer;
pub mod devices;
pub mod filemsg;
pub mod filesdisk;
pub mod files;
pub mod filesnet;
pub mod filesxfer;
pub mod freespace;
mod google;
pub mod discord;
pub mod discord_file;
pub mod discord_login;
pub mod itunes;
pub mod jellyfin;
pub mod lastfm;
pub mod linklist;
pub mod listenbrainz;
pub mod dlna;
pub mod lrclib;
pub mod translate;
pub mod musicbrainz;
pub mod nearby;
pub mod oauth;
pub mod pin;
pub mod plex;
pub mod podcast;
pub mod radio_browser;
pub mod rooms;
#[cfg(all(feature = "rooms", not(target_os = "android")))]
pub mod roomlink;
#[cfg(all(feature = "rooms", not(target_os = "android")))]
pub mod roommeet;
#[cfg(feature = "rooms")]
pub mod roomsignal;
pub mod stun;
pub mod servers;
pub mod song_page;
pub mod soundcloud;
pub mod spotify_embed;
pub mod spotify_page;
pub mod subsonic;
pub mod sponsorblock;
pub mod youtube;
pub mod wikipedia;
pub mod ytmusic;
pub mod ytweb;

pub use google::go_on_waiting;
pub use music_core::searchpace::{refused, unreached};
use std::sync::LazyLock;
use std::time::Duration;

/// One HTTP client for every service: connections and TLS sessions are kept and reused. A client per call (or per
/// command: the YouTube Music handle is made for each one) opened a new TCP + TLS connection for every request.
/// A server that says nothing for 30 s is given up on; one that is only slow goes on. What plays as it comes: `streams`.
pub fn http() -> reqwest::Client {
    static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| patient(Duration::from_secs(30)));
    HTTP.clone()
}

/// A client that waits `silence` at most for the next byte, never a limit on the whole answer.
fn patient(silence: Duration) -> reqwest::Client {
    builder().connect_timeout(CONNECT).read_timeout(silence).build().unwrap_or_default()
}

const CONNECT: Duration = Duration::from_secs(10);

/// For a radio station or an episode played as it comes: only the connection is timed, a paused stream is silent for
/// as long as it likes.
pub(crate) fn streams() -> reqwest::Client {
    static STREAMS: LazyLock<reqwest::Client> = LazyLock::new(|| builder().connect_timeout(CONNECT).build().unwrap_or_default());
    STREAMS.clone()
}

/// A client builder with what every client gets: `Noted`, and Android's TLS.
pub(crate) fn builder() -> reqwest::ClientBuilder {
    tls(reqwest::Client::builder().dns_resolver(Noted))
}

/// rustls's cryptography, the same everywhere the app uses rustls: ring. Deprecated since 0.23.48 only for having no
/// post-quantum key exchange; the other one, aws-lc-rs, is C code to build for every platform.
pub(crate) fn tls_provider() -> std::sync::Arc<rustls::crypto::CryptoProvider> {
    #[allow(deprecated)]
    static PROVIDER: LazyLock<std::sync::Arc<rustls::crypto::CryptoProvider>> = LazyLock::new(|| std::sync::Arc::new(rustls::crypto::ring::default_provider()));
    PROVIDER.clone()
}

/// Android has no OpenSSL to link: rustls with ring and Mozilla's roots (webpki-roots); elsewhere the system's TLS.
#[cfg(target_os = "android")]
pub(crate) fn tls(b: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    let roots = rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = rustls::ClientConfig::builder_with_provider(tls_provider())
        .with_safe_default_protocol_versions()
        .expect("ring: TLS 1.2 and 1.3")
        .with_root_certificates(roots)
        .with_no_client_auth();
    b.use_preconfigured_tls(config)
}

#[cfg(not(target_os = "android"))]
pub(crate) fn tls(b: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    b
}

/// The system's resolver, like reqwest's own, noting each host it's asked for (Settings › Privacy, `music_core::netlog`):
/// every client the app builds gets it. Once per connection: a kept one carries many requests.
pub struct Noted;

impl reqwest::dns::Resolve for Noted {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_owned();
        music_core::netlog::note(&host, music_core::netlog::Via::App, false);
        Box::pin(async move {
            let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
            Ok(Box::new(addrs.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

#[cfg(test)]
mod tests {
    use reqwest::dns::Resolve;
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// A server that takes the connection and says nothing used to hold the call for good.
    #[tokio::test]
    async fn a_silent_server_is_given_up_on_and_a_slow_one_is_not() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (_silent, _) = listener.accept().await.unwrap();
            let (mut slow, _) = listener.accept().await.unwrap();
            let _ = slow.read(&mut [0; 1024]).await;
            slow.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 5\r\n\r\n").await.unwrap();
            // Longer than the limit in all, never that long without a byte.
            for byte in b"hello" {
                tokio::time::sleep(Duration::from_millis(200)).await;
                slow.write_all(&[*byte]).await.unwrap();
            }
        });
        let client = super::patient(Duration::from_millis(600));
        let asked = tokio::time::timeout(Duration::from_secs(10), client.get(&url).send()).await.expect("still waiting");
        assert!(asked.unwrap_err().is_timeout());
        assert_eq!(client.get(&url).send().await.unwrap().text().await.unwrap(), "hello");
    }

    #[tokio::test]
    async fn noted_resolves_like_the_system() {
        let addrs: Vec<_> = super::Noted.resolve("localhost".parse().unwrap()).await.unwrap().collect();
        assert!(addrs.iter().any(|a| a.ip().is_loopback()));
        // Through a client: the port is the URL's, not the resolver's 0.
        let mut s = mockito::Server::new_async().await;
        s.mock("GET", "/").with_body("hi").create_async().await;
        let url = format!("http://localhost:{}/", s.socket_address().port());
        assert_eq!(super::http().get(url).send().await.unwrap().text().await.unwrap(), "hi");
    }
}
