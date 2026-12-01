import { useEffect, useState } from "react";
import Button from "antd-mobile/es/components/button";
import Checkbox from "antd-mobile/es/components/checkbox";
import { Archive, AudioLines, ImageIcon, Video } from "lucide-react";
import {
  api,
  Box,
  Empty,
  ErrorLine,
  Load,
  number,
  PageButtons,
  query,
  Subhead,
  useAction,
  useData,
  Values,
} from "./ui.jsx";
import { Filters } from "./ai.jsx";

export function Downloads() {
  const [filter, setFilter] = useState({ q: "", type: "" });
  const [offset, setOffset] = useState(0);
  const state = useData(query("downloads", { ...filter, offset }));
  return (
    <>
      <Filters
        initial={filter}
        fields={[["q", "标题或网址", "search"], ["type", "类型", "", [
          ["", "全部"],
          ["video", "视频"],
          ["audio", "音频"],
        ]]]}
        onChange={(f) => {
          setFilter(f);
          setOffset(0);
        }}
      />
      <Load state={state}>
        {(d) => (
          <>
            <Box className="rows">
              {d.items.length
                ? d.items.map((r) => (
                  <div
                    className="media-row"
                    key={JSON.stringify([r.url, r.audioOnly, r.resolution])}
                  >
                    <span className="tile-icon">
                      {r.audioOnly ? <AudioLines size={21} /> : <Video size={21} />}
                    </span>
                    <div>
                      <strong>{r.title || r.url}</strong>
                      <small>
                        {[
                          r.uploader,
                          r.audioOnly ? "音频" : r.resolution ? r.resolution + "p" : "视频",
                          "复用 " + number(r.uploadCount) + " 次",
                        ].filter(Boolean).join(" · ")}
                      </small>
                      <small className="source-url">{r.url}</small>
                    </div>
                  </div>
                ))
                : <Empty />}
            </Box>
            <PageButtons offset={offset} data={d} update={setOffset} />
          </>
        )}
      </Load>
    </>
  );
}
function Photo({ item }) {
  const [preview, setPreview] = useState(false),
    [image, setImage] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    if (!preview) return;
    const ctl = new AbortController();
    let local;
    api(query("image", { id: item.id }), { binary: true, signal: ctl.signal })
      .then((blob) => {
        if (!ctl.signal.aborted) {
          local = URL.createObjectURL(blob);
          setImage(local);
        }
      }).catch((e) => {
        if (!ctl.signal.aborted) setError(e.message);
      });
    return () => {
      ctl.abort();
      if (local) URL.revokeObjectURL(local);
    };
  }, [preview, item.id]);
  return (
    <Box>
      <div className="media-row">
        <span className="tile-icon">
          <ImageIcon size={21} />
        </span>
        <div>
          <strong>
            {item.ratingCount ? "用户评分 " + item.userRate + " / 7" : "暂无用户评分"}
          </strong>
          <small>
            机器评分 {item.botRate} · {number(item.ratingCount)} 人评分
          </small>
        </div>
      </div>
      <button
        type="button"
        className="preview-button"
        onClick={() => {
          setImage("");
          setError("");
          setPreview(!preview);
        }}
      >
        {preview ? "收起预览" : "查看图片"}
      </button>
      {preview && (error ? <ErrorLine>{error}</ErrorLine> : image
        ? (
          <img
            className="preview-image"
            alt={"图库图片，用户评分 " + item.userRate}
            src={image}
          />
        )
        : <div className="loading">正在读取图片…</div>)}
    </Box>
  );
}
export function Gallery() {
  const [filter, setFilter] = useState({ min: "-1", max: "7" });
  const [offset, setOffset] = useState(0);
  const state = useData(query("gallery", { ...filter, offset }));
  const grades = Array.from(
    { length: 9 },
    (_, i) => [String(i - 1), i === 0 ? "未评分" : String(i - 1)],
  );
  return (
    <>
      <Filters
        initial={filter}
        fields={[["min", "最低评分", "", grades], [
          "max",
          "最高评分",
          "",
          grades,
        ]]}
        onChange={(f) => {
          setFilter(f);
          setOffset(0);
        }}
      />
      <Load state={state}>
        {(d) => (
          <>
            {d.items.length
              ? (
                <div className="photo-grid">
                  {d.items.map((item) => <Photo key={item.id} item={item} />)}
                </div>
              )
              : <Empty />}
            <PageButtons offset={offset} data={d} update={setOffset} />
          </>
        )}
      </Load>
    </>
  );
}
function Logger({ name, current, reload }) {
  const [level, setLevel] = useState(String(current)), action = useAction();
  return (
    <form
      className="logger"
      onSubmit={(e) => {
        e.preventDefault();
        action.run(async () => {
          await api("log-level", { body: { name, level: Number(level) } });
          reload();
        }, "级别已更新");
      }}
    >
      <label htmlFor={"log-" + name}>{name}</label>
      <input
        id={"log-" + name}
        type="number"
        min="-128"
        max="127"
        step="1"
        required
        value={level}
        onChange={(e) => setLevel(e.target.value)}
      />
      <Button
        type="submit"
        size="small"
        disabled={action.busy || level === String(current)}
      >
        保存
      </Button>
      <ErrorLine>{action.error}</ErrorLine>
    </form>
  );
}
export function Ops() {
  const state = useData("ops"), action = useAction();
  const [includeMedia, setMedia] = useState(false);
  const [download, setDownload] = useState(null);
  useEffect(() => () => {
    if (download) URL.revokeObjectURL(download.url);
  }, [download]);
  return (
    <Load state={state}>
      {(o) => (
        <>
          <Box>
            <Subhead>运行状态</Subhead>
            <Values
              items={[
                ["Deno 版本", o.version],
                [
                  "运行时间",
                  Math.floor(o.uptimeSeconds / 3600) + " 小时 " +
                  Math.floor(o.uptimeSeconds % 3600 / 60) + " 分钟",
                ],
                ["进程内存", (o.rssBytes / 1048576).toFixed(1) + " MiB"],
                ["事件循环最大延迟", number(o.lagMs) + " ms"],
                ["处理中", number(o.active)],
                ["排队中", number(o.queued)],
              ]}
            />
          </Box>
          <Subhead>数据库备份</Subhead>
          <Box>
            <Checkbox
              checked={includeMedia}
              onChange={(v) => {
                setMedia(v);
                setDownload(null);
              }}
              disabled={action.busy}
            >
              包含已缓存的 AI 媒体
            </Checkbox>
            <div className="actions">
              <Button
                disabled={action.busy}
                loading={action.busy}
                onClick={() =>
                  action.run(async () => {
                    setDownload(null);
                    const blob = await api("backup", {
                      body: { includeMedia },
                      binary: true,
                    });
                    const file = new File([blob], "ytyan-backup.tar.gz", {
                      type: "application/gzip",
                    });
                    setDownload({
                      file,
                      url: URL.createObjectURL(file),
                      share: Boolean(navigator.canShare?.({ files: [file] })),
                    });
                  })}
              >
                <Archive size={16} /> 创建备份
              </Button>
              {download?.share && (
                <Button
                  disabled={action.busy}
                  onClick={() =>
                    action.run(async () => {
                      try {
                        await navigator.share({ files: [download.file] });
                      } catch (e) {
                        if (e.name !== "AbortError") throw e;
                      }
                    })}
                >
                  存储或分享备份
                </Button>
              )}
              {download && (
                <a
                  className="download-link"
                  href={download.url}
                  download="ytyan-backup.tar.gz"
                >
                  下载备份
                </a>
              )}
            </div>
            <ErrorLine>{action.error}</ErrorLine>
          </Box>
          <Subhead>模块日志级别</Subhead>
          <Box className="rows">
            {o.loggers.map((l) => (
              <Logger
                name={l.name}
                current={l.level}
                key={l.name}
                reload={state.reload}
              />
            ))}
          </Box>
        </>
      )}
    </Load>
  );
}
