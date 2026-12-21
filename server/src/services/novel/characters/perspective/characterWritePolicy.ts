type DynamicFields = { currentState?: string | null; currentGoal?: string | null };

/** Explicit projection: extra properties from a model or stored proposal never reach Prisma. */
export function dynamicCharacterUpdate(change: DynamicFields) {
  return {
    ...(change.currentState != null ? { currentState: change.currentState } : {}),
    ...(change.currentGoal != null ? { currentGoal: change.currentGoal } : {}),
  };
}
