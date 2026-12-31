//! R156: the practice fight behind **Try it**, a DM room with a ready-made party and enemies.
//!
//! It is an ordinary DM room on loopback, kept in its own folder, so nothing in it reaches the
//! user's rooms, characters or monster library. The heroes are ordinary members whose player is
//! this module: it takes the damage the DM sends, rolls their saves and passes on reactions, the
//! way a player's sheet would. One hero, Lark, also has a real character sheet. Opening it hands
//! that member over to the sheet through the same resume a player uses.

use super::*;
use aurora_combat_tracker::{
    monsters::{Pack, Snapshot},
    party::{
        initiative::Edit,
        interruptions::{Answer, Question},
    },
    preview,
};
use std::{
    fs,
    path::{Path as FilePath, PathBuf},
    pin::Pin,
};

const HERO_SAVE: &str = include_str!("../../../content/practice/lark.dnd5e");
const HERO_CONTENT: &str = include_str!("../../../content/practice/lark.xml");
/// The browser storage key of the practice sheet. A new run clears what the last one kept.
const SHEET_PROFILE: &str = "practice-hero";

#[derive(Deserialize)]
struct Script {
    /// The hero with a real sheet.
    sheet: String,
    level: u32,
    enemies: Vec<Foe>,
    heroes: Vec<Hero>,
}

#[derive(Deserialize)]
struct Foe {
    monster: String,
    count: u32,
    score: i32,
}

#[derive(Clone, Deserialize)]
struct Hero {
    name: String,
    class: String,
    score: i32,
    hp: u32,
    /// Damage taken before the fight, so there is someone to heal in the first round.
    #[serde(default)]
    hurt: u32,
    ac: i32,
    initiative: i32,
    details: CharacterDetails,
}

fn script() -> Result<Script, Error> {
    Ok(serde_json::from_str(include_str!(
        "../../../content/practice/party.json"
    ))?)
}

/// A hero's health, which a real player's sheet would keep.
#[derive(Clone, Default, PartialEq)]
struct Health {
    hp: u32,
    max: u32,
    temporary: u32,
    saves: Option<(u8, u8)>,
    inspiration: bool,
}

impl Health {
    fn full(max: u32) -> Self {
        Self {
            hp: max,
            max,
            ..Self::default()
        }
    }
    fn opening(hero: &Hero) -> Self {
        Self {
            hp: hero.hp.saturating_sub(hero.hurt),
            ..Self::full(hero.hp)
        }
    }
    fn damage(&mut self, amount: u32) {
        let absorbed = self.temporary.min(amount);
        self.temporary -= absorbed;
        let taken = amount - absorbed;
        if self.hp == 0 && taken > 0 {
            let (passed, failed) = self.saves.unwrap_or_default();
            self.saves = Some((if passed >= 3 { 0 } else { passed }, (failed + 1).min(3)));
        }
        self.hp = self.hp.saturating_sub(taken);
        if self.hp == 0 && self.saves.is_none() {
            self.saves = Some((0, 0));
        }
    }
    fn heal(&mut self, amount: u32) {
        self.hp = self.hp.saturating_add(amount).min(self.max);
        if self.hp > 0 {
            self.saves = None;
        }
    }
    /// Rolls a death save at the start of a dying hero's turn.
    fn death_save(&mut self, d20: u8) {
        let Some((passed, failed)) = self.saves.filter(|(p, f)| *p < 3 && *f < 3) else {
            return;
        };
        match d20 {
            20 => self.heal(1),
            10..=19 => self.saves = Some((passed + 1, failed)),
            1 => self.saves = Some((passed, (failed + 2).min(3))),
            _ => self.saves = Some((passed, failed + 1)),
        }
    }
    fn apply(&mut self, effect: &Effect) {
        match effect {
            Effect::Damage(amount) => self.damage(amount.get()),
            Effect::Healing(amount) => self.heal(amount.get()),
            Effect::TemporaryHp(amount) => self.temporary = self.temporary.max(amount.get()),
            Effect::Rest(_) => {
                let inspiration = self.inspiration;
                *self = Self::full(self.max);
                self.inspiration = inspiration;
            }
            Effect::Inspiration => self.inspiration = true,
            Effect::Grant(_) | Effect::Buff(_) | Effect::Time(_) | Effect::Companion(_) => {}
        }
    }
}

