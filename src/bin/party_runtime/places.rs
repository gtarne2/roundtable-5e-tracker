//! R263: the DM's maps, each with what Owlbear had on it and, for a fight, its enemies.
//!
//! They belong to the DM and not to a room, so Plan fights and a session read the same file. Every
//! request opens it again: both can be running at once.
use aurora_combat_tracker::{monsters::Snapshot, party::initiative::Start};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::atomic::Ordering, time::Duration};
use uuid::Uuid;

use super::{Error, Local};

/// What one Owlbear scene may weigh, drawings and walls included.
pub(super) const SCENE_LIMIT: usize = 24 * 1024 * 1024;
const MAX_PLACES: u32 = 500;
const MAX_GROUPS: usize = 40;

#[derive(Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    /// Somewhere to be, such as a city: small party markers and no enemies.
    #[default]
    Map,
    Fight,
}

/// The map picture, and where it lies in its Owlbear scene. `columns` and `rows` are squares.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub(super) struct Picture {
    url: String,
    #[serde(default)]
    mime: String,
    left: f64,
    top: f64,
    columns: f64,
    rows: f64,
    dpi: f64,
}

impl Picture {
    fn valid(&self) -> bool {
        let size = |v: f64| v.is_finite() && v > 0.0 && v < 1.0e6;
        self.url.starts_with("https://")
            && self.url.len() <= 2048
            && self.mime.len() <= 100
            && self.left.is_finite()
            && self.top.is_finite()
            && size(self.columns)
            && size(self.rows)
            && size(self.dpi)
    }
}

/// Squares from the map picture's top left corner.
type Square = [f64; 2];

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Foes {
    id: Uuid,
    template: Box<Snapshot>,
    count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    alias: Option<String>,
    #[serde(default)]
    lair: bool,
    #[serde(default)]
    spots: Vec<Option<Square>>,
    /// What the DM set for each one. Missing ones are as printed, hidden, and there from the start.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    each: Vec<Each>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Each {
    #[serde(default)]
    start: Start,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    alias: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hp: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ac: Option<i32>,
    /// The round it arrives in. Zero waits until the DM brings it in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    arrives: Option<u32>,
}

/// A place as the dashboard reads and writes it. The scene stays in a column of its own.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Place {
    id: Uuid,
    name: String,
    #[serde(default)]
    kind: Kind,
    #[serde(default)]
    notes: String,
    /// R269: in daylight players see as far as the walls allow, and otherwise by their own light.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    daylight: bool,
    /// Set by the Owlbear extension only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    map: Option<Picture>,
    #[serde(default)]
    foes: Vec<Foes>,
    /// Where the party starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    party: Option<Square>,
    /// The fight the DM left here, among its room's saved rosters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    paused: Option<Paused>,
    /// Nobody was fighting when the DM left, so only its enemies come back.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    settled: bool,
    /// The room that has this place's enemies on its table, also after they were cleared away.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    out: Option<Uuid>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Paused {
    room: Uuid,
    name: String,
}

fn on_map(square: &Square) -> bool {
    square.iter().all(|v| v.is_finite() && v.abs() < 1.0e5)
}

fn tidy(name: &str) -> String {
    let words: Vec<&str> = name
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|w| !w.is_empty())
        .collect();
    words.join(" ").chars().take(80).collect()
}

impl Place {
    fn check(&mut self) -> Result<(), Error> {
        self.name = tidy(&self.name);
        if self.name.is_empty() {
            return Err("Give this map a name.".into());
        }
        if self.notes.len() > 20_000 {
            return Err("These notes are too long.".into());
        }
        let fine = self.foes.len() <= MAX_GROUPS
            && self.party.iter().all(on_map)
            && self.foes.iter().all(|foes| {
                (1..=100).contains(&foes.count)
                    && foes.spots.len().max(foes.each.len()) <= foes.count as usize
                    && foes
                        .each
                        .iter()
                        .all(|one| one.alias.as_ref().is_none_or(|a| a.len() <= 400))
                    && foes.spots.iter().flatten().all(on_map)
                    && foes.template.validate().is_ok()
            });
        if !fine {
            return Err("That fight can't be saved. Check its enemies.".into());
        }
        Ok(())
    }
}

