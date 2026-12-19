//! 리스너를 닫아도 그때 열린 문서는 남는다. 서버와 GUI 는 각자 연 리스너의 수명을 기록한다.

use std::collections::VecDeque;
use std::sync::{LazyLock, Mutex};
use crate::server::{hub, serve::now_ms};

const LIMIT: usize = 2048;
pub(crate) const REFRESH: &str = "Refresh the page in the browser tile and try again.";
const DENIED: &str = "Page unavailable.";

use std::net::{IpAddr, ToSocketAddrs};

pub(crate) fn public_url(raw: &str) -> Option<String> {
    if crate::web_tile::local_page(raw) { return Some(raw.to_owned()); }
    let mut u = tauri::Url::parse(&crate::web_tile::browser_url(raw)?).ok()?;
    u.set_password(None).ok()?;
    u.set_username("").ok()?;
    Some(u.into())
}

fn local_ips() -> Option<Vec<IpAddr>> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::NetworkManagement::IpHelper::{GetUnicastIpAddressTable, FreeMibTable};
        use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6, AF_UNSPEC};
        let mut table = std::ptr::null_mut();
        // SAFETY: 성공 때 OS 가 준 행 수만큼 읽고 주소를 복사한 뒤 표를 돌려준다.
        unsafe {
            if GetUnicastIpAddressTable(AF_UNSPEC, &mut table) != 0 || table.is_null() { return None; }
            let rows = std::slice::from_raw_parts((*table).Table.as_ptr(), (*table).NumEntries as usize);
            let ips = rows.iter().filter_map(|row| match row.Address.si_family {
                AF_INET => Some(IpAddr::from(row.Address.Ipv4.sin_addr.S_un.S_addr.to_ne_bytes())),
                AF_INET6 => Some(IpAddr::from(row.Address.Ipv6.sin6_addr.u.Byte).to_canonical()),
                _ => None,
            }).collect();
            FreeMibTable(table.cast());
            Some(ips)
        }
    }
    #[cfg(not(windows))]
    { None }
}

fn tailnet(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => a.octets()[0] == 100 && (64..=127).contains(&a.octets()[1]),
        IpAddr::V6(a) => a.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}

// 루프백에만 포워드 이력을 적용한다. 외부 서버는 포트 번호가 같아도 다른 대상이다.
fn classify(host: &str, own_port: bool, magic: Option<&str>, local: &[IpAddr], resolved: &[IpAddr]) -> Result<bool, &'static str> {
    let host = host.trim_end_matches('.');
    if magic.is_some_and(|name| {
        let name = name.trim_end_matches('.');
        host.eq_ignore_ascii_case(name) || name.split('.').next().is_some_and(|s| host.eq_ignore_ascii_case(s))
    }) { return Err(DENIED); }
    let mut loopback = host.eq_ignore_ascii_case("localhost") || host.to_ascii_lowercase().ends_with(".localhost");
    for ip in resolved.iter().map(IpAddr::to_canonical) {
        loopback |= ip.is_loopback() || ip.is_unspecified();
        // 이 앱의 원격이 꺼져 있어도 같은 PC 의 다른 Aynx 가 tailnet 주소로 화면을 내보낼 수 있다.
        if local.contains(&ip) && (own_port || tailnet(ip)) { return Err(DENIED); }
    }
    if loopback && own_port { return Err(DENIED); }
    Ok(loopback)
}

struct Period {
    id: u64,
    port: u16,
    alias: Option<String>,
    start: u64,
    end: Option<u64>,
}

#[derive(Default)]
struct History {
    since: u64,
    next: u64,
    periods: VecDeque<Period>,
    overflow: usize,
}

impl History {
    fn start(&mut self, port: u16, alias: Option<String>, start: u64) -> u64 {
        if self.periods.len() == LIMIT {
            let Some(i) = self.periods.iter().position(|p| p.end.is_some()) else {
                self.overflow += 1;
                return 0;
            };
            if let Some(end) = self.periods.remove(i).and_then(|p| p.end) {
                self.since = self.since.max(end.saturating_add(1));
            }
        }
        self.next += 1;
        self.periods.push_back(Period { id: self.next, port, alias, start, end: None });
        self.next
    }

    fn stop(&mut self, id: u64, now: u64) {
        if id == 0 {
            self.overflow -= 1;
            self.since = self.since.max(now.saturating_add(1));
        } else if let Some(p) = self.periods.iter_mut().find(|p| p.id == id) {
            p.end = Some(now.max(p.start));
        }
    }

    fn check(&self, port: u16, nav: u64, now: u64, granted: impl Fn(&str) -> bool) -> Result<(), &'static str> {
        if nav < self.since || nav > now || nav == 0 || self.overflow > 0 {
            return Err(REFRESH);
        }
        for p in &self.periods {
            if p.port == port && p.end.is_none_or(|end| end >= nav)
                && !p.alias.as_deref().is_some_and(|a| !a.is_empty() && granted(a))
            {
                return Err(DENIED);
            }
        }
        Ok(())
    }
}

static HISTORY: LazyLock<Mutex<History>> = LazyLock::new(Default::default);

pub(crate) fn server_started(ms: u64) {
    HISTORY.lock().unwrap_or_else(|e| e.into_inner()).since = ms;
}

// accept 태스크를 취소한 순간과 실제로 리스너가 사라지는 순간은 다르다.
pub(crate) struct ListenerPeriod(u64);

