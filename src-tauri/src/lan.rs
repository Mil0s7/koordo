//! Praca zdalna w tej samej sieci: mały serwer HTTP, który podaje przeglądarce tę samą aplikację. Wyłączony, dopóki go nie włączysz.
//! ponytail: zwykły HTTP, więc ktoś w tej samej sieci może podsłuchać klucz; HTTPS wymagałby certyfikatu, któremu telefon zaufa.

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
        // klucz po „#” nie trafia do żadnego zapytania ani logu
        let url = format!("http://{address}/#{key}");
        let qr = qrcode::QrCode::new(&url).map_err(|e| e.to_string())?.render::<qrcode::render::svg::Color>().min_dimensions(220, 220).build();
        let link = Link { url, qr };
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
                let (server, host) = (server.clone(), host.clone());
                std::thread::spawn(move || {
                    let _ = serve(stream, &server, &host);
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

fn serve(mut stream: TcpStream, shared: &Shared, host: &Host) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut reader = BufReader::new((&stream).take(MAX_HEAD));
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
            reader.read_to_end(&mut body)?;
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
    stream.write_all(&body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(address: &str, head: &str, body: &str) -> String {
        let mut stream = TcpStream::connect(address).unwrap();
        write!(stream, "{head}Content-Length: {}\r\n\r\n{body}", body.len()).unwrap();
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
        let (address, key) = link.url.trim_start_matches("http://").split_once("/#").unwrap();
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