/// The library of places. Cheap to clone: it is only the file's path.
#[derive(Clone)]
pub struct Places(PathBuf);

/// One place from the Owlbear extension: a scene the DM was on, or one picked from their files.
#[derive(Deserialize)]
pub(super) struct Sent {
    #[serde(default)]
    name: String,
    scene: Value,
    #[serde(default)]
    map: Option<Picture>,
    /// R269: a scene the DM opened by hand, and set to daylight before it became a place.
    #[serde(default)]
    daylight: bool,
}

impl Sent {
    fn scene(&self) -> Result<String, Error> {
        if !self.scene["items"].is_array() {
            return Err("That Owlbear scene can't be read.".into());
        }
        Ok(serde_json::to_string(&self.scene)?)
    }
    fn picture(&self) -> Option<Picture> {
        self.map.clone().filter(Picture::valid)
    }
}

impl Places {
    pub fn new(path: PathBuf) -> Self {
        Self(path)
    }

    fn open(&self) -> Result<Connection, Error> {
        let db = Connection::open(&self.0)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS places_v1 (
                position INTEGER PRIMARY KEY AUTOINCREMENT,
                id TEXT NOT NULL UNIQUE, place TEXT NOT NULL, scene TEXT
            );",
        )?;
        Ok(db)
    }

    fn list(&self) -> Result<Vec<Value>, Error> {
        let db = self.open()?;
        let mut statement =
            db.prepare("SELECT place, scene IS NOT NULL FROM places_v1 ORDER BY position")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?))
        })?;
        let mut places = Vec::new();
        for row in rows {
            let (text, scene) = row?;
            let mut place: Value = serde_json::from_str(&text)?;
            place["has_scene"] = scene.into();
            places.push(place);
        }
        Ok(places)
    }

    fn find(db: &Connection, id: Uuid) -> Result<Option<Place>, Error> {
        let text: Option<String> = db
            .query_row(
                "SELECT place FROM places_v1 WHERE id = ?1",
                [id.to_string()],
                |row| row.get(0),
            )
            .optional()?;
        Ok(text.map(|text| serde_json::from_str(&text)).transpose()?)
    }

    /// Whether a place has a scene to show.
    fn drawn(&self, id: Uuid) -> Result<bool, Error> {
        let drawn = self.open()?.query_row(
            "SELECT scene IS NOT NULL FROM places_v1 WHERE id = ?1",
            [id.to_string()],
            |row| row.get(0),
        );
        Ok(drawn.optional()?.ok_or("That map is gone.")?)
    }

    /// R269: whether it is daylight there. A map that is gone is dark, like any new one.
    pub(super) fn daylight(&self, id: Uuid) -> Result<bool, Error> {
        Ok(Self::find(&self.open()?, id)?.is_some_and(|place| place.daylight))
    }

    fn add(db: &Connection, place: &Place, scene: Option<&str>) -> Result<(), Error> {
        let count: u32 = db.query_row("SELECT COUNT(*) FROM places_v1", [], |row| row.get(0))?;
        if count >= MAX_PLACES {
            return Err("There's no room for more maps. Delete some first.".into());
        }
        db.execute(
            "INSERT INTO places_v1 (id, place, scene) VALUES (?1, ?2, ?3)",
            params![place.id.to_string(), serde_json::to_string(place)?, scene],
        )?;
        Ok(())
    }

    /// The dashboard's edit of a place, or a new one. Its map picture belongs to the extension.
    fn save(&self, mut place: Place) -> Result<Value, Error> {
        place.check()?;
        let mut db = self.open()?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        match Self::find(&tx, place.id)? {
            Some(old) => {
                place.map = old.map;
                tx.execute(
                    "UPDATE places_v1 SET place = ?2 WHERE id = ?1",
                    params![place.id.to_string(), serde_json::to_string(&place)?],
                )?;
            }
            None => {
                place.map = None;
                Self::add(&tx, &place, None)?;
            }
        }
        tx.commit()?;
        Ok(json!({"id": place.id}))
    }

    fn delete(&self, id: Uuid) -> Result<(), Error> {
        self.open()?
            .execute("DELETE FROM places_v1 WHERE id = ?1", [id.to_string()])?;
        Ok(())
    }

    /// The same map and fight again, for another evening there.
    fn copy(&self, id: Uuid) -> Result<Value, Error> {
        let db = self.open()?;
        let mut place = Self::find(&db, id)?.ok_or("That map is gone.")?;
        let scene: Option<String> = db.query_row(
            "SELECT scene FROM places_v1 WHERE id = ?1",
            [id.to_string()],
            |row| row.get(0),
        )?;
        place.id = Uuid::new_v4();
        (place.paused, place.settled, place.out) = (None, false, None);
        place.name = format!("{} (copy)", place.name.chars().take(73).collect::<String>());
        Self::add(&db, &place, scene.as_deref())?;
        Ok(json!({"id": place.id}))
    }

    /// Everything the extension needs to put a place on the open scene.
    pub(super) fn scene(&self, id: Uuid) -> Result<Value, Error> {
        let db = self.open()?;
        let place = Self::find(&db, id)?.ok_or("That map is gone.")?;
        let scene: Option<String> = db.query_row(
            "SELECT scene FROM places_v1 WHERE id = ?1",
            [id.to_string()],
            |row| row.get(0),
        )?;
        let scene: Value = scene.map_or(Ok(Value::Null), |text| serde_json::from_str(&text))?;
        Ok(
            json!({"id": place.id, "name": place.name, "kind": place.kind, "map": place.map,
            "party": place.party, "daylight": place.daylight, "scene": scene}),
        )
    }

    /// Keeps how a place looks now, before Owlbear shows another. A scene that isn't a place yet
    /// becomes one, so switching never costs the DM a map they had open.
    pub(super) fn keep(&self, id: Option<Uuid>, sent: &Sent) -> Result<Value, Error> {
        let scene = sent.scene()?;
        let mut db = self.open()?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let known = id.map(|id| Self::find(&tx, id)).transpose()?.flatten();
        let id = match known {
            Some(mut place) => {
                place.map = sent.picture().or(place.map);
                tx.execute(
                    "UPDATE places_v1 SET place = ?2, scene = ?3 WHERE id = ?1",
                    params![place.id.to_string(), serde_json::to_string(&place)?, scene],
                )?;
                place.id
            }
            // Deleted while it was open: the DM meant that.
            None if id.is_some() => return Ok(json!({"place": null})),
            None => Self::insert(&tx, sent, &scene)?,
        };
        tx.commit()?;
        Ok(json!({"place": id}))
    }

    fn insert(db: &Connection, sent: &Sent, scene: &str) -> Result<Uuid, Error> {
        let name = tidy(&sent.name);
        let place = Place {
            id: Uuid::new_v4(),
            name: if name.is_empty() { "Map".into() } else { name },
            kind: Kind::Map,
            notes: String::new(),
            daylight: sent.daylight,
            map: sent.picture(),
            foes: Vec::new(),
            party: None,
            paused: None,
            settled: false,
            out: None,
        };
        Self::add(db, &place, Some(scene))?;
        Ok(place.id)
    }

    /// Maps the DM picked from their Owlbear files. `onto` gives a planned fight its map.
    pub(super) fn add_picked(
        &self,
        onto: Option<Uuid>,
        picked: &[Sent],
    ) -> Result<Vec<Uuid>, Error> {
        if let (Some(id), Some(first)) = (onto, picked.first()) {
            self.keep(Some(id), first)?;
            return Ok(vec![id]);
        }
        let mut db = self.open()?;
        let tx = db.transaction()?;
        let mut added = Vec::new();
        for sent in picked {
            added.push(Self::insert(&tx, sent, &sent.scene()?)?);
        }
        tx.commit()?;
        Ok(added)
    }
}

