"use client";

import { KeyboardEvent, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  ChevronDown,
  CircleHelp,
  LogOut,
  RefreshCw,
  Settings,
  Wifi,
  WifiOff,
} from "lucide-react";
import { themeOptions } from "./themes";
import { Avatar } from "./Avatar";
import { accountStatuses, accountStatusLabels, type AccountStatus } from "@/src/domain/account-status";
import { GlobalSearch } from "./GlobalSearch";
import type {
  ConnectionViewModel,
  ConversationListItemViewModel,
  ConversationViewModel,
  GlobalSearchRequest,
  GlobalSearchResponseViewModel,
  GlobalSearchResultViewModel,
  ProfileViewModel,
  ThemePreference,
} from "./types";
import styles from "./DelimaApp.module.css";

interface TopBarProps {
  brandName: string;
  connection: ConnectionViewModel;
  profile: ProfileViewModel;
  theme: ThemePreference;
  onThemeChange(theme: ThemePreference): void;
  conversations: readonly ConversationListItemViewModel[];
  activeConversation?: ConversationViewModel;
  blockedUserIds?: readonly string[];
  onOpenConversation(conversationId: string, messageId?: string): void;
  onSearch?(
    request: GlobalSearchRequest,
  ): Promise<GlobalSearchResponseViewModel>;
  onOpenSearchResult?(
    result: GlobalSearchResultViewModel,
  ): void | Promise<void>;
  onOpenSettings(): void;
  onLogout(): void | Promise<void>;
  onRetryConnection?(): void;
  onSetAccountStatus?(status: AccountStatus): void;
  onOpenHelp?(): void;
}

