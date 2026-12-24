#[cfg(windows)]
mod win {
    use std::{ffi::c_void, mem::size_of};
    use tao::{platform::windows::WindowExtWindows, window::Window};
    use windows_sys::Win32::UI::{
        Input::*,
        WindowsAndMessaging::{MSG, WM_INPUT},
    };

    pub fn register(w: &Window) -> anyhow::Result<()> {
        let d = RAWINPUTDEVICE {
            usUsagePage: 1,
            usUsage: 6,
            dwFlags: RIDEV_INPUTSINK | RIDEV_DEVNOTIFY,
            hwndTarget: w.hwnd() as _,
        };
        // The HWND belongs to our event loop and outlives this registration.
        if unsafe { RegisterRawInputDevices(&d, 1, size_of::<RAWINPUTDEVICE>() as u32) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(())
    }
    /// Called only with Tao's borrowed MSG, before dispatch to the window.
    pub unsafe fn decode(ptr: *const c_void, calibrating: bool) -> Option<(u8, bool)> {
        // SAFETY: Tao guarantees a valid MSG for the hook duration. Buffers are stack
        // allocated, and the keyboard union is accessed only for keyboard reports.
        unsafe {
            let m = &*ptr.cast::<MSG>();
            if m.message != WM_INPUT {
                return None;
            }
            let mut raw: RAWINPUT = std::mem::zeroed();
            let mut n = size_of::<RAWINPUT>() as u32;
            let ret = GetRawInputData(
                m.lParam as _,
                RID_INPUT,
                (&mut raw as *mut RAWINPUT).cast(),
                &mut n,
                size_of::<RAWINPUTHEADER>() as u32,
            );
            if ret == u32::MAX
                || ret < (size_of::<RAWINPUTHEADER>() + size_of::<RAWKEYBOARD>()) as u32
                || raw.header.dwType != RIM_TYPEKEYBOARD
                || raw.header.hDevice.is_null()
            {
                return None;
            }
            let k = raw.data.keyboard;
            let code = match k.VKey {
                124..=129 => k.VKey as u8 - 124 + 104,
                65..=90 if calibrating => k.VKey as u8 - 65 + 4,
                _ => return None,
            };
            let mut buf = [0u16; 512];
            let mut n = buf.len() as u32;
            let len = GetRawInputDeviceInfoW(
                raw.header.hDevice,
                RIDI_DEVICENAME,
                buf.as_mut_ptr().cast(),
                &mut n,
            ) as usize;
            let name = String::from_utf16_lossy(buf.get(..len)?).to_ascii_lowercase();
            name.contains("vid_514c&pid_8850&mi_01")
                .then_some((code, k.Flags & 1 == 0))
        }
    }
}
#[cfg(windows)]
pub use win::*;

#[cfg(not(windows))]
pub fn register(
    proxy: tao::event_loop::EventLoopProxy<super::EventMsg>,
) -> anyhow::Result<global_hotkey::GlobalHotKeyManager> {
    use global_hotkey::{
        GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState,
        hotkey::{Code, HotKey},
    };
    let manager = GlobalHotKeyManager::new()?;
    let keys = [
        Code::F13,
        Code::F14,
        Code::F15,
        Code::F16,
        Code::F17,
        Code::F18,
    ]
    .map(|c| HotKey::new(None, c));
    manager.register_all(&keys)?;
    GlobalHotKeyEvent::set_event_handler(Some(move |ev: GlobalHotKeyEvent| {
        if let Some(i) = keys.iter().position(|k| k.id() == ev.id) {
            let _ = proxy.send_event(super::EventMsg::Key(
                104 + i as u8,
                ev.state == HotKeyState::Pressed,
                std::time::Instant::now(),
            ));
        }
    }));
    Ok(manager)
}
