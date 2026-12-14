//! 시험의 원격 — [`RemoteIo`] 를 로컬 sh 와 임시 홈으로 갈음한다. 중계는 진짜(`cmd::install`)이고 SFTP 는 파일 쓰기다.
//! 끝나면(실패해도) 끝 코드가 없는 실행의 그룹을 그 pgid 로만 · 띄운 `attach` 는 제가 적은 그룹 pid 로만 죽인다(이름 · 명령줄로 찾지 않는다).

use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, Output, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use super::tests::{shell, temp_dir, Sh};
use super::{cmd, ROOT};
use crate::server::chat_proc::remote::{ExecOut, ExecStream, RemoteIo, StreamMsg};
use crate::ssh::sh_quote;

pub(crate) struct ShIo {
    sh: &'static Sh,
    root: PathBuf,
    home: PathBuf,
    /// 띄운 `attach` 와 그 그룹 pid 파일 — sh 만 죽이면 하위 셸(따라 읽기 고리)이 남는다.
    kids: Mutex<Vec<Kid>>,
    /// 끊긴 전송로 흉내 — 모든 길이 실패한다.
    dead: AtomicBool,
    /// 띄운 `attach` 수(pid 파일 이름 · 읽기 하나 확인).
    streams: AtomicUsize,
    /// 다음 rename 하나는 해 놓고 실패라고 답한다(넘어갔는지 모르는 쓰기).
    rename_lies: AtomicBool,
}

type Kid = (Arc<Mutex<Child>>, PathBuf);

/// 그 `attach` 의 그룹을 pid 파일의 값으로만 죽이고 sh 를 거둔다.
fn end_kid(sh: &Sh, root: &std::path::Path, (child, pid): &Kid) {
    let pg = std::fs::read_to_string(pid).unwrap_or_default();
    let pg = pg.trim();
    if !pg.is_empty() && pg.bytes().all(|b| b.is_ascii_digit()) {
        let _ = sh.command(&format!("kill -s KILL -- -{pg} 2>/dev/null; kill -s KILL {pg} 2>/dev/null"), root).stdin(Stdio::null()).output();
    }
    let mut c = child.lock().unwrap();
    let _ = c.kill();
    let _ = c.wait();
}

impl ShIo {
    /// 쓸 sh 가 없으면 `None`(까닭은 `shell` 이 찍는다). 중계를 깐 홈.
    pub(crate) fn new(tag: &str) -> Option<Arc<ShIo>> {
        let sh = shell()?;
        let root = temp_dir(tag);
        let home = root.join("home");
        for d in ["bin", "work", ".config/aynx"] {
            std::fs::create_dir_all(home.join(d)).unwrap();
        }
        let io = Arc::new(ShIo { sh, root, home, kids: Mutex::new(Vec::new()), dead: AtomicBool::new(false), streams: AtomicUsize::new(0), rename_lies: AtomicBool::new(false) });
        let o = io.run(&cmd::install());
        assert!(o.status.success(), "설치: {o:?}");
        Some(io)
    }

    /// `~/bin/<name>` 실행 파일 — PATH 에 있다.
    pub(crate) fn put_bin(&self, name: &str, body: &str) {
        let p = self.home.join("bin").join(name);
        std::fs::write(&p, body).unwrap();
        let o = self.run(&format!("chmod 755 {}", sh_quote(&self.sh.posix(&p))));
        assert!(o.status.success(), "{o:?}");
    }

    pub(crate) fn path(&self, rel: &str) -> PathBuf {
        self.home.join(rel)
    }

    pub(crate) fn read(&self, rel: &str) -> String {
        std::fs::read_to_string(self.path(rel)).unwrap_or_default()
    }

    pub(crate) fn kill_link(&self) {
        self.dead.store(true, Ordering::SeqCst);
    }

    /// 전송로가 죽는다 — 띄운 `attach` 도 끊긴다(원격 실행 · 중계는 그대로 돈다).
    pub(crate) fn drop_link(&self) {
        self.kill_link();
        for k in self.kids.lock().unwrap().drain(..) {
            end_kid(self.sh, &self.root, &k);
        }
    }

    pub(crate) fn revive(&self) {
        self.dead.store(false, Ordering::SeqCst);
    }

    pub(crate) fn streams(&self) -> usize {
        self.streams.load(Ordering::SeqCst)
    }

    pub(crate) fn lie_on_next_rename(&self) {
        self.rename_lies.store(true, Ordering::SeqCst);
    }

    fn script(&self, cmd: &str) -> String {
        format!(
            "HOME={home}; export HOME; PATH=\"$HOME/bin:$PATH\"; export PATH; SHELL=$(command -v sh); export SHELL; unset CLAUDECODE CLAUDE_CONFIG_DIR CODEX_HOME; {cmd}",
            home = sh_quote(&self.sh.posix(&self.home)),
        )
    }

    pub(crate) fn run(&self, cmd: &str) -> Output {
        self.sh.command(&self.script(cmd), &self.root).stdin(Stdio::null()).output().unwrap()
    }

    fn up(&self) -> Result<(), String> {
        if self.dead.load(Ordering::SeqCst) {
            return Err("the transport is gone".into());
        }
        Ok(())
    }

    fn local(&self, rel: &str) -> Result<PathBuf, String> {
        self.up()?;
        if rel.starts_with('/') || rel.split('/').any(|c| c == "..") {
            return Err(format!("not a home path: {rel}"));
        }
        Ok(self.home.join(rel))
    }
}

