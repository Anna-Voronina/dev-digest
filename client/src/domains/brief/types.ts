/** A PR's brief generation, as the page that can start it sees it. */
export interface IBriefGeneration {
  generate: () => void;
  isGenerating: boolean;
  /** Why the latest generation failed, for the `generated_at` of the brief that the page shows. */
  getError: (shownGeneratedAt: string | null) => Error | null;
}

/** An item of the brief that the user clicked and whose file isn't among the PR's files. */
export interface IClickedItem {
  itemKey: string;
  path: string;
  /** The line of a Review focus item; null for a file of a risk. */
  line: number | null;
  /** The brief it belongs to. */
  generatedAt: string;
  /** Differs from the click before, so that screen readers are told again. */
  clickNumber: number;
}

/** What the clicked item shows under itself. */
export interface IMissingFile {
  itemKey: string;
  /** The file on GitHub; null without a known commit or repository. */
  url: string | null;
}

/** One gap on its own line: the keys of its name and its reason, and the values for both. */
export interface IGapEntry {
  nameKey: string;
  reasonKey: string;
  values: Record<string, string | number>;
}

/** One translated text: its key in the `brief` namespace and the values for it. */
export interface IGapMessage {
  key: string;
  values: Record<string, string | number>;
}
