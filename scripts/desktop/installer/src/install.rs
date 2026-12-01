use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    env, fs, io,
    os::windows::{ffi::OsStrExt, fs::MetadataExt, process::CommandExt},
    path::{Component, Path, PathBuf, Prefix},
    process::{Command, Stdio},
    ptr::{null, null_mut},
};
use tempfile::{Builder, TempDir};
use windows_sys::Win32::{
    Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
    Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        },
        LibraryLoader::{
            FindResourceW, GetModuleHandleW, LoadResource, LockResource, SizeofResource,
        },
    },
};
use winreg::{
    RegKey,
    enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WOW64_64KEY},
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
const MIB: u64 = 1024 * 1024;

#[derive(Debug, Clone)]
pub enum Failure {
    Running,
    Destination,
    DataDirectory,
    Occupied,
    NotWritable,
    Space,
    TempSpace,
    ChangedLocation,
    InvalidPackage,
    Installer(i32),
    Uninstaller(i32),
    System(String),
}

impl Failure {
    pub fn code(&self) -> i32 {
        match self {
            Self::Running => 10,
            Self::Destination | Self::DataDirectory | Self::Occupied => 11,
            Self::NotWritable => 12,
            Self::Space => 13,
            Self::ChangedLocation => 14,
            Self::TempSpace => 15,
            Self::InvalidPackage => 16,
            Self::Installer(code) | Self::Uninstaller(code) => *code,
            Self::System(_) => 20,
        }
    }
}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        Self::System(error.to_string())
    }
}

#[derive(Debug, Deserialize)]
struct Installation {
    version: String,
    guid: String,
    product: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PackageMetadata {
    #[serde(flatten)]
    identity: Installation,
    installed_bytes: u64,
    digest: String,
}

#[derive(Debug)]
pub struct Setup {
    metadata: PackageMetadata,
    payload: &'static [u8],
    local_data: PathBuf,
    profile: PathBuf,
    roaming_data: PathBuf,
}

#[derive(Debug, Clone)]
pub struct InstalledApp {
    pub directory: PathBuf,
    pub version: String,
    pub desktop_shortcut: bool,
}

#[derive(Debug)]
pub struct Uninstall {
    identity: Installation,
    pub app: InstalledApp,
}

#[derive(Debug, Clone)]
pub struct Destination {
    pub path: PathBuf,
    pub required: u64,
    pub available: u64,
}

#[derive(Debug)]
pub struct PreparedInstall {
    workspace: TempDir,
    pub path: PathBuf,
    desktop_shortcut: bool,
}

pub fn resource(id: u16) -> Result<&'static [u8], Failure> {
    // The executable's resources stay mapped for the lifetime of the process.
    unsafe {
        let module = GetModuleHandleW(null());
        let handle = FindResourceW(module, id as usize as _, 10usize as _);
        if handle.is_null() {
            return Err(Failure::InvalidPackage);
        }
        let size = SizeofResource(module, handle);
        let data = LockResource(LoadResource(module, handle));
        if data.is_null() || size == 0 {
            return Err(Failure::InvalidPackage);
        }
        Ok(std::slice::from_raw_parts(data.cast(), size as usize))
    }
}

fn read_path_variable(name: &str) -> Result<PathBuf, Failure> {
    env::var_os(name)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or_else(|| Failure::System(format!("{name} is unavailable.")))
}

fn same_path(left: &Path, right: &Path) -> bool {
    left.to_string_lossy().to_lowercase() == right.to_string_lossy().to_lowercase()
}

fn overlaps(directory: &Path, protected: &Path) -> bool {
    directory
        .ancestors()
        .any(|parent| same_path(parent, protected))
        || protected
            .ancestors()
            .any(|parent| same_path(parent, directory))
}

fn local_root(path: &Path) -> Result<PathBuf, Failure> {
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return Err(Failure::Destination);
    };
    if !path.has_root() || !matches!(prefix.kind(), Prefix::Disk(_)) {
        return Err(Failure::Destination);
    }
    let root = path
        .ancestors()
        .last()
        .ok_or(Failure::Destination)?
        .to_owned();
    let drive = unsafe { GetDriveTypeW(wide(&root).as_ptr()) };
    if matches!(drive, 2 | 3) {
        Ok(root)
    } else {
        Err(Failure::Destination)
    }
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}

fn free_bytes(directory: &Path) -> Result<u64, Failure> {
    let mut available = 0;
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide(directory).as_ptr(),
            &mut available,
            null_mut(),
            null_mut(),
        )
    };
    if ok == 0 {
        Err(Failure::NotWritable)
    } else {
        Ok(available)
    }
}

pub fn show_mib(bytes: u64) -> u64 {
    bytes.div_ceil(MIB)
}

impl Setup {
    pub fn load() -> Result<Self, Failure> {
        let metadata =
            serde_json::from_slice(resource(102)?).map_err(|_| Failure::InvalidPackage)?;
        Ok(Self {
            metadata,
            payload: resource(101)?,
            local_data: read_path_variable("LOCALAPPDATA")?,
            profile: read_path_variable("USERPROFILE")?,
            roaming_data: read_path_variable("APPDATA")?,
        })
    }

