//! 명령 분류 표 · 감싸개(`sudo` · `env` · `xargs` …) 해석 · 명령마다의 효과 판정 · 한 글 전체의 판정([`Report`]).

use super::shell_lex::{is_name, Note, SubSpan};
use super::shell_parse::{parse, subscript_code, Cmd, Func};
use super::shell_vars::{Arg, Env, Open};
use super::types::{stronger, Computed, LineMark, PlanAnalysis, ProgramToken, Verdict};

// ---------------------------------------------------------------------------
// 셸 명령
// ---------------------------------------------------------------------------

/// 인자와 무관하게 읽기만 하는 프로그램 — 갈래가 있는 것은 [`by_args`] 에서 따로.
const READ: &[&str] = &[
    "ls", "ll", "la", "dir", "cat", "tac", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "ag", "zcat", "zgrep",
    "zless", "bzcat", "xzcat", "du", "df", "sort", "uniq", "wc", "cut", "tr", "column", "nl", "fold", "paste", "join", "comm", "diff",
    "cmp", "jq", "yq", "echo", "printf", "pwd", "whoami", "id", "groups", "hostname", "uname", "date", "uptime", "free",
    "vmstat", "iostat", "mpstat", "sar", "top", "ps", "pgrep", "pidof", "which", "whereis", "type", "stat", "file", "readlink",
    "realpath", "basename", "dirname", "printenv", "test", "[", "true", "false", "sleep", "md5sum", "sha1sum", "sha256sum",
    "sha512sum", "cksum", "tree", "nproc", "lscpu", "lsblk", "blkid", "lsof", "lsmod", "lspci", "lsusb", "dmesg", "last",
    "lastlog", "w", "who", "getent", "dig", "nslookup", "host", "ping", "traceroute", "tracepath", "mtr", "ss", "netstat",
    "findmnt", "cd", "export", "alias", "locate", "strings", "hexdump", "xxd", "od", "base64", "awk", "gawk", "mawk", "sed",
    "env", "seq", "yes", "timedatectl", "systemd-analyze", "lsattr", "getfacl", "namei", "cal", "tput", "clear", "whois", ":",
    // 이 셸의 상태만 바꾸는 빌트인. `trap` · `eval` · `source` 는 글자를 명령으로 풀어 여기 없다.
    "read", "local", "declare", "typeset", "readonly", "set", "unset", "shift", "exit", "return", "break", "continue", "wait", "getopts",
    "let", "shopt", "jobs", "pushd", "popd", "dirs", "mapfile", "readarray", "umask", "ulimit", "times",
];

const WRITE: &[&str] = &[
    "mv", "cp", "tee", "ln", "mkdir", "touch", "chmod", "chown", "chgrp", "chattr", "setfacl", "install", "rsync", "scp", "patch",
    "gzip", "gunzip", "bzip2", "bunzip2", "xz", "unxz", "zip", "unzip", "kill", "pkill", "killall", "reboot", "shutdown", "halt",
    "poweroff", "useradd", "usermod", "groupadd", "passwd", "chpasswd", "apt", "apt-get", "dpkg", "yum", "dnf", "rpm", "zypper",
    "apk", "pacman", "snap", "pip", "pip3", "npm", "yarn", "pnpm", "gem", "cargo", "iptables", "ip6tables", "nft", "ufw",
    "firewall-cmd", "hostnamectl", "localectl", "modprobe", "rmmod", "insmod", "swapoff", "swapon", "umount", "renice", "ldconfig",
    "update-alternatives", "certbot", "make", "logrotate",
];

/// 되돌릴 수 없는 프로그램.
const DELETE: &[&str] = &["rm", "rmdir", "shred", "unlink", "srm", "wipefs", "truncate", "dd", "userdel", "groupdel", "fstrim", "blkdiscard"];

/// 셸을 하나 더 거쳐 안을 볼 수 없는 것 — 늘 확인 필요.
const OPAQUE: &[&str] = &["sh", "bash", "zsh", "dash", "ksh", "fish", "eval", "source", ".", "ssh", "python", "python3", "perl", "ruby", "node", "php", "lua"];

pub(super) fn base(word: &str) -> &str {
    word.rsplit('/').next().unwrap_or(word)
}

fn is_assignment(word: &str) -> bool {
    word.split_once('=').is_some_and(|(name, _)| is_name(name))
}

