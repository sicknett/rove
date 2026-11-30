//! Windows notifications for the page: "a new episode of a show you watch has aired".
//!
//! The page asks with `{t:"notify", title, text, about?}`; the notification is shown through
//! Windows' own notification service, and clicking it brings ROVE forward and tells the page
//! which title it was about (`{t:"notification", about}`). Only while ROVE is running: nothing
//! here starts ROVE, keeps it running, or runs in the background.
//!
//! Windows shows notifications only from an app it knows by an "app user model id". ROVE is not
//! a packaged app, so the id is made known per user in the registry the first time a
//! notification is asked for (`HKCU\Software\Classes\AppUserModelId\ROVE.Desktop`, a name to show
//! and nothing else). No administrator rights are needed, and the installer has nothing to do.
//! Removing ROVE's data leaves that one key behind; it holds nothing personal.

use std::sync::Mutex;

use serde::Deserialize;
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
use windows::core::{HSTRING, IInspectable};
use windows_sys::Win32::Foundation::ERROR_SUCCESS;
use windows_sys::Win32::System::Registry::{HKEY, HKEY_CURRENT_USER, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ, RegCloseKey, RegCreateKeyExW, RegSetValueExW};

/// The name Windows knows ROVE's notifications by.
pub const APP_ID: &str = "ROVE.Desktop";
const REGISTRY_KEY: &str = "Software\\Classes\\AppUserModelId\\ROVE.Desktop";

/// The longest title and line of text passed on to Windows (it shortens what does not fit anyway).
const MAX_TITLE: usize = 120;
const MAX_TEXT: usize = 240;
/// The longest `about` handed back to the page on a click (a title's type and id).
const MAX_ABOUT: usize = 200;

/// What the page asks to be shown.
#[derive(Deserialize, Debug, Clone, PartialEq)]
pub struct Notice {
    pub title: String,
    #[serde(default)]
    pub text: String,
    /// Handed back to the page when the notification is clicked: which title it is about.
    #[serde(default)]
    pub about: Option<String>,
}