/// What the dashboard and the extension tell each other about maps. Memory only.
#[derive(Default)]
pub(super) struct Table {
    /// The map the DM pressed, until the extension has shown it.
    order: Option<Order>,
    /// How the last order went, for the dashboard.
    last: Value,
    /// The place on the open scene, as the extension last said.
    showing: Option<Uuid>,
    /// The place the DM last pressed, also when no Owlbear is open.
    active: Option<Uuid>,
    /// The DM asked for Owlbear's file picker.
    ask: Option<Ask>,
    /// The picker that is open in Owlbear now.
    picking: Option<Ask>,
    picked: Value,
    /// R269: whether the open scene is in daylight, when it isn't a place and keeps that itself.
    open_daylight: bool,
    /// What the DM just chose for it, until the scene says the same.
    want_daylight: Option<bool>,
}

#[derive(Clone, Serialize)]
struct Order {
    id: Uuid,
    place: Uuid,
}

#[derive(Clone, Serialize)]
struct Ask {
    id: Uuid,
    what: String,
    /// The planned fight that gets the picked map. Without one, each pick is a new map.
    onto: Option<Uuid>,
}

/// The extension's part of a table request, and its answers.
#[derive(Deserialize, Default)]
pub(super) struct Report {
    #[serde(default)]
    order: Option<Uuid>,
    #[serde(default)]
    state: String,
    #[serde(default)]
    pub(super) text: String,
}

