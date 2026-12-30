/* DocumentsEditor — every document of one repository in one list: the attached ones first,
   in prompt order, then the rest. The user checks, filters and drags in a local draft, then
   saves all attached paths. An agent's list also holds the documents of its active skills,
   and it shows the total of one review. */
"use client";

import { useId, useRef, useState, type ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type Modifier,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Alert, Badge, Button, ErrorState, Icon, NoMatches } from "@devdigest/ui";
import { DocumentsNotice } from "@/app/_components/DocumentsNotice";
import { ResyncError } from "@/app/_components/ResyncError";
import {
  DOCUMENT_SOFT_CAP_TOKENS,
  SEND_NOTE_KEYS,
  type DocumentViewType,
} from "@/domains/project-context/constants";
import { useSetAgentAttachments, useSetSkillAttachments } from "@/domains/project-context/mutations";
import { useAttachments, useDocuments } from "@/domains/project-context/queries";
import {
  countReviewTokens,
  countTokens,
  filterDocuments,
  hasPathsChanged,
  listDocumentRows,
  listSkillGroups,
  listSkillsWithDocument,
  movePath,
  resolveDraft,
  toggleAttachedPath,
} from "@/domains/project-context/utils";
import type { DocumentsOwnerType } from "@/domains/project-context/types";
import { formatTokenCount } from "@/lib/format-cost";
import { useToast } from "@/lib/toast";
import type { Repo } from "@/lib/types";
import { DocumentDrawer } from "../DocumentDrawer";
import { DocumentRow } from "../DocumentRow";
import { DocumentRowsSkeleton } from "../DocumentRowsSkeleton";

interface IDocumentsEditorProps {
  repo: Repo;
  owner: DocumentsOwnerType;
  /** False while the tab is hidden. */
  isActive: boolean;
}

/** From this many rows on, the list is higher than its minimum of 200px. */
const SCROLLING_ROW_COUNT = 4;

/** A row and the gap after it, and what the list's bottom padding adds to them, in pixels. */
const ROW_PITCH = 52.5;
const LIST_END_SPACE = 14;

const restrictToVerticalAxis: Modifier = ({ transform }) => {
  return { ...transform, x: 0 };
};

