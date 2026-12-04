import { api, usePolling } from "../api";
import { auditKindLabel, formatTime } from "../lib";
import {
  Card,
  Empty,
  ErrorNotice,
  LoadingNotice,
  PageHeader,
} from "../ui";

export function AuditPage() {
  const { data, error, refresh } = usePolling(() => api.audit(200), {
    intervalMs: 5000,
  });

  return (
    <div>
      <PageHeader
        title="审计日志"
        description="检测、诊断、确认、执行、结果与规则变化"
        action={
          data ? (
            <span className="text-xs tabular-nums text-slate-400">
              最近 {data.length} 条
            </span>
          ) : undefined
        }
      />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {!data && !error ? <LoadingNotice /> : null}
      {data && data.length === 0 ? <Empty>暂无审计记录。</Empty> : null}

      {data && data.length > 0 ? (
        <>
          <Card className="!p-0 lg:hidden">
            <ul className="divide-y divide-line/30">
              {data.map((entry) => (
                <li key={entry.id} className="min-w-0 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="rounded bg-white/5 px-2 py-0.5 font-mono text-sky-300">
                      {auditKindLabel(entry.kind)}
                    </span>
                    <span className="tabular-nums">{formatTime(entry.ts)}</span>
                  </div>
                  <p className="mt-2 break-words text-sm text-slate-200">
                    {entry.summary}
                  </p>
                  <p className="mt-1 break-all font-mono text-[11px] text-slate-400">
                    {entry.instance_id}
                  </p>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="hidden overflow-x-auto !p-0 lg:block">
            <table className="w-full min-w-[640px] text-left text-sm">
              <caption className="sr-only">审计日志，最近 {data.length} 条</caption>
              <thead className="border-b border-line/70 text-xs text-slate-400">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    时间
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    实例
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    类型
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    摘要
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.map((entry) => (
                  <tr
                    key={entry.id}
                    className="border-b border-line/30 align-top last:border-0 hover:bg-white/[0.03]"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-slate-400">
                      {formatTime(entry.ts)}
                    </td>
                    <td className="max-w-[180px] break-all px-4 py-3 font-mono text-xs text-slate-400">
                      {entry.instance_id}
                    </td>
                    <td className="px-4 py-3">
                      <span className="whitespace-nowrap rounded bg-white/5 px-2 py-0.5 font-mono text-xs text-sky-300">
                        {auditKindLabel(entry.kind)}
                      </span>
                    </td>
                    <td className="break-words px-4 py-3 text-slate-200">
                      {entry.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      ) : null}
    </div>
  );
}
