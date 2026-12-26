/* diff-viewer — unified-diff viewer with optional inline GitHub comments and notes.
   Public surface: the DiffViewer component + the DiffCommentApi and IDiffNotes contracts. */
export { DiffViewer } from "./DiffViewer";
export type { CommentDraftsType, DiffCommentApi } from "./comments";
export type { IDiffLineMark, IDiffNote, IDiffNotes } from "./notes";
