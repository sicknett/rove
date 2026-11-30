//! Large downloads for the page: `/__api/cache/…`.
//!
//! `/__api/fetch` hands a whole body back as text inside JSON, which cannot carry a gzipped TV
//! guide and is wasteful for one of 200 MB. Here the shell downloads an address into a file in
//! the data folder (un-gzipping it on the way when it is gzip), and the page then reads that file
//! in ranges as plain bytes:
//!
//! - `POST /__api/cache/<name>` with `{url, headers?, timeoutMs?, maxBytes?}` downloads and
//!   answers `{status, url, headers, size, gzip}` or `{error}`. The file is only written for a
//!   2xx answer, so a conditional request that comes back 304 leaves nothing behind.
//! - `GET /__api/cache/<name>?offset=N&length=M` answers that range as bytes, with the whole
//!   size in `X-Size`.
//! - `GET /__api/cache-progress/<name>` answers `{active, received, total}` while a download runs.
//! - `DELETE /__api/cache/<name>` stops a running download and removes the file.
//!
//! Only http and https addresses are fetched, names are plain file names, and the files are
//! working copies: the folder is emptied when the app starts. Addresses are never logged, as a
//! playlist address often carries a sign-in.

use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{Value, json};

const DEFAULT_MAX_BYTES: u64 = 1024 * 1024 * 1024;
const HARD_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS: u64 = 10 * 60 * 1000;
const MAX_RANGE: u64 = 16 * 1024 * 1024;
const DEFAULT_RANGE: u64 = 4 * 1024 * 1024;
/// Downloads running at once. With at most `HARD_MAX_BYTES` each, this bounds the folder too.
const MAX_ACTIVE: usize = 6;

/// Numbers working files, so a download that replaces another under the same name never shares
/// (or removes) the file the other is still writing.
static PART_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FetchRequest {
    url: String,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    #[serde(default)]
    timeout_ms: Option<u64>,
    #[serde(default)]
    max_bytes: Option<u64>,
}

#[derive(Default)]
struct Job {
    /// Bytes that have arrived from the network (before un-gzipping).
    received: AtomicU64,
    /// The length the server announced, or 0 when it did not.
    total: AtomicU64,
    cancel: AtomicBool,
}

pub struct Cache {
    dir: PathBuf,
    agent: ureq::Agent,
    jobs: Mutex<HashMap<String, Arc<Job>>>,
}

/// What a ranged read answers.
pub enum Range {
    Bytes { bytes: Vec<u8>, size: u64 },
    Missing,
    BadName,
    Failed,
}

/// Plain file names only: letters, digits, `-`, `_` and `.`, no leading dot.
fn safe_name(name: &str) -> Option<&str> {
    let ok = !name.is_empty()
        && name.len() <= 96
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    ok.then_some(name)
}

fn is_web_url(s: &str) -> bool {
    s.starts_with("https://") || s.starts_with("http://")
}

/// Counts what arrives from the network, for the progress read-out.
struct Counting<R> {
    inner: R,
    job: Arc<Job>,
}

impl<R: Read> Read for Counting<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.job.received.fetch_add(n as u64, Ordering::Relaxed);
        Ok(n)
    }
}

fn query_number(query: Option<&str>, key: &str) -> Option<u64> {
    query?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| v.parse::<u64>().ok()).flatten()
    })
}