pub(super) fn short_has(word: &str, ch: char) -> bool {
    word.starts_with('-') && !word.starts_with("--") && word.len() >= 2 && word[1..].contains(ch)
}

/// 이 감싸개의 짧은 플래그가 다음 낱말을 값으로 먹는가. 모르는 플래그는 먹지 않는 것으로 본다 —
/// 값이 프로그램 자리에 서면 확인 필요가 되지만, 거꾸로면 진짜 프로그램(`xargs -i rm` · `time -p rm`)을 건너뛴다.
fn takes_value(wrapper: &str, flag: &str) -> bool {
    match wrapper {
        "sudo" | "doas" | "pkexec" => matches!(flag, "-u" | "-g" | "-C" | "-D" | "-h" | "-p" | "-r" | "-t" | "-U" | "-T"),
        "env" => matches!(flag, "-u" | "-C"),
        "nice" => flag == "-n",
        "stdbuf" => matches!(flag, "-i" | "-o" | "-e"),
        "ionice" => matches!(flag, "-c" | "-n" | "-p" | "-P" | "-u"),
        "chrt" => matches!(flag, "-T" | "-P" | "-D"),
        "watch" => matches!(flag, "-n" | "-q"),
        "timeout" => matches!(flag, "-k" | "-s"),
        "xargs" => matches!(flag, "-n" | "-I" | "-P" | "-L" | "-d" | "-a" | "-s" | "-E"),
        "exec" => flag == "-a",
        "time" => matches!(flag, "-o" | "-f"),
        _ => false,
    }
}

struct SegScan {
    prog: Option<String>,
    verdict: Verdict,
    sudo: bool,
    /// 감싸개를 벗긴 뒤의 프로그램 인자 색인.
    at: Option<usize>,
    /// 권한 올리기 낱말의 색인들 — 감싸개 사슬 안의 것만(인자 자리의 글자 `sudo` 는 아니다).
    sudo_at: Vec<usize>,
}

/// 앞의 감싸개는 벗기고 그 뒤를 본다. 프로그램 자리에 풀지 못한 것이 있으면 확인 필요다.
fn scan(args: &[Arg]) -> SegScan {
    let mut out = SegScan { prog: None, verdict: Verdict::read(), sudo: false, at: None, sudo_at: Vec::new() };
    // 감싸개의 플래그 · 값 자리에 나뉠 수 있는 것이 있었다 — 그 뒤 무엇이 프로그램인지 모른다.
    let mut loose: Option<String> = None;
    let mut i = 0usize;
    while let Some(a) = args.get(i) {
        let name = base(&a.text);
        let wrapper = a.open == Open::No
            && matches!(
                name,
                "sudo" | "doas" | "pkexec" | "env" | "nohup" | "time" | "command" | "exec" | "builtin" | "stdbuf" | "nice" | "ionice" | "chrt" | "taskset" | "unbuffer" | "watch" | "timeout" | "xargs"
            );
        if !wrapper {
            if a.open == Open::No && name == "su" {
                // `su -c '…'` 의 안은 문자열 하나 — 볼 수 없다.
                out.sudo = true;
                out.sudo_at.push(i);
            }
            let prog = if a.open == Open::No { name.to_string() } else { a.text.clone() };
            // 공백 · `$` · `=` 가 든 이름은 표의 프로그램이 아니다(`watch 'rm /bin/ls'` 의 끝 조각을 `ls` 로 읽지 않게).
            let odd = a.open != Open::No || a.text.contains(|c: char| c.is_whitespace() || matches!(c, '$' | '='));
            out.verdict = if odd { Verdict::of(Computed::Unknown, prog.clone()) } else { classify(&prog, &args[i + 1..]) };
            (out.prog, out.at) = (Some(prog), Some(i));
            break;
        }
        let wrap = i;
        let sudo = matches!(name, "sudo" | "doas" | "pkexec");
        if sudo {
            out.sudo = true;
            out.sudo_at.push(i);
        }
        i += 1;
        let mut opaque = false;
        while let Some(f) = args.get(i).filter(|f| f.open != Open::Lead) {
            let t = f.text.as_str();
            if !(t.starts_with('-') || (matches!(name, "env" | "sudo") && is_assignment(t))) {
                break;
            }
            // `env -S '명령'` 은 글자를 명령으로 푼다 · `sudo -i` · `-s` 는 홀로면 셸이다.
            opaque |= match name {
                "env" => t.starts_with("-S") || t.starts_with("--split"),
                _ => sudo && (short_has(t, 's') || short_has(t, 'i') || t == "--shell" || t == "--login"),
            };
            if name == "command" && (t == "-v" || t == "-V") {
                // 있는지만 묻는다.
                out.prog = Some(name.to_string());
                return out;
            }
            let n = 1 + usize::from(takes_value(name, t));
            if let Some(l) = args[i..].iter().take(n).find(|l| l.loose) {
                loose.get_or_insert_with(|| l.text.clone());
            }
            i += n;
            if t == "--" {
                break;
            }
        }
        // `timeout 5 cmd` — 시간 낱말.
        if name == "timeout" && args.get(i).is_some_and(|d| d.open == Open::No && d.text.starts_with(|c: char| c.is_ascii_digit())) {
            i += 1;
        }
        // `watch` 는 남은 낱말을 이어 셸에 넘긴다.
        opaque |= name == "watch" && args.iter().skip(i).any(|a| a.text.contains([';', '|', '&', '`', '$', '>', '<', '(', '\n']));
        if opaque && (!sudo || i >= args.len()) {
            out.prog = Some(name.to_string());
            out.at = Some(wrap);
            out.verdict = Verdict::of(Computed::Unknown, name);
            return out;
        }
        if i >= args.len() && !sudo {
            // `xargs` 홀로는 `echo` 다 — 읽기. 나머지 감싸개도 홀로는 하는 일이 없다.
            out.prog = Some(name.to_string());
        }
    }
    if let Some(l) = loose {
        out.verdict = stronger(out.verdict, Verdict::of(Computed::Unknown, l));
    }
    out
}

