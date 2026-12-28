//! Finding the DM again after their network address changed (R253).
//!
//! An invitation names the DM's address, and home routers hand out new ones. A player's helper
//! that can't reach the room asks the local network for it over UDP. The question carries a hash
//! of the room's ID with a fresh number, so nobody listening learns the ID, and only a host of
//! that room can tell it is meant. The answer is a hint and proves nothing: the player still
//! connects over TLS and checks the certificate from the invitation.
use super::{B64, Invite};
use base64::Engine;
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
/// same computer goes without, and players then need the invitation as before.
pub(super) fn answer(invite: &Invite) {
    if invite.endpoint.ip().is_loopback() {
        return;
    }
    let invite = invite.clone();
    tokio::spawn(async move {
        let Ok(socket) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, PORT)).await else {
            return;
        };
        let mut buffer = [0; 256];
        loop {
            // Windows reports a refused earlier answer as an error here.
            let Ok((size, from)) = socket.recv_from(&mut buffer).await else {
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            };
            let text = std::str::from_utf8(&buffer[..size]).unwrap_or_default();
            if let Some(reply) = reply(&invite, text) {
                let _ = socket.send_to(reply.as_bytes(), from).await;
            }
        }
    });
}

/// Asks the local network where the room is now. Gives up after a second.
pub(super) async fn find(invite: &Invite) -> Option<SocketAddr> {
    let SocketAddr::V4(old) = invite.endpoint else {
        return None;
    };
    let nonce = Uuid::new_v4().simple().to_string();
    let question = format!("{ASK} {nonce} {}", proof(invite.room, &nonce, ASK));
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await.ok()?;
    socket.set_broadcast(true).ok()?;
    // The network this computer would reach the old address through, beside the general one, in
    // case a virtual network takes the general broadcast.
    let mut places = vec![Ipv4Addr::BROADCAST, neighbours(*old.ip())];
    let probe = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).await.ok()?;
    if probe.connect(old).await.is_ok()
        && let Ok(SocketAddr::V4(own)) = probe.local_addr()
    {
        places.push(neighbours(*own.ip()));
        places.push(*own.ip()); // The DM may be on this same computer.
    }
    places.dedup();
    for place in places {
        let to = SocketAddrV4::new(place, PORT);
        let _ = socket.send_to(question.as_bytes(), to).await;
    }
    let listen = async {
        let mut buffer = [0; 256];
        loop {
            let Ok((size, _)) = socket.recv_from(&mut buffer).await else {
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            };
            let text = std::str::from_utf8(&buffer[..size]).unwrap_or_default();
            if let Some(found) = endpoint(invite.room, &nonce, text) {
                return found;
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(1), listen)
        .await
        .ok()
}

/// Everyone on a home network, whose addresses differ only in the last number.
fn neighbours(ip: Ipv4Addr) -> Ipv4Addr {
    let [a, b, c, _] = ip.octets();
    Ipv4Addr::new(a, b, c, 255)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_same_room_answers() {
        let room = Uuid::new_v4();
        let invite = |room| Invite {
            version: super::super::VERSION,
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
}
