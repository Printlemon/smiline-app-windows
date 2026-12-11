//! Central settings. Change DEFAULT_URL here if the dashboard moves.
//! For testing against another server, start the app with the environment
//! variable SMILINE_URL set (for example http://localhost:8080).

use std::sync::OnceLock;
use std::time::Duration;
use url::Url;

const DEFAULT_URL: &str = "https://smiline.me";

/// Where installed apps look for new versions (a file the build publishes
/// with every GitHub Release).
pub const UPDATE_INFO_URL: &str =
    "https://github.com/Printlemon/smiline-app-windows/releases/latest/download/latest.json";
pub const RELEASES_URL: &str = "https://github.com/Printlemon/smiline-app-windows/releases";

pub const UPDATE_CHECK_INTERVAL: Duration = Duration::from_secs(4 * 60 * 60);
pub const FIRST_UPDATE_CHECK_DELAY: Duration = Duration::from_secs(15);
pub const RECONNECT_INTERVAL: Duration = Duration::from_secs(5);

/// Height of the app's own top bar, in logical pixels.
pub const TOOLBAR_HEIGHT: f64 = 44.0;

pub fn base_url() -> &'static Url {
    static BASE: OnceLock<Url> = OnceLock::new();
    BASE.get_or_init(|| {
        let raw = std::env::var("SMILINE_URL").unwrap_or_default();
        let raw = raw.trim().trim_end_matches('/');
        Url::parse(if raw.is_empty() { DEFAULT_URL } else { raw })
            .or_else(|_| Url::parse(DEFAULT_URL))
            .unwrap()
    })
}

fn base_str() -> String {
    base_url().as_str().trim_end_matches('/').to_string()
}

/// The dashboard's index.php sends the lab to the dashboard, doctors to
/// their portal and anyone signed out to the sign-in page.
pub fn start_url() -> Url {
    Url::parse(&format!("{}/", base_str())).unwrap()
}

pub fn page_url(path: &str) -> Url {
    Url::parse(&format!("{}/{}", base_str(), path.trim_start_matches('/'))).unwrap()
}

fn base_host() -> String {
    let host = base_url().host_str().unwrap_or("");
    host.strip_prefix("www.").unwrap_or(host).to_string()
}

/// Only the dashboard's own pages open inside the app; everything else
/// (WhatsApp, maps, email...) opens in the normal browser.
pub fn is_allowed(url: &Url) -> bool {
    let base = base_url();
    let host = base_host();
    let Some(h) = url.host_str() else { return false };
    url.scheme() == base.scheme()
        && (h == host || h == format!("www.{host}"))
        && url.port_or_known_default() == base.port_or_known_default()
}