/// 인자로 효과가 갈려, 풀지 못한 낱말이 옵션이나 하위 명령이면 판정이 뒤집히는 프로그램([`by_args`] 가 인자를 보는 것 전부).
const ARG_SENSITIVE: &[&str] = &[
    "find", "git", "docker", "podman", "kubectl", "oc", "systemctl", "service", "journalctl", "sed", "awk", "gawk", "sort", "curl",
    "openssl", "nc", "ncat", "netcat", "tcpdump", "wget", "tar", "ip", "mount", "crontab", "sysctl", "nginx", "apachectl", "httpd", "alias",
    "mapfile", "readarray",
];

/// 첨자 · 산술로 인자를 다시 푸는 빌트인 — 따옴표로 막은 `a[$(rm x)]` 도 돈다.
const REEVALUATES: &[&str] = &["let", "declare", "typeset", "local", "readonly", "export", "read", "unset", "test", "[", "wait", "getopts", "mapfile", "readarray", "printf"];

fn classify(prog: &str, args: &[Arg]) -> Verdict {
    let texts: Vec<String> = args.iter().map(|a| a.text.clone()).collect();
    let v = by_args(prog, &texts, args);
    if REEVALUATES.contains(&prog) && (prog != "printf" || texts.iter().any(|t| short_has(t, 'v'))) && texts.iter().any(|t| subscript_code(t)) {
        return stronger(v, Verdict::of(Computed::Unknown, prog));
    }
    if !ARG_SENSITIVE.contains(&prog) {
        return v;
    }
    // `ip` · `sysctl` 은 낱말 중간의 글자까지 뜻을 바꾼다(`ip link s$x` · `sysctl net.$k`).
    let any = matches!(prog, "ip" | "sysctl");
    match args.iter().find(|a| a.open == Open::Lead || (any && a.open == Open::Data)) {
        Some(a) => stronger(v, Verdict::of(Computed::Unknown, format!("{prog} {}", a.text))),
        None => v,
    }
}

