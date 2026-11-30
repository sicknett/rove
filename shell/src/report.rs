//! The last lines of the log, for "Copy a report" in Settings → Data
//! (`GET /__api/log-tail?lines=N`). This only reads the file. The page takes anything that looks
//! like a key, a token, a password or an address out of the lines before it shows or copies them
//! (ui/src/screens/settings/report.ts), and shows the person the result first.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// No more than this much of the end of the file is read, however many lines are asked for.
const MAX_BYTES: u64 = 512 * 1024;
const DEFAULT_LINES: usize = 300;
const MAX_LINES: usize = 1000;

/// How many lines a request asks for: `lines=N` in its query, between 1 and 1000; 300 without.
pub fn lines_wanted(query: Option<&str>) -> usize {
    query
        .into_iter()
        .flat_map(|q| q.split('&'))
        .find_map(|pair| pair.strip_prefix("lines="))
        .and_then(|n| n.parse::<usize>().ok())
        .map_or(DEFAULT_LINES, |n| n.clamp(1, MAX_LINES))
}

/// The last `lines` lines of `text` that have anything on them, oldest first.
pub fn tail(text: &str, lines: usize) -> String {
    let kept: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    kept[kept.len().saturating_sub(lines)..].join("\n")
}

/// The end of `logs\rove.log` in the data folder. None when there is no log file (or it cannot be
/// read): a first start, or a data folder that was just cleared.
pub fn log_tail(data_dir: &Path, query: Option<&str>) -> Option<String> {
    let mut file = std::fs::File::open(data_dir.join("logs").join("rove.log")).ok()?;
    let len = file.metadata().ok()?.len();
    let from = len.saturating_sub(MAX_BYTES);
    file.seek(SeekFrom::Start(from)).ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES).read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    // Started in the middle of the file: the first line is only the end of one.
    let whole = if from > 0 { text.split_once('\n').map_or("", |(_, rest)| rest) } else { &text };
    Some(tail(whole, lines_wanted(query)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_for_300_lines_unless_told_otherwise_and_never_for_more_than_1000() {
        assert_eq!(lines_wanted(None), 300);
        assert_eq!(lines_wanted(Some("")), 300);
        assert_eq!(lines_wanted(Some("lines=50")), 50);
        assert_eq!(lines_wanted(Some("x=1&lines=7")), 7);
        assert_eq!(lines_wanted(Some("lines=0")), 1);
        assert_eq!(lines_wanted(Some("lines=999999")), 1000);
        assert_eq!(lines_wanted(Some("lines=many")), 300);
    }

    #[test]
    fn keeps_the_last_lines_in_order_and_drops_empty_ones() {
        assert_eq!(tail("a\nb\n\nc\n", 2), "b\nc");
        assert_eq!(tail("a\r\nb\r\n", 5), "a\nb");
        assert_eq!(tail("", 5), "");
        assert_eq!(tail("only", 1), "only");
    }

    #[test]
    fn reads_the_end_of_the_log_and_never_half_a_line() {
        let dir = std::env::temp_dir().join(format!("rove-report-test-{}", std::process::id()));
        let logs = dir.join("logs");
        std::fs::create_dir_all(&logs).unwrap();
        // No log yet.
        assert_eq!(log_tail(&dir, None), None);
        // Longer than is ever read: the cut falls inside a line, which is left out.
        let line = |n: usize| format!("{n:07} INFO  {}", "x".repeat(80));
        let all: Vec<String> = (0..9000).map(line).collect();
        std::fs::write(logs.join("rove.log"), all.join("\n") + "\n").unwrap();
        let got = log_tail(&dir, Some("lines=1000")).unwrap();
        let lines: Vec<&str> = got.lines().collect();
        assert_eq!(lines.len(), 1000);
        assert_eq!(*lines.last().unwrap(), line(8999));
        assert!(lines.iter().all(|l| l.len() == line(0).len()));
        let few = log_tail(&dir, Some("lines=3")).unwrap();
        assert_eq!(few, [line(8997), line(8998), line(8999)].join("\n"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
