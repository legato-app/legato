//! The file sync's wire over a real network (`docs/file-send.md`): this device's interfaces as `same_link` reads them,
//! the address to dial from, and the data flows of a session over TCP (`filesxfer::Flows`), on the side that dials
//! (`Dialed`) and on the side whose listener accepts (`Handed`).

use crate::files::{self, Channel, Token, Trusted};
use crate::filesxfer::Flows;
use anyhow::{Result, anyhow};
use async_trait::async_trait;
use music_core::filesync::link::{Interface, Kind, link};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::TcpStream;
use tokio::sync::mpsc;

/// What kind of link an interface is, by its name alone: what a system that says nothing else (macOS, Android until its
/// network's transport is read) leaves. A name nobody knows is `Other`, never a link.
pub fn kind_by_name(name: &str) -> Kind {
    let name = name.to_ascii_lowercase();
    let starts = |prefixes: &[&str]| prefixes.iter().any(|prefix| name.starts_with(prefix));
    if starts(&[
        "tun",
        "tap",
        "wg",
        "utun",
        "ipsec",
        "ppp",
        "tailscale",
        "zt",
        "nordlynx",
        "proton",
    ]) {
        Kind::Vpn
    } else if starts(&[
        "rmnet",
        "ccmni",
        "pdp",
        "wwan",
        "clat",
        "v4-rmnet",
        "seth",
        "rev_rmnet",
    ]) {
        Kind::Cellular
    } else if starts(&["wlan", "wlp", "wl", "swlan", "ap", "softap", "p2p-wlan"]) {
        Kind::Wifi
    } else if starts(&["eth", "enp", "eno", "ens", "enx", "en"]) {
        Kind::Ethernet
    } else {
        Kind::Other
    }
}

/// Linux: `/sys/class/net/<name>/type` 1 is Ethernet's framing (Wi-Fi included, which has a `wireless` folder); a
/// bridge or a virtual pair also says 1, so the name still rules them out. Unreadable (Android's apps): the name alone.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn kind_of(name: &str, _index: u32) -> Kind {
    let by_name = kind_by_name(name);
    let class = std::path::Path::new("/sys/class/net").join(name);
    if matches!(by_name, Kind::Vpn | Kind::Cellular) {
        return by_name;
    }
    let Ok(framing) = std::fs::read_to_string(class.join("type")) else {
        return by_name;
    };
    if framing.trim() != "1" {
        return Kind::Other;
    }
    let virtual_link = [
        "docker", "veth", "br-", "virbr", "vmnet", "vboxnet", "lxc", "cni", "flannel",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
        || class.join("bridge").exists();
    if virtual_link {
        Kind::Other
    } else if class.join("wireless").exists() || class.join("phy80211").exists() {
        Kind::Wifi
    } else {
        Kind::Ethernet
    }
}

/// Windows: the interface's type (6 Ethernet, 71 Wi-Fi) and only a real card with its connector (a VPN's virtual adapter
/// says 6 too, without hardware).
#[cfg(windows)]
fn kind_of(_name: &str, index: u32) -> Kind {
    windows_kinds()
        .into_iter()
        .find(|(own, _)| *own == index)
        .map_or(Kind::Other, |(_, kind)| kind)
}

#[cfg(windows)]
fn windows_kinds() -> Vec<(u32, Kind)> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        FreeMibTable, GetIfTable2, MIB_IF_TABLE2,
    };
    const HARDWARE: u8 = 1;
    const CONNECTOR_PRESENT: u8 = 1 << 2;
    let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
    // SAFETY: GetIfTable2 allocates the table and writes its address; on success it is read for NumEntries rows, then
    // given back to FreeMibTable once, and never read after.
    unsafe {
        if GetIfTable2(&mut table) != 0 || table.is_null() {
            return Vec::new();
        }
        let rows =
            std::slice::from_raw_parts((*table).Table.as_ptr(), (*table).NumEntries as usize);
        let kinds = rows
            .iter()
            .map(|row| {
                let flags = row.InterfaceAndOperStatusFlags._bitfield;
                let real_card = flags & HARDWARE != 0 && flags & CONNECTOR_PRESENT != 0;
                let kind = match (row.Type, real_card) {
                    (6, true) => Kind::Ethernet,
                    (71, true) => Kind::Wifi,
                    _ => Kind::Other,
                };
                (row.InterfaceIndex, kind)
            })
            .collect();
        FreeMibTable(table as *const core::ffi::c_void);
        kinds
    }
}

