//! HTTPS through WinHTTP: the system's TLS stack and proxy settings, nothing to bundle. Plain HTTP only within this PC.
use std::{ffi::c_void, io, ptr::{null, null_mut}};
use windows_sys::Win32::Networking::WinHttp::*;

const MAX_BODY: usize = 32 << 20;
const TIMEOUT_MS: i32 = 15_000;
/// gzip and deflate; windows-sys does not export the combined constant.
const DECOMPRESS_ALL: u32 = 3;
/// Followed by a port number: a program on this PC.
pub const LOCAL: &str = "http://127.0.0.1:";

struct Handle(*mut c_void);
impl Drop for Handle { fn drop(&mut self) { unsafe { WinHttpCloseHandle(self.0); } } }
fn own(h: *mut c_void) -> io::Result<Handle> { if h.is_null() { Err(io::Error::last_os_error()) } else { Ok(Handle(h)) } }
fn check(ok: i32) -> io::Result<()> { if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) } }
fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }

pub struct Request<'a> {
    pub method: &'a str, pub url: &'a str, pub headers: &'a [(String, String)], pub body: &'a [u8],
    /// Off for plugins, whose host allow-list a redirect would bypass.
    pub follow: bool,
}

pub fn get(url: &str) -> io::Result<Vec<u8>> {
    match send(&Request { method: "GET", url, headers: &[], body: &[], follow: true })? {
        (200, b) => Ok(b),
        (s, _) => Err(io::Error::other(format!("{url}: HTTP {s}"))),
    }
}

pub fn send(r: &Request) -> io::Result<(u32, Vec<u8>)> {
    let local = r.url.starts_with(LOCAL);
    let rest = r.url.strip_prefix(if local { "http://" } else { "https://" }).ok_or_else(|| io::Error::other("only https:// is allowed"))?;
    let cut = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (host, port) = if local { rest[..cut].split_once(':').and_then(|(h, p)| Some((h, p.parse().ok()?))).ok_or_else(|| io::Error::other("invalid port"))? } else { (&rest[..cut], 443) };
    // A proxy would look for the program on its own machine.
    let (proxy, secure) = if local { (WINHTTP_ACCESS_TYPE_NO_PROXY, 0) } else { (WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE) };
    let path = rest[cut..].split('#').next().unwrap_or("");
    let path = if path.starts_with('/') { path.to_owned() } else { format!("/{path}") };
    // A chosen Host would let a request reach a site outside the plugin's allow-list.
    let reserved = |k: &str| ["host", "content-length", "transfer-encoding", "connection"].iter().any(|h| k.eq_ignore_ascii_case(h));
    let token = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-');
    if !token(r.method) || r.headers.iter().any(|(k, v)| !token(k) || reserved(k) || v.contains(['\r', '\n', '\0'])) || path.contains(|c: char| c.is_control()) {
        return Err(io::Error::other("invalid request"));
    }
    // SAFETY: every pointer passed below refers to a live, NUL-terminated or length-given buffer,
    // and handles are closed by `Handle` in reverse order of creation.
    unsafe {
        let s = own(WinHttpOpen(wide(concat!("steamthing/", env!("CARGO_PKG_VERSION"))).as_ptr(), proxy, null(), null(), 0))?;
        check(WinHttpSetTimeouts(s.0, TIMEOUT_MS, TIMEOUT_MS, TIMEOUT_MS, TIMEOUT_MS))?;
        let c = own(WinHttpConnect(s.0, wide(host).as_ptr(), port, 0))?;
        let q = own(WinHttpOpenRequest(c.0, wide(r.method).as_ptr(), wide(&path).as_ptr(), null(), null(), null(), secure))?;
        let set = |opt: u32, v: u32| check(WinHttpSetOption(q.0, opt, &v as *const u32 as *const c_void, 4));
        set(WINHTTP_OPTION_DECOMPRESSION, DECOMPRESS_ALL)?;
        if !r.follow { set(WINHTTP_OPTION_REDIRECT_POLICY, WINHTTP_OPTION_REDIRECT_POLICY_NEVER)?; }
        for (k, v) in r.headers {
            check(WinHttpAddRequestHeaders(q.0, wide(&format!("{k}: {v}")).as_ptr(), u32::MAX, WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE))?;
        }
        let len = u32::try_from(r.body.len()).map_err(|_| io::Error::other("body too large"))?;
        check(WinHttpSendRequest(q.0, null(), 0, if len == 0 { null() } else { r.body.as_ptr().cast() }, len, len, 0))?;
        check(WinHttpReceiveResponse(q.0, null_mut()))?;
        let (mut status, mut size) = (0u32, 4u32);
        check(WinHttpQueryHeaders(q.0, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, null(), (&mut status as *mut u32).cast(), &mut size, null_mut()))?;
        let mut body = Vec::new();
        let mut chunk = vec![0u8; 64 << 10];
        loop {
            let mut n = 0u32;
            check(WinHttpReadData(q.0, chunk.as_mut_ptr().cast(), chunk.len() as u32, &mut n))?;
            if n == 0 { return Ok((status, body)); }
            body.extend_from_slice(&chunk[..n as usize]);
            if body.len() > MAX_BODY { return Err(io::Error::other("response too large")); }
        }
    }
}