impl Cache {
    pub fn new(data_dir: &Path) -> Self {
        let dir = data_dir.join("live-cache");
        // Working copies only: whatever a crash or a closed window left behind goes.
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let _ = std::fs::remove_file(entry.path());
            }
        }
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            // Per read, not for the whole download: a guide can take minutes on a slow line.
            .timeout_read(Duration::from_secs(30))
            .timeout_write(Duration::from_secs(30))
            .user_agent(concat!("ROVE/", env!("CARGO_PKG_VERSION")))
            // Redirects are followed here, one at a time (see `download`): ureq 2.12 follows one
            // to any address it is handed, and one without a host (`file:///…`) makes it panic.
            .redirects(0)
            .build();
        Self { dir, agent, jobs: Mutex::new(HashMap::new()) }
    }

    fn path(&self, name: &str) -> Option<PathBuf> {
        Some(self.dir.join(safe_name(name)?))
    }

    /// Downloads `url` into the file `name`. Always an answer for the page: `{error}` on failure.
    pub fn fetch(&self, name: &str, body: &[u8]) -> Value {
        let Some(path) = self.path(name) else { return json!({ "error": "bad name" }) };
        let req: FetchRequest = match serde_json::from_slice(body) {
            Ok(r) => r,
            Err(e) => return json!({ "error": format!("bad request: {e}") }),
        };
        if !is_web_url(&req.url) {
            return json!({ "error": "only http(s) addresses" });
        }
        let job = Arc::new(Job::default());
        {
            let mut jobs = self.jobs.lock().unwrap();
            if !jobs.contains_key(name) && jobs.len() >= MAX_ACTIVE {
                return json!({ "error": "too many downloads at once" });
            }
            if let Some(old) = jobs.insert(name.to_string(), job.clone()) {
                // A second download under the same name replaces the first.
                old.cancel.store(true, Ordering::SeqCst);
            }
        }
        let started = Instant::now();
        // `~` cannot be in a name, so a working file never stands in for a finished one.
        let part = self.dir.join(format!("{name}.{}.part~", PART_SEQ.fetch_add(1, Ordering::Relaxed)));
        let result = self.download(&req, &path, &part, &job);
        {
            let mut jobs = self.jobs.lock().unwrap();
            if jobs.get(name).is_some_and(|j| Arc::ptr_eq(j, &job)) {
                jobs.remove(name);
            }
        }
        match result {
            Ok(answer) => {
                log::info!(
                    "cache {name}: status {}, {} bytes{}, {} ms",
                    answer["status"],
                    answer["size"],
                    if answer["gzip"] == json!(true) { " (un-gzipped)" } else { "" },
                    started.elapsed().as_millis()
                );
                answer
            }
            Err(error) => {
                let _ = std::fs::remove_file(&part);
                log::warn!("cache {name}: failed after {} ms: {error}", started.elapsed().as_millis());
                json!({ "error": error })
            }
        }
    }

    fn download(&self, req: &FetchRequest, path: &Path, part: &Path, job: &Arc<Job>) -> Result<Value, String> {
        let max = req.max_bytes.unwrap_or(DEFAULT_MAX_BYTES).clamp(1024, HARD_MAX_BYTES);
        let deadline = Instant::now() + Duration::from_millis(req.timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS).clamp(5_000, 30 * 60 * 1000));
        let mut url = req.url.clone();
        let mut hops = 0;
        let response = loop {
            let mut call = self.agent.get(&url);
            let mut has_accept = false;
            for (k, v) in &req.headers {
                // The transfer's own headers stay ours: ureq asks for gzip and undoes it itself.
                if ["accept-encoding", "host", "content-length", "connection", "range"].iter().any(|h| k.eq_ignore_ascii_case(h)) {
                    continue;
                }
                // A sign-in meant for the first host does not travel to another one.
                if ["authorization", "cookie"].iter().any(|h| k.eq_ignore_ascii_case(h)) && origin(&url) != origin(&req.url) {
                    continue;
                }
                if k.eq_ignore_ascii_case("accept") {
                    has_accept = true;
                }
                call = call.set(k, v);
            }
            if !has_accept {
                call = call.set("Accept", "*/*");
            }
            let response = match call.call() {
                Ok(r) => r,
                Err(ureq::Error::Status(_, r)) => r,
                // The address is left out of what the page (and the log) is told.
                Err(ureq::Error::Transport(t)) => return Err(transport_text(&t)),
            };
            let moved = matches!(response.status(), 301 | 302 | 303 | 307 | 308);
            let Some(location) = response.header("location").filter(|_| moved) else { break response };
            hops += 1;
            if hops > 8 {
                return Err("too many redirects".into());
            }
            // Only ever on to another web address: never a file, never another scheme.
            url = follow(&url, location).ok_or("redirected to something that is not a web address")?;
        };
        let status = response.status();
        let final_url = url;
        let mut headers = serde_json::Map::new();
        for name in response.headers_names() {
            if let Some(v) = response.header(&name) {
                headers.insert(name.to_ascii_lowercase(), Value::String(v.to_string()));
            }
        }
        if !(200..300).contains(&status) {
            return Ok(json!({ "status": status, "url": final_url, "headers": headers, "size": 0, "gzip": false }));
        }
        if let Some(len) = response.header("content-length").and_then(|v| v.parse::<u64>().ok()) {
            job.total.store(len, Ordering::Relaxed);
        }

        let mut network = Counting { inner: response.into_reader(), job: job.clone() };
        // gzip is told by its first two bytes, whatever the server called the file.
        let mut head = [0u8; 2];
        let mut have = 0;
        while have < head.len() {
            match network.read(&mut head[have..]) {
                Ok(0) => break,
                Ok(n) => have += n,
                Err(e) => return Err(format!("reading the response failed: {e}")),
            }
        }
        let gzip = have == 2 && head == [0x1f, 0x8b];
        let start = std::io::Cursor::new(head[..have].to_vec()).chain(network);
        let mut source: Box<dyn Read> = if gzip { Box::new(flate2::read::MultiGzDecoder::new(start)) } else { Box::new(start) };

        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("could not make the cache folder: {e}"))?;
        }
        let mut file = File::create(part).map_err(|e| format!("could not write the cache file: {e}"))?;
        let mut buf = vec![0u8; 256 * 1024];
        let mut written: u64 = 0;
        loop {
            if job.cancel.load(Ordering::SeqCst) {
                return Err("cancelled".into());
            }
            if Instant::now() >= deadline {
                return Err("timed out".into());
            }
            let n = match source.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(format!("reading the response failed: {e}")),
            };
            written += n as u64;
            if written > max {
                return Err("too large".into());
            }
            file.write_all(&buf[..n]).map_err(|e| format!("could not write the cache file: {e}"))?;
        }
        drop(file);
        if job.cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let _ = std::fs::remove_file(path);
        std::fs::rename(part, path).map_err(|e| format!("could not keep the cache file: {e}"))?;
        Ok(json!({ "status": status, "url": final_url, "headers": headers, "size": written, "gzip": gzip }))
    }

    /// A range of a downloaded file. `query` is the request's `offset=…&length=…`.
    pub fn read(&self, name: &str, query: Option<&str>) -> Range {
        let Some(path) = self.path(name) else { return Range::BadName };
        let mut file = match File::open(&path) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Range::Missing,
            Err(_) => return Range::Failed,
        };
        let Ok(size) = file.metadata().map(|m| m.len()) else { return Range::Failed };
        let offset = query_number(query, "offset").unwrap_or(0).min(size);
        let length = query_number(query, "length").unwrap_or(DEFAULT_RANGE).min(MAX_RANGE).min(size - offset);
        let mut bytes = vec![0u8; length as usize];
        if file.seek(SeekFrom::Start(offset)).is_err() || file.read_exact(&mut bytes).is_err() {
            return Range::Failed;
        }
        Range::Bytes { bytes, size }
    }

    pub fn progress(&self, name: &str) -> Value {
        match self.jobs.lock().unwrap().get(name) {
            Some(job) => json!({ "active": true, "received": job.received.load(Ordering::Relaxed), "total": job.total.load(Ordering::Relaxed) }),
            None => json!({ "active": false, "received": 0, "total": 0 }),
        }
    }

    /// Stops a download under this name and removes its file. False for a name that is not one.
    pub fn remove(&self, name: &str) -> bool {
        let Some(path) = self.path(name) else { return false };
        if let Some(job) = self.jobs.lock().unwrap().get(name) {
            job.cancel.store(true, Ordering::SeqCst);
        }
        let _ = std::fs::remove_file(&path);
        true
    }
}

