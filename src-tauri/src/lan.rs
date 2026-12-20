//! Dostęp LAN przez HTTPS. Klucz i certyfikat żyją tylko do wyłączenia sesji.

use rustls::{ServerConfig, ServerConnection, StreamOwned, pki_types::PrivatePkcs8KeyDer};
use sha2::{Digest, Sha256};

use crate::engine::tr;
use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_HEAD: u64 = 8 * 1024;
const MAX_BODY: usize = 16 * 1024 * 1024;
const MAX_OPEN: usize = 64;

#[derive(Serialize, Clone)]
pub struct Link {
    url: String,
    qr: String,
    fingerprint: String,
    #[cfg(test)]
    #[serde(skip)]
    cert: rustls::pki_types::CertificateDer<'static>,
}

/// To, o co serwer prosi resztę programu.
pub struct Host {
    /// polecenie z telefonu; sprawdza je okno (`parseCall`)
    /// polecenie z przeglądarki; odpowiedź to gotowy JSON, `None` gdy okno nie odpowiedziało
    pub call: Box<dyn Fn(Value) -> Option<String> + Send + Sync>,
    pub asset: Box<dyn Fn(&str) -> Option<(String, Vec<u8>)> + Send + Sync>,
}

struct Shared {
    key: String,
    /// ostatnia migawka czatu, gotowy JSON z okna
    state: Mutex<String>,
    open: AtomicUsize,
    stopped: AtomicBool,
}

struct Running {
    shared: Arc<Shared>,
    address: SocketAddr,
    link: Link,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.shared.stopped.store(true, Ordering::SeqCst);
        // `accept` czeka na połączenie, więc budzimy je własnym
        let _ = TcpStream::connect_timeout(&self.address, Duration::from_secs(1));
    }
}

#[derive(Default)]
pub struct Lan(Mutex<Option<Running>>);

/// Adres tego komputera w sieci lokalnej. `connect` na UDP nic nie wysyła, tylko wybiera kartę sieciową.
/// ponytail: przy włączonym VPN może to być adres VPN; wtedy trzeba będzie dać wybór.
fn lan_ip() -> std::io::Result<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0")?;
    socket.connect("8.8.8.8:80")?;
    Ok(socket.local_addr()?.ip())
}

impl Lan {
    pub fn start(&self, host: Host) -> Result<Link, String> {
        let failed = |e: &dyn std::fmt::Display| format!("{}: {e}", tr("Could not start local access", "Nie udało się włączyć dostępu lokalnego", "No se pudo activar el acceso local"));
        let ip = lan_ip().map_err(|e| failed(&e))?;
        self.listen(ip, Arc::new(host)).map_err(|e| failed(&e))
    }