impl Table {
    /// The extension's poll. `showing` is None from one that doesn't know about places.
    pub(super) fn poll(&mut self, showing: Option<Option<Uuid>>) -> Value {
        if let Some(showing) = showing {
            // Another scene, opened by hand, may be a place too.
            if showing.is_some() && showing != self.showing && self.order.is_none() {
                self.active = showing;
            }
            self.showing = showing;
        }
        json!({"order": self.order, "ask": self.ask})
    }

    /// R269: the open scene isn't a place and says how light it is. Answers how light it should be.
    pub(super) fn open_scene(&mut self, daylight: bool) -> bool {
        self.open_daylight = daylight;
        self.want_daylight.take_if(|want| *want == daylight);
        self.want_daylight.unwrap_or(daylight)
    }

    pub(super) fn report(&mut self, report: Report) {
        let Some(order) = self.order.clone() else {
            return;
        };
        if report.order != Some(order.id) {
            return;
        }
        self.last = json!({"id": order.id, "place": order.place, "state": report.state, "text": report.text});
        if report.state != "waiting" {
            self.order = None;
        }
        if report.state == "done" {
            self.showing = Some(order.place);
        }
    }

    /// Takes the picker's request, so a second Owlbear tab doesn't open it too.
    pub(super) fn take_ask(&mut self, id: Uuid) -> bool {
        let Some(ask) = self.ask.take_if(|ask| ask.id == id) else {
            return false;
        };
        self.picking = Some(ask);
        true
    }

    /// The fight that `ask` was for.
    pub(super) fn onto(&self, ask: Uuid) -> Option<Uuid> {
        (self.picking.as_ref().filter(|now| now.id == ask)).and_then(|now| now.onto)
    }