export function TopBar({
  brandName,
  connection,
  profile,
  theme,
  onThemeChange,
  conversations,
  activeConversation,
  blockedUserIds,
  onOpenConversation,
  onSearch,
  onOpenSearchResult,
  onOpenSettings,
  onLogout,
  onRetryConnection,
  onSetAccountStatus,
  onOpenHelp,
}: TopBarProps) {
  const profileButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [profileError, setProfileError] = useState<string>();

  useEffect(() => {
    function handleGlobalShortcut(event: globalThis.KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLocaleLowerCase() === "k"
      ) {
        setProfileOpen(false);
      }
      if (event.key === "Escape") {
        setProfileOpen((wasOpen) => {
          if (wasOpen) profileButtonRef.current?.focus();
          return false;
        });
      }
    }
    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, []);

  useEffect(() => {
    if (!profileOpen) return;
    const firstItem = menuRef.current?.querySelector<HTMLButtonElement>("[role=menuitem], [role=menuitemradio]");
    firstItem?.focus();
    function closeOnOutsidePointer(event: PointerEvent) {
      if (
        !menuRef.current?.contains(event.target as Node) &&
        !profileButtonRef.current?.contains(event.target as Node)
      ) {
        setProfileOpen(false);
      }
    }
    window.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => window.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [profileOpen]);

  function handleProfileMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(":is([role=menuitem], [role=menuitemradio]):not(:disabled)"),
    );
    if (!items.length) return;
    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = currentIndex;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = items.length - 1;
    items[nextIndex]?.focus();
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setProfileError(undefined);
    try {
      await onLogout();
      setProfileOpen(false);
    } catch {
      setProfileError("Couldn’t sign out safely. Try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  const status = connectionPresentation(connection);
  const currentStatus = connection.state === "offline" ? "offline"
    : profile.displayedStatus ?? (connection.state === "connected" ? "online" : "offline");
  const unsupportedPresence = profile.presenceProblem === "unsupported";
  const presenceRestricted = Boolean(blockedUserIds?.length);
  const presence = profile.presenceProblem ? undefined
    : currentStatus === "online" ? "available" : currentStatus === "idle" ? "away" : currentStatus;

  return (
    <header className={styles.topBar}>
      <div className={styles.topBrand} aria-label={brandName}>
        <Image className={styles.brandMark} src="/delima-orb-256.png" alt="" width={34} height={34} priority unoptimized />
        <strong>{brandName}</strong>
      </div>

      <GlobalSearch
        conversations={conversations}
        activeConversation={activeConversation}
        blockedUserIds={blockedUserIds}
        onSearch={onSearch}
        onOpenConversation={onOpenConversation}
        onOpenResult={onOpenSearchResult}
      />

      <div className={styles.topActions}>
        <div className={`${styles.connectionStatus} ${styles[`connection_${connection.state}`]}`} role="status" title={connection.message ?? status.label}>
          {status.icon}
          <span>{status.label}</span>
          {status.retryable && onRetryConnection ? (
            <button type="button" onClick={onRetryConnection} aria-label="Retry connection" title="Retry connection"><RefreshCw aria-hidden="true" /></button>
          ) : null}
        </div>
        {onOpenHelp ? (
          <button className={styles.topIconButton} type="button" onClick={onOpenHelp} aria-label="Help and diagnostics" title="Help and diagnostics">
            <CircleHelp aria-hidden="true" />
          </button>
        ) : null}
        <div className={styles.profileControl}>
          <button
            ref={profileButtonRef}
            type="button"
            className={styles.profileButton}
            aria-haspopup="menu"
            aria-expanded={profileOpen}
            aria-controls="delima-profile-menu"
            onClick={() => setProfileOpen((open) => !open)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setProfileOpen(true);
              }
            }}
          >
            <Avatar name={profile.displayName} src={profile.avatarUrl} size="small" presence={presence} />
            <ChevronDown aria-hidden="true" />
            <span className={styles.srOnly}>Open account menu</span>
          </button>
          {profileOpen ? (
            <div ref={menuRef} className={styles.profileMenu} id="delima-profile-menu" role="menu" aria-label="Account menu" onKeyDown={handleProfileMenuKeyDown}>
              <div className={styles.profileSummary}>
                <Avatar name={profile.displayName} src={profile.avatarUrl} />
                <span><strong>{profile.displayName}</strong><small>{profile.accountAddress}</small>
                  <small>{profile.presenceProblem ? "Presence unavailable" : accountStatusLabels[currentStatus]}</small>
                </span>
              </div>
              <div className={styles.menuDivider} />
              <div className={styles.profileThemes} role="group" aria-label="Theme">
                <strong>Theme</strong>
                {themeOptions.map(({ value, label, Icon, description }) => (
                  <button type="button" key={value} role="menuitemradio" aria-checked={theme === value}
                    title={description} onClick={() => onThemeChange(value)}>
                    <Icon aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
              <div className={styles.menuDivider} />
              {onSetAccountStatus && !unsupportedPresence ? accountStatuses.map((choice) => (
                <button key={choice} type="button" role="menuitemradio"
                  aria-checked={(presenceRestricted ? "offline" : profile.accountStatus ?? "online") === choice}
                  disabled={connection.isSecondaryTab || connection.state !== "connected" || presenceRestricted}
                  onClick={() => onSetAccountStatus(choice)}>
                  <span className={`${styles.statusSwatch} ${styles[`presence_${choice === "online" ? "available" : choice === "idle" ? "away" : choice}`]}`} aria-hidden="true" />
                  {accountStatusLabels[choice]}
                </button>
              )) : null}
              {presenceRestricted ? <p className={styles.profileMenuError}>Presence stays offline while your block list is in use.</p> : null}
              {unsupportedPresence ? <p className={styles.profileMenuError}>Your homeserver doesn’t support setting presence here.</p> : null}
              {profile.presenceProblem === "failed" ? <p className={styles.profileMenuError} role="alert">Couldn’t publish your status. Try again.</p> : null}
              {profileError ? <p className={styles.profileMenuError} role="alert">{profileError}</p> : null}
              <button type="button" role="menuitem" onClick={() => { setProfileOpen(false); onOpenSettings(); }}>
                <Settings aria-hidden="true" />Settings
              </button>
              <button type="button" role="menuitem" disabled={loggingOut} onClick={() => void handleLogout()}>
                <LogOut aria-hidden="true" />{loggingOut ? "Signing out…" : "Sign out"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}

function connectionPresentation(connection: ConnectionViewModel) {
  switch (connection.state) {
    case "connected":
      return { label: "Connected", icon: <Wifi aria-hidden="true" />, retryable: false };
    case "connecting":
      return { label: "Connecting…", icon: <RefreshCw className={styles.spin} aria-hidden="true" />, retryable: false };
    case "reconnecting":
      return { label: connection.retryingInSeconds ? `Retrying in ${connection.retryingInSeconds}s` : "Reconnecting…", icon: <RefreshCw className={styles.spin} aria-hidden="true" />, retryable: false };
    case "offline":
      return { label: "Offline", icon: <WifiOff aria-hidden="true" />, retryable: true };
    case "session-expired":
      return { label: "Session expired", icon: <AlertTriangle aria-hidden="true" />, retryable: false };
    default:
      return { label: "Sync problem", icon: <AlertTriangle aria-hidden="true" />, retryable: true };
  }
}
