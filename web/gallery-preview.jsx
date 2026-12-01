import { useEffect, useLayoutEffect, useRef, useState } from "react";
import ImageViewer from "antd-mobile/es/components/image-viewer";
import { ChevronLeft, ChevronRight, Star, X } from "lucide-react";
import { GalleryRating } from "./gallery-rating.jsx";
import { galleryImage } from "./gallery-image.js";
import { api, query } from "./ui.jsx";

export function GalleryPreview({ initial, filter, onClose, save }) {
  const dialog = useRef(null);
  const pending = useRef(null);
  const ownedImage = useRef("");
  const pointers = useRef(new Set()).current;
  const press = useRef(null);
  const [slide, setSlide] = useState(initial);
  const [pages] = useState(() => new Map([[initial.offset, initial.page]]));
  const [rating, setRating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const first = slide.index === 0 && slide.offset === 0;
  const last = slide.index === slide.page.items.length - 1 && !slide.page.hasMore;

  useLayoutEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => () => {
    pending.current?.abort();
    if (ownedImage.current) URL.revokeObjectURL(ownedImage.current);
  }, []);

  async function move(step) {
    if (pending.current || (step < 0 ? first : last)) return;
    const ctl = new AbortController();
    pending.current = ctl;
    setBusy(true);
    setError("");
    let local;
    try {
      let { page, offset, index } = slide;
      index += step;
      if (index < 0 || index >= page.items.length) {
        offset += 30 * step;
        page = pages.get(offset);
        if (!page) {
          page = await api(query("gallery", { ...filter, offset }), { signal: ctl.signal });
          pages.set(offset, page);
        }
        if (!page.items.length) {
          if (step > 0) setSlide({ ...slide, page: { ...slide.page, hasMore: false } });
          return;
        }
        index = step < 0 ? page.items.length - 1 : 0;
      }
      const { blob, save } = await galleryImage(page.items[index].id, ctl.signal, Boolean(error));
      if (ctl.signal.aborted) return;
      local = URL.createObjectURL(blob);
      const image = new Image();
      image.src = local;
      await image.decode();
      if (ctl.signal.aborted) return;
      save?.();
      if (ownedImage.current) URL.revokeObjectURL(ownedImage.current);
      ownedImage.current = local;
      setSlide({ page, offset, index, src: local });
      local = null;
    } catch {
      if (!ctl.signal.aborted) setError("图片加载失败，可再次切换重试");
    } finally {
      if (local) URL.revokeObjectURL(local);
      pending.current = null;
      if (!ctl.signal.aborted) setBusy(false);
    }
  }

  function activateAt(clientX) {
    if (!press.current) return;
    press.current = null;
    const rect = dialog.current.getBoundingClientRect();
    const x = (clientX - rect.left) / rect.width;
    if (x < 1 / 3) move(-1);
    else if (x > 2 / 3) move(1);
    else onClose();
  }

  // Finish touch taps even after a pinch suppresses browser clicks. Cancel the
  // compatibility click before closing the modal so it cannot hit the wall below.
  useLayoutEffect(() => {
    const modal = dialog.current;
    function touchEnd(e) {
      if (e.target.closest("button")) return;
      if (e.cancelable) e.preventDefault();
      if (!e.touches.length && e.changedTouches.length === 1) {
        activateAt(e.changedTouches[0].clientX);
      }
    }
    modal.addEventListener("touchend", touchEnd, { passive: false, capture: true });
    return () => modal.removeEventListener("touchend", touchEnd, true);
  });

  return (
    <>
      <dialog
        className="gallery-viewer"
        ref={dialog}
        aria-label="图库预览"
        onCancel={(e) => {
          e.preventDefault();
          onClose();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            move(e.key === "ArrowLeft" ? -1 : 1);
          }
        }}
        onPointerDownCapture={(e) => {
          pointers.add(e.pointerId);
          press.current = pointers.size === 1 && !e.target.closest("button") && e.button === 0
            ? { id: e.pointerId, x: e.clientX, y: e.clientY }
            : null;
        }}
        onPointerMoveCapture={(e) => {
          const p = press.current;
          if (p && p.id === e.pointerId) {
            if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) press.current = null;
          }
        }}
        onPointerUpCapture={(e) => pointers.delete(e.pointerId)}
        onPointerCancelCapture={(e) => {
          pointers.delete(e.pointerId);
          press.current = null;
        }}
        onClickCapture={(e) => {
          if (e.target.closest("button")) return;
          e.preventDefault();
          e.stopPropagation();
          if (!pointers.size) activateAt(e.clientX);
        }}
      >
        <ImageViewer
          key={slide.src}
          visible
          image={slide.src}
          getContainer={null}
          classNames={{ mask: "gallery-preview" }}
          imageRender={(src, { ref }) => (
            <img ref={ref} src={src} draggable={false} alt="图库大图" />
          )}
        />
        <button
          type="button"
          className="viewer-close"
          aria-label="关闭预览"
          onClick={onClose}
          autoFocus
        >
          <X size={22} />
        </button>
        <button
          type="button"
          className="viewer-rate"
          aria-label="为当前图片评分"
          disabled={busy}
          onClick={() => setRating(true)}
        >
          <Star size={20} />
        </button>
        <nav className="viewer-navigation" aria-label="图片导航">
          <button
            type="button"
            aria-label="上一张"
            disabled={first || busy}
            onClick={() => move(-1)}
          >
            <ChevronLeft size={20} />
          </button>
          <span aria-live="polite">
            {busy ? "加载中" : "第 " + (slide.offset + slide.index + 1) + " 张"}
          </span>
          <button type="button" aria-label="下一张" disabled={last || busy} onClick={() => move(1)}>
            <ChevronRight size={20} />
          </button>
        </nav>
        {error && <p className="viewer-error" role="alert">{error}</p>}
      </dialog>
      {rating && (
        <GalleryRating
          src={slide.src}
          item={slide.page.items[slide.index]}
          close={() => setRating(false)}
          save={async (ids, score) => {
            await save(ids, score);
            const page = {
              ...slide.page,
              items: slide.page.items.map((item) =>
                item.id === ids[0] ? { ...item, ownerRate: score, galleryRate: score } : item
              ),
            };
            pages.set(slide.offset, page);
            setSlide({ ...slide, page });
          }}
        />
      )}
    </>
  );
}
