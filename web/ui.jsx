import { useEffect, useState } from "react";
import Button from "antd-mobile/es/components/button";
import Dialog from "antd-mobile/es/components/dialog";
import DotLoading from "antd-mobile/es/components/dot-loading";
import Toast from "antd-mobile/es/components/toast";
import { ChevronLeft, ChevronRight, CircleAlert, Inbox } from "lucide-react";

export const tg = globalThis.Telegram?.WebApp;
export function query(path, params = {}) {
  const search = new URLSearchParams(
    Object.entries(params).filter(([, value]) =>
      value !== "" && value !== null && value !== undefined
    ),
  );
  const suffix = search.toString();
  return suffix ? path + "?" + suffix : path;
}
export const href = (page, params) => "#/" + query(page, params);
export function currentRoute() {
  if (!location.hash.startsWith("#/")) return { page: "overview", params: {} };
  const url = new URL(location.hash.slice(1), location.origin);
  return {
    page: url.pathname.slice(1),
    params: Object.fromEntries(url.searchParams),
  };
}
export async function api(path, { signal, body, binary = false, cache = "no-store" } = {}) {
  const response = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "omit",
    cache,
    redirect: "error",
    signal,
    headers: {
      Authorization: "tma " + (tg?.initData || ""),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401 || response.status === 403) {
    const message = response.status === 401
      ? "登录已失效，请从 Bot 私聊菜单重新打开。"
      : "管理台只对 Bot 所有者开放。";
    globalThis.dispatchEvent(
      new CustomEvent("admin-auth-failed", { detail: message }),
    );
    throw new Error(message);
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(
      typeof error?.error === "string" ? error.error : "操作失败（HTTP " + response.status + "）",
    );
  }
  if (binary) return response.blob();
  return response.status === 204 ? null : response.json();
}

export function useData(path) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({});
  useEffect(() => {
    if (!path) return;
    const ctl = new AbortController();
    const key = { path, revision };
    api(path, { signal: ctl.signal }).then((data) => {
      if (!ctl.signal.aborted) setState({ ...key, data });
    }).catch((error) => {
      if (!ctl.signal.aborted) setState({ ...key, error: error.message });
    });
    return () => ctl.abort();
  }, [path, revision]);
  const current = state.path === path && state.revision === revision ? state : {};
  function updateData(edit) {
    setState((old) =>
      old.path === path && old.revision === revision && old.data
        ? { ...old, data: edit(old.data) }
        : old
    );
  }
  return { ...current, updateData, reload: () => setRevision((i) => i + 1) };
}

function notify(content) {
  requestAnimationFrame(() =>
    Toast.show({
      content,
      position: "top",
      maskClassName: "admin-toast",
      duration: 1800,
      getContainer: () =>
        document.querySelector(".gallery-rating[open]") ??
          document.querySelector(".gallery-viewer[open]") ?? document.body,
    })
  );
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action, success) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const message = (await action()) ?? success;
      if (message) notify(message);
    } catch (e) {
      const message = e.message || "操作失败，请重试。";
      setError(message);
      notify(message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, run, error };
}
export const number = (value) => value == null ? "—" : Number(value).toLocaleString("zh-CN");
export const timestamp = (value) =>
  value
    ? new Date(value * 1000).toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
    : "—";
export const statuses = {
  pending: "等待生成",
  generated: "等待交付",
  delivered: "已交付",
  delivery_failed: "交付失败",
  model_failed: "模型失败",
  persistence_failed: "保存失败",
};
export function Status({ value }) {
  return (
    <span
      className={"badge " +
        (value.endsWith("failed") ? "bad" : value === "delivered" ? "ok" : "wait")}
    >
      {statuses[value] || value}
    </span>
  );
}
export function Box({ children, className = "" }) {
  return <section className={"box " + className}>{children}</section>;
}
export function Subhead({ children, extra }) {
  return (
    <div className="subhead">
      <h2>{children}</h2>
      {extra}
    </div>
  );
}
export function LinkRow({ icon: Icon, leading, title, note, to, extra }) {
  return (
    <a className="rowlink" href={to}>
      {leading}
      {Icon && (
        <span className="tile-icon">
          <Icon size={21} />
        </span>
      )}
      <span className="rowtext">
        <strong>{title}</strong>
        {note && <small>{note}</small>}
      </span>
      {extra}
      <ChevronRight className="chev" size={17} />
    </a>
  );
}
export function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function ErrorLine({ children }) {
  return children
    ? (
      <p className="error" role="alert">
        <CircleAlert size={17} />
        {children}
      </p>
    )
    : null;
}
export function Empty({ children = "没有符合条件的记录" }) {
  return (
    <div className="empty">
      <Inbox size={25} />
      <span>{children}</span>
    </div>
  );
}
export function Load({ state, children }) {
  if (state.error) {
    return (
      <Box>
        <ErrorLine>{state.error}</ErrorLine>
        <Button size="small" onClick={state.reload}>重试</Button>
      </Box>
    );
  }
  if (!state.data) {
    return (
      <div className="loading" role="status">
        <DotLoading /> 正在读取
      </div>
    );
  }
  return children(state.data);
}
export function PageButtons({ offset, data, update, path }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const current = 1 + Math.floor(offset / 30);
  const counts = useData(open ? path + (path.includes("?") ? "&" : "?") + "pages=1" : null);
  const pages = counts.data?.pages;
  const valid = /^\d+$/.test(draft) && Number(draft) >= 1 && Number(draft) <= pages;
  if (!offset && !data.hasMore) return null;
  return (
    <div className="pages">
      <Button
        size="small"
        disabled={!offset}
        onClick={() => update(Math.max(0, offset - 30))}
      >
        <ChevronLeft size={15} /> 上一页
      </Button>
      <Button
        size="small"
        fill="outline"
        aria-label={"选页，当前第 " + current + " 页"}
        onClick={() => {
          setDraft(String(current));
          setOpen(true);
        }}
      >
        第 {current} 页 · 选页
      </Button>
      <Dialog
        visible={open}
        title="选择页码"
        closeOnMaskClick
        onClose={() => setOpen(false)}
        content={
          <Load state={counts}>
            {({ pages }) =>
              pages
                ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!valid) return;
                      setOpen(false);
                      update((Number(draft) - 1) * 30);
                    }}
                  >
                    <Field label={"页码（共 " + pages + " 页）"}>
                      <input
                        aria-label="页码"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={pages}
                        step={1}
                        value={draft}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => setDraft(e.target.value)}
                      />
                    </Field>
                    <Button type="submit" color="primary" block disabled={!valid}>跳转</Button>
                  </form>
                )
                : <Empty />}
          </Load>
        }
        actions={[{ key: "close", text: "关闭", onClick: () => setOpen(false) }]}
      />
      <Button
        size="small"
        disabled={!data.hasMore}
        onClick={() => update(offset + 30)}
      >
        下一页 <ChevronRight size={15} />
      </Button>
    </div>
  );
}
export function Values({ items }) {
  return (
    <dl className="values">
      {items.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Chart({ items, value, label }) {
  if (!items.length) return <Empty />;
  const max = Math.max(1, ...items.map(value));
  return (
    <div className="chart" aria-label={label} role="img">
      <div className="bars">
        {items.map((r, i) => (
          <div
            key={i}
            className="barspace"
            title={String(r.date || i) + " · " + value(r)}
          >
            <i style={{ height: Math.max(2, 100 * value(r) / max) + "%" }} />
          </div>
        ))}
      </div>
      <div className="axis">
        <span>{items[0].date || "00:00"}</span>
        <span>{items.at(-1).date || "23:59"}</span>
      </div>
    </div>
  );
}
