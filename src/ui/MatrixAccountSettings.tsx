"use client";

import { useRef, useState } from "react";
import type { ContactVerification, MatrixWorkspace } from "@/src/matrix/workspace";
import styles from "./DelimaApp.module.css";

function useRequest() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function run(work: () => Promise<void>, failure: string, success = "") {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      setNotice(success);
    } catch {
      setError(failure);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return {
    busy, run,
    status: <>
      {busy ? <p role="status">Working…</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p className={styles.dialogError} role="alert">{error}</p> : null}
    </>,
  };
}

export function MatrixAccountAccess({ workspace, delegated }: { workspace: MatrixWorkspace; delegated: boolean }) {
  const infoRequest = useRequest();
  const [info, setInfo] = useState<Awaited<ReturnType<MatrixWorkspace["serverSettings"]>>>();
  if (delegated) return <p>Manage your password and contact details with your Matrix account provider.</p>;
  return <section className={styles.detailsSection} aria-label="Sign-in and contacts">
    <h3>Sign-in and contacts</h3>
    {!info ? <button type="button" className={styles.secondaryButton} disabled={infoRequest.busy} onClick={() => void infoRequest.run(
      async () => setInfo(await workspace.serverSettings()), "Couldn’t check which account changes the homeserver allows.",
    )}>Check available account controls</button> : null}
    {infoRequest.status}
    {info ? <>
      {info.canChangePassword ? <MatrixPassword workspace={workspace} /> : <p>Your homeserver disables password changes through Matrix clients.</p>}
      <MatrixContacts workspace={workspace} editable={info.canChangeContacts} />
    </> : null}
  </section>;
}

function MatrixPassword({ workspace }: { workspace: MatrixWorkspace }) {
  const request = useRequest();
  const [mismatch, setMismatch] = useState(false);
  return <details className={styles.matrixSettingGroup}>
    <summary>Change Matrix password</summary>
    <form className={styles.dialogFields} onSubmit={(event) => {
      event.preventDefault();
      if (request.busy) return;
      const form = event.currentTarget;
      const data = new FormData(form);
      const current = String(data.get("current") ?? "");
      const password = String(data.get("password") ?? "");
      if (password !== data.get("confirmed")) {
        setMismatch(true);
        return;
      }
      setMismatch(false);
      form.reset();
      void request.run(
        () => workspace.changePassword(current, password, data.has("sign-out")),
        "Couldn’t change your password. Check your current password and your homeserver’s password requirements.",
        "Matrix password changed.",
      );
    }}>
      <label>Current Matrix password<input name="current" type="password" autoComplete="current-password" required disabled={request.busy} /></label>
      <label>New Matrix password<input name="password" type="password" autoComplete="new-password" required disabled={request.busy} /></label>
      <label>Confirm new password<input name="confirmed" type="password" autoComplete="new-password" required disabled={request.busy} /></label>
      <label className={styles.matrixCheckbox}><input name="sign-out" type="checkbox" disabled={request.busy} />Sign out other Matrix sessions</label>
      <button className={styles.secondaryButton} disabled={request.busy}>Change password</button>
    </form>
    {mismatch ? <p className={styles.dialogError} role="alert">The new passwords don’t match.</p> : null}
    {request.status}
  </details>;
}

function MatrixContacts({ workspace, editable }: { workspace: MatrixWorkspace; editable: boolean }) {
  const request = useRequest();
  const [contacts, setContacts] = useState<Awaited<ReturnType<MatrixWorkspace["linkedContacts"]>>>();
  const [medium, setMedium] = useState<"email" | "msisdn">("email");
  const [verification, setVerification] = useState<ContactVerification>();
  const [codeAccepted, setCodeAccepted] = useState(false);
  const [removal, setRemoval] = useState<{ medium: string; address: string }>();
  return <details className={styles.matrixSettingGroup}>
    <summary>Linked email addresses and phone numbers</summary>
    {contacts ? <>
      {contacts.length ? (
        <ul className={styles.workspaceList}>{contacts.map((contact) => (
          <li key={JSON.stringify([contact.medium, contact.address])}>
            <div><strong>{contact.address}</strong><p>{contact.medium === "msisdn" ? "Phone" : contact.medium}</p></div>
            {editable ? <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => setRemoval(contact)}>Remove</button> : null}
          </li>
        ))}</ul>
      ) : <p>No email addresses or phone numbers linked.</p>}
      {removal ? <div className={styles.workspaceActions}>
        <p>Remove {removal.address} from this Matrix account?</p>
        <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => setRemoval(undefined)}>Cancel</button>
        <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => void request.run(async () => {
          await workspace.removeLinkedContact(removal.medium, removal.address);
          setRemoval(undefined);
          setContacts(contacts.filter((contact) => contact.medium !== removal.medium || contact.address !== removal.address));
        }, "Couldn’t remove this contact.", "Contact removed.")}>Confirm removal</button>
      </div> : null}
    </> : <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => void request.run(
      async () => setContacts(await workspace.linkedContacts()), "Couldn’t load linked contact details.",
    )}>Load linked contacts</button>}
    {!editable ? <p>Your homeserver disables changes to linked contacts.</p> : verification ? (
      <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        if (request.busy) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        const password = String(data.get("password") ?? "");
        const code = String(data.get("code") ?? "");
        form.reset();
        void request.run(async () => {
          if (medium === "msisdn" && !codeAccepted) {
            await workspace.confirmPhoneCode(verification, code);
            setCodeAccepted(true);
          }
          await workspace.finishContactVerification(verification, password);
          setVerification(undefined);
          setCodeAccepted(false);
          setContacts(undefined);
        }, "Couldn’t link this contact. Check that you’ve confirmed it and that your Matrix password is correct.", "Contact linked.");
      }}>
        {medium === "email" ? <p>Open the verification link in your email, then come back here to finish.</p> : !codeAccepted ? (
          <label>Code from SMS<input name="code" inputMode="numeric" autoComplete="one-time-code" required disabled={request.busy} /></label>
        ) : null}
        <label>Current Matrix password, if required<input name="password" type="password" autoComplete="current-password" disabled={request.busy} /></label>
        <div className={styles.workspaceActions}>
          <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => { setVerification(undefined); setCodeAccepted(false); }}>Cancel</button>
          <button className={styles.secondaryButton} disabled={request.busy}>Link contact</button>
        </div>
      </form>
    ) : (
      <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void request.run(async () => setVerification(await workspace.beginContactVerification(
          medium, String(data.get("address") ?? ""), String(data.get("country") ?? "").toUpperCase(),
        )), "Couldn’t send a verification message. Check the address or number and try again.");
      }}>
        <label>Contact type<select value={medium} disabled={request.busy} onChange={(event) => setMedium(event.currentTarget.value === "msisdn" ? "msisdn" : "email")}>
          <option value="email">Email</option><option value="msisdn">Phone</option>
        </select></label>
        {medium === "email" ? <label>Email address<input key="email" type="email" name="address" required disabled={request.busy} /></label> : <>
          <label>Country code (such as US)<input name="country" pattern="[A-Za-z]{2}" maxLength={2} required disabled={request.busy} /></label>
          <label>Phone number<input key="phone" type="tel" name="address" required disabled={request.busy} /></label>
        </>}
        <button className={styles.secondaryButton} disabled={request.busy}>Send verification</button>
      </form>
    )}
    {request.status}
  </details>;
}

