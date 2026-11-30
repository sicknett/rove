//! Subtitle files the page found on the web, kept for the player.
//!
//! mpv adds a subtitle from an address it fetches itself (`sub-add <http address>`). It cannot
//! reach the page's own origin: `http://rove.localhost` is answered inside the web view and is
//! no real server. So a subtitle the page downloaded (and took out of its zip, if it came in
//! one) is handed to the shell, which keeps the file in the data folder and serves it to mpv
//! from a listener on this PC only:
//!
//! - `PUT /__api/subtitle/<name>` with the file's bytes keeps it and answers `{url}`.
//! - `GET /__api/subtitle/<name>` answers `{url}` when that file is already kept, 404 when not,
//!   so playing the same subtitle again costs no download.
//! - `http://127.0.0.1:<port>/<token>/<name>` is the address mpv is given. The listener is bound
//!   to the loopback address, answers GET and HEAD for kept files under this run's random token
//!   and nothing else, and names are plain file names with a subtitle extension.
//!
//! Kept files are the person's own downloads; the oldest go once there are more than `KEEP`.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use serde_json::json;
use wry::http::Response;

/// A subtitle is text: a megabyte is already a long film. This leaves room for image-based ones.
const MAX_BYTES: usize = 16 * 1024 * 1024;
const KEEP: usize = 300;
const EXTENSIONS: &[&str] = &["srt", "ass", "ssa", "vtt", "sub", "smi", "txt"];

struct Subs {
    dir: PathBuf,
    port: u16,
    token: String,
}

static SUBS: OnceLock<Option<Subs>> = OnceLock::new();

/// Letters, digits, `-`, `_` and `.` only, no leading dot, and one of the subtitle extensions.
fn safe_name(name: &str) -> Option<&str> {
    let plain = !name.is_empty() && name.len() <= 96 && !name.starts_with('.') && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
    (plain && ext.is_some_and(|e| EXTENSIONS.contains(&e.as_str()))).then_some(name)
}

/// 128 unguessable bits without a dependency: the standard library seeds each `RandomState`
/// from the system's random source.
fn random_token() -> String {
    let word = || RandomState::new().build_hasher().finish();
    format!("{:016x}{:016x}", word(), word())
}

fn json_response(status: u16, value: &serde_json::Value) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json")
        .header("Cache-Control", "no-store")
        .body(value.to_string().into_bytes())
        .unwrap()
}

impl Subs {
    fn start(data_dir: &Path) -> Option<Subs> {
        let dir = data_dir.join("subtitles");
        if let Err(e) = std::fs::create_dir_all(&dir) {
            log::warn!("subtitles: no folder to keep them in: {e}");
            return None;
        }
        prune(&dir, KEEP);
        let listener = match TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))) {
            Ok(l) => l,
            Err(e) => {
                log::warn!("subtitles: could not open a local port: {e}");
                return None;
            }
        };
        let port = listener.local_addr().ok()?.port();
        let token = random_token();
        let (serve_dir, serve_token) = (dir.clone(), token.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (dir, token) = (serve_dir.clone(), serve_token.clone());
                std::thread::spawn(move || answer(stream, &dir, &token, port));
            }
        });
        log::info!("subtitles: serving kept files to the player on a local port");
        Some(Subs { dir, port, token })
    }

    fn url(&self, name: &str) -> String {
        format!("http://127.0.0.1:{}/{}/{}", self.port, self.token, name)
    }
}

/// Removes the oldest files beyond `keep`.
fn prune(dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let meta = e.metadata().ok()?;
            meta.is_file().then(|| (meta.modified().unwrap_or(std::time::UNIX_EPOCH), e.path()))
        })
        .collect();
    if files.len() <= keep {
        return;
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, path) in files.into_iter().skip(keep) {
        let _ = std::fs::remove_file(path);
    }
}

