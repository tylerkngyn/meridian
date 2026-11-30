export interface GameRun {
  readonly id: number
  readonly userId: string | undefined
}

/** Keeps late saves and repeated finish events attached to the run that created them. */
export function createRunLifecycle() {
  let sequence = 0
  let current: GameRun | null = null
  let finished = false

  return {
    begin(userId: string | undefined): GameRun {
      current = { id: ++sequence, userId }
      finished = false
      return current
    },
    current: () => current,
    isCurrent: (run: GameRun) => current === run,
    claimFinish(run: GameRun): boolean {
      if (current !== run || finished) return false
      finished = true
      return true
    },
    invalidate() {
      current = null
      finished = false
    },
  }
}
