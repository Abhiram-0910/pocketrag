import { describe, expect, it } from 'vitest'
import byokPanelSource from './ByokPanel.tsx?raw'
import { EXPERIMENTAL_PROVIDERS as WORKER_EXPERIMENTAL } from '../../worker/src/validate'

// The Worker keeps its own copy (picks the "isn't fully supported yet" copy and gates
// Discord alerts); ByokPanel's drives the "(not tested yet)" label. They must be equal. Read from source rather than exported, since exporting a
// non-component array from ByokPanel.tsx breaks Fast Refresh.
function frontendExperimentalProviders(): string[] {
  const match = byokPanelSource.match(/const EXPERIMENTAL_PROVIDERS: Provider\[\] = \[([^\]]*)\]/)
  if (!match) throw new Error('EXPERIMENTAL_PROVIDERS declaration not found in ByokPanel.tsx')
  return [...match[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1])
}

describe('EXPERIMENTAL_PROVIDERS', () => {
  it("ByokPanel.tsx's list equals worker/src/validate.ts's (v1.6: parity restored)", () => {
    const frontend = frontendExperimentalProviders()
    expect(frontend.length).toBeGreaterThan(0)
    expect([...frontend].sort()).toEqual([...WORKER_EXPERIMENTAL].sort())
  })

  it('Anthropic is verified (Phase 6): no "not tested yet" label', () => {
    expect(frontendExperimentalProviders()).not.toContain('anthropic')
  })
})
