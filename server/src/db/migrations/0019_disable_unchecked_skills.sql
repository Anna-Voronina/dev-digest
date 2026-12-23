-- Skills saved before the injection check existed start switched off until they pass it.
UPDATE "skills" SET "enabled" = false WHERE "injection_status" <> 'clean';
