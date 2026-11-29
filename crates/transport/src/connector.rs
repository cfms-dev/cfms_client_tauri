//! WebSocket connection manager with frame multiplexing.
//!
//! [`Connection`] wraps a WSS [`tokio_tungstenite`] WebSocket and provides
//! multiplexed virtual streams via the frame protocol.  All frames on the
//! wire carry a [`FrameHeader`](super::frame::FrameHeader) so that multiple
//! logical streams can share a single TCP/TLS connection.

use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;

use cfms_core::{ConnectionTlsDetails, Result, RevocationState, RevocationStatus};
use dashmap::DashMap;
use futures_util::{SinkExt, StreamExt};
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::{self, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, client_async_with_config};
use tracing::{debug, error, info, warn};

use crate::frame::{self, FrameHeader, FrameKind};
use crate::stream::Stream;

// ---------------------------------------------------------------------------
// Type alias
// ---------------------------------------------------------------------------

type WsStream = WebSocketStream<MaybeTlsStream<MaybeProxyStream>>;

/// Information supplied by the peer when it closes a WebSocket connection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConnectionCloseInfo {
    pub code: u16,
    pub reason: String,
}

enum MaybeProxyStream {
    Direct(tokio::net::TcpStream),
    Proxied(crate::proxy::ProxyStream),
}

impl AsyncRead for MaybeProxyStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match &mut *self {
            Self::Direct(stream) => Pin::new(stream).poll_read(cx, buf),
            Self::Proxied(stream) => Pin::new(stream).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for MaybeProxyStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        match &mut *self {
            Self::Direct(stream) => Pin::new(stream).poll_write(cx, data),
            Self::Proxied(stream) => Pin::new(stream).poll_write(cx, data),
        }
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match &mut *self {
            Self::Direct(stream) => Pin::new(stream).poll_flush(cx),
            Self::Proxied(stream) => Pin::new(stream).poll_flush(cx),
        }
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match &mut *self {
            Self::Direct(stream) => Pin::new(stream).poll_shutdown(cx),
            Self::Proxied(stream) => Pin::new(stream).poll_shutdown(cx),
        }
    }
}

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

/// Channel capacity for per-stream MPSC queues.
const STREAM_BUFFER: usize = 256;
static NEXT_CONNECTION_ID: AtomicU64 = AtomicU64::new(1);

struct StopOnDrop(watch::Sender<bool>);
impl Drop for StopOnDrop {
    fn drop(&mut self) {
        let _ = self.0.send(true);
    }
}

/// A multiplexed WebSocket connection to a CFMS server.
///
/// # Stream ID allocation
///
/// - *Odd* IDs (1, 3, 5, …) are client-initiated streams.
/// - *Even* IDs (0, 2, 4, …) are server-initiated streams.
///
/// # Lifecycle
///
/// 1. Call [`Connection::connect`] to establish the WSS connection.
/// 2. The receive loop is spawned automatically on connect.
/// 3. Call [`Connection::create_stream`] to open client-initiated streams.
/// 4. Call [`Connection::accept_stream`] to receive server-initiated streams.
/// 5. Call [`Connection::close`] to shut down.
#[derive(Clone)]
pub struct Connection {
    id: u64,
    security: watch::Receiver<RevocationStatus>,
    tls_info: Arc<ConnectionTlsDetails>,
    peer_certificates: Arc<[rustls::pki_types::CertificateDer<'static>]>,
    revoked: Arc<AtomicBool>,
    stop: Arc<StopOnDrop>,
    /// Shared WebSocket sender — cloned per `Connection` instance.
    ws_tx: Arc<tokio::sync::Mutex<futures_util::stream::SplitSink<WsStream, Message>>>,

    /// Map from stream ID → MPSC sender.  The receive loop pushes incoming
    /// frames into the matching channel.
    streams: Arc<DashMap<u32, mpsc::Sender<Vec<u8>>>>,

    /// Server-initiated stream IDs that haven't been accepted yet.
    new_streams: Arc<tokio::sync::Mutex<tokio::sync::mpsc::Receiver<Stream>>>,
    new_streams_tx: tokio::sync::mpsc::Sender<Stream>,

    /// Next client-initiated stream ID (odd numbers only).
    next_stream_id: Arc<tokio::sync::Mutex<u32>>,

    /// Set once the receive loop exits or a send/close operation fails.
    closed: Arc<AtomicBool>,

    /// Close code and reason supplied by the peer, when available.
    close_info: Arc<std::sync::RwLock<Option<ConnectionCloseInfo>>>,
}

impl Connection {
    // ------------------------------------------------------------------
    // Public API
    // ------------------------------------------------------------------

