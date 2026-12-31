"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/hooks/use-confirm";
import { cn } from "@/lib/utils";

type ActiveKey = {
  id: string;
  label: string | null;
  algorithm: "ecc" | "rsa";
  version: number;
  createdAt: string;
};

type Message = { type: "success" | "error"; text: string };

const rows = (count: number) => `${count} ${count === 1 ? "row" : "rows"}`;

export default function AdminKeysPage() {
  const { data: session, status } = useSession();
  const isAdmin = session?.user?.role === "admin";
  const [keys, setKeys] = useState<ActiveKey[] | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const { confirm, ConfirmDialog } = useConfirm();

  const loadKeys = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/keys", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setKeys(data.keys);
    } catch (error) {
      setMessage({
        type: "error",
        text: (error instanceof Error && error.message) || "Unable to load the keys.",
      });
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void loadKeys();
  }, [isAdmin, loadKeys]);

  if (status === "loading") return null;
  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <p className="mb-2 font-heading text-xl font-semibold text-foreground">Access denied</p>
        <p className="text-sm text-muted-foreground">Only admins can manage encryption keys.</p>
      </div>
    );
  }

  async function rotate(key: ActiveKey) {
    const confirmed = await confirm({
      title: "Rotate this key?",
      description: "Maaya makes a new key and encrypts the data again with it. This can take a minute.",
      confirmLabel: "Rotate key",
    });
    if (!confirmed) return;

    setRotatingId(key.id);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: key.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const refused = data.refused
        ? ` ${rows(data.refused)} could not be moved, because the data was changed outside Maaya.`
        : "";
      setMessage({
        type: "success",
        text: `Version ${data.version} is active. ${rows(data.moved)} encrypted again.${refused}`,
      });
    } catch (error) {
      setMessage({
        type: "error",
        text: (error instanceof Error && error.message) || "Network error. Please try again.",
      });
    } finally {
      setRotatingId(null);
      void loadKeys();
    }
  }

  return (
    <>
      <ConfirmDialog />
      <p className="font-mono text-xs tracking-widest text-accent uppercase">Admin</p>
      <h1 className="mt-2 font-heading text-3xl font-bold tracking-tight text-foreground">
        Encryption keys
      </h1>
      <p className="mt-1 mb-8 text-sm leading-relaxed text-muted-foreground">
        Shared content uses one RSA key. Each user has their own ECC key. Private keys are never
        shown here.
      </p>

      {message && (
        <p
          role="status"
          className={cn(
            "mb-4 rounded-xl border px-4 py-3 text-sm",
            message.type === "success"
              ? "border-emerald-500/20 bg-emerald-50 text-emerald-700"
              : "border-destructive/20 bg-destructive/5 text-destructive",
          )}
        >
          {message.text}
        </p>
      )}

      {keys === null ? (
        !message && <p className="text-sm text-muted-foreground">Loading keys…</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-accent/15 bg-card shadow-sm">
          {keys.map((key) => (
            <li key={key.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">
                  {key.label ?? "Unknown user"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {key.algorithm.toUpperCase()}, version {key.version}, made{" "}
                  {new Date(key.createdAt).toLocaleDateString()}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={rotatingId !== null}
                onClick={() => rotate(key)}
              >
                {rotatingId === key.id ? "Rotating…" : "Rotate"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
