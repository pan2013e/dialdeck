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
    // A handle is valid until device change. Cache both positive and negative
    // results so repeat events never need additional device-name lookups.
    #[derive(Default)]
    pub struct SourceCache {
        handle: usize,
        paired: u64,
        source: Option<bool>,
    }
    /// Called only with Tao's borrowed MSG, before dispatch to the window.
    pub unsafe fn decode(
        ptr: *const c_void,
        calibrating: bool,
        letters: u32,
        paired: u64,
        cache: &mut SourceCache,
    ) -> Option<(u8, bool, bool)> {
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
                16 | 160 => 225,
                17 | 162 => 224,
                18 | 164 => 226,
                117..=122 => k.VKey as u8 - 117 + 63,
                124..=135 => k.VKey as u8 - 124 + 104,
                65..=67 | 80..=82 if paired != 0 => k.VKey as u8 - 65 + 4,
                65..=90 if calibrating || (letters & (1 << (k.VKey - 65))) != 0 => {
                    k.VKey as u8 - 65 + 4
                }
                _ => return None,
            };
            let handle = raw.header.hDevice as usize;
            if cache.handle == handle && cache.paired == paired {
                return cache.source.map(|bt| (code, k.Flags & 1 == 0, bt));
            }
            let mut buf = [0u16; 512];
            let mut n = buf.len() as u32;
            let len = GetRawInputDeviceInfoW(
                raw.header.hDevice,
                RIDI_DEVICENAME,
                buf.as_mut_ptr().cast(),
                &mut n,
            ) as usize;
            let name = String::from_utf16_lossy(buf.get(..len)?).to_ascii_lowercase();
            let bluetooth = crate::wireless::matches(&name, paired);
            let source = (bluetooth || crate::device::keyboard_path(&name)).then_some(bluetooth);
            *cache = SourceCache {
                handle,
                paired,
                source,
            };
            source.map(|bt| (code, k.Flags & 1 == 0, bt))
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
/// The layer-3 radio carrier is Ctrl+Shift+Alt+F6..F11. Wait for all
/// releases so those modifiers do not affect the user's configured shortcut.
#[derive(Default)]
pub struct Chord {
    mods: u8,
    pending: Option<(u8, bool)>,
}

impl Chord {
    pub fn push(&mut self, code: u8, down: bool) -> Option<(u8, bool)> {
        match code {
            224..=226 => {
                let bit = 1 << (code - 224);
                if down {
                    self.mods |= bit;
                } else {
                    self.mods &= !bit;
                }
            }
            63..=68 if down && self.mods == 7 && self.pending.is_none() => {
                self.pending = Some((code, true));
                return Some((code, true));
            }
            63..=68 if !down && self.pending == Some((code, true)) => {
                self.pending = Some((code, false));
            }
            _ => return None,
        }
        if self.mods == 0
            && let Some((code, false)) = self.pending.take_if(|(_, held)| !*held)
        {
            return Some((code, false));
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn third_layer_uses_a_complete_chord_and_waits_for_release() {
        for key in 63..=68 {
            for order in [[224, 225, 226, key], [key, 226, 225, 224]] {
                let mut chord = Chord::default();
                assert_eq!(chord.push(key, true), None);
                for m in 224..=226 {
                    assert_eq!(chord.push(m, true), None);
                }
                assert_eq!(chord.push(key, true), Some((key, true)));
                assert_eq!(chord.push(key, true), None);
                for c in &order[..3] {
                    assert_eq!(chord.push(*c, false), None);
                }
                assert_eq!(chord.push(order[3], false), Some((key, false)));
                assert_eq!(chord.push(key, false), None);
            }
        }
    }
}