impl RemoteIo for ShIo {
    fn exec(&self, command: &str, _timeout: Duration) -> Result<ExecOut, String> {
        self.up()?;
        let o = self.run(command);
        Ok(ExecOut {
            code: o.status.code().map(i64::from),
            stdout: String::from_utf8_lossy(&o.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&o.stderr).into_owned(),
        })
    }

    fn exec_stream(&self, command: &str) -> Result<ExecStream, String> {
        self.up()?;
        let pid = self.root.join(format!("attach-{}.pid", self.streams.fetch_add(1, Ordering::SeqCst)));
        // 네이티브 부모가 띄운 sh 는 제 pid 가 그룹 — 하위 셸까지 그 값으로 죽인다
        let script = format!("printf '%s' $$ > {}; {}", sh_quote(&self.sh.posix(&pid)), self.script(command));
        let mut child = self
            .sh
            .command(&script, &self.root)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let (tx, rx) = mpsc::channel();
        let pump = |mut r: Box<dyn Read + Send>, err: bool, tx: mpsc::Sender<StreamMsg>| {
            std::thread::spawn(move || {
                let mut buf = vec![0u8; 16 * 1024];
                loop {
                    match r.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            let b = buf[..n].to_vec();
                            let _ = tx.send(if err { StreamMsg::Err(b) } else { StreamMsg::Out(b) });
                        }
                    }
                }
            })
        };
        let out = pump(Box::new(child.stdout.take().unwrap()), false, tx.clone());
        let err = pump(Box::new(child.stderr.take().unwrap()), true, tx.clone());
        let kid: Kid = (Arc::new(Mutex::new(child)), pid);
        self.kids.lock().unwrap().push(kid.clone());
        // 두 관이 다 닫힌 뒤에 끝 — 실제 채널처럼 출력이 끝보다 먼저 간다
        std::thread::spawn(move || {
            let _ = out.join();
            let _ = err.join();
            let _ = tx.send(StreamMsg::End);
        });
        let (sh, root) = (self.sh, self.root.clone());
        let stop = Box::new(move || end_kid(sh, &root, &kid));
        Ok(ExecStream { rx, stop })
    }

    fn mkdir_private(&self, path: &str) -> Result<(), String> {
        match std::fs::create_dir(self.local(path)?) {
            Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => Err(e.to_string()),
            _ => Ok(()),
        }
    }

    fn write_private(&self, path: &str, bytes: &[u8]) -> Result<(), String> {
        std::fs::write(self.local(path)?, bytes).map_err(|e| e.to_string())
    }

    fn rename(&self, from: &str, to: &str) -> Result<(), String> {
        std::fs::rename(self.local(from)?, self.local(to)?).map_err(|e| e.to_string())?;
        if self.rename_lies.swap(false, Ordering::SeqCst) {
            return Err("the channel closed before the answer".into());
        }
        Ok(())
    }

    fn remove(&self, path: &str) -> Result<(), String> {
        std::fs::remove_file(self.local(path)?).map_err(|e| e.to_string())
    }

    /// 홈 아래 절대 경로(원격 대화 기록 찾기의 꼴)도 받는다.
    fn read_range(&self, path: &str, from: u64, max: u64) -> Result<Vec<u8>, String> {
        use std::io::Seek;
        let home = format!("{}/", self.sh.posix(&self.home));
        let rel = path.strip_prefix(&home).unwrap_or(path);
        let mut f = std::fs::File::open(self.local(rel)?).map_err(|e| e.to_string())?;
        f.seek(std::io::SeekFrom::Start(from)).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        f.take(max).read_to_end(&mut out).map_err(|e| e.to_string())?;
        Ok(out)
    }

    fn read_tail(&self, path: &str, max: u64) -> Result<(Vec<u8>, bool), String> {
        use std::io::Seek;
        let home = format!("{}/", self.sh.posix(&self.home));
        let local = self.local(path.strip_prefix(&home).unwrap_or(path))?;
        let m = std::fs::symlink_metadata(&local).map_err(|e| e.to_string())?;
        if !m.is_file() {
            return Err("not a plain file".into());
        }
        let start = m.len().saturating_sub(max);
        let mut f = std::fs::File::open(local).map_err(|e| e.to_string())?;
        f.seek(std::io::SeekFrom::Start(start)).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        f.take(max).read_to_end(&mut out).map_err(|e| e.to_string())?;
        Ok((out, start > 0))
    }

    fn home(&self) -> Result<String, String> {
        self.up()?;
        Ok(self.sh.posix(&self.home))
    }

    fn alive(&self) -> bool {
        !self.dead.load(Ordering::SeqCst)
    }
}

impl Drop for ShIo {
    fn drop(&mut self) {
        for k in self.kids.lock().unwrap().drain(..) {
            end_kid(self.sh, &self.root, &k);
        }
        // 끝 코드가 있는 실행은 감독 프로세스가 이미 끝났다 — 그 pid 는 남의 것이 됐을 수 있어 건드리지 않는다.
        let chats = std::fs::read_dir(self.home.join(ROOT)).into_iter().flatten().flatten();
        for chat in chats {
            for run in std::fs::read_dir(chat.path()).into_iter().flatten().flatten() {
                let dir = run.path();
                if dir.join("exit").exists() {
                    continue;
                }
                let pg = std::fs::read_to_string(dir.join("pid")).unwrap_or_default();
                let pg = pg.trim();
                if !pg.is_empty() && pg.bytes().all(|b| b.is_ascii_digit()) {
                    let _ = self.run(&format!("kill -s KILL -- -{pg} 2>/dev/null; kill -s KILL {pg} 2>/dev/null"));
                }
            }
        }
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

