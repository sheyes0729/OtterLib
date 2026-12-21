import type { CharacterFoundation, CharacterPerspective } from "@ai-novel/shared/types/chapterRuntime";
import type { CanonicalStateSnapshot } from "@ai-novel/shared/types/canonicalState";
export { dynamicCharacterUpdate } from "./characterWritePolicy";
export { participantSourceFingerprint, participantSourcesMatch } from "./sourceFingerprint";
export { characterInformation, readVerifiedSnapshotBefore, snapshotMatches, snapshotVersion } from "./snapshot";

type ChapterState = CanonicalStateSnapshot["characters"][number];
type Information = CharacterPerspective["knowledge"]["information"];

// Project only fields owned by the dossier. Never spread an ORM row into a prompt.
function foundation(row: CharacterFoundation): CharacterFoundation {
  const { personality, background, outerGoal, innerNeed, fear, wound, moralLine, misbelief } = row;
  return { personality, background, outerGoal, innerNeed, fear, wound, moralLine, misbelief };
}

export function buildCharacterPerspective(
  character: CharacterFoundation & { id: string },
  state: ChapterState | undefined,
  mind: CharacterPerspective["mind"],
  information: Information,
): CharacterPerspective {
  if ((state && state.characterId !== character.id) || (mind && mind.characterId !== character.id)) {
    throw new Error("Character perspective source does not match its owner");
  }
  return {
    foundation: foundation(character),
    emotion: state?.emotion,
    pressure: state?.currentPressure,
    mind,
    knowledge: {
      knownFacts: state?.knownFacts ?? [],
      misbeliefs: state?.misbeliefs ?? [],
      information: information.filter(item => item.holderType === "character" && item.holderRefId === character.id),
    },
  };
}
