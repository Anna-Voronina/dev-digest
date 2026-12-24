/* ImportSkillDrawer — import a skill from a .md file, a .zip with SKILL.md, or a
   link to a .md file. Pick a file or fetch a link → the server extracts the skill and
   checks it for prompt injection (saves nothing) → the user reads
   and edits the preview → "Import skill" saves it, disabled. Scripts and other
   archive entries are listed as skipped; they are never run or stored.
   The drawer owns the step, the values and the requests; ImportFilePicker and
   ImportUrlForm render the first step, ImportPreview the second. */
"use client";

import { useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Drawer, Tabs, type IconName } from "@devdigest/ui";
import type { CreateSkillInput, SkillImportPreview } from "@devdigest/shared";
import { SKILL_IMPORT_MAX_BYTES, SKILL_IMPORT_METHODS, type SkillImportMethodType } from "@/domains/skills/constants";
import { useCreateSkill, usePreviewSkillImport, usePreviewSkillUrlImport } from "@/domains/skills/mutations";
import { skillFormSchema, type SkillFormValues } from "@/domains/skills/schemas";
import {
  encodeBase64,
  getSkillFormErrorKeys,
  hasImportableExtension,
  isImportableUrl,
} from "@/domains/skills/utils";
import { useToast } from "@/lib/toast";
import { ImportFilePicker } from "./_components/ImportFilePicker";
import { ImportPreview } from "./_components/ImportPreview";
import { ImportUrlForm } from "./_components/ImportUrlForm";

const METHOD_ICONS: Record<SkillImportMethodType, IconName> = {
  file: "Upload",
  url: "Link",
};

const METHOD_SOURCES: Record<SkillImportMethodType, CreateSkillInput["source"]> = {
  file: "imported_file",
  url: "imported_url",
};

interface IImportedSkill {
  /** The file name or the link it came from. */
  origin: string;
  method: SkillImportMethodType;
  preview: SkillImportPreview;
}

interface IImportSkillDrawerProps {
  /** The tab the drawer opens on. */
  initialMethod?: SkillImportMethodType;
  onClose: () => void;
}

/** Reads a picked file's bytes (FileReader, so it also works where Blob.arrayBuffer is missing). */
function readFileBytes(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      if (reader.result === null || typeof reader.result === "string") {
        reject(new Error("Unexpected file reader result"));

        return;
      }

      resolve(reader.result);
    };
    reader.onerror = () => {
      reject(reader.error);
    };
    reader.readAsArrayBuffer(file);
  });
}

