//! Native file picker, private per-user exchange directory and NTFS file
//! identity. This module has no commands callable by a webview.
use std::ffi::OsString;
use std::fs::{File, OpenOptions};
use std::io;
use std::os::windows::{
    ffi::{OsStrExt, OsStringExt},
    fs::{MetadataExt, OpenOptionsExt},
    io::AsRawHandle,
};
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use windows_sys::Win32::{
    Foundation::{CloseHandle, LocalFree, HANDLE},
    Security::{
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            GetSecurityInfo, SDDL_REVISION_1, SE_FILE_OBJECT,
        },
        EqualSid, GetTokenInformation, SetFileSecurityW, TokenUser, DACL_SECURITY_INFORMATION,
        OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, TOKEN_QUERY, TOKEN_USER,
    },
    Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY,
        FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_SYSTEM,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    },
    System::Threading::{GetCurrentProcess, OpenProcessToken},
    UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_ALLOWMULTISELECT, OFN_DONTADDTORECENT, OFN_EXPLORER,
        OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_NODEREFERENCELINKS, OFN_PATHMUSTEXIST,
        OPENFILENAMEW,
    },
};

fn denied() -> io::Error {
    io::ErrorKind::PermissionDenied.into()
}

struct Local(*mut std::ffi::c_void);
impl Drop for Local {
    fn drop(&mut self) {
        unsafe {
            LocalFree(self.0);
        }
    }
}

fn current_user() -> io::Result<Vec<usize>> {
    // The SID referenced by TOKEN_USER lives inside this aligned allocation.
    unsafe {
        let mut token = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut bytes = 0;
        GetTokenInformation(token, TokenUser, null_mut(), 0, &mut bytes);
        let mut data = vec![0usize; (bytes as usize).div_ceil(std::mem::size_of::<usize>())];
        let ok = GetTokenInformation(
            token,
            TokenUser,
            data.as_mut_ptr().cast(),
            bytes,
            &mut bytes,
        );
        CloseHandle(token);
        if ok == 0 || data.is_empty() {
            return Err(denied());
        }
        Ok(data)
    }
}

fn owned(file: &File) -> io::Result<()> {
    let user = current_user()?;
    unsafe {
        let mut owner = null_mut();
        let mut sd = null_mut();
        if GetSecurityInfo(
            file.as_raw_handle() as HANDLE,
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            null_mut(),
            null_mut(),
            &mut sd,
        ) != 0
        {
            return Err(denied());
        }
        let _sd = Local(sd);
        let id = (*(user.as_ptr() as *const TOKEN_USER)).User.Sid;
        if owner.is_null() || EqualSid(id, owner) == 0 {
            return Err(denied());
        }
    }
    Ok(())
}

// The server relies on an owner-only directory on Windows, just as it
// relies on 0700 on macOS. Never change an ACL on a reparse point.
pub(crate) fn protect(folder: &Path) -> io::Result<()> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .share_mode(3)
        .open(folder)?;
    let meta = file.metadata()?;
    if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(denied());
    }
    owned(&file)?;
    let user = current_user()?;
    let path: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    unsafe {
        let mut sid = null_mut();
        let id = (*(user.as_ptr() as *const TOKEN_USER)).User.Sid;
        if ConvertSidToStringSidW(id, &mut sid) == 0 {
            return Err(denied());
        }
        let _sid = Local(sid.cast());
        let mut len = 0;
        while *sid.add(len) != 0 {
            len += 1;
        }
        let name =
            String::from_utf16(std::slice::from_raw_parts(sid, len)).map_err(|_| denied())?;
        let sddl: Vec<u16> = format!("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;{name})\0")
            .encode_utf16()
            .collect();
        let mut descriptor = null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut descriptor,
            null_mut(),
        ) == 0
        {
            return Err(denied());
        }
        let _descriptor = Local(descriptor);
        if SetFileSecurityW(
            path.as_ptr(),
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            descriptor,
        ) == 0
        {
            return Err(denied());
        }
    }
    Ok(())
}

pub(crate) fn checked_file(path: &Path) -> io::Result<(File, BY_HANDLE_FILE_INFORMATION)> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    if unsafe { GetFileInformationByHandle(file.as_raw_handle() as HANDLE, &mut info) } == 0
        || info.dwFileAttributes
            & (FILE_ATTRIBUTE_DIRECTORY
                | FILE_ATTRIBUTE_HIDDEN
                | FILE_ATTRIBUTE_REPARSE_POINT
                | FILE_ATTRIBUTE_SYSTEM)
            != 0
        || info.nNumberOfLinks != 1
    {
        return Err(denied());
    }
    owned(&file)?;
    Ok((file, info))
}

pub(crate) fn normal_path(path: &Path) -> io::Result<PathBuf> {
    let value = path.to_str().ok_or_else(denied)?;
    let plain = value.strip_prefix(r"\\?\").unwrap_or(value);
    let bytes = plain.as_bytes();
    if bytes.len() < 4
        || !bytes[0].is_ascii_alphabetic()
        || &bytes[1..3] != b":\\"
        || plain[3..].contains(':')
        || plain.split('\\').any(|part| part.ends_with([' ', '.']))
    {
        return Err(denied());
    }
    Ok(PathBuf::from(plain))
}

pub(crate) fn choose(hwnd: HANDLE, extensions: &[&str]) -> Option<(Vec<PathBuf>, usize)> {
    let mut files = vec![0u16; 65536];
    let types = extensions
        .iter()
        .map(|s| format!("*.{s}"))
        .collect::<Vec<_>>()
        .join(";");
    let filter: Vec<u16> = format!("Jarvis · Documents & media\0{types}\0\0")
        .encode_utf16()
        .collect();
    let title: Vec<u16> = "Jarvis · Attach up to five files to this message\0"
        .encode_utf16()
        .collect();
    let mut dialog: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    dialog.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    dialog.hwndOwner = hwnd;
    dialog.lpstrTitle = title.as_ptr();
    dialog.lpstrFilter = filter.as_ptr();
    dialog.lpstrFile = files.as_mut_ptr();
    dialog.nMaxFile = files.len() as u32;
    dialog.Flags = OFN_EXPLORER
        | OFN_FILEMUSTEXIST
        | OFN_PATHMUSTEXIST
        | OFN_NOCHANGEDIR
        | OFN_NODEREFERENCELINKS
        | OFN_DONTADDTORECENT
        | OFN_ALLOWMULTISELECT;
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        return None;
    }
    let mut names = files
        .split(|v| *v == 0)
        .take_while(|v| !v.is_empty())
        .map(|name| PathBuf::from(OsString::from_wide(name)));
    let first = names.next()?;
    let paths = names.map(|file| first.join(file)).collect::<Vec<_>>();
    if paths.is_empty() {
        return Some((vec![first], 1));
    }
    let count = paths.len();
    Some((paths.into_iter().take(crate::agent_files::MAX_FILES).collect(), count))
}
