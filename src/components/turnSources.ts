import { useEffect, useState } from 'react'
import { getChunksByIds, type ChunkRecord } from '../lib/db'
import type { TurnRecord } from '../lib/historyDb'
import type { ScoredChunk } from '../lib/retrieval'
import { resolveUnits, type UnitContext } from '../lib/units'

export interface LoadedSources {
  chunks: ScoredChunk<ChunkRecord>[]
  // False when a cited chunk was deleted since (its document was removed).
  complete: boolean
  units: UnitContext | null
}

/**
 * v1.9: a turn's passages and units, rebuilt from its stored citations (each with the unit it
 * stood for) — what its crops, figures and Sources are drawn from. Loaded only while `enabled`
 * (the turn is near the screen, or its sources are open); `given` (the leaf's live ranking)
 * skips the database read.
 */
export function useTurnSources(
  turn: TurnRecord | null,
  enabled: boolean,
  given?: { chunks: ScoredChunk<ChunkRecord>[]; complete: boolean; units: UnitContext | null } | null,
): LoadedSources | null {
  const [state, setState] = useState<{ turnId: string; value: LoadedSources } | null>(null)
  const turnId = turn?.id ?? null
  const citations = turn?.citations
  const skip = !enabled || given != null || turnId === null || state?.turnId === turnId
  useEffect(() => {
    if (skip || !citations || turnId === null) return
    let cancelled = false
    const sorted = [...citations].sort((a, b) => a.rank - b.rank)
    getChunksByIds(sorted.map((c) => c.chunkId))
      .then(async (found) => {
        const byId = new Map(found.map((chunk) => [chunk.id, chunk]))
        const chunks = sorted.flatMap((c) => {
          const chunk = byId.get(c.chunkId)
          return chunk ? [{ chunk: c.unitId ? { ...chunk, unitId: c.unitId } : chunk, score: c.score }] : []
        })
        const units = chunks.length > 0 ? await resolveUnits(chunks).catch(() => null) : null
        if (!cancelled) setState({ turnId, value: { chunks, complete: chunks.length === sorted.length, units } })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [skip, citations, turnId])
  if (given) return given
  return state?.turnId === turnId ? state.value : null
}
