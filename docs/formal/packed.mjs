import { Data } from 'effect'

export class Divergence extends Data.TaggedError('Divergence') {}

export const checkPacked = () => {
  for (const name of ['accepts', 'cacheControl', 'conditionalRequest', 'csrf', 'responseCache', 'secureHeaders']) {
    const resolved = import.meta.resolve(`@totto2727/effect-http/${name}`)
    if (
      !resolved.startsWith(new URL('./node_modules/', import.meta.url).href) ||
      !resolved.endsWith(`/dist/${name}.js`)
    ) {
      throw new Divergence({ message: 'Expected an installed archive, not a workspace self-reference', resolved })
    }
  }
}

/** Replay state through the public prefix. A failed requires is a harness scheduling constraint, not an HTTP call. */
export const reachablePrefixes = (plan, actionsPerState) => {
  const key = (state) =>
    JSON.stringify(
      Object.keys(state)
        .sort()
        .map((field) => [field, state[field]]),
    )
  const targets = new Map(plan.states.map(({ id, state }) => [key(state), id]))
  const initial = plan.states.filter(({ depth }) => depth === 0)
  if (initial.length !== 1 || targets.size !== plan.states.length)
    throw new Divergence({ message: 'Invalid state inventory' })
  const prefixes = new Map([[initial[0].id, []]])
  const edges = Map.groupBy(plan.vectors, ({ state }) => state)
  for (const { id } of plan.states.toSorted((a, b) => a.depth - b.depth)) {
    const outgoing = edges.get(id) ?? []
    if (
      !prefixes.has(id) ||
      outgoing.length !== actionsPerState ||
      new Set(outgoing.map(({ action }) => JSON.stringify(action))).size !== actionsPerState
    )
      throw new Divergence({ id, message: 'Incomplete transition inventory' })
    for (const vector of outgoing) {
      if (vector.outcome.kind === 'requires_failed') continue
      const target = targets.get(key(vector.outcome.state))
      if (vector.outcome.kind !== 'ok' || target === undefined) throw new Divergence({ vector })
      if (!prefixes.has(target)) prefixes.set(target, [...prefixes.get(id), vector])
    }
  }
  return prefixes
}
