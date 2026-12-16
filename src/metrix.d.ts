export type OpenMode = "flyout" | "dialog" | "window" | "fullscreen";

export interface MetrixEnv {
  id?: string;
  title?: string;
  reason?: string;
  openMode?: OpenMode;
  inputs?: Record<string, unknown>;
}

export interface MetrixEventPayload {
  type?: string;
  id?: string;
  tag?: string;
}

declare global {
  const $metrix: {
    readonly platform?: string;
    readonly timeZone?: string;
    secret(name: string): string | undefined;
    invalidate(): void;
    openURL(url: string): void;
    togglePanel(): void;
    outputs?(): { notch?: string };
    panel?: {
      open(): Promise<unknown>;
    };
    notch?: {
      setState?(state: "expanded" | "collapsed", opts?: { durationMs?: number }): Promise<unknown>;
    };
    settings?: {
      open?(opts?: { section?: string }): Promise<unknown> | void;
    };
    caniuse?(name: string): Promise<boolean>;
    system?(command: "app.locale"): Promise<string>;
  };
}