fn die(sides: u8) -> u8 {
    // 240 is a multiple of every die used here, so no face is favoured.
    loop {
        for byte in Uuid::new_v4().as_bytes() {
            if *byte < 240 {
                return byte % sides + 1;
            }
        }
    }
}

struct Run {
    /// Changes with Start over, so an open sheet knows to begin again too.
    id: Uuid,
    health: HashMap<Uuid, Health>,
    /// Everyone's health when a run begins.
    opening: HashMap<Uuid, Health>,
    /// Damage and healing from earlier runs, which the dashboard no longer lists.
    past: std::collections::HashSet<Uuid>,
    /// Lark belongs to the sheet, so this module's Lark holds still.
    handed_over: bool,
    /// The sheet's own party address once it has been opened.
    sheet: Option<String>,
}

#[derive(Clone)]
pub struct Practice {
    host: lan::Shared,
    room: Uuid,
    directory: PathBuf,
    scenes: Option<PathBuf>,
    hero: Hero,
    level: u32,
    credential: Uuid,
    run: Arc<tokio::sync::Mutex<Run>>,
    /// One sheet is opened at a time, however often the button is pressed.
    opening: Arc<tokio::sync::Mutex<()>>,
}

/// A new folder for one practice fight or plan. Older ones go, unless another copy still has them
/// open.
pub fn fresh_directory(app_data: &FilePath, name: &str) -> Result<PathBuf, Error> {
    let all = app_data.join(name);
    let _ = fs::remove_dir_all(&all);
    let directory = all.join(Uuid::new_v4().simple().to_string());
    fs::create_dir_all(&directory)?;
    Ok(directory)
}

/// `super::start` behind a pointer, because the room it opens can itself open a sheet.
fn open_party(
    launch: Launch,
) -> Pin<Box<dyn std::future::Future<Output = Result<String, Error>> + Send>> {
    Box::pin(async move {
        let (ready, server) = super::start(launch).await?;
        tokio::spawn(server);
        Ok(ready["url"].as_str().ok_or("No sheet address")?.into())
    })
}

impl Practice {
    /// Seats the party, adds the enemies and starts the fight.
    pub async fn start(
        host: lan::Shared,
        room: Uuid,
        directory: PathBuf,
        scenes: Option<PathBuf>,
    ) -> Result<Self, Error> {
        let script = script()?;
        let invite = host.lock().await.saved.invite.secret.to_string();
        let mut players = Vec::new();
        for hero in &script.heroes {
            let player = Player {
                host: host.clone(),
                room,
                credential: Uuid::new_v4(),
                hero: hero.clone(),
            };
            let join = lan::Request::Join {
                invite: invite.clone(),
                name: hero.name.clone(),
            };
            player.ask(join).await?;
            players.push(player);
        }
        let lark = players
            .iter()
            .find(|player| player.hero.name == script.sheet)
            .ok_or("The practice party has no sheet")?;
        let opening: HashMap<_, _> = players
            .iter()
            .map(|p| (p.credential, Health::opening(&p.hero)))
            .collect();
        let practice = Self {
            room,
            directory,
            scenes,
            hero: lark.hero.clone(),
            level: script.level,
            credential: lark.credential,
            run: Arc::new(tokio::sync::Mutex::new(Run {
                id: Uuid::new_v4(),
                opening: opening.clone(),
                past: Default::default(),
                health: opening,
                handed_over: false,
                sheet: None,
            })),
            opening: Arc::default(),
            host,
        };
        // Their HP is in place before the dashboard opens.
        for player in &players {
            let health = Health::opening(&player.hero);
            let session = player.poll(0).await?.publication_session;
            player.publish(session, 1, &health).await?;
            let look = TokenLook {
                class: player.hero.class.clone(),
                portrait: None,
                aura: None,
                darkvision: None,
            };
            player.ask(lan::Request::Token { look }).await?;
        }
        practice.fill(&script).await?;
        for player in players {
            tokio::spawn(player.play(practice.run.clone(), practice.credential));
        }
        Ok(practice)
    }