pub(crate) fn listen(port: u16, alias: Option<String>) -> ListenerPeriod {
    ListenerPeriod(HISTORY.lock().unwrap_or_else(|e| e.into_inner()).start(port, alias, now_ms()))
}

impl Drop for ListenerPeriod {
    fn drop(&mut self) {
        HISTORY.lock().unwrap_or_else(|e| e.into_inner()).stop(self.0, now_ms());
    }
}

pub(crate) fn check(url: &str, nav: u64, granted: impl Fn(&str) -> bool) -> Result<(), &'static str> {
    if crate::web_tile::local_page(url) { return Ok(()); }
    let u = tauri::Url::parse(&public_url(url).ok_or(DENIED)?).map_err(|_| DENIED)?;
    let port = u.port_or_known_default().ok_or(DENIED)?;
    let host = u.host_str().ok_or(DENIED)?.trim_matches(['[', ']']);
    let cfg = crate::remote::Config::from_prefs(&crate::settings::remote_prefs(), crate::instance::DEV);
    let own = crate::remote::relay::app_fixed_ports(cfg.port).contains(&port) || hub::signal_port() == Some(port)
        || hub::broker().is_some_and(|b| b.port() == port || b.proxy_port() == Some(port))
        || HISTORY.lock().map_err(|_| DENIED)?.periods.iter().any(|p| p.port == port && p.alias.is_none() && p.end.is_none_or(|end| end >= nav));
    let resolved: Vec<_> = (host, port).to_socket_addrs().into_iter().flatten().map(|a| a.ip()).collect();
    let local = local_ips();
    if own && resolved.is_empty() || local.is_none() && (own || resolved.iter().any(|ip| tailnet(ip.to_canonical()))) { return Err(DENIED); }
    if classify(host, own, cfg.host.as_deref(), local.as_deref().unwrap_or_default(), &resolved)? {
        HISTORY.lock().map_err(|_| DENIED)?.check(port, nav, now_ms(), granted)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        let gateway = crate::instance::remote_port(crate::instance::DEV);
        assert_eq!(check(&format!("http://localhost:{gateway}"), 1, |_| true), Err(DENIED));
        assert_eq!(public_url("http://u:pw@localhost/a").unwrap(), "http://localhost/a");
        for url in ["file:///C:/a.html", "https://example.org/", "http://[::1]/"] {
            assert!(public_url(url).is_some());
        }
        for url in ["about:blank", "ftp://localhost", "file:///tmp/a.html", "http://tauri.localhost./"] {
            assert!(public_url(url).is_none());
        }
        let ips = ["192.168.1.8", "100.64.1.3", "fd7a:115c:a1e0::2"].map(|s| s.parse().unwrap());
        let verdict = |host, own, ip: &str| classify(host, own, Some("pc.tail.ts.net."), &ips, &[ip.parse().unwrap()]);
        for host in ["PC.TAIL.TS.NET.", "Pc", "pc.tail.ts.net"] {
            assert!(verdict(host, false, "1.2.3.4").is_err());
        }
        for ip in ["127.255.255.255", "::1", "::ffff:127.0.0.1", "0.0.0.0", "192.168.1.8"] {
            assert!(verdict("other", true, ip).is_err());
        }
        for ip in ["100.64.1.3", "fd7a:115c:a1e0::2"] {
            assert!(verdict("alias", false, ip).is_err());
            assert!(classify("pc.tail.ts.net", false, None, &ips, &[ip.parse().unwrap()]).is_err(), "원격 설정이 없는 앱");
        }
        assert_eq!(verdict("pc.tail.ts.net.example", true, "100.64.1.4"), Ok(false));
        assert_eq!(verdict("outside", true, "1.2.3.4"), Ok(false));
        assert_eq!(verdict("LOCALHOST.", false, "127.0.0.1"), Ok(true));
        assert_eq!(verdict("alias", false, "127.0.0.1"), Ok(true));
    }

    #[test]
    fn forward_permissions_follow_the_document() {
        let mut h = History::default();
        let id = h.start(8000, Some("host".into()), 10);
        let d = crate::delegation::Delegation::parse("[[target]]\nalias='host'\nexpect_user='u'\nexpect_host='h'\nexpect_port=22\nread=true\n").unwrap();
        for stopped in [false,true] {
            if stopped { h.stop(id, 30); }
            assert!(h.check(8000, 20, 40, |a| d.read_granted(a)).is_ok());
            assert!(h.check(8000, 20, 40, |a| d.propose_granted(a)).is_err());
        }
    }

    #[test]
    fn stopped_forward_and_lost_history() {
        let mut h = History { since: 10, ..Default::default() };
        assert_eq!(h.check(80, 9, 40, |_| true), Err(REFRESH));
        let id = h.start(80, Some("host".into()), 20);
        assert!(h.check(80, 15, 25, |_| false).is_err());
        h.stop(id, 30);
        assert!(h.check(80, 15, 40, |_| false).is_err());
        assert!(h.check(80, 30, 40, |_| false).is_err());
        assert!(h.check(80, 21, 40, |a| a == "host").is_ok());
        assert!(h.check(80, 31, 40, |_| false).is_ok());
        for _ in 0..LIMIT {
            h.start(81, None, 31);
        }
        assert!(h.check(81, 32, 40, |_| true).is_err());
        assert_eq!(h.check(80, 30, 40, |_| true), Err(REFRESH));
        let overflow = h.start(82, None, 40);
        assert!(h.check(82, 41, 42, |_| true).is_err());
        h.stop(overflow, 43);
        assert!(h.check(82, 42, 50, |_| true).is_err());
    }
}