    pub fn version(&self) -> &str {
        &self.metadata.identity.version
    }
    pub fn product(&self) -> &str {
        &self.metadata.identity.product
    }

    pub fn default_path(&self) -> PathBuf {
        self.local_data
            .join("Programs")
            .join(self.product().to_lowercase())
    }

    pub fn installed(&self) -> Result<Option<InstalledApp>, Failure> {
        self.metadata.identity.installed()
    }

    pub fn destination(
        &self,
        input: &str,
        installed: Option<&InstalledApp>,
    ) -> Result<Destination, Failure> {
        let path = Path::new(input.trim());
        local_root(path)?;
        for part in path.components() {
            if let Component::Normal(name) = part {
                let name = name.to_string_lossy();
                if name.ends_with(['.', ' '])
                    || name
                        .chars()
                        .any(|c| c.is_control() || "<>:\"|?*".contains(c))
                {
                    return Err(Failure::Destination);
                }
            }
        }
        let path = std::path::absolute(path).map_err(|_| Failure::Destination)?;
        let root = local_root(&path)?;
        if path == root
            || path.as_os_str().encode_wide().count() > 240
            || path
                .components()
                .any(|component| component == Component::ParentDir)
        {
            return Err(Failure::Destination);
        }
        if overlaps(&path, &self.profile.join(".topolumia"))
            || overlaps(
                &path,
                &self.roaming_data.join(self.product().to_lowercase()),
            )
        {
            return Err(Failure::DataDirectory);
        }
        if installed.is_some_and(|app| !same_path(&path, &app.directory)) {
            return Err(Failure::ChangedLocation);
        }

        let mut nearest = None;
        for directory in path.ancestors() {
            match fs::symlink_metadata(directory) {
                Ok(meta)
                    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
                        || !meta.is_dir() =>
                {
                    return Err(Failure::Destination);
                }
                Ok(_) => {
                    nearest.get_or_insert(directory);
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(_) => return Err(Failure::NotWritable),
            }
        }
        let parent = nearest.ok_or(Failure::Destination)?;
        if parent == path && installed.is_none() {
            let mut entries = fs::read_dir(&path).map_err(|_| Failure::NotWritable)?;
            if entries.next().is_some() {
                return Err(Failure::Occupied);
            }
        }
        let available = free_bytes(parent)?;
        let temporary = env::temp_dir();
        let same_drive = local_root(&temporary).is_ok_and(|drive| same_path(&drive, &root));
        let required = self.metadata.installed_bytes
            + if same_drive {
                self.temporary_bytes()
            } else {
                0
            };
        Ok(Destination {
            path,
            required,
            available,
        })
    }

    fn temporary_bytes(&self) -> u64 {
        // Allow room for the extracted core, its ZIP and the updater cache copy.
        self.payload.len() as u64 * 3
    }

    pub fn prepare(&self, input: &str, desktop_shortcut: bool) -> Result<PreparedInstall, Failure> {
        let installed = self.installed()?;
        let destination = self.destination(input, installed.as_ref())?;
        if destination.available < destination.required {
            return Err(Failure::Space);
        }
        if self.metadata.identity.is_running()? {
            return Err(Failure::Running);
        }
        let temporary = env::temp_dir();
        if free_bytes(&temporary).map_err(|_| Failure::TempSpace)? < self.temporary_bytes() {
            return Err(Failure::TempSpace);
        }
        let workspace = Builder::new().prefix("topolumia-setup-").tempdir()?;
        let core = workspace.path().join("Topolumia-Core-Setup.exe");
        if format!("{:x}", Sha256::digest(self.payload)) != self.metadata.digest {
            return Err(Failure::InvalidPackage);
        }
        fs::write(&core, self.payload)?;
        Ok(PreparedInstall {
            workspace,
            path: destination.path,
            desktop_shortcut,
        })
    }

    pub fn install(&self, prepared: &PreparedInstall) -> Result<PathBuf, Failure> {
        let mut command = Command::new(prepared.workspace.path().join("Topolumia-Core-Setup.exe"));
        command.arg("/S");
        command.arg(if prepared.desktop_shortcut {
            "--desktop-shortcut=1"
        } else {
            "--no-desktop-shortcut"
        });
        // NSIS consumes the remainder of the raw command line after /D= as the path.
        let mut destination = std::ffi::OsString::from("/D=");
        destination.push(&prepared.path);
        command.raw_arg(destination);
        let status = command.creation_flags(CREATE_NO_WINDOW).status()?;
        if !status.success() {
            return Err(match status.code().unwrap_or(1) {
                10 => Failure::Running,
                11 => Failure::Destination,
                12 => Failure::NotWritable,
                13 => Failure::Space,
                14 => Failure::ChangedLocation,
                code => Failure::Installer(code),
            });
        }
        let installed = self.installed()?.ok_or(Failure::Installer(1))?;
        let executable = self.metadata.identity.executable(&prepared.path);
        if !same_path(&installed.directory, &prepared.path)
            || installed.version != self.version()
            || !executable.is_file()
        {
            return Err(Failure::Installer(1));
        }
        Ok(executable)
    }

    pub fn launch(&self, executable: &Path) -> Result<(), Failure> {
        Command::new(executable)
            .current_dir(executable.parent().ok_or(Failure::Destination)?)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        Ok(())
    }
}

impl Uninstall {
    pub fn load() -> Result<Self, Failure> {
        let identity: Installation =
            serde_json::from_slice(resource(102)?).map_err(|_| Failure::InvalidPackage)?;
        let app = identity.installed()?.ok_or(Failure::Uninstaller(18))?;
        Ok(Self { identity, app })
    }

