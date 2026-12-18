use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const BIN_NAME: &str = if cfg!(windows) { "clinical-os.exe" } else { "clinical-os" };
const LISTENING_PREFIX: &str = "Clinical-OS listening on ";
const START_TIMEOUT: Duration = Duration::from_secs(10);
const NOT_FOUND_MSG: &str = "未在本机找到 clinical-os 可执行文件，请先安装或切换到远程服务地址。";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct ManagedBackendStatus {
    pub managed: bool,
    pub url: Option<String>,
    pub pid: Option<u32>,
    pub bin_path: Option<String>,
    pub error: Option<String>,
}

impl ManagedBackendStatus {
    fn failed(bin_path: Option<String>, error: impl Into<String>) -> Self {
        Self { managed: false, url: None, pid: None, bin_path, error: Some(error.into()) }
    }
}

pub fn parse_listening_url(line: &str) -> Option<String> {
    let idx = line.find(LISTENING_PREFIX)?;
    let raw = line[idx + LISTENING_PREFIX.len()..].trim().trim_end_matches('/');
    let port_str = raw.strip_prefix("http://127.0.0.1:")?;
    if port_str.is_empty() || !port_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let port: u16 = port_str.parse().ok()?;
    if port == 0 {
        return None;
    }
    Some(format!("http://127.0.0.1:{port}"))
}

fn find_clinical_os_bin() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("CLINICAL_OS_BIN") {
        let p = PathBuf::from(explicit.trim());
        if !p.as_os_str().is_empty() && p.is_file() {
            return Some(p);
        }
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(BIN_NAME);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    let home_key = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    if let Some(home) = std::env::var_os(home_key) {
        let candidate = Path::new(&home).join(".cargo").join("bin").join(BIN_NAME);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn terminate_child(child: &mut Child) {
    #[cfg(windows)]
    {
        let mut kill_cmd = Command::new("taskkill");
        kill_cmd
            .args(["/F", "/T", "/PID", &child.id().to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let _ = kill_cmd.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(windows)]
struct KillJob(isize);

#[cfg(windows)]
impl KillJob {
    fn attach(child: &Child) -> Option<Self> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok_info = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            let proc_handle = child.as_raw_handle();
            if ok_info == 0 || AssignProcessToJobObject(job, proc_handle) == 0 {
                CloseHandle(job);
                return None;
            }
            Some(Self(job as isize))
        }
    }
}

#[cfg(windows)]
impl Drop for KillJob {
    fn drop(&mut self) {
        if self.0 != 0 {
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(self.0 as _);
            }
        }
    }
}

#[derive(Default)]
struct BackendState {
    status: ManagedBackendStatus,
    child: Option<Child>,
    #[cfg(windows)]
    job: Option<KillJob>,
}

impl BackendState {
    fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            terminate_child(&mut child);
        }
        #[cfg(windows)]
        {
            self.job.take();
        }
        self.status.managed = false;
        self.status.url = None;
        self.status.pid = None;
    }
}

#[derive(Default)]
pub struct ManagedBackend(Mutex<BackendState>);

impl ManagedBackend {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn status(&self) -> ManagedBackendStatus {
        self.0.lock().map(|g| g.status.clone()).unwrap_or_else(|e| e.into_inner().status.clone())
    }

