"use client";

import { useState } from "react";
import type { RoomHistoryVisibility, RoomJoinRule, RoomModerationAction, RoomModerationView, RoomPermission } from "@/src/domain/room-moderation";
import styles from "./DelimaApp.module.css";

const permissionNames: Record<RoomPermission, string> = {
  invite: "Invite members",
  kick: "Remove members",
  ban: "Ban or unban members",
  redact: "Remove others’ messages",
  events_default: "Send messages",
};

export function RoomModeration({ load, submit }: {
  load(): Promise<RoomModerationView>;
  submit(action: RoomModerationAction): Promise<void>;
}) {
  const [view, setView] = useState<RoomModerationView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState<RoomModerationAction>();
  const [limit, setLimit] = useState(20);

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      setView(await load());
    } catch {
      setError("Couldn’t load room membership or permissions.");
    } finally {
      setBusy(false);
    }
  }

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
        <label className={styles.dialogFields}>Reason for member actions
          <input value={reason} maxLength={500} onChange={(event) => setReason(event.currentTarget.value)} />
        </label>
        <ul className={styles.moderationMembers}>
          {members.slice(0, limit).map((member) => (
            <li key={member.userId}>
              <strong>{member.name}</strong>
              <small>{member.userId} · {member.membership} · Power {Number.isFinite(member.powerLevel) ? member.powerLevel : "creator"}</small>
              <div className={styles.moderationActions}>
                {member.canKick ? <button type="button" disabled={busy} onClick={() => setPending({ type: "kick", userId: member.userId, reason })}>Remove</button> : null}
                {member.canBan ? <button type="button" disabled={busy} onClick={() => setPending({ type: "ban", userId: member.userId, reason })}>Ban</button> : null}
                {member.canUnban ? <button type="button" disabled={busy} onClick={() => setPending({ type: "unban", userId: member.userId })}>Unban</button> : null}
              </div>
              {member.canSetPower ? <form className={styles.emojiFilters} onSubmit={(event) => {
                event.preventDefault();
                const value = String(new FormData(event.currentTarget).get("power") ?? "").trim();
                setPending({ type: "power", userId: member.userId, level: value ? Number(value) : undefined });
              }}>
                <input aria-label={`Power level for ${member.name}`} name="power" type="number" step={1} max={view.maxPower}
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
        {view.canSetPower ? <details>
          <summary>Power required for room actions</summary>
          {Object.entries(permissionNames).map(([key, name]) => (
            <RoomSetting key={key} label={name} value={String(view.permissions[key as RoomPermission])} busy={busy} numericMax={view.maxPower}
              save={(value) => apply({ type: "permission", key: key as RoomPermission, level: Number(value) })} />
          ))}
        </details> : null}
      </>}
      {busy ? <p role="status">Updating room information…</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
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