    pub fn product(&self) -> &str {
        &self.identity.product
    }

    pub fn remove(&self) -> Result<(), Failure> {
        let app = self.identity.installed()?.ok_or(Failure::Uninstaller(18))?;
        let directory = &self.app.directory;
        if !same_path(&app.directory, directory) || app.version != self.app.version {
            return Err(Failure::Uninstaller(18));
        }
        if self.identity.is_running()? {
            return Err(Failure::Running);
        }

        let temp = Builder::new().prefix("topolumia-uninstall-").tempdir()?;
        let name = format!("Uninstall {}.exe", self.product());
        let worker = temp.path().join(&name);
        fs::copy(directory.join(name), &worker)?;

        // _?= is NSIS's final, unquoted argument. It runs the copy in place so status waits for cleanup.
        let mut install_dir = std::ffi::OsString::from("_?=");
        install_dir.push(directory);
        let status = Command::new(worker)
            .args(["/S", "/currentuser"])
            .raw_arg(install_dir)
            .current_dir(temp.path())
            .creation_flags(CREATE_NO_WINDOW)
            .status()?;
        if !status.success() {
            return Err(match status.code().unwrap_or(1) {
                10 => Failure::Running,
                code => Failure::Uninstaller(code),
            });
        }
        if self.identity.executable(directory).try_exists()?
            || self.identity.install_key()?.is_some()
            || self.identity.uninstall_key()?.is_some()
        {
            return Err(Failure::Uninstaller(17));
        }
        Ok(())
    }
}

impl Installation {
    fn executable(&self, directory: &Path) -> PathBuf {
        directory.join(format!("{}.exe", self.product))
    }

    fn registry_key(path: String) -> Result<Option<RegKey>, Failure> {
        match RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey_with_flags(path, KEY_READ | KEY_WOW64_64KEY)
        {
            Ok(key) => Ok(Some(key)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    fn install_key(&self) -> Result<Option<RegKey>, Failure> {
        Self::registry_key(format!(r"Software\{}", self.guid))
    }

    fn uninstall_key(&self) -> Result<Option<RegKey>, Failure> {
        Self::registry_key(format!(
            r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{}",
            self.guid
        ))
    }

    fn installed(&self) -> Result<Option<InstalledApp>, Failure> {
        let Some(registry) = self.install_key()? else {
            return Ok(None);
        };
        let directory: String = registry.get_value("InstallLocation")?;
        let version = self
            .uninstall_key()?
            .and_then(|key| key.get_value("DisplayVersion").ok())
            .unwrap_or_default();
        let shortcut_name: String = registry
            .get_value("ShortcutName")
            .unwrap_or_else(|_| self.product.clone());
        let desktop_shortcut = windows::desktop()
            .is_some_and(|desktop| desktop.join(format!("{shortcut_name}.lnk")).is_file());
        Ok(Some(InstalledApp {
            directory: PathBuf::from(directory),
            version,
            desktop_shortcut,
        }))
    }

    fn is_running(&self) -> Result<bool, Failure> {
        let expected = format!("{}.exe", self.product);
        // Tool Help snapshots contain process names without opening the running app or its files.
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE {
                return Err(io::Error::last_os_error().into());
            }
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut found = false;
            let mut more = Process32FirstW(snapshot, &mut entry) != 0;
            while more {
                let end = entry
                    .szExeFile
                    .iter()
                    .position(|letter| *letter == 0)
                    .unwrap_or(entry.szExeFile.len());
                if String::from_utf16_lossy(&entry.szExeFile[..end]).eq_ignore_ascii_case(&expected)
                {
                    found = true;
                    break;
                }
                more = Process32NextW(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
            Ok(found)
        }
    }
}

mod windows {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};
    use windows_sys::Win32::UI::Shell::{CSIDL_DESKTOPDIRECTORY, SHGetFolderPathW};

    pub fn desktop() -> Option<PathBuf> {
        let mut text = [0; 260];
        let result = unsafe {
            SHGetFolderPathW(
                std::ptr::null_mut(),
                CSIDL_DESKTOPDIRECTORY as i32,
                std::ptr::null_mut(),
                0,
                text.as_mut_ptr(),
            )
        };
        let end = text.iter().position(|letter| *letter == 0)?;
        (result >= 0 && end > 0).then(|| PathBuf::from(OsString::from_wide(&text[..end])))
    }
}
