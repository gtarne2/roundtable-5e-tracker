//! Finding the DM's game on the network.
//!
//! An invitation names the DM's address, and home routers hand out new ones. A player's helper
//! that can't reach the room asks the local network for it over UDP (R253). The question carries a
//! hash of the room's ID with a fresh number, so nobody listening learns the ID, and only a host of
//! that room can tell it is meant. The answer is a hint and proves nothing: the player still
//! connects over TLS and checks the certificate from the invitation.
//!
//! One more question replaces the long invitation (R268): which games are open? The answer holds no
//! secret and proves nothing. What a player needs beside it, a yes from the DM or the short code, is
//! settled with that computer over TLS (`door.rs`). A host answers only while invitations are open.
use super::{B64, Invite, door, lan};
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    time::Duration,
};
use tokio::net::UdpSocket;
use uuid::Uuid;

const PORT: u16 = 47833;
const ASK: &str = "aurora-find.1";
const HERE: &str = "aurora-here.1";
const LIST: &str = "aurora-list.1";
const ROOM: &str = "aurora-room.1";
/// Under what every network carries in one piece, Tailscale included.
const QUESTION: usize = 1200;
const PACKET: usize = 1500;
/// Answers one search keeps.
const MOST: usize = 24;
const SEARCH: Duration = Duration::from_millis(1500);

/// The word both sides can work out from the room and the number in the question.
fn proof(room: Uuid, nonce: &str, kind: &str) -> String {
    let mut hash = Sha256::new();
    hash.update(kind);
    hash.update(room.as_bytes());
    hash.update(nonce);
    B64.encode(hash.finalize())
}

/// What a host of this room says to a question, or nothing.
fn reply(invite: &Invite, text: &str) -> Option<String> {
    let mut words = text.split(' ');
    let (kind, nonce, asked) = (words.next()?, words.next()?, words.next()?);
    (kind == ASK && nonce.len() == 32 && asked == proof(invite.room, nonce, ASK)).then(|| {
        let here = proof(invite.room, nonce, HERE);
        format!("{HERE} {here} {}", invite.endpoint)
    })
}

fn endpoint(room: Uuid, nonce: &str, text: &str) -> Option<SocketAddr> {
    let mut words = text.split(' ');
    let (kind, here, address) = (words.next()?, words.next()?, words.next()?);
    let address: SocketAddr = address.parse().ok()?;
    (kind == HERE && here == proof(room, nonce, HERE) && address.is_ipv4()).then_some(address)
}

/// Answers players looking for this room, for as long as the helper runs. A second room on the
/// same computer goes without, and players then need the long invitation. Says whether it answers.
pub(super) async fn answer(host: &lan::Shared) -> bool {
    if host.lock().await.saved.invite.endpoint.ip().is_loopback() {
        return false;
    }
    let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, PORT)).await else {
        return false;
    };
    let host = host.clone();
    tokio::spawn(async move {
        let mut buffer = [0; PACKET];
        loop {
            // Windows reports a refused earlier answer as an error here.
            let Ok((size, from)) = socket.recv_from(&mut buffer).await else {
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            };
            let text = std::str::from_utf8(&buffer[..size]).unwrap_or_default();
            let answer = {
                let host = host.lock().await;
                let saved = &host.saved;
                reply(&saved.invite, text).or_else(|| {
                    let open = saved.invites_open;
                    open.then(|| describe(&saved.invite, text)).flatten()
                })
            };
            if let Some(answer) = answer {
                let _ = socket.send_to(answer.as_bytes(), from).await;
            }
        }
    });
    true
}

/// Asks these places and waits for the first answer that fits. Wi-Fi drops the odd broadcast, so
/// a longer wait asks again.
async fn ask<T>(
    question: &str,
    places: Vec<Ipv4Addr>,
    wait: Duration,
    read: impl Fn(&str) -> Option<T>,
) -> Option<T> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await.ok()?;
    socket.set_broadcast(true).ok()?;
    let mut found = None;
    listen(&socket, question, &places, wait, |text| {
        found = read(text);
        found.is_some()
    })
    .await;
    found
}

/// Sends the question every 700 ms and hands over each answer until `done` or the time is up.
async fn listen(
    socket: &UdpSocket,
    question: &str,
    places: &[Ipv4Addr],
    wait: Duration,
    mut done: impl FnMut(&str) -> bool,
) {
    let work = async {
        let mut buffer = [0; PACKET];
        let mut again = tokio::time::interval(Duration::from_millis(700));
        loop {
            tokio::select! {
                _ = again.tick() => for place in places {
                    let to = SocketAddrV4::new(*place, PORT);
                    let _ = socket.send_to(question.as_bytes(), to).await;
                },
                received = socket.recv_from(&mut buffer) => match received {
                    Ok((size, _)) => {
                        if done(std::str::from_utf8(&buffer[..size]).unwrap_or_default()) {
                            return;
                        }
                    }
                    Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
                },
            }
        }
    };
    let _ = tokio::time::timeout(wait, work).await;
}

