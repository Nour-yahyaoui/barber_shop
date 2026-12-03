//! Private invalidation transport only: never accepts bookings, stamps or payments.
//! Staged service, not enabled in the demo. See README before deployment.
use actix_web::{web, App, HttpRequest, HttpResponse, HttpServer};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use futures_util::stream;
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;
use std::{collections::HashMap, sync::Mutex, time::{Duration, SystemTime, UNIX_EPOCH}};
use tokio::sync::broadcast;
type HmacSha256 = Hmac<Sha256>;
struct Hub { secret: String, rooms: Mutex<HashMap<String, broadcast::Sender<()>>> }
#[derive(Deserialize)] struct Ticket { scope: String, exp: u64 }
fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() }
fn verify(raw: &str, secret: &str) -> Option<Ticket> {
    if raw.len() > 1024 { return None; }
    let (body, sig) = raw.split_once('.')?;
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(body.as_bytes());
    mac.verify_slice(&URL_SAFE_NO_PAD.decode(sig).ok()?).ok()?;
    let ticket: Ticket = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).ok()?).ok()?;
    if ticket.exp <= now() || ticket.exp > now() + 120 || ticket.scope.is_empty() || ticket.scope.len() > 100 { return None; }
    Some(ticket)
}
async fn health() -> HttpResponse { HttpResponse::Ok().json(serde_json::json!({"ok":true,"transport":"scoped-invalidation-only"})) }
async fn events(req: HttpRequest, hub: web::Data<Hub>) -> HttpResponse {
    let raw = req.headers().get("authorization").and_then(|h|h.to_str().ok()).and_then(|h|h.strip_prefix("Bearer "));
    let ticket = match raw.and_then(|v|verify(v,&hub.secret)) { Some(t)=>t, None=>return HttpResponse::Unauthorized().finish() };
    let rx = {
        let mut rooms = match hub.rooms.lock() { Ok(r)=>r, Err(_)=>return HttpResponse::ServiceUnavailable().finish() };
        // Remove rooms after all their streams disconnect, bound total memory.
        rooms.retain(|_, sender| sender.receiver_count() > 0);
        if rooms.len() >= 1000 && !rooms.contains_key(&ticket.scope) { return HttpResponse::TooManyRequests().finish(); }
        rooms.entry(ticket.scope).or_insert_with(||broadcast::channel(16).0).subscribe()
    };
    let expires = ticket.exp;
    let output = stream::unfold((rx, true), move |(mut rx, first)| async move {
        if now() >= expires { return None; }
        if first { return Some((Ok::<_, actix_web::Error>(web::Bytes::from_static(b"event: ready\ndata: {}\n\n")), (rx, false))); }
        let remaining = expires.saturating_sub(now()).min(15);
        let value = match tokio::time::timeout(Duration::from_secs(remaining), rx.recv()).await {
            Ok(Ok(())) | Ok(Err(broadcast::error::RecvError::Lagged(_))) => b"event: invalidate\ndata: {}\n\n".as_slice(),
            Ok(Err(_)) => return None,
            Err(_) => b": keep-alive\n\n".as_slice(),
        };
        Some((Ok(web::Bytes::copy_from_slice(value)), (rx, false)))
    });
    HttpResponse::Ok().insert_header(("Content-Type","text/event-stream")).insert_header(("Cache-Control","no-store")).insert_header(("X-Accel-Buffering","no")).streaming(output)
}
#[derive(Deserialize)] struct Publish { scope: String }
async fn publish(req: HttpRequest, body: web::Json<Publish>, hub: web::Data<Hub>) -> HttpResponse {
    let signature = req.headers().get("x-barber-signature").and_then(|h|h.to_str().ok());
    let timestamp = req.headers().get("x-barber-timestamp").and_then(|h|h.to_str().ok()).and_then(|s|s.parse::<u64>().ok());
    let valid = (|| { let ts = timestamp?; if now().abs_diff(ts) > 30 { return None; }
        let mut mac = HmacSha256::new_from_slice(hub.secret.as_bytes()).ok()?;
        mac.update(format!("{}.{}",ts,body.scope).as_bytes());
        mac.verify_slice(&URL_SAFE_NO_PAD.decode(signature?).ok()?).ok()?; Some(()) })().is_some();
    if !valid { return HttpResponse::Unauthorized().finish(); }
    if body.scope.is_empty() || body.scope.len() > 100 { return HttpResponse::BadRequest().finish(); }
    if let Ok(rooms) = hub.rooms.lock() { if let Some(sender) = rooms.get(&body.scope) { let _ = sender.send(()); } }
    HttpResponse::NoContent().finish()
}
#[actix_web::main]
async fn main() -> std::io::Result<()> {
    let secret = std::env::var("REALTIME_INTERNAL_SECRET").expect("REALTIME_INTERNAL_SECRET is required; no insecure default");
    assert!(secret.len() >= 32,"Use a random secret of at least 32 characters");
    let port = std::env::var("PORT").ok().and_then(|p|p.parse::<u16>().ok()).unwrap_or(8080);
    let hub = web::Data::new(Hub { secret, rooms: Mutex::new(HashMap::new()) });
    HttpServer::new(move ||App::new().app_data(hub.clone()).app_data(web::JsonConfig::default().limit(1024))
        .route("/realtime-data/health",web::get().to(health))
        .route("/realtime-data/events",web::get().to(events))
        .route("/realtime-data/publish",web::post().to(publish)))
        .bind(("0.0.0.0",port))?.run().await
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn unsigned_ticket_is_rejected() { assert!(verify("fake.fake","01234567890123456789012345678901").is_none()); }
    #[test] fn signed_ticket_is_scoped_and_expires() {
        let secret="01234567890123456789012345678901";
        let body=URL_SAFE_NO_PAD.encode(format!("{{\"scope\":\"tenant:1:customer:2\",\"exp\":{}}}",now()+60));
        let mut mac=HmacSha256::new_from_slice(secret.as_bytes()).unwrap(); mac.update(body.as_bytes());
        let token=format!("{}.{}",body,URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()));
        assert_eq!(verify(&token,secret).unwrap().scope,"tenant:1:customer:2");
        assert!(verify(&token,"wrong-secret").is_none());
    }
}