/// 갈래가 있는 프로그램(`find` · `git` · `sed` · `curl` …)은 인자를 본다.
fn by_args(prog: &str, args: &[String], raw: &[Arg]) -> Verdict {
    let has = |f: &str| args.iter().any(|a| a == f);
    let first_sub = || args.iter().find(|a| !a.starts_with('-')).map(String::as_str);
    match prog {
        "find" => {
            let mut v = Verdict::read();
            let mut k = 0usize;
            while k < args.len() {
                let a = args[k].as_str();
                match a {
                    "-delete" => v = stronger(v, Verdict::of(Computed::Delete, "find -delete")),
                    "-fprint" | "-fprint0" | "-fprintf" | "-fls" => v = stronger(v, Verdict::of(Computed::Write, format!("find {a}"))),
                    "-exec" | "-execdir" | "-ok" | "-okdir" => {
                        let end = args[k + 1..].iter().position(|x| x == ";" || x == "+").map_or(args.len(), |p| k + 1 + p);
                        let inner = &raw[k + 1..end];
                        if !inner.is_empty() {
                            let SegScan { prog: p, verdict: iv, .. } = scan(inner);
                            if iv.effect != Computed::Read {
                                let cause = format!("find {a} {}", p.unwrap_or_default());
                                v = stronger(v, Verdict { effect: iv.effect, cause: Some(cause) });
                            }
                        }
                        k = end;
                    }
                    _ => {}
                }
                k += 1;
            }
            v
        }
        "git" => {
            // `git -C 폴더 · -c 키=값` 은 건너뛴다.
            let mut k = 0usize;
            while k < args.len() && args[k].starts_with('-') {
                k += if matches!(args[k].as_str(), "-C" | "-c") { 2 } else { 1 };
            }
            let sub = args.get(k).map(String::as_str).unwrap_or("");
            let rest = args.get(k + 1..).unwrap_or(&[]);
            let rest_has = |f: &str| rest.iter().any(|a| a == f);
            match sub {
                "" | "status" | "log" | "diff" | "show" | "blame" | "rev-parse" | "ls-files" | "ls-tree" | "ls-remote" | "describe" | "shortlog" | "grep" | "cat-file" | "show-ref" | "rev-list" | "version" | "help" => Verdict::read(),
                "clean" => Verdict::of(Computed::Delete, "git clean"),
                "reset" if rest_has("--hard") => Verdict::of(Computed::Delete, "git reset --hard"),
                // 근거는 적힌 플래그 그대로 — 줄 안 표시가 그 낱말을 찾는다.
                "branch" if rest_has("-D") || rest_has("-d") || rest_has("--delete") => {
                    let f = rest.iter().find(|a| matches!(a.as_str(), "-D" | "-d" | "--delete")).map_or("-d", String::as_str);
                    Verdict::of(Computed::Delete, format!("git branch {f}"))
                }
                // 목록만 보는 꼴(플래그뿐) — `git branch -a` · `git remote -v` · `git tag -l`.
                "branch" | "remote" | "tag" if rest.iter().all(|a| a.starts_with('-')) => Verdict::read(),
                other => Verdict::of(Computed::Write, format!("git {other}")),
            }
        }
        "docker" | "podman" => {
            let sub = first_sub().unwrap_or("");
            let second = args.iter().filter(|a| !a.starts_with('-')).nth(1).map(String::as_str).unwrap_or("");
            match sub {
                "" | "ps" | "images" | "logs" | "inspect" | "stats" | "top" | "version" | "info" | "port" | "history" | "diff" | "events" | "search" => Verdict::read(),
                "rm" | "rmi" => Verdict::of(Computed::Delete, format!("{prog} {sub}")),
                "system" | "volume" | "image" | "container" | "network" | "builder" if matches!(second, "prune" | "rm" | "remove") => {
                    Verdict::of(Computed::Delete, format!("{prog} {sub} {second}"))
                }
                "system" | "volume" | "image" | "container" | "network" if matches!(second, "ls" | "list" | "inspect" | "df" | "info") => Verdict::read(),
                other => Verdict::of(Computed::Write, format!("{prog} {other}")),
            }
        }
        "kubectl" | "oc" => match first_sub().unwrap_or("") {
            "" | "get" | "describe" | "logs" | "top" | "explain" | "version" | "api-resources" | "api-versions" | "cluster-info" | "auth" | "diff" => Verdict::read(),
            "delete" => Verdict::of(Computed::Delete, format!("{prog} delete")),
            other => Verdict::of(Computed::Write, format!("{prog} {other}")),
        },
        "systemctl" => match first_sub().unwrap_or("") {
            "" | "status" | "show" | "cat" | "is-active" | "is-enabled" | "is-failed" | "is-system-running" | "list-units" | "list-unit-files" | "list-timers" | "list-sockets" | "list-dependencies" | "list-jobs" | "help" => Verdict::read(),
            other => Verdict::of(Computed::Write, format!("systemctl {other}")),
        },
        "service" => match args.get(1).map(String::as_str) {
            Some("status") | None => Verdict::read(),
            Some(other) => Verdict::of(Computed::Write, format!("service {other}")),
        },
        "journalctl" => {
            if args.iter().any(|a| a.starts_with("--vacuum")) {
                Verdict::of(Computed::Delete, "journalctl --vacuum")
            } else if has("--rotate") || has("--flush") {
                Verdict::of(Computed::Write, "journalctl --rotate")
            } else {
                Verdict::read()
            }
        }
        "sed" => {
            if args.iter().any(|a| a == "--in-place" || a.starts_with("--in-place=") || short_has(a, 'i')) {
                Verdict::of(Computed::Write, "sed -i")
            } else {
                Verdict::read()
            }
        }
        "awk" | "gawk" if args.windows(2).any(|w| w[0] == "-i" && w[1] == "inplace") => Verdict::of(Computed::Write, "awk -i inplace"),
        "sort" if args.iter().any(|a| a == "-o" || a.starts_with("--output") || (short_has(a, 'o') && a.ends_with('o'))) => Verdict::of(Computed::Write, "sort -o"),
        "curl" => {
            let mut v = Verdict::read();
            let mut k = 0usize;
            while k < args.len() {
                let a = args[k].as_str();
                // 출력을 `/dev/null` 로 — 버리는 것이지 쓰는 것이 아니다(끝 글자가 `o` 인 묶음 `-sSo /dev/null` 포함). 값 낱말까지 먹는다.
                if a == "--output=/dev/null" {
                    k += 1;
                    continue;
                }
                let short = a.starts_with('-') && !a.starts_with("--") && a.len() >= 2;
                if args.get(k + 1).is_some_and(|n| n == "/dev/null") && (a == "--output" || (short && a.ends_with('o'))) {
                    let rest = if short { &a[1..a.len() - 1] } else { "" };
                    if rest.chars().any(|c| matches!(c, 'o' | 'O' | 'T' | 'd' | 'F')) {
                        v = stronger(v, Verdict::of(Computed::Write, format!("curl {a}")));
                    }
                    k += 2;
                    continue;
                }
                let writes = matches!(a, "-o" | "-O" | "--output" | "--remote-name" | "--remote-name-all" | "-T" | "--upload-file" | "-d" | "-F" | "--form" | "--json")
                    || a.starts_with("--data")
                    || a.starts_with("--output=")
                    || (a.starts_with('-') && !a.starts_with("--") && a[1..].chars().any(|c| matches!(c, 'o' | 'O' | 'T' | 'd' | 'F')));
                if writes {
                    v = stronger(v, Verdict::of(Computed::Write, format!("curl {a}")));
                }
                if a == "-X" || a == "--request" {
                    let m = args.get(k + 1).map(|s| s.to_ascii_uppercase()).unwrap_or_default();
                    if m != "GET" && m != "HEAD" {
                        v = stronger(v, Verdict::of(Computed::Write, format!("curl -X {m}")));
                    }
                    k += 1;
                }
                k += 1;
            }
            v
        }
        "openssl" => {
            // 파일로 쓰는 꼴(`-out` · `-keyout`)이 먼저 — 하위 명령과 무관하게 쓰기.
            if let Some(a) = args.iter().find(|a| *a == "-out" || *a == "-keyout" || a.starts_with("-out=")) {
                let f = if a == "-keyout" { "-keyout" } else { "-out" };
                return Verdict::of(Computed::Write, format!("openssl {f}"));
            }
            match first_sub() {
                Some("s_client" | "x509" | "verify" | "version" | "ciphers" | "s_time" | "crl" | "asn1parse" | "dgst" | "list" | "errstr" | "sess_id") => Verdict::read(),
                // 표 밖(`req` · `rsa` · `pkey` · `enc` · 대화형 홀로 …) — 확인 필요.
                Some(sub) => Verdict::of(Computed::Unknown, format!("openssl {sub}")),
                None => Verdict::of(Computed::Unknown, "openssl"),
            }
        }
        // 포트 훑기(`-z`)만 읽기 — 그 밖에는 데이터를 보낼 수 있다.
        "nc" | "ncat" | "netcat" => {
            if args.iter().any(|a| short_has(a, 'z')) {
                Verdict::read()
            } else {
                Verdict::of(Computed::Unknown, prog.to_string())
            }
        }
        "tcpdump" => {
            if args.iter().any(|a| short_has(a, 'w')) {
                Verdict::of(Computed::Write, "tcpdump -w")
            } else {
                Verdict::read()
            }
        }
        "wget" => {
            let to_stdout = args.windows(2).any(|w| w[0] == "-O" && w[1] == "-") || args.iter().any(|a| a == "-O-" || a == "-qO-" || a == "--spider" || a == "--output-document=-");
            if to_stdout {
                Verdict::read()
            } else {
                Verdict::of(Computed::Write, "wget")
            }
        }
        "tar" => {
            // 목록 보기 — `--list` · `-t…` 묶음 · 대시 없는 첫 묶음(`tar tzf a.tgz`).
            let lists = has("--list")
                || args.iter().any(|a| short_has(a, 't'))
                || args.first().is_some_and(|a| !a.starts_with('-') && a.chars().all(|c| c.is_ascii_alphabetic()) && a.contains('t'));
            if lists {
                Verdict::read()
            } else {
                Verdict::of(Computed::Write, "tar")
            }
        }
        "ip" => {
            if args.iter().any(|a| matches!(a.as_str(), "add" | "del" | "delete" | "set" | "flush" | "change" | "replace" | "append")) {
                Verdict::of(Computed::Write, "ip")
            } else {
                Verdict::read()
            }
        }
        "mount" => {
            if args.iter().all(|a| a.starts_with('-')) {
                Verdict::read()
            } else {
                Verdict::of(Computed::Write, "mount")
            }
        }
        "crontab" => {
            if has("-r") {
                Verdict::of(Computed::Delete, "crontab -r")
            } else if has("-l") {
                Verdict::read()
            } else {
                Verdict::of(Computed::Write, "crontab")
            }
        }
        "sysctl" => {
            if args.iter().any(|a| a == "-w" || a == "-p" || (!a.starts_with('-') && a.contains('='))) {
                Verdict::of(Computed::Write, "sysctl")
            } else {
                Verdict::read()
            }
        }
        // 별명은 뒤의 이름을 다른 명령으로 바꾼다 · `mapfile -C` 는 줄마다 명령을 돌린다.
        "alias" if args.iter().any(|a| a.contains('=')) => Verdict::of(Computed::Unknown, "alias"),
        "mapfile" | "readarray" if args.iter().any(|a| short_has(a, 'C')) => Verdict::of(Computed::Unknown, format!("{prog} -C")),
        "nginx" | "apachectl" | "httpd" => {
            if args.iter().any(|a| matches!(a.as_str(), "-t" | "-T" | "-v" | "-V" | "configtest" | "-S")) && !has("-s") {
                Verdict::read()
            } else {
                Verdict::of(Computed::Write, prog.to_string())
            }
        }
        _ => {
            if DELETE.contains(&prog) || prog.starts_with("mkfs") {
                Verdict::of(Computed::Delete, prog.to_string())
            } else if WRITE.contains(&prog) {
                Verdict::of(Computed::Write, prog.to_string())
            } else if READ.contains(&prog) && !OPAQUE.contains(&prog) {
                Verdict::read()
            } else {
                // 표 밖 · 안을 볼 수 없는 것(`OPAQUE`) — 확인 필요.
                Verdict::of(Computed::Unknown, prog.to_string())
            }
        }
    }
}

