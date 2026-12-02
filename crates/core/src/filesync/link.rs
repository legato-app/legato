//! Files only travel straight between two devices on one local link (Wi-Fi, a cable, a phone's hotspot): never over the
//! internet, mobile data, a VPN or a relay, and "a private address" is not enough to say so (a VPN gives private
//! addresses, and so may a mobile carrier). `same_link` is the rule, pure: the caller lists its interfaces (the system's
//! own answers, `if-addrs` and the platform's interface kinds) and asks about each connection, on both ends.
//!
//! What it does not do, and the caller must: send with `IP_TTL = 1` (a packet dies at the first router), and `bind` the
//! socket on the interface's address before it connects.

use std::net::IpAddr;

/// What kind of link an interface is, as the platform says it (Windows `IfType` 6 or 71 and hardware, Linux
/// `/sys/class/net/<name>/type` 1 and not `tun`/`wg`/`docker`, macOS without `utun`, Android by its network's transport).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Ethernet,
    Wifi,
    /// Mobile data (Android's `TRANSPORT_CELLULAR`).
    Cellular,
    /// A VPN or a tunnel, point to point or not (WireGuard may not say so), `TRANSPORT_VPN`, `utun`, `tun`, `wg`.
    Vpn,
    /// Loopback, a virtual bridge (`docker`), anything else.
    Other,
}

/// One interface of this device with one of its addresses (an interface with two addresses is two of these).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Interface {
    pub addr: IpAddr,
    /// Bits of the subnet mask.
    pub prefix: u8,
    pub kind: Kind,
    pub up: bool,
    pub point_to_point: bool,
}

/// The mesh VPNs' (Tailscale, a carrier's NAT) 100.64.0.0/10: never a local link, whatever the interface says.
fn shared_address_space(ip: IpAddr) -> bool {
    matches!(ip, IpAddr::V4(v4) if v4.octets()[0] == 100 && v4.octets()[1] & 0xc0 == 0x40)
}

/// The same address with an IPv4-mapped IPv6 one written as the IPv4 it is.
fn plain(ip: IpAddr) -> IpAddr {
    ip.to_canonical()
}

fn bits(ip: IpAddr) -> u128 {
    match ip {
        IpAddr::V4(v4) => u128::from(u32::from(v4)),
        IpAddr::V6(v6) => u128::from(v6),
    }
}

/// `peer` is in the subnet `of.addr/of.prefix` (the same family, a prefix that says something).
fn in_subnet(of: &Interface, peer: IpAddr) -> bool {
    let (own, width) = match (plain(of.addr), plain(peer)) {
        (IpAddr::V4(_), IpAddr::V4(_)) => (plain(of.addr), 32),
        (IpAddr::V6(_), IpAddr::V6(_)) => (plain(of.addr), 128),
        _ => return false,
    };
    if of.prefix == 0 || u32::from(of.prefix) > width {
        return false;
    }
    let host_bits = width - u32::from(of.prefix);
    bits(own) >> host_bits == bits(plain(peer)) >> host_bits
}

/// An address that could be another device on the link: not this one, not a multicast, loopback or unspecified one, and
/// not the mesh VPNs' range.
fn is_a_neighbour(ip: IpAddr, local: IpAddr) -> bool {
    let ip = plain(ip);
    ip != plain(local) && !ip.is_multicast() && !ip.is_loopback() && !ip.is_unspecified() && !shared_address_space(ip)
}

/// The interface `local` (the socket's own address) and `peer` are on together, or None: the interface is up, not point
/// to point, Ethernet or Wi-Fi; `local` is its address and `peer` is in its subnet. The caller binds on that address.
pub fn link(local: IpAddr, peer: IpAddr, interfaces: &[Interface]) -> Option<&Interface> {
    if !is_a_neighbour(peer, local) || shared_address_space(plain(local)) {
        return None;
    }
    interfaces.iter().find(|interface| {
        interface.up && !interface.point_to_point && matches!(interface.kind, Kind::Ethernet | Kind::Wifi) && plain(interface.addr) == plain(local) && in_subnet(interface, peer)
    })
}

