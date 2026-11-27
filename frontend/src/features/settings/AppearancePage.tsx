import { useEffect, useState } from "react";
import { browserAppearance, saveBrowserAppearance } from "@/shared/platform/appearance";
import { desktop, type Appearance } from "@/shared/platform/desktop";
import { useUiStore } from "@/shared/state/ui";
import { SelectMenu } from "@/shared/ui/SelectMenu";
import { SettingsGroup, SettingsHeader, SettingsRow } from "./SettingsPrimitives";
import styles from "./SettingsPrimitives.module.css";

export function AppearancePage() {
  const { locale, setLocale } = useUiStore();
  const en = locale === "en";
  const [appearance, setAppearance] = useState<Appearance | undefined>(() => desktop ? undefined : browserAppearance());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    const unsubscribe = desktop.onAppearanceChanged(setAppearance);
    desktop.getAppearance().then(
      (theme) => { if (active) setAppearance(theme); },
      (cause: Error) => { if (active) setError(cause.message); },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const changeAppearance = async (theme: Appearance) => {
    setError("");
    setPending(true);
    try {
      if (desktop) await desktop.setAppearance(theme);
      else saveBrowserAppearance(theme);
      setAppearance(theme);
    } catch {
      setError(en ? "Could not save the appearance preference." : "无法保存外观设置。");
    } finally {
      setPending(false);
    }
  };
  const title = en ? "Appearance & language" : "外观与语言";
  const themeLabel = en ? "Appearance" : "外观";
  const languageLabel = en ? "Language" : "语言";
  const choices: Array<{ value: Appearance; label: string }> = [
    { value: "system", label: en ? "System" : "跟随系统" },
    { value: "light", label: en ? "Light" : "浅色" },
    { value: "dark", label: en ? "Dark" : "深色" },
  ];
  return (
    <section aria-label={title} translate="no">
      <h1 className="visually-hidden">{title}</h1>
      <SettingsHeader>{en ? "Preferences for this client." : "设置仅作用于当前客户端。"}</SettingsHeader>
      <SettingsGroup title={en ? "Display preferences" : "显示偏好"}>
        <SettingsRow title={themeLabel} detail={en ? "Follow your system or use a fixed theme." : "可跟随系统，也可固定使用浅色或深色。"}>
          <fieldset className={styles.segments} aria-label={themeLabel} disabled={appearance === undefined || pending}>
            {choices.map(({ value, label }) => (
              <label className={styles.segment} key={value}>
                <input
                  className="visually-hidden"
                  type="radio"
                  name="appearance"
                  value={value}
                  checked={appearance === value}
                  onChange={() => void changeAppearance(value)}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        </SettingsRow>
        <SettingsRow title={languageLabel} detail={en ? "Applies to navigation and in-app messages." : "应用于导航、菜单和界面提示。"}>
          <SelectMenu
            ariaLabel={languageLabel}
            value={locale}
            onChange={(language) => setLocale(language === "en" ? "en" : "zh")}
            options={[{ value: "zh", label: "中文" }, { value: "en", label: "English" }]}
          />
        </SettingsRow>
      </SettingsGroup>
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}