/// 판정이 끝난 명령 하나.
struct Judged {
    pos: usize,
    prog: Option<String>,
    verdict: Verdict,
    sudo: bool,
}

/// 명령 글 전체를 **한 번** 읽은 결과 — 전체와 줄이 같은 판정을 나눠 쓴다([`Report::part`]).
pub(super) struct Report {
    cmds: Vec<Judged>,
    /// `>` · `<<` · `?` 와, 안이 읽기가 아닌 치환(`$()`) — 자리 차례.
    notes: Vec<Note>,
    /// 원문 코드 포인트 자리 · 차례대로 · 겹치지 않는다.
    pub(super) marks: Vec<LineMark>,
    empty: bool,
}

impl Report {
    pub(super) fn of(cmd: &str) -> Report {
        let mut sc = parse(cmd);
        let env = Env::of(&sc);
        let mut marks: Vec<LineMark> = Vec::new();
        let muted = |pos: usize| sc.muted.iter().any(|&(a, b)| a <= pos && pos < b);
        let mut cmds = Vec::with_capacity(sc.cmds.len());
        for c in &sc.cmds {
            let (j, m) = judge(c, &env, &sc.funcs);
            if !muted(c.pos) {
                marks.extend(m);
            }
            cmds.push(j);
        }
        for n in sc.notes.iter().filter(|n| !muted(n.pos)) {
            if let Some((start, end)) = n.mark {
                marks.push(LineMark { start, end, effect: n.v.effect, kind: None });
            }
        }
        let mut outer = Vec::new();
        for SubSpan { marks: at, start, end } in &sc.subs {
            let within = |pos: usize| *start <= pos && pos < *end;
            let inner = cmds.iter().filter(|c| within(c.pos)).map(|c| c.verdict.effect);
            let inner = inner.chain(sc.notes.iter().filter(|n| within(n.pos)).map(|n| n.v.effect));
            let effect = inner.max_by_key(|e| e.order()).unwrap_or(Computed::Read);
            if effect == Computed::Read {
                continue;
            }
            outer.push(Note { v: Verdict::of(effect, "$()"), pos: *start, mark: None });
            if !muted(*start) || at.iter().all(|m| !muted(m.0)) {
                marks.extend(at.iter().map(|&(start, end)| LineMark { start, end, effect, kind: None }));
            }
        }
        sc.notes.extend(outer);
        sc.notes.sort_by_key(|n| n.pos);
        Report { cmds, notes: sc.notes, marks: tidy(marks), empty: sc.empty }
    }

