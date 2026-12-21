"use client";

import { type RefObject, useContext, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  Check,
  Clipboard,
  Download,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Monitor,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sun,
  UserRound,
  BookOpen,
  Waves,
  UserX,
  X,
} from "lucide-react";
import type { EncryptionTrustState } from "@/src/domain/encryption-trust";
import type { NotificationMode, QuietHours } from "@/src/domain/notification-rules";
import type {
  DelimaSettingsViewModel,
  ThemePreference,
  VerificationSasViewModel,
} from "./types";
import { useModalFocus } from "./useModalFocus";
import { DesktopUpdateContext, DesktopUpdateSettings } from "./DesktopUpdates";
import { GiphySettings } from "./GiphySettings";
import styles from "./DelimaApp.module.css";

interface SettingsViewProps {
  initialPage?: SettingsPage;
  settings: DelimaSettingsViewModel;
  theme: ThemePreference;
  currentUserId?: string;
  onThemeChange(theme: ThemePreference): void;
  onRequestNotificationPermission?(): void | Promise<void>;
  onNotificationsEnabledChange?(enabled: boolean): void;
  onNotificationModeChange?(mode: NotificationMode): void;
  onQuietHoursChange?(quietHours: QuietHours): void;
  onVerifyDevice?(presentSas: (sas: VerificationSasViewModel) => Promise<"match" | "mismatch" | "cancel">): Promise<void>;
  onOpenMatrixAccount?(): void;
  onOpenDeviceVerification?(): void;
  onSetupSecureRecovery?(
    presentRecoveryKey: (recoveryKey: string) => Promise<"confirmed-saved" | "cancelled">,
    requestAccountPassword?: () => Promise<string | null>,
  ): Promise<void>;
  onRecoverSecureHistory?(kind: "recovery-key" | "passphrase", secret: string): Promise<void>;
  onInterruptEncryptionTrust?(): void;
  onSetUserBlocked?(userId: string, blocked: boolean): Promise<void>;
}

const settingsPages = [
  { id: "account", title: "Account", icon: UserRound },
  { id: "appearance", title: "Appearance", icon: Sun },
  { id: "notifications", title: "Notifications", icon: Bell },
  { id: "security", title: "Security", icon: ShieldCheck },
  { id: "blocked", title: "Blocked people", icon: UserX },
  { id: "api", title: "API keys", icon: KeyRound },
  { id: "updates", title: "Updates", icon: RefreshCw },
] as const;

export type SettingsPage = typeof settingsPages[number]["id"];

const MATRIX_USER_ID = /^@[^\s:]+:[^\s]+$/u;

const themeOptions: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  description: string;
  Icon: typeof Sun;
}> = [
  { value: "light", label: "Light", description: "Always use the light appearance", Icon: Sun },
  { value: "dark", label: "Dark", description: "Always use the dark appearance", Icon: Moon },
  { value: "paper", label: "Paper", description: "Warm ivory and amber", Icon: BookOpen },
  { value: "ocean", label: "Ocean", description: "Deep blue and cool teal", Icon: Waves },
  { value: "system", label: "System", description: "Match this device’s appearance", Icon: Monitor },
];

const notificationModes: readonly { value: NotificationMode; label: string; description: string }[] = [
  { value: "all", label: "All messages", description: "Alert for every new message" },
  { value: "mentions", label: "Mentions only", description: "Alert only when someone mentions you" },
  { value: "off", label: "Off", description: "Do not show message alerts" },
];