/// `scheme://host[:port]` of a web address.
fn origin(url: &str) -> &str {
    let after = url.find("://").map_or(0, |i| i + 3);
    let end = url[after..].find(['/', '?', '#']).map_or(url.len(), |i| after + i);
    &url[..end]
}

/// Where a redirect leads from `current`, when that is a web address: `location` whole, or
/// worked out against `current` when it is only a path. None for anything else.
fn follow(current: &str, location: &str) -> Option<String> {
    let location = location.trim();
    if location.is_empty() || location.contains('\\') {
        return None;
    }
    if is_web_url(location) {
        return Some(location.to_string());
    }
    // Any other scheme (`file:`, `ftp:`, `data:`…): a scheme name comes before the first `:`,
    // and before any `/`, `?` or `#`.
    if let Some(colon) = location.find(':') {
        let scheme = &location[..colon];
        if !scheme.contains(['/', '?', '#']) {
            return None;
        }
    }
    let base = origin(current);
    if let Some(rest) = location.strip_prefix("//") {
        let scheme = if current.starts_with("https://") { "https" } else { "http" };
        return Some(format!("{scheme}://{rest}"));
    }
    if location.starts_with('/') {
        return Some(format!("{base}{location}"));
    }
    // Relative to the folder of the current path, without its query.
    let path = current[base.len()..].split(['?', '#']).next().unwrap_or("");
    let folder = path.rfind('/').map_or("/", |i| &path[..=i]);
    Some(format!("{base}{folder}{location}"))
}