    async fn fill(&self, script: &Script) -> Result<(), Error> {
        let pack = Pack::decode(monster_library::SRD_2024)?;
        let revision = Uuid::new_v4();
        let mut host = self.host.lock().await;
        let mut edits = Vec::new();
        for foe in &script.enemies {
            let monster = pack
                .monsters
                .iter()
                .find(|monster| monster.name == foe.monster)
                .ok_or("A practice enemy is not in the SRD pack")?;
            edits.push(Edit::AddMonsters {
                template: Box::new(Snapshot {
                    schema_version: pack.schema_version,
                    pack: pack.info.clone(),
                    revision,
                    monster: monster.clone(),
                }),
                count: foe.count,
                score: foe.score,
                alias: None,
                roll_hp: false,
                lair: false,
            });
        }
        let view = host.service.poll(Principal::LocalHost, self.room, 0)?;
        for hero in &script.heroes {
            let member = view.members.iter().find(|member| member.name == hero.name);
            let member = member.ok_or("A practice hero did not join")?.member_id;
            edits.push(Edit::Seat {
                member,
                score: hero.score,
            });
        }
        for edit in edits {
            self.edit(&mut host, edit)?;
        }
        for row in rows(&host.service.poll(Principal::LocalHost, self.room, 0)?) {
            if let (true, Some(id)) = (row["enemy"].is_object(), uuid(&row["id"])) {
                self.edit(
                    &mut host,
                    Edit::Reveal {
                        id,
                        revealed: true,
                        when_seen: false,
                    },
                )?;
            }
        }
        self.edit(&mut host, Edit::Start)
    }

    fn edit(&self, host: &mut lan::Host, edit: Edit) -> Result<(), Error> {
        let view = host.service.poll(Principal::LocalHost, self.room, 0)?;
        let edit = fight_edit(&view, edit).ok_or("The practice fight is missing")?;
        host.command(
            Principal::LocalHost,
            Uuid::new_v4(),
            Operation::Initiative(edit),
        )?;
        Ok(())
    }

    /// Leaves out what was sent before the last Start over.
    pub async fn current(&self, mut offers: Vec<Offer>) -> Vec<Offer> {
        let run = self.run.lock().await;
        offers.retain(|offer| !run.past.contains(&offer.offer_id));
        offers
    }

    pub async fn status(&self) -> Value {
        let run = self.run.lock().await;
        json!({"run": run.id, "hero": self.hero.name, "level": self.level, "sheet_open": run.sheet.is_some()})
    }

    /// The same fight from round 1, with everyone as they began.
    pub async fn start_over(&self) -> Result<Value, Error> {
        let past: Vec<Uuid> = {
            let mut host = self.host.lock().await;
            let view = host.service.poll(Principal::LocalHost, self.room, 0)?;
            let past = view.offers.iter().map(|offer| offer.offer_id).collect();
            if view.combat.is_some_and(|combat| combat["running"] == true) {
                self.edit(&mut host, Edit::End)?;
            }
            self.edit(&mut host, Edit::New)?;
            past
        };
        {
            let mut run = self.run.lock().await;
            run.id = Uuid::new_v4();
            run.health = run.opening.clone();
            run.past.extend(past);
        }
        self.fill(&script()?).await?;
        if self.run.lock().await.sheet.is_some() {
            // An open sheet loads this file again when it sees the new run.
            self.write_sheet(None).await?;
        }
        Ok(self.status().await)
    }