export function ImportSkillDrawer({ initialMethod = "file", onClose }: IImportSkillDrawerProps) {
  const t = useTranslations("skills");
  const router = useRouter();
  const toast = useToast();
  const previewImport = usePreviewSkillImport();
  const previewUrlImport = usePreviewSkillUrlImport();
  const createSkill = useCreateSkill();
  const [method, setMethod] = useState<SkillImportMethodType>(initialMethod);
  const [importedSkill, setImportedSkill] = useState<IImportedSkill | null>(null);
  const [url, setUrl] = useState("");
  const [urlErrorKey, setUrlErrorKey] = useState<string | null>(null);
  const [values, setValues] = useState<SkillFormValues | null>(null);
  const [pickErrorKey, setPickErrorKey] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);

  const errorKeys = isSubmitted && values ? getSkillFormErrorKeys(values) : {};
  const serverError = previewImport.error instanceof Error ? previewImport.error.message : null;
  const urlServerError = previewUrlImport.error instanceof Error ? previewUrlImport.error.message : null;
  const isBusy = isReading || previewImport.isPending || previewUrlImport.isPending;

  const methodTabs = SKILL_IMPORT_METHODS.map((importMethod) => {
    return { key: importMethod, label: t(`drawer.tabs.${importMethod}`), icon: METHOD_ICONS[importMethod] };
  });

  const showPreview = (imported: IImportedSkill) => {
    const { preview } = imported;

    setImportedSkill(imported);
    setValues({ name: preview.name, description: preview.description, type: preview.type, body: preview.body });
    setIsSubmitted(false);
  };

  const handleMethodChange = (tabKey: string) => {
    const nextMethod = SKILL_IMPORT_METHODS.find((importMethod) => {
      return importMethod === tabKey;
    });

    // Switching while a preview is on its way would open it under the other tab.
    if (!nextMethod || isBusy) {
      return;
    }

    setMethod(nextMethod);
  };

  const handleUrlChange = (nextUrl: string) => {
    setUrl(nextUrl);
    setUrlErrorKey(null);
    previewUrlImport.reset();
  };

  const handleFetchUrl = () => {
    const link = url.trim();

    if (!link || isBusy) {
      return;
    }

    if (!isImportableUrl(link)) {
      setUrlErrorKey("url.invalid");

      return;
    }

    previewUrlImport.mutate(
      { url: link },
      {
        onSuccess: (preview) => {
          showPreview({ origin: link, method: "url", preview });
        },
      },
    );
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    setPickErrorKey(null);
    previewImport.reset();

    if (!hasImportableExtension(file.name)) {
      setPickErrorKey("import.errors.wrongType");

      return;
    }

    if (file.size > SKILL_IMPORT_MAX_BYTES) {
      setPickErrorKey("import.errors.tooLarge");

      return;
    }

    setIsReading(true);
    let contentBase64: string;

    try {
      contentBase64 = encodeBase64(await readFileBytes(file));
    } catch {
      setPickErrorKey("import.errors.readFailed");

      return;
    } finally {
      setIsReading(false);
    }

    previewImport.mutate(
      { filename: file.name, content_base64: contentBase64 },
      {
        onSuccess: (preview) => {
          showPreview({ origin: file.name, method: "file", preview });
        },
      },
    );
  };

  const handleChange = (patch: Partial<SkillFormValues>) => {
    setValues((currentValues) => {
      if (!currentValues) {
        return currentValues;
      }

      return { ...currentValues, ...patch };
    });
  };

  const handleBack = () => {
    setImportedSkill(null);
    setValues(null);
    setPickErrorKey(null);
    previewImport.reset();
    previewUrlImport.reset();
  };

  const handleConfirm = () => {
    setIsSubmitted(true);
    const result = skillFormSchema.safeParse(values);

    if (!result.success || !importedSkill) {
      return;
    }

    createSkill.mutate(
      { ...result.data, source: METHOD_SOURCES[importedSkill.method], enabled: false },
      {
        onSuccess: (skill) => {
          toast.success(t("import.importedToast", { name: skill.name }));
          onClose();
          router.push(`/skills/${skill.id}?tab=preview`);
        },
      },
    );
  };

  const pickFooter = (
    <div className="flex justify-end">
      <Button kind="ghost" onClick={onClose}>
        {t("import.cancel")}
      </Button>
    </div>
  );

  const previewFooter = (
    <div className="flex items-center gap-2.5">
      <Button kind="ghost" icon="ChevronLeft" onClick={handleBack} disabled={createSkill.isPending}>
        {t("import.back")}
      </Button>
      <div className="ml-auto flex gap-2.5">
        <Button kind="ghost" onClick={onClose}>
          {t("import.cancel")}
        </Button>
        <Button kind="primary" icon="Upload" onClick={handleConfirm} disabled={createSkill.isPending}>
          {createSkill.isPending ? t("import.importing") : t("import.confirm")}
        </Button>
      </div>
    </div>
  );

  return (
    <Drawer
      width={760}
      title={t("import.title")}
      subtitle={t("import.subtitle")}
      onClose={onClose}
      footer={importedSkill ? previewFooter : pickFooter}
    >
      {importedSkill && values ? (
        <ImportPreview
          origin={importedSkill.origin}
          injectionCheck={importedSkill.preview.injection_check}
          values={values}
          errorKeys={errorKeys}
          skippedFiles={importedSkill.preview.skipped_files}
          warnings={importedSkill.preview.warnings}
          onChange={handleChange}
        />
      ) : (
        <div className="flex flex-col gap-5">
          <Tabs tabs={methodTabs} value={method} onChange={handleMethodChange} pad="0" />
          {method === "file" ? (
            <ImportFilePicker
              isBusy={isBusy}
              pickErrorKey={pickErrorKey}
              serverError={serverError}
              onFileChange={handleFileChange}
            />
          ) : (
            <ImportUrlForm
              url={url}
              isBusy={isBusy}
              urlErrorKey={urlErrorKey}
              serverError={urlServerError}
              onUrlChange={handleUrlChange}
              onSubmit={handleFetchUrl}
            />
          )}
        </div>
      )}
    </Drawer>
  );
}