    pub(super) fn picked(&mut self, ask: Uuid, places: &[Uuid], problem: &str) {
        self.picking.take_if(|now| now.id == ask);
        self.picked = json!({"ask": ask, "places": places, "problem": problem});
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ids {
    id: Uuid,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Light {
    daylight: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pick {
    /// "maps" for pictures, "scenes" for whole Owlbear scenes with their fog and walls.
    what: String,
    #[serde(default)]
    onto: Option<Uuid>,
}

pub(super) fn routes() -> Router<Local> {
    Router::new()
        .route("/{cap}/places/{action}", post(request).options(request))
        .layer(DefaultBodyLimit::max(4 * 1024 * 1024))
}

async fn request(
    State(local): State<Local>,
    Path((cap, action)): Path<(String, String)>,
    headers: HeaderMap,
    method: axum::http::Method,
    body: Bytes,
) -> Response {
    if cap != local.cap
        || headers.get("origin").and_then(|v| v.to_str().ok()) != Some("null")
        || local.detached.load(Ordering::Relaxed)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut response = if method == axum::http::Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        match tokio::task::spawn_blocking(move || dispatch(&local, &action, &body)).await {
            Ok(Ok(value)) => Json(value).into_response(),
            Ok(Err(error)) => (StatusCode::CONFLICT, error.to_string()).into_response(),
            Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, "Maps unavailable.").into_response(),
        }
    };
    super::local_headers(&mut response);
    response
}

fn dispatch(local: &Local, action: &str, body: &[u8]) -> Result<Value, Error> {
    let link = (local.owlbear.as_ref()).ok_or("Maps are for DM rooms")?;
    let places = &link.places;
    let id = || -> Result<Uuid, Error> { Ok(serde_json::from_slice::<Ids>(body)?.id) };
    match action {
        "list" => {
            let list = places.list()?;
            let table = link.maps.lock().unwrap();
            Ok(
                json!({"places": list, "showing": table.showing.filter(|_| link.heard()), "active": table.active,
                "order": table.order, "last": table.last, "asking": table.ask.as_ref().or(table.picking.as_ref()), "picked": table.picked,
                "linked": link.heard(), "daylight": table.want_daylight.unwrap_or(table.open_daylight)}),
            )
        }
        "save" => places.save(serde_json::from_slice(body)?),
        "copy" => places.copy(id()?),
        "delete" => {
            let id = id()?;
            places.delete(id)?;
            let mut table = link.maps.lock().unwrap();
            table.order.take_if(|order| order.place == id);
            Ok(json!({"ok": true}))
        }
        "show" => {
            let place = id()?;
            let mut table = link.maps.lock().unwrap();
            // A fight without a map is only its enemies, and Owlbear stays as it is.
            let drawn = places.drawn(place)?;
            let order = drawn.then(|| Order {
                id: Uuid::new_v4(),
                place,
            });
            table.last = Value::Null;
            table.active = Some(place);
            table.order = order.clone();
            Ok(order.map_or(json!({"id": null}), |order| json!(order)))
        }
        // R269: for an open scene that isn't a place. A place is saved with its own choice.
        "light" => {
            let Light { daylight } = serde_json::from_slice(body)?;
            link.maps.lock().unwrap().want_daylight = Some(daylight);
            Ok(json!({"ok": true}))
        }
        "cancel" => {
            let mut table = link.maps.lock().unwrap();
            (table.order, table.ask, table.picking) = (None, None, None);
            Ok(json!({"ok": true}))
        }
        "pick" => {
            let pick: Pick = serde_json::from_slice(body)?;
            if !matches!(pick.what.as_str(), "maps" | "scenes") {
                return Err("Pick maps or scenes.".into());
            }
            let ask = Ask {
                id: Uuid::new_v4(),
                what: pick.what,
                onto: pick.onto,
            };
            let mut table = link.maps.lock().unwrap();
            table.picked = Value::Null;
            table.ask = Some(ask.clone());
            Ok(json!(ask))
        }
        _ => Err("Unknown map request.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn library() -> Places {
        let file = format!("roundtable-places-{}.sqlite3", Uuid::new_v4());
        Places::new(std::env::temp_dir().join(file))
    }
    fn sent(name: &str, item: &str) -> Sent {
        serde_json::from_value(json!({"name": name, "scene": {"items": [{"id": item}]},
            "map": {"url": "https://example.test/map.jpg", "mime": "image/jpeg", "left": 0.0, "top": 0.0,
                "columns": 30.0, "rows": 20.0, "dpi": 150.0}}))
        .unwrap()
    }

    #[test]
    fn leaving_a_map_keeps_its_scene_and_never_touches_the_plan() {
        let places = library();
        let kept = places.keep(None, &sent("  Old \n town ", "a")).unwrap();
        let id: Uuid = kept["place"].as_str().unwrap().parse().unwrap();
        let mut plan: Place = serde_json::from_value(
            json!({"id": id, "name": "Old town", "kind": "fight", "notes": "Rain", "party": [3.0, 4.0]}),
        )
        .unwrap();
        places.save(plan.clone()).unwrap();
        places
            .keep(Some(id), &sent("Renamed in Owlbear", "b"))
            .unwrap();
        let scene = places.scene(id).unwrap();
        assert_eq!(scene["name"], "Old town");
        assert_eq!(scene["kind"], "fight");
        assert_eq!(scene["party"], json!([3.0, 4.0]));
        assert_eq!(scene["scene"]["items"][0]["id"], "b");
        assert_eq!(scene["map"]["columns"], 30.0);

        let copy = places.copy(id).unwrap()["id"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        assert_eq!(places.scene(copy).unwrap()["scene"], scene["scene"]);
        places.delete(id).unwrap();
        assert_eq!(places.list().unwrap().len(), 1);
        // A map deleted while Owlbear shows it doesn't come back when the DM leaves it.
        assert_eq!(
            places.keep(Some(id), &sent("x", "c")).unwrap()["place"],
            Value::Null
        );
        plan.name = " ".into();
        assert!(places.save(plan).is_err());
        std::fs::remove_file(&places.0).unwrap();
    }

    #[test]
    fn an_order_waits_for_the_map_that_took_it() {
        let mut table = Table::default();
        let (order, place) = (Uuid::new_v4(), Uuid::new_v4());
        table.order = Some(Order { id: order, place });
        let say = |id, state: &str| Report {
            order: Some(id),
            state: state.into(),
            text: String::new(),
        };
        table.report(say(Uuid::new_v4(), "done"));
        table.report(say(order, "waiting"));
        assert_eq!(table.poll(Some(None))["order"]["place"], json!(place));
        table.report(say(order, "done"));
        assert_eq!(table.showing, Some(place));
        assert!(table.poll(None)["order"].is_null());
    }

    #[test]
    fn daylight_stays_with_a_place_or_with_the_scene_opened_by_hand() {
        let places = library();
        let mut meadow = sent("Meadow", "a");
        meadow.daylight = true;
        let id = |kept: Value| kept["place"].as_str().unwrap().parse::<Uuid>().unwrap();
        let (meadow, crypt) = (
            id(places.keep(None, &meadow).unwrap()),
            id(places.keep(None, &sent("Crypt", "b")).unwrap()),
        );
        assert!(places.daylight(meadow).unwrap() && !places.daylight(crypt).unwrap());
        // Leaving the meadow keeps its scene, and its light.
        places.keep(Some(meadow), &sent("Meadow", "c")).unwrap();
        assert!(places.daylight(meadow).unwrap());
        assert!(!places.daylight(Uuid::new_v4()).unwrap());
        std::fs::remove_file(&places.0).unwrap();

        let mut table = Table::default();
        assert!(!table.open_scene(false));
        table.want_daylight = Some(true);
        assert!(table.open_scene(false), "asked for, not there yet");
        assert!(table.open_scene(true));
        assert!(
            !table.open_scene(false),
            "another scene is as it says itself"
        );
    }
}
