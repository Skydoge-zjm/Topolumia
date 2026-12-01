use crate::install::{self, Destination, Failure, InstalledApp, PreparedInstall, Setup, Uninstall};
use iced::{
    Alignment, Background, Border, Color, Degrees, Element, Font, Gradient, Length, Padding, Size,
    Subscription, Task, Theme, font,
    gradient::Linear,
    mouse,
    theme::Palette,
    widget::{
        Space, button, column, container, mouse_area, row, stack, svg, text, text::Wrapping,
        text_input, toggler,
    },
    window::{
        self,
        raw_window_handle::{
            DisplayHandle, HandleError, HasDisplayHandle, HasWindowHandle, RawDisplayHandle,
            RawWindowHandle, Win32WindowHandle, WindowHandle, WindowsDisplayHandle,
        },
    },
};
use std::{ffi::c_void, num::NonZeroIsize, path::PathBuf, sync::Arc, time::Instant};
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

#[derive(Debug, Clone, Copy)]
pub enum Language {
    Chinese,
    English,
}

impl Language {
    pub fn detect() -> Self {
        let id = unsafe { windows_sys::Win32::Globalization::GetUserDefaultUILanguage() };
        if id & 0x03ff == 4 {
            Self::Chinese
        } else {
            Self::English
        }
    }

    fn say(self, zh: &'static str, en: &'static str) -> &'static str {
        match self {
            Self::Chinese => zh,
            Self::English => en,
        }
    }

    pub fn failure(self, failure: &Failure) -> String {
        match failure {
            Failure::Running => self.say(
                "Topolumia 仍在运行。请从 Windows 托盘退出，等会话保存后再试。",
                "Topolumia is still running. Exit from the Windows tray, let it finish saving, and try again.",
            ),
            Failure::Destination => self.say(
                "请选择本机磁盘上的有效安装目录。",
                "Choose a valid installation folder on a local drive.",
            ),
            Failure::DataDirectory => self.say(
                "请选择与科研数据和应用设置分开的目录。",
                "Choose a folder separate from your research data and app settings.",
            ),
            Failure::Occupied => self.say(
                "这个目录已有内容。请选择空目录或新建一个目录。",
                "This folder already contains files. Choose an empty folder or create one.",
            ),
            Failure::NotWritable => self.say(
                "无法写入这个目录，请换一个位置。",
                "This folder is not writable. Choose another location.",
            ),
            Failure::Space => self.say(
                "目标磁盘空间不足，请释放空间或更换目录。",
                "Free space on the destination drive or choose another folder.",
            ),
            Failure::TempSpace => self.say(
                "临时目录空间不足，请释放系统磁盘空间后重试。",
                "Free space on the drive that holds your temporary files and try again.",
            ),
            Failure::ChangedLocation => self.say(
                "请选择原安装位置。若要换位置，请先卸载应用。",
                "Use the existing installation folder. Uninstall the app before moving it.",
            ),
            Failure::InvalidPackage => self.say(
                "安装包不完整，请重新下载。",
                "The installer is incomplete. Download it again.",
            ),
            Failure::Installer(code) => {
                return format!(
                    "{} ({code})",
                    self.say(
                        "安装未完成，请重试。错误码",
                        "Setup could not finish. Try again. Error code"
                    )
                );
            }
            Failure::Uninstaller(17) => self.say(
                "无法移除部分程序文件。请关闭正在使用这些文件的程序，再重试。",
                "Some program files could not be removed. Close programs using them and try again.",
            ),
            Failure::Uninstaller(18) => self.say(
                "安装记录已变化。请从 Windows 设置重新打开卸载程序。",
                "The installation has changed. Reopen the uninstaller from Windows Settings.",
            ),
            Failure::Uninstaller(code) => {
                return format!(
                    "{} ({code})",
                    self.say("卸载未完成。错误码", "Uninstall could not finish. Error code")
                );
            }
            Failure::System(detail) => {
                return format!(
                    "{}\n{detail}",
                    self.say(
                        "操作未完成，请重试。",
                        "The operation could not finish. Try again."
                    )
                );
            }
        }
        .into()
    }
}

#[derive(Clone, Copy)]
struct Colors {
    canvas: Color,
    hero_start: Color,
    hero_end: Color,
    surface: Color,
    surface_alt: Color,
    line: Color,
    line_subtle: Color,
    ink: Color,
    muted: Color,
    green: Color,
    green_hover: Color,
    green_press: Color,
    green_soft: Color,
    green_tint_text: Color,
    error: Color,
    error_soft: Color,
}

impl Colors {
    fn system() -> (Self, bool) {
        let key = RegKey::predef(HKEY_CURRENT_USER);
        let is_dark = key
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
            .and_then(|values| values.get_value::<u32, _>("AppsUseLightTheme"))
            .is_ok_and(|value| value == 0);
        let colors = if is_dark {
            Self {
                canvas: iced::color!(0x0f151f),
                hero_start: iced::color!(0x0c1a18),
                hero_end: iced::color!(0x131d2b),
                surface: iced::color!(0x16202e),
                surface_alt: iced::color!(0x1e2a3b),
                line: iced::color!(0x2b394d),
                line_subtle: iced::color!(0x1f2b3b),
                ink: iced::color!(0xf1f5f9),
                muted: iced::color!(0x94a3b8),
                green: iced::color!(0x0a8758),
                green_hover: iced::color!(0x0c9a64),
                green_press: iced::color!(0x076e47),
                green_soft: iced::color!(0x0a8758, 0.16),
                green_tint_text: iced::color!(0x5eead4),
                error: iced::color!(0xfb7185),
                error_soft: iced::color!(0xfb7185, 0.14),
            }
        } else {
            Self {
                canvas: iced::color!(0xffffff),
                hero_start: iced::color!(0xf1f8f5),
                hero_end: iced::color!(0xf4f7fb),
                surface: iced::color!(0xf7f9fc),
                surface_alt: iced::color!(0xeef2f7),
                line: iced::color!(0xdbe2ec),
                line_subtle: iced::color!(0xe8edf4),
                ink: iced::color!(0x0f172a),
                muted: iced::color!(0x64748b),
                green: iced::color!(0x087c50),
                green_hover: iced::color!(0x098e5b),
                green_press: iced::color!(0x066541),
                green_soft: iced::color!(0x087c50, 0.10),
                green_tint_text: iced::color!(0x065f3d),
                error: iced::color!(0xc81e3a),
                error_soft: iced::color!(0xc81e3a, 0.08),
            }
        };
        (colors, is_dark)
    }
}