    /// `[from, to)` 에 놓인 것만 모은다. `lines` 는 비워 둔다.
    pub(super) fn part(&self, from: usize, to: usize) -> PlanAnalysis {
        let within = |pos: usize| from <= pos && pos < to;
        let mut programs = Vec::new();
        let mut tokens = Vec::new();
        let mut sudo = false;
        let mut verdict = Verdict::read();
        for c in self.cmds.iter().filter(|c| within(c.pos)) {
            sudo |= c.sudo;
            if let Some(p) = &c.prog {
                // 효과를 낸 꼴이 이 프로그램으로 시작하면 그 꼴을, 아니면 이름만.
                let text = match &c.verdict.cause {
                    Some(cause) if cause.starts_with(p.as_str()) => cause.clone(),
                    _ => p.clone(),
                };
                tokens.push(ProgramToken { text, effect: c.verdict.effect, special: false });
                programs.push(p.clone());
            }
            verdict = stronger(verdict, c.verdict.clone());
        }
        // 구획 밖의 근거는 같은 글자끼리 한 번 — 가장 센 것으로.
        let mut specials: Vec<Verdict> = Vec::new();
        for n in self.notes.iter().filter(|n| within(n.pos)) {
            match specials.iter_mut().find(|s| s.cause == n.v.cause) {
                Some(s) => *s = stronger(s.clone(), n.v.clone()),
                None => specials.push(n.v.clone()),
            }
        }
        for v in specials {
            tokens.push(ProgramToken { text: v.cause.clone().unwrap_or_default(), effect: v.effect, special: true });
            verdict = stronger(verdict, v);
        }
        PlanAnalysis { effect: verdict.effect, cause: verdict.cause, programs, tokens, sudo, statements: Vec::new(), lines: Vec::new() }
    }