/// The file a request line asks for, when it is a GET or HEAD for `/<token>/<name>`.
fn requested<'a>(line: &'a str, token: &str) -> Option<(&'a str, bool)> {
    let mut parts = line.split_whitespace();
    let method = parts.next()?;
    let path = parts.next()?;
    if !parts.next().is_some_and(|v| v.starts_with("HTTP/1.")) || parts.next().is_some() {
        return None;
    }
    let head = match method {
        "GET" => false,
        "HEAD" => true,
        _ => return None,
    };
    let (given, name) = path.strip_prefix('/')?.split_once('/')?;
    // The whole token is compared whatever it starts with, so a guess learns nothing from timing.
    let same = given.len() == token.len() && given.bytes().zip(token.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0;
    (same && safe_name(name).is_some()).then_some((name, head))
}

fn answer(mut stream: TcpStream, dir: &Path, token: &str, port: u16) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });
    let mut line = String::new();
    if std::io::Read::take(&mut reader, 4096).read_line(&mut line).is_err() {
        return;
    }
    let wanted = requested(line.trim_end(), token).map(|(name, head)| (name.to_string(), head));
    // The rest of the request: only the Host line matters. A page elsewhere that points a name
    // of its own at this PC (DNS rebinding) sends that name, not this address.
    let mut host_ok = true;
    let mut seen = 0usize;
    loop {
        let mut header = String::new();
        match std::io::Read::take(&mut reader, 4096).read_line(&mut header) {
            Ok(0) | Err(_) => break,
            Ok(n) => seen += n,
        }
        let header = header.trim_end();
        if header.is_empty() || seen > 16 * 1024 {
            break;
        }
        if let Some((name, value)) = header.split_once(':')
            && name.eq_ignore_ascii_case("host")
        {
            let value = value.trim();
            host_ok = value == format!("127.0.0.1:{port}") || value == format!("localhost:{port}");
        }
    }
    let body = match &wanted {
        Some((name, _)) if host_ok => std::fs::read(dir.join(name)).ok(),
        _ => None,
    };
    let head_only = wanted.as_ref().is_some_and(|(_, head)| *head);
    let (status, body) = match body {
        Some(bytes) => ("200 OK", bytes),
        None => ("404 Not Found", Vec::new()),
    };
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", body.len());
    if stream.write_all(head.as_bytes()).is_ok() && !head_only {
        let _ = stream.write_all(&body);
    }
    let _ = stream.flush();
}