export function MatrixHomeserver({ workspace }: { workspace: MatrixWorkspace }) {
  const request = useRequest();
  const [server, setServer] = useState<Awaited<ReturnType<MatrixWorkspace["serverSettings"]>>>();
  return <>
    <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => void request.run(
      async () => setServer(await workspace.serverSettings(Boolean(server))), "Couldn’t load homeserver capabilities.",
    )}>{server ? "Refresh server information" : "Load server information"}</button>
    {request.status}
    {server ? <dl className={styles.matrixServerDetails}>
      <dt>Homeserver</dt><dd>{server.url}</dd>
      <dt>Supported Matrix versions</dt><dd>{server.versions.join(", ") || "Unspecified"}</dd>
      <dt>Default room version</dt><dd>{server.roomVersions?.default ?? "Unspecified"}</dd>
      <dt>Available room versions</dt><dd>{Object.keys(server.roomVersions?.available ?? {}).join(", ") || "Unspecified"}</dd>
      <dt>Password changes</dt><dd>{server.canChangePassword ? "Allowed by homeserver" : "Disabled by homeserver"}</dd>
      <dt>Linked contact changes</dt><dd>{server.canChangeContacts ? "Allowed by homeserver" : "Disabled by homeserver"}</dd>
      <dt>Display name changes</dt><dd>{server.canChangeName ? "Allowed by homeserver" : "Disabled by homeserver"}</dd>
      <dt>Avatar changes</dt><dd>{server.canChangeAvatar ? "Allowed by homeserver" : "Disabled by homeserver"}</dd>
    </dl> : null}
  </>;
}

export function MatrixPushDestinations({ workspace }: { workspace: MatrixWorkspace }) {
  const request = useRequest();
  type Destination = Awaited<ReturnType<MatrixWorkspace["pushDestinations"]>>[number];
  const [destinations, setDestinations] = useState<Destination[]>();
  const [removing, setRemoving] = useState<Destination>();
  return <section className={styles.detailsSection} aria-label="Matrix notification destinations">
    <h3>Matrix notification destinations</h3>
    <p>Review apps and devices registered to receive push notifications for this account.</p>
    <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => void request.run(async () => {
      setRemoving(undefined);
      setDestinations(await workspace.pushDestinations());
    }, "Couldn’t load notification destinations.")}>{destinations ? "Refresh destinations" : "Load destinations"}</button>
    {destinations?.length ? <ul className={styles.workspaceList}>
      {destinations.map((destination, index) => <li key={index}>
        <div><strong>{destination.name}</strong><p>{destination.device}</p></div>
        <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => setRemoving(destination)}>Remove</button>
      </li>)}
    </ul> : destinations ? <p>No push notification destinations registered.</p> : null}
    {removing ? <div className={styles.workspaceActions}>
      <p>Stop Matrix push notifications for {removing.name}{removing.device ? ` on ${removing.device}` : ""}?</p>
      <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => setRemoving(undefined)}>Cancel</button>
      <button type="button" className={styles.secondaryButton} disabled={request.busy} onClick={() => void request.run(async () => {
        await workspace.removePushDestination(removing.appId, removing.pushKey);
        setDestinations(destinations?.filter((destination) => destination !== removing));
        setRemoving(undefined);
      }, "Couldn’t remove this notification destination.", "Notification destination removed.")}>Confirm removal</button>
    </div> : null}
    {request.status}
  </section>;
}
