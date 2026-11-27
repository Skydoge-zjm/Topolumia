import { useEffect, useState } from "react";
import { browserAppearance, saveBrowserAppearance } from "@/shared/platform/appearance";
import { desktop, type Appearance } from "@/shared/platform/desktop";
import { useUiStore } from "@/shared/state/ui";
import { SelectMenu } from "@/shared/ui/SelectMenu";
import styles from "./SettingsLayout.module.css";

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
  return (
    <section className={styles.preferences} aria-label={title} translate="no">
      <h1 className="visually-hidden">{title}</h1>
      <div className={styles.preferenceRow}>
        <span>{themeLabel}</span>
        <SelectMenu
          ariaLabel={themeLabel}
          value={appearance}
          disabled={appearance === undefined || pending}
          onChange={(theme) => void changeAppearance(theme as Appearance)}
          options={[
            { value: "system", label: en ? "System" : "跟随系统" },
            { value: "light", label: en ? "Light" : "浅色" },
            { value: "dark", label: en ? "Dark" : "深色" },
          ]}
        />
      </div>
      <div className={styles.preferenceRow}>
        <span>{languageLabel}</span>
        <SelectMenu
          ariaLabel={languageLabel}
          value={locale}
          onChange={(language) => setLocale(language === "en" ? "en" : "zh")}
          options={[{ value: "zh", label: "中文" }, { value: "en", label: "English" }]}
        />
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}