#[derive(Clone)]
struct InstallForm {
    setup: Arc<Setup>,
    path: String,
    info: Result<Destination, Failure>,
    desktop_shortcut: bool,
}

impl InstallForm {
    fn has_space(&self) -> bool {
        matches!(&self.info, Ok(info) if info.available >= info.required)
    }
}

#[derive(Clone)]
enum Mode {
    Install(InstallForm),
    Uninstall(Arc<Uninstall>),
}

enum Page {
    Destination,
    Preparing,
    Installing,
    Complete(PathBuf),
    ConfirmUninstall,
    Uninstalling,
    Uninstalled,
}

#[derive(Debug, Clone)]
enum Message {
    WindowOpened(window::Id),
    WindowStyled(Option<(isize, bool)>),
    DragWindow,
    Edit(String),
    Browse,
    BrowseResult(Option<PathBuf>),
    Shortcut(bool),
    Activate,
    DefaultAction,
    NextAction,
    Prepared(Result<Arc<PreparedInstall>, Failure>),
    Installed(Result<PathBuf, Failure>),
    Uninstalled(Result<(), Failure>),
    Tick,
    Close,
}

struct Installer {
    mode: Mode,
    installed: Option<InstalledApp>,
    language: Language,
    theme: Theme,
    colors: Colors,
    dark: bool,
    base_font: Font,
    window_id: Option<window::Id>,
    hwnd: Option<isize>,
    win11_rounded: bool,
    browsing: bool,
    mark: svg::Handle,
    topo_bg: svg::Handle,
    icon_close: svg::Handle,
    icon_folder: svg::Handle,
    icon_check: svg::Handle,
    icon_shield: svg::Handle,
    uninstall_focused: bool,
    page: Page,
    error: Option<Failure>,
    stage_started: Option<Instant>,
    anim_elapsed: f32,
}

const MARK: &str = include_str!("../../../../frontend/public/favicon.svg");

const ICON_CLOSE: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>"##;

const ICON_FOLDER: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>"##;

const ICON_CHECK: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>"##;

const ICON_SHIELD: &[u8] = br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4 7v5c0 5 3.4 8.8 8 10 4.6-1.2 8-5 8-10V7z"/><path d="m9.5 12 1.8 1.8 3.4-3.6"/></svg>"##;

fn topo_background(dark: bool) -> Vec<u8> {
    let accent = if dark { "#34d399" } else { "#087c50" };
    let line = if dark { "#94a3b8" } else { "#475569" };
    let op_a = if dark { "0.10" } else { "0.09" };
    let op_b = if dark { "0.06" } else { "0.05" };
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 270 420" fill="none">
  <circle cx="48" cy="368" r="78" stroke="{accent}" stroke-opacity="{op_a}" stroke-width="1.2"/>
  <circle cx="48" cy="368" r="122" stroke="{accent}" stroke-opacity="{op_b}" stroke-width="1"/>
  <circle cx="48" cy="368" r="168" stroke="{line}" stroke-opacity="{op_b}" stroke-width="1"/>
  <path d="M-20 260 C 55 210, 145 250, 235 190 C 265 170, 285 150, 300 135" stroke="{accent}" stroke-opacity="{op_b}" stroke-width="1.2"/>
  <path d="M-20 292 C 65 242, 155 282, 245 222 C 272 204, 290 185, 305 170" stroke="{line}" stroke-opacity="{op_b}" stroke-width="1"/>
  <circle cx="222" cy="72" r="44" stroke="{line}" stroke-opacity="{op_b}" stroke-width="1"/>
  <circle cx="222" cy="72" r="74" stroke="{accent}" stroke-opacity="{op_b}" stroke-width="1"/>
</svg>"##
    )
    .into_bytes()
}

struct ParentWindow(NonZeroIsize);

impl HasWindowHandle for ParentWindow {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let raw = RawWindowHandle::Win32(Win32WindowHandle::new(self.0));
        Ok(unsafe { WindowHandle::borrow_raw(raw) })
    }
}

impl HasDisplayHandle for ParentWindow {
    fn display_handle(&self) -> Result<DisplayHandle<'_>, HandleError> {
        let raw = RawDisplayHandle::Windows(WindowsDisplayHandle::new());
        Ok(unsafe { DisplayHandle::borrow_raw(raw) })
    }
}

#[cfg(target_os = "windows")]
#[link(name = "dwmapi")]
unsafe extern "system" {
    fn DwmSetWindowAttribute(
        hwnd: isize,
        dw_attribute: u32,
        pv_attribute: *const c_void,
        cb_attribute: u32,
    ) -> i32;
}

fn style_native_window(win: &dyn window::Window, dark: bool) -> Option<(isize, bool)> {
    let handle = win.window_handle().ok()?;
    let RawWindowHandle::Win32(win32) = handle.as_raw() else {
        return None;
    };
    let hwnd = win32.hwnd.get();

    #[cfg(target_os = "windows")]
    let rounded = {
        const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
        const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
        const DWMWA_BORDER_COLOR: u32 = 34;
        const DWMWCP_ROUND: u32 = 2;

        let dark_val: u32 = u32::from(dark);
        let corner_val: u32 = DWMWCP_ROUND;
        // COLORREF 格式为 0x00BBGGRR
        let border_val: u32 = if dark { 0x004D392B } else { 0x00ECE2DB };

        unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                (&raw const dark_val).cast(),
                size_of::<u32>() as u32,
            );
            let hr = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                (&raw const corner_val).cast(),
                size_of::<u32>() as u32,
            );
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                (&raw const border_val).cast(),
                size_of::<u32>() as u32,
            );
            hr == 0
        }
    };

    #[cfg(not(target_os = "windows"))]
    let rounded = false;

    Some((hwnd, rounded))
}

pub fn run(
    setup: Arc<Setup>,
    installed: Option<InstalledApp>,
    path: String,
    desktop_shortcut: bool,
    language: Language,
) -> Result<(), Failure> {
    let info = setup.destination(&path, installed.as_ref());
    run_window(
        Mode::Install(InstallForm {
            setup,
            path,
            info,
            desktop_shortcut,
        }),
        installed,
        language,
    )
}

pub fn run_uninstall(uninstall: Arc<Uninstall>, language: Language) -> Result<(), Failure> {
    let installed = Some(uninstall.app.clone());
    run_window(Mode::Uninstall(uninstall), installed, language)
}