    /// Establish a WSS connection to `url`.
    ///
    /// - `url`: WebSocket URL (e.g. `"wss://cfms.example.com/ws"`).
    /// - `tls`: Pre-configured TLS [`rustls::ClientConfig`] loaded from the
    ///   local CA certificate store.
    /// - `proxy`: Optional proxy URL. HTTP(S), SOCKS4/4a, and SOCKS5/5h are
    ///   supported. When `Some`, a raw tunnel is established through the proxy
    ///   first.
    pub async fn connect(
        url: &str,
        tls: crate::tls::TlsConfig,
        proxy: Option<&str>,
        force_ipv4: bool,
    ) -> Result<Self> {
        if let Some(proxy_addr) = proxy {
            let (host, port) = parse_ws_url(url)?;

            let proxy_stream = crate::proxy::connect_proxy(proxy_addr, &host, port).await?;
            let transport = MaybeProxyStream::Proxied(proxy_stream);
            return Self::connect_over_stream(url, tls, transport, proxy, force_ipv4).await;
        }

        let (host, port) = parse_ws_url(url)?;
        let tcp_stream = crate::proxy::connect_tcp(&host, port, force_ipv4).await?;
        Self::connect_over_stream(
            url,
            tls,
            MaybeProxyStream::Direct(tcp_stream),
            proxy,
            force_ipv4,
        )
        .await
    }

