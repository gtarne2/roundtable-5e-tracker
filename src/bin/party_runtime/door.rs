//! Who gets in without the long invitation (R268), safe on a network shared with strangers.
//!
//! **The short code.** Its key is short enough to try every one, given something to try them on.
//! So neither side sends anything a guess can be checked against: both run SPAKE2, which gives them
//! the same strong key only when they hold the same code, and one try costs one conversation with
//! the DM's computer. The room and its certificate are part of the exchange, so someone in the
//! middle with a certificate of their own gets nowhere either. Whoever proves the code is handed
//! the long invitation.
//!
//! **The list.** Nothing in it is proven, so the DM lets each player in, and both screens show the
//! same four digits. Someone who lists a fake game, and asks at the real one under the player's
//! name, ends up with two different numbers. The player commits to a random number before the host
//! picks its own, so nobody can search for a pair that fits, and new requests are limited.
use super::{B64, Invite, Saved, lan};
use base64::Engine;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use spake2::{Ed25519Group, Identity, Password, Spake2};
use std::{
    collections::HashMap,
    net::IpAddr,
    time::{Duration, Instant},
};
use uuid::Uuid;

/// What the player's helper hears while the DM decides, and how it can end.
pub const KNOCKING: &str = "Waiting for your DM to let you in";
pub const REFUSED: &str =
    "Your DM didn't let you in. If that was a mistake, ask them for the code from Copy invite.";
pub const FULL: &str = "Too many people are asking to join. Ask your DM for the code from Copy \
    invite.";
pub const WRONG: &str = "That code doesn't work. Check it with your DM. If they replaced the \
    invitation, ask for the new one.";
pub const WAIT: &str = "Too many wrong codes. Wait ten minutes, then try again.";
/// The host has forgotten this request, after a restart or a pause.
pub const AGAIN: &str = "Ask to join again";
pub const ANSWERS: [&str; 6] = [KNOCKING, REFUSED, FULL, WRONG, WAIT, AGAIN];

/// Players ask every second. Someone silent for this long has given up.
const HEARD: Duration = Duration::from_secs(6);
/// The answer is kept this long, in case the player's helper didn't hear it.
const KEPT: Duration = Duration::from_secs(10 * 60);
/// A computer the DM said no to stays out this long. It can still use the code.
const OUT: Duration = Duration::from_secs(60 * 60);
const MINUTE: Duration = Duration::from_secs(60);
/// At once, in all and from one address.
const WAITING: usize = 24;
const WAITING_EACH: usize = 2;
/// New requests in a minute. Finding one with a given number takes thousands.
const NEW: usize = 30;
const NEW_EACH: usize = 6;
const EXCHANGE: Duration = Duration::from_secs(15);
const EXCHANGES: usize = 64;
const EXCHANGES_EACH: usize = 4;
const MISTAKES: usize = 5;

struct Knock {
    id: Uuid,
    from: IpAddr,
    name: String,
    commit: String,
    nonce: String,
    seen: Instant,
    /// Known once the player has shown the number they committed to. The DM sees them from then.
    number: Option<String>,
    admitted: Option<bool>,
    joined: Option<Uuid>,
}

struct Exchange {
    id: Uuid,
    from: IpAddr,
    since: Instant,
    key: Vec<u8>,
    /// The invitation as it was, so one that is replaced meanwhile isn't handed out.
    secret: Uuid,
}

#[derive(Default)]
pub struct Door {
    knocks: Vec<Knock>,
    refused: HashMap<IpAddr, Instant>,
    arrivals: Vec<(IpAddr, Instant)>,
    exchanges: Vec<Exchange>,
    mistakes: Vec<(IpAddr, Instant)>,
}

fn random() -> String {
    Uuid::new_v4().simple().to_string()
}

fn commitment(nonce: &str) -> String {
    B64.encode(Sha256::digest(format!("aurora-commit.1 {nonce}")))
}

/// The four digits both screens show.
fn number(fingerprint: &str, id: Uuid, player: &str, host: &str) -> String {
    let text = format!("aurora-number.1 {fingerprint} {id} {player} {host}");
    let digest = Sha256::digest(text);
    let number = u32::from_be_bytes([digest[0], digest[1], digest[2], digest[3]]);
    format!("{:04}", number % 10_000)
}

