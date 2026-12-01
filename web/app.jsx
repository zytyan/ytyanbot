import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "antd-mobile/es/global";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  Cpu,
  FolderDown,
  Images,
  Layers3,
  PanelsTopLeft,
  Rabbit,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  UsersRound,
} from "lucide-react";
import { Chart, currentRoute, href, Load, number, Subhead, tg, useData } from "./ui.jsx";
import { Group, Groups, Stats } from "./groups.jsx";
import { Ai, Run, Runs, Session, Sessions, Usage } from "./ai.jsx";
import { Downloads, Gallery, Ops } from "./tools.jsx";
import "./style.css";

const tools = [["downloads", "下载缓存", "音频与视频", FolderDown], [
  "gallery",
  "评分图库",
  "图片与评分",
  Images,
], ["ops", "运行与备份", "诊断与日志", SlidersHorizontal]];
function Overview() {
  const state = useData("overview");
  return (
    <Load state={state}>
      {(d) => (
        <>
          <div className="overview-head">
            <h1>运行概览</h1>
            <span className="date-label">
              <CalendarDays size={15} />
              {d.date.replaceAll("-", " / ")} · UTC+8
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label="刷新概览"
              onClick={state.reload}
            >
              <RefreshCw size={17} />
            </button>
          </div>
          <div className="hero">
            <a
              className="hero-label"
              href={href("runs", { date: d.date })}
              aria-label="查看今日请求"
            >
              <Activity size={17} /> 今日 AI 请求 <ArrowUpRight size={15} />
            </a>
            <strong className="hero-number">{number(d.requests)}</strong>
            <div className="hero-metrics">
              <div>
                <small>
                  <ArrowDownToLine size={13} /> 输入 Token
                </small>
                <b>{number(d.inputTokens)}</b>
              </div>
              <div>
                <small>
                  <ArrowUpRight size={14} /> 输出 Token
                </small>
                <b>{number(d.outputTokens)}</b>
              </div>
              <div className="hero-trend">
                <small>近 7 天请求</small>
                <Chart
                  items={d.trend}
                  value={(r) => r.requests}
                  label="最近七天每日请求数"
                />
              </div>
            </div>
          </div>
          <Subhead>异常请求</Subhead>
          <div className="failure-grid">
            {[["model_failed", "模型生成失败", d.modelFailed, Cpu], [
              "delivery_failed",
              "消息交付失败",
              d.deliveryFailed,
              Send,
            ]].map(([status, title, count, Icon]) => (
              <a
                key={status}
                className={"failure" + (count ? " attention" : "")}
                href={href("runs", { status, date: d.date })}
              >
                <span>
                  <Icon size={17} />
                  {title}
                </span>
                <strong>
                  {number(count)}
                  <ArrowUpRight size={15} />
                </strong>
              </a>
            ))}
          </div>
          <Subhead>管理工具</Subhead>
          <div className="tool-grid">
            {tools.map(([p, title, note, Icon]) => (
              <a className="tool-card" href={href(p)} key={p}>
                <span className="tile-icon">
                  <Icon size={21} />
                </span>
                <span className="rowtext">
                  <strong>{title}</strong>
                  <small>{note}</small>
                </span>
                <ArrowUpRight size={16} className="chev" />
              </a>
            ))}
          </div>
        </>
      )}
    </Load>
  );
}
const routes = {
  overview: ["运行概览", Overview, "overview"],
  groups: ["群组", Groups, "groups"],
  group: ["群组设置", Group, "groups"],
  stats: ["群统计", Stats, "groups"],
  ai: ["AI 管理", Ai, "ai"],
  sessions: ["AI 会话", Sessions, "ai"],
  session: ["会话详情", Session, "ai"],
  runs: ["请求记录", Runs, "ai"],
  run: ["请求详情", Run, "ai"],
  usage: ["用量分析", Usage, "ai"],
  downloads: ["下载缓存", Downloads, "overview"],
  gallery: ["评分图库", Gallery, "overview"],
  ops: ["运行与备份", Ops, "overview"],
};
const tabs = [["overview", "概览", PanelsTopLeft], [
  "groups",
  "群组",
  UsersRound,
], ["ai", "AI", Layers3]];
function Login({ message }) {
  return (
    <main className="gate">
      <section className="gate-card">
        <div className="gate-art" aria-hidden="true" />
        <div className="gate-copy">
          <p>
            <Rabbit size={18} /> 智乃 · Bot 管理台
          </p>
          <h1>所有者入口</h1>
          <p className="gate-note">{message}</p>
        </div>
      </section>
    </main>
  );
}
function App() {
  const [route, setRoute] = useState(currentRoute);
  const [auth, setAuth] = useState(
    tg?.initData ? "" : "请从 Telegram 内的 Bot 私聊菜单打开管理台。",
  );
  const [depth, setDepth] = useState(() => history.state?.adminDepth || 0);
  useEffect(() => {
    let lastHash = location.hash;
    let lastDepth = history.state?.adminDepth || 0;
    let lastPage = currentRoute().page;
    let transition;
    function locationChanged(event) {
      const hash = location.hash;
      if (lastHash === hash) return;
      const next = currentRoute();
      const nextDepth = history.state?.adminDepth || 0;
      const oldTab = tabs.findIndex(([page]) => page === lastPage);
      const newTab = tabs.findIndex(([page]) => page === next.page);
      const back = oldTab >= 0 && newTab >= 0
        ? oldTab > newTab
        : nextDepth < lastDepth || (nextDepth === lastDepth && newTab >= 0);
      const gallery = lastPage === "gallery" || next.page === "gallery";
      lastHash = hash;
      lastPage = next.page;
      lastDepth = nextDepth;
      transition?.skipTransition();
      const root = document.documentElement;
      root.dataset.routeDirection = back ? "back" : "forward";
      function render() {
        if (hash !== lastHash) return;
        flushSync(() => {
          setRoute(next);
          setDepth(nextDepth);
        });
        globalThis.scrollTo(0, 0);
      }
      const animate = !event?.hasUAVisualTransition &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (animate && document.startViewTransition) {
        root.removeAttribute("data-route-fallback");
        root.toggleAttribute("data-gallery-transition", gallery);
        transition = document.startViewTransition(render);
        transition.ready.catch(() => {}); // A newer navigation may skip this transition.
      } else {
        root.toggleAttribute("data-route-fallback", animate);
        render();
      }
    }
    function authFailed(e) {
      transition?.skipTransition();
      setAuth(e.detail);
    }
    function nav(e) {
      const a = e.target.closest?.("a[href^='#/']");
      if (
        !a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey ||
        e.altKey || e.button !== 0
      ) return;
      e.preventDefault();
      if (a.hash === location.hash) return;
      history.pushState(
        { adminDepth: (history.state?.adminDepth || 0) + 1 },
        "",
        a.hash,
      );
      locationChanged();
    }
    function theme() {
      document.documentElement.dataset.prefersColorScheme = tg?.colorScheme ||
        (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    }
    theme();
    tg?.onEvent("themeChanged", theme);
    tg?.ready();
    tg?.expand();
    if (tg?.isVersionAtLeast?.("8.0") && !tg.isFullscreen) {
      tg.requestFullscreen();
    }
    globalThis.addEventListener("hashchange", locationChanged);
    globalThis.addEventListener("popstate", locationChanged);
    globalThis.addEventListener("admin-auth-failed", authFailed);
    document.addEventListener("click", nav);
    return () => {
      transition?.skipTransition();
      globalThis.removeEventListener("hashchange", locationChanged);
      globalThis.removeEventListener("popstate", locationChanged);
      globalThis.removeEventListener("admin-auth-failed", authFailed);
      document.removeEventListener("click", nav);
      tg?.offEvent("themeChanged", theme);
    };
  }, []);
  const [title, View, tab] = routes[route.page] || routes.overview;
  const top = route.page === tab;
  useEffect(() => {
    if (!tg?.BackButton) return;
    const back = () => depth ? history.back() : location.replace(href(tab));
    if (!top && !auth) {
      tg.BackButton.show();
      tg.BackButton.onClick(back);
    } else tg.BackButton.hide();
    return () => tg.BackButton.offClick(back);
  }, [depth, tab, top, auth]);
  if (auth) return <Login message={auth} />;
  if (route.page === "gallery") {
    return (
      <main className="gallery-screen" aria-label={title}>
        <Gallery
          onBack={() => depth ? history.back() : location.replace(href(tab))}
        />
      </main>
    );
  }
  return (
    <div className="layout">
      <header className="brand">
        <a href={href("overview")}>
          <span className="brand-icon">
            <Rabbit size={25} strokeWidth={1.65} />
          </span>
          <span>
            智乃 <em>/</em> 管理台
          </span>
        </a>
        <span className="owner">
          <ShieldCheck size={15} />所有者
        </span>
        <nav
          aria-label="主导航"
          className="navigation"
          style={{ "--tab": tabs.findIndex(([page]) => page === tab) }}
        >
          {tabs.map(([p, label, Icon]) => (
            <a
              key={p}
              aria-current={p === tab ? "page" : undefined}
              className={p === tab ? "selected" : ""}
              href={href(p)}
            >
              <Icon size={20} />
              <span>{label}</span>
            </a>
          ))}
        </nav>
      </header>
      <main className="content" key={route.page + JSON.stringify(route.params)}>
        {!top && (
          <button
            type="button"
            className="back"
            onClick={() => depth ? history.back() : location.replace(href(tab))}
          >
            <ChevronLeft size={16} /> 返回
          </button>
        )}
        {View !== Overview && <h1>{title}</h1>}
        <View params={route.params} />
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
