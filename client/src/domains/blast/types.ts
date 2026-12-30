/** A message key in the `blast` namespace, with its values. */
export interface IBlastMapMessage {
  key: string;
  values?: { count: number };
}

/** The message keys in the `blast` namespace of the alert about a rebuild. */
export interface IRebuildAlertKeys {
  title: string;
  /** Absent when the title says it all. */
  text?: string;
}

/** The rebuild of a repo's index, as the card and its owner see it. */
export interface IRebuildIndex {
  rebuild: () => void;
  isRebuilding: boolean;
  /** Why the latest rebuild didn't work; null when it succeeded or is running. */
  rebuildError: Error | null;
}

/* The blast radius graph. Every id is unique across all kinds of box. */

export interface IBlastSymbolBox {
  id: string;
  name: string;
  /** Empty when the map doesn't say. */
  kind: string;
  file: string;
}

export interface IBlastCallerBox {
  id: string;
  name: string;
  file: string;
  line: number;
  isTest: boolean;
}

export interface IBlastFileBox {
  id: string;
  file: string;
  callers: IBlastCallerBox[];
}

/** An endpoint or a cron job. */
export interface IBlastTargetBox {
  id: string;
  text: string;
}

/** One way from a changed symbol to what it may affect. */
export interface IBlastPath {
  symbolId: string;
  callerId: string;
  fileId: string;
  /** Null when nothing is reached through the file. */
  targetId: string | null;
}

export interface IBlastGraph {
  symbols: IBlastSymbolBox[];
  files: IBlastFileBox[];
  endpoints: IBlastTargetBox[];
  crons: IBlastTargetBox[];
  paths: IBlastPath[];
}

export type BlastColumnKind = "symbols" | "callers" | "endpoints" | "crons";

export interface IBlastRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IBlastLink {
  id: string;
  /** The SVG path data of the line. */
  curve: string;
}

export interface IBlastGraphLayout {
  width: number;
  height: number;
  /** By box id, callers included. */
  rects: Map<string, IBlastRect>;
  links: IBlastLink[];
}

/** How a box of the graph learns whether it is faded, and reports the pointer and the focus. */
export interface IBlastBoxState {
  isFaded: (boxId: string) => boolean;
  onHover: (boxId: string | null) => void;
  onFocus: (boxId: string | null) => void;
}
