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
use std::sync::LazyLock;

/// The page is one file. The kill and victory wording is the Owlbear extension's own module,
/// so the screen and the map say the same thing.
pub(super) fn page() -> Response {
    static PAGE: LazyLock<String> = LazyLock::new(|| html(false));
    serve(PAGE.as_str())
}

/// The page as a smart TV's own browser gets it (R158).
pub(super) fn tv_page() -> Response {
    static PAGE: LazyLock<String> = LazyLock::new(|| html(true));
    serve(PAGE.as_str())
}

/// The module is inlined in a plain script, because old TV browsers have no modules.
fn html(tv: bool) -> String {
    let moments = include_str!("../../../owlbear/moments.js").replace("\nexport ", "\n");
    let body = if tv { "<body class=\"tv\">" } else { "<body>" };
    include_str!("screen.html")
        .replace("/*FONTS*/", include_str!("../../combat/fonts.css"))
        .replace("/*MOMENTS*/", &moments)
        .replace("<body>", body)
}

fn serve(page: &'static str) -> Response {
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; \
                 font-src data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'",
            ),
        ],
        Html(page),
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

#[cfg(test)]
mod tests {
    use super::*;

    /// A 2018 TV stops at the first thing it can't parse and shows nothing at all.
    #[test]
    fn the_page_keeps_to_what_old_tv_browsers_read() {
        let page = html(true);
        let (_, rest) = page.split_once("<script>").unwrap();
        let script: String = rest
            .lines()
            .filter(|line| !matches!(line.trim_start().get(..2), Some("//" | "/*" | "* ")))
            .collect();
        for modern in [
            "?.",
            "??",
            "||=",
            "&&=",
            "async ",
            "await ",
            "...",
            "import ",
            "export ",
            "replaceChildren",
            ".append(",
            ".prepend(",
            "toggleAttribute",
            ".flat",
            ".at(",
            "globalThis",
            "padStart",
            "Object.entries",
            "Object.values",
            ".finally(",
        ] {
            assert!(!script.contains(modern), "{modern} is newer than Chrome 53");
        }
        let style = include_str!("screen.html")
            .split("</style>")
            .next()
            .unwrap();
        for modern in [
            "grid", " gap:", "min(", "max(", "clamp(", "inset:", "-block:", "-inline:",
        ] {
            let used = style.lines().any(|l| {
                l.contains(modern) && !l.contains("no grid, flex gap") && !l.contains("2018). So")
            });
            assert!(!used, "{modern} is newer than Chrome 53");
        }
    }
}
