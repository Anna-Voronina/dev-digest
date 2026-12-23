/* AddSkillMenu — the "Add skill" dropdown (Create skill / Import from file /
   Import from URL)
   plus the modal or drawer it opens. Used on the Skills list and in the
   skill editor's left column. */
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Dropdown } from "@devdigest/ui";
import type { SkillImportMethodType } from "@/domains/skills/constants";
import { CreateSkillModal } from "../CreateSkillModal";
import { ImportSkillDrawer } from "../ImportSkillDrawer";

type OpenPanelType = "create" | SkillImportMethodType | null;

export function AddSkillMenu() {
  const t = useTranslations("skills");
  const [openPanel, setOpenPanel] = useState<OpenPanelType>(null);

  const handleOpenCreate = () => {
    setOpenPanel("create");
  };

  const handleOpenFileImport = () => {
    setOpenPanel("file");
  };

  const handleOpenUrlImport = () => {
    setOpenPanel("url");
  };

  const handleClose = () => {
    setOpenPanel(null);
  };

  return (
    <>
      <Dropdown
        width={220}
        align="right"
        trigger={
          <Button kind="primary" size="sm" icon="Plus" iconRight="ChevronDown">
            {t("page.addSkill")}
          </Button>
        }
        items={[
          { label: t("page.menu.create"), icon: "Edit", onClick: handleOpenCreate },
          { label: t("page.menu.fromFile"), icon: "Upload", onClick: handleOpenFileImport },
          { label: t("page.menu.fromUrl"), icon: "Link", onClick: handleOpenUrlImport },
        ]}
      />
      {openPanel === "create" && <CreateSkillModal onClose={handleClose} />}
      {(openPanel === "file" || openPanel === "url") && (
        <ImportSkillDrawer initialMethod={openPanel} onClose={handleClose} />
      )}
    </>
  );
}
