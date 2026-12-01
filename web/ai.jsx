import { useState } from "react";
import Button from "antd-mobile/es/components/button";
import Dialog from "antd-mobile/es/components/dialog";
import { Activity, ChartNoAxesCombined, CirclePause, MessagesSquare, Repeat2 } from "lucide-react";
import {
  api,
  Box,
  Empty,
  ErrorLine,
  Field,
  href,
  LinkRow,
  Load,
  number,
  PageButtons,
  query,
  Status,
  statuses,
  Subhead,
  timestamp,
  useAction,
  useData,
  Values,
} from "./ui.jsx";
import { ModelForm } from "./groups.jsx";

export function Ai() {
  return (
    <Box className="rows">
      <LinkRow
        title="会话管理"
        note="模型、话题与暂停状态"
        icon={MessagesSquare}
        to={href("sessions")}
      />
      <LinkRow
        title="请求记录"
        note="生成与 Telegram 交付状态"
        icon={Activity}
        to={href("runs")}
      />
      <LinkRow
        title="用量分析"
        note="按日期、群组、供应商或模型比较"
        icon={ChartNoAxesCombined}
        to={href("usage")}
      />
    </Box>
  );
}
export function Filters({ initial, fields, onChange, children }) {
  const [draft, setDraft] = useState(initial);
  return (
    <form
      className="filterbox"
      onSubmit={(e) => {
        e.preventDefault();
        onChange(draft);
      }}
    >
      <div className="filters">
        {fields.map(([key, label, type, options]) => (
          <Field key={key} label={label}>
            {options
              ? (
                <select
                  value={draft[key] ?? ""}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                >
                  {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              )
              : (
                <input
                  type={type || "text"}
                  step={type === "number" ? "1" : undefined}
                  min={type === "number" && key !== "chatId" ? "0" : undefined}
                  value={draft[key] || ""}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                  placeholder="全部"
                />
              )}
          </Field>
        ))}
      </div>
      {children}
      <Button type="submit" size="small">应用筛选</Button>
    </form>
  );
}
const labels = { active: "活跃", closed: "已关闭", frozen: "冻结" };
export function Sessions({ params }) {
  const [filters, setFilters] = useState({
    chatId: params.chatId || "",
    topicId: "",
    sessionId: "",
  });
  const [offset, setOffset] = useState(0);
  const state = useData(query("sessions", { ...filters, offset }));
  return (
    <>
      <Filters
        initial={filters}
        fields={[["chatId", "群组 ID", "number"], [
          "topicId",
          "话题 ID",
          "number",
        ], ["sessionId", "会话 ID", "number"]]}
        onChange={(f) => {
          setFilters(f);
          setOffset(0);
        }}
      />
      <Load state={state}>
        {(d) => (
          <>
            <Box className="rows">
              {d.items.length
                ? d.items.map((s) => (
                  <LinkRow
                    key={s.id}
                    title={"会话 #" + s.id + " · " + (s.chatName || s.chatId)}
                    note={s.model + " · " + timestamp(s.updatedAt)}
                    to={href("session", { sessionId: s.id })}
                    extra={s.suspended && <span className="badge wait">暂停</span>}
                  />
                ))
                : <Empty />}
            </Box>
            <PageButtons path={state.path} offset={offset} data={d} update={setOffset} />
          </>
        )}
      </Load>
    </>
  );
}
function SessionControls({ s, onSaved }) {
  const state = useData(
    query("group", { chatId: s.chatId, topicId: s.topicId || 0 }),
  );
  const action = useAction();
  const [duration, setDuration] = useState("1h");
  async function suspend(value) {
    const desc = value === "off" ? "恢复" : value === "" ? "永久暂停" : "暂停 " + value;
    if (
      !await Dialog.confirm({
        title: desc + "会话 #" + s.id + "？",
        content: "将影响这个会话的所有参与者。",
        confirmText: "确认",
        cancelText: "取消",
      })
    ) return;
    const patch = await api("suspension", { body: { sessionId: s.id, duration: value } });
    onSaved(patch);
    return value === "off" ? "会话已恢复" : "暂停期限已保存";
  }
  return (
    <>
      <Box>
        <Values
          items={[
            ["群组", s.chatName || s.chatId],
            ["群组 ID", s.chatId],
            ["话题", s.topicId || 0],
            ["当前模型", s.model],
            ["供应商", s.provider],
            ["最近活动", timestamp(s.updatedAt)],
            ["会话状态", labels[s.status] || s.status],
            [
              "暂停期限",
              s.suspended ? (s.untilAt ? timestamp(s.untilAt) : "永久") : "未暂停",
            ],
          ]}
        />
      </Box>
      <Box className="rows">
        <LinkRow
          title="本会话的请求"
          icon={Activity}
          to={href("runs", { sessionId: s.id })}
        />
      </Box>
      <Subhead>暂停管理</Subhead>
      <Box>
        <Field label="暂停时长">
          <select
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          >
            {[["10m", "10 分钟"], ["1h", "1 小时"], ["1d", "1 天"], [
              "7d",
              "7 天",
            ], ["", "永久"]].map(([v, t]) => <option value={v} key={v}>{t}</option>)}
          </select>
        </Field>
        <div className="actions">
          <Button
            disabled={action.busy}
            onClick={() => action.run(() => suspend(duration))}
          >
            <CirclePause size={16} /> {s.suspended ? "更新期限" : "暂停会话"}
          </Button>
          {s.suspended && (
            <Button
              color="primary"
              disabled={action.busy}
              onClick={() => action.run(() => suspend("off"))}
            >
              恢复会话
            </Button>
          )}
        </div>
        <ErrorLine>{action.error}</ErrorLine>
      </Box>
      <Subhead>会话模型</Subhead>
      <Load state={state}>
        {(g) => (
          <Box>
            <ModelForm
              group={g}
              session={s}
              topicId={s.topicId || 0}
              onSaved={onSaved}
            />
          </Box>
        )}
      </Load>
    </>
  );
}
export function Session({ params }) {
  const id = params.sessionId;
  const valid = /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  const state = useData(valid ? query("sessions", { sessionId: id }) : null);
  if (!valid) return <Empty>请选择一个会话</Empty>;
  return (
    <Load state={state}>
      {(d) =>
        d.items.length
          ? (
            <SessionControls
              s={d.items[0]}
              onSaved={(patch) =>
                state.updateData((old) => ({
                  ...old,
                  items: old.items.map((s) => s.id === Number(id) ? { ...s, ...patch } : s),
                }))}
            />
          )
          : <Empty>找不到此会话</Empty>}
    </Load>
  );
}

export function Runs({ params }) {
  const [filters, setFilters] = useState({
    status: params.status || "",
    chatId: params.chatId || "",
    sessionId: params.sessionId || "",
    date: params.date || "",
  });
  const [offset, setOffset] = useState(0);
  const state = useData(query("runs", { ...filters, offset }));
  return (
    <>
      <Filters
        initial={filters}
        fields={[
          ["status", "请求状态", "", [
            ["", "全部"],
            ...Object.entries(statuses),
          ]],
          ["date", "日期", "date"],
          ["chatId", "群组 ID", "number"],
          ["sessionId", "会话 ID", "number"],
        ]}
        onChange={(f) => {
          setFilters(f);
          setOffset(0);
        }}
      />
      <Load state={state}>
        {(d) => (
          <>
            <Box className="rows">
              {d.items.length
                ? d.items.map((r) => (
                  <LinkRow
                    key={r.id}
                    title={"#" + r.id + " · " + r.model}
                    note={"会话 #" + r.sessionId + " · " +
                      timestamp(r.requestedAt)}
                    extra={<Status value={r.status} />}
                    to={href("run", { runId: r.id })}
                  />
                ))
                : <Empty />}
            </Box>
            <PageButtons path={state.path} offset={offset} data={d} update={setOffset} />
          </>
        )}
      </Load>
    </>
  );
}
export function Run({ params }) {
  const id = params.runId;
  const valid = /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  const state = useData(valid ? query("runs", { runId: id }) : null);
  const action = useAction();
  if (!valid) return <Empty>请选择一条请求</Empty>;
  return (
    <Load state={state}>
      {(d) => {
        const r = d.items[0];
        if (!r) return <Empty>找不到此请求</Empty>;
        return (
          <>
            <Box>
              <div className="detail-title">
                <h2>请求 #{r.id}</h2>
                <Status value={r.status} />
              </div>
              <Values
                items={[
                  ["模型", r.model],
                  ["供应商", r.provider],
                  ["群组 / 话题", r.chatId + " / " + (r.topicId || 0)],
                  ["请求消息 ID", r.requestMessageId],
                  ["发起时间", timestamp(r.requestedAt)],
                  ["完成时间", timestamp(r.completedAt)],
                  ["输入 Token", number(r.inputTokens)],
                  ["其中缓存", number(r.cachedTokens)],
                  ["输出 Token", number(r.outputTokens)],
                ]}
              />
            </Box>
            {(r.errorCode || r.errorSummary) && (
              <Box>
                <Subhead>错误摘要</Subhead>
                <ErrorLine>
                  {[r.errorCode, r.errorSummary].filter(Boolean).join(" · ")}
                </ErrorLine>
              </Box>
            )}
            <Box className="rows">
              <LinkRow
                title={"查看会话 #" + r.sessionId}
                icon={MessagesSquare}
                to={href("session", { sessionId: r.sessionId })}
              />
            </Box>
            {r.recoverable && (
              <Box>
                <Button
                  color="primary"
                  disabled={action.busy}
                  loading={action.busy}
                  onClick={() =>
                    action.run(async () => {
                      if (
                        !await Dialog.confirm({
                          title: "重新交付请求 #" + r.id + "？",
                          content: "将已生成的结果发送到原 Telegram 对话。",
                          confirmText: "发送",
                          cancelText: "取消",
                        })
                      ) return;
                      const saved = await api("redeliver", { body: { runId: r.id } });
                      state.updateData(() => saved);
                      return saved.items[0]?.status === "delivered"
                        ? "已重新交付"
                        : "交付状态已更新";
                    })}
                >
                  <Repeat2 size={16} /> 重新交付
                </Button>
                <ErrorLine>{action.error}</ErrorLine>
              </Box>
            )}
          </>
        );
      }}
    </Load>
  );
}
export function Usage() {
  const [filter, setFilter] = useState({
    groupBy: "date",
    chatId: "",
    model: "",
    provider: "",
    from: "",
    to: "",
  });
  const [offset, setOffset] = useState(0);
  const state = useData(query("usage", { ...filter, offset }));
  return (
    <>
      <Filters
        initial={filter}
        fields={[
          ["groupBy", "对比维度", "", [["date", "日期"], ["chat", "群组"], [
            "model",
            "模型",
          ], ["provider", "供应商"]]],
          ["chatId", "群组 ID", "number"],
          ["from", "开始日期", "date"],
          ["to", "结束日期", "date"],
          ["provider", "供应商"],
          ["model", "模型"],
        ]}
        onChange={(f) => {
          setFilter(f);
          setOffset(0);
        }}
      />
      <Load state={state}>
        {(d) => (
          <>
            {d.items.length
              ? d.items.map((r) => (
                <Box key={r.key}>
                  <div className="detail-title">
                    <h2>{String(r.key)}</h2>
                    <small>{number(r.requests)} 次请求</small>
                  </div>
                  <Values
                    items={[["输入 Token", number(r.inputTokens)], [
                      "其中缓存",
                      number(r.cachedTokens),
                    ], ["输出 Token", number(r.outputTokens)]]}
                  />
                </Box>
              ))
              : <Empty />}
            <PageButtons path={state.path} offset={offset} data={d} update={setOffset} />
          </>
        )}
      </Load>
    </>
  );
}
