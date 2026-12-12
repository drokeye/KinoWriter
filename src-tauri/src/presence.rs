//! Discord Rich Presence over the local Discord client. Only the two text lines come from the UI.

use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use std::{
    sync::mpsc::{self, RecvTimeoutError, Sender},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// The KinoWriter application registered with Discord. Public, not a secret.
const APP_ID: &str = "1027449139723780108";
/// Discord accepts about five updates per 20 s.
const GAP: Duration = Duration::from_secs(15);

pub type Lines = Option<(String, String)>;

/// Discord wants 2 to 128 characters, or nothing.
pub fn clip(line: &str) -> Option<String> {
    let out: String = line.trim().chars().take(128).collect();
    (out.chars().count() >= 2).then_some(out)
}

pub fn start() -> Sender<Lines> {
    let (tx, rx) = mpsc::channel::<Lines>();
    thread::spawn(move || {
        let started = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
        let mut client: Option<DiscordIpcClient> = None;
        let mut wanted: Lines = None;
        let mut pending = false;
        let mut sent: Option<Instant> = None;
        loop {
            match rx.recv_timeout(Duration::from_secs(1)) {
                Ok(next) => {
                    // turning presence off takes effect at once
                    if next.is_none() {
                        if let Some(mut c) = client.take() {
                            let _ = c.clear_activity();
                            let _ = c.close();
                        }
                    }
                    pending = next.is_some() && (next != wanted || client.is_none());
                    wanted = next;
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
            if !pending || sent.is_some_and(|t| t.elapsed() < GAP) {
                continue;
            }
            let Some((details, state)) = &wanted else { continue };
            sent = Some(Instant::now());
            if client.is_none() {
                let mut c = DiscordIpcClient::new(APP_ID);
                // Discord not running: try again after the gap, quietly
                if c.connect().is_err() {
                    continue;
                }
                client = Some(c);
            }
            let (details, state) = (clip(details), clip(state));
            let mut a = activity::Activity::new().timestamps(activity::Timestamps::new().start(started));
            if let Some(d) = &details {
                a = a.details(d.as_str());
            }
            if let Some(s) = &state {
                a = a.state(s.as_str());
            }
            // reading the reply keeps the pipe from filling up over a long session
            match client.as_mut().map(|c| c.set_activity(a).and_then(|()| c.recv())) {
                Some(Ok(_)) => pending = false,
                _ => client = None,
            }
        }
    });
    tx
}

#[cfg(test)]
mod tests {
    #[test]
    fn lines_are_cut_to_discords_limits() {
        assert_eq!(super::clip(" a "), None);
        assert_eq!(super::clip(&"é".repeat(200)).unwrap().chars().count(), 128);
    }
}
