import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GrowthDecision } from "@ai-novel/shared/types/chapterRuntime";
import { decideChapterGrowth, getChapterGrowth } from "@/api/directorNext";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";

export function CharacterGrowthPanel({ novelId, chapterId, revision }: {
  novelId: string; chapterId: string; revision: string;
}) {
  const { t } = useTranslation("directorNext");
  const client = useQueryClient();
  const key = ["director-next", "growth", novelId] as const;
  const records = useQuery({
    queryKey: [...key, chapterId, revision], queryFn: () => getChapterGrowth(novelId, chapterId), retry: false,
  });
  const save = useMutation({
    mutationFn: (decision: GrowthDecision) => decideChapterGrowth(novelId, chapterId, decision),
    onSettled: async result => {
      const refresh: Array<readonly string[]> = [key];
      if (result?.data?.approved) refresh.push(queryKeys.novels.characters(novelId), queryKeys.novels.detail(novelId),
        ["directorBookWorkspace", novelId], queryKeys.directorNext.detail(novelId), queryKeys.directorNext.summary(novelId));
      await Promise.all(refresh.map(queryKey => client.invalidateQueries({ queryKey })));
    },
  });
  if (records.isError) return (
    <div role="alert" className="text-xs text-muted-foreground">
      {t("growthFailed")} <Button size="sm" variant="ghost" onClick={() => void records.refetch()}>{t("growthRetry")}</Button>
    </div>
  );
  const rows = records.data?.data ?? [];
  if (!rows.length) return null;
  const pending = rows.filter(row => row.status === "pending").length;
  return (
    <details className="rounded-lg bg-muted/25 text-sm">
      <summary className="cursor-pointer px-3.5 py-2.5 font-medium focus-visible:outline-ring">
        {t("growthTitle")} {pending ? <span className="ml-2 text-xs text-warning">{t("growthPending", { count: pending })}</span> : null}
      </summary>
      <div className="divide-y divide-border/50 px-3.5 text-xs leading-5">
        {rows.map(row => (
          <div className="space-y-1.5 py-3" key={row.id}>
            <p className="font-medium">{row.characterName} · {t(`growth_${row.field}`)} · {t(`growth_${row.status}`, { order: row.effectiveFrom ?? "" })}</p>
            <blockquote className="bg-muted/60 px-3 py-2">
              <p>{row.quote}</p>
              {row.change ? <p className="mt-1">{row.change.supportingQuote}</p> : null}
            </blockquote>
            <p><span className="text-muted-foreground">{t("growthConsequence")} · </span>{row.consequence}</p>
            <p><span className="text-muted-foreground">{t("growthReason")} · </span>{row.reason}</p>
            <p><span className="text-muted-foreground">{t("growthBefore")} · </span>{row.before}</p>
            {row.change ? <p><span className="text-muted-foreground">{t("growthAfter")} · </span>{row.change.after}</p> : null}
            {row.status === "pending" && row.effectiveFrom && row.change ? <>
              <p className="text-muted-foreground">{t("growthScope", { order: row.effectiveFrom })}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                {(["approve", "reject"] as const).map(action =>
                  <Button key={action} size="sm" variant={action === "approve" ? "outline" : "ghost"}
                    disabled={save.isPending || records.isFetching}
                    onClick={() => save.mutate({ id: row.id, fingerprint: row.fingerprint, action })}>
                    {t(action === "approve" ? "growthApprove" : "growthReject")}
                  </Button>)}
              </div>
            </> : null}
          </div>
        ))}
        {save.isError ? <p role="alert" className="py-2 text-destructive">{save.error.message}</p> : null}
      </div>
    </details>
  );
}
