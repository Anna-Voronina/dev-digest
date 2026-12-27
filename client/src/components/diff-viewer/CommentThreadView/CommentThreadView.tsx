/* CommentThreadView — a single thread (root comment + replies) with an inline
   reply composer. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { getDraftKey, type CommentThread, type DiffCommentApi, cs } from "../comments";
import { CommentCard } from "../CommentCard";
import { InlineComposer } from "../InlineComposer";

export function CommentThreadView({
  thread,
  commenting,
  path,
}: {
  thread: CommentThread;
  commenting: DiffCommentApi;
  path: string;
}) {
  const t = useTranslations("shell");
  // A thread with an unsent reply starts with its composer open.
  const [replying, setReplying] = React.useState(() => {
    if (thread.line == null) {
      return false;
    }

    const draftKey = getDraftKey({ path, side: thread.side, line: thread.line, inReplyTo: thread.rootId });

    return commenting.drafts?.has(draftKey) ?? false;
  });

  return (
    <div style={cs.thread}>
      {thread.comments.map((c) => (
        <CommentCard key={c.id} c={c} />
      ))}
      {commenting.canComment &&
        (replying ? (
          <InlineComposer
            commenting={commenting}
            path={path}
            line={thread.line!}
            side={thread.side}
            inReplyTo={thread.rootId}
            onClose={() => setReplying(false)}
          />
        ) : (
          <div>
            <Button
              kind="ghost"
              size="sm"
              icon="CornerDownRight"
              onClick={() => setReplying(true)}
            >
              {t("diffViewer.reply")}
            </Button>
          </div>
        ))}
    </div>
  );
}
