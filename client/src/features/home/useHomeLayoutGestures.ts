import { onScopeDispose, shallowRef } from "vue";
import type { HomeCard } from "./layout";

type Id = HomeCard["id"];
type Width = HomeCard["width"];
type Gesture = {
  id: Id;
  label: string;
  mode: "move" | "resize";
  pointer: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  width: Width;
  originalWidth: Width;
  resizeSign: number;
  target?: Id;
};

export function useHomeLayoutGestures(
  grid: () => HTMLElement | undefined,
  move: (from: Id, to: Id) => void,
  resize: (id: Id, width: Width) => void,
) {
  const gesture = shallowRef<Gesture>();
  let frame = 0;

  function update() {
    const current = gesture.value;
    if (!current?.active || current.mode !== "move") return;
    const card = document
      .elementFromPoint(current.x, current.y)
      ?.closest<HTMLElement>("[data-home-card]");
    const target =
      card?.parentElement === grid()
        ? (card?.dataset.homeCard as Id | undefined)
        : undefined;
    if (target !== current.target) gesture.value = { ...current, target };
  }

  function scrollDuringDrag() {
    const current = gesture.value;
    if (!current?.active || current.mode !== "move") {
      frame = 0;
      return;
    }
    const top = grid()?.getBoundingClientRect().top ?? 0;
    const toolbar =
      grid()?.previousElementSibling?.getBoundingClientRect().bottom ?? top;
    const upperEdge = Math.max(0, toolbar) + 52;
    const lowerEdge = window.innerHeight - 108;
    const speed =
      current.y < upperEdge
        ? Math.max(-18, (current.y - upperEdge) / 3)
        : current.y > lowerEdge
          ? Math.min(18, (current.y - lowerEdge) / 3)
          : 0;
    if (speed) window.scrollBy({ top: speed, behavior: "instant" });
    update();
    frame = requestAnimationFrame(scrollDuringDrag);
  }

  function start(event: PointerEvent, card: HomeCard, mode: Gesture["mode"]) {
    if (!event.isPrimary || event.button !== 0 || gesture.value) return;
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const left = grid()?.getBoundingClientRect().left ?? 0;
    const slot = handle.closest("[data-home-card]")?.getBoundingClientRect();
    gesture.value = {
      id: card.id,
      label: card.label,
      mode,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      width: card.width,
      originalWidth: card.width,
      resizeSign:
        card.width === "half" && slot && slot.left > left + 1 ? -1 : 1,
    };
  }

  function track(event: PointerEvent) {
    const current = gesture.value;
    if (!current || event.pointerId !== current.pointer) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    const active = current.active || Math.hypot(dx, dy) >= 8;
    const resizeDistance = dx * current.resizeSign;
    const width =
      current.mode === "resize"
        ? resizeDistance >= 24
          ? "full"
          : resizeDistance <= -24
            ? "half"
            : current.originalWidth
        : current.width;
    gesture.value = {
      ...current,
      x: event.clientX,
      y: event.clientY,
      active,
      width,
    };
    if (current.mode === "move" && active) {
      update();
      if (!frame) frame = requestAnimationFrame(scrollDuringDrag);
    }
  }

  function cancel() {
    cancelAnimationFrame(frame);
    frame = 0;
    gesture.value = undefined;
  }

  function finish(event: PointerEvent) {
    const current = gesture.value;
    if (!current || current.pointer !== event.pointerId) return;
    cancel();
    if (
      current.mode === "move" &&
      current.active &&
      current.target &&
      current.target !== current.id
    ) {
      move(current.id, current.target);
    }
    if (current.mode === "resize") {
      resize(
        current.id,
        current.active
          ? current.width
          : current.width === "full"
            ? "half"
            : "full",
      );
    }
  }

  onScopeDispose(cancel);
  return { gesture, start, track, finish, cancel };
}
