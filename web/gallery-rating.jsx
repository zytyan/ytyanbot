import { useLayoutEffect, useRef, useState } from "react";
import { Ban, ImageIcon, X } from "lucide-react";
import { ErrorLine, useAction } from "./ui.jsx";

const scores = [0, 1, 2, 3, 4, 5, 6, 7];

// The lens previews a score on hover or keyboard focus. Only activation saves a score.
export function ScoreScale({ value, disabled, choose, label }) {
  const [preview, setPreview] = useState(null);
  const position = preview ?? value;
  return (
    <div
      className="score-scale"
      role="group"
      aria-label={label}
      onPointerLeave={() => setPreview(null)}
      onPointerCancel={() => setPreview(null)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPreview(null);
      }}
    >
      <span
        aria-hidden="true"
        className="score-lens"
        style={{
          transform: "translateX(" + Math.max(0, position) * 100 + "%)",
          opacity: scores.includes(position) ? 1 : 0,
        }}
      />
      {scores.map((score) => (
        <button
          type="button"
          key={score}
          aria-label={score + " 分"}
          aria-pressed={value === score}
          disabled={disabled}
          className={position === score ? "under-lens" : ""}
          onPointerDown={() => setPreview(score)}
          onPointerEnter={(e) => {
            if (e.pointerType !== "touch") setPreview(score);
          }}
          onFocus={(e) => {
            if (e.currentTarget.matches(":focus-visible")) setPreview(score);
          }}
          onClick={() => choose(score)}
        >
          {score}
        </button>
      ))}
    </div>
  );
}

export function GalleryRating({ item, src, save, close }) {
  const dialog = useRef(null);
  const closing = useRef(false);
  const backdropPress = useRef(false);
  const action = useAction();
  const [pendingScore, setPendingScore] = useState(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);

  async function dismiss() {
    const modal = dialog.current;
    if (closing.current || !modal?.open) return;
    closing.current = true;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const exit = modal.animate(
        [{ opacity: 1, transform: "translateY(0) scale(1)" }, {
          opacity: 0,
          transform: "translateY(14px) scale(.98)",
        }],
        { duration: 150, easing: "ease-in", fill: "forwards" },
      );
      await exit.finished.catch(() => {});
    }
    if (modal.open) close();
  }
  function choose(score) {
    if (closing.current) return;
    action.run(async () => {
      setPendingScore(score);
      try {
        await save([item.id], score);
        await dismiss();
        return score === -1 ? "图片已排除" : "评分已保存";
      } finally {
        setPendingScore(null);
      }
    });
  }
  function onBackdrop(e) {
    if (e.target !== e.currentTarget) return false;
    const b = e.currentTarget.getBoundingClientRect();
    return e.clientX < b.left || e.clientX >= b.right || e.clientY < b.top || e.clientY >= b.bottom;
  }
  const current = pendingScore ?? item.ownerRate;
  return (
    <dialog
      ref={dialog}
      className="gallery-rating"
      aria-label="为这张图片评分"
      onPointerDownCapture={(e) => {
        backdropPress.current = e.isPrimary && e.button === 0 && onBackdrop(e);
      }}
      onPointerCancel={() => backdropPress.current = false}
      onClick={(e) => {
        const outside = backdropPress.current && onBackdrop(e);
        backdropPress.current = false;
        if (outside && !action.busy) dismiss();
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!action.busy) dismiss();
      }}
    >
      <div className="rating-head">
        <span className="rating-thumb" aria-hidden="true">
          {src ? <img src={src} alt="" /> : <ImageIcon size={24} />}
        </span>
        <div>
          <h2>为这张图片评分</h2>
          <p>
            Bot {item.botRate} 分 · {item.ownerRate == null
              ? "尚未手动评分"
              : item.ownerRate === -1
              ? "已排除"
              : "已评 " + item.ownerRate + " 分"}
          </p>
        </div>
        <button
          type="button"
          className="rating-close"
          aria-label="取消"
          disabled={action.busy}
          onClick={dismiss}
          autoFocus
        >
          <X size={18} />
        </button>
      </div>
      <ScoreScale value={current} disabled={action.busy} choose={choose} label="图片评分" />
      <div className="rating-footer">
        <button
          type="button"
          className="exclude-score"
          aria-label="排除（-1）"
          aria-pressed={current === -1}
          disabled={action.busy}
          onClick={() => choose(-1)}
        >
          <Ban size={15} />排除图片
        </button>
        <span aria-live="polite">{action.busy ? "正在保存…" : "点按分数即保存"}</span>
      </div>
      <ErrorLine>{action.error}</ErrorLine>
    </dialog>
  );
}
