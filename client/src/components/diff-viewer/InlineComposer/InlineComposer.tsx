/* InlineComposer — shared inline comment composer (new comment or reply to a
   thread). Posts live to GitHub via the DiffCommentApi. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Textarea, Button } from "@devdigest/ui";
import { cs, getDraftKey, type DiffCommentApi } from "../comments";

export function InlineComposer({
  commenting,
  path,
  line,
  side,
  inReplyTo,
  onClose,
}: {
  commenting: DiffCommentApi;
  path: string;
  line: number;
  side: "LEFT" | "RIGHT";
  inReplyTo?: number;
  onClose: () => void;
}) {
  const t = useTranslations("shell");
  const { drafts } = commenting;
  const draftKey = getDraftKey({ path, side, line, inReplyTo });
  const [text, setText] = React.useState(() => {
    return drafts?.get(draftKey)?.text ?? "";
  });

  // The diff can be rebuilt while a post is on its way. The composer that comes back
  // closes when that post succeeds.
  React.useEffect(() => {
    let isMounted = true;

    drafts?.get(draftKey)?.posting?.then(
      () => {
        if (isMounted) {
          onClose();
        }
      },
      () => {
        // The text stays for another try.
      },
    );

    return () => {
      isMounted = false;
    };
  }, [drafts, draftKey, onClose]);

  // The store isn't state, so typing re-renders only this composer.
  const handleChange = (nextText: string) => {
    setText(nextText);

    if (nextText) {
      drafts?.set(draftKey, { ...drafts.get(draftKey), text: nextText });
    } else {
      drafts?.delete(draftKey);
    }
  };

  const handleClose = () => {
    drafts?.delete(draftKey);
    onClose();
  };

  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    try {
      const posting = commenting.onSubmit({
        path,
        line,
        side,
        body,
        ...(inReplyTo != null ? { in_reply_to: inReplyTo } : {}),
      });
      drafts?.set(draftKey, { text, posting });
      await posting;
      setText("");
      handleClose();
    } catch {
      /* error toast is raised by the caller; keep the draft open */
    }
  };
  return (
    <div
      style={cs.thread}
      onKeyDown={(e) => {
        if (e.key === "Escape") handleClose();
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void submit();
      }}
    >
      <Textarea
        value={text}
        onChange={handleChange}
        rows={3}
        placeholder={t("diffViewer.commentPlaceholder")}
      />
      <div style={cs.composerActions}>
        <Button
          kind="primary"
          size="sm"
          icon="MessageSquare"
          loading={commenting.posting}
          disabled={commenting.posting || !text.trim()}
          onClick={() => void submit()}
        >
          {t("diffViewer.post")}
        </Button>
        <Button kind="ghost" size="sm" onClick={handleClose} disabled={commenting.posting}>
          {t("diffViewer.cancel")}
        </Button>
        <span style={cs.hint}>{t("diffViewer.postedToGitHub")}</span>
      </div>
    </div>
  );
}
