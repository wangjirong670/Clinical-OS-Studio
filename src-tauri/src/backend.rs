use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const BIN_NAME: &str = if cfg!(windows) { "clinical-os.exe" } else { "clinical-os" };
const LISTENING_PREFIX_LOWER: &str = "clinical-os listening on ";
const START_TIMEOUT: Duration = Duration::from_secs(10);
const NOT_FOUND_MSG: &str = "未在本机找到 clinical-os 可执行文件，请先安装 Clinical-OS v1.1.0+ 或切换到远程服务地址。";
const CORE_RELEASE_BASE_URL: &str =
    "https://github.com/wangjirong670/Clinical-OS/releases/download/v1.1.0";

fn core_archive_name() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some("clinical-os-v1.1.0-windows-x86_64.zip"),
        ("linux", "x86_64") => Some("clinical-os-v1.1.0-linux-x86_64.tar.gz"),
        ("macos", "aarch64") => Some("clinical-os-v1.1.0-darwin-aarch64.tar.gz"),
        _ => None,
    }
}

fn user_home_dir() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn managed_bin_dir() -> Option<PathBuf> {
    Some(user_home_dir()?.join(".clinical-os").join("bin"))
}

fn parse_sha256_hex(text: &str) -> Option<String> {
    text.split_whitespace()
        .find(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_ascii_lowercase)
}

fn run_quiet_cmd(program: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(program);
    cmd.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().map_err(|e| format!("无法调用系统工具 {program}：{e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("{program} 执行失败（退出码 {:?}）", out.status.code())
        } else {
            format!("{program} 执行失败：{stderr}")
        });
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let p = path.to_str().ok_or("下载路径包含无效 UTF-8 字符")?;
    let out = if cfg!(windows) {
        run_quiet_cmd("certutil", &["-hashfile", p, "SHA256"])?
    } else if cfg!(target_os = "macos") {
        run_quiet_cmd("shasum", &["-a", "256", p])?
    } else {
        run_quiet_cmd("sha256sum", &[p])?
    };
    parse_sha256_hex(&out).ok_or_else(|| "无法解析安装包 SHA-256 校验值".to_string())
}

fn download_and_install_core() -> Result<PathBuf, String> {
    let archive_name = core_archive_name()
        .ok_or("当前系统架构暂未提供预编译核心包，请手动编译并选择本机文件。")?;
    let bin_dir = managed_bin_dir().ok_or("无法定位用户主目录以保存核心文件。")?;
    let staging = bin_dir.join(".staging");
    let extract_dir = staging.join("extract");
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&extract_dir).map_err(|e| format!("无法创建核心安装目录：{e}"))?;

    let result = (|| -> Result<PathBuf, String> {
        let (archive_path, sha_path) = (staging.join(archive_name), staging.join(format!("{archive_name}.sha256")));
        let archive_url = format!("{CORE_RELEASE_BASE_URL}/{archive_name}");
        let sha_url = format!("{archive_url}.sha256");
        let (curl, tar) = if cfg!(windows) { ("curl.exe", "tar.exe") } else { ("curl", "tar") };
        let (a_str, s_str, e_str) = (
            archive_path.to_str().ok_or("归档路径无效")?,
            sha_path.to_str().ok_or("校验文件路径无效")?,
            extract_dir.to_str().ok_or("解压路径无效")?,
        );
        run_quiet_cmd(curl, &["-fsSL", "--retry", "2", "--connect-timeout", "15", "--max-time", "180", "-o", a_str, &archive_url])?;
        run_quiet_cmd(curl, &["-fsSL", "--retry", "2", "--connect-timeout", "15", "--max-time", "30", "-o", s_str, &sha_url])?;

        let sha_text = std::fs::read_to_string(&sha_path).map_err(|e| format!("读取官方校验文件失败：{e}"))?;
        let expected = parse_sha256_hex(&sha_text).ok_or("官方 .sha256 文件格式无效")?;
        if compute_file_sha256(&archive_path)? != expected {
            return Err("核心安装包 SHA-256 校验不一致，已中止安装。".to_string());
        }
        run_quiet_cmd(tar, &["-xf", a_str, "-C", e_str])?;
        let extracted_bin = extract_dir.join(BIN_NAME);
        if !extracted_bin.is_file() {
            return Err(format!("归档中未找到 {BIN_NAME}"));
        }
        let target_bin = bin_dir.join(BIN_NAME);
        std::fs::copy(&extracted_bin, &target_bin).map_err(|e| format!("安装核心可执行文件失败：{e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&target_bin, std::fs::Permissions::from_mode(0o755));
        }
        Ok(target_bin)
    })();

    let _ = std::fs::remove_dir_all(&staging);
    result
}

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
    let lower = line.to_ascii_lowercase();
    let idx = lower.find(LISTENING_PREFIX_LOWER)?;
    let raw = line[idx + LISTENING_PREFIX_LOWER.len()..].trim().trim_end_matches('/');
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