    /// Opens Lark's own sheet and returns its page. `heartbeat` is the dashboard's check-in
    /// address, so the launcher also stays up while only the sheet is open.
    pub async fn sheet(&self, heartbeat: Option<String>) -> Result<Value, Error> {
        let _one = self.opening.lock().await;
        if self.run.lock().await.sheet.is_none() {
            let invite = self.host.lock().await.saved.invite.clone();
            let profile = "sheet:practice";
            Vault::new(&self.directory, profile.into())?.save(&Saved {
                role: "guest".into(),
                name: self.hero.name.clone(),
                invite,
                key: None,
                credential: self.credential,
                join_id: Uuid::new_v4(),
                invites_open: false,
                code: None,
                phone_code: None,
                tv_port: None,
                map_link: None,
                map_links: Vec::new(),
            })?;
            // A hero's answers are given under this lock, so none is cut off half way.
            self.run.lock().await.handed_over = true;
            let opened = open_party(Launch {
                mode: "resume".into(),
                profile: profile.into(),
                name: String::new(),
                invite: String::new(),
                bind: None,
                binds: Vec::new(),
                bestiary: Vec::new(),
                scenes: None,
                directory: Some(self.directory.clone()),
            })
            .await;
            let mut run = self.run.lock().await;
            run.handed_over = opened.is_ok();
            run.sheet = Some(opened?);
        }
        let page = self.write_sheet(heartbeat).await?;
        let url = reqwest::Url::from_file_path(&page).map_err(|()| "The sheet has no address")?;
        Ok(json!({"url": url.as_str()}))
    }

    async fn write_sheet(&self, heartbeat: Option<String>) -> Result<PathBuf, Error> {
        let page = self.directory.join("practice-sheet.html");
        let save = self.directory.join("lark.dnd5e");
        let content = self.directory.join("lark.xml");
        fs::write(&save, HERO_SAVE)?;
        fs::write(&content, HERO_CONTENT)?;
        let built = preview::render(&save, &[content]).map_err(|error| error.to_string())?;
        let (run, health, party) = {
            let run = self.run.lock().await;
            let health = run.health.get(&self.credential).cloned();
            (
                run.id,
                health.unwrap_or_default(),
                run.sheet.clone().unwrap_or_default(),
            )
        };
        // Start over rewrites the page without knowing the check-in address: keep the last one.
        let beat = self.directory.join("heartbeat.txt");
        if let Some(url) = &heartbeat {
            fs::write(&beat, url)?;
        }
        let heartbeat = fs::read_to_string(&beat).unwrap_or_default();
        let scenes = match &self.scenes {
            Some(file) => fs::read_to_string(file).unwrap_or_default(),
            None => player::combat_scenes(),
        };
        let setup = json!({"run": run, "profile": SHEET_PROFILE, "heartbeat": heartbeat,
            "hp": {"current": health.hp, "max": health.max, "temporary": health.temporary}});
        // `<` can't end the script early, whatever the values hold.
        let setup = setup.to_string().replace('<', "\\u003c");
        let head = format!(
            "<script>({})({setup});</script>{scenes}</head>",
            include_str!("../../../src/combat/practice-sheet.js").trim_end()
        );
        let html = built
            .html
            .replace(&built.profile, SHEET_PROFILE)
            .replacen("</head>", &head, 1)
            .replacen(
                "<body data-profile=",
                &format!("<body data-party-url=\"{party}\" data-profile="),
                1,
            );
        let temporary = self.directory.join("practice-sheet.tmp");
        fs::write(&temporary, html)?;
        fs::rename(&temporary, &page)?;
        Ok(page)
    }
}

fn rows(view: &RoomView) -> Vec<Value> {
    let rows = view.combat.as_ref().and_then(|c| c["rows"].as_array());
    rows.cloned().unwrap_or_default()
}

fn uuid(value: &Value) -> Option<Uuid> {
    value.as_str()?.parse().ok()
}

fn fight_edit(view: &RoomView, edit: Edit) -> Option<FightEdit> {
    let combat = view.combat.as_ref()?;
    Some(FightEdit {
        encounter_id: uuid(&combat["id"])?,
        expected_revision: combat["revision"].as_u64()?,
        edit,
    })
}

/// A hero played by this module, with the same requests and authority as a player's sheet.
struct Player {
    host: lan::Shared,
    room: Uuid,
    credential: Uuid,
    hero: Hero,
}

impl Player {
    async fn ask(&self, request: lan::Request) -> Result<Value, Error> {
        let packet = lan::Packet::new(self.room, Uuid::new_v4(), self.credential, request);
        let reply = lan::dispatch(self.host.clone(), packet).await;
        reply
            .map(|Json(value)| value)
            .map_err(|(_, why)| why.into())
    }

