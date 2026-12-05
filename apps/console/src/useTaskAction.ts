import { useCallback, useEffect, useRef, useState } from "react";
import type { RepairTask } from "@clawops/contract";
import { api } from "./api";
import { useI18n } from "./i18n";

export type TaskActionKind = "confirm" | "reject";

export function useTaskAction(
  taskId: string,
  onUpdated: (task: RepairTask) => void,
  refresh: () => void,
) {
  const { t } = useI18n();
  const [pending, setPending] = useState<TaskActionKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const taskIdRef = useRef(taskId);
  taskIdRef.current = taskId;
  const previousTaskIdRef = useRef(taskId);

  useEffect(() => {
    if (previousTaskIdRef.current === taskId) return;
    previousTaskIdRef.current = taskId;
    pendingRef.current = false;
    setPending(null);
    setError(null);
  }, [taskId]);

  const act = useCallback(
    async (kind: TaskActionKind) => {
      if (pendingRef.current) return;
      pendingRef.current = true;
      const requestedTaskId = taskIdRef.current;
      setPending(kind);
      setError(null);
      try {
        const task =
          kind === "confirm"
            ? await api.confirm(requestedTaskId)
            : await api.reject(requestedTaskId);
        if (taskIdRef.current !== requestedTaskId) return;
        onUpdated(task);
      } catch (caught) {
        if (taskIdRef.current !== requestedTaskId) return;
        setError(
          caught instanceof Error
            ? caught.message
            : t("操作失败，请重试", "Action failed. Try again."),
        );
        refresh();
      } finally {
        if (taskIdRef.current === requestedTaskId) {
          pendingRef.current = false;
          setPending(null);
        }
      }
    },
    [onUpdated, refresh, t],
  );

  const clearError = useCallback(() => setError(null), []);

  return { pending, error, act, clearError };
}
