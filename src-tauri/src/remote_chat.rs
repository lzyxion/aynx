//! 원격 채팅 타일의 중계 — 원격 호스트에 까는 POSIX sh 스크립트 하나(`~/.config/aynx/chat/relay.v<판>.sh`)와 그것을 부르는 명령 글자 · 답 파서. 순수.
//!
//! - 이 기능의 원격 명령 글자는 [`cmd`] 만 짓는다(전문 4 — 원시 `send_command` 없음). 동적 값은 전부 `sh_quote` 를 지난다.
//! - 중계 글자를 바꾸면 [`RELAY_VERSION`] 을 올린다 — 판이 파일 이름에 들어가 돌고 있는 옛 중계와 새 중계가 함께 산다.
//! - 중계는 POSIX sh 만(dash · bash · busybox ash · macOS sh) — bash 문법 · `stat` · GNU 전용 깃발을 쓰지 않는다. 실제 sh 시험이 지킨다.
//! - gc 는 `~/.config/aynx/chat/` 아래 우리 모양 이름(채팅 id · 실행 id)만 · 아는 파일 이름만 지우고 `rmdir` — `rm -r` 을 쓰지 않는다(정션 · 링크를 따라간 삭제 사고).
//! - inbox 는 번호 파일 — 넘긴 번호(`acked`) 이하는 다시 올려도 넘기지 않고 지운다(사람 글 정확히 한 번). CLI 가 끝나는 순간에는 `acked` 가
//!   마지막 한 줄만큼 늦을 수 있다(넘기고 → 적는 순서 — 산 CLI 에 두 번 가는 일은 없다).
//! - `env` 는 `start` 가 읽자마자 지운다 — 토큰은 실행 인자 · `ps` 에 나가지 않는다.
//! - 앱이 도는 턴을 남기고 떠나면(`leave` — 표지 `orphan`) 중계가 그 턴의 끝 줄을 보고 CLI 를 끈다(`stopped`). 다시 읽는 `attach` 가 표지를 걷는다.
//!   끝 줄은 어댑터가 쓰는 것과 같다 — Claude 맨 앞 `{"type":"result"` · Codex 본 스레드의 `turn/completed`(하위 스레드의 끝은 아니다).

use crate::ssh::{sh_path, sh_quote};

/// 중계 판 — 글자를 바꾸면 올린다. 파일 이름과 둘째 줄 표식이 함께 따른다.
pub(crate) const RELAY_VERSION: u32 = 2;

/// 홈 기준 상대 경로(SFTP 가 쓴다). 중계는 `$HOME/.config/aynx/chat` 을 본다.
pub(crate) const ROOT: &str = ".config/aynx/chat";

/// `start` 의 끝 코드 — 이미 띄운 실행이다(상태 줄은 함께 찍는다).
pub(crate) const START_ALREADY: i32 = 3;
/// 중계 자신의 거절(사용법 · 이름 · 위치) — 표준 오류에 `aynx-relay: error <낱말>`.
pub(crate) const RELAY_ERROR: i32 = 2;

const SCRUB_MARK: &str = "__AYNX_SCRUB__";
const STATUS_PREFIX: &str = "aynx-relay-status ";
const NOTE_PREFIX: &str = "aynx-relay: ";

