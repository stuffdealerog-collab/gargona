// Home dashboard and New Project sheet (DESIGN §5.3, §5.4).
//   import { Home, NewProjectSheet } from "../renderer-next/home";
//   <Home user={…} onOpened={(r) => showWorkspace(r)} onLink={(l) => route(l)} />
export { Home, type HomeProps } from "./Home";
export { NewProjectSheet, type NewProjectSheetProps, type NewProjectInit, type SheetMode } from "./NewProjectSheet";
export { HeroPrompt, type HeroPromptProps, type PromptSubmit } from "./HeroPrompt";
export { PlanChip, type HomeSection } from "./HomeChrome";
export { Poster, FormatGlyph, type PosterProps } from "./Poster";
export { ProjectCardView, ProjectCollection, sortProjects, matchProject } from "./ProjectGrid";
export { homeApi, mediaUrl, onProjectsChanged } from "./api";
export { FORMATS, formatOf, formatSpec, sizeFor, parseReference, findReferences, nameFromPrompt, projectTitle, ENGINE_UNTITLED, type FormatSpec, type Quality } from "./formats";
export { completeStep, togglePin, getHomeState, setHomeState, useHomeState, CHECKLIST, type ChecklistStep, type HomeState } from "./store";
export { defaultTemplates, defaultLearn } from "./catalog";
export { hm as homeMessages } from "./messages";
export { StyleDossier, type StyleDossierData, type StyleDossierProps, type DossierApproach, type DossierFrame } from "./StyleDossier";
export type * from "./types";
