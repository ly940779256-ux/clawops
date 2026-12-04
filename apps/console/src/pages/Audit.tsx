import { api, formatTime, usePolling } from "../api";
import { Card, ErrorNotice, PageHeader } from "../ui";

export function AuditPage() {
  const { data, error, loading, refresh } = usePolling(() => api.audit(200), 5000);
  return (
    <div>
      <PageHeader title="审计日志" description="检测、诊断、确认、执行、结果与规则变化" />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {loading && !data ? <p className="text-sm text-slate-400">加载中…</p> : null}
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[680px] text-left text-sm">
          <thead className="border-b border-line/70 text-xs text-slate-500">
            <tr>
              <th className="px-4 py-3">时间</th>
              <th className="px-4 py-3">实例</th>
              <th className="px-4 py-3">类型</th>
              <th className="px-4 py-3">摘要</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((entry) => (
              <tr key={entry.id} className="border-b border-line/30 last:border-0">
                <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-400">
                  {formatTime(entry.ts)}
                </td>
                <td className="px-4 py-3 font-mono text-xs text-slate-400">
                  {entry.instance_id}
                </td>
                <td className="px-4 py-3">
                  <span className="rounded bg-white/5 px-2 py-0.5 font-mono text-xs text-sky-300">
                    {entry.kind}
                  </span>
                </td>
                <td className="px-4 py-3 text-slate-200">{entry.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data?.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-400">暂无审计记录。</p>
        ) : null}
      </Card>
    </div>
  );
}