    pub fn restart(&self) -> ManagedBackendStatus {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        state.stop();
        let Some(bin) = find_clinical_os_bin() else {
            state.status = ManagedBackendStatus::failed(None, NOT_FOUND_MSG);
            return state.status.clone();
        };
        let bin_str = bin.display().to_string();
        let mut cmd = Command::new(&bin);
        cmd.args(["serve", "--port", "0"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                state.status = ManagedBackendStatus::failed(Some(bin_str), format!("启动本机 clinical-os 失败：{err}"));
                return state.status.clone();
            }
        };
        #[cfg(windows)]
        let job = KillJob::attach(&child);
        let pid = child.id();

        let (tx, rx) = mpsc::channel();
        if let Some(stdout) = child.stdout.take() {
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut line = String::new();
                let mut tx_opt = Some(tx);
                while let Ok(n) = reader.read_line(&mut line) {
                    if n == 0 {
                        break;
                    }
                    if let Some(ref sender) = tx_opt {
                        if let Some(url) = parse_listening_url(&line) {
                            let _ = sender.send(url);
                            tx_opt = None;
                        }
                    }
                    line.clear();
                }
            });
        }

        match rx.recv_timeout(START_TIMEOUT) {
            Ok(url) => {
                state.status = ManagedBackendStatus {
                    managed: true,
                    url: Some(url),
                    pid: Some(pid),
                    bin_path: Some(bin_str),
                    error: None,
                };
                state.child = Some(child);
                #[cfg(windows)]
                {
                    state.job = job;
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                terminate_child(&mut child);
                state.status = ManagedBackendStatus::failed(
                    Some(bin_str),
                    "本机 clinical-os 启动超时，未检测到监听地址。",
                );
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                terminate_child(&mut child);
                state.status = ManagedBackendStatus::failed(
                    Some(bin_str),
                    "本机 clinical-os 启动后提前退出，未输出监听地址。",
                );
            }
        }
        state.status.clone()
    }

    pub fn shutdown(&self) {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        state.stop();
    }
}

impl Drop for ManagedBackend {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_listening_url() {
        assert_eq!(
            parse_listening_url("Clinical-OS listening on http://127.0.0.1:6156\n"),
            Some("http://127.0.0.1:6156".to_string())
        );
    }

    #[test]
    fn parses_listening_url_with_leading_noise_and_trailing_slash() {
        assert_eq!(
            parse_listening_url("2026-12-19 INFO Clinical-OS listening on http://127.0.0.1:43210/  \r\n"),
            Some("http://127.0.0.1:43210".to_string())
        );
    }

    #[test]
    fn rejects_invalid_ports_and_non_loopback_hosts() {
        for bad in [
            "Clinical-OS listening on http://127.0.0.1:0",
            "Clinical-OS listening on http://127.0.0.1:70000",
            "Clinical-OS listening on http://127.0.0.1:abc",
            "Clinical-OS listening on http://127.0.0.1:8080/api",
            "Clinical-OS listening on http://0.0.0.0:8080",
            "Clinical-OS listening on http://localhost:8080",
            "Clinical-OS listening on https://127.0.0.1:8080",
            "random log line without prefix",
        ] {
            assert_eq!(parse_listening_url(bad), None, "should reject: {bad}");
        }
    }

    #[test]
    fn serializes_status_with_exact_ipc_contract_keys() {
        let status = ManagedBackendStatus::failed(None, NOT_FOUND_MSG);
        let value = serde_json::to_value(&status).expect("serialize status");
        assert_eq!(value["managed"], serde_json::json!(false));
        assert!(value["url"].is_null());
        assert!(value["pid"].is_null());
        assert!(value["bin_path"].is_null());
        assert_eq!(value["error"], serde_json::json!(NOT_FOUND_MSG));
    }

    #[test]
    fn managed_backend_lifecycle_start_and_shutdown() {
        if find_clinical_os_bin().is_none() {
            let backend = ManagedBackend::new();
            let status = backend.restart();
            assert!(!status.managed);
            assert!(status.error.is_some());
            return;
        }
        let backend = ManagedBackend::new();
        let started = backend.restart();
        assert!(started.managed, "expected managed=true, got {started:?}");
        let url = started.url.as_deref().expect("url");
        assert!(url.starts_with("http://127.0.0.1:"));
        let addr = url.trim_start_matches("http://");
        assert!(std::net::TcpStream::connect(addr).is_ok(), "backend should listen on {addr}");
        backend.shutdown();
        let stopped = backend.status();
        assert!(!stopped.managed);
        assert!(stopped.url.is_none());
        assert!(stopped.pid.is_none());
        assert!(
            std::net::TcpStream::connect(addr).is_err(),
            "backend port {addr} should be closed after shutdown"
        );
    }
}
