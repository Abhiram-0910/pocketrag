import { createContext, type RefObject } from 'react'

/** The thread's scroll container: turns measure "near the screen" against it (v1.9). */
export const ScrollRootContext = createContext<RefObject<HTMLDivElement | null> | null>(null)
