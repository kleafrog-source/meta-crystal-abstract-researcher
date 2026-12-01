"use client";

import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { cn } from "@/lib/run-inspector/cn";

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

export function CopyButton({
  text,
  getText,
  label,
  className,
  onCopied,
  title,
}: {
  text?: string;
  getText?: () => Promise<string | null>;
  label?: string;
  className?: string;
  onCopied?: (ok: boolean) => void;
  title?: string;
}) {
  const [state, setState] = useState<"idle" | "done" | "error" | "busy">("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 1600);
    return () => clearTimeout(timer);
  }, [state]);

  const handle = useCallback(async () => {
    setState("busy");
    const payload = getText ? await getText() : text ?? "";
    if (!payload) {
      setState("error");
      onCopied?.(false);
      return;
    }
    const ok = await copyText(payload);
    setState(ok ? "done" : "error");
    onCopied?.(ok);
  }, [getText, onCopied, text]);

  return (
    <button
      type="button"
      onClick={handle}
      title={title ?? label ?? "Копировать"}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-line bg-panel2/70 px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:border-line2 hover:text-fg",
        state === "done" && "border-ok/50 text-ok",
        state === "error" && "border-err/50 text-err",
        className,
      )}
    >
      {state === "done" ? <Check size={12} /> : <Copy size={12} />}
      {label ? <span>{state === "done" ? "Скопировано" : label}</span> : null}
    </button>
  );
}

export function IconButton({
  children,
  onClick,
  title,
  active,
  className,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  title: string;
  active?: boolean;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      disabled={disabled}
      className={cn(
        "inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-muted transition-colors hover:border-line hover:bg-panel2 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40",
        active && "border-line bg-panel3 text-fg",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className,
  title,
}: {
  children: React.ReactNode;
  tone?: "neutral" | "accent" | "ok" | "warn" | "err" | "violet";
  className?: string;
  title?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "border-line text-muted bg-panel2",
    accent: "border-accent/40 text-accent bg-accent/10",
    ok: "border-ok/40 text-ok bg-ok/10",
    warn: "border-warn/40 text-warn bg-warn/10",
    err: "border-err/40 text-err bg-err/10",
    violet: "border-accent2/40 text-accent2 bg-accent2/10",
  };
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium leading-4 tracking-wide",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <span
      className="inline-block animate-spin rounded-full border-2 border-line2 border-t-accent"
      style={{ width: size, height: size }}
    />
  );
}
