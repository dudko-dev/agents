//! The gateway's own accept loop: hyper's HTTP/1 connection with a deadline on every request
//! HEAD. `axum::serve` sets none, so a client that opens a connection and sends its request
//! line a byte a minute (a slow loris) would hold a task and a socket for as long as it liked.
//!
//! What a head that did not arrive is answered is the reference gateway's HTTP server's answer
//! (node:http, `headersTimeout`): `408 Request Timeout`, `Connection: close`, no body - and the
//! connection is closed. A connection that is only idle between two requests (keep-alive) is
//! closed without a word, as there.

use axum::Router;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::server::graceful::GracefulShutdown;
use hyper_util::service::TowerToHyperService;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio_util::sync::CancellationToken;

/// The whole answer to a request head that did not arrive in time (node:http's, byte for byte).
pub(crate) const HEAD_TIMEOUT_ANSWER: &[u8] =
    b"HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n";

/// How long the connections in flight are given to end once the gateway shuts down.
const DRAIN: Duration = Duration::from_secs(5);

/// What a connection is doing, as far as its reads and writes tell.
#[derive(Default)]
struct Activity {
    /// Bytes of a request came in since the last answer went out.
    receiving: AtomicBool,
    /// An answer went out on this connection.
    answered: AtomicBool,
}

impl Activity {
    /// A head timed out: was a request expected or on its way (the first of the connection, or
    /// one that had begun) - or was the connection only idle between two requests?
    fn request_was_due(&self) -> bool {
        !self.answered.load(Ordering::SeqCst) || self.receiving.load(Ordering::SeqCst)
    }
}

/// The connection's socket, watched.
struct Watched {
    inner: TcpStream,
    activity: Arc<Activity>,
}

impl AsyncRead for Watched {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let read = Pin::new(&mut self.inner).poll_read(cx, buf);
        if buf.filled().len() > before {
            self.activity.receiving.store(true, Ordering::SeqCst);
        }
        read
    }
}

impl AsyncWrite for Watched {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        let wrote = Pin::new(&mut self.inner).poll_write(cx, buf);
        if matches!(wrote, Poll::Ready(Ok(n)) if n > 0) {
            self.activity.answered.store(true, Ordering::SeqCst);
            self.activity.receiving.store(false, Ordering::SeqCst);
        }
        wrote
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

/// The socket twice: one handle for hyper, one kept to write the 408 after hyper gave the
/// connection up (it answers a head timeout with nothing).
fn twin(stream: TcpStream) -> std::io::Result<(TcpStream, TcpStream)> {
    let first = stream.into_std()?;
    let second = first.try_clone()?;
    Ok((TcpStream::from_std(first)?, TcpStream::from_std(second)?))
}

/// Serve `router` on `listener` until `shutdown`; `closing` runs first then (it ends the event
/// streams, so their connections can end), and the connections left get [`DRAIN`].
pub(crate) async fn serve(
    router: Router,
    listener: TcpListener,
    head_timeout: Duration,
    shutdown: CancellationToken,
    closing: impl FnOnce(),
) {
    let graceful = GracefulShutdown::new();
    let mut connections = tokio::task::JoinSet::new();
    let mut http = hyper::server::conn::http1::Builder::new();
    http.timer(TokioTimer::new())
        .header_read_timeout(head_timeout);
    loop {
        let accepted = tokio::select! {
            biased;
            _ = shutdown.cancelled() => break,
            accepted = listener.accept() => accepted,
        };
        // The connections that ended are forgotten.
        while connections.try_join_next().is_some() {}
        let (stream, peer) = match accepted {
            Ok(accepted) => accepted,
            Err(_) => {
                // Out of descriptors, or the peer gave up while it waited: not this loop's end.
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            }
        };
        let _ = stream.set_nodelay(true);
        let Ok((stream, mut late)) = twin(stream) else {
            continue;
        };
        let activity = Arc::new(Activity::default());
        let io = TokioIo::new(Watched {
            inner: stream,
            activity: activity.clone(),
        });
        let connection = graceful.watch(http.serve_connection(
            io,
            TowerToHyperService::new(router.clone().layer(axum::Extension(super::PeerAddr(peer)))),
        ));
        connections.spawn(async move {
            let ended = connection.await;
            if ended.is_err_and(|err| err.is_timeout()) && activity.request_was_due() {
                let _ = tokio::time::timeout(Duration::from_secs(2), async {
                    late.write_all(HEAD_TIMEOUT_ANSWER).await?;
                    late.shutdown().await
                })
                .await;
            }
        });
    }
    closing();
    let _ = tokio::time::timeout(DRAIN, graceful.shutdown()).await;
    connections.shutdown().await;
}
