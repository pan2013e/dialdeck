//! Explicit per-profile loopback events. No URL parsing, DNS, redirects or response execution.
use anyhow::{Result, ensure};
use serde_json::Value;
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    time::Duration,
};
pub fn post(port: u16, event: &Value) -> Result<()> {
    ensure!(port >= 1024, "Choose a local port in 1024–65535");
    let host = SocketAddr::from(([127, 0, 0, 1], port));
    let deadline = Duration::from_millis(800);
    let mut s = TcpStream::connect_timeout(&host, deadline)?;
    s.set_read_timeout(Some(deadline))?;
    s.set_write_timeout(Some(deadline))?;
    let body = serde_json::to_vec(event)?;
    write!(
        s,
        "POST /dialdeck HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )?;
    s.write_all(&body)?;
    let mut status = [0; 12];
    s.read_exact(&mut status)?;
    ensure!(
        status.starts_with(b"HTTP/1.") && status[9] == b'2',
        "Local bridge did not return HTTP 2xx"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loopback() {
        use std::net::TcpListener;
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let worker = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut req = Vec::new();
            let mut buf = [0; 512];
            while !req.ends_with(br#"{"event":"test"}"#) {
                let n = s.read(&mut buf).unwrap();
                assert!(n > 0);
                req.extend(&buf[..n])
            }
            assert!(req.starts_with(b"POST /dialdeck HTTP/1.1"));
            s.write_all(b"HTTP/1.1 204 No Content\r\n\r\n").unwrap()
        });
        post(port, &serde_json::json!({"event":"test"})).unwrap();
        worker.join().unwrap();
    }
}