    async fn poll(&self, cursor: u64) -> Result<RoomView, Error> {
        Ok(serde_json::from_value(
            self.ask(lan::Request::Poll { cursor }).await?,
        )?)
    }

    async fn publish(
        &self,
        session: Option<Uuid>,
        revision: u64,
        health: &Health,
    ) -> Result<(), Error> {
        let hero = &self.hero;
        let vitals = Vitals {
            current_hp: Some(health.hp),
            max_hp: Some(health.max),
            temporary_hp: Some(health.temporary),
            effective_ac: Some(hero.ac),
            initiative: Some(hero.score),
            initiative_bonus: Some(hero.initiative),
            death_saves: health.saves.map(|(successes, failures)| DeathSaves {
                successes,
                failures,
                stable: successes >= 3,
                dead: failures >= 3,
            }),
            inspiration: health.inspiration,
            passive_perception: hero
                .details
                .skills
                .get("Perception")
                .map(|bonus| 10 + bonus),
            saves: hero.details.saves.clone(),
            ..Vitals::default()
        };
        self.ask(lan::Request::Publish {
            session: session.ok_or("Not connected")?,
            revision,
            publication: Publication::CharacterDetails {
                vitals,
                details: Box::new(hero.details.clone()),
            },
        })
        .await?;
        Ok(())
    }

