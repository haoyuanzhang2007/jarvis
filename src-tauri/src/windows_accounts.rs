//! Read only the current user's registered OneDrive sync roots. Do not
//! enumerate arbitrary directories, ask for tokens, or expose paths to IPC.
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};

fn registered_folder(account: &str) -> Option<String> {
    let key: Vec<u16> = format!("Software\\Microsoft\\OneDrive\\Accounts\\{account}\0")
        .encode_utf16()
        .collect();
    let value: Vec<u16> = "UserFolder\0".encode_utf16().collect();
    let mut buf = vec![0u16; 32768];
    let mut bytes = (buf.len() * 2) as u32;
    // Both names are terminated UTF-16, and the byte count describes buf.
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buf.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    if result != 0 || bytes < 4 || bytes % 2 != 0 {
        return None;
    }
    let path = String::from_utf16(&buf[..bytes as usize / 2 - 1]).ok()?;
    (!path.contains('\0') && path.len() <= 1024).then_some(path)
}

pub(crate) fn one_drive_folders() -> String {
    let folders: Vec<_> = std::iter::once("Personal".to_string())
        .chain((1..=9).map(|i| format!("Business{i}")))
        .filter_map(|account| registered_folder(&account))
        .collect();
    serde_json::to_string(&folders).unwrap_or_else(|_| "[]".into())
}