    fn listen(&self, ip: IpAddr, host: Arc<Host>) -> Result<Link, String> {
        let mut running = self.0.lock().map_err(|e| e.to_string())?;
        if let Some(running) = running.as_ref() {
            return Ok(running.link.clone());
        }
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
        let key: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let listener = TcpListener::bind((ip, 0)).map_err(|e| e.to_string())?;
        let address = listener.local_addr().map_err(|e| e.to_string())?;
        let identity = rcgen::generate_simple_self_signed(vec![ip.to_string()]).map_err(|e| e.to_string())?;
        let cert = identity.cert.der().clone();
        let fingerprint = Sha256::digest(cert.as_ref()).iter()
            .map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":");
        let private = PrivatePkcs8KeyDer::from(identity.signing_key.serialize_der());
        let tls = ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions().map_err(|e| e.to_string())?.with_no_client_auth()
            .with_single_cert(vec![cert.clone()], private.into()).map_err(|e| e.to_string())?;
        let tls = Arc::new(tls);
        let url = format!("https://{address}/#{key}");
        let qr = qrcode::QrCode::new(&url).map_err(|e| e.to_string())?.render::<qrcode::render::svg::Color>().min_dimensions(220, 220).build();
        let link = Link { url, qr, fingerprint, #[cfg(test)] cert };
        let shared = Arc::new(Shared { key, state: Mutex::new("{}".into()), open: AtomicUsize::new(0), stopped: AtomicBool::new(false) });
        let server = shared.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                if server.stopped.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                if server.open.fetch_add(1, Ordering::SeqCst) >= MAX_OPEN {
                    server.open.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let (server, host, tls) = (server.clone(), host.clone(), tls.clone());
                std::thread::spawn(move || {
                    let _ = serve(stream, &server, &host, tls);
                    server.open.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
        *running = Some(Running { shared, address, link: link.clone() });
        Ok(link)
    }

    /// Włączony serwer: po przeładowaniu okno pyta o niego, żeby dalej słać stan.
    pub fn current(&self) -> Option<Link> {
        Some(self.0.lock().ok()?.as_ref()?.link.clone())
    }

    /// Adres z kluczem, gdy dostęp jest włączony.
    pub fn url(&self) -> Option<String> {
        Some(self.0.lock().ok()?.as_ref()?.link.url.clone())
    }

    pub fn publish(&self, state: String) {
        if let Ok(running) = self.0.lock() {
            if let Some(Ok(mut now)) = running.as_ref().map(|r| r.shared.state.lock()) {
                *now = state;
            }
        }
    }

    pub fn stop(&self) {
        if let Ok(mut running) = self.0.lock() {
            running.take();
        }
    }
}

/// Tylko zwykła ścieżka pliku aplikacji. W `tauri dev` Tauri czyta pliki wprost z dysku,
/// więc „..”, „C:” albo „//serwer” wyprowadziłyby poza folder aplikacji, i to bez klucza.
fn plain(path: &str) -> bool {
    path.starts_with('/') && !path.contains("..") && !path.contains("//") && path.chars().all(|c| c.is_ascii_alphanumeric() || "/._-".contains(c))
}

fn serve(stream: TcpStream, shared: &Shared, host: &Host, tls: Arc<ServerConfig>) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let connection = ServerConnection::new(tls).map_err(std::io::Error::other)?;
    let mut stream = StreamOwned::new(connection, stream);
    let mut reader = BufReader::new((&mut stream).take(MAX_HEAD));
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut words = line.split_whitespace().map(str::to_string);
    let (method, path) = (words.next().unwrap_or_default(), words.next().unwrap_or_default());
    let (mut key, mut length) = (String::new(), 0);
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        let Some((name, value)) = line.split_once(':') else { continue };
        match name.to_ascii_lowercase().as_str() {
            "x-key" => key = value.trim().to_string(),
            "content-length" => length = value.trim().parse().unwrap_or(usize::MAX),
            _ => {}
        }
    }
    if shared.stopped.load(Ordering::SeqCst) { return Ok(()); }
    let allowed = key == shared.key;
    let text = |status: &'static str| (status, "text/plain".to_string(), Vec::new());
    let json = |body: String| ("200 OK", "application/json".to_string(), body.into_bytes());
    let (status, kind, body) = match (method.as_str(), path.as_str()) {
        ("GET", "/state") | ("POST", "/call") if !allowed => text("401 Unauthorized"),
        ("GET", "/state") => json(shared.state.lock().map(|s| s.clone()).unwrap_or_default()),
        ("POST", "/call") if length > MAX_BODY => text("413 Content Too Large"),
        ("POST", "/call") => {
            // część treści może już być w buforze nagłówków
            let mut body = Vec::with_capacity(length);
            let missing = length.saturating_sub(reader.buffer().len()) as u64;
            reader.get_mut().set_limit(missing);
            reader.by_ref().take(length as u64).read_to_end(&mut body)?;
            if body.len() != length || shared.stopped.load(Ordering::SeqCst) { return Ok(()); }
            match serde_json::from_slice::<Value>(&body) {
                Ok(value) => (host.call)(value).map_or_else(|| text("504 Gateway Timeout"), json),
                Err(_) => text("400 Bad Request"),
            }
        }
        // pliki aplikacji są jawne (to ten sam kod co w repozytorium), więc bez klucza
        ("GET", path) if !plain(path) => text("404 Not Found"),
        ("GET", path) => (host.asset)(if path == "/" { "/index.html" } else { path }).map_or_else(|| text("404 Not Found"), |(kind, bytes)| ("200 OK", kind, bytes)),
        _ => text("404 Not Found"),
    };
    write!(stream, "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'\r\n\r\n", body.len())?;
    stream.write_all(&body)?;
    stream.conn.send_close_notify();
    stream.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(tls: Arc<rustls::ClientConfig>, address: &str, head: &str, body: &str, length: usize) -> String {
        let connection = rustls::ClientConnection::new(tls, "127.0.0.1".parse::<IpAddr>().unwrap().into()).unwrap();
        let mut stream = StreamOwned::new(connection, TcpStream::connect(address).unwrap());
        write!(stream, "{head}Content-Length: {}\r\n\r\n{body}", length).unwrap();
        let mut answer = String::new();
        let _ = stream.read_to_string(&mut answer);
        answer
    }

    #[test]
    fn needs_the_key_and_passes_calls() {
        let lan = Lan::default();
        let calls = Arc::new(Mutex::new(vec![]));
        let got = calls.clone();
        let host = Host {
            call: Box::new(move |v| {
                got.lock().unwrap().push(v);
                Some(r#"{"value":1}"#.into())
            }),
            asset: Box::new(|_| Some(("text/html".into(), b"<!doctype html>".to_vec()))),
        };
        let link = lan.listen("127.0.0.1".parse().unwrap(), Arc::new(host)).unwrap();
        assert!(link.url.starts_with("https://"));
        let (address, key) = link.url.trim_start_matches("https://").split_once("/#").unwrap();
        let mut roots = rustls::RootCertStore::empty();
        roots.add(link.cert.clone()).unwrap();
        let tls = Arc::new(rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions().unwrap()
            .with_root_certificates(roots).with_no_client_auth());
        let ask = |addr: &str, head: &str, body: &str| request(tls.clone(), addr, head, body, body.len());
        let digest: String = Sha256::digest(link.cert.as_ref()).iter().map(|b| format!("{b:02X}")).collect();
        assert_eq!(link.fingerprint.replace(':', ""), digest);
        let header = format!("POST /call HTTP/1.1\r\nX-Key: {key}\r\n");
        assert!(request(tls.clone(), address, &header, "", MAX_BODY + 1).starts_with("HTTP/1.1 413"));
        let mut plain = TcpStream::connect(address).unwrap();
        plain.write_all(b"GET / HTTP/1.1\r\n\r\n").unwrap();
        let mut bytes = Vec::new();
        let _ = plain.read_to_end(&mut bytes);
        assert!(!bytes.starts_with(b"HTTP/"));
        lan.publish(r#"{"projects":[1]}"#.into());

        assert!(ask(address, "GET / HTTP/1.1\r\n", "").contains("<!doctype html>"));
        for bad in ["/../secret", "/assets/../../secret", "/C:/Windows/win.ini", "//host/share/x", "/a\\..\\b", "/%2e%2e/secret", "secret"] {
            assert!(ask(address, &format!("GET {bad} HTTP/1.1\r\n"), "").starts_with("HTTP/1.1 404"), "{bad}");
        }
        assert!(ask(address, "GET /state HTTP/1.1\r\n", "").starts_with("HTTP/1.1 401"));
        assert!(ask(address, "POST /call HTTP/1.1\r\nX-Key: wrong\r\n", "{}").starts_with("HTTP/1.1 401"));
        assert!(ask(address, &format!("GET /state HTTP/1.1\r\nX-Key: {key}\r\n"), "").ends_with(r#"{"projects":[1]}"#));
        assert!(ask(address, &format!("POST /call HTTP/1.1\r\nX-Key: {key}\r\n"), r#"{"act":"stop"}"#).ends_with(r#"{"value":1}"#));
        assert_eq!(calls.lock().unwrap().as_slice(), [serde_json::json!({ "act": "stop" })]);
        assert_eq!(lan.url(), Some(link.url.clone()));
        assert!(link.qr.contains("<svg"));

        lan.stop();
        std::thread::sleep(Duration::from_millis(200));
        assert!(TcpStream::connect(address).is_err(), "serwer przeżył wyłączenie");
    }
}
