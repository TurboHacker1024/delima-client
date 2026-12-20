import {
  type VerificationRequest,
  VerificationPhase,
  VerificationRequestEvent,
  type Verifier,
  VerifierEvent,
} from "matrix-js-sdk/lib/crypto-api/verification.js";

export class WorkspaceVerification {
  private observed?: Verifier;
  private listeners = new Set<() => void>();
  private error = false;

  constructor(private readonly request: VerificationRequest) {
    request.on(VerificationRequestEvent.Change, this.changed);
    this.changed();
  }

  private readonly changed = () => {
    const verifier = this.request.verifier;
    if (verifier && this.observed !== verifier) {
      this.detachVerifier();
      this.observed = verifier;
      verifier.on(VerifierEvent.ShowSas, this.changed);
      verifier.on(VerifierEvent.ShowReciprocateQr, this.changed);
      void verifier.verify().catch(() => { this.error = true; this.changed(); });
    }
    this.listeners.forEach((listener) => listener());
  };

  private detachVerifier() {
    this.observed?.off(VerifierEvent.ShowSas, this.changed);
    this.observed?.off(VerifierEvent.ShowReciprocateQr, this.changed);
    this.observed = undefined;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  state() {
    const phase = this.request.phase;
    return {
      ready: phase === VerificationPhase.Ready,
      complete: phase === VerificationPhase.Done,
      failed: this.error || phase === VerificationPhase.Cancelled,
      sas: this.observed?.getShowSasCallbacks()?.sas,
      confirmQr: Boolean(this.observed?.getReciprocateQrCodeCallbacks()),
    };
  }

  async showQr() {
    const data = await this.request.generateQRCode();
    if (!data) throw new Error("The other client can’t scan a verification QR code.");
    return data;
  }

  async scanQr(data: Uint8ClampedArray) {
    await this.request.scanQRCode(data);
    this.changed();
  }

  async compare() {
    await this.request.startVerification("m.sas.v1");
    this.changed();
  }

  async confirm(matches: boolean) {
    const sas = this.observed?.getShowSasCallbacks();
    if (sas) {
      if (matches) await sas.confirm();
      else sas.mismatch();
    } else {
      const qr = this.observed?.getReciprocateQrCodeCallbacks();
      if (matches) qr?.confirm();
      else qr?.cancel();
    }
  }

  dispose() {
    this.request.off(VerificationRequestEvent.Change, this.changed);
    this.detachVerifier();
    this.listeners.clear();
    if (this.request.pending) void this.request.cancel().catch(() => undefined);
  }
}