impl Door {
    /// Someone picked this game from their list. `own` is a player on the DM's own computer, whom
    /// the limits for strangers don't touch. Returns the host's random number.
    pub fn knock(
        &mut self,
        id: Uuid,
        from: IpAddr,
        own: bool,
        name: &str,
        commit: String,
    ) -> Result<String, &'static str> {
        self.knocks.retain(|knock| {
            let kept = if knock.admitted.is_some() {
                KEPT
            } else {
                HEARD
            };
            knock.seen.elapsed() < kept
        });
        self.refused.retain(|_, since| since.elapsed() < OUT);
        self.arrivals.retain(|(_, since)| since.elapsed() < MINUTE);
        if let Some(knock) = self.knocks.iter().find(|knock| knock.id == id)
            && knock.commit == commit
        {
            return Ok(knock.nonce.clone());
        }
        self.knocks.retain(|knock| knock.id != id);
        if !own && self.refused.contains_key(&from) {
            return Err(REFUSED);
        }
        let waiting = || self.knocks.iter().filter(|knock| knock.admitted.is_none());
        let here = waiting().filter(|knock| knock.from == from).count();
        let new = self.arrivals.iter().filter(|(ip, _)| *ip == from).count();
        if waiting().count() >= WAITING
            || self.arrivals.len() >= NEW
            || !own && (here >= WAITING_EACH || new >= NEW_EACH)
        {
            return Err(FULL);
        }
        let name: String = name.chars().filter(|c| !c.is_control()).take(120).collect();
        let name = name.trim().to_owned();
        if name.is_empty() {
            return Err(AGAIN);
        }
        self.arrivals.push((from, Instant::now()));
        let nonce = random();
        self.knocks.push(Knock {
            id,
            from,
            name,
            commit,
            nonce: nonce.clone(),
            seen: Instant::now(),
            number: None,
            admitted: None,
            joined: None,
        });
        Ok(nonce)
    }

    /// The player shows the number they committed to, and hears the DM's answer: their name when
    /// they may join. One yes is for one seat, so a player removed later has to ask again.
    pub fn wait(
        &mut self,
        id: Uuid,
        command: Uuid,
        nonce: &str,
        fingerprint: &str,
    ) -> Result<String, &'static str> {
        let knock = self.knocks.iter_mut().find(|knock| knock.id == id);
        let knock = knock
            .filter(|knock| knock.commit == commitment(nonce))
            .ok_or(AGAIN)?;
        knock.seen = Instant::now();
        knock.number = Some(number(fingerprint, id, nonce, &knock.nonce));
        match knock.admitted {
            None => Err(KNOCKING),
            Some(false) => Err(REFUSED),
            Some(true) if *knock.joined.get_or_insert(command) == command => Ok(knock.name.clone()),
            Some(true) => Err(AGAIN),
        }
    }

    /// Who is waiting for the DM's answer now.
    pub fn waiting(&self) -> Vec<Value> {
        (self.knocks.iter())
            .filter(|knock| knock.admitted.is_none() && knock.seen.elapsed() < HEARD)
            .filter_map(|knock| {
                let number = knock.number.as_ref()?;
                Some(json!({"id": knock.id, "name": knock.name, "number": number}))
            })
            .collect()
    }

    pub fn answer(&mut self, id: Uuid, admit: bool) -> Result<(), &'static str> {
        let knock = self.knocks.iter_mut().find(|knock| knock.id == id);
        let knock = knock.ok_or("They stopped asking")?;
        knock.admitted = Some(admit);
        if !admit {
            // A new identity is free, an address less so.
            self.refused.insert(knock.from, Instant::now());
        }
        Ok(())
    }

    /// The host's half of the exchange with someone who has a code.
    pub fn exchange(
        &mut self,
        id: Uuid,
        from: IpAddr,
        code: &[u8],
        invite: &Invite,
        message: &str,
    ) -> Result<String, &'static str> {
        self.exchanges
            .retain(|known| known.id != id && known.since.elapsed() < EXCHANGE);
        self.mistakes.retain(|(_, since)| since.elapsed() < KEPT);
        let mistakes = self.mistakes.iter().filter(|(ip, _)| *ip == from).count();
        if mistakes >= MISTAKES {
            return Err(WAIT);
        }
        let here = self.exchanges.iter().filter(|known| known.from == from);
        if here.count() >= EXCHANGES_EACH || self.exchanges.len() >= EXCHANGES {
            return Err(FULL);
        }
        let (player, host) = names(invite);
        let (state, reply) = Spake2::<Ed25519Group>::start_b(&Password::new(code), &player, &host);
        let message = B64.decode(message).map_err(|_| WRONG)?;
        let key = state.finish(&message).map_err(|_| WRONG)?;
        self.exchanges.push(Exchange {
            id,
            from,
            since: Instant::now(),
            key,
            secret: invite.secret,
        });
        Ok(B64.encode(reply))
    }

    /// The player proves the code first, so asking tells a guesser no more than yes or no.
    pub fn prove(&mut self, id: Uuid, proof: &str) -> Result<Value, &'static str> {
        let place = (self.exchanges.iter())
            .position(|known| known.id == id && known.since.elapsed() < EXCHANGE)
            .ok_or(AGAIN)?;
        let known = self.exchanges.swap_remove(place); // One try each.
        if proof != proven(&known.key, "player") {
            self.mistakes.push((known.from, Instant::now()));
            return Err(WRONG);
        }
        Ok(json!({"proof": proven(&known.key, "host"), "secret": known.secret}))
    }
}