/// 줄바꿈은 LF 하나. 둘째 줄은 판 표식 — `install` 이 이 줄만 견준다.
const RELAY_TEMPLATE: &str = r##"#!/bin/sh
# aynx-chat-relay 2
# aynx chat relay - written by aynx (remote chat tiles). Runs a chat CLI detached so it outlives SSH drops.
# start <chat> <run> <cwd> -- <cli> [arg...] | attach <chat> <run> <offset> | leave <chat> <run> <offset> <claude|codex> [thread]
#   | kill <chat> <run> | status <chat> <run> | gc
# Run dir $HOME/.config/aynx/chat/<chat>/<run>/: in (fifo) inbox/<seq>.l acked out err pid exit env lease started/ orphan stopped
umask 077
root=$HOME/.config/aynx/chat
self=$0
case $self in /*) ;; *) self=$(pwd)/$self ;; esac
h='[0-9a-f]'
h4=$h$h$h$h
uuid=$h4$h4-$h4-$h4-$h4-$h4$h4$h4

note() { printf 'aynx-relay: %s\n' "$*" >&2; }
die() { note "error $1"; exit 2; }
num_ok() { case $1 in ''|*[!0-9]*) return 1 ;; esac; [ ${#1} -le 18 ]; }
chat_ok() {
  case $1 in ct-*) ;; *) return 1 ;; esac
  case ${1#ct-} in $uuid) return 0 ;; esac
  return 1
}
run_ok() {
  [ ${#1} -eq 16 ] || return 1
  case $1 in *[!0-9a-f]*) return 1 ;; esac
}
setup() {
  chat_ok "$1" || die bad-chat
  run_ok "$2" || die bad-run
  chat=$1 run=$2 dir=$root/$1/$2
}
fast=1 slow=1 tps=1
napinit() {
  if sleep 0.1 2>/dev/null; then fast=0.1 slow=0.5 tps=10; fi
}
size() {
  if [ -f "$1" ]; then set -- $(wc -c < "$1"); echo "${1:-0}"; else echo 0; fi
}
readnum() {
  v=
  if [ -f "$1" ]; then read -r v < "$1" || :; fi
  num_ok "$v" || v=$2
  echo "$v"
}
putnum() { printf '%s\n' "$2" > "$1.tmp" && mv -f "$1.tmp" "$1"; }
older() { [ -n "$(find "$1" -prune -mtime +"$2" -print 2>/dev/null)" ]; }
# A pid file can outlive a reboot: trust it only if that process still names this run (when ps can tell).
alive() {
  kill -s 0 "$1" 2>/dev/null || return 1
  a=$(ps -o args= -p "$1" 2>/dev/null) || return 0
  case $a in *"$2"*) return 0 ;; esac
  return 1
}
state() {
  st=none code=-
  if [ -f "$dir/exit" ]; then
    st=exited code=$(readnum "$dir/exit" 255)
  elif [ -d "$dir/started" ]; then
    pg=$(readnum "$dir/pid" '')
    if [ -z "$pg" ]; then st=starting
    elif alive "$pg" "$run"; then st=running
    elif [ -f "$dir/exit" ]; then st=exited code=$(readnum "$dir/exit" 255)
    else st=lost; fi
  fi
}
inbox_max() {
  m=0
  for f in "$dir"/inbox/*.l; do
    [ -f "$f" ] || continue
    s=${f##*/}
    s=${s%.l}
    if num_ok "$s" && [ "$s" -gt "$m" ]; then m=$s; fi
  done
  echo "$m"
}
# 0 = attended or idle, 1 = left by the app (orphan), 2 = the left turn ended unattended and the relay stopped the CLI.
left_state() {
  if [ -f "$dir/stopped" ]; then echo 2; elif [ -f "$dir/orphan" ]; then echo 1; else echo 0; fi
}
status_line() {
  state
  echo "aynx-relay-status v=2 state=$st exit=$code acked=$(readnum "$dir/acked" 0) inbox=$(inbox_max) out=$(size "$dir/out") left=$(left_state)"
}
stop_run() {
  [ -f "$dir/exit" ] && return 0
  napinit
  pg=$(readnum "$dir/pid" '')
  i=0
  while [ -z "$pg" ] && [ -d "$dir/started" ] && [ ! -f "$dir/exit" ] && [ $i -lt $((3 * tps)) ]; do
    sleep $fast; i=$((i + 1)); pg=$(readnum "$dir/pid" '')
  done
  code=143
  if [ -n "$pg" ] && alive "$pg" "$run"; then
    kill -s TERM -- "-$pg" 2>/dev/null || kill -s TERM "$pg" 2>/dev/null
    i=0
    while [ $i -lt $((5 * tps)) ] && kill -s 0 -- "-$pg" 2>/dev/null; do sleep $fast; i=$((i + 1)); done
    if kill -s 0 -- "-$pg" 2>/dev/null; then
      kill -s KILL -- "-$pg" 2>/dev/null
      code=137
      i=0
      while [ $i -lt $((2 * tps)) ] && kill -s 0 -- "-$pg" 2>/dev/null; do sleep $fast; i=$((i + 1)); done
    fi
  fi
  [ -f "$dir/exit" ] || putnum "$dir/exit" $code
}
# Known names only, then rmdir: no recursive delete, never through a link.
drop_run() {
  rm -f "$dir/in" "$dir/out" "$dir/err" "$dir/pid" "$dir/exit" "$dir/env" "$dir/lease" "$dir/acked" \
    "$dir/mcp.json" "$dir/pid.tmp" "$dir/exit.tmp" "$dir/acked.tmp" "$dir/orphan" "$dir/orphan.tmp" "$dir/stopped" "$dir/watch.tmp"
  for f in "$dir"/att.* "$dir"/inbox/*.l "$dir"/inbox/*.tmp; do
    if [ -f "$f" ] || [ -h "$f" ]; then rm -f "$f"; fi
  done
  rmdir "$dir/started" "$dir/inbox" 2>/dev/null
  rmdir "$dir" 2>/dev/null
}
sweep() {
  for f in "$dir"/inbox/*.l; do
    [ -f "$f" ] || continue
    s=${f##*/}
    s=${s%.l}
    if num_ok "$s" && [ "$s" -le "$1" ]; then rm -f "$f"; fi
  done
}
# Hands inbox/<acked+1>.l to the CLI in order: write, then record, then delete.
pump() {
  napinit
  a=$(readnum "$dir/acked" 0)
  idle=0
  while :; do
    n=$((a + 1))
    f=$dir/inbox/$n.l
    if [ -f "$f" ] && [ ! -h "$f" ]; then
      cat "$f" >&3 || exit 0
      putnum "$dir/acked" $n
      rm -f "$f"
      a=$n idle=0
      continue
    fi
    sweep $a
    idle=$((idle + 1))
    if [ $idle -le $((10 * tps)) ]; then sleep $fast; else sleep $slow; fi
  done
}
# While the app has left a turn behind (orphan = "<offset> <kind> [thread]"), stops the CLI at that turn's end line.
# Complete lines only: a half-written end line must not stop it. A turn waiting for a permission answer has no end line and stays.
watch() {
  napinit
  c=$dir/watch.tmp
  mark= pos=0 kind= th=
  while :; do
    sleep $slow
    if [ ! -f "$dir/orphan" ] || [ -h "$dir/orphan" ]; then mark=; continue; fi
    m=$(cat "$dir/orphan" 2>/dev/null) || continue
    if [ "$m" != "$mark" ]; then
      mark=$m
      set -- $m
      pos=${1:-} kind=${2:-} th=${3:-}
      num_ok "$pos" || pos=$(size "$dir/out")
    fi
    [ "$(size "$dir/out")" -gt "$pos" ] || continue
    tail -c +$((pos + 1)) "$dir/out" > "$c" 2>/dev/null || continue
    n=$(size "$c")
    if [ -n "$(tail -c 1 "$c")" ]; then
      set -- $(tail -n 1 "$c" | wc -c)
      n=$((n - $1))
    fi
    [ "$n" -gt 0 ] || continue
    set -- $(wc -l < "$c")
    lines=$1
    case $kind in
      claude) w='"type":"result"' t= ;;
      codex) w='"method":"turn/completed"' t="\"threadId\":\"$th\"" ;;
      *) w= ;;
    esac
    hit=
    # 끝 줄 = 맨 바깥 객체의 그 칸(칸 순서는 CLI 마다 다르다) — 이스케이프 · 글자열을 걷고 괄호 깊이로 본다
    [ -n "$w" ] && hit=$(LC_ALL=C awk -v lim="$lines" -v w="$w" -v t="$t" '
      NR > lim { exit }
      {
        s = $0
        gsub(/\\./, "", s)
        if (t != "" && !index(s, t)) next
        p = 0
        while ((i = index(substr(s, p + 1), w)) > 0) {
          p += i
          q = substr(s, 1, p - 1)
          gsub(/"[^"]*"/, "", q)
          d = gsub(/[{[]/, "", q) - gsub(/[]}]/, "", q)
          if (d > 0 && d < 2) { print NR; exit }
        }
      }' "$c")
    if [ -n "$hit" ] && [ -f "$dir/orphan" ]; then
      : > "$dir/stopped"
      rm -f "$c"
      kill -s TERM "$cpid" 2>/dev/null
      exit 0
    fi
    pos=$((pos + n))
  done
}