/// Answers `/__api/subtitle/<name>`; `None` for any other path, which is not this module's.
pub fn handle(data_dir: &Path, method: &str, rest: &str, body: &[u8]) -> Option<Response<Vec<u8>>> {
    let name = rest.strip_prefix("subtitle/")?;
    let Some(subs) = SUBS.get_or_init(|| Subs::start(data_dir)) else {
        return Some(json_response(503, &json!({ "error": "The player cannot be handed subtitle files on this PC." })));
    };
    let Some(name) = safe_name(name) else { return Some(json_response(400, &json!({ "error": "bad name" }))) };
    let path = subs.dir.join(name);
    Some(match method {
        "GET" if path.is_file() => json_response(200, &json!({ "url": subs.url(name) })),
        "GET" => json_response(404, &json!({ "error": "none" })),
        "PUT" if body.is_empty() || body.len() > MAX_BYTES => json_response(400, &json!({ "error": "not a subtitle file" })),
        "PUT" => {
            let tmp = subs.dir.join(format!("{name}.part~"));
            match std::fs::write(&tmp, body).and_then(|()| std::fs::rename(&tmp, &path)) {
                Ok(()) => json_response(200, &json!({ "url": subs.url(name) })),
                Err(e) => {
                    let _ = std::fs::remove_file(&tmp);
                    log::warn!("subtitles: could not keep a file: {e}");
                    json_response(500, &json!({ "error": "could not save" }))
                }
            }
        }
        _ => json_response(405, &json!({ "error": "unknown" })),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rove-subs-test-{tag}-{}", random_token()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn get(port: u16, request: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(request.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    #[test]
    fn names_are_plain_subtitle_file_names() {
        for ok in ["os-123.srt", "subdl-ab_c.ASS", "a.b.vtt"] {
            assert!(safe_name(ok).is_some(), "{ok}");
        }
        for bad in ["", ".srt", "x.exe", "x", "../x.srt", "a/b.srt", "a\\b.srt", "x.srt.part~", "a b.srt", "x.srt?y", "ü.srt"] {
            assert!(safe_name(bad).is_none(), "{bad}");
        }
        assert!(safe_name(&format!("{}.srt", "a".repeat(100))).is_none());
    }

    #[test]
    fn tokens_differ_and_are_long() {
        let (a, b) = (random_token(), random_token());
        assert_eq!(a.len(), 32);
        assert_ne!(a, b);
    }

    #[test]
    fn only_a_get_for_a_kept_file_under_the_token_is_understood() {
        let t = "0123456789abcdef0123456789abcdef";
        assert_eq!(requested(&format!("GET /{t}/a.srt HTTP/1.1"), t), Some(("a.srt", false)));
        assert_eq!(requested(&format!("HEAD /{t}/a.srt HTTP/1.0"), t), Some(("a.srt", true)));
        for line in [
            format!("POST /{t}/a.srt HTTP/1.1"),
            format!("GET /{t}/../store/settings.json HTTP/1.1"),
            format!("GET /{t}/a.json HTTP/1.1"),
            format!("GET /{t}/sub/a.srt HTTP/1.1"),
            "GET /0123456789abcdef0123456789abcdee/a.srt HTTP/1.1".to_string(),
            "GET /a.srt HTTP/1.1".to_string(),
            format!("GET /{t}/a.srt"),
            format!("GET /{t}/a.srt HTTP/1.1 extra"),
            String::new(),
        ] {
            assert_eq!(requested(&line, t), None, "{line}");
        }
    }

    #[test]
    fn a_kept_file_is_served_to_this_pc_only_under_the_token() {
        let dir = temp_dir("serve");
        let subs = Subs::start(&dir).expect("a local port");
        let text = "1\r\n00:00:01,000 --> 00:00:02,000\r\nHello\r\n";
        std::fs::write(subs.dir.join("os-1.srt"), text).unwrap();
        let (port, token) = (subs.port, subs.token.clone());
        assert!(subs.url("os-1.srt").starts_with(&format!("http://127.0.0.1:{port}/{token}/")));

        let ok = get(port, &format!("GET /{token}/os-1.srt HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nRange: bytes=0-\r\n\r\n"));
        assert!(ok.starts_with("HTTP/1.1 200 OK\r\n"), "{ok}");
        assert!(ok.contains(&format!("Content-Length: {}\r\n", text.len())));
        assert!(ok.ends_with(text));
        let head = get(port, &format!("HEAD /{token}/os-1.srt HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"));
        assert!(head.starts_with("HTTP/1.1 200 OK\r\n") && head.ends_with("\r\n\r\n"), "{head}");

        // The wrong token, a file that is not kept, a way out of the folder, another site's name.
        for request in [
            format!("GET /{}/os-1.srt HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n", "f".repeat(32)),
            format!("GET /{token}/os-2.srt HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"),
            format!("GET /{token}/..%2Fstore%2Fsettings.json HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"),
            format!("GET /{token}/os-1.srt HTTP/1.1\r\nHost: evil.example:{port}\r\n\r\n"),
            format!("POST /{token}/os-1.srt HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"),
        ] {
            let answer = get(port, &request);
            assert!(answer.starts_with("HTTP/1.1 404 Not Found\r\n"), "{request} -> {answer}");
            assert!(!answer.contains("Hello"));
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_page_keeps_a_file_and_is_told_where_the_player_finds_it() {
        let dir = temp_dir("api");
        // `handle` starts the one listener of this process in whichever folder asks first.
        let none = handle(&dir, "GET", "store/settings", b"");
        assert!(none.is_none());
        let missing = handle(&dir, "GET", "subtitle/os-7.srt", b"").unwrap();
        if missing.status() == 503 {
            return; // no local port on this machine: nothing more to check here
        }
        assert_eq!(missing.status(), 404);
        assert_eq!(handle(&dir, "PUT", "subtitle/..%2Fx.srt", b"x").unwrap().status(), 400);
        assert_eq!(handle(&dir, "PUT", "subtitle/x.exe", b"x").unwrap().status(), 400);
        assert_eq!(handle(&dir, "PUT", "subtitle/os-7.srt", b"").unwrap().status(), 400);
        assert_eq!(handle(&dir, "DELETE", "subtitle/os-7.srt", b"").unwrap().status(), 405);
        let kept = handle(&dir, "PUT", "subtitle/os-7.srt", b"1\n00:00:01,000 --> 00:00:02,000\nKept\n").unwrap();
        assert_eq!(kept.status(), 200);
        let url = serde_json::from_slice::<serde_json::Value>(kept.body()).unwrap()["url"].as_str().unwrap().to_string();
        assert!(url.starts_with("http://127.0.0.1:") && url.ends_with("/os-7.srt"), "{url}");
        let again = handle(&dir, "GET", "subtitle/os-7.srt", b"").unwrap();
        assert_eq!(serde_json::from_slice::<serde_json::Value>(again.body()).unwrap()["url"], url);
        // And the address really serves it.
        let rest = url.strip_prefix("http://127.0.0.1:").unwrap();
        let (port, path) = rest.split_once('/').unwrap();
        let served = get(port.parse().unwrap(), &format!("GET /{path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"));
        assert!(served.ends_with("Kept\n"), "{served}");
    }

    #[test]
    fn the_oldest_files_go_first() {
        let dir = temp_dir("prune");
        for i in 0..5 {
            let path = dir.join(format!("f{i}.srt"));
            std::fs::write(&path, "x").unwrap();
            let when = std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000 + i * 60);
            std::fs::File::options().write(true).open(&path).unwrap().set_modified(when).unwrap();
        }
        prune(&dir, 2);
        let mut left: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["f3.srt", "f4.srt"]);
        let _ = std::fs::remove_dir_all(dir);
    }
}