fn names(invite: &Invite) -> (Identity, Identity) {
    let host = format!("aurora-host.1 {} {}", invite.room, invite.fingerprint);
    (
        Identity::new(b"aurora-player.1"),
        Identity::new(host.as_bytes()),
    )
}

fn proven(key: &[u8], who: &str) -> String {
    let text = [b"aurora-proof.1 ".as_slice(), who.as_bytes(), b" ", key].concat();
    B64.encode(Sha256::digest(text))
}

/// The player's half: trades the code for the long invitation of the room it is for.
pub async fn open(invite: Invite, code: &[u8]) -> Result<Invite, String> {
    let peer = lan::Peer::new(Saved::guest(String::new(), invite.clone()))
        .map_err(|_| WRONG.to_owned())?;
    let (player, host) = names(&invite);
    let (state, message) = Spake2::<Ed25519Group>::start_a(&Password::new(code), &player, &host);
    let message = B64.encode(message);
    let reply = peer
        .call(Uuid::new_v4(), lan::Request::Code { message })
        .await?;
    let reply = B64.decode(reply["message"].as_str().unwrap_or_default());
    let key = reply
        .ok()
        .and_then(|reply| state.finish(&reply).ok())
        .ok_or(WRONG)?;
    let proof = proven(&key, "player");
    let reply = peer
        .call(Uuid::new_v4(), lan::Request::Prove { proof })
        .await?;
    // Whoever answers without the code learned nothing, and is not the DM.
    if reply["proof"] != proven(&key, "host") {
        return Err(WRONG.into());
    }
    let secret = serde_json::from_value(reply["secret"].clone()).map_err(|_| WRONG)?;
    Ok(Invite { secret, ..invite })
}

/// A player asking to be let in, once a second.
#[derive(Default)]
pub struct Asking {
    nonce: Option<String>,
    number: String,
    begun: u8,
}

impl Asking {
    /// What the sheet says meanwhile.
    pub fn status(&self) -> String {
        format!("{KNOCKING}. Your number is {}.", self.number)
    }

