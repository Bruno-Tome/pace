// Every drawing as lines of styled segments: the band above the prompt, the status line, the charts pane, the plan's timeline, the fleet, activity and the
// full-screen window. The hooks module turns a line into Text elements, the window into a screen. One module per view under core/view/, behind a registry;
// this file keeps the one import path every host uses. Pure; times in ms.

export { VIEWS, type ViewEntry, type ViewInput } from './view/registry.ts'
export { type Seg, type Drawing, type Line, toAnsi, type Hit } from './view/shared.ts'
export { bandLines, statusRow, lineText } from './view/band.ts'
export { type PaneLayout, chartHeight, paneLines, paneLayout, fittedLayout } from './view/pane.ts'
export { type PlanLayout, planLines, planSection } from './view/plan.ts'
export { type Feed, type UiState, type BarButton, screenOf, type BarRow, type SplitParts, splitParts, screen, press, picked, click, sideBySide, pairWidth } from './view/screen.ts'
export { type AgentStatus, STATUS_LOOK, agentLine, providerLines, NO_FLEET, fleetLines } from './view/fleet.ts'
export { compactOf, activityLines, chipLines, activityScreen } from './view/activity.ts'
export { fit, runLine, stateText } from './view/rundash.ts'
