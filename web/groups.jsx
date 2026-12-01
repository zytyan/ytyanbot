import { useEffect, useRef, useState } from "react";
import Button from "antd-mobile/es/components/button";
import Dialog from "antd-mobile/es/components/dialog";
import Switch from "antd-mobile/es/components/switch";
import { ChartColumn, MessagesSquare, UsersRound } from "lucide-react";
import {
  api,
  Box,
  Chart,
  Empty,
  ErrorLine,
  Field,
  href,
  LinkRow,
  Load,
  number,
  PageButtons,
  query,
  Subhead,
  useAction,
  useData,
  Values,
} from "./ui.jsx";
import { avatarKey, cachedAvatar, loadAvatar } from "./group-avatars.js";

function GroupAvatar({ group }) {
  const frame = useRef(null);
  const key = avatarKey(group.id);
  const [loaded, setLoaded] = useState(null);
  const src = group.hasAvatar ? (loaded?.key === key ? loaded.src : cachedAvatar(key)) : "";
  useEffect(() => {
    if (!group.hasAvatar || src) return;
    let mounted = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      loadAvatar(key, group.id).then((src) => {
        if (mounted) setLoaded({ key, src });
      }).catch(() => {});
    }, { rootMargin: "120px" });
    observer.observe(frame.current);
    return () => {
      mounted = false;
      observer.disconnect();
    };
  }, [key, group.id, group.hasAvatar, src]);
  const initial = group.name === String(group.id) ? "" : Array.from(group.name.trim())[0];
  return (
    <span className="group-avatar" aria-hidden="true" ref={frame}>
      {src ? <img src={src} alt="" /> : initial || <UsersRound size={20} />}
    </span>
  );
}
export function Groups() {
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [aiOnly, setAiOnly] = useState(false);
  const state = useData(query("groups", { q, offset, ai: aiOnly ? "1" : undefined }));
  return (
    <>
      <Field label="查找群组">
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
          placeholder="群名或 Telegram ID"
        />
      </Field>
      <div className="group-list-options">
        <span>按昨日发言量排序</span>
        <label>
          仅看 AI 群{" "}
          <Switch
            aria-label="仅看 AI 群"
            checked={aiOnly}
            onChange={(value) => {
              setAiOnly(value);
              setOffset(0);
            }}
          />
        </label>
      </div>
      <Load state={state}>
        {(data) => (
          <>
            <Box className="rows">
              {data.items.length
                ? data.items.map((g) => (
                  <LinkRow
                    leading={<GroupAvatar group={g} />}
                    key={g.id}
                    title={g.name === String(g.id) ? "群名暂不可用" : g.name}
                    note={String(g.id) + (g.aiEnabled ? " · AI 已启用" : "")}
                    extra={
                      <span className="group-volume">昨日 {number(g.yesterdayMessages)} 条</span>
                    }
                    to={href("group", { chatId: g.id })}
                  />
                ))
                : <Empty />}
            </Box>
            <PageButtons path={state.path} offset={offset} data={data} update={setOffset} />
          </>
        )}
      </Load>
    </>
  );
}
const settings = [
  ["auto_cvt_bili", "autoCvtBili", "转换 B 站链接"],
  ["auto_calculate", "autoCalculate", "自动计算"],
  ["auto_exchange", "autoExchange", "汇率换算"],
  ["auto_check_adult", "autoCheckAdult", "图片审核"],
  ["resp_nsfw_msg", "respNsfwMsg", "响应 NSFW 图库请求"],
];
export function ModelForm({ group, session, topicId = 0, onSaved }) {
  const current = session || group.selection;
  const encoded = (m) => JSON.stringify([m.provider, m.model]);
  const [model, setModel] = useState(encoded(current));
  const action = useAction();
  const models = group.models;
  const field = session ? "会话 #" + session.id : "本群的新会话";
  return (
    <>
      <Field label="模型">
        <select value={model} onChange={(e) => setModel(e.target.value)}>
          {!models.some((m) => encoded(m) === encoded(current)) && (
            <option value={encoded(current)}>
              {current.model} · {current.provider}
            </option>
          )}
          {models.map((m) => (
            <option key={encoded(m)} value={encoded(m)}>
              {m.label || m.model} · {m.provider}
            </option>
          ))}
        </select>
      </Field>
      <Button
        color="primary"
        disabled={action.busy || model === encoded(current)}
        loading={action.busy}
        onClick={() =>
          action.run(async () => {
            const [provider, name] = JSON.parse(model);
            if (
              !await Dialog.confirm({
                title: "切换模型",
                content: "应用范围：" + field + "。",
                confirmText: "切换",
                cancelText: "取消",
              })
            ) return;
            const saved = await api("model", {
              body: {
                chatId: group.id,
                topicId,
                sessionId: session?.id,
                provider,
                model: name,
              },
            });
            onSaved(saved);
            return "模型已保存";
          })}
      >
        保存模型
      </Button>
      <ErrorLine>{action.error}</ErrorLine>
    </>
  );
}
function PromptForm({ group, topicId, scope, onSaved }) {
  const groupScope = scope === "group";
  const current = groupScope ? group.groupPrompt : group.prompt;
  const custom = groupScope ? group.groupCustom : group.topicCustom;
  const [prompt, setPrompt] = useState(current);
  const action = useAction();
  async function save(value) {
    if (
      !await Dialog.confirm({
        title: value === null ? "恢复默认提示词" : "保存提示词",
        content: groupScope
          ? "应用于本群所有继承群默认设置的话题。"
          : "应用于当前话题 " + topicId + "。",
        confirmText: "确认",
        cancelText: "取消",
      })
    ) return;
    const saved = await api("prompt", {
      body: { chatId: group.id, topicId, scope, prompt: value },
    });
    onSaved(saved);
    setPrompt((old) => old === prompt ? (groupScope ? saved.groupPrompt : saved.prompt) : old);
    return value === null ? "已恢复默认提示词" : "提示词已保存";
  }
  return (
    <>
      <p className="scope">
        {custom
          ? "正在使用自定义提示词"
          : groupScope || !group.groupCustom
          ? "正在使用内置提示词"
          : "正在继承群默认提示词"}
      </p>
      <Field label="系统提示词">
        <textarea
          rows={6}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </Field>
      <div className="actions">
        <Button
          color="primary"
          disabled={action.busy || !prompt.trim() || prompt === current}
          onClick={() => action.run(() => save(prompt))}
        >
          保存提示词
        </Button>
        <Button
          disabled={action.busy || !custom}
          onClick={() => action.run(() => save(null))}
        >
          恢复默认
        </Button>
      </div>
      <ErrorLine>{action.error}</ErrorLine>
    </>
  );
}
export function Group({ params }) {
  const chatId = Number(params.chatId);
  const topicId = Number(params.topicId || 0);
  const state = useData(query("group", { chatId, topicId }));
  const action = useAction();
  const [topic, setTopic] = useState(String(topicId));
  const [scope, setScope] = useState(params.topicId === undefined ? "group" : "topic");
  return (
    <Load state={state}>
      {(g) => (
        <>
          <div className="context">
            <GroupAvatar group={g} />
            <div>
              <strong>{g.name || "群组"}</strong>
              <small>{g.id}</small>
            </div>
          </div>
          <Box className="rows">
            <LinkRow
              icon={ChartColumn}
              title="群统计"
              note="日报、活跃时段与发言排行"
              to={href("stats", { chatId })}
            />
            <LinkRow
              icon={MessagesSquare}
              title="群内 AI 会话"
              to={href("sessions", { chatId })}
            />
          </Box>
          <Subhead>自动功能</Subhead>
          <Box className="rows">
            {settings.map(([field, key, label]) => (
              <div className="setting" key={field}>
                <span id={field}>{label}</span>
                <Switch
                  aria-label={label}
                  checked={Boolean(g.config[key])}
                  disabled={action.busy}
                  onChange={(val) =>
                    action.run(async () => {
                      await api("group-setting", {
                        body: { chatId, field, value: val },
                      });
                      state.updateData((old) => ({
                        ...old,
                        config: { ...old.config, [key]: val },
                      }));
                    }, "设置已保存")}
                />
              </div>
            ))}
          </Box>
          <ErrorLine>{action.error}</ErrorLine>
          <Subhead>新会话默认模型</Subhead>
          <Box>
            <ModelForm
              group={g}
              topicId={topicId}
              onSaved={(patch) =>
                state.updateData((old) => ({ ...old, selection: { ...old.selection, ...patch } }))}
            />
          </Box>
          {g.aiEnabled && (
            <>
              <Subhead>AI 系统提示词</Subhead>
              <Box>
                <Field label="生效范围">
                  <select value={scope} onChange={(e) => setScope(e.target.value)}>
                    <option value="group">全群默认</option>
                    <option value="topic">单个话题</option>
                  </select>
                </Field>
                {scope === "topic" && (
                  <>
                    <form
                      className="inline-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (/^\d+$/.test(topic)) {
                          location.hash = href("group", {
                            chatId,
                            topicId: topic,
                          });
                        }
                      }}
                    >
                      <Field label="话题 ID（0 为默认话题）">
                        <input
                          type="number"
                          min="0"
                          step="1"
                          required
                          value={topic}
                          list="topics"
                          onChange={(e) => setTopic(e.target.value)}
                        />
                        <datalist id="topics">
                          {g.topics.map((t) => <option key={t} value={t} />)}
                        </datalist>
                      </Field>
                      <Button type="submit" disabled={Number(topic) === topicId}>
                        读取
                      </Button>
                    </form>
                    <div className="scope">当前编辑 · 话题 {topicId}</div>
                  </>
                )}
                <PromptForm
                  scope={scope}
                  key={scope + topicId}
                  group={g}
                  topicId={topicId}
                  onSaved={(patch) => state.updateData((old) => ({ ...old, ...patch }))}
                />
              </Box>
            </>
          )}
        </>
      )}
    </Load>
  );
}
export function Stats({ params }) {
  const [days, setDays] = useState("7");
  const [date, setDate] = useState("");
  const chatId = Number(params.chatId);
  const state = useData(query("stats", { chatId, days, date }));
  return (
    <>
      <div className="scope">群组 {chatId}</div>
      <div className="filters">
        <Field label="时间范围">
          <select value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="1">单日日报</option>
            <option value="7">近 7 天</option>
            <option value="30">近 30 天</option>
          </select>
        </Field>
        <Field label="截止日期">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
      </div>
      <Load state={state}>
        {(d) => {
          const sum = (k) => d.days.reduce((n, r) => n + r[k], 0);
          return (
            <>
              <Subhead
                extra={
                  <small>
                    UTC{d.timezone >= 0 ? "+" : ""}
                    {d.timezone / 3600}
                  </small>
                }
              >
                发言趋势
              </Subhead>
              <Box>
                <div className="metric">
                  {number(sum("messages"))}
                  <small>条消息</small>
                </div>
                <Chart
                  items={d.days}
                  value={(r) => r.messages}
                  label="每日发言条数"
                />
                <Values
                  items={[
                    ["图片", number(sum("photos"))],
                    ["视频", number(sum("videos"))],
                    ["贴纸", number(sum("stickers"))],
                    ["转发", number(sum("forwards"))],
                  ]}
                />
              </Box>
              <Subhead>活跃时段</Subhead>
              <Box>
                <Chart
                  items={d.hours.map((messages) => ({ messages }))}
                  value={(r) => r.messages}
                  label="群当地时间各小时发言量"
                />
              </Box>
              <Subhead>发言排行</Subhead>
              <Box className="rows">
                {d.ranking.length
                  ? d.ranking.map((r, i) => (
                    <div key={r.userId} className="setting ranking-row">
                      <b className="rank">{i + 1}</b>
                      <bdi>{r.name || r.userId}</bdi>
                      <strong>{number(r.messages)}</strong>
                    </div>
                  ))
                  : <Empty />}
              </Box>
            </>
          );
        }}
      </Load>
    </>
  );
}
