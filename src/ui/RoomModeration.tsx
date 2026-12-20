"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ModerationMember, RoomHistoryVisibility, RoomJoinRule, RoomModerationAction, RoomModerationView, RoomPermission } from "@/src/domain/room-moderation";
import { type WatchRoomPower, memberActionDescription, memberActionLabels, useMemberModerationMenu } from "./MemberModerationMenu";
import styles from "./DelimaApp.module.css";

const permissionNames: Record<RoomPermission, string> = {
  invite: "Invite members",
  kick: "Remove members",
  ban: "Ban or unban members",
  redact: "Remove others’ messages",
  events_default: "Send messages",
};

export function RoomModeration({ load, readMember, submit, watch }: {
  load(): Promise<RoomModerationView>;
  readMember?(userId: string): Promise<ModerationMember | undefined>;
  submit(action: RoomModerationAction): Promise<void>;
  watch?: WatchRoomPower;
}) {
  const [view, setView] = useState<RoomModerationView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<RoomModerationAction>();
  const [limit, setLimit] = useState(20);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    setBusy(true);
    setError("");
    try {
      const next = await load();
      if (id === request.current) setView(next);
    } catch {
      if (id === request.current) {
        setView(undefined);
        setError("Couldn’t load room membership or permissions.");
      }
    } finally {
      if (id === request.current) setBusy(false);
    }
  }, [load]);

  useEffect(() => watch?.(() => {
    if (!request.current) return;
    setView(undefined);
    setPending(undefined);
    void refresh();
  }), [refresh, watch]);

  async function apply(action: RoomModerationAction) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await submit(action);
      setPending(undefined);
      setNotice("Room updated.");
    } catch {
      setError("The homeserver rejected that change. Check your room permissions.");
      setBusy(false);
      return;
    }
    await refresh();
  }

  const moderation = useMemberModerationMenu(readMember, async (action) => {
    await submit(action);
    setNotice("Room updated.");
    await refresh();
  }, watch);
  const search = query.trim().toLowerCase();
  const members = view?.members.filter((member) =>
    !search || member.name.toLowerCase().includes(search) || member.userId.toLowerCase().includes(search),
  ) ?? [];

  return (
    <details className={styles.moderationPanel}>
      <summary>Room moderation</summary>
      {!view ? <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void refresh()}>Load members and permissions</button> : <>
        <div className={styles.emojiFilters}>
          <input aria-label="Filter room members" type="search" placeholder="Filter by name or Matrix ID" value={query} onChange={(event) => { setQuery(event.currentTarget.value); setLimit(20); }} />
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void refresh()}>Refresh</button>
        </div>
        {view.canBan || view.members.some(({ actions }) => actions.includes("kick")) ? <label className={styles.dialogFields}>Reason for member actions
          <input value={reason} maxLength={500} onChange={(event) => setReason(event.currentTarget.value)} />
        </label> : null}
        <ul className={styles.moderationMembers}>
          {members.slice(0, limit).map((member) => (
            <li key={member.userId} tabIndex={moderation.open ? 0 : undefined}
              aria-keyshortcuts={moderation.open ? "Shift+F10" : undefined}
              onContextMenu={moderation.open ? (event) => {
                if (event.target instanceof HTMLElement && event.target.closest("input, button")) return;
                moderation.open?.(event, member.userId, member.name);
              } : undefined}
              onKeyDown={moderation.open ? (event) => {
                if (event.target === event.currentTarget && (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) {
                  moderation.open?.(event, member.userId, member.name);
                }
              } : undefined}>
              <strong>{member.name}</strong>
              <small>{member.userId} · {member.membership}{member.powerLevel !== undefined
                ? ` · Power ${Number.isFinite(member.powerLevel) ? member.powerLevel : "Creator"}` : ""}</small>
              {member.actions.length ? <div className={styles.moderationActions}>
                {member.actions.map((type) => <button key={type} type="button" disabled={busy}
                  onClick={() => setPending({ type, userId: member.userId, reason })}>{memberActionLabels[type]}</button>)}
              </div> : null}
              {member.canSetPower && view.power ? <form key={member.powerLevel} className={styles.emojiFilters} onSubmit={(event) => {
                event.preventDefault();
                const value = String(new FormData(event.currentTarget).get("power") ?? "").trim();
                setPending({ type: "power", userId: member.userId, level: value ? Number(value) : undefined });
              }}>
                <input aria-label={`Power level for ${member.name}`} name="power" type="number" step={1} max={view.power.max}
                  defaultValue={Number.isFinite(member.powerLevel) ? member.powerLevel : ""} />
                <button type="submit" disabled={busy}>Change power</button>
              </form> : null}
            </li>
          ))}
        </ul>
        {members.length > limit ? <button type="button" onClick={() => setLimit(limit + 20)}>Load more members</button> : null}
        {view.canBan && /^@[^\s:]+:[^\s]+$/u.test(query.trim()) && !members.some(({ userId }) => userId === query.trim()) ? (
          <button type="button" disabled={busy} onClick={() => setPending({ type: "ban", userId: query.trim(), reason })}>Ban this Matrix ID</button>
        ) : null}
        {pending && "userId" in pending ? <div className={styles.moderationActions}>
          <p>Confirm {pending.type === "power" ? "power change" : pending.type} for {pending.userId}?</p>
          {pending.type !== "power" && memberActionDescription(pending.type) ? <p>{memberActionDescription(pending.type)}</p> : null}
          <button type="button" disabled={busy} onClick={() => void apply(pending)}>Confirm</button>
          <button type="button" disabled={busy} onClick={() => setPending(undefined)}>Cancel</button>
        </div> : null}
        {view.name !== undefined ? <RoomSetting label="Room name" value={view.name} busy={busy} save={(value) => apply({ type: "name", value })} /> : null}
        {view.topic !== undefined ? <RoomSetting label="Room topic" value={view.topic} busy={busy} save={(value) => apply({ type: "topic", value })} /> : null}
        {view.joinRule !== undefined ? <RoomSetting label="Who can join" value={view.joinRule} busy={busy}
          options={{ invite: "Invite only", knock: "Request to join", public: "Anyone" }}
          save={(value) => apply({ type: "join-rule", value: value as RoomJoinRule })} /> : null}
        {view.history !== undefined ? <RoomSetting label="History visibility" value={view.history} busy={busy}
          options={{ joined: "Members after joining", invited: "Members after invitation", shared: "All room history for members", world_readable: "Anyone" }}
          save={(value) => apply({ type: "history", value: value as RoomHistoryVisibility })} /> : null}
        {view.power ? <details>
          <summary>Power required for room actions</summary>
          {Object.entries(view.power.permissions).map(([id, permission]) => {
            const key = id as RoomPermission;
            const name = permissionNames[key];
            return permission.canEdit ? <RoomSetting key={key} label={name} value={String(permission.level)} busy={busy} numericMax={view.power?.max}
              save={(value) => apply({ type: "permission", key, level: Number(value) })} />
              : <p key={key}>{name} · {permission.level}</p>;
          })}
        </details> : null}
      </>}
      {busy ? <p role="status">Updating room information…</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {moderation.menu}
    </details>
  );
}

function RoomSetting({ label, value, busy, save, options, numericMax }: {
  label: string;
  value: string;
  busy: boolean;
  save(value: string): Promise<void>;
  options?: Record<string, string>;
  numericMax?: number;
}) {
  return <form key={value} className={styles.dialogFields} onSubmit={(event) => {
    event.preventDefault();
    const next = String(new FormData(event.currentTarget).get("setting") ?? "");
    if (next !== value) void save(next);
  }}>
    <label>{label}
      {options ? <select name="setting" defaultValue={value}>
        {!(value in options) ? <option value={value}>{value}</option> : null}
        {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select> : <input name="setting" type={numericMax === undefined ? "text" : "number"}
        defaultValue={value} maxLength={1000} max={numericMax} required={numericMax !== undefined} />}
    </label>
    <button type="submit" className={styles.secondaryButton} disabled={busy}>Save {label.toLowerCase()}</button>
  </form>;
}