cmd=$1
[ $# -gt 0 ] && shift
case $cmd in
start)
  [ $# -ge 5 ] && [ "$4" = -- ] || die usage
  setup "$1" "$2"
  cwd=$3 cli=$5
  shift 5
  case $cli in ''|-*|*[!A-Za-z0-9._/+@-]*) die bad-cli ;; esac
  if [ -h "$root/$chat" ] || [ -h "$dir" ]; then die symlink; fi
  mkdir -p "$dir/inbox" || die mkdir
  chmod 700 "$root" "$root/$chat" "$dir" "$dir/inbox" 2>/dev/null
  if ! mkdir "$dir/started" 2>/dev/null; then status_line; exit 3; fi
  trap 'rm -f "$dir/env"' EXIT
  : >> "$dir/out" && : >> "$dir/err" || die files
  [ -f "$dir/acked" ] || putnum "$dir/acked" 0
  fail() { printf 'aynx-relay: error %s\n' "$2" >> "$dir/err"; putnum "$dir/exit" "$1"; status_line; exit 0; }
  unset __AYNX_SCRUB__
  if [ -f "$dir/env" ] && [ ! -h "$dir/env" ]; then
    set -a
    . "$dir/env"
    set +a
  fi
  rm -f "$dir/env"
  [ -p "$dir/in" ] || mkfifo "$dir/in" || fail 125 mkfifo
  case $cwd in
    '') cwd=$HOME ;;
    '~') cwd=$HOME ;;
    '~/'*) cwd=$HOME/${cwd#'~/'} ;;
  esac
  cd "$cwd" 2>/dev/null || fail 126 bad-cwd
  case $cli in
    /*) exe=$cli ;;
    *)
      exe=$(command -v "$cli" 2>/dev/null)
      case $exe in /*) ;; *)
        exe=
        if [ -n "${SHELL:-}" ]; then
          exe=$("$SHELL" -lc "command -v $cli" < /dev/null 2>/dev/null | tail -n 1)
          case $exe in /*) PATH=${exe%/*}:$PATH; export PATH ;; *) exe= ;; esac
        fi ;;
      esac ;;
  esac
  if [ -z "$exe" ] || [ ! -f "$exe" ] || [ ! -x "$exe" ]; then fail 127 cli-not-found; fi
  nh=nohup
  command -v nohup > /dev/null 2>&1 || nh=
  if command -v setsid > /dev/null 2>&1; then
    $nh setsid sh "$self" _run "$chat" "$run" "$exe" "$@" < /dev/null > /dev/null 2>&1 &
  elif command -v perl > /dev/null 2>&1; then
    $nh perl -e 'use POSIX; POSIX::setsid(); exec @ARGV or exit 127' sh "$self" _run "$chat" "$run" "$exe" "$@" \
      < /dev/null > /dev/null 2>&1 &
  else
    set -m
    trap '' HUP
    $nh sh "$self" _run "$chat" "$run" "$exe" "$@" < /dev/null > /dev/null 2>&1 &
    set +m
  fi
  napinit
  i=0
  while [ ! -f "$dir/pid" ] && [ ! -f "$dir/exit" ] && [ $i -lt $((5 * tps)) ]; do sleep $fast; i=$((i + 1)); done
  status_line
  exit 0 ;;
_run)
  setup "$1" "$2"
  exe=$3
  shift 3
  putnum "$dir/pid" $$
  [ -f "$dir/exit" ] && exit 0
  cpid=
  trap '[ -n "$cpid" ] && kill -s TERM "$cpid" 2>/dev/null' TERM
  "$exe" "$@" < "$dir/in" >> "$dir/out" 2>> "$dir/err" &
  cpid=$!
  # Opened after the CLI: it never holds the write end, so it sees EOF only when the relay is gone.
  exec 3> "$dir/in"
  pump &
  ppid=$!
  watch 3>&- &
  wpid=$!
  while :; do
    wait "$cpid"
    code=$?
    [ $code -le 128 ] && break
    kill -s 0 "$cpid" 2>/dev/null || break
  done
  kill -s TERM "$ppid" "$wpid" 2>/dev/null
  exec 3>&-
  putnum "$dir/exit" $code
  exit 0 ;;
attach)
  [ $# -eq 3 ] || die usage
  setup "$1" "$2"
  pos=$3
  num_ok "$pos" || die bad-offset
  [ -d "$dir/started" ] || die no-run
  [ "$pos" -le "$(size "$dir/out")" ] || die offset-past-end
  # Someone is reading again: the left turn has its owner back.
  rm -f "$dir/orphan" "$dir/orphan.tmp"
  t=$dir/att.$$
  trap 'rm -f "$t"' EXIT
  trap 'exit 141' PIPE
  trap 'exit 143' TERM INT HUP
  napinit
  touch "$dir/lease"
  idle=0 beat=0 lease=0 look=0
  # Look at exit before draining: once it exists, out no longer grows, so this drain is the last.
  while :; do
    fin=
    [ -f "$dir/exit" ] && fin=1
    if [ "$(size "$dir/out")" -gt "$pos" ]; then
      tail -c +$((pos + 1)) "$dir/out" > "$t" || die read
      n=$(size "$t")
      cat "$t" || exit 141
      pos=$((pos + n)) idle=0
    fi
    if [ -n "$fin" ]; then
      code=$(readnum "$dir/exit" 255)
      note "exit $code"
      exit $code
    fi
    if [ $idle -le $((10 * tps)) ]; then w=$fast; else w=$slow; fi
    idle=$((idle + 1))
    sleep $w
    case $w in 0.5) d=5 ;; 1) d=10 ;; *) d=1 ;; esac
    beat=$((beat + d)) lease=$((lease + d)) look=$((look + d))
    # A blank stderr line every 30 s: a dropped channel kills this attach instead of keeping the lease fresh.
    if [ $beat -ge 300 ]; then beat=0; printf '\n' >&2 || exit 141; fi
    if [ $lease -ge 6000 ]; then lease=0; touch "$dir/lease"; fi
    if [ $look -ge 20 ]; then
      look=0
      state
      if [ $st = lost ]; then note lost; exit 3; fi
    fi
  done ;;
leave)
  [ $# -ge 4 ] && [ $# -le 5 ] || die usage
  setup "$1" "$2"
  pos=$3 kind=$4 th=${5:-}
  num_ok "$pos" || die bad-offset
  [ -d "$dir/started" ] || die no-run
  [ "$pos" -le "$(size "$dir/out")" ] || die offset-past-end
  case $kind in
    claude) [ -z "$th" ] || die usage ;;
    codex)
      case $th in ''|*[!A-Za-z0-9-]*) die bad-thread ;; esac
      [ ${#th} -le 64 ] || die bad-thread ;;
    *) die bad-kind ;;
  esac
  if [ -h "$dir/orphan" ] || [ -h "$dir/orphan.tmp" ]; then die symlink; fi
  printf '%s %s %s\n' "$pos" "$kind" "$th" > "$dir/orphan.tmp" && mv -f "$dir/orphan.tmp" "$dir/orphan" || die files
  status_line ;;
kill)
  [ $# -eq 2 ] || die usage
  setup "$1" "$2"
  [ -d "$dir" ] || die no-run
  stop_run
  status_line ;;
status)
  [ $# -eq 2 ] || die usage
  setup "$1" "$2"
  status_line ;;
gc)
  [ -d "$root" ] && [ ! -h "$root" ] || exit 0
  for c in "$root"/ct-*; do
    [ -d "$c" ] && [ ! -h "$c" ] || continue
    chat_ok "${c##*/}" || continue
    for r in "$c"/*; do
      [ -d "$r" ] && [ ! -h "$r" ] || continue
      run_ok "${r##*/}" || continue
      chat=${c##*/} run=${r##*/} dir=$r
      if [ -f "$dir/exit" ]; then
        older "$dir/exit" 0 && drop_run
        continue
      fi
      lf=$dir/lease
      [ -f "$lf" ] || lf=$dir/pid
      [ -f "$lf" ] || lf=$dir
      state
      if [ $st = running ]; then
        older "$lf" 6 || continue
      else
        older "$lf" 0 || continue
      fi
      stop_run
      drop_run
    done
    rmdir "$c" 2>/dev/null
  done
  exit 0 ;;
*) die usage ;;
esac
"##;