/// Where a room last seen at this address could be now.
async fn around(old: Ipv4Addr) -> Vec<Ipv4Addr> {
    // The network this computer would reach the old address through, beside the general one, in
    // case a virtual network takes the general broadcast.
    let mut places = vec![Ipv4Addr::BROADCAST, neighbours(old)];
    if let Ok(probe) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await
        && probe.connect((old, PORT)).await.is_ok()
        && let Ok(SocketAddr::V4(own)) = probe.local_addr()
    {
        places.push(neighbours(*own.ip()));
        places.push(*own.ip()); // The DM may be on this same computer.
    }
    places.dedup();
    places
}

/// Asks the local network where the room is now. Gives up after a second.
pub(super) async fn find(invite: &Invite) -> Option<SocketAddr> {
    let SocketAddr::V4(old) = invite.endpoint else {
        return None;
    };
    let nonce = nonce();
    let question = format!("{ASK} {nonce} {}", proof(invite.room, &nonce, ASK));
    ask(
        &question,
        around(*old.ip()).await,
        Duration::from_secs(1),
        |text| endpoint(invite.room, &nonce, text),
    )
    .await
}

fn nonce() -> String {
    Uuid::new_v4().simple().to_string()
}

/// Makes the question as long as any answer, so a forged sender gains nothing by asking.
fn pad(mut question: String) -> String {
    question.push(' ');
    question.extend(std::iter::repeat_n('.', QUESTION - question.len()));
    question
}

/// What a host says about its room.
#[derive(Serialize, Deserialize)]
struct Room {
    version: u16,
    room: Uuid,
    endpoint: SocketAddr,
    certificate: String,
}

impl Room {
    fn invite(self) -> Option<Invite> {
        let der = B64.decode(&self.certificate).ok()?;
        Some(Invite {
            version: self.version,
            room: self.room,
            endpoint: self.endpoint,
            secret: Uuid::nil(),
            fingerprint: B64.encode(Sha256::digest(&der)),
            certificate: self.certificate,
        })
    }
}

/// The answer to someone who asks for open games.
fn describe(invite: &Invite, text: &str) -> Option<String> {
    let mut words = text.split(' ');
    let (kind, nonce) = (words.next()?, words.next()?);
    if kind != LIST || nonce.len() != 32 {
        return None;
    }
    let room = Room {
        version: invite.version,
        room: invite.room,
        endpoint: invite.endpoint,
        certificate: invite.certificate.clone(),
    };
    let answer = format!("{ROOM} {nonce} {}", serde_json::to_string(&room).ok()?);
    (answer.len() <= text.len()).then_some(answer)
}

/// The room in an answer to this question.
fn described(nonce: &str, text: &str) -> Option<Invite> {
    let mut words = text.splitn(3, ' ');
    let (kind, asked, room) = (words.next()?, words.next()?, words.next()?);
    let room = (kind == ROOM && asked == nonce).then_some(room)?;
    serde_json::from_str::<Room>(room).ok()?.invite()
}

const FIRST: [&str; 32] = [
    "Amber",
    "Ancient",
    "Brass",
    "Brave",
    "Bright",
    "Copper",
    "Crimson",
    "Dancing",
    "Dusty",
    "Emerald",
    "Frosty",
    "Gilded",
    "Golden",
    "Grey",
    "Hidden",
    "Humming",
    "Ivory",
    "Laughing",
    "Lucky",
    "Merry",
    "Misty",
    "Mossy",
    "Quiet",
    "Roaring",
    "Scarlet",
    "Silver",
    "Sleepy",
    "Starry",
    "Stormy",
    "Velvet",
    "Wandering",
    "Winter",
];
const SECOND: [&str; 32] = [
    "Badger", "Barrel", "Basilisk", "Beacon", "Bear", "Candle", "Cauldron", "Compass", "Crown",
    "Dragon", "Falcon", "Fox", "Goblet", "Griffin", "Hammer", "Harp", "Hound", "Kraken", "Lantern",
    "Lute", "Mimic", "Moon", "Oak", "Owl", "Phoenix", "Pony", "Raven", "Shield", "Stag", "Tankard",
    "Unicorn", "Wizard",
];