#[cfg(not(any(target_os = "linux", target_os = "android", windows)))]
fn kind_of(name: &str, _index: u32) -> Kind {
    kind_by_name(name)
}

/// This device's interfaces, each address apart, as the system says them now.
pub fn interfaces() -> Vec<Interface> {
    let Ok(listed) = if_addrs::get_if_addrs() else {
        return Vec::new();
    };
    listed
        .into_iter()
        .map(|interface| {
            let index = interface.index.unwrap_or(0);
            let prefix = match &interface.addr {
                if_addrs::IfAddr::V4(v4) => v4.prefixlen,
                if_addrs::IfAddr::V6(v6) => v6.prefixlen,
            };
            Interface {
                addr: interface.ip(),
                prefix,
                kind: if interface.is_loopback() {
                    Kind::Other
                } else {
                    kind_of(&interface.name, index)
                },
                up: interface.is_oper_up(),
                point_to_point: interface.is_p2p(),
                index,
            }
        })
        .collect()
}

/// The address to dial `peer` from: one of this device's that is on a link with it (`link`), or None (a VPN, mobile
/// data, another network: the files don't go).
pub fn local_for(peer: SocketAddr, listed: &[Interface]) -> Option<SocketAddr> {
    listed.iter().find_map(|interface| {
        let local = match interface.addr {
            std::net::IpAddr::V6(v6) if v6.segments()[0] & 0xffc0 == 0xfe80 => {
                SocketAddr::V6(std::net::SocketAddrV6::new(v6, 0, 0, interface.index))
            }
            ip => SocketAddr::new(ip, 0),
        };
        link(local, peer, listed).map(|_| local)
    })
}

/// The trusted device as the dialing side keeps it for a whole session (`files::Trusted` borrows it each time).
#[derive(Clone)]
pub struct Peer {
    pub me: String,
    pub peer: String,
    pub key: [u8; 32],
    pub files: u32,
    pub addr: SocketAddr,
    pub local: SocketAddr,
}

/// This device's interfaces, listed again at each question.
pub type Listing = Arc<dyn Fn() -> Vec<Interface> + Send + Sync>;

impl Peer {
    fn trusted<'a>(
        &'a self,
        interfaces: &'a (dyn Fn() -> Vec<Interface> + Send + Sync),
    ) -> Trusted<'a> {
        Trusted {
            me: &self.me,
            peer: &self.peer,
            key: &self.key,
            files: self.files,
            interfaces,
        }
    }

    /// Opens the session: its control and the flows that follow it.
    pub async fn open(&self, listing: Listing) -> Result<(Channel<TcpStream>, Dialed)> {
        let (control, token) =
            files::control(self.addr, self.local, &self.trusted(listing.as_ref())).await?;
        Ok((
            control,
            Dialed {
                peer: self.clone(),
                listing,
                token,
            },
        ))
    }
}

/// The flows of a session this device opened: each one dialed when the exchange asks.
pub struct Dialed {
    peer: Peer,
    listing: Listing,
    token: Token,
}

#[async_trait]
impl Flows<TcpStream> for Dialed {
    async fn next(&mut self) -> Result<Channel<TcpStream>> {
        files::flow(
            self.peer.addr,
            self.peer.local,
            &self.peer.trusted(self.listing.as_ref()),
            self.token,
        )
        .await
    }
}

/// The flows of a session the other device opened: its listener accepts them and hands over those with this session's
/// token (`handed`).
pub struct Handed {
    flows: mpsc::Receiver<Channel<TcpStream>>,
}