fn version_line() -> String {
    format!("# aynx-chat-relay {RELAY_VERSION}")
}

/// `start` 가 지우는 이름 — [`crate::pty::scrub_env_names`] 를 정렬 · 중복 없이(개발 · 릴리스 빌드가 같은 글자를 쓰게).
fn scrub_list() -> Vec<&'static str> {
    let mut names: Vec<&'static str> = crate::pty::scrub_env_names().collect();
    names.sort_unstable();
    names.dedup();
    names
}

pub(crate) fn relay_body() -> String {
    RELAY_TEMPLATE.replace(SCRUB_MARK, &scrub_list().join(" "))
}

/// 홈 기준 상대 경로 — `.config/aynx/chat/relay.v2.sh`.
pub(crate) fn relay_path() -> String {
    format!("{ROOT}/relay.v{RELAY_VERSION}.sh")
}

/// 프런트가 짓는 모양 그대로 — `ct-` + 소문자 UUID. 나머지는 원격 경로 조각이 되기 전에 거절한다.
pub(crate) fn chat_ok(id: &str) -> bool {
    id.strip_prefix("ct-")
        .is_some_and(|u| crate::side_chat::event::uuid_ok(u) && !u.bytes().any(|b| b.is_ascii_uppercase()))
}

/// 소문자 16진 16자.
pub(crate) fn run_ok(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub(crate) fn new_run_id() -> Result<String, String> {
    let mut b = [0u8; 8];
    getrandom::fill(&mut b).map_err(|_| "no randomness source".to_string())?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// 원격 실행 폴더 `~/.config/aynx/chat/<chat>/<run>/` — 만들 때 두 조각을 검사하므로 경로는 늘 뿌리 안이다.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RunDir {
    chat: String,
    run: String,
}

impl RunDir {
    pub(crate) fn new(chat: &str, run: &str) -> Option<Self> {
        (chat_ok(chat) && run_ok(run)).then(|| Self {
            chat: chat.to_string(),
            run: run.to_string(),
        })
    }

    pub(crate) fn chat(&self) -> &str {
        &self.chat
    }

    pub(crate) fn run(&self) -> &str {
        &self.run
    }

    /// 홈 기준 상대 경로(SFTP).
    pub(crate) fn dir(&self) -> String {
        format!("{ROOT}/{}/{}", self.chat, self.run)
    }

    pub(crate) fn inbox_dir(&self) -> String {
        format!("{}/inbox", self.dir())
    }

    /// 중계가 넘기는 이름 — 번호는 1 부터. 다 쓴 뒤 [`Self::inbox_tmp`] 에서 이 이름으로 rename 한다.
    pub(crate) fn inbox_line(&self, seq: u64) -> Option<String> {
        (seq > 0).then(|| format!("{}/{seq}.l", self.inbox_dir()))
    }

    /// 쓰는 중인 이름 — 중계는 `*.l` 만 넘긴다.
    pub(crate) fn inbox_tmp(&self, seq: u64) -> Option<String> {
        (seq > 0).then(|| format!("{}/{seq}.tmp", self.inbox_dir()))
    }

    /// 0600 — [`env_body`] 의 글자. `start` 가 읽자마자 지운다.
    pub(crate) fn env_file(&self) -> String {
        format!("{}/env", self.dir())
    }

    /// 0600 — Claude 의 `--mcp-config`. `Ready` 뒤 앱이 지운다(gc 도 이 이름을 안다).
    pub(crate) fn mcp_file(&self) -> String {
        format!("{}/mcp.json", self.dir())
    }
}

/// 환경 변수 이름 — sh 가 받는 모양만.
fn env_name_ok(name: &str) -> bool {
    let mut b = name.bytes();
    b.next().is_some_and(|c| c == b'_' || c.is_ascii_alphabetic()) && b.all(|c| c == b'_' || c.is_ascii_alphanumeric())
}

/// `env` 파일 글자 — 줄마다 `NAME='값'`(중계가 `set -a` 로 읽어 export 한다).
pub(crate) fn env_body(vars: &[(&str, &str)]) -> Result<String, String> {
    let mut out = String::new();
    for (name, value) in vars {
        if !env_name_ok(name) {
            return Err(format!("bad-env-name {name}"));
        }
        if value.contains('\0') {
            return Err(format!("bad-env-value {name}"));
        }
        out.push_str(&format!("{name}={}\n", sh_quote(value)));
    }
    Ok(out)
}

/// 실행 파일 — 이름(PATH · 로그인 셸에서 찾음) 또는 절대 경로. 중계도 같은 글자 집합만 받는다.
fn cli_ok(cli: &str) -> bool {
    !cli.is_empty()
        && !cli.starts_with('-')
        && cli.bytes().all(|b| b.is_ascii_alphanumeric() || b"._/+@-".contains(&b))
}

/// 원격 명령 글자 — 이 기능이 원격에서 exec 하는 글자는 여기서만 짓는다.
pub(crate) mod cmd {
    use super::*;

    fn relay() -> String {
        format!("sh {}", sh_path(&format!("~/{}", relay_path())))
    }

    /// 판 표식(둘째 줄)이 다를 때만 원자적으로 쓴다(임시 파일 → chmod 700 → mv).
    pub(crate) fn install() -> String {
        format!(
            "mkdir -p {root} && chmod 700 {root} && {{ f={path}; \
             if [ -f \"$f\" ] && [ \"$(sed -n 2p \"$f\" 2>/dev/null)\" = {marker} ]; then :; \
             else printf '%s' {body} > \"$f.aynx-tmp\" && chmod 700 \"$f.aynx-tmp\" && mv -f \"$f.aynx-tmp\" \"$f\"; fi; }}",
            root = sh_path(&format!("~/{ROOT}")),
            path = sh_path(&format!("~/{}", relay_path())),
            marker = sh_quote(&version_line()),
            body = sh_quote(&relay_body()),
        )
    }

    /// `cwd` 가 비었으면 홈, `~` · `~/…` 는 중계가 홈으로 편다. 곧바로 상태 줄 하나를 찍고 끝난다(exec 채널을 쥐지 않는다).
    /// 끝 코드 0 = 이번에 띄움(CLI 를 못 찾았으면 상태가 `exited`) · [`START_ALREADY`] · [`RELAY_ERROR`].
    pub(crate) fn start(run: &RunDir, cwd: &str, cli: &str, args: &[String]) -> Result<String, String> {
        if !cli_ok(cli) {
            return Err("bad-cli".into());
        }
        if cwd.chars().any(char::is_control) {
            return Err("bad-cwd".into());
        }
        if args.iter().any(|a| a.contains('\0')) {
            return Err("bad-arg".into());
        }
        let mut out = format!(
            "{} start {} {} {} -- {}",
            relay(),
            sh_quote(run.chat()),
            sh_quote(run.run()),
            sh_quote(cwd),
            sh_quote(cli)
        );
        for a in args {
            out.push(' ');
            out.push_str(&sh_quote(a));
        }
        Ok(out)
    }

    /// `out` 을 바이트 `offset` 부터 흘린다. CLI 가 끝나면 남은 것을 비우고 표준 오류에 `aynx-relay: exit N` · 같은 코드로 끝난다.
    pub(crate) fn attach(run: &RunDir, offset: u64) -> String {
        format!("{} attach {} {} {offset}", relay(), sh_quote(run.chat()), sh_quote(run.run()))
    }

    /// TERM(그룹) → 5초 → KILL · `exit` 은 반드시 남는다. 상태 줄 하나.
    pub(crate) fn kill(run: &RunDir) -> String {
        format!("{} kill {} {}", relay(), sh_quote(run.chat()), sh_quote(run.run()))
    }

    /// 앱이 도는 턴을 남기고 떠난다 — `out` 의 `offset`(줄 경계) 뒤에 그 턴의 끝 줄이 오면 중계가 CLI 를 끈다. 상태 줄 하나.
    pub(crate) fn leave(run: &RunDir, offset: u64, end: &TurnEnd) -> Result<String, String> {
        let mut out = format!("{} leave {} {} {offset}", relay(), sh_quote(run.chat()), sh_quote(run.run()));
        match end {
            TurnEnd::Claude => out.push_str(" claude"),
            TurnEnd::Codex(thread) => {
                if !thread_ok(thread) {
                    return Err("bad-thread".into());
                }
                out.push_str(&format!(" codex {}", sh_quote(thread)));
            }
        }
        Ok(out)
    }

    /// 상태 줄 하나 — 다시 붙기 · 장부의 남은 kill 이 본다.
    pub(crate) fn status(run: &RunDir) -> String {
        format!("{} status {} {}", relay(), sh_quote(run.chat()), sh_quote(run.run()))
    }

    /// 끝난 지 24시간 · lease 7일(산 실행은 끈 뒤) · 죽은 채 하루 묵은 실행을 지운다.
    pub(crate) fn gc() -> String {
        format!("{} gc", relay())
    }

    /// 원격 폴더 확인 — 있으면 실제 경로 한 줄(`pwd`) · 없으면 끝 코드 1. 빈 값 · `~` · `~/…` 는 홈 기준(중계의 `start` 와 같다).
    pub(crate) fn dir_check(cwd: &str) -> Result<String, String> {
        if cwd.chars().any(char::is_control) {
            return Err("bad-cwd".into());
        }
        let p = if cwd.is_empty() { "~" } else { cwd };
        Ok(format!("cd {} 2>/dev/null && pwd", sh_path(p)))
    }
}

/// 남긴 턴의 끝 줄을 알아보는 꼴 — Codex 는 본 스레드 id 로 하위 스레드의 끝과 가른다.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum TurnEnd {
    Claude,
    Codex(String),
}

