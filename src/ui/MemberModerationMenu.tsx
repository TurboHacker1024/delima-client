"use client";

import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Ban, LogOut, Mic, MicOff, ShieldCheck } from "lucide-react";
import type { MemberModerationAction, ModerationMember, RoomModerationAction } from "@/src/domain/room-moderation";
import styles from "./DelimaApp.module.css";

export const memberActionLabels: Record<MemberModerationAction, string> = {
  kick: "Kick",
  ban: "Ban",
  unban: "Unban",
  mute: "Mute",
  unmute: "Unmute",
};

const icons = { kick: LogOut, ban: Ban, unban: ShieldCheck, mute: MicOff, unmute: Mic };

export function memberActionDescription(action: MemberModerationAction) {
  if (action === "mute") return "This lowers the member’s power to prevent them from posting in this room. They can still read messages.";
  if (action === "unmute") return "This restores the member to the room’s default power level.";
}

type ReadMember = (userId: string) => Promise<ModerationMember | undefined>;
type SubmitAction = (action: RoomModerationAction) => Promise<void>;
export type WatchRoomPower = (invalidate: () => void) => (() => void) | undefined;
type OpenEvent = Pick<MouseEvent<HTMLElement>, "currentTarget" | "preventDefault"> & { clientX?: number; clientY?: number };

export type OpenMemberModeration = (event: OpenEvent, userId: string, name: string) => void;

interface MenuTarget {
  id: number;
  userId: string;
  name: string;
  trigger: HTMLElement;
  x: number;
  y: number;
}

export function useMemberModerationMenu(read: ReadMember | undefined, submit: SubmitAction | undefined, watch: WatchRoomPower | undefined) {
  const [target, setTarget] = useState<MenuTarget>();
  const [notice, setNotice] = useState("");
  const nextMenuId = useRef(0);
  const open: OpenMemberModeration | undefined = read && submit ? (event, userId, name) => {
    event.preventDefault();
    const trigger = event.currentTarget;
    const box = trigger.getBoundingClientRect();
    const atPointer = Boolean(event.clientX || event.clientY);
    setTarget({
      id: ++nextMenuId.current, userId, name, trigger,
      x: atPointer ? event.clientX ?? box.left : box.left,
      y: atPointer ? event.clientY ?? box.bottom : box.bottom,
    });
    setNotice("");
  } : undefined;

  return {
    open,
    menu: <>
      {target && read && submit ? (
        <MemberModerationMenu
          key={target.id}
          target={target}
          read={read}
          submit={submit}
          watch={watch}
          onClose={() => setTarget((current) => current === target ? undefined : current)}
          onApplied={() => setNotice(`Room moderation updated for ${target.name}.`)}
        />
      ) : null}
      {notice ? <span className={styles.srOnly} role="status">{notice}</span> : null}
    </>,
  };
}

function MemberModerationMenu({ target, read, submit, watch, onClose, onApplied }: {
  target: MenuTarget;
  read: ReadMember;
  submit: SubmitAction;
  watch?: WatchRoomPower;
  onClose(): void;
  onApplied(): void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const [member, setMember] = useState<ModerationMember>();
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<MemberModerationAction>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let request = 0;
    function refresh() {
      const id = ++request;
      setMember(undefined);
      setLoading(true);
      void read(target.userId).then(
        (result) => {
          if (id !== request) return;
          setMember(result);
          setPending((action) => action && result?.actions.includes(action) ? action : undefined);
        },
        () => {
          if (id !== request) return;
          setPending(undefined);
          setError("Couldn’t check room permissions.");
        },
      ).finally(() => { if (id === request) setLoading(false); });
    }
    refresh();
    const unsubscribe = watch?.(refresh);
    return () => { request++; unsubscribe?.(); };
  }, [read, target.userId, watch]);

  useLayoutEffect(() => {
    const menu = popup.current;
    if (!menu) return;
    menu.showPopover();
    return () => { if (menu.matches(":popover-open")) menu.hidePopover(); };
  }, []);

  useEffect(() => {
    function dismissOnOutsidePress(event: PointerEvent) {
      // A context menu can open before the originating right button comes up.
      // Dismiss only on a separate primary press, never on that release.
      const menu = popup.current;
      if (event.button !== 0 || submitting.current || !menu || event.composedPath().includes(menu)) return;
      onClose();
    }
    document.addEventListener("pointerdown", dismissOnOutsidePress, true);
    return () => document.removeEventListener("pointerdown", dismissOnOutsidePress, true);
  }, [onClose]);

  useLayoutEffect(() => {
    const menu = popup.current;
    if (!menu) return;
    const place = () => {
      const { width, height } = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(target.x, window.innerWidth - width - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(target.y, window.innerHeight - height - 8))}px`;
    };
    place();
    window.addEventListener("resize", place);
    (menu.querySelector<HTMLElement>("[data-moderation-focus], [role='menuitem']") ?? menu).focus({ preventScroll: true });
    return () => window.removeEventListener("resize", place);
  }, [error, loading, member, pending, target]);

  function close(restoreFocus = false) {
    if (submitting.current) return;
    onClose();
    if (restoreFocus && popup.current) target.trigger.focus({ preventScroll: true });
  }

  async function apply(reason: string) {
    if (!pending || !member?.actions.includes(pending) || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await submit({ type: pending, userId: target.userId, reason });
      onApplied();
      submitting.current = false;
      close(true);
    } catch {
      submitting.current = false;
      setBusy(false);
      setError("Couldn’t update the room. Check your permissions and try again.");
    }
  }

  const canAct = Boolean(member?.actions.length);
  const label = pending ? `${memberActionLabels[pending]} ${target.name}?` : `Moderate ${target.name}`;

  return (
    <div ref={popup} className={styles.memberModerationMenu} popover="manual" tabIndex={-1}
      role={pending || !canAct ? "dialog" : "menu"} aria-label={label}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close(true);
          return;
        }
        if (pending || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[role='menuitem']"));
        if (!items.length) return;
        event.preventDefault();
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : (Math.max(0, current) + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[index]?.focus();
      }}>
      <div className={styles.memberModerationHeading} role={pending ? undefined : "presentation"}>
        <strong>{pending ? label : target.name}</strong>
        {!pending && member?.powerLevel !== undefined ? <small>Power level {Number.isFinite(member.powerLevel) ? member.powerLevel : "Creator"}</small> : null}
      </div>
      {loading ? <p role="status">Checking room permissions…</p> : null}
      {!loading && !error && !canAct ? <p>No moderation actions available.</p> : null}
      {pending ? (
        <form onSubmit={(event) => {
          event.preventDefault();
          void apply(String(new FormData(event.currentTarget).get("reason") ?? ""));
        }}>
          {memberActionDescription(pending) ? <p>{memberActionDescription(pending)}</p> : null}
          {pending === "kick" || pending === "ban" ? <label>Reason (optional)<input name="reason" maxLength={500} disabled={busy} /></label> : null}
          <div className={styles.memberModerationConfirm}>
            <button type="button" className={styles.secondaryButton} data-moderation-focus disabled={busy} onClick={() => close(true)}>Cancel</button>
            <button type="submit" className={styles.primaryButton} disabled={busy || loading}>{busy ? "Applying…" : `Confirm ${memberActionLabels[pending].toLowerCase()}`}</button>
          </div>
        </form>
      ) : member?.actions.map((action) => {
        const Icon = icons[action];
        return <button key={action} type="button" role="menuitem" onClick={() => setPending(action)}>
          <Icon aria-hidden="true" />{memberActionLabels[action]}
        </button>;
      })}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