/// A session's flows, as the listener hands them over, and where the exchange takes them from.
pub fn handed() -> (mpsc::Sender<Channel<TcpStream>>, Handed) {
    let (sender, flows) = mpsc::channel(8);
    (sender, Handed { flows })
}

#[async_trait]
impl Flows<TcpStream> for Handed {
    async fn next(&mut self) -> Result<Channel<TcpStream>> {
        // The sender dials a flow when asked; one that never comes is a cut, which the exchange's deadlines also see.
        tokio::time::timeout(std::time::Duration::from_secs(30), self.flows.recv())
            .await
            .map_err(|_| anyhow!(files::Cut))?
            .ok_or_else(|| anyhow!(files::Cut))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::IpAddr;

    fn interface(addr: &str, prefix: u8, kind: Kind) -> Interface {
        Interface {
            addr: addr.parse().unwrap(),
            prefix,
            kind,
            up: true,
            point_to_point: false,
            index: 3,
        }
    }

    #[test]
    fn names_say_the_kind_and_a_tunnel_or_mobile_data_is_never_a_link() {
        assert_eq!(kind_by_name("wlan0"), Kind::Wifi);
        assert_eq!(kind_by_name("en0"), Kind::Ethernet);
        assert_eq!(kind_by_name("eth1"), Kind::Ethernet);
        assert_eq!(kind_by_name("utun3"), Kind::Vpn);
        assert_eq!(kind_by_name("tun0"), Kind::Vpn);
        assert_eq!(kind_by_name("wg0"), Kind::Vpn);
        assert_eq!(kind_by_name("rmnet_data0"), Kind::Cellular);
        assert_eq!(kind_by_name("ccmni1"), Kind::Cellular);
        assert_eq!(kind_by_name("docker0"), Kind::Other);
        assert_eq!(kind_by_name("lo"), Kind::Other);
        assert_eq!(kind_by_name("awdl0"), Kind::Other);
    }

    #[test]
    fn the_local_address_is_the_one_on_the_peers_link() {
        let listed = [
            interface("10.8.0.2", 24, Kind::Vpn),
            interface("192.168.1.20", 24, Kind::Wifi),
            interface("172.17.0.1", 16, Kind::Other),
        ];
        let peer: SocketAddr = "192.168.1.30:47822".parse().unwrap();
        assert_eq!(
            local_for(peer, &listed).map(|local| local.ip()),
            Some("192.168.1.20".parse::<IpAddr>().unwrap())
        );
        // Behind the VPN or on another network: nothing to dial from.
        assert_eq!(local_for("10.8.0.9:47822".parse().unwrap(), &listed), None);
        assert_eq!(
            local_for("172.17.0.5:47822".parse().unwrap(), &listed),
            None
        );
        assert_eq!(local_for("8.8.8.8:47822".parse().unwrap(), &listed), None);
    }

    #[test]
    fn an_ipv6_link_local_address_is_dialed_from_with_its_interface() {
        let listed = [interface("fe80::1", 64, Kind::Ethernet)];
        let peer = SocketAddr::V6(std::net::SocketAddrV6::new(
            "fe80::2".parse().unwrap(),
            47822,
            0,
            3,
        ));
        let local = local_for(peer, &listed).unwrap();
        assert!(matches!(local, SocketAddr::V6(v6) if v6.scope_id() == 3));
    }

    #[test]
    fn this_machines_interfaces_are_listed_without_panicking() {
        // Whatever the machine has: loopback is never a link.
        assert!(
            interfaces()
                .iter()
                .filter(|interface| interface.addr.is_loopback())
                .all(|interface| interface.kind == Kind::Other)
        );
    }

    #[tokio::test]
    async fn handed_flows_come_in_order_and_a_closed_listener_is_a_cut() {
        let (sender, mut flows) = handed();
        drop(sender);
        assert!(flows.next().await.is_err());
    }
}
