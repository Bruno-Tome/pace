// What Antigravity needs of pace beyond the core's API (core/api.ts): a view beside it is bin/band.ts in a terminal
// window (the fleet is bin/fleet.ts). Pure.

import { liveOf, type PaceView } from '../../core/api.ts'

/** The arguments of a view's program for the conversation's `feed`: bin/band.ts's for the charts and the band, none for the fleet's bin/fleet.ts (core/api.ts) */
export const bandArgs = (view: Exclude<PaceView, 'plan' | 'activity'>, feed: string): string[] => liveOf(view, feed).args