/// What the list and the DM's dashboard call a game, the same every week. It is worked out from the
/// room, so a computer's or a person's name never goes out on the network.
pub(super) fn game(room: Uuid) -> String {
    let digest = Sha256::digest(room.as_bytes());
    let pick = |words: &[&'static str; 32], byte: u8| words[usize::from(byte) % 32];
    format!("{} {}", pick(&FIRST, digest[0]), pick(&SECOND, digest[1]))
}

/// Asks for open games from this address and collects the answers. Two that differ only in the
/// certificate both stay, since one of them may be a fake.
async fn collect(ip: Ipv4Addr, places: Vec<Ipv4Addr>) -> Vec<Invite> {
    let mut found: Vec<Invite> = Vec::new();
    let Ok(socket) = UdpSocket::bind((ip, 0)).await else {
        return found;
    };
    let _ = socket.set_broadcast(true);
    let nonce = nonce();
    let question = pad(format!("{LIST} {nonce}"));
    listen(&socket, &question, &places, SEARCH, |text| {
        if found.len() < MOST {
            found.extend(described(&nonce, text));
            unique(&mut found);
        }
        false
    })
    .await;
    found
}

fn unique(rooms: &mut Vec<Invite>) {
    let mut seen = std::collections::HashSet::new();
    rooms.retain(|room| seen.insert((room.fingerprint.clone(), room.endpoint)));
}

/// Every open game on these networks. The invitations have no secret, so joining with one asks
/// the DM.
pub(super) async fn rooms(own: &[Ipv4Addr]) -> Vec<Invite> {
    let mut searches = tokio::task::JoinSet::new();
    // One socket for each network. Otherwise a virtual one can take the broadcast.
    let own = own.iter().filter(|ip| !ip.is_loopback()).copied();
    for ip in std::iter::once(Ipv4Addr::UNSPECIFIED).chain(own) {
        let mut places = vec![Ipv4Addr::BROADCAST];
        if !ip.is_unspecified() {
            places.extend([neighbours(ip), ip]);
        }
        searches.spawn(collect(ip, places));
    }
    let mut all: Vec<Invite> = searches.join_all().await.into_iter().flatten().collect();
    unique(&mut all);
    all.sort_by_key(|room| (game(room.room), room.endpoint));
    all
}

/// The part of a short code that proves a player was invited.
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Key([u8; 6]);

impl Key {
    pub(super) fn new() -> Self {
        let random = Uuid::new_v4().into_bytes(); // Its first six bytes are all random.
        Self(std::array::from_fn(|i| random[i]))
    }
    pub(super) fn bytes(&self) -> &[u8] {
        &self.0
    }
}

/// Letters and digits that can't be taken for each other (Crockford's base 32).
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// The code for a room at this address: four groups of four.
pub(super) fn code(address: Ipv4Addr, key: &Key) -> String {
    let bits = [address.octets().as_slice(), &key.0]
        .concat()
        .iter()
        .fold(0u128, |bits, byte| bits << 8 | u128::from(*byte));
    let mut code = String::new();
    for i in 0..16 {
        if i > 0 && i % 4 == 0 {
            code.push('-');
        }
        let digit = (bits >> (75 - 5 * i)) & 31;
        code.push(char::from(ALPHABET[digit as usize]));
    }
    code
}

/// Finds the code in what someone typed, or in the message they pasted.
pub(super) fn read_code(text: &str) -> Option<(Ipv4Addr, Key)> {
    let read = |text: &str| {
        let mut bits = 0u128;
        let mut length = 0;
        for c in text.chars().filter(|c| *c != '-' && !c.is_whitespace()) {
            let c = match c.to_ascii_uppercase() {
                'O' => '0',
                'I' | 'L' => '1',
                c => c,
            };
            let digit = ALPHABET.iter().position(|known| char::from(*known) == c)?;
            bits = bits << 5 | digit as u128;
            length += 1;
            if length > 16 {
                return None;
            }
        }
        (length == 16).then(|| {
            let bytes = bits.to_be_bytes();
            let address = Ipv4Addr::new(bytes[6], bytes[7], bytes[8], bytes[9]);
            (address, Key(std::array::from_fn(|i| bytes[10 + i])))
        })
    };
    read(text).or_else(|| {
        text.split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
            .map(|word| word.trim_matches('-'))
            .filter(|word| word.matches('-').count() == 3)
            .find_map(read)
    })
}

/// The invitation a short code stands for, from the computer it names or, when that has a new
/// address, from the network around it. Anyone may answer, so every answer has to prove the code.
pub(super) async fn open(address: Ipv4Addr, key: &Key) -> Result<Invite, String> {
    let mut places = around(address).await;
    places.insert(0, address);
    let mut found = collect(Ipv4Addr::UNSPECIFIED, places).await;
    found.sort_by_key(|room| room.endpoint.ip() != address);
    let mut problem = "Nobody answered that code. Check that you're on the same Wi-Fi as your DM \
        and that the DM has the game open. If it still doesn't work, ask your DM to press Copy \
        invite again."
        .to_owned();
    for room in found.into_iter().take(8) {
        match door::open(room, key.bytes()).await {
            Ok(invite) => return Ok(invite),
            Err(error) => problem = super::join_problem(error),
        }
    }
    Err(problem)
}

/// Everyone on a home network, whose addresses differ only in the last number.
fn neighbours(ip: Ipv4Addr) -> Ipv4Addr {
    let [a, b, c, _] = ip.octets();
    Ipv4Addr::new(a, b, c, 255)
}

#[cfg(test)]
mod tests {
    use super::super::VERSION;
    use super::*;

    #[test]
    fn only_the_same_room_answers() {
        let room = Uuid::new_v4();
        let invite = |room| Invite {
            version: VERSION,
            room,
            endpoint: "192.168.1.20:5000".parse().unwrap(),
            secret: Uuid::new_v4(),
            certificate: String::new(),
            fingerprint: String::new(),
        };
        let nonce = Uuid::new_v4().simple().to_string();
        let question = format!("{ASK} {nonce} {}", proof(room, &nonce, ASK));
        assert!(!question.contains(&room.to_string()));
        let text = reply(&invite(room), &question).unwrap();
        assert!(
            text.len() <= question.len() + 22,
            "no use for amplification"
        );
        assert_eq!(
            endpoint(room, &nonce, &text),
            Some("192.168.1.20:5000".parse().unwrap())
        );
        assert_eq!(reply(&invite(Uuid::new_v4()), &question), None);
        assert_eq!(reply(&invite(room), "aurora-find.1 short x"), None);
        let later = Uuid::new_v4().simple().to_string();
        assert_eq!(endpoint(room, &later, &text), None, "an old answer");
    }

    fn hosted() -> Invite {
        let pair = rcgen::generate_simple_self_signed(vec!["aurora-party.invalid".into()]).unwrap();
        let certificate = pair.cert.der();
        Invite {
            version: VERSION,
            room: Uuid::new_v4(),
            endpoint: "192.168.100.200:50000".parse().unwrap(),
            secret: Uuid::new_v4(),
            certificate: B64.encode(certificate),
            fingerprint: B64.encode(Sha256::digest(certificate)),
        }
    }

    #[test]
    fn a_list_shows_the_room_but_no_secret_and_no_names() {
        let (invite, nonce) = (hosted(), nonce());
        let question = pad(format!("{LIST} {nonce}"));
        let answer = describe(&invite, &question).unwrap();
        assert!(answer.len() <= question.len());
        assert!(!answer.contains(&invite.secret.to_string()));
        let told: serde_json::Value =
            serde_json::from_str(answer.splitn(3, ' ').nth(2).unwrap()).unwrap();
        let told: Vec<_> = told.as_object().unwrap().keys().collect();
        assert_eq!(told, ["certificate", "endpoint", "room", "version"]);
        let found = described(&nonce, &answer).unwrap();
        assert_eq!(
            (found.room, &found.fingerprint, found.secret),
            (invite.room, &invite.fingerprint, Uuid::nil())
        );
        let short = format!("{LIST} {nonce}");
        assert!(describe(&invite, &short).is_none(), "amplifies");
        assert_eq!(game(invite.room), game(found.room));
    }

    #[test]
    fn a_code_survives_people() {
        let address = Ipv4Addr::new(192, 168, 1, 20);
        let key = Key([0, 1, 2, 0xfd, 0xfe, 0xff]);
        let text = code(address, &key);
        assert_eq!(text.len(), 19);
        for typed in [
            text.clone(),
            text.to_lowercase(),
            text.replace('-', " "),
            text.replace('-', ""),
            text.replace('0', "o").replace('1', "l"),
            format!(" {text}\n"),
            format!("Join with \"{text}\", see you at seven!"),
        ] {
            let (found, read) = read_code(&typed).unwrap_or_else(|| panic!("{typed}"));
            assert_eq!((found, read.0), (address, key.0), "{typed}");
        }
        for wrong in ["", "GQKM7G", &text[1..], "hello-there-my-friend"] {
            assert!(read_code(wrong).is_none(), "{wrong}");
        }
    }
}
