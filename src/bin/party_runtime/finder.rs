//! Finding the DM's game on the network.
//!
//! An invitation names the DM's address, and home routers hand out new ones. A player's helper
//! that can't reach the room asks the local network for it over UDP (R253). The question carries a
//! hash of the room's ID with a fresh number, so nobody listening learns the ID, and only a host of
//! that room can tell it is meant. The answer is a hint and proves nothing: the player still
//! connects over TLS and checks the certificate from the invitation.
//!
//! Two more questions replace the long invitation (R268). Anyone may ask which games are open; the
//! answer holds no secret, so the DM lets in who asks to join (`lan.rs`). Or the player has the
//! short code, which holds the DM's address and a key. Both sides prove they know the key, which
//! vouches for the certificate in the answer. A host answers only while invitations are open.
use super::{B64, Invite, lan, phone};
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
const CODE: &str = "aurora-code.1";
const ROOM: &str = "aurora-room.1";
/// Under what every network carries in one piece, Tailscale included.
const QUESTION: usize = 1200;
const PACKET: usize = 1500;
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
    let computer = phone::computer_name().unwrap_or_default().trim().to_owned();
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
                    let key = saved.code.as_ref().filter(|_| saved.invites_open)?;
                    describe(&saved.invite, key, &computer, text)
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
    computer: String,
    version: u16,
    room: Uuid,
    endpoint: SocketAddr,
    certificate: String,
}

impl Room {
    fn invite(self, secret: Uuid) -> Option<(String, Invite)> {
        let der = B64.decode(&self.certificate).ok()?;
        let invite = Invite {
            version: self.version,
            room: self.room,
            endpoint: self.endpoint,
            secret,
            fingerprint: B64.encode(Sha256::digest(&der)),
            certificate: self.certificate,
        };
        // Whatever else is on the network names the computer, so keep it short and plain.
        let computer = self.computer.chars().filter(|c| !c.is_control());
        Some((computer.take(60).collect(), invite))
    }
}

/// The answer to someone who asks for open games, or who has this room's code.
fn describe(invite: &Invite, key: &Key, computer: &str, text: &str) -> Option<String> {
    let mut words = text.split(' ');
    let (kind, nonce) = (words.next()?, words.next()?);
    if nonce.len() != 32 {
        return None;
    }
    let known = match kind {
        LIST => false,
        CODE if words.next()? == key.seal(CODE, nonce, "") => true,
        _ => return None,
    };
    let room = Room {
        computer: computer.to_owned(),
        version: invite.version,
        room: invite.room,
        endpoint: invite.endpoint,
        certificate: invite.certificate.clone(),
    };
    let room = serde_json::to_string(&room).ok()?;
    let seal = match known {
        true => key.seal(ROOM, nonce, &room),
        false => "-".into(),
    };
    let answer = format!("{ROOM} {nonce} {seal} {room}");
    (answer.len() <= text.len()).then_some(answer)
}

/// The seal and the room of an answer to this question.
fn described<'a>(nonce: &str, text: &'a str) -> Option<(&'a str, &'a str)> {
    let mut words = text.splitn(4, ' ');
    let (kind, asked) = (words.next()?, words.next()?);
    let (seal, room) = (words.next()?, words.next()?);
    (kind == ROOM && asked == nonce).then_some((seal, room))
}