fn find_clinical_os_bin(custom_bin: Option<&Path>) -> Option<PathBuf> {
    let direct_candidates = [
        std::env::var("CLINICAL_OS_BIN").ok().map(|s| PathBuf::from(s.trim())).filter(|p| !p.as_os_str().is_empty()),
        custom_bin.map(Path::to_path_buf),
        managed_bin_dir().map(|d| d.join(BIN_NAME)),
        std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join(BIN_NAME))),
    ];
    if let Some(found) = direct_candidates.into_iter().flatten().find(|p| p.is_file()) {
        return Some(found);
    }
    if let Some(paths) = std::env::var_os("PATH") {
        if let Some(found) = std::env::split_paths(&paths).map(|d| d.join(BIN_NAME)).find(|p| p.is_file()) {
            return Some(found);
        }
    }
    user_home_dir().map(|h| h.join(".cargo").join("bin").join(BIN_NAME)).filter(|p| p.is_file())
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
    custom_bin: Option<PathBuf>,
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

#[derive(Clone, Default)]
pub struct ManagedBackend(Arc<Mutex<BackendState>>);

impl ManagedBackend {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn status(&self) -> ManagedBackendStatus {
        self.0.lock().map(|g| g.status.clone()).unwrap_or_else(|e| e.into_inner().status.clone())
    }

    pub fn use_local_bin(&self, raw_path: &str) -> ManagedBackendStatus {
        let path = PathBuf::from(raw_path.trim());
        if !path.is_file() {
            let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
            state.status = ManagedBackendStatus::failed(None, "所选路径不是有效的可执行文件。");
            return state.status.clone();
        }
        {
            let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
            state.custom_bin = Some(path);
        }
        self.restart()
    }

    pub fn install_official_and_start(&self) -> ManagedBackendStatus {
        {
            let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
            state.stop();
        }
        match download_and_install_core() {
            Ok(bin_path) => {
                {
                    let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
                    state.custom_bin = Some(bin_path);
                }
                self.restart()
            }
            Err(err) => {
                let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
                state.status = ManagedBackendStatus::failed(None, err);
                state.status.clone()
            }
        }
    }

    pub fn restart(&self) -> ManagedBackendStatus {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        state.stop();
        let Some(bin) = find_clinical_os_bin(state.custom_bin.as_deref()) else {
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
            parse_listening_url("clinical-os listening on http://127.0.0.1:6156\n"),
            Some("http://127.0.0.1:6156".to_string())
        );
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
    fn parses_sha256_from_certutil_and_sha256sum_outputs() {
        let hex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        assert_eq!(parse_sha256_hex(&format!("{hex}  clinical-os-v1.0.0.zip\n")), Some(hex.to_string()));
        assert_eq!(
            parse_sha256_hex(&format!("SHA256 hash of file:\r\n{}\r\nCertUtil: -hashfile command completed successfully.\r\n", hex.to_ascii_uppercase())),
            Some(hex.to_string())
        );
        assert_eq!(parse_sha256_hex("not-a-hash"), None);
    }

    #[test]
    fn managed_backend_lifecycle_start_and_shutdown() {
        if find_clinical_os_bin(None).is_none() {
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
