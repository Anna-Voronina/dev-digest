/* ImportUrlForm — the import drawer's first step for a link: the URL field, the
   Fetch button and why a link was refused (checked here, or by the server). */
"use client";

import type { FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, FormField, TextInput } from "@devdigest/ui";
import { SKILL_IMPORT_URL_MAX } from "@/domains/skills/constants";

interface IImportUrlFormProps {
  url: string;
  /** True while the server downloads and checks the file. */
  isBusy: boolean;
  /** Message key (`skills` namespace) of a check that failed before the request. */
  urlErrorKey: string | null;
  /** The server's message when it couldn't preview the link. */
  serverError: string | null;
  onUrlChange: (url: string) => void;
  onSubmit: () => void;
}

export function ImportUrlForm({ url, isBusy, urlErrorKey, serverError, onUrlChange, onSubmit }: IImportUrlFormProps) {
  const t = useTranslations("skills");
  const errorText = urlErrorKey ? t(urlErrorKey) : serverError;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit();
  };

  return (
    <form onSubmit={handleSubmit} noValidate>
      <FormField label={t("url.label")} hint={t("url.hint")}>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <TextInput
              type="url"
              value={url}
              onChange={onUrlChange}
              placeholder={t("url.placeholder")}
              aria-label={t("url.label")}
              aria-invalid={errorText !== null}
              maxLength={SKILL_IMPORT_URL_MAX}
              disabled={isBusy}
              mono
            />
          </div>
          <Button type="submit" kind="primary" icon="Link" loading={isBusy} disabled={url.trim() === ""}>
            {t("url.fetch")}
          </Button>
        </div>
        <span role="status" className="sr-only">
          {isBusy && t("url.fetching")}
        </span>
        {errorText && (
          <p role="alert" className="mt-2 text-xs text-crit">
            {errorText}
          </p>
        )}
      </FormField>
    </form>
  );
}