    /// `Ok` once the player has a seat, `KNOCKING` while the DM hasn't answered.
    pub async fn step(&mut self, peer: &lan::Peer, saved: &Saved) -> Result<(), String> {
        let nonce = match &self.nonce {
            Some(nonce) => nonce.clone(),
            None => {
                // Every new start draws a new number. A fake game mustn't draw until one fits.
                if self.begun >= 4 {
                    return Err("Your DM's computer stopped answering. Join again.".into());
                }
                let nonce = random();
                let commit = commitment(&nonce);
                let name = saved.name.clone();
                let reply = peer
                    .call(Uuid::new_v4(), lan::Request::Knock { name, commit })
                    .await?;
                let host = reply["nonce"].as_str().unwrap_or_default();
                let id = lan::member_key(saved.credential);
                self.number = number(&saved.invite.fingerprint, id, &nonce, host);
                self.begun += 1;
                self.nonce.insert(nonce).clone()
            }
        };
        // The answer to the same command is the same seat, when the first answer was lost.
        match peer.call(saved.join_id, lan::Request::Wait { nonce }).await {
            Err(error) if error == AGAIN => {
                self.nonce = None;
                Err(KNOCKING.into())
            }
            result => result.map(|_| ()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(last: u8) -> IpAddr {
        [192, 168, 1, last].into()
    }

    fn knock(door: &mut Door, id: Uuid, from: u8) -> Result<String, &'static str> {
        door.knock(id, ip(from), false, "Lark", commitment("n"))
    }

    fn invite() -> Invite {
        Invite {
            version: 2,
            room: Uuid::new_v4(),
            endpoint: "192.168.1.20:5000".parse().unwrap(),
            secret: Uuid::new_v4(),
            certificate: String::new(),
            fingerprint: "real".into(),
        }
    }

    #[test]
    fn a_crowd_from_one_computer_leaves_room_for_the_others() {
        let mut door = Door::default();
        for _ in 0..50 {
            let _ = knock(&mut door, Uuid::new_v4(), 66);
        }
        let lark = Uuid::new_v4();
        knock(&mut door, lark, 7).unwrap();
        assert_eq!(door.wait(lark, lark, "n", "real"), Err(KNOCKING));
        assert_eq!(
            door.waiting().len(),
            1,
            "strangers who never showed a number aren't listed"
        );
    }

    #[test]
    fn no_stays_no_for_that_computer() {
        let (mut door, rook) = (Door::default(), Uuid::new_v4());
        knock(&mut door, rook, 9).unwrap();
        door.answer(rook, false).unwrap();
        assert_eq!(door.wait(rook, rook, "n", "real"), Err(REFUSED));
        assert_eq!(knock(&mut door, Uuid::new_v4(), 9), Err(REFUSED));
        assert!(knock(&mut door, Uuid::new_v4(), 10).is_ok());
    }

    #[test]
    fn one_yes_is_one_seat() {
        let (mut door, lark, join) = (Door::default(), Uuid::new_v4(), Uuid::new_v4());
        knock(&mut door, lark, 7).unwrap();
        door.answer(lark, true).unwrap();
        assert_eq!(door.wait(lark, join, "n", "real"), Ok("Lark".into()));
        assert_eq!(door.wait(lark, join, "n", "real"), Ok("Lark".into()));
        assert_eq!(door.wait(lark, Uuid::new_v4(), "n", "real"), Err(AGAIN));
    }

    #[test]
    fn a_number_fits_one_player_and_one_game() {
        let (mut door, lark) = (Door::default(), Uuid::new_v4());
        let host = knock(&mut door, lark, 7).unwrap();
        assert_eq!(
            door.wait(lark, lark, "another", "real"),
            Err(AGAIN),
            "not what they committed to"
        );
        assert_eq!(door.wait(lark, lark, "n", "real"), Err(KNOCKING));
        let shown = door.waiting()[0]["number"].as_str().unwrap().to_owned();
        assert_eq!(shown, number("real", lark, "n", &host));
        let others = [
            number("fake", lark, "n", &host),
            number("real", Uuid::new_v4(), "n", &host),
        ];
        assert!(others.iter().any(|other| *other != shown));
    }

    /// One conversation, as the player sees it: what they send, and what opens it.
    fn talk(
        door: &mut Door,
        code: &[u8],
        at: &Invite,
        seen: &Invite,
        from: u8,
    ) -> Result<Value, &'static str> {
        let id = Uuid::new_v4();
        let (player, host) = names(seen);
        let (state, message) =
            Spake2::<Ed25519Group>::start_a(&Password::new(code), &player, &host);
        let reply = door.exchange(id, ip(from), b"secret", at, &B64.encode(message))?;
        let key = state.finish(&B64.decode(reply).unwrap()).unwrap();
        let answer = door.prove(id, &proven(&key, "player"))?;
        assert_eq!(answer["proof"], proven(&key, "host"));
        assert_eq!(
            door.prove(id, "again"),
            Err(AGAIN),
            "one try for each exchange"
        );
        Ok(answer)
    }

    #[test]
    fn only_the_code_gets_the_invitation() {
        let (mut door, real) = (Door::default(), invite());
        let answer = talk(&mut door, b"secret", &real, &real, 7).unwrap();
        assert_eq!(answer["secret"], real.secret.to_string());
        // Someone in the middle shows the player a certificate of their own.
        let middle = Invite {
            fingerprint: "fake".into(),
            ..real.clone()
        };
        assert_eq!(talk(&mut door, b"secret", &real, &middle, 7), Err(WRONG));
        for _ in 0..MISTAKES {
            assert_eq!(talk(&mut door, b"guess", &real, &real, 9), Err(WRONG));
        }
        assert_eq!(talk(&mut door, b"secret", &real, &real, 9), Err(WAIT));
        assert!(
            talk(&mut door, b"secret", &real, &real, 7).is_ok(),
            "others still can"
        );
    }
}
