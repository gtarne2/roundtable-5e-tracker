//! R153: the table screen, a read-only page for a TV or projector when no map shows the turns.
//! The DM helper serves it on its loopback port under its own key, so the address can be seen
//! by the table without giving anything away: the key opens this page and its data only, and
//! the data holds only what players see in their own turn lists.

use super::owlbear::TokenMarkers;
use super::*;
use axum::{
    Router,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::get,
};

/// The page is one file. The kill and victory wording is the Owlbear extension's own module,
/// so the screen and the map say the same thing.
pub(super) fn page() -> Response {
    static PAGE: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        include_str!("screen.html")
            .replace("/*FONTS*/", include_str!("../../combat/fonts.css"))
            .replace("/*MOMENTS*/", include_str!("../../../owlbear/moments.js"))
    });
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; \
                 font-src data:; connect-src 'self'; frame-ancestors 'none'",
            ),
        ],
        Html(PAGE.as_str()),
    )
        .into_response()
}

/// What the page draws. `{"ended": true}` once the room is closed.
pub(super) fn state(
    service: &RoomService,
    room: Uuid,
    markers: TokenMarkers,
) -> Result<Value, Error> {
    let mut view = match service.screen_view(Principal::LocalHost, room) {
        Ok(view) => view,
        Err(PartyError::Rejected(Rejection::Closed)) => return Ok(json!({"ended": true})),
        Err(error) => return Err(error.into()),
    };
    // The DM's "Moments" choices under Settings cover this screen too.
    view["moments"] = json!({"kills": markers.kill_moments, "victory": markers.victory,
        "pulse": markers.dying_pulse});
    Ok(view)
}

async fn screen_page(State(s): State<Local>, Path(key): Path<String>) -> Response {
    if key != s.screen_key || s.owlbear.is_none() {
        return StatusCode::NOT_FOUND.into_response();
    }
    page()
}

async fn screen_state(State(s): State<Local>, Path(key): Path<String>) -> Response {
    // Only a DM room has the screen, and it is also the room with the map link.
    let (true, Side::Host(host), Some(link)) = (key == s.screen_key, &s.side, &s.owlbear) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if s.detached.load(Ordering::Relaxed) {
        return (StatusCode::OK, Json(json!({"ended": true}))).into_response();
    }
    let host = host.lock().await;
    match state(&host.service, s.room, link.marker_settings()) {
        Ok(view) => ([(header::CACHE_CONTROL, "no-store")], Json(view)).into_response(),
        Err(error) => (StatusCode::CONFLICT, error.to_string()).into_response(),
    }
}

pub(super) fn routes() -> Router<Local> {
    Router::new()
        .route("/screen/{key}/", get(screen_page))
        .route("/screen/{key}/state", get(screen_state))
}