fn run_window(
    mode: Mode,
    installed: Option<InstalledApp>,
    language: Language,
) -> Result<(), Failure> {
    let (colors, dark) = Colors::system();
    let theme = Theme::custom(
        "Topolumia",
        Palette {
            background: colors.canvas,
            text: colors.ink,
            primary: colors.green,
            success: colors.green,
            warning: iced::color!(0xb45309),
            danger: colors.error,
        },
    );
    let base_font = Font::with_name(language.say("Microsoft YaHei UI", "Segoe UI"));
    let mark = MARK.replace("0 0 512 512", "88 88 336 336");
    let mark = if dark {
        mark.replace("#0F172A", "#e2e8f0")
            .replace("#0f172a", "#e2e8f0")
    } else {
        mark
    };
    let title = match &mode {
        Mode::Install(form) => format!(
            "{} {}",
            form.setup.product(),
            language.say("安装程序", "Setup")
        ),
        Mode::Uninstall(remove) => format!(
            "{} {}",
            remove.product(),
            language.say("卸载程序", "Uninstall")
        ),
    };
    let icon = install::resource(103)
        .ok()
        .and_then(|bytes| window::icon::from_rgba(bytes.to_vec(), 64, 64).ok());

    iced::application(
        move || Installer {
            mode: mode.clone(),
            installed: installed.clone(),
            language,
            theme: theme.clone(),
            colors,
            dark,
            base_font,
            window_id: None,
            hwnd: None,
            win11_rounded: false,
            browsing: false,
            mark: svg::Handle::from_memory(mark.clone().into_bytes()),
            topo_bg: svg::Handle::from_memory(topo_background(dark)),
            icon_close: svg::Handle::from_memory(ICON_CLOSE),
            icon_folder: svg::Handle::from_memory(ICON_FOLDER),
            icon_check: svg::Handle::from_memory(ICON_CHECK),
            icon_shield: svg::Handle::from_memory(ICON_SHIELD),
            uninstall_focused: false,
            page: match mode {
                Mode::Install(_) => Page::Destination,
                Mode::Uninstall(_) => Page::ConfirmUninstall,
            },
            error: None,
            stage_started: None,
            anim_elapsed: 0.0,
        },
        Installer::update,
        Installer::view,
    )
    .title(move |_: &Installer| title.clone())
    .window(window::Settings {
        size: Size::new(680.0, 420.0),
        min_size: Some(Size::new(680.0, 420.0)),
        position: window::Position::Centered,
        resizable: false,
        decorations: false,
        icon,
        exit_on_close_request: false,
        ..window::Settings::default()
    })
    .default_font(base_font)
    .theme(|state: &Installer| state.theme.clone())
    .subscription(Installer::subscription)
    .run()
    .map_err(|error| Failure::System(error.to_string()))
}

impl Installer {
    fn weighted_font(&self, weight: font::Weight) -> Font {
        Font {
            weight,
            ..self.base_font
        }
    }

    fn subscription(&self) -> Subscription<Message> {
        let keys = iced::event::listen_with(|event, status, _| {
            use iced::keyboard::{Event, Key, key::Named};
            let iced::Event::Keyboard(Event::KeyPressed {
                key: Key::Named(key),
                ..
            }) = event
            else {
                return None;
            };
            match key {
                Named::Escape => Some(Message::Close),
                Named::Enter if status == iced::event::Status::Ignored => {
                    Some(Message::DefaultAction)
                }
                Named::Tab if status == iced::event::Status::Ignored => Some(Message::NextAction),
                _ => None,
            }
        });

        let mut subs = vec![
            window::open_events().map(Message::WindowOpened),
            window::close_requests().map(|_| Message::Close),
            keys,
        ];
        if self.busy() {
            subs.push(window::frames().map(|_| Message::Tick));
        }
        Subscription::batch(subs)
    }

