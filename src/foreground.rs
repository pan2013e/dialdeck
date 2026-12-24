//! Keep the app path cache separate from live focus and title checks.
#[cfg(windows)]
mod win {
    use std::{
        sync::Mutex,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::{
        Foundation::CloseHandle,
        System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
        },
        UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId},
    };

    struct Cached {
        window: usize,
        pid: u32,
        app: String,
        read: Instant,
    }
    static LAST: Mutex<Option<Cached>> = Mutex::new(None);

    fn lookup(window: usize, pid: u32) -> Option<String> {
        let mut last = LAST.lock().ok()?;
        if let Some(c) = last.as_ref()
            && c.window == window
            && c.pid == pid
            && c.read.elapsed() < Duration::from_secs(2)
        {
            return Some(c.app.clone());
        }
        // SAFETY: query-only handle, closed on both success and failure.
        let mut path = [0u16; 1024];
        let mut len = path.len() as u32;
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let ok = QueryFullProcessImageNameW(h, 0, path.as_mut_ptr(), &mut len);
            CloseHandle(h);
            if ok == 0 {
                return None;
            }
        }
        let app = crate::actions::canonical(&String::from_utf16_lossy(&path[..len as usize]), "");
        *last = Some(Cached {
            window,
            pid,
            app: app.clone(),
            read: Instant::now(),
        });
        Some(app)
    }

    pub fn active() -> Option<(String, String, bool)> {
        // The OS owns the borrowed HWND. Never cache a title: two dialogs in
        // the same process (e.g. Photoshop and Camera Raw) may match differently.
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return None;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == std::process::id() {
                return Some((String::new(), String::new(), true));
            }
            let app = lookup(hwnd as usize, pid)?;
            if app == "applicationframehost" {
                return super::portable();
            }
            let mut title = [0u16; 1024];
            let len = GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32);
            if GetForegroundWindow() != hwnd {
                return None;
            }
            Some((app, String::from_utf16_lossy(&title[..len as usize]), false))
        }
    }
}

fn portable() -> Option<(String, String, bool)> {
    let w = active_win_pos_rs::get_active_window().ok()?;
    let app = crate::actions::canonical(&w.process_path.to_string_lossy(), &w.app_name);
    Some((app, w.title, w.process_id == std::process::id() as u64))
}

#[cfg(windows)]
pub use win::active;

#[cfg(not(windows))]
pub fn active() -> Option<(String, String, bool)> {
    portable()
}
