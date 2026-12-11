import { nextTick, onBeforeUnmount, ref } from "vue";

export function usePageItemOrder<T extends { label: string }>(
  getItems: () => T[] | undefined,
  itemName: string,
) {
  const rows = ref<HTMLElement>();
  const addButton = ref<HTMLButtonElement>();
  const status = ref("");
  const ids = new WeakMap<T, number>();
  const drag = ref<{
    from: number;
    to: number;
    pointer: number;
    startY: number;
    moved: boolean;
  }>();
  let nextId = 0;
  let pointerY = 0;
  let scrollFrame = 0;

  function key(item: T) {
    const current = ids.get(item);
    if (current !== undefined) return current;
    const id = ++nextId;
    ids.set(item, id);
    return id;
  }

  async function move(from: number, to: number, handle: HTMLElement) {
    const items = getItems();
    if (!items || from === to || to < 0 || to >= items.length) return;
    const [item] = items.splice(from, 1);
    items.splice(to, 0, item);
    status.value =
      (item.label || itemName) +
      " moved to position " +
      (to + 1) +
      " of " +
      items.length +
      ".";
    await nextTick();
    handle.focus({ preventScroll: true });
    handle.scrollIntoView({ block: "nearest" });
  }

  async function add(item: T) {
    const items = getItems();
    if (!items) return;
    items.push(item);
    await nextTick();
    rows.value?.lastElementChild
      ?.querySelector<HTMLElement>("[data-item-focus]")
      ?.focus();
  }

  async function remove(index: number) {
    const items = getItems();
    if (!items) return;
    const [removed] = items.splice(index, 1);
    status.value = (removed.label || itemName) + " removed.";
    await nextTick();
    const row = rows.value?.children[Math.min(index, items.length - 1)];
    (
      row?.querySelector<HTMLElement>("[data-item-focus]") ?? addButton.value
    )?.focus();
  }

  function findTarget() {
    const current = drag.value;
    if (!current || !rows.value) return;
    const otherRows = Array.from(rows.value.children).filter(
      (_row, index) => index !== current.from,
    );
    const insertAt = otherRows.findIndex((row) => {
      const bounds = row.getBoundingClientRect();
      return pointerY < (bounds.top + bounds.bottom) / 2;
    });
    current.to = insertAt === -1 ? otherRows.length : insertAt;
  }

  function trackScroll() {
    if (!drag.value) return;
    const top = 76;
    const bottom = window.innerHeight - 72;
    const distance =
      pointerY < top ? pointerY - top : Math.max(0, pointerY - bottom);
    if (drag.value.moved && distance) {
      window.scrollBy(0, Math.min(18, Math.max(-18, distance / 4)));
      findTarget();
    }
    scrollFrame = requestAnimationFrame(trackScroll);
  }

  function start(event: PointerEvent, index: number) {
    if (event.button !== 0 || drag.value || (getItems()?.length ?? 0) < 2)
      return;
    const handle = event.currentTarget as HTMLButtonElement;
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    pointerY = event.clientY;
    drag.value = {
      from: index,
      to: index,
      pointer: event.pointerId,
      startY: event.clientY,
      moved: false,
    };
    scrollFrame = requestAnimationFrame(trackScroll);
  }

  function track(event: PointerEvent) {
    const current = drag.value;
    if (!current || event.pointerId !== current.pointer) return;
    pointerY = event.clientY;
    current.moved ||= Math.abs(pointerY - current.startY) >= 4;
    if (current.moved) findTarget();
  }

  function cancel() {
    cancelAnimationFrame(scrollFrame);
    drag.value = undefined;
  }

  function finish(event: PointerEvent) {
    if (event.pointerId !== drag.value?.pointer) return;
    track(event);
    const { from, to } = drag.value;
    cancel();
    void move(from, to, event.currentTarget as HTMLElement);
  }

  function keyboard(event: KeyboardEvent, index: number) {
    if (event.key === "Escape" && drag.value) {
      cancel();
      return;
    }
    const items = getItems();
    if (!items || drag.value) return;
    const steps = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      Home: 0,
      End: items.length - 1,
    };
    if (!Object.hasOwn(steps, event.key)) return;
    event.preventDefault();
    void move(
      index,
      steps[event.key as keyof typeof steps],
      event.currentTarget as HTMLElement,
    );
  }

  onBeforeUnmount(cancel);
  return {
    rows,
    addButton,
    status,
    drag,
    key,
    add,
    remove,
    start,
    track,
    cancel,
    finish,
    keyboard,
  };
}