fn short(s: &str, max: usize) -> String {
    // Line breaks and other control characters have no place in a one-line notification.
    s.chars().filter(|c| !c.is_control()).take(max).collect::<String>().trim().to_string()
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

impl Notice {
    /// The request with over-long or unprintable text cut down. None when there is no title left.
    pub fn cleaned(&self) -> Option<Notice> {
        let title = short(&self.title, MAX_TITLE);
        if title.is_empty() {
            return None;
        }
        let about = self.about.as_deref().map(|a| short(a, MAX_ABOUT)).filter(|a| !a.is_empty());
        Some(Notice { title, text: short(&self.text, MAX_TEXT), about })
    }

    /// The notification as Windows wants it described: a title and one line under it.
    pub fn xml(&self) -> String {
        let text = if self.text.is_empty() { String::new() } else { format!("<text>{}</text>", escape(&self.text)) };
        format!("<toast><visual><binding template=\"ToastGeneric\"><text>{}</text>{}</binding></visual></toast>", escape(&self.title), text)
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

/// Makes ROVE's notification name known to Windows for this user. Writing it again is harmless.
fn register() -> bool {
    let (path, name, value) = (wide(REGISTRY_KEY), wide("DisplayName"), wide("ROVE"));
    let mut key: HKEY = std::ptr::null_mut();
    unsafe {
        if RegCreateKeyExW(HKEY_CURRENT_USER, path.as_ptr(), 0, std::ptr::null(), REG_OPTION_NON_VOLATILE, KEY_WRITE, std::ptr::null(), &mut key, std::ptr::null_mut()) != ERROR_SUCCESS {
            return false;
        }
        let bytes = (value.len() * 2) as u32;
        let ok = RegSetValueExW(key, name.as_ptr(), 0, REG_SZ, value.as_ptr().cast(), bytes) == ERROR_SUCCESS;
        RegCloseKey(key);
        ok
    }
}

/// Notifications that may still be on screen or in the notification centre. Windows calls back
/// into them when one is clicked, so the last few are kept alive.
static SHOWN: Mutex<Vec<ToastNotification>> = Mutex::new(Vec::new());
const KEPT: usize = 8;
static REGISTERED: Mutex<Option<bool>> = Mutex::new(None);

/// Shows a notification. `opened` is called (on a thread of Windows' own) when it is clicked,
/// with what the page said it was about.
pub fn show(notice: &Notice, opened: impl Fn(Option<String>) + Send + 'static) -> Result<(), String> {
    let notice = notice.cleaned().ok_or("a notification needs a title")?;
    {
        let mut registered = REGISTERED.lock().map_err(|_| "notifications are unavailable")?;
        if registered.is_none() {
            *registered = Some(register());
        }
        if *registered != Some(true) {
            return Err("ROVE could not make itself known to Windows for notifications".into());
        }
    }
    let about = notice.about.clone();
    let made = (|| -> windows::core::Result<ToastNotification> {
        let xml = XmlDocument::new()?;
        xml.LoadXml(&HSTRING::from(notice.xml()))?;
        let toast = ToastNotification::CreateToastNotification(&xml)?;
        toast.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(move |_, _| {
            opened(about.clone());
            Ok(())
        }))?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_ID))?.Show(&toast)?;
        Ok(toast)
    })();
    match made {
        Ok(toast) => {
            if let Ok(mut shown) = SHOWN.lock() {
                shown.push(toast);
                let extra = shown.len().saturating_sub(KEPT);
                shown.drain(..extra);
            }
            Ok(())
        }
        Err(e) => Err(format!("Windows did not show the notification: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn notice(title: &str, text: &str, about: Option<&str>) -> Notice {
        Notice { title: title.into(), text: text.into(), about: about.map(Into::into) }
    }

    #[test]
    fn reads_what_the_page_sends() {
        let n: Notice = serde_json::from_str(r#"{"title":"Survivor","text":"S51 E11 has aired","about":"series:tt0239195"}"#).unwrap();
        assert_eq!(n, notice("Survivor", "S51 E11 has aired", Some("series:tt0239195")));
        // The line of text and the title it is about may be left out.
        let bare: Notice = serde_json::from_str(r#"{"title":"Survivor"}"#).unwrap();
        assert_eq!(bare, notice("Survivor", "", None));
        // A title has to be there.
        assert!(serde_json::from_str::<Notice>(r#"{"text":"x"}"#).is_err());
    }

    #[test]
    fn describes_a_title_and_one_line_to_windows() {
        assert_eq!(
            notice("Survivor", "S51 E11 has aired", None).xml(),
            "<toast><visual><binding template=\"ToastGeneric\"><text>Survivor</text><text>S51 E11 has aired</text></binding></visual></toast>"
        );
        assert_eq!(notice("Survivor", "", None).xml(), "<toast><visual><binding template=\"ToastGeneric\"><text>Survivor</text></binding></visual></toast>");
    }

    #[test]
    fn a_title_cannot_break_out_of_the_description() {
        let xml = notice("Tom & Jerry <b>\"new\"</b>", "it's </text><action/>", None).xml();
        assert!(xml.contains("<text>Tom &amp; Jerry &lt;b&gt;&quot;new&quot;&lt;/b&gt;</text>"));
        assert!(xml.contains("<text>it&apos;s &lt;/text&gt;&lt;action/&gt;</text>"));
        assert_eq!(xml.matches("<text>").count(), 2);
        assert!(!xml.contains("<action"));
    }

    #[test]
    fn cuts_long_text_down_and_refuses_an_empty_title() {
        let long = notice(&"t".repeat(500), &"x".repeat(2000), Some(&"a".repeat(900))).cleaned().unwrap();
        assert_eq!((long.title.len(), long.text.len(), long.about.unwrap().len()), (MAX_TITLE, MAX_TEXT, MAX_ABOUT));
        assert_eq!(notice("  Line\none\t ", "two\r\nlines", Some("  ")).cleaned().unwrap(), notice("Lineone", "twolines", None));
        assert_eq!(notice(" \n ", "text", None).cleaned(), None);
    }
}