export function DocumentsEditor({ repo, owner, isActive }: IDocumentsEditorProps) {
  const t = useTranslations("context");
  const toast = useToast();
  const dndId = useId();
  const documentsQuery = useDocuments(repo.id, { isShown: isActive });
  const attachmentsQuery = useAttachments(repo.id);
  const setAgentAttachments = useSetAgentAttachments(repo.id);
  const setSkillAttachments = useSetSkillAttachments(repo.id);
  // The attached paths. null = no local edits; the saved list is shown.
  const [draft, setDraft] = useState<string[] | null>(null);
  const [filterText, setFilterText] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  // Kept here, so it stays when the drawer opens another document.
  const [documentView, setDocumentView] = useState<DocumentViewType>("preview");
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const documentList = documentsQuery.data;
  const attachments = attachmentsQuery.data;
  const documents = documentList?.documents ?? [];
  const agent =
    owner.kind === "agent"
      ? attachments?.agents.find((candidate) => {
          return candidate.id === owner.id;
        })
      : undefined;
  const skill =
    owner.kind === "skill"
      ? attachments?.skills.find((candidate) => {
          return candidate.id === owner.id;
        })
      : undefined;
  const savedDocuments = (agent ?? skill)?.documents ?? [];
  const savedPaths = savedDocuments.map((document) => {
    return document.path;
  });
  const attachedPaths = draft ?? savedPaths;
  const hasChanges = draft !== null && hasPathsChanged(draft, savedPaths);

  const skillGroups = agent && attachments ? listSkillGroups(agent, attachments.skills) : [];
  const skillDocuments = skillGroups.flatMap((group) => group.documents);
  const rows = listDocumentRows(attachedPaths, documents, savedDocuments, skillDocuments);
  const visibleRows = filterDocuments(rows, filterText);
  const visibleAttachedPaths = visibleRows
    .filter((row) => {
      return row.isAttached;
    })
    .map((row) => {
      return row.path;
    });
  // With hidden rows it would be unclear where a dropped document lands.
  const isFiltering = filterText.trim() !== "";

  const totalTokens =
    owner.kind === "agent"
      ? countReviewTokens(attachedPaths, skillGroups, documents)
      : countTokens(attachedPaths, documents);
  const isOverCap = owner.kind === "agent" && totalTokens > DOCUMENT_SOFT_CAP_TOKENS;
  const sendNoteKey = owner.kind === "agent" ? SEND_NOTE_KEYS[owner.strategy] : null;

  const isReady = documentList !== undefined && attachments !== undefined;
  // A failed reload keeps the old data, so only missing data is an error.
  const hasLoadError =
    (!documentList && documentsQuery.isError) || (!attachments && attachmentsQuery.isError);
  const hasNoDocuments = isReady && documentList.documents.length === 0;
  const hasContent = rows.length > 0;
  const hasNoMatches = hasContent && visibleRows.length === 0;
  // A saved document keeps its row until the save, so a change always has rows.
  const isFooterVisible = isReady && hasContent;

  const saveMutation = owner.kind === "agent" ? setAgentAttachments : setSkillAttachments;
  const previewedDocument = documents.find((document) => {
    return document.path === previewPath;
  });

  const getAnnouncementValues = (path: UniqueIdentifier, positionPath: UniqueIdentifier) => {
    return {
      path: String(path),
      position: attachedPaths.indexOf(String(positionPath)) + 1,
      total: attachedPaths.length,
    };
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      return t("tab.drag.start", getAnnouncementValues(active.id, active.id));
    },
    onDragOver: ({ active, over }) => {
      return over ? t("tab.drag.over", getAnnouncementValues(active.id, over.id)) : undefined;
    },
    onDragEnd: ({ active, over }) => {
      return t("tab.drag.end", getAnnouncementValues(active.id, over?.id ?? active.id));
    },
    onDragCancel: ({ active }) => {
      return t("tab.drag.cancel", { path: String(active.id) });
    },
  };

  /** The skills that send the agent this document; a skill's own tab has none. */
  const listSkillNames = (path: string) => {
    if (!agent || !attachments) {
      return [];
    }

    return listSkillsWithDocument(agent, attachments.skills, path).map((candidate) => candidate.name);
  };

  const handleRetry = () => {
    void documentsQuery.refetch();
    void attachmentsQuery.refetch();
  };

  const handleFilterChange = (event: ChangeEvent<HTMLInputElement>) => {
    setFilterText(event.target.value);
  };

  const handleClearFilter = () => {
    setFilterText("");
    filterRef.current?.focus();
  };

  // While a save runs, the saved list is about to change, so even a list equal to it is a change.
  const changeDraft = (paths: string[]) => {
    const nextDraft = saveMutation.isPending ? paths : resolveDraft(paths, savedPaths);
    setDraft(nextDraft);

    // With nothing left to save, the error of the last save no longer applies.
    if (nextDraft === null) {
      saveMutation.reset();
    }
  };

  const handleToggle = (path: string, isAttached: boolean) => {
    changeDraft(toggleAttachedPath(attachedPaths, path, isAttached));
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || over.id === active.id) {
      return;
    }

    changeDraft(movePath(attachedPaths, String(active.id), String(over.id)));
  };

  const handleSave = () => {
    const paths = attachedPaths;
    const callbacks = {
      onSuccess: () => {
        // Changes made while it was saving stay unsaved.
        setDraft((currentDraft) => {
          return currentDraft && resolveDraft(currentDraft, paths);
        });
        toast.success(t("tab.savedToast"));
      },
      onError: () => {
        // The server kept the old list.
        setDraft((currentDraft) => {
          return currentDraft && resolveDraft(currentDraft, savedPaths);
        });
      },
    };

    if (owner.kind === "agent") {
      setAgentAttachments.mutate({ agentId: owner.id, paths }, callbacks);
    } else {
      setSkillAttachments.mutate({ skillId: owner.id, paths }, callbacks);
    }
  };

  const handleDiscard = () => {
    setDraft(null);
    saveMutation.reset();
  };

  const handleClosePreview = () => {
    setPreviewPath(null);
  };

  return (
    <div className="flex min-h-0 max-w-[720px] flex-1 flex-col">
      <div className="mb-2 flex flex-wrap items-center gap-2.5">
        <h2 className="text-base font-bold">{t("tab.title")}</h2>
        {isReady && hasContent && (
          <Badge color="var(--accent-text)" bg="var(--accent-bg)">
            {t("tab.attachedOfTotal", { attached: attachedPaths.length, total: rows.length })}
          </Badge>
        )}
        {/* The focus ring goes on the whole field, not on the input inside it. */}
        <div className="ml-auto flex w-[200px] items-center gap-2.5 rounded-[7px] border border-border bg-bg-surface px-3 py-[5px] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent">
          <Icon.Search size={13} className="text-text-muted" />
          <input
            ref={filterRef}
            value={filterText}
            onChange={handleFilterChange}
            placeholder={t("tab.filterPlaceholder")}
            aria-label={t("tab.filterPlaceholder")}
            className="min-w-0 flex-1 border-none bg-transparent text-[12.5px] leading-[1.2] text-text-primary outline-none"
          />
        </div>
      </div>

      <div className="mb-3.5 flex flex-col gap-2 text-[13px]">
        <p className="break-all font-semibold text-text-secondary">{t("tab.repository", { repo: repo.full_name })}</p>
        {/* An agent has nothing to say until there is something to order. */}
        {(owner.kind === "skill" || (isReady && hasContent)) && (
          <Alert variant="info">
            {owner.kind === "skill" && <p>{t("inherits")}</p>}
            {isReady && hasContent && (
              <p className="text-text-secondary">{isFiltering ? t("tab.orderHintFiltered") : t("tab.orderHint")}</p>
            )}
          </Alert>
        )}
      </div>

      {!isReady && !hasLoadError && <DocumentRowsSkeleton className="min-h-0 overflow-hidden pb-5" />}
      {!isReady && hasLoadError && <ErrorState title={t("list.loadError")} onRetry={handleRetry} />}

      {isReady && (
        <>
          {/* Also without the notice: a re-sync from it can end after documents have appeared. */}
          <div className="[&>p]:mb-2">
            <ResyncError repoId={repo.id} />
          </div>
          {hasNoDocuments && (
            <DocumentsNotice
              repoId={repo.id}
              isCloned={documentList.is_cloned}
              searchPattern={documentList.search_pattern}
            />
          )}
          <NoMatches
            isShown={hasNoMatches}
            announcement={t("list.noMatches")}
            title={t("list.noMatchesTitle", { text: filterText.trim() })}
            description={t("list.noFilterMatches")}
            clearLabel={t("list.clearFilter")}
            onClear={handleClearFilter}
            // As high as the list was: its rows, or what is free.
            className="min-h-[200px] overflow-y-auto pb-5"
            style={{ height: rows.length * ROW_PITCH + LIST_END_SPACE }}
          />
          {hasContent && !hasNoMatches && (
            <div
              // A short list is only as high as its rows; a long one keeps a minimum and scrolls.
              className={`relative flex flex-col overflow-y-auto pb-5 ${visibleRows.length < SCROLLING_ROW_COUNT ? "shrink-0" : "min-h-[200px]"}`}
            >
              <DndContext
                id={dndId}
                sensors={sensors}
                collisionDetection={closestCenter}
                modifiers={[restrictToVerticalAxis]}
                accessibility={{ announcements, screenReaderInstructions: { draggable: t("tab.drag.instructions") } }}
                onDragEnd={handleDragEnd}
              >
                <SortableContext items={visibleAttachedPaths} strategy={verticalListSortingStrategy}>
                  {/* One list, so React moves a checked row instead of rebuilding it. */}
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                    {visibleRows.map((row) => {
                      return (
                        <DocumentRow
                          key={row.path}
                          row={row}
                          canReorder={row.isAttached && !isFiltering}
                          skillNames={listSkillNames(row.path)}
                          onToggle={handleToggle}
                          onPreview={setPreviewPath}
                        />
                      );
                    })}
                  </ul>
                </SortableContext>
              </DndContext>
            </div>
          )}
        </>
      )}

      {isFooterVisible && (
        // Its bottom padding is the tab's, so it is there also when the whole tab scrolls.
        <div
          className={`flex shrink-0 flex-col gap-3 border-t border-border pt-3.5 ${owner.kind === "agent" ? "pb-7" : "pb-6"}`}
        >
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className={`mono text-[13px] font-semibold ${isOverCap ? "text-crit" : ""}`}>
                {t("tab.total", { tokens: formatTokenCount(totalTokens) })}
              </span>
              {isOverCap && (
                <Badge color="var(--crit)" bg="var(--crit-bg)" icon="AlertTriangle">
                  {t("softCap")}
                </Badge>
              )}
            </div>
            {sendNoteKey && <p className="text-xs text-text-muted">{t(sendNoteKey)}</p>}
          </div>
          {saveMutation.isError && (
            <p role="alert" className="text-[12.5px] text-crit [overflow-wrap:anywhere]">
              {t("tab.saveError", { message: saveMutation.error.message })}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button kind="primary" icon="Check" onClick={handleSave} disabled={!hasChanges || saveMutation.isPending}>
              {saveMutation.isPending ? t("tab.saving") : t("tab.save")}
            </Button>
            <Button kind="ghost" onClick={handleDiscard} disabled={!hasChanges || saveMutation.isPending}>
              {t("tab.discard")}
            </Button>
            <span role="status" className="ml-auto text-xs text-text-muted">
              {hasChanges && t("tab.unsavedChanges")}
            </span>
          </div>
        </div>
      )}

      {previewedDocument && (
        <DocumentDrawer
          repo={repo}
          document={previewedDocument}
          isAttached={attachedPaths.includes(previewedDocument.path)}
          isSaved={savedPaths.includes(previewedDocument.path)}
          onToggle={handleToggle}
          view={documentView}
          onViewChange={setDocumentView}
          onClose={handleClosePreview}
        />
      )}
    </div>
  );
}