    async fn connect_over_stream(
        url: &str,
        tls: crate::tls::TlsConfig,
        transport: MaybeProxyStream,
        proxy: Option<&str>,
        force_ipv4: bool,
    ) -> Result<Self> {
        let mut refresh = tls.crl.wake.subscribe();
        let secure = url::Url::parse(url)
            .map_err(|e| cfms_core::Error::Connection(e.to_string()))?
            .scheme()
            == "wss";
        let (host, _) = parse_ws_url(url)?;
        let name = rustls::pki_types::ServerName::try_from(host)
            .map_err(|e| cfms_core::Error::Connection(e.to_string()))?;
        let (transport, chain, status, tls_info) = if secure {
            let stream = tokio_rustls::TlsConnector::from(Arc::clone(&tls.client))
                .connect(name.clone(), transport)
                .await
                .map_err(|e| cfms_core::Error::Connection(format!("TLS handshake failed: {e}")))?;
            let tls_conn = stream.get_ref().1;
            let protocol_version =
                crate::certificate::format_protocol_version(tls_conn.protocol_version());
            let cipher_suite =
                crate::certificate::format_cipher_suite(tls_conn.negotiated_cipher_suite());
            let chain = tls_conn
                .peer_certificates()
                .unwrap_or_default()
                .iter()
                .map(|cert| cert.clone().into_owned())
                .collect::<Vec<_>>();
            let certificates = crate::certificate::parse_peer_certificates(&chain);
            let status = if tls.disabled {
                RevocationStatus::new(RevocationState::Skipped, "verification_disabled")
            } else {
                tls.crl
                    .check(&chain, Arc::clone(&tls.roots), &name, proxy, force_ipv4)
                    .await?
            };
            let details = ConnectionTlsDetails {
                verification_disabled: tls.disabled,
                trust_store: tls.trust_store,
                protocol_version,
                cipher_suite,
                certificates,
            };
            (MaybeTlsStream::Rustls(stream), chain, status, details)
        } else {
            (
                MaybeTlsStream::Plain(transport),
                vec![],
                RevocationStatus::new(RevocationState::Skipped, "plaintext"),
                ConnectionTlsDetails {
                    verification_disabled: true,
                    trust_store: cfms_core::TlsTrustStore::Disabled,
                    protocol_version: None,
                    cipher_suite: None,
                    certificates: vec![],
                },
            )
        };
        let (ws_stream, _response) = client_async_with_config(url, transport, None)
            .await
            .map_err(map_handshake_error)?;

        info!("WebSocket connected to {url}");

        let (ws_tx, ws_rx) = ws_stream.split();

        let (new_streams_tx, new_streams_rx) = mpsc::channel(64);

        let (security_tx, security) = watch::channel(status);
        let (stop_tx, stop_rx) = watch::channel(false);
        let peer_certificates: Arc<[rustls::pki_types::CertificateDer<'static>]> =
            chain.clone().into();
        let conn = Self {
            id: NEXT_CONNECTION_ID.fetch_add(1, Ordering::Relaxed),
            security,
            tls_info: Arc::new(tls_info),
            peer_certificates,
            revoked: Arc::new(AtomicBool::new(false)),
            stop: Arc::new(StopOnDrop(stop_tx)),
            ws_tx: Arc::new(tokio::sync::Mutex::new(ws_tx)),
            streams: Arc::new(DashMap::new()),
            new_streams: Arc::new(tokio::sync::Mutex::new(new_streams_rx)),
            new_streams_tx,
            next_stream_id: Arc::new(tokio::sync::Mutex::new(1)), // first odd ID
            closed: Arc::new(AtomicBool::new(false)),
            close_info: Arc::new(std::sync::RwLock::new(None)),
        };

        // Spawn the receive dispatch loop.
        let streams = Arc::clone(&conn.streams);
        let new_streams_tx = conn.new_streams_tx.clone();
        let ws_tx_for_close = Arc::clone(&conn.ws_tx);
        let closed = Arc::clone(&conn.closed);
        let close_info = Arc::clone(&conn.close_info);
        let stop_on_exit = conn.stop.0.clone();
        let mut receive_stop = stop_rx.clone();
        tokio::spawn(async move {
            let result = tokio::select! {
                _ = receive_stop.changed() => Ok(()),
                result = Self::recv_loop(
                ws_rx,
                streams,
                new_streams_tx,
                Arc::clone(&closed),
                close_info,
                ) => result,
            };
            if let Err(e) = result {
                error!("Receive loop exited with error: {e}");
            }
            closed.store(true, Ordering::SeqCst);
            let _ = stop_on_exit.send(true);
            // On loop exit, close the WebSocket sender.
            let mut tx = ws_tx_for_close.lock().await;
            let _ = tokio::time::timeout(Duration::from_secs(2), tx.close()).await;
        });

        if secure && !tls.disabled {
            let mut stop_rx = stop_rx;
            let proxy = proxy.map(str::to_owned);
            let closed = Arc::clone(&conn.closed);
            let revoked = Arc::clone(&conn.revoked);
            let streams = Arc::clone(&conn.streams);
            let stop = conn.stop.0.clone();
            tokio::spawn(async move {
                'monitor: loop {
                    let delay = security_tx
                        .borrow()
                        .valid_until
                        .map(|expiry| {
                            expiry
                                .saturating_sub(cfms_core::time::unix_now_u64())
                                .clamp(1, 60)
                        })
                        .unwrap_or(60);
                    tokio::select! {
                        _ = stop_rx.changed() => break,
                        _ = tokio::time::sleep(Duration::from_secs(delay)) => {},
                        _ = refresh.changed() => {},
                    }
                    if *stop_rx.borrow() {
                        break;
                    }
                    let result = loop {
                        tokio::select! {
                            _ = stop_rx.changed() => break 'monitor,
                            // Retain notifications that arrive during I/O, and restart
                            // under the latest policy/evidence rather than losing a wakeup.
                            _ = refresh.changed() => continue,
                            result = tls.crl.check(&chain, Arc::clone(&tls.roots), &name, proxy.as_deref(), force_ipv4) => break result,
                        }
                    };
                    match result {
                        Ok(status) => {
                            security_tx.send_if_modified(|old| {
                                let changed = *old != status;
                                *old = status;
                                changed
                            });
                        }
                        Err(error) => {
                            let is_revoked =
                                matches!(error, cfms_core::Error::CertificateRevoked(_));
                            revoked.store(is_revoked, Ordering::SeqCst);
                            closed.store(true, Ordering::SeqCst);
                            streams.clear();
                            security_tx.send_replace(RevocationStatus::new(
                                if is_revoked {
                                    RevocationState::Revoked
                                } else {
                                    RevocationState::Unknown
                                },
                                if is_revoked {
                                    "certificate_revoked"
                                } else {
                                    "tls_invalid"
                                },
                            ));
                            let _ = stop.send(true);
                            break;
                        }
                    }
                }
            });
        }

        Ok(conn)
    }

    /// Create a client-initiated virtual stream (odd stream ID).
    pub async fn create_stream(&self) -> Result<Stream> {
        self.create_stream_with_capacity(STREAM_BUFFER).await
    }

