//! Minimal WebSocket client for the local DevTools endpoint (RFC 6455, text frames only).
use std::{io::{self, BufRead, BufReader, Read, Write}, net::{SocketAddr, TcpStream}, time::Duration};

const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_MESSAGE: u64 = 256 << 20;

fn bad(m: &str) -> io::Error { io::Error::new(io::ErrorKind::InvalidData, m) }

fn open(port: u16) -> io::Result<TcpStream> {
    let s = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), CONNECT_TIMEOUT)?;
    s.set_read_timeout(Some(HANDSHAKE_TIMEOUT))?;
    Ok(s)
}

/// Path of the browser-wide DevTools socket.
fn browser_path(port: u16) -> io::Result<String> {
    let mut s = open(port)?;
    write!(s, "GET /json/version HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")?;
    let (mut r, mut len) = (BufReader::new(s), 0usize);
    loop {
        let mut line = String::new();
        if r.read_line(&mut line)? == 0 { return Err(bad("no DevTools response")); }
        if let Some((k, v)) = line.split_once(':') { if k.eq_ignore_ascii_case("content-length") { len = v.trim().parse().unwrap_or(0); } }
        if line == "\r\n" { break; }
    }
    let mut body = vec![0; len.min(1 << 16)];
    r.read_exact(&mut body)?;
    let v: serde_json::Value = serde_json::from_slice(&body).map_err(|_| bad("not a DevTools endpoint"))?;
    let url = v["webSocketDebuggerUrl"].as_str().ok_or_else(|| bad("no browser socket"))?;
    url.splitn(4, '/').nth(3).map(|p| format!("/{p}")).ok_or_else(|| bad("bad socket url"))
}

pub struct Sender(TcpStream, Vec<u8>);
pub struct Receiver(BufReader<TcpStream>);

pub fn connect(port: u16) -> io::Result<(Sender, Receiver)> {
    let path = browser_path(port)?;
    let mut s = open(port)?;
    s.set_nodelay(true)?;
    // The key only defends against caching proxies; on loopback a constant is fine.
    write!(s, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
        Sec-WebSocket-Key: c3RlYW10aGluZy1sb2NhbA==\r\nSec-WebSocket-Version: 13\r\n\r\n")?;
    let mut r = BufReader::with_capacity(32 << 10, s.try_clone()?);
    let mut line = String::new();
    r.read_line(&mut line)?;
    if !line.contains(" 101 ") { return Err(bad(line.trim())); }
    while line != "\r\n" { line.clear(); if r.read_line(&mut line)? == 0 { return Err(bad("handshake cut short")); } }
    // Windows keeps the timeout per handle, so it must be cleared on the reader's own clone.
    r.get_ref().set_read_timeout(None)?;
    Ok((Sender(s, Vec::new()), Receiver(r)))
}

impl Sender {
    pub fn send(&mut self, text: &str) -> io::Result<()> { self.frame(1, text.as_bytes()) }
    fn frame(&mut self, op: u8, data: &[u8]) -> io::Result<()> {
        let b = &mut self.1;
        b.clear();
        b.push(0x80 | op);
        match data.len() {
            n if n < 126 => b.push(0x80 | n as u8),
            n if n <= 0xFFFF => { b.push(0xFE); b.extend((n as u16).to_be_bytes()); }
            n => { b.push(0xFF); b.extend((n as u64).to_be_bytes()); }
        }
        // An all-zero mask is valid and leaves the payload as is, so nothing is rewritten.
        b.extend([0; 4]);
        if data.len() < 16 << 10 { b.extend(data); return self.0.write_all(b); }
        self.0.write_all(b)?;
        self.0.write_all(data)
    }
    pub fn close(&self) { let _ = self.0.shutdown(std::net::Shutdown::Both); }
}

impl Receiver {
    /// Next complete text message; an error means the connection is finished.
    pub fn next(&mut self) -> io::Result<String> {
        let mut msg = Vec::new();
        loop {
            let mut h = [0u8; 2];
            self.0.read_exact(&mut h)?;
            let len = match h[1] & 0x7F {
                126 => { let mut x = [0; 2]; self.0.read_exact(&mut x)?; u16::from_be_bytes(x) as u64 }
                127 => { let mut x = [0; 8]; self.0.read_exact(&mut x)?; u64::from_be_bytes(x) }
                n => n as u64,
            };
            if len > MAX_MESSAGE { return Err(bad("oversized frame")); }
            match h[0] & 0x0F {
                0..=2 => {
                    if (&mut self.0).take(len).read_to_end(&mut msg)? as u64 != len { return Err(io::ErrorKind::UnexpectedEof.into()); }
                    if h[0] & 0x80 != 0 { return String::from_utf8(msg).map_err(|_| bad("invalid utf-8")); }
                }
                8 => return Err(io::ErrorKind::ConnectionAborted.into()),
                // DevTools servers do not ping; drain and ignore control frames.
                _ => { io::copy(&mut (&mut self.0).take(len), &mut io::sink())?; }
            }
        }
    }
}
