import { useLayoutEffect, useRef } from "react";
import Button from "antd-mobile/es/components/button";
import { ErrorLine, useAction } from "./ui.jsx";

export function GalleryRating({ item, save, close }) {
  const dialog = useRef(null);
  const action = useAction();
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="gallery-rating"
      aria-label="为这张图片评分"
      onCancel={(e) => {
        e.preventDefault();
        if (!action.busy) close();
      }}
    >
      <h2>为这张图片评分</h2>
      <div className="gallery-score-options">
        {[0, 1, 2, 3, 4, 5, 6, 7, -1].map((score) => (
          <Button
            key={score}
            size="small"
            disabled={action.busy}
            aria-pressed={item.ownerRate === score}
            color={score === -1 ? "danger" : item.ownerRate === score ? "primary" : "default"}
            fill="outline"
            onClick={() =>
              action.run(async () => {
                await save([item.id], score);
                close();
                return score === -1 ? "图片已排除" : "评分已保存";
              })}
          >
            {score === -1 ? "排除（-1）" : score + " 分"}
          </Button>
        ))}
      </div>
      <ErrorLine>{action.error}</ErrorLine>
      <Button block fill="none" disabled={action.busy} onClick={close}>取消</Button>
    </dialog>
  );
}
