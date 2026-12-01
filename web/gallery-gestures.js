import { useEffect, useRef } from "react";

// Browsers synthesize at most one click for a multi-touch gesture. Track each touch
// pointer until release and leave vertical drags to the browser's native scrolling.
export function useGalleryGestures(selecting, toggle, rate) {
  const touches = useRef(new Map()).current;
  const skipClick = useRef(new WeakSet()).current;
  const touchTiles = useRef(new WeakSet()).current;

  function finish(id) {
    const touch = touches.get(id);
    if (touch) {
      clearTimeout(touch.timer);
      touches.delete(id);
    }
    return touch;
  }

  useEffect(() => () => {
    for (const touch of touches.values()) clearTimeout(touch.timer);
    touches.clear();
  }, [selecting, touches]);

  function tileAt(e) {
    return e.target.closest?.(".photo-tile:not(:disabled)");
  }

  return {
    onPointerDown(e) {
      const tile = tileAt(e);
      if (!tile) return;
      skipClick.delete(tile);
      if (e.pointerType !== "touch") {
        touchTiles.delete(tile);
        return;
      }
      touchTiles.add(tile);
      if (selecting) skipClick.add(tile);
      const touch = { tile, x: e.clientX, y: e.clientY, tap: true };
      tile.setPointerCapture(e.pointerId);
      if (touches.size) {
        for (const other of touches.values()) clearTimeout(other.timer);
      } else {
        touch.timer = setTimeout(() => {
          touch.tap = false;
          skipClick.add(tile);
          rate(tile.dataset.id, tile.querySelector("img")?.currentSrc);
        }, 500);
      }
      touches.set(e.pointerId, touch);
    },
    onPointerMove(e) {
      const touch = touches.get(e.pointerId);
      if (touch && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 10) {
        clearTimeout(touch.timer);
        touch.tap = false;
        skipClick.add(touch.tile);
      }
    },
    onPointerUp(e) {
      const touch = finish(e.pointerId);
      if (selecting && touch?.tap) toggle(touch.tile.dataset.id);
    },
    onPointerCancel: (e) => finish(e.pointerId),
    onLostPointerCapture: (e) => finish(e.pointerId),
    onClickCapture(e) {
      if (e.detail && skipClick.has(tileAt(e))) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    onContextMenu(e) {
      const tile = tileAt(e);
      if (!tile) return;
      e.preventDefault();
      if (!touchTiles.has(tile) || !e.nativeEvent.pointerType && e.detail === 0 && !touches.size) {
        rate(tile.dataset.id, tile.querySelector("img")?.currentSrc);
      }
    },
  };
}