/// A network failure in words, without the address it happened at (ureq's own text includes it).
fn transport_text(t: &ureq::Transport) -> String {
    let kind = t.kind().to_string();
    match t.message() {
        Some(m) => format!("{kind}: {m}"),
        None => kind,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;

    static SEQ: AtomicUsize = AtomicUsize::new(0);

    fn temp_cache() -> (Cache, PathBuf) {
        let dir = std::env::temp_dir().join(format!("rove-cache-test-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)));
        let _ = std::fs::remove_dir_all(&dir);
        (Cache::new(&dir), dir)
    }

    /// Serves `answers` in turn, one connection each, and returns the address and what was asked.
    fn serve(answers: Vec<Vec<u8>>) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for answer in answers {
                let Ok((mut stream, _)) = listener.accept() else { return };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut request = String::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    request.push_str(&line);
                }
                log.lock().unwrap().push(request);
                let _ = stream.write_all(&answer);
                let _ = stream.flush();
            }
        });
        (addr, seen)
    }

    fn http(status: &str, headers: &[(&str, &str)], body: &[u8]) -> Vec<u8> {
        let mut out = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n", body.len());
        for (k, v) in headers {
            out.push_str(&format!("{k}: {v}\r\n"));
        }
        out.push_str("\r\n");
        let mut bytes = out.into_bytes();
        bytes.extend_from_slice(body);
        bytes
    }

    fn gz(data: &[u8]) -> Vec<u8> {
        let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(data).unwrap();
        enc.finish().unwrap()
    }

    fn ask(url: &str) -> Vec<u8> {
        json!({ "url": url }).to_string().into_bytes()
    }

    fn bytes(range: Range) -> (Vec<u8>, u64) {
        match range {
            Range::Bytes { bytes, size } => (bytes, size),
            _ => panic!("no bytes"),
        }
    }

    #[test]
    fn downloads_a_plain_body_and_reads_it_in_ranges() {
        let (cache, dir) = temp_cache();
        let body: Vec<u8> = (0..200_000u32).flat_map(|n| format!("line {n}\n").into_bytes()).collect();
        let (addr, seen) = serve(vec![http("200 OK", &[("ETag", "\"v1\"")], &body)]);
        let answer = cache.fetch("list.m3u", &json!({ "url": format!("{addr}/get.php?username=u&password=p"), "headers": { "User-Agent": "TestAgent/1", "Accept-Encoding": "identity" } }).to_string().into_bytes());
        assert_eq!(answer["status"], 200, "{answer}");
        assert_eq!(answer["size"], body.len() as u64);
        assert_eq!(answer["gzip"], false);
        assert_eq!(answer["headers"]["etag"], "\"v1\"");
        // The page's user agent goes out; the transfer's own headers stay the shell's.
        let request = seen.lock().unwrap()[0].to_ascii_lowercase();
        assert!(request.contains("user-agent: testagent/1"), "{request}");
        assert!(!request.contains("accept-encoding: identity"), "{request}");

        let (first, size) = bytes(cache.read("list.m3u", Some("offset=0&length=7")));
        assert_eq!((first.as_slice(), size), (&b"line 0\n"[..], body.len() as u64));
        let (middle, _) = bytes(cache.read("list.m3u", Some("offset=100000&length=50000")));
        assert_eq!(middle, &body[100_000..150_000]);
        // Past the end: what is left, then nothing.
        let (tail, _) = bytes(cache.read("list.m3u", Some(&format!("offset={}&length=4096", body.len() - 10))));
        assert_eq!(tail, &body[body.len() - 10..]);
        let (none, _) = bytes(cache.read("list.m3u", Some(&format!("offset={}", body.len() + 99))));
        assert!(none.is_empty());
        // No range named: from the start, at most the default length.
        let (default, _) = bytes(cache.read("list.m3u", None));
        assert_eq!(default.len() as u64, (body.len() as u64).min(DEFAULT_RANGE));

        assert!(cache.remove("list.m3u"));
        assert!(matches!(cache.read("list.m3u", None), Range::Missing));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn un_gzips_a_gzip_file_whatever_the_server_calls_it() {
        let (cache, dir) = temp_cache();
        let xml = "<tv>".to_string() + &"<programme start=\"20261130120000 +0000\" channel=\"a\"><title>News</title></programme>".repeat(5000) + "</tv>";
        // Two members back to back, as some guide builders write them.
        let (a, b) = xml.as_bytes().split_at(xml.len() / 2);
        let mut both = gz(a);
        both.extend_from_slice(&gz(b));
        let (addr, _) = serve(vec![http("200 OK", &[("Content-Type", "application/octet-stream")], &gz(xml.as_bytes())), http("200 OK", &[], &both)]);
        for name in ["guide-one", "guide-two"] {
            let answer = cache.fetch(name, &ask(&format!("{addr}/guide.xml.gz")));
            assert_eq!(answer["gzip"], true, "{answer}");
            assert_eq!(answer["size"], xml.len() as u64);
            let (all, size) = bytes(cache.read(name, Some("offset=0&length=16777216")));
            assert_eq!(size, xml.len() as u64);
            assert_eq!(all, xml.as_bytes());
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn undoes_transfer_compression_once() {
        let (cache, dir) = temp_cache();
        let text = b"#EXTM3U\n#EXTINF:-1,One\nhttp://example.test/1.ts\n".repeat(200);
        let (addr, _) = serve(vec![http("200 OK", &[("Content-Encoding", "gzip")], &gz(&text))]);
        let answer = cache.fetch("list", &ask(&addr));
        assert_eq!(answer["status"], 200, "{answer}");
        assert_eq!(answer["size"], text.len() as u64);
        assert_eq!(bytes(cache.read("list", Some("length=16777216"))).0, text);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn keeps_nothing_for_an_answer_that_is_not_a_success() {
        let (cache, dir) = temp_cache();
        let (addr, seen) = serve(vec![http("404 Not Found", &[], b"nope"), http("304 Not Modified", &[], b"")]);
        let answer = cache.fetch("gone", &ask(&addr));
        assert_eq!((answer["status"].as_u64(), answer["size"].as_u64()), (Some(404), Some(0)));
        assert!(matches!(cache.read("gone", None), Range::Missing));
        let answer = cache.fetch("same", &json!({ "url": addr, "headers": { "If-None-Match": "\"v1\"" } }).to_string().into_bytes());
        assert_eq!(answer["status"], 304, "{answer}");
        assert!(seen.lock().unwrap()[1].to_ascii_lowercase().contains("if-none-match: \"v1\""));
        assert!(matches!(cache.read("same", None), Range::Missing));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn refuses_anything_but_web_addresses_and_plain_names() {
        let (cache, dir) = temp_cache();
        for url in ["file:///C:/Windows/win.ini", "C:\\Windows\\win.ini", "\\\\server\\share\\x", "ftp://example.test/x", "javascript:alert(1)", " http://example.test/"] {
            let answer = cache.fetch("x", &ask(url));
            assert_eq!(answer["error"], "only http(s) addresses", "{url}");
        }
        for name in ["../x", "a/b", "a\\b", ".hidden", "", "c:x", "x y"] {
            assert_eq!(cache.fetch(name, &ask("http://127.0.0.1:1/"))["error"], "bad name", "{name}");
            assert!(matches!(cache.read(name, None), Range::BadName), "{name}");
            assert!(!cache.remove(name), "{name}");
        }
        assert!(!dir.join("live-cache").exists() || std::fs::read_dir(dir.join("live-cache")).unwrap().next().is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn does_not_follow_a_redirect_to_a_local_file() {
        let (cache, dir) = temp_cache();
        for location in ["file:///C:/Windows/win.ini", "FILE:///C:/Windows/win.ini", "ftp://example.test/x", "data:text/plain,hello", r"\\server\share\x", r"C:\Windows\win.ini"] {
            let (addr, _) = serve(vec![http("302 Found", &[("Location", location)], b"")]);
            let answer = cache.fetch("redirected", &ask(&addr));
            assert_eq!(answer["error"], "redirected to something that is not a web address", "{location}: {answer}");
            assert!(matches!(cache.read("redirected", None), Range::Missing));
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn follows_redirects_between_web_addresses() {
        let (cache, dir) = temp_cache();
        let (target, seen_target) = serve(vec![http("200 OK", &[], b"#EXTM3U\n")]);
        let (addr, _) = serve(vec![http("302 Found", &[("Location", &format!("{target}/lists/final.m3u?x=1"))], b"")]);
        let answer = cache.fetch("moved", &json!({ "url": format!("{addr}/get.php"), "headers": { "Authorization": "Basic abc", "User-Agent": "T/1" } }).to_string().into_bytes());
        assert_eq!(answer["status"], 200, "{answer}");
        assert_eq!(answer["url"], format!("{target}/lists/final.m3u?x=1"));
        assert_eq!(bytes(cache.read("moved", None)).0, b"#EXTM3U\n");
        // The user agent follows the redirect; the sign-in for the first host does not.
        let request = seen_target.lock().unwrap()[0].to_ascii_lowercase();
        assert!(request.contains("user-agent: t/1") && !request.contains("authorization"), "{request}");

        // One that never ends is given up on.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let looping = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming().take(12) {
                let Ok(mut stream) = stream else { return };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap_or(0) > 0 && line != "\r\n" {
                    line.clear();
                }
                let _ = stream.write_all(&http("302 Found", &[("Location", "/again")], b""));
            }
        });
        assert_eq!(cache.fetch("loop", &ask(&looping))["error"], "too many redirects");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn works_out_where_a_redirect_leads() {
        let from = "http://tv.example:8080/a/b/get.php?username=u&password=p";
        assert_eq!(follow(from, "https://cdn.example/x.m3u").as_deref(), Some("https://cdn.example/x.m3u"));
        assert_eq!(follow(from, "//cdn.example/x.m3u").as_deref(), Some("http://cdn.example/x.m3u"));
        assert_eq!(follow(from, "/lists/x.m3u?t=1:2").as_deref(), Some("http://tv.example:8080/lists/x.m3u?t=1:2"));
        assert_eq!(follow(from, "x.m3u").as_deref(), Some("http://tv.example:8080/a/b/x.m3u"));
        assert_eq!(follow("http://tv.example", "x.m3u").as_deref(), Some("http://tv.example/x.m3u"));
        assert_eq!(follow(from, "x.m3u?at=12:30").as_deref(), Some("http://tv.example:8080/a/b/x.m3u?at=12:30"));
        for bad in ["file:///C:/x", r"C:\Windows\win.ini", "javascript:alert(1)", "", "  "] {
            assert_eq!(follow(from, bad), None, "{bad}");
        }
        assert_eq!(origin("https://a.example:444/x?y"), "https://a.example:444");
        assert_eq!(origin("http://a.example?y"), "http://a.example");
    }

    #[test]
    fn stops_at_the_size_limit_and_leaves_no_file() {
        let (cache, dir) = temp_cache();
        // 8 MB of zeros is a few kilobytes of gzip: the limit counts what comes out.
        let bomb = gz(&vec![0u8; 8 * 1024 * 1024]);
        let (addr, _) = serve(vec![http("200 OK", &[], &bomb)]);
        let answer = cache.fetch("big", &json!({ "url": addr, "maxBytes": 1024 * 1024 }).to_string().into_bytes());
        assert_eq!(answer["error"], "too large", "{answer}");
        assert!(matches!(cache.read("big", None), Range::Missing));
        assert!(std::fs::read_dir(dir.join("live-cache")).unwrap().next().is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn says_what_failed_without_the_address() {
        let (cache, dir) = temp_cache();
        // Nothing listens on port 1.
        let answer = cache.fetch("dead", &ask("http://127.0.0.1:1/get.php?username=someone&password=hunter2"));
        let error = answer["error"].as_str().unwrap();
        assert!(!error.contains("hunter2") && !error.contains("someone"), "{error}");
        assert_eq!(cache.progress("dead")["active"], false);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// A server that sends its headers and then the body slowly, a kilobyte at a time, for ever.
    fn trickle() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                std::thread::spawn(move || {
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    let mut line = String::new();
                    while reader.read_line(&mut line).unwrap_or(0) > 0 && line != "\r\n" {
                        line.clear();
                    }
                    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000000000\r\nConnection: close\r\n\r\n");
                    while stream.write_all(&[b'x'; 1024]).is_ok() {
                        std::thread::sleep(Duration::from_millis(20));
                    }
                });
            }
        });
        addr
    }

    #[test]
    fn a_download_can_be_stopped_and_leaves_nothing() {
        let (cache, dir) = temp_cache();
        let cache = Arc::new(cache);
        let addr = trickle();
        let running = {
            let cache = cache.clone();
            std::thread::spawn(move || cache.fetch("slow", &ask(&addr)))
        };
        // It is under way: progress is reported while it runs.
        let mut seen = false;
        for _ in 0..100 {
            std::thread::sleep(Duration::from_millis(30));
            let p = cache.progress("slow");
            if p["active"] == true && p["received"].as_u64().unwrap_or(0) > 0 {
                seen = true;
                break;
            }
        }
        assert!(seen, "no progress was reported");
        assert!(cache.remove("slow"));
        let answer = running.join().unwrap();
        assert_eq!(answer["error"], "cancelled", "{answer}");
        assert_eq!(cache.progress("slow")["active"], false);
        assert!(std::fs::read_dir(dir.join("live-cache")).unwrap().next().is_none(), "a working file was left behind");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn runs_only_a_few_downloads_at_once() {
        let (cache, dir) = temp_cache();
        let cache = Arc::new(cache);
        let addr = trickle();
        let names: Vec<String> = (0..MAX_ACTIVE).map(|i| format!("busy{i}")).collect();
        let running: Vec<_> = names
            .iter()
            .map(|name| {
                let (cache, name, addr) = (cache.clone(), name.clone(), addr.clone());
                std::thread::spawn(move || cache.fetch(&name, &ask(&addr)))
            })
            .collect();
        for _ in 0..200 {
            if names.iter().all(|n| cache.progress(n)["active"] == true) {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(cache.fetch("one-more", &ask(&addr))["error"], "too many downloads at once");
        for name in &names {
            cache.remove(name);
        }
        for r in running {
            assert_eq!(r.join().unwrap()["error"], "cancelled");
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn empties_the_folder_on_start() {
        let dir = std::env::temp_dir().join(format!("rove-cache-test-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)));
        std::fs::create_dir_all(dir.join("live-cache")).unwrap();
        std::fs::write(dir.join("live-cache").join("old.part"), b"x").unwrap();
        std::fs::write(dir.join("live-cache").join("old"), b"x").unwrap();
        let _cache = Cache::new(&dir);
        assert!(std::fs::read_dir(dir.join("live-cache")).unwrap().next().is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn reads_range_numbers_from_the_query() {
        assert_eq!(query_number(Some("offset=12&length=34"), "offset"), Some(12));
        assert_eq!(query_number(Some("offset=12&length=34"), "length"), Some(34));
        assert_eq!(query_number(Some("offset=-1"), "offset"), None);
        assert_eq!(query_number(Some("length=abc"), "length"), None);
        assert_eq!(query_number(None, "offset"), None);
    }
}
