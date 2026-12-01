import { useEffect, useRef, useState } from "react";
import Button from "antd-mobile/es/components/button";
import { GalleryRating } from "./gallery-rating.jsx";
import { GalleryPreview } from "./gallery-preview.jsx";
import Dialog from "antd-mobile/es/components/dialog";
import Checkbox from "antd-mobile/es/components/checkbox";
import {
  Archive,
  AudioLines,
  Check,
  ChevronLeft,
  ImageIcon,
  ListChecks,
  RotateCw,
  SlidersHorizontal,
  Video,
} from "lucide-react";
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
import { galleryImage } from "./gallery-image.js";
import { useGalleryGestures } from "./gallery-gestures.js";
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
            <PageButtons path={state.path} offset={offset} data={d} update={setOffset} />
          </>
        )}
      </Load>
    </>
  );
}
function sampleColor(image) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 12;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, 12, 12);
  const pixels = ctx.getImageData(0, 0, 12, 12).data;
  const bins = new Map();
  let dominant;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [r, g, b] = pixels.subarray(i, i + 3);
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const bin = bins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    bins.set(key, bin);
    bin.count++;
    bin.r += r;
    bin.g += g;
    bin.b += b;
    if (!dominant || bin.count > dominant.count) dominant = bin;
  }
  return dominant
    ? "#" +
      [dominant.r, dominant.g, dominant.b].map((v) =>
        Math.round(v / dominant.count).toString(16).padStart(2, "0")
      ).join("")
    : null;
}
async function fillMetadata(item, image) {
  if (item.width && item.height && item.themeColor) return;
  const width = image.naturalWidth, height = image.naturalHeight;
  if (!width || !height) return;
  let themeColor = item.themeColor;
  try {
    themeColor ??= sampleColor(image);
  } catch { /* Dimensions still help layout. */ }
  if (item.width && item.height && !themeColor) return;
  await api("gallery-metadata", {
    body: { id: item.id, width, height, themeColor },
  });
}
function Photo({ item, selecting, selected, toggle, busy, openPreview }) {
  const card = useRef(null);
  const saveImage = useRef(null);
  const [image, setImage] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctl = new AbortController();
    let local;
    async function load() {
      try {
        const { blob, save } = await galleryImage(item.id, ctl.signal, attempt > 0);
        if (!ctl.signal.aborted) {
          saveImage.current = save;
          local = URL.createObjectURL(blob);
          setImage(local);
        }
      } catch {
        if (!ctl.signal.aborted) setFailed(true);
      }
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      load();
    }, { rootMargin: "180px" });
    observer.observe(card.current);
    return () => {
      observer.disconnect();
      ctl.abort();
      if (local) URL.revokeObjectURL(local);
    };
  }, [item.id, attempt]);

  const human = item.ownerRate ?? (item.ratingCount ? item.userRate : null);
  const rating = "Bot " + item.botRate +
    (human === null ? "" : "，人类 " + human) +
    (item.galleryRate === -1 ? "，已排除" : "");
  return (
    <figure
      ref={card}
      className={"photo-card" + (selected ? " is-selected" : "")}
    >
      <button
        type="button"
        className="photo-tile"
        data-id={item.id}
        style={{ backgroundColor: item.themeColor || undefined }}
        disabled={busy}
        aria-pressed={selecting ? selected : undefined}
        aria-label={selecting
          ? (selected ? "取消选中，" : "选择图片，") + rating
          : failed
          ? "重新加载图片"
          : "查看大图，" + rating}
        onClick={() => {
          if (selecting) {
            toggle();
            return;
          }
          if (failed) {
            setFailed(false);
            setImage("");
            setAttempt(attempt + 1);
          } else if (image) openPreview(image);
        }}
      >
        <span className="photo-scores" aria-hidden="true">
          <span>Bot {item.botRate}</span>
          {human !== null && (
            <span
              title={item.ownerRate !== null ? "所有者评分" : item.ratingCount + " 人评分"}
            >
              人类 {human}
            </span>
          )}
        </span>
        {selecting && (
          <span className="photo-mark" aria-hidden="true">
            {selected && <Check size={16} />}
          </span>
        )}
        {failed
          ? (
            <span className="photo-placeholder">
              <RotateCw size={20} />重新加载
            </span>
          )
          : image
          ? (
            <img
              src={image}
              alt="图库图片"
              draggable={false}
              decoding="async"
              onLoad={(e) => {
                saveImage.current?.();
                saveImage.current = null;
                fillMetadata(item, e.currentTarget).catch(() => {});
              }}
              onError={() => setFailed(true)}
            />
          )
          : (
            <span
              className="photo-placeholder"
              style={{
                aspectRatio: item.width && item.height ? item.width + "/" + item.height : undefined,
              }}
              aria-label="正在加载图片"
            >
              <ImageIcon size={24} />
            </span>
          )}
      </button>
    </figure>
  );
}
export function Gallery({ onBack }) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filter, setFilter] = useState({ min: "0", max: "7" });
  const [offset, setOffset] = useState(0);
  const state = useData(query("gallery", { ...filter, offset }));
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [score, setScore] = useState("0");
  const action = useAction();
  const [preview, setPreview] = useState(null);
  const [quickItem, setQuickItem] = useState(null);
  const gestures = useGalleryGestures(selecting, toggle, (id) => {
    const item = state.data?.items.find((item) => item.id === id);
    if (item && !action.busy && !quickItem) setQuickItem(item);
  });

  async function saveRatings(ids, rating) {
    await api("gallery-rating", { body: { ids, rating } });
    const rated = new Set(ids);
    // Keep this page in place while moderating. Navigation fetches the new filtered order.
    state.updateData((page) => ({
      ...page,
      items: page.items.map((item) =>
        rated.has(item.id) ? { ...item, ownerRate: rating, galleryRate: rating } : item
      ),
    }));
  }
  function toggle(id) {
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function apply(rating) {
    const ids = [...selected];
    action.run(async () => {
      if (
        !await Dialog.confirm({
          title: rating === -1 ? "排除选中的图片？" : "应用批量评分？",
          content: rating === -1
            ? ids.length + " 张图片将设为 -1 分，并移出默认图库与随机取图。"
            : ids.length + " 张图片的图库评分将设为 " + rating + " 分。",
          cancelText: "取消",
          confirmText: "确认",
        })
      ) return;
      await saveRatings(ids, rating);
      setSelected(new Set());
      return rating === -1 ? "已排除选中图片" : "评分已保存";
    });
  }
  const grades = Array.from(
    { length: 9 },
    (_, i) => [String(i - 1), i === 0 ? "已排除（-1）" : String(i - 1)],
  );
  return (
    <>
      {preview && (
        <GalleryPreview
          save={saveRatings}
          initial={preview}
          filter={filter}
          onClose={() => setPreview(null)}
        />
      )}
      {quickItem && (
        <GalleryRating
          item={quickItem}
          save={saveRatings}
          close={() => setQuickItem(null)}
        />
      )}
      <div className="gallery-dock">
        {filtersOpen && (
          <Filters
            initial={filter}
            fields={[["min", "最低评分", "", grades], [
              "max",
              "最高评分",
              "",
              grades,
            ]]}
            onChange={(f) => {
              setSelected(new Set());
              setFilter(f);
              setOffset(0);
              setFiltersOpen(false);
              globalThis.scrollTo(0, 0);
            }}
          />
        )}
        <div className="gallery-shortcuts">
          <button type="button" aria-label="返回" onClick={onBack}>
            <ChevronLeft size={19} />
          </button>
          <button
            type="button"
            aria-expanded={filtersOpen}
            disabled={action.busy}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <SlidersHorizontal size={16} />筛选
          </button>
          <button
            type="button"
            aria-pressed={selecting}
            disabled={action.busy}
            onClick={() => {
              setFiltersOpen(false);
              setSelecting(!selecting);
              setSelected(new Set());
            }}
          >
            <ListChecks size={17} />
            {selecting ? "退出多选" : "多选"}
          </button>
        </div>
      </div>
      <Load state={state}>
        {(d) => (
          <>
            {selecting && !filtersOpen && (
              <div className="gallery-actions">
                <div className="actions">
                  <Button
                    size="small"
                    disabled={action.busy || !d.items.length}
                    onClick={() => {
                      const all = d.items.every((i) => selected.has(i.id));
                      setSelected((old) => {
                        const next = new Set(old);
                        for (const item of d.items) {
                          if (all) next.delete(item.id);
                          else next.add(item.id);
                        }
                        return next;
                      });
                    }}
                  >
                    {d.items.length && d.items.every((i) => selected.has(i.id))
                      ? "取消本页全选"
                      : "全选本页"}
                  </Button>
                  <span aria-live="polite">已选 {selected.size} 张</span>
                </div>
                <div className="actions">
                  <select
                    aria-label="批量评分"
                    value={score}
                    onChange={(e) => setScore(e.target.value)}
                  >
                    {grades.slice(1).map(([v]) => <option key={v} value={v}>{v} 分</option>)}
                  </select>
                  <Button
                    size="small"
                    color="primary"
                    disabled={!selected.size || action.busy}
                    onClick={() => apply(Number(score))}
                  >
                    应用评分
                  </Button>
                  <Button
                    size="small"
                    color="danger"
                    fill="outline"
                    disabled={!selected.size || action.busy}
                    onClick={() => apply(-1)}
                  >
                    排除
                  </Button>
                </div>
                <ErrorLine>{action.error}</ErrorLine>
              </div>
            )}
            {d.items.length
              ? (
                <div className="photo-grid" {...gestures}>
                  {d.items.map((item, index) => (
                    <Photo
                      key={item.id}
                      item={item}
                      openPreview={(src) => setPreview({ page: d, offset, index, src })}
                      selecting={selecting}
                      selected={selected.has(item.id)}
                      toggle={() => toggle(item.id)}
                      busy={action.busy}
                    />
                  ))}
                </div>
              )
              : <Empty />}
            <PageButtons
              path={state.path}
              offset={offset}
              data={d}
              update={(value) => {
                setOffset(value);
                globalThis.scrollTo(0, 0);
              }}
            />
          </>
        )}
      </Load>
    </>
  );
}
function Logger({ name, current, onSaved }) {
  const [level, setLevel] = useState(String(current)), action = useAction();
  return (
    <form
      className="logger"
      onSubmit={(e) => {
        e.preventDefault();
        action.run(async () => {
          await api("log-level", { body: { name, level: Number(level) } });
          onSaved(Number(level));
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
                    return "备份已生成";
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
                onSaved={(level) =>
                  state.updateData((old) => ({
                    ...old,
                    loggers: old.loggers.map((logger) =>
                      logger.name === l.name ? { ...logger, level } : logger
                    ),
                  }))}
              />
            ))}
          </Box>
        </>
      )}
    </Load>
  );
}