    /// Create a client-initiated stream with a bounded application queue.
    /// Dedicated transfer connections use a smaller queue so backpressure
    /// reaches the WebSocket instead of accumulating large file messages.
    pub async fn create_stream_with_capacity(&self, capacity: usize) -> Result<Stream> {
        self.check_open()?;
        if capacity == 0 {
            return Err(cfms_core::Error::Protocol(
                "stream buffer capacity must be greater than zero".into(),
            ));
        }
        let id = {
            let mut next = self.next_stream_id.lock().await;
            let id = *next;
            *next = id.wrapping_add(2);
            id
        };

        let (tx, stream) = Stream::new(id, capacity);
        self.streams.insert(id, tx);
        debug!("Created client stream {id}");
        Ok(stream)
    }

    /// Wait for a server-initiated virtual stream (even stream ID).
    ///
    /// Returns `None` if the connection has been closed and no more streams
    /// will arrive.
    pub async fn accept_stream(&self) -> Option<Stream> {
        let mut rx = self.new_streams.lock().await;
        rx.recv().await
    }

    /// Release a completed or cancelled client RPC's local stream registration.
    pub fn retire_stream(&self, id: u32) {
        self.streams.remove(&id);
    }

    /// Return whether the WebSocket has closed or the dispatch loop has ended.
    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst)
    }

    pub fn id(&self) -> u64 {
        self.id
    }
    pub fn revocation_status(&self) -> RevocationStatus {
        self.security.borrow().clone()
    }
    pub fn tls_info(&self) -> &ConnectionTlsDetails {
        &self.tls_info
    }
    pub fn peer_certificate_der(&self, index: usize) -> Option<&[u8]> {
        self.peer_certificates.get(index).map(AsRef::as_ref)
    }
    pub fn security_updates(&self) -> watch::Receiver<RevocationStatus> {
        self.security.clone()
    }

    fn check_open(&self) -> Result<()> {
        if self.revoked.load(Ordering::SeqCst) {
            return Err(cfms_core::Error::CertificateRevoked(
                "server certificate chain".into(),
            ));
        }
        if self.is_closed() {
            return Err(cfms_core::Error::Connection("connection closed".into()));
        }
        Ok(())
    }

    /// Return the peer-provided WebSocket close information, when available.
    pub fn close_info(&self) -> Option<ConnectionCloseInfo> {
        self.close_info.read().ok().and_then(|info| info.clone())
    }

    /// Return whether two handles point at the same underlying connection.
    pub fn is_same_connection(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.closed, &other.closed)
    }

    /// Close the connection and all associated streams.
    pub async fn close(self) {
        self.closed.store(true, Ordering::SeqCst);
        let _ = self.stop.0.send(true);
        self.streams.clear();
        let mut tx = self.ws_tx.lock().await;
        let _ = tx.close().await;
        info!("Connection closed");
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /// Raw send of a frame onto the WebSocket.  Called by [`Stream::send`].
    pub async fn send_raw(&self, frame_id: u32, kind: FrameKind, payload: &[u8]) -> Result<()> {
        let header = FrameHeader { id: frame_id, kind };
        let wire_data = frame::encode(&header, payload);

        let mut tx = self.ws_tx.lock().await;
        self.check_open()?;
        let mut stop = self.stop.0.subscribe();
        let send = tokio::select! {
            _ = stop.changed() => { self.check_open()?; return Err(cfms_core::Error::Connection("connection closed".into())); },
            result = tx.send(Message::Binary(wire_data.into())) => result,
        };
        if let Err(e) = send {
            self.closed.store(true, Ordering::SeqCst);
            return Err(cfms_core::Error::Connection(format!("send failed: {e}")));
        }

        // If this is a conclusion frame, remove the stream from the map.
        if kind == FrameKind::Conclusion {
            self.streams.remove(&frame_id);
        }

        Ok(())
    }

    /// Receive dispatch loop.  Reads frames from the WebSocket and routes
    /// them to the appropriate per-stream channel.
    async fn recv_loop(
        mut ws_rx: futures_util::stream::SplitStream<WsStream>,
        streams: Arc<DashMap<u32, mpsc::Sender<Vec<u8>>>>,
        new_streams_tx: mpsc::Sender<Stream>,
        closed: Arc<AtomicBool>,
        close_info: Arc<std::sync::RwLock<Option<ConnectionCloseInfo>>>,
    ) -> Result<()> {
        const PING_INTERVAL: Duration = Duration::from_secs(30);

        loop {
            if closed.load(Ordering::SeqCst) {
                break;
            }
            let msg = tokio::time::timeout(PING_INTERVAL, ws_rx.next()).await;

            match msg {
                Ok(Some(Ok(Message::Binary(data)))) => {
                    if closed.load(Ordering::SeqCst) {
                        break;
                    }
                    let (header, payload) = frame::decode(&data)?;

                    // If this is a new stream (not yet in the map), it's
                    // server-initiated.
                    if !streams.contains_key(&header.id) {
                        // Odd IDs belong to client requests. A late response to a
                        // retired RPC must not become a new inbound stream.
                        if header.id % 2 == 1 {
                            continue;
                        }
                        let (tx, stream) = Stream::new(header.id, STREAM_BUFFER);
                        streams.insert(header.id, tx);

                        if new_streams_tx.send(stream).await.is_err() {
                            warn!("No listener for server-initiated stream {}", header.id);
                        }
                        debug!("Server-initiated stream {}", header.id);
                    }

                    // Route the payload to the stream's channel.
                    if let Some(tx) = streams.get(&header.id)
                        && tx.send(payload.to_vec()).await.is_err()
                    {
                        debug!("Stream {} receiver dropped", header.id);
                        streams.remove(&header.id);
                    }

                    // Conclusion frame → tear down the stream.
                    if header.kind == FrameKind::Conclusion {
                        streams.remove(&header.id);
                        debug!("Stream {} concluded by remote", header.id);
                    }
                }
                Ok(Some(Ok(Message::Text(text)))) => {
                    debug!("Received text frame (len={}): ignoring", text.len());
                }
                Ok(Some(Ok(Message::Ping(_data)))) => {
                    // Pings are handled automatically by tungstenite.
                }
                Ok(Some(Ok(Message::Pong(_)))) => {
                    // Pong received.
                }
                Ok(Some(Ok(Message::Close(frame)))) => {
                    if let Some(frame) = frame {
                        let info = close_info_from_frame(&frame);
                        info!(code = info.code, reason = %info.reason, "WebSocket close frame received");
                        if let Ok(mut stored) = close_info.write() {
                            *stored = Some(info);
                        }
                    } else {
                        info!("WebSocket close frame received");
                    }
                    break;
                }
                Ok(Some(Ok(Message::Frame(_)))) => {
                    // Raw frame — handled by tungstenite internally.
                }
                Ok(Some(Err(e))) => {
                    error!("WebSocket error: {e}");
                    break;
                }
                Ok(None) => {
                    info!("WebSocket stream ended");
                    break;
                }
                Err(_timeout) => {
                    debug!("Keep-alive: no message for {PING_INTERVAL:?}");
                }
            }
        }

        // Drain the stream map — notify all remaining streams.
        streams.clear();
        closed.store(true, Ordering::SeqCst);
        info!("Receive loop exited");

        Ok(())
    }
}

