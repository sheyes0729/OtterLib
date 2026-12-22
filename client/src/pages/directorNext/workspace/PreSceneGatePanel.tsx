import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, ShieldCheck } from "lucide-react";
import { getChapterPreSceneGate, resolveChapterPreSceneGate } from "@/api/directorNext";
import { queryKeys } from "@/api/queryKeys";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import type { WorkspaceCharacter } from "./model";

export function PreSceneGatePanel({ novelId, chapterId, characters }: {
  novelId: string;
  chapterId: string;
  characters: WorkspaceCharacter[];
}) {
  useUiTranslation("directorNext");
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.novels.chapterPreSceneGate(novelId, chapterId),
    queryFn: () => getChapterPreSceneGate(novelId, chapterId),
    enabled: Boolean(novelId && chapterId),
    retry: false,
  });
  const resolutionMutation = useMutation({
    mutationFn: (action: "accept_adjustment" | "keep_conflict") => resolveChapterPreSceneGate(novelId, chapterId, { action }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterPreSceneGate(novelId, chapterId) });
    },
  });

  const record = query.data?.data ?? null;
  if (!record) return null;
  const gate = record.gate;
  if (!gate) return null;
  const hasAuthorReview = gate.adjudication?.authorReviewRequired || gate.conflicts.some((item) => item.requiresAuthorReview);
  const canAcceptAdjustment = gate.adjudication?.status === "adjusted"
    && gate.adjudication.adjustments.length > 0
    && gate.adjudication.adjustments.every((item) => item.preservesFoundation);
  const characterById = new Map(characters.map((character) => [character.id, character]));

  return (
    <section className={cn(
      "app-page-enter overflow-hidden rounded-lg bg-muted/25",
      hasAuthorReview && "bg-warning/[0.08]",
    )} aria-label={uiI18n.t("preSceneGatePanelTitle", { ns: "directorNext" })}>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="flex min-w-0 items-center gap-2">
          {hasAuthorReview ? <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" /> : <ShieldCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span className="truncate font-medium">{uiI18n.t("preSceneGatePanelTitle", { ns: "directorNext" })}</span>
          <span className="text-xs text-muted-foreground">{uiI18n.t(`preSceneGateStatus_${gate.adjudication?.status ?? gate.status}`, { ns: "directorNext" })}</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>

      {open ? (
        <div className="space-y-4 border-t border-border/50 px-3.5 py-3 text-xs leading-5">
          <p className="text-muted-foreground">{gate.adjudication?.summary || gate.summary}</p>
          {gate.focus ? (
            <div className="space-y-1 bg-muted/40 px-3 py-2">
              <p className="font-medium">{uiI18n.t("focusScene", { ns: "directorNext", index: gate.focus.sceneIndex,
                title: gate.focus.title, name: gate.focus.characterName })}</p>
              <p>{uiI18n.t(`focusChoice_${gate.focus.inclination}`, { ns: "directorNext" })} · {gate.focus.action}</p>
              <p>{uiI18n.t("focusTradeoff", { ns: "directorNext", gain: gate.focus.benefit, cost: gate.focus.cost })}</p>
              <p>{uiI18n.t("focusCondition", { ns: "directorNext", condition: gate.focus.condition })}</p>
            </div>
          ) : record.observability?.focusStatus && record.observability.focusStatus !== "completed" ? (
            <p className="text-muted-foreground">{uiI18n.t(`focusSkip_${record.observability.focusStatus}`, { ns: "directorNext" })}</p>
          ) : null}
          {gate.decisions.map((decision) => {
            const character = characterById.get(decision.characterId);
            return (
              <div key={decision.characterId} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-medium text-foreground">{decision.characterName}</h3>
                  {decision.emotionalStance ? <span className="text-muted-foreground">{decision.emotionalStance}</span> : null}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Info label={uiI18n.t("preSceneGateFoundation", { ns: "directorNext" })} value={character?.moralLine || uiI18n.t("preSceneGateNoFoundation", { ns: "directorNext" })} />
                  <Info label={uiI18n.t("preSceneGateDynamicState", { ns: "directorNext" })} value={[character?.currentState, character?.currentGoal ? `${uiI18n.t("actionGoalLabel", { ns: "directorNext" })}${character.currentGoal}` : "", decision.pressure].filter(Boolean).join("；") || uiI18n.t("noStateDescription", { ns: "directorNext" })} />
                  <Info label={uiI18n.t("preSceneGateKnownFacts", { ns: "directorNext" })} value={decision.knownFacts.join("；") || uiI18n.t("preSceneGateNone", { ns: "directorNext" })} />
                  <Info label={uiI18n.t("preSceneGateBlindSpots", { ns: "directorNext" })} value={decision.blindSpots.join("；") || uiI18n.t("preSceneGateNone", { ns: "directorNext" })} />
                </div>
                <p><span className="text-muted-foreground">{uiI18n.t("preSceneGatePreferredAction", { ns: "directorNext" })}</span>{decision.preferredAction}</p>
                {decision.refusalReason ? <p><span className="text-muted-foreground">{uiI18n.t("preSceneGateRefusalReason", { ns: "directorNext" })}</span>{decision.refusalReason}</p> : null}
                {gate.adjudication?.adjustments.filter((item) => item.characterId === decision.characterId).map((item) => (
                  <p key={`${item.characterId}-${item.adjustedApproach}`} className="rounded-md bg-background/70 px-2.5 py-2"><span className="text-muted-foreground">{uiI18n.t("preSceneGateAdjudication", { ns: "directorNext" })}</span>{item.adjustedApproach} · {item.rationale}</p>
                ))}
              </div>
            );
          })}
          {hasAuthorReview ? (
            <div className="space-y-2 rounded-md bg-warning/10 px-2.5 py-2 text-warning">
              {record.resolution ? (
                <p>{uiI18n.t(record.resolution.action === "accept_adjustment" ? "preSceneGateResolutionAccepted" : "preSceneGateResolutionKept", { ns: "directorNext" })}</p>
              ) : (
                <>
                  <p>{uiI18n.t("preSceneGateAuthorReview", { ns: "directorNext" })}</p>
                  <div className="flex flex-wrap gap-2">
                    {canAcceptAdjustment ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 border-warning/40 bg-background/80 px-2.5 text-xs text-foreground"
                        disabled={resolutionMutation.isPending}
                        onClick={() => resolutionMutation.mutate("accept_adjustment")}
                      >
                        {uiI18n.t("preSceneGateAcceptAdjustment", { ns: "directorNext" })}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2.5 text-xs text-warning hover:bg-warning/10"
                      disabled={resolutionMutation.isPending}
                      onClick={() => resolutionMutation.mutate("keep_conflict")}
                    >
                      {uiI18n.t("preSceneGateKeepConflict", { ns: "directorNext" })}
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : null}
          {record.observability ? (
            <p className="text-[11px] text-muted-foreground">
              {uiI18n.t("preSceneGateObservability", {
                ns: "directorNext",
                calls: record.observability.callCount,
                tokens: record.observability.totalTokens ?? record.observability.estimatedInputTokens,
                tokenLabel: record.observability.totalTokens == null
                  ? uiI18n.t("preSceneGateEstimatedTokenLabel", { ns: "directorNext" })
                  : uiI18n.t("preSceneGateReportedTokenLabel", { ns: "directorNext" }),
                fingerprint: record.observability.contextFingerprint.slice(0, 12),
              })}
            </p>
          ) : null}
          <p className="text-[11px] text-muted-foreground">{uiI18n.t("preSceneGateReadOnlyNote", { ns: "directorNext" })}</p>
        </div>
      ) : null}
    </section>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <p><span className="text-muted-foreground">{label}</span>{value}</p>;
}