/// Are `local` and `peer` on one local link? The rule above, for each connection, on both ends.
pub fn same_link(local: IpAddr, peer: IpAddr, interfaces: &[Interface]) -> bool {
    link(local, peer, interfaces).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    fn on(addr: &str, prefix: u8, kind: Kind) -> Interface {
        Interface { addr: ip(addr), prefix, kind, up: true, point_to_point: false }
    }

    #[test]
    fn two_devices_in_one_subnet_on_wifi_or_a_cable_are_on_one_link() {
        let wifi = [on("192.168.1.5", 24, Kind::Wifi)];
        assert!(same_link(ip("192.168.1.5"), ip("192.168.1.9"), &wifi));
        assert!(same_link(ip("10.0.0.5"), ip("10.0.0.200"), &[on("10.0.0.5", 24, Kind::Ethernet)]));
        // The interface the caller binds on comes back.
        assert_eq!(link(ip("192.168.1.5"), ip("192.168.1.9"), &wifi).map(|interface| interface.kind), Some(Kind::Wifi));
    }

    #[test]
    fn another_subnet_is_another_link() {
        let wifi = [on("192.168.1.5", 24, Kind::Wifi)];
        assert!(!same_link(ip("192.168.1.5"), ip("192.168.2.9"), &wifi), "a guest Wi-Fi, a VLAN");
        assert!(!same_link(ip("192.168.1.5"), ip("8.8.8.8"), &wifi), "the internet");
        assert!(same_link(ip("192.168.0.5"), ip("192.168.1.9"), &[on("192.168.0.5", 23, Kind::Wifi)]), "a /23 holds both");
    }

    #[test]
    fn a_vpn_is_no_link_even_with_a_subnet_that_matches() {
        let vpn = [on("10.8.0.2", 24, Kind::Vpn)];
        assert!(!same_link(ip("10.8.0.2"), ip("10.8.0.1"), &vpn), "a /24 VPN");
        // A tunnel the system says is Ethernet but point to point.
        let tunnel = Interface { point_to_point: true, ..on("10.9.0.2", 24, Kind::Ethernet) };
        assert!(!same_link(ip("10.9.0.2"), ip("10.9.0.1"), &[tunnel]));
    }

    #[test]
    fn a_point_to_point_or_a_down_interface_is_no_link() {
        let p2p = Interface { point_to_point: true, ..on("192.168.1.5", 24, Kind::Wifi) };
        assert!(!same_link(ip("192.168.1.5"), ip("192.168.1.9"), &[p2p]));
        let down = Interface { up: false, ..on("192.168.1.5", 24, Kind::Wifi) };
        assert!(!same_link(ip("192.168.1.5"), ip("192.168.1.9"), &[down]));
    }

    #[test]
    fn mobile_data_is_never_a_link_even_in_a_10_range() {
        let cellular = [on("10.20.30.40", 8, Kind::Cellular)];
        assert!(!same_link(ip("10.20.30.40"), ip("10.1.1.1"), &cellular));
        assert!(!same_link(ip("10.20.30.40"), ip("10.20.30.41"), &cellular));
        // Nor the other kinds: loopback, a docker bridge.
        assert!(!same_link(ip("172.17.0.1"), ip("172.17.0.2"), &[on("172.17.0.1", 16, Kind::Other)]));
    }

    #[test]
    fn a_phones_hotspot_is_a_link_between_the_two_devices_and_costs_no_data() {
        // The sharing phone is the access point of its own Wi-Fi; the other device is a client of it.
        assert!(same_link(ip("192.168.43.1"), ip("192.168.43.37"), &[on("192.168.43.1", 24, Kind::Wifi), on("10.77.1.9", 8, Kind::Cellular)]));
        assert!(same_link(ip("192.168.43.37"), ip("192.168.43.1"), &[on("192.168.43.37", 24, Kind::Wifi)]));
    }

    #[test]
    fn with_two_interfaces_the_socket_must_be_on_the_one_that_holds_the_peer() {
        let both = [on("192.168.1.5", 24, Kind::Wifi), on("10.0.0.5", 24, Kind::Ethernet), on("10.8.0.2", 24, Kind::Vpn)];
        assert!(same_link(ip("10.0.0.5"), ip("10.0.0.9"), &both));
        assert!(same_link(ip("192.168.1.5"), ip("192.168.1.9"), &both));
        // The socket left by the Wi-Fi to a peer of the cable's subnet: it would cross a router or a tunnel.
        assert!(!same_link(ip("192.168.1.5"), ip("10.0.0.9"), &both));
        // The route the system chose is the VPN's.
        assert!(!same_link(ip("10.8.0.2"), ip("10.8.0.1"), &both));
        // An address of this device that no interface holds.
        assert!(!same_link(ip("192.168.1.77"), ip("192.168.1.9"), &both));
    }

    #[test]
    fn an_ipv4_address_written_as_ipv6_is_the_same_address() {
        let wifi = [on("192.168.1.5", 24, Kind::Wifi)];
        assert!(same_link(ip("192.168.1.5"), ip("::ffff:192.168.1.9"), &wifi));
        assert!(same_link(ip("::ffff:192.168.1.5"), ip("192.168.1.9"), &wifi));
        assert!(!same_link(ip("192.168.1.5"), ip("::ffff:192.168.2.9"), &wifi));
        // An IPv6 peer on an IPv4 interface is no neighbour.
        assert!(!same_link(ip("192.168.1.5"), ip("fd00::9"), &wifi));
    }

    #[test]
    fn a_mesh_vpns_range_is_refused_whatever_the_interface_says() {
        let mesh = [on("100.64.1.1", 10, Kind::Ethernet)];
        assert!(!same_link(ip("100.64.1.1"), ip("100.64.1.2"), &mesh));
        assert!(!same_link(ip("100.100.1.1"), ip("100.127.255.254"), &[on("100.100.1.1", 10, Kind::Wifi)]));
        // Just above the range, 100.128/9 is an ordinary address: judged by its subnet like any other.
        assert!(same_link(ip("100.128.0.1"), ip("100.128.0.2"), &[on("100.128.0.1", 24, Kind::Ethernet)]));
    }

    #[test]
    fn a_link_local_address_is_on_the_link_and_the_device_itself_is_not_a_neighbour() {
        // A cable between two devices with no router: 169.254/16 on both.
        assert!(same_link(ip("169.254.10.1"), ip("169.254.20.2"), &[on("169.254.10.1", 16, Kind::Ethernet)]));
        // IPv6: the same /64.
        assert!(same_link(ip("fe80::1"), ip("fe80::2"), &[on("fe80::1", 64, Kind::Wifi)]));
        assert!(!same_link(ip("fe80::1"), ip("fe80:0:0:1::2"), &[on("fe80::1", 64, Kind::Wifi)]), "another /64");
        let wifi = [on("192.168.1.5", 24, Kind::Wifi)];
        assert!(!same_link(ip("192.168.1.5"), ip("192.168.1.5"), &wifi), "itself");
        assert!(!same_link(ip("192.168.1.5"), ip("127.0.0.1"), &wifi), "loopback");
        assert!(!same_link(ip("192.168.1.5"), ip("224.0.0.251"), &wifi), "multicast");
    }

    #[test]
    fn a_prefix_that_says_nothing_or_too_much_is_no_subnet() {
        assert!(!same_link(ip("192.168.1.5"), ip("192.168.1.9"), &[on("192.168.1.5", 0, Kind::Wifi)]), "/0 is the whole internet");
        assert!(!same_link(ip("192.168.1.5"), ip("192.168.1.9"), &[on("192.168.1.5", 33, Kind::Wifi)]));
        assert!(!same_link(ip("192.168.1.5"), ip("192.168.1.9"), &[on("192.168.1.5", 32, Kind::Wifi)]), "a /32 holds only itself");
        assert!(!same_link(ip("192.168.1.5"), ip("192.168.1.9"), &[]));
    }
}