    pub(super) fn whole(&self) -> PlanAnalysis {
        let mut a = self.part(0, usize::MAX);
        if self.empty && a.effect == Computed::Read {
            // 빈 명령 — 무엇을 하는지 알 수 없다.
            (a.effect, a.cause) = (Computed::Unknown, Some("?".into()));
        }
        a
    }
}

/// 변수의 값마다 판정해 가장 센 것을 쓴다. 표시는 그 판정의 프로그램 낱말 · 근거의 뒤 낱말이고, 권한 올리기 낱말은 효과와 무관하게 `kind: "sudo"`.
///
/// **틀린 자리는 내지 않는다** — 근거 낱말은 따옴표 없이 적힌 낱말에서만 찾고, 못 찾으면 그 표시만 빠진다.
fn judge(c: &Cmd, env: &Env, funcs: &[Func]) -> (Judged, Vec<LineMark>) {
    let mut best: Option<(SegScan, Vec<Arg>)> = None;
    let mut sudo = false;
    for bind in env.combos(&c.words, c.pos) {
        let args: Vec<Arg> = c.words.iter().enumerate().flat_map(|(k, w)| env.expand(w, k, c.pos, &bind)).collect();
        let s = called(&args, c.pos, env, funcs).unwrap_or_else(|| scan(&args));
        sudo |= s.sudo;
        if best.as_ref().is_none_or(|(b, _)| s.verdict.effect.order() > b.verdict.effect.order()) {
            best = Some((s, args));
        }
    }
    let Some((s, args)) = best else {
        return (Judged { pos: c.pos, prog: None, verdict: Verdict::read(), sudo }, Vec::new());
    };
    let effect = s.verdict.effect;
    let word = |k: usize| &c.words[args[k].word];
    let mark = |k: usize, kind: Option<&str>| LineMark { start: word(k).start, end: word(k).end, effect, kind: kind.map(str::to_string) };
    // 같은 자리의 프로그램 표시(`su`)보다 먼저 넣어 이긴다.
    let mut marks: Vec<LineMark> = s.sudo_at.iter().filter(|&&k| word(k).plain).map(|&k| mark(k, Some("sudo"))).collect();
    if let (true, Some(at)) = (effect != Computed::Read, s.at) {
        marks.push(mark(at, None));
        let mut toks = s.verdict.cause.as_deref().unwrap_or_default().split_whitespace();
        if toks.next() == s.prog.as_deref() {
            let mut from = at + 1;
            for t in toks {
                if let Some(k) = (from..args.len()).find(|&k| word(k).plain && trigger_matches(&args[k].text, t)) {
                    marks.push(mark(k, None));
                    from = k + 1;
                }
            }
        }
    }
    (Judged { pos: c.pos, prog: s.prog, verdict: s.verdict, sudo }, marks)
}

