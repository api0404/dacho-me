import { ref, watch, type Ref } from "vue";
import { appUser } from "./access";

// Keep durable preferences limited to explicit choices. Searches, drafts and record dates stay transient.
export function useViewPreference<T extends string | number | boolean>(
  name: string,
  initial: T,
  choices: readonly T[],
): Ref<T> {
  return useAccountPreference(name, initial, (value) =>
    choices.includes(value as T) ? (value as T) : initial,
  );
}

export function useAccountPreference<T>(
  name: string,
  initial: T,
  restore: (value: unknown) => T,
): Ref<T> {
  const state = ref(initial) as Ref<T>;
  let key: string | undefined;
  watch(
    () => appUser.value?.id,
    (userId) => {
      key = undefined;
      let value = initial;
      const accountKey = userId
        ? `dacho-preference:${encodeURIComponent(userId)}:${name}`
        : undefined;
      if (accountKey)
        try {
          value = restore(
            JSON.parse(localStorage.getItem(accountKey) ?? "null"),
          );
        } catch {
          /* Storage is optional. */
        }
      state.value = value;
      key = accountKey;
    },
    { immediate: true, flush: "sync" },
  );
  watch(
    state,
    (value) => {
      if (key)
        try {
          localStorage.setItem(key, JSON.stringify(value));
        } catch {}
    },
    { flush: "sync" },
  );
  return state;
}