    /// Plays until the room closes. Lark holds still while their sheet is open.
    async fn play(self, run: Arc<tokio::sync::Mutex<Run>>, lead: Uuid) {
        let mut turn = Turn::default();
        loop {
            if self.credential == lead && run.lock().await.handed_over {
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
            let view = match self.poll(turn.cursor).await {
                Ok(view) => view,
                Err(error) if error.to_string() == "Room closed" => return,
                Err(_) => {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    let _ = self.ask(lan::Request::Resume).await;
                    continue;
                }
            };
            turn.cursor = view.cursor;
            let mut run = run.lock().await;
            if self.credential == lead && run.handed_over {
                continue;
            }
            let health = run.health.entry(self.credential).or_default();
            // A refused answer is tried again from the next view of the room.
            let answered = self.answer(&view, health, &mut turn).await;
            drop(run);
            if answered.is_err() {
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
        }
    }

    async fn offer(&self, command: lan::OfferCommand) -> Result<(), Error> {
        self.ask(lan::Request::Offer { command }).await.map(|_| ())
    }

    async fn answer(
        &self,
        view: &RoomView,
        health: &mut Health,
        turn: &mut Turn,
    ) -> Result<(), Error> {
        for offer in view.offers.iter().filter(|o| o.recipient == view.self_id) {
            let offer_id = offer.offer_id;
            if offer.status == Status::Pending {
                self.offer(lan::OfferCommand::Claim { offer_id }).await?;
                health.apply(&offer.effect);
            }
            if matches!(offer.status, Status::Pending | Status::Claimed) {
                self.offer(lan::OfferCommand::Accept { offer_id }).await?;
            }
            // The DM asked to take back damage or healing.
            if offer.reversal_requested && turn.taken_back.insert(offer_id) {
                match offer.effect {
                    Effect::Damage(amount) => health.heal(amount.get()),
                    Effect::Healing(amount) => health.damage(amount.get()),
                    _ => {}
                }
            }
        }
        for question in &view.questions {
            let answer = match question.question {
                Question::Attack | Question::MagicMissile => Answer::Hit,
                Question::Save if die(20) >= 10 => Answer::SaveSuccess,
                Question::Save => Answer::SaveFailure,
            };
            let reply = Reply {
                answer,
                reacted: false,
            };
            let window = question.window;
            let command = lan::WindowCommand::Reply { window, reply };
            self.ask(lan::Request::Window { command }).await?;
        }
        let combat = view.combat.as_ref().unwrap_or(&Value::Null);
        let waiting = |list: &str| -> Vec<Value> {
            let calls = combat[list].as_array().cloned().unwrap_or_default();
            calls
                .into_iter()
                .filter(|c| c["answer"].is_null())
                .collect()
        };
        // One edit at a time: each changes the revision the next has to name.
        let edit = if let Some(call) = waiting("save_calls").first() {
            Some(self.save(call))
        } else {
            waiting("calls").first().map(|call| {
                json!({"kind": "answer_call", "id": call["id"], "answer": {"reacted": false}})
            })
        };
        if let Some(edit) = edit {
            let command = fight_edit(view, serde_json::from_value(edit)?).ok_or("No fight")?;
            self.ask(lan::Request::Initiative { command }).await?;
        }
        let mine = |row: &Value| row["key"] == "owner" && row["id"] == combat["current"];
        if combat["running"] == true && rows(view).iter().any(mine) {
            let now = (combat["id"].to_string(), combat["round"].as_u64());
            if turn.rolled.replace(now.clone()) != Some(now) && health.hp == 0 {
                health.death_save(die(20));
            }
        }
        let shared = Some((view.publication_session, health.clone()));
        if turn.shared != shared {
            turn.revision += 1;
            self.publish(view.publication_session, turn.revision, health)
                .await?;
            turn.shared = shared;
        }
        Ok(())
    }

    /// This hero's own roll against an area the DM sent, as the player would answer it.
    fn save(&self, call: &Value) -> Value {
        let ability = call["save"]["ability"].as_str().unwrap_or_default();
        let bonuses = &self.hero.details.saves;
        let bonus = bonuses
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case(ability));
        let total = i32::from(die(20)) + bonus.map_or(0, |(_, bonus)| *bonus);
        let passed = i64::from(total) >= call["save"]["dc"].as_i64().unwrap_or(10);
        let half = call["save"]["on_success"] == "half";
        let taken = |amount: &Value| match (amount.as_u64().unwrap_or(0), passed) {
            (amount, false) => amount,
            (amount, true) if half => amount / 2,
            _ => 0,
        };
        json!({"kind": "answer_save", "id": call["id"],
            "outcome": if passed { "succeeded" } else { "failed" },
            "amount": taken(&call["amount"]) + taken(&call["extra"]["amount"])})
    }
}

/// What a played hero remembers between looks at the room.
#[derive(Default)]
struct Turn {
    cursor: u64,
    revision: u64,
    shared: Option<(Option<Uuid>, Health)>,
    /// The encounter and round of this hero's last turn, so a death save is rolled once.
    rolled: Option<(String, Option<u64>)>,
    taken_back: std::collections::HashSet<Uuid>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_practice_party_is_ready_to_play() {
        let script = script().unwrap();
        let pack = Pack::decode(monster_library::SRD_2024).unwrap();
        for foe in &script.enemies {
            assert!(pack.monsters.iter().any(|m| m.name == foe.monster));
        }
        let directory = std::env::temp_dir().join(format!("practice-{}", Uuid::new_v4()));
        fs::create_dir_all(&directory).unwrap();
        let (save, content) = (directory.join("a.dnd5e"), directory.join("a.xml"));
        fs::write(&save, HERO_SAVE).unwrap();
        fs::write(&content, HERO_CONTENT).unwrap();
        let sheet =
            aurora_combat_tracker::aurora::import_character_with_content(&save, &[&content])
                .unwrap();
        // The played Lark and Lark's sheet are the same character.
        let lark = script.heroes.iter().find(|h| h.name == script.sheet);
        let lark = lark.unwrap();
        assert_eq!(sheet.name.as_deref(), Some(lark.name.as_str()));
        assert_eq!(sheet.profile.stats.max_hp, Some(lark.hp as i32));
        assert_eq!(sheet.profile.stats.armor_class, Some(lark.ac));
        assert!(sheet.spells.iter().all(|spell| spell.definition.is_some()));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn a_played_hero_keeps_health_like_a_sheet() {
        let mut health = Health::full(20);
        health.temporary = 5;
        health.damage(8);
        assert_eq!((health.hp, health.temporary), (17, 0));
        health.damage(40);
        assert_eq!((health.hp, health.saves), (0, Some((0, 0))));
        health.death_save(1);
        assert_eq!(health.saves, Some((0, 2)));
        health.heal(4);
        assert_eq!((health.hp, health.saves), (4, None));
        health.heal(100);
        assert_eq!(health.hp, 20);
    }
}
