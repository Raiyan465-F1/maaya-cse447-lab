"use client";

import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Setup = { key: string; uri: string };
type Reply = Partial<Setup> & { backupCodes?: string[]; error?: string };

const inGroupsOf = (size: number, text: string) =>
  text.match(new RegExp(`.{1,${size}}`, "g"))?.join(" ") ?? "";

/** Turns two-step login on (password, QR code, first code) or off (code). */
export function TwoStepSection({
  enabled,
  onChange,
}: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const asksPassword = !enabled && !setup;

  function close() {
    setOpen(false);
    setSetup(null);
    setBackupCodes(null);
    setValue("");
    setError(null);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/profile/two-step", {
        method: enabled ? "DELETE" : setup ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(asksPassword ? { password: value } : { code: value }),
      });
      const reply = (await response.json()) as Reply;
      if (!response.ok) throw new Error(reply.error);

      setValue("");
      if (enabled) {
        close();
        onChange(false);
      } else if (reply.backupCodes) {
        setSetup(null);
        setBackupCodes(reply.backupCodes);
        onChange(true);
      } else {
        setSetup(reply as Setup);
      }
    } catch (err) {
      setError((err instanceof Error && err.message) || "Network error. Please try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-6">
      <h2 className="mb-1 font-heading text-base font-semibold tracking-tight text-foreground">
        Two-step login
      </h2>
      <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
        {enabled
          ? "On. You need a code from your authenticator app each time you log in."
          : "Off. Turn it on to ask for a code from your phone after your password."}
      </p>

      {backupCodes ? (
        <div>
          <p className="mb-3 text-sm text-foreground">
            Save these backup codes. Each one logs you in once if you lose your phone. They are not
            shown again.
          </p>
          <ul className="mb-4 grid gap-x-4 gap-y-2 rounded-xl bg-muted px-4 py-3 font-mono text-sm tabular-nums sm:grid-cols-2">
            {backupCodes.map((code) => (
              <li key={code}>{inGroupsOf(4, code)}</li>
            ))}
          </ul>
          <Button className="rounded-xl" onClick={close}>
            I saved them
          </Button>
        </div>
      ) : !open ? (
        <Button variant="outline" className="rounded-xl" onClick={() => setOpen(true)}>
          {enabled ? "Turn off" : "Turn on"}
        </Button>
      ) : (
        <form onSubmit={handleSubmit}>
          {setup && (
            <div className="mb-4">
              <p className="mb-3 text-sm text-foreground">
                Scan this with your authenticator app, then enter the code it shows.
              </p>
              <div className="inline-block rounded-xl bg-white p-3">
                <QRCodeSVG value={setup.uri} size={168} title="QR code for your authenticator app" />
              </div>
              <p className="mt-3 text-xs text-muted-foreground">Can&apos;t scan it? Enter this key:</p>
              <p className="font-mono text-xs break-words text-foreground">{inGroupsOf(4, setup.key)}</p>
            </div>
          )}
          <label htmlFor="two-step-value" className="mb-1.5 block text-sm font-medium text-foreground">
            {asksPassword ? "Your password" : enabled ? "6-digit code, or a backup code" : "6-digit code"}
          </label>
          {/* The key makes a new, empty input for each step. */}
          <Input
            key={asksPassword ? "password" : "code"}
            id="two-step-value"
            type={asksPassword ? "password" : "text"}
            inputMode={asksPassword ? undefined : "numeric"}
            autoComplete={asksPassword ? "current-password" : "one-time-code"}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="h-10 max-w-xs rounded-xl"
            autoFocus
            required
          />
          {error && (
            <p role="alert" className="mt-2 text-xs font-medium text-destructive">
              {error}
            </p>
          )}
          <div className="mt-4 flex gap-2">
            <Button type="submit" className="rounded-xl" disabled={busy}>
              {busy ? "Checking…" : enabled ? "Turn off" : setup ? "Turn on" : "Continue"}
            </Button>
            <Button type="button" variant="outline" className="rounded-xl" onClick={close} disabled={busy}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