/// Every open game on these networks, with the computer it runs on. The invitations have no
/// secret, so joining with one asks the DM.
pub(super) async fn rooms(own: &[Ipv4Addr]) -> Vec<(String, Invite)> {
    let nonce = nonce();
    let question = pad(format!("{LIST} {nonce}"));
    let mut searches = tokio::task::JoinSet::new();
    // One socket for each network. Otherwise a virtual one can take the broadcast.
    let own = own.iter().filter(|ip| !ip.is_loopback()).copied();
    for ip in std::iter::once(Ipv4Addr::UNSPECIFIED).chain(own) {
        let (nonce, question) = (nonce.clone(), question.clone());
        searches.spawn(async move {
            let mut found = Vec::new();
            let Ok(socket) = UdpSocket::bind((ip, 0)).await else {
                return found;
            };
            let _ = socket.set_broadcast(true);
            let mut places = vec![Ipv4Addr::BROADCAST];
            if !ip.is_unspecified() {
                places.extend([neighbours(ip), ip]);
            }
            listen(&socket, &question, &places, SEARCH, |text| {
                let room = described(&nonce, text).and_then(|(_, room)| {
                    let room: Room = serde_json::from_str(room).ok()?;
                    room.invite(Uuid::nil())
                });
                found.extend(room);
                false
            })
            .await;
            found
        });
    }
    let mut all: Vec<(String, Invite)> = Vec::new();
    for (computer, invite) in searches.join_all().await.into_iter().flatten() {
        if !all.iter().any(|(_, known)| known.room == invite.room) {
            all.push((computer, invite));
        }
    }
    all.sort_by(|a, b| a.0.cmp(&b.0));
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
    /// What a player with the code sends to join, as the secret of a long invitation.
    pub(super) fn secret(&self) -> Uuid {
        let digest = Sha256::digest([b"aurora-secret.1".as_slice(), &self.0].concat());
        Uuid::from_slice(&digest[..16]).unwrap()
    }
    fn seal(&self, kind: &str, nonce: &str, text: &str) -> String {
        let inner = Sha256::digest(format!("{kind} {nonce} {text}"));
        B64.encode(Sha256::digest([self.0.as_slice(), &inner].concat()))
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
/// address, from the network around it.
pub(super) async fn open(address: Ipv4Addr, key: &Key) -> Option<Invite> {
    let nonce = nonce();
    let question = pad(format!("{CODE} {nonce} {}", key.seal(CODE, &nonce, "")));
    let mut places = around(address).await;
    places.insert(0, address);
    ask(&question, places, Duration::from_secs(3), |text| {
        let (seal, room) = described(&nonce, text)?;
        if seal != key.seal(ROOM, &nonce, room) {
            return None;
        }
        let room: Room = serde_json::from_str(room).ok()?;
        Some(room.invite(key.secret())?.1)
    })
    .await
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
    fn a_list_shows_the_room_but_no_secret() {
        let (invite, key, nonce) = (hosted(), Key::new(), nonce());
        let question = pad(format!("{LIST} {nonce}"));
        // The longest name a computer can have.
        let answer = describe(&invite, &key, &"W".repeat(63), &question).unwrap();
        assert!(answer.len() <= question.len());
        assert!(!answer.contains(&invite.secret.to_string()));
        assert!(!answer.contains(&key.secret().to_string()));
        let (_, room) = described(&nonce, &answer).unwrap();
        let (_, found) = serde_json::from_str::<Room>(room)
            .unwrap()
            .invite(Uuid::nil())
            .unwrap();
        assert_eq!(
            (found.room, found.fingerprint),
            (invite.room, invite.fingerprint.clone())
        );
        let short = format!("{LIST} {nonce}");
        assert!(
            describe(&invite, &key, "den", &short).is_none(),
            "amplifies"
        );
    }

    #[test]
    fn only_the_code_opens_its_room() {
        let (invite, key, nonce) = (hosted(), Key::new(), nonce());
        let ask = |key: &Key| pad(format!("{CODE} {nonce} {}", key.seal(CODE, &nonce, "")));
        let answer = describe(&invite, &key, "den", &ask(&key)).unwrap();
        let (seal, room) = described(&nonce, &answer).unwrap();
        assert_eq!(seal, key.seal(ROOM, &nonce, room));
        assert_ne!(seal, Key::new().seal(ROOM, &nonce, room));
        assert!(describe(&invite, &key, "den", &ask(&Key::new())).is_none());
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