export function SettingsView({
  initialPage = "account",
  settings,
  theme,
  currentUserId,
  onThemeChange,
  onRequestNotificationPermission,
  onNotificationsEnabledChange,
  onNotificationModeChange,
  onQuietHoursChange,
  onVerifyDevice,
  onOpenMatrixAccount,
  onOpenDeviceVerification,
  onSetupSecureRecovery,
  onRecoverSecureHistory,
  onInterruptEncryptionTrust,
  onSetUserBlocked,
}: SettingsViewProps) {
  const [page, setPage] = useState(initialPage);
  const pageContent = useRef<HTMLDivElement>(null);
  const desktopUpdates = useContext(DesktopUpdateContext);
  const visiblePages = desktopUpdates
    ? settingsPages
    : settingsPages.filter((entry) => entry.id !== "updates");
  const notifications = settings.notifications;
  const security = settings.security;
  const [requestingNotifications, setRequestingNotifications] = useState(false);
  const [notificationRequestError, setNotificationRequestError] = useState<string>();
  const [securityError, setSecurityError] = useState<string>();
  const [securityAction, setSecurityAction] = useState<"verify" | "setup" | "recover">();
  const [reviewingDeviceId, setReviewingDeviceId] = useState<string | null>();
  const [sas, setSas] = useState<VerificationSasViewModel>();
  const sasResolver = useRef<((decision: "match" | "mismatch" | "cancel") => void) | undefined>(undefined);
  const [recoveryKey, setRecoveryKey] = useState<string>();
  const [recoverySaved, setRecoverySaved] = useState(false);
  const recoveryResolver = useRef<((decision: "confirmed-saved" | "cancelled") => void) | undefined>(undefined);
  const [accountPasswordDialogOpen, setAccountPasswordDialogOpen] = useState(false);
  const [accountPassword, setAccountPassword] = useState("");
  const accountPasswordResolver = useRef<((password: string | null) => void) | undefined>(undefined);
  const [recoverDialogOpen, setRecoverDialogOpen] = useState(false);
  const [recoveryKind, setRecoveryKind] = useState<"recovery-key" | "passphrase">("recovery-key");
  const [recoverySecret, setRecoverySecret] = useState("");
  const [recoveryError, setRecoveryError] = useState<string>();
  const recoveryInterrupted = useRef(false);
  const [copied, setCopied] = useState(false);
  const [blockedAccountAddress, setBlockedAccountAddress] = useState("");
  const [blockedUserAction, setBlockedUserAction] = useState<{
    userId: string;
    blocked: boolean;
  }>();
  const [blockedUserError, setBlockedUserError] = useState<string>();
  const modalReturnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => () => {
    sasResolver.current?.("cancel");
    recoveryResolver.current?.("cancelled");
    accountPasswordResolver.current?.(null);
    setRecoveryKey(undefined);
    setRecoverySecret("");
    setAccountPassword("");
  }, []);

  async function requestNotifications() {
    if (!onRequestNotificationPermission || requestingNotifications) return;
    setRequestingNotifications(true);
    setNotificationRequestError(undefined);
    try {
      await onRequestNotificationPermission();
    } catch {
      setNotificationRequestError("Couldn’t update notification permission. Try again from your browser settings.");
    } finally {
      setRequestingNotifications(false);
    }
  }

  async function blockAccount() {
    const userId = blockedAccountAddress.trim();
    if (!onSetUserBlocked || blockedUserAction) return;
    setBlockedUserError(undefined);
    if (!MATRIX_USER_ID.test(userId)) {
      setBlockedUserError(
        "Enter a complete Matrix account address, such as @name:example.org.",
      );
      return;
    }
    if (userId === currentUserId) {
      setBlockedUserError("You can’t block your own Matrix account.");
      return;
    }
    setBlockedUserAction({ userId, blocked: true });
    try {
      await onSetUserBlocked(userId, true);
      setBlockedAccountAddress("");
    } catch {
      setBlockedUserError(
        "Delima is keeping this account hidden here, but Matrix couldn’t save the block. Try again to sync it to your other sessions.",
      );
    } finally {
      setBlockedUserAction(undefined);
    }
  }

  async function unblockAccount(userId: string) {
    if (!onSetUserBlocked || blockedUserAction) return;
    setBlockedUserError(undefined);
    setBlockedUserAction({ userId, blocked: false });
    try {
      await onSetUserBlocked(userId, false);
    } catch {
      setBlockedUserError(
        `${userId} couldn’t be unblocked. Your existing block remains in place.`,
      );
    } finally {
      setBlockedUserAction(undefined);
    }
  }

  async function verifyDevice() {
    if (!onVerifyDevice || securityAction) return;
    const incomingDevice = security.pendingDeviceVerification;
    if (incomingDevice) setReviewingDeviceId(incomingDevice.deviceId ?? null);
    setSecurityAction("verify");
    setSecurityError(undefined);
    try {
      await onVerifyDevice((nextSas) => new Promise((resolve) => {
        sasResolver.current = resolve;
        setSas(nextSas);
      }));
    } catch {
      setSecurityError("Device verification didn’t finish. You can safely try again.");
    } finally {
      setSecurityAction(undefined);
      setReviewingDeviceId(undefined);
      setSas(undefined);
      sasResolver.current = undefined;
    }
  }

  function resolveSas(decision: "match" | "mismatch" | "cancel") {
    sasResolver.current?.(decision);
    sasResolver.current = undefined;
    setSas(undefined);
  }

  async function setupRecovery() {
    if (!onSetupSecureRecovery || securityAction) return;
    setSecurityAction("setup");
    setSecurityError(undefined);
    setRecoverySaved(false);
    try {
      await onSetupSecureRecovery(
        (key) => new Promise((resolve) => {
          recoveryResolver.current = resolve;
          setRecoveryKey(key);
        }),
        () => new Promise((resolve) => {
          accountPasswordResolver.current = resolve;
          setAccountPassword("");
          setAccountPasswordDialogOpen(true);
        }),
      );
    } catch {
      setSecurityError("Secure recovery couldn’t be set up. No recovery secret was saved by Delima.");
    } finally {
      setSecurityAction(undefined);
      setRecoveryKey(undefined);
      setRecoverySaved(false);
      recoveryResolver.current = undefined;
      accountPasswordResolver.current?.(null);
      accountPasswordResolver.current = undefined;
      setAccountPassword("");
      setAccountPasswordDialogOpen(false);
    }
  }

  function resolveAccountPassword(password: string | null) {
    const resolver = accountPasswordResolver.current;
    accountPasswordResolver.current = undefined;
    setAccountPassword("");
    setAccountPasswordDialogOpen(false);
    resolver?.(password);
  }

  function resolveRecovery(decision: "confirmed-saved" | "cancelled") {
    recoveryResolver.current?.(decision);
    recoveryResolver.current = undefined;
    setRecoveryKey(undefined);
    setRecoverySaved(false);
  }

  async function recoverHistory() {
    if (!onRecoverSecureHistory || !recoverySecret.trim() || securityAction) return;
    const submittedSecret = recoverySecret;
    recoveryInterrupted.current = false;
    setSecurityAction("recover");
    setSecurityError(undefined);
    setRecoveryError(undefined);
    setRecoverySecret("");
    try {
      await onRecoverSecureHistory(recoveryKind, submittedSecret);
      if (!recoveryInterrupted.current) setRecoverDialogOpen(false);
    } catch {
      if (!recoveryInterrupted.current) {
        setRecoveryError("That recovery secret didn’t unlock your history. Check it and try again.");
      }
    } finally {
      setRecoverySecret("");
      setSecurityAction(undefined);
    }
  }

  function cancelRecovery() {
    const shouldInterrupt = securityAction === "recover";
    recoveryInterrupted.current = shouldInterrupt;
    setRecoverySecret("");
    setRecoveryError(undefined);
    try {
      if (shouldInterrupt) onInterruptEncryptionTrust?.();
    } finally {
      setRecoverDialogOpen(false);
    }
  }

  async function copyRecoveryKey() {
    if (!recoveryKey) return;
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setSecurityError("Clipboard access is unavailable. Select and copy the recovery key manually.");
    }
  }

  function downloadRecoveryKey() {
    if (!recoveryKey) return;
    const url = URL.createObjectURL(new Blob([`Delima secure recovery key\n\n${recoveryKey}\n\nStore this somewhere safe and private.\n`], { type: "text/plain" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "delima-recovery-key.txt";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  const quietHours = notifications.quietHours ?? { enabled: false, startMinutes: 22 * 60, endMinutes: 8 * 60 };
  const trust = security.trustState;
  const recoveryMethods = trust?.assessment.recoveryMethods ?? [];
  const incomingVerification = security.pendingDeviceVerification;
  const reviewingIncomingVerification = reviewingDeviceId !== undefined;
  const incomingDeviceId = incomingVerification?.deviceId ?? reviewingDeviceId ?? undefined;
  const finishKeyBackup =
    trust?.assessment.secureRecovery === "ready" &&
    trust.assessment.keyBackup === "not-configured";
  const canUseRecoveryCredential = recoveryMethods.length > 0;
  const blockedUserIds = [...new Set(security.blockedUserIds ?? [])].sort(
    (left, right) => left.localeCompare(right),
  );

  function openRecoveryDialog(opener: HTMLElement) {
    modalReturnFocusRef.current = opener;
    recoveryInterrupted.current = false;
    setSecurityError(undefined);
    setRecoveryError(undefined);
    setRecoveryKind(
      recoveryMethods.includes(recoveryKind)
        ? recoveryKind
        : (recoveryMethods[0] ?? "recovery-key"),
    );
    setRecoverDialogOpen(true);
  }

  return (
    <main className={styles.sectionView} aria-labelledby="settings-title">
      <header className={styles.sectionHeader}>
        <h1 id="settings-title">Settings</h1>
      </header>
      <div className={styles.settingsLayout}>
        <nav className={styles.settingsNavigation} aria-label="Settings pages">
          {visiblePages.map(({ id, title, icon: Icon }) => (
            <button key={id} type="button" aria-current={page === id ? "page" : undefined} onClick={() => {
              setPage(id);
              if (pageContent.current) pageContent.current.scrollTop = 0;
            }}>
              <Icon aria-hidden="true" />
              {title}
            </button>
          ))}
        </nav>
        <div ref={pageContent} className={`${styles.sectionScroll} ${styles.settingsScroll}`}>
        {page === "account" ? (
          <section className={styles.settingsSection} aria-labelledby="account-title">
            <div className={styles.settingsHeading}>
              <h2 id="account-title">Account</h2>
              <p>{currentUserId ? `Signed in as ${currentUserId}` : "Manage your profile, signed-in devices, and alert words."}</p>
            </div>
            <div className={styles.settingsActions}>
              {onOpenMatrixAccount ? <button type="button" className={styles.secondaryButton} onClick={onOpenMatrixAccount}>Profile, devices, and keywords</button> : null}
              {settings.accountManagementUrl ? <a className={styles.secondaryButton} href={settings.accountManagementUrl} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Manage Matrix account</a> : null}
            </div>
          </section>
        ) : null}
        {page === "appearance" ? (
        <section className={styles.settingsSection} aria-labelledby="appearance-title">
          <div className={styles.settingsHeading}>
            <h2 id="appearance-title">Appearance</h2>
            <p>Pick how Delima looks on this device.</p>
          </div>
          <fieldset className={styles.themeChoices}>
            <legend className={styles.srOnly}>Theme</legend>
            {themeOptions.map(({ value, label, description, Icon }) => (
              <label className={styles.themeChoice} key={value}>
                <input type="radio" name="delima-theme" value={value} checked={theme === value} onChange={() => onThemeChange(value)} />
                <span className={styles.themeIcon}><Icon aria-hidden="true" /></span>
                <span><strong>{label}</strong><small>{description}</small></span>
                {theme === value ? <Check className={styles.choiceCheck} aria-hidden="true" /> : null}
              </label>
            ))}
          </fieldset>
        </section>) : null}

        {page === "notifications" ? (
        <section className={styles.settingsSection} aria-labelledby="notifications-title">
          <div className={styles.settingsHeading}>
            <h2 id="notifications-title">Notifications</h2>
            <p>Choose when Delima alerts you on this device.</p>
          </div>
          <div>
            {!notifications.supported ? (
              <div className={styles.settingNotice}><strong>Notifications aren’t available here</strong><p>You’ll still see unread messages and mentions while Delima is open.</p></div>
            ) : notifications.permission === "default" ? (
              <div className={styles.settingAction}>
                <div><strong>Turn on alerts for new messages</strong><p>{notifications.description ?? "Delima will ask for permission before showing alerts."}</p></div>
                {onRequestNotificationPermission ? <button type="button" disabled={requestingNotifications} onClick={() => void requestNotifications()}>{requestingNotifications ? "Requesting…" : "Set up notifications"}</button> : null}
              </div>
            ) : notifications.permission === "denied" ? (
              <div className={styles.settingNotice} role="status"><strong>Notifications are turned off</strong><p>Allow notifications for Delima in your browser or system settings.</p></div>
            ) : onNotificationsEnabledChange ? (
              <label className={styles.toggleRow}>
                <span><strong>Message alerts</strong><small>Show alerts while Delima is open.</small></span>
                <input type="checkbox" role="switch" checked={notifications.enabled} onChange={(event) => onNotificationsEnabledChange(event.currentTarget.checked)} />
              </label>
            ) : null}

            {notifications.permission === "granted" && notifications.enabled && onNotificationModeChange ? (
              <fieldset className={styles.notificationChoices}>
                <legend>Notify me about</legend>
                {notificationModes.map((mode) => (
                  <label key={mode.value}>
                    <input type="radio" name="notification-mode" checked={(notifications.mode ?? "all") === mode.value} onChange={() => onNotificationModeChange(mode.value)} />
                    <span><strong>{mode.label}</strong><small>{mode.description}</small></span>
                    {(notifications.mode ?? "all") === mode.value ? <Check aria-hidden="true" /> : null}
                  </label>
                ))}
              </fieldset>
            ) : null}

            {notifications.permission === "granted" && notifications.enabled && onQuietHoursChange ? (
              <div className={styles.quietHours}>
                <label className={styles.toggleRow}>
                  <span><strong>Quiet hours</strong><small>Pause alerts at the same time each day.</small></span>
                  <input type="checkbox" role="switch" checked={quietHours.enabled} onChange={(event) => onQuietHoursChange({ ...quietHours, enabled: event.currentTarget.checked })} />
                </label>
                {quietHours.enabled ? (
                  <div className={styles.timeRange}>
                    <label>From <input type="time" value={minutesToTime(quietHours.startMinutes)} onChange={(event) => onQuietHoursChange({ ...quietHours, startMinutes: timeToMinutes(event.currentTarget.value) })} /></label>
                    <span>to</span>
                    <label><span className={styles.srOnly}>Until </span><input type="time" value={minutesToTime(quietHours.endMinutes)} onChange={(event) => onQuietHoursChange({ ...quietHours, endMinutes: timeToMinutes(event.currentTarget.value) })} /></label>
                  </div>
                ) : null}
              </div>
            ) : null}
            {notifications.error ? <p className={styles.settingError} role="alert">{notifications.error}</p> : null}
            {notificationRequestError ? <p className={styles.settingError} role="alert">{notificationRequestError}</p> : null}
            {notifications.backgroundDelivery === "unconfigured" ? (
              <p className={styles.limitation}>Keep Delima open to receive alerts. The server hasn’t been set up to send them in the background.</p>
            ) : notifications.backgroundDelivery === "unsupported" ? (
              <p className={styles.limitation}>Alerts work while Delima is open.</p>
            ) : (
              <p className={styles.limitation}>Delima can send alerts in the background if your device allows them.</p>
            )}
          </div>
        </section>) : null}

        {page === "security" ? (
        <section className={styles.settingsSection} aria-labelledby="security-title">
          <div className={styles.settingsHeading}>
            <h2 id="security-title">Security</h2>
            <p>Verify this device and restore encrypted messages.</p>
          </div>
          <div className={styles.capabilityList}>
            <Capability available={security.encryptedMessagingAvailable} label="End-to-end encryption" detail={security.encryptedMessagingAvailable ? "Messages and attachments are encrypted in secure conversations." : "Encryption could not start for this session."} />
            <Capability available={trust?.assessment.deviceTrust === "verified"} label="Device approval" detail={deviceTrustLabel(trust)} />
            <Capability available={trust?.assessment.keyBackup === "ready"} label="Recovery and key backup" detail={recoveryTrustLabel(trust)} />
          </div>

          {trust ? <TrustStatus trust={trust} /> : null}

          <div className={styles.securityActions}>
            {security.deviceVerificationAvailable && (onVerifyDevice || onOpenDeviceVerification) && (Boolean(incomingVerification) || reviewingIncomingVerification || trust?.assessment.deviceTrust !== "verified") ? (
              <button
                type="button"
                onClick={(event) => {
                  if (onOpenDeviceVerification) onOpenDeviceVerification();
                  else { modalReturnFocusRef.current = event.currentTarget; void verifyDevice(); }
                }}
                disabled={Boolean(securityAction) || trust?.status === "working"}
                title={incomingDeviceId ? `Request from Matrix device ${incomingDeviceId}` : undefined}
              >
                <Smartphone aria-hidden="true" />
                {incomingVerification || reviewingIncomingVerification
                  ? `Review device request${incomingDeviceId ? ` · ${incomingDeviceId}` : ""}`
                  : "Approve from another device"}
              </button>
            ) : null}
            {security.secureHistoryRecoveryAvailable && onSetupSecureRecovery && trust?.assessment.secureRecovery === "not-configured" && trust.assessment.keyBackup === "not-configured" ? (
              <button type="button" onClick={(event) => { modalReturnFocusRef.current = event.currentTarget; void setupRecovery(); }} disabled={Boolean(securityAction) || trust.status === "working"}><KeyRound aria-hidden="true" />Set up secure recovery</button>
            ) : null}
            {security.secureHistoryRecoveryAvailable && onRecoverSecureHistory && canUseRecoveryCredential && (trust?.assessment.secureRecovery === "locked" || trust?.assessment.keyBackup === "locked" || finishKeyBackup) ? (
              <button type="button" onClick={(event) => openRecoveryDialog(event.currentTarget)} disabled={Boolean(securityAction) || trust.status === "working"}><LockKeyhole aria-hidden="true" />{finishKeyBackup ? "Finish key backup" : "Use recovery key instead"}</button>
            ) : null}
            {(trust?.status === "working" || securityAction) && onInterruptEncryptionTrust ? <button type="button" className={styles.secondaryButton} onClick={onInterruptEncryptionTrust}><X aria-hidden="true" />Cancel</button> : null}
          </div>
          {securityError ? <p className={styles.securityError} role="alert"><AlertCircle aria-hidden="true" />{securityError}</p> : null}
          <div className={styles.securityNotice}><LockKeyhole aria-hidden="true" /><p>{security.browserStorageNotice ?? "Use a trusted device and sign out when you’re finished on a shared computer."}</p></div>
        </section>) : null}

        {page === "blocked" ? (
          <section className={styles.settingsSection} aria-labelledby="blocked-people-title">
            <div className={styles.settingsHeading}>
              <h2 id="blocked-people-title">Blocked people</h2>
              <p>Hide someone’s messages and activity in Delima.</p>
            </div>
            {onSetUserBlocked ? (
              <form
                className={styles.blockedPeopleForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  void blockAccount();
                }}
              >
                <label htmlFor="delima-block-account">Matrix account address</label>
                <span>
                  <input
                    id="delima-block-account"
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="@name:example.org"
                    value={blockedAccountAddress}
                    disabled={Boolean(blockedUserAction)}
                    onChange={(event) => {
                      setBlockedAccountAddress(event.currentTarget.value);
                      setBlockedUserError(undefined);
                    }}
                  />
                  <button
                    type="submit"
                    disabled={!blockedAccountAddress.trim() || Boolean(blockedUserAction)}
                  >
                    {blockedUserAction?.blocked ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <UserX aria-hidden="true" />}
                    {blockedUserAction?.blocked ? "Blocking…" : "Block"}
                  </button>
                </span>
              </form>
            ) : null}

            {blockedUserIds.length ? (
              <ul className={styles.blockedPeopleList} aria-label="Blocked Matrix accounts">
                {blockedUserIds.map((userId) => {
                  const unblocking =
                    blockedUserAction?.userId === userId &&
                    blockedUserAction.blocked === false;
                  return (
                    <li key={userId}>
                      <span className={styles.blockedAccountIcon} aria-hidden="true"><UserX /></span>
                      <span><strong>{userId}</strong><small>Messages and activity hidden</small></span>
                      {onSetUserBlocked ? (
                        <button
                          type="button"
                          disabled={Boolean(blockedUserAction)}
                          onClick={() => void unblockAccount(userId)}
                          aria-label={`Unblock ${userId}`}
                        >
                          {unblocking ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : null}
                          {unblocking ? "Unblocking…" : "Unblock"}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={styles.blockedPeopleEmpty}>No blocked people.</p>
            )}
            {blockedUserError ? <p className={styles.blockedPeopleError} role="alert"><AlertCircle aria-hidden="true" />{blockedUserError}</p> : null}
            <div className={styles.blockingNotice}>
              <ShieldAlert aria-hidden="true" />
              <p>When you block someone, Delima shows you as offline and sends private read receipts in shared rooms. People in those rooms can still see your profile and the messages you send there.</p>
            </div>
          </section>
        ) : null}
        {page === "api" ? (
          <section className={styles.settingsSection} aria-labelledby="api-keys-title">
            <div className={styles.settingsHeading}>
              <h2 id="api-keys-title">API keys</h2>
              <p>Add your own keys for optional extras like GIF search.</p>
            </div>
            <GiphySettings />
          </section>
        ) : null}
        {page === "updates" && desktopUpdates ? (
          <section className={styles.settingsSection} aria-labelledby="updates-title">
            <div className={styles.settingsHeading}>
              <h2 id="updates-title">Updates</h2>
              <p>Check GitHub for newer Windows versions of Delima.</p>
            </div>
            <DesktopUpdateSettings />
          </section>
        ) : null}
        </div>
      </div>

      {sas ? <SasDialog sas={sas} returnFocusRef={modalReturnFocusRef} onResolve={resolveSas} /> : null}
      {recoveryKey ? (
        <RecoveryKeyDialog
          recoveryKey={recoveryKey}
          saved={recoverySaved}
          copied={copied}
          onSavedChange={setRecoverySaved}
          onCopy={() => void copyRecoveryKey()}
          onDownload={downloadRecoveryKey}
          returnFocusRef={modalReturnFocusRef}
          onResolve={resolveRecovery}
        />
      ) : null}
      {accountPasswordDialogOpen ? (
        <AccountPasswordDialog
          password={accountPassword}
          onPasswordChange={setAccountPassword}
          onResolve={resolveAccountPassword}
          returnFocusRef={modalReturnFocusRef}
        />
      ) : null}
      {recoverDialogOpen ? (
        <RecoveryDialog
          kind={recoveryKind}
          secret={recoverySecret}
          busy={securityAction === "recover"}
          error={(trust?.issue?.operation === "recover-history" ? trust.issue.message : undefined) ?? recoveryError}
          methods={recoveryMethods}
          onKindChange={(kind) => { setRecoveryKind(kind); setRecoverySecret(""); }}
          onSecretChange={setRecoverySecret}
          onCancel={cancelRecovery}
          onSubmit={() => void recoverHistory()}
          purpose={finishKeyBackup ? "finish-backup" : "unlock-history"}
          returnFocusRef={modalReturnFocusRef}
        />
      ) : null}
    </main>
  );
}

function Capability({ available, label, detail }: { available: boolean; label: string; detail: string }) {
  return <div className={styles.capability}><span className={available ? styles.capabilityAvailable : styles.capabilityLimited} aria-hidden="true">{available ? <Check /> : <span>—</span>}</span><span><strong>{label}</strong><small>{detail}</small></span></div>;
}

function TrustStatus({ trust }: { trust: EncryptionTrustState }) {
  if (trust.status === "checking" || trust.status === "working") {
    return <div className={styles.trustStatus} role="status"><LoaderCircle className={styles.spin} aria-hidden="true" /><span><strong>{trust.status === "checking" ? "Checking encryption status…" : progressLabel(trust)}</strong>{trust.progress?.total ? <small>{trust.progress.completed ?? 0} of {trust.progress.total} items restored</small> : null}</span></div>;
  }
  if (trust.issue) return <div className={`${styles.trustStatus} ${styles.trustProblem}`} role="alert"><AlertCircle aria-hidden="true" /><span><strong>Security action needs attention</strong><small>{trust.issue.message}</small></span></div>;
  if (trust.status === "ready") return <div className={styles.trustStatus}><ShieldCheck aria-hidden="true" /><span><strong>This device is ready</strong><small>The backup key is unlocked. Older messages decrypt on demand as you browse.</small></span></div>;
  return null;
}

function SasDialog({ sas, returnFocusRef, onResolve }: { sas: VerificationSasViewModel; returnFocusRef: RefObject<HTMLElement | null>; onResolve(decision: "match" | "mismatch" | "cancel"): void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef, () => onResolve("cancel"), returnFocusRef);

  return <div className={styles.modalBackdrop} role="presentation"><div ref={dialogRef} className={`${styles.dialog} ${styles.securityDialog}`} role="dialog" aria-modal="true" aria-labelledby="sas-title"><header className={styles.dialogHeader}><span className={styles.dialogIcon}><Smartphone aria-hidden="true" /></span><div><h2 id="sas-title">Compare security codes</h2><p>Check the other verified device. Both screens must show the same code in the same order.</p></div><button type="button" onClick={() => onResolve("cancel")} aria-label="Cancel verification"><X aria-hidden="true" /></button></header><div className={styles.dialogBody}>{sas.emoji?.length ? <div className={styles.sasEmoji}>{sas.emoji.map((emoji, index) => <span key={`${emoji.name}-${index}`}><b>{emoji.symbol}</b><small>{emoji.name}</small></span>)}</div> : null}{sas.decimal ? <div className={styles.sasDecimal} aria-label={`Security code ${sas.decimal.join(" ")}`}>{sas.decimal.map((value) => <strong key={value}>{value}</strong>)}</div> : null}<div className={styles.verificationWarning}><ShieldCheck aria-hidden="true" /><p>Only choose “They match” after comparing with the other device. Delima will never ask you to send this code to someone.</p></div></div><footer className={styles.dialogFooter}><button type="button" className={styles.secondaryButton} onClick={() => onResolve("mismatch")}>They don’t match</button><button type="button" className={styles.primaryButton} onClick={() => onResolve("match")}><Check aria-hidden="true" />They match</button></footer></div></div>;
}

function RecoveryKeyDialog({ recoveryKey, saved, copied, onSavedChange, onCopy, onDownload, returnFocusRef, onResolve }: { recoveryKey: string; saved: boolean; copied: boolean; onSavedChange(value: boolean): void; onCopy(): void; onDownload(): void; returnFocusRef: RefObject<HTMLElement | null>; onResolve(decision: "confirmed-saved" | "cancelled"): void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef, () => onResolve("cancelled"), returnFocusRef);

  return <div className={styles.modalBackdrop} role="presentation"><div ref={dialogRef} className={`${styles.dialog} ${styles.securityDialog}`} role="dialog" aria-modal="true" aria-labelledby="recovery-key-title"><header className={styles.dialogHeader}><span className={styles.dialogIcon}><KeyRound aria-hidden="true" /></span><div><h2 id="recovery-key-title">Save your recovery key</h2><p>This is the only time Delima will display it. Keep it somewhere private and separate from this device.</p></div><button type="button" onClick={() => onResolve("cancelled")} aria-label="Cancel setup"><X aria-hidden="true" /></button></header><div className={styles.dialogBody}><output className={styles.recoveryKey} aria-label="Recovery key">{recoveryKey}</output><div className={styles.recoveryKeyActions}><button type="button" onClick={onCopy}>{copied ? <Check aria-hidden="true" /> : <Clipboard aria-hidden="true" />}{copied ? "Copied" : "Copy"}</button><button type="button" onClick={onDownload}><Download aria-hidden="true" />Save as file</button></div><label className={styles.confirmSaved}><input type="checkbox" checked={saved} onChange={(event) => onSavedChange(event.currentTarget.checked)} /><span><strong>I saved this recovery key</strong><small>I understand it cannot be shown again.</small></span></label></div><footer className={styles.dialogFooter}><button type="button" className={styles.secondaryButton} onClick={() => onResolve("cancelled")}>Cancel</button><button type="button" className={styles.primaryButton} disabled={!saved} onClick={() => onResolve("confirmed-saved")}><ShieldCheck aria-hidden="true" />Finish setup</button></footer></div></div>;
}

function AccountPasswordDialog({ password, onPasswordChange, onResolve, returnFocusRef }: { password: string; onPasswordChange(value: string): void; onResolve(password: string | null): void; returnFocusRef: RefObject<HTMLElement | null> }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef, () => onResolve(null), returnFocusRef);

  return <div className={styles.modalBackdrop} role="presentation"><div ref={dialogRef} className={`${styles.dialog} ${styles.securityDialog}`} role="dialog" aria-modal="true" aria-labelledby="account-password-title"><header className={styles.dialogHeader}><span className={styles.dialogIcon}><ShieldCheck aria-hidden="true" /></span><div><h2 id="account-password-title">Confirm it’s you</h2><p>Your homeserver requires your Matrix password before it can publish this device’s identity.</p></div><button type="button" onClick={() => onResolve(null)} aria-label="Cancel password confirmation"><X aria-hidden="true" /></button></header><form className={styles.dialogForm} onSubmit={(event) => { event.preventDefault(); if (password) onResolve(password); }}><div className={styles.dialogBody}><div className={styles.dialogFields}><label htmlFor="delima-account-password">Matrix password</label><input id="delima-account-password" type="password" autoFocus data-modal-initial-focus autoComplete="current-password" value={password} onChange={(event) => onPasswordChange(event.currentTarget.value)} /></div><p className={styles.secretNotice}><LockKeyhole aria-hidden="true" />Used only for this homeserver confirmation and cleared immediately afterward.</p></div><footer className={styles.dialogFooter}><button type="button" className={styles.secondaryButton} onClick={() => onResolve(null)}>Cancel</button><button type="submit" className={styles.primaryButton} disabled={!password}>Continue</button></footer></form></div></div>;
}

function RecoveryDialog({ kind, secret, busy, error, methods, purpose, onKindChange, onSecretChange, onCancel, onSubmit, returnFocusRef }: { kind: "recovery-key" | "passphrase"; secret: string; busy: boolean; error?: string; methods: readonly ("recovery-key" | "passphrase")[]; purpose: "unlock-history" | "finish-backup"; onKindChange(kind: "recovery-key" | "passphrase"): void; onSecretChange(value: string): void; onCancel(): void; onSubmit(): void; returnFocusRef: RefObject<HTMLElement | null> }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef, () => { if (!busy) onCancel(); }, returnFocusRef);

  const finishingBackup = purpose === "finish-backup";
  return <div className={styles.modalBackdrop} role="presentation"><div ref={dialogRef} className={`${styles.dialog} ${styles.securityDialog}`} role="dialog" aria-modal="true" aria-labelledby="recover-title"><header className={styles.dialogHeader}><span className={styles.dialogIcon}><LockKeyhole aria-hidden="true" /></span><div><h2 id="recover-title">{finishingBackup ? "Finish key backup" : "Unlock secure history"}</h2><p>{finishingBackup ? "Unlock secure recovery so Delima can create a trusted room-key backup without replacing your recovery key." : "Delima will unlock the backup key, then fetch only the message keys needed as you browse."}</p></div><button type="button" onClick={onCancel} disabled={busy} aria-label="Close"><X aria-hidden="true" /></button></header><div className={styles.dialogBody}>{methods.length > 1 ? <fieldset className={styles.compactChoices} disabled={busy}><legend>Recovery method</legend>{methods.includes("recovery-key") ? <label><input type="radio" checked={kind === "recovery-key"} onChange={() => onKindChange("recovery-key")} /><span><strong>Recovery key</strong><small>The key saved during setup</small></span></label> : null}{methods.includes("passphrase") ? <label><input type="radio" checked={kind === "passphrase"} onChange={() => onKindChange("passphrase")} /><span><strong>Passphrase</strong><small>Your secure storage passphrase</small></span></label> : null}</fieldset> : null}<div className={styles.dialogFields}><label htmlFor="delima-recovery-secret">{kind === "recovery-key" ? "Recovery key" : "Recovery passphrase"}</label>{kind === "passphrase" ? <input id="delima-recovery-secret" type="password" autoFocus data-modal-initial-focus autoComplete="off" disabled={busy} value={secret} onChange={(event) => onSecretChange(event.currentTarget.value)} placeholder="Enter your passphrase" /> : <textarea id="delima-recovery-secret" autoFocus data-modal-initial-focus autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={busy} value={secret} onChange={(event) => onSecretChange(event.currentTarget.value)} placeholder="Enter your recovery key" />}</div>{error ? <p className={styles.recoveryError} role="alert"><AlertCircle aria-hidden="true" />{error}</p> : null}<p className={styles.secretNotice}><LockKeyhole aria-hidden="true" />Your secret is used only to unlock the matching backup key and is cleared immediately afterward.</p></div><footer className={styles.dialogFooter}><button type="button" className={styles.secondaryButton} onClick={onCancel} disabled={busy}>Cancel</button><button type="button" className={styles.primaryButton} onClick={onSubmit} disabled={busy || !secret.trim()}>{busy ? <LoaderCircle className={styles.spin} aria-hidden="true" /> : <KeyRound aria-hidden="true" />}{busy ? "Unlocking…" : finishingBackup ? "Finish key backup" : "Unlock history"}</button></footer></div></div>;
}

function minutesToTime(minutes: number): string {
  const safe = Math.max(0, Math.min(1439, Math.floor(minutes)));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function timeToMinutes(value: string): number {
  const [hours = "0", minutes = "0"] = value.split(":");
  return Number(hours) * 60 + Number(minutes);
}

function deviceTrustLabel(trust: EncryptionTrustState | undefined): string {
  if (!trust) return "Device trust has not been checked yet.";
  if (trust.assessment.deviceTrust === "verified") return "Verified by your encrypted account identity.";
  if (trust.assessment.deviceTrust === "unverified") return "Compare a security code with another verified device.";
  return "Device trust is being checked.";
}

function recoveryTrustLabel(trust: EncryptionTrustState | undefined): string {
  if (!trust) return "Secure recovery status has not been checked yet.";
  if (trust.assessment.keyBackup === "ready") return `${trust.assessment.backupKeyCount !== undefined ? `${trust.assessment.backupKeyCount.toLocaleString()} encrypted sessions backed up. ` : ""}The matching backup key is available on this device.`;
  if (trust.assessment.secureRecovery === "not-configured" && trust.assessment.keyBackup === "not-configured") return "Recovery has not been configured yet.";
  if (trust.assessment.secureRecovery === "locked" || trust.assessment.keyBackup === "locked") return "Recovery is configured; unlock its backup key on this device.";
  if (trust.assessment.keyBackup === "untrusted") return "The server’s key backup could not be trusted.";
  return "No encrypted key backup is active.";
}

function progressLabel(trust: EncryptionTrustState): string {
  switch (trust.progress?.step) {
    case "requesting-device": return "Requesting another verified device…";
    case "waiting-for-device": return "Waiting for the other device…";
    case "comparing-verification": return "Comparing security codes…";
    case "creating-recovery": return "Creating secure recovery…";
    case "enabling-backup": return "Enabling encrypted backup…";
    case "unlocking-storage": return "Unlocking secure storage…";
    case "restoring-keys": return "Loading encrypted message keys…";
    case "finishing": return "Finishing…";
    default: return "Securing this device…";
  }
}