/// Codex 스레드 id — 중계도 같은 글자만 받는다.
fn thread_ok(t: &str) -> bool {
    !t.is_empty() && t.len() <= 64 && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RunState {
    /// 띄운 적 없음(폴더만 있거나 없음).
    None,
    /// `start` 가 잠금을 잡았고 감독 프로세스가 아직 pid 를 적지 않았다.
    Starting,
    Running,
    Exited,
    /// 끝 코드 없이 감독 프로세스가 사라졌다(KILL · 재부팅).
    Lost,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct RunStatus {
    pub(crate) state: RunState,
    /// `Exited` 일 때만.
    pub(crate) exit: Option<i32>,
    /// CLI 에 넘긴 마지막 inbox 번호.
    pub(crate) acked: u64,
    /// inbox 에 남은 가장 큰 번호(없으면 0) — 아직 넘기지 않았어도 중계가 곧 넘긴다.
    pub(crate) inbox: u64,
    /// `out` 바이트 수.
    pub(crate) out: u64,
    /// 0 = 남긴 표지 없음 · 1 = 앱이 남긴 턴(표지) · 2 = 남긴 턴이 주인 없이 끝나 중계가 CLI 를 껐다.
    pub(crate) left: u8,
}

impl RunStatus {
    /// 다음 inbox 번호의 바로 앞 — 넘겼거나 넘길 줄의 끝(새 쓰기는 그 뒤에서 잇는다).
    pub(crate) fn written(&self) -> u64 {
        self.acked.max(self.inbox)
    }
}

/// `status` · `start` · `kill` 의 표준 출력에서 마지막 상태 줄을 읽는다(앞의 다른 줄은 건너뜀). 모양이 하나라도 틀리면 `None`.
pub(crate) fn parse_status(text: &str) -> Option<RunStatus> {
    let line = text.lines().rev().find_map(|l| l.trim_end_matches('\r').strip_prefix(STATUS_PREFIX))?;
    let mut it = line.split(' ');
    let mut field = |key: &str| it.next().and_then(|kv| kv.strip_prefix(key)?.strip_prefix('='));
    if field("v")? != "2" {
        return None;
    }
    let state = match field("state")? {
        "none" => RunState::None,
        "starting" => RunState::Starting,
        "running" => RunState::Running,
        "exited" => RunState::Exited,
        "lost" => RunState::Lost,
        _ => return None,
    };
    let exit = match field("exit")? {
        "-" => None,
        n => Some(n.parse::<u8>().ok()? as i32),
    };
    if exit.is_some() != (state == RunState::Exited) {
        return None;
    }
    let acked = field("acked")?.parse().ok()?;
    let inbox = field("inbox")?.parse().ok()?;
    let out = field("out")?.parse().ok()?;
    let left = match field("left")? {
        "0" => 0,
        "1" => 1,
        "2" => 2,
        _ => return None,
    };
    if it.next().is_some() {
        return None;
    }
    Some(RunStatus { state, exit, acked, inbox, out, left })
}

/// `attach` 의 표준 오류 줄. 빈 줄(30초마다 — 끊긴 채널을 알아채는 살아 있음 확인)과 모르는 줄은 `None`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum RelayNote {
    /// CLI 가 이 코드로 끝났고 `out` 을 끝까지 흘렸다.
    Exit(i32),
    /// 끝 코드 없이 감독 프로세스가 사라졌다.
    Lost,
    /// 중계의 거절 낱말(`bad-offset` · `offset-past-end` · `no-run` …).
    Error(String),
}

pub(crate) fn parse_note(line: &str) -> Option<RelayNote> {
    let rest = line.trim_end_matches(['\r', '\n']).strip_prefix(NOTE_PREFIX)?;
    if rest == "lost" {
        return Some(RelayNote::Lost);
    }
    if let Some(code) = rest.strip_prefix("exit ") {
        return code.parse::<u8>().ok().map(|c| RelayNote::Exit(c as i32));
    }
    let word = rest.strip_prefix("error ")?;
    (!word.is_empty() && word.bytes().all(|b| b.is_ascii_lowercase() || b == b'-'))
        .then(|| RelayNote::Error(word.to_string()))
}

#[cfg(test)]
mod tests;
/// 시험의 원격 — 로컬 sh 가 임시 홈에서 중계를 돌린다.
#[cfg(test)]
pub(crate) mod tests_io;