/// 이 명령 안에서 정의한 함수를 부르는 것 — 몸통은 정의한 자리에서 이미 판정했다. 제 몸통 안에서 저를 부르면 끝나지 않을 수 있어 확인 필요.
fn called(args: &[Arg], pos: usize, env: &Env, funcs: &[Func]) -> Option<SegScan> {
    let name = args.first().filter(|a| a.open == Open::No)?.text.as_str();
    let f = funcs.iter().find(|f| f.name == name && f.certain && f.start < pos && !env.touched(name))?;
    let verdict = if pos < f.end { Verdict::of(Computed::Unknown, name) } else { Verdict::read() };
    Some(SegScan { prog: Some(name.to_string()), verdict, sudo: false, at: Some(0), sudo_at: Vec::new() })
}

/// 자리 차례로 — 같은 자리면 센 것, 겹치면 앞의 것만.
fn tidy(mut marks: Vec<LineMark>) -> Vec<LineMark> {
    marks.sort_by_key(|m| (m.start, m.end, m.kind.is_none(), std::cmp::Reverse(m.effect.order())));
    let mut out: Vec<LineMark> = Vec::with_capacity(marks.len());
    for m in marks {
        if m.start < m.end && out.last().is_none_or(|p| m.start >= p.end) {
            out.push(m);
        }
    }
    out
}

/// 값을 붙인 플래그는 바로 뒤가 `=` 이거나 긴 플래그의 `-` 일 때만 맞는다 — `-out` 이 `-outform` 을 칠하지 않게.
fn trigger_matches(w: &str, t: &str) -> bool {
    if w == t || base(w) == t || (!t.starts_with('-') && w.eq_ignore_ascii_case(t)) {
        return true;
    }
    if t.starts_with('-') {
        if let Some(rest) = w.strip_prefix(t) {
            if rest.starts_with('=') || (t.starts_with("--") && rest.starts_with('-')) {
                return true;
            }
        }
    }
    let mut cs = t.chars();
    if let (Some('-'), Some(c), None) = (cs.next(), cs.next(), cs.next()) {
        return c != '-' && short_has(w, c);
    }
    false
}
