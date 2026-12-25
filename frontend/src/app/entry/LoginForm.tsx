import { useEffect, useRef, useState } from "react";
import { ArrowRight, Eye, EyeOff, ServerCog } from "lucide-react";

import { api } from "@/shared/lib/api";
import { desktop } from "@/shared/platform/desktop";
import { useUiStore } from "@/shared/state/ui";
import entryStyles from "./entry.module.css";

export function LoginForm({ setupMode = false, onboardingStyles, onLoggedIn }: {
  setupMode?: boolean;
  onboardingStyles?: typeof entryStyles;
  onLoggedIn: (userId?: string) => void;
}) {
  const en = useUiStore(state => state.locale) === "en";
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [rememberAvailable, setRememberAvailable] = useState(false);
  const [remember, setRemember] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const editedCredentials = useRef(false);
  const desktopLogin = setupMode ? undefined : desktop;
  const styles = onboardingStyles ?? entryStyles;

  useEffect(() => {
    if (!desktopLogin) return;
    let active = true;
    void desktopLogin.getRememberedLogin().then(({ available, credentials }) => {
      if (!active) return;
      setRememberAvailable(available);
      if (credentials && !editedCredentials.current) {
        setUsername(credentials.username);
        setPassword(credentials.password);
        setRemember(true);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [desktopLogin]);

  const changeRemember = async (checked: boolean) => {
    setRemember(checked);
    if (checked || !desktopLogin) return;
    setForgetting(true);
    setError("");
    try {
      await desktopLogin.setRememberedLogin(null);
    } catch {
      setRemember(true);
      setError(en ? "Could not remove the remembered sign-in." : "无法清除已保存的账号密码。");
    } finally {
      setForgetting(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending || forgetting) return;
    editedCredentials.current = true;
    setPending(true);
    setError("");
    try {
      const result = await api<{ user?: { id?: string } }>(setupMode ? "/api/auth/bootstrap" : "/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ ...(setupMode ? { displayName } : {}), username, password }),
      });
      const userId = result.user?.id ?? (await api<{ user?: { id?: string } }>("/api/auth/me")).user?.id;
      if (userId) window.localStorage.setItem("topolumia-actor-id", userId);
      if (remember && desktopLogin) {
        await desktopLogin.setRememberedLogin({ username, password }).catch(() => {
          window.alert(en ? "Signed in, but the account and password could not be saved." : "登录成功，但未能保存账号密码。");
        });
      }
      onLoggedIn(userId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : en ? "Sign-in failed" : "登录失败");
      setPending(false);
    }
  };
  const title = onboardingStyles ? (en ? "Create the workbench administrator" : "创建工作台管理员账号")
    : setupMode ? (en ? "Set up the research workbench" : "初始化研究工作台") : (en ? "Sign in to the research workbench" : "登录研究工作台");
  const passwordHint = en ? "At least 12 characters" : "至少 12 个字符";
  const action = (
    <button className={styles.submit} type="submit" disabled={pending || forgetting}>
      {pending && <img className={styles.loadingMark} src="/brand/topolumia-loading-mark-animated.svg" alt="" aria-hidden="true" />}
      {onboardingStyles
        ? pending ? (en ? "Creating account…" : "正在创建…") : (en ? "Create and continue" : "创建并继续")
        : setupMode ? (en ? "Create and sign in" : "创建并登录") : (en ? "Sign in" : "登录")}
      {onboardingStyles && !pending && <ArrowRight size={15} aria-hidden="true" />}
    </button>
  );
  const fields = (
    <>
      {setupMode && (
        <label className={styles.field}>
          {en ? "Display name" : "显示名称"}
          <input value={displayName} onChange={event => setDisplayName(event.target.value)}
            autoComplete="name" autoFocus={Boolean(onboardingStyles)}
            placeholder={onboardingStyles ? (en ? "e.g. Alex Chen" : "例如 张同学") : undefined} required />
        </label>
      )}
      <label className={styles.field}>
        {en ? "Username" : "用户名"}
        <input value={username} onChange={event => {
          editedCredentials.current = true;
          setUsername(event.target.value);
        }}
          autoComplete="username" autoFocus={!onboardingStyles}
          placeholder={onboardingStyles ? (en ? "e.g. researcher" : "例如 researcher") : undefined} required />
      </label>
      <div className={onboardingStyles ? `${styles.field} ${styles.passwordField}` : styles.field}>
        <label htmlFor="login-password">{en ? "Password" : "密码"}</label>
        <span className={styles.password}>
          <input
            id="login-password"
            type={visible ? "text" : "password"}
            minLength={setupMode ? 12 : undefined}
            autoComplete={setupMode ? "new-password" : "current-password"}
            placeholder={onboardingStyles ? passwordHint : undefined}
            value={password}
            onChange={event => {
              editedCredentials.current = true;
              setPassword(event.target.value);
            }}
            aria-describedby={setupMode ? "password-rule" : undefined}
            required
          />
          <button type="button" onClick={() => setVisible(!visible)} aria-label={en ? "Show characters" : "显示明文"} aria-pressed={visible}>
            {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          </button>
        </span>
      </div>
      {setupMode && <small className={onboardingStyles ? "visually-hidden" : styles.hint} id="password-rule">{passwordHint}</small>}
      {desktopLogin && rememberAvailable && (
        <label className={entryStyles.remember}>
          <input type="checkbox" checked={remember} disabled={pending || forgetting}
            onChange={event => void changeRemember(event.currentTarget.checked)} />
          {en ? "Remember username and password" : "记住账号密码"}
        </label>
      )}
    </>
  );
  return (
    <form className={styles.form} onSubmit={submit} aria-busy={pending}>
      {onboardingStyles ? (
        <>
          <header className={styles.heading}>
            <h1>{title}</h1>
            <p>{en ? "Your identity for research activity and review permissions." : "用于记录科研操作和管理审阅权限。"}</p>
          </header>
          <div className={styles.credentials}>{fields}</div>
        </>
      ) : (
        <>
          <img className={styles.formMark} src="/brand/topolumia-logo-variant-5.svg" alt="Topolumia" />
          <h1>{title}</h1>
          {fields}
        </>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {desktop && (
        <button
          className={entryStyles.serviceSwitch}
          type="button"
          onClick={() => void desktop?.openServiceConnections().catch(console.error)}
        >
          <ServerCog size={14} aria-hidden="true" />
          {en ? "Connect to another Topolumia service" : "连接其他 Topolumia 服务"}
        </button>
      )}
      {onboardingStyles ? (
        <footer className={styles.footer}>
          <small>{en ? "This account manages this Topolumia service." : "此账号用于管理当前 Topolumia 服务。"}</small>
          {action}
        </footer>
      ) : action}
    </form>
  );
}