    fn say(&self, zh: &'static str, en: &'static str) -> &'static str {
        self.language.say(zh, en)
    }

    fn busy(&self) -> bool {
        matches!(
            self.page,
            Page::Preparing | Page::Installing | Page::Uninstalling
        )
    }

    fn change_path(&mut self, path: String) {
        if let Mode::Install(form) = &mut self.mode {
            form.path = path;
            form.info = form.setup.destination(&form.path, self.installed.as_ref());
            self.error = None;
        }
    }

    fn update(&mut self, message: Message) -> Task<Message> {
        match message {
            Message::WindowOpened(id) => {
                self.window_id = Some(id);
                let dark = self.dark;
                return window::run(id, move |win| style_native_window(win, dark))
                    .map(Message::WindowStyled);
            }
            Message::WindowStyled(Some((hwnd, rounded))) => {
                self.hwnd = Some(hwnd);
                self.win11_rounded = rounded;
            }
            Message::WindowStyled(None) => {}
            Message::DragWindow => {
                if let Some(id) = self.window_id {
                    return window::drag(id);
                }
                return window::oldest().and_then(window::drag);
            }
            Message::Edit(path) => self.change_path(path),
            Message::Browse => {
                let Mode::Install(form) = &self.mode else {
                    return Task::none();
                };
                if self.browsing || self.busy() || self.installed.is_some() {
                    return Task::none();
                }
                self.browsing = true;
                let title = self.say("选择安装目录", "Choose the installation folder");
                let initial_dir = PathBuf::from(&form.path)
                    .ancestors()
                    .find(|folder| folder.is_dir())
                    .map(PathBuf::from);
                let hwnd = self.hwnd.and_then(NonZeroIsize::new);

                return Task::perform(
                    async move {
                        let mut dialog = rfd::FileDialog::new().set_title(title);
                        if let Some(folder) = initial_dir {
                            dialog = dialog.set_directory(folder);
                        }
                        if let Some(raw_hwnd) = hwnd {
                            let parent = ParentWindow(raw_hwnd);
                            dialog = dialog.set_parent(&parent);
                            dialog.pick_folder()
                        } else {
                            dialog.pick_folder()
                        }
                    },
                    Message::BrowseResult,
                );
            }
            Message::BrowseResult(result) => {
                self.browsing = false;
                if let Some(folder) = result {
                    self.change_path(folder.to_string_lossy().into_owned());
                }
            }
            Message::Shortcut(checked) => {
                if let Mode::Install(form) = &mut self.mode {
                    form.desktop_shortcut = checked;
                }
            }
            Message::NextAction => {
                if matches!(self.page, Page::ConfirmUninstall) {
                    self.uninstall_focused = !self.uninstall_focused;
                }
            }
            Message::DefaultAction => {
                if self.busy() {
                    return Task::none();
                }
                if matches!(self.page, Page::Uninstalled)
                    || (matches!(self.page, Page::ConfirmUninstall) && !self.uninstall_focused)
                {
                    return self.update(Message::Close);
                }
                return self.update(Message::Activate);
            }
            Message::Activate => match &self.page {
                Page::Destination => {
                    let Mode::Install(form) = &mut self.mode else {
                        return Task::none();
                    };
                    form.info = form.setup.destination(&form.path, self.installed.as_ref());
                    if !self.browsing && form.has_space() {
                        self.error = None;
                        self.page = Page::Preparing;
                        self.stage_started = Some(Instant::now());
                        self.anim_elapsed = 0.0;
                        let setup = Arc::clone(&form.setup);
                        let path = form.path.clone();
                        let shortcut = form.desktop_shortcut;
                        return Task::perform(
                            async move { setup.prepare(&path, shortcut).map(Arc::new) },
                            Message::Prepared,
                        );
                    }
                    self.error = None;
                }
                Page::Complete(executable) => {
                    if let Mode::Install(form) = &self.mode {
                        match form.setup.launch(executable) {
                            Ok(()) => return iced::exit(),
                            Err(error) => self.error = Some(error),
                        }
                    }
                }
                Page::ConfirmUninstall => {
                    let Mode::Uninstall(removal) = &self.mode else {
                        return Task::none();
                    };
                    self.page = Page::Uninstalling;
                    self.error = None;
                    self.stage_started = Some(Instant::now());
                    self.anim_elapsed = 0.0;
                    let removal = Arc::clone(removal);
                    return Task::perform(async move { removal.remove() }, Message::Uninstalled);
                }
                Page::Preparing | Page::Installing | Page::Uninstalling | Page::Uninstalled => {}
            },
            Message::Prepared(Ok(prepared)) => {
                let Mode::Install(form) = &self.mode else {
                    return Task::none();
                };
                self.page = Page::Installing;
                let setup = Arc::clone(&form.setup);
                return Task::perform(async move { setup.install(&prepared) }, Message::Installed);
            }
            Message::Installed(Ok(executable)) => {
                self.stage_started = None;
                self.page = Page::Complete(executable);
            }
            Message::Installed(Err(error)) | Message::Prepared(Err(error)) => {
                self.stage_started = None;
                if let Mode::Install(form) = &self.mode {
                    if let Ok(installed) = form.setup.installed() {
                        self.installed = installed;
                    }
                }
                self.page = Page::Destination;
                self.error = Some(error);
            }
            Message::Uninstalled(result) => {
                self.stage_started = None;
                match result {
                    Ok(()) => self.page = Page::Uninstalled,
                    Err(error) => {
                        self.page = Page::ConfirmUninstall;
                        self.uninstall_focused = false;
                        self.error = Some(error);
                    }
                }
            }
            Message::Tick => {
                if let Some(started) = self.stage_started {
                    self.anim_elapsed = started.elapsed().as_secs_f32();
                }
            }
            Message::Close if !self.busy() && !self.browsing => return iced::exit(),
            Message::Close => {}
        }
        Task::none()
    }

    fn view(&self) -> Element<'_, Message> {
        let layout = row![self.brand_stage(), self.main_stage()]
            .width(Length::Fill)
            .height(Length::Fill);

        let outer_border = if self.win11_rounded { 0.0 } else { 1.0 };
        let colors = self.colors;
        container(layout)
            .width(Length::Fill)
            .height(Length::Fill)
            .style(move |_| container::Style {
                background: Some(colors.canvas.into()),
                border: Border {
                    color: colors.line,
                    width: outer_border,
                    radius: 0.0.into(),
                },
                ..Default::default()
            })
            .into()
    }

    fn brand_stage(&self) -> Element<'_, Message> {
        let colors = self.colors;
        let (product, version_badge) = match &self.mode {
            Mode::Install(form) => {
                let version = form.setup.version();
                let label = match self.installed.as_ref().map(|app| app.version.as_str()) {
                    Some(old) if !old.is_empty() && old != version => format!("{old} → {version}"),
                    _ => format!("v{version}"),
                };
                (form.setup.product(), label)
            }
            Mode::Uninstall(removal) => (removal.product(), format!("v{}", removal.app.version)),
        };

        let title_weight = match self.language {
            Language::Chinese => font::Weight::Bold,
            Language::English => font::Weight::Semibold,
        };

        let badge = container(svg(self.mark.clone()).width(34).height(34))
            .width(56)
            .height(56)
            .center_x(56)
            .center_y(56)
            .style(move |_| container::Style {
                background: Some(colors.canvas.into()),
                border: Border {
                    color: colors.line,
                    width: 1.0,
                    radius: 14.0.into(),
                },
                ..Default::default()
            });

        let version_pill = container(
            text(version_badge)
                .size(12)
                .font(self.weighted_font(font::Weight::Medium))
                .color(colors.green_tint_text),
        )
        .padding(Padding {
            top: 4.0,
            right: 10.0,
            bottom: 4.0,
            left: 10.0,
        })
        .style(move |_| container::Style {
            background: Some(colors.green_soft.into()),
            border: Border {
                color: colors.green_soft,
                width: 0.0,
                radius: 999.0.into(),
            },
            ..Default::default()
        });

        let account_pill = container(
            row![
                svg(self.icon_shield.clone())
                    .width(14)
                    .height(14)
                    .style(move |_, _| svg::Style {
                        color: Some(colors.muted),
                    }),
                text(self.say(
                    "仅当前用户可用 · 无需提权",
                    "Current user · No admin needed"
                ))
                .size(11.5)
                .color(colors.muted),
            ]
            .spacing(7)
            .align_y(Alignment::Center),
        )
        .padding(Padding {
            top: 7.0,
            right: 11.0,
            bottom: 7.0,
            left: 10.0,
        })
        .style(move |_| container::Style {
            background: Some(colors.canvas.scale_alpha(0.65).into()),
            border: Border {
                color: colors.line_subtle,
                width: 1.0,
                radius: 8.0.into(),
            },
            ..Default::default()
        });

        let foreground = column![
            badge,
            Space::new().height(18),
            text(product)
                .size(23)
                .font(self.weighted_font(title_weight))
                .color(colors.ink),
            Space::new().height(8),
            version_pill,
            Space::new().height(14),
            text(self.say(
                "科研工作空间与本地数据中心，所有科研会话保留于本机。",
                "Your research workspace on Windows. Conversations stay local on your device."
            ))
            .size(12.5)
            .line_height(1.55)
            .color(colors.muted),
            Space::new().height(Length::Fill),
            account_pill,
        ]
        .padding(Padding {
            top: 30.0,
            right: 26.0,
            bottom: 24.0,
            left: 28.0,
        })
        .width(Length::Fill)
        .height(Length::Fill);

        let bg = container(
            svg(self.topo_bg.clone())
                .width(Length::Fill)
                .height(Length::Fill),
        )
        .width(Length::Fill)
        .height(Length::Fill)
        .style(move |_| container::Style {
            background: Some(Background::Gradient(Gradient::Linear(
                Linear::new(Degrees(155.0))
                    .add_stop(0.0, colors.hero_start)
                    .add_stop(1.0, colors.hero_end),
            ))),
            ..Default::default()
        });

        let panel = container(stack![bg, foreground])
            .width(262)
            .height(Length::Fill)
            .style(move |_| container::Style {
                border: Border {
                    color: colors.line_subtle,
                    width: 1.0,
                    radius: 0.0.into(),
                },
                ..Default::default()
            });

        mouse_area(panel).on_press(Message::DragWindow).into()
    }

    fn main_stage(&self) -> Element<'_, Message> {
        let colors = self.colors;
        let can_close = !self.busy() && !self.browsing;

        let drag_strip = mouse_area(Space::new().width(Length::Fill).height(Length::Fill))
            .on_press(Message::DragWindow);

        let close_btn = button(
            container(
                svg(self.icon_close.clone())
                    .width(13)
                    .height(13)
                    .style(move |_, _| svg::Style {
                        color: Some(if can_close { colors.muted } else { colors.line }),
                    }),
            )
            .width(28)
            .height(28)
            .center_x(28)
            .center_y(28),
        )
        .padding(0)
        .on_press_maybe(can_close.then_some(Message::Close))
        .style(move |_, status| {
            let bg = match status {
                button::Status::Hovered | button::Status::Pressed if can_close => {
                    Some(Background::Color(colors.surface_alt))
                }
                _ => None,
            };
            button::Style {
                background: bg,
                border: Border {
                    radius: 8.0.into(),
                    ..Default::default()
                },
                ..Default::default()
            }
        });

        let top_bar = row![drag_strip, close_btn]
            .height(42)
            .padding(Padding {
                top: 10.0,
                right: 14.0,
                bottom: 0.0,
                left: 0.0,
            })
            .align_y(Alignment::Center);

        let body: Element<'_, Message> = match (&self.mode, &self.page) {
            (Mode::Install(form), Page::Destination) => self.destination_view(form),
            (_, Page::Preparing | Page::Installing | Page::Uninstalling) => self.progress_view(),
            (_, Page::Complete(executable)) => self.complete_view(Some(executable.as_path())),
            (Mode::Uninstall(removal), Page::ConfirmUninstall) => {
                self.confirm_uninstall_view(removal)
            }
            (_, Page::Uninstalled) => self.complete_view(None),
            _ => unreachable!(),
        };

        column![
            top_bar,
            container(body)
                .padding(Padding {
                    top: 6.0,
                    right: 32.0,
                    bottom: 26.0,
                    left: 32.0,
                })
                .width(Length::Fill)
                .height(Length::Fill),
        ]
        .width(Length::Fill)
        .height(Length::Fill)
        .into()
    }

    fn destination_view(&self, form: &InstallForm) -> Element<'_, Message> {
        let colors = self.colors;
        let is_reinstall = self
            .installed
            .as_ref()
            .is_some_and(|app| app.version == form.setup.version());
        let is_update = self.installed.is_some() && !is_reinstall;
        let is_locked = self.installed.is_some();

        let (heading, subtitle) = if is_reinstall {
            (
                self.say("重新安装 Topolumia", "Reinstall Topolumia"),
                self.say(
                    "将修复并覆盖当前版本的程序文件。",
                    "Repair and refresh program files in the existing folder.",
                ),
            )
        } else if is_update {
            (
                self.say("更新至新版本", "Update to latest version"),
                self.say(
                    "程序将在原目录完成更新，账户与科研数据不受影响。",
                    "Program files update in place while your research data stays untouched.",
                ),
            )
        } else {
            (
                self.say("安装到你的电脑", "Set up on this PC"),
                self.say(
                    "确认目标位置后即可开始快速离线安装。",
                    "Confirm the destination folder to begin offline installation.",
                ),
            )
        };

        let title_weight = match self.language {
            Language::Chinese => font::Weight::Bold,
            Language::English => font::Weight::Semibold,
        };

        let failure = self.error.as_ref().or_else(|| match &form.info {
            Err(error) => Some(error),
            Ok(info) if info.available < info.required => Some(&Failure::Space),
            Ok(_) => None,
        });
        let has_error = failure.is_some();

        let status_line: Element<'_, Message> = match (failure, &form.info) {
            (Some(err), _) => text(self.language.failure(err))
                .size(12.5)
                .color(colors.error)
                .into(),
            (None, Ok(info)) => {
                let required = install::show_mib(info.required);
                let available = info.available / (1024 * 1024);
                let summary = match self.language {
                    Language::Chinese => format!("所需空间 {required} MB · 可用 {available} MB"),
                    Language::English => {
                        format!("{required} MB required · {available} MB available")
                    }
                };
                text(summary).size(12.5).color(colors.muted).into()
            }
            (None, Err(_)) => unreachable!(),
        };

        let input_editable = !is_locked && !self.browsing;
        let mut field = text_input(self.say("输入安装位置", "Installation folder"), &form.path)
            .size(13.5)
            .padding(Padding {
                top: 8.0,
                right: 10.0,
                bottom: 8.0,
                left: 8.0,
            })
            .style(move |theme, status| {
                let mut style = text_input::default(theme, status);
                style.background = Background::Color(Color::TRANSPARENT);
                style.border = Border::default();
                style.value = if is_locked { colors.muted } else { colors.ink };
                style.placeholder = colors.muted;
                style
            });
        if input_editable {
            field = field.on_input(Message::Edit).on_submit(Message::Activate);
        }

        let right_action: Element<'_, Message> = if is_locked {
            container(
                text(self.say("原安装目录", "Existing"))
                    .size(11.5)
                    .color(colors.muted),
            )
            .padding(Padding {
                top: 4.0,
                right: 9.0,
                bottom: 4.0,
                left: 9.0,
            })
            .style(move |_| container::Style {
                background: Some(colors.surface_alt.into()),
                border: Border {
                    radius: 6.0.into(),
                    ..Default::default()
                },
                ..Default::default()
            })
            .into()
        } else {
            let can_browse = !self.browsing;
            button(
                text(self.say("更改", "Change"))
                    .size(12.5)
                    .font(self.weighted_font(font::Weight::Medium)),
            )
            .padding(Padding {
                top: 6.0,
                right: 12.0,
                bottom: 6.0,
                left: 12.0,
            })
            .on_press_maybe(can_browse.then_some(Message::Browse))
            .style(move |_, status| {
                let bg = match status {
                    button::Status::Hovered => colors.surface_alt,
                    button::Status::Pressed => colors.line,
                    button::Status::Disabled => colors.surface,
                    button::Status::Active => colors.canvas,
                };
                button::Style {
                    background: Some(bg.into()),
                    text_color: if can_browse { colors.ink } else { colors.muted },
                    border: Border {
                        color: colors.line,
                        width: 1.0,
                        radius: 7.0.into(),
                    },
                    ..Default::default()
                }
            })
            .into()
        };

        let path_card = container(
            row![
                svg(self.icon_folder.clone())
                    .width(16)
                    .height(16)
                    .style(move |_, _| svg::Style {
                        color: Some(if has_error {
                            colors.error
                        } else {
                            colors.muted
                        }),
                    }),
                field,
                right_action,
            ]
            .spacing(6)
            .align_y(Alignment::Center),
        )
        .padding(Padding {
            top: 4.0,
            right: 6.0,
            bottom: 4.0,
            left: 12.0,
        })
        .width(Length::Fill)
        .style(move |_| container::Style {
            background: Some(
                if has_error {
                    colors.error_soft
                } else {
                    colors.surface
                }
                .into(),
            ),
            border: Border {
                color: if has_error { colors.error } else { colors.line },
                width: 1.0,
                radius: 10.0.into(),
            },
            ..Default::default()
        });

        let shortcut_toggle = toggler(form.desktop_shortcut)
            .label(self.say("创建桌面快捷方式", "Create a desktop shortcut"))
            .on_toggle_maybe((!self.browsing).then_some(Message::Shortcut))
            .size(18)
            .text_size(13.5)
            .spacing(10)
            .width(Length::Fill)
            .style(move |theme, status| {
                let mut style = toggler::default(theme, status);
                let toggled = match status {
                    toggler::Status::Active { is_toggled }
                    | toggler::Status::Hovered { is_toggled }
                    | toggler::Status::Disabled { is_toggled } => is_toggled,
                };
                style.background = Background::Color(if toggled {
                    colors.green
                } else {
                    colors.surface_alt
                });
                style.background_border_width = if toggled { 0.0 } else { 1.0 };
                style.background_border_color = colors.line;
                style.foreground = Background::Color(Color::WHITE);
                style.foreground_border_width = 0.0;
                style.text_color = Some(colors.ink);
                style.padding_ratio = 0.16;
                style
            });

        let cta_label = if matches!(self.error, Some(Failure::Running)) {
            self.say("重试安装", "Retry setup")
        } else if is_reinstall {
            self.say("重新安装", "Reinstall")
        } else if is_update {
            self.say("立即更新", "Update now")
        } else {
            self.say("立即安装", "Install Topolumia")
        };

        let cta = self.primary_button(
            cta_label,
            (!self.browsing && form.has_space()).then_some(Message::Activate),
        );

        column![
            column![
                text(heading)
                    .size(22)
                    .font(self.weighted_font(title_weight))
                    .color(colors.ink),
                text(subtitle).size(13).color(colors.muted),
            ]
            .spacing(6),
            Space::new().height(20),
            column![
                row![
                    text(self.say("安装位置", "Destination"))
                        .size(12.5)
                        .font(self.weighted_font(font::Weight::Medium))
                        .color(colors.ink),
                    Space::new().width(Length::Fill),
                ],
                path_card,
                status_line,
            ]
            .spacing(8),
            Space::new().height(16),
            container(shortcut_toggle)
                .padding(Padding {
                    top: 10.0,
                    right: 14.0,
                    bottom: 10.0,
                    left: 14.0,
                })
                .width(Length::Fill)
                .style(move |_| container::Style {
                    background: Some(colors.surface.into()),
                    border: Border {
                        color: colors.line_subtle,
                        width: 1.0,
                        radius: 10.0.into(),
                    },
                    ..Default::default()
                }),
            Space::new().height(Length::Fill),
            column![
                cta,
                container(
                    text(self.say(
                        "数据目录：用户文件夹下的 .topolumia",
                        "Data folder: .topolumia inside your user profile"
                    ))
                    .size(11.5)
                    .color(colors.muted)
                )
                .width(Length::Fill)
                .center_x(Length::Fill),
            ]
            .spacing(10),
        ]
        .width(Length::Fill)
        .height(Length::Fill)
        .into()
    }

    fn confirm_uninstall_view(&self, removal: &Uninstall) -> Element<'_, Message> {
        let colors = self.colors;
        let directory = removal.app.directory.display().to_string();
        let mut content = column![
            text(self.say("卸载 Topolumia", "Uninstall Topolumia"))
                .size(22)
                .font(self.weighted_font(font::Weight::Semibold))
                .color(colors.ink),
            text(self.say(
                "将移除程序和快捷方式。",
                "This will remove the application and its shortcuts.",
            ))
            .size(13)
            .color(colors.muted),
            Space::new().height(9),
            text(self.say("安装位置", "Installation folder"))
                .size(12.5)
                .font(self.weighted_font(font::Weight::Medium))
                .color(colors.ink),
            container(
                row![
                    svg(self.icon_folder.clone()).width(16).height(16)
                        .style(move |_, _| svg::Style { color: Some(colors.muted) }),
                    text(directory).size(13).color(colors.ink).wrapping(Wrapping::Glyph),
                ].spacing(9).align_y(Alignment::Center),
            )
            .padding([10, 12])
            .width(Length::Fill)
            .style(move |_| container::Style {
                background: Some(colors.surface.into()),
                border: Border { color: colors.line, width: 1.0, radius: 10.0.into() },
                ..Default::default()
            }),
            text(self.say(
                "账号、设置、项目、附件和会话草稿会保留，重装后可以继续使用。",
                "Your account, settings, projects, attachments and drafts will be available after reinstalling.",
            ))
            .size(13)
            .line_height(1.5)
            .color(colors.muted),
        ]
        .spacing(9);
        if let Some(error) = &self.error {
            content = content.push(
                text(self.language.failure(error))
                    .size(12.5)
                    .color(colors.error),
            );
        }
        let action = if self.error.is_some() {
            self.say("重试卸载", "Retry uninstall")
        } else {
            self.say("卸载", "Uninstall")
        };
        content
            .push(Space::new().height(Length::Fill))
            .push(
                row![
                    self.confirmation_button(self.say("取消", "Cancel"), Message::Close),
                    self.confirmation_button(action, Message::Activate),
                ]
                .spacing(10),
            )
            .width(Length::Fill)
            .height(Length::Fill)
            .into()
    }

    fn confirmation_button(
        &self,
        label: &'static str,
        action: Message,
    ) -> button::Button<'_, Message> {
        let colors = self.colors;
        let is_uninstall = matches!(action, Message::Activate);
        let focused = self.uninstall_focused == is_uninstall;
        button(container(text(label).size(14)).center_x(Length::Fill))
            .width(Length::Fill)
            .padding([11, 18])
            .on_press(action)
            .style(move |_, status| {
                let active = matches!(status, button::Status::Hovered | button::Status::Pressed);
                let (color, background) = if is_uninstall {
                    (
                        colors.error,
                        if active || focused {
                            colors.error_soft
                        } else {
                            colors.canvas
                        },
                    )
                } else {
                    (
                        colors.ink,
                        if active || focused {
                            colors.surface_alt
                        } else {
                            colors.surface
                        },
                    )
                };
                button::Style {
                    background: Some(background.into()),
                    text_color: color,
                    border: Border {
                        color: if is_uninstall {
                            colors.error
                        } else if focused {
                            colors.green
                        } else {
                            colors.line
                        },
                        width: if focused { 2.0 } else { 1.0 },
                        radius: 10.0.into(),
                    },
                    ..Default::default()
                }
            })
    }

    fn progress_view(&self) -> Element<'_, Message> {
        let colors = self.colors;
        let is_installing = matches!(self.page, Page::Installing);
        let is_uninstalling = matches!(self.page, Page::Uninstalling);
        let title_weight = match self.language {
            Language::Chinese => font::Weight::Bold,
            Language::English => font::Weight::Semibold,
        };

        let (heading, desc) = if is_uninstalling {
            (
                self.say("正在卸载 Topolumia", "Uninstalling Topolumia"),
                self.say(
                    "正在移除程序文件和快捷方式，请保持窗口打开。",
                    "Removing program files and shortcuts. Keep this window open.",
                ),
            )
        } else if is_installing {
            (
                self.say("正在安装 Topolumia", "Installing Topolumia"),
                self.say(
                    "正在写入程序文件并配置快捷方式，即将完成。",
                    "Writing application files and setting up shortcuts.",
                ),
            )
        } else {
            (
                self.say("正在准备安装环境", "Preparing installation"),
                self.say(
                    "正在校验离线包完整性与目标磁盘状态。",
                    "Verifying the offline package and destination drive.",
                ),
            )
        };

        // 0..1 之间丝滑往返的胶囊滑块动画（不依赖 canvas feature）
        let t = (1.0 - (self.anim_elapsed * 2.4).cos()) * 0.5;
        let bar_span: u16 = 320;
        let max_offset: u16 = 1000 - bar_span;
        let left_portion = ((t * f32::from(max_offset)).round() as u16).min(max_offset);
        let right_portion = max_offset - left_portion;

        let mut bar_row = row![];
        if left_portion > 0 {
            bar_row = bar_row.push(Space::new().width(Length::FillPortion(left_portion)));
        }
        bar_row = bar_row.push(
            container(Space::new().width(Length::Fill).height(Length::Fill))
                .width(Length::FillPortion(bar_span))
                .height(Length::Fill)
                .style(move |_| container::Style {
                    background: Some(colors.green.into()),
                    border: Border {
                        radius: 999.0.into(),
                        ..Default::default()
                    },
                    ..Default::default()
                }),
        );
        if right_portion > 0 {
            bar_row = bar_row.push(Space::new().width(Length::FillPortion(right_portion)));
        }

        let track = container(bar_row.width(Length::Fill).height(Length::Fill))
            .width(Length::Fill)
            .height(6)
            .style(move |_| container::Style {
                background: Some(colors.surface_alt.into()),
                border: Border {
                    radius: 999.0.into(),
                    ..Default::default()
                },
                ..Default::default()
            });

        if is_uninstalling {
            return column![
                Space::new().height(12),
                text(heading)
                    .size(22)
                    .font(self.weighted_font(title_weight))
                    .color(colors.ink),
                text(desc).size(13).color(colors.muted),
                Space::new().height(15),
                track,
            ]
            .spacing(9)
            .height(Length::Fill)
            .into();
        }

        let steps = column![
            self.step_item(
                self.say("校验安装包与环境", "Verify package and environment"),
                is_installing,
                !is_installing,
            ),
            self.step_item(
                self.say("解压并写入程序文件", "Extract and write program files"),
                false,
                is_installing,
            ),
            self.step_item(
                self.say(
                    "生成开始菜单与桌面快捷方式",
                    "Create Start menu and shortcuts"
                ),
                false,
                false,
            ),
        ]
        .spacing(12);

        column![
            Space::new().height(12),
            text(heading)
                .size(22)
                .font(self.weighted_font(title_weight))
                .color(colors.ink),
            Space::new().height(6),
            text(desc).size(13).color(colors.muted),
            Space::new().height(24),
            track,
            Space::new().height(26),
            container(steps)
                .padding(16)
                .width(Length::Fill)
                .style(move |_| container::Style {
                    background: Some(colors.surface.into()),
                    border: Border {
                        color: colors.line_subtle,
                        width: 1.0,
                        radius: 12.0.into(),
                    },
                    ..Default::default()
                }),
            Space::new().height(Length::Fill),
            text(self.say(
                "安装期间请保持窗口打开，完成后可一键启动。",
                "Keep this window open until setup completes."
            ))
            .size(12)
            .color(colors.muted),
        ]
        .width(Length::Fill)
        .height(Length::Fill)
        .into()
    }

    fn step_item(&self, label: &'static str, done: bool, active: bool) -> Element<'_, Message> {
        let colors = self.colors;
        let indicator: Element<'_, Message> = if done {
            container(
                svg(self.icon_check.clone())
                    .width(11)
                    .height(11)
                    .style(move |_, _| svg::Style {
                        color: Some(Color::WHITE),
                    }),
            )
            .width(18)
            .height(18)
            .center_x(18)
            .center_y(18)
            .style(move |_| container::Style {
                background: Some(colors.green.into()),
                border: Border {
                    radius: 999.0.into(),
                    ..Default::default()
                },
                ..Default::default()
            })
            .into()
        } else if active {
            container(
                container(Space::new().width(6).height(6)).style(move |_| container::Style {
                    background: Some(colors.green.into()),
                    border: Border {
                        radius: 999.0.into(),
                        ..Default::default()
                    },
                    ..Default::default()
                }),
            )
            .width(18)
            .height(18)
            .center_x(18)
            .center_y(18)
            .style(move |_| container::Style {
                background: Some(colors.green_soft.into()),
                border: Border {
                    color: colors.green,
                    width: 1.5,
                    radius: 999.0.into(),
                },
                ..Default::default()
            })
            .into()
        } else {
            container(Space::new().width(18).height(18))
                .width(18)
                .height(18)
                .style(move |_| container::Style {
                    border: Border {
                        color: colors.line,
                        width: 1.5,
                        radius: 999.0.into(),
                    },
                    ..Default::default()
                })
                .into()
        };

        let text_color = if done || active {
            colors.ink
        } else {
            colors.muted
        };
        row![indicator, text(label).size(13).color(text_color)]
            .spacing(10)
            .align_y(Alignment::Center)
            .into()
    }

    fn complete_view(&self, executable: Option<&std::path::Path>) -> Element<'_, Message> {
        let colors = self.colors;
        let title_weight = match self.language {
            Language::Chinese => font::Weight::Bold,
            Language::English => font::Weight::Semibold,
        };
        let done_badge = container(svg(self.icon_check.clone()).width(22).height(22).style(
            move |_, _| svg::Style {
                color: Some(colors.green),
            },
        ))
        .width(48)
        .height(48)
        .center_x(48)
        .center_y(48)
        .style(move |_| container::Style {
            background: Some(colors.green_soft.into()),
            border: Border {
                color: colors.green_soft,
                width: 1.0,
                radius: 14.0.into(),
            },
            ..Default::default()
        });

        let Some(executable) = executable else {
            return column![
                Space::new().height(10),
                done_badge,
                Space::new().height(18),
                text(self.say("卸载完成", "Uninstall complete"))
                    .size(22)
                    .font(self.weighted_font(title_weight))
                    .color(colors.ink),
                Space::new().height(8),
                text(self.say(
                    "程序已移除。重装后可以继续使用原来的账号和科研数据。",
                    "Topolumia was removed. Reinstall to use your existing account and research data.",
                ))
                .size(13)
                .line_height(1.5)
                .color(colors.muted),
                Space::new().height(Length::Fill),
                self.primary_button(self.say("完成", "Done"), Some(Message::Close)),
            ]
            .width(Length::Fill)
            .height(Length::Fill)
            .into();
        };
        let folder_text = executable
            .parent()
            .unwrap_or(executable)
            .display()
            .to_string();

        let mut col = column![
            Space::new().height(10),
            done_badge,
            Space::new().height(18),
            text(self.say("Topolumia 已准备就绪", "Topolumia is ready"))
                .size(22)
                .font(self.weighted_font(title_weight))
                .color(colors.ink),
            Space::new().height(8),
            text(self.say(
                "所有文件已安装完成，现在可以启动应用，或从 Windows 开始菜单打开。",
                "Setup completed. Launch Topolumia now or open it anytime from the Start menu."
            ))
            .size(13)
            .line_height(1.5)
            .color(colors.muted),
            Space::new().height(18),
            container(
                row![
                    svg(self.icon_folder.clone())
                        .width(15)
                        .height(15)
                        .style(move |_, _| svg::Style {
                            color: Some(colors.muted),
                        }),
                    text(folder_text).size(12.5).color(colors.muted),
                ]
                .spacing(8)
                .align_y(Alignment::Center),
            )
            .padding(Padding {
                top: 10.0,
                right: 12.0,
                bottom: 10.0,
                left: 12.0,
            })
            .width(Length::Fill)
            .style(move |_| container::Style {
                background: Some(colors.surface.into()),
                border: Border {
                    color: colors.line_subtle,
                    width: 1.0,
                    radius: 9.0.into(),
                },
                ..Default::default()
            }),
        ];

        if let Some(error) = &self.error {
            col = col.push(Space::new().height(12));
            col = col.push(
                text(self.language.failure(error))
                    .size(12.5)
                    .color(colors.error),
            );
        }

        let launch_btn = self.primary_button(
            self.say("启动 Topolumia", "Launch Topolumia"),
            Some(Message::Activate),
        );

        let close_link = mouse_area(
            container(
                text(self.say("暂不启动，关闭安装程序", "Close without launching"))
                    .size(12.5)
                    .color(colors.muted),
            )
            .width(Length::Fill)
            .center_x(Length::Fill)
            .padding(Padding {
                top: 4.0,
                right: 0.0,
                bottom: 2.0,
                left: 0.0,
            }),
        )
        .on_press(Message::Close)
        .interaction(mouse::Interaction::Pointer);

        col.push(Space::new().height(Length::Fill))
            .push(column![launch_btn, close_link].spacing(10))
            .width(Length::Fill)
            .height(Length::Fill)
            .into()
    }

    fn primary_button(
        &self,
        label: &'static str,
        on_press: Option<Message>,
    ) -> button::Button<'_, Message> {
        let colors = self.colors;
        button(
            container(
                text(label)
                    .size(14)
                    .font(self.weighted_font(font::Weight::Medium)),
            )
            .width(Length::Fill)
            .center_x(Length::Fill),
        )
        .width(Length::Fill)
        .padding([11, 18])
        .on_press_maybe(on_press)
        .style(move |_, status| {
            let (bg, fg, border_color) = match status {
                button::Status::Active => (colors.green, Color::WHITE, colors.green),
                button::Status::Hovered => (colors.green_hover, Color::WHITE, colors.green_hover),
                button::Status::Pressed => (colors.green_press, Color::WHITE, colors.green_press),
                button::Status::Disabled => (colors.surface_alt, colors.muted, colors.line),
            };
            button::Style {
                background: Some(Background::Color(bg)),
                text_color: fg,
                border: Border {
                    color: border_color,
                    width: 1.0,
                    radius: 10.0.into(),
                },
                ..Default::default()
            }
        })
    }
}
