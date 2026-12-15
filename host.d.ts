declare module "@infinitary/contracts" {
  export type PanelTaskMove = string;

  export type PanelTaskRow = {
    id: string;
    key: string;
    projectId: string;
    title: string;
    status: "open" | "active" | "done" | "dropped";
    updatedAt: number;
    createdAt: number;
    repo: { name: string; branch: string } | null;
    tags?: { id: string; name: string }[];
    waitingCardId: string | null;
  };

  export type PanelProject = {
    id: string;
    name: string;
    repo: { name: string } | null;
  };

  export type PanelTaskBoard = {
    projects: PanelProject[];
    tasks: PanelTaskRow[];
  };

  export type PanelForgeChange = {
    host: string;
    project: string;
    number: number;
    label?: string;
    title: string;
    url: string;
    draft: boolean;
    checks: "passed" | "failed" | "pending" | "none";
    updatedAt: string | null;
  };

  export type PanelForgeChanges = {
    signedIn: boolean;
    reachable: boolean;
    changes: PanelForgeChange[];
  };

  export type StoreValue =
    | null
    | boolean
    | number
    | string
    | StoreValue[]
    | { [key: string]: StoreValue };

  export type PanelStore = {
    get: (key: string) => Promise<StoreValue | undefined>;
    set: (key: string, value: StoreValue) => Promise<void>;
    delete: (key: string) => Promise<void>;
    list: (prefix?: string) => Promise<{ key: string; value: StoreValue; updatedAt: number }[]>;
    subscribe: (listener: (key: string) => void) => () => void;
  };

  export type PanelIntegrationAnswer = { text: string; refused?: "refused" | "invalid" };

  export type PanelIntegrations = {
    list: () => Promise<Record<string, unknown>[]>;
    show: (name: string) => Promise<Record<string, unknown> | PanelIntegrationAnswer>;
    call: (name: string, action: string, input?: unknown) => Promise<PanelIntegrationAnswer>;
    on: (name: string, event: string, listener: (items: { id: string; summary: string }[]) => void) => () => void;
  };

  export type PanelPoint = {
    openTask: (taskId: string) => Promise<boolean>;
    showCard: (cardId: string) => Promise<boolean>;
  };

  export type PanelView = {
    shownTaskId: string | null;
  };

  export type PanelAsks = {
    subscribe: (listener: (button: string) => void) => () => void;
  };

  export type PanelRail = {
    collapsed: boolean;
    summarize: (parts: { text: string; strong?: boolean }[] | null) => void;
    show: (shown: boolean, why?: string) => void;
    refuse: (command: string, why: string | null) => void;
  };

  export type PanelReads = {
    subscribe: {
      (name: "tasks.board", listener: (value: PanelTaskBoard) => void): () => void;
      (name: "forge.changes", listener: (value: PanelForgeChanges) => void): () => void;
    };
  };

  export type PanelProps = {
    reads: PanelReads;
    rail?: PanelRail;
    point: PanelPoint;
    asks: PanelAsks;
    view: PanelView;
    store: PanelStore;
    integrations: PanelIntegrations;
  };
}

declare module "@infinitary/ui" {
  import type {
    ButtonHTMLAttributes,
    CSSProperties,
    FocusEvent,
    InputHTMLAttributes,
    KeyboardEvent,
    PointerEvent,
    ReactNode,
  } from "react";

  export function MicroLabel(props: { children?: ReactNode; count?: number | string }): ReactNode;
  export function Empty(props: { children?: ReactNode }): ReactNode;
  export function Row(props: {
    title: string;
    tone?: "ok" | "ring" | "warn" | "danger" | "idle" | "busy" | "captain";
    toneLabel?: string;
    word?: string;
    trailing?: ReactNode;
    selected?: boolean;
    rest?: string;
    ariaLabel?: string;
    onClick?: () => void;
    style?: CSSProperties;
  }): ReactNode;
  export function Button(
    props: ButtonHTMLAttributes<HTMLButtonElement> & {
      variant?: "primary" | "secondary" | "ghost" | "danger";
      size?: "sm" | "md" | "lg";
      off?: boolean;
      note?: string;
      children?: ReactNode;
    },
  ): ReactNode;
  export function IconButton(
    props: ButtonHTMLAttributes<HTMLButtonElement> & {
      label: string;
      children?: ReactNode;
    },
  ): ReactNode;
  export function Input(
    props: Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
      mono?: boolean;
      size?: "md" | "lg";
      onSend?: () => void;
    },
  ): ReactNode;
  /** The app's label on rest, the pointer's or the keyboard's: spread on the element the words describe. */
  export function useRestLabel(
    words: string | undefined,
    options?: { keys?: string; fact?: boolean },
  ): {
    ref: (node: HTMLElement | null) => void;
    onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
    onPointerLeave: (event: PointerEvent<HTMLElement>) => void;
    onFocus: (event: FocusEvent<HTMLElement>) => void;
    onBlur: (event: FocusEvent<HTMLElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  };
  export function Switch(props: {
    checked?: boolean;
    onChange?: (checked: boolean) => void;
    label?: string;
    disabled?: boolean;
    off?: boolean;
    note?: string;
  }): ReactNode;
}