fn map_handshake_error(error: tungstenite::Error) -> cfms_core::Error {
    match error {
        tungstenite::Error::Http(response) => {
            let status = response.status().as_u16();
            let retry_after_seconds = response
                .headers()
                .get("Retry-After")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<u64>().ok())
                .filter(|value| *value > 0);
            let message = response
                .body()
                .as_deref()
                .and_then(|body| std::str::from_utf8(body).ok())
                .map(str::trim)
                .filter(|body| !body.is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| response.status().canonical_reason().map(ToOwned::to_owned))
                .unwrap_or_else(|| "WebSocket upgrade rejected".to_string());
            cfms_core::Error::ConnectionRejected {
                status,
                message,
                retry_after_seconds,
            }
        }
        other => cfms_core::Error::Connection(other.to_string()),
    }
}

fn close_info_from_frame(frame: &tungstenite::protocol::CloseFrame) -> ConnectionCloseInfo {
    ConnectionCloseInfo {
        code: frame.code.into(),
        reason: frame.reason.to_string(),
    }
}

/// Parse host and port from a WebSocket URL.
fn parse_ws_url(url: &str) -> Result<(String, u16)> {
    let parsed = url::Url::parse(url)
        .map_err(|error| cfms_core::Error::Connection(format!("invalid WebSocket URL: {error}")))?;
    if !matches!(parsed.scheme(), "ws" | "wss") {
        return Err(cfms_core::Error::Connection(format!(
            "invalid WebSocket URL scheme: {}",
            parsed.scheme()
        )));
    }

    let host = match parsed.host() {
        Some(url::Host::Domain(host)) => host.to_string(),
        Some(url::Host::Ipv4(address)) => address.to_string(),
        Some(url::Host::Ipv6(address)) => address.to_string(),
        None => {
            return Err(cfms_core::Error::Connection(
                "WebSocket URL has no host".to_string(),
            ));
        }
    };
    let port = parsed.port_or_known_default().ok_or_else(|| {
        cfms_core::Error::Connection("WebSocket URL has no valid port".to_string())
    })?;

    Ok((host, port))
}

impl std::fmt::Debug for Connection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Connection")
            .field("stream_count", &self.streams.len())
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::{close_info_from_frame, map_handshake_error, parse_ws_url};
    use tokio_tungstenite::tungstenite::{self, protocol::frame::coding::CloseCode};

    #[test]
    fn parses_websocket_hosts_and_default_ports() {
        assert_eq!(
            parse_ws_url("wss://example.com:5104/socket").unwrap(),
            ("example.com".to_string(), 5104)
        );
        assert_eq!(
            parse_ws_url("ws://127.0.0.1").unwrap(),
            ("127.0.0.1".to_string(), 80)
        );
    }

    #[test]
    fn parses_bracketed_ipv6_without_leaking_url_brackets() {
        assert_eq!(
            parse_ws_url("wss://[2001:db8::1]:5104").unwrap(),
            ("2001:db8::1".to_string(), 5104)
        );
    }

    #[test]
    fn rejects_non_websocket_urls() {
        assert!(parse_ws_url("https://example.com:5104").is_err());
        assert!(parse_ws_url("example.com:5104").is_err());
    }

    #[test]
    fn preserves_retry_after_from_rejected_handshake() {
        let response = tungstenite::http::Response::builder()
            .status(429)
            .header("Retry-After", "7")
            .body(Some(b"Too many connection attempts".to_vec()))
            .unwrap();

        let error = map_handshake_error(tungstenite::Error::Http(Box::new(response)));
        assert!(matches!(
            error,
            cfms_core::Error::ConnectionRejected {
                status: 429,
                retry_after_seconds: Some(7),
                ..
            }
        ));
    }

    #[test]
    fn ignores_invalid_retry_after_from_rejected_handshake() {
        let response = tungstenite::http::Response::builder()
            .status(429)
            .header("Retry-After", "later")
            .body(None)
            .unwrap();

        let error = map_handshake_error(tungstenite::Error::Http(Box::new(response)));
        assert!(matches!(
            error,
            cfms_core::Error::ConnectionRejected {
                status: 429,
                retry_after_seconds: None,
                ..
            }
        ));
    }

    #[test]
    fn accepts_rejected_handshake_without_retry_after() {
        let response = tungstenite::http::Response::builder()
            .status(429)
            .body(None)
            .unwrap();

        let error = map_handshake_error(tungstenite::Error::Http(Box::new(response)));
        assert!(matches!(
            error,
            cfms_core::Error::ConnectionRejected {
                status: 429,
                retry_after_seconds: None,
                ..
            }
        ));
    }

    #[test]
    fn preserves_try_again_later_close_information() {
        let frame = tungstenite::protocol::CloseFrame {
            code: CloseCode::Again,
            reason: "Server connection capacity reached".into(),
        };

        let info = close_info_from_frame(&frame);
        assert_eq!(info.code, 1013);
        assert_eq!(info.reason, "Server connection capacity reached");
    }

    #[tokio::test]
    async fn connection_exposes_peer_close_information() {
        use futures_util::SinkExt;

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut websocket = tokio_tungstenite::accept_async(stream).await.unwrap();
            websocket
                .send(tungstenite::Message::Close(Some(
                    tungstenite::protocol::CloseFrame {
                        code: CloseCode::Again,
                        reason: "Server connection capacity reached".into(),
                    },
                )))
                .await
                .unwrap();
        });

        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        let tls = crate::tls::TlsConfig::plaintext();
        let connection = super::Connection::connect(&format!("ws://{address}"), tls, None, true)
            .await
            .unwrap();

        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while !connection.is_closed() {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("connection should observe the peer close");

        assert_eq!(
            connection.close_info(),
            Some(super::ConnectionCloseInfo {
                code: 1013,
                reason: "Server connection capacity reached".to_string(),
            })
        );
        server.await.unwrap();
    }
}